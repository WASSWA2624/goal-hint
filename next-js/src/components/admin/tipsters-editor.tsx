"use client";

import { useId, useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { Panel, PanelBody, PanelHead, Segmented, StatGrid } from "@/components/admin/desk-styles";
import { TipsterManagement, TipsterSlipManagement } from "./tipster-management";
import { RecordFormDialog } from "./record-toolbar";
import { AppLoading } from "@/components/navigation/navigation-progress";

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
const CardList = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const Item = styled.article`display: grid; gap: var(--gh-spacing-2); min-inline-size: 0; padding: var(--gh-spacing-3); background: ${({ theme }) => theme.color.surfaceMuted};`;
const Facts = styled.dl`display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,var(--gh-size-56)),1fr)); gap: var(--gh-spacing-2); margin: 0;
  > div { min-inline-size: 0; } dt { color: ${({ theme }) => theme.color.mutedText}; font-size: ${({ theme }) => theme.typography.scale.secondary}; }
  dd { margin: 0; overflow-wrap: anywhere; }`;
const FormGrid = styled.div`display: grid; gap: var(--gh-spacing-3); grid-template-columns: repeat(auto-fit,minmax(min(100%,var(--gh-size-56)),1fr));`;
const Message = styled.p`color: ${({ theme }) => theme.color.mutedText};`;
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;

export function TipstersEditor({ initial }: { initial: Initial }) {
  const [data, setData] = useState(initial), [tab, setTab] = useState("Applications");
  const [payoutDecision, setPayoutDecision] = useState<{ payout: Payout; status: PayoutAction } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogId = useId(), formId = useId();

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

  return <Page aria-busy={busy || undefined}>
    <AppLoading active={busy} />
    {message && !payoutDecision && <Message role="status">{message}</Message>}
    {!data ? <Panel><PanelBody><p role="alert">Tipster records are temporarily unavailable.</p></PanelBody></Panel> : <>
      <Segmented role="tablist" aria-label="Tipster administration">{["Applications", "Payouts", "Settings", "Slip moderation"].map((item) =>
        <button key={item} type="button" role="tab" aria-selected={tab === item} data-selected={tab === item || undefined} onClick={() => setTab(item)}>{item}</button>)}</Segmented>
      {tab === "Applications" && <TipsterManagement />}

      {tab === "Payouts" && <Panel><PanelHead><h2>Open payout requests</h2></PanelHead><PanelBody><CardList>{data.payouts.map((payout) => <Item key={payout.id}>
        <strong>{payout.profile.application.nickname ?? "Tipster"} · ID {payout.profile.publicIdentity?.publicId ?? "Unavailable"} · {money(payout.amountUgx)}</strong>
        <Facts><div><dt>Recipient</dt><dd>{payout.provider} · {payout.recipient}</dd></div><div><dt>Status</dt><dd>{payout.status}</dd></div>
          <div><dt>Requested</dt><dd>{new Date(payout.requestedAt).toLocaleString("en-UG")}</dd></div></Facts>
        <ActionRow>{(payout.status === "requested" ? ["approved", "failed", "cancelled"] as const
          : payout.status === "approved" ? ["processing"] as const : ["paid", "failed"] as const).map((status, index) =>
          <Button key={status} type="button" variant={index ? "secondary" : "primary"} disabled={busy}
            onClick={() => { setMessage(null); setPayoutDecision({ payout, status }); }}>{payoutActions[status]}</Button>)}</ActionRow>
      </Item>)}{!data.payouts.length && <Message>No open payout requests need review.</Message>}</CardList></PanelBody></Panel>}

      {tab === "Settings" && <SettingsForm settings={data.settings} busy={busy} onSave={(settings) => void send({ action: "update-settings", settings })} />}
      {tab === "Slip moderation" && <TipsterSlipManagement />}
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
