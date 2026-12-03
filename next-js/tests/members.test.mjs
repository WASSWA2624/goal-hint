import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatPlanLength, formatUgx, parsePlanFields, planRules } from "../src/domain/subscription-plans.ts";
import { applySettingsChanges, checkoutReadiness, defaultSubscriptionSettings, editableSettingFields, parseSettingsChanges, paymentReadiness,
  protectedSettingFields } from "../src/domain/subscription-settings.ts";
import { auditDetails, auditTextErrors, ownerSignInAudit, UnsafeAuditDetailsError, writeOwnerAudit } from "../src/server/admin/audit.ts";
import { createSettingsHandlers } from "../src/server/admin/settings-http.ts";
import { parseRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { createPlansService } from "../src/server/members/plans.ts";
import { accessMode, createSettingsService, settingsCacheRules } from "../src/server/members/settings.ts";
import { createMemberSignInHandler, createMemberSignOutHandler } from "../src/server/members/member-http.ts";
import { memberCookieName } from "../src/server/members/member-sessions.ts";
import { memberReturnPath } from "../src/domain/member-navigation.ts";
import { normalizePhone } from "../src/domain/phone.ts";

// Synthetic owner numbers only. Real receiving details are configured in the admin dashboard.
const OWNER_MTN = "256700000901", OWNER_CONTACT = "256700000902";
const settingsWith = (fields) => Object.freeze({ ...defaultSubscriptionSettings, ...fields });
const ready = { activePlans: 1, privacyReleaseReady: true, termsReleaseReady: true };

function memberFixture({ mode = "on", production = false, member = null } = {}) {
  const calls = { signIn: [], signOut: [], devices: [] };
  const services = { config: { production, cookies: { secure: production, session: `${production ? "__Host-" : ""}goal-hint-analytics`, exclude: `${production ? "__Host-" : ""}goal-hint-analytics-exclude` } }, settings: { settings: { ...defaultSubscriptionSettings, paywallMode: mode } },
    auth: { async login(phone, password, ...args) { const normalized = normalizePhone(phone); if (!normalized || !password) return { status: "unauthorized", message: "Enter your phone and password." }; calls.signIn.push([normalized, password, ...args]); return { status: "authenticated", token: "t".repeat(43), phone: normalized }; } },
    sessions: { async signIn(...args) { calls.signIn.push(args); return { status: "signed-in", token: "t".repeat(43) }; },
      async verify() { return member; }, async signOut(token) { calls.signOut.push(token); },
      async signOutOthers(value) { calls.devices.push(value); return true; } } };
  return { services, resolve: async () => services, calls };
}
const memberRequest = (fields, { json = true, headers = {} } = {}) => new Request("http://localhost:3000/api/account/sign-in", { method: "POST",
  headers: { host: "localhost:3000", "sec-fetch-site": "same-origin", "content-type": json ? "application/json" : "application/x-www-form-urlencoded", ...headers },
  body: json ? JSON.stringify(fields) : new URLSearchParams(fields) });

test("member password sign-in preserves phone normalization, bounds/whitelists input, and never puts a phone in a URL", async () => {
  const { resolve, calls } = memberFixture(), handler = createMemberSignInHandler(resolve);
  for (const input of ["0772123456", "772123456", "+256772123456", "00256772123456", "256 772-123 456", "2560772123456",
    "256256772123456", "256+256772123456", "25600256772123456", "256 0772 123 456", "254712345678", "256+254712345678", "25600254712345678"]) {
    const response = await handler(memberRequest({ phone: input, password: "test password", destination: "subscribe", return: "/en/matches/test-id/home-away" }));
    assert.equal(response.status, 200, input);
    assert.equal(calls.signIn.at(-1)[0], input.includes("254") ? "254712345678" : "256772123456");
    const body = await response.json();
    assert.equal(body.next, "/en/matches");
    assert.doesNotMatch(body.next, /256772|254712/);
    assert.match(response.headers.getSetCookie()[0], /^goal-hint-member=t{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=34560000$/);
  }
  for (const phone of ["256254712345678", "25677212345", "256672123456", "0201234567", "012345678901"]) {
    const response = await handler(memberRequest({ phone, password: "test password" }, { json: false }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  for (const fields of [{ phone: "0772123456", accountId: "other" }, { phone: "x".repeat(3000) }]) {
    assert.equal((await handler(memberRequest(fields))).status, 400);
  }
  const secure = await createMemberSignInHandler(memberFixture({ production: true }).resolve)(memberRequest({ phone: "0772123456", password: "test password" }));
  assert.match(secure.headers.getSetCookie()[0], /^__Host-goal-hint-member=.*; HttpOnly; SameSite=Lax; Max-Age=34560000; Secure$/);
  assert.equal(memberCookieName(true), "__Host-goal-hint-member");
  for (const path of ["https://evil.test", "//evil.test", "/en?phone=256772123456", "/en#code=x", "/en/matches/a/b?x=1", "/en/matches/a/%2f", "/en/../admin"]) {
    assert.equal(memberReturnPath(path), null, path);
    const response = await handler(memberRequest({ phone: "0772123456", password: "test password", destination: path, return: path }, { json: false }));
    assert.equal((await response.json()).next, "/en/matches");
  }
});

test("member sign-out clears the Lax cookie and cache even with mode off or failing storage", async () => {
  const fixture = memberFixture({ mode: "off" });
  fixture.services.sessions.signOut = async () => { throw new Error("down"); };
  const response = await createMemberSignOutHandler(fixture.resolve)(memberRequest({}, { headers: { cookie: "goal-hint-member=member-token" } }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "logout-unconfirmed");
  assert.equal(response.headers.get("clear-site-data"), '"cache"');
  assert.match(response.headers.getSetCookie().find(value => value.startsWith("goal-hint-member=")), /^goal-hint-member=; .*SameSite=Lax; Max-Age=0$/);
});

test("shared logout clears both identities during storage and service outages, with fixed HTML and JSON destinations", async () => {
  for (const production of [false, true]) for (const failure of ["member-write", "legacy-write", "member-source"]) for (const json of [false, true]) {
    const prefix = production ? "__Host-" : "", calls = [], config = { production, cookies: { secure: production, session: `${prefix}goal-hint-analytics` } };
    const source = async () => { calls.push("source"); if (failure === "member-source") throw new Error("unavailable"); return { config, sessions: { async signOut(token) {
      calls.push(["member", token]); if (failure === "member-write") throw new Error("unavailable");
    } } }; };
    const legacy = async () => ({ auth: { async logout(token) { calls.push(["legacy", token]); if (failure === "legacy-write") throw new Error("unavailable"); } } });
    const handler = createMemberSignOutHandler(source, legacy, async () => config);
    const crossSite = await handler(memberRequest({}, { headers: { "sec-fetch-site": "cross-site" } }));
    assert.equal(crossSite.status, 403); assert.deepEqual(calls, []);
    const response = await handler(memberRequest({}, { json, headers: { cookie: `${prefix}goal-hint-member=member-token; ${prefix}goal-hint-analytics=legacy-token` } }));
    const next = "/en/account?view=login&status=logout-unconfirmed";
    assert.equal(response.status, json ? 503 : 303);
    if (json) {
      const body = await response.json();
      assert.equal(body.next, next);
      assert.equal(body.error, "logout-unconfirmed");
    } else assert.equal(response.headers.get("location"), next);
    assert.equal(response.headers.get("clear-site-data"), '"cache"');
    for (const name of ["goal-hint-member", "goal-hint-analytics"]) {
      const cookie = response.headers.getSetCookie().find(value => value.startsWith(`${prefix}${name}=;`));
      assert.ok(cookie); assert.match(cookie, /Max-Age=0/u); assert.equal(cookie.includes("; Secure"), production);
    }
    assert.ok(calls.some(value => Array.isArray(value) && value[0] === "legacy" && value[1] === "legacy-token"));
    if (failure !== "member-source") assert.ok(calls.some(value => Array.isArray(value) && value[0] === "member" && value[1] === "member-token"));
  }
});

test("abandoning verification clears its session and returns to Login without accepting arbitrary redirects", async () => {
  for (const json of [false, true]) for (const destination of ["login", "https://other.test", "//other.test", "/admin", "subscribe", ""]) {
    const fixture = memberFixture();
    const parameters = new URLSearchParams({ destination, return: "https://other.test" });
    const request = new Request(`http://localhost:3000/api/account/sign-out?${parameters}`, { method: "POST",
      headers: { "sec-fetch-site": "same-origin", cookie: "goal-hint-member=pending-verification-token", ...(json ? { accept: "application/json" } : {}) } });
    const response = await createMemberSignOutHandler(fixture.resolve)(request);
    const next = destination === "login" ? "/en/account?view=login" : "/en/matches";
    assert.equal(response.status, json ? 200 : 303);
    if (json) assert.equal((await response.json()).next, next); else assert.equal(response.headers.get("location"), next);
    assert.deepEqual(fixture.calls.signOut, ["pending-verification-token"]);
    assert.match(response.headers.getSetCookie().find(value => value.startsWith("goal-hint-member=")), /Max-Age=0/u);
    assert.equal(response.headers.get("clear-site-data"), '"cache"');
  }
});

test("closed subscriptions allow password sign-in but never accept subscription codes as credentials", async () => {
  const fixture = memberFixture({ mode: "off" });
  const handler = createMemberSignInHandler(fixture.resolve);
  assert.equal((await handler(memberRequest({ phone: "256700000999" }))).status, 401);
  assert.equal((await handler(memberRequest({ phone: "256700000999", password: "test password" }))).status, 200);
  assert.equal(fixture.calls.signIn.length, 1);
  assert.equal((await handler(memberRequest({ phone: "256700000999", code: "0123-4567-89AB" }))).status, 400);
  assert.equal(fixture.calls.signIn.length, 1);
});

test("a subscription code cannot bypass password authentication or call legacy redemption", async () => {
  const fixture = memberFixture(), calls = [];
  fixture.services.codes = { async signInWithCode(...args) { calls.push(args); return { status: "accepted", token: "c".repeat(43) }; } };
  let response = await createMemberSignInHandler(fixture.resolve)(memberRequest({ phone: "0772123456", code: "0123-4567-89AB", return: "/en" }));
  assert.equal(response.status, 400);
  assert.equal(fixture.calls.signIn.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(response.headers.get("set-cookie"), null);
  fixture.services.codes.signInWithCode = async () => ({ status: "not-recognized" });
  response = await createMemberSignInHandler(fixture.resolve)(memberRequest({ phone: "0772123456", code: "0123-4567-89AB" }));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("settings fields parse to canonical numbers, tested shortcuts, trimmed text and in-range whole numbers", () => {
  const parsed = parseSettingsChanges({ mtnNumber: "0700 000 901", airtelNumber: "+256 700-000-903", contactPhone: "2560700000902",
    whatsappPhone: "447946000001", mtnName: "  TEST PAYEE  ", mtnMenuShortcut: " *165*3* {amount} # ", airtelName: "", copyFormat: "local",
    paymentNote: "Line one\r\nLine two ", reviewTime: "Usually within 30 minutes", trialDays: 0, screenshotRetentionDays: 7 });
  assert.deepEqual(parsed, { ok: true, changes: { mtnNumber: OWNER_MTN, airtelNumber: "256700000903", contactPhone: OWNER_CONTACT,
    whatsappPhone: "447946000001", mtnName: "TEST PAYEE", mtnMenuShortcut: "*165*3*{amount}#", airtelName: null, copyFormat: "local",
    paymentNote: "Line one\nLine two", reviewTime: "Usually within 30 minutes", trialDays: 0, screenshotRetentionDays: 7 } });
  assert.deepEqual(parseSettingsChanges({ mtnNumber: "", contactPhone: null }), { ok: true, changes: { mtnNumber: null, contactPhone: null } },
    "An empty number clears it.");
  const refused = parseSettingsChanges({ mtnNumber: "256254712345678", airtelNumber: "0201234567", mtnMenuShortcut: "*165*{price}#",
    airtelMenuShortcut: "#".repeat(61), mtnName: "x".repeat(65), reviewTime: "two\nlines", copyFormat: "national",
    trialDays: 367, screenshotRetentionDays: 6, paymentNote: "bell\u0007" });
  assert.equal(refused.ok, false);
  assert.deepEqual(Object.keys(refused.errors).sort(), ["airtelMenuShortcut", "airtelNumber", "copyFormat", "mtnMenuShortcut",
    "mtnName", "mtnNumber", "paymentNote", "reviewTime", "screenshotRetentionDays", "trialDays"].sort());
  assert.match(refused.errors.mtnNumber, /^Enter a valid Ugandan mobile number/);
  assert.deepEqual(parseSettingsChanges({ mtnNumber: "254712345678" }), { ok: false, errors: {
    mtnNumber: "Enter a valid Ugandan mobile number, for example 256 772 123 456.",
  } });
  assert.deepEqual(parseSettingsChanges({ whatsappPhone: "447700900001" }), { ok: false, errors: { whatsappPhone: "Enter a mobile number that is valid for its country." } },
    "A canonical number that is not a mobile number for its country is refused.");
  for (const [field, values] of [["trialDays", [-1, 1.5, "2", 367]], ["screenshotRetentionDays", [366]]]) {
    for (const value of values) assert.equal(parseSettingsChanges({ [field]: value }).ok, false, `${field} = ${value}`);
  }
  for (const [field, value] of [["trialDays", 366], ["screenshotRetentionDays", 365]]) {
    assert.equal(parseSettingsChanges({ [field]: value }).ok, true, `${field} = ${value}`);
  }
  assert.match(parseSettingsChanges({ paywallMode: "on" }).errors.changes, /Unknown setting: paywallMode/, "The mode is never saved with the form.");
  assert.match(parseSettingsChanges({ allowUnsubscribedMembers: true }).errors.changes, /Unknown setting: allowUnsubscribedMembers/);
  assert.equal(parseSettingsChanges([]).ok, false);
});

test("a changed payment number clears its tested shortcut unless the same save sets a new one; a shortcut needs its number", () => {
  const current = settingsWith({ mtnNumber: OWNER_MTN, mtnName: "TEST PAYEE", mtnMenuShortcut: "*165*3#", airtelNumber: "256700000903",
    airtelMenuShortcut: "*185#" });
  const moved = applySettingsChanges(current, { mtnNumber: "256700000904" });
  assert.equal(moved.ok, true);
  assert.equal(moved.change.next.mtnMenuShortcut, null);
  assert.deepEqual(moved.change.cleared, ["mtnMenuShortcut"]);
  assert.deepEqual(moved.change.changed, ["mtnNumber", "mtnMenuShortcut"]);
  assert.deepEqual(moved.change.protectedChanged, ["mtnNumber", "mtnMenuShortcut"]);
  assert.equal(moved.change.paymentNumbersChanged, true);
  assert.equal(moved.change.next.airtelMenuShortcut, "*185#", "The other network keeps its shortcut.");
  const resent = applySettingsChanges(current, { mtnNumber: "256700000904", mtnMenuShortcut: "*165*3#" });
  assert.equal(resent.change.next.mtnMenuShortcut, null, "Sending the old shortcut again is not a new one.");
  const retested = applySettingsChanges(current, { mtnNumber: "256700000904", mtnMenuShortcut: "*165*4*{amount}#" });
  assert.equal(retested.change.next.mtnMenuShortcut, "*165*4*{amount}#");
  assert.deepEqual(retested.change.cleared, []);
  assert.deepEqual(applySettingsChanges(current, { airtelNumber: null }).change.next.airtelMenuShortcut, null, "Removing a number removes its shortcut.");
  assert.deepEqual(applySettingsChanges(settingsWith({}), { mtnMenuShortcut: "*165#" }), { ok: false,
    errors: { mtnMenuShortcut: "Add the payment number first: a menu shortcut works only beside it." } });
  const unchanged = applySettingsChanges(current, { mtnNumber: OWNER_MTN, trialDays: 2 });
  assert.deepEqual([unchanged.change.changed, unchanged.change.paymentNumbersChanged], [[], false], "Same values change nothing.");
  const contact = applySettingsChanges(current, { contactPhone: OWNER_CONTACT, paymentNote: "Note" });
  assert.deepEqual([contact.change.protectedChanged, contact.change.paymentNumbersChanged], [["contactPhone"], false]);
});

test("provider controls, payment identity, support contacts and message templates are protected", () => {
  assert.deepEqual([...protectedSettingFields].sort(), ["airtelEnabled", "airtelMenuShortcut", "airtelName", "airtelNumber", "contactPhone", "mtnEnabled", "mtnMenuShortcut", "mtnName",
    "mtnNumber", "whatsappPhone", "supportContacts", "messageTemplates", "communityVisible", "communityLinks", "paymentAlertsEnabled", "contactPageEmail", "contactPageEmailVisible", "businessReceiptEmail"].sort());
  assert.ok(protectedSettingFields.every((field) => editableSettingFields.includes(field)));
});

test("business receipt email accepts only a single address and stays outside shared settings changes", () => {
  assert.deepEqual(parseSettingsChanges({ businessReceiptEmail: "  receipt+sandbox@example.test  ", paymentNote: "Keep your receipt." }),
    { ok: true, changes: { paymentNote: "Keep your receipt." }, businessReceiptEmail: "receipt+sandbox@example.test" });
  for (const input of [null, true, "", "bad-address", "a@example.test\nb@example.test", "Receipts <a@example.test>", "a@example.test,b@example.test"]) {
    assert.deepEqual(parseSettingsChanges({ businessReceiptEmail: input }),
      { ok: false, errors: { businessReceiptEmail: "Enter a valid business receipt email address." } });
  }
});

test("checkout setup reports missing plans, enabled receiving accounts, support and released notices independently of paid access", () => {
  const keys = (settings, facts) => checkoutReadiness(settings, facts).map(({ key }) => key);
  assert.deepEqual(keys(defaultSubscriptionSettings, { activePlans: 0, privacyReleaseReady: false, termsReleaseReady: false }),
    ["plan", "payment-number", "contact", "privacy", "terms"]);
  const complete = settingsWith({ mtnEnabled: true, mtnNumber: OWNER_MTN, mtnName: "TEST PAYEE", whatsappPhone: OWNER_CONTACT });
  assert.deepEqual(keys({ ...complete, mtnEnabled: false }, ready), ["payment-number"], "A disabled provider cannot take payments.");
  assert.deepEqual(keys(settingsWith({ mtnEnabled: true, mtnNumber: OWNER_MTN, airtelName: "TEST PAYEE", contactPhone: OWNER_CONTACT }), ready), ["payment-number"],
    "A name must sit beside its own number.");
  assert.deepEqual(keys(complete, { ...ready, privacyReleaseReady: false }), ["privacy"]);
  assert.deepEqual(keys(complete, { ...ready, termsReleaseReady: false }), ["terms"]);
  assert.deepEqual(keys(complete, ready), []);
  assert.deepEqual(keys({ ...complete, paywallMode: "on" }, ready), []);
  const sandbox = { mode: "sandbox", checkoutIssues: [] };
  assert.equal(paymentReadiness(complete, sandbox, false).find(item => item.key === "flutterwave").detail,
    "A business receipt email is required.");
  assert.match(paymentReadiness(complete, sandbox, true).find(item => item.key === "flutterwave").detail, /Sandbox settings are ready/u);
  assert.match(paymentReadiness(complete, sandbox, false, true).find(item => item.key === "flutterwave").detail, /valid business receipt email in the environment/u);
});

/** A database whose settings read is scripted: a row, null (missing), or an error. */
function scriptedDatabase(script) {
  const state = { reads: 0, row: null, failing: false };
  Object.assign(state, script);
  return { state, database: { async query(run) {
    return run({ subscriptionSettings: { async findUnique() {
      state.reads++;
      await new Promise((resolve) => setImmediate(resolve));
      if (state.failing) throw new Error("Too many connections");
      return state.row;
    } } });
  } } };
}
const row = (fields) => ({ ...defaultSubscriptionSettings, id: 1, paymentNumbersChangedAt: null, lastMembersPurgeAt: null,
  updatedAt: new Date("2026-10-19T07:00:00.000Z"), updatedBy: "owner", ...fields });

test("managed support updates fail before database or password work and payment settings stay stored", async () => {
  const { database, state } = scriptedDatabase({ row: row({ mtnEnabled: true, mtnNumber: OWNER_MTN, mtnName: "STORED PAYEE", whatsappPhone: OWNER_CONTACT }) });
  const environment = { mtnNumber: "256700000910", mtnName: "ENV PAYEE", airtelNumber: null, airtelName: null,
    mtnMenuShortcut: null, airtelMenuShortcut: null, contactPhone: "256700000911", whatsappPhone: null };
  const service = createSettingsService(database, { environment });
  assert.deepEqual(service.environmentFields, ["contactPhone"]);
  const settings = (await service.current()).settings;
  assert.deepEqual([settings.mtnEnabled, settings.mtnNumber, settings.mtnName], [true, OWNER_MTN, "STORED PAYEE"]);
  assert.equal(settings.contactPhone, environment.contactPhone);
  assert.equal(settings.whatsappPhone, OWNER_CONTACT, "an unset environment value leaves the stored contact available");
  const reads = state.reads;
  const bothManaged = createSettingsService(database, { environment: { ...environment, whatsappPhone: "256700000912" } });
  assert.deepEqual(bothManaged.environmentFields, ["contactPhone", "whatsappPhone"]);
  for (const configured of [service, bothManaged]) {
    for (const field of configured.environmentFields) {
      const refused = await configured.save("owner", { [field]: null }, { password: "unused", confirm() { assert.fail("password must not be checked"); } });
      assert.equal(refused.status, "invalid");
      assert.match(refused.errors[field], /environment variables/u);
    }
  }
  assert.equal(state.reads, reads, "managed fields are rejected before any database access");
});

test("a managed business receipt email overrides stored settings privately and rejects owner writes", async () => {
  const stored = "saved-receipts@example.test", override = "managed-receipts@example.test";
  const { database, state } = scriptedDatabase({ row: row({ businessReceiptEmail: stored }) });
  for (const [value, expected, managed] of [["", stored, false], [override, override, true], ["invalid-private-mailbox", null, true]]) {
    const businessReceiptEmail = parseRuntimePolicy({ GOAL_HINT_BUSINESS_RECEIPT_EMAIL: value }).flutterwave.businessReceiptEmail;
    const service = createSettingsService(database, { environment: null, businessReceiptEmail });
    assert.deepEqual(service.environmentFields, managed ? ["businessReceiptEmail"] : []);
    assert.equal(await service.readBusinessReceiptEmail(), expected);
    const checkout = await service.currentCheckout();
    assert.equal(checkout.businessReceiptEmailConfigured, expected !== null);
    for (const view of [checkout, await service.current(), await service.currentFresh()]) {
      assert.ok(!JSON.stringify(view).includes(stored));
      assert.ok(!JSON.stringify(view).includes(override));
    }
    if (managed) {
      const reads = state.reads;
      for (const replacement of [null, stored]) {
        assert.deepEqual(await service.save("owner", { businessReceiptEmail: replacement }, {
          password: "unused", confirm() { assert.fail("password must not be checked"); },
        }), { status: "invalid", errors: { businessReceiptEmail: "Managed through environment variables; restart after changing configuration." } });
      }
      assert.equal(state.reads, reads);
    }
  }
});

test("public reads cache settings for 30 s, serve the last good value on failure, and resolve to free with none", async () => {
  const clock = { now: 0 };
  const { state, database } = scriptedDatabase({});
  const service = createSettingsService(database, { environment: null, now: () => clock.now });
  const missing = await service.current();
  assert.deepEqual({ source: missing.source, mode: missing.settings.paywallMode, trialDays: missing.settings.trialDays }, { source: "defaults", mode: "off", trialDays: 2 },
    "A missing row reads off with a 2-day trial.");
  assert.equal(accessMode(missing), "off");
  state.row = row({ paywallMode: "on" });
  clock.now += settingsCacheRules.freshMs - 1;
  assert.equal((await service.current()).settings.paywallMode, "off", "Within 30 s the cached value is served.");
  assert.equal(state.reads, 1);
  clock.now += 1;
  const [first, second] = await Promise.all([service.current(), service.current()]);
  assert.equal(first, second, "Concurrent readers share one query.");
  assert.deepEqual([first.source, first.settings.paywallMode, state.reads], ["stored", "on", 2]);
  assert.equal(first.settings.updatedAt, "2026-10-19T07:00:00.000Z");
  state.failing = true;
  clock.now += settingsCacheRules.freshMs;
  const stale = await service.current();
  assert.deepEqual([stale.source, accessMode(stale)], ["last-good", "on"], "A failed read keeps the last good value.");
  clock.now += settingsCacheRules.failureRetryMs - 1;
  await service.current();
  assert.equal(state.reads, 3, "A failure is retried after 5 s, not on every request.");
  clock.now += 1;
  state.failing = false; state.row = row({ paywallMode: "maybe" });
  assert.equal((await service.current()).source, "last-good", "A row outside the reviewed shape counts as a failed read.");

  const cold = createSettingsService(scriptedDatabase({ failing: true }).database, { environment: null, now: () => clock.now });
  const none = await cold.current();
  assert.deepEqual([none.source, none.settings, accessMode(none)], ["unavailable", null, "free"],
    "With no good value, access resolves to free, so an outage never opens user content.");
});

test("audit details refuse images, full codes and user phones; owner settings may name the owner's numbers", () => {
  assert.deepEqual(auditDetails({ at: new Date("2026-10-19T07:00:00.000Z"), plan: "8b6f2c1e-4a3d-4f5e-9a1b-123456789012", reference: "C-7K2Q",
    changes: { mtnNumber: { from: null, to: OWNER_MTN }, paymentNote: { from: null, to: `Call ${OWNER_CONTACT}` } }, ending: "ending 456" }),
  { at: "2026-10-19T07:00:00.000Z", plan: "8b6f2c1e-4a3d-4f5e-9a1b-123456789012", reference: "C-7K2Q",
    changes: { mtnNumber: { from: null, to: OWNER_MTN }, paymentNote: { from: null, to: `Call ${OWNER_CONTACT}` } }, ending: "ending 456" });
  for (const [label, details] of [["a user phone", { account: "256700000101" }], ["a plus phone", { note: "paid from +256700000101" }],
    ["a phone in a list", { numbers: ["256700000101"] }], ["a full code", { code: "7K2Q-9MXA-4TPB" }], ["a code in text", { text: "code 7K2Q-9MXA-4TPB sent" }],
    ["image bytes", { image: Buffer.from([0xff, 0xd8]) }], ["typed bytes", { image: new Uint8Array(2) }], ["a class instance", { map: new Map() }]]) {
    assert.throws(() => auditDetails(details), UnsafeAuditDetailsError, label);
  }
});

test("plan ids never read as access codes, and owner text the audit would refuse is invalid before anything is read or written", async () => {
  // Lowercase UUIDs whose all-digit groups sit between dashes, as about 1 random plan id in 120 does.
  const ids = ["a0a91f8c-c12a-4408-8298-2803f2e10e62", "1dbb6a34-9058-4788-8390-6b0520d7f810", "bc53c263-f1d6-4547-9618-7968d7ebf028"];
  for (const id of [...ids, ...ids.map((id) => id.toUpperCase())]) assert.deepEqual(auditDetails({ from: [id], to: [id] }), { from: [id], to: [id] }, id);
  for (let sample = 0; sample < 20_000; sample++) auditDetails({ plan: randomUUID() });
  for (const text of ["code: 7K2Q-9MXA-4TPB", "#code=7K2Q-9MXA-4TPB", "(7K2Q-9MXA-4TPB).", "1234-5678-9012"]) {
    assert.throws(() => auditDetails({ text }), UnsafeAuditDetailsError, text);
  }
  assert.deepEqual(auditTextErrors({ name: "Promo 2025-2026-XMAS", durationDays: 1 }), { name: "Remove what reads as an access code: the owner audit never stores one." });
  assert.deepEqual(auditTextErrors({ name: "Call 256700000101" }), { name: "Remove what reads as a phone number: the owner audit never stores one." });
  assert.equal(auditTextErrors({ name: "Weekly", durationDays: 7, priceUgx: 5000 }), null);
  assert.equal(auditTextErrors({ paymentNote: `Call ${OWNER_CONTACT}` }, { ownerSetting: true }), null, "Owner settings may name the owner's numbers.");

  // Refused before the transaction, so the owner sees which field to change instead of "storage is unavailable".
  const untouched = { async query() { throw new Error("unexpected read"); }, async transaction() { throw new Error("unexpected write"); } };
  const plans = createPlansService(untouched);
  for (const outcome of [await plans.create("owner", { name: "Promo 2025-2026-XMAS", durationDays: 1, priceUgx: 1000 }),
    await plans.edit("owner", ids[2], { name: "Call 256700000101" })]) assert.deepEqual([outcome.status, Object.keys(outcome.errors)], ["invalid", ["name"]]);
  const saved = await createSettingsService(untouched, { environment: null }).save("owner", { paymentNote: "Ref 1234-5678-9012" },
    { password: null, async confirm() { throw new Error("unexpected password check"); } });
  assert.deepEqual([saved.status, Object.keys(saved.errors)], ["invalid", ["paymentNote"]]);
});

test("the sign-in audit writes owner sign-ins, sign-outs and counted refusals without credentials", async () => {
  const rows = [];
  const database = { query: async (run) => run({ ownerAuditEvent: { async create({ data }) { rows.push(data); } } }) };
  const audit = ownerSignInAudit(async () => ({ database }), "analytics", { now: () => Date.parse("2026-10-19T07:00:00.000Z") });
  await audit({ action: "sign-in", username: "owner" });
  await audit({ action: "sign-in-refused", reason: "locked" });
  await audit({ action: "sign-out", username: "owner" });
  assert.deepEqual(rows.map(({ at, actor, action, accountId, targetType, targetId, details }) => [at.toISOString(), actor, action, accountId, targetType, targetId, details]), [
    ["2026-10-19T07:00:00.000Z", "owner", "owner_signed_in", null, "owner-session", "analytics", { surface: "analytics" }],
    ["2026-10-19T07:00:00.000Z", "unverified", "owner_sign_in_refused", null, "owner-session", "analytics", { surface: "analytics", reason: "locked" }],
    ["2026-10-19T07:00:00.000Z", "owner", "owner_signed_out", null, "owner-session", "analytics", { surface: "analytics" }],
  ]);
  await ownerSignInAudit(async () => ({ database: null }), "admin")({ action: "sign-in", username: "owner" });
  assert.equal(rows.length, 3, "Without storage nothing is written and nothing throws.");
  await assert.rejects(writeOwnerAudit({ ownerAuditEvent: { async create() { throw new Error("unexpected write"); } } },
    { at: new Date(), actor: "owner", action: "settings_changed", targetType: "settings", targetId: "1", details: { payer: "256700000101" } }),
  UnsafeAuditDetailsError, "Unsafe details are refused before anything is written.");
});

test("plans take a name of at most 40 characters, 1-366 days and UGX 100-10,000,000; edits may send some fields", () => {
  assert.deepEqual(parsePlanFields({ name: "  Weekly ", durationDays: 7, priceUgx: 5000 }), { ok: true, fields: { name: "Weekly", durationDays: 7, priceUgx: 5000 } });
  assert.deepEqual(parsePlanFields({ name: "x".repeat(planRules.nameMaxLength), durationDays: 366, priceUgx: 10_000_000 }).ok, true);
  for (const plan of [{ name: "", durationDays: 7, priceUgx: 5000 }, { name: "x".repeat(41), durationDays: 7, priceUgx: 5000 },
    { name: "Daily", durationDays: 0, priceUgx: 1000 }, { name: "Daily", durationDays: 367, priceUgx: 1000 }, { name: "Daily", durationDays: 1.5, priceUgx: 1000 },
    { name: "Daily", durationDays: 1, priceUgx: 99 }, { name: "Daily", durationDays: 1, priceUgx: 10_000_001 }, { name: "Daily", durationDays: "1", priceUgx: 1000 },
    { name: "Daily", durationDays: 1, priceUgx: 1000, features: ["tips"] }, { name: "Daily" }]) {
    assert.equal(parsePlanFields(plan).ok, false, JSON.stringify(plan));
  }
  assert.deepEqual(parsePlanFields({ priceUgx: 20_000 }, { partial: true }), { ok: true, fields: { priceUgx: 20_000 } });
  assert.equal(parsePlanFields({}, { partial: true }).ok, false);
  assert.deepEqual([formatUgx(1000), formatUgx(10_000_000), formatPlanLength(1), formatPlanLength(30)], ["UGX 1,000", "UGX 10,000,000", "24 hours", "30 days"]);
});

test("settings are retained and permanent deletion stays inside its reviewed services", async () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const files = [];
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "generated") await walk(full); }
      else if (/\.(ts|tsx)$/u.test(entry.name)) files.push(full);
    }
  };
  await walk(root);
  assert.ok(files.length > 100, `scanned ${files.length} files`);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    const relative = path.relative(root, file).replaceAll(path.sep, "/");
    assert.doesNotMatch(text, /\bsubscriptionSettings\.delete(Many)?\(/u, file);
    assert.doesNotMatch(text, /DELETE\s+FROM\s+`?SubscriptionSettings\b/iu, file);
    if (!["server/members/plans.ts", "server/demo/subscription-reset.ts"].includes(relative)) {
      assert.doesNotMatch(text, /\bsubscriptionPlan\.delete(Many)?\(/u, file);
      assert.doesNotMatch(text, /DELETE\s+FROM\s+`?SubscriptionPlan\b/iu, file);
    }
    if (relative !== "server/admin/delete-user.ts") {
      assert.doesNotMatch(text, /\bownerAuditEvent\.delete(Many)?\(/u, file);
      assert.doesNotMatch(text, /DELETE\s+FROM\s+`?OwnerAuditEvent\b/iu, file);
    }
  }
});

test("settings answers: wrong-password locks are 429 with Retry-After, storage failures 503", async () => {
  const owner = { username: "owner", expiresAt: new Date() };
  const outcomes = [
    [{ status: "password-refused", check: { status: "locked", retryAfterSeconds: 600, newlyLocked: true, ownerUsername: true } }, 429, "locked"],
    [{ status: "password-refused", check: { status: "unavailable" } }, 503, "unavailable"],
    [new Error("Too many connections"), 503, "unavailable"],
  ];
  for (const [outcome, status, error] of outcomes) {
    const service = () => ({ async save() { if (outcome instanceof Error) throw outcome; return outcome; } });
    const { POST } = createSettingsHandlers({ service });
    const response = await POST({ owner, services: { database: {}, auth: null }, request: new Request("http://localhost:3000/api/admin/settings",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "save", changes: {}, password: "x" }) }) });
    assert.equal(response.status, status, error);
    assert.equal((await response.json()).error, error);
    if (status === 429) assert.equal(response.headers.get("retry-after"), "600");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("a committed save or mode switch answers saved even when the page data cannot be read again", async () => {
  const owner = { username: "owner", expiresAt: new Date() };
  const stored = settingsWith({ paywallMode: "on", updatedAt: "2026-10-19T07:00:00.000Z", updatedBy: "owner" });
  const readiness = [{ key: "privacy", message: "Publish the privacy notice" }];
  const saved = { status: "saved", settings: stored, businessReceiptEmailConfigured: true, changed: ["mtnMenuShortcut"], cleared: ["mtnMenuShortcut"] };
  for (const readable of [true, false]) {
    for (const body of [{ action: "mode", mode: "on" }, { action: "save", changes: { mtnMenuShortcut: null } }]) {
      const service = () => ({ async save() { return saved; }, async setMode() { return saved; },
        async overview() { if (!readable) throw new Error("Too many connections");
          return { settings: stored, businessReceiptEmailConfigured: true, source: "stored", checkoutReadiness: readiness }; } });
      const { POST } = createSettingsHandlers({ service });
      const response = await POST({ owner, services: { database: {}, auth: null }, request: new Request("http://localhost:3000/api/admin/settings",
        { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "203.0.113.8" }, body: JSON.stringify(body) }) });
      assert.equal(response.status, 200, `${body.action}, page data ${readable ? "read" : "unreadable"}`);
      const reply = await response.json();
      assert.equal(reply.businessReceiptEmailConfigured, true);
      assert.equal(Object.hasOwn(reply, "businessReceiptEmail"), false);
      assert.deepEqual([reply.settings, reply.changed, reply.cleared, reply.protectedFields, reply.diagnostics.address],
        [stored, ["mtnMenuShortcut"], ["mtnMenuShortcut"], [...protectedSettingFields], "unknown"]);
      assert.equal(reply.diagnostics.headers.find(header => header.name === "x-real-ip").value, "203.0.113.8",
        "The raw header remains a diagnostic, never authenticated transport provenance.");
      assert.deepEqual([reply.source, reply.checkoutReadiness], readable ? ["stored", readiness] : [undefined, undefined],
        "Requirements come only from a fresh read; the page keeps its own until a reload.");
    }
  }
});

test("an owner save exposes the private email only when that receipt setting can be read", async () => {
  const owner = { username: "owner", expiresAt: new Date(), memberAccountId: "verified-owner-account" };
  const businessReceiptEmail = "business-receipts@example.test";
  const saved = { status: "saved", settings: settingsWith(), businessReceiptEmailConfigured: true, changed: ["businessReceiptEmail"], cleared: [] };
  for (const receiptReadable of [true, false]) {
    const service = () => ({ async save() { return saved; }, async overview() { throw new Error("Overview unavailable"); },
      async readBusinessReceiptEmail() { if (!receiptReadable) throw new Error("Receipt setting unavailable"); return businessReceiptEmail; } });
    const { POST } = createSettingsHandlers({ service });
    const response = await POST({ owner, services: { database: {}, auth: null }, request: new Request("http://localhost:3000/api/admin/settings",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "save", changes: { businessReceiptEmail } }) }) });
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.equal(reply.businessReceiptEmailConfigured, true);
    assert.equal(reply.businessReceiptEmail, receiptReadable ? businessReceiptEmail : undefined);
    assert.deepEqual(reply.changed, ["businessReceiptEmail"]);
    assert.equal(JSON.stringify(reply.settings).includes(businessReceiptEmail), false);
  }
});

test("owner revenue periods use Kampala civil month/week boundaries",async()=>{
 const {revenueBounds}=await import("../src/server/admin/users.ts");
 const before=revenueBounds(Date.parse("2026-11-01T20:59:59Z"));assert.equal(before.week.toISOString(),"2026-10-25T21:00:00.000Z");
 const after=revenueBounds(Date.parse("2026-11-01T21:00:00Z"));assert.equal(after.week.toISOString(),"2026-11-01T21:00:00.000Z");assert.equal(after.month.toISOString(),"2026-10-31T21:00:00.000Z");
});
