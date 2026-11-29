"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import styled from "styled-components";
import { auditActionLabel } from "@/domain/admin-audit";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatPlanLength, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { formatPeriodEnd, subscriptionDayMs } from "@/domain/subscription-period";
import type { UserAccessHistory, UserAccessHistoryRow, UserAccessPeriod, UserAccessReset, UserAccessSummary, UserTrialAccess } from "@/domain/user-access";
import { createMessages } from "@/i18n/messages";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { ShowMore } from "@/components/ui/show-more";
import { appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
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
const label = { grant: "Grant Access", trial: "Adjust Trial", reset: "Reset Access Settings" } as const;
const pathFor = (accountId: string) => `/api/admin/users/${encodeURIComponent(accountId)}`;
const historyPath = (accountId: string) => `${pathFor(accountId)}?section=access-history`;
const dateText = (iso: string) => formatPeriodEnd(new Date(iso));
const historyKey = (row: UserAccessHistoryRow) => `${row.kind}:${row.id}`;

function DateValue({ value }: { value: string }) { return <time dateTime={value}>{dateText(value)}</time>; }

async function readHistoryResponse<T>(path: string, signal: AbortSignal, onUnauthorized: () => void): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal, headers: { Accept: "application/json" } });
  if (response.status === 401 && !signal.aborted) onUnauthorized();
  if (!response.ok) throw new Error("The account history could not be loaded.");
  const data = await response.json() as T;
  signal.throwIfAborted();
  return data;
}

type HistoryState = { revision: string; attempt: number; data: UserAccessHistory | null; failed: boolean };

