import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MemberNavigationRecovery } from "@/components/members/member-controls";
import { SubscribeIntro, SubscribeLayout } from "@/components/members/subscribe-controls";
import { CheckoutFlow } from "@/components/members/checkout-flow";
import { MobileMoneyApproval } from "@/components/members/mobile-money-approval";
import { ApprovalRefresh } from "@/components/members/payment-status";
import { SubscriptionSummaryCard } from "@/components/members/subscription-summary-card";
import { FreeTrialControl } from "@/components/members/free-trial-control";
import { SubscriptionReturn } from "@/components/members/subscription-return";
import { ButtonLink } from "@/components/ui/controls";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { accountPaymentHref, accountSectionHref, paymentRequestId } from "@/domain/account-navigation";
import { matchReturnPath, memberAuthPath, memberReturnPath, sharedSlipReturnPath, subscriptionBrowseReturn, subscriptionReturnPath } from "@/domain/member-navigation";
import { matchesHref } from "@/domain/navigation-paths";
import { adminLandingPath } from "@/domain/admin-navigation";
import { memberCountry } from "@/server/members/payment-markets";
import { publicSupportContactSettings } from "@/domain/public-support-settings";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { offeredTrialDays, type SubscriptionStatus } from "@/domain/subscription-summary";
import { effectiveSubscriptionSettings } from "@/domain/subscription-settings";
import { createMessages } from "@/i18n/messages";
import { getAnalyticsServices } from "@/server/analytics/analytics-http";
import { getMemberServices, type MemberServicesSource } from "@/server/members/member-http";
import { memberCookieName, memberTokenHash } from "@/server/members/member-sessions";
import { createPlansService } from "@/server/members/plans";
import { readMemberPageSession } from "@/server/members/member-page-session";
import { flutterwaveCheckoutPublished, payableCheckoutPlans, subscriptionCheckoutPublished } from "@/server/members/sales-readiness";
import { allowsContentWithoutSubscription } from "@/server/members/viewer-access";
import { PublicShell } from "./public-shell";

async function readPlans(country: NonNullable<SubscriptionPlanView["country"]>) {
  const { database } = await getAnalyticsServices();
  return database ? createPlansService(database).activeFor(country) : [];
}

function CheckoutUnavailable({ message }: { message: string }) {
  return <p role="status">{message}</p>;
}

function restoreCheckoutOrigin(locale: string, destination: string) {
  if (!subscriptionBrowseReturn(destination)) redirect(destination);
  return <PublicShell locale={locale} showAccount><SubscribeLayout><SubscriptionReturn destination={destination} /></SubscribeLayout></PublicShell>;
}

