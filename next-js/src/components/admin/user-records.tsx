"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";
import styled from "styled-components";
import Link from "@/components/navigation/navigation-link";
import { ChevronDownIcon } from "@/components/ui/icons";
import { ShowMore } from "@/components/ui/show-more";
import { appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import type { OwnerPayment, OwnerUser } from "@/domain/owner-members";
import { paymentProviderLabels, paymentQueueStatusLabels } from "@/domain/payment-queue-filters";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatPeriodEnd } from "@/domain/subscription-period";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import type { UserCreditSummary, UserPaymentPage, UserPaymentRow, UserWalletPage } from "@/domain/user-records";
import { formatCredit, formatCreditChange, walletKindLabels, walletRules, type WalletEntryView } from "@/domain/wallet";
import { createMessages } from "@/i18n/messages";
import { authCopy } from "@/i18n/messages/auth";
import { ActionButton, Badge, CheckField, FieldBlock, FieldError, FieldRow } from "./admin-form";
import { CheckoutReview, type CheckoutReviewDetail } from "./checkout-review";
import { ActionNotices, type CodeAction } from "./code-tools";
import { FactList, RowList, RowMeta, RowTitle, TextAction } from "./desk-styles";
import { PaymentReview } from "./payment-review";
import { RecordItem } from "./record-workspace";
import { UserReviewDialog } from "./user-review-dialog";
import { CompactForm, DirectoryCheckbox, MutedText, TabBody } from "./user-styles";

const deadlineMs = 15_000;
const messages = createMessages("en");
const paymentLabels: Readonly<Record<string, string>> = { ...paymentQueueStatusLabels, reversed: "Reversed" };
const methodLabels: Readonly<Record<string, string>> = { ...paymentProviderLabels, flw: "Flutterwave", wallet: "Wallet", referral: "Referral days" };
const actorLabels = { admin: "Administrator", member: "Member", system: "Automatic" };
const endpoint = (id: string, params: Record<string, string>) => `/api/admin/users/${encodeURIComponent(id)}?${new URLSearchParams(params)}`;
type SessionEnded = { onSessionEnded?: (() => void) | undefined };
type Device = OwnerUser["devices"][number];
type Review = { payment: OwnerPayment; checkout: CheckoutReviewDetail | null;
  decision: { decidedBy: string | null; reason: string | null; reversedAt: string | null; reverseReason: string | null } | null };

async function readRecord<T>(url: string, signal: AbortSignal, unauthorized?: () => void): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal, headers: { Accept: "application/json" } });
  if (response.status === 401 && !signal.aborted) unauthorized?.();
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw Object.assign(new Error(typeof details?.message === "string" ? details.message : "This record could not be loaded."), { status: response.status });
  }
  const data: T = await response.json();
  signal.throwIfAborted();
  return data;
}

/** Retain confirmed data during a retry or tab change and ignore cancelled results. */
function useRecordRead<T>(url: string, active: boolean, { revision = 0, onSessionEnded, onLoad }: SessionEnded & {
  revision?: number; onLoad?: (record: T) => void;
} = {}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; url: string; data?: T | undefined; error?: string }>();
  const completed = useRef("");
  const key = `${url}:${revision}:${attempt}`;
  const loaded = useEffectEvent((record: T) => onLoad?.(record));
  const ended = useEffectEvent(() => onSessionEnded?.());
  useEffect(() => {
    if (!active || !url || completed.current === key) return;
    const controller = new AbortController();
    const clear = startRequestDeadline(controller, deadlineMs);
    let disposed = false;
    void readRecord<T>(url, controller.signal, () => ended()).then(record => {
      if (disposed) return;
      completed.current = key;
      setState({ key, url, data: record });
      loaded(record);
    }).catch(error => {
      if (disposed) return;
      completed.current = key;
      setState(current => ({ key, url, data: current?.url === url ? current.data : undefined,
        error: controller.signal.aborted ? "The request took too long. Try again." : (error as Error).message }));
    }).finally(clear);
    return () => { disposed = true; clear(); controller.abort(); };
  }, [active, url, key]);
  return { data: state?.url === url ? state.data : undefined, loading: active && !!url && state?.key !== key,
    error: state?.key === key ? state.error : undefined, retry: () => setAttempt(value => value + 1) };
}

