import type { CheckoutRequest } from "../../domain/checkout.ts";
import { contactPageEmailHref } from "../../domain/contact-page-email.ts";
import { paymentSupportLinks } from "../../domain/payment-support.ts";
import type { SupportContactSettings } from "../../domain/support-contacts.ts";

export function flutterwavePaymentHelp(settings: SupportContactSettings & { supportEmail: string | null },
  request: Pick<CheckoutRequest, "planName" | "priceUgx" | "reference">) {
  const { whatsapp, call } = paymentSupportLinks(settings, {
    stage: "status", status: "rejected", amountUgx: request.priceUgx, planName: request.planName, reference: request.reference,
  });
  return {
    whatsapp,
    call,
    email: !call && settings.supportEmail ? contactPageEmailHref(settings.supportEmail) : null,
  };
}
