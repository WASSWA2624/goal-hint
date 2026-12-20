import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { paidDatabase } from "./helpers/paid-database.mjs";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";
import { createAuthenticatedTestSessions } from "./helpers/member-fixtures.mjs";
import { silentPaymentNotifications } from "./helpers/payment-notification-fixtures.mjs";
import { createReviewHandlers } from "../src/server/admin/codes-http.ts";
import { createUsers } from "../src/server/admin/users.ts";
import { createAccessCodes } from "../src/server/members/access-codes.ts";
import { createCheckout } from "../src/server/members/checkout.ts";
import { createCheckoutHandlers } from "../src/server/members/checkout-http.ts";
import { createFlutterwaveClient } from "../src/server/members/flutterwave.ts";
import { createFlutterwaveReturnHandler } from "../src/server/members/flutterwave-http.ts";
import { memberCookieName } from "../src/server/members/member-sessions.ts";
import { createYoolaMessaging } from "../src/server/members/yoola-messaging.ts";
import { termsNotice } from "../src/domain/terms-notice.ts";

const paymentCodeLifetimeMs = 24 * 60 * 60 * 1000;

test("automatic checkout on isolated MySQL", { timeout: 600_000 }, async t => {
  let fixture;
  try { fixture = await paidDatabase(); }
  catch (error) {
    if (!(error instanceof MysqlServerUnavailableError)) throw error;
    t.skip(error.message);
    return;
  }
  t.after(() => fixture.close());
  t.diagnostic("isolated MySQL migrations and application grants are ready");
  const { database, config, root } = fixture;
  let time = Date.parse("2026-12-10T09:00:00Z"), number = 100, nextTransaction = 2000;
  const now = () => time, at = new Date(time);
  const pass = minutes => { time += minutes * 60_000; };
  const authorization = "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/synthetic";
  const sessions = createAuthenticatedTestSessions({ database, config, now });
  async function member(phone = `256772001${++number}`) {
    return sessions.verify((await sessions.signIn(phone, "unknown")).token);
  }
  async function fund(account, amountUgx) {
    const service = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
    assert.equal((await service.adjustCredit(account.accountId, amountUgx, "Checkout fixture", "test")).status, "saved");
  }
  async function successful(result) {
    const outcome = await result;
    assert.equal(outcome.ok, true, outcome.message);
    return outcome.value;
  }
  const start = (selection, quote, network = "mtn", requestKey = randomUUID()) => ({
    selection, requestKey, quoteKey: quote.quoteKey, confirmed: true, ...(selection.purpose === "topup" ? { network } : {}), origin: "http://localhost:3000",
  });
  const verified = new Map(), charges = [], messages = [];
  const referenceMissing = { status: "error", message: "No transaction was found for this id", data: null };
  let deliveryFails = false, smsDelayMs = 0, transportInterrupted = false, chargeRejected = false, verificationFailure = null;
  const sms = createYoolaMessaging({ env: { YOOLA_SMS_API_KEY: "fixture" }, fetch: async (url, init) => {
    assert.equal(url, "https://yoolasms.com/api/v1/send");
    const message = JSON.parse(init.body);
    if (deliveryFails) return Response.json({ status: "failed" }, { status: 503 });
    time += smsDelayMs;
    messages.push({ phone: message.phone, code: message.message.match(/\b\d{6}\b/u)?.[0], text: message.message });
    return Response.json({ status: "queued" });
  } });
  const client = createFlutterwaveClient("fixture", "sandbox", async (url, init) => {
    if (init.method === "POST") {
      const payload = JSON.parse(init.body);
      assert.equal(payload.payment_options, "card");
      charges.push({ ...payload, amount: Number(payload.amount), phone_number: payload.customer.phone_number });
      if (transportInterrupted) throw new Error("Interrupted fixture transport");
      if (chargeRejected) return Response.json({ status: "error", message: "Authorization required", data: null }, { status: 401 });
      return Response.json({ status: "success", data: { link: authorization } });
    }
    const result = verified.get(url.searchParams.get("tx_ref"))
      ?? [...verified.values()].find(record => url.pathname === `/v3/transactions/${record.id}/verify`);
    if (result) return Response.json({ status: "success", data: result });
    if (verificationFailure) return Response.json(verificationFailure.body, { status: verificationFailure.status });
    return new Response(null, { status: 404 });
  });
  const checkout = createCheckout({ database, config, sms, now,
    shulekeeper: { checkoutReady: true, mode: "sandbox", client: { async create({ reference, amountUgx, phone }) {
      charges.push({ tx_ref: reference, amount: amountUgx, phone_number: "+" + phone });
      return "sk-" + reference;
    } } },
    flutterwave: { client, checkoutReady: true, mode: "sandbox", markets: { merchantId: "501" } } });
  const plans = [["Starter", 1100], ["Basic", 2200], ["Pro", 5500]].map(([name, priceUgx], index) =>
    ({ id: randomUUID(), name, priceUgx, sortOrder: index + 1, durationDays: 7, active: true, createdAt: at, updatedAt: at }));
  await database.query(tx => tx.subscriptionSettings.create({ data: { id: 1, paywallMode: "on", paymentRoutes: ["UG:registered", "UG:alternate", "UG:card"], updatedAt: at, updatedBy: "test" } }));
  await database.query(tx => tx.subscriptionPlan.createMany({ data: plans }));
  await root.query("UPDATE SubscriptionSettings SET businessReceiptEmail = 'receipts@example.test' WHERE id = 1");

  const selection = (plan = plans[0], patch = {}) => ({
    purpose: "plan", planId: plan.id, method: "flw", payerRoute: "card", topUpUgx: 0, walletUgx: 0, referralDays: 0, ...patch,
  });
  const inputFor = async (who, choice, network) => start(choice, await successful(checkout.quote(who, choice)), network);
  const verifyCode = (who, input, challengeId, code = messages.at(-1)?.code) =>
    checkout.verifyFlutterwaveCode(who, input, { challengeId, code });
  const deliver = async (who, { selection, requestKey, quoteKey, network, origin }, phone) =>
    successful(checkout.sendFlutterwaveCode(who, { selection, requestKey, quoteKey, network, origin }, phone));
  function providerRecord(request, patch = {}) {
    const verifiedRecord = { id: ++nextTransaction, tx_ref: request.id, status: "successful", amount: request.amountToSend,
      charged_amount: request.amountToSend, currency: "UGX", account_id: 501, payment_type: "card", ...patch };
    verified.set(request.id, verifiedRecord);
    return verifiedRecord;
  }
  const paymentRows = id => database.query(async tx => ({
    receipt: await tx.paymentReceipt.findMany({ where: { intendedSubmissionId: id } }),
    period: await tx.accessCode.count({ where: { paymentSubmissionId: id } }),
    entries: await tx.walletEntry.findMany({ where: { OR: [{ paymentSubmissionId: id }, { accessCode: { paymentSubmissionId: id } }] },
      select: { kind: true, amountUgx: true } }),
    row: await tx.paymentSubmission.findUniqueOrThrow({ where: { id } }),
  }));

  await t.test("all catalogue totals, route switching, and hosted card base checkout", async () => {
    const who = await member();
    const otherCountry = await member("254712000123");
    const availability = await checkout.read(otherCountry);
    assert.equal(availability.flutterwaveAvailable, false);
    assert.equal(availability.registeredPayerAvailable, false);
    assert.equal(availability.alternatePayerAvailable, false);
    assert.equal((await checkout.quote(otherCountry, selection(plans[0], { payerRoute: "alternate" }))).code, "payer-unavailable");
    for (const plan of plans) {
      const base = await successful(checkout.quote(who, selection(plan)));
      const alternate = await successful(checkout.quote(who, selection(plan, { payerRoute: "alternate" })));
      assert.equal(base.totalUgx, plan.priceUgx);
      assert.equal(alternate.priceUgx, plan.priceUgx);
      assert.equal(alternate.totalUgx, plan.priceUgx + 100);
      assert.equal((await successful(checkout.quote(who, selection(plan)))).quoteKey, base.quoteKey);
      assert.notEqual(alternate.quoteKey, base.quoteKey);
    }
    const input = await inputFor(who, selection());
    assert.equal((await checkout.startFlutterwave(who, { ...input, confirmed: false })).ok, false);
    assert.equal(charges.length, 0);
    const { request } = await successful(checkout.startFlutterwave(who, input));
    assert.equal(charges.at(-1).phone_number, `+${who.phone}`);
    assert.equal(charges.at(-1).amount, 1100);
    assert.equal(messages.length, 0);
    assert.equal(request.maskedPayerPhone, `ending ${who.phone.slice(-3)}`);
    assert.equal(JSON.stringify(request).includes(who.phone), false);
    providerRecord(request);
    await checkout.checkFlutterwave(who, request.id);
    assert.equal((await paymentRows(request.id)).period, 1);
  });

  await t.test("both checkout HTTP routes create independent payments while earlier requests are pending", async () => {
    const { token } = await sessions.signIn(`256772001${++number}`, "unknown");
    const who = await sessions.verify(token);
    await fund(who, 2200);
    const { GET, POST } = createCheckoutHandlers(async () => ({
      config, sessions, checkout, settings: { settings: { paywallMode: "on" } },
    }));
    const url = "http://localhost/api/account/checkout";
    const headers = { cookie: `${memberCookieName(false)}=${token}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
    async function post(payload, status = 200) {
      const response = await POST(new Request(url, { method: "POST", headers, body: JSON.stringify(payload) }));
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      return body;
    }
    async function get(query = "") {
      const response = await GET(new Request(url + query, { headers }));
      assert.equal(response.status, 200);
      return response.json();
    }
    async function attempt(choice, network = "mtn") {
      const quote = await post({ action: "quote", selection: choice });
      return start(choice, quote, network);
    }

    const before = charges.length;
    const earlier = await attempt(selection(plans[1], { walletUgx: 1100 }));
    try {
      transportInterrupted = true;
      assert.equal((await post({ action: "start-flutterwave", ...earlier }, 409)).code, "provider-pending");
    } finally { transportInterrupted = false; }
    const earlierId = charges.at(-1).tx_ref;
    assert.equal((await post({ action: "start-flutterwave", ...earlier }, 409)).code, "provider-pending");
    assert.equal(charges.length, before + 1);
    assert.deepEqual(await get("?scope=purchase"), { availableWalletUgx: 1100, availableReferralDays: 0,
      country: "UG", currency: "UGX", cardAvailable: true, flutterwaveAvailable: true, shulekeeperAvailable: true, registeredPayerAvailable: true, alternatePayerAvailable: true });

    const registered = await attempt(selection(plans[2], { walletUgx: 1100 }));
    const registeredStarted = await post({ action: "start-flutterwave", ...registered });
    assert.equal(registeredStarted.request.planName, "Pro");
    assert.equal(registeredStarted.request.priceUgx, 5500);
    assert.equal(registeredStarted.request.amountToSend, 4400);
    assert.deepEqual(await post({ action: "start-flutterwave", ...registered }), registeredStarted);
    assert.deepEqual(await post({ action: "start-flutterwave", ...registered, network: "airtel" }), registeredStarted);
    assert.equal((await get("?scope=purchase")).availableWalletUgx, 0);
    await post({ action: "quote", selection: selection(plans[2], { walletUgx: 1100 }) }, 409);

    const alternate = await attempt(selection(plans[2], { payerRoute: "alternate" }), "airtel");
    const phone = "256752001330";
    const { challengeId } = await post({ action: "flutterwave-send-code", ...alternate, phone });
    assert.equal(messages.at(-1).phone, phone);
    const code = messages.at(-1).code, wrong = code === "000000" ? "111111" : "000000";
    assert.equal((await post({ action: "flutterwave-verify-code", ...alternate, challengeId, code: wrong }, 409)).code, "invalid-code");
    assert.equal(charges.length, before + 2);
    const approvedCode = { action: "flutterwave-verify-code", ...alternate, challengeId, code };
    const alternateStarted = await post(approvedCode);
    assert.equal(alternateStarted.request.priceUgx, 5500);
    assert.equal(alternateStarted.request.amountToSend, 5600);
    assert.deepEqual(await post(approvedCode), alternateStarted);
    assert.equal((await post({ action: "flutterwave-send-code", ...alternate, phone }, 409)).code, "provider-pending");

    const registeredId = registeredStarted.request.id, alternateId = alternateStarted.request.id;
    assert.equal(new Set([earlierId, registeredId, alternateId]).size, 3);
    assert.deepEqual(charges.slice(before).map(charge => [charge.tx_ref, charge.phone_number, charge.amount]), [
      [earlierId, `+${who.phone}`, 1100], [registeredId, `+${who.phone}`, 4400], [alternateId, `+${phone}`, 5600],
    ]);
    assert.deepEqual(Object.fromEntries((await get()).requests.map(request => [request.id, request.status])),
      { [earlierId]: "provider-pending", [registeredId]: "provider-pending", [alternateId]: "provider-pending" });
    providerRecord(registeredStarted.request);
    assert.equal((await post({ action: "check-flutterwave", id: registeredId })).status, "approved");
    for (const id of [earlierId, alternateId]) {
      const account = await get(`?payment=${id}`);
      assert.equal(account.requests.find(request => request.id === id).status, "provider-pending");
    }
    assert.equal((await paymentRows(earlierId)).row.reservationActive, true);
    const codes = createAccessCodes({ database, now, notifications: silentPaymentNotifications });
    const numberChange = await codes.changeNumber(who.accountId, { newPhone: "256752001331", verifiedBy: "old-number" }, "owner");
    assert.equal(numberChange.status, "invalid");
    assert.match(numberChange.message, /Resolve open payment requests/u);
    const erasure = await createUsers(database, now, config).action(who.accountId, "erase", undefined, "owner");
    assert.equal(erasure.status, "refused");
    assert.match(erasure.message, /Resolve the pending provider payment/u);
  });

  await t.test("session- and attempt-bound code starts one exact split charge and grants one period", async () => {
    const who = await member(), other = await member();
    await fund(who, 750);
    const before = charges.length;
    const registered = await successful(checkout.quote(who, selection(plans[1], { walletUgx: 750 })));
    assert.equal(registered.amountToSend, 1450);
    const input = await inputFor(who, selection(plans[1], { payerRoute: "alternate", walletUgx: 750 }), "airtel");
    const phone = "256752001201", challenge = await deliver(who, input, phone);
    assert.equal(messages.at(-1).phone, phone);
    assert.equal(challenge.maskedPhone, "ending 201");
    assert.equal(JSON.stringify(challenge).includes(phone), false);
    for (const confirmed of [undefined, false, "true"]) {
      const notAccepted = await verifyCode(who, { ...input, confirmed }, challenge.challengeId);
      assert.equal(notAccepted.ok, false);
      assert.match(notAccepted.message, /terms/i);
    }
    assert.equal(charges.length, before);
    const pendingChallenge = await database.query(tx => tx.checkoutPayerChallenge.findUniqueOrThrow({ where: { id: challenge.challengeId } }));
    assert.equal(pendingChallenge.attempts, 0);
    const noPayment = await database.query(tx => tx.paymentSubmission.count({ where: { requestKey: input.requestKey } }));
    assert.equal(noPayment, 0);
    assert.equal((await checkout.startFlutterwave(who, input)).code, "invalid-code");
    assert.equal((await verifyCode(other, input, challenge.challengeId)).ok, false);
    assert.equal((await verifyCode({ ...who, tokenHash: other.tokenHash }, input, challenge.challengeId)).ok, false);
    assert.equal((await verifyCode(who, { ...input, requestKey: randomUUID() }, challenge.challengeId)).code, "invalid-code");
    const wrong = messages.at(-1).code === "000000" ? "111111" : "000000";
    assert.equal((await verifyCode(who, input, challenge.challengeId, wrong)).code, "invalid-code");
    assert.equal(charges.length, before);
    pass(1);
    const { request } = await successful(verifyCode(who, input, challenge.challengeId));
    const acceptedPayment = (await paymentRows(request.id)).row;
    assert.equal(+acceptedPayment.acceptedAt, now());
    assert.equal(acceptedPayment.termsVersion, termsNotice.reviewedOn);
    assert.equal(await database.query(tx => tx.checkoutPayerChallenge.count({ where: { id: challenge.challengeId } })), 0);
    assert.equal(charges.length, before + 1);
    assert.equal(charges.at(-1).amount, 1550);
    assert.equal(Object.hasOwn(charges.at(-1), "network"), false);
    assert.equal(charges.at(-1).phone_number, `+${phone}`);
    assert.equal(charges.at(-1).tx_ref, request.id);
    assert.equal(request.totalUgx, 2300);
    assert.equal(request.priceUgx, 2200);
    assert.equal((await checkout.read(who)).availableWalletUgx, 0);
    assert.equal((await successful(verifyCode(who, input, challenge.challengeId))).request.id, request.id);
    assert.equal(charges.length, before + 1);
    const paid = { reference: request.id, id: "sk-" + request.id, phone, amountUgx: 1550, currency: "UGX", paidAt: new Date(now()) };
    for (const mismatch of [{ amountUgx: 1551 }, { currency: "KES" }, { reference: randomUUID() }, { phone: who.phone }])
      assert.equal(await checkout.reconcileShulekeeper({ ...paid, ...mismatch }), null);
    assert.equal((await paymentRows(request.id)).period, 0);
    await Promise.all([checkout.reconcileShulekeeper(paid), checkout.reconcileShulekeeper(paid),
      checkout.checkShulekeeper(who, request.id)]);
    const settled = await paymentRows(request.id);
    assert.equal(settled.receipt.length, 1);
    assert.equal(settled.receipt[0].amountUgx, 1550);
    assert.equal(settled.period, 1);
    assert.deepEqual(settled.entries, [{ kind: "purchase", amountUgx: -750 }]);
    assert.equal(settled.row.reservationActive, false);
    assert.equal(settled.row.payerRoute, "alternate");
    assert.equal(settled.row.claimedAmountUgx, 1550);
    assert.equal((await checkout.read(who)).maskedRegisteredPhone, `ending ${who.phone.slice(-3)}`);
    assert.equal((await successful(checkout.checkShulekeeper(who, request.id))).status, "approved");
    assert.equal((await successful(verifyCode(who, input, challenge.challengeId))).request.status, "approved");
    assert.equal(charges.length, before + 1);
    assert.deepEqual(await paymentRows(request.id), settled);

    const handlers = createReviewHandlers();
    async function queuedPayments(payerRoute, provider) {
      const params = new URLSearchParams({ status: "approved", payerRoute, provider, search: request.reference });
      const response = await handlers.GET({ services: { database }, request: new Request(`http://localhost/api/admin/payments?${params}`) });
      assert.equal(response.status, 200);
      return response.json();
    }
    const matching = await queuedPayments("alternate", "all");
    assert.equal(matching.total, 1);
    assert.deepEqual(matching.payments.map(payment => [payment.id, payment.payerRoute, payment.payerNetwork]),
      [[request.id, "alternate", null]]);
    assert.equal((await queuedPayments("alternate", "airtel")).total, 0);
    assert.equal((await queuedPayments("registered", "airtel")).total, 0);
    assert.equal((await queuedPayments("alternate", "mtn")).total, 0);
  });

  await t.test("a 24-hour code survives an unchanged quote, expires at the boundary, and starts at most one charge", async () => {
    const who = await member(), expiredMember = await member(), before = charges.length;
    const choice = selection(plans[0], { payerRoute: "alternate" });
    const input = await inputFor(who, choice), expiredInput = await inputFor(expiredMember, choice);
    const queuedAt = now(), delay = 250;
    smsDelayMs = delay;
    let challenge;
    try { challenge = await deliver(who, input, "256772001211"); }
    finally { smsDelayMs = 0; }
    const code = messages.at(-1).code;
    assert.match(messages.at(-1).text, /expires in 24 hours/iu);
    const expiredChallenge = await deliver(expiredMember, expiredInput, "256772001212");
    const expiredCode = messages.at(-1).code;
    assert.equal(Date.parse(challenge.issuedAt), queuedAt + delay);
    assert.equal(expiredChallenge.issuedAt, challenge.issuedAt);
    assert.equal(Date.parse(challenge.expiresAt), Date.parse(challenge.issuedAt) + paymentCodeLifetimeMs);
    assert.equal(expiredChallenge.expiresAt, challenge.expiresAt);
    const persisted = await database.query(tx => tx.checkoutPayerChallenge.findUniqueOrThrow({ where: { id: challenge.challengeId } }));
    assert.equal(persisted.sentAt.toISOString(), challenge.issuedAt);
    assert.equal(persisted.expiresAt.toISOString(), challenge.expiresAt);
    assert.equal(charges.length, before);

    time = Date.parse(challenge.expiresAt) - 1;
    assert.equal((await successful(checkout.quote(who, choice))).quoteKey, input.quoteKey);
    const concurrent = await Promise.all([verifyCode(who, input, challenge.challengeId, code),
      verifyCode(who, input, challenge.challengeId, code)]);
    const started = concurrent.find(outcome => outcome.ok);
    assert.ok(started, JSON.stringify(concurrent));
    const request = started.value.request;
    for (const outcome of concurrent) {
      if (outcome.ok) assert.equal(outcome.value.request.id, request.id);
      else assert.equal(outcome.code, "provider-pending");
    }
    assert.equal(charges.length, before + 1);
    assert.equal(charges.at(-1).tx_ref, request.id);
    assert.equal(await database.query(tx => tx.checkoutPayerChallenge.count({ where: { id: challenge.challengeId } })), 0);
    assert.equal(await database.query(tx => tx.paymentSubmission.count({ where: { requestKey: input.requestKey } })), 1);
    const replay = await successful(verifyCode(who, input, challenge.challengeId, code));
    assert.equal(replay.request.id, request.id);
    assert.equal(replay.checkoutUrl, null);
    assert.equal((await verifyCode(who, { ...input, requestKey: randomUUID() }, challenge.challengeId, code)).code, "invalid-code");

    time = Date.parse(expiredChallenge.expiresAt);
    assert.equal((await verifyCode(expiredMember, expiredInput, expiredChallenge.challengeId, expiredCode)).code, "invalid-code");
    pass(1);
    assert.equal((await verifyCode(expiredMember, expiredInput, expiredChallenge.challengeId, expiredCode)).code, "invalid-code");
    assert.equal(await database.query(tx => tx.paymentSubmission.count({ where: { requestKey: expiredInput.requestKey } })), 0);
    assert.equal(charges.length, before + 1);
  });

  await t.test("delivery failure, resend, number change and a stale quote do not start a charge", async () => {
    const who = await member(), before = charges.length;
    const choice = selection(plans[2], { payerRoute: "alternate" }), input = await inputFor(who, choice);
    deliveryFails = true;
    assert.equal((await checkout.sendFlutterwaveCode(who, input, "256772001203")).code, "sms-unavailable");
    const failed = await database.query(tx => tx.checkoutPayerChallenge.findUniqueOrThrow({ where: { requestKey: input.requestKey } }));
    assert.equal(failed.sentAt, null);
    assert.equal((await verifyCode(who, input, failed.id, "123456")).code, "invalid-code");
    deliveryFails = false;
    pass(2);
    let challenge = await deliver(who, input, "256772001203");
    const initial = challenge, initialCode = messages.at(-1).code;
    assert.equal((await checkout.sendFlutterwaveCode(who, input, "256772001203")).code, "sms-rate-limit");
    pass(2);
    challenge = await deliver(who, input, "256772001203");
    assert.notEqual(challenge.challengeId, initial.challengeId);
    assert.ok(Date.parse(challenge.expiresAt) > Date.parse(initial.expiresAt));
    assert.equal(Date.parse(challenge.expiresAt) - Date.parse(challenge.issuedAt), paymentCodeLifetimeMs);
    assert.equal((await verifyCode(who, input, initial.challengeId, initialCode)).code, "invalid-code");
    await successful(checkout.changeFlutterwaveNumber(who, input.requestKey));
    assert.equal((await verifyCode(who, input, challenge.challengeId)).code, "invalid-code");
    pass(2);
    challenge = await deliver(who, input, "256772001204");
    pass(61);
    await database.query(tx => tx.subscriptionPlan.update({ where: { id: plans[2].id }, data: { priceUgx: 5700 } }));
    assert.equal((await verifyCode(who, input, challenge.challengeId)).code, "quote-changed");
    assert.equal(charges.length, before);
    assert.equal((await successful(checkout.quote(who, choice))).totalUgx, 5800);
  });

  await t.test("exact alternate top-up credits once and immediate wallet checkout keeps the base price", async () => {
    const who = await member();
    const choice = selection(plans[0], { purpose: "topup", planId: null, topUpUgx: 2000, payerRoute: "alternate" });
    const input = await inputFor(who, choice);
    const challenge = await deliver(who, input, "256772001205");
    const { request } = await successful(verifyCode(who, input, challenge.challengeId));
    assert.equal(request.amountToSend, 2000);
    const paid = { reference: request.id, id: "sk-" + request.id, phone: "256772001205", amountUgx: 2000, currency: "UGX", paidAt: new Date(now()) };
    await Promise.all([checkout.reconcileShulekeeper(paid), checkout.reconcileShulekeeper(paid)]);
    const rows = await paymentRows(request.id);
    assert.equal(rows.receipt.length, 1);
    assert.equal(rows.period, 0);
    assert.deepEqual(rows.entries, [{ kind: "topup", amountUgx: 2000 }]);
    const card = await inputFor(who, { ...choice, payerRoute: "card" });
    const hosted = await successful(checkout.startFlutterwave(who, card));
    providerRecord(hosted.request, { status: "pending" });
    const callback = new URL(charges.at(-1).redirect_url);
    const returnHandler = createFlutterwaveReturnHandler(async () => ({ checkout, config }));
    const response = await returnHandler(new Request(callback), callback.pathname.split("/").at(-1));
    const destination = new URL(response.headers.get("location"), callback.origin);
    assert.equal(destination.pathname, "/en/account");
    assert.equal(destination.searchParams.get("section"), "payments");
    assert.equal(destination.searchParams.get("payment"), hosted.request.id);
    const wallet = selection(plans[0], { method: "wallet", walletUgx: 1100 });
    const quote = await successful(checkout.quote(who, wallet));
    assert.equal(quote.totalUgx, 1100);
    assert.equal(quote.amountToSend, 0);
    assert.equal((await successful(checkout.confirm(who, wallet, randomUUID(), quote.quoteKey, true))).status, "approved");
    assert.equal((await checkout.read(who)).availableWalletUgx, 900);
  });

  await t.test("a definitive charge authorization refusal immediately releases split funds", async () => {
    const who = await member();
    await fund(who, 1100);
    const input = await inputFor(who, selection(plans[1], { walletUgx: 1100 }));
    const before = charges.length;
    try {
      chargeRejected = true;
      const refused = await checkout.startFlutterwave(who, input);
      assert.equal(refused.ok, false);
      assert.equal(refused.code, "provider-closed");
    } finally {
      chargeRejected = false;
    }
    assert.equal(charges.length, before + 1);
    const id = charges.at(-1).tx_ref;
    const closed = await paymentRows(id);
    assert.equal(closed.row.status, "rejected");
    assert.equal(closed.row.checkoutLeaseUntil, null);
    assert.equal(closed.row.reservationActive, false);
    assert.equal(closed.receipt.length, 0);
    assert.equal(closed.period, 0);
    assert.deepEqual(closed.entries, []);
    const purchase = await checkout.readPurchase(who);
    assert.equal(purchase.availableWalletUgx, 1100);
    assert.equal(Object.hasOwn(purchase, "blockingHostedRequestId"), false);
    assert.equal(Object.hasOwn(purchase, "requests"), false);
    const replay = await successful(checkout.startFlutterwave(who, input));
    assert.equal(replay.request.id, id);
    assert.equal(replay.request.status, "rejected");
    assert.equal(replay.checkoutUrl, null);
    assert.equal(charges.length, before + 1);
  });

  await t.test("only legacy direct charges can release an unresolved split on a documented reference miss", async () => {
    const who = await member();
    await fund(who, 1100);
    const input = await inputFor(who, selection(plans[1], { walletUgx: 1100 }));
    const before = charges.length;
    try {
      transportInterrupted = true;
      assert.equal((await checkout.startFlutterwave(who, input)).code, "provider-pending");
    } finally {
      transportInterrupted = false;
    }
    const id = charges.at(-1).tx_ref;
    // Reproduce a pending direct charge from before the merchant snapshot migration.
    await root.query("UPDATE PaymentSubmission SET merchantId=NULL, payerRoute='registered' WHERE id=?", [id]);
    input.selection.payerRoute = "registered";
    try {
      verificationFailure = { status: 400, body: referenceMissing };
      pass(29);
      assert.equal((await successful(checkout.checkFlutterwave(who, id))).status, "provider-pending");
      assert.equal((await checkout.read(who)).availableWalletUgx, 0);
      pass(2);

      verificationFailure = null;
      assert.equal((await successful(checkout.checkFlutterwave(who, id))).status, "provider-pending");
      verificationFailure = { status: 503, body: referenceMissing };
      assert.equal((await checkout.checkFlutterwave(who, id)).code, "provider-unavailable");

      verificationFailure = { status: 404, body: referenceMissing };
      assert.equal((await checkout.reconcileFlutterwave(id, "999999")).status, "provider-pending");
      assert.equal((await checkout.read(who)).availableWalletUgx, 0);

      assert.equal((await successful(checkout.checkFlutterwave(who, id))).status, "cancelled");
    } finally {
      verificationFailure = null;
    }
    const closed = await paymentRows(id);
    assert.equal(closed.row.checkoutLeaseUntil, null);
    assert.equal(closed.row.reservationActive, false);
    assert.equal(closed.receipt.length, 0);
    assert.equal(closed.period, 0);
    assert.deepEqual(closed.entries, []);
    assert.equal((await checkout.read(who)).availableWalletUgx, 1100);
    assert.equal((await successful(checkout.startFlutterwave(who, input))).request.status, "cancelled");
    assert.equal(charges.length, before + 1);

    const exact = providerRecord({ id, amountToSend: closed.row.claimedAmountUgx });
    assert.equal((await checkout.reconcileFlutterwave(id, String(exact.id))).status, "approved");
    assert.equal((await checkout.reconcileFlutterwave(id)).status, "approved");
    const approved = await paymentRows(id);
    assert.equal(approved.receipt.length, 1);
    assert.equal(approved.receipt[0].amountUgx, 1100);
    assert.equal(approved.period, 1);
    assert.deepEqual(approved.entries, [{ kind: "purchase", amountUgx: -1100 }]);
    assert.equal((await checkout.read(who)).availableWalletUgx, 0);
  });

  await t.test("a missing reference preserves a split after a pending provider transaction was observed", async () => {
    const who = await member();
    await fund(who, 1100);
    const input = await inputFor(who, selection(plans[1], { walletUgx: 1100 }));
    try {
      transportInterrupted = true;
      assert.equal((await checkout.startFlutterwave(who, input)).code, "provider-pending");
    } finally {
      transportInterrupted = false;
    }
    const charge = charges.at(-1), request = { id: charge.tx_ref, amountToSend: charge.amount };
    const observed = providerRecord(request, { status: "pending", charged_amount: 0 });
    assert.equal((await successful(checkout.checkFlutterwave(who, request.id))).status, "provider-pending");
    verified.delete(request.id);
    pass(31);
    try {
      verificationFailure = { status: 400, body: referenceMissing };
      assert.equal((await successful(checkout.checkFlutterwave(who, request.id))).status, "provider-pending");
    } finally {
      verificationFailure = null;
    }
    assert.equal((await checkout.read(who)).availableWalletUgx, 0);
    const pending = await paymentRows(request.id);
    assert.equal(pending.row.reservationActive, true);
    assert.equal(pending.receipt.length, 0);
    assert.equal(pending.period, 0);
    providerRecord(request, { id: observed.id });
    assert.equal((await checkout.reconcileFlutterwave(request.id)).status, "approved");
  });

  await t.test("an expired authorization link is evidence of a started split", async () => {
    const who = await member();
    await fund(who, 1100);
    const input = await inputFor(who, selection(plans[1], { walletUgx: 1100 }));
    const { checkoutUrl, request } = await successful(checkout.startFlutterwave(who, input));
    assert.equal(checkoutUrl, authorization);
    pass(31);
    try {
      verificationFailure = { status: 400, body: referenceMissing };
      assert.equal((await successful(checkout.checkFlutterwave(who, request.id))).status, "provider-pending");
    } finally {
      verificationFailure = null;
    }
    assert.equal((await checkout.read(who)).availableWalletUgx, 0);
    assert.equal((await paymentRows(request.id)).row.reservationActive, true);
    const before = charges.length;
    const fresh = await inputFor(who, selection());
    const { request: distinct } = await successful(checkout.startFlutterwave(who, fresh));
    assert.notEqual(distinct.id, request.id);
    assert.equal(charges.length, before + 1);
    assert.equal((await paymentRows(request.id)).row.reservationActive, true);
    const purchase = await checkout.readPurchase(who);
    assert.equal(Object.hasOwn(purchase, "blockingHostedRequestId"), false);
    assert.equal(Object.hasOwn(purchase, "requests"), false);
  });

  await t.test("uncertain starts keep a split hold, verified failure releases it, and late exact cash is preserved", async () => {
    const who = await member();
    await fund(who, 1100);
    const choice = selection(plans[1], { walletUgx: 1100 }), input = await inputFor(who, choice);
    const before = charges.length;
    transportInterrupted = true;
    assert.equal((await checkout.startFlutterwave(who, input)).code, "provider-pending");
    transportInterrupted = false;
    pass(31);
    const { request } = await successful(checkout.startFlutterwave(who, input));
    assert.equal(charges.length, before + 1);
    assert.equal(request.status, "provider-pending");
    assert.equal((await checkout.read(who)).availableWalletUgx, 0);
    providerRecord(request, { status: "cancelled", charged_amount: 0 });
    assert.equal((await checkout.reconcileFlutterwave(request.id)).status, "cancelled");
    assert.equal((await paymentRows(request.id)).period, 0);
    const wallet = selection(plans[0], { method: "wallet", walletUgx: 1100 });
    const quote = await successful(checkout.quote(who, wallet));
    await successful(checkout.confirm(who, wallet, randomUUID(), quote.quoteKey, true));
    providerRecord(request);
    assert.equal((await checkout.reconcileFlutterwave(request.id)).status, "provider-credit");
    const rows = await paymentRows(request.id);
    assert.equal(rows.receipt.length, 1);
    assert.equal(rows.period, 0);
    assert.deepEqual(rows.entries, [{ kind: "overpayment", amountUgx: 1100 }]);
  });
});
