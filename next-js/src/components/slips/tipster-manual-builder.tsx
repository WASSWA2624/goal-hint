"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import styled from "styled-components";
import { MatchCard } from "@/components/match/match-card";
import { MatchCardBoard, MatchFeedGroup } from "@/components/match/match-card-list";
import { Button, ButtonLink, TextInput } from "@/components/ui/controls";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { DateStrip } from "@/components/match/feed-dates";
import { SearchBar } from "@/components/ui/search-bar";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { Inline } from "@/components/ui/layout";
import { SlipCardSummary } from "@/components/slips/slip-card";
import { builderHref } from "@/domain/navigation";
import { addReportingDays, getReportingDate, type ReportingDate } from "@/domain/calendar";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { groupFeedMatches } from "@/domain/feed-grouping";
import { defaultMarkets } from "@/domain/feed-query";
import { totalDecimalOdds } from "@/domain/odds";
import type { MatchFeedRecord, MatchFeedResponse } from "@/domain/match-feed";
import { OptionLogo } from "@/components/match/filter-parts";
import { eligiblePrice, tipsterManualMarketFamilies } from "@/domain/tipster-slips";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { CriteriaPanel, Note } from "./slip-styles";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { TipsterSlipSelectionRow } from "./tipster-slip-selection-row";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";

type MarketFamily = typeof tipsterManualMarketFamilies[number];
type MarketOption = { marketFamily: MarketFamily; outcome: string; odds: string | null; probability: number | null; line?: number };
type FixtureOptions = { id: string; prices: Omit<MarketOption, "probability">[] };
type ManualFixture = MatchFeedRecord & { manualPrices: MarketOption[] };
type Pick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  marketFamily: MarketFamily; outcome: string; line: number | null; oddsDecimal: string | null; probability: number | null };
type Data = { application: { status: string }; profile: { id: string } | null; drafts: { id: string; code: string; updatedAt: string }[];
  allowance: { publishedToday: number; dailyLimit: number } | null; pricing: { minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number } | null };

const marketTitle: Record<MarketFamily, string> = { "match-result": "Match result", "double-chance": "Double chance",
  "total-goals": "Match goals", "both-teams-to-score": "Both teams to score" };
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;
const marketPickLabel: Record<string, string> = { "home-win": "Home win", draw: "Draw", "away-win": "Away win",
  "home-or-draw": "Home or draw", "away-or-draw": "Away or draw", "home-or-away": "Home or away",
  "over-2.5": "Over 2.5", "under-2.5": "Under 2.5", yes: "Yes", no: "No" };
const marketFamilies = tipsterManualMarketFamilies;

const BuilderGrid = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualWorkspace = styled.div`
  display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;
  ${media.belowDesktop} {
    > [data-manual-current-slip] { order: -1; position: sticky; inset-block-end: calc(var(--app-mobile-tab-height, var(--gh-size-12)) + var(--gh-spacing-2) + env(safe-area-inset-bottom)); z-index: var(--gh-layer-raised); }
    > [data-manual-current-slip]:has([data-slip-disclosure][open]) { position: static; }
  }
  ${media.desktop} {
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.85fr); align-items: start;
    > [data-manual-current-slip] { position: sticky; inset-block-start: calc(var(--app-header-height, var(--gh-size-12)) + var(--gh-spacing-3)); }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      grid-template-areas: "identity status" "odds average" "count count";
      grid-template-rows: auto auto auto; row-gap: var(--gh-spacing-1); padding-block: var(--gh-spacing-1);
    }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-identity] { grid-area: identity; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-odds] { grid-area: odds; justify-self: stretch; min-inline-size: 0; flex-wrap: wrap; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-average] { grid-area: average; justify-self: stretch; min-inline-size: 0; flex-wrap: wrap; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-average] [data-fact-label] { white-space: normal; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-count] { grid-area: count; justify-self: start; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-status] { grid-area: status; }
  }
`;
const FixtureTools = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const FixtureFilters = styled.div`display: grid; grid-template-columns: minmax(0, 1fr); align-items: end; gap: var(--gh-spacing-2);
  @media (min-width: ${({ theme }) => theme.viewport[40]}) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }`;
