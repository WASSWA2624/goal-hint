import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { checkoutMethodAvailable, checkoutSelectionSchema, receiptInputSchema, fundingAmounts } from "../src/domain/checkout.ts";
import { defaultSubscriptionSettings, manualPaymentProvider } from "../src/domain/subscription-settings.ts";
import { createCheckoutHandlers } from "../src/server/members/checkout-http.ts";
import { createReviewHandlers } from "../src/server/admin/codes-http.ts";
import { createSettingsHandlers } from "../src/server/admin/settings-http.ts";
import { jpeg } from "./helpers/payment-fixtures.mjs";
import { paymentDateNotExtracted, paymentEvidenceDate } from "../src/domain/payment-evidence-date.ts";
import { checkoutDetailsIssue, checkoutEvidenceWarnings, inspectPaymentMessage, paymentDestinationMismatch, receiptEvidenceValidation } from "../src/domain/checkout-evidence.ts";
import { deleteGroupedDigit, digitCaret, groupInteger } from "../src/domain/input-format.ts";
import { formatNationalPhone, splitPhoneValue } from "../src/domain/phone-countries.ts";
import { inspectPaymentScreenshot, unreadableScreenshotMessage } from "../src/domain/payment-screenshot.ts";

test("screenshots need a readable transaction ID and amount, without treating OCR as verification", () => {
  const valid = inspectPaymentScreenshot("MTN Mobile Money. Paid UGX 5,000. Transaction ID: DEMO123456");
  assert.equal(valid.ok, true); assert.equal(valid.evidence.transactionId, "DEMO123456");
  for (const text of ["Holiday photo", "UGX 5,000", "Transaction ID: DEMO123456", "DEMO123456"])
    assert.deepEqual(inspectPaymentScreenshot(text), { ok: false, message: unreadableScreenshotMessage });
  assert.equal(inspectPaymentScreenshot("Airtel Money. Paid UGX 5,000. Transaction ID: DEMO123456").ok, true);
});

test("provider checks compare receiving numbers separately from branding and exclude the payer", () => {
  const numbers = { mtn: "256700000901", airtel: "256700000902" };
  for (const text of ["Paid UGX 5,000 to 0700000901. Transaction ID: TEST12345", "MTN. Paid UGX 5,000. Transaction ID: TEST12345", "Paid UGX 5,000. Transaction ID: TEST12345\n0700 000 901"])
    assert.match(paymentDestinationMismatch(text, "airtel", numbers), /selected Airtel/);
  assert.match(paymentDestinationMismatch("Airtel. Paid UGX 5,000 to 0700000901", "airtel", numbers), /receiving number/);
  assert.match(paymentDestinationMismatch("MTN. Paid UGX 5,000 to 0700000999", "mtn", numbers), /0700000901/);
  assert.equal(paymentDestinationMismatch("From: 0700000901. Paid UGX 5,000 to 0700000902", "airtel", numbers), null);
  const thread = "Paid UGX 1,000 to 0700000901. Transaction ID: OLD12345\nPaid UGX 5,000 to 0700000902. Transaction ID: NEW12345";
  assert.equal(paymentDestinationMismatch(thread, "airtel", numbers), null);
});

test("message paste requires a complete readable transaction; discrepancies are separate warnings", () => {
  const message = "MTN Mobile Money. You have sent UGX 5,000 to 0700000901. Transaction ID: TEST123456";
  const valid = inspectPaymentMessage(message);
  assert.equal(valid.ok, true); assert.equal(valid.evidence.transactionId, "TEST123456"); assert.equal(valid.evidence.amount, 5000);
  for (const text of ["", "shopping list", "5000", "TEST123456", "Transaction ID: TEST123456", "Paid UGX 5,000", "Fee UGX 500. Balance UGX 12,000. Transaction ID: TEST123456", `${message}${" ".repeat(12001)}`]) {
    const rejected = inspectPaymentMessage(text);
    assert.equal(rejected.ok, false); assert.match(rejected.message, /complete MTN or Airtel message/);
  }
  assert.equal(inspectPaymentMessage("Airtel Money. Paid UGX 5,000 to 0700000902. TID: AIR123456").ok, true);
});

