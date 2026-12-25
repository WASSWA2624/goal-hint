"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import styled from "styled-components";
import { AccountPanel, AccountSectionActions } from "./account-workspace";
import { Button, ButtonLink, SelectInput, TextInput, TextLink } from "@/components/ui/controls";
import { displayMarketOddsPrice } from "@/domain/in-play-odds";
import { formatPhone, normalizePhone } from "@/domain/phone";
import { tipsterReferralPath, tipsterSlipReferralPath } from "@/domain/tipster-id";
import { media } from "@/styles/theme";

type Application = { status: string; nickname?: string | null; payoutProvider?: "mtn" | "airtel" | null; payoutPhone?: string | null;
  payoutAccountHolder?: string | null; payoutVerifiedAt?: string | null; decisionReason?: string | null };
type Dashboard = { application: Application; profile: { id: string } | null; drafts: { id: string; code: string; updatedAt: string }[];
  slips: { code: string; status: string; editable: boolean; buyerCount: number; priceUgx: number; totalOdds: number | null; selectionCount: number; publishedAt: string | null }[];
  earnings: { pendingUgx: number; availableUgx: number; paidOutUgx: number; reservedUgx: number } | null;
  payouts: { id: string; amountUgx: number; provider: string; status: string; requestedAt: string; transactionRef: string | null; reason: string | null }[];
  ledgerEntries?: { id: string; purchaseId: string | null; payoutId: string | null; kind: string; bucket: string; amountUgx: number; feeUgx: number; createdAt: string }[];
  allowance: { publishedToday: number; dailyLimit: number } | null };
type PurchasedSlip = { id: string; code: string; tipsterNickname: string; tipsterCode: string; amountUgx: number; purchasedAt: string | null;
  publishedAt: string | null; totalOdds: number | null; selectionCount: number; status: string; providerTransactionId: string | null; transactionRef: string | null };

const PanelStack = styled.div`display: grid; gap: ${({ theme }) => theme.space.md}; min-inline-size: 0;`;
const TabList = styled.div`display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1); border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const Tab = styled.button<{ $selected: boolean }>`
  min-block-size: var(--form-control-height); padding: var(--gh-spacing-1_5) var(--gh-spacing-3); border: 0;
  border-block-end: var(--gh-stroke-strong) solid ${({ theme, $selected }) => $selected ? theme.color.brand : "transparent"};
  color: ${({ theme, $selected }) => $selected ? theme.color.text : theme.color.mutedText}; background: transparent;
  font: inherit; font-weight: ${({ theme, $selected }) => $selected ? theme.typography.weight.bold : theme.typography.weight.medium}; cursor: pointer;
`;
const Grid = styled.div`display: grid; gap: var(--gh-spacing-3); grid-template-columns: repeat(auto-fit,minmax(min(100%,var(--gh-size-60)),1fr));`;
const Row = styled.li`display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--gh-spacing-2);
  padding-block: var(--gh-spacing-2); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const List = styled.ul`margin: 0; padding: 0; list-style: none;`;
