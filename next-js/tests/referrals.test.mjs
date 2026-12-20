import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import { createMemberAuthFixture as fixture } from "./helpers/member-auth-fixture.mjs";
import { createReferrals, ensureReferralCode, recordReferralRegistration } from "../src/server/members/referrals.ts";
import { createAccessCodes, createAccessPeriod } from "../src/server/members/access-codes.ts";
import { remainingRewardMs, scheduleRewardPeriods, referralRules } from "../src/domain/referrals.ts";
import { createReferralLinkHandler, readReferralAttribution, signReferralAttribution } from "../src/server/members/referral-attribution.ts";
import { createMemberAuthHandler } from "../src/server/members/member-auth-http.ts";
import { silentPaymentNotifications } from "./helpers/payment-notification-fixtures.mjs";

const DAY = 86_400_000, HOUR = 3_600_000, password = "correct horse 47", address = "198.51.100.90";
const code = "a".repeat(32), otherCode = "b".repeat(32), friend = "256700000002";
const config = { production: false, cookies: { secure: false, session: "owner-cookie" },
  key: (purpose, value) => createHmac("sha256", "synthetic-test-secret").update(`${purpose}\0${value}`).digest("hex") };
async function inviter(f) {
  const signed = await f.authenticate(), referrals = createReferrals({ database: f.database, now: f.now });
  return { ...signed, referrals, summary: await referrals.read(signed.member) };
}
async function legacySignup(f, inviteCode, phone = friend) {
  const account = await f.account({ phone, phoneVerifiedAt: null });
  await f.database.transaction(async tx => {
    await ensureReferralCode(tx, account);
    await recordReferralRegistration(tx, f.config, account, new Date(f.now()), inviteCode);
  });
  const otp = await f.legacyCode(account.id);
  const pending = await f.service.login(phone, password, address);
  assert.equal(pending.status, "authenticated");
  assert.equal(pending.requiresVerification, true);
  return { ...pending, otp };
}

test("legacy member codes are provisioned in bounded batches without changing existing links or granting rewards", async t => {
  const f = fixture(), referrals = createReferrals({ database: f.database, now: f.now });
  const previous = process.env.GOAL_HINT_ADMIN_PHONES;
  process.env.GOAL_HINT_ADMIN_PHONES = '["256700000991"]';
  t.after(() => { if (previous === undefined) delete process.env.GOAL_HINT_ADMIN_PHONES; else process.env.GOAL_HINT_ADMIN_PHONES = previous; });
  const account = (id, fields = {}) => ({ id, phone: "256700000003", passwordHash: "synthetic-password-hash", phoneVerifiedAt: new Date(f.now()),
    referralCode: null, erasedAt: null, blockedAt: null, ...fields });
  for (let i = 0; i < 205; i++) { const id = `legacy-${String(i).padStart(3, "0")}`; f.accounts.set(id, account(id, { phoneVerifiedAt: i === 0 ? null : new Date(f.now()) })); }
  f.accounts.set("kept", account("kept", { referralCode: code }));
  f.accounts.set("erased", account("erased", { erasedAt: new Date(f.now()) }));
  f.accounts.set("unregistered", account("unregistered", { passwordHash: null }));
  f.accounts.set("admin", account("admin", { phone: "256700000991" }));
  assert.deepEqual(await referrals.provisionCodes(), { missing: 206, created: 0, skipped: 1, applied: false });
  const runs = await Promise.all([referrals.provisionCodes(true), referrals.provisionCodes(true)]);
  assert.equal(runs.reduce((sum, run) => sum + run.created, 0), 206);
  const generated = [...f.accounts.values()].filter(row => row.id.startsWith("legacy-")).map(row => row.referralCode);
  assert.equal(new Set(generated).size, 205);
  assert.ok(generated.every(value => /^[0-9]{8}$/.test(value)));
  assert.match(f.accounts.get("kept").referralCode, /^[0-9]{8}$/); assert.equal(f.accounts.get("kept").legacyReferralCode, code);
  for (const id of ["admin", "erased", "unregistered"]) assert.equal(f.accounts.get(id).referralCode, null);
  assert.deepEqual(await referrals.provisionCodes(true), { missing: 0, created: 0, skipped: 1, applied: true });
  assert.equal(await referrals.inviter(generated[0]), false, "A pending member's code does not bypass phone verification.");
  assert.equal(f.referrals.size, 0); assert.equal(f.accessCodes.size, 0); assert.equal(f.sessions.size, 0);
});
async function verify(f, pending) {
  const result = await f.service.verifyAccount(pending.otp, pending.token, address);
  assert.equal(result.status, "authenticated");
  return result;
}