export function createSubscribeRoute({ services = () => getMemberServices({ freshSettings: true }), plans = readPlans }: {
  services?: MemberServicesSource; plans?: (country: NonNullable<SubscriptionPlanView["country"]>) => Promise<readonly SubscriptionPlanView[]>;
} = {}) {
  return async function SubscribeRoute({ locale, searchParams }: {
    locale: string; searchParams: Promise<Record<string, string | string[] | undefined>>;
  }) {
    const m = createMessages(locale);
    const parameters = await searchParams;
    const topUp = parameters.add === "credit";
    const redeemDays = !topUp && parameters.redeem === "days";
    const checkoutReturn = !topUp && !redeemDays && parameters.checkout === "1" ? subscriptionReturnPath(parameters.return) ?? matchesHref(locale) : null;
    const returnTo = checkoutReturn ?? memberReturnPath(parameters.return);
    const approvalId = paymentRequestId(parameters.approval);
    const previousPayment = paymentRequestId(parameters.receipt) ?? paymentRequestId(parameters.payment) ?? paymentRequestId(parameters.cancelled);
    if (!approvalId && previousPayment) redirect(accountPaymentHref(locale, previousPayment, returnTo, !!checkoutReturn,
      parameters.paymentStatus === "cancelled"));
    const resolved = await services().catch(() => null);
    const returnMatch = matchReturnPath(returnTo);
    const back = !checkoutReturn && returnTo && (returnMatch || sharedSlipReturnPath(returnTo)) &&
      <div><ButtonLink href={returnTo} variant="quiet" prefetch={false} contextBack>
        {m.text(returnMatch ? "subscribe.returnToMatch" : "slipShare.return")}
      </ButtonLink></div>;
    if (!resolved) return <PublicShell locale={locale} showAccount><SubscribeLayout>
      <SubscribeIntro locale={locale} />{back}<MemberNavigationRecovery /><CheckoutUnavailable message={m.text("account.unavailable")} />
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
    const country = memberCountry(eligible?.phone);
    if (approvalId) {
      const payment = eligible ? await resolved.checkout?.checkShulekeeper(eligible, approvalId).catch(() => null) : null;
      const contact = { ...publicSupportContactSettings(settings, memberCountry(eligible?.phone)), supportEmail: null };
      return <PublicShell locale={locale} showAccount><SubscribeLayout>
        <SubscribeIntro locale={locale} />
        <MemberNavigationRecovery expectedPhone={eligible?.phone ?? null} />
        <MobileMoneyApproval locale={locale} contact={contact} initialRequest={payment?.ok ? payment.value : null} />
      </SubscribeLayout></PublicShell>;
    }
    const salesOpen = subscriptionCheckoutPublished(settings, resolved.config.production, country);
    const hostedSalesOpen = !!resolved.checkout?.flutterwaveReady
      && flutterwaveCheckoutPublished(settings, resolved.config.production && resolved.checkout.flutterwaveMode !== "sandbox", country);
    const shulekeeperSalesOpen = resolved.checkout?.canStartShulekeeper(settings, eligible?.phone) === true;
    const checkoutPublished = salesOpen || hostedSalesOpen || shulekeeperSalesOpen;
    const alreadyAllowed = administrator || allowsContentWithoutSubscription(resolved.settings, !!eligible, eligible?.paidAccessOverride);
    if (checkoutReturn && alreadyAllowed) return restoreCheckoutOrigin(locale, checkoutReturn);
    const status = eligible ? resolved.codes?.subscriptionStatus(eligible).catch(() => null) ?? null : null;
    if (checkoutReturn && settings) {
      const activeUntil = (await status)?.activeUntil;
      if (activeUntil && Date.parse(activeUntil) > Date.now()) return restoreCheckoutOrigin(locale, checkoutReturn);
    }
    const [subscription, availablePlans, checkout] = await Promise.allSettled([
      status,
      eligible && country && checkoutPublished && !topUp ? plans(country) : [],
      eligible && (checkoutPublished || !topUp && settings?.paywallMode === "on") ? resolved.checkout?.readPurchase(eligible) ?? null : null,
    ]);
    const subscriptionStatus: SubscriptionStatus | null = subscription.status === "fulfilled" ? subscription.value : null;
    const plansForSale = availablePlans.status === "fulfilled" ? availablePlans.value.filter(plan => plan.active && (plan.country ?? "UG") === country) : [];
    const checkoutView = checkout.status === "fulfilled" ? checkout.value : null;
    const mobileMoneyAvailable = !!checkoutView && (shulekeeperSalesOpen && checkoutView.shulekeeperAvailable === true
      || hostedSalesOpen && checkoutView.flutterwaveAvailable === true && (checkoutView.cardAvailable || checkoutView.registeredPayerAvailable === true));
    const offers = payableCheckoutPlans(plansForSale, salesOpen ? checkoutView?.availableWalletUgx ?? 0 : 0,
      mobileMoneyAvailable, checkoutView?.cardAvailable);
    const unavailable = !settings || session.kind === "unavailable" || !!eligible && checkoutPublished &&
      (!subscriptionStatus || availablePlans.status === "rejected" || !!resolved.checkout && !checkoutView);
    const activeUntil = subscriptionStatus?.activeUntil ?? null;
    const trial = subscriptionStatus?.trial;
    const draftScope = member ? memberTokenHash(`purchase-progress:${member.tokenHash}`) : "signed-out";
    const referralsOpen = settings?.paywallMode === "on";
    const newCheckoutAvailable = checkoutPublished && !unavailable && (topUp ? mobileMoneyAvailable : offers.length > 0);
    const canRedeem = referralsOpen && !topUp && (checkoutView?.availableReferralDays ?? 0) > 0;
    const checkoutAvailable = newCheckoutAvailable || canRedeem;
    const trialNotice = trial && !topUp
      ? <FreeTrialControl key={member?.accountId} locale={locale} trial={trial} days={offeredTrialDays(settings)} /> : null;
    return <PublicShell locale={locale} showAccount><SubscribeLayout>
      {topUp ? <VisuallyHidden as="h1">{m.text("account.section.wallet")}</VisuallyHidden> : <SubscribeIntro locale={locale} />}
      <MemberNavigationRecovery {...(member ? { expectedPhone: member.blocked ? null : member.phone, expectedAdministrator: !!administrator } : {})} />
      {topUp && eligible
        ? <div><ButtonLink href={accountSectionHref(locale, "wallet", returnTo)} variant="quiet" prefetch={false}>{m.text("wallet.back")}</ButtonLink></div>
        : back}
      <ApprovalRefresh waiting={false} refreshAt={trial?.state === "active" ? trial.endsAt : activeUntil} />
      {!checkoutAvailable && trialNotice}
      {eligible && !checkoutPublished && activeUntil && <SubscriptionSummaryCard locale={locale} subscription={subscriptionStatus} />}
      {administrator ? <><p>{m.text("account.noSubscriptionNeeded")}</p><div><ButtonLink href={adminLandingPath} prefetch={false}>{m.text("account.dashboard")}</ButtonLink></div></>
        : member?.blocked ? <p role="status">{m.text("account.refused")}</p>
          : unavailable ? <CheckoutUnavailable message={m.text("account.unavailable")} />
            : redeemDays && canRedeem ? null : !checkoutPublished ? <>{settings?.paywallMode === "off" ? <p role="status">{m.text("account.closed")}</p>
              : <CheckoutUnavailable message={m.text("subscribe.salesPaused")} />}
              <div><ButtonLink href={accountSectionHref(locale, "overview", returnTo)} prefetch={false}>{m.text("account.title")}</ButtonLink></div></>
              : eligible && !newCheckoutAvailable && <CheckoutUnavailable
                message={eligible && memberCountry(eligible.phone) !== "UG" ? "Payments are currently unavailable for your registered number." : m.text(!topUp && !plansForSale.length ? "subscribe.noPlans" : "subscribe.noPaymentMethods")} />}
      {checkoutAvailable && eligible && checkoutView && <CheckoutFlow key={`${draftScope}:${topUp ? "credit" : redeemDays ? "referral" : "plans"}`} locale={locale} plans={offers}
        account={{ id: eligible.accountId, draftScope }} initialView={checkoutView} returnTo={returnTo}
        topUp={topUp} salesOpen={newCheckoutAvailable} ordinarySalesOpen={salesOpen} referralsOpen={referralsOpen} noticeBeforeCheckout={trialNotice}
        redeemDays={redeemDays} direct={!!checkoutReturn} />}
    </SubscribeLayout></PublicShell>;
  };
}
export const SubscribeRoute = createSubscribeRoute();
