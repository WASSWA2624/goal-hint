import "server-only";

import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MemberNavigationRecovery, MemberPanel, MemberSignOut } from "@/components/members/member-controls";
import { AccountAuthForm, type AccountAuthView } from "@/components/members/account-auth-form";
import { AccountActionLink, AccountFine, AccountFlash } from "@/components/members/account-overview";
import { AccountSecurityForm, ResetPasswordForm } from "@/components/members/account-security";
import { AccountFacts, AccountFormPanel, AccountPanel, AccountSectionActions, AccountWorkspace } from "@/components/members/account-workspace";
import { AccountWallet } from "@/components/members/account-wallet";
import { AccountDevices, AccountSubscriptionPanel } from "@/components/members/account-panels";
import { AccountPayments } from "@/components/members/account-payments";
import { AccountNotifications } from "@/components/members/account-notifications";
import { AccountActivity } from "@/components/members/account-activity";
import { AccountReferrals, AccountReferralSummary } from "@/components/members/account-referrals";
import { AccountReferralReviews } from "@/components/members/account-referral-reviews";
import { PurchasedTipsterSlips, TipsterAccount } from "@/components/members/tipster-account";
import { PrivateSlipsAccount } from "@/components/members/private-slips-account";
import { AccountVerificationForm, LegacyPasswordCodeForm } from "@/components/members/account-verification";
import { ApprovalRefresh } from "@/components/members/payment-status";
import { Stack } from "@/components/ui/layout";
import { DocumentButtonLink } from "@/components/ui/controls";
import { SignOutIcon } from "@/components/ui/icons";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { logoutUnconfirmedStatus, memberLandingPath, memberNextPath, memberReturnPath, passwordResetSuccessStatus, publishedSlipReturnPath, subscriptionReturnPath } from "@/domain/member-navigation";
import { homeHref } from "@/domain/navigation-paths";
import { memberCountry } from "@/server/members/payment-markets";
import { publicSupportContactSettings } from "@/domain/public-subscription-settings";
import { publicContactPageEmail } from "@/domain/contact-page";
import { effectiveSubscriptionSettings } from "@/domain/subscription-settings";
import { checkoutOpenStatuses } from "@/domain/checkout";
import { formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import { accountPaymentHref, accountSection, accountSectionHref, paymentRequestId } from "@/domain/account-navigation";
import { notificationCursor } from "@/domain/account-notifications";
import { referralReviewCursor } from "@/domain/referral-reviews";
import { formatPhone } from "@/domain/phone";
import { formatCredit } from "@/domain/wallet";
import { codeStatus } from "@/domain/subscription-period";
import { offeredTrialDays } from "@/domain/subscription-summary";
import { createMessages } from "@/i18n/messages";
import { resolveLocale } from "@/i18n/locales";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { getAnalyticsServices } from "@/server/analytics/analytics-http";
import { getMemberAuthServices, getMemberServices, type MemberAuthServicesSource, type MemberServices, type MemberServicesSource } from "@/server/members/member-http";
import { createPlansService } from "@/server/members/plans";
import { memberCookieName } from "@/server/members/member-sessions";
import { readMemberPageSession } from "@/server/members/member-page-session";
import { payableCheckoutPlans, subscriptionCheckoutPublished } from "@/server/members/sales-readiness";
import { ServerThemeUntilHydrated } from "@/styles/provider";
import { PublicShell } from "./public-shell";

async function readPlans(country: NonNullable<SubscriptionPlanView["country"]>) {
  const { database } = await getAnalyticsServices();
  return database ? createPlansService(database).activeFor(country) : [];
}

const identityDeadlineMs = 10_000;

async function accountIdentity(read: () => Promise<Awaited<ReturnType<MemberAuthServicesSource>> | null>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const resolved = await read();
        if (!resolved) return { kind: "unavailable" } as const;
        const token = (await cookies()).get(memberCookieName(resolved.config.production))?.value;
        return readMemberPageSession(resolved, token);
      })(),
      new Promise<{ kind: "unavailable" }>(resolve => { timer = setTimeout(() => resolve({ kind: "unavailable" }), identityDeadlineMs); }),
    ]);
  } catch { return { kind: "unavailable" } as const; }
  finally { clearTimeout(timer); }
}

function contactFor(settings: MemberServices["settings"]["settings"] | undefined, phone?: string | null) {
  return { ...publicSupportContactSettings(settings, memberCountry(phone)), reviewTime: settings?.reviewTime ?? null };
}