test("previously delivered verification credits one full day for a legacy attributed signup without payment", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  const pending = await legacySignup(f, owner.summary.code);
  assert.equal((await owner.referrals.read(owner.member)).verified, 0);
  assert.equal(f.accessCodes.size, 0, "A link or unverified registration grants no access");
  const registration = [...f.referrals.values()][0];
  assert.equal(registration.inviterId, owner.member.accountId); assert.equal(registration.status, "pending");
  assert.equal(JSON.stringify([...f.referrals.values()]).includes(friend), false, "No raw phone is retained in the reward ledger");
  const result = await verify(f, pending);
  const summary = await owner.referrals.read(owner.member);
  assert.equal(summary.verified, 1); assert.equal(summary.earnedDays, 1); assert.equal(summary.availableDays, 1); assert.equal(summary.remainingMs, 0);
  assert.equal(summary.history[0].status, "rewarded"); assert.equal(summary.code, owner.summary.code);
  assert.equal(f.referralCredits.size, 1); assert.equal([...f.referralCredits.values()][0].days, 1);
  assert.equal(f.accessCodes.size, 0, "Earned days wait for explicit redemption");
  assert.equal((await f.service.verifyAccount(pending.otp, pending.token, address)).status, "unauthorized");
  assert.equal((await f.service.login(friend, password, address, result.token)).status, "authenticated");
  assert.equal(f.accessCodes.size, 0); assert.equal(f.referralCredits.size, 1, "Replayed verification and later logins never award again");
  assert.equal(JSON.stringify(summary).includes(registration.phoneKey), false);
});

test("simultaneous verification consumes one code and awards only once", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f), pending = await legacySignup(f, owner.summary.code);
  const results = await Promise.all([
    f.service.verifyAccount(pending.otp, pending.token, address), f.service.verifyAccount(pending.otp, pending.token, address),
  ]);
  assert.deepEqual(results.map(row => row.status).sort(), ["authenticated", "unauthorized"]);
  assert.equal(f.referralCredits.size, 1); assert.equal((await owner.referrals.read(owner.member)).availableDays, 1);
});

test("a failed award rolls back verification and its access period, allowing a safe retry", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f), pending = await legacySignup(f, owner.summary.code);
  const otp = pending.otp, update = f.tx.memberReferral.update;
  f.tx.memberReferral.update = async () => { throw new Error("Synthetic ledger failure"); };
  await assert.rejects(f.service.verifyAccount(otp, pending.token, address), /Synthetic ledger/);
  assert.equal(f.referralCredits.size, 0); assert.equal(f.accessCodes.size, 0); assert.equal(f.accounts.get(pending.accountId).phoneVerifiedAt, null);
  assert.equal([...f.referrals.values()][0].status, "pending");
  assert.equal([...f.challenges.values()][0].consumedAt, null);
  f.tx.memberReferral.update = update;
  assert.equal((await f.service.verifyAccount(otp, pending.token, address)).status, "authenticated");
  assert.equal(f.referralCredits.size, 1); assert.equal(f.accessCodes.size, 0);
});

test("redeemable days accumulate without activating or expiring during paid access", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f), at = new Date(f.now());
  await f.database.transaction(tx => createAccessPeriod(tx, f.accounts.get(owner.member.accountId), {
    source: "manual", planName: "Weekly", durationDays: 7, priceUgx: 0 }, "admin", at, { maximum: 2 }));
  for (const phone of [friend, "256700000003", "256700000004"]) await verify(f, await legacySignup(f, owner.summary.code, phone));
  assert.equal(f.accessCodes.size, 1); assert.equal(f.referralCredits.size, 3);
  assert.equal((await owner.referrals.read(owner.member)).availableDays, 3);
  f.advance(7 * DAY + HOUR);
  assert.equal((await owner.referrals.read(owner.member)).availableDays, 3);
});

