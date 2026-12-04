import { isCanonicalPhone, smsHref, telHref, waHref } from "./phone.ts";
import { formatUgx } from "./subscription-plans.ts";
import { supportContactsOf, type SupportContactSettings } from "./support-contacts.ts";

export type PaymentSupportContext = {
  stage: "package" | "pay" | "details" | "review" | "status";
  purpose?: string;
  planName?: string;
  amountUgx?: number;
  reference?: string;
  status?: string;
};

const stageHelp = {
  package: "choosing a package",
  pay: "making a payment",
  details: "adding proof of payment",
  review: "reviewing my payment details",
  status: "checking my payment",
};

const statusHelp: Readonly<Record<string, string>> = {
  "provider-pending": "My payment is pending.",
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
    ? formatUgx(context.amountUgx) : "";
  const choosingPlan = context.stage === "package" && !context.reference && Boolean(plan);
  const subject = context.reference ? `with payment request ${context.reference}`
    : choosingPlan ? `subscribing to the ${purchase}` : stageHelp[context.stage];
  const details = [purchase, amount].filter(Boolean).join(", ");
  const suffix = details && (context.stage !== "package" || !plan || context.reference) ? ` (${details})` : "";
  const status = context.status && Object.hasOwn(statusHelp, context.status) ? statusHelp[context.status] : "";
  return `Hello, I need help ${subject}${suffix}.${status ? ` ${status}` : ""}`;
}

export function paymentSupportLinks(settings: SupportContactSettings, context: PaymentSupportContext) {
  const contacts = supportContactsOf(settings).filter(contact => isCanonicalPhone(contact.phone));
  const call = contacts.find(contact => contact.calls);
  const whatsapp = contacts.find(contact => contact.whatsapp);
  const draft = paymentSupportMessage(context);
  return {
    whatsapp: whatsapp ? waHref(whatsapp.phone, draft) : null,
    call: call ? telHref(call.phone) : null,
    text: call ? smsHref(call.phone, draft) : null,
  };
}