const freshServices = () => getMemberServices({ freshSettings: true });
export function createAccountRoute({ services = freshServices, plans = readPlans,
  auth = services === freshServices ? getMemberAuthServices : services }: {
  services?: MemberServicesSource; plans?: (country: NonNullable<SubscriptionPlanView["country"]>) => Promise<readonly SubscriptionPlanView[]>; auth?: MemberAuthServicesSource;
} = {}) {
  return async function AccountRoute({ locale, searchParams }: {
    locale: string; searchParams: Promise<Record<string, string | string[] | undefined>>;
  }) {
    const messages = createMessages(locale), parameters = await searchParams;
    const logoutWarning = parameters.status === logoutUnconfirmedStatus
      ? <AccountFlash role="alert">{messages.text("account.logoutUnconfirmed")}</AccountFlash> : null;
    let servicesRead: Promise<MemberServices | null> | undefined;
    const readServices = () => servicesRead ??= services().catch(() => null);
    const readContact = () => readServices().then(resolved => contactFor(resolved?.settings.settings));
    const retryQuery = new URLSearchParams();
    for (const [name, value] of Object.entries(parameters)) {
      for (const field of Array.isArray(value) ? value : value === undefined ? [] : [value]) retryQuery.append(name, field);
    }
    const retryHref = `/${resolveLocale(locale)}/account${retryQuery.size ? `?${retryQuery}` : ""}`;
    const unavailablePanel = <MemberPanel data-account-unavailable><Stack $gap="sm">
      <p role="alert">{messages.text("account.unavailable")}</p>
      <DocumentButtonLink href={retryHref} variant="secondary">{messages.text("feed.retry")}</DocumentButtonLink>
    </Stack></MemberPanel>;
    const checkout = parameters.checkout === "1";
    const returnTo = checkout ? subscriptionReturnPath(parameters.return) : memberReturnPath(parameters.return);
    const section = accountSection(parameters.section), summarySection = section === "overview" || section === "subscription";
    const walletSection = section === "wallet";
    const exactPaymentId = section === "payments" ? paymentRequestId(parameters.payment) : null;
    // Older Forgot password URLs still open the recovery dialog.
    const authView: AccountAuthView = parameters.view === "register" ? "register" : parameters.view === "forgot" || parameters.view === "reset" ? "forgot" : "login";
    const session = await accountIdentity(auth === services ? readServices : auth);
    if (session.kind === "unavailable") return <PublicShell locale={locale} showAccount><Stack $gap="md">
      <MemberNavigationRecovery />{logoutWarning}{unavailablePanel}
    </Stack></PublicShell>;
    const member = session.kind === "member" ? session.member : null;
    if (member && !member.blocked && parameters.view === "login") redirect(publishedSlipReturnPath(returnTo) ?? homeHref(locale));
    if (member && !member.blocked && member.administrator) redirect(memberLandingPath(true, returnTo, checkout));
    if (session.kind === "reset") return <PublicShell locale={locale} showAccount><MemberNavigationRecovery expectedPhone={null} />
      <Suspense fallback={<AppLoading />}><ServerThemeUntilHydrated><ResetForm phone={session.phone} /></ServerThemeUntilHydrated></Suspense>
    </PublicShell>;
    async function ResetForm({ phone }: { phone: string }) {
      return <ResetPasswordForm locale={locale} phone={phone} returnTo={returnTo} checkout={checkout} contact={await readContact()} />;
    }
    if (parameters.view === "reset-code" && !member) return <PublicShell locale={locale} showAccount>
      <MemberNavigationRecovery expectedPhone={null} />
      <Suspense fallback={<AppLoading />}><ServerThemeUntilHydrated><CodeForm {...(session.kind === "verification" ? { phone: session.phone } : {})} /></ServerThemeUntilHydrated></Suspense>
    </PublicShell>;
    async function CodeForm({ phone }: { phone?: string }) {
      return <LegacyPasswordCodeForm locale={locale} {...(phone ? { phone } : {})}
        returnTo={returnTo} checkout={checkout} contact={await readContact()} />;
    }
    if (session.kind === "verification") return <PublicShell locale={locale} showAccount>
      <MemberNavigationRecovery expectedPhone={null} />
      <Suspense fallback={<AppLoading />}><ServerThemeUntilHydrated><VerificationForm phone={session.phone} /></ServerThemeUntilHydrated></Suspense>
    </PublicShell>;
    async function VerificationForm({ phone }: { phone: string }) {
      return <AccountVerificationForm key={authView} locale={locale} phone={phone} returnTo={returnTo} checkout={checkout} contact={await readContact()}
        openRecovery={authView === "forgot"} />;
    }
    if (authView === "forgot" && member && !member.blocked) redirect(accountSectionHref(locale, "password", returnTo));
    if (authView === "forgot" && !member) return <PublicShell locale={locale} showAccount><MemberNavigationRecovery expectedPhone={null} />
      <AccountAuthForm locale={locale} view="forgot" returnTo={returnTo} checkout={checkout} contact={readContact()} />
    </PublicShell>;
    if (member && !member.blocked && typeof parameters.view === "string" && ["register", "verify", "new-password", "reset-code"].includes(parameters.view))
      redirect(memberLandingPath(false, returnTo, checkout));
    if (member && !member.blocked) {
      const verified = member;
      async function WorkspaceData() {
        const member = verified, resolved = await readServices();
        if (!resolved) return unavailablePanel;
        const settings = effectiveSubscriptionSettings(resolved.settings.settings, member.paidAccessOverride);
        const mode = settings?.paywallMode, unavailable = mode === undefined;
        const canReadReferrals = member.phoneVerified === true, contact = contactFor(settings, member.phone);
        const now = new Date();
        const notificationBefore = typeof parameters.before === "string" && notificationCursor(parameters.before) ? parameters.before : null;
        const [view, paymentView, subscription, dashboard, referrals, notifications, referralReviews, checkoutView] = await Promise.all([
          summarySection || section === "devices" ? resolved.codes?.accountView(member).catch(() => null) ?? null : null,
          (walletSection || section === "payments" || settings && summarySection)
            ? resolved.payments?.view(member, exactPaymentId ?? undefined).catch(() => null) ?? null : null,
          summarySection || section === "payments" || walletSection ? resolved.codes?.subscriptionStatus(member).catch(() => null) ?? null : null,
          summarySection || section === "payments" || section === "activity" ? resolved.dashboard?.read(member).catch(() => null) ?? null : null,
          canReadReferrals && (section === "overview" || section === "referrals") ? resolved.referrals?.read(member).catch(() => null) ?? null : null,
          section === "notifications" ? resolved.notifications?.read(member, notificationBefore).catch(() => null) ?? null : null,
          canReadReferrals && section === "referrals" ? resolved.referralReviews?.member(member, referralReviewCursor(parameters.reviewBefore) ? parameters.reviewBefore as string : undefined).catch(() => null) ?? null : null,
          (summarySection || walletSection || section === "payments") ? resolved.checkout?.read(member, exactPaymentId ?? undefined).catch(() => null) ?? null : null,
        ]);
        const queued = view?.codes.filter((code) => codeStatus(code, now) === "queued") ?? [];
        const last = view?.codes.filter((code) => codeStatus(code, now) === "expired").at(-1);
        const status = paymentView?.status ?? null;
        const topUpStatus = paymentView?.topUpStatus ?? [status, paymentView?.otherStatus].find((report) => report?.purpose === "topup") ?? null;
        const activeUntil = subscription?.activeUntil ?? null;
        const refreshAt = subscription?.trial?.state === "active" ? subscription.trial.endsAt : activeUntil;
        const waiting = (subscription?.paymentPending ?? (!!status && ["pending", "superseded"].includes(status.status)))
          || ["pending", "superseded"].includes(paymentView?.otherStatus?.status ?? "")
          || (walletSection && [...checkoutOpenStatuses, "superseded"].some(state => state === topUpStatus?.status))
          || !!checkoutView?.requests.some(request => [...checkoutOpenStatuses, "provider-pending"].some(state => state === request.status));
        const salesOpen = mode === "on";
        const country = memberCountry(member.phone);
        const checkoutPublished = subscriptionCheckoutPublished(settings, resolved.config.production, country);
        const providerAvailable = !!(checkoutView?.shulekeeperAvailable || checkoutView?.flutterwaveAvailable);
        const topUpOpen = providerAvailable;
        const providerTopUp = checkoutView?.requests.find(request => request.purpose === "topup" && request.method === "flw" &&
          ["provider-pending", "cancelled", "rejected", "provider-credit"].includes(request.status));
        const credit = paymentView?.credit ?? null;
        const planFollowUp = checkoutView?.requests.find(request => request.purpose === "plan" && request.status === "provider-pending")
          ?? [status, paymentView?.otherStatus].find(report => report && report.purpose !== "topup" &&
            [...checkoutOpenStatuses, "provider-pending", "superseded", "rejected", "reversed"].some(state => state === report.status));
        const paymentAction = planFollowUp || subscription?.paymentPending
          ? planFollowUp?.id ? accountPaymentHref(locale, planFollowUp.id, returnTo) : accountSectionHref(locale, "payments", returnTo)
          : null;
        const flutterwavePublished = summarySection && !!subscription && providerAvailable;
        const canReadOffers = !!member && !member.blocked && (summarySection && !!subscription && (checkoutPublished || flutterwavePublished)
          || walletSection && salesOpen && !!credit && (credit.availableBalanceUgx > 0 || credit.autoRenew));
        const offers = canReadOffers && country ? (await plans(country).catch(() => [])).filter(plan => (plan.country ?? "UG") === country) : [];
        const canPurchase = summarySection && (checkoutPublished || flutterwavePublished)
          && payableCheckoutPlans(offers, checkoutPublished ? credit?.availableBalanceUgx ?? 0 : 0, flutterwavePublished, checkoutView?.cardAvailable).length > 0;
        const subscriptionAction = canPurchase ? {
          href: `${memberNextPath("subscribe", returnTo)}#plans`,
          label: messages.text(activeUntil ? "account.extend"
            : subscription?.expired || last ? "account.renewLabel" : "account.subscribe"),
        } : null;
        return <>
          <ApprovalRefresh waiting={waiting || !!dashboard?.activity.some(entry => entry.kind === "payment" && entry.status === "pending")} refreshAt={refreshAt} />
            {unavailable && <AccountFine role="status">{messages.text("account.unavailable")}</AccountFine>}
            {parameters.status === "phone-changed" && <AccountFlash role="status">{messages.text("account.phoneChanged")}</AccountFlash>}
            {parameters.status === "password-changed" && <AccountFlash role="status">{messages.text("account.passwordChanged")}</AccountFlash>}
            {parameters.status === "devices-signed-out" && <AccountFlash role="status">{messages.text("account.devicesSignedOut")}</AccountFlash>}
            {summarySection && <AccountSubscriptionPanel key={member.accountId} locale={locale} subscription={subscription} dashboard={dashboard}
              trialDays={offeredTrialDays(settings)} showTitle={section === "overview"} action={subscriptionAction} paymentHref={paymentAction}
              salesAvailable={canPurchase} {...(last ? { lastEnd: last.endsAt } : {})} />}
            {section === "overview" && canReadReferrals && <AccountReferralSummary locale={locale} summary={referrals} returnTo={returnTo} />}
            {section === "referrals" && (canReadReferrals
              ? <><AccountReferrals locale={locale} summary={referrals} returnTo={returnTo} redemptionOpen={salesOpen} /><AccountReferralReviews initial={referralReviews} locale={locale} returnTo={returnTo}
                before={referralReviewCursor(parameters.reviewBefore) ? parameters.reviewBefore as string : undefined} /></>
              : <AccountFine>{messages.text("referrals.phoneEligibility")}</AccountFine>)}
            {section === "overview" && <>
              <AccountPanel title={messages.text("account.signInDetails")} data-account-sign-in>
                <AccountFacts $columns={3}>
                  <div><dt>{messages.text("account.phoneLabel")}</dt><dd>+{formatPhone(member.phone)}</dd></div>
                  <div><dt>{messages.text("account.signedInDevices")}</dt><dd>{view ? messages.plural("account.deviceCount", view.devices.length) : messages.text("account.unknownLabel")}</dd></div>
                  <div><dt>{messages.text("account.creditLabel")}</dt><dd>{credit ? formatCredit(credit.balanceUgx) : subscription ? formatCredit(subscription.creditUgx) : messages.text("account.unknownLabel")}</dd></div>
                </AccountFacts>
                <AccountSectionActions>
                  <AccountActionLink href={accountSectionHref(locale, "phone", returnTo)} prefetch={false}>{messages.text("account.changePhone")}</AccountActionLink>
                  <AccountActionLink href={accountSectionHref(locale, "password", returnTo)} prefetch={false}>{messages.text("account.changePassword")}</AccountActionLink>
                  <AccountActionLink href={accountSectionHref(locale, "devices", returnTo)} prefetch={false}>{messages.text("account.manageDevices")}</AccountActionLink>
                  <AccountActionLink href={accountSectionHref(locale, "tipster", returnTo)} prefetch={false}>Become a Tipster</AccountActionLink>
                </AccountSectionActions>
              </AccountPanel>
              <PurchasedTipsterSlips />
            </>}
            {section === "subscription" && queued.length > 0 && <AccountPanel title={messages.text("account.nextPackages")}>
              {queued.map(code => <AccountFacts key={code.id} $columns={3}>
                <div><dt>{messages.text("account.packageLabel")}</dt><dd>{code.planName}</dd></div>
                <div><dt>{messages.text("account.startsLabel")}</dt><dd>{formatSubscriptionExpiry(code.startsAt)}</dd></div>
                <div><dt>{messages.text("account.expiryLabel")}</dt><dd>{formatSubscriptionExpiry(code.endsAt)}</dd></div>
              </AccountFacts>)}
            </AccountPanel>}
            {walletSection && <AccountWallet locale={locale} credit={credit} topUpPaymentId={providerTopUp?.id ?? topUpStatus?.id ?? null} returnTo={returnTo} topUpOpen={topUpOpen} salesOpen={salesOpen} plans={offers}
              acceptedTerms={paymentView?.acceptedTerms === true} active={!!activeUntil} />}
            {section === "payments" && <AccountPayments key={exactPaymentId} locale={locale} dashboard={dashboard} reports={[status, paymentView?.otherStatus]}
              contact={{ ...contact, supportEmail: publicContactPageEmail(settings) }} returnTo={returnTo}
              checkout={checkoutView} paymentId={exactPaymentId} selectedStatus={paymentView?.selectedStatus}
              direct={checkout} accessActive={!!activeUntil && Date.parse(activeUntil) > +now}
              providerClosed={parameters.paymentStatus === "cancelled"} />}
            {(section === "phone" || section === "password") && <AccountFormPanel>
              {section === "phone" && <AccountFacts>
                <div><dt>{messages.text("account.phoneLabel")}</dt><dd>+{formatPhone(member.phone)}</dd></div>
              </AccountFacts>}
              <AccountSecurityForm key={section} task={section} locale={locale} contact={contact} cancelHref={accountSectionHref(locale, "overview", returnTo)} />
            </AccountFormPanel>}
            {section === "devices" && <AccountDevices locale={locale} devices={view?.devices.map(device => ({ at: device.lastSeenAt.toISOString(), current: device.tokenHash === member.tokenHash })) ?? null} />}
            {section === "notifications" && <AccountNotifications key={`${member.accountId}:${notificationBefore ?? ""}`}
              locale={locale} initial={notifications} returnTo={returnTo} before={notificationBefore} />}
            {section === "activity" && <AccountActivity locale={locale} dashboard={dashboard} />}
            {section === "tipster" && <TipsterAccount />}
            {section === "private-slips" && <PrivateSlipsAccount locale={locale} />}
        </>;
      }
      return <PublicShell locale={locale} showAccount workspace>
        <MemberNavigationRecovery expectedPhone={member.phone} expectedAdministrator={false} />
        <AccountWorkspace locale={locale} current={section} phone={member.phone} returnTo={returnTo}>
          <Suspense fallback={<AppLoading />}><ServerThemeUntilHydrated><WorkspaceData /></ServerThemeUntilHydrated></Suspense>
        </AccountWorkspace>
      </PublicShell>;
    }
    return <PublicShell locale={locale} showAccount><Stack $gap="md">
      <MemberNavigationRecovery expectedPhone={null} />
      {!member ? <>
        {logoutWarning}
        {parameters.status === "signed-out" && <p role="status">{messages.text("account.signedOut")}</p>}
        {parameters.status === passwordResetSuccessStatus && <AccountFlash role="status">{messages.text("account.recoveryCompleted")}</AccountFlash>}
        <AccountAuthForm key={authView} locale={locale} view={authView} returnTo={returnTo} checkout={checkout} contact={readContact()}
          paymentHref={exactPaymentId ? accountPaymentHref(locale, exactPaymentId, returnTo, checkout, parameters.paymentStatus === "cancelled") : undefined} />
      </> : <MemberPanel><p role="status">{messages.text("account.refused")}</p><MemberSignOut><SignOutIcon />{messages.text("auth.signOut")}</MemberSignOut></MemberPanel>}
    </Stack></PublicShell>;
  };
}

export const AccountRoute = createAccountRoute();