test("a paid purchase pauses earned access and preserves exact unused milliseconds", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  await verify(f, await legacySignup(f, owner.summary.code));
  await f.database.transaction(tx => createAccessPeriod(tx, f.accounts.get(owner.member.accountId), { source: "referral", planName: "Historical earned access", durationDays: 1, priceUgx: 0, amountReceivedUgx: 0 }, "historical", new Date(f.now()), { maximum: 2 }));
  const original = [...f.accessCodes.values()][0];
  f.advance(5 * HOUR + 1234);
  const at = new Date(f.now()), left = DAY - 5 * HOUR - 1234;
  const paid = await f.database.transaction(tx => createAccessPeriod(tx, f.accounts.get(owner.member.accountId), {
    source: "manual", planName: "Weekly", durationDays: 7, priceUgx: 0 }, "admin", at, { maximum: 2 }));
  const moved = f.accessCodes.get(original.id);
  assert.equal(+paid.startsAt, +at); assert.equal(+moved.startsAt, +paid.endsAt);
  assert.equal(+moved.endsAt - +moved.startsAt, left);
  assert.equal((await owner.referrals.read(owner.member)).remainingMs, left);
  f.advance(DAY);
  assert.equal((await owner.referrals.read(owner.member)).remainingMs, left, "Queued unused time does not expire during paid access");
});

test("repeated scheduling, paid extensions/revocations and reward expiry never recreate spent time", () => {
  const at = new Date("2026-10-31T12:00:00Z"), base = { durationDays: 1, extensionDays: 0, revokedAt: null };
  const paid = { ...base, id: "paid", source: "manual", startsAt: at, endsAt: new Date(+at + DAY) };
  const reward = { ...base, id: "reward", source: "referral", startsAt: new Date(+at - HOUR), endsAt: new Date(+at + 23 * HOUR) };
  const moved = scheduleRewardPeriods([paid, reward], at)[0];
  assert.equal(+moved.startsAt, +paid.endsAt); assert.equal(+moved.endsAt - +moved.startsAt, 23 * HOUR);
  assert.deepEqual(scheduleRewardPeriods([paid, moved], at), [moved]);
  const extended = { ...paid, endsAt: new Date(+paid.endsAt + DAY) };
  assert.equal(+scheduleRewardPeriods([extended, moved], at)[0].startsAt, +extended.endsAt);
  const shortened = scheduleRewardPeriods([{ ...paid, revokedAt: at }, moved], at)[0];
  assert.equal(+shortened.startsAt, +at); assert.equal(+shortened.endsAt - +at, 23 * HOUR);
  assert.equal(remainingRewardMs([shortened], shortened.endsAt), 0);
  assert.deepEqual(scheduleRewardPeriods([shortened], shortened.endsAt), []);
});

test("self/existing accounts and invalid or unverified inviters cannot earn referral rewards", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  assert.equal((await f.service.register(owner.member.phone, password, { member: null }, owner.summary.code)).status, "conflict");
  assert.equal((await f.service.register(friend, password, { member: owner.member }, owner.summary.code)).status, "invalid");
  f.accounts.get(owner.member.accountId).phoneVerifiedAt = null;
  await verify(f, await legacySignup(f, owner.summary.code));
  assert.equal(f.accessCodes.size, 0);
  f.accounts.get(owner.member.accountId).phoneVerifiedAt = new Date(f.now());
  await verify(f, await legacySignup(f, "forged", "256700000003"));
  assert.equal(f.accessCodes.size, 0);
});

test("an inviter blocked or erased before verification receives no award", async t => {
  for (const field of ["blockedAt", "erasedAt"]) await t.test(field, async () => {
    const f = fixture({ trialDays: 0 }), owner = await inviter(f), pending = await legacySignup(f, owner.summary.code);
    f.accounts.get(owner.member.accountId)[field] = new Date(f.now());
    await verify(f, pending);
    assert.equal(f.accessCodes.size, 0); assert.equal([...f.referrals.values()][0].status, "ineligible");
  });
});

