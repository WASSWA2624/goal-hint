"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import styled from "styled-components";
import { auditActionLabel } from "@/domain/admin-audit";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatPlanLength, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { formatPeriodEnd, subscriptionDayMs } from "@/domain/subscription-period";
import { trialEndTime, trialOperations, type TrialOperation, type UserAccessHistory, type UserAccessHistoryRow,
  type UserAccessPeriod, type UserAccessSummary, type UserTrialAccess } from "@/domain/user-access";
import { createMessages } from "@/i18n/messages";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { ShowMore } from "@/components/ui/show-more";
import { AppendResponseError, appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { ActionButton, Badge, CheckField, FieldBlock, FormStack } from "./admin-form";
import { ActionNotices, CodeActions, type CodeAction } from "./code-tools";
import { FactList, RowList, RowMeta, RowTitle } from "./desk-styles";
import { UserReviewDialog } from "./user-review-dialog";
import { MutedText, RecordRow, SpreadRow, TabBody } from "./user-styles";

const messages = createMessages("en");
const deadlineMs = 8_000;
const trialLabels: Record<UserTrialAccess["state"], string> = { active: "Active", available: "Available", expired: "Expired",
  disabled: "Disabled", ineligible: "Ineligible", forfeited: "Unused offer forfeited" };
const periodTones = { active: "good", queued: "warning", expired: "muted", revoked: "muted" } as const;
const label = { grant: "Grant Access", trial: "Manage Free Trial" } as const;
const operationLabels = { adjust: "Adjust existing trial", restart: "Start new trial", end: "End trial" } satisfies Record<TrialOperation, string>;
const operationHistoryLabels = { adjust: "Free trial adjusted", restart: "New free trial started", end: "Free trial ended" };
const pathFor = (accountId: string) => `/api/admin/users/${encodeURIComponent(accountId)}`;
const historyPath = (accountId: string) => `${pathFor(accountId)}?section=access-history`;
const dateText = (iso: string) => formatPeriodEnd(new Date(iso));
const historyKey = (row: UserAccessHistoryRow) => `${row.kind}:${row.id}`;

function DateValue({ value }: { value: string }) { return <time dateTime={value}>{dateText(value)}</time>; }

async function readHistoryResponse<T>(path: string, signal: AbortSignal, onUnauthorized: () => void): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal, headers: { Accept: "application/json" } });
  if (response.status === 401 && !signal.aborted) onUnauthorized();
  if (!response.ok) throw new AppendResponseError(response.status);
  const data = await response.json() as T;
  signal.throwIfAborted();
  return data;
}

type HistoryState = { revision: string; attempt: number; data: UserAccessHistory | null; failed: boolean };

