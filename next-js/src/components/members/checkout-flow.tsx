"use client";

import { protectAutomaticDialogs } from "@/components/ui/automatic-modal-state";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { backToWorkflowStep, checkoutProviderStep, workflowPage, workflowStep, writeWorkflowStep } from "@/components/navigation/workflow-history";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/controls";
import { decimalAmount, minorUnits, wholeAmount } from "@/domain/payment-markets";
import { AmountInput } from "@/components/ui/amount-input";
import { randomId } from "@/components/ui/random-id";
import { accountPaymentHref, accountSectionHref } from "@/domain/account-navigation";
import { checkoutRequestLabel, type CheckoutPurchaseView, type CheckoutQuote, type CheckoutRequest, type CheckoutSelection } from "@/domain/checkout";
import { validFlutterwaveCheckoutUrl, type FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { shareUnchanged } from "@/domain/structural-sharing";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { validTopUp, walletRules } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { subscriptionReturnPath } from "@/domain/member-navigation";
import { localePath, matchesHref } from "@/domain/navigation-paths";
import { refreshMemberSession } from "./member-session";
import { refreshNotificationUnread } from "./notification-state";
import { PaymentWizard, WizardActions } from "./payment-wizard";
import { PackageSelection } from "./package-selection";
import { CheckoutMobileMoneyPayment, CheckoutPay, CheckoutPaymentFooter, CheckoutSmsVerification, CheckoutTerms, type CheckoutChallenge } from "./checkout-pay";
import { EarnedDaysRedemption, PayDirectForm } from "./checkout-pay-styles";
import { CheckoutActions, CheckoutFundingInput, CheckoutPanel, CheckoutStepActions } from "./checkout-parts";
import { CheckoutActionError, sendCheckout as send } from "./checkout-client";
import { createCheckoutRefresh, revalidateCheckout } from "./checkout-refresh";
import { loadCheckoutDraft, saveCheckoutDraft, type CheckoutDraft } from "./checkout-draft";
import { clearProtectedDrafts } from "./draft-storage";
import { MobileMoneyApproval, observeApprovalDeparture } from "./mobile-money-approval";

type DisplayedQuote = { selectionKey: string; quote: CheckoutQuote };
type ProviderStart = { checkoutUrl?: string | null; request: CheckoutRequest };

export function CheckoutFlow({ locale, plans, account, initialView, topUp = false, salesOpen = true, ordinarySalesOpen = true,
  referralsOpen = true, redeemDays = false, noticeBeforeCheckout, direct = false, returnTo = null }: {
  locale: string; plans: readonly SubscriptionPlanView[];
  account: { id: string; draftScope?: string }; initialView: CheckoutPurchaseView; topUp?: boolean;
  salesOpen?: boolean; ordinarySalesOpen?: boolean; referralsOpen?: boolean; redeemDays?: boolean; noticeBeforeCheckout?: ReactNode; direct?: boolean;
  returnTo?: string | null;
}) {
  const router = useRouter(), m = createMessages(locale);
  const [view, setView] = useState(initialView);
  const providerAvailable = salesOpen && view.flutterwaveAvailable === true;
  const shulekeeperAvailable = salesOpen && view.shulekeeperAvailable === true;
  const automaticAvailable = shulekeeperAvailable || providerAvailable;
  const alternateAvailable = automaticAvailable && view.alternatePayerAvailable === true;
  const canRedeem = referralsOpen && !topUp && view.availableReferralDays > 0;
  const currency = view.currency ?? "UGX";
  const cardAvailable = providerAvailable && !!view.cardAvailable;
  const parseTopUp = (text: string) => minorUnits(text, currency) ?? 0;
  const topUpLimits = { min: decimalAmount(walletRules.topUpMinUgx, currency), max: decimalAmount(walletRules.topUpMaxUgx, currency) };
  const topUpHint = currency === "UGX" ? m.text("credit.amountHint", topUpLimits)
    : `Enter ${currency} ${topUpLimits.min} to ${topUpLimits.max}.`;
  const referralMaximum = Math.min(365, view.availableReferralDays);
  const redemptionEntry = redeemDays && canRedeem;
  const initial = (): CheckoutDraft => ({ requestKey: "", attempted: false, step: redemptionEntry ? 1 : 0,
    purpose: topUp ? "topup" : redemptionEntry ? "referral" : "plan", planId: direct ? "" : plans[0]?.id ?? "",
    route: "", useWallet: false, referralDays: redemptionEntry ? String(referralMaximum) : "", topUpUgx: "" });
  const [draft, setDraft] = useState(initial), [loaded, setLoaded] = useState(false);
  const [phone, setPhone] = useState("256");
  const [challenge, setChallenge] = useState<(CheckoutChallenge & { selection: CheckoutSelection }) | null>(null);
  const [acceptedReferralQuote, setAcceptedReferralQuote] = useState("");
  const [pricedSelection, setPricedSelection] = useState<DisplayedQuote | null>(null);
  const [finishedQuote, setFinishedQuote] = useState<string>();
  const [quoteEpoch, setQuoteEpoch] = useState(0), lastQuote = useRef<DisplayedQuote | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [preparingApproval, setPreparingApproval] = useState(false);
  const submitting = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const backgroundRefresh = useRef<ReturnType<typeof createCheckoutRefresh> | null>(null);
  const foregroundRefreshes = useRef(0);
  const page = useRef("");
  const leavingChallenge = useRef<string | null>(null);
  const scope = account.draftScope ?? account.id, kind = topUp ? "topup" : redeemDays ? "referral" : "plan";
  const plan = draft.purpose === "plan" ? plans.find(plan => plan.id === draft.planId) : undefined;
  const cash = topUp ? parseTopUp(draft.topUpUgx) : Math.max(0, (plan?.priceUgx ?? 0) - (draft.useWallet ? view.availableWalletUgx : 0));
  const registeredAvailable = automaticAvailable && view.registeredPayerAvailable === true && wholeAmount(cash, currency);
  const canStartDraft = salesOpen || canRedeem && draft.purpose === "referral";
  const currentRoute = draft.route === "card" && cardAvailable || draft.route === "registered" && registeredAvailable || draft.route === "alternate" && alternateAvailable
    ? draft.route : registeredAvailable ? "registered" : alternateAvailable ? "alternate" : cardAvailable ? "card" : "";
  const selectedRoute = challenge?.selection.payerRoute ?? currentRoute;
  const walletFallback = !alternateAvailable && ordinarySalesOpen && !!plan && view.availableWalletUgx >= plan.priceUgx;
  const currentWalletUgx = draft.useWallet && !!plan && ordinarySalesOpen && (selectedRoute === "alternate" || selectedRoute === "card" || currency !== "UGX" || walletFallback)
    ? Math.min(view.availableWalletUgx, plan.priceUgx) : 0;
  const walletUgx = challenge?.selection.walletUgx ?? currentWalletUgx;
  const walletOnly = !!plan && walletUgx > 0 && walletUgx === plan.priceUgx;
  const method = draft.purpose === "referral" ? "referral" : walletOnly ? "wallet" : selectedRoute ? "flw" : "";
  const selectionStep = draft.step !== 0 && (draft.purpose === "plan" || topUp && (selectedRoute === "card" || currency !== "UGX")) && !challenge;
  const paymentStep = draft.step !== 0 && !selectionStep;
  const referralDays = draft.purpose === "referral" ? Math.min(referralMaximum, Number(draft.referralDays)) : 0;
  const selection: CheckoutSelection | null = method && (draft.purpose !== "referral" || referralDays >= 1) ? {
    purpose: draft.purpose, planId: draft.purpose === "plan" ? draft.planId : null, method,
    walletUgx, referralDays, topUpUgx: topUp ? parseTopUp(draft.topUpUgx) : 0,
    ...(method === "flw" && selectedRoute && { payerRoute: selectedRoute }),
  } : null;
  const selectionKey = JSON.stringify(selection);
  const expectsShulekeeper = shulekeeperAvailable && selectedRoute !== "card" && selection?.method === "flw";
  const quote = pricedSelection?.selectionKey === selectionKey ? pricedSelection.quote : null;
  const referralAccepted = !!quote && acceptedReferralQuote === quote.quoteKey;
  const activeQuote = loaded && draft.step !== 0 && canStartDraft && selection ? JSON.stringify([quoteEpoch, selectionKey, plan?.priceUgx, expectsShulekeeper]) : null;
  const quotePending = !!activeQuote && finishedQuote !== activeQuote;

  function payStepAllowed(candidate: CheckoutDraft) {
    return topUp ? validTopUp(parseTopUp(candidate.topUpUgx)) : candidate.purpose === "referral"
      ? canRedeem : plans.some(item => item.id === candidate.planId);
  }

  function restoreStep(target: number, candidate: CheckoutDraft): CheckoutDraft["step"] {
    if (target === 0 || !payStepAllowed(candidate)) return 0;
    return 1;
  }

  const restore = useEffectEvent(() => {
    page.current = workflowPage(window.location.href);
    const start = { ...initial(), requestKey: randomId() };
    const restored = loadCheckoutDraft(scope, kind, start);
    const previous = workflowStep(window.history.state, restored.requestKey, page.current);
    const freshEntry = !redeemDays && (direct || restored.attempted) && !new URL(window.location.href).searchParams.has("checkoutStep");
    const step = restoreStep(previous ?? (freshEntry ? 0 : restored.step), restored);
    writeWorkflowStep(restored.requestKey, step, "replace");
    setDraft({ ...restored, step });
    setLoaded(true);
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => restore());
    return () => { cancelAnimationFrame(frame); page.current = ""; };
  }, [scope, kind]);
  useEffect(() => {
    if (loaded && canStartDraft) saveCheckoutDraft(scope, kind, draft);
  }, [scope, kind, loaded, draft, canStartDraft]);

  const restoreEntry = useEffectEvent((event: PopStateEvent) => {
    if (!loaded || page.current !== workflowPage(window.location.href)) return;
    const target = workflowStep(event.state, draft.requestKey, page.current);
    const step = restoreStep(target ?? 0, draft);
    if (target !== step) writeWorkflowStep(draft.requestKey, step, "replace");
    // History can move before React commits the cleared challenge.
    if (challenge && leavingChallenge.current !== challenge.challengeId) {
      void send({ action: "flutterwave-change-number", requestKey: draft.requestKey }).catch(() => undefined);
    }
    setChallenge(null); setAcceptedReferralQuote(""); setError("");
    setDraft(current => ({ ...current, step }));
  });
  useEffect(() => {
    const onPop = (event: PopStateEvent) => restoreEntry(event);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const acceptView = useCallback((next: CheckoutPurchaseView) => {
    setView(current => shareUnchanged(current, next));
  }, []);
  async function refresh() {
    return revalidateCheckout({
      pause() {
        foregroundRefreshes.current++;
        const resume = backgroundRefresh.current?.pause();
        return () => { foregroundRefreshes.current--; resume?.(); };
      },
      accept: acceptView,
    });
  }
  useEffect(() => {
    const polling = createCheckoutRefresh({
      accept: acceptView,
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
  }, [acceptView, router]);

  function update(values: Partial<CheckoutDraft>) {
    setDraft(current => ({ ...current, ...values }));
    setAcceptedReferralQuote(""); setError("");
  }
  function goTo(step: CheckoutDraft["step"], mode: "push" | "replace" = "push", values?: Partial<CheckoutDraft>) {
    if (page.current !== workflowPage(window.location.href)) return;
    writeWorkflowStep(draft.requestKey, step, mode);
    update({ ...values, step });
  }
  function beginPay(planId = draft.planId) {
    if (!payStepAllowed({ ...draft, planId })) {
      setError(topUp ? topUpHint : "Choose an available package to continue.");
      return;
    }
    setConfirmation("");
    if (!draft.attempted) { goTo(1, "push", { planId, useWallet: false }); return; }
    const requestKey = randomId();
    writeWorkflowStep(requestKey, 0, "replace");
    writeWorkflowStep(requestKey, 1, "push");
    update({ requestKey, attempted: false, step: 1, planId, useWallet: false });
  }
  function updatePayer(values: Pick<Partial<CheckoutDraft>, "route" | "useWallet">) {
    if (!draft.attempted) { update(values); return; }
    const requestKey = randomId();
    writeWorkflowStep(requestKey, draft.step, "replace");
    update({ ...values, requestKey, attempted: false });
  }
  function resetCheckout() {
    const start = { ...initial(), requestKey: randomId() };
    if (page.current === workflowPage(window.location.href)) writeWorkflowStep(start.requestKey, start.step, "replace");
    saveCheckoutDraft(scope, kind, start);
    lastQuote.current = null;
    setDraft(start); setPricedSelection(null); setFinishedQuote(undefined);
    setPhone("256"); setChallenge(null); setAcceptedReferralQuote("");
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
        void refresh().catch(() => undefined);
      } else if (e instanceof CheckoutActionError && e.code === "provider-closed") {
        const requestKey = randomId();
        writeWorkflowStep(requestKey, draft.step, "replace");
        setDraft(current => ({ ...current, requestKey, attempted: false }));
        setChallenge(null);
      }
      setError((e as Error).message);
    } finally { resume?.(); releaseDialogs(); submitting.current = false; setBusy(false); }
  }

  async function leaveChallenge() {
    if (!challenge) return;
    leavingChallenge.current = challenge.challengeId;
    try {
      await send({ action: "flutterwave-change-number", requestKey: draft.requestKey });
      setChallenge(null);
    } catch (error) {
      leavingChallenge.current = null;
      throw error;
    }
  }
  function backToPayer() {
    if (!backToWorkflowStep(draft.requestKey, 1)) goTo(1, "replace");
  }

  function changeNumber() {
    void mutate(async () => {
      await leaveChallenge();
      if (draft.step === checkoutProviderStep) backToPayer();
    });
  }

  function goBack() {
    if (draft.purpose === "referral" && redeemDays) {
      router.push(accountSectionHref(locale, "referrals", returnTo));
      return;
    }
    if (draft.purpose === "referral" && salesOpen) { update({ purpose: "plan", referralDays: "" }); return; }
    if (draft.purpose === "referral" && !salesOpen) { resetCheckout(); return; }
    if (draft.step === checkoutProviderStep) { changeNumber(); return; }
    void mutate(async () => {
      await leaveChallenge();
      if (!backToWorkflowStep(draft.requestKey, 0)) goTo(0, "replace");
    });
  }

  useMobileScreenRefresh({ refresh, blocked: () => !loaded || busy || quotePending || foregroundRefreshes.current > 0 });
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

  function refreshPaymentEffects() {
    void refreshMemberSession();
    void refreshNotificationUnread({ afterMutation: true });
  }
  function rememberSubmission() {
    const attempted = { ...draft, attempted: true };
    saveCheckoutDraft(scope, kind, attempted);
    setDraft(current => current.requestKey === draft.requestKey ? { ...current, attempted: true } : current);
  }
  function handoff({ checkoutUrl, request }: ProviderStart) {
    resetCheckout();
    refreshPaymentEffects();
    if (request.checkoutProvider === "shulekeeper" && request.purpose === "plan") {
      router.replace(localePath(locale) + "/subscribe?" + new URLSearchParams({ approval: request.id }));
    } else if (checkoutUrl && validFlutterwaveCheckoutUrl(checkoutUrl)) window.location.assign(checkoutUrl);
    else router.replace(accountPaymentHref(locale, request.id, returnTo, direct));
  }
  async function submitProvider(input: Record<string, unknown>) {
    rememberSubmission();
    if (!expectsShulekeeper) { handoff(await send<ProviderStart>(input)); return; }
    const href = window.location.href;
    let left = false;
    const stopObserving = observeApprovalDeparture(href, () => { left = true; setPreparingApproval(false); });
    setPreparingApproval(true);
    try {
      const result = await send<ProviderStart>(input);
      if (!left && location.href === href && !document.querySelector("[data-navigation-pending]")) handoff(result);
      else {
        setPreparingApproval(false);
        refreshPaymentEffects();
      }
    } catch (error) {
      setPreparingApproval(false);
      throw error;
    } finally { stopObserving(); }
  }
  const attempt = quote && selection && { selection, requestKey: draft.requestKey, quoteKey: quote.quoteKey };
  const checkoutReturn = topUp ? null : subscriptionReturnPath(returnTo) ?? matchesHref(locale);

  function payOrSendCode(phone: string, network?: FlutterwaveNetwork) {
    if (!attempt || quotePending || !selectedRoute || (selectedRoute === "alternate" && !phone)) return;
    void mutate(async () => {
      const input = { ...attempt, ...(network && { network }), return: checkoutReturn };
      if (selectedRoute === "alternate") {
        const { challengeId, issuedAt, expiresAt, resendAt } = await send<Omit<CheckoutChallenge, "payerPhone" | "receivedAt">>({
          action: "flutterwave-send-code", ...input, phone,
        });
        if (workflowStep(window.history.state, draft.requestKey, page.current) === draft.step) {
          setChallenge({ challengeId, issuedAt, expiresAt, resendAt, receivedAt: performance.now(), payerPhone: phone, selection: attempt.selection });
          if (!topUp && draft.step === 1) goTo(checkoutProviderStep);
        }
        else await send({ action: "flutterwave-change-number", requestKey: draft.requestKey });
      } else {
        const action = quote?.checkoutProvider === "shulekeeper" ? "start-shulekeeper" : "start-flutterwave";
        await submitProvider({ action, ...input, confirmed: true });
      }
    });
  }

  function verifyCode(code: string, network?: FlutterwaveNetwork) {
    if (!attempt || !challenge || quotePending) return;
    void mutate(async () => {
      await submitProvider({
        action: "flutterwave-verify-code", ...attempt, confirmed: true, ...(network && { network }),
        challengeId: challenge.challengeId, code, return: checkoutReturn,
      });
    });
  }
  function confirmImmediate() {
    if (!attempt || quotePending || (draft.purpose === "referral" && !referralAccepted)) return;
    void mutate(async () => {
      rememberSubmission();
      const saved = await send<CheckoutRequest>({ action: "confirm", ...attempt, confirmed: true });
      resetCheckout();
      setConfirmation(checkoutRequestLabel(saved));
      refreshPaymentEffects();
      if (saved.status === "approved") router.refresh();
      void refresh().catch(() => undefined);
    });
  }

  const showForm = loaded && canStartDraft;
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

  if (preparingApproval) return <><AppLoading active={busy} /><MobileMoneyApproval locale={locale} /></>;

  return <>
    <AppLoading active={!loaded || busy || quotePending} />
    {confirmation && <CheckoutPanel><p role="status">{confirmation}</p></CheckoutPanel>}
    {loaded && !showForm && <CheckoutPanel>
      {noticeBeforeCheckout}
      {!salesOpen && canRedeem && <CheckoutActions><Button variant="secondary" onClick={chooseRedemption}>Redeem earned days</Button></CheckoutActions>}
      {inlineError}
    </CheckoutPanel>}
    {showForm && <PaymentWizard locale={locale} step={draft.step === 0 ? 0 : 1} totalSteps={2} inlineLabels labels={[topUp ? m.text("wallet.topUpStep") : "Package", "Pay"]}
      variant={draft.step === 0 && !topUp ? "package" : draft.step !== 0 ? "pay" : "default"}
      hideTitle={draft.step !== 0 && draft.purpose !== "referral"}
      hideProgress={paymentStep && draft.purpose !== "referral"}
      title={topUp ? m.text("credit.topUp") : draft.step === 0 ? "Choose your package" : draft.purpose === "referral" ? "Redeem earned days" : "Pay for your package"}
      headingRef={heading}>
      {draft.step === 0 && (topUp ? <>
        <AmountInput decimal={cardAvailable && topUpLimits.min.includes(".")} label={currency === "UGX" ? m.text("credit.amount") : `Amount (${currency})`} hint={topUpHint} value={draft.topUpUgx}
          disabled={busy} onValueChange={topUpUgx => update({ topUpUgx })} />
        <WizardActions><Button disabled={busy} onClick={() => beginPay()}>Next</Button></WizardActions>
      </> : <PackageSelection plans={plans} selectedPlanId={draft.planId} disabled={busy}
        onSelect={planId => direct ? beginPay(planId) : update({ planId })} {...(!direct && { onContinue: () => beginPay() })} />)}
      {draft.step !== 0 && (draft.purpose === "referral" ? <EarnedDaysRedemption data-earned-days-redemption>
        <p>{view.availableReferralDays} earned days available. Redeem them for access.</p>
        <CheckoutFundingInput label="Earned days to redeem" maxLabel="Use max earned days" disabled={busy || referralMaximum === 0}
          maximum={referralMaximum} value={draft.referralDays} onValueChange={referralDays => update({ referralDays })} />
        {immediate}
      </EarnedDaysRedemption> : <CheckoutPay locale={locale} plan={plan} selectionStep={selectionStep}
        topUp={topUp} quote={quote} quotePending={quotePending} route={selectedRoute} registeredAvailable={registeredAvailable}
        alternateAvailable={alternateAvailable} cardAvailable={cardAvailable} international={currency !== "UGX"} useWallet={draft.useWallet} availableWalletUgx={ordinarySalesOpen ? view.availableWalletUgx : 0}
        walletFallback={selectionStep && walletFallback} walletOnly={walletOnly} disabled={busy} payerLocked={!!challenge}
        phone={phone} onPhoneChange={setPhone}
        onRouteChange={route => updatePayer({ route, useWallet: false })} onWalletChange={useWallet => updatePayer({ useWallet })}
        onBack={goBack} onContinue={payerPhone => walletOnly ? confirmImmediate() : payOrSendCode(payerPhone)}
        onRetry={() => setQuoteEpoch(epoch => epoch + 1)}>
        {topUp && !selectionStep && selectedRoute ? <CheckoutMobileMoneyPayment key={selectedRoute} locale={locale} route={selectedRoute}
          busy={busy} quote={quote} quotePending={quotePending} challenge={challenge} onRetry={() => setQuoteEpoch(epoch => epoch + 1)}
          onSend={(network, payerPhone) => payOrSendCode(payerPhone, network)} onVerify={(network, code) => verifyCode(code, network)}
          onChangeNumber={changeNumber} onBack={goBack} />
          : challenge ? <CheckoutSmsVerification locale={locale} busy={busy} quote={quote} quotePending={quotePending}
            challenge={challenge} onRetry={() => setQuoteEpoch(epoch => epoch + 1)} onResend={payOrSendCode} onVerify={verifyCode}
            onChangeNumber={changeNumber} onBack={goBack} />
            : <CheckoutActions><Button variant="secondary" disabled={busy} onClick={goBack}>Back</Button></CheckoutActions>}
      </CheckoutPay>)}
      {inlineError}
    </PaymentWizard>}
  </>;
}
