"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import NavigationLink from "@/components/navigation/navigation-link";
import { ChevronDownIcon, ClockIcon, InfoIcon, ResetIcon } from "@/components/ui/icons";
import type { PaymentStatus } from "@/domain/payment";
import { accountPaymentHref, walletTopUpHref } from "@/domain/account-navigation";
import { memberNextPath } from "@/domain/member-navigation";
import { informationHref } from "@/domain/navigation-paths";
import { paymentSupportLinks, type PaymentSupportContext } from "@/domain/payment-support";
import { formatPeriodEnd } from "@/domain/subscription-period";
import type { SubscriptionSettings } from "@/domain/subscription-settings";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { createMessages } from "@/i18n/messages";
import { AccountActionLink, AccountBlock, AccountBlockText, AccountFine } from "./account-overview";
import { CheckoutSupport } from "./checkout-parts";
import { richText } from "./rich-text";
import { refreshMemberSession } from "./member-session";
import { Action, Disclosure, Note, PaymentReviewBox, StatusFacts, StatusTitle } from "./subscribe-styles";
import { checkoutLabels } from "@/domain/checkout";

export type StatusSettings = SupportContactSettings & Pick<SubscriptionSettings, "reviewTime">;
const rejectReasons = ["unreadable", "amount-mismatch", "not-received", "duplicate", "wrong-number", "other"] as const;
type RejectReason = (typeof rejectReasons)[number];
const reasonOf = (code: string | null): RejectReason => rejectReasons.find((reason) => reason === code) ?? "other";

export function PaymentStatusSupport({ locale, settings, context }: { locale: string; settings: SupportContactSettings; context: PaymentSupportContext }) {
  const links = paymentSupportLinks(settings, context);
  return links.call || links.whatsapp || links.text ? <CheckoutSupport settings={settings} context={context} />
    : <AccountActionLink href={informationHref("contact", locale)} prefetch={false}>{createMessages(locale).text("account.contactSupport")}</AccountActionLink>;
}

function reportSupportContext(status: PaymentStatus): PaymentSupportContext {
  return { stage: "status", purpose: status.purpose ?? "plan", planName: status.planName,
    amountUgx: status.priceUgx, reference: status.reference, status: status.status };
}

/** While a report waits, re-read the page every 20 s and whenever the tab comes back. router.refresh also drops the
 * client router cache, so the render that first shows the approval already carries the unlocked tier to every gated page. */
export function useApprovalRefresh(waiting: boolean, refreshAt: string | null = null) {
  const router = useRouter();
  useEffect(() => {
    const expiresAt = refreshAt ? Date.parse(refreshAt) : NaN;
    if (!waiting && !Number.isFinite(expiresAt)) return;
    void refreshMemberSession();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh(); void refreshMemberSession();
    };
    const onRestore = () => { if (waiting || expiresAt <= Date.now()) refresh(); };
    const timer = waiting ? setInterval(refresh, 20_000) : undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleExpiry = () => {
      const delay = expiresAt - Date.now();
      if (delay <= 0) refresh();
      else expiryTimer = setTimeout(scheduleExpiry, Math.min(delay, 2_147_483_647));
    };
    if (Number.isFinite(expiresAt)) scheduleExpiry();
    document.addEventListener("visibilitychange", onRestore);
    window.addEventListener("focus", onRestore);
    return () => { clearInterval(timer); clearTimeout(expiryTimer); document.removeEventListener("visibilitychange", onRestore); window.removeEventListener("focus", onRestore); };
  }, [router, waiting, refreshAt]);
}
/** The hook for server-rendered pages that only show the card. */
export function ApprovalRefresh({ waiting, refreshAt = null }: { waiting: boolean; refreshAt?: string | null }) {
  useApprovalRefresh(waiting, refreshAt);
  return null;
}

