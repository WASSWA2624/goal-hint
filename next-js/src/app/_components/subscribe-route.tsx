import "server-only";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { MemberNavigationRecovery } from "@/components/members/member-controls";
import { SubscribeFlow, SubscribeIntro, SubscribeLayout } from "@/components/members/subscribe-controls";
import { ApprovalRefresh } from "@/components/members/payment-status";
import { CheckoutPanel, CheckoutSupport } from "@/components/members/checkout-parts";
import { SubscriptionSummaryCard } from "@/components/members/subscription-summary-card";
import { FreeTrialControl } from "@/components/members/free-trial-control";
import { SubscriptionReturn } from "@/components/members/subscription-return";
import { ButtonLink } from "@/components/ui/controls";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { accountPaymentHref, accountSectionHref, paymentRequestId } from "@/domain/account-navigation";
import { matchReturnPath, memberAuthPath, memberNextPath, memberReturnPath, sharedSlipReturnPath, subscriptionBrowseReturn, subscriptionReturnPath } from "@/domain/member-navigation";
import { informationHref, matchesHref } from "@/domain/navigation-paths";
import { adminLandingPath } from "@/domain/admin-navigation";
import { canAttachCheckoutProof, checkoutOpenStatuses } from "@/domain/checkout";
import type { PaymentView } from "@/domain/payment";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { offeredTrialDays, type SubscriptionStatus } from "@/domain/subscription-summary";
import { publicSubscriptionSettings, publicSupportContactSettings } from "@/domain/public-subscription-settings";
import { effectiveSubscriptionSettings, hasManualPaymentProvider } from "@/domain/subscription-settings";
import { createMessages } from "@/i18n/messages";
import { getAnalyticsServices } from "@/server/analytics/analytics-http";
import { getMemberServices, type MemberServicesSource } from "@/server/members/member-http";
import { memberCookieName, memberTokenHash } from "@/server/members/member-sessions";
import { createPlansService } from "@/server/members/plans";
import { readMemberPageSession } from "@/server/members/member-page-session";
import { flutterwaveReference } from "@/server/members/flutterwave";
import { flutterwaveCheckoutPublished, payableCheckoutPlans, subscriptionCheckoutPublished } from "@/server/members/sales-readiness";
import { allowsContentWithoutSubscription } from "@/server/members/viewer-access";
import { PublicShell } from "./public-shell";

async function readPlans() {
  const { database } = await getAnalyticsServices();
  return database ? (await createPlansService(database).list()).filter((plan) => plan.active) : [];
}

function CheckoutUnavailable({ locale, message }: { locale: string; message: string }) {
  return <div><p role="status">{message}</p>
    <ButtonLink href={informationHref("contact", locale)} variant="quiet" prefetch={false}>
      {createMessages(locale).text("account.contactSupport")}
    </ButtonLink>
  </div>;
}

function restoreCheckoutOrigin(locale: string, destination: string) {
  if (!subscriptionBrowseReturn(destination)) redirect(destination);
  return <PublicShell locale={locale} showAccount><SubscribeLayout><SubscriptionReturn destination={destination} /></SubscribeLayout></PublicShell>;
}

