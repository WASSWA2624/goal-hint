"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import styled from "styled-components";
import Link from "@/components/navigation/navigation-link";
import { Button, ButtonLink, TextInput } from "@/components/ui/controls";
import { Inline, Surface } from "@/components/ui/layout";
import { builderHref } from "@/domain/navigation";
import { tipsterManualMarketFamilies } from "@/domain/tipster-slips";
import { CriteriaPanel, Note } from "./slip-styles";

type MarketFamily = typeof tipsterManualMarketFamilies[number];
type MarketOption = { marketFamily: MarketFamily; outcome: string; odds: number | null; line?: number };
type Fixture = { id: string; kickoff: string | null; home: string; away: string; competition: string; prices: MarketOption[] };
type Pick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  marketFamily: MarketFamily; outcome: string; line: number | null; oddsDecimal: number | null };
type Data = { application: { status: string }; profile: { code: string } | null; drafts: { id: string; code: string; updatedAt: string }[];
  allowance: { publishedToday: number; dailyLimit: number } | null; pricing: { minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number } | null };
const marketTitle: Record<MarketFamily, string> = { "match-result": "Match result", "double-chance": "Double chance",
  "total-goals": "Total goals", "both-teams-to-score": "Both teams to score" };
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;

const BuilderGrid = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const FixtureList = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const FixtureCard = styled(Surface)`display: grid; gap: var(--gh-spacing-2); padding: var(--gh-spacing-2_5);`;
const Market = styled.fieldset`display: grid; gap: var(--gh-spacing-1); border: 0; margin: 0; padding: 0;
  legend { font-weight: ${({ theme }) => theme.typography.weight.bold}; margin-block-end: var(--gh-spacing-1); }`;
const OutcomeList = styled.div`display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1);`;
const PickList = styled.ol`display: grid; gap: var(--gh-spacing-1); padding-inline-start: var(--gh-spacing-4); margin: 0;`;
const PickItem = styled.li`padding-block: var(--gh-spacing-1_5); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const DraftToolbar = styled.div`display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--gh-spacing-2);`;
const ModeSwitch = styled.nav`display: flex; gap: var(--gh-spacing-1); border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const ModeLink = styled(Link)<{ $active: boolean }>`display: inline-flex; align-items: center; min-block-size: var(--form-control-height);
  padding: var(--gh-spacing-1_5) var(--gh-spacing-3); border-block-end: var(--gh-stroke-strong) solid ${({ theme, $active }) => $active ? theme.color.brand : "transparent"};
  color: ${({ theme, $active }) => $active ? theme.color.text : theme.color.mutedText}; font-weight: ${({ theme, $active }) => $active ? theme.typography.weight.bold : theme.typography.weight.medium}; text-decoration: none;`;

export function BuilderModeSwitch({ manualSelected }: { manualSelected: boolean }) {
  return <ModeSwitch aria-label="Builder mode">
    <ModeLink href={builderHref()} $active={!manualSelected} aria-current={!manualSelected ? "page" : undefined}>Auto Build</ModeLink>
    <ModeLink href={`${builderHref()}?mode=manual`} $active={manualSelected} aria-current={manualSelected ? "page" : undefined}>Manual Build</ModeLink>
  </ModeSwitch>;
}

async function post(body: Record<string, unknown>) {
  const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as { message?: string };
  if (!response.ok) throw new Error(result.message ?? "Unable to save this draft.");
  return result as Record<string, unknown>;
}

