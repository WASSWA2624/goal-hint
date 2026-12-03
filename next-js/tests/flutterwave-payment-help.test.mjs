import assert from "node:assert/strict";
import test from "node:test";
import { flutterwavePaymentHelp } from "../src/components/members/flutterwave-payment-help.ts";

const contact = (fields) => ({ label: "Support", network: "other", calls: false, whatsapp: false, enabled: true, primary: false, ...fields });
const request = { planName: "Starter & Plus", priceUgx: 1100, reference: "PR-TEST123", reason: "Internal provider details" };
const defaults = { contactPhone: null, whatsappPhone: null, supportEmail: "help+payments@example.test" };

test("Flutterwave recovery uses available contact methods and drafts only payment context", () => {
  const supportContacts = [
    contact({ id: "secondary", phone: "256701234567", calls: true, whatsapp: true }),
    contact({ id: "disabled", phone: "256741234567", calls: true, enabled: false }),
    contact({ id: "primary", phone: "256712345678", whatsapp: true, primary: true }),
  ];
  const help = flutterwavePaymentHelp({ ...defaults, supportContacts }, request);
  const whatsapp = new URL(help.whatsapp);
  assert.equal(whatsapp.origin + whatsapp.pathname, "https://wa.me/256712345678");
  assert.equal(whatsapp.searchParams.get("text"), "Hi Goal Hint, my Flutterwave payment for Starter & Plus (UGX 1,100) did not complete. Could you check payment request PR-TEST123?");
  assert.equal(help.call, "tel:+256701234567");
  assert.equal(help.email, null);
});

test("Flutterwave recovery uses public email when calls are unavailable and omits unavailable actions", () => {
  const help = flutterwavePaymentHelp({ ...defaults, whatsappPhone: "256712345678" }, { ...request, planName: "", priceUgx: 0 });
  assert.equal(help.call, null);
  assert.equal(help.email, "mailto:help%2Bpayments@example.test");
  assert.equal(new URL(help.whatsapp).searchParams.get("text"),
    "Hi Goal Hint, my Flutterwave payment did not complete. Could you check payment request PR-TEST123?");
  assert.deepEqual(flutterwavePaymentHelp({ ...defaults, supportEmail: null, contactPhone: "256701234567", supportContacts: [] }, request),
    { whatsapp: null, call: null, email: null });
});