function PaymentDetails({ locale, status, pending, reviewTime }: {
  locale: string; status: PaymentStatus; pending: boolean; reviewTime?: string | null;
}) {
  const m = createMessages(locale);
  const sent = <div><dt>{m.text("subscribe.sentLabel")}</dt><dd>{formatPeriodEnd(new Date(status.submittedAt))}</dd></div>;
  return <>
    <StatusFacts aria-label={m.text("subscribe.paymentDetails")} data-payment-summary>
      <div><dt>{m.text("subscribe.referenceLabel")}</dt><dd>{status.reference}</dd></div>
      {status.purpose === "topup" ? <div><dt>{m.text("credit.forLabel")}</dt><dd>{m.text("credit.topUp")}</dd></div>
        : <div><dt>{m.text("subscribe.planLabel")}</dt><dd>{status.planName}</dd></div>}
      <div><dt>{m.text("subscribe.amountLabel")}</dt><dd>UGX {m.number(status.priceUgx)}</dd></div>
      {pending && sent}
    </StatusFacts>
    {(!pending || reviewTime) && <Disclosure key={status.reference} data-payment-details>
      <summary>{m.text("subscribe.morePaymentDetails")}<ChevronDownIcon /></summary><div>
        {!pending && <StatusFacts>{sent}</StatusFacts>}
        {reviewTime && <Note>{m.text("subscribe.reviewTime", { time: reviewTime })}</Note>}
      </div>
    </Disclosure>}
  </>;
}

/** The account's latest report while it waits for review or after it was refused or reversed.
 * An approval shows no card: access opens on the account's signed-in devices by itself. */
export function PaymentStatusCard({ locale, status, settings, heading = "h3", replace, newPayment, returnTo = null, direct = false }: {
  locale: string; status: PaymentStatus | null; settings: StatusSettings; phone: string;
  heading?: "h2" | "h3"; replace?: Readonly<{ open: boolean; controls: string; toggle: () => void; disabled?: boolean }> | undefined;
  newPayment?: Readonly<{ controls: string; start: () => void }> | undefined;
  returnTo?: string | null; direct?: boolean;
}) {
  const m = createMessages(locale);
  if (!status) return null;
  const support = <PaymentStatusSupport locale={locale} settings={settings} context={reportSupportContext(status)} />;
  if (["remaining", "disputed", "correction", "reconfirm", "cancelled"].includes(status.status)) return <PaymentReviewBox data-payment-status={status.status}>
    <StatusTitle as={heading}>{checkoutLabels[status.status]}</StatusTitle><p>Request {status.reference}{status.rejectText ? ` · ${status.rejectText}` : ""}</p>
    <NavigationLink prefetch={false} href={status.id ? accountPaymentHref(locale, status.id, returnTo, direct, true)
      : status.purpose === "topup" ? walletTopUpHref(locale, returnTo) : memberNextPath("subscribe", returnTo, undefined, direct)}>
      {status.id ? "Manage" : "View payment status and corrections"}
    </NavigationLink>
    {support}
  </PaymentReviewBox>;
  const pending = status.status === "pending" || status.status === "superseded", rejected = status.status === "rejected", reversed = status.status === "reversed";
  if (!pending && !rejected && !reversed) return null;
  const StatusIcon = pending ? ClockIcon : rejected ? InfoIcon : ResetIcon;
  const title = pending ? "subscribe.pendingTitle" : rejected ? "subscribe.rejectedTitle" : "subscribe.reversedTitle";
  // A top-up gives credit, not access: its waiting and reversed states say what happens to the credit.
  const topUp = status.purpose === "topup";
  const reason = reasonOf(status.rejectReason);
  const message = rejected ? status.rejectText ?? m.text(topUp && reason === "amount-mismatch" ? "credit.reason.amount-mismatch" : `subscribe.reason.${reason}`)
    : m.text(pending ? topUp ? "credit.pendingLead" : "subscribe.pendingLead" : topUp ? "credit.reversedLead" : "subscribe.reversedLead");
  const nextAction = reversed
    ? newPayment && <Action id={`${newPayment.controls}-toggle`} type="button" variant="quiet" onClick={newPayment.start} data-payment-resubmit>{m.text("subscribe.submitAnother")}</Action>
    : replace && <Action id={`${replace.controls}-toggle`} type="button" variant="quiet" disabled={replace.disabled}
      aria-expanded={replace.open} aria-controls={replace.controls} onClick={replace.toggle} data-payment-update>
      {m.text(replace.open ? "subscribe.hidePaymentForm" : "subscribe.replace")}
    </Action>;
  return <PaymentReviewBox data-payment-status={pending ? "pending" : status.status}>
    <header role="status">
      <StatusTitle as={heading}><StatusIcon />{m.text(title)}</StatusTitle>
      <p>{message}</p>
    </header>
    <PaymentDetails locale={locale} status={status} pending={pending} reviewTime={pending ? settings.reviewTime : null} />
    {nextAction}
    {support}
  </PaymentReviewBox>;
}

