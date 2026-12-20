"use client";

import { Button } from "@/components/ui/controls";
import { Stack } from "@/components/ui/layout";
import type { CheckoutRequest } from "@/domain/checkout";
import { validFlutterwaveCheckoutUrl } from "@/domain/flutterwave-checkout";
import { formatMoney } from "@/domain/payment-markets";
import { formatPeriodEnd } from "@/domain/subscription-period";
import { createMessages } from "@/i18n/messages";
import { CheckoutActions } from "./checkout-parts";

const copy = {
  "provider-pending": "checkout.flutterwave.pending",
  cancelled: "checkout.flutterwave.cancelled",
  reversed: "checkout.flutterwave.reversed",
} as const;

export function FlutterwavePaymentStatus({ locale, request, busy, checkoutClosed, onCheck }: {
  locale: string; request: CheckoutRequest; busy: boolean; checkoutClosed: boolean; onCheck: () => void;
}) {
  const m = createMessages(locale);
  const credited = request.status === "provider-credit";
  const description = copy[request.status as keyof typeof copy];
  const pending = request.status === "provider-pending";
  const resolving = pending && request.verifiedUgx > 0;
  const cancelled = request.status === "cancelled";
  const mayResume = pending || cancelled || request.status === "rejected";
  const resume = request.checkoutProvider !== "shulekeeper" && mayResume && !resolving && request.checkoutUrl
    && validFlutterwaveCheckoutUrl(request.checkoutUrl) ? request.checkoutUrl : null;
  return <Stack $gap="sm" data-checkout-status={request.status} aria-busy={busy || undefined}>
    {request.payerRoute === "card" ? <p data-payment-payer>Visa Card</p> : request.maskedPayerPhone && <p data-payment-payer>{request.payerNetwork === "mtn" ? "MTN Mobile Money"
      : request.payerNetwork === "airtel" ? "Airtel Money" : "Mobile Money"} · {request.maskedPayerPhone}</p>}
    {(credited || request.status === "approved" && request.purpose === "topup") &&
      <p>{formatMoney(request.verifiedUgx, request.currency)} was added to your wallet.</p>}
    {checkoutClosed && pending && <p>{m.text("checkout.flutterwave.checkoutClosed")}</p>}
    {resolving ? <p>We verified your payment and are resolving the settlement. Contact support if you need help.</p>
      : !credited && description && <p>{m.text(description)}</p>}
    {request.status === "approved" && request.endsAt && <p>{m.text("checkout.flutterwave.approved", { time: formatPeriodEnd(new Date(request.endsAt)) })}</p>}
    {mayResume && <CheckoutActions>
      <Button type="button" variant="secondary" disabled={busy} onClick={onCheck}>{m.text("checkout.flutterwave.checkStatus")}</Button>
      {resume && <Button type="button" disabled={busy} onClick={() => window.location.assign(resume)}>
        {m.text(pending ? "checkout.flutterwave.resume" : "checkout.flutterwave.retry")}
      </Button>}
    </CheckoutActions>}
  </Stack>;
}