const Muted = styled.p`color: ${({ theme }) => theme.color.mutedText};`;
const Fine = styled.p`font-size: ${({ theme }) => theme.typography.scale.secondary}; color: ${({ theme }) => theme.color.mutedText};`;
const FieldRow = styled.div`display: grid; gap: var(--gh-spacing-3); ${media.desktop} { grid-template-columns: repeat(2,minmax(0,1fr)); }`;
const formatUgx = (amount: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(amount)}`;

export function PurchasedTipsterSlips() {
  const [purchases, setPurchases] = useState<PurchasedSlip[] | null>(null);
  useEffect(() => {
    let active = true;
    fetch("/api/account/tipster?scope=purchases", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("Purchased slips are unavailable.");
      return response.json() as Promise<{ purchases: PurchasedSlip[] }>;
    }).then(value => { if (active) setPurchases(value.purchases); }).catch(() => { if (active) setPurchases([]); });
    return () => { active = false; };
  }, []);
  if (!purchases?.length) return null;
  return <AccountPanel title="My Purchased Slips"><List>{purchases.map(slip => <Row key={slip.id}>
    <span><strong>{slip.tipsterNickname} · Tipster ID {slip.tipsterCode}</strong><br />{slip.code} · {slip.selectionCount} selections · {slip.status}
      {slip.providerTransactionId && <><br />Flutterwave receipt {slip.providerTransactionId}</>}</span>
    <TextLink href={tipsterSlipReferralPath(slip.tipsterCode, slip.code)}>Open purchased slip</TextLink>
  </Row>)}</List></AccountPanel>;
}

async function post(body: Record<string, unknown>) {
  const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json() as { message?: string };
  if (!response.ok) throw new Error(value.message ?? "Unable to save this change.");
  return value as Record<string, unknown>;
}

export function TipsterAccount() {
  const [data, setData] = useState<Dashboard | null>(null), [tab, setTab] = useState("Overview"), [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [draftHref, setDraftHref] = useState<string | null>(null);
  const load = useCallback(async () => {
    const response = await fetch("/api/account/tipster", { cache: "no-store" });
    if (!response.ok) throw new Error("Tipster information is temporarily unavailable.");
    return await response.json() as Dashboard;
  }, []);
  useEffect(() => {
    let active = true;
    void load().then(value => { if (active) setData(value); })
      .catch((issue: unknown) => { if (active) setError(issue instanceof Error ? issue.message : "Unable to load Tipster details."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load]);

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    const fields = new FormData(event.currentTarget);
    const phone = normalizePhone(String(fields.get("payoutPhone") ?? ""));
    if (!phone) { setBusy(false); setError("Enter a valid Uganda mobile number."); return; }
    try {
      await post({ action: "apply", application: { nickname: fields.get("nickname"), payoutProvider: fields.get("payoutProvider"),
        payoutPhone: phone, payoutAccountHolder: fields.get("payoutAccountHolder") } });
      setData(await load()); setNotice("Tipster details saved.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to save Tipster details."); }
    finally { setBusy(false); }
  }

  async function requestPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    const amountUgx = Number(new FormData(event.currentTarget).get("amountUgx"));
    try { await post({ action: "request-payout", amountUgx }); setData(await load()); setNotice("Payout request submitted for review."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to request a payout."); }
    finally { setBusy(false); }
  }
  async function copySalesLink() {
    const slip = data?.slips.find(item => item.status === "published");
    if (!slip || !data?.profile) return;
    const url = new URL(tipsterSlipReferralPath(data.profile.id, slip.code), window.location.origin).toString();
    try { await navigator.clipboard.writeText(url); setNotice("Tipster Slip link copied."); }
    catch { setNotice(url); }
  }
  async function copyTipsterLink() {
    if (!data?.profile) return;
    const url = new URL(tipsterReferralPath(data.profile.id), window.location.origin).toString();
    try { await navigator.clipboard.writeText(url); setNotice("Tipster referral link copied."); }
    catch { setNotice(url); }
  }
  async function deleteDraft(id: string) {
    setBusy(true); setError(null); setNotice(null);
    try { await post({ action: "delete-draft", id }); setData(await load()); setNotice("Draft deleted."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to delete this draft."); }
    finally { setBusy(false); }
  }
  async function editPublishedSlip(code: string) {
    setBusy(true); setError(null); setNotice(null); setDraftHref(null);
    try {
      const result = await post({ action: "copy-slip-to-draft", code });
      setData(await load()); setDraftHref(`/en/builder?mode=manual&draft=${encodeURIComponent(String(result.id))}`);
      setNotice("A new draft was created. The original slip and buyer access are unchanged.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to create a draft copy."); }
    finally { setBusy(false); }
  }
  async function unpublishSlip(code: string) {
    if (!window.confirm("Unpublish this slip? It will stop appearing publicly and stop new sales. Existing buyers keep access.")) return;
    setBusy(true); setError(null); setNotice(null);
    try { await post({ action: "unpublish-slip", code }); setData(await load()); setNotice("Slip unpublished. Existing buyers keep access."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to unpublish this slip."); }
    finally { setBusy(false); }
  }
  async function deleteSlip(slip: Dashboard["slips"][number]) {
    const message = slip.buyerCount > 0
      ? "Delete this slip from public listings? Buyer and payment records will be preserved, and existing buyers will keep access."
      : "Delete this slip? If it has started or has fixture history, it will be archived and retained.";
    if (!window.confirm(message)) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await post({ action: "delete-slip", code: slip.code }); setData(await load());
      setNotice(result.archived === true ? "Slip archived. Existing buyer and payment records remain available." : "Slip deleted.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to delete this slip."); }
    finally { setBusy(false); }
  }

  if (!data) return <AccountPanel title="Tipster" aria-busy={loading || undefined}><p role={loading ? "status" : "alert"}>{error ?? "Loading Tipster details…"}</p></AccountPanel>;
  const application = data.application, approved = application?.status === "approved";
  if (!approved || !data.profile) return <AccountPanel title={application?.status === "pending" ? "Tipster application" : "Become a Tipster"} aria-busy={busy || undefined}>
    {application?.status === "pending" && <p role="status">Your application is waiting for admin review.</p>}
    {application?.status === "rejected" && <p role="alert">Application declined. {application.decisionReason ?? "You can update your details and reapply if applications are open."}</p>}
    {application?.status === "suspended" && <p role="alert">Tipster publishing is suspended. Contact support if you need help.</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice} {draftHref && <ButtonLink variant="secondary" href={draftHref}>Open draft</ButtonLink>}</p>}
    <Fine>Applications are free for now. Your payout phone and account holder details stay private and are shown only to you and authorized reviewers.</Fine>
    {application?.status !== "suspended" && <form onSubmit={submitApplication}>
      <FieldRow><TextInput name="nickname" label="Public nickname" minLength={2} maxLength={48} required defaultValue={application?.nickname ?? ""} />
        <SelectInput name="payoutProvider" label="Payout provider" required defaultValue={application?.payoutProvider ?? "mtn"}>
          <option value="mtn">MTN Mobile Money</option><option value="airtel">Airtel Money</option>
        </SelectInput>
        <TextInput name="payoutPhone" label="Payout phone number" type="tel" inputMode="tel" autoComplete="tel" required defaultValue={application?.payoutPhone ?? ""} />
        <TextInput name="payoutAccountHolder" label="Verified account holder name" autoComplete="name" minLength={2} maxLength={100} required defaultValue={application?.payoutAccountHolder ?? ""} />
      </FieldRow>
      <AccountSectionActions><Button type="submit" disabled={busy}>{busy ? "Saving…" : application?.status === "pending" ? "Update application" : "Apply to become a Tipster"}</Button></AccountSectionActions>
    </form>}
  </AccountPanel>;

  const earnings = data.earnings;
  return <PanelStack aria-busy={busy || undefined}>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice} {draftHref && <ButtonLink variant="secondary" href={draftHref}>Open draft</ButtonLink>}</p>}
    <AccountPanel title={`${application.nickname ?? "Tipster"} · ID ${data.profile.id}`}>
      <Grid><div><strong>Publication allowance</strong><p>{data.allowance?.publishedToday ?? 0} of {data.allowance?.dailyLimit ?? 3} published today</p></div>
        <div><strong>Payout details</strong><p>{application.payoutProvider?.toUpperCase()} · {application.payoutPhone ? formatPhone(application.payoutPhone) : "Not set"}</p>
          <Fine>{application.payoutVerifiedAt ? "Verified" : "Waiting for admin verification"}</Fine></div></Grid>
      <AccountSectionActions><ButtonLink href="/en/builder?mode=manual">Manual Build</ButtonLink>
        <Button type="button" variant="secondary" onClick={() => void copyTipsterLink()}>Copy Tipster referral link</Button>
        {data.slips.some(slip => slip.status === "published") && <Button type="button" variant="secondary" onClick={() => void copySalesLink()}>Copy latest sale link</Button>}</AccountSectionActions>
    </AccountPanel>
    <AccountPanel title="Public and payout details"><form onSubmit={submitApplication}>
      <FieldRow><TextInput name="nickname" label="Public nickname" minLength={2} maxLength={48} required defaultValue={application.nickname ?? ""} />
        <SelectInput name="payoutProvider" label="Payout provider" required defaultValue={application.payoutProvider ?? "mtn"}>
          <option value="mtn">MTN Mobile Money</option><option value="airtel">Airtel Money</option>
        </SelectInput>
        <TextInput name="payoutPhone" label="Payout phone number" type="tel" inputMode="tel" autoComplete="tel" required defaultValue={application.payoutPhone ?? ""} />
        <TextInput name="payoutAccountHolder" label="Verified account holder name" autoComplete="name" minLength={2} maxLength={100} required defaultValue={application.payoutAccountHolder ?? ""} />
      </FieldRow>
      {!application.payoutVerifiedAt && <Fine>Changed payout details must be reviewed again before withdrawals.</Fine>}
      <AccountSectionActions><Button type="submit" variant="secondary" disabled={busy}>{busy ? "Saving…" : "Save Tipster details"}</Button></AccountSectionActions>
    </form></AccountPanel>
    <AccountPanel>
      <TabList role="tablist" aria-label="Tipster dashboard">{["Overview", "Slips", "Earnings", "Payouts"].map((item) =>
        <Tab key={item} type="button" role="tab" aria-selected={tab === item} $selected={tab === item} onClick={() => setTab(item)}>{item}</Tab>)}</TabList>
      {tab === "Overview" && <><Grid><div><strong>Pending</strong><p>{formatUgx(earnings?.pendingUgx ?? 0)}</p></div><div><strong>Available / cleared</strong><p>{formatUgx(earnings?.availableUgx ?? 0)}</p></div><div><strong>Paid out</strong><p>{formatUgx(earnings?.paidOutUgx ?? 0)}</p></div></Grid>
        <Muted>Your individual slip sales and payout requests appear in the dashboard as they are confirmed.</Muted></>}
      {tab === "Slips" && <><p>{data.allowance?.publishedToday ?? 0} of {data.allowance?.dailyLimit ?? 3} published today.</p>
        <List>{data.drafts.map((draft) => <Row key={draft.id}><span>{draft.code} · draft updated {new Date(draft.updatedAt).toLocaleDateString("en-UG")}</span>
          <span><ButtonLink variant="quiet" href={`/en/builder?mode=manual&draft=${draft.id}`}>Edit draft</ButtonLink>
            <Button type="button" variant="quiet" disabled={busy} onClick={() => void deleteDraft(draft.id)}>Delete</Button></span></Row>)}</List>
        <List>{data.slips.map((slip) => <Row key={slip.code}><span>{slip.code} · {slip.selectionCount} selections · {slip.totalOdds == null ? "Odds unavailable" : displayMarketOddsPrice(String(slip.totalOdds))}</span>
          <span>{slip.priceUgx === 0 ? "Free" : formatUgx(slip.priceUgx)} · {slip.status} · {slip.buyerCount} buyers
            {slip.editable && <Button type="button" variant="quiet" disabled={busy} onClick={() => void editPublishedSlip(slip.code)}>Edit as draft</Button>}
            {slip.status === "published" && <Button type="button" variant="quiet" disabled={busy} onClick={() => void unpublishSlip(slip.code)}>Unpublish</Button>}
            <Button type="button" variant="quiet" disabled={busy} onClick={() => void deleteSlip(slip)}>Delete</Button></span></Row>)}</List>
        {!data.slips.length && <Muted>No published slips yet.</Muted>}</>}
      {tab === "Earnings" && <><Grid><div><strong>Pending</strong><p>{formatUgx(earnings?.pendingUgx ?? 0)}</p></div><div><strong>Available / cleared</strong><p>{formatUgx(earnings?.availableUgx ?? 0)}</p></div><div><strong>Paid out</strong><p>{formatUgx(earnings?.paidOutUgx ?? 0)}</p></div></Grid>
        <Fine>Processor fees are recorded when the provider exposes a verified fee; the current verification response does not return one.</Fine>
        <List>{(data.ledgerEntries ?? []).map(entry => <Row key={entry.id}><span>{entry.kind.replaceAll("-", " ")} · {entry.bucket} · {new Date(entry.createdAt).toLocaleDateString("en-UG")}</span>
          <strong>{entry.amountUgx < 0 ? "−" : ""}{formatUgx(Math.abs(entry.amountUgx))}</strong></Row>)}</List>
        {!data.ledgerEntries?.length && <Muted>No earnings entries yet.</Muted>}</>}
      {tab === "Payouts" && <><form onSubmit={requestPayout}><FieldRow><TextInput name="amountUgx" label="Amount in UGX" type="number" min="1" step="500" required />
        <div><strong>Cleared available</strong><p>{formatUgx(earnings?.availableUgx ?? 0)}</p></div></FieldRow>
        <AccountSectionActions><Button type="submit" disabled={busy || !application.payoutVerifiedAt || (earnings?.availableUgx ?? 0) <= 0}>Request payout</Button></AccountSectionActions></form>
        <List>{data.payouts.map((payout) => <Row key={payout.id}><span>{formatUgx(payout.amountUgx)} · {payout.status}</span>
          <span>{new Date(payout.requestedAt).toLocaleDateString("en-UG")}{payout.transactionRef ? ` · ${payout.transactionRef}` : ""}</span></Row>)}</List>
        {!data.payouts.length && <Muted>No payout requests yet.</Muted>}</>}
    </AccountPanel>
  </PanelStack>;
}
