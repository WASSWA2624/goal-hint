import { isCanonicalPhone, smsHref, telHref, waHref } from "./phone.ts";
import { contactPageEmailHref } from "./contact-page-email.ts";
import { flutterwaveSessionMinutes } from "./flutterwave-checkout.ts";
import { formatMoney } from "./payment-markets.ts";
import { supportContactsOf, type SupportContactSettings } from "./support-contacts.ts";

export type PaymentSupportContext = {
  purpose?: string;
  planName?: string;
  amountUgx?: number; currency?: string | undefined;
  reference?: string;
  status?: string;
};

export type SubscriptionPaymentSupport = {
  purpose?: string;
  status: string;
  endsAt: string | null;
  submittedAt?: string;
  verifiedUgx?: number;
  amountToSend?: number;
  subscriptionGranted?: boolean;
};

/** A missing grant qualifies immediately after confirmation. Unconfirmed requests get the existing provider window. */
export function subscriptionPaymentSupportAt(payment: SubscriptionPaymentSupport, { includeFailed = false } = {}): number | null {
  if ((payment.purpose && payment.purpose !== "plan") || payment.subscriptionGranted || payment.endsAt) return null;
  if (includeFailed && ["rejected", "cancelled", "reversed"].includes(payment.status)) return 0;
  const awaitingConfirmation = payment.status === "provider-pending" || payment.status === "pending";
  const verifiedUgx = payment.verifiedUgx ?? 0;
  const verified = awaitingConfirmation && verifiedUgx > 0 && verifiedUgx >= (payment.amountToSend ?? 0);
  if (payment.status === "approved" || payment.status === "provider-credit" || verified) return 0;
  const submittedAt = payment.submittedAt ? Date.parse(payment.submittedAt) : NaN;
  return awaitingConfirmation && Number.isFinite(submittedAt) ? submittedAt + flutterwaveSessionMinutes * 60_000 : null;
}

const statusHelp: Readonly<Record<string, string>> = {
  "provider-pending": "My payment is pending.",
  "provider-credit": "My payment was credited to my wallet.",
  pending: "My payment is awaiting approval.",
  "awaiting-proof": "My request needs payment proof.",
  remaining: "My payment has a remaining balance.",
  correction: "My payment needs a correction.",
  disputed: "My payment needs attention.",
  reconfirm: "My request needs confirmation.",
  approved: "My payment was approved.",
  cancelled: "My request was cancelled.",
  rejected: "My payment was unsuccessful.",
  reversed: "My payment was reversed.",
};

export function paymentSupportMessage(context: PaymentSupportContext): string {
  const plan = context.planName?.trim();
  const purchase = context.purpose === "topup" ? "wallet top-up" : context.purpose === "referral" ? "earned days redemption"
    : plan ? `${plan} package` : "";
  const amount = context.amountUgx && Number.isSafeInteger(context.amountUgx) && context.amountUgx > 0
    ? formatMoney(context.amountUgx, context.currency) : "";
  const subject = context.reference ? `with payment request ${context.reference}` : "checking my payment";
  const details = [purchase, amount].filter(Boolean).join(", ");
  const suffix = details ? ` (${details})` : "";
  const status = context.status && Object.hasOwn(statusHelp, context.status) ? statusHelp[context.status] : "";
  return `Hello, I need help ${subject}${suffix}.${status ? ` ${status}` : ""}`;
}

export function paymentSupportLinks(settings: SupportContactSettings & { supportEmail?: string | null }, context: PaymentSupportContext) {
  const contacts = supportContactsOf(settings).filter(contact => isCanonicalPhone(contact.phone));
  const call = contacts.find(contact => contact.calls);
  const whatsapp = contacts.find(contact => contact.whatsapp);
  const draft = paymentSupportMessage(context);
  return {
    whatsapp: whatsapp ? waHref(whatsapp.phone, draft) : null,
    call: call ? telHref(call.phone) : null,
    text: call ? smsHref(call.phone, draft) : null,
    email: settings.supportEmail ? `${contactPageEmailHref(settings.supportEmail)}?body=${encodeURIComponent(draft)}` : null,
  };
}
