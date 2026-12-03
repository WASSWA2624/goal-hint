import type { CheckoutRequest } from "../../domain/checkout.ts";
import { contactPageEmailHref } from "../../domain/contact-page-email.ts";
import { telHref, waHref } from "../../domain/phone.ts";
import { formatUgx } from "../../domain/subscription-plans.ts";
import { supportContactsOf, type SupportContactSettings } from "../../domain/support-contacts.ts";

export function flutterwavePaymentHelp(settings: SupportContactSettings & { supportEmail: string | null },
  request: Pick<CheckoutRequest, "planName" | "priceUgx" | "reference">) {
  const contacts = supportContactsOf(settings);
  const whatsapp = contacts.find(contact => contact.whatsapp);
  const call = contacts.find(contact => contact.calls);
  const plan = request.planName.trim();
  const amount = request.priceUgx > 0 ? formatUgx(request.priceUgx) : "";
  const purchase = plan && amount ? `${plan} (${amount})` : plan || amount;
  const text = `Hi Goal Hint, my Flutterwave payment${purchase ? ` for ${purchase}` : ""} did not complete. Could you check payment request ${request.reference}?`;
  return {
    whatsapp: whatsapp ? waHref(whatsapp.phone, text) : null,
    call: call ? telHref(call.phone) : null,
    email: !call && settings.supportEmail ? contactPageEmailHref(settings.supportEmail) : null,
  };
}