export function UserAccess({ accountId, summary, action, active, onSessionEnded }: { accountId: string; summary: UserAccessSummary;
  action: CodeAction; active: boolean; onSessionEnded?: () => void }) {
  const id = useId(), router = useRouter();
  const [history, setHistory] = useState<HistoryState | null>(null), [attempt, setAttempt] = useState(0);
  const [requestedOverride, setRequestedOverride] = useState<boolean>();
  const revision = summary.asOf;
  const refreshing = active && (history?.revision !== revision || history.attempt !== attempt);
  const scope = `${accountId}:${revision}`;
  const continuation = useAppendRequest(active ? scope : null, deadlineMs);
  const entries = history?.data?.rows ?? [];
  const cursor = history?.data?.next;
  const endSession = useEffectEvent(() => (onSessionEnded ?? router.refresh)());

  useEffect(() => {
    if (!refreshing) return;
    const controller = new AbortController();
    const clear = startRequestDeadline(controller, deadlineMs);
    let live = true;
    void readHistoryResponse<UserAccessHistory>(historyPath(accountId), controller.signal, () => endSession())
      .then(data => {
        if (live) setHistory(previous => ({ revision, attempt, data: refreshHistory(previous?.data, data), failed: false }));
      }, () => {
        if (live) setHistory(previous => ({ revision, attempt, data: previous?.data ?? null, failed: true }));
      }).finally(clear);
    return () => { live = false; controller.abort(); clear(); };
  }, [accountId, attempt, refreshing, revision]);

  function append() {
    if (!active || !cursor || refreshing) return;
    void continuation.append(async signal => {
      const next = await readHistoryResponse<UserAccessHistory>(`${historyPath(accountId)}&${new URLSearchParams(cursor)}`, signal, onSessionEnded ?? router.refresh);
      setHistory(previous => previous?.data && previous.revision === revision ? { ...previous,
        data: { rows: appendUniqueRecords(previous.data.rows, next.rows, historyKey), next: next.next } } : previous);
    });
  }

  async function saveOverride() {
    if (requestedOverride === undefined || !summary.canManagePaidAccessOverride || action.busy) return;
    const reply = await action.send(pathFor(accountId), { action: "set-paid-access-override", enabled: requestedOverride },
      requestedOverride ? "Paid Access is on for this user." : "This user now follows the global Paid Access setting.");
    if (reply.ok) setRequestedOverride(undefined);
  }

  const contents = <HistorySection aria-labelledby={`${id}-history`} aria-busy={refreshing || continuation.loading || undefined}>
    <h3 id={`${id}-history`}>Access History</h3>
    <AppLoading active={refreshing && !entries.length} />
    {refreshing && !entries.length && <MutedText>Loading access history…</MutedText>}
    {history?.failed && !refreshing && <SpreadRow><MutedText role="alert">Access history could not be loaded.</MutedText>
      <ActionButton type="button" onClick={() => setAttempt(value => value + 1)}>Retry</ActionButton></SpreadRow>}
    {!refreshing && !history?.failed && !entries.length && <MutedText>No access history.</MutedText>}
    {!!entries.length && <RowList>{entries.map(row => <AccessHistoryItem key={historyKey(row)} row={row} action={action}
      userPath={pathFor(accountId)} canManage={summary.canManage} />)}</RowList>}
    <ShowMore hasMore={active && !!cursor} onShowMore={append} messages={messages} loading={continuation.loading} scope={scope}
      disabled={refreshing || history?.failed === true} failed={continuation.failed} retryable={continuation.retryable} label="Load More" loadingLabel="Loading More…" />
  </HistorySection>;

  const period = summary.current, globalMode = summary.globalPaidAccess === "on" ? "On" : "Off";
  return <TabBody data-user-access-summary>
    <FactList>
      <div data-user-paid-access><dt id={`${id}-paid-access-label`}>Paid Access</dt><dd>
        <SpreadRow>
          <Badge $tone={summary.paidAccess === "on" ? "good" : "muted"}>{summary.paidAccess === "on" ? "On" : "Off"}</Badge>
          <ActionButton type="button" aria-haspopup="dialog" aria-describedby={`${id}-paid-access-label ${id}-paid-access-policy`}
            disabled={!summary.canManagePaidAccessOverride || action.busy} onClick={() => {
              action.clearFeedback();
              setRequestedOverride(!summary.paidAccessOverride);
            }}>{summary.paidAccessOverride ? "Follow global setting" : "Turn on for this user"}</ActionButton>
        </SpreadRow>
        <RowMeta id={`${id}-paid-access-policy`}>{summary.paidAccessOverride ? `User override · Global setting ${globalMode}`
          : `Follows global setting (${globalMode})`}</RowMeta>
      </dd></div>
      <div><dt>Current access</dt><dd>{period ? <PeriodName period={period} /> : "No issued access"}</dd></div>
      {period && <><div><dt>Period</dt><dd><DateValue value={period.startsAt} /> to <DateValue value={period.endsAt} /></dd></div>
        <div><dt>Time left</dt><dd>{formatPlanLength(period.daysLeft)}</dd></div></>}
      <div><dt>Free trial</dt><dd><TrialState trial={summary.trial} /></dd></div>
    </FactList>
    {!!summary.queued.length && <RowList aria-label="Queued access periods">{summary.queued.map(row => <RecordRow key={row.id}>
      <div><RowTitle><PeriodName period={row} /> <Badge $tone="warning">Queued</Badge></RowTitle><PeriodDates period={row} /></div>
    </RecordRow>)}</RowList>}
    {summary.queuedMore && <MutedText>More queued periods are available in history.</MutedText>}
    {contents}
    {requestedOverride !== undefined && <UserReviewDialog open busy={action.busy} onClose={() => setRequestedOverride(undefined)}
      title={requestedOverride ? "Turn on Paid Access for this user?" : "Follow the global Paid Access setting?"} footer={<>
        <ActionButton type="button" disabled={action.busy} onClick={() => setRequestedOverride(undefined)}>Cancel</ActionButton>
        <ActionButton type="button" $variant="primary" disabled={!summary.canManagePaidAccessOverride || action.busy}
          onClick={() => void saveOverride()}>{requestedOverride ? "Turn on Paid Access" : "Use global setting"}</ActionButton>
      </>}>
      <MutedText>{requestedOverride ? "This user will need an active access period for paid features, even when the global setting is off."
        : `This user will follow the global Paid Access setting, which is currently ${globalMode}.`}</MutedText>
      {summary.globalPaidAccess === "off" && <MutedText>{requestedOverride
        ? "Any enabled wallet auto-renewal can resume for this user."
        : "Wallet auto-renewal pauses for this user while Paid Access is off."}</MutedText>}
      {action.message && <ActionNotices action={action} />}
    </UserReviewDialog>}
  </TabBody>;
}