export function UserAccess({ accountId, summary, action, active, onAdjustTrial, onSessionEnded }: { accountId: string; summary: UserAccessSummary;
  action: CodeAction; active: boolean; onAdjustTrial: () => void; onSessionEnded?: () => void }) {
  const id = useId(), desktop = useDesktopLayout(), router = useRouter();
  const [open, setOpen] = useState(false), [history, setHistory] = useState<HistoryState | null>(null), [attempt, setAttempt] = useState(0);
  const opened = active && open, revision = summary.asOf;
  const combined = opened && (history?.revision !== revision || history.attempt !== attempt);
  const continuation = useAppendRequest(`${accountId}:${revision}`, deadlineMs);
  const entries = history?.data?.rows ?? [];
  const cursor = history?.data?.next;
  const endSession = useEffectEvent(() => (onSessionEnded ?? router.refresh)());

  useEffect(() => {
    if (!combined) return;
    const controller = new AbortController();
    const clear = startRequestDeadline(controller, deadlineMs);
    let live = true;
    void readHistoryResponse<UserAccessHistory>(historyPath(accountId), controller.signal, () => endSession())
      .then(data => {
        if (live) setHistory({ revision, attempt, data, failed: false });
      }, () => {
        if (live) setHistory(previous => ({ revision, attempt, data: previous?.data ?? null, failed: true }));
      }).finally(clear);
    return () => { live = false; controller.abort(); clear(); };
  }, [accountId, attempt, combined, revision]);

  function append() {
    if (!cursor || combined) return;
    void continuation.append(async signal => {
      const next = await readHistoryResponse<UserAccessHistory>(`${historyPath(accountId)}&${new URLSearchParams(cursor)}`, signal, onSessionEnded ?? router.refresh);
      setHistory(previous => previous?.data && previous.revision === revision ? { ...previous,
        data: { rows: appendUniqueRecords(previous.data.rows, next.rows, historyKey), next: next.next } } : previous);
    });
  }

  const contents = <div id={`${id}-history`} aria-busy={combined || continuation.loading || undefined}>
    {combined && !entries.length && <MutedText>Loading access history…</MutedText>}
    {history?.failed && !combined && <SpreadRow><MutedText role="alert">Access history could not be loaded.</MutedText>
      <ActionButton type="button" onClick={() => setAttempt(value => value + 1)}>Retry</ActionButton></SpreadRow>}
    {!combined && !history?.failed && !entries.length && <MutedText>No access history.</MutedText>}
    {!!entries.length && <RowList>{entries.map(row => <AccessHistoryItem key={historyKey(row)} row={row} action={action}
      userPath={pathFor(accountId)} canManage={summary.canManage} />)}</RowList>}
    <FullWidthLoadMore hasMore={!!cursor} onShowMore={append} messages={messages} loading={continuation.loading}
      disabled={combined || history?.failed === true} failed={continuation.failed} label="Load More" loadingLabel="Loading More…" />
  </div>;

  const period = summary.current;
  return <TabBody data-user-access-summary>
    <FactList>
      <div><dt>Paid Access</dt><dd><Badge $tone={summary.paidAccess === "on" ? "good" : "muted"}>{summary.paidAccess === "on" ? "On" : "Off"}</Badge></dd></div>
      <div><dt>Current access</dt><dd>{period ? <PeriodName period={period} /> : "No issued access"}</dd></div>
      {period && <><div><dt>Period</dt><dd><DateValue value={period.startsAt} /> to <DateValue value={period.endsAt} /></dd></div>
        <div><dt>Time left</dt><dd>{formatPlanLength(period.daysLeft)}</dd></div></>}
      <div><dt>Free trial</dt><dd><SpreadRow><span>{trialLabels[summary.trial.state]}{summary.trial.endsAt && summary.trial.state === "active"
        && <> until <DateValue value={summary.trial.endsAt} /></>}</span>
        {summary.trial.canAdjust && <ActionButton type="button" disabled={action.busy} aria-haspopup="dialog" onClick={onAdjustTrial}>Adjust Trial</ActionButton>}</SpreadRow></dd></div>
    </FactList>
    {summary.paidAccess === "off" && <MutedText>Eligible signed-in members have premium access. Purchases and new renewals are paused.</MutedText>}
    {!!summary.queued.length && <RowList aria-label="Queued access periods">{summary.queued.map(row => <RecordRow key={row.id}>
      <div><RowTitle><PeriodName period={row} /> <Badge $tone="warning">Queued</Badge></RowTitle><PeriodDates period={row} /></div>
    </RecordRow>)}</RowList>}
    {summary.queuedMore && <MutedText>More queued periods are available in history.</MutedText>}
    <div><ActionButton type="button" onClick={() => setOpen(value => !value)}
      {...desktop ? { "aria-expanded": opened, "aria-controls": `${id}-history` } : { "aria-haspopup": "dialog" as const }}>
      {desktop && opened ? "Hide History" : "View History"}</ActionButton></div>
    {desktop ? opened && contents : <UserReviewDialog open={opened} title="Access History" onClose={() => setOpen(false)}>{contents}</UserReviewDialog>}
  </TabBody>;
}

function PeriodName({ period }: { period: UserAccessPeriod }) {
  return <>{period.sourceLabel}{period.planName !== period.sourceLabel && period.planName !== "Manual" ? ` · ${period.planName}` : ""}</>;
}

function PeriodDates({ period }: { period: UserAccessPeriod }) {
  return <RowMeta><DateValue value={period.startsAt} /> to <DateValue value={period.endsAt} /></RowMeta>;
}

