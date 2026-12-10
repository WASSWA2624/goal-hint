"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TextAction } from "@/components/admin/desk-styles";
import { RecordRowContent } from "@/components/admin/record-workspace";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { AdvancedFilterDialog } from "@/components/ui/advanced-filter-dialog";
import { ButtonLink } from "@/components/ui/controls";
import { CardIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { SelectMenu } from "@/components/ui/select-menu";
import type { AccountDashboard } from "@/domain/account-dashboard";
import { accountSectionHref } from "@/domain/account-navigation";
import { checkoutLabels, checkoutOpenStatuses, checkoutRequestLabel, type CheckoutRequest, type CheckoutView } from "@/domain/checkout";
import type { PaymentStatus } from "@/domain/payment";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import { formatUgx } from "@/domain/subscription-plans";
import { createMessages } from "@/i18n/messages";
import { AccountFine } from "./account-overview";
import { AccountRecords } from "./account-records";
import { sendCheckout } from "./checkout-client";
import { FlutterwavePaymentStatus } from "./flutterwave-payment-status";
import { refreshMemberSession } from "./member-session";
import { PaymentStatusSupport, type StatusSettings } from "./payment-status";
import { WizardReview } from "./payment-wizard";
import { SubscriptionReturn } from "./subscription-return";

export function AccountPayments({ locale, reports, dashboard, contact, returnTo, checkout, paymentId = null, selectedStatus,
  direct = false, accessActive = false, providerClosed = false }: {
  locale: string; reports: readonly (PaymentStatus | null | undefined)[]; dashboard: AccountDashboard | null;
  contact: StatusSettings; returnTo: string | null;
  checkout?: CheckoutView | null; paymentId?: string | null; selectedStatus?: (PaymentStatus & { id: string }) | null | undefined;
  direct?: boolean; accessActive?: boolean; providerClosed?: boolean;
}) {
  const m = createMessages(locale), id = useId(), router = useRouter();
  const [searchText, setSearchText] = useState(""), [query, setQuery] = useState(""), [status, setStatus] = useState("all");
  const [draft, setDraft] = useState("all"), [filtersOpen, setFiltersOpen] = useState(false);
  const [updated, setUpdated] = useState<CheckoutRequest | null>(null), [busy, setBusy] = useState(false);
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
  const paymentSupport = (entry?: typeof records[number]) => <Stack $gap="sm" data-account-payment-support>
    <h3>Payment support</h3>
    <PaymentStatusSupport locale={locale} settings={contact} context={{
      ...(entry && { planName: entry.plan, reference: entry.reference, status: entry.status }),
      ...(entry?.request && { amountUgx: entry.request.amountToSend || entry.request.priceUgx, purpose: entry.request.purpose }),
      ...(entry?.report && { amountUgx: entry.report.priceUgx, purpose: entry.report.purpose ?? "plan" }),
    }} />
  </Stack>;

  async function check(request: CheckoutRequest) {
    if (writing.current) return;
    const activePage = window.location.pathname + window.location.search;
    const stillHere = () => activePage === window.location.pathname + window.location.search;
    const controller = new AbortController(), clearDeadline = startRequestDeadline(controller);
    writing.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const saved = await sendCheckout<CheckoutRequest>({ action: "check-flutterwave", id: request.id }, controller.signal);
      setUpdated(saved);
      if (status !== "all" && saved.status !== status) setStatus("all");
      if (query && !`${saved.reference} ${checkoutRequestLabel(saved)} ${displayPlan(saved)}`.toLocaleLowerCase(locale).includes(query)) {
        setSearchText("");
        setQuery("");
      }
      if (stillHere()) router.refresh();
      void refreshMemberSession();
    } catch {
      setFeedback({ id: request.id, text: "Couldn’t check the payment. Try again shortly.", error: true });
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
    {paymentSupport()}
  </Stack>;

  return <div data-account-payments>
    <AppLoading active={busy} />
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
      {!filtered && paymentSupport()}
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
          {entry.request.walletUgx > 0 && entry.request.amountToSend > 0 && <div><dt>Cash due</dt><dd>{formatUgx(entry.request.amountToSend)}</dd></div>}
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
        {entry.request.method === "flw" ? <FlutterwavePaymentStatus locale={locale} request={entry.request}
          busy={busy} checkoutClosed={providerClosed && managed?.id === entry.id} onCheck={() => void check(entry.request!)} />
          : <HistoricalReceipts request={entry.request} />}
      </>}
      {!entry.request && <>
        {entry.report && <p>{formatUgx(entry.report.priceUgx)}</p>}
        {entry.report?.rejectText && <p>{entry.report.rejectText}</p>}
      </>}
      {paymentSupport(entry)}
    </>} />
  </div>;
}

function HistoricalReceipts({ request }: { request: CheckoutRequest }) {
  return request.receipts.length > 0 ? <Stack $gap="sm" data-payment-receipts>
      <h3>Payment receipts</h3>
      {request.receipts.map(receipt => <p key={receipt.id}>
        {receipt.transactionId} · {formatUgx(receipt.amountUgx)} · {receipt.withdrawn ? "Withdrawn"
          : receipt.disputed ? "Disputed" : receipt.verified ? "Verified" : "Unverified"}
      </p>)}
    </Stack> : null;
}
