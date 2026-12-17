"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import styled from "styled-components";
import { MatchCard } from "@/components/match/match-card";
import { MatchCardBoard, MatchFeedGroup } from "@/components/match/match-card-list";
import { Button, ButtonLink, TextInput } from "@/components/ui/controls";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { DateNavigationFilters, DateStrip } from "@/components/match/feed-dates";
import { SearchBar } from "@/components/ui/search-bar";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { Inline } from "@/components/ui/layout";
import { FilterDialogContent, FilterDialogSection, FiltersDialog } from "@/components/ui/advanced-filter-dialog";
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
import { countryOptions } from "@/domain/feed-presentation";

type MarketFamily = typeof tipsterManualMarketFamilies[number];
type MarketOption = { marketFamily: MarketFamily; outcome: string; odds: string | null; line?: number };
type FixtureOptions = { id: string; prices: MarketOption[] };
type ManualFixture = MatchFeedRecord & { manualPrices: MarketOption[] };
type Pick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  marketFamily: MarketFamily; outcome: string; line: number | null; oddsDecimal: string | null };
type Data = { application: { status: string }; profile: { id: string } | null; drafts: { id: string; code: string; updatedAt: string }[];
  allowance: { publishedToday: number; dailyLimit: number } | null; pricing: { minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number } | null };

const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;
const marketPickLabel: Record<string, string> = { "home-win": "Home win", draw: "Draw", "away-win": "Away win",
  "home-or-draw": "Home or draw", "away-or-draw": "Away or draw", "home-or-away": "Home or away",
  "over-2.5": "Over 2.5", "under-2.5": "Under 2.5", yes: "Yes", no: "No" };
const marketFamilies = tipsterManualMarketFamilies;

const BuilderGrid = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualWorkspace = styled.div`
  display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;
  ${media.belowDesktop} {
    > [data-manual-current-slip] { order: -1; }
  }
  ${media.desktop} {
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.85fr); align-items: start;
    > [data-manual-current-slip] { position: sticky; inset-block-start: calc(var(--app-header-height, var(--gh-size-12)) + var(--gh-spacing-3)); }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      grid-template-areas: "identity status" "odds count";
      grid-template-rows: auto auto; row-gap: var(--gh-spacing-1); padding-block: var(--gh-spacing-1);
    }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-identity] { grid-area: identity; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-odds] { grid-area: odds; justify-self: stretch; min-inline-size: 0; flex-wrap: wrap; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-count] { grid-area: count; justify-self: start; }
    && > [data-manual-current-slip] [data-slip-disclosure] > [data-slip-summary] [data-summary-status] { grid-area: status; grid-column: auto; }
  }
`;
const FixtureTools = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualControlRow = styled.div`
  min-inline-size: 0;
  [data-date-navigation-row] {
    display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) auto; align-items: stretch;
  }
  [data-date-navigation-row] > [data-searchable-select] { min-inline-size: 0; }
  [data-date-strip-calendar] { max-inline-size: 100%; margin: 0; }
  [data-date-control-copy] > small { overflow: hidden; text-overflow: ellipsis; }
  ${media.belowDesktop} {
    [data-date-navigation-row] { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) var(--form-control-height); }
    [data-date-strip-calendar] { min-inline-size: 0; padding-inline: var(--gh-spacing-1); }
    [data-date-control-copy] > b { display: none; }
    [data-manual-filter-trigger] { inline-size: var(--form-control-height); padding-inline: 0; }
  }
`;
const FixtureResults = styled.div`display: grid; gap: var(--gh-spacing-3); min-inline-size: 0;`;
const OutcomeLabel = styled.span`display: grid; gap: var(--gh-spacing-0_5); min-inline-size: 0;`;
const OutcomeFacts = styled.span`color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); font-variant-numeric: tabular-nums;`;
const AccountSummary = styled.div`display: flex; align-items: center; justify-content: space-between; gap: var(--gh-spacing-2); min-inline-size: 0;
  > :first-child { min-inline-size: 0; }
  > :first-child, > :last-child { white-space: nowrap; }
  > :last-child { flex: none; text-align: end; }
  @media (max-width: ${({ theme }) => theme.viewport[20]}) { font-size: var(--gh-font-secondary); }`;
const DraftActionRow = styled.div`display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gh-spacing-2);
  > button { inline-size: 100%; min-inline-size: 0; }`;
