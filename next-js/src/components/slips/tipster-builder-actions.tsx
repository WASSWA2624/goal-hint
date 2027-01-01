"use client";

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import styled from "styled-components";
import { getAdminSessionSnapshot, getMemberSessionSnapshot, getServerAdminSessionSnapshot, getServerMemberSessionSnapshot,
  hasConfirmedMemberSession, subscribeMemberSession } from "@/components/members/member-session";
import { getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { Button, ButtonLink, TextInput } from "@/components/ui/controls";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { LockIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { Inline } from "@/components/ui/layout";
import { controlRow } from "@/components/ui/control-layout";
import { media } from "@/styles/theme";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { builderHref } from "@/domain/navigation";
import { accountSectionHref } from "@/domain/account-navigation";
import { memberAuthPath } from "@/domain/member-navigation";
import { displayMarketOddsPrice } from "@/domain/in-play-odds";
import { eligiblePrice, totalTipsterOdds } from "@/domain/tipster-slips";
import { manageBetCodesAiEditorJson } from "@/domain/manage-bet-codes-ai-editor";
import { tipsterMarketCatalogue } from "@/domain/tipster-market-catalogue";
import type { BuiltSlip } from "@/domain/slip-builder";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { CriteriaPanel } from "./slip-styles";
import type { SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { BookmakerLogo, SlipBookmakerCodesDialog, type GeneratedBookingCode } from "./slip-bookmaker-codes";
import { SlipAiEditorCopyButton } from "./slip-ai-editor-copy-button";

export type BuilderPick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  country?: string | null; marketFamily: SlipMarketFamily; outcome: string; line: number | null; oddsDecimal: string | null; probability?: number | null; defaultBookmakerPrice?: true };

type PublisherAccount = {
  role: "publisher";
  profile: { id: string; publishingDisabled: boolean };
  allowance: { publishedToday: number; dailyLimit: number };
  pricing: { minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number };
};
type PrivateAccount = { role: "private"; profile: null };
type Account = PublisherAccount | PrivateAccount;
const Access = createContext<{ account: Account; published: (count: number) => void } | null>(null);
export function useBuilderPublisherAccess() { return useContext(Access)?.account.role === "publisher"; }
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;
const DraftFooter = styled.footer`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  padding: var(--gh-spacing-1_5);
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  background: ${({ theme }) => theme.color.surfaceMuted};
  container: tipster-draft-footer / inline-size;
`;
const AccountSummary = styled.div`
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;
  gap: var(--gh-spacing-1) var(--gh-spacing-2); min-inline-size: 0;
  > span { color: ${({ theme }) => theme.color.mutedText}; }
  ${media.desktop} {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
    font-size: var(--gh-font-secondary);
    > * { white-space: nowrap; }
    > strong { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
  }
`;
const PrivateSummary = styled.div`
  display: flex; align-items: center; gap: var(--gh-spacing-1_5);
  svg { color: ${({ theme }) => theme.color.link}; }
`;
const FooterControls = styled.div`
  ${controlRow}
  display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1_5); min-inline-size: 0;
  > [data-control-field] { flex: 1 1 var(--gh-size-40); min-inline-size: 0; }
  > button { flex: 1 0 auto; white-space: nowrap; }
  ${media.desktop} {
    display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto auto;
    gap: var(--gh-spacing-1);
    > [data-control-field] { min-inline-size: 0; }
    > button { min-inline-size: 0; }
    @container tipster-draft-footer (max-width: ${({ theme }) => theme.viewport[36]}) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      > [data-control-field] { grid-column: 1 / -1; }
      && > button { inline-size: 100%; justify-content: center; padding-inline: var(--gh-spacing-1); font-size: var(--gh-font-body); }
    }
    @container tipster-draft-footer (min-width: ${({ theme }) => theme.viewport[28]}) and (max-width: ${({ theme }) => theme.viewport[36]}) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      > [data-control-field] { grid-column: 1 / -1; }
    }
    &&[data-private-slip-controls] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
`;
const FooterDetails = styled.div`
  display: grid; gap: var(--gh-spacing-1); min-inline-size: 0;
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
`;

function getBuilderSessionIdentity() {
  if (!hasConfirmedMemberSession()) return null;
  const phone = getMemberSessionSnapshot();
  if (getAdminSessionSnapshot()) return `administrator:${phone ?? "session"}`;
  return phone ? `member:${phone}` : null;
}
const getServerBuilderSessionIdentity = () => {
  const phone = getServerMemberSessionSnapshot();
  return getServerAdminSessionSnapshot() ? `administrator:${phone ?? "session"}` : phone ? `member:${phone}` : null;
};

function builderAccount(value: unknown): Account | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (result.role === "private" && result.profile === null) return { role: "private", profile: null };
  const profile = result.profile as Record<string, unknown> | null;
  const allowance = result.allowance as Record<string, unknown> | null;
  const pricing = result.pricing as Record<string, unknown> | null;
  if (result.role !== "publisher" || !profile || typeof profile.id !== "string" || typeof profile.publishingDisabled !== "boolean"
    || !allowance || !Number.isSafeInteger(allowance.publishedToday) || !Number.isSafeInteger(allowance.dailyLimit)
    || !pricing || !Number.isSafeInteger(pricing.minimumPriceUgx) || !Number.isSafeInteger(pricing.maximumPriceUgx)
    || !Number.isSafeInteger(pricing.priceIncrementUgx)) return null;
  return { role: "publisher", profile: { id: profile.id, publishingDisabled: profile.publishingDisabled },
    allowance: { publishedToday: allowance.publishedToday as number, dailyLimit: allowance.dailyLimit as number },
    pricing: { minimumPriceUgx: pricing.minimumPriceUgx as number, maximumPriceUgx: pricing.maximumPriceUgx as number,
      priceIncrementUgx: pricing.priceIncrementUgx as number } };
}

export function BuilderAccess({ manualSelected, children }: { manualSelected: boolean; children: ReactNode }) {
  const sessionIdentity = useSyncExternalStore(subscribeMemberSession, getBuilderSessionIdentity, getServerBuilderSessionIdentity);
  const [accountState, setAccountState] = useState<{ identity: string | null; account: Account | null }>({ identity: null, account: null });
  const [requestState, setRequestState] = useState<{ identity: string | null; loading: boolean; failed: boolean }>(
    { identity: null, loading: true, failed: false });
  const account = accountState.identity === sessionIdentity ? accountState.account : null;
  const loading = requestState.identity !== sessionIdentity || requestState.loading;
  const failed = requestState.identity === sessionIdentity && requestState.failed;
  useEffect(() => {
    let active = true, running = false, retryCount = 0;
    let requestController: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let rolloverTimer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      if (!active || running) return;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      running = true;
      const controller = new AbortController();
      requestController = controller;
      const deadline = setTimeout(() => controller.abort(), 12_000);
      let shouldRetry = false;
      try {
        const response = await fetch("/api/account/tipster?scope=builder", { cache: "no-store", credentials: "same-origin",
          headers: { Accept: "application/json" }, signal: controller.signal });
        if ([401, 403].includes(response.status)) {
          if (active && !controller.signal.aborted) {
            setAccountState({ identity: sessionIdentity, account: null });
            setRequestState({ identity: sessionIdentity, loading: false, failed: false });
          }
          return;
        }
        if (!response.ok) throw new Error("Tipster access is unavailable.");
        const account = builderAccount(await response.json());
        if (!account) throw new Error("Tipster access returned an invalid response.");
        if (active && !controller.signal.aborted) {
          setAccountState({ identity: sessionIdentity, account });
          setRequestState({ identity: sessionIdentity, loading: false, failed: false });
        }
      } catch {
        if (active && requestController === controller) {
          setRequestState({ identity: sessionIdentity, loading: false, failed: true });
          shouldRetry = true;
        }
      } finally {
        clearTimeout(deadline);
        if (requestController === controller) requestController = null;
        running = false;
        if (shouldRetry && active) {
          const delay = Math.min(30_000, 1_000 * 2 ** Math.min(retryCount++, 5));
          retryTimer = setTimeout(() => { retryTimer = undefined; void refresh(); }, delay);
        }
      }
    }
    const rollover = () => {
      const now = Date.now();
      const day = getReportingDate(utcInstantFromEpochMilliseconds(now));
      rolloverTimer = setTimeout(() => { void refresh(); rollover(); }, getReportingDayBounds(day).endExclusive - now);
    };
    rollover();
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      requestController?.abort();
      clearTimeout(retryTimer); clearTimeout(rolloverTimer);
      window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh);
    };
  }, [sessionIdentity]);
  function published(count: number) {
    setAccountState(current => current.identity === sessionIdentity && current.account?.role === "publisher"
      ? { ...current, account: { ...current.account, allowance: { ...current.account.allowance,
        publishedToday: Math.max(count, current.account.allowance.publishedToday) } } } : current);
  }
  const availableAccount = account ?? (failed && sessionIdentity ? { role: "private" as const, profile: null } : null);
  return <Access.Provider value={availableAccount && { account: availableAccount, published }}>
    <UnderlinedTabs label="Builder mode" tabs={[
      { href: builderHref(), label: "Auto Build", active: !manualSelected },
      { href: `${builderHref()}?mode=manual`, label: "Manual Build", active: manualSelected },
    ]} />
    {!manualSelected ? children : availableAccount ? children : loading ? <AppLoading /> : <CriteriaPanel>
      <h2>Sign in to use Manual Build</h2><p>Saved slips stay private unless you have Tipster publishing access.</p>
      <ButtonLink href={memberAuthPath("login", `${builderHref()}?mode=manual`)}>Sign in</ButtonLink>
    </CriteriaPanel>}
  </Access.Provider>;
}

