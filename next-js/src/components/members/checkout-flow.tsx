"use client";

import { AppLoading } from "@/components/navigation/navigation-progress";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { backToWorkflowStep, checkoutProviderStep, checkoutRegisteredStep, workflowPage, workflowStep, writeWorkflowStep } from "@/components/navigation/workflow-history";
import { writeContextHistory } from "@/components/navigation/context-history";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Button, InputControl } from "@/components/ui/controls";
import { FloatingField } from "@/components/ui/floating-field";
import { AmountInput } from "@/components/ui/amount-input";
import { CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { PhoneInput } from "@/components/ui/phone-input";
import { randomId } from "@/components/ui/random-id";
import { ClipboardIcon, CloseIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { awaitingCheckoutProof, canAttachCheckoutProof, checkoutMethodAvailable, checkoutOpenStatuses, fundingAmounts, type CheckoutEvidenceCheck, type CheckoutQuote, type CheckoutRequest, type CheckoutSelection, type CheckoutView } from "@/domain/checkout";
import { accountPaymentHref, accountSectionHref } from "@/domain/account-navigation";
import { validFlutterwaveCheckoutUrl, type FlutterwaveNetwork } from "@/domain/flutterwave-checkout";
import { screenshotOcrUncertainFields, type ScreenshotMetadata } from "@/domain/payment-screenshot";
import { formatUgx, type SubscriptionPlanView } from "@/domain/subscription-plans";
import type { PublicSubscriptionSettings } from "@/domain/public-subscription-settings";
import { manualPaymentProvider } from "@/domain/subscription-settings";
import { checkoutEvidenceWarnings } from "@/domain/checkout-evidence";
import { paymentEvidenceDate } from "@/domain/payment-evidence-date";
import { normalizeTransactionId } from "@/domain/payment";
import { shareUnchanged } from "@/domain/structural-sharing";
import { formatNationalPhone, splitPhoneValue } from "@/domain/phone-countries";
import { validTopUp, walletRules } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { memberNextPath, subscriptionReturnPath } from "@/domain/member-navigation";
import { informationHref, matchesHref } from "@/domain/navigation-paths";
import { refreshMemberSession } from "./member-session";
import { refreshNotificationUnread } from "./notification-state";
import { PaymentWizard, WizardActions, WizardReview } from "./payment-wizard";
import { PackageSelection } from "./package-selection";
import { CheckoutEvidenceGroup, CheckoutEvidenceMessage, CheckoutMessageField, CheckoutReviewConfirmation, CheckoutTransactionFields } from "./checkout-details-styles";
import { CheckoutPay, CheckoutPayTransfer, CheckoutRegisteredPayment } from "./checkout-pay";
import { FlutterwavePaymentStatus } from "./flutterwave-payment-status";
import { EarnedDaysRedemption } from "./checkout-pay-styles";
import { CheckoutActions, CheckoutChoices, CheckoutDialog, CheckoutFundingInput, CheckoutMessage, CheckoutPanel, CheckoutPaySummary, CheckoutProviderMark, CheckoutStepActions, CheckoutSupport, FundingBreakdown } from "./checkout-parts";
import { CheckoutRequestNotice } from "./checkout-request-notice";
import { PaymentScreenshot, screenshotDigest } from "./payment-screenshot";
import { PaymentImagePreview } from "./payment-image-preview";
import { sendCheckout as send } from "./checkout-client";
import { createCheckoutRefresh, hasNewCheckoutApproval, revalidateCheckout } from "./checkout-refresh";
import { MobileMoneyLogo } from "./mobile-money-logo";
import { capCheckoutFunding, chooseCheckoutMethod, chooseCheckoutPackage, isCheckoutEvidenceStep, loadCheckoutDraft, restoredCheckoutStep, saveCheckoutDraft, withCheckoutProvider, type CheckoutDraft } from "./checkout-draft";
import { checkoutEntryIssues, readCheckoutEvidence, reportedPaymentBalance, updateEvidenceFields } from "./checkout-evidence-entry";
import { clearProtectedDrafts } from "./draft-storage";

const emptyView: CheckoutView = { availableWalletUgx: 0, availableReferralDays: 0, lastMethod: null, requests: [] };
const methodNames = { mtn: "MTN Mobile Money", airtel: "Airtel Money", wallet: "Wallet balance", referral: "Earned days" };
type DisplayedQuote = { selectionKey: string; quote: CheckoutQuote };
function formatReviewPhone(value: string) {
  const parts = splitPhoneValue(value);
  return `+${parts.callingCode} ${formatNationalPhone(parts)}`.trim();
}

export function CheckoutFlow({ locale, settings, plans, account, initialView, topUp = false, salesOpen = true, ordinarySalesOpen = true,
  referralsOpen = true, redeemDays = false, noticeBeforeCheckout, direct = false, returnTo = null, paymentId = null, paymentCancelled = false,
  receiptId = null, cancelledId = null, fromCheckout = false }: {
  locale: string; settings: PublicSubscriptionSettings; plans: readonly SubscriptionPlanView[];
  account: { id: string; draftScope?: string }; initialView: CheckoutView; topUp?: boolean;
  salesOpen?: boolean; ordinarySalesOpen?: boolean; referralsOpen?: boolean; redeemDays?: boolean; noticeBeforeCheckout?: ReactNode; direct?: boolean;
  returnTo?: string | null; paymentId?: string | null; paymentCancelled?: boolean;
  receiptId?: string | null; cancelledId?: string | null; fromCheckout?: boolean;
}) {
  const router = useRouter(), m = createMessages(locale), [view, setView] = useState(initialView ?? emptyView);
  const lastRead = useRef(initialView ?? emptyView);
  const journeyRequests = view.requests.filter(request => (request.purpose === "topup") === topUp);
  const topUpPending = topUp && journeyRequests.some(request => (checkoutOpenStatuses as readonly string[]).includes(request.status));
  const manualReady = ordinarySalesOpen && (checkoutMethodAvailable("mtn", view, settings) || checkoutMethodAvailable("airtel", view, settings));
  const canRedeem = referralsOpen && !topUp && view.availableReferralDays > 0;
  const redemption = { purpose: "referral", usePackage: false, method: "referral", useWallet: false, walletUgx: "0",
    useReferral: true, referralDays: String(Math.min(365, view.availableReferralDays)) } satisfies Partial<CheckoutDraft>;
  const topUpLimits = { min: m.number(walletRules.topUpMinUgx), max: m.number(walletRules.topUpMaxUgx) };
  const initial = (): CheckoutDraft => ({ requestKey: "", step: 0, purpose: topUp ? "topup" : "plan", planId: plans[0]?.id ?? "",
    method: "", usePackage: true, useWallet: false, useReferral: false, walletUgx: "0", referralDays: "0", topUpUgx: "", transactionId: "", amountUgx: "",
    payerPhone: "", text: "", screenshotText: "", fieldSources: {}, accepted: false, attachingId: null,
    ...(redeemDays && canRedeem && { ...redemption, step: 1 }) });
  const [draft, setDraft] = useState(initial), [image, setImage] = useState<Blob | null>(null), [loaded, setLoaded] = useState(false);
  const canStartDraft = salesOpen || canRedeem && draft.purpose === "referral";
  const [pricedSelection, setPricedSelection] = useState<DisplayedQuote | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [finishedQuote, setFinishedQuote] = useState<string>();
  const [clipboardHint, setClipboardHint] = useState("");
  const [attemptedEvidence, setAttemptedEvidence] = useState(false);
  const [notice, setNotice] = useState<{ title: string; message: string; confirm?: () => void; confirmLabel?: string; cancelLabel?: string } | null>(null);
  const [readingActive, setReadingActive] = useState(false);
  const [warningsAccepted, setWarningsAccepted] = useState("");
  const [showNew, setShowNew] = useState(false), [submittedId, setSubmittedId] = useState<string | null>(null);
  const readId = showNew ? null : submittedId ?? receiptId ?? cancelledId ?? paymentId;
  const submitting = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const [quoteEpoch, setQuoteEpoch] = useState(0), lastQuote = useRef<DisplayedQuote | null>(null);
  const payQuote = useRef<DisplayedQuote | null>(null);
  const backgroundRefresh = useRef<ReturnType<typeof createCheckoutRefresh> | null>(null);
  const foregroundRefreshes = useRef(0);
  const evidenceId = useId(), messageInput = useRef<HTMLTextAreaElement>(null);
  const pasteGeneration = useRef(0);
  const invalidatePaste = useCallback(() => { pasteGeneration.current++; }, []);
  useEffect(() => {
    invalidatePaste();
    return invalidatePaste;
  }, [draft.requestKey, draft.step, invalidatePaste]);
  const scope = account.draftScope ?? account.id, kind = topUp ? "topup" : redeemDays ? "referral" : "plan";
  const page = useRef("");
  const selectedPlan = plans.find(plan => plan.id === draft.planId);
  const selectedPlanPrice = selectedPlan?.priceUgx ?? 0;
  const shulekeeper = view.shulekeeperAvailable === true;
  const registeredAvailable = !topUp && salesOpen && (shulekeeper || view.flutterwaveAvailable === true);
  const { step } = draft;
  const manualStep = step === checkoutProviderStep;
  const registeredStep = step === checkoutRegisteredStep;
  const registered = registeredStep && draft.method === "flw" && registeredAvailable;
  const wizardStep = manualStep || registeredStep ? 1 : step;
  const networkAvailable = (method: string) => method === "flw" ? registeredAvailable
    : (ordinarySalesOpen || method === "referral") && checkoutMethodAvailable(method, view, settings);
  const normalizeDraft = useCallback((value: CheckoutDraft, balances = view) => {
    if (value.attachingId) return value;
    const funding = ordinarySalesOpen ? balances : { ...balances, availableWalletUgx: 0 };
    const providers = ordinarySalesOpen ? settings : { ...settings, mtnEnabled: false, airtelEnabled: false };
    // Package and earned-day redemption are separate choices before evidence entry.
    const purchase = value.step === 0 && !topUp && !value.attachingId ? chooseCheckoutPackage(value, true, funding, plans) : value;
    const separated = !isCheckoutEvidenceStep(purchase.step) && purchase.purpose === "plan" && (purchase.useReferral || Number(purchase.referralDays) > 0)
      ? { ...purchase, useReferral: false, referralDays: "0", accepted: false } : purchase;
    const picker = separated.step === 1 && separated.purpose === "plan" && manualReady && separated.useWallet
      ? chooseCheckoutMethod({ ...separated, method: separated.method === "wallet" ? separated.mobileMethod ?? "" : separated.method }, "wallet", false, funding, plans)
      : separated;
    const registeredReady = !topUp && salesOpen && (balances.shulekeeperAvailable === true || balances.flutterwaveAvailable === true);
    return shareUnchanged<CheckoutDraft>(value, withCheckoutProvider(capCheckoutFunding(picker, funding, plans), providers, balances.lastMethod, registeredReady));
  }, [manualReady, ordinarySalesOpen, plans, salesOpen, settings, topUp, view]);
  function validStep(target: CheckoutDraft["step"], value: CheckoutDraft, screenshot: Blob | null) {
    const attaching = !!value.attachingId && journeyRequests.some(r => r.id === value.attachingId &&
      (checkoutOpenStatuses as readonly string[]).includes(r.status));
    if (value.attachingId && !attaching) return 0;
    const providerUnavailable = target === checkoutProviderStep && (topUp || value.purpose !== "plan" || !manualReady || attaching)
      || target === checkoutRegisteredStep && (value.purpose !== "plan" || value.method !== "flw" || !registeredAvailable || attaching);
    return restoredCheckoutStep(providerUnavailable || value.method === "flw" && isCheckoutEvidenceStep(target) ? 1 : target, {
      validPackage: attaching || (topUp ? validTopUp(Number(value.topUpUgx))
        : value.purpose !== "plan" || plans.some(plan => plan.id === value.planId)),
      methodAvailable: attaching || !!value.method && networkAvailable(value.method),
      external: attaching || value.method === "mtn" || value.method === "airtel",
      evidencePresent: !!screenshot || !!value.text.trim(),
    });
  }
  const restore = useEffectEvent(() => {
    page.current = workflowPage(window.location.href);
    const start = { ...initial(), requestKey: randomId() };
    const receipt = receiptId ? journeyRequests.find(request => request.id === receiptId && canAttachCheckoutProof(request)) : null;
    const stored = topUpPending || cancelledId || receiptId ? null : loadCheckoutDraft(scope, kind, start);
    let restored = start;
    let restoredImage: Blob | null = null;
    if (receipt) {
      restored = { ...start, step: 2, purpose: receipt.purpose === "topup" ? "topup" : "plan", planId: receipt.planId ?? "",
        method: receipt.method === "airtel" ? "airtel" : "mtn", attachingId: receipt.id };
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (stored) {
      const previous = capCheckoutFunding({ ...stored.draft, accepted: false }, view, plans);
      const resumed = workflowStep(window.history.state, previous.requestKey, page.current);
      const freshEntry = !redeemDays && (direct || !topUp && previous.attempted) && !new URL(window.location.href).searchParams.has("checkoutStep");
      const target = resumed ?? (freshEntry ? 0 : previous.step);
      const step = validStep(target, previous, stored.image);
      if (step !== 0 || !previous.attachingId && (previous.purpose !== "plan" || plans.some(plan => plan.id === previous.planId))) {
        restored = { ...previous, step, ...(previous.method && !networkAvailable(previous.method) && !previous.attachingId ? { method: "" as const } : {}) };
        restoredImage = stored.image;
      }
    }
    writeWorkflowStep(restored.requestKey, restored.step, "replace");
    invalidatePaste(); setImage(restoredImage); setAttemptedEvidence(false); setClipboardHint(""); setWarningsAccepted("");
    setDraft(normalizeDraft(restored));
    setLoaded(true);
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => restore());
    return () => { cancelAnimationFrame(frame); page.current = ""; };
  }, [scope, kind, receiptId, cancelledId]);
  useEffect(() => {
    if (loaded && !receiptId && (salesOpen || draft.purpose === "referral")) saveCheckoutDraft(scope, kind, { draft, image });
  }, [scope, kind, loaded, draft, image, salesOpen, receiptId]);
  const restoreEntry = useEffectEvent((event: PopStateEvent) => {
    if (!loaded || page.current !== workflowPage(window.location.href)) return;
    const entryStep = workflowStep(event.state, draft.requestKey, page.current);
    const target = entryStep ?? 0;
    const step = validStep(target, draft, image);
    if (step === 0 && draft.attachingId) { router.replace(accountPaymentHref(locale, draft.attachingId, returnTo, direct, fromCheckout)); }
    else {
      if (target !== step || entryStep === null) writeWorkflowStep(draft.requestKey, step, "replace");
      setDraft(current => normalizeDraft({ ...current, step, accepted: false }));
    }
    setNotice(null); setError("");
  });
  useEffect(() => {
    const onPop = (event: PopStateEvent) => restoreEntry(event);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const acceptView = useCallback((next: CheckoutView, background: boolean, navigateOnApproval = true) => {
    const approved = hasNewCheckoutApproval(lastRead.current, next, topUp);
    const currentId = submittedId ?? readId;
    const currentApproved = !!currentId && next.requests.some(request => request.id === currentId && request.status === "approved")
      && !lastRead.current.requests.some(request => request.id === currentId && request.status === "approved");
    lastRead.current = next;
    setView(current => shareUnchanged(current, next)); setDraft(current => normalizeDraft(current, next));
    if (background || approved) void refreshMemberSession();
    if (approved && navigateOnApproval && (topUp || currentApproved)) router.refresh();
  }, [normalizeDraft, readId, router, submittedId, topUp]);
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
    const timer = setInterval(update, 20_000); window.addEventListener("focus", update); window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      polling.stop(); if (backgroundRefresh.current === polling) backgroundRefresh.current = null;
      clearInterval(timer); window.removeEventListener("focus", update); window.removeEventListener("online", update); document.removeEventListener("visibilitychange", update);
    };
  }, [acceptView, readId, router]);
  const update = (values: Partial<CheckoutDraft>) => { setDraft(d => normalizeDraft({ ...d, ...values, accepted: values.accepted ?? false })); setError(""); };
  function goTo(step: CheckoutDraft["step"], mode: "push" | "replace" = "push", values?: Partial<Omit<CheckoutDraft, "step">>) {
    if (page.current !== workflowPage(window.location.href)) return;
    writeWorkflowStep(draft.requestKey, step, mode);
    update({ ...values, step });
  }
  function goBack(step: CheckoutDraft["step"]) {
    if (!backToWorkflowStep(draft.requestKey, step)) goTo(step, "replace");
  }
  function leaveStatus() {
    const url = new URL(window.location.href);
    const previous = url.search;
    for (const parameter of ["cancelled", "payment", "paymentStatus"]) url.searchParams.delete(parameter);
    if (previous !== url.search) writeContextHistory({}, url.pathname + url.search + url.hash, "replace");
  }
  function beginPay(planId = draft.planId) {
    leaveStatus();
    if (!draft.attempted) { goTo(1, "push", { planId }); return; }
    const start = resetCheckout(planId);
    writeWorkflowStep(start.requestKey, 1, "push");
    setDraft({ ...start, step: 1 });
  }
  function resetCheckout(planId = plans[0]?.id ?? "") {
    const start = normalizeDraft({ ...initial(), planId, requestKey: randomId() });
    if (page.current === workflowPage(window.location.href)) writeWorkflowStep(start.requestKey, start.step, "replace");
    if (!receiptId) saveCheckoutDraft(scope, kind, { draft: start, image: null });
    lastQuote.current = null;
    setDraft(start); setImage(null); setPricedSelection(null); setFinishedQuote(undefined);
    invalidatePaste(); setAttemptedEvidence(false); setClipboardHint(""); setWarningsAccepted("");
    return start;
  }
  function chooseRedemption() {
    if (page.current !== workflowPage(window.location.href)) return;
    const start = normalizeDraft({ ...initial(), ...redemption, requestKey: randomId(), step: 1 });
    writeWorkflowStep(start.requestKey, 1, "push");
    lastQuote.current = null;
    setShowNew(true); setDraft(start); setImage(null); setPricedSelection(null); setError("");
  }
  const chooseMethod = (method: CheckoutSelection["method"], selected: boolean) => {
    setDraft(current => normalizeDraft(chooseCheckoutMethod(current, method, selected, view, plans))); setError("");
  };
  function selectMobileMoney(method: "registered" | "manual") {
    const provider = method === "registered" ? "flw" : withCheckoutProvider(draft, settings, view.lastMethod).mobileMethod;
    if (!provider) return;
    const selected = chooseCheckoutMethod(draft, provider, true, view, plans);
    if (manualStep || registeredStep) goTo(method === "registered" ? checkoutRegisteredStep : checkoutProviderStep, "replace", selected);
    else update(selected);
  }
  const selection = (): CheckoutSelection => ({ purpose: draft.purpose, planId: draft.purpose === "plan" ? draft.planId : null,
    method: draft.method as CheckoutSelection["method"], walletUgx: Number(draft.walletUgx), referralDays: Number(draft.referralDays), topUpUgx: Number(draft.topUpUgx) });
  const selectionKey = JSON.stringify(selection());
  const quote = pricedSelection?.selectionKey === selectionKey ? pricedSelection.quote : null;
  const quoteIdentity = JSON.stringify([quoteEpoch, selectionKey, selectedPlan?.priceUgx, selectedPlan?.durationDays]);
  const reviewQuoteKey = loaded && canStartDraft && (isCheckoutEvidenceStep(draft.step) || registered) && !draft.attachingId
    ? quoteIdentity : null;
  const quotePending = !!reviewQuoteKey && finishedQuote !== reviewQuoteKey;
  useMobileScreenRefresh({ refresh: () => refresh(false), blocked: () => !loaded || busy || readingActive || quotePending ||
    submitting.current || foregroundRefreshes.current > 0 });
  const hostedQuote = registered ? quote : null;
  useEffect(() => {
    const retry = () => setQuoteEpoch(epoch => epoch + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (!reviewQuoteKey || finishedQuote === reviewQuoteKey) return;
    const request = new AbortController();
    void send<CheckoutQuote>({ action: "quote", selection: JSON.parse(selectionKey) }, null, request.signal).then(value => { if (!request.signal.aborted) {
      if (lastQuote.current?.selectionKey === selectionKey && lastQuote.current.quote.quoteKey !== value.quoteKey) {
        setDraft(d => ({ ...d, accepted: false })); setError("Funding changed. Check the updated summary and confirm again.");
      }
      lastQuote.current = { selectionKey, quote: value }; setPricedSelection(lastQuote.current);
    } })
      .catch(e => { if (!request.signal.aborted) { setPricedSelection(null); setError(e.message); } })
      .finally(() => { if (!request.signal.aborted) setFinishedQuote(reviewQuoteKey); });
    return () => request.abort();
  }, [finishedQuote, reviewQuoteKey, selectionKey]);
  useEffect(() => { if (loaded) heading.current?.focus({ preventScroll: true }); }, [loaded, draft.step, draft.purpose]);
  async function next() {
    setError("");
    if (draft.step === 0) {
      if (topUp && !validTopUp(Number(draft.topUpUgx))) {
        setError(m.text("credit.amountInvalid", topUpLimits)); return;
      }
      if (!topUp && !plans.some(plan => plan.id === draft.planId)) {
        setError("Choose an available package to continue."); return;
      }
      beginPay(); return;
    }
    if (!draft.method) { setError(draft.useWallet ? `Choose MTN or Airtel to pay the remaining ${formatUgx(selectedPlanPrice - Number(draft.walletUgx))}.` : "Choose a payment method."); return; }
    if ((draft.step === 1 || registeredStep) && !topUp && draft.purpose === "plan" && draft.method !== "wallet") {
      if (!networkAvailable(draft.method)) { setError("Choose an available payment method."); return; }
      goTo(draft.method === "flw" ? checkoutRegisteredStep : checkoutProviderStep, registeredStep ? "replace" : "push");
      return;
    }
    if (draft.purpose === "referral" && Number(draft.referralDays) < 1) { setError("Choose at least one available earned day."); return; }
    setBusy(true);
    try {
      const value = await send<CheckoutQuote>({ action: "quote", selection: selection() });
      if (workflowStep(window.history.state, draft.requestKey, page.current) !== draft.step) return;
      const shown = payQuote.current?.selectionKey === selectionKey ? payQuote.current.quote : null;
      if (value.recipient && (!shown || shown.recipient !== value.recipient || shown.recipientName !== value.recipientName
        || shown.amountToSend !== value.amountToSend || shown.priceUgx !== value.priceUgx || shown.durationDays !== value.durationDays)) {
        setQuoteEpoch(epoch => epoch + 1);
        setError(shown ? "Transfer details changed. Review the updated details. If you already paid, contact support before sending money again."
          : "Review the confirmed transfer details before continuing.");
        return;
      }
      const previous = lastQuote.current?.quote;
      const newProof = previous && (previous.planId !== value.planId || previous.purpose !== value.purpose || previous.method !== value.method
        || previous.recipient !== value.recipient);
      lastQuote.current = { selectionKey, quote: value };
      setPricedSelection(lastQuote.current); setFinishedQuote(quoteIdentity);
      if (newProof) {
        invalidatePaste(); setImage(null); setAttemptedEvidence(false); setClipboardHint(""); setWarningsAccepted("");
      }
      goTo(value.amountToSend > 0 ? 2 : 3, "push", newProof ? {
        transactionId: "", amountUgx: "", payerPhone: "", text: "", screenshotText: "", screenshot: null, fieldSources: {},
      } : undefined);
    }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const attaching = journeyRequests.find(r => r.id === draft.attachingId);
  const external = !!attaching || ["mtn", "airtel"].includes(draft.method);
  const receiptProvider = (attaching?.method ?? draft.method) === "airtel" ? "airtel" : "mtn";
  const screenshotReady = !!image && draft.screenshot?.version === 1;
  const receivingNumber = attaching?.receivingNumber ?? (quote?.method === receiptProvider ? quote.recipient : null);
  const mtnReceiver = receiptProvider === "mtn" && receivingNumber ? receivingNumber : settings.mtnNumber;
  const airtelReceiver = receiptProvider === "airtel" && receivingNumber ? receivingNumber : settings.airtelNumber;
  const screenshotText = image ? draft.screenshotText : "";
  const ocr = image ? draft.screenshot?.ocr : undefined;
  const uncertainFields = useMemo(() => ocr ? screenshotOcrUncertainFields(screenshotText, ocr) : [], [screenshotText, ocr]);
  const screenshotOcr = useMemo(() => ocr ? JSON.stringify(ocr) : undefined, [ocr]);
  const hasImage = !!image;
  const warnings = external && (hasImage || draft.text.trim()) ? checkoutEvidenceWarnings({ text: draft.text, screenshotText, screenshotOcr, hasImage,
    transactionId: draft.transactionId, amountUgx: draft.amountUgx }, receiptProvider, { mtn: mtnReceiver, airtel: airtelReceiver }) : [];
  const warningKey = warnings.length ? JSON.stringify([draft.requestKey, receiptProvider, mtnReceiver, airtelReceiver, draft.text, screenshotText, screenshotOcr,
    draft.screenshot?.imageSha256, draft.transactionId, draft.amountUgx, draft.payerPhone]) : "";
  const warningsConfirmed = !warnings.length || warningsAccepted === warningKey;
  const messageReading = useMemo(() => readCheckoutEvidence(draft.text), [draft.text]);
  const screenshotReading = useMemo(() => readCheckoutEvidence(screenshotText, ocr?.confidence ?? null), [screenshotText, ocr]);
  const unrelated = messageReading.kind === "unrelated" || screenshotReading.kind === "unrelated";
  const issues = checkoutEntryIssues({ ...draft, hasImage, screenshotReady, unrelated });
  const firstIssue = Object.entries(issues).find(([, message]) => message)?.[0];
  const proofError = attemptedEvidence || unrelated ? issues.proof : "";
  const proofHint = !proofError && (hasImage && screenshotReading.kind === "unclear" || draft.text.trim() && messageReading.kind === "unclear")
    ? "Check your message or screenshot." : "";
  function fieldIssue(field: "transactionId" | "amountUgx") {
    if (attemptedEvidence && issues[field]) return issues[field];
    const sourceConflict = warnings.some(warning => warning.id === (field === "transactionId" ? "sources.id" : "sources.amount"));
    if (sourceConflict || draft.fieldSources[field] === "image" && uncertainFields.includes(field))
      return field === "transactionId" ? "Check transaction ID." : "Check amount paid.";
    return "";
  }
  const effectiveQuote = attaching ? { ...attaching, purpose: attaching.purpose as CheckoutQuote["purpose"] } : quote;
  const amountDifference = effectiveQuote && reportedPaymentBalance(effectiveQuote.amountToSend, attaching?.verifiedUgx ?? 0, draft.amountUgx);
  const amountNotice = !amountDifference ? "" : amountDifference > 0
    ? `Wallet credit on approval: ${formatUgx(amountDifference)}` : `${formatUgx(-amountDifference)} remaining`;
  const warningMessages = new Set(warnings.map(({ id }) => /(?:\.id|reported-id|ocr-transactionId)$/u.test(id) ? "Check transaction ID."
    : /(?:\.amount|reported-amount|ocr-amountUgx)$/u.test(id) ? "Check amount paid."
    : /(?:\.method|\.provider|\.recipient)$/u.test(id) ? "Check the receiving number and network." : "Check your message or screenshot."));

  function focusEvidenceIssue(issue: string) {
    setAttemptedEvidence(true);
    requestAnimationFrame(() => document.getElementById(`${evidenceId}-${issue}`)?.focus());
  }
  function review(event: FormEvent) {
    event.preventDefault();
    if (busy || readingActive) return;
    if (external && firstIssue) { focusEvidenceIssue(firstIssue); return; }
    goTo(3);
  }
  async function confirmQuote() {
    const current = await send<CheckoutQuote>({ action: "quote", selection: selection() });
    if (!quote || current.quoteKey !== quote.quoteKey) {
      lastQuote.current = { selectionKey, quote: current };
      setPricedSelection(lastQuote.current);
      update({ accepted: false });
      throw new Error("Funding changed. Check the updated summary and confirm again.");
    }
    return current;
  }

  function rememberSubmission() {
    if (topUp || draft.attachingId || draft.attempted) return;
    saveCheckoutDraft(scope, kind, { draft: { ...draft, attempted: true }, image });
    setDraft(current => current.requestKey === draft.requestKey ? { ...current, attempted: true } : current);
  }

  async function payWithRegisteredNumber(network?: FlutterwaveNetwork) {
    if (submitting.current || !hostedQuote || quotePending || !draft.accepted || (!shulekeeper && !network)) return;
    submitting.current = true; setBusy(true); setError("");
    try {
      const current = await confirmQuote();
      rememberSubmission();
      const result = await send<{ checkoutUrl?: string; request: CheckoutRequest }>({
        action: shulekeeper ? "start-shulekeeper" : "start-flutterwave", selection: selection(), requestKey: draft.requestKey,
        quoteKey: current.quoteKey, confirmed: true,
        ...(shulekeeper ? {} : { network, return: subscriptionReturnPath(returnTo) ?? matchesHref(locale) }),
      });
      const link = result.checkoutUrl;
      if (!shulekeeper && (typeof link !== "string" || !validFlutterwaveCheckoutUrl(link))) throw new Error(m.text("checkout.flutterwave.unavailable"));
      setView(previous => ({ ...previous, requests: [result.request, ...previous.requests.filter(request => request.id !== result.request.id)] }));
      setSubmittedId(result.request.id); setShowNew(false); resetCheckout();
      void refreshMemberSession();
      void refreshNotificationUnread({ afterMutation: true });
      if (!shulekeeper && link) window.location.assign(link);
      if (shulekeeper) {
        const url = new URL(window.location.href);
        url.searchParams.set("payment", result.request.id);
        writeContextHistory({}, url.pathname + url.search + url.hash, "replace");
        if (result.request.status === "approved") router.refresh();
      }
    } catch (e) { setError((e as Error).message); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function submit(event?: FormEvent, reuseAccepted = false) {
    event?.preventDefault(); if (submitting.current || readingActive) return;
    if (draft.step !== 3) return;
    if (external && firstIssue) { goTo(2, "replace"); focusEvidenceIssue(firstIssue); return; }
    if (!draft.accepted || !warningsConfirmed) { setError("Review the details and confirm before submitting."); return; }
    submitting.current = true; setBusy(true); setError("");
    try {
      let replay = false;
      if (external) {
        const imageSha256 = image ? await screenshotDigest(image) : null;
        if (image && imageSha256 !== draft.screenshot?.imageSha256) throw new Error("This screenshot has changed. Recheck it before submitting.");
        const check = await send<CheckoutEvidenceCheck>({ action: "check-evidence", evidence: { provider: receiptProvider, transactionId: draft.transactionId,
          submissionId: attaching?.id ?? null, requestKey: attaching ? null : draft.requestKey, imageSha256 } });
        replay = check.reuse === "current";
        if (check.reuse === "own") throw new Error(`This transaction is already linked to your request ${check.reference ?? ""}. Use the existing request; it cannot be credited twice.`);
        if (!reuseAccepted && (check.reuse === "reported" || check.imageRepeated)) {
          setNotice({ title: "Payment already reported", message: "This payment or screenshot has already been reported and cannot be credited twice. Review the details, or submit an ownership claim if this is your payment. The admin will check it before any allocation.",
            cancelLabel: "Review details", confirmLabel: "Submit for review", confirm: () => { void submit(undefined, true); } }); return;
        }
      }
      const evidenceDate = paymentEvidenceDate(draft.text) ?? paymentEvidenceDate(screenshotText);
      const proof = external ? { transactionId: draft.transactionId, amountUgx: Number(draft.amountUgx), payerPhone: draft.payerPhone,
        warningsAccepted: warningsConfirmed, paidAt: evidenceDate ?? new Date().toISOString(), original: { text: draft.text.trim(),
          extracted: { messageSource: "message", paymentDateSource: evidenceDate ? "evidence" : "submission",
            ...(image ? { screenshotText, ...(screenshotOcr ? { screenshotOcr } : {}) } : {}) } } } : undefined;
      const quoteKey = attaching || replay ? quote?.quoteKey ?? "" : (await confirmQuote()).quoteKey;
      rememberSubmission();
      const saved = await send<CheckoutRequest>(attaching ? { action: "attach", id: attaching.id, proof }
        : { action: "confirm", selection: selection(), requestKey: draft.requestKey, quoteKey, confirmed: true, ...(proof ? { proof } : {}) }, external ? image : null);
      setView(current => ({ ...current, requests: [saved, ...current.requests.filter(request => request.id !== saved.id)] }));
      setSubmittedId(saved.id); setShowNew(false); resetCheckout();
      void refreshMemberSession();
      void refreshNotificationUnread({ afterMutation: true });
      if (attaching) {
        router.replace(accountPaymentHref(locale, saved.id, returnTo, direct, fromCheckout));
      } else {
        if (saved.status === "approved") router.refresh();
        void refresh().catch(() => {});
      }
    } catch (e) { setError((e as Error).message); }
    finally { submitting.current = false; setBusy(false); }
  }
  function updateProof(values: Partial<Pick<CheckoutDraft, "text" | "screenshotText" | "screenshot">>) {
    setDraft(current => {
      const next = { ...current, ...values, accepted: false };
      return normalizeDraft({ ...next, ...updateEvidenceFields(current, next.text, next.screenshotText, next.screenshot?.ocr?.confidence ?? null) });
    });
    setWarningsAccepted(""); setError("");
  }
  function changeMessage(text: string) {
    invalidatePaste(); setClipboardHint(""); updateProof({ text });
  }
  function editEvidence(field: "transactionId" | "amountUgx", value: string) {
    update({ [field]: value, fieldSources: { ...draft.fieldSources, [field]: "manual" } });
  }
  function removeScreenshot() {
    setImage(null); updateProof({ screenshot: null, screenshotText: "" });
  }
  function acceptScreenshot(screenshot: Blob, metadata: ScreenshotMetadata, text: string) {
    setImage(screenshot); updateProof({ screenshot: metadata, screenshotText: text });
  }
  async function pasteMessage() {
    const generation = ++pasteGeneration.current;
    setClipboardHint("");
    try {
      const text = await navigator.clipboard?.readText?.();
      if (generation !== pasteGeneration.current) return;
      if (text?.trim() && text.length <= 12_000) { changeMessage(text); return; }
    } catch { /* Native paste remains available if clipboard access is restricted. */ }
    if (generation === pasteGeneration.current) {
      messageInput.current?.focus();
      setClipboardHint("Paste into the message field.");
    }
  }
  function clearMessage() {
    changeMessage("");
    requestAnimationFrame(() => messageInput.current?.focus());
  }
  const focusedRequest = paymentId ? journeyRequests.find(request => request.method === "flw" && request.id === paymentId) : undefined;
  const submitted = submittedId ? journeyRequests.find(request => request.id === submittedId) : undefined;
  const receiptRequest = receiptId ? journeyRequests.find(request => request.id === receiptId) : undefined;
  const attachable = !!attaching && canAttachCheckoutProof(attaching);
  const currentStatus = showNew ? undefined : submitted ?? focusedRequest ?? (receiptId && !attachable ? receiptRequest : undefined);
  const showForm = loaded && !currentStatus && (attachable || !receiptId && canStartDraft);
  const packageStep = !topUp && draft.step === 0;
  const payStep = !topUp && wizardStep === 1;
  const registeredProgress = registeredAvailable && draft.purpose === "plan" && !draft.useWallet && (packageStep || payStep && draft.method === "flw");
  const manualBackStep = !topUp && draft.purpose === "plan" && external ? checkoutProviderStep : 1;
  const wizardTitle = topUp && wizardStep < 2 ? m.text("credit.topUp")
    : ["Choose your package", draft.purpose === "referral" ? "Redeem earned days" : "Pay for your package", "Payment Details", "Review payment"][wizardStep]!;
  const packageSummary = hostedQuote ? { name: hostedQuote.planName, priceUgx: hostedQuote.priceUgx, durationDays: hostedQuote.durationDays } : selectedPlan;
  const summary = effectiveQuote && <FundingBreakdown quote={effectiveQuote} {...(external
    ? { reportedUgx: Number(draft.amountUgx), verifiedUgx: attaching?.verifiedUgx ?? 0, amountNotice } : {})} />;
  const canStartAnother = !receiptId && salesOpen && !topUpPending;
  const chooseAnother = () => {
    if (redeemDays) { router.push(memberNextPath("subscribe", returnTo)); return; }
    leaveStatus(); setShowNew(true); setSubmittedId(null); resetCheckout();
  };
  const recent = journeyRequests[0];
  const existing = !showNew && !currentStatus && (!showForm || topUp && draft.step === 0) ? (
    journeyRequests.find(request => request.id === cancelledId && request.status === "cancelled") ??
    journeyRequests.find(request => request.status === "provider-pending" || (checkoutOpenStatuses as readonly string[]).includes(request.status)) ??
    (recent && ["cancelled", "rejected", "superseded"].includes(recent.status) ? recent : undefined)
  ) : undefined;
  const requestHref = (request: CheckoutRequest) => accountPaymentHref(locale, request.id, returnTo, direct, !receiptId || fromCheckout);
  const helpRequest = currentStatus ?? attaching ?? existing;
  const supportPlan = helpRequest?.planName ?? selectedPlan?.name;
  const supportAmount = effectiveQuote ? Number(draft.amountUgx) || effectiveQuote.amountToSend
    : helpRequest ? helpRequest.reportedUgx || helpRequest.remainingUgx || helpRequest.amountToSend
      : payStep ? topUp ? Number(draft.topUpUgx) : Math.max(0, selectedPlanPrice - Number(draft.walletUgx)) : undefined;
  const support = <CheckoutSupport settings={settings} whatsappOnly={!topUp} contactHref={topUp ? undefined : informationHref("contact", locale)} context={{
    stage: currentStatus || existing ? "status" : (["package", "pay", "details", "review"] as const)[wizardStep]!,
    purpose: helpRequest?.purpose ?? draft.purpose,
    ...(supportPlan ? { planName: supportPlan } : {}),
    ...(supportAmount ? { amountUgx: supportAmount } : {}),
    ...(helpRequest ? { reference: helpRequest.reference, status: awaitingCheckoutProof(helpRequest) ? "awaiting-proof" : helpRequest.status } : {}),
  }} />;
  const existingNotice = existing && <CheckoutRequestNotice request={existing} href={requestHref(existing)} busy={busy}
    onNew={canStartAnother ? chooseAnother : undefined} />;
  const inlineError = error && draft.step !== 3 && <CheckoutEvidenceMessage $error role="alert">{error}</CheckoutEvidenceMessage>;
  return <>
    <AppLoading active={!loaded || busy || readingActive || quotePending} />
    {notice && <CheckoutDialog id={evidenceId + "-notice"} title={notice.title} open
      closeLabel="Close message" onCancel={() => setNotice(null)}
      footer={<>{notice.confirm ? <>
        <CriteriaDialogButton variant="secondary" onClick={() => setNotice(null)}>{notice.cancelLabel ?? "Review details"}</CriteriaDialogButton>
        <CriteriaDialogButton onClick={() => { const action = notice.confirm!; setNotice(null); action(); }}>{notice.confirmLabel ?? "Submit"}</CriteriaDialogButton>
      </> : <CriteriaDialogButton onClick={() => setNotice(null)}>OK</CriteriaDialogButton>}</>}>
      <p>{notice.message}</p>
    </CheckoutDialog>}
    {loaded && currentStatus && (currentStatus.method === "flw" ?
      <FlutterwavePaymentStatus locale={locale} request={currentStatus} settings={settings} first busy={busy}
        whatsappOnly
        checkoutClosed={paymentCancelled && currentStatus.id === paymentId}
        manageHref={requestHref(currentStatus)} onChoose={canStartAnother ? chooseAnother : undefined}
        onCheck={async () => {
          if (busy) return;
          setBusy(true); setError("");
          try { await send({ action: currentStatus.checkoutProvider === "shulekeeper" ? "check-shulekeeper" : "check-flutterwave", id: currentStatus.id }); await refresh(); }
          catch (e) { setError((e as Error).message); } finally { setBusy(false); }
        }} error={error} /> :
      <CheckoutPanel id="report">
        <CheckoutRequestNotice request={currentStatus} current href={requestHref(currentStatus)} busy={busy} onNew={canStartAnother ? chooseAnother : undefined} />
        {inlineError}{support}
      </CheckoutPanel>)}
    {loaded && !showForm && !currentStatus && <CheckoutPanel>
      {noticeBeforeCheckout}
      {existingNotice}
      {!salesOpen && canRedeem && !topUpPending && <CheckoutActions>
        <Button variant="secondary" onClick={chooseRedemption}>Redeem earned days</Button>
      </CheckoutActions>}
      {inlineError}{support}
    </CheckoutPanel>}
    {showForm && <PaymentWizard locale={locale} step={wizardStep} totalSteps={registeredProgress ? 2 : 4} inlineLabels labels={[topUp ? m.text("wallet.topUpStep") : "Package", "Pay", "Payment Details", "Review"]}
      variant={packageStep ? "package" : payStep ? "pay" : draft.step === 2 ? "details" : "default"}
      hideTitle={draft.step !== 0 && !(payStep && draft.purpose === "referral")} title={wizardTitle} headingRef={heading}>
      {draft.step === 0 && <>
        {topUp ? <><AmountInput label={m.text("credit.amount")} hint={m.text("credit.amountHint", topUpLimits)} value={draft.topUpUgx}
          disabled={busy || topUpPending && !showNew} onValueChange={topUpUgx => update({ topUpUgx })} />
          <WizardActions><Button disabled={busy || topUpPending && !showNew} onClick={next}>Next</Button></WizardActions></>
          : <PackageSelection plans={plans} selectedPlanId={draft.planId} disabled={busy}
            onSelect={planId => direct ? beginPay(planId) : update({ planId })}
            {...(!direct && { onContinue: () => void next() })} />}
      </>}
      {(draft.step === 1 || manualStep || registeredStep) && (topUp ? <>
        <CheckoutChoices><VisuallyHidden as="legend">Payment method</VisuallyHidden>{(["mtn", "airtel"] as const).map(method =>
          <label key={method}><input type="radio" name="checkout-method" checked={draft.method === method} disabled={busy || !networkAvailable(method)}
            onChange={() => chooseMethod(method, true)} /><CheckoutProviderMark><MobileMoneyLogo network={method} /></CheckoutProviderMark>
            <span data-method-text>{methodNames[method]}{manualPaymentProvider(settings, method).reason && <small>{manualPaymentProvider(settings, method).reason}</small>}</span></label>)}</CheckoutChoices>
        <PaymentDestination selection={selection()} settings={settings} plans={plans} quoteEpoch={quoteEpoch} displayed={payQuote} />
        <CheckoutStepActions disabled={busy} onBack={() => goBack(0)} onNext={() => void next()} />
      </> : draft.purpose === "referral" ? <EarnedDaysRedemption data-earned-days-redemption>
        <p>{view.availableReferralDays} earned days available. Redeem them for access without a Mobile Money payment.</p>
        <CheckoutFundingInput label="Earned days to redeem" maxLabel="Use max earned days" disabled={busy || view.availableReferralDays === 0}
          maximum={Math.min(365, view.availableReferralDays)} value={draft.referralDays} onValueChange={referralDays => update({ referralDays, useReferral: true })} />
        <PaymentDestination selection={selection()} settings={settings} plans={plans} quoteEpoch={quoteEpoch} displayed={payQuote} />
        <CheckoutStepActions label="Review redemption" disabled={busy} advanceDisabled={Number(draft.referralDays) < 1} onNext={() => void next()} onBack={() => {
           if (redeemDays) router.push(accountSectionHref(locale, "referrals", returnTo));
           else if (salesOpen) update({ purpose: "plan", usePackage: true, useReferral: false, referralDays: "0", method: "" });
           else { setShowNew(false); resetCheckout(); }
         }} />
      </EarnedDaysRedemption> : <CheckoutPay locale={locale} plan={packageSummary} settings={settings} manualStep={manualStep}
        registeredStep={registeredStep} method={draft.method} useWallet={draft.useWallet}
        walletUgx={Number(draft.walletUgx)} availableWalletUgx={view.availableWalletUgx}
        flutterwaveAvailable={registeredAvailable} showRegisteredUnavailable={!registeredAvailable} ordinarySalesOpen={ordinarySalesOpen}
        lastProvider={view.lastMethod} disabled={busy} onMethodChange={chooseMethod} onChangePackage={() => goBack(0)}
        onChooseRegistered={() => selectMobileMoney("registered")} onChooseManual={() => selectMobileMoney("manual")}
        onBackToPay={() => goBack(1)} onContinue={() => void next()}>
        {registered ? <CheckoutRegisteredPayment locale={locale} accepted={draft.accepted} onBack={() => goBack(1)}
          onAccept={accepted => update({ accepted })} busy={busy} quoteReady={!!hostedQuote} quotePending={quotePending} shulekeeper={shulekeeper}
          onRetry={() => { setError(""); setQuoteEpoch(epoch => epoch + 1); }} onPay={network => void payWithRegisteredNumber(network)} />
          : (manualStep || draft.method === "wallet") && <PaymentDestination availableWalletUgx={view.availableWalletUgx} selection={selection()}
            settings={settings} plans={plans} quoteEpoch={quoteEpoch} displayed={payQuote} />}
      </CheckoutPay>)}
      {draft.step === 2 && <form onSubmit={review} noValidate style={{ display: "grid", gap: "var(--gh-spacing-3)" }}>
        {external && <>
          {attaching && <CheckoutEvidenceMessage>Request {attaching.reference} · {attaching.planName}
            {attaching.remainingUgx > 0 && <> · {formatUgx(attaching.remainingUgx)} remaining</>}
          </CheckoutEvidenceMessage>}
          <CheckoutEvidenceGroup id={`${evidenceId}-proof`} tabIndex={-1} aria-invalid={!!proofError}
            aria-describedby={proofError || proofHint ? `${evidenceId}-proof-message` : undefined}>
            <legend>Proof of payment</legend>
            <CheckoutMessageField label="Transaction message" hint={clipboardHint ? <span role="status">{clipboardHint}</span> : undefined}
              action={<>{draft.text.length > 0 && <Button variant="quiet" aria-label="Clear transaction message" disabled={busy || readingActive} onClick={clearMessage}><CloseIcon />Clear</Button>}
                <Button variant="quiet" disabled={busy || readingActive} onClick={() => void pasteMessage()}><ClipboardIcon />Paste</Button></>}>
              <CheckoutMessage ref={messageInput} id={`${evidenceId}-message`} rows={2} maxLength={12000} disabled={readingActive}
                value={draft.text} onChange={event => changeMessage(event.currentTarget.value)} />
            </CheckoutMessageField>
            <span data-proof-alternative>OR</span>
            <PaymentScreenshot key={draft.requestKey} image={image} metadata={draft.screenshot ?? null} provider={receiptProvider}
              requestKey={attaching ? null : draft.requestKey}
              submissionId={attaching?.id ?? null} disabled={busy} onBusyChange={setReadingActive}
              onAccept={acceptScreenshot} onRemove={removeScreenshot} />
            {(proofError || proofHint) && <CheckoutEvidenceMessage id={`${evidenceId}-proof-message`} $error={!!proofError} role="status">{proofError || proofHint}</CheckoutEvidenceMessage>}
          </CheckoutEvidenceGroup>
          <CheckoutTransactionFields>
            <FloatingField label="Transaction ID" error={fieldIssue("transactionId")}><InputControl id={`${evidenceId}-transactionId`} $invalid={!!fieldIssue("transactionId")} required disabled={readingActive} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false}
              value={draft.transactionId} onChange={e => editEvidence("transactionId", normalizeTransactionId(e.target.value))} /></FloatingField>
            <AmountInput id={`${evidenceId}-amountUgx`} label="Amount paid (UGX)" error={fieldIssue("amountUgx")} hint={amountNotice}
              required disabled={readingActive} value={draft.amountUgx} onValueChange={amountUgx => editEvidence("amountUgx", amountUgx)} />
          </CheckoutTransactionFields>
          <PhoneInput id={`${evidenceId}-payerPhone`} label="Number used to pay" error={attemptedEvidence ? issues.payerPhone : undefined}
            autoComplete="off" validateOnBlur={false} formatValue required disabled={readingActive} value={draft.payerPhone} onValueChange={payerPhone => update({ payerPhone })} />
        </>}
        <CheckoutStepActions disabled={busy || readingActive}
          onBack={() => { if (attaching) router.replace(requestHref(attaching)); else goBack(manualBackStep); }} />
      </form>}
      {draft.step === 3 && <form onSubmit={submit} noValidate aria-busy={busy || quotePending} style={{ display: "grid", gap: "var(--gh-spacing-3)" }}>
        {summary}
        {external && <div data-payment-review>
          <WizardReview><div><dt>Transaction ID</dt><dd>{draft.transactionId}</dd></div>
            <div><dt>Number used to pay</dt><dd>{formatReviewPhone(draft.payerPhone)}</dd></div>
            {image && <div><dt>Screenshot</dt><dd><PaymentImagePreview image={image} disabled={busy} /></dd></div>}
          </WizardReview>
          {draft.text.trim() && <details><summary>Transaction message</summary><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{draft.text}</p></details>}
        </div>}
        {warningMessages.size > 0 && <CheckoutReviewConfirmation>
          <p>{[...warningMessages].join(" ")}</p>
          <label><input type="checkbox" disabled={busy} checked={warningsConfirmed}
            onChange={event => { setWarningsAccepted(event.currentTarget.checked ? warningKey : ""); setError(""); }} /> I checked the flagged payment details.</label>
        </CheckoutReviewConfirmation>}
        <CheckoutReviewConfirmation>
          <label><input type="checkbox" disabled={busy} checked={draft.accepted} onChange={event => update({ accepted: event.currentTarget.checked })} />
            <span>I checked these details and confirm this {draft.purpose === "referral" ? "redemption" : "purchase"}. I accept the <a href={informationHref("terms", locale)} target="_blank" rel="noopener">terms</a>.</span></label>
          <p>{external ? "We'll verify your payment before approval." : "Your available balance is debited when you confirm."}</p>
        </CheckoutReviewConfirmation>
        {error && <CheckoutEvidenceMessage $error role="alert">{error}</CheckoutEvidenceMessage>}
        <CheckoutStepActions label="Submit" disabled={busy || readingActive}
          onBack={() => goBack(external ? 2 : draft.method === "wallet" && manualReady ? checkoutProviderStep : 1)}
          advanceDisabled={quotePending || !draft.accepted || !warningsConfirmed || !attaching && !quote || external && !!firstIssue} />
      </form>}
      {existingNotice}
      {inlineError}
      {support}
    </PaymentWizard>}
  </>;
}

function PaymentDestination({ selection, settings, plans, quoteEpoch, displayed, availableWalletUgx = 0 }: {
  selection: CheckoutSelection; settings: PublicSubscriptionSettings; plans: readonly SubscriptionPlanView[]; quoteEpoch: number;
  displayed: RefObject<DisplayedQuote | null>; availableWalletUgx?: number;
}) {
  const [result, setResult] = useState<{ identity: string; quote: CheckoutQuote } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const selectionKey = JSON.stringify(selection);
  const plan = selection.purpose === "plan" ? plans.find(plan => plan.id === selection.planId) : null;
  const priceUgx = plan?.priceUgx ?? (selection.purpose === "topup" ? selection.topUpUgx : 0);
  const network = selection.method === "mtn" || selection.method === "airtel" ? selection.method : null;
  const provider = network ? manualPaymentProvider(settings, network) : null;
  const identity = JSON.stringify([selectionKey, priceUgx, plan?.durationDays, provider, quoteEpoch]);
  const canQuote = !!selection.method && (selection.purpose !== "referral" || selection.referralDays > 0)
    && (selection.purpose !== "topup" || selection.topUpUgx > 0) && !provider?.reason;
  const preview = { ...selection, priceUgx, durationDays: plan?.durationDays ?? 0, ...fundingAmounts(priceUgx, selection.walletUgx),
    recipient: provider?.number ?? null, recipientName: provider?.name ?? null };
  const current = result?.identity === identity && failed !== identity ? result.quote : null;
  const quote = current ?? preview;
  useEffect(() => {
    if (!canQuote) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void send<CheckoutQuote>({ action: "quote", selection: JSON.parse(selectionKey) }, null, request.signal)
        .then(q => { if (!request.signal.aborted) { displayed.current = { selectionKey, quote: q }; setResult({ identity, quote: q }); setFailed(null); } })
        .catch(() => { if (!request.signal.aborted) setFailed(identity); });
    }, 200);
    return () => { request.abort(); clearTimeout(timer); displayed.current = null; };
  }, [selectionKey, identity, canQuote, displayed]);
  const pending = canQuote && !current && failed !== identity;
  return <><AppLoading active={pending} />
    {quote.purpose === "referral" ? <CheckoutPaySummary quote={quote} /> : <CheckoutPayTransfer quote={quote} availableWalletUgx={availableWalletUgx}
      pending={pending} failed={failed === identity} />}
  </>;
}