test("a phone registered without an inviter cannot be erased and re-registered for a reward", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f), old = await legacySignup(f, null);
  await verify(f, old);
  f.accounts.get(old.accountId).phone = null; f.accounts.get(old.accountId).erasedAt = new Date(f.now());
  const reused = await legacySignup(f, owner.summary.code);
  await verify(f, reused);
  assert.equal(f.referrals.size, 1); assert.equal(f.accessCodes.size, 0);
});

test("referral reads reject stale/restricted/foreign/blocked identities and expose only bounded safe history", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  for (let index = 0; index < 15; index++) f.referrals.set(String(index), { id: String(index), inviterId: owner.member.accountId,
    registeredAt: new Date(f.now() - index), rewardedAt: null, status: "pending", phoneKey: "private-digest", accountId: "private-invitee" });
  const summary = await owner.referrals.read(owner.member);
  assert.equal(summary.history.length, referralRules.historyLimit);
  assert.doesNotMatch(JSON.stringify(summary), /private-|phone|accountId|inviterId/);
  for (const change of [{ blocked: true }, { administrator: true }, { accountId: "foreign" }, { tokenHash: "stale" }])
    assert.equal(await owner.referrals.read({ ...owner.member, ...change }), null);
  f.sessions.get(owner.member.tokenHash).passwordResetAt = new Date(f.now());
  assert.equal(await owner.referrals.read(owner.member), null);
});

test("first valid signed attribution wins for 30 days; invalid links/cookies grant nothing", async () => {
  const at = Date.parse("2026-10-31T12:00:00Z"), handler = createReferralLinkHandler(async () => ({ config,
    referrals: { async inviter(value) { return [code, otherCode].includes(value); } } }), () => at);
  const request = value => new Request("https://goal.test/r/example", { headers: value ? { cookie: `goal-hint-referral=${value}` } : {} });
  const response = await handler(request(), code);
  assert.equal(response.status, 303); assert.equal(response.headers.get("location"), "/en/account?view=register");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const attribution = /goal-hint-referral=([^;]+)/u.exec(response.headers.get("set-cookie"))[1];
  assert.deepEqual(readReferralAttribution(config, attribution, at), { code, at });
  assert.equal((await handler(request(attribution), otherCode)).headers.get("set-cookie"), null);
  assert.ok(readReferralAttribution(config, attribution, at + 30 * DAY - 1));
  assert.equal(readReferralAttribution(config, attribution, at + 30 * DAY), null);
  assert.equal(readReferralAttribution(config, attribution, at - 1), null);
  assert.equal(readReferralAttribution(config, attribution.slice(0, -1) + "x", at), null);
  assert.equal((await handler(request(), "bad")).headers.get("set-cookie"), null);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Max-Age=2592000/);
});