test("structural validation requires evidence and valid fields while discrepancies remain advisory", () => {
  const text = "MTN. Paid UGX 5,000 to 0700000901. Transaction ID: TEST12345";
  const input = { text, screenshotText: "", hasImage: false, screenshotReady: false, transactionId: "TEST12345", amountUgx: "5000", payerPhone: "256700000123" };
  assert.equal(checkoutDetailsIssue(input), null);
  assert.match(checkoutDetailsIssue({ ...input, text: "" }), /at least one/);
  assert.equal(checkoutDetailsIssue({ ...input, text: "", screenshotText: text, hasImage: true, screenshotReady: true }), null);
  assert.match(checkoutDetailsIssue({ ...input, text: "", hasImage: true }), /Recheck/);
  assert.equal(checkoutDetailsIssue({ ...input, screenshotText: text.replace("TEST12345", "DIFFERENT998877"), hasImage: true, screenshotReady: true }), null);
});

test("advisory warnings cover method, source disagreements, entered fields and uncertain providers", () => {
  const numbers = { mtn: "256700000901", airtel: "256700000902" };
  const text = "MTN Mobile Money. Paid UGX 5,000 to 0700000901. Transaction ID: TEST12345";
  const input = { text, screenshotText: text, hasImage: true, transactionId: "TEST12345", amountUgx: "5000" };
  assert.deepEqual(checkoutEvidenceWarnings(input, "mtn", numbers), []);
  assert.ok(checkoutEvidenceWarnings({ ...input, screenshotText: text.replace("TEST12345", "TEST12346") }, "mtn", numbers).some(w => w.id === "sources.id"), "Even one differing ID character warrants an advisory check");
  assert.ok(checkoutEvidenceWarnings(input, "airtel", numbers).some(w => w.id === "message.method"));
  const other = "Airtel Money. Paid UGX 6,000 to 0700000902. Transaction ID: OTHER99887766";
  const ids = checkoutEvidenceWarnings({ ...input, screenshotText: other }, "mtn", numbers).map(w => w.id);
  for (const id of ["screenshot.method", "screenshot.reported-id", "screenshot.reported-amount", "sources.id", "sources.amount", "sources.provider", "sources.recipient"]) assert.ok(ids.includes(id), id);
  assert.ok(checkoutEvidenceWarnings({ ...input, text: "Transaction ID: TEST12345. Paid UGX 5,000", hasImage: false }, "mtn", numbers).some(w => w.id === "message.unknown-provider"));
  const warning = { id: "message.method", message: "Provider differs" }, fingerprint = "a".repeat(64);
  const original = { extracted: { validationVersion: 1, validationWarnings: JSON.stringify([warning]), validationFingerprint: fingerprint, selectedProvider: "mtn" } };
  assert.equal(receiptEvidenceValidation(original, []).reviewed, false);
  const history = [{ kind: "warning-review", validationFingerprint: fingerprint }];
  assert.equal(receiptEvidenceValidation(original, history).reviewed, true);
  assert.equal(receiptEvidenceValidation(original, [...history, { evidence: { extracted: { ...original.extracted, validationFingerprint: "b".repeat(64) } } }]).reviewed, false);
});

test("provider confirmation avoids false branding warnings while retaining actual discrepancies", () => {
  const numbers = { mtn: "256700000901", airtel: "256700000902" };
  const plain = "Paid UGX 5,000. Transaction ID: TEST123456";
  const input = { text: `Y’ello. ${plain}`, screenshotText: plain, hasImage: true, transactionId: "TEST123456", amountUgx: "5000" };
  assert.deepEqual(checkoutEvidenceWarnings(input, "mtn", numbers), [], "Matching branded evidence supports the unbranded source.");
  assert.deepEqual(checkoutEvidenceWarnings({ ...input, text: plain, screenshotText: `MTN. ${plain}` }, "mtn", numbers), []);
  const unknown = checkoutEvidenceWarnings({ ...input, text: "", screenshotText: plain }, "mtn", numbers);
  assert.deepEqual(unknown, [{ id: "screenshot.unknown-provider", message: "We couldn’t confirm the screenshot is from MTN Mobile Money." }]);
  assert.ok(checkoutEvidenceWarnings(input, "airtel", numbers).some(w => w.id === "message.method"));
  const different = checkoutEvidenceWarnings({ ...input, screenshotText: plain.replace("TEST123456", "OTHER123456") }, "mtn", numbers);
  assert.ok(different.some(w => w.id === "screenshot.unknown-provider"));
  assert.ok(different.some(w => w.id === "sources.id"));
  const foreign = checkoutEvidenceWarnings({ ...input, screenshotText: "Paid UGX 5,000 to 0700000999. Transaction ID: TEST123456" }, "mtn", numbers);
  assert.ok(foreign.some(w => w.id === "screenshot.method"), "A matching ID must not hide an incorrect receiving account.");
});

