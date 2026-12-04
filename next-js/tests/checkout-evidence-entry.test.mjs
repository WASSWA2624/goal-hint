import assert from "node:assert/strict";
import test from "node:test";
import { checkoutEntryIssues, readCheckoutEvidence, reportedPaymentBalance, updateEvidenceFields } from "../src/components/members/checkout-evidence-entry.ts";

const blank = { transactionId: "", amountUgx: "", fieldSources: {} };
const message = "MTN. You sent UGX 1,100 to 0700000901. Fee UGX 300. From 0700000123. Transaction ID: TEST1234.";
const image = "MTN. You sent UGX 800 to 0700000901. Fee UGX 200. Transaction ID: IMAGE5678.";

test("each extracted value follows its source and falls back to remaining evidence", () => {
  const fromImage = updateEvidenceFields(blank, "", image, 95);
  assert.deepEqual(fromImage, { transactionId: "IMAGE5678", amountUgx: "800", fieldSources: { transactionId: "image", amountUgx: "image" } });
  const withMessage = updateEvidenceFields(fromImage, message, image, 95);
  assert.deepEqual(withMessage, fromImage, "Independent proof does not overwrite the displayed suggestions");
  const withoutImage = updateEvidenceFields(withMessage, message, "");
  assert.deepEqual(withoutImage, { transactionId: "TEST1234", amountUgx: "1100", fieldSources: { transactionId: "message", amountUgx: "message" } });
  assert.deepEqual(updateEvidenceFields(withoutImage, "", ""), blank);
  assert.equal(Object.hasOwn(withoutImage, "payerPhone"), false, "A sender-like number never becomes an entered phone number");
});

test("replacing evidence only changes extracted fields", () => {
  const fromMessage = updateEvidenceFields(blank, message, "");
  const corrected = { ...fromMessage, transactionId: "MANUAL1234", fieldSources: { ...fromMessage.fieldSources, transactionId: "manual" } };
  const changed = updateEvidenceFields(corrected, "This is an unfamiliar receipt layout.", image, 95);
  assert.deepEqual(changed, { transactionId: "MANUAL1234", amountUgx: "800", fieldSources: { transactionId: "manual", amountUgx: "image" } });
  const removed = updateEvidenceFields(changed, "", "");
  assert.equal(removed.transactionId, "MANUAL1234");
  assert.equal(removed.amountUgx, "");
});

test("clear unrelated content yields no suggestions and unclear proof stays eligible for human review", () => {
  assert.equal(readCheckoutEvidence("Full-time score. Betting odds. Amount: 500", 95).kind, "unrelated");
  assert.equal(readCheckoutEvidence("Full-time score. Betting odds.", 40).kind, "unclear");
  assert.equal(readCheckoutEvidence("Your verification code is 123456.").kind, "unrelated");
  assert.equal(readCheckoutEvidence("Historical mobile transfer record in an unfamiliar format.").kind, "unclear");
  assert.equal(readCheckoutEvidence(message).amount, 1100);
  assert.deepEqual(updateEvidenceFields(blank, "", "Full-time score. Betting odds. Amount: 500", 95), blank);
});

test("proof and field validation remain independent", () => {
  const input = { ...blank, text: "", hasImage: false, screenshotReady: false, unrelated: false, payerPhone: "" };
  assert.deepEqual(checkoutEntryIssues(input), {
    proof: "Message or screenshot required.", transactionId: "Enter transaction ID.", amountUgx: "Enter amount paid.", payerPhone: "Enter phone number.",
  });
  const fields = { ...input, transactionId: "TEST1234", amountUgx: "1100", payerPhone: "256700000123" };
  assert.equal(checkoutEntryIssues(fields).proof, "Message or screenshot required.", "Field values alone are not payment proof");
  const withUnknownImage = { ...fields, hasImage: true, screenshotReady: true };
  assert.deepEqual(checkoutEntryIssues(withUnknownImage), { proof: "", transactionId: "", amountUgx: "", payerPhone: "" });
  assert.equal(checkoutEntryIssues({ ...withUnknownImage, unrelated: true }).proof, "Add a payment screenshot or message.");
  assert.equal(checkoutEntryIssues({ ...withUnknownImage, payerPhone: "256" }).payerPhone, "Enter phone number.");
  assert.equal(checkoutEntryIssues({ ...withUnknownImage, payerPhone: "070" }).payerPhone, "Check phone number.");
  assert.equal(checkoutEntryIssues({ ...withUnknownImage, amountUgx: "2000000001" }).amountUgx, "Check amount paid.");
});

test("reported amount compares with quoted cash and previously verified receipts", () => {
  assert.equal(reportedPaymentBalance(500, 0, "1100"), 600);
  assert.equal(reportedPaymentBalance(500, 0, "300"), -200);
  assert.equal(reportedPaymentBalance(500, 200, "300"), 0);
  assert.equal(reportedPaymentBalance(500, 200, "400"), 100);
  assert.equal(reportedPaymentBalance(500, 0, ""), null);
  assert.equal(reportedPaymentBalance(500, 0, "100.5"), null);
});