const FixtureResults = styled.div`display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;`;
const OutcomeLabel = styled.span`display: grid; gap: var(--gh-spacing-0_5); min-inline-size: 0;`;
const OutcomeFacts = styled.span`color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); font-variant-numeric: tabular-nums;`;
const DraftToolbar = styled.div`display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--gh-spacing-2);`;
const PickActions = styled.div`display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--gh-spacing-1); position: relative; z-index: var(--gh-layer-raised);
  button { min-block-size: var(--form-control-height); }`;
const FallbackPick = styled.li`display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: var(--gh-spacing-2);
  padding: var(--gh-spacing-2); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const PickNumber = styled.span`display: grid; place-items: center; inline-size: var(--gh-size-5); block-size: var(--gh-size-5);
  color: ${({ theme }) => theme.color.link}; background: ${({ theme }) => theme.color.brandSoft}; font-weight: ${({ theme }) => theme.typography.weight.bold};`;
const FallbackDetails = styled.div`display: grid; gap: var(--gh-spacing-1); min-inline-size: 0;`;
const FooterActions = styled.div`display: grid; gap: var(--gh-spacing-2); padding-block-start: var(--gh-spacing-2); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const DialogOptions = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const Option = styled(MarketFilterChoice)`justify-content: space-between; gap: var(--gh-spacing-2); padding-inline: var(--gh-spacing-1);
  min-block-size: var(--form-control-height); border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;

export function BuilderModeSwitch({ manualSelected }: { manualSelected: boolean }) {
  return <UnderlinedTabs label="Builder mode" tabs={[
    { href: builderHref(), label: "Auto Build", active: !manualSelected },
    { href: `${builderHref()}?mode=manual`, label: "Manual Build", active: manualSelected },
  ]} />;
}

async function post(body: Record<string, unknown>) {
  const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as { message?: string };
  if (!response.ok) throw new Error(result.message ?? "Unable to save this draft.");
  return result as Record<string, unknown>;
}

function displayPick(pick: Pick) {
  return marketPickLabel[pick.outcome] ?? pick.outcome;
}

function probabilityFor(fixture: MatchFeedRecord, option: FixtureOptions["prices"][number]): number | null {
  const forecast = fixture.forecast && !("gated" in fixture.forecast) ? fixture.forecast : null;
  const market = forecast?.markets.find(entry => entry.market.family === option.marketFamily)?.market;
  const probability = (market?.probabilities as Readonly<Record<string, number>> | undefined)?.[option.outcome];
  return typeof probability === "number" && Number.isFinite(probability) && probability > 0 && probability < 1 ? probability : null;
}

function manualPrediction(pick: Pick) {
  return { market: marketTitle[pick.marketFamily], pick: displayPick(pick), odds: pick.oddsDecimal, probability: pick.probability };
}

function manualSlipSelection(fixture: MatchFeedRecord, pick: Pick): TipsterSlipSelectionView {
  return {
    fixtureId: fixture.fixtureId, kickoffAt: pick.kickoffAt, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam,
    competition: pick.competition, marketFamily: pick.marketFamily, outcome: pick.outcome, line: pick.line,
    oddsDecimal: pick.oddsDecimal, probability: pick.probability,
    homeTeamLogoUrl: fixture.homeTeam.logoUrl ?? null, awayTeamLogoUrl: fixture.awayTeam.logoUrl ?? null,
    competitionLogoUrl: fixture.competition.logoUrl ?? null, competitionCountry: fixture.competition.country ?? null,
    competitionCountryFlagUrl: fixture.competition.countryFlagUrl ?? null, fixtureStatus: fixture.status,
    score: fixture.score ? { home: fixture.score.home, away: fixture.score.away } : null, selectionResult: "pending",
  };
}

function pickMarketOptions(fixture: ManualFixture) {
  return fixture.manualPrices.map(option => ({ ...option, label: marketPickLabel[option.outcome] ?? option.outcome }));
}

export function TipsterManualBuilder({ draftId: initialDraftId, locale = "en", today }: { draftId?: string; locale?: string; today: ReportingDate }) {
  const [account, setAccount] = useState<Data | null>(null), [term, setTerm] = useState(""), [searchRevision, setSearchRevision] = useState(0), [fixtures, setFixtures] = useState<ManualFixture[]>([]);
  const [leagues, setLeagues] = useState<MatchFeedResponse["leagues"]>([]), [selectedLeagues, setSelectedLeagues] = useState<string[]>([]);
  const [fixtureCache, setFixtureCache] = useState<Record<string, MatchFeedRecord>>({});
  const [picks, setPicks] = useState<Pick[]>([]), [price, setPrice] = useState(0), [draftId, setDraftId] = useState(initialDraftId ?? null);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<number | null>(null);
  const [draftCode, setDraftCode] = useState<string | null>(null), [dates, setDates] = useState(() => ({ from: today, to: addReportingDays(today, 30) }));
  const [editor, setEditor] = useState<{ fixtureId: string; choice: MarketOption | null } | null>(null), [editorChoice, setEditorChoice] = useState<MarketOption | null>(null);
  const pendingChangeId = useRef<string | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const marketDialogId = useId();
  const messages = useMemo(() => createMessages(locale), [locale]);
  const openMarketPicker = useCallback((fixture: ManualFixture) => {
    const selected = picks.find(pick => pick.fixtureId === fixture.fixtureId);
    const choice = selected ? fixture.manualPrices.find(option => option.marketFamily === selected.marketFamily && option.outcome === selected.outcome) ?? null : null;
    setEditor({ fixtureId: fixture.fixtureId, choice }); setEditorChoice(choice);
  }, [picks]);
  const openMarketPickerRef = useRef(openMarketPicker);

  useEffect(() => { openMarketPickerRef.current = openMarketPicker; }, [openMarketPicker]);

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
      return response.json() as Promise<{ id: string; code: string; priceUgx: number; updatedAt: string; selections: Omit<Pick, "probability">[] }>;
    }).then(value => { if (active) { const savedAt = Date.parse(value.updatedAt);
      setDraftId(value.id); setDraftCode(value.code); setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      setPrice(value.priceUgx); setPicks(value.selections.map(selection => ({ ...selection, probability: null }))); } })
      .catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to open this draft."); });
    return () => { active = false; };
  }, [initialDraftId]);

  useEffect(() => {
    if (term.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true); setError(null);
      const feedQuery = new URLSearchParams({ when: "next-30-days", status: "scheduled", includeScheduled: "1", picks: "all",
        q: term.trim(), pageSize: "100", sort: "kickoff", dir: "asc" });
      if (selectedLeagues.length) feedQuery.set("league", [...selectedLeagues].sort().join(","));
      Promise.all([
        fetch(`/api/tipster-slips/fixtures?q=${encodeURIComponent(term.trim())}`, { cache: "no-store" }),
        fetch(`/api/matches?${feedQuery}`, { cache: "no-store" }),
      ]).then(async ([optionsResponse, feedResponse]) => {
        if (!optionsResponse.ok || !feedResponse.ok) throw new Error("Fixture search is temporarily unavailable.");
        const [options, feed] = await Promise.all([optionsResponse.json() as Promise<{ fixtures: FixtureOptions[] }>, feedResponse.json() as Promise<MatchFeedResponse>]);
        const byId = new Map(options.fixtures.map(fixture => [fixture.id, fixture]));
        const joined = feed.records.filter(record => record.status === "scheduled" && byId.has(record.fixtureId)).map(record => {
          const optionSet = byId.get(record.fixtureId)!;
          return { ...record, manualPrices: optionSet.prices.map(option => ({ ...option, probability: probabilityFor(record, option) })) };
        });
        return { feed, records: feed.records, joined };
      }).then(({ feed, records, joined }) => {
        if (!active) return;
        setLeagues(feed.leagues);
        setFixtureCache(current => Object.assign({}, current, Object.fromEntries(records.map(record => [record.fixtureId, record]))));
        setFixtures(joined);
        const changeId = pendingChangeId.current;
        const changeFixture = changeId ? joined.find(fixture => fixture.fixtureId === changeId) : undefined;
        if (changeFixture) { pendingChangeId.current = null; openMarketPickerRef.current(changeFixture); }
      }).catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to search fixtures."); })
        .finally(() => { if (active) setLoading(false); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [term, searchRevision, selectedLeagues]);

  const totalOdds = useMemo(() => picks.length && picks.every(pick => pick.oddsDecimal !== null)
    ? totalDecimalOdds(picks.map(pick => pick.oddsDecimal!)) : null, [picks]);
  const averageProbability = useMemo(() => picks.length && picks.every(pick => pick.probability !== null)
    ? picks.reduce((total, pick) => total + (pick.probability as number), 0) / picks.length : null, [picks]);
  const windowFiltered = (term.trim().length < 2 ? [] : fixtures).filter(fixture => {
    if (fixture.kickoffAt === null) return false;
    const kickoffDate = getReportingDate(fixture.kickoffAt);
    return kickoffDate >= dates.from && kickoffDate <= dates.to;
  });
  const groups = useMemo(() => groupFeedMatches(windowFiltered, { groupBy: "kickoff", sortBy: "feed-order", locale, markets: defaultMarkets }), [windowFiltered, locale]);
  const fixturesById = useMemo(() => new Map(Object.entries(fixtureCache)), [fixtureCache]);
  const editorFixture = editor ? fixtures.find(fixture => fixture.fixtureId === editor.fixtureId) ?? null : null;

  function applyMarketPicker() {
    if (!editor || !editorChoice || !editorFixture) return;
    const choice = editorChoice;
    const pick: Pick = { fixtureId: editorFixture.fixtureId,
      kickoffAt: editorFixture.kickoffAt === null ? "" : new Date(editorFixture.kickoffAt).toISOString(),
      homeTeam: editorFixture.homeTeam.name ?? "Home team", awayTeam: editorFixture.awayTeam.name ?? "Away team",
      competition: editorFixture.competition.name ?? "Competition", marketFamily: choice.marketFamily, outcome: choice.outcome,
      line: choice.line ?? null, oddsDecimal: choice.odds, probability: choice.probability };
    setError(null); setPicks(current => current.some(existing => existing.fixtureId === pick.fixtureId)
      ? current.map(existing => existing.fixtureId === pick.fixtureId ? pick : existing) : [...current, pick]);
    setEditor(null); setEditorChoice(null);
  }
  function openChange(pick: Pick) {
    const fixture = fixtures.find(item => item.fixtureId === pick.fixtureId);
    if (fixture) { openMarketPicker(fixture); return; }
    pendingChangeId.current = pick.fixtureId;
    setTerm(pick.homeTeam);
    setNotice("Search for this fixture to reload its available market outcomes before changing the pick.");
  }

  function draftPayload() {
    return { priceUgx: price, selections: picks.map(({ fixtureId, marketFamily, outcome, line }) => ({ fixtureId, marketFamily, outcome, line })) };
  }
  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    try {
      const result = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload() });
      setDraftId(String(result.id)); setDraftCode(String(result.code));
      const savedAt = typeof result.updatedAt === "string" ? Date.parse(result.updatedAt) : NaN;
      setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      if (Array.isArray(result.selections)) {
        const prior = new Map(picks.map(pick => [pick.fixtureId, pick]));
        setPicks((result.selections as Omit<Pick, "probability">[]).map(selection => ({ ...selection, probability: prior.get(selection.fixtureId)?.probability ?? null })));
      }
      setNotice("Draft saved. Prices and fixture eligibility are refreshed from the server.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to save this draft."); }
    finally { setBusy(false); }
  }
  function publish() {
    if (!picks.length) { setError("Add at least one selection first."); return; }
    setPublishReviewOpen(true);
  }
  async function confirmPublish() {
    if (!picks.length) { setError("Add at least one selection first."); setPublishReviewOpen(false); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const saved = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload() });
      const result = await post({ action: "publish", id: saved.id, confirmed: true });
      const code = String(result.code); setDraftId(null); setDraftUpdatedAt(null); setDraftCode(code); setPicks([]);
      setNotice(`Slip ${code} published. Published picks and price are now locked.`);
      setAccount(current => current?.allowance ? { ...current, allowance: { ...current.allowance, publishedToday: Number(result.publishedToday) } } : current);
      setPublishReviewOpen(false);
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
    try { await post({ action: "delete-draft", id: draftId }); setDraftId(null); setDraftUpdatedAt(null); setDraftCode(null); setPicks([]); setPrice(0); setNotice("Draft deleted."); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to delete the draft."); }
    finally { setBusy(false); }
  }

  if (!account) return <CriteriaPanel aria-busy="true"><p role="status">{error ?? "Loading Tipster access…"}</p></CriteriaPanel>;
  if (!account.profile || account.application.status !== "approved") return <CriteriaPanel>
    <h2>Manual Build is for approved Tipsters</h2><p>Continue using Auto Build, or apply for Tipster access from your account.</p>
    <ButtonLink href="/en/account?section=tipster">Become a Tipster</ButtonLink>
  </CriteriaPanel>;

  const totalOddsLabel = totalOdds ?? (picks.some(pick => pick.oddsDecimal === null) && picks.some(pick => pick.oddsDecimal !== null)
    ? "Partial odds" : "Unavailable");
  const publishedToday = account.allowance?.publishedToday ?? 0, dailyLimit = account.allowance?.dailyLimit ?? 3;
  const priceIsValid = !!account.pricing && eligiblePrice(price, account.pricing);
  const publishDisabled = busy || !picks.length || !priceIsValid || publishedToday >= dailyLimit;
  return <form onSubmit={saveDraft} aria-busy={busy || loading || undefined}>
    <BuilderGrid>
      <CriteriaPanel><Inline><div><strong>{`Tipster ID ${account.profile.id}`}</strong>
        <p>Published today: {publishedToday} of {dailyLimit}</p>
        {publishedToday >= dailyLimit && <p role="status">Daily publish limit reached. You can save a draft and publish again after the Kampala day resets.</p>}</div>
        {draftCode?.startsWith("TS") && !draftId && <Button type="button" variant="secondary" onClick={() => void copyShareLink()}>Copy sale link</Button>}
      </Inline></CriteriaPanel>
      {error && <CriteriaPanel role="alert"><p>{error}</p></CriteriaPanel>}{notice && <CriteriaPanel role="status"><p>{notice}</p></CriteriaPanel>}
      <ManualWorkspace>
      <div data-manual-fixture-browser><CriteriaPanel>
        <FixtureTools>
          <SearchBar label="Search teams or competition" value={term} onChange={event => setTerm(event.currentTarget.value)} onSearch={() => setSearchRevision(revision => revision + 1)} autoComplete="off"
            placeholder="Enter at least 2 characters" />
          <FixtureFilters>
            <DateStrip locale={locale} today={today} from={dates.from} to={dates.to} label="Fixture dates" compactControls
              onDatesChange={(from, to) => setDates({ from, to })} />
            <SearchableSelect label="League" values={selectedLeagues} options={leagues.map(league => ({ value: league.id,
              label: league.name ?? "Competition", detail: league.country, icon: <OptionLogo url={league.logoUrl} /> }))}
              onValuesChange={setSelectedLeagues} allLabel="All leagues" searchLabel="Search leagues" emptyLabel="No league matches this search."
              noOptionsLabel="No leagues are available for this search." />
          </FixtureFilters>
        </FixtureTools>
        <Note>App suggestions remain separate from your Tipster picks. Only outcomes you choose are added. Scheduled fixtures, team crests and grouped kickoff headers use the Matches feed.</Note>
        {loading && <p role="status">Searching fixtures…</p>}
        {term.trim().length < 2 && <p>Search teams or a competition to browse upcoming fixtures.</p>}
        {term.trim().length >= 2 && !loading && !windowFiltered.length && <p role="status">No eligible upcoming fixtures match these filters.</p>}
        <FixtureResults>
          {groups.length > 0 && <MatchCardBoard locale={locale} rowNumberMaximum={windowFiltered.length}>
            {groups.map(group => <MatchFeedGroup key={group.key} group={group} locale={locale}>
              {group.records.map(fixture => {
                const manualFixture = fixtures.find(item => item.fixtureId === fixture.fixtureId)!;
                const selected = picks.find(pick => pick.fixtureId === fixture.fixtureId);
                const action: ReactNode = <Button type="button" variant={selected ? "secondary" : "primary"}
                  aria-label={selected ? `Change ${displayPick(selected)} selection for ${fixture.homeTeam.name} versus ${fixture.awayTeam.name}` : `Add ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} to slip`}
                  onClick={event => { event.preventDefault(); event.stopPropagation(); openMarketPicker(manualFixture); }}>
                  {selected ? `✓ Added · ${displayPick(selected)}` : "+ Add to slip"}
                </Button>;
                return <li key={fixture.fixtureId}><MatchCard fixture={fixture} analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)}
                  locale={locale} phoneFeed feedGrouping="kickoff" publishedMarket signedIn={!!account.profile} showCopyActions={false} statusAction={action}
                  {...(selected ? { manualSelection: manualPrediction(selected) } : {})} /></li>;
              })}
            </MatchFeedGroup>)}
          </MatchCardBoard>}
        </FixtureResults>
      </CriteriaPanel></div>
      <div data-manual-current-slip><h2>Current slip</h2><SlipCardSummary totalOdds={totalOddsLabel} averageProbability={averageProbability} selectionCount={picks.length} index={0} locale={locale}
        status="pending" outcome="pending" statusLabel={draftId ? "Draft" : "Unsaved draft"} showRank={false} collapsible
        {...(draftId ? { slipId: draftId } : {})} {...(draftUpdatedAt !== null ? { updatedAt: draftUpdatedAt } : {})} initiallyOpen={false}>
        {picks.length === 0 ? <Note>Add a fixture and choose one market outcome to start this slip.</Note> : <>
          <ol data-slip-selections aria-label="Current slip selections">
            {picks.map((pick, index) => {
              const fixture = fixturesById.get(pick.fixtureId);
              if (!fixture) return <FallbackPick key={pick.fixtureId}>
                <PickNumber>{index + 1}</PickNumber><FallbackDetails>
              <strong>{pick.homeTeam} vs {pick.awayTeam}</strong><span>{pick.competition} · {pick.kickoffAt ? new Date(pick.kickoffAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : "Kickoff unavailable"}</span>
              <span>{marketTitle[pick.marketFamily]} · {displayPick(pick)}</span>
              <span>{pick.oddsDecimal === null ? "Odds unavailable" : `Odds ${pick.oddsDecimal}`} · {pick.probability === null ? "Probability unavailable" : `${(pick.probability * 100).toFixed(0)}%`}</span>
              <Inline><Button type="button" variant="quiet" onClick={() => openChange(pick)}>Change</Button>
                <Button type="button" variant="quiet" onClick={() => setPicks(current => current.filter(item => item.fixtureId !== pick.fixtureId))}>Remove</Button></Inline>
                </FallbackDetails>
              </FallbackPick>;
              const action: ReactNode = <PickActions>
                <Button type="button" variant="quiet" onClick={() => openChange(pick)}>Change</Button>
                <Button type="button" variant="quiet" aria-label={`Remove ${pick.homeTeam} versus ${pick.awayTeam} from slip`}
                  onClick={() => setPicks(current => current.filter(item => item.fixtureId !== pick.fixtureId))}>Remove</Button>
              </PickActions>;
              return <TipsterSlipSelectionRow key={pick.fixtureId} selection={manualSlipSelection(fixture, pick)} compact
                position={index + 1} locale={locale} selectionAction={action} />;
            })}
          </ol>
          <FooterActions>
            <TextInput label="Price in UGX (enter 0 for Free)" type="number" min="0" max={account.pricing?.maximumPriceUgx}
              step={account.pricing?.priceIncrementUgx ?? 500} value={price} onChange={event => setPrice(Number(event.target.value) || 0)} required />
            <p>{picks.length} selections · {totalOdds === null ? totalOddsLabel === "Partial odds" ? "Partial odds" : "Total odds unavailable" : `Total odds ${totalOdds}`}</p>
            <DraftToolbar><span>{draftCode ?? "Unsaved draft"}</span><Inline>
              <Button type="submit" variant="secondary" disabled={busy || !picks.length}>{busy ? "Saving…" : "Save draft"}</Button>
              <Button type="button" disabled={publishDisabled} onClick={publish}>Publish slip</Button>
              {draftId && <Button type="button" variant="quiet" disabled={busy} onClick={() => void removeDraft()}>Delete draft</Button>}
            </Inline></DraftToolbar>
          </FooterActions>
        </>}
      </SlipCardSummary></div>
      </ManualWorkspace>
    </BuilderGrid>
    <MarketFilterDialog id={marketDialogId} locale={locale} open={!!editor} group="markets" applyDisabled={!editorChoice}
      onApply={applyMarketPicker} onCancel={() => { setEditor(null); setEditorChoice(null); }} selection={{
        fallback: <Note>Choose one outcome for this fixture.</Note>,
        results: query => {
          if (!editorFixture) return <Note>Fixture market data is unavailable. Search again to refresh it.</Note>;
          const search = query.trim().toLocaleLowerCase();
          const familyOptions = marketFamilies.map(family => {
            const allOptions = pickMarketOptions(editorFixture).filter(option => option.marketFamily === family);
            const categoryMatches = !!search && marketFilterCategoryLabel(messages, family).toLocaleLowerCase().includes(search);
            const options = !search || categoryMatches ? allOptions : allOptions.filter(option => option.label.toLocaleLowerCase().includes(search));
            return { family, options };
          });
          return <DialogOptions role="radiogroup" aria-label="Choose one market outcome">
            {familyOptions.map(({ family, options }) => options.length > 0 && <MarketFilterCategory key={family} messages={messages} family={family}>
              <MarketFilterChoices>{options.map(option => {
                const checked = editorChoice?.marketFamily === option.marketFamily && editorChoice.outcome === option.outcome;
                const pick: MarketOption = option;
                return <Option key={`${family}-${option.outcome}`} data-market-outcome={`${family}:${option.outcome}`}>
                  <input type="radio" name={`${marketDialogId}-selection`} checked={checked} onChange={() => setEditorChoice(pick)} />
                  <OutcomeLabel><strong>{option.label}</strong><OutcomeFacts>
                    {option.odds === null ? "Odds unavailable" : option.odds} · {option.probability === null ? "Probability unavailable" : messages.number(option.probability, { style: "percent", maximumFractionDigits: 0 })}
                  </OutcomeFacts></OutcomeLabel>
                </Option>;
              })}</MarketFilterChoices>
            </MarketFilterCategory>)}
            {search && !familyOptions.some(({ options }) => options.length > 0) && <Note>No market outcomes match this search.</Note>}
          </DialogOptions>;
        },
      }} />
    <CriteriaDialog id={`${marketDialogId}-publish`} locale={locale} open={publishReviewOpen} onCancel={() => setPublishReviewOpen(false)}
      closeLabel="Close publication review" title={<CriteriaDialogTitle>Confirm publication</CriteriaDialogTitle>}
      onApply={() => void confirmPublish()} cancelLabel="Back to slip" applyLabel="Confirm and publish" applyDisabled={publishDisabled} busy={busy}>
      <div data-publish-review>
        <p>This publishes an immutable Tipster slip. Picks and price cannot be edited or deleted after publication.</p>
        <ul>
          <li>{picks.length} selections</li>
          <li>{price === 0 ? "Free" : money(price)}</li>
          <li>{totalOdds === null ? totalOddsLabel === "Partial odds" ? "Combined odds are partial" : "Combined odds unavailable" : `Total odds ${totalOdds}`}</li>
          <li>Published today: {publishedToday} of {dailyLimit}</li>
        </ul>
        {!priceIsValid && <p role="alert">Enter a price allowed by the current Tipster price settings.</p>}
        {publishedToday >= dailyLimit && <p role="alert">The daily publication limit has been reached.</p>}
      </div>
    </CriteriaDialog>
  </form>;
}