test("amount and phone displays retain canonical values and support edits around separators", () => {
  assert.equal(groupInteger("2500000"), "2,500,000"); assert.equal(groupInteger(""), "");
  assert.equal(digitCaret("2,500,000", 2), 3);
  assert.deepEqual(deleteGroupedDigit("12,345", 3, 3, "Backspace"), { value: "1,345", digitsBefore: 1 });
  assert.deepEqual(deleteGroupedDigit("12,345", 2, 2, "Delete"), { value: "12,45", digitsBefore: 2 });
  assert.equal(formatNationalPhone(splitPhoneValue("256700123456")), "700 123 456");
  assert.equal(formatNationalPhone(splitPhoneValue("12025550123")), "202 555 0123");
  assert.equal(formatNationalPhone(splitPhoneValue("447911123456")), "7911 123456");
  assert.equal(paymentDateNotExtracted({ extracted: { paymentDateSource: "submission" } }), true);
  for (const original of [null, {}, { extracted: { paymentDateSource: "evidence" } }]) assert.equal(paymentDateNotExtracted(original), false);
});

test("checkout uses integer funding and referral days never reduce the cash price", () => {
  assert.deepEqual(fundingAmounts(5000, 2000, 1000), { amountToSend: 3000, remainingUgx: 2000, excessUgx: 0 });
  assert.deepEqual(fundingAmounts(5000, 2000, 5000), { amountToSend: 3000, remainingUgx: 0, excessUgx: 2000 });
  const selection = { purpose: "plan", planId: randomUUID(), method: "mtn", walletUgx: 2000, referralDays: 3 };
  assert.equal(checkoutSelectionSchema.safeParse(selection).success, true);
  for (const patch of [{ walletUgx: 0.5 }, { walletUgx: -1 }, { referralDays: 1.5 }, { referralDays: 366 }, { priceUgx: 1 }, { email: "unwanted@example.test" }])
    assert.equal(checkoutSelectionSchema.safeParse({ ...selection, ...patch }).success, false);
});

test("manual evidence remains valid after failed extraction and original text is bounded", () => {
  const input = { transactionId: "MANUAL100", amountUgx: 1000, payerPhone: "256700000123", paidAt: "2026-11-01T12:00:00+03:00",
    original: { text: "Unreadable screenshot text", extracted: {} } };
  assert.equal(receiptInputSchema.safeParse(input).success, true);
  for (const patch of [{ amountUgx: 1000.5 }, { amountUgx: 0 }, { paidAt: "yesterday" }, { verified: true }, { original: { text: "x".repeat(12001), extracted: {} } }])
    assert.equal(receiptInputSchema.safeParse({ ...input, ...patch }).success, false);
});

test("wallet contributions stay selectable even when the balance cannot cover the package", () => {
  const balances = { availableWalletUgx: 1000, availableReferralDays: 1 };
  const providers = { ...defaultSubscriptionSettings, mtnEnabled: true, mtnNumber: "256700000123", mtnName: "TEST MTN" };
  assert.equal(checkoutMethodAvailable("mtn", balances, providers), true);
  assert.equal(checkoutMethodAvailable("airtel", balances, providers), false);
  assert.equal(checkoutMethodAvailable("wallet", balances, providers), true);
  assert.equal(checkoutMethodAvailable("wallet", { ...balances, availableWalletUgx: 0 }, providers), false);
  assert.equal(checkoutMethodAvailable("referral", balances, providers), true);
  assert.equal(checkoutMethodAvailable("referral", { ...balances, availableReferralDays: 0 }, providers), false);
});

test("manual providers require an enabled flag, a valid number and a registered name", () => {
  const providers = { ...defaultSubscriptionSettings, airtelEnabled: true, airtelNumber: "0700 000 902", airtelName: " TEST AIRTEL " };
  assert.deepEqual(manualPaymentProvider(providers, "airtel"), { number: "256700000902", name: "TEST AIRTEL", reason: null });
  assert.match(manualPaymentProvider({ ...providers, airtelEnabled: false }, "airtel").reason, /disabled/u);
  assert.match(manualPaymentProvider({ ...providers, airtelName: " " }, "airtel").reason, /registered account name/u);
  assert.match(manualPaymentProvider({ ...providers, airtelNumber: "256600000001" }, "airtel").reason, /Ugandan receiving number/u);
  assert.match(manualPaymentProvider({ ...providers, airtelNumber: "254712345678" }, "airtel").reason, /Ugandan receiving number/u);
});

