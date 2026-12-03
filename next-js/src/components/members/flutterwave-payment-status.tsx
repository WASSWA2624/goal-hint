"use client";

import { Button } from "@/components/ui/controls";
import { ChatIcon, MailIcon, PhoneIcon } from "@/components/ui/icons";
import type { CheckoutRequest } from "@/domain/checkout";
import { validFlutterwaveCheckoutUrl } from "@/domain/flutterwave-checkout";
import type { PublicSubscriptionSettings } from "@/domain/public-subscription-settings";
import { formatUgx } from "@/domain/subscription-plans";
import { formatPeriodEnd } from "@/domain/subscription-period";
import { createMessages } from "@/i18n/messages";
import { CheckoutActions, CheckoutPanel, CheckoutSupport } from "./checkout-parts";
import { flutterwavePaymentHelp } from "./flutterwave-payment-help";
import { ActionLink, HelpTitle } from "./subscribe-styles";

const copy = {
  "provider-pending": ["checkout.flutterwave.statusPending", "checkout.flutterwave.pending"],
  rejected: ["checkout.flutterwave.statusFailed", null],
  cancelled: ["checkout.flutterwave.statusCancelled", "checkout.flutterwave.cancelled"],
  approved: ["checkout.flutterwave.statusApproved", null],
  reversed: ["checkout.flutterwave.statusReversed", "checkout.flutterwave.reversed"],
} as const;

export function FlutterwavePaymentStatus({ locale, request, settings, first, busy, checkoutClosed, onCheck, onChoose }: {
  locale: string; request: CheckoutRequest; settings: PublicSubscriptionSettings; first: boolean; busy: boolean;
  checkoutClosed: boolean; onCheck: () => void; onChoose?: (() => void) | undefined;
}) {
  const m = createMessages(locale);
  const [title, description] = copy[request.status as keyof typeof copy] ?? copy["provider-pending"];
  const pending = request.status === "provider-pending";
  const failed = request.status === "rejected";
  const checkable = pending || request.status === "cancelled";
  const resume = checkable && request.checkoutUrl && validFlutterwaveCheckoutUrl(request.checkoutUrl) ? request.checkoutUrl : null;
  const choose = !failed && onChoose;
  const help = failed ? flutterwavePaymentHelp(settings, request) : null;
  return <CheckoutPanel id={first ? "report" : undefined} data-checkout-status={request.status} aria-busy={busy}>
    <header role="status">
      <h2>{m.text(title)}</h2>
      <p>{m.text("subscribe.referenceLabel")} <strong>{request.reference}</strong></p>
    </header>
    <p>{request.planName} · {formatUgx(request.priceUgx)}</p>
    {checkoutClosed && pending && <p>{m.text("checkout.flutterwave.checkoutClosed")}</p>}
    {description && <p>{m.text(description)}</p>}
    {request.status === "approved" && request.endsAt && <p>{m.text("checkout.flutterwave.approved", { time: formatPeriodEnd(new Date(request.endsAt)) })}</p>}
    {(checkable || choose) && <CheckoutActions>
      {checkable && <Button type="button" variant="secondary" disabled={busy} onClick={onCheck}>{m.text("checkout.flutterwave.checkStatus")}</Button>}
      {resume && <Button type="button" disabled={busy} onClick={() => window.location.assign(resume)}>
        {m.text(pending ? "checkout.flutterwave.resume" : "checkout.flutterwave.retry")}
      </Button>}
      {choose && <Button type="button" variant="secondary" disabled={busy} onClick={choose}>
        {m.text(pending ? "checkout.flutterwave.anotherMethod" : "checkout.flutterwave.newPurchase")}
      </Button>}
    </CheckoutActions>}
    {(checkable || request.status === "reversed") && <CheckoutSupport settings={settings} reference={request.reference} />}
    {help && (help.whatsapp || help.call || help.email) && <>
      <HelpTitle as="h3">{m.text("checkout.flutterwave.help")}</HelpTitle>
      <CheckoutActions data-checkout-support>
        {help.whatsapp && <ActionLink href={help.whatsapp} data-analytics-ignore><ChatIcon />{m.text("subscribe.whatsappAdmin")}</ActionLink>}
        {help.call && <ActionLink href={help.call} variant={help.whatsapp ? "secondary" : "primary"} data-analytics-ignore>
          <PhoneIcon />{m.text("subscribe.callAdmin")}
        </ActionLink>}
        {help.email && <ActionLink href={help.email} variant={help.whatsapp ? "secondary" : "primary"} data-analytics-ignore>
          <MailIcon />{m.text("subscribe.emailAdmin")}
        </ActionLink>}
      </CheckoutActions>
    </>}
  </CheckoutPanel>;
}