/** The account page's sentence for a report that waits, was refused or was reversed; the subscribe page keeps the card. */
export function PaymentNotice({ locale, status, settings, part = "notice", returnTo = null }: {
  locale: string; status: PaymentStatus | null; settings: StatusSettings; phone: string;
  part?: "notice" | "summary" | "actions"; returnTo?: string | null;
}) {
  const m = createMessages(locale);
  if (!status) return null;
  const support = <PaymentStatusSupport locale={locale} settings={settings} context={reportSupportContext(status)} />;
  const manage = status.id && <AccountActionLink href={accountPaymentHref(locale, status.id, returnTo)} prefetch={false}>Manage</AccountActionLink>;
  const amount = <strong>UGX {m.number(status.priceUgx)}</strong>;
  const amountLine = <p>{m.text("subscribe.amountLabel")} {amount}</p>;
  if (["remaining", "disputed", "correction", "reconfirm", "cancelled"].includes(status.status)) {
    const summary = <p>{checkoutLabels[status.status]} · {status.reference}</p>;
    const action = manage || <AccountActionLink href={status.purpose === "topup" ? walletTopUpHref(locale, returnTo) : memberNextPath("subscribe", returnTo)} prefetch={false}>
      {part === "notice" ? "View request" : m.text("account.viewPayment")}
    </AccountActionLink>;
    if (part === "summary") return <div data-payment-status={status.status}>{amountLine}</div>;
    if (part === "actions") return action;
    return <AccountBlock $attention role="status" data-payment-status={status.status}>
      <AccountBlockText>{summary}{action}{support}</AccountBlockText>
    </AccountBlock>;
  }
  const pending = status.status === "pending" || status.status === "superseded", rejected = status.status === "rejected", reversed = status.status === "reversed";
  if (!pending && !rejected && !reversed) return null;
  const topUp = status.purpose === "topup", reason = reasonOf(status.rejectReason);
  const detail = rejected ? status.rejectText ?? m.text(topUp && reason === "amount-mismatch" ? "credit.reason.amount-mismatch" : `subscribe.reason.${reason}`)
    : reversed ? m.text(topUp ? "credit.reversedLead" : "subscribe.reversedLead") : null;
  const facts = { amount, reference: status.reference };
  const sentence = pending ? richText(m.text(topUp ? "account.topUpWaiting" : "account.paymentWaiting"), { ...facts, plan: status.planName })
    : rejected ? richText(m.text("account.paymentRejected"), { ...facts, reason: detail })
    : richText(m.text("account.paymentReversed"), { ...facts, lead: detail });
  const state = pending ? "pending" : status.status;
  const reviewTime = pending && settings.reviewTime && <AccountFine>{m.text("subscribe.reviewTime", { time: settings.reviewTime })}</AccountFine>;
  if (part === "summary") return <div data-payment-status={state}>
    {amountLine}{detail && <AccountFine>{detail}</AccountFine>}{reviewTime}
  </div>;
  if (part === "actions") return support;
  return <AccountBlock $attention role="status" data-payment-status={state}>
    <AccountBlockText><p>{sentence}</p>{reviewTime}{manage}{support}</AccountBlockText>
  </AccountBlock>;
}