export function TipsterManualBuilder({ draftId: initialDraftId }: { draftId?: string }) {
  const [account, setAccount] = useState<Data | null>(null), [term, setTerm] = useState(""), [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]), [price, setPrice] = useState(0), [draftId, setDraftId] = useState(initialDraftId ?? null);
  const [draftCode, setDraftCode] = useState<string | null>(null), [from, setFrom] = useState(""), [to, setTo] = useState(""), [league, setLeague] = useState("");
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/account/tipster", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("Sign in to use Manual Build.");
      return response.json() as Promise<Data>;
    }).then(value => { if (active) setAccount(value); }).catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to load Tipster access."); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!initialDraftId) return;
    let active = true;
    fetch(`/api/account/tipster?scope=draft&id=${encodeURIComponent(initialDraftId)}`, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("This draft is unavailable.");
      return response.json() as Promise<{ id: string; code: string; priceUgx: number; selections: Pick[] }>;
    }).then(value => { if (active) { setDraftId(value.id); setDraftCode(value.code); setPrice(value.priceUgx); setPicks(value.selections); } })
      .catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to open this draft."); });
    return () => { active = false; };
  }, [initialDraftId]);

  useEffect(() => {
    if (term.trim().length < 2) return;
    let active = true; const timer = setTimeout(() => {
      setLoading(true); setError(null);
      fetch(`/api/tipster-slips/fixtures?q=${encodeURIComponent(term.trim())}`, { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error("Fixture search is temporarily unavailable.");
        return response.json() as Promise<{ fixtures: Fixture[] }>;
      }).then(value => { if (active) setFixtures(value.fixtures); })
        .catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to search fixtures."); })
        .finally(() => { if (active) setLoading(false); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [term]);

  const totalOdds = useMemo(() => picks.length && picks.every(pick => pick.oddsDecimal !== null && pick.oddsDecimal > 1)
    ? Number(picks.reduce((total, pick) => total * (pick.oddsDecimal as number), 1).toFixed(4)) : null, [picks]);
  const windowFiltered = (term.trim().length < 2 ? [] : fixtures).filter(fixture => {
    const kickoff = fixture.kickoff ? new Date(fixture.kickoff).getTime() : NaN;
    return (!Number.isFinite(kickoff) || (!from || kickoff >= Date.parse(from)) && (!to || kickoff <= Date.parse(to)))
      && (!league.trim() || fixture.competition.toLocaleLowerCase().includes(league.trim().toLocaleLowerCase()));
  });
  function addPick(fixture: Fixture, choice: MarketOption) {
    if (picks.some(pick => pick.fixtureId === fixture.id)) { setError("A Tipster Slip can include only one pick per fixture."); return; }
    if (!fixture.kickoff) { setError("This fixture has no scheduled kickoff."); return; }
    setError(null); setPicks(current => [...current, { fixtureId: fixture.id, kickoffAt: fixture.kickoff!, homeTeam: fixture.home,
      awayTeam: fixture.away, competition: fixture.competition, marketFamily: choice.marketFamily, outcome: choice.outcome,
      line: choice.line ?? null, oddsDecimal: choice.odds }]);
  }

  function draftPayload() {
    return { priceUgx: price, selections: picks.map(({ fixtureId, marketFamily, outcome, line }) => ({ fixtureId, marketFamily, outcome, line })) };
  }
  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    try {
      const result = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload() });
      setDraftId(String(result.id)); setDraftCode(String(result.code));
      if (Array.isArray(result.selections)) setPicks(result.selections as Pick[]);
      setNotice("Draft saved. Prices and fixture eligibility are refreshed from the server.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to save this draft."); }
    finally { setBusy(false); }
  }
  async function publish() {
    if (!picks.length) { setError("Add at least one selection first."); return; }
    if (!window.confirm(`Publish ${picks.length} picks for ${price === 0 ? "Free" : money(price)}? Published picks and price cannot be edited.`)) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const saved = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload() });
      const result = await post({ action: "publish", id: saved.id, confirmed: true });
      const code = String(result.code); setDraftId(null); setDraftCode(code); setPicks([]);
      setNotice(`Slip ${code} published. Published picks and price are now locked.`);
      setAccount(current => current?.allowance ? { ...current, allowance: { ...current.allowance, publishedToday: Number(result.publishedToday) } } : current);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to publish this slip."); }
    finally { setBusy(false); }
  }
  async function copyShareLink() {
    if (!draftCode || !draftCode.startsWith("TS")) return;
    const url = new URL(`/en/slips?source=tipster&slip=${draftCode}`, window.location.origin).toString();
    try { await navigator.clipboard.writeText(url); setNotice("Slip link copied."); } catch { setNotice(url); }
  }
  async function removeDraft() {
    if (!draftId) return;
    setBusy(true);
    try { await post({ action: "delete-draft", id: draftId }); setDraftId(null); setDraftCode(null); setPicks([]); setPrice(0); setNotice("Draft deleted."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to delete the draft."); }
    finally { setBusy(false); }
  }

  if (!account) return <CriteriaPanel aria-busy="true"><p role="status">{error ?? "Loading Tipster access…"}</p></CriteriaPanel>;
  if (!account.profile || account.application.status !== "approved") return <CriteriaPanel>
    <h2>Manual Build is for approved Tipsters</h2><p>Continue using Auto Build, or apply for Tipster access from your account.</p>
    <ButtonLink href="/en/account?section=tipster">Become a Tipster</ButtonLink>
  </CriteriaPanel>;

  return <form onSubmit={saveDraft} aria-busy={busy || loading || undefined}>
    <BuilderGrid>
      <CriteriaPanel><Inline><div><strong>{account.application.status === "approved" ? `Tipster ${account.profile.code}` : "Tipster access"}</strong>
        <p>{account.allowance?.publishedToday ?? 0} of {account.allowance?.dailyLimit ?? 3} published today</p></div>
        {draftCode && draftCode.startsWith("TS") && !draftId && <Button type="button" variant="secondary" onClick={() => void copyShareLink()}>Copy sale link</Button>}
      </Inline></CriteriaPanel>
      {error && <CriteriaPanel role="alert"><p>{error}</p></CriteriaPanel>}{notice && <CriteriaPanel role="status"><p>{notice}</p></CriteriaPanel>}
      <CriteriaPanel><h2>Find fixtures</h2><Inline>
        <TextInput label="Search teams or competition" value={term} onChange={event => setTerm(event.target.value)} placeholder="Enter at least 2 characters" />
        <TextInput label="League filter" value={league} onChange={event => setLeague(event.target.value)} placeholder="Optional competition name" />
        <TextInput type="datetime-local" label="From kickoff" value={from} onChange={event => setFrom(event.target.value)} />
        <TextInput type="datetime-local" label="To kickoff" value={to} onChange={event => setTo(event.target.value)} />
      </Inline><Note>Only scheduled future fixtures appear. Odds are informational; unavailable prices stay blank.</Note>
        {loading && <p role="status">Searching fixtures…</p>}
        <FixtureList>{windowFiltered.map(fixture => <FixtureCard key={fixture.id}>
          <strong>{fixture.home} vs {fixture.away}</strong><span>{fixture.competition} · {fixture.kickoff ? new Date(fixture.kickoff).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : "Kickoff unavailable"}</span>
          {tipsterManualMarketFamilies.map(family => <Market key={family}><legend>{marketTitle[family]}</legend><OutcomeList>{fixture.prices.filter(choice => choice.marketFamily === family).map(choice => <Button key={choice.outcome}
            type="button" variant="quiet" disabled={picks.some(pick => pick.fixtureId === fixture.id)}
            onClick={() => addPick(fixture, choice)}>{choice.outcome}{choice.line === undefined ? "" : ` ${choice.line}`} · {choice.odds === null ? "Odds unavailable" : choice.odds.toFixed(2)}</Button>)}</OutcomeList></Market>)}
        </FixtureCard>)}</FixtureList>
      </CriteriaPanel>
      <CriteriaPanel><h2>Review Tipster Slip</h2>
        <TextInput label="Price in UGX (enter 0 for Free)" type="number" min="0" max={account.pricing?.maximumPriceUgx}
          step={account.pricing?.priceIncrementUgx ?? 500} value={price} onChange={event => setPrice(Number(event.target.value) || 0)} required />
        <p>{picks.length} selections · {totalOdds === null ? "Total odds unavailable" : `Total odds ${totalOdds.toFixed(2)}`}</p>
        <PickList>{picks.map((pick, index) => <PickItem key={`${pick.fixtureId}-${index}`}><strong>{pick.homeTeam} vs {pick.awayTeam}</strong>
          <p>{pick.competition} · {marketTitle[pick.marketFamily]} · {pick.outcome}{pick.line === null ? "" : ` ${pick.line}`}</p>
          <p>{pick.oddsDecimal === null ? "Odds unavailable" : `Odds ${pick.oddsDecimal.toFixed(2)}`}</p>
          <Button type="button" variant="quiet" onClick={() => setPicks(current => current.filter((_, position) => position !== index))}>Remove pick</Button>
        </PickItem>)}</PickList>
        {!picks.length && <Note>Add an explicit outcome from a searched fixture.</Note>}
        <DraftToolbar><span>{draftCode ?? "Unsaved draft"}</span><Inline>
          <Button type="submit" variant="secondary" disabled={busy || !picks.length}>{busy ? "Saving…" : "Save draft"}</Button>
          <Button type="button" disabled={busy || !picks.length} onClick={() => void publish()}>Publish slip</Button>
          {draftId && <Button type="button" variant="quiet" disabled={busy} onClick={() => void removeDraft()}>Delete draft</Button>}
        </Inline></DraftToolbar>
      </CriteriaPanel>
    </BuilderGrid>
  </form>;
}
