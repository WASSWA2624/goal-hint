"use client";

import { useId, useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { Panel, PanelBody, PanelHead, StatGrid, FactList } from "@/components/admin/desk-styles";
import { TipsterAdminToolbar, TipsterManagement, TipsterSlipManagement, type TipsterSection } from "./tipster-management";
import { RecordFormDialog } from "./record-toolbar";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { CanonicalRecordList } from "./canonical-record-list";
import { RecordBack, RecordBody, RecordCard, RecordDetailHead, RecordDetails, RecordEmpty, RecordFeedback, RecordFooter,
  RecordScroll, RecordWorkspace, useRecordView } from "./record-workspace";

type Payout = { id: string; amountUgx: number; recipient: string; provider: string; status: string; requestedAt: Date;
  transactionRef: string | null; reason: string | null; profile: { publicIdentity: { publicId: string } | null; accountId: string; application: { nickname: string | null } } };
type Settings = { applicationsEnabled: boolean; reapplicationEnabled: boolean; applicationFeeUgx: number; freeAccessPolicy: string;
  dailyPublishLimit: number; minimumPriceUgx: number; priceIncrementUgx: number; maximumPriceUgx: number;
  tipsterShareBasisPoints: number; clearingDays: number; minimumPayoutUgx: number };
type Initial = { payouts: Payout[]; settings: Settings } | null;
const payoutActions = {
  approved: "Approve", processing: "Start processing", paid: "Confirm paid", failed: "Mark failed", cancelled: "Cancel request",
} as const;
type PayoutAction = keyof typeof payoutActions;

const Page = styled.div`display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;`;
const ActionRow = styled.div`display: flex; flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-2);`;
const FormGrid = styled.div`display: grid; gap: var(--gh-spacing-3); grid-template-columns: repeat(auto-fit,minmax(min(100%,var(--gh-size-56)),1fr));`;
const Message = styled.p`color: ${({ theme }) => theme.color.mutedText};`;
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;

export function TipstersEditor({ initial }: { initial: Initial }) {
  const [data, setData] = useState(initial), [tab, setTab] = useState<TipsterSection>("Applications");
  const [payoutDecision, setPayoutDecision] = useState<{ payout: Payout; status: PayoutAction } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedPayoutId, setSelectedPayoutId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogId = useId(), formId = useId(), payoutView = useRecordView();

  async function load() {
    setBusy(true);
    try {
      const [payoutsResponse, settingsResponse] = await Promise.all([
        fetch("/api/admin/tipsters?scope=payouts&status=open", { cache: "no-store" }),
        fetch("/api/admin/tipsters?scope=settings", { cache: "no-store" }),
      ]);
      if (!payoutsResponse.ok || !settingsResponse.ok) throw new Error("Unable to refresh tipster records.");
      const [payoutBody, settingsBody] = await Promise.all([payoutsResponse.json(), settingsResponse.json()]);
      setData({ payouts: payoutBody.payouts, settings: settingsBody.settings });
    } finally { setBusy(false); }
  }

  async function send(body: Record<string, unknown>) {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/admin/tipsters", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to save this review.");
      if (payoutDecision) { setSelectedPayoutId(null); payoutView.closeDetail(); }
      setPayoutDecision(null);
      await load(); setMessage("Tipster records updated.");
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : "Unable to save this review."); }
    finally { setBusy(false); }
  }

  function submitPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !payoutDecision) return;
    const fields = new FormData(event.currentTarget);
    void send({ action: "review-payout", id: payoutDecision.payout.id, status: payoutDecision.status,
      ...(fields.has("reason") && { reason: fields.get("reason") }),
      ...(fields.has("transactionRef") && { transactionRef: fields.get("transactionRef") }) });
  }

  const payout = data?.payouts.find(item => item.id === selectedPayoutId) ?? null;
  const actionsForPayout = (item: Payout): PayoutAction[] => item.status === "requested" ? ["approved", "failed", "cancelled"]
    : item.status === "approved" ? ["processing"] : ["paid", "failed"];

  return <Page aria-busy={busy || undefined}>
    <AppLoading active={busy} />
    {message && !payoutDecision && tab !== "Payouts" && <Message role="status">{message}</Message>}
    {!data ? <Panel><PanelBody><p role="alert">Tipster records are temporarily unavailable.</p></PanelBody></Panel> : <>
      {tab === "Applications" && <TipsterManagement onSectionChange={setTab} onSettings={() => setTab("Settings")} />}

      {tab === "Payouts" && <RecordWorkspace $compact $detailOpen={payoutView.detailOpen} aria-busy={busy || undefined}>
        <TipsterAdminToolbar section="Payouts" onSectionChange={setTab} onSettings={() => setTab("Settings")} />
        <RecordFeedback>{message && !payoutDecision && <p role="status">{message}</p>}</RecordFeedback>
        <CanonicalRecordList label="Payouts" items={data.payouts} identify={item => item.id}
          summary={item => ({ title: `${item.profile.application.nickname ?? "Tipster"} · ${money(item.amountUgx)}`,
            label: `${item.profile.application.nickname ?? "Tipster"} payout`, detail: `${item.provider} · ${item.status} · ${item.recipient}` })}
          count={data.payouts.length} busy={busy} page={1} hasMore={false} onPage={() => undefined}
          onOpen={(item, event) => { setSelectedPayoutId(item.id); payoutView.openDetail(event.currentTarget); }} />
        <RecordDetails>{payout ? <RecordCard><RecordScroll>
          <RecordDetailHead><RecordBack onClick={payoutView.closeDetail}>Payouts</RecordBack><h2>{payout.profile.application.nickname ?? "Tipster"} · {money(payout.amountUgx)}</h2></RecordDetailHead>
          <RecordBody><FactList><div><dt>Tipster ID</dt><dd>{payout.profile.publicIdentity?.publicId ?? "Unavailable"}</dd></div>
            <div><dt>Recipient</dt><dd>{payout.provider} · {payout.recipient}</dd></div><div><dt>Status</dt><dd>{payout.status}</dd></div>
            <div><dt>Requested</dt><dd>{new Date(payout.requestedAt).toLocaleString("en-UG")}</dd></div>
            <div><dt>Transaction reference</dt><dd>{payout.transactionRef ?? "—"}</dd></div><div><dt>Reason</dt><dd>{payout.reason ?? "—"}</dd></div>
          </FactList></RecordBody>
        </RecordScroll><RecordFooter>{actionsForPayout(payout).map((status, index) => <Button key={status} type="button"
          variant={index ? "secondary" : "primary"} disabled={busy}
          onClick={() => { setMessage(null); setPayoutDecision({ payout, status }); }}>{payoutActions[status]}</Button>)}</RecordFooter></RecordCard>
          : <RecordEmpty>{data.payouts.length ? "Select a payout request." : "No open payout requests need review."}</RecordEmpty>}</RecordDetails>
      </RecordWorkspace>}

      {tab === "Settings" && <TipsterAdminToolbar section={tab} onSectionChange={setTab} onSettings={() => setTab("Settings")} />}
      {tab === "Settings" && <SettingsForm settings={data.settings} busy={busy} onSave={(settings) => void send({ action: "update-settings", settings })} />}
      {tab === "Slip moderation" && <TipsterSlipManagement onSectionChange={setTab} onSettings={() => setTab("Settings")} />}
    </>}
    {payoutDecision && <RecordFormDialog id={dialogId} title={payoutActions[payoutDecision.status]} busy={busy} formId={formId}
      onClose={() => { if (!busy) { setPayoutDecision(null); setMessage(null); } }} submitLabel="Confirm">
      <form id={formId} onSubmit={submitPayout}>
        <p>{payoutDecision.payout.profile.application.nickname ?? "Tipster"} · {money(payoutDecision.payout.amountUgx)}</p>
        {payoutDecision.status === "paid" && <TextInput name="transactionRef" label="Confirmed provider transaction reference" required maxLength={64} />}
        {(payoutDecision.status === "failed" || payoutDecision.status === "cancelled") && <TextInput name="reason" label="Reason" required maxLength={500} />}
        {message && <Message role="alert">{message}</Message>}
      </form>
    </RecordFormDialog>}
  </Page>;
}
function SettingsForm({ settings, busy, onSave }: { settings: Settings; busy: boolean; onSave: (value: Record<string, unknown>) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    onSave({ applicationsEnabled: form.get("applicationsEnabled") === "on", reapplicationEnabled: form.get("reapplicationEnabled") === "on",
      freeAccessPolicy: form.get("freeAccessPolicy"), dailyPublishLimit: Number(form.get("dailyPublishLimit")), minimumPriceUgx: Number(form.get("minimumPriceUgx")),
      priceIncrementUgx: Number(form.get("priceIncrementUgx")), maximumPriceUgx: Number(form.get("maximumPriceUgx")), clearingDays: Number(form.get("clearingDays")),
      minimumPayoutUgx: Number(form.get("minimumPayoutUgx")) });
  }
  return <Panel><PanelHead><h2>Tipster policy</h2></PanelHead><PanelBody>
    <StatGrid $columns={3}><div><dt>Application charge</dt><dd>{money(settings.applicationFeeUgx)} (not collected)</dd></div>
      <div><dt>Tipster gross share</dt><dd>{settings.tipsterShareBasisPoints / 100}%</dd></div><div><dt>Platform gross share</dt><dd>{100 - settings.tipsterShareBasisPoints / 100}%</dd></div></StatGrid>
    <form onSubmit={submit}>
      <FormGrid><label><input type="checkbox" name="applicationsEnabled" defaultChecked={settings.applicationsEnabled} /> Applications enabled</label>
        <label><input type="checkbox" name="reapplicationEnabled" defaultChecked={settings.reapplicationEnabled} /> Reapplication enabled</label>
        <SelectInput name="freeAccessPolicy" label="Free slip access" defaultValue={settings.freeAccessPolicy}><option value="members">Signed-in members</option><option value="public">Public visitors</option></SelectInput>
        <TextInput name="dailyPublishLimit" label="Published slips per Kampala day" type="number" min="1" max="100" required defaultValue={settings.dailyPublishLimit} />
        <TextInput name="minimumPriceUgx" label="Minimum slip price (UGX)" type="number" min="0" required defaultValue={settings.minimumPriceUgx} />
        <TextInput name="priceIncrementUgx" label="Supported price increment (UGX)" type="number" min="1" required defaultValue={settings.priceIncrementUgx} />
        <TextInput name="maximumPriceUgx" label="Maximum slip price (UGX)" type="number" min="0" required defaultValue={settings.maximumPriceUgx} />
        <TextInput name="clearingDays" label="Earnings clearing days" type="number" min="0" max="365" required defaultValue={settings.clearingDays} />
        <TextInput name="minimumPayoutUgx" label="Minimum payout (UGX)" type="number" min="0" required defaultValue={settings.minimumPayoutUgx} />
      </FormGrid><ActionRow><Button type="submit" disabled={busy}>Save policy</Button></ActionRow>
    </form>
  </PanelBody></Panel>;
}