test("registration HTTP trusts only signed attribution and clears it only on success", async () => {
  let selected, status = "authenticated";
  const handler = createMemberAuthHandler("register", async () => ({ config, sessions: { async verify() { return null; } },
    auth: { async register(_phone, _password, _binding, value) { selected = value; return { status, token: "t".repeat(43), phone: friend, message: "Synthetic refusal" }; } } }));
  const attribution = signReferralAttribution(config, code, Date.now());
  const request = value => new Request("https://goal.test/api/account/register", { method: "POST", headers: {
    "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `goal-hint-referral=${value}` }, body: JSON.stringify({ phone: friend, password }) });
  let response = await handler(request(attribution));
  assert.equal(response.status, 200); assert.equal(selected, code);
  assert.ok(response.headers.getSetCookie().some(value => value.startsWith("goal-hint-referral=;") && value.includes("Max-Age=0")));
  status = "conflict"; response = await handler(request(attribution));
  assert.equal(response.status, 409); assert.equal(response.headers.get("set-cookie"), null);
  status = "authenticated"; response = await handler(request("forged"));
  assert.equal(response.status, 200); assert.equal(selected, undefined);
});

test("the HTTP handlers record new attribution and award only on legacy verification", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  const source = async () => ({ config, sessions: f.sessionService, auth: f.service, referrals: owner.referrals });
  const landing = await createReferralLinkHandler(source)(new Request(`https://goal.test/r/${owner.summary.code}`), owner.summary.code);
  const attribution = landing.headers.getSetCookie()[0].split(";")[0];
  const request = (action, body, cookie) => new Request(`https://goal.test/api/account/${action}`, { method: "POST", headers: {
    "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify(body) });
  const registered = await createMemberAuthHandler("register", source)(request("register", { phone: friend, password }, attribution));
  assert.equal(registered.status, 200);
  const registeredCookie = registered.headers.getSetCookie()[0].split(";")[0];
  assert.ok(await f.sessionService.verify(registeredCookie.split("=")[1]));
  const account = [...f.accounts.values()].find(row => row.phone === friend);
  assert.match(account.referralCode, /^[0-9]{8}$/u, "Registration creates a persistent invitation code before the Referrals screen is visited.");
  assert.equal([...f.referrals.values()].find(row => row.accountId === account.id).status, "pending");
  assert.equal((await owner.referrals.read(owner.member)).earnedDays, 0);

  const legacy = await legacySignup(f, owner.summary.code, "256700000003");
  const pendingCookie = `goal-hint-member=${legacy.token}`;
  assert.equal((await createMemberAuthHandler("verification", source)(request("verification", { channel: "sms" }, pendingCookie))).status, 400);
  assert.equal((await createMemberAuthHandler("verify", source)(request("verify", { code: legacy.otp }, pendingCookie))).status, 200);
  assert.equal(f.messages.length, 0);
  const summary = await owner.referrals.read(owner.member);
  assert.equal(summary.earnedDays, 1); assert.equal(summary.availableDays, 1); assert.equal(summary.remainingMs, 0);
});

test("auto-renew waits through the final reward instant, then debits credit exactly once", async () => {
  const f = fixture({ trialDays: 0 }), owner = await inviter(f);
  f.settings.paywallMode = "on";
  await verify(f, await legacySignup(f, owner.summary.code));
  await f.database.transaction(tx => createAccessPeriod(tx, f.accounts.get(owner.member.accountId), { source: "referral", planName: "Historical earned access", durationDays: 1, priceUgx: 0, amountReceivedUgx: 0 }, "historical", new Date(f.now()), { maximum: 2 }));
  const account = f.accounts.get(owner.member.accountId), planId = randomUUID(), entries = [];
  Object.assign(account, { creditUgx: 5000, autoRenew: true, autoRenewPlanId: planId, autoRenewTermsVersion: null });
  f.tx.subscriptionPlan = { async findUnique() { return { id: planId, country: "UG", currency: "UGX", active: true, name: "Daily", priceUgx: 1000, durationDays: 1 }; } };
  f.tx.walletEntry = { async findUnique({ where }) { return entries.find(row => row.requestKey === where.requestKey) ?? null; },
    async create({ data }) { entries.push(data); return data; } };
  const raw = f.tx.$queryRaw;
  f.tx.$queryRaw = async (strings, ...values) => strings.join("").includes("SELECT creditUgx") ? [{ creditUgx: f.accounts.get(values[0]).creditUgx }]
    : strings.join("").includes("entryNumber") ? entries.slice(-1) : raw(strings, ...values);
  const codes = createAccessCodes({ database: f.database, now: f.now, notifications: silentPaymentNotifications });
  f.advance(DAY - 1);
  assert.equal(await codes.renewDue(account.id), "skipped"); assert.equal(entries.length, 0); assert.equal(account.creditUgx, 5000);
  f.advance(1);
  assert.equal(await codes.renewDue(account.id), "renewed"); assert.equal(entries.length, 1);
  assert.equal(f.accounts.get(account.id).creditUgx, 4000);
  assert.equal(await codes.renewDue(account.id), "skipped"); assert.equal(entries.length, 1);
});