const PickActions = styled.div.attrs<{ "data-manual-pick-actions"?: string }>({ "data-manual-pick-actions": "" })`display: flex; flex-wrap: nowrap; justify-content: flex-end; gap: var(--gh-spacing-1); position: relative; z-index: var(--gh-layer-raised);
  button { min-block-size: var(--form-control-height); padding-inline: var(--gh-spacing-1_5); }`;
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

function manualSlipSelection(pick: Pick, fixture?: MatchFeedRecord): TipsterSlipSelectionView {
  return {
    fixtureId: pick.fixtureId, kickoffAt: pick.kickoffAt, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam,
    competition: pick.competition, marketFamily: pick.marketFamily, outcome: pick.outcome, line: pick.line,
    oddsDecimal: pick.oddsDecimal, probability: null,
    homeTeamLogoUrl: fixture?.homeTeam.logoUrl ?? null, awayTeamLogoUrl: fixture?.awayTeam.logoUrl ?? null,
    competitionLogoUrl: fixture?.competition.logoUrl ?? null, competitionCountry: fixture?.competition.country ?? null,
    competitionCountryFlagUrl: fixture?.competition.countryFlagUrl ?? null, fixtureStatus: fixture?.status ?? "unknown",
    score: fixture?.score ? { home: fixture.score.home, away: fixture.score.away } : null, selectionResult: "pending",
  };
}

function pickMarketOptions(fixture: ManualFixture) {
  return fixture.manualPrices.map(option => ({ ...option, label: marketPickLabel[option.outcome] ?? option.outcome }));
}