export function createSubscribeRoute({ services = () => getMemberServices({ freshSettings: true }), plans = readPlans }: {
  services?: MemberServicesSource; plans?: () => Promise<readonly SubscriptionPlanView[]>;
} = {}) {
  return async function SubscribeRoute({ locale, searchParams }: {
    locale: string; searchParams: Promise<Record<string, string | string[] | undefined>>;
  }) {
    const m = createMessages(locale);
    const [resolved, parameters] = await Promise.all([services().catch(() => null), searchParams]);
    const topUp = parameters.add === "credit";
    const requestedPayment = flutterwaveReference.safeParse(parameters.payment);
    const paymentId = !topUp && requestedPayment.success ? requestedPayment.data : undefined;
    const receiptId = paymentRequestId(parameters.receipt);
    const cancelledId = paymentRequestId(parameters.cancelled);
    const redeemDays = !topUp && !paymentId && !receiptId && !cancelledId && parameters.redeem === "days";
    const fromCheckout = parameters.from === "checkout";
    const checkoutReturn = !topUp && parameters.checkout === "1" ? subscriptionReturnPath(parameters.return) ?? matchesHref(locale) : null;
    const returnTo = checkoutReturn ?? memberReturnPath(parameters.return);
    const returnMatch = matchReturnPath(returnTo);
    const back = !checkoutReturn && returnTo && (returnMatch || sharedSlipReturnPath(returnTo)) &&
      <div><ButtonLink href={returnTo} variant="quiet" prefetch={false} contextBack>
        {m.text(returnMatch ? "subscribe.returnToMatch" : "slipShare.return")}
      </ButtonLink></div>;
    if (!resolved) return <PublicShell locale={locale} showAccount><SubscribeLayout>
      <SubscribeIntro locale={locale} />{back}<MemberNavigationRecovery /><CheckoutUnavailable locale={locale} message={m.text("account.unavailable")} />
    </SubscribeLayout></PublicShell>;
    const session = await readMemberPageSession(resolved, (await cookies()).get(memberCookieName(resolved.config.production))?.value);
    // Authentication always has its own URL, before pricing or checkout reads can fail.
    if (session.kind === "guest") redirect(memberAuthPath("login", returnTo, !!checkoutReturn));
    if (session.kind === "verification") redirect(memberAuthPath("verify", returnTo, !!checkoutReturn));
    if (session.kind === "reset") redirect(memberAuthPath("new-password", returnTo, !!checkoutReturn));
    const member = session.kind === "member" ? session.member : null;
    const administrator = !!member && !member.blocked && member.administrator;
    const eligible = member && !member.blocked && !member.administrator ? member : null;
    const settings = effectiveSubscriptionSettings(resolved.settings.settings, eligible?.paidAccessOverride);
    const salesOpen = subscriptionCheckoutPublished(settings, resolved.config.production);
    const hostedSalesOpen = !topUp && !!resolved.checkout && (resolved.checkout.canStartShulekeeper(settings)
      || resolved.checkout.flutterwaveReady
        && flutterwaveCheckoutPublished(settings, resolved.config.production && resolved.checkout.flutterwaveMode !== "sandbox"));
    const checkoutPublished = salesOpen || hostedSalesOpen;
    const alreadyAllowed = administrator || allowsContentWithoutSubscription(resolved.settings, !!eligible, eligible?.paidAccessOverride);
    if (checkoutReturn && !paymentId && !receiptId && !cancelledId && alreadyAllowed) return restoreCheckoutOrigin(locale, checkoutReturn);
    const status = eligible ? resolved.codes?.subscriptionStatus(eligible).catch(() => null) ?? null : null;
    if (checkoutReturn && !paymentId && !receiptId && !cancelledId && settings) {
      const activeUntil = (await status)?.activeUntil;
      if (activeUntil && Date.parse(activeUntil) > Date.now()) return restoreCheckoutOrigin(locale, checkoutReturn);
    }
    // Payment history and the current access period remain available when new sales are paused.
    const [subscription, availablePlans, payment, checkout, requestHeaders] = await Promise.allSettled([
      status,
      eligible && checkoutPublished && (!topUp || !resolved.checkout) ? plans() : [],
      eligible ? resolved.payments?.view(eligible) ?? null : null,
      eligible ? resolved.checkout?.read(eligible, receiptId ?? cancelledId ?? paymentId) ?? null : null,
      headers(),
    ]);
    const subscriptionStatus: SubscriptionStatus | null = subscription.status === "fulfilled" ? subscription.value : null;
    const plansForSale = availablePlans.status === "fulfilled" ? availablePlans.value.filter(plan => plan.active) : [];
    const checkoutView = checkout.status === "fulfilled" ? checkout.value : null;
    const currentPayment = paymentId ? checkoutView?.requests.find(request => request.id === paymentId && request.method === "flw") : null;
    const receipt = receiptId ? checkoutView?.requests.find(request => request.id === receiptId && (request.purpose === "topup") === topUp) : null;
    if (eligible && receiptId && checkoutView && (!receipt || !canAttachCheckoutProof(receipt))) {
      redirect(accountPaymentHref(locale, receiptId, returnTo, !!checkoutReturn, fromCheckout));
    }
    const offers = payableCheckoutPlans(plansForSale, salesOpen ? settings : null, salesOpen ? checkoutView?.availableWalletUgx ?? 0 : 0,
      hostedSalesOpen && (checkoutView?.shulekeeperAvailable === true || checkoutView?.flutterwaveAvailable === true));
    const paymentView = payment.status === "fulfilled" ? payment.value : null;
    const view: PaymentView | null = checkoutView ? { ...paymentView, acceptedTerms: paymentView?.acceptedTerms ?? false,
      status: paymentView?.status ?? null, checkout: checkoutView } : paymentView;
    const unavailable = !settings || session.kind === "unavailable" || !!eligible && checkoutPublished &&
      (!subscriptionStatus || availablePlans.status === "rejected" || payment.status === "rejected" || !!resolved.checkout && !checkoutView);
    const activeUntil = subscriptionStatus?.activeUntil ?? null;
    const confirmedAccess = alreadyAllowed || !!settings && !!activeUntil && Date.parse(activeUntil) > Date.now();
    if (checkoutReturn && paymentId && !receiptId && confirmedAccess && (!currentPayment || currentPayment.status === "approved")) return restoreCheckoutOrigin(locale, checkoutReturn);
    const trial = subscriptionStatus?.trial;
    const draftScope = member ? memberTokenHash(`purchase-progress:${member.tokenHash}`) : "signed-out";
    const referralsOpen = settings?.paywallMode === "on";
    const canRedeem = referralsOpen && !topUp && (checkoutView?.availableReferralDays ?? 0) > 0;
    const newCheckoutAvailable = checkoutPublished && !unavailable && (topUp ? hasManualPaymentProvider(settings) : offers.length > 0);
    const checkoutAvailable = !!eligible && !!settings && !!checkoutView && (newCheckoutAvailable ||
      checkoutView.requests.some(request => (request.purpose === "topup") === topUp) || canRedeem);
    const showFlow = checkoutAvailable || !!eligible && !resolved.checkout && newCheckoutAvailable;
    const reports = [paymentView?.status, paymentView?.otherStatus].filter(report => report != null);
    const report = !showFlow ? reports.find(item => (item.purpose === "topup") === topUp
      && [...checkoutOpenStatuses, "superseded", "cancelled", "rejected"].some(state => state === item.status)) : null;
    const waiting = !showFlow && (subscriptionStatus?.paymentPending || report?.status === "pending" || report?.status === "superseded");
    const userAgent = requestHeaders.status === "fulfilled" ? requestHeaders.value.get("user-agent") ?? "" : "";
    const contact = { ...publicSupportContactSettings(settings), reviewTime: settings?.reviewTime ?? null };
    const trialNotice = trial && !topUp
      ? <FreeTrialControl key={member?.accountId} locale={locale} trial={trial} days={offeredTrialDays(settings)}
        activatedHref={currentPayment && checkoutReturn ? memberNextPath("subscribe", checkoutReturn, undefined, true) : undefined} /> : null;
    return <PublicShell locale={locale} showAccount><SubscribeLayout>
      {topUp ? <VisuallyHidden as="h1">{m.text("account.section.wallet")}</VisuallyHidden> : <SubscribeIntro locale={locale} />}
      <MemberNavigationRecovery {...(member ? { expectedPhone: member.blocked ? null : member.phone, expectedAdministrator: !!administrator } : {})} />
      {topUp && !receiptId && member && !member.blocked && !administrator
        ? <div><ButtonLink href={accountSectionHref(locale, "wallet", returnTo)} variant="quiet" prefetch={false}>{m.text("wallet.back")}</ButtonLink></div>
        : back}
      <ApprovalRefresh waiting={waiting} refreshAt={trial?.state === "active" ? trial.endsAt : activeUntil} />
      {!checkoutAvailable && trialNotice}
      {eligible && report && <CheckoutPanel id="report" data-payment-status={report.status}>
        <p role="status">{report.status === "pending" ? "You have a pending request." : report.status === "rejected" ? "Your payment was rejected."
          : report.status === "cancelled" ? "Your request was cancelled." : "Your payment needs attention."}</p>
        <div><ButtonLink variant="secondary" prefetch={false} href={report.id ? accountPaymentHref(locale, report.id, returnTo, !!checkoutReturn)
          : accountSectionHref(locale, "payments", returnTo)}>Manage</ButtonLink></div>
        <CheckoutSupport settings={contact} context={{ stage: "status", ...(report.purpose && { purpose: report.purpose }), planName: report.planName,
          amountUgx: report.priceUgx, reference: report.reference, status: report.status }} />
      </CheckoutPanel>}
      {eligible && !checkoutPublished && activeUntil && <SubscriptionSummaryCard locale={locale} subscription={subscriptionStatus} canSubscribe={false} returnTo={returnTo} />}
      {administrator ? <><p>{m.text("account.noSubscriptionNeeded")}</p><div><ButtonLink href={adminLandingPath} prefetch={false}>{m.text("account.dashboard")}</ButtonLink></div></>
        : member?.blocked ? <p role="status">{m.text("account.refused")}</p>
          : unavailable ? <CheckoutUnavailable locale={locale} message={m.text("account.unavailable")} />
            : redeemDays && canRedeem ? null : !checkoutPublished ? <>{settings?.paywallMode === "off" ? <p role="status">{m.text("account.closed")}</p>
              : <CheckoutUnavailable locale={locale} message={m.text("subscribe.salesPaused")} />}
              <div><ButtonLink href={accountSectionHref(locale, "overview", returnTo)} prefetch={false}>{m.text("account.title")}</ButtonLink></div></>
              : eligible && !newCheckoutAvailable && <CheckoutUnavailable locale={locale}
                message={m.text(!topUp && !plansForSale.length ? "subscribe.noPlans" : "subscribe.noPaymentMethods")} />}
      {showFlow && settings && eligible && <SubscribeFlow key={`${draftScope}:${receipt?.id ?? (topUp ? "credit" : redeemDays ? "referral" : "plans")}`} locale={locale} settings={publicSubscriptionSettings(settings)} plans={offers}
        account={{ id: eligible.accountId, phone: eligible.phone, draftScope }} view={view} returnTo={returnTo} userAgent={userAgent}
        startWithTopUp={topUp} salesOpen={newCheckoutAvailable} ordinarySalesOpen={salesOpen} referralsOpen={referralsOpen} redeemDays={redeemDays} noticeBeforeCheckout={trialNotice}
        direct={!!checkoutReturn} paymentId={currentPayment?.id ?? null} receiptId={receipt?.id ?? null} cancelledId={cancelledId} fromCheckout={fromCheckout}
        paymentCancelled={currentPayment?.status === "provider-pending" && parameters.paymentStatus === "cancelled"} />}
    </SubscribeLayout></PublicShell>;
  };
}
export const SubscribeRoute = createSubscribeRoute();