function ReadError({ error, onRetry }: { error?: string | undefined; onRetry: () => void }) {
  return error ? <ReadFeedback role="alert"><FieldError>{error}</FieldError>
    <ActionButton type="button" onClick={onRetry}>Try again</ActionButton>
  </ReadFeedback> : null;
}

function EatTime({ at }: { at: string }) {
  return <time dateTime={at}>{formatPeriodEnd(new Date(at))}</time>;
}

function SelectRecords({ count, selected, onChange, label }: { count: number; selected: number; onChange: (checked: boolean) => void; label: string }) {
  const all = count > 0 && selected === count;
  return <SelectionRow role="group" aria-label={label}>
    <CheckTarget><DirectoryCheckbox type="checkbox" checked={all} aria-checked={selected > 0 && !all ? "mixed" : all}
      ref={element => { if (element) element.indeterminate = selected > 0 && !all; }}
      disabled={!count} onChange={event => onChange(event.currentTarget.checked)} />Select all</CheckTarget>
    {!!selected && <span role="status">{selected} selected</span>}
  </SelectionRow>;
}

function SelectionControl({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <CheckTarget><DirectoryCheckbox type="checkbox" aria-label={label} checked={checked} onChange={event => onChange(event.currentTarget.checked)} /></CheckTarget>;
}

function toggleId(ids: readonly string[], id: string, checked: boolean) {
  return checked ? [...ids, id] : ids.filter(value => value !== id);
}

export function UserPaymentsTab({ accountId, plans, action, active, onSessionEnded }: SessionEnded & {
  accountId: string; plans: readonly SubscriptionPlanView[]; action: CodeAction; active: boolean;
}) {
  const desktop = useDesktopLayout(), detailRegion = useId();
  const [added, setAdded] = useState<UserPaymentPage>();
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const [changes, setChanges] = useState<Readonly<Record<string, Pick<UserPaymentRow, "status"> & Partial<Pick<UserPaymentRow, "amountUgx">>>>>({});
  const page = useRecordRead<UserPaymentPage>(endpoint(accountId, { section: "payments" }), active, { onSessionEnded });
  const append = useAppendRequest(active ? accountId : null, deadlineMs);
  const rows = appendUniqueRecords(page.data?.payments ?? [], added?.payments ?? [], row => row.id);
  const continuation = added ? added.continuation : page.data?.continuation;
  const shown = rows.find(row => row.id === opened);
  const currentSelection = rows.filter(row => selected.includes(row.id));
  const review = useRecordRead<Review>(opened ? endpoint(accountId, { section: "payment", paymentId: opened }) : "", active, {
    onSessionEnded,
    onLoad: ({ payment }) => {
      if (payment.accountId !== accountId || payment.id !== opened) return;
      setChanges(current => ({ ...current, [payment.id]: { status: payment.status, ...(payment.final?.amount === null || payment.final?.amount === undefined
        ? {} : { amountUgx: payment.final.amount }) } }));
    },
  });
  const current = review.data?.payment.accountId === accountId && review.data.payment.id === opened ? review.data : null;
  const busy = action.busy;
  function open(id: string | null) {
    if (busy) return;
    action.clearFeedback();
    setOpened(id);
  }
  function loadMore() {
    if (!active || !continuation) return;
    void append.append(async signal => {
      const batch = await readRecord<UserPaymentPage>(endpoint(accountId, { section: "payments", afterId: continuation.id, afterAt: continuation.submittedAt }), signal, onSessionEnded);
      setAdded(previous => ({ payments: appendUniqueRecords(previous?.payments ?? [], batch.payments, row => row.id), continuation: batch.continuation }));
    });
  }
  const detail = shown && <ReviewArea id={detailRegion} aria-busy={review.loading || busy || undefined} aria-label={`Payment ${shown.reference} details`} data-user-payment-detail>
    <ReadError error={review.error} onRetry={review.retry} />
    <ActionNotices action={action} />
    {!current && review.loading && <MutedText role="status">Loading payment details…</MutedText>}
    {current?.payment.workflowVersion === 2 ? current.checkout ? <CheckoutReview key={current.payment.id} payment={current.payment}
      accountId={accountId} initialDetail={current.checkout} onUnauthorized={onSessionEnded} />
      : <FieldError role="alert">Payment details are unavailable.</FieldError> : current && <>
      <PaymentReview key={current.payment.id} payment={current.payment} accountId={accountId} plans={plans} action={action}
        recovery={undefined} onStart={() => {}} onRecovery={() => {}} />
      {current.decision && (current.payment.decidedAt || current.decision.reversedAt) && <FactList aria-label="Payment decisions">
        {current.payment.decidedAt && <Fact label="Decided"><EatTime at={current.payment.decidedAt} /></Fact>}
        {current.decision.decidedBy && <Fact label="Reviewer">{current.decision.decidedBy}</Fact>}
        {current.decision.reason && <Fact label="Decision reason">{current.decision.reason}</Fact>}
        {current.decision.reversedAt && <Fact label="Reversed"><EatTime at={current.decision.reversedAt} /></Fact>}
        {current.decision.reverseReason && <Fact label="Reversal reason">{current.decision.reverseReason}</Fact>}
      </FactList>}
      {current.payment.status === "approved" && <Link href={`/admin/payments?paymentId=${encodeURIComponent(current.payment.id)}`} prefetch={false}>Open payment details</Link>}
    </>}
  </ReviewArea>;
  return <TabBody data-user-payments aria-busy={page.loading || append.loading || undefined}>
    <ReadError error={page.error} onRetry={page.retry} />
    {page.loading && !page.data && <MutedText role="status">Loading payments…</MutedText>}
    {page.data && !rows.length && <MutedText>No payment records.</MutedText>}
    {!!rows.length && <>
      <SelectRecords count={rows.length} selected={currentSelection.length} label="Payment selection"
        onChange={checked => setSelected(checked ? rows.map(row => row.id) : [])} />
      <RowList aria-label="Payment records">{rows.map(row => {
        const shownRow = { ...row, ...changes[row.id] };
        const selectedRow = row.id === opened, status = paymentLabels[shownRow.status] ?? shownRow.status;
        return <li key={row.id}>
          <CheckableRow>
            <SelectionControl label={`Select payment ${row.reference}`} checked={selected.includes(row.id)}
              onChange={checked => setSelected(ids => toggleId(ids, row.id, checked))} />
            <RowButton type="button" aria-expanded={desktop ? selectedRow : undefined} aria-haspopup={desktop ? undefined : "dialog"}
              aria-controls={desktop && selectedRow ? detailRegion : undefined} aria-disabled={busy || undefined}
              onClick={() => open(selectedRow ? null : row.id)}>
              <RowTitle as="span">{formatCredit(shownRow.amountUgx, shownRow.currency)} <Badge $tone={shownRow.status === "approved" ? "good" : "muted"}>{status}</Badge></RowTitle>
              <RowMeta as="span"><EatTime at={row.submittedAt} /> · {methodLabels[row.method] ?? "Payment method unavailable"} · {row.purpose === "topup" ? "Credit top-up" : row.planName || "Payment"}</RowMeta>
            </RowButton>
          </CheckableRow>
          {desktop && selectedRow && detail}
        </li>;
      })}</RowList>
      <ShowMore messages={messages} hasMore={active && !!continuation} onShowMore={loadMore} scope={accountId}
        loading={append.loading} failed={append.failed} retryable={append.retryable} />
    </>}
    {!desktop && shown && <UserReviewDialog key={shown.id} open title={`Payment ${shown.reference}`} busy={busy} onClose={() => open(null)}>
      {detail}
    </UserReviewDialog>}
  </TabBody>;
}

export function UserCreditTab({ account, active, revision = 0, onSessionEnded }: SessionEnded & { account: OwnerUser; active: boolean; revision?: number }) {
  const desktop = useDesktopLayout(), historyId = useId();
  const [historyOpen, setHistoryOpen] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<WalletEntryView | null>(null);
  const [added, setAdded] = useState<UserWalletPage>();
  const open = historyOpen ?? desktop, pageSize = desktop ? "10" : "5";
  const summary = useRecordRead<{ credit: UserCreditSummary }>(endpoint(account.id, { section: "credit" }), active, { onSessionEnded, revision });
  const history = useRecordRead<UserWalletPage>(endpoint(account.id, { section: "wallet", limit: pageSize }), active && open, { onSessionEnded, revision });
  const scope = `${account.id}:${pageSize}:${revision}`;
  const append = useAppendRequest(active && open ? scope : null, deadlineMs);
  const totals = summary.data?.credit;
  const balance = totals?.creditUgx ?? account.creditUgx;
  const entries = appendUniqueRecords(history.data?.entries ?? [], added?.entries ?? [], entry => entry.id);
  const continuation = added ? added.continuation : history.data?.continuation;

  function loadMore() {
    if (!active || !open || !continuation || history.loading) return;
    void append.append(async signal => {
      const batch = await readRecord<UserWalletPage>(endpoint(account.id, { section: "wallet", limit: pageSize, before: String(continuation) }), signal, onSessionEnded);
      setAdded({ entries: appendUniqueRecords(entries, batch.entries, entry => entry.id), continuation: batch.continuation });
    });
  }
  return <TabBody data-user-credit-tab aria-busy={summary.loading || history.loading || append.loading || undefined}>
    <ReadError error={summary.error} onRetry={summary.retry} />
    <CreditFacts aria-label="Credit summary">
      <Fact label="Spendable credit">{totals ? formatCredit(Math.max(0, balance - totals.reservedUgx)) : summary.loading ? "Loading…" : "Not available"}</Fact>
      <Fact label="Recorded balance">{formatCredit(balance)}</Fact>
      {!!totals?.reservedUgx && <Fact label="Held for checkout">{formatCredit(totals.reservedUgx)}</Fact>}
      <Fact label="Total credited">{totals ? formatCredit(totals.creditedUgx) : "Not available"}</Fact>
      <Fact label="Total used">{totals ? formatCredit(totals.usedUgx) : "Not available"}</Fact>
      <Fact label="Wallet auto-renewal">{account.autoRenew ? "On" : "Off"}</Fact>
      {!!totals?.reversedUgx && <Fact label="Payment reversals">{formatCreditChange(totals.reversedUgx)}</Fact>}
      {!!totals?.correctedUgx && <Fact label="Net corrections">{formatCreditChange(totals.correctedUgx)}</Fact>}
      {!!totals?.transferredUgx && <Fact label="Net transfers">{formatCreditChange(totals.transferredUgx)}</Fact>}
    </CreditFacts>
    {balance < 0 && <MutedText role="note">Credit spending stays blocked until the debt is cleared.</MutedText>}
    <HistoryTitle><TextAction type="button" aria-expanded={open} aria-controls={historyId}
      onClick={() => setHistoryOpen(!open)}>Credit History <ChevronDownIcon /></TextAction></HistoryTitle>
    <div id={historyId} hidden={!open} data-user-wallet>
      <ReadError error={history.error} onRetry={history.retry} />
      {history.loading && !entries.length && <MutedText role="status">Loading credit history…</MutedText>}
      {history.data && !entries.length && <MutedText>No credit history.</MutedText>}
      {!!entries.length && <RowList aria-label="Credit history">{entries.map(entry => <li key={entry.id}>
        <RowButton type="button" aria-haspopup="dialog" onClick={() => setSelected(entry)}>
          <RowTitle as="span">{walletKindLabels[entry.kind]} · {formatCreditChange(entry.amountUgx, entry.currency)}</RowTitle>
          <RowMeta as="span"><EatTime at={entry.createdAt} /> · Balance {formatCredit(entry.balanceAfter, entry.currency)}</RowMeta>
        </RowButton>
      </li>)}</RowList>}
      <ShowMore messages={messages} hasMore={active && open && !!continuation} onShowMore={loadMore} scope={scope}
        disabled={history.loading} loading={append.loading} failed={append.failed} retryable={append.retryable} />
    </div>
    {selected && <UserReviewDialog open title="Credit entry" onClose={() => setSelected(null)}>
      <FactList>
        <Fact label="Type">{walletKindLabels[selected.kind]}</Fact>
        <Fact label="Amount">{formatCreditChange(selected.amountUgx, selected.currency)}</Fact>
        <Fact label="Before">{formatCredit(selected.balanceAfter - selected.amountUgx, selected.currency)}</Fact>
        <Fact label="After">{formatCredit(selected.balanceAfter, selected.currency)}</Fact>
        <Fact label="Recorded"><EatTime at={selected.createdAt} /></Fact>
        <Fact label="Actor">{actorLabels[selected.actor]}</Fact>
        {selected.payment && <Fact label="Payment">{selected.payment}</Fact>}
        {selected.sourcePayment && <>
          <Fact label="Purpose">{selected.sourcePayment.purpose === "topup" ? "Credit top-up" : "Subscription"}</Fact>
          <Fact label="Payment status">{paymentLabels[selected.sourcePayment.status] ?? selected.sourcePayment.status}</Fact>
          {selected.sourcePayment.amountUgx !== null && <Fact label="Confirmed amount">{formatCredit(selected.sourcePayment.amountUgx, selected.currency)}</Fact>}
          {selected.sourcePayment.provider && <Fact label="Provider">{selected.sourcePayment.provider}</Fact>}
          {selected.sourcePayment.receipts.length ? selected.sourcePayment.receipts.map(({ provider, reference }) =>
            <Fact key={`${provider}:${reference}`} label="Transaction">{reference} · {provider}</Fact>)
            : selected.sourcePayment.transactionRef && <Fact label="Transaction">{selected.sourcePayment.transactionRef}</Fact>}
          <Fact label="Submitted"><EatTime at={selected.sourcePayment.submittedAt} /></Fact>
          {selected.sourcePayment.decidedAt && <Fact label="Confirmed"><EatTime at={selected.sourcePayment.decidedAt} /></Fact>}
        </>}
        {selected.period && <Fact label="Access period">{selected.period}</Fact>}
        {selected.note && <Fact label="Reason">{selected.note}</Fact>}
      </FactList>
    </UserReviewDialog>}
  </TabBody>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export function UserCreditCorrection({ account, action, formId, onSaved, onConflict }: {
  account: OwnerUser; action: CodeAction; formId: string; onSaved: () => void; onConflict: () => void;
}) {
  const [amount, setAmount] = useState(""), [note, setNote] = useState(""), [confirmed, setConfirmed] = useState(false);
  const intent = useRef<{ requestId: string; balance: number } | null>(null);
  const value = Number(amount), total = account.creditUgx + value;
  const validAmount = /^[-+]?\d+$/u.test(amount.trim()) && Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= walletRules.adjustmentMaxUgx;
  const valid = validAmount && (value > 0 || total >= 0);
  function changeDraft() { intent.current = null; setConfirmed(false); }
  return <CompactForm id={formId} method="post" onSubmit={async event => {
    event.preventDefault();
    if (action.busy || !valid || !confirmed) return;
    intent.current ??= { requestId: crypto.randomUUID(), balance: account.creditUgx };
    const reply = await action.send(endpoint(account.id, {}), { action: "credit-adjust", amount: value, ...(note.trim() ? { note: note.trim() } : {}), confirmed,
      requestId: intent.current.requestId, expectedBalanceUgx: intent.current.balance }, `Credit ${value > 0 ? "added" : "removed"}.`);
    if (reply.ok) onSaved();
    else if (reply.status === 409) { changeDraft(); onConflict(); }
  }}>
    <FieldRow>
      <FieldBlock label="Amount · UGX"><input name="amount" inputMode="numeric" required value={amount} disabled={action.busy}
        onChange={event => { setAmount(event.currentTarget.value); changeDraft(); }} placeholder="5000 or -5000" /></FieldBlock>
      <FieldBlock label="Reason (optional)"><input name="note" maxLength={200} value={note} disabled={action.busy}
        onChange={event => { setNote(event.currentTarget.value); changeDraft(); }} placeholder="Shown in credit history" /></FieldBlock>
    </FieldRow>
    <MutedText>Enter a signed correction up to {formatCredit(walletRules.adjustmentMaxUgx)}.</MutedText>
    <FactList aria-label="Balance preview">
      <Fact label="Before">{formatCredit(account.creditUgx)}</Fact>
      <Fact label="After">{validAmount ? formatCredit(total) : "Enter an amount"}</Fact>
    </FactList>
    {validAmount && value < 0 && total < 0 && <FieldError>A deduction cannot leave a negative balance.</FieldError>}
    <CheckField><input type="checkbox" name="confirmed" required checked={confirmed} disabled={!valid || action.busy}
      onChange={event => setConfirmed(event.currentTarget.checked)} />I checked this correction.</CheckField>
  </CompactForm>;
}

export function UserDevicesTab({ devices, selectedIds, onSelectionChange }: {
  devices: readonly Device[]; selectedIds: readonly string[]; onSelectionChange: (ids: readonly string[]) => void;
}) {
  const selected = devices.filter(device => selectedIds.includes(device.id));
  return <TabBody data-user-devices>
    <MutedText role="status">{devices.length} of 2 active</MutedText>
    {devices.length > 1 && <SelectRecords count={devices.length} selected={selected.length} label="Device selection"
      onChange={checked => onSelectionChange(checked ? devices.map(device => device.id) : [])} />}
    {!devices.length ? <MutedText>No active devices</MutedText> : <RowList aria-label="Active devices">
      {devices.map((device, index) => <li key={device.id}><CheckableRow data-device-select={devices.length > 1 || undefined}>
        {devices.length > 1 && <SelectionControl label={`Select device ${index + 1}`} checked={selectedIds.includes(device.id)}
          onChange={checked => onSelectionChange(toggleId(selectedIds, device.id, checked))} />}
        <DeviceFact device={device} number={index + 1} />
      </CheckableRow></li>)}
    </RowList>}
  </TabBody>;
}

function DeviceFact({ device, number }: { device: Device; number: number }) {
  return <DeviceBody>
    <RowTitle>Device {number}</RowTitle>
    <RowMeta>Platform and browser unavailable</RowMeta>
    <RowMeta>{authCopy.deviceSignedIn} <EatTime at={device.createdAt} /></RowMeta>
    <RowMeta>Last activity <EatTime at={device.lastSeenAt} /></RowMeta>
  </DeviceBody>;
}

export function UserDeviceLogoutConfirmation({ devices, selectedIds }: { devices: readonly Device[]; selectedIds: readonly string[] }) {
  return <RowList aria-label={authCopy.devicesToLogout}>
    {devices.map((device, index) => selectedIds.includes(device.id) && <li key={device.id}><DeviceFact device={device} number={index + 1} /></li>)}
  </RowList>;
}

const ReadFeedback = styled.div`display: flex; flex-wrap: wrap; gap: var(--gh-spacing-2); align-items: center;`;
const SelectionRow = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-2);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
`;
const CheckTarget = styled.label`
  && { display: flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: var(--form-control-height);
    min-block-size: var(--form-control-height); padding-block: 0; }
  input:only-child { margin-inline: auto; }
`;
const CheckableRow = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; min-inline-size: 0;
  &:not(:has(input)) { grid-template-columns: minmax(0, 1fr); }
`;
const RowButton = styled(RecordItem)`
  display: grid; justify-content: stretch; inline-size: 100%; gap: var(--gh-spacing-0_5); text-align: start;
  [data-tone] { inline-size: max-content; max-inline-size: 100%; }
`;
const ReviewArea = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  [data-record-card] { block-size: auto; }
  [data-payment-review-scroll] { overflow: visible; min-block-size: 0; }
`;
const CreditFacts = styled(FactList)`
  > div { padding-inline: var(--gh-spacing-2); }
`;
const HistoryTitle = styled.h3`
  margin: 0; font-size: var(--gh-font-reading);
  > button { min-block-size: var(--form-control-height); inline-size: 100%; justify-content: space-between; }
  > button[aria-expanded="true"] > svg { transform: rotate(180deg); }
`;
const DeviceBody = styled.div`display: grid; gap: var(--gh-spacing-0_5); padding-block: var(--gh-spacing-2);`;
