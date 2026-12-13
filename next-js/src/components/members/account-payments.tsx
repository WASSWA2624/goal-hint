"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TextAction } from "@/components/admin/desk-styles";
import { RecordRowContent } from "@/components/admin/record-workspace";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { AdvancedFilterDialog } from "@/components/ui/advanced-filter-dialog";
import { Button, ButtonLink } from "@/components/ui/controls";
import { CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { CardIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { SelectMenu } from "@/components/ui/select-menu";
import type { AccountDashboard } from "@/domain/account-dashboard";
import { accountSectionHref, checkoutReceiptHref, walletTopUpHref } from "@/domain/account-navigation";
import { awaitingCheckoutProof, canAttachCheckoutProof, checkoutLabels, checkoutOpenStatuses, checkoutRequestLabel, fundingAmounts, type CheckoutRequest, type CheckoutView } from "@/domain/checkout";
import { memberNextPath } from "@/domain/member-navigation";
import type { PaymentStatus } from "@/domain/payment";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import { formatUgx } from "@/domain/subscription-plans";
import { createMessages } from "@/i18n/messages";
import { AccountFine } from "./account-overview";
import { AccountRecords } from "./account-records";
import { sendCheckout } from "./checkout-client";
import { CheckoutActions, CheckoutDialog } from "./checkout-parts";
import { clearDraftProgress } from "./draft-storage";
import { FlutterwavePaymentStatus } from "./flutterwave-payment-status";
import { refreshMemberSession } from "./member-session";
import { PaymentNotice, PaymentStatusSupport, type StatusSettings } from "./payment-status";
import { WizardReview } from "./payment-wizard";
import { SubscriptionReturn } from "./subscription-return";

type PaymentAction = { action: "check-flutterwave" | "check-shulekeeper" | "cancel" } | { action: "withdraw"; claimId: string }
  | { action: "reconfirm"; walletUgx: number; referralDays: number; amountToSend: number; confirmed: true };

const openStatuses: readonly string[] = checkoutOpenStatuses;
const resubmitStatuses = ["rejected", "cancelled", "superseded"];
const checkoutMutationMessage = {
  "check-flutterwave": "Couldn’t check the payment. Try again shortly.",
  "check-shulekeeper": "Couldn’t check the payment. Try again shortly.",
  cancel: "Couldn’t cancel the request. Refresh and try again.",
  withdraw: "Couldn’t withdraw the proof. Refresh and check its status.",
  reconfirm: "Couldn’t confirm the request. Check the funding details and try again.",
};

export function AccountPayments({ locale, reports, dashboard, contact, phone, returnTo, checkout, paymentId = null, selectedStatus,
  direct = false, fromCheckout = false, draftScope, salesOpen = false, referralsOpen = false, accessActive = false }: {
  locale: string; reports: readonly (PaymentStatus | null | undefined)[]; dashboard: AccountDashboard | null;
  contact: StatusSettings & { supportEmail: string | null }; phone: string; returnTo: string | null;
  checkout?: CheckoutView | null; paymentId?: string | null; selectedStatus?: (PaymentStatus & { id: string }) | null | undefined;
  direct?: boolean; fromCheckout?: boolean; draftScope?: string; salesOpen?: boolean; referralsOpen?: boolean; accessActive?: boolean;
}) {
  const m = createMessages(locale), id = useId(), router = useRouter();
  const [searchText, setSearchText] = useState(""), [query, setQuery] = useState(""), [status, setStatus] = useState("all");
  const [draft, setDraft] = useState("all"), [filtersOpen, setFiltersOpen] = useState(false);
  const [updated, setUpdated] = useState<CheckoutRequest | null>(null), [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ request: CheckoutRequest; action: PaymentAction; label: string } | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; error?: boolean; text: string } | null>(null);
  const [leftDirectDetail, setLeftDirectDetail] = useState(false), writing = useRef(false);
  const history = (dashboard?.activity ?? []).filter(entry => entry.kind === "payment");
  const current = reports.filter((report): report is PaymentStatus =>
    !!report && ([...checkoutOpenStatuses, "superseded", "rejected", "reversed", "cancelled"] as readonly string[]).includes(report.status));
  const legacy = selectedStatus ? [selectedStatus, ...current.filter(report => report.reference !== selectedStatus.reference)] : current;
  const requests = (checkout?.requests ?? []).map(request => updated?.id === request.id && updated.revision > request.revision ? updated : request);
  const managed = paymentId ? requests.find(request => request.id === paymentId) : undefined;
  const displayPlan = (payment: { purpose?: string; planName: string }) => payment.purpose === "topup" ? m.text("account.activityCredit") : payment.planName;
  const records = [
    ...requests.map(request => ({
      id: request.id, reference: request.reference, status: request.status, label: checkoutRequestLabel(request), plan: displayPlan(request),
      at: history.find(entry => entry.reference === request.reference)?.at ?? request.submittedAt, request, report: null,
    })),
    ...legacy.filter(report => !requests.some(request => request.reference === report.reference)).map(report => {
      const event = history.find(entry => entry.reference === report.reference);
      return { id: report.id ?? event?.id.replace(/^payment:/u, "") ?? report.reference,
        reference: report.reference, status: report.status, label: report.status === "reversed" ? m.text("account.activity.reversed") : checkoutLabels[report.status]!,
        plan: displayPlan(report), at: event?.at ?? report.submittedAt, report, request: null };
    }),
    ...history.filter(entry => !requests.some(request => request.reference === entry.reference)
      && !legacy.some(report => report.reference === entry.reference)).map(entry => ({
      id: entry.id.replace(/^payment:/u, ""), reference: entry.reference, status: entry.status, label: m.text(`account.activity.${entry.status}`),
      plan: displayPlan(entry), at: entry.at, report: null, request: null,
    })),
  ];
  const options = [{ value: "all", label: m.text("account.paymentAllStatuses") },
    ...Array.from(new Map(records.map(record => [record.status, record.label])), ([value, label]) => ({ value, label }))];
  const items = records.filter(record => (status === "all" || status === record.status)
    && `${record.reference} ${record.label} ${record.plan}`.toLocaleLowerCase(locale).includes(query));
  const filtered = status !== "all" || query !== "";
  const notice = { locale, settings: contact, phone, returnTo };

  async function change(request: CheckoutRequest, action: PaymentAction) {
    if (writing.current) return;
    const activePage = window.location.pathname + window.location.search;
    const stillHere = () => activePage === window.location.pathname + window.location.search;
    const controller = new AbortController(), clearDeadline = startRequestDeadline(controller);
    writing.current = true;
    setBusy(true);
    setConfirmation(null);
    setFeedback(null);
    try {
      const saved = await sendCheckout<CheckoutRequest>({ ...action, id: request.id }, null, controller.signal);
      setUpdated(saved);
      if (status !== "all" && saved.status !== status) setStatus("all");
      if (query && !`${saved.reference} ${checkoutRequestLabel(saved)} ${displayPlan(saved)}`.toLocaleLowerCase(locale).includes(query)) {
        setSearchText("");
        setQuery("");
      }
      if (action.action === "withdraw") setFeedback({ id: request.id, text: "Payment proof withdrawn." });
      if (action.action === "reconfirm") setFeedback({ id: request.id, text: "Payment request confirmed." });
      if (action.action === "cancel" && request.id === paymentId && fromCheckout && stillHere()) {
        if (draftScope) clearDraftProgress(draftScope, request.purpose === "topup" ? "topup" : "plan");
        const destination = request.purpose === "topup" ? walletTopUpHref(locale, returnTo) : memberNextPath("subscribe", returnTo, undefined, direct);
        const next = new URL(destination, window.location.origin);
        next.searchParams.set("cancelled", request.id);
        router.replace(next.pathname + next.search + next.hash);
      } else if (stillHere()) router.refresh();
      void refreshMemberSession();
    } catch {
      setFeedback({ id: request.id, text: checkoutMutationMessage[action.action], error: true });
      if (stillHere()) router.refresh();
    } finally {
      clearDeadline();
      writing.current = false;
      setBusy(false);
    }
  }

  if (paymentId && !managed && !selectedStatus) return <Stack $gap="sm" data-account-payments>
    <p role="status">This payment is unavailable.</p>
    <div><ButtonLink variant="secondary" href={accountSectionHref(locale, "payments", returnTo)} prefetch={false}>Back to Payments</ButtonLink></div>
  </Stack>;

  return <div data-account-payments>
    <AppLoading active={busy} />
    {confirmation && <CheckoutDialog id={`${id}-confirmation`} title={confirmation.label} open closeLabel="Close confirmation"
      onCancel={() => setConfirmation(null)} footer={<>
        <CriteriaDialogButton variant="secondary" onClick={() => setConfirmation(null)}>Back</CriteriaDialogButton>
        <CriteriaDialogButton onClick={() => void change(confirmation.request, confirmation.action)}>{confirmation.label}</CriteriaDialogButton>
      </>}>
      {confirmation.action.action === "cancel" ? <p>Cancel request {confirmation.request.reference}? Any transfer you already made stays on record.</p>
        : confirmation.action.action === "withdraw" ? <p>Withdraw this proof? The request and transfer history will be kept.</p>
          : confirmation.action.action === "reconfirm" && <p>Confirm the funding for request {confirmation.request.reference}. Any verified payments still count.</p>}
    </CheckoutDialog>}
    <AccountRecords title={m.text("account.recentPayments")} locale={locale} items={items} linkedId={paymentId} busy={busy}
      onBack={() => setLeftDirectDetail(true)} toolbar={(records.length > 1 || filtered) ? <>
      <form onSubmit={event => {
        event.preventDefault();
        setQuery(searchText.trim().toLocaleLowerCase(locale));
      }}>
        <SearchBar id={`${id}-search`} name="search" label={m.text("account.searchRecentPayments")}
          value={searchText} onChange={event => setSearchText(event.currentTarget.value)}
          submitLabel={m.text("account.searchPayments")} maxLength={100} autoComplete="off"
          filters={{ label: m.text("feed.filters.dialogTitle"), dialogId: `${id}-filters`, open: filtersOpen,
            count: Number(status !== "all"), onOpen: () => { setDraft(status); setFiltersOpen(true); } }} />
      </form>
      {filtersOpen && <AdvancedFilterDialog id={`${id}-filters`} locale={locale} open closeLabel={m.text("account.closePaymentFilters")}
        onCancel={() => setFiltersOpen(false)} onReset={() => setDraft("all")}
        onApply={() => { setStatus(draft); setFiltersOpen(false); }}>
        <SelectMenu label={m.text("account.paymentStatus")} value={draft} options={options} onValueChange={setDraft} />
      </AdvancedFilterDialog>}
    </> : null}
    empty={<>
      <AccountFine role="status">{m.text(filtered ? "account.noMatchingPayments" : dashboard || checkout ? "account.noPayments" : "account.paymentsUnavailable")}</AccountFine>
      {filtered && <TextAction type="button" onClick={() => { setSearchText(""); setQuery(""); setStatus("all"); }}>
        {m.text("feed.filters.resetFilters")}
      </TextAction>}
    </>}
    row={entry => <RecordRowContent icon={<CardIcon />} primary={entry.reference} secondary={`${entry.label} · ${entry.plan}`} />}
    detail={entry => <>
      <h3>{entry.reference}</h3>
      <p role="status">{entry.label} · {entry.plan}</p>
      {entry.at && <AccountFine><time dateTime={entry.at}>{formatSubscriptionExpiry(new Date(entry.at))}</time></AccountFine>}
      {feedback?.id === entry.id && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      {entry.request && <>
        {direct && !leftDirectDetail && managed?.id === entry.id && entry.request.status === "approved"
          && entry.request.purpose !== "topup" && returnTo && accessActive && <SubscriptionReturn destination={returnTo} />}
        <WizardReview>
          <div><dt>{entry.request.purpose === "topup" ? "Top-up" : "Package price"}</dt><dd>{formatUgx(entry.request.priceUgx)}</dd></div>
          {entry.request.walletUgx > 0 && <div><dt>Wallet contribution</dt><dd>{formatUgx(entry.request.walletUgx)}</dd></div>}
          {entry.request.referralDays > 0 && <div><dt>Earned days</dt><dd>{entry.request.referralDays}</dd></div>}
          {entry.request.reportedUgx > 0 && entry.request.reportedUgx !== entry.request.verifiedUgx
            && <div><dt>Reported payment</dt><dd>{formatUgx(entry.request.reportedUgx)}</dd></div>}
          {entry.request.verifiedUgx > 0 && <div><dt>Verified payment</dt><dd>{formatUgx(entry.request.verifiedUgx)}</dd></div>}
          {entry.request.remainingUgx > 0 && ["remaining", "correction"].includes(entry.request.status)
            && <div><dt>Remaining</dt><dd>{formatUgx(entry.request.remainingUgx)}</dd></div>}
          {entry.request.method !== "flw" && entry.request.endsAt
            && <div><dt>Access ends</dt><dd>{formatSubscriptionExpiry(new Date(entry.request.endsAt))}</dd></div>}
        </WizardReview>
        {entry.request.reason && <p>{entry.request.reason}</p>}
        {entry.request.method === "flw" ? <FlutterwavePaymentStatus locale={locale} request={entry.request} settings={contact}
          first={false} busy={busy} checkoutClosed={false} embedded onCheck={() => void change(entry.request!, {
            action: entry.request!.checkoutProvider === "shulekeeper" ? "check-shulekeeper" : "check-flutterwave",
          })} />
          : <ManualRequest request={entry.request} locale={locale} contact={contact} returnTo={returnTo}
            direct={direct && entry.id === paymentId} fromCheckout={fromCheckout && entry.id === paymentId} busy={busy}
            salesOpen={salesOpen} referralsOpen={referralsOpen} walletAvailable={checkout?.availableWalletUgx ?? 0}
            earnedDaysAvailable={checkout?.availableReferralDays ?? 0}
            confirm={(action, label) => setConfirmation({ request: entry.request!, action, label })} />}
      </>}
      {!entry.request && <>
        {entry.report && (entry.report.status === "approved" ? <p>{formatUgx(entry.report.priceUgx)}</p>
          : <PaymentNotice {...notice} status={entry.report} part="summary" />)}
        <PaymentStatusSupport locale={locale} settings={contact} context={{ stage: "status", planName: entry.plan,
          reference: entry.reference, status: entry.status, ...(entry.report ? { amountUgx: entry.report.priceUgx, purpose: entry.report.purpose ?? "plan" } : {}) }} />
      </>}
    </>} />
  </div>;
}

function ManualRequest({ request, locale, contact, returnTo, direct, fromCheckout, busy, salesOpen, referralsOpen,
  walletAvailable, earnedDaysAvailable, confirm }: {
  request: CheckoutRequest; locale: string; contact: StatusSettings; returnTo: string | null; direct: boolean; fromCheckout: boolean; busy: boolean;
  salesOpen: boolean; referralsOpen: boolean; walletAvailable: number; earnedDaysAvailable: number;
  confirm(action: PaymentAction, label: string): void;
}) {
  const open = openStatuses.includes(request.status), resubmit = resubmitStatuses.includes(request.status);
  const walletUgx = Math.min(request.walletUgx, walletAvailable);
  const referralDays = Math.min(request.referralDays, earnedDaysAvailable);
  const { amountToSend } = fundingAmounts(request.priceUgx, walletUgx);
  const canReconfirm = !request.reservationUntil && (open || resubmit && (request.canReconfirmWithClosedSales
    || (request.purpose === "referral" ? referralsOpen : salesOpen)))
    && (request.method !== "wallet" || amountToSend === 0) && (request.purpose !== "referral" || referralDays > 0);
  const addProof = canAttachCheckoutProof(request);
  const reconfirmLabel = resubmit ? "Resubmit" : "Confirm funding";
  return <>
    {request.receipts.length > 0 && <Stack $gap="sm" data-payment-receipts>
      <h3>Payment proof</h3>
      {request.receipts.map(receipt => <div key={receipt.id}>
        <p>{receipt.transactionId} · {formatUgx(receipt.amountUgx)} · {receipt.withdrawn ? "Withdrawn"
          : receipt.disputed ? "Under review" : receipt.verified ? "Verified" : "Awaiting verification"}</p>
        {receipt.canWithdraw && <Button type="button" variant="quiet" disabled={busy}
          onClick={() => confirm({ action: "withdraw", claimId: receipt.id }, "Withdraw proof")}>Withdraw proof</Button>}
      </div>)}
    </Stack>}
    {canReconfirm && <WizardReview aria-label="Funding to confirm">
      {walletUgx > 0 && <div><dt>Wallet contribution</dt><dd>{formatUgx(walletUgx)}</dd></div>}
      {referralDays > 0 && <div><dt>Earned days</dt><dd>{referralDays}</dd></div>}
      <div><dt>Cash remaining</dt><dd>{formatUgx(Math.max(0, amountToSend - request.verifiedUgx))}</dd></div>
    </WizardReview>}
    {(addProof || canReconfirm || open) && <CheckoutActions>
      {addProof && <ButtonLink variant="secondary" href={checkoutReceiptHref(locale, request, returnTo, direct, fromCheckout)} prefetch={false}>
        {request.receipts.some(receipt => !receipt.withdrawn) ? "Add or correct payment" : "Add payment"}
      </ButtonLink>}
      {canReconfirm && <Button type="button" variant="secondary" disabled={busy}
        onClick={() => confirm({ action: "reconfirm", walletUgx, referralDays, amountToSend, confirmed: true }, reconfirmLabel)}>{reconfirmLabel}</Button>}
      {open && <Button type="button" variant="quiet" disabled={busy} onClick={() => confirm({ action: "cancel" }, "Cancel request")}>Cancel request</Button>}
    </CheckoutActions>}
    <PaymentStatusSupport locale={locale} settings={contact} context={{ stage: "status", purpose: request.purpose, planName: request.planName,
      amountUgx: request.reportedUgx || request.remainingUgx || request.priceUgx, reference: request.reference,
      status: awaitingCheckoutProof(request) ? "awaiting-proof" : request.status }} />
  </>;
}
