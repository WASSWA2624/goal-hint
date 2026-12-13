"use client";

import { Button } from "@/components/ui/controls";
import { MailIcon } from "@/components/ui/icons";
import type { CheckoutRequest } from "@/domain/checkout";
import { validFlutterwaveCheckoutUrl } from "@/domain/flutterwave-checkout";
import { informationHref } from "@/domain/navigation-paths";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { formatUgx } from "@/domain/subscription-plans";
import { formatPeriodEnd } from "@/domain/subscription-period";
import { createMessages } from "@/i18n/messages";
import { CheckoutActions, CheckoutPanel, CheckoutSupport } from "./checkout-parts";
import { flutterwavePaymentHelp } from "./flutterwave-payment-help";
import { ActionLink } from "./subscribe-styles";

const copy = {
  "provider-pending": ["checkout.flutterwave.statusPending", "checkout.flutterwave.pending"],
  rejected: ["checkout.flutterwave.statusFailed", null],
  cancelled: ["checkout.flutterwave.statusCancelled", "checkout.flutterwave.cancelled"],
  approved: ["checkout.flutterwave.statusApproved", null],
  reversed: ["checkout.flutterwave.statusReversed", "checkout.flutterwave.reversed"],
} as const;

export function FlutterwavePaymentStatus({ locale, request, settings, first, busy, checkoutClosed, onCheck, onChoose, embedded = false, manageHref, error, whatsappOnly = false }: {
  locale: string; request: CheckoutRequest; settings: SupportContactSettings & { supportEmail: string | null }; first: boolean; busy: boolean;
  checkoutClosed: boolean; onCheck: () => void; onChoose?: (() => void) | undefined; embedded?: boolean; manageHref?: string; error?: string;
  whatsappOnly?: boolean;
}) {
  const m = createMessages(locale);
  const [title, statusDescription] = copy[request.status as keyof typeof copy] ?? copy["provider-pending"];
  const pending = request.status === "provider-pending";
  const description = pending && request.checkoutProvider === "shulekeeper" ? "checkout.shulekeeper.pending" : statusDescription;
  const failed = request.status === "rejected";
  const checkable = pending || request.status === "cancelled";
  const resume = checkable && request.checkoutUrl && validFlutterwaveCheckoutUrl(request.checkoutUrl) ? request.checkoutUrl : null;
  const choose = onChoose;
  const help = failed ? flutterwavePaymentHelp(settings, request) : null;
  return <CheckoutPanel as={embedded ? "div" : undefined} id={first ? "report" : undefined} data-checkout-status={request.status} aria-busy={busy}>
    {!embedded && <><header role="status">
      <h2>{m.text(title)}</h2>
      <p>{m.text("subscribe.referenceLabel")} <strong>{request.reference}</strong></p>
    </header>
    <p>{request.planName} · {formatUgx(request.priceUgx)}</p></>}
    {checkoutClosed && pending && <p>{m.text("checkout.flutterwave.checkoutClosed")}</p>}
    {description && <p>{m.text(description)}</p>}
    {request.status === "approved" && request.endsAt && <p>{m.text("checkout.flutterwave.approved", { time: formatPeriodEnd(new Date(request.endsAt)) })}</p>}
    {(checkable || choose || manageHref) && <CheckoutActions>
      {checkable && <Button type="button" variant="secondary" disabled={busy} onClick={onCheck}>{m.text("checkout.flutterwave.checkStatus")}</Button>}
      {resume && <Button type="button" disabled={busy} onClick={() => window.location.assign(resume)}>
        {m.text(pending ? "checkout.flutterwave.resume" : "checkout.flutterwave.retry")}
      </Button>}
      {manageHref && <ActionLink href={manageHref} variant="secondary" prefetch={false}>Manage</ActionLink>}
      {choose && <Button type="button" variant="secondary" disabled={busy} onClick={choose}>New purchase</Button>}
    </CheckoutActions>}
    {error && <p role="alert">{error}</p>}
    <CheckoutSupport settings={settings} whatsappOnly={whatsappOnly} contactHref={whatsappOnly ? informationHref("contact", locale) : undefined}
      context={{ stage: "status", purpose: request.purpose, planName: request.planName,
      amountUgx: request.priceUgx, reference: request.reference, status: request.status }} />
    {help?.email && <div><ActionLink href={help.email} variant="quiet" data-analytics-ignore><MailIcon />{m.text("subscribe.emailAdmin")}</ActionLink></div>}
  </CheckoutPanel>;
}