function refreshHistory(previous: UserAccessHistory | null | undefined, latest: UserAccessHistory): UserAccessHistory {
  const last = latest.rows.at(-1);
  const overlap = last && previous ? previous.rows.findIndex(row => historyKey(row) === historyKey(last)) : -1;
  if (overlap < 0 || !latest.next || !previous || overlap === previous.rows.length - 1) return latest;
  return { rows: appendUniqueRecords(latest.rows, previous.rows.slice(overlap + 1), historyKey), next: previous.next };
}

function TrialState({ trial }: { trial: UserTrialAccess }) {
  return <>{trialLabels[trial.state]}{trial.endsAt && trial.state === "active" && <> until <DateValue value={trial.endsAt} /></>}</>;
}

function PeriodName({ period }: { period: UserAccessPeriod }) {
  return <>{period.sourceLabel}{period.planName !== period.sourceLabel && period.planName !== "Manual" ? ` · ${period.planName}` : ""}</>;
}

function PeriodDates({ period }: { period: UserAccessPeriod }) {
  return <RowMeta><DateValue value={period.startsAt} /> to <DateValue value={period.endsAt} /></RowMeta>;
}

function AccessHistoryItem({ row, action, userPath, canManage }: { row: UserAccessHistoryRow; action: CodeAction; userPath: string; canManage: boolean }) {
  if (row.kind === "event") return <RecordRow><div><RowTitle>{row.trialOperation ? operationHistoryLabels[row.trialOperation] : auditActionLabel(row.action)}</RowTitle>
    <RowMeta><DateValue value={row.at} /> · {row.actor}{row.reason && <> · {row.reason}</>}</RowMeta>
    {row.startsAt && row.endsAt && <RowMeta><DateValue value={row.startsAt} /> to <DateValue value={row.endsAt} /></RowMeta>}
    {row.action === "code_extended" && row.days !== undefined && <RowMeta>Added {formatPlanLength(row.days)}</RowMeta>}
  </div></RecordRow>;
  const period = row.period;
  return <RecordRow><div><RowTitle><PeriodName period={period} /> · {period.reference} <Badge $tone={periodTones[period.status]}>{period.status}</Badge></RowTitle>
    <PeriodDates period={period} /><RowMeta>Recorded <DateValue value={row.at} /> · {row.actor}{row.reason && <> · {row.reason}</>}</RowMeta>
  </div>{canManage && period.status !== "revoked" && <CodeActions code={period} action={action} userPath={userPath} />}</RecordRow>;
}

export type UserAccessDialogMode = keyof typeof label;

