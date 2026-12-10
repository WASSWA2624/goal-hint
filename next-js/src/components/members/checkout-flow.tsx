"use client";

import { protectAutomaticDialogs } from "@/components/ui/automatic-modal-state";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { backToWorkflowStep, workflowPage, workflowStep, writeWorkflowStep } from "@/components/navigation/workflow-history";
import { writeContextHistory } from "@/components/navigation/context-history";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/controls";
import { AmountInput } from "@/components/ui/amount-input";
import { randomId } from "@/components/ui/random-id";
import { accountPaymentHref } from "@/domain/account-navigation";
import type { CheckoutQuote, CheckoutRequest, CheckoutSelection, CheckoutView } from "@/domain/checkout";
import { validFlutterwaveCheckoutUrl, type FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { shareUnchanged } from "@/domain/structural-sharing";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import type { PublicSubscriptionSettings } from "@/domain/public-subscription-settings";
import { validTopUp, walletRules } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { memberNextPath, subscriptionReturnPath } from "@/domain/member-navigation";
import { matchesHref } from "@/domain/navigation-paths";
import { refreshMemberSession } from "./member-session";
import { refreshNotificationUnread } from "./notification-state";
import { PaymentWizard, WizardActions } from "./payment-wizard";
import { PackageSelection } from "./package-selection";
import { CheckoutMobileMoneyPayment, CheckoutPay, CheckoutPaymentFooter, CheckoutTerms, type CheckoutChallenge } from "./checkout-pay";
import { FlutterwavePaymentStatus } from "./flutterwave-payment-status";
import { EarnedDaysRedemption, PayDirectForm } from "./checkout-pay-styles";
import { CheckoutActions, CheckoutFundingInput, CheckoutPanel, CheckoutStepActions, CheckoutSupport } from "./checkout-parts";
import { CheckoutRequestNotice } from "./checkout-request-notice";
import { CheckoutActionError, sendCheckout as send } from "./checkout-client";
import { createCheckoutRefresh, hasNewCheckoutApproval, revalidateCheckout } from "./checkout-refresh";
import { loadCheckoutDraft, saveCheckoutDraft, type CheckoutDraft, type PayerRoute } from "./checkout-draft";
import { clearProtectedDrafts } from "./draft-storage";

type DisplayedQuote = { selectionKey: string; quote: CheckoutQuote };
type ProviderStart = { checkoutUrl: string | null; request: CheckoutRequest };

export function CheckoutFlow({ locale, settings, plans, account, initialView, topUp = false, salesOpen = true, ordinarySalesOpen = true,
  referralsOpen = true, noticeBeforeCheckout, direct = false, returnTo = null, paymentId = null, paymentCancelled = false,
  cancelledId = null }: {
  locale: string; settings: PublicSubscriptionSettings; plans: readonly SubscriptionPlanView[];
  account: { id: string; draftScope?: string }; initialView: CheckoutView; topUp?: boolean;
  salesOpen?: boolean; ordinarySalesOpen?: boolean; referralsOpen?: boolean; noticeBeforeCheckout?: ReactNode; direct?: boolean;
  returnTo?: string | null; paymentId?: string | null; paymentCancelled?: boolean; cancelledId?: string | null;
}) {
  const router = useRouter(), m = createMessages(locale);
  const [view, setView] = useState(initialView);
  const lastRead = useRef(initialView);
  const journeyRequests = view.requests.filter(request => (request.purpose === "topup") === topUp);
  const pending = view.requests.find(request => request.method === "flw" && request.status === "provider-pending");
  const providerAvailable = salesOpen && view.flutterwaveAvailable === true && !pending;
  const registeredAvailable = providerAvailable && view.registeredPayerAvailable === true;
  const alternateAvailable = providerAvailable && view.alternatePayerAvailable === true;
  const canRedeem = referralsOpen && !topUp && view.availableReferralDays > 0;
  const topUpLimits = { min: m.number(walletRules.topUpMinUgx), max: m.number(walletRules.topUpMaxUgx) };
  const initial = (): CheckoutDraft => ({ requestKey: "", step: 0, purpose: topUp ? "topup" : "plan", planId: plans[0]?.id ?? "",
    route: "", useWallet: false, referralDays: "", topUpUgx: "" });
  const [draft, setDraft] = useState(initial), [loaded, setLoaded] = useState(false);
  const [challenge, setChallenge] = useState<(CheckoutChallenge & { selection: CheckoutSelection }) | null>(null);
  const [acceptedReferralQuote, setAcceptedReferralQuote] = useState("");
  const [pricedSelection, setPricedSelection] = useState<DisplayedQuote | null>(null);
  const [finishedQuote, setFinishedQuote] = useState<string>();
  const [quoteEpoch, setQuoteEpoch] = useState(0), lastQuote = useRef<DisplayedQuote | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [showNew, setShowNew] = useState(false), [submittedId, setSubmittedId] = useState<string | null>(null);
  const submitting = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const backgroundRefresh = useRef<ReturnType<typeof createCheckoutRefresh> | null>(null);
  const foregroundRefreshes = useRef(0);
  const page = useRef("");
  const scope = account.draftScope ?? account.id, kind = topUp ? "topup" : "plan";
  const readId = cancelledId ?? paymentId;
  const plan = draft.purpose === "plan" ? plans.find(plan => plan.id === draft.planId) : undefined;
  const canStartDraft = salesOpen || canRedeem && draft.purpose === "referral";
  const currentRoute = draft.route === "registered" && registeredAvailable || draft.route === "alternate" && alternateAvailable
    ? draft.route : registeredAvailable ? "registered" : alternateAvailable ? "alternate" : "";
  const selectedRoute = challenge?.selection.payerRoute ?? currentRoute;
  const currentWalletUgx = draft.useWallet && draft.purpose === "plan" && ordinarySalesOpen && view.availableWalletUgx > 0
    ? Math.min(view.availableWalletUgx, plan?.priceUgx ?? 0) : 0;
  const walletUgx = challenge?.selection.walletUgx ?? currentWalletUgx;
  const walletOnly = draft.purpose === "plan" && !!plan && walletUgx > 0 && walletUgx === plan.priceUgx;
  const method = draft.purpose === "referral" ? "referral" : walletOnly ? "wallet" : selectedRoute ? "flw" : "";
  const referralMaximum = Math.min(365, view.availableReferralDays);
  const referralDays = draft.purpose === "referral" ? Math.min(referralMaximum, Number(draft.referralDays)) : 0;
  const selection: CheckoutSelection | null = method && (draft.purpose !== "referral" || referralDays >= 1) ? {
    purpose: draft.purpose, planId: draft.purpose === "plan" ? draft.planId : null, method,
    walletUgx, referralDays, topUpUgx: topUp ? Number(draft.topUpUgx) : 0,
    ...(method === "flw" && selectedRoute && { payerRoute: selectedRoute }),
  } : null;
  const selectionKey = JSON.stringify(selection);
  const quote = pricedSelection?.selectionKey === selectionKey ? pricedSelection.quote : null;
  const referralAccepted = !!quote && acceptedReferralQuote === quote.quoteKey;
  const activeQuote = loaded && draft.step === 1 && canStartDraft && selection ? JSON.stringify([quoteEpoch, selectionKey, plan?.priceUgx]) : null;
  const quotePending = !!activeQuote && finishedQuote !== activeQuote;

  function payStepAllowed(candidate: CheckoutDraft) {
    return topUp ? validTopUp(Number(candidate.topUpUgx)) : candidate.purpose === "referral"
      ? canRedeem : plans.some(item => item.id === candidate.planId);
  }

  const restore = useEffectEvent(() => {
    page.current = workflowPage(window.location.href);
    const start = { ...initial(), requestKey: randomId() };
    const restored = cancelledId || paymentId ? start : loadCheckoutDraft(scope, kind, start);
    const previous = workflowStep(window.history.state, restored.requestKey, page.current);
    const target = previous ?? (direct && !new URL(window.location.href).searchParams.has("checkoutStep") ? 0 : restored.step);
    const step = target !== 0 && payStepAllowed(restored) ? 1 : 0;
    writeWorkflowStep(restored.requestKey, step, "replace");
    setDraft({ ...restored, step });
    setLoaded(true);
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => restore());
    return () => { cancelAnimationFrame(frame); page.current = ""; };
  }, [scope, kind, cancelledId, paymentId]);
  useEffect(() => {
    if (loaded && canStartDraft) saveCheckoutDraft(scope, kind, draft);
  }, [scope, kind, loaded, draft, canStartDraft]);

  const restoreEntry = useEffectEvent((event: PopStateEvent) => {
    if (!loaded || page.current !== workflowPage(window.location.href)) return;
    const target = workflowStep(event.state, draft.requestKey, page.current);
    const step = target !== null && target !== 0 && payStepAllowed(draft) ? 1 : 0;
    if (target !== step) writeWorkflowStep(draft.requestKey, step, "replace");
    if (challenge) void send({ action: "flutterwave-change-number", requestKey: draft.requestKey }).catch(() => undefined);
    setChallenge(null); setAcceptedReferralQuote(""); setError("");
    setDraft(current => ({ ...current, step }));
  });
  useEffect(() => {
    const onPop = (event: PopStateEvent) => restoreEntry(event);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const acceptView = useCallback((next: CheckoutView, background: boolean, navigateOnApproval = true) => {
    const approved = hasNewCheckoutApproval(lastRead.current, next, topUp);
    lastRead.current = next;
    setView(current => shareUnchanged(current, next));
    if (background || approved) void refreshMemberSession();
    if (approved && navigateOnApproval) {
      const currentApproved = next.requests.some(request => request.id === paymentId && request.status === "approved");
      if (direct && returnTo && paymentId && !currentApproved) router.replace(memberNextPath("subscribe", returnTo, undefined, true));
      else router.refresh();
    }
  }, [direct, paymentId, returnTo, router, topUp]);
  async function refresh(navigateOnApproval = true) {
    return revalidateCheckout({
      paymentId: readId,
      pause() {
        foregroundRefreshes.current++;
        const resume = backgroundRefresh.current?.pause();
        return () => { foregroundRefreshes.current--; resume?.(); };
      },
      accept(next) { acceptView(next, false, navigateOnApproval); },
    });
  }
  useEffect(() => {
    const polling = createCheckoutRefresh({
      paymentId: readId,
      accept(next) { acceptView(next, true); },
      unauthorized() { clearProtectedDrafts(); void refreshMemberSession(); router.refresh(); },
    });
    backgroundRefresh.current = polling;
    const update = () => { if (!foregroundRefreshes.current && document.visibilityState === "visible") void polling.refresh(); };
    const timer = setInterval(update, 20_000);
    window.addEventListener("focus", update); window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      polling.stop(); if (backgroundRefresh.current === polling) backgroundRefresh.current = null;
      clearInterval(timer); window.removeEventListener("focus", update); window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [acceptView, readId, router]);

  function update(values: Partial<CheckoutDraft>) {
    setDraft(current => ({ ...current, ...values }));
    setAcceptedReferralQuote(""); setError("");
  }
  function goTo(step: CheckoutDraft["step"], mode: "push" | "replace" = "push", values?: Partial<CheckoutDraft>) {
    if (page.current !== workflowPage(window.location.href)) return;
    writeWorkflowStep(draft.requestKey, step, mode);
    update({ ...values, step });
  }
  function leaveStatus() {
    const url = new URL(window.location.href), previous = url.search;
    for (const parameter of ["cancelled", "payment", "paymentStatus"]) url.searchParams.delete(parameter);
    if (previous !== url.search) writeContextHistory({}, url.pathname + url.search + url.hash, "replace");
  }
  function beginPay(planId = draft.planId) {
    if (!payStepAllowed({ ...draft, planId })) {
      setError(topUp ? m.text("credit.amountInvalid", topUpLimits) : "Choose an available package to continue.");
      return;
    }
    leaveStatus();
    goTo(1, "push", { planId });
  }
  function resetCheckout() {
    const start = { ...initial(), requestKey: randomId() };
    if (page.current === workflowPage(window.location.href)) writeWorkflowStep(start.requestKey, 0, "replace");
    lastQuote.current = null;
    setDraft(start); setPricedSelection(null); setFinishedQuote(undefined);
    setChallenge(null); setAcceptedReferralQuote("");
  }
  function chooseRedemption() {
    goTo(1, "push", { purpose: "referral", useWallet: false, referralDays: String(referralMaximum) });
  }

  async function mutate(run: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    const resume = backgroundRefresh.current?.pause();
    const releaseDialogs = protectAutomaticDialogs();
    setBusy(true); setError("");
    try {
      await run();
    } catch (e) {
      if (e instanceof CheckoutActionError && ["balance-changed", "quote-changed"].includes(e.code)) {
        setChallenge(null); setAcceptedReferralQuote(""); setQuoteEpoch(epoch => epoch + 1);
        void refresh(false).catch(() => undefined);
      }
      setError((e as Error).message);
    } finally { resume?.(); releaseDialogs(); submitting.current = false; setBusy(false); }
  }

  async function leaveChallenge() {
    if (!challenge) return;
    await send({ action: "flutterwave-change-number", requestKey: draft.requestKey });
    setChallenge(null);
  }
  function goBack() {
    if (draft.purpose === "referral" && salesOpen) { update({ purpose: "plan", referralDays: "" }); return; }
    if (draft.purpose === "referral" && !salesOpen) { resetCheckout(); return; }
    void mutate(async () => {
      await leaveChallenge();
      if (!backToWorkflowStep(draft.requestKey, 0)) goTo(0, "replace");
    });
  }

  useMobileScreenRefresh({ refresh: () => refresh(false), blocked: () => !loaded || busy || quotePending || foregroundRefreshes.current > 0 });
  useEffect(() => {
    const retry = () => setQuoteEpoch(epoch => epoch + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (!activeQuote || finishedQuote === activeQuote) return;
    const request = new AbortController();
    void send<CheckoutQuote>({ action: "quote", selection: JSON.parse(selectionKey) }, request.signal)
      .then(value => {
        if (request.signal.aborted) return;
        if (lastQuote.current?.selectionKey === selectionKey && lastQuote.current.quote.quoteKey !== value.quoteKey) {
          setAcceptedReferralQuote(""); setChallenge(null);
          setError("The amount changed. Check the new total and try again.");
        }
        lastQuote.current = { selectionKey, quote: value };
        setPricedSelection(lastQuote.current);
      })
      .catch(e => { if (!request.signal.aborted) { setPricedSelection(null); setError(e.message); } })
      .finally(() => { if (!request.signal.aborted) setFinishedQuote(activeQuote); });
    return () => request.abort();
  }, [activeQuote, finishedQuote, selectionKey]);
  useEffect(() => { if (loaded) heading.current?.focus({ preventScroll: true }); }, [loaded, draft.step, draft.purpose]);

  function remember(request: CheckoutRequest) {
    setView(previous => ({ ...previous, requests: [request, ...previous.requests.filter(item => item.id !== request.id)] }));
    setSubmittedId(request.id); setShowNew(false); resetCheckout();
    void refreshMemberSession();
    void refreshNotificationUnread({ afterMutation: true });
  }
  function handoff({ checkoutUrl, request }: ProviderStart) {
    remember(request);
    if (typeof checkoutUrl !== "string" || !validFlutterwaveCheckoutUrl(checkoutUrl)) return;
    window.location.assign(checkoutUrl);
  }
  const attempt = quote && selection && { selection, requestKey: draft.requestKey, quoteKey: quote.quoteKey };
  const checkoutReturn = subscriptionReturnPath(returnTo) ?? matchesHref(locale);

  function payOrSendCode(network: FlutterwaveNetwork, phone: string) {
    if (!attempt || quotePending || (selectedRoute === "alternate" && !phone)) return;
    void mutate(async () => {
      if (selectedRoute === "alternate") {
        const { challengeId, issuedAt, expiresAt, resendAt } = await send<Omit<CheckoutChallenge, "payerPhone" | "receivedAt">>({
          action: "flutterwave-send-code", ...attempt, network, phone, return: checkoutReturn,
        });
        if (workflowStep(window.history.state, draft.requestKey, page.current) === 1) {
          setChallenge({ challengeId, issuedAt, expiresAt, resendAt, receivedAt: performance.now(), payerPhone: phone, selection: attempt.selection });
        }
        else await send({ action: "flutterwave-change-number", requestKey: draft.requestKey });
      } else {
        handoff(await send<ProviderStart>({ action: "start-flutterwave", ...attempt, confirmed: true, network, return: checkoutReturn }));
      }
    });
  }
  function verifyCode(network: FlutterwaveNetwork, code: string) {
    if (!attempt || !challenge || quotePending) return;
    void mutate(async () => {
      handoff(await send<ProviderStart>({
        action: "flutterwave-verify-code", ...attempt, confirmed: true, network, challengeId: challenge.challengeId, code, return: checkoutReturn,
      }));
    });
  }
  function confirmImmediate() {
    if (!attempt || quotePending || (draft.purpose === "referral" && !referralAccepted)) return;
    void mutate(async () => {
      const saved = await send<CheckoutRequest>({ action: "confirm", ...attempt, confirmed: true });
      remember(saved);
      if (saved.status === "approved") router.refresh();
      void refresh().catch(() => undefined);
    });
  }

  const submitted = submittedId ? journeyRequests.find(request => request.id === submittedId) : undefined;
  const focused = paymentId ? journeyRequests.find(request => request.id === paymentId) : undefined;
  const current = showNew ? undefined : submitted ?? focused;
  const showForm = loaded && !current && canStartDraft;
  const recent = journeyRequests[0];
  const existing = !showNew && !current && (!showForm || draft.step === 0 || pending) ? (
    journeyRequests.find(request => request.id === cancelledId) ??
    pending ??
    (recent && ["cancelled", "rejected", "superseded"].includes(recent.status) ? recent : undefined)
  ) : undefined;
  const requestHref = (request: CheckoutRequest) => accountPaymentHref(locale, request.id, returnTo, direct, true);
  const chooseAnother = () => { leaveStatus(); setShowNew(true); setSubmittedId(null); resetCheckout(); };
  const canStartAnother = salesOpen && (!topUp || !pending);
  const helpRequest = current ?? existing;
  const supportPlan = helpRequest?.planName ?? plan?.name;
  const supportAmount = helpRequest?.amountToSend ?? quote?.amountToSend;
  const support = <CheckoutSupport settings={settings} context={{
    stage: helpRequest ? "status" : draft.step === 0 ? "package" : "pay",
    purpose: helpRequest?.purpose ?? draft.purpose,
    ...(supportPlan !== undefined && { planName: supportPlan }),
    ...(supportAmount !== undefined && { amountUgx: supportAmount }),
    ...(helpRequest && { reference: helpRequest.reference, status: helpRequest.status }),
  }} />;
  const existingNotice = existing && <CheckoutRequestNotice request={existing} href={requestHref(existing)} busy={busy} />;
  const inlineError = error && <p role="alert">{error}</p>;
  const immediate = <PayDirectForm aria-busy={busy || quotePending} onSubmit={event => { event.preventDefault(); confirmImmediate(); }}>
    {draft.purpose === "referral" ? <>
      <CheckoutTerms locale={locale} checked={referralAccepted} disabled={busy || quotePending || !quote}
        confirmation="I confirm this payment and accept the" onChange={checked => setAcceptedReferralQuote(checked ? quote?.quoteKey ?? "" : "")} />
      <CheckoutStepActions label="Redeem earned days" disabled={busy} advanceDisabled={quotePending || !referralAccepted || !quote} onBack={goBack} />
    </> : <CheckoutPaymentFooter locale={locale} label="Pay from wallet" consentAction="Pay" busy={busy}
      disabled={busy || quotePending || !quote} onBack={goBack} />}
    {!quotePending && !quote && selection && <Button variant="secondary" disabled={busy} onClick={() => setQuoteEpoch(epoch => epoch + 1)}>Try again</Button>}
  </PayDirectForm>;

  return <>
    <AppLoading active={!loaded || busy || quotePending} />
    {loaded && current && (current.method === "flw" ?
      <FlutterwavePaymentStatus locale={locale} request={current} settings={settings} first busy={busy}
        checkoutClosed={paymentCancelled && current.id === paymentId}
        manageHref={requestHref(current)} onChoose={canStartAnother ? chooseAnother : undefined}
        onCheck={() => void mutate(async () => { await send({ action: "check-flutterwave", id: current.id }); await refresh(); })} error={error} /> :
      <CheckoutPanel id="report">
        <CheckoutRequestNotice request={current} current href={requestHref(current)} busy={busy} onNew={canStartAnother ? chooseAnother : undefined} />
        {inlineError}{support}
      </CheckoutPanel>)}
    {loaded && !showForm && !current && <CheckoutPanel>
      {noticeBeforeCheckout}{existingNotice}
      {!salesOpen && canRedeem && <CheckoutActions><Button variant="secondary" onClick={chooseRedemption}>Redeem earned days</Button></CheckoutActions>}
      {inlineError}{support}
    </CheckoutPanel>}
    {showForm && <PaymentWizard locale={locale} step={draft.step} totalSteps={2} inlineLabels labels={[topUp ? m.text("wallet.topUpStep") : "Package", "Pay"]}
      variant={draft.step === 0 && !topUp ? "package" : draft.step === 1 ? "pay" : "default"}
      hideTitle={draft.step === 1 && draft.purpose !== "referral"}
      hideProgress={draft.step === 1 && draft.purpose !== "referral"}
      title={topUp ? m.text("credit.topUp") : draft.step === 0 ? "Choose your package" : draft.purpose === "referral" ? "Redeem earned days" : "Pay for your package"}
      headingRef={heading}>
      {draft.step === 0 && (topUp ? <>
        <AmountInput label={m.text("credit.amount")} hint={m.text("credit.amountHint", topUpLimits)} value={draft.topUpUgx}
          disabled={busy} onValueChange={topUpUgx => update({ topUpUgx })} />
        <WizardActions><Button disabled={busy} onClick={() => beginPay()}>Next</Button></WizardActions>
      </> : <PackageSelection plans={plans} selectedPlanId={draft.planId} disabled={busy}
        onSelect={planId => direct ? beginPay(planId) : update({ planId })} {...(!direct && { onContinue: () => beginPay() })} />)}
      {draft.step === 1 && (draft.purpose === "referral" ? <EarnedDaysRedemption data-earned-days-redemption>
        <p>{view.availableReferralDays} earned days available. Redeem them for access.</p>
        <CheckoutFundingInput label="Earned days to redeem" maxLabel="Use max earned days" disabled={busy || referralMaximum === 0}
          maximum={referralMaximum} value={draft.referralDays} onValueChange={referralDays => update({ referralDays })} />
        {immediate}
      </EarnedDaysRedemption> : <CheckoutPay locale={locale} planPriceUgx={quote?.purpose === "plan" ? quote.priceUgx : plan?.priceUgx}
        topUp={topUp} quote={quote} quotePending={quotePending} route={walletOnly ? "" : selectedRoute} registeredAvailable={registeredAvailable}
        alternateAvailable={alternateAvailable} useWallet={draft.useWallet} availableWalletUgx={ordinarySalesOpen ? view.availableWalletUgx : 0}
        availableEarnedDays={canRedeem ? view.availableReferralDays : 0} disabled={busy} payerLocked={!!challenge}
        onRouteChange={(route: PayerRoute) => update({ route, ...(walletOnly && { useWallet: false }) })}
        onWalletChange={useWallet => update({ useWallet })} onRedeem={() => void mutate(async () => { await leaveChallenge(); chooseRedemption(); })}>
        {walletOnly ? immediate : selectedRoute ? <CheckoutMobileMoneyPayment key={selectedRoute} locale={locale} route={selectedRoute}
          busy={busy} quote={quote} quotePending={quotePending} challenge={challenge} onRetry={() => setQuoteEpoch(epoch => epoch + 1)}
          onSend={payOrSendCode} onVerify={verifyCode} onChangeNumber={() => void mutate(leaveChallenge)} onBack={goBack} />
          : <CheckoutActions><Button variant="secondary" disabled={busy} onClick={goBack}>Back</Button></CheckoutActions>}
      </CheckoutPay>)}
      {existingNotice}{inlineError}{support}
    </PaymentWizard>}
  </>;
}
