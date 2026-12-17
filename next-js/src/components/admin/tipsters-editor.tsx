"use client";

import { useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { DeskHead, DeskTitle, Panel, PanelBody, PanelHead, Segmented, StatGrid } from "@/components/admin/desk-styles";

type Application = { id: string; accountId: string; status: string; nickname: string | null; payoutProvider: string | null;
  payoutPhone: string | null; payoutAccountHolder: string | null; payoutVerifiedAt: Date | null; submittedAt: Date | null;
  decidedAt: Date | null; decisionReason: string | null; account: { phone: string | null; createdAt: Date }; profile: { publicIdentity: { publicId: string } | null } | null };
type Payout = { id: string; amountUgx: number; recipient: string; provider: string; status: string; requestedAt: Date;
  transactionRef: string | null; reason: string | null; profile: { publicIdentity: { publicId: string } | null; accountId: string; application: { nickname: string | null } } };
type Settings = { applicationsEnabled: boolean; reapplicationEnabled: boolean; applicationFeeUgx: number; freeAccessPolicy: string;
  dailyPublishLimit: number; minimumPriceUgx: number; priceIncrementUgx: number; maximumPriceUgx: number;
  tipsterShareBasisPoints: number; clearingDays: number; minimumPayoutUgx: number };
type Initial = { applications: Application[]; payouts: Payout[]; settings: Settings } | null;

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
  const [data, setData] = useState(initial), [tab, setTab] = useState("Applications"), [status, setStatus] = useState("pending");
  const [reason, setReason] = useState(""), [transactionRef, setTransactionRef] = useState(""), [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(applicationStatus = status) {
    setBusy(true);
    try {
      const [applicationsResponse, payoutsResponse, settingsResponse] = await Promise.all([
        fetch(`/api/admin/tipsters?scope=applications&status=${encodeURIComponent(applicationStatus)}`, { cache: "no-store" }),
        fetch("/api/admin/tipsters?scope=payouts&status=open", { cache: "no-store" }),
        fetch("/api/admin/tipsters?scope=settings", { cache: "no-store" }),
      ]);
      if (!applicationsResponse.ok || !payoutsResponse.ok || !settingsResponse.ok) throw new Error("Unable to refresh tipster records.");
      const [applicationBody, payoutBody, settingsBody] = await Promise.all([applicationsResponse.json(), payoutsResponse.json(), settingsResponse.json()]);
      setData({ applications: applicationBody.applications, payouts: payoutBody.payouts, settings: settingsBody.settings });
    } finally { setBusy(false); }
  }

  async function send(body: Record<string, unknown>) {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/admin/tipsters", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to save this review.");
      await load(); setMessage("Tipster records updated.");
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : "Unable to save this review."); }
    finally { setBusy(false); }
  }

  return <Page aria-busy={busy || undefined}>
    <DeskHead><DeskTitle><h1>Tipsters</h1><p>Review applications, payouts and publication policies.</p></DeskTitle></DeskHead>
    {message && <Message role="status">{message}</Message>}
    {!data ? <Panel><PanelBody><p role="alert">Tipster records are temporarily unavailable.</p></PanelBody></Panel> : <>
      <Segmented role="tablist" aria-label="Tipster administration">{["Applications", "Payouts", "Settings", "Slip moderation"].map((item) =>
        <button key={item} type="button" role="tab" aria-selected={tab === item} data-selected={tab === item || undefined} onClick={() => setTab(item)}>{item}</button>)}</Segmented>
      {tab === "Applications" && <Panel><PanelHead><h2>Applications</h2><SelectInput label="Status" value={status} onChange={(event) => {
        const next = event.currentTarget.value; setStatus(next); void load(next).catch(() => setMessage("Unable to refresh applications."));
      }}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="suspended">Suspended</option></SelectInput></PanelHead>
        <PanelBody><CardList>{data.applications.map((application) => <Item key={application.id}>
          <strong>{application.nickname ?? "Unnamed applicant"}{application.profile?.publicIdentity ? ` · ID ${application.profile.publicIdentity.publicId}` : ""}</strong>
          <Facts><div><dt>Account phone</dt><dd>{application.account.phone ?? "Unavailable"}</dd></div>
            <div><dt>Payout provider and phone</dt><dd>{application.payoutProvider ?? "—"} · {application.payoutPhone ?? "—"}</dd></div>
            <div><dt>Account holder</dt><dd>{application.payoutAccountHolder ?? "—"}</dd></div>
            <div><dt>Payout verification</dt><dd>{application.payoutVerifiedAt ? new Date(application.payoutVerifiedAt).toLocaleString("en-UG") : "Not verified"}</dd></div>
            <div><dt>Applied</dt><dd>{application.submittedAt ? new Date(application.submittedAt).toLocaleString("en-UG") : "—"}</dd></div>
            <div><dt>Status</dt><dd>{application.status}{application.decisionReason ? ` · ${application.decisionReason}` : ""}</dd></div>
          </Facts>
          <TextInput label="Decision reason" value={reason} onChange={(event) => setReason(event.currentTarget.value)} maxLength={500} />
          <ActionRow>{application.status === "pending" && <>
            <Button disabled={busy} onClick={() => void send({ action: "review-application", id: application.id, status: "approved" })}>Approve</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "review-application", id: application.id, status: "rejected", reason })}>Reject</Button>
          </>}{application.status === "approved" && <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "review-application", id: application.id, status: "suspended", reason })}>Suspend</Button>}
            {application.status === "suspended" && <Button disabled={busy} onClick={() => void send({ action: "review-application", id: application.id, status: "approved" })}>Restore publishing</Button>}
            {!application.payoutVerifiedAt && application.payoutPhone && <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "review-application", id: application.id, status: "verify-payout" })}>Verify payout details</Button>}
          </ActionRow></Item>)}{!data.applications.length && <Message>No {status} applications.</Message>}</CardList></PanelBody></Panel>}

      {tab === "Payouts" && <Panel><PanelHead><h2>Open payout requests</h2></PanelHead><PanelBody><CardList>{data.payouts.map((payout) => <Item key={payout.id}>
        <strong>{payout.profile.application.nickname ?? "Tipster"} · ID {payout.profile.publicIdentity?.publicId ?? "Unavailable"} · {money(payout.amountUgx)}</strong>
        <Facts><div><dt>Recipient</dt><dd>{payout.provider} · {payout.recipient}</dd></div><div><dt>Status</dt><dd>{payout.status}</dd></div>
          <div><dt>Requested</dt><dd>{new Date(payout.requestedAt).toLocaleString("en-UG")}</dd></div></Facts>
        <TextInput label="Reason or provider transaction reference" value={payout.status === "processing" ? transactionRef : reason}
          onChange={(event) => payout.status === "processing" ? setTransactionRef(event.currentTarget.value) : setReason(event.currentTarget.value)} maxLength={500} />
        <ActionRow>{payout.status === "requested" && <><Button disabled={busy} onClick={() => void send({ action: "review-payout", id: payout.id, status: "approved" })}>Approve</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "review-payout", id: payout.id, status: "failed", reason })}>Mark failed</Button>
          <Button variant="quiet" disabled={busy} onClick={() => void send({ action: "review-payout", id: payout.id, status: "cancelled", reason })}>Cancel request</Button></>}
          {payout.status === "approved" && <Button disabled={busy} onClick={() => void send({ action: "review-payout", id: payout.id, status: "processing" })}>Start processing</Button>}
          {payout.status === "processing" && <><Button disabled={busy || !transactionRef.trim()} onClick={() => void send({ action: "review-payout", id: payout.id, status: "paid", transactionRef })}>Confirm paid</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "review-payout", id: payout.id, status: "failed", reason })}>Mark failed</Button></>}</ActionRow>
      </Item>)}{!data.payouts.length && <Message>No open payout requests need review.</Message>}</CardList></PanelBody></Panel>}

      {tab === "Settings" && <SettingsForm settings={data.settings} busy={busy} onSave={(settings) => void send({ action: "update-settings", settings })} />}
      {tab === "Slip moderation" && <SlipModeration busy={busy} onSave={(body) => void send(body)} />}
    </>}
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

function SlipModeration({ busy, onSave }: { busy: boolean; onSave: (value: Record<string, unknown>) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    onSave({ action: "moderate-slip", code: form.get("code"), status: form.get("status"), reason: form.get("reason") });
  }
  return <Panel><PanelHead><h2>Published slip moderation</h2></PanelHead><PanelBody><p>Moderation hides a published slip from the public feed and keeps its original publication snapshot.</p>
    <form onSubmit={submit}>
      <FormGrid><TextInput name="code" label="Slip code" required minLength={6} maxLength={24} />
        <SelectInput name="status" label="Action"><option value="hidden">Hide</option><option value="suspended">Suspend</option><option value="published">Restore visibility</option></SelectInput>
        <TextInput name="reason" label="Reason" maxLength={500} /></FormGrid><ActionRow><Button type="submit" disabled={busy}>Save moderation action</Button></ActionRow>
    </form></PanelBody></Panel>;
}