export function UserAccessDialog({ mode, accountId, summary, plans, action, onClose, onConflict }: { mode: UserAccessDialogMode; accountId: string;
  summary: UserAccessSummary; plans: readonly SubscriptionPlanView[]; action: CodeAction; onClose: () => void;
  onConflict?: () => void }) {
  const id = useId(), path = pathFor(accountId);
  const grant = mode === "grant", trial = summary.trial;
  const available: Record<TrialOperation, boolean> = { adjust: trial.canAdjust, restart: trial.canRestart, end: trial.canEnd };
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [days, setDays] = useState(String(grant ? plans[0]?.durationDays ?? 1 : Math.max(trial.days, 1)));
  const [trialMode, setTrialMode] = useState<TrialOperation>(() => trialOperations.find(operation => available[operation]) ?? "end");
  const [previewTime, setPreviewTime] = useState(Date.now);
  const [reason, setReason] = useState(""), [reviewed, setReviewed] = useState("");
  const retry = useRef<{ fingerprint: string; id: string } | null>(null);
  const count = /^\d+$/u.test(days) ? Number(days) : NaN;
  const trialDays = trialMode === "end" ? 0 : count;
  const ending = trialDays === 0;
  const starts = summary.grantAfter ?? new Date(previewTime).toISOString();
  const grantEnd = count >= 1 && count <= 366 ? new Date(Date.parse(starts) + count * subscriptionDayMs).toISOString() : null;
  const trialStart = trialMode === "restart" && !ending ? previewTime : Date.parse(trial.startsAt);
  const trialEnd = ending ? trial.endsAt ? Math.min(Date.parse(trial.endsAt), previewTime) : previewTime : trialEndTime(trialStart, trialDays);
  const selection = grant
    ? { action: "grant-access", days: count, after: summary.grantAfter, ...(planId ? { planId } : {}) }
    : { action: "manage-trial", operation: ending ? "end" : trialMode, days: trialDays, version: trial.version };
  const fingerprint = JSON.stringify({ ...selection, reason: reason.trim() });
  const confirmed = reviewed === fingerprint;
  const valid = summary.canManage && (grant ? grantEnd !== null
    : available[trialMode] && (ending ? available.end : trialEnd !== null) && !!reason.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || !confirmed || action.busy) return;
    if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, id: crypto.randomUUID() };
    const result = await action.send(path, { ...selection, ...(reason.trim() ? { reason: reason.trim() } : {}),
      confirmed: true, requestId: retry.current.id }, grant ? "Access grant confirmed." : ending ? "Free trial ended." : "Free trial updated.");
    if (result.ok) onClose();
    else if (result.status === 409) {
      setReviewed("");
      setPreviewTime(Date.now());
      onConflict?.();
    }
  }

  return <UserReviewDialog open title={label[mode]} busy={action.busy} onClose={onClose} footer={<>
    <ActionButton type="button" disabled={action.busy} onClick={onClose}>Cancel</ActionButton>
    <ActionButton type="submit" form={id} $variant="primary" disabled={!valid || !confirmed || action.busy}>Confirm</ActionButton>
  </>}>
    <form id={id} method="post" action={path} onSubmit={submit}>
      <FormStack>
        {grant && <FieldBlock label="Plan"><select name="plan" value={planId} disabled={action.busy} onChange={event => {
          const selected = event.currentTarget.value;
          setPlanId(selected); setDays(String(plans.find(plan => plan.id === selected)?.durationDays ?? 1)); setReviewed("");
        }}>{plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}<option value="">Custom access</option></select></FieldBlock>}
        {!grant && <>
          <MutedText>Current trial · <TrialState trial={trial} /></MutedText>
          <TrialActions disabled={action.busy}>
            <legend>Trial action</legend>
            {trialOperations.map(operation => <CheckField key={operation}>
              <input type="radio" name="trial-operation" value={operation} checked={trialMode === operation} disabled={!available[operation]}
                onChange={() => { setTrialMode(operation); setPreviewTime(Date.now()); setReviewed(""); }} />
              <span>{operationLabels[operation]}</span>
            </CheckField>)}
          </TrialActions>
          {trialMode === "adjust" && <MutedText>Set the total duration from the original start. Enter 0 to end the trial.</MutedText>}
          {trialMode === "restart" && <MutedText>The new trial starts at confirmation. Enter 0 to end the trial.</MutedText>}
        </>}
        {(grant || trialMode !== "end") && <FieldBlock label={grant ? "Duration in days" : "Total trial days"}>
          <input type="number" inputMode="numeric" min={grant ? 1 : 0} {...(grant ? { max: 366 } : {})} step={1} required value={days} disabled={action.busy}
            onChange={event => { setDays(event.currentTarget.value); setReviewed(""); }} />
        </FieldBlock>}
        {grantEnd && grant && <MutedText>{summary.grantAfter ? "Scheduled access" : "Estimated access"} from <DateValue value={starts} /> to <DateValue value={grantEnd} />.</MutedText>}
        {!grant && (trialEnd === null ? (days && <MutedText role="status">Enter a whole number of days within the supported storage and date range.</MutedText>)
          : <FactList aria-label="Trial preview">
            <div><dt>{trialMode === "restart" && !ending ? "Estimated start" : "Original start"}</dt><dd><PreviewDate value={trialStart} /></dd></div>
            <div><dt>{trialMode === "restart" || ending && trial.state === "active" ? "Estimated end" : "End"}</dt><dd><PreviewDate value={trialEnd} /></dd></div>
            {ending && <div><dt>Result</dt><dd>Free trial disabled on confirmation</dd></div>}
            {!ending && trialEnd <= previewTime && <div><dt>Result</dt><dd>Expired</dd></div>}
          </FactList>)}
        <FieldBlock label={grant ? "Reason (optional)" : "Reason"}><input maxLength={200} required={!grant} value={reason} disabled={action.busy}
          onChange={event => { setReason(event.currentTarget.value); setReviewed(""); }} /></FieldBlock>
        <CheckField><input type="checkbox" required checked={confirmed} disabled={action.busy}
          onChange={event => setReviewed(event.currentTarget.checked ? fingerprint : "")} />
          <span>I reviewed this change.</span></CheckField>
        {action.message && <ActionNotices action={action} />}
      </FormStack>
    </form>
  </UserReviewDialog>;
}

const previewDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kampala", dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
function PreviewDate({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{previewDate.format(value)} EAT</time>;
}

const HistorySection = styled.section`
  display: grid; align-content: start; gap: var(--gh-spacing-2); min-inline-size: 0;
  h3 { margin: 0; font-size: var(--gh-font-subheading); }
`;
const TrialActions = styled.fieldset`
  display: grid; gap: var(--gh-spacing-1); min-inline-size: 0; margin: 0; padding: 0; border: 0;
  legend { margin-block-end: var(--gh-spacing-1); font-weight: var(--gh-weight-medium); }
`;
