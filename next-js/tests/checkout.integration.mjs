import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { paidDatabase } from "./helpers/paid-database.mjs";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";
import { createAuthenticatedTestSessions } from "./helpers/member-fixtures.mjs";
import { createCheckout } from "../src/server/members/checkout.ts";
import { createFlutterwaveWebhookHandler } from "../src/server/members/flutterwave-http.ts";
import { createFlutterwaveClient } from "../src/server/members/flutterwave.ts";
import { createSettingsService } from "../src/server/members/settings.ts";
import { createCheckoutReview } from "../src/server/admin/checkout-review.ts";
import { createReviewHandlers } from "../src/server/admin/codes-http.ts";
import { seedLegacyCheckout } from "./helpers/legacy-checkout-fixture.mjs";
import { createMembersPurge } from "../src/server/members/purge.ts";
import { createAccessCodes, createAccessPeriod, lockMemberAccount } from "../src/server/members/access-codes.ts";
import { silentPaymentNotifications } from "./helpers/payment-notification-fixtures.mjs";
import { jpeg } from "./helpers/payment-fixtures.mjs";

test("checkout accounting and concurrent receipt reconciliation on real MySQL", { timeout: 240_000 }, async t => {
  let fixture;
  try { fixture = await paidDatabase(); } catch (e) { if (!(e instanceof MysqlServerUnavailableError)) throw e; t.skip(e.message); return; }
  t.after(() => fixture.close());
  const { database, config } = fixture;
  let instant = Date.parse("2026-11-01T09:00:00Z"), phone = 100;
  const now = () => instant, at = new Date(instant), planId = randomUUID();
  await database.query(tx => tx.subscriptionSettings.create({ data: { id: 1, paywallMode: "on",
    mtnEnabled: true, mtnNumber: "256700000901", mtnName: "TEST MTN",
    airtelEnabled: true, airtelNumber: "256700000902", airtelName: "TEST AIRTEL", updatedAt: at, updatedBy: "test" } }));
  await database.query(tx => tx.subscriptionPlan.create({ data: { id: planId, name: "Weekly", durationDays: 7, priceUgx: 5000, active: true, sortOrder: 1, createdAt: at, updatedAt: at } }));
  const sessions = createAuthenticatedTestSessions({ database, config, now });
  const checkout = createCheckout({ database, config, now }), review = createCheckoutReview(database, now);
  async function member() { const signed = await sessions.signIn(`25670000${String(++phone).padStart(4, "0")}`, "unknown"); return sessions.verify(signed.token); }
  async function fund(who, credit = 0, days = 0) {
    if (credit) { const codes = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
      assert.equal((await codes.adjustCredit(who.accountId, credit, "Synthetic fixture", "test")).status, "saved"); }
    for (let i = 0; i < days; i++) await database.query(tx => tx.referralCredit.create({ data: { id: randomUUID(), accountId: who.accountId, referralId: randomUUID(), requestKey: randomUUID(), days: 1, kind: "award", createdAt: new Date(now()) } }));
  }
  const select = (patch = {}) => ({ purpose: "plan", planId, method: "mtn", walletUgx: 0, referralDays: 0, topUpUgx: 0, ...patch });
  async function submit(who, selection, requestKey = randomUUID()) {
    const quote = await checkout.quote(who, selection); assert.equal(quote.ok, true, quote.message);
    const saved = await checkout.confirm(who, selection, requestKey, quote.value.quoteKey, true);
    assert.equal(saved.ok, true, saved.message); return saved.value;
  }
  async function act(id, action) {
    const detail = await review.detail(id);
    return review.act(id, { revision: detail.revision, ...action }, "reviewer");
  }
  const verification = (detail, claim, amountUgx) => ({
    receiptId: claim.receipt.id, amountUgx, recipient: detail.receivingNumber, senderPhone: "256700000123",
    receivedAt: new Date(now()).toISOString(), transactionChecked: true, recipientChecked: true, successfulReceipt: true, senderChecked: true,
  });
  async function reviewWarnings(id, claim) {
    if (!claim.validation.reviewed) assert.equal((await act(id, {
      action: "review-evidence", claimId: claim.id, warningsChecked: true, reason: "Checked the original evidence and incoming account records",
    })).ok, true);
  }
  async function verify(id, amountUgx, index = 0) {
    const detail = await review.detail(id), claim = detail.claims.find(c => c.amountUgx === amountUgx && !c.receipt.verifiedAt) ?? detail.claims[index];
    await reviewWarnings(id, claim);
    return act(id, { action: "verify-receipt", ...verification(detail, claim, amountUgx) });
  }

  await t.test("Flutterwave links and verified payments remain idempotent across status changes and concurrent callbacks", async () => {
    const who = await member(), other = await member(), selection = select({ method: "flw" });
    const businessReceiptEmail = "merchant-receipts@example.test";
    const contactPageEmail = "public-help@example.test";
    const settings = createSettingsService(database, { now, environment: null });
    const ownerAuthorization = { password: null, sessionAuthorized: true, confirm: async () => assert.fail("The owner session already authorized the change") };
    assert.equal((await settings.save("test", { contactPageEmail, contactPageEmailVisible: true }, ownerAuthorization)).status, "saved");
    const checkoutUrl = "https://checkout-v2.dev-flutterwave.com/captcha/verify/2363:synthetic/transaction";
    let providerCreateCount = 0, providerVerifyCount = 0, verified = null;
    let holdChargeResponse = false;
    let finishCreate, beginCreate;
    const createEntered = new Promise(resolve => { beginCreate = resolve; });
    const checkoutCreated = new Promise(resolve => { finishCreate = resolve; });
    const provider = createFlutterwaveClient("synthetic-key", "sandbox", async (address, init) => {
      if (init.method === "POST") {
        assert.equal(address.href, "https://api.flutterwave.com/v3/charges?type=mobile_money_uganda");
        providerCreateCount++;
        beginCreate(JSON.parse(init.body));
        if (holdChargeResponse) await checkoutCreated;
        return Response.json({ status: "success", meta: { authorization: { mode: "redirect", redirect: checkoutUrl } } });
      }
      providerVerifyCount++;
      if (!verified) return new Response(null, { status: 404 });
      return Response.json({ status: "success", data: { id: verified.id, tx_ref: verified.reference,
        status: verified.status, amount: verified.amountUgx, charged_amount: verified.status === "successful" ? verified.amountUgx : 0,
        currency: verified.currency, created_at: verified.paidAt.toISOString() } });
    });
    const service = createCheckout({ database, config, now, flutterwave: { client: provider, checkoutReady: true, mode: "sandbox" } });
    assert.equal((await service.read(who)).flutterwaveAvailable, false);
    assert.equal((await service.quote(who, selection)).code, "provider-unavailable", "Public support email cannot enable a charge");
    assert.equal((await service.quote(who, select())).code, "payment-retired");
    assert.equal((await settings.save("test", { businessReceiptEmail }, ownerAuthorization)).status, "saved");
    const quote = await service.quote(who, selection);
    assert.equal(quote.ok, true, quote.message);
    assert.equal(JSON.stringify(quote).includes(businessReceiptEmail), false);
    assert.equal((await checkout.quote(who, selection)).ok, false, "Absent provider configuration cannot quote a charge");
    assert.equal((await service.quote(who, { ...selection, purpose: "topup", planId: null, topUpUgx: 5000 })).ok, true);
    assert.equal((await service.confirm(who, selection, randomUUID(), quote.value.quoteKey, true)).ok, false);
    const input = { selection, requestKey: randomUUID(), quoteKey: quote.value.quoteKey, confirmed: true,
      network: "mtn", returnTo: "/en/slips", origin: "http://localhost:3000" };
    assert.equal((await service.startFlutterwave(who, { ...input, network: "other" })).ok, false);
    assert.equal((await service.startFlutterwave(who, { ...input, confirmed: false })).ok, false);
    assert.equal((await service.startFlutterwave(who, { ...input, quoteKey: "stale" })).code, "quote-changed");
    assert.equal(providerCreateCount, 0);
    assert.equal(await database.query(tx => tx.paymentSubmission.count({ where: { requestKey: input.requestKey } })), 0);
    holdChargeResponse = true;
    const starting = service.startFlutterwave({ ...who, phone: other.phone }, input);
    const sent = await Promise.race([createEntered, starting.then(result => {
      if (!providerCreateCount) assert.fail(result.message ?? "Checkout did not reach Flutterwave");
      return null;
    })]);
    try {
      assert.ok(sent);
      assert.equal(sent.amount, 5000);
      assert.equal(sent.currency, "UGX");
      assert.equal(sent.email, businessReceiptEmail);
      assert.equal(sent.phone_number, `+${who.phone}`);
      assert.equal(sent.network, "MTN");
      const redirect = new URL(sent.redirect_url);
      assert.ok(redirect.pathname.startsWith(`/api/payments/flutterwave/return/${sent.tx_ref}.`));
      assert.equal(redirect.search, "");
      assert.equal((await service.startFlutterwave(who, input)).code, "provider-pending");
      assert.equal((await service.startFlutterwave(who, { ...input, requestKey: randomUUID() })).code, "provider-pending");
      assert.equal((await service.checkFlutterwave(other, sent.tx_ref)).ok, false);
      assert.equal(providerVerifyCount, 0);
    } finally { finishCreate(); }
    const started = await starting;
    assert.equal(started.ok, true, started.message);
    assert.equal(started.value.checkoutUrl, checkoutUrl);
    assert.equal(started.value.request.status, "provider-pending");
    assert.equal(JSON.stringify(started).includes(businessReceiptEmail), false);
    assert.equal((await service.startFlutterwave(who, input)).value.checkoutUrl, checkoutUrl);
    assert.equal(providerCreateCount, 1);
    const reference = started.value.request.id;
    const view = await service.read(who, reference);
    assert.equal(view.flutterwaveAvailable, true);
    assert.equal(JSON.stringify(view).includes(businessReceiptEmail), false);
    assert.equal(view.requests.find(row => row.id === reference).checkoutUrl, checkoutUrl);
    assert.equal((await service.read(other, reference)).requests.some(row => row.id === reference), false);
    for (const invalidEmail of [null, "invalid-mailbox"]) {
      // Simulate old or invalid stored data that the owner settings form itself would reject.
      await database.query(tx => tx.subscriptionSettings.update({ where: { id: 1 }, data: { businessReceiptEmail: invalidEmail } }));
      const disabled = await service.read(who, reference);
      assert.equal(disabled.flutterwaveAvailable, false);
      assert.equal(disabled.requests.find(row => row.id === reference).checkoutUrl, checkoutUrl, "An existing checkout can still be resumed");
      if (invalidEmail === null) assert.equal((await service.startFlutterwave(who, input)).value?.checkoutUrl, checkoutUrl,
        "Repeating an existing request returns its link");
      assert.equal((await service.quote(other, selection)).code, "provider-unavailable");
      const newKey = randomUUID();
      assert.equal((await service.startFlutterwave(other, { ...input, requestKey: newKey, email: "injected@example.test" })).code, "provider-unavailable");
      assert.equal(await database.query(tx => tx.paymentSubmission.count({ where: { requestKey: newKey } })), 0);
      assert.equal(providerCreateCount, 1);
    }
    assert.equal((await act(reference, { action: "approve-checkout" })).ok, false);
    const outcome = { id: "410001", reference, status: "successful", amountUgx: 5000, currency: "UGX", paidAt: new Date(now()) };
    for (const patch of [{ amountUgx: 4999 }, { amountUgx: 5001 }, { currency: "USD" }, { reference: randomUUID() }, { id: "410002" }, { status: "pending" }]) {
      verified = { ...outcome, ...patch };
      assert.equal((await service.reconcileFlutterwave(reference, outcome.id)).status, "provider-pending");
    }
    const count = () => database.query(tx => tx.accessCode.count({ where: { accountId: who.accountId, paymentSubmissionId: reference } }));
    assert.equal(await count(), 0);
    verified = { ...outcome, status: "cancelled" };
    assert.equal((await service.reconcileFlutterwave(reference)).status, "cancelled");
    assert.equal((await service.read(who, reference)).requests.find(row => row.id === reference).checkoutUrl, null);
    verified = { ...outcome, status: "failed" };
    assert.equal((await service.checkFlutterwave(who, reference)).value.status, "rejected");
    assert.equal(await count(), 0);
    verified = outcome;
    const webhookUrl = "https://test.example.test/api/payments/flutterwave/webhook";
    const webhookSecret = "synthetic-webhook-secret";
    const webhook = createFlutterwaveWebhookHandler({
      services: async () => ({ checkout: service }),
      configuration: () => ({ webhookUrl: { read: () => webhookUrl }, webhookSecret: { read: () => webhookSecret } }),
    });
    const deliver = () => webhook(new Request(webhookUrl, { method: "POST", headers: { "verif-hash": webhookSecret },
      body: JSON.stringify({ "event.type": "charge.completed", txRef: reference, id: outcome.id }) }));
    const approvals = await Promise.all([deliver(), deliver()]);
    assert.deepEqual(approvals.map(response => response.status), [200, 200]);
    assert.equal((await deliver()).status, 200);
    assert.equal(await count(), 1);
    assert.equal(await database.query(tx => tx.paymentReceipt.count({ where: { provider: "flw", allocatedSubmissionId: reference } })), 1);
    const approved = (await service.read(who, reference)).requests.find(row => row.id === reference);
    assert.equal(approved.status, "approved");
    assert.equal(approved.checkoutUrl, null);
    assert.equal((await createAccessCodes({ database, now }).subscriptionStatus(who)).activeUntil, new Date(now() + 7 * 86_400_000).toISOString());
  });
  await t.test("remembered provider follows the latest approved subscription, including legacy payments", async () => {
    const who = await member(), other = await member();
    let sequence = 0;
    const historyStart = now() - 86_400_000;
    async function history(patch = {}) {
      const reference = `H${String(++sequence).padStart(3, "0")}`;
      const decidedAt = new Date(historyStart + sequence * 60_000);
      return database.query(tx => tx.paymentSubmission.create({ data: {
        id: randomUUID(), reference, source: "checkout", accountId: who.accountId, workflowVersion: 2,
        purpose: "plan", planId, planName: "Weekly", durationDays: 7, priceUgx: 5000,
        method: "airtel", claimedNetwork: "airtel", claimedAmountUgx: 5000,
        status: "approved", submittedAt: decidedAt, decidedAt, decidedBy: "test", amountReceivedUgx: 5000,
        ...patch,
      } }));
    }
    assert.equal((await checkout.read(who)).lastMethod, null);
    await history({ source: "report", workflowVersion: 1, method: null, network: "mtn", approvedTxnKey: "mtn:HISTORYMTN001" });
    assert.equal((await checkout.read(who)).lastMethod, "mtn", "Legacy approval uses its verified network, not the claimed provider");

    await history({ purpose: "topup", planId: null, planName: "Account credit", durationDays: null });
    await history({ method: "wallet", claimedNetwork: "wallet", network: "airtel", walletUgx: 5000, amountReceivedUgx: 0 });
    await history({ purpose: "referral", planId: null, planName: "Referral days", durationDays: 0, priceUgx: 0,
      method: "referral", claimedNetwork: "referral", referralDays: 3, claimedAmountUgx: 0, amountReceivedUgx: 0 });
    for (const status of ["pending", "superseded", "rejected", "reversed", "remaining", "disputed", "correction", "reconfirm", "cancelled"]) {
      await history({ status });
    }
    await history({ reversedAt: new Date(now()) });
    await history({ accountId: other.accountId });
    assert.equal((await checkout.read(who)).lastMethod, "mtn", "Other purposes, unsuccessful reports, reversals and other accounts do not change the subscription preference");
    assert.equal((await checkout.read(other)).lastMethod, "airtel");

    const airtel = await history();
    assert.equal((await checkout.read(who)).lastMethod, "airtel");
    await history({ method: "mtn", claimedNetwork: "mtn", decidedAt: new Date(airtel.decidedAt.getTime() - 1) });
    assert.equal((await checkout.read(who)).lastMethod, "airtel", "Approval time takes precedence over report time");
    await history({ method: "mtn", claimedNetwork: "mtn", submittedAt: new Date(historyStart) });
    assert.equal((await checkout.read(who)).lastMethod, "mtn", "A later approval updates the preference even for an older report");

    const fresh = await member();
    await history({ accountId: fresh.accountId, purpose: "topup", planId: null, planName: "Account credit", durationDays: null });
    assert.equal((await checkout.read(fresh)).lastMethod, null, "A top-up alone does not establish a subscription provider");
  });
  await t.test("wallet and referral purchases are explicit, immediate and idempotent", async () => {
    const who = await member(); await fund(who, 5000, 3);
    const selection = select({ method: "wallet", walletUgx: 5000, referralDays: 1 }), key = randomUUID();
    const quote = await checkout.quote(who, selection);
    assert.equal((await checkout.confirm(who, selection, key, quote.value.quoteKey, false)).ok, false);
    assert.equal((await checkout.read(who)).availableWalletUgx, 5000);
    const results = await Promise.all([1, 2].map(() => checkout.confirm(who, selection, key, quote.value.quoteKey, true)));
    assert.ok(results.every(r => r.ok)); assert.equal(results[0].value.id, results[1].value.id);
    assert.equal(results[0].value.status, "approved");
    assert.equal(Date.parse(results[0].value.endsAt) - now(), 8 * 86_400_000);
    const redeemed = await submit(who, select({ purpose: "referral", planId: null, method: "referral", referralDays: 2 }));
    assert.equal(redeemed.status, "approved"); assert.equal(redeemed.priceUgx, 0);
    assert.equal(Date.parse(redeemed.endsAt) - now(), 10 * 86_400_000);
    assert.equal((await checkout.read(who)).availableReferralDays, 0);
  });
  await t.test("paid access override opens checkout only for the selected account and is rechecked before purchase", async () => {
    const selected = await member(), other = await member();
    await fund(selected, 5000);
    await fund(other, 5000);
    const selection = select({ method: "wallet", walletUgx: 5000 });
    const setMode = paywallMode => database.query(tx => tx.subscriptionSettings.update({ where: { id: 1 }, data: { paywallMode } }));
    const setOverride = paidAccessOverride => database.query(tx => tx.memberAccount.update({ where: { id: selected.accountId }, data: { paidAccessOverride } }));
    await setMode("off");
    try {
      await setOverride(true);
      const quoted = await checkout.quote(selected, selection);
      assert.equal(quoted.ok, true, quoted.message);
      assert.equal((await checkout.quote(other, selection)).ok, false);
      await setOverride(false);
      const key = randomUUID();
      const revoked = await checkout.confirm({ ...selected, paidAccessOverride: true }, selection, key, quoted.value.quoteKey, true);
      assert.deepEqual(revoked, { ok: false, message: "Subscriptions are not open yet." });
      assert.equal((await checkout.read(selected)).availableWalletUgx, 5000);
      await setOverride(true);
      const purchased = await checkout.confirm(selected, selection, key, quoted.value.quoteKey, true);
      assert.equal(purchased.ok, true, purchased.message);
      assert.equal(purchased.value.status, "approved");
      assert.equal((await checkout.read(other)).availableWalletUgx, 5000);

      const providerCharges = [];
      const checkoutUrl = "https://checkout-v2.dev-flutterwave.com/captcha/verify/2363:synthetic-override/transaction";
      const client = createFlutterwaveClient("synthetic-key", "sandbox", async (_address, init) => {
        providerCharges.push(JSON.parse(init.body));
        return Response.json({ status: "success", meta: { authorization: { mode: "redirect", redirect: checkoutUrl } } });
      });
      const hosted = createCheckout({ database, config, now, flutterwave: { client, checkoutReady: true, mode: "sandbox" } });
      const hostedSelection = select({ method: "flw" });
      const settings = createSettingsService(database, { now, environment: null });
      const authorized = { password: null, sessionAuthorized: true, confirm: async () => assert.fail() };
      assert.equal((await settings.save("test", { businessReceiptEmail: "original-receipts@example.test" }, authorized)).status, "saved");
      const hostedQuote = await hosted.quote(selected, hostedSelection);
      assert.equal(hostedQuote.ok, true, hostedQuote.message);
      const businessReceiptEmail = "replacement-receipts@example.test";
      assert.equal((await settings.save("test", { businessReceiptEmail }, authorized)).status, "saved");
      const request = { selection: hostedSelection, requestKey: randomUUID(), quoteKey: hostedQuote.value.quoteKey, confirmed: true,
        email: "injected@example.test", network: "airtel", returnTo: "/en/slips", origin: "http://localhost:3000" };
      assert.equal((await hosted.startFlutterwave(other, request)).code, "provider-unavailable");
      const started = await hosted.startFlutterwave(selected, request);
      assert.equal(started.ok, true, started.message);
      assert.equal(started.value.checkoutUrl, checkoutUrl);
      assert.equal(providerCharges.length, 1);
      assert.equal(providerCharges[0].network, "AIRTEL");
      assert.equal(providerCharges[0].phone_number, `+${selected.phone}`);
      assert.equal(providerCharges[0].email, businessReceiptEmail, "Start uses the current private address even when a client supplies another");
      assert.equal(JSON.stringify(started).includes(businessReceiptEmail), false);
    } finally {
      await setMode("on");
    }
  });
  await t.test("an exact older manual request stays available to its holder", async () => {
    const who = await member(), other = await member();
    const selected = await seedLegacyCheckout(database, { who, planId, at, status: "cancelled", image: jpeg() });
    const row = await database.query(tx => tx.paymentSubmission.findUniqueOrThrow({ where: { id: selected.id } }));
    await database.query(tx => tx.paymentSubmission.createMany({ data: Array.from({ length: 20 }, (_, index) => ({
      ...row, id: randomUUID(), requestKey: null, reference: `0Q${String(index).padStart(2, "0")}`,
      submittedAt: new Date(+row.submittedAt + index + 1),
    })) }));
    assert.equal((await checkout.read(who)).requests.some(request => request.id === selected.id), false);
    const exact = (await checkout.read(who, selected.id)).requests.find(request => request.id === selected.id);
    assert.equal(exact.status, "cancelled");
    assert.equal(exact.receipts[0].transactionId, selected.transactionId);
    assert.equal(exact.decisionActor, "member");
    const ownerContext = { services: { database }, owner: { username: "reviewer" } };
    const handlers = createReviewHandlers();
    const read = (suffix = "") => new Request(`http://localhost/api/admin/payments/${selected.id}${suffix}`);
    const record = await handlers.GET({ ...ownerContext, request: read() });
    const detail = await record.json();
    assert.equal(detail.receivingNumber, selected.receivingNumber);
    assert.equal(detail.claims[0].receipt.transactionId, selected.transactionId);
    assert.equal(detail.events[0].action, "cancelled");
    const imageResponse = await handlers.screenshot({ ...ownerContext, request: read(`/screenshot?claimId=${detail.claims[0].id}`) });
    assert.equal(imageResponse.status, 200);
    assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), jpeg());
    assert.equal((await checkout.read(other, selected.id)).requests.some(request => request.id === selected.id), false);
  });
  await t.test("concurrent distinct wallet confirmations cannot spend the same funds twice", async () => {
    const who = await member(); await fund(who, 5000);
    const selection = select({ method: "wallet", walletUgx: 5000 }), quote = await checkout.quote(who, selection);
    const results = await Promise.all([1, 2].map(() => checkout.confirm(who, selection, randomUUID(), quote.value.quoteKey, true)));
    assert.equal(results.filter(r => r.ok).length, 1); assert.equal((await checkout.read(who)).availableWalletUgx, 0);
    assert.equal(await database.query(tx => tx.accessCode.count({ where: { accountId: who.accountId } })), 1);
  });
  await t.test("legacy wallet purchases respect external reservations", async () => {
    const who = await member(); await fund(who, 5000);
    const request = await seedLegacyCheckout(database, { who, planId, at, walletUgx: 4000 });
    const codes = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
    const denied = await codes.purchaseWithCredit(who, { planId, requestKey: randomUUID(), accepted: true });
    assert.equal(denied.status, "insufficient");
    assert.equal((await act(request.id, { action: "reject-checkout", reason: "No matching payment" })).ok, true);
    assert.equal((await codes.purchaseWithCredit(who, { planId, requestKey: randomUUID(), accepted: true })).status, "created");
  });
  await t.test("renewal starts at the existing expiry including historical earned access, without counting it twice", async () => {
    const who = await member(); await fund(who, 5000, 1);
    const reward = await database.transaction(async tx => createAccessPeriod(tx, await lockMemberAccount(tx, who.accountId), {
      source: "referral", planName: "Historical earned day", durationDays: 1, priceUgx: 0, amountReceivedUgx: 0,
    }, "historical-fixture", new Date(now())));
    const request = await submit(who, select({ method: "wallet", walletUgx: 5000, referralDays: 1 }));
    const code = await database.query(tx => tx.accessCode.findUniqueOrThrow({ where: { paymentSubmissionId: request.id } }));
    assert.equal(+code.startsAt, +reward.endsAt); assert.equal(Date.parse(request.endsAt), +reward.endsAt + 8 * 86_400_000);
    const codes = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
    await codes.manual({ phone: who.phone, durationDays: 2, amountReceivedUgx: 0, note: "Synthetic later manual grant" }, "test");
    const last = await database.query(tx => tx.accessCode.findFirst({ where: { accountId: who.accountId, revokedAt: null }, orderBy: { endsAt: "desc" } }));
    assert.equal(+last.endsAt, +reward.endsAt + 10 * 86_400_000);
  });
  await t.test("pending evidence leaves the trial available, and approved paid access forfeits or follows it", async () => {
    const codes = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
    for (const method of ["mtn", "airtel"]) {
      const who = await member(), activateFirst = method === "airtel";
      await database.query(tx => tx.memberAccount.update({ where: { id: who.accountId }, data: { trialEligibleAt: new Date(now()) } }));
      const request = await seedLegacyCheckout(database, { who, planId, at, method });
      const beforePayment = await checkout.read(who, request.id);
      assert.equal(beforePayment.requests.find(row => row.id === request.id)?.status, "pending");
      assert.deepEqual((await codes.subscriptionStatus(who)).trial, { state: "available" });
      const trial = activateFirst ? await codes.activateTrial(who) : null;
      if (activateFirst) {
        assert.equal(trial.state, "active");
        await database.transaction(async tx => createAccessPeriod(tx, await lockMemberAccount(tx, who.accountId), {
          source: "referral", planName: "Earned day", durationDays: 1, priceUgx: 0, amountReceivedUgx: 0,
        }, "test", new Date(now())));
        await fund(who, 0, 1);
        const redemption = await submit(who, select({ purpose: "referral", planId: null, method: "referral", referralDays: 1 }));
        assert.equal(redemption.status, "approved");
      }
      assert.equal((await verify(request.id, 5000)).ok, true);
      assert.equal((await codes.subscriptionStatus(who)).trial.state, activateFirst ? "active" : "available");
      assert.equal((await act(request.id, { action: "approve-checkout" })).ok, true);
      const paid = await database.query(tx => tx.accessCode.findUniqueOrThrow({ where: { paymentSubmissionId: request.id } }));
      assert.equal(+paid.startsAt, trial ? Date.parse(trial.endsAt) : now());
      assert.equal(+paid.endsAt - +paid.startsAt, 7 * 86_400_000);
      if (trial) {
        const earned = await database.query(tx => tx.accessCode.findMany({ where: { accountId: who.accountId, priceUgx: 0, source: { not: "trial" } }, orderBy: { startsAt: "asc" } }));
        assert.deepEqual(earned.map(code => [+code.startsAt - +paid.endsAt, +code.endsAt - +code.startsAt]), [[0, 86_400_000], [86_400_000, 86_400_000]]);
      } else {
        assert.deepEqual((await codes.subscriptionStatus(who)).trial, { state: "forfeited" });
        assert.deepEqual(await codes.activateTrial(who), { state: "unavailable" });
      }
    }
  });
  await t.test("retention removes closed evidence while preserving disputed and verified-unallocated funds", async () => {
    const closed = await member(), held = await member(), disputed = await member();
    const a = await seedLegacyCheckout(database, { who: closed, planId, at, image: jpeg() });
    const b = await seedLegacyCheckout(database, { who: held, planId, at, image: jpeg() });
    const c = await seedLegacyCheckout(database, { who: disputed, planId, at, image: jpeg() });
    await verify(a.id, 5000); await act(a.id, { action: "approve-checkout" });
    await verify(b.id, 5000); await act(b.id, { action: "reject-checkout", reason: "Held for reconciliation" });
    await act(c.id, { action: "mark-disputed", reason: "Ownership requires provider reconciliation" });
    const oldClaim = (await review.detail(a.id)).claims[0].id;
    const heldClaim = (await review.detail(b.id)).claims[0].id;
    const disputedClaim = (await review.detail(c.id)).claims[0].id;
    instant += 100 * 86_400_000;
    assert.equal((await createMembersPurge(database, now).run()).claimed, true);
    assert.equal(await review.image(a.id, oldClaim), null);
    assert.ok(await review.image(b.id, heldClaim)); assert.ok(await review.image(c.id, disputedClaim));
    assert.equal((await review.detail(b.id)).claims[0].receipt.allocatedSubmissionId, null);
  });
});