async function post(body: Record<string, unknown>, path = "/api/account/tipster") {
  let response: Response, result: { message?: string };
  try {
    response = await fetch(path, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    result = await response.json() as { message?: string };
  } catch (issue) {
    console.error("Tipster request failed", issue);
    throw new Error("Unable to reach Tipster services. Please retry.");
  }
  if (!response.ok) throw new Error(result.message ?? "Unable to save this draft.");
  return result as Record<string, unknown>;
}


/** Each generated combination and the editable Manual slip own independent draft state. */
export function useTipsterDraft(locale: string, initialPicks: BuilderPick[], initialDraftId?: string) {
  const access = useContext(Access);
  const marketDialogId = useId();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState(initialPicks);
  const [price, setPrice] = useState(0);
  const [draftId, setDraftId] = useState(initialDraftId ?? null);
  const [draftDirty, setDraftDirty] = useState(!initialDraftId);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<number | null>(null);
  const [draftCode, setDraftCode] = useState<string | null>(null);
  const [bookmakerCodes, setBookmakerCodes] = useState<SlipBookmakerCodeView[]>([]);
  const [partialExclusions, setPartialExclusions] = useState<Record<string, string>>({});
  const [codesDirty, setCodesDirty] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [publishedHref, setPublishedHref] = useState<string | null>(null);
  const totalOdds = useMemo(() => totalTipsterOdds(picks.map(pick => pick.oddsDecimal)), [picks]);
  if (!access) throw new Error("Builder actions require a signed-in account.");
  const { account, published } = access;
  const publisherAccount = account.role === "publisher" ? account : null;
  const publisher = publisherAccount !== null;
  const totalOddsLabel = totalOdds ? displayMarketOddsPrice(totalOdds) : (picks.some(pick => pick.oddsDecimal === null) && picks.some(pick => pick.oddsDecimal !== null)
    ? "Partial odds" : "Unavailable");
  const publishedToday = publisherAccount?.allowance.publishedToday ?? 0;
  const dailyLimit = publisherAccount?.allowance.dailyLimit ?? 0;
  const priceIsValid = publisherAccount ? eligiblePrice(price, publisherAccount.pricing) : true;
  const publishDisabled = !publisherAccount || busy || publisherAccount.profile.publishingDisabled || !picks.length || !priceIsValid || publishedToday >= dailyLimit;
  const countLabel = `${picks.length} ${picks.length === 1 ? "selection" : "selections"}`;
  const excludedPicks = picks.filter(pick => partialExclusions[pick.fixtureId]);
  const exclusionsNotice = excludedPicks.length > 0 && <FooterDetails role="status" aria-label="Excluded matches">
    <strong>Excluded matches</strong>
    {excludedPicks.map(pick => <span key={pick.fixtureId} role="img"
      aria-label={`${pick.homeTeam} vs ${pick.awayTeam}: ${partialExclusions[pick.fixtureId]}`} title={partialExclusions[pick.fixtureId]}>
      {pick.homeTeam} vs {pick.awayTeam} *
    </span>)}
  </FooterDetails>;
  function draftPayload() {
    return { priceUgx: price, selections: picks.map(({ fixtureId, marketFamily, outcome, line, defaultBookmakerPrice }) =>
      ({ fixtureId, marketFamily, outcome, line, ...(defaultBookmakerPrice && { defaultBookmakerPrice }) })) };
  }
  const codesPayload = () => codesDirty ? { codes: bookmakerCodes.map(({ id, code }) => ({ bookmakerId: id, code })) } : {};
  const copySlip = <SlipAiEditorCopyButton getJson={bookmaker => manageBetCodesAiEditorJson(bookmaker, picks.map(pick => ({
    country: pick.country ?? null, league: pick.competition, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam, kickoffAt: pick.kickoffAt,
    marketFamily: pick.marketFamily, selection: pick.outcome, oddsDecimal: pick.oddsDecimal,
  })))} />;

  async function submit(confirm = false) {
    if (submitting.current || !picks.length || confirm && (!publisher || publishDisabled)) return;
    submitting.current = true;
    setBusy(true); setError(null); setNotice(null);
    try {
      const saved = publisher
        ? await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload(), ...codesPayload() })
        : await post({ action: "save", ...(draftId ? { id: draftId } : {}), selections: draftPayload().selections, ...codesPayload() }, "/api/account/private-slips");
      setCodesDirty(false);
      setDraftId(String(saved.id));
      if (publisher) setDraftCode(String(saved.code));
      setDraftDirty(false);
      const savedAt = typeof saved.updatedAt === "string" ? Date.parse(saved.updatedAt) : NaN;
      setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      if (Array.isArray(saved.selections)) setPicks((saved.selections as BuilderPick[]).map(selection => ({ ...selection,
        probability: picks.find(pick => pick.fixtureId === selection.fixtureId && pick.marketFamily === selection.marketFamily && pick.outcome === selection.outcome)?.probability ?? null })));
      if (Array.isArray(saved.codes)) setBookmakerCodes(saved.codes as SlipBookmakerCodeView[]);
      if (!confirm) {
        setNotice(publisher ? "Draft saved. Prices and fixture eligibility are refreshed from the server."
          : "Private slip saved. Only your account can view it.");
        return;
      }
      const result = await post({ action: "publish", id: saved.id, confirmed: true });
      const code = String(result.code); setDraftId(null); setDraftUpdatedAt(null); setDraftCode(code); setPicks([]); setBookmakerCodes([]); setCodesDirty(false);
      setPublishedHref(`/en/slips?source=tipster&slip=${encodeURIComponent(code)}`);
      setNotice("Slip published.");
      published(Number(result.publishedToday));
      setPublishReviewOpen(false);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Unable to save this slip.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function copyShareLink() {
    if (!draftCode || !draftCode.startsWith("TS")) return;
    const url = new URL(`/en/slips?source=tipster&slip=${draftCode}`, window.location.origin).toString();
    try { await navigator.clipboard.writeText(url); setNotice("Slip link copied."); } catch { setNotice(url); }
  }

  async function generateBookingCode(bookmaker: import("@/domain/bookmaker-codes").BookmakerOption, requestId: string, verifyIntent?: string) {
    if (submitting.current) throw new Error("The slip is busy. Try again shortly.");
    submitting.current = true;
    setBusy(true);
    try {
      const result = await post({ action: "generate-booking-code", bookmakerKey: bookmaker.manageBetCodesKey, requestId, verifyIntent,
        ...(account.role === "private" && draftId ? { privateSlipId: draftId }
          : { picks: picks.map(({ fixtureId, marketFamily, outcome }) => ({ fixtureId, marketFamily, outcome })) }) });
      return result as unknown as GeneratedBookingCode;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const feedback = <>
    {publisher && publishedToday >= dailyLimit && <CriteriaPanel><p role="status">Daily publish limit reached. You can save a draft and publish again after the Kampala day resets.</p></CriteriaPanel>}
    {publisherAccount?.profile.publishingDisabled && <p role="status">New publication is disabled for this tipster.</p>}
    {error && !publishReviewOpen && <CriteriaPanel role="alert"><p>{error}</p></CriteriaPanel>}
    {notice && <CriteriaPanel role="status"><p>{notice}</p>
      {publishedHref && <Inline><ButtonLink href={publishedHref}>View published slip</ButtonLink>
        <Button type="button" variant="secondary" onClick={() => void copyShareLink()}>Copy sale link</Button></Inline>}
      {draftId && !publisher && <ButtonLink href={accountSectionHref(locale, "private-slips")}>View private slips</ButtonLink>}
    </CriteriaPanel>}
  </>;
  const publisherActions = <>
    <DraftFooter data-tipster-footer>
      <AccountSummary data-tipster-account-summary><strong>{`Tipster ID ${publisherAccount?.profile.id ?? ""}`}</strong>
        <span>{`Published today: ${publishedToday} of ${dailyLimit}`}</span>
      </AccountSummary>
      <FooterControls data-tipster-footer-controls role="region" aria-label="Slip publishing controls" tabIndex={0}>
        <TextInput label="Price (UGX)" type="number" min="0" max={publisherAccount?.pricing.maximumPriceUgx ?? 0}
          disabled={!publisherAccount || busy}
          step={publisherAccount?.pricing.priceIncrementUgx ?? 1} value={price} onChange={event => { setPrice(Number(event.target.value) || 0); setDraftDirty(true); }} required />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setCodesOpen(true)}>Booking codes</Button>
        {copySlip}
        <Button type="button" variant="secondary" disabled={busy || !picks.length} onClick={() => void submit()}>Save</Button>
        <Button type="button" disabled={publishDisabled} onClick={() => { setError(null); setPublishReviewOpen(true); }}>Publish</Button>
      </FooterControls>
      {(bookmakerCodes.length > 0 || !priceIsValid) && <FooterDetails>
        {bookmakerCodes.map(item => <Inline key={item.id}><BookmakerLogo bookmaker={item} /><strong>{item.name}</strong><code>{item.code}</code></Inline>)}
        {!priceIsValid && <p role="alert">Enter a price allowed by the current Tipster price settings.</p>}
      </FooterDetails>}
      {exclusionsNotice}
    </DraftFooter>
    {codesOpen && <SlipBookmakerCodesDialog initial={bookmakerCodes} locale={locale} onClose={() => setCodesOpen(false)}
      onSave={value => { setBookmakerCodes(value); setCodesDirty(true); setDraftDirty(true); }} onGenerate={generateBookingCode}
      onPartial={exclusions => setPartialExclusions(Object.fromEntries(exclusions.map(item => [item.fixtureId, item.reason])))} returnTo="/en/builder" />}
    <CriteriaDialog id={`${marketDialogId}-publish`} locale={locale} open={publishReviewOpen} onCancel={() => setPublishReviewOpen(false)}
      closeLabel="Close publication review" title={<CriteriaDialogTitle>Confirm publication</CriteriaDialogTitle>}
      onApply={() => void submit(true)} cancelLabel="Back to slip" applyLabel="Confirm and publish" applyDisabled={publishDisabled} busy={busy}>
      <div data-publish-review>
        {error && <p role="alert">{error}</p>}
        <p>This publishes an immutable Tipster slip. Picks and price cannot be edited or deleted after publication.</p>
        <ul>
          <li>{countLabel}</li>
          <li>{price === 0 ? "Free" : money(price)}</li>
          <li>{totalOdds === null ? totalOddsLabel === "Partial odds" ? "Combined odds are partial" : "Combined odds unavailable" : `Total odds ${totalOddsLabel}`}</li>
          <li>Published today: {publishedToday} of {dailyLimit}</li>
        </ul>
        {!priceIsValid && <p role="alert">Enter a price allowed by the current Tipster price settings.</p>}
        {publishedToday >= dailyLimit && <p role="alert">The daily publication limit has been reached.</p>}
      </div>
    </CriteriaDialog>
  </>;
  const privateActions = <>
    <DraftFooter data-private-slip-footer>
      <PrivateSummary data-private-slip-summary><LockIcon aria-hidden="true" /><strong>Private slip</strong>
        <VisuallyHidden>Only you can view this slip</VisuallyHidden></PrivateSummary>
      <FooterControls data-private-slip-controls role="region" aria-label="Private slip controls" tabIndex={0}>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setCodesOpen(true)}>Booking codes</Button>
        {copySlip}
        <Button type="button" disabled={busy || !picks.length} onClick={() => void submit()} aria-label="Save privately">Save</Button>
      </FooterControls>
      {bookmakerCodes.length > 0 && <FooterDetails>
        {bookmakerCodes.map(item => <Inline key={item.id}><BookmakerLogo bookmaker={item} /><strong>{item.name}</strong><code>{item.code}</code></Inline>)}
      </FooterDetails>}
      {exclusionsNotice}
    </DraftFooter>
    {codesOpen && <SlipBookmakerCodesDialog initial={bookmakerCodes} locale={locale} onClose={() => setCodesOpen(false)}
      onSave={value => { setBookmakerCodes(value); setCodesDirty(true); setDraftDirty(true); }} onGenerate={generateBookingCode}
      onPartial={exclusions => setPartialExclusions(Object.fromEntries(exclusions.map(item => [item.fixtureId, item.reason])))} returnTo={builderHref(locale)} />}
  </>;
  const actions = publisher ? publisherActions : privateActions;
  return { account, picks, setPicks, price, setPrice, draftId, setDraftId, draftDirty, setDraftDirty, draftUpdatedAt, setDraftUpdatedAt, draftCode,
    setDraftCode, bookmakerCodes, setBookmakerCodes, codesDirty, setCodesDirty, partialExclusions, setPartialExclusions, setError, setNotice, busy, totalOddsLabel, feedback, actions };
}

export function GeneratedSlipActions({ slip, locale, useDefaultPrice }: { slip: BuiltSlip; locale: string; useDefaultPrice: boolean }) {
  const access = useContext(Access);
  return access && <GeneratedDraft key={access.account.profile?.id ?? "private-member"} slip={slip} locale={locale} useDefaultPrice={useDefaultPrice} />;
}

function GeneratedDraft({ slip, locale, useDefaultPrice }: { slip: BuiltSlip; locale: string; useDefaultPrice: boolean }) {
  const initialPicks = useMemo(() => slip.selections.map(selection => ({
    fixtureId: selection.fixtureId, kickoffAt: new Date(selection.kickoffAt).toISOString(),
    homeTeam: selection.homeTeam.name ?? "Home team", awayTeam: selection.awayTeam.name ?? "Away team",
    competition: selection.competition.name ?? "Competition", country: selection.competition.country, marketFamily: selection.family, outcome: selection.selection,
    line: tipsterMarketCatalogue.find(entry => entry.marketFamily === selection.family && entry.outcome === selection.selection)?.line ?? null,
    oddsDecimal: selection.odds, probability: selection.probability,
    ...(useDefaultPrice && { defaultBookmakerPrice: true as const }),
  })), [slip.selections, useDefaultPrice]);
  const { account, feedback, actions, busy, picks, draftId } = useTipsterDraft(locale, initialPicks);
  return <CriteriaPanel aria-busy={busy || undefined} data-generated-draft>
    <AppLoading active={busy} />
    {feedback}
    {draftId && (account.role === "private"
      ? <ButtonLink variant="secondary" href={accountSectionHref(locale, "private-slips")}>View private slips</ButtonLink>
      : <ButtonLink variant="secondary" href={`${builderHref(locale)}?mode=manual&draft=${encodeURIComponent(draftId)}`}>Open saved draft</ButtonLink>)}
    {picks.length > 30 ? <p role="alert">A slip can contain up to 30 selections.</p> : picks.length > 0 && actions}
  </CriteriaPanel>;
}