test("evidence dates accept provider formats, EAT and explicit zones without normalizing invalid calendar dates", () => {
  assert.equal(paymentEvidenceDate("Paid on 2026-11-01 16:20:30"), "2026-11-01T13:20:30.000Z");
  assert.equal(paymentEvidenceDate("Date: 01/11/2026 at 4:20 PM"), "2026-11-01T13:20:00.000Z");
  assert.equal(paymentEvidenceDate("01 November 2026, 04:20 AM"), "2026-11-01T01:20:00.000Z");
  assert.equal(paymentEvidenceDate("2026-11-01T13:20:00Z"), "2026-11-01T13:20:00.000Z");
  for (const value of ["31/02/2026 16:20", "01/11/2026 25:00", "01/11/2026 12:99", "Unknown date", "01/11/2026 00:20 AM"])
    assert.equal(paymentEvidenceDate(value), null);
});

test("both member checkout write URLs reject retired evidence and keep responses private", async () => {
  const member = { accountId: randomUUID(), tokenHash: "a".repeat(64), phone: "256700000123", blocked: false };
  let identity = member, allowed = true, forwarded = 0;
  const { POST } = createCheckoutHandlers(async () => ({
    config: { production: false }, settings: { settings: { paywallMode: "on" } },
    sessions: { async verify() { return identity; } },
    checkout: {
      async allow() { return allowed; },
      async confirm() { forwarded++; return { ok: false, code: "payment-retired" }; },
    },
  }));
  const request = (url, body, site = "same-origin") => new Request(`http://localhost/api/account/${url}`, { method: "POST",
    headers: { "sec-fetch-site": site, ...(body instanceof FormData ? {} : { "content-type": "application/json" }) },
    body: body instanceof FormData ? body : JSON.stringify(body) });
  const form = new FormData();
  form.set("payload", JSON.stringify({ action: "confirm", proof: { original: { text: "old evidence" } } }));
  form.set("image", new File([jpeg()], "screenshot.jpg", { type: "image/jpeg" }));
  for (const url of ["checkout", "payments"]) {
    const before = forwarded;
    assert.equal((await POST(request(url, form, "cross-site"))).status, 403);
    identity = null;
    assert.equal((await POST(request(url, form))).status, 403);
    identity = member;
    allowed = false;
    assert.equal((await POST(request(url, { action: "attach" }))).status, 429);
    allowed = true;
    for (const input of [
      form, { action: "check-evidence" }, { action: "attach" }, { action: "withdraw" }, { action: "reconfirm" },
      { action: "cancel" }, { action: "confirm", proof: {} }, { action: "confirm", selection: { method: "mtn" } },
    ]) {
      const response = await POST(request(url, input));
      assert.equal(response.status, 410);
      assert.equal((await response.json()).code, "payment-retired");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(response.headers.get("x-robots-tag"), /noindex/);
    }
    assert.equal(forwarded - before, 1, "Only the old no-proof selection reached automatic checkout validation.");
  }
});

test("stale owner clients cannot approve, change evidence or edit retired receiving settings", async () => {
  const context = { owner: { username: "owner" }, services: { database: {} } };
  const request = (pathname, body) => new Request(`http://localhost${pathname}`, { method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
  for (const action of ["approve", "reject", "verify-receipt", "approve-checkout", "review-evidence", "reject-checkout",
    "request-correction", "mark-disputed", "resolve-dispute"]) {
    const response = await createReviewHandlers().POST({ ...context, request: request(`/api/admin/payments/${randomUUID()}`, { action }) });
    assert.equal(response.status, 410);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const response = await createSettingsHandlers({ service: () => ({}) }).POST({
    ...context, request: request("/api/admin/settings", { action: "save", changes: { mtnNumber: "256700000123" } }),
  });
  assert.equal(response.status, 410);
});

test("checkout code delivery omits confirmation and verification receives only explicit assent", async () => {
  const member = { accountId: randomUUID(), tokenHash: "a".repeat(64), phone: "256700000123", blocked: false };
  const selection = { purpose: "plan", planId: randomUUID(), method: "flw", payerRoute: "alternate", walletUgx: 0, referralDays: 0 };
  const payer = "256772001201";
  const challenge = { challengeId: randomUUID(), maskedPhone: "ending 201", issuedAt: "2026-12-10T09:00:00Z",
    expiresAt: "2026-12-11T09:00:00Z", resendAt: "2026-12-10T09:01:00Z" };
  const attempt = { selection, requestKey: randomUUID(), quoteKey: "signed-quote", network: "mtn" };
  const forwarded = [];
  const { POST } = createCheckoutHandlers(async () => ({
    config: { production: false }, settings: { settings: { paywallMode: "on" } },
    sessions: { async verify() { return member; } },
    checkout: {
      flutterwaveMode: "sandbox", async allow() { return true; },
      async sendFlutterwaveCode(identity, input, phone) {
        assert.equal(identity, member);
        assert.equal(phone, payer);
        assert.deepEqual(input, { ...attempt, origin: "http://localhost" });
        return { ok: true, value: challenge };
      },
      async verifyFlutterwaveCode(identity, input, proof) {
        assert.equal(identity, member);
        assert.deepEqual(proof, { challengeId: challenge.challengeId, code: "123456" });
        forwarded.push(input.confirmed);
        return { ok: input.confirmed, value: {}, message: "Confirm the payment choices and terms." };
      },
    },
  }));
  const post = (action, details) => POST(new Request("http://localhost/api/account/checkout", {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ action, ...attempt, ...details }),
  }));
  for (const confirmed of [undefined, true]) {
    const response = await post("flutterwave-send-code", { phone: payer, confirmed });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), challenge);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  for (const confirmed of [undefined, false, "true", true]) {
    const response = await post("flutterwave-verify-code", { challengeId: challenge.challengeId, code: "123456", confirmed });
    assert.equal(response.status, confirmed === true ? 200 : 409);
  }
  assert.deepEqual(forwarded, [false, false, false, true]);
});

