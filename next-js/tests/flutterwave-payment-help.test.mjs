import assert from "node:assert/strict";
import test from "node:test";
import { paymentSupportLinks, paymentSupportMessage, subscriptionPaymentSupportAt } from "../src/domain/payment-support.ts";

const contact = (fields) => ({ label: "Support", network: "other", calls: false, whatsapp: false, enabled: true, primary: false, ...fields });
const request = { planName: "Starter & Plus", priceUgx: 1100, reference: "PR-TEST123", reason: "Internal provider details" };
const statusContext = ({ planName, priceUgx, reference }) => ({ planName, amountUgx: priceUgx, reference, status: "rejected" });
const defaults = { contactPhone: null, whatsappPhone: null, supportEmail: "help+payments@example.test" };

test("Flutterwave recovery uses available contact methods and drafts only payment context", () => {
  const supportContacts = [
    contact({ id: "secondary", phone: "256701234567", calls: true, whatsapp: true }),
    contact({ id: "disabled", phone: "256741234567", calls: true, enabled: false }),
    contact({ id: "primary", phone: "256712345678", whatsapp: true, primary: true }),
  ];
  const help = paymentSupportLinks({ ...defaults, supportContacts }, statusContext(request));
  const whatsapp = new URL(help.whatsapp);
  assert.equal(whatsapp.origin + whatsapp.pathname, "https://wa.me/256712345678");
  assert.equal(whatsapp.searchParams.get("text"), "Hello, I need help with payment request PR-TEST123 (Starter & Plus package, UGX 1,100). My payment was unsuccessful.");
  assert.equal(help.call, "tel:+256701234567");
  const email = new URL(help.email);
  assert.equal(email.pathname, "help%2Bpayments@example.test");
  assert.equal(email.searchParams.get("body"), whatsapp.searchParams.get("text"));
});

test("Account payment support omits unavailable actions and includes configured email", () => {
  const help = paymentSupportLinks({ ...defaults, whatsappPhone: "256712345678" }, statusContext({ ...request, planName: "", priceUgx: 0 }));
  assert.equal(help.call, null);
  assert.equal(new URL(help.email).pathname, "help%2Bpayments@example.test");
  assert.equal(new URL(help.whatsapp).searchParams.get("text"),
    "Hello, I need help with payment request PR-TEST123. My payment was unsuccessful.");
  assert.deepEqual(paymentSupportLinks({ ...defaults, supportEmail: null, contactPhone: "256701234567", supportContacts: [] }, statusContext(request)),
    { whatsapp: null, call: null, text: null, email: null });
});

test("Account payment help drafts a neutral status without assuming the member paid", () => {
  const supportContacts = [contact({ id: "invalid", phone: "invalid", calls: true, primary: true }),
    contact({ id: "call", phone: "256701234567", calls: true })];
  const context = { reference: "PN4KY", status: "cancelled", purpose: "topup" };
  const links = paymentSupportLinks({ ...defaults, supportContacts }, context);
  assert.equal(links.call, "tel:+256701234567");
  assert.equal(links.whatsapp, null);
  assert.equal(new URL(links.text).searchParams.get("body"),
    "Hello, I need help with payment request PN4KY (wallet top-up). My request was cancelled.");
  assert.equal(paymentSupportMessage({}), "Hello, I need help checking my payment.");
});

test("unconfirmed subscription requests become eligible after the existing 30-minute checkout window", () => {
  const submittedAt = "2026-12-12T10:00:00.000Z";
  const pending = { purpose: "plan", status: "provider-pending", endsAt: null, submittedAt, amountToSend: 1100 };
  assert.equal(subscriptionPaymentSupportAt(pending), Date.parse("2026-12-12T10:30:00.000Z"));
  assert.equal(subscriptionPaymentSupportAt({ ...pending, status: "pending", verifiedUgx: 1100 }), 0);
  assert.equal(subscriptionPaymentSupportAt({ ...pending, verifiedUgx: 600 }), Date.parse("2026-12-12T10:30:00.000Z"));
  assert.equal(subscriptionPaymentSupportAt({ ...pending, purpose: "topup" }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...pending, status: "cancelled" }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...pending, submittedAt: "invalid" }), null);
});

test("confirmed subscription payments qualify for help only without a linked grant", () => {
  const confirmed = { purpose: "plan", status: "approved", endsAt: null };
  assert.equal(subscriptionPaymentSupportAt(confirmed), 0);
  assert.equal(subscriptionPaymentSupportAt({ ...confirmed, status: "provider-credit" }), 0);
  assert.equal(subscriptionPaymentSupportAt({ ...confirmed, endsAt: "2026-12-01T00:00:00.000Z" }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...confirmed, subscriptionGranted: true }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...confirmed, status: "reversed" }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...confirmed, purpose: "referral" }), null);
});

test("only payment approval opts in to immediate help for recorded plan failures", () => {
  const payment = { purpose: "plan", endsAt: null };
  for (const status of ["rejected", "cancelled", "reversed"]) {
    assert.equal(subscriptionPaymentSupportAt({ ...payment, status }), null);
    assert.equal(subscriptionPaymentSupportAt({ ...payment, status }, { includeFailed: true }), 0);
  }
  assert.equal(subscriptionPaymentSupportAt({ ...payment, status: "rejected", purpose: "topup" }, { includeFailed: true }), null);
  assert.equal(subscriptionPaymentSupportAt({ ...payment, status: "approved", subscriptionGranted: true }, { includeFailed: true }), null);
});
