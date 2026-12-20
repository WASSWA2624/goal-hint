import { z } from "zod";
import { manualPaymentProvider, type ManualPaymentSettings } from "./subscription-settings.ts";
import { paymentMessageSource } from "./checkout-evidence.ts";
import { parseScreenshotOcr } from "./payment-screenshot.ts";

export const checkoutRules = Object.freeze({ reservationMs: 48 * 3_600_000, pageSize: 30, maximumUgx: 2_000_000_000 });
export const alternatePayerPackageFeeUgx = 100;
export const checkoutPayerRoute = z.enum(["registered", "alternate", "card"]);
export type CheckoutPayerRoute = z.infer<typeof checkoutPayerRoute>;
export const checkoutOpenStatuses = ["pending", "remaining", "disputed", "correction", "reconfirm"] as const;
export const duplicateReceiptMessage = "This transaction is already linked to a payment request. Contact support with your request ID.";
export const checkoutLabels: Record<string, string> = {
  pending: "Submitted — awaiting admin approval", remaining: "Awaiting remaining payment", disputed: "Disputed — under review",
  approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", correction: "Correction requested", reconfirm: "Confirmation required",
  "provider-credit": "Payment credited to wallet",
  superseded: "Replaced report",
};
const money = z.number().int().min(0).max(checkoutRules.maximumUgx);
export const checkoutSelectionSchema = z.object({
  purpose: z.enum(["plan", "referral", "topup"]), planId: z.uuid().nullable(), topUpUgx: money.default(0),
  method: z.enum(["mtn", "airtel", "wallet", "referral", "flw"]), walletUgx: money, referralDays: z.number().int().min(0).max(365),
  payerRoute: checkoutPayerRoute.optional(),
}).strict();
export type CheckoutSelection = z.infer<typeof checkoutSelectionSchema>;
export const receiptInputSchema = z.object({
  transactionId: z.string().trim().min(4).max(40), amountUgx: money.min(1), payerPhone: z.string().min(8).max(20),
  paidAt: z.iso.datetime({ offset: true }),
  warningsAccepted: z.boolean().default(false),
  original: z.object({ text: z.string().max(12_000), extracted: z.record(z.string(), z.union([z.string(), z.number(), z.null()]))
    .refine(fields => paymentMessageSource(fields) !== "invalid", { message: "Invalid transaction message source." })
    .refine(fields => fields.screenshotText === undefined || typeof fields.screenshotText === "string" && fields.screenshotText.length <= 12_000,
      { message: "Extracted screenshot text must contain at most 12,000 characters.", path: ["screenshotText"] })
    .refine(fields => fields.screenshotOcr === undefined || typeof fields.screenshotText === "string" && parseScreenshotOcr(fields.screenshotOcr) !== null,
      { message: "Recognition details require valid bounded metadata and the original extracted text.", path: ["screenshotOcr"] }) }).strict(),
}).strict();
export type ReceiptInput = z.infer<typeof receiptInputSchema>;
export const checkoutEvidenceSchema = z.object({ provider: z.enum(["mtn", "airtel"]), transactionId: z.string().trim().min(4).max(40),
  submissionId: z.uuid().nullable().default(null), imageSha256: z.string().regex(/^[a-f0-9]{64}$/u).nullable().default(null) }).strict();
export type CheckoutEvidenceCheck = { reuse: "available" | "current" | "own" | "reported"; imageRepeated: boolean; reference?: string };
export type CheckoutQuote = CheckoutSelection & { country?: string; currency?: string; quoteKey: string; planName: string; priceUgx: number; totalUgx: number; durationDays: number;
  checkoutProvider?: "shulekeeper";
  amountToSend: number; availableWalletUgx: number; availableReferralDays: number; recipient: string | null; recipientName: string | null };
export type CheckoutRequest = { country?: string; currency?: string; payerRoute?: string | null | undefined; id: string; reference: string; status: string; purpose: string; method: string; planId: string | null;
  checkoutProvider?: "shulekeeper";
  providerAccepted?: boolean;
  subscriptionGranted?: boolean;
  planName: string; priceUgx: number; durationDays: number; walletUgx: number; referralDays: number; amountToSend: number;
  reportedUgx: number; verifiedUgx: number; remainingUgx: number; excessUgx: number; endsAt: string | null;
  reservationUntil: string | null; reason: string | null; revision: number; checkoutUrl?: string | null;
  submittedAt?: string; receivingNumber?: string | null; decisionActor?: "member" | "admin" | "provider" | "system" | null;
  totalUgx?: number; maskedPayerPhone?: string | null; payerNetwork?: string | null;
  canReconfirmWithClosedSales?: boolean;
  receipts: { id: string; transactionId: string; amountUgx: number; paidAt: string; verified: boolean; disputed: boolean; withdrawn: boolean;
    canWithdraw?: boolean }[] };
type CheckoutFunding = { country?: string | null; currency?: string | null; cardAvailable?: boolean; availableWalletUgx: number; availableReferralDays: number;
  flutterwaveAvailable?: boolean; shulekeeperAvailable?: boolean; registeredPayerAvailable?: boolean; alternatePayerAvailable?: boolean };
export type CheckoutPurchaseView = CheckoutFunding;
export type CheckoutView = CheckoutFunding & { lastMethod: string | null; requests: CheckoutRequest[]; maskedRegisteredPhone?: string | null };

export function canAttachCheckoutProof(request: CheckoutRequest): boolean {
  return (request.method === "mtn" || request.method === "airtel") && !!request.reservationUntil
    && (checkoutOpenStatuses as readonly string[]).includes(request.status) && request.status !== "disputed";
}

export function awaitingCheckoutProof(request: CheckoutRequest): boolean {
  return (request.method === "mtn" || request.method === "airtel") && ["pending", "remaining"].includes(request.status)
    && request.remainingUgx > 0 && !request.receipts.some(receipt => !receipt.withdrawn && !receipt.verified);
}

export function checkoutRequestLabel(request: CheckoutRequest): string {
  if (request.method === "flw") {
    if (request.status === "provider-pending") return "Payment pending";
    if (request.status === "provider-credit") return "Payment credited to wallet";
    if (request.status === "rejected") return "Payment failed";
    if (request.status === "cancelled") return "Payment cancelled";
  }
  if (request.status === "cancelled") return request.decisionActor === "member" ? "You cancelled this request"
    : request.decisionActor === "admin" ? "Admin cancelled this request" : "Request cancelled";
  if (request.status === "pending" && awaitingCheckoutProof(request)) return "Awaiting payment proof";
  if (request.status === "pending") return "Awaiting approval";
  if (request.status === "approved") return "Payment successful";
  if (request.status === "rejected") return "Payment rejected";
  if (request.status === "reversed") return "Payment reversed";
  return checkoutLabels[request.status] ?? "Payment status unavailable";
}
export function checkoutMethodAvailable(method: string, balances: Pick<CheckoutView, "availableWalletUgx" | "availableReferralDays" | "flutterwaveAvailable">,
  providers: ManualPaymentSettings) {
  if (method === "flw") return balances.flutterwaveAvailable === true;
  return method === "mtn" || method === "airtel" ? manualPaymentProvider(providers, method).reason === null
    : method === "wallet" ? balances.availableWalletUgx > 0 : method === "referral" && balances.availableReferralDays > 0;
}
export function fundingAmounts(priceUgx: number, walletUgx: number, externalUgx = 0) {
  const amountToSend = Math.max(0, priceUgx - walletUgx);
  return { amountToSend, remainingUgx: Math.max(0, amountToSend - externalUgx), excessUgx: Math.max(0, externalUgx - amountToSend) };
}