function AccessHistoryItem({ row, action, userPath, canManage }: { row: UserAccessHistoryRow; action: CodeAction; userPath: string; canManage: boolean }) {
  if (row.kind === "event") return <RecordRow><div><RowTitle>{auditActionLabel(row.action)}</RowTitle>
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

export function UserAccessDialog({ mode, accountId, summary, plans, action, onClose, onConflict, onSessionEnded }: { mode: UserAccessDialogMode; accountId: string;
  summary: UserAccessSummary; plans: readonly SubscriptionPlanView[]; action: CodeAction; onClose: () => void;
  onConflict?: () => void; onSessionEnded?: () => void }) {
  const id = useId(), router = useRouter(), path = pathFor(accountId);
  const grant = mode === "grant", trial = mode === "trial", reset = mode === "reset";
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [days, setDays] = useState(String(trial ? Math.max(summary.trial.days, 1) : plans[0]?.durationDays ?? 1));
  const [trialMode, setTrialMode] = useState<"adjust" | "end" | "disable">("adjust");
  const [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false), [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewResult, setPreviewResult] = useState<{ attempt: number; preview: UserAccessReset | null } | null>(null);
  const retry = useRef<{ fingerprint: string; id: string } | null>(null);
  const previewLoading = reset && previewResult?.attempt !== previewAttempt;
  const preview = previewLoading ? null : previewResult?.preview;
  const wholeDays = /^\d+$/u.test(days) && Number(days) >= 1 && Number(days) <= 366;
  const canApply = summary.canManage && confirmed && !!reason.trim() && (grant ? wholeDays : trial ?
    summary.trial.canAdjust && (trialMode !== "adjust" || wholeDays) : !!preview && !preview.tooMany && (preview.overrideDays !== null || !!preview.grants.length));
  const starts = summary.grantAfter ?? summary.asOf;
  const grantEnd = wholeDays ? new Date(+new Date(starts) + Number(days) * subscriptionDayMs).toISOString() : null;
  const trialEnd = wholeDays ? new Date(Math.max(+new Date(summary.asOf), +new Date(summary.trial.startsAt) + Number(days) * subscriptionDayMs)).toISOString() : null;
  const endSession = useEffectEvent(() => (onSessionEnded ?? router.refresh)());

  useEffect(() => {
    if (!reset) return;
    let live = true;
    const controller = new AbortController(), clear = startRequestDeadline(controller, deadlineMs);
    void readHistoryResponse<{ preview: UserAccessReset }>(`${historyPath(accountId)}&view=reset`, controller.signal, () => endSession())
      .then(data => { if (live) setPreviewResult({ attempt: previewAttempt, preview: data.preview }); },
        () => { if (live) setPreviewResult({ attempt: previewAttempt, preview: null }); }).finally(clear);
    return () => { live = false; controller.abort(); clear(); };
  }, [accountId, previewAttempt, reset]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canApply || action.busy) return;
    const common = { reason: reason.trim(), confirmed: true };
    let body: unknown;
    if (grant) {
      const selection = { ...common, days: Number(days), after: summary.grantAfter, ...(planId ? { planId } : {}) };
      const fingerprint = JSON.stringify(selection);
      if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, id: crypto.randomUUID() };
      body = { action: "grant-access", ...selection, requestId: retry.current.id };
    } else if (trial) {
      body = { action: "adjust-trial", ...common, days: trialMode === "adjust" ? Number(days) : trialMode === "end" ? 0 : -1,
        version: summary.trial.version };
    } else body = { action: "reset-access", ...common, version: preview?.version };
    const result = await action.send(path, body, grant ? "Access grant confirmed." : trial ? "Trial allowance updated." : "Access settings reset.");
    if (result.ok) onClose();
    else if (result.status === 409) {
      setConfirmed(false);
      if (reset) setPreviewAttempt(value => value + 1);
      onConflict?.();
    }
  }

  return <UserReviewDialog open title={label[mode]} busy={action.busy} onClose={onClose} footer={<>
    <ActionButton type="button" disabled={action.busy} onClick={onClose}>Cancel</ActionButton>
    <ActionButton type="submit" form={id} $variant="primary" disabled={!canApply || action.busy}>Confirm</ActionButton>
  </>}>
    <form id={id} method="post" action={path} onSubmit={submit}>
      <FormStack>
        {grant && <FieldBlock label="Plan"><select name="plan" value={planId} disabled={action.busy} onChange={event => {
          const selected = event.currentTarget.value;
          setPlanId(selected); setDays(String(plans.find(plan => plan.id === selected)?.durationDays ?? 1)); setConfirmed(false);
        }}>{plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}<option value="">Custom access</option></select></FieldBlock>}
        {trial && <><MutedText>The allowance starts on <DateValue value={summary.trial.startsAt} />. Changes apply only to this account.</MutedText>
          <FieldBlock label="Trial action"><select value={trialMode} disabled={action.busy} onChange={event => {
            const next = event.currentTarget.value;
            if (next === "adjust" || next === "end" || next === "disable") setTrialMode(next);
            setConfirmed(false);
          }}><option value="adjust">Set total allowance</option><option value="end">Set remaining allowance to zero</option>
            <option value="disable">Disable trial</option></select></FieldBlock></>}
        {(grant || trial && trialMode === "adjust") && <FieldBlock label={grant ? "Duration in days" : "Total trial days"}>
          <input type="number" inputMode="numeric" min={1} max={366} required value={days} disabled={action.busy}
            onChange={event => { setDays(event.currentTarget.value); setConfirmed(false); }} />
        </FieldBlock>}
        {grantEnd && grant && <MutedText>{summary.grantAfter ? "Scheduled access" : "Estimated access"} from <DateValue value={starts} /> to <DateValue value={grantEnd} />.</MutedText>}
        {trialEnd && trial && trialMode === "adjust" && <MutedText>Proposed end <DateValue value={trialEnd} />.</MutedText>}
        {trial && trialMode !== "adjust" && <MutedText>Any active trial ends on confirmation.</MutedText>}
        {reset && <><AppLoading active={previewLoading} /><div aria-busy={previewLoading || undefined}>
          {previewLoading ? <MutedText>Checking access overrides…</MutedText> : !preview ? <SpreadRow>
            <MutedText role="alert">The reset preview could not be loaded.</MutedText>
            <ActionButton type="button" onClick={() => setPreviewAttempt(value => value + 1)}>Retry</ActionButton></SpreadRow>
            : <ResetPreview preview={preview} />}
          {!!preview && <ActionButton type="button" disabled={action.busy} onClick={() => {
            setConfirmed(false); action.clearFeedback(); setPreviewAttempt(value => value + 1);
          }}>Check Again</ActionButton>}
        </div></>}
        {(!reset || preview && !preview.tooMany && (preview.overrideDays !== null || preview.grants.length > 0)) && <>
          <FieldBlock label="Reason"><input maxLength={200} required value={reason} disabled={action.busy}
            onChange={event => { setReason(event.currentTarget.value); setConfirmed(false); }} /></FieldBlock>
          <CheckField><input type="checkbox" required checked={confirmed} disabled={action.busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
            <span>I reviewed this change.</span></CheckField>
        </>}
        {action.message && <ActionNotices action={action} />}
      </FormStack>
    </form>
  </UserReviewDialog>;
}