test("ShuleKeeper status uses a private account-scoped GET without consuming checkout attempts", async () => {
  const owner = { accountId: randomUUID(), blocked: false };
  const other = { accountId: randomUUID(), blocked: false };
  const paymentId = randomUUID();
  const pending = { id: paymentId, status: "provider-pending", providerAccepted: true };
  let signedIn = null;
  const checks = [];
  const { GET } = createCheckoutHandlers(async () => ({
    config: { production: false }, settings: { settings: { paywallMode: "off" } },
    sessions: { async verify() { return signedIn; } },
    checkout: {
      async allow() { assert.fail("A read must not count as a checkout attempt"); },
      async checkShulekeeper(member, id) {
        checks.push(id);
        return member === owner && id === paymentId
          ? { ok: true, value: pending } : { ok: false, message: "Request unavailable." };
      },
    },
  }));
  const read = (id, site = "same-origin") => GET(new Request(
    "http://localhost/api/account/checkout?scope=shulekeeper-status&payment=" + id,
    { headers: { "sec-fetch-site": site } }
  ));
  assert.equal((await read(paymentId)).status, 403);
  signedIn = { ...owner, blocked: true };
  assert.equal((await read(paymentId)).status, 403);
  signedIn = owner;
  assert.equal((await read(paymentId, "cross-site")).status, 403);
  assert.deepEqual(checks, []);
  signedIn = other;
  assert.equal((await read(paymentId)).status, 404);
  signedIn = owner;
  assert.equal((await read(randomUUID())).status, 404);
  const result = await read(paymentId);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), pending);
});

test("the Flutterwave start action ignores any email supplied by an authenticated browser", async () => {
  const member = { accountId: randomUUID(), tokenHash: "a".repeat(64), phone: "256700000123", blocked: false };
  const checkoutUrl = "https://checkout-v2.dev-flutterwave.com/captcha/verify/2363:synthetic/transaction";
  const selection = { purpose: "plan", planId: randomUUID(), method: "flw", walletUgx: 0, referralDays: 0, topUpUgx: 0 };
  const requestKey = randomUUID();
  let startInput;
  const { POST } = createCheckoutHandlers(async () => ({ config: { production: false }, settings: { settings: { paywallMode: "on" } },
    sessions: { async verify() { return member; } }, payments: {}, checkout: { flutterwaveMode: "sandbox", async allow() { return true; },
      async startFlutterwave(identity, input) { assert.equal(identity, member); startInput = input; return { ok: true, value: { checkoutUrl } }; } } }));
  const response = await POST(new Request("http://localhost/api/account/checkout", { method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ action: "start-flutterwave", selection,
      requestKey, quoteKey: "signed-quote", confirmed: true, network: "airtel", return: "/en/slips", email: "injected@example.test" }) }));
  assert.equal(response.status, 200);
  assert.deepEqual(startInput, { selection, requestKey, quoteKey: "signed-quote", confirmed: true, network: "airtel", returnTo: "/en/slips", origin: "http://localhost" });
  assert.deepEqual(await response.json(), { checkoutUrl });
  assert.equal(response.headers.get("cache-control"), "no-store");
});