export function TipsterManualBuilder({ draftId: initialDraftId, locale = "en", today }: { draftId?: string; locale?: string; today: ReportingDate }) {
  const [account, setAccount] = useState<Data | null>(null), [term, setTerm] = useState(""), [searchRevision, setSearchRevision] = useState(0);
  const [fixtures, setFixtures] = useState<MatchFeedRecord[]>([]);
  const [leagues, setLeagues] = useState<MatchFeedResponse["leagues"]>([]), [selectedLeagues, setSelectedLeagues] = useState<string[]>([]);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]), [draftCountries, setDraftCountries] = useState<string[]>([]);
  const [fixtureCache, setFixtureCache] = useState<Record<string, MatchFeedRecord>>({});
  const [picks, setPicks] = useState<Pick[]>([]), [price, setPrice] = useState(0), [draftId, setDraftId] = useState(initialDraftId ?? null);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<number | null>(null);
  const [draftCode, setDraftCode] = useState<string | null>(null), [dates, setDates] = useState(() => ({ from: today, to: addReportingDays(today, 30) }));
  const [editor, setEditor] = useState<ManualFixture | null>(null), [editorChoice, setEditorChoice] = useState<MarketOption | null>(null);
  const pendingChangeId = useRef<string | null>(null);
  const marketRequestId = useRef(0);
  const [loading, setLoading] = useState(true), [loadingMarkets, setLoadingMarkets] = useState(false), [busy, setBusy] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false), [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [publishedHref, setPublishedHref] = useState<string | null>(null);
  const marketDialogId = useId(), filterDialogId = useId();
  const messages = useMemo(() => createMessages(locale), [locale]);
  const countries = useMemo(() => countryOptions(leagues)
    .map(option => ({ ...option, icon: <OptionLogo url={option.logoUrl} /> })), [leagues]);
  const openMarketPicker = useCallback(async (fixture: MatchFeedRecord) => {
    const requestId = ++marketRequestId.current;
    const search = fixture.homeTeam.name?.trim() || fixture.awayTeam.name?.trim() || "";
    if (search.length < 2) { setError("Market data for this fixture is unavailable."); return; }
    setLoadingMarkets(true); setEditor(null); setEditorChoice(null); setError(null); setNotice(null);
    try {
      const response = await fetch(`/api/tipster-slips/fixtures?q=${encodeURIComponent(search)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Market data is temporarily unavailable.");
      const result = await response.json() as { fixtures: FixtureOptions[] };
      const optionSet = result.fixtures.find(item => item.id === fixture.fixtureId);
      if (!optionSet) throw new Error("This fixture no longer has eligible Tipster markets.");
      if (requestId !== marketRequestId.current) return;
      const current = picks.find(pick => pick.fixtureId === fixture.fixtureId);
      const manualPrices = optionSet.prices;
      const choice = current ? manualPrices.find(option => option.marketFamily === current.marketFamily && option.outcome === current.outcome) ?? null : null;
      setEditor({ ...fixture, manualPrices }); setEditorChoice(choice);
    } catch (issue) {
      if (requestId === marketRequestId.current) setError(issue instanceof Error ? issue.message : "Unable to load fixture markets.");
    } finally {
      if (requestId === marketRequestId.current) setLoadingMarkets(false);
    }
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
      return response.json() as Promise<{ id: string; code: string; priceUgx: number; updatedAt: string; selections: Pick[] }>;
    }).then(value => { if (active) { const savedAt = Date.parse(value.updatedAt);
      setDraftId(value.id); setDraftCode(value.code); setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      setPrice(value.priceUgx); setPicks(value.selections); } })
      .catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to open this draft."); });
    return () => { active = false; };
  }, [initialDraftId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true); setError(null);
      const feedQuery = new URLSearchParams({ when: "next-30-days", status: "scheduled", includeScheduled: "1", picks: "all",
        pageSize: "100", sort: "kickoff", dir: "asc" });
      if (term.trim().length >= 2) feedQuery.set("q", term.trim());
      if (selectedLeagues.length) feedQuery.set("league", [...selectedLeagues].sort().join(","));
      if (selectedCountries.length) feedQuery.set("country", [...selectedCountries].sort().join(","));
      void (async () => {
        try {
          let page = 1;
          while (active) {
            feedQuery.set("page", String(page));
            const response = await fetch(`/api/matches?${feedQuery}`, { cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("Fixture search is temporarily unavailable.");
            const feed = await response.json() as MatchFeedResponse;
            if (!active) return;
            setLeagues(feed.leagues);
            const scheduled = feed.records.filter(record => record.status === "scheduled");
            setFixtures(current => {
              const merged = new Map(current.map(record => [record.fixtureId, record]));
              for (const record of scheduled) merged.set(record.fixtureId, record);
              return [...merged.values()].sort((left, right) => (left.kickoffAt ?? 0) - (right.kickoffAt ?? 0));
            });
            setFixtureCache(current => Object.assign({}, current, Object.fromEntries(scheduled.map(record => [record.fixtureId, record]))));
            const changeId = pendingChangeId.current;
            const changeFixture = changeId ? scheduled.find(fixture => fixture.fixtureId === changeId) : undefined;
            if (changeFixture) { pendingChangeId.current = null; openMarketPickerRef.current(changeFixture); }
            if (!feed.nextPage || feed.nextPage <= page) break;
            page = feed.nextPage;
          }
        } catch (issue) {
          if (active && !controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Unable to search fixtures.");
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 180);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [term, searchRevision, selectedLeagues, selectedCountries]);

  const totalOdds = useMemo(() => picks.length && picks.every(pick => pick.oddsDecimal !== null)
    ? totalDecimalOdds(picks.map(pick => pick.oddsDecimal!)) : null, [picks]);
  const windowFiltered = useMemo(() => fixtures.filter(fixture => {
    if (fixture.kickoffAt === null) return false;
    const kickoffDate = getReportingDate(fixture.kickoffAt);
    return kickoffDate >= dates.from && kickoffDate <= dates.to;
  }), [fixtures, dates]);
  const groups = useMemo(() => groupFeedMatches(windowFiltered, { groupBy: "kickoff", sortBy: "feed-order", locale, markets: defaultMarkets }), [windowFiltered, locale]);
  const fixturesById = useMemo(() => new Map(Object.entries(fixtureCache)), [fixtureCache]);
  const editorFixture = editor;

  function removePick(fixtureId: string) {
    setPicks(current => current.filter(pick => pick.fixtureId !== fixtureId));
  }

  function applyMarketPicker() {
    if (!editor || !editorChoice || !editorFixture) return;
    const choice = editorChoice;
    const pick: Pick = { fixtureId: editorFixture.fixtureId,
      kickoffAt: editorFixture.kickoffAt === null ? "" : new Date(editorFixture.kickoffAt).toISOString(),
      homeTeam: editorFixture.homeTeam.name ?? "Home team", awayTeam: editorFixture.awayTeam.name ?? "Away team",
      competition: editorFixture.competition.name ?? "Competition", marketFamily: choice.marketFamily, outcome: choice.outcome,
      line: choice.line ?? null, oddsDecimal: choice.odds };
    setError(null); setPicks(current => current.some(existing => existing.fixtureId === pick.fixtureId)
      ? current.map(existing => existing.fixtureId === pick.fixtureId ? pick : existing) : [...current, pick]);
    setEditor(null); setEditorChoice(null);
  }
  function openChange(pick: Pick) {
    const fixture = fixturesById.get(pick.fixtureId);
    if (fixture) { openMarketPicker(fixture); return; }
    pendingChangeId.current = pick.fixtureId;
    setTerm(pick.homeTeam);
    setSearchRevision(revision => revision + 1);
  }

  function draftPayload() {
    return { priceUgx: price, selections: picks.map(({ fixtureId, marketFamily, outcome, line }) => ({ fixtureId, marketFamily, outcome, line })) };
  }
  async function saveDraft() {
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload() });
      setDraftId(String(result.id)); setDraftCode(String(result.code));
      const savedAt = typeof result.updatedAt === "string" ? Date.parse(result.updatedAt) : NaN;
      setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      if (Array.isArray(result.selections)) setPicks(result.selections as Pick[]);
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
      setPublishedHref(`/en/slips?source=tipster&slip=${encodeURIComponent(code)}`);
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
  return <div aria-busy={busy || loading || undefined}>
    <BuilderGrid>
      <CriteriaPanel><AccountSummary><strong>{`Tipster ID ${account.profile.id}`}</strong>
        <span>{`Published today: ${publishedToday} of ${dailyLimit}`}</span>
      </AccountSummary>
      {publishedToday >= dailyLimit && <p role="status">Daily publish limit reached. You can save a draft and publish again after the Kampala day resets.</p>}</CriteriaPanel>
      {error && <CriteriaPanel role="alert"><p>{error}</p></CriteriaPanel>}
      {notice && <CriteriaPanel role="status"><p>{notice}</p>
        {publishedHref && <Inline><ButtonLink href={publishedHref}>View published slip</ButtonLink>
          <Button type="button" variant="secondary" onClick={() => void copyShareLink()}>Copy sale link</Button></Inline>}
      </CriteriaPanel>}
      <ManualWorkspace>
      <div data-manual-fixture-browser><CriteriaPanel>
        <FixtureTools>
          <ManualControlRow><DateStrip locale={locale} today={today} from={dates.from} to={dates.to} label="Fixture filters" compactControls
            leaguePicker={<SearchableSelect label="League" values={selectedLeagues} options={leagues.map(league => ({ value: league.id,
              label: league.name ?? "Competition", detail: league.country, icon: <OptionLogo url={league.logoUrl} /> }))}
              onValuesChange={setSelectedLeagues} allLabel="All leagues" searchLabel="Search leagues" emptyLabel="No league matches this search."
              noOptionsLabel="No leagues are available." />}
            filters={<DateNavigationFilters locale={locale} dialogId={filterDialogId} open={filterOpen} count={selectedCountries.length} compact
              data-manual-filter-trigger onClick={() => { setDraftCountries(selectedCountries); setFilterOpen(true); }} />}
            onDatesChange={(from, to) => setDates({ from, to })} /></ManualControlRow>
          <SearchBar label="Search matches" value={term} onChange={event => setTerm(event.currentTarget.value)}
            onSearch={() => setSearchRevision(revision => revision + 1)} autoComplete="off" placeholder="Search upcoming fixtures" />
        </FixtureTools>
        <h2>Upcoming</h2>
        {loadingMarkets && <p role="status">Loading fixture odds…</p>}
        {loading && <p role="status">Loading upcoming fixtures…</p>}
        {!loading && !windowFiltered.length && <p role="status">No eligible upcoming fixtures match these filters.</p>}
        <FixtureResults>
          {groups.length > 0 && <MatchCardBoard locale={locale} rowNumberMaximum={windowFiltered.length}>
            {groups.map(group => <MatchFeedGroup key={group.key} group={group} locale={locale}>
              {group.records.map(fixture => {
                const selected = picks.find(pick => pick.fixtureId === fixture.fixtureId);
                const action: ReactNode = selected ? <PickActions>
                  <Button type="button" variant="secondary" aria-label={`Change ${displayPick(selected)} selection for ${fixture.homeTeam.name} versus ${fixture.awayTeam.name}`}
                    onClick={event => { event.preventDefault(); event.stopPropagation(); openMarketPicker(fixture); }}>Change</Button>
                  <Button type="button" variant="quiet" aria-label={`Remove ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} from slip`}
                    onClick={event => { event.preventDefault(); event.stopPropagation(); removePick(fixture.fixtureId); }}>Remove</Button>
                </PickActions> : <Button type="button" variant="primary"
                  aria-label={`Add ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} to slip`}
                  onClick={event => { event.preventDefault(); event.stopPropagation(); openMarketPicker(fixture); }}>+ Add to slip</Button>;
                return <li key={fixture.fixtureId}><MatchCard fixture={fixture} analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)}
                  locale={locale} phoneFeed feedGrouping="kickoff" publishedMarket signedIn={!!account.profile} showCopyActions={false} statusAction={action}
                  hideSuggestedPrediction {...(selected ? { manualOdds: selected.oddsDecimal } : {})} /></li>;
              })}
            </MatchFeedGroup>)}
          </MatchCardBoard>}
        </FixtureResults>
      </CriteriaPanel></div>
      {picks.length > 0 && <div data-manual-current-slip><h2>Current slip</h2><SlipCardSummary totalOdds={totalOddsLabel} averageProbability={null} showProbability={false}
        selectionCount={picks.length} index={0} locale={locale} status="pending" outcome="pending" statusLabel={draftId ? "Saved draft" : "Unsaved draft"}
        showRank={false} collapsible {...(draftId ? { slipId: draftId } : {})}
        {...(draftUpdatedAt !== null ? { updatedAt: draftUpdatedAt } : {})} initiallyOpen={false}>
          <ol data-slip-selections aria-label="Current slip selections">
            {picks.map((pick, index) => {
              const fixture = fixturesById.get(pick.fixtureId);
              const action: ReactNode = <PickActions>
                <Button type="button" variant="quiet" onClick={() => openChange(pick)}>Change</Button>
                <Button type="button" variant="quiet" aria-label={`Remove ${pick.homeTeam} versus ${pick.awayTeam} from slip`}
                  onClick={() => removePick(pick.fixtureId)}>Remove</Button>
              </PickActions>;
              return <TipsterSlipSelectionRow key={pick.fixtureId} selection={manualSlipSelection(pick, fixture)} compact
                position={index + 1} locale={locale} selectionAction={action} />;
            })}
          </ol>
          <FooterActions>
            <TextInput label="Price in UGX (enter 0 for Free)" type="number" min="0" max={account.pricing?.maximumPriceUgx}
              step={account.pricing?.priceIncrementUgx ?? 500} value={price} onChange={event => setPrice(Number(event.target.value) || 0)} required />
            <p>{picks.length} selections · {totalOdds === null ? totalOddsLabel === "Partial odds" ? "Partial odds" : "Total odds unavailable" : `Total odds ${totalOdds}`}</p>
            <DraftActionRow>
              <Button type="button" variant="secondary" disabled={busy || !picks.length} onClick={() => void saveDraft()}>{busy ? "Saving…" : "Save draft"}</Button>
              <Button type="button" disabled={publishDisabled} onClick={publish}>Publish slip</Button>
            </DraftActionRow>
          </FooterActions>
      </SlipCardSummary></div>}
      </ManualWorkspace>
    </BuilderGrid>
    <FiltersDialog id={filterDialogId} locale={locale} open={filterOpen} group="manual-fixture-filters" closeLabel="Close fixture filters"
      title="Filter fixtures" onCancel={() => setFilterOpen(false)} onReset={() => setDraftCountries([])}
      onApply={() => { setSelectedCountries(draftCountries); setFilterOpen(false); }}>
      <FilterDialogContent><FilterDialogSection>
        <SearchableSelect label="Countries" values={draftCountries} options={countries} onValuesChange={setDraftCountries}
          allLabel="All countries" searchLabel="Search countries" emptyLabel="No countries match this search."
          noOptionsLabel="No countries are available for these fixtures." />
      </FilterDialogSection></FilterDialogContent>
    </FiltersDialog>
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
                  <OutcomeLabel><strong>{option.label}</strong><OutcomeFacts>{option.odds === null ? "Odds unavailable" : `Odds ${option.odds}`}</OutcomeFacts></OutcomeLabel>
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
  </div>;
}
