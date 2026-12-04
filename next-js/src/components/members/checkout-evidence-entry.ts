import { checkoutRules } from "../../domain/checkout.ts";
import { parseTransactionId } from "../../domain/payment.ts";
import { paymentOcrReviewThreshold } from "../../domain/payment-ocr-result.ts";
import { paymentEvidence } from "../../domain/payment-sms.ts";
import { validMobilePhone } from "../../domain/phone-mobile.ts";

type EvidenceSource = "message" | "image";
type ExtractedField = "transactionId" | "amountUgx";
type FieldSource = EvidenceSource | "manual";
export type CheckoutEvidenceFields = Record<ExtractedField, string> & {
  fieldSources: Partial<Record<ExtractedField, FieldSource>>;
};

export function readCheckoutEvidence(text: string, confidence?: number | null) {
  const parsed = paymentEvidence(text, {}, { bare: false });
  // Absence of a known format is inconclusive. Only flag affirmative unrelated content.
  const plainlyUnrelated = /^(?:https?:\/\/\S+|(?:hi|hello|good morning|good evening)[!. ]*)$/iu.test(text.trim())
    || /\b(?:verification code|sign-in code|password reset)\b/iu.test(text)
    || new Set(text.toLowerCase().match(/\b(?:kick.?off|betting odds|full.?time score)\b/gu)).size > 1;
  const shoppingList = /^\s*(?:shopping|grocery) list\b/iu.test(text) && !parsed.transactionId && parsed.amount === null;
  const unrelated = !parsed.network && (shoppingList || plainlyUnrelated && !/\b(?:payment|transaction|transfer|sent|paid|receipt)\b/iu.test(text))
    && (confidence === undefined || confidence !== null && confidence >= paymentOcrReviewThreshold);
  if (unrelated) return { transactionId: null, amount: null, kind: "unrelated" as const };
  return { ...parsed, kind: parsed.transactionId || parsed.amount !== null ? "readable" as const : "unclear" as const };
}

export function updateEvidenceFields(current: CheckoutEvidenceFields, message: string, screenshot: string, confidence?: number | null): CheckoutEvidenceFields {
  const sources = { message: readCheckoutEvidence(message), image: readCheckoutEvidence(screenshot, confidence) };
  const fields = { transactionId: current.transactionId, amountUgx: current.amountUgx, fieldSources: { ...current.fieldSources } };
  for (const field of ["transactionId", "amountUgx"] as const) {
    if (fields.fieldSources[field] === "manual") continue;
    const value = (source: EvidenceSource) => field === "transactionId" ? sources[source].transactionId : sources[source].amount;
    const previous = fields.fieldSources[field];
    const source = previous && value(previous) !== null ? previous : value("message") !== null ? "message" : value("image") !== null ? "image" : undefined;
    fields[field] = source ? String(value(source)) : "";
    if (source) fields.fieldSources[field] = source;
    else delete fields.fieldSources[field];
  }
  return fields;
}

export function checkoutEntryIssues({ text, hasImage, screenshotReady, unrelated, transactionId, amountUgx, payerPhone }: {
  text: string; hasImage: boolean; screenshotReady: boolean; unrelated: boolean; transactionId: string; amountUgx: string; payerPhone: string;
}) {
  const amount = Number(amountUgx);
  return {
    proof: unrelated ? "Add a payment screenshot or message." : !hasImage && !text.trim() ? "Message or screenshot required."
      : hasImage && !screenshotReady ? "Recheck or remove the screenshot." : "",
    transactionId: !transactionId.trim() ? "Enter transaction ID." : !parseTransactionId(transactionId) ? "Check transaction ID." : "",
    amountUgx: !amountUgx.trim() ? "Enter amount paid." : !Number.isSafeInteger(amount) || amount <= 0 || amount > checkoutRules.maximumUgx ? "Check amount paid." : "",
    payerPhone: !payerPhone.trim() || payerPhone === "256" ? "Enter phone number." : !validMobilePhone(payerPhone) ? "Check phone number." : "",
  };
}

export function reportedPaymentBalance(cashDue: number, verifiedUgx: number, amountUgx: string) {
  const reported = Number(amountUgx);
  return Number.isSafeInteger(reported) && reported > 0 && reported <= checkoutRules.maximumUgx
    ? reported + verifiedUgx - cashDue : null;
}