function ResetPreview({ preview }: { preview: UserAccessReset }) {
  if (preview.tooMany) return <MutedText role="alert">Too many grants to confirm at once. Review individual grants in Access History.</MutedText>;
  if (preview.overrideDays === null && !preview.grants.length) return <MutedText>No resettable access overrides.</MutedText>;
  return <ResetDetails>
    {preview.overrideDays !== null && <MutedText>Clear individual trial setting ({preview.overrideDays === -1 ? "disabled" : `${preview.overrideDays} days`}).
      {preview.trialEndAfterReset && <> The active trial ends <DateValue value={preview.trialEndAfterReset} />.</>}</MutedText>}
    {!!preview.grants.length && <><MutedText>Revoke {preview.grants.length} {preview.grants.length === 1 ? "administrator grant" : "administrator grants"}.</MutedText>
      <RowList>{preview.grants.map(period => <RecordRow key={period.id}><div><RowTitle>{period.planName} · {period.reference}</RowTitle>
        <PeriodDates period={period} /></div></RecordRow>)}</RowList></>}
    <MutedText>Payment, referral and consumed trial records are retained.</MutedText>
  </ResetDetails>;
}

const FullWidthLoadMore = styled(ShowMore)`
  justify-items: stretch;
  > button { inline-size: 100%; }
`;
const ResetDetails = styled.div`display: grid; gap: var(--gh-spacing-2);`;
