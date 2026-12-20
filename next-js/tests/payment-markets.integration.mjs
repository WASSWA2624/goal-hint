import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { paidDatabase } from "./helpers/paid-database.mjs";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";
import { createAuthenticatedTestSessions } from "./helpers/member-fixtures.mjs";
import { createCheckout } from "../src/server/members/checkout.ts";
import { createSettingsService } from "../src/server/members/settings.ts";
import { createPlansService } from "../src/server/members/plans.ts";
import { createTipsterService } from "../src/server/tipsters/tipster-service.ts";
import { readSubscriptionSummary } from "../src/server/admin/revenue.ts";

test("market quotes, immutable local receipts, wallet holds and signed slip settlement on isolated MySQL", { timeout: 240_000 }, async t => {
  let fixture;
  try { fixture = await paidDatabase(); } catch (e) { if (!(e instanceof MysqlServerUnavailableError)) throw e; t.skip(e.message); return; }
  t.after(() => fixture.close());
  const { database, config, root } = fixture;
  const sessions = createAuthenticatedTestSessions({ database, config });
  const signIn = async phone => sessions.verify((await sessions.signIn(phone, "unknown")).token);
  const local = await signIn("254712345678"), ug = await signIn("256772001111"), seller = await signIn("256772001112");
  const started = [], sent = [], at = new Date();
  const sms = { async sendSms({ message }) { sent.push(message.match(/\b\d{6}\b/u)[0]); } };
  const shulekeeper = { mode: "sandbox", checkoutReady: true, client: { async create(body) {
    started.push(body); return "sk-" + started.length;
  } } };
  let transaction;
  const flutterwave = { mode: "sandbox", checkoutReady: true, markets: { merchantId: "123" },
    client: { async create(body) { started.push(body); return "https://checkout.flutterwave.com/v3/hosted/pay/example"; },
      async lookup() { return { kind: "found", transaction }; } } };
  const checkout = createCheckout({ database, config, sms, shulekeeper, flutterwave });
  await database.query(tx => tx.subscriptionSettings.create({ data: { id: 1, paywallMode: "on", updatedAt: at,
    businessReceiptEmail: "merchant@example.test", updatedBy: "test" } }));
  const catalogue = createPlansService(database);
  const fields = { name: "Test", durationDays: 2, localPrice: "130.50", country: "KE", currency: "KES" };
  const result = await catalogue.create("test", fields);
  assert.equal(result.status, "saved");
  const planId = result.plans[0].id;
  assert.equal((await catalogue.create("test", fields)).status, "invalid");
  const plan = { purpose: "plan", method: "flw", payerRoute: "card", planId, walletUgx: 0, referralDays: 0, topUpUgx: 0 };
  const topup = { ...plan, purpose: "topup", planId: null, topUpUgx: 10000 };
  const settings = createSettingsService(database);
  const owner = { sessionAuthorized: true, password: null };
  const enabled = ["UG:registered", "UG:alternate", "UG:card", "KE:registered", "KE:card"];
  assert.equal((await checkout.quote(local, plan)).ok, false);
  assert.equal((await settings.save("owner", { paymentRoutes: enabled }, { password: null })).status, "password-required");
  assert.equal((await settings.save("owner", { paymentRoutes: ["KE:alternate"] }, owner)).status, "invalid");
  assert.equal((await settings.save("owner", { paymentRoutes: [] }, owner)).status, "saved");
  assert.equal((await checkout.quote(ug, { ...topup, payerRoute: "registered" })).ok, false);
  assert.equal((await settings.save("owner", { paymentRoutes: enabled }, owner)).status, "saved");
  const ready = async (member, selection) => {
    const quote = await checkout.quote(member, selection);
    assert.ok(quote.ok, quote.message);
    return { selection, requestKey: randomUUID(), confirmed: true, quoteKey: quote.value.quoteKey, origin: "http://localhost:3000" };
  };
  assert.equal((await checkout.quote(ug, plan)).ok, false);
  assert.equal((await checkout.quote(local, { ...plan, payerRoute: "alternate" })).ok, false);
  const request = await ready(local, topup);
  const first = await checkout.startFlutterwave(local, request);
  assert.ok(first.ok, first.message);
  assert.equal(started[0].phone, local.phone);
  assert.equal(started[0].country, "KE");
  assert.ok((await checkout.startFlutterwave(local, request)).ok);
  assert.equal(started.length, 1);
  const settle = async (reference, amount, id) => {
    const exact = { id, reference, amountUgx: amount, chargedAmountUgx: amount, currency: "KES", status: "successful",
      merchantId: "123", paymentType: "card", paidAt: new Date() };
    for (const mismatch of [{ currency: "UGX" }, { merchantId: "124" }, { reference: randomUUID() }, { paymentType: "mpesa" }, { amountUgx: amount + 1 }]) {
      transaction = { ...exact, ...mismatch };
      assert.equal((await checkout.reconcileFlutterwave(reference, id)).status, "provider-pending");
    }
    transaction = exact;
    for (const response of await Promise.all([checkout.reconcileFlutterwave(reference, id), checkout.reconcileFlutterwave(reference)]))
      assert.equal(response.status, "approved");
  };
  assert.equal((await settings.save("owner", { paymentRoutes: ["UG:registered"] }, owner)).status, "saved");
  assert.equal((await checkout.quote(local, topup)).ok, false);
  await settle(first.value.request.id, 10000, "101");
  assert.equal((await settings.save("owner", { paymentRoutes: enabled }, owner)).status, "saved");
  assert.equal((await checkout.readPurchase(local)).availableWalletUgx, 10000);
  const split = await ready(local, { ...plan, walletUgx: 10000 });
  const purchase = await checkout.startFlutterwave(local, split);
  assert.ok(purchase.ok, purchase.message);
  assert.equal((await checkout.readPurchase(local)).availableWalletUgx, 0);
  assert.equal((await catalogue.edit("test", planId, { ...fields, localPrice: "140.00" })).status, "saved");
  await settle(purchase.value.request.id, 3050, "102");
  const [period] = await root.query("SELECT currency, priceUgx FROM AccessCode WHERE accountId = ?", [local.accountId]);
  assert.equal(period.currency, "KES");
  assert.equal(period.priceUgx, 13050);
  assert.equal((await root.query("SELECT creditUgx FROM MemberAccount WHERE id = ?", [local.accountId]))[0].creditUgx, 0);
  assert.equal((await root.query("SELECT * FROM WalletEntry WHERE accountId = ? AND currency = 'KES'", [local.accountId])).length, 2);
  const money = await checkout.startShulekeeper(ug, await ready(ug, { ...topup, payerRoute: "registered" }));
  assert.ok(money.ok, money.message);
  const payment = { reference: money.value.request.id, amountUgx: 10000, phone: ug.phone, id: "sk-3", paidAt: at, currency: "UGX" };
  await Promise.all([checkout.reconcileShulekeeper(payment), checkout.reconcileShulekeeper(payment)]);
  assert.equal((await checkout.readPurchase(ug)).availableWalletUgx, 10000);
  const revenue = await database.query(tx => readSubscriptionSummary(tx, new Date(), { today: at, week: at, month: at }));
  assert.equal(revenue.today.revenue, 10000);
  assert.equal(revenue.today.localRevenue.KES, 13050);

  const profile = randomUUID(), application = randomUUID(), slip = randomUUID(), code = "TS0123456789ABCDEF";
  await root.query("INSERT INTO TipsterApplication(id,accountId,status,nickname,submittedAt,decidedAt) VALUES(?,?,'approved','Example',?,?)", [application,seller.accountId,at,at]);
  await root.query("INSERT INTO TipsterProfile(id,applicationId,accountId,code,createdAt) VALUES(?,?,?,?,?)", [profile,application,seller.accountId,"KT"+"A".repeat(24),at]);
  await root.query("INSERT INTO TipsterSlip(id,profileId,code,status,draftJson,createdAt,updatedAt) VALUES(?,?,?,'published','{}',?,?)", [slip,profile,code,at,at]);
  await root.query("INSERT INTO TipsterSlipPublication(slipId,priceUgx,selectionCount,snapshotJson,integrity,publishedAt) VALUES(?,2000,1,'{}',?,?)", [slip,"a".repeat(64),at]);
  const tipsters = createTipsterService(database, { checkout, config, shulekeeper, flutterwave, receiptEmail: async () => "merchant@example.test" });
  const input = { code, requestKey: randomUUID(), payerRoute: "alternate", confirmed: true };
  await assert.rejects(tipsters.purchaseSlip(local, input));
  const otp = await checkout.sendSlipCode(ug, input.requestKey, code, "256772001115");
  assert.ok(otp.ok, otp.message);
  const order = await tipsters.purchaseSlip(ug, { ...input, challengeId: otp.value.challengeId, otp: sent.at(-1) });
  const paid = { ...payment, reference: order.id, phone: "256772001115", amountUgx: 2000, id: "sk-4" };
  assert.equal(await tipsters.reconcileShulekeeper({ ...paid, phone: ug.phone }), null);
  await Promise.all([tipsters.reconcileShulekeeper(paid), tipsters.reconcileShulekeeper(paid)]);
  assert.equal((await tipsters.checkPurchase(ug, code)).status, "confirmed");
  for (const table of ["TipsterLedgerEntry", "TipsterPlatformLedgerEntry"])
    assert.equal((await root.query(`SELECT * FROM ${table} WHERE purchaseId = ?`, [order.id])).length, 1);

  const buyer = await signIn("256772001116");
  const cardInput = { code, requestKey: randomUUID(), payerRoute: "card", confirmed: true, origin: "http://localhost:3000" };
  const cardOrder = await tipsters.purchaseSlip(buyer, cardInput);
  assert.equal((await tipsters.purchaseSlip(buyer, cardInput)).id, cardOrder.id);
  transaction = { id: "103", reference: cardOrder.id, merchantId: "123", paymentType: "card", status: "pending",
    currency: "UGX", amountUgx: 2000, chargedAmountUgx: 2000, paidAt: at };
  assert.equal((await tipsters.checkPurchase(buyer, code)).checkoutUrl, cardOrder.checkoutUrl);
  transaction = { ...transaction, status: "successful", merchantId: "124" };
  assert.equal((await tipsters.reconcileFlutterwave(cardOrder.id)).status, "pending");
  transaction = { ...transaction, merchantId: "123" };
  await Promise.all([tipsters.checkPurchase(buyer, code), tipsters.reconcileFlutterwave(cardOrder.id, "103")]);
  assert.equal((await tipsters.checkPurchase(buyer, code)).status, "confirmed");
  for (const table of ["TipsterLedgerEntry", "TipsterPlatformLedgerEntry"])
    assert.equal((await root.query(`SELECT * FROM ${table} WHERE purchaseId = ?`, [cardOrder.id])).length, 1);
  transaction = { ...transaction, status: "refunded" };
  assert.equal((await tipsters.reconcileFlutterwave(cardOrder.id)).status, "refunded");
  assert.equal((await tipsters.reconcileFlutterwave(cardOrder.id)).status, "refunded");
  assert.equal((await root.query("SELECT * FROM TipsterPlatformLedgerEntry WHERE purchaseId = ?", [cardOrder.id])).length, 2);

  const mobile = await checkout.startFlutterwave(local, await ready(local, { ...topup, payerRoute: "registered" }));
  assert.ok(mobile.ok, mobile.message);
  assert.equal(started.at(-1).phone, local.phone);
  transaction = { ...transaction, status: "successful", reference: mobile.value.request.id, id: "104", currency: "KES",
    amountUgx: 10000, chargedAmountUgx: 10000, paymentType: "mpesa" };
  await Promise.all([checkout.reconcileFlutterwave(transaction.reference), checkout.reconcileFlutterwave(transaction.reference, "104")]);
  assert.equal((await checkout.readPurchase(local)).availableWalletUgx, 10000);
  assert.equal((await catalogue.edit("test", planId, { ...fields, country: "UG", currency: "UGX", localPrice: "1000" })).status, "invalid");
});
