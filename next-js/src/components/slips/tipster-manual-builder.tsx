"use client";

import type { SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { BookmakerLogo, SlipBookmakerCodesDialog } from "./slip-bookmaker-codes";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import styled from "styled-components";
import { MatchCard } from "@/components/match/match-card";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { MatchCardBoard, MatchFeedGroup } from "@/components/match/match-card-list";
import { FeedFilters } from "@/components/match/feed-filters";
import { FeedPagination } from "@/components/match/feed-pagination";
import { useFeedPagination } from "@/components/match/use-feed-pagination";
import { useLiveFeedSearch } from "@/components/match/use-live-feed-search";
import { usePublishedFeedMarkets } from "@/components/match/use-published-feed-markets";
import { Button, ButtonLink, TextInput } from "@/components/ui/controls";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { CatalogueMarketPicker } from "@/components/ui/catalogue-market-picker";
import { Inline } from "@/components/ui/layout";
import { SlipCardSummary } from "@/components/slips/slip-card";
import { builderHref } from "@/domain/navigation";
import type { ReportingDate } from "@/domain/calendar";
import { canonicalMatchSlug } from "@/domain/match-slug";
import { groupFeedMatches } from "@/domain/feed-grouping";
import { resetFeedFilters } from "@/domain/feed-controls";
import { defaultFeedGrouping } from "@/domain/feed-grouping-preference";
import { feedQueryHref, parseFeedPageGrouping, parseFeedQuery, serializeFeedQuery, type FeedQuery } from "@/domain/feed-query";
import { totalDecimalOdds } from "@/domain/odds";
import type { MatchFeedRecord, MatchFeedResponse } from "@/domain/match-feed";
import { eligiblePrice, tipsterDraftSchema } from "@/domain/tipster-slips";
import { tipsterCatalogueByPick, tipsterMarketCatalogue } from "@/domain/tipster-market-catalogue";
import type { FeedMarketPick } from "@/domain/feed-market-picks";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { CriteriaPanel, Note } from "./slip-styles";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { TipsterSlipSelectionRow } from "./tipster-slip-selection-row";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { FeedStateProvider } from "@/state/provider";
import { tipsterMarketLabels, tipsterSelectionPick } from "./tipster-slip-selection-format";

type MarketFamily = SlipMarketFamily;
type MarketOption = { marketFamily: MarketFamily; outcome: string; odds: string | null; line: number | null; probability?: number | null };
type FixtureOptions = { id: string; prices: MarketOption[] };
type ManualFixtureBase = {
  fixtureId: string; kickoffAt: number | null; homeTeam: { name: string | null }; awayTeam: { name: string | null };
  competition: { name: string | null }; forecast: MatchFeedRecord["forecast"]; cycleId: string | null;
};
type ManualFixture = ManualFixtureBase & { manualPrices: MarketOption[] };
type InitialFeed = { data: MatchFeedResponse | null; error: null };
type Pick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  marketFamily: MarketFamily; outcome: string; line: number | null; oddsDecimal: string | null; probability?: number | null };
type Data = { application: { status: string }; profile: { id: string } | null; drafts: { id: string; code: string; updatedAt: string }[];
  allowance: { publishedToday: number; dailyLimit: number } | null; pricing: { minimumPriceUgx: number; maximumPriceUgx: number; priceIncrementUgx: number } | null };

const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;
const marketPickLabel: Record<string, string> = { "home-win": "Home win", draw: "Draw", "away-win": "Away win",
  "home-or-draw": "Home or draw", "away-or-draw": "Away or draw", "home-or-away": "Home or away",
  "over-2.5": "Over 2.5", "under-2.5": "Under 2.5", yes: "Yes", no: "No" };
const catalogueIds = new Set(tipsterMarketCatalogue.map(entry => entry.id));
const friendlyError = (issue: unknown, fallback: string) => issue instanceof TypeError ? fallback : issue instanceof Error ? issue.message : fallback;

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
const FixtureResults = styled.div`display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;`;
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
const ManualFeedTools = styled.div`display: grid; gap: var(--gh-spacing-2);`;
const ManualFeedList = styled(FixtureResults)`
  > [data-match-card-board] > li[data-manual-builder-card] [data-mobile-meta] { padding-block: var(--gh-spacing-0_5); }
  [data-match-status-action] > button { min-block-size: var(--form-control-height); padding-inline: var(--gh-spacing-1_5); }
`;

export function BuilderModeSwitch({ manualSelected }: { manualSelected: boolean }) {
  return <UnderlinedTabs label="Builder mode" tabs={[
    { href: builderHref(), label: "Auto Build", active: !manualSelected },
    { href: `${builderHref()}?mode=manual`, label: "Manual Build", active: manualSelected },
  ]} />;
}

async function post(body: Record<string, unknown>) {
  let response: Response, result: { message?: string };
  try {
    response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    result = await response.json() as { message?: string };
  } catch (issue) {
    console.error("Tipster request failed", issue);
    throw new Error("Unable to reach Tipster services. Please retry.");
  }
  if (!response.ok) throw new Error(result.message ?? "Unable to save this draft.");
  return result as Record<string, unknown>;
}

function displayPick(pick: Pick) {
  return marketPickLabel[pick.outcome] ?? tipsterSelectionPick(pick);
}

function manualSlipSelection(pick: Pick, fixture?: MatchFeedRecord): TipsterSlipSelectionView {
  return {
    fixtureId: pick.fixtureId, kickoffAt: pick.kickoffAt, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam,
    competition: pick.competition, marketFamily: pick.marketFamily, outcome: pick.outcome, line: pick.line,
    oddsDecimal: pick.oddsDecimal, probability: pick.probability ?? (fixture ? forecastProbability(fixture, pick.marketFamily, pick.outcome) : null),
    homeTeamLogoUrl: fixture?.homeTeam.logoUrl ?? null, awayTeamLogoUrl: fixture?.awayTeam.logoUrl ?? null,
    competitionLogoUrl: fixture?.competition.logoUrl ?? null, competitionCountry: fixture?.competition.country ?? null,
    competitionCountryFlagUrl: fixture?.competition.countryFlagUrl ?? null, fixtureStatus: fixture?.status ?? "unknown",
    score: fixture?.score ? { home: fixture.score.home, away: fixture.score.away } : null, selectionResult: "pending",
  };
}

function forecastProbability(fixture: { forecast: MatchFeedRecord["forecast"] }, family: MarketFamily, outcome: string): number | null {
  const forecast = fixture.forecast;
  if (!forecast || "gated" in forecast) return null;
  const market = forecast.markets.find(item => item.market.family === family)?.market;
  return market ? (market.probabilities as Readonly<Record<string, number>>)[outcome] ?? null : null;
}

const ignorePaginationStatus = () => {};

function ManualFeedResults({ data, query, today, locale, picks, onOpen, onRemove, onRecords, onReset, pending }: {
  data: MatchFeedResponse; query: FeedQuery; today: ReportingDate; locale: string; picks: readonly Pick[]; pending: boolean;
  onOpen: (fixture: MatchFeedRecord) => void; onRemove: (fixtureId: string) => void; onRecords: (records: readonly MatchFeedRecord[]) => void;
  onReset: () => void;
}) {
  const { view, phase, error, root, retry, showMore, appendError, appendRetryable, appendRetryAfter } =
    useFeedPagination({ data, query, today, enabled: !pending, onStatus: ignorePaginationStatus, embedded: true });
  const grouping = query.grouping ?? defaultFeedGrouping;
  const groups = useMemo(() => groupFeedMatches(view.records, { ...grouping, locale, markets: query.markets }),
    [grouping, locale, query.markets, view.records]);
  useEffect(() => { onRecords(view.records); }, [onRecords, view.records]);
  const messages = useMemo(() => createMessages(locale), [locale]);
  const foreground = phase === "refresh" || phase === "restore";
  return <ManualFeedList ref={root} tabIndex={-1} role="region" aria-label={messages.text("feed.matchList")}
    aria-busy={pending || foreground || undefined} data-manual-feed-pages data-first-page={view.firstPage} data-last-page={view.lastPage}>
    {groups.length > 0 && <MatchCardBoard locale={locale} rowNumberMaximum={(view.firstPage - 1) * data.pageSize + view.records.length}>
      {groups.map(group => <MatchFeedGroup key={group.key} group={group} locale={locale}>
        {group.records.map(fixture => {
          const selected = picks.find(pick => pick.fixtureId === fixture.fixtureId);
          const probability = selected && data.access.tier === "full" ? forecastProbability(fixture, selected.marketFamily, selected.outcome) ?? selected.probability ?? null : null;
          const action: ReactNode = selected ? <PickActions>
            <Button type="button" variant="secondary" aria-label={`Change ${displayPick(selected)} selection for ${fixture.homeTeam.name} versus ${fixture.awayTeam.name}`}
              onClick={event => { event.preventDefault(); event.stopPropagation(); onOpen(fixture); }}>Change</Button>
            <Button type="button" variant="quiet" aria-label={`Remove ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} from slip`}
              onClick={event => { event.preventDefault(); event.stopPropagation(); onRemove(fixture.fixtureId); }}>Remove</Button>
          </PickActions> : <Button type="button" variant="secondary" aria-label={`Add ${fixture.homeTeam.name} versus ${fixture.awayTeam.name} to slip`}
            onClick={event => { event.preventDefault(); event.stopPropagation(); onOpen(fixture); }}>+ Add to slip</Button>;
          return <li key={fixture.fixtureId} data-manual-builder-card><MatchCard fixture={fixture}
            analysisSlug={canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name)} locale={locale} phoneFeed feedGrouping={grouping.groupBy}
            publishedMarket signedIn={data.access.signedIn} showCopyActions={false} statusAction={action} hideSuggestedPrediction
            {...(selected ? { manualOdds: selected.oddsDecimal, manualMarketLabel: tipsterMarketLabels[selected.marketFamily],
              manualPickLabel: displayPick(selected), manualProbability: probability ?? null } : {})} /></li>;
        })}
      </MatchFeedGroup>)}
    </MatchCardBoard>}
    {view.records.length === 0 && !pending && <p role="status">No eligible upcoming fixtures match these filters.{" "}
      <Button type="button" variant="quiet" onClick={onReset}>Reset filters</Button></p>}
    <FeedPagination firstPage={view.firstPage} shown={view.records.length} locale={locale} data={view.data}
      busy={pending || foreground || phase === "append"} loadingMore={phase === "append"} appendError={appendError}
      appendRetryable={appendRetryable} appendRetryAfter={appendRetryAfter} onShowMore={showMore} error={error} onRetry={retry} />
  </ManualFeedList>;
}

function ManualFixtureBrowser({ initialQuery, initialFeed, today, locale, picks, onOpen, onRemove, onRecords, onAccess }: {
  initialQuery: FeedQuery; initialFeed: InitialFeed; today: ReportingDate; locale: string; picks: readonly Pick[];
  onOpen: (fixture: MatchFeedRecord) => void; onRemove: (fixtureId: string) => void;
  onRecords: (records: readonly MatchFeedRecord[]) => void;
  onAccess: (full: boolean) => void;
}) {
  const router = useRouter();
  const { accepted, pending, error: searchError, text, search, applyQuery, retrySearch, edit } = useLiveFeedSearch({ query: initialQuery, today,
    data: initialFeed.data, access: initialFeed.data?.access ?? { tier: "free", signedIn: false }, suspended: false,
    navigate: () => router.refresh(), refresh: () => router.refresh(), embedded: true });
  const data = accepted?.data ?? initialFeed.data;
  const query = accepted?.query ?? initialQuery;
  const messages = useMemo(() => createMessages(locale), [locale]);
  const marketCatalog = usePublishedFeedMarkets(false);
  useEffect(() => { onAccess(data?.access.tier === "full"); }, [data?.access.tier, onAccess]);
  useEffect(() => {
    if (initialFeed.data) return;
    try {
      const saved = (window.history.state?.goalHintManualFeed ?? JSON.parse(sessionStorage.getItem("goal-hint:manual-feed") ?? "null")) as { parameters?: string; groupBy?: string; groupSort?: string } | undefined;
      if (saved?.parameters) {
        const parameters = new URLSearchParams(saved.parameters);
        const grouping = new URLSearchParams();
        if (saved.groupBy) grouping.set("groupBy", saved.groupBy);
        if (saved.groupSort) grouping.set("groupSort", saved.groupSort);
        const restored = parseFeedQuery(parameters, { today, locale, providerOdds: true });
        if (restored.futureOnly && restored.status === "scheduled" && restored.picks === "all") {
          const preference = parseFeedPageGrouping(grouping);
          applyQuery({ ...restored, ...(preference ? { grouping: preference } : {}) });
          return;
        }
      }
    } catch { /* Invalid or unavailable history state falls back to the default feed. */ }
    applyQuery(initialQuery);
  }, [applyQuery, initialFeed.data, initialQuery, locale, today]);
  useEffect(() => {
    if (!accepted) return;
    try {
      const { grouping } = accepted.query;
      const saved = {
        parameters: serializeFeedQuery(accepted.query, today).toString(),
        ...(grouping ? { groupBy: grouping.groupBy, groupSort: grouping.sortBy } : {}),
      };
      sessionStorage.setItem("goal-hint:manual-feed", JSON.stringify(saved));
      window.history.replaceState({ ...window.history.state, goalHintManualFeed: saved }, "");
    } catch { /* History state is optional. */ }
  }, [accepted, today]);
  const apply = useCallback((next: FeedQuery) => applyQuery({ ...next, page: 1, status: "scheduled", picks: "all", futureOnly: true, result: undefined,
    includeScheduled: undefined, pricedFixturesOnly: undefined }), [applyQuery]);
  const applyLeagues = useCallback((leagues: string[]) => apply({ ...query, search: text, leagues, page: 1 }), [apply, query, text]);
  const applyDate = useCallback((next: FeedQuery) => apply({ ...next, search: text }), [apply, text]);
  const reset = useCallback(() => apply(resetFeedFilters(query)), [apply, query]);
  const onSearchChange = useCallback((value: string, composing: boolean) => composing ? edit(value) : search(value), [edit, search]);
  const onSearchSubmit = useCallback((value: string) => search(value, true), [search]);
  const searchFailure = searchError ? messages.text(searchError === "rate-limited" ? "feed.rateLimited" : "feed.unavailable") : null;
  const initialFailure = !data && !pending && (initialFeed.error !== null || searchError !== null);
  return <>
    <ManualFeedTools><FeedFilters query={query} today={today} dateQuery={query} dateToday={today} scope={feedQueryHref(query, today)} performance={null}
      leagues={data?.leagues ?? []} onApply={apply} onApplyDate={applyDate} onApplyLeagues={applyLeagues} searchText={text}
      onSearchChange={onSearchChange} onSearchSubmit={onSearchSubmit} manualUpcomingOnly
      publishedMarkets={marketCatalog.publishedMarkets} marketsUnavailable={marketCatalog.marketsUnavailable}
      onMarketsOpen={marketCatalog.onMarketsOpen} onMarketsClose={marketCatalog.onMarketsClose} />
      {searchFailure && data && <p role="alert">{searchFailure} <Button type="button" variant="quiet" onClick={retrySearch}>Retry</Button></p>}
    </ManualFeedTools>
    <h2>Upcoming</h2>
    {!data && !initialFailure && <div aria-busy="true"><AppLoading /><p role="status">Loading upcoming fixtures…</p></div>}
    {initialFailure && <p role="alert">Couldn&apos;t load upcoming matches. <Button type="button" variant="quiet" onClick={retrySearch}>Retry</Button></p>}
    {data && <ManualFeedResults data={data} query={query} today={today} locale={locale} picks={picks} pending={pending}
      onOpen={onOpen} onRemove={onRemove} onRecords={onRecords} onReset={reset} />}
  </>;
}

export function TipsterManualBuilder({ draftId: initialDraftId, locale = "en", today, initialQuery, initialFeed }: {
  draftId?: string; locale?: string; today: ReportingDate; initialQuery: FeedQuery; initialFeed: InitialFeed;
}) {
  const [account, setAccount] = useState<Data | null>(null);
  const [accountRetry, setAccountRetry] = useState(0);
  const [fixtureCache, setFixtureCache] = useState<Record<string, MatchFeedRecord>>({});
  const [fullAccess, setFullAccess] = useState(false);
  const [picks, setPicks] = useState<Pick[]>([]), [price, setPrice] = useState(0), [draftId, setDraftId] = useState(initialDraftId ?? null);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<number | null>(null);
  const [draftCode, setDraftCode] = useState<string | null>(null);
  const [bookmakerCodes, setBookmakerCodes] = useState<SlipBookmakerCodeView[]>([]);
  const [codesDirty, setCodesDirty] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(!initialDraftId);
  const [editor, setEditor] = useState<ManualFixture | null>(null), [editorChoice, setEditorChoice] = useState<FeedMarketPick | null>(null);
  const marketRequestId = useRef(0);
  const marketRequest = useRef<AbortController | null>(null);
  const [loadingMarkets, setLoadingMarkets] = useState(false), [busy, setBusy] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [publishedHref, setPublishedHref] = useState<string | null>(null);
  const marketDialogId = useId();
  const messages = useMemo(() => createMessages(locale), [locale]);
  const closeMarketPicker = useCallback(() => {
    marketRequestId.current++;
    marketRequest.current?.abort();
    setEditor(null); setEditorChoice(null); setLoadingMarkets(false); setMarketError(null);
  }, []);
  const openMarketPicker = useCallback(async (fixture: ManualFixtureBase) => {
    const requestId = ++marketRequestId.current;
    marketRequest.current?.abort();
    const controller = new AbortController(); marketRequest.current = controller;
    const current = picks.find(pick => pick.fixtureId === fixture.fixtureId);
    const currentId = current ? tipsterMarketCatalogue.find(entry => entry.marketFamily === current.marketFamily && entry.outcome === current.outcome)?.id ?? null : null;
    const options = tipsterMarketCatalogue.map(entry => ({ marketFamily: entry.marketFamily, outcome: entry.outcome, line: entry.line,
      odds: null, probability: forecastProbability(fixture, entry.marketFamily, entry.outcome) }));
    setLoadingMarkets(true); setMarketError(null); setEditor({ ...fixture, manualPrices: options }); setEditorChoice(currentId); setError(null); setNotice(null);
    try {
      const params = new URLSearchParams({ id: fixture.fixtureId });
      if (fixture.forecast && !("gated" in fixture.forecast) && fixture.cycleId) {
        params.set("revision", fixture.forecast.revisionId); params.set("cycle", fixture.cycleId);
      }
      const response = await fetch(`/api/tipster-slips/fixtures?${params}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Market data is temporarily unavailable.");
      const result = await response.json() as { fixtures: FixtureOptions[] };
      const optionSet = result.fixtures.find(item => item.id === fixture.fixtureId);
      if (!optionSet) throw new Error("This fixture no longer has eligible Tipster markets.");
      if (requestId !== marketRequestId.current) return;
      const manualPrices = optionSet.prices;
      setEditor({ ...fixture, manualPrices });
    } catch (issue) {
      if (requestId === marketRequestId.current && !controller.signal.aborted) {
        console.error("Manual market values failed", issue);
        setMarketError("Market values are temporarily unavailable. Please retry.");
      }
    } finally {
      if (requestId === marketRequestId.current) setLoadingMarkets(false);
    }
  }, [picks]);
  useEffect(() => () => marketRequest.current?.abort(), []);

  useEffect(() => {
    let active = true;
    fetch("/api/account/tipster", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("Sign in to use Manual Build.");
      return response.json() as Promise<Data>;
    }).then(value => { if (active) { setAccount(value); setError(null); } }).catch(issue => {
      if (active) { console.error("Tipster access failed", issue); setError(friendlyError(issue, "Unable to load Tipster access.")); }
    });
    return () => { active = false; };
  }, [accountRetry]);

  useEffect(() => {
    if (!initialDraftId) return;
    let active = true;
    fetch(`/api/account/tipster?scope=draft&id=${encodeURIComponent(initialDraftId)}`, { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("This draft is unavailable.");
      return response.json() as Promise<{ id: string; code: string; priceUgx: number; updatedAt: string; selections: Pick[]; codes?: SlipBookmakerCodeView[] }>;
    }).then(value => { if (active) { const savedAt = Date.parse(value.updatedAt);
      setDraftId(value.id); setDraftCode(value.code); setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      setPrice(value.priceUgx); setPicks(value.selections); setBookmakerCodes(value.codes ?? []); setDraftLoaded(true); } })
      .catch(issue => { if (active) setError(friendlyError(issue, "Unable to open this draft.")); });
    return () => { active = false; };
  }, [initialDraftId]);

  const profileId = account?.profile?.id, approved = account?.application.status === "approved";
  // Keep the editable slip through mode switches and match-detail navigation in this tab.
  useEffect(() => {
    if (!profileId || !approved || !draftLoaded) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const key = `goal-hint:manual-slip:${profileId}`;
      if (!initialDraftId) {
        try {
          const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as {
            picks?: Pick[]; price?: number; draftId?: string | null; draftCode?: string | null; updatedAt?: number | null;
          } | null;
          if (stored && Array.isArray(stored.picks) && tipsterDraftSchema.safeParse({ priceUgx: stored.price, selections: stored.picks }).success &&
            stored.picks.every(pick => typeof pick.kickoffAt === "string" && typeof pick.homeTeam === "string" &&
              typeof pick.awayTeam === "string" && typeof pick.competition === "string" &&
              (pick.oddsDecimal === null || typeof pick.oddsDecimal === "string"))) {
            setPicks(stored.picks); setPrice(stored.price!); setDraftId(stored.draftId ?? null);
            setDraftCode(stored.draftCode ?? null); setDraftUpdatedAt(stored.updatedAt ?? null);
            if (stored.draftId) {
              fetch(`/api/account/tipster?scope=draft&id=${encodeURIComponent(stored.draftId)}`, { cache: "no-store" })
                .then(async response => response.ok ? await response.json() as { codes?: SlipBookmakerCodeView[] } : null)
                .then(value => { if (active && value) setBookmakerCodes(value.codes ?? []); })
                .catch(() => { /* A draft remains editable when its codes cannot be loaded. */ });
            }
          }
        } catch { /* Session storage may be unavailable. */ }
      }
      setSessionKey(key);
    });
    return () => { active = false; };
  }, [profileId, approved, draftLoaded, initialDraftId]);

  useEffect(() => {
    if (!sessionKey) return;
    try {
      if (!picks.length) sessionStorage.removeItem(sessionKey);
      else sessionStorage.setItem(sessionKey, JSON.stringify({ picks, price, draftId, draftCode, updatedAt: draftUpdatedAt }));
    } catch { /* Session storage may be unavailable. */ }
  }, [sessionKey, picks, price, draftId, draftCode, draftUpdatedAt]);

  const onFixtureRecords = useCallback((records: readonly MatchFeedRecord[]) => {
    setFixtureCache(current => Object.assign({}, current, Object.fromEntries(records.map(record => [record.fixtureId, record]))));
  }, []);

  const totalOdds = useMemo(() => picks.length && picks.every(pick => pick.oddsDecimal !== null)
    ? totalDecimalOdds(picks.map(pick => pick.oddsDecimal!)) : null, [picks]);
  const fixturesById = useMemo(() => new Map(Object.entries(fixtureCache)), [fixtureCache]);
  const editorFixture = editor;

  function removePick(fixtureId: string) {
    setPicks(current => current.filter(pick => pick.fixtureId !== fixtureId));
  }

  function applyMarketPicker() {
    if (!editor || !editorChoice || !editorFixture) return;
    if (picks.length >= 30 && !picks.some(pick => pick.fixtureId === editor.fixtureId)) {
      setMarketError("A slip can contain up to 30 selections."); return;
    }
    const identity = tipsterCatalogueByPick.get(editorChoice);
    const choice = identity && editor.manualPrices.find(option => option.marketFamily === identity.marketFamily && option.outcome === identity.outcome);
    if (!choice) return;
    const pick: Pick = { fixtureId: editorFixture.fixtureId,
      kickoffAt: editorFixture.kickoffAt === null ? "" : new Date(editorFixture.kickoffAt).toISOString(),
      homeTeam: editorFixture.homeTeam.name ?? "Home team", awayTeam: editorFixture.awayTeam.name ?? "Away team",
      competition: editorFixture.competition.name ?? "Competition", marketFamily: choice.marketFamily, outcome: choice.outcome,
      line: choice.line ?? null, oddsDecimal: choice.odds, probability: choice.probability ?? null };
    setError(null); setPicks(current => current.some(existing => existing.fixtureId === pick.fixtureId)
      ? current.map(existing => existing.fixtureId === pick.fixtureId ? pick : existing) : [...current, pick]);
    closeMarketPicker();
  }
  function openChange(pick: Pick) {
    const fixture = fixturesById.get(pick.fixtureId);
    void openMarketPicker(fixture ?? { fixtureId: pick.fixtureId, kickoffAt: Date.parse(pick.kickoffAt) || null,
      homeTeam: { name: pick.homeTeam }, awayTeam: { name: pick.awayTeam }, competition: { name: pick.competition },
      forecast: null, cycleId: null });
  }

  function draftPayload() {
    return { priceUgx: price, selections: picks.map(({ fixtureId, marketFamily, outcome, line }) => ({ fixtureId, marketFamily, outcome, line })) };
  }
  const codesPayload = () => codesDirty ? { codes: bookmakerCodes.map(({ id, code }) => ({ bookmakerId: id, code })) } : {};
  async function saveDraft() {
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload(), ...codesPayload() });
      setCodesDirty(false);
      setDraftId(String(result.id)); setDraftCode(String(result.code));
      const savedAt = typeof result.updatedAt === "string" ? Date.parse(result.updatedAt) : NaN;
      setDraftUpdatedAt(Number.isFinite(savedAt) ? savedAt : null);
      if (Array.isArray(result.selections)) setPicks((result.selections as Pick[]).map(selection => ({ ...selection,
        probability: picks.find(pick => pick.fixtureId === selection.fixtureId && pick.marketFamily === selection.marketFamily && pick.outcome === selection.outcome)?.probability ?? null })));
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
      const saved = await post({ action: "save-draft", ...(draftId ? { id: draftId } : {}), draft: draftPayload(), ...codesPayload() });
      const result = await post({ action: "publish", id: saved.id, confirmed: true });
      const code = String(result.code); setDraftId(null); setDraftUpdatedAt(null); setDraftCode(code); setPicks([]); setBookmakerCodes([]); setCodesDirty(false);
      setPublishedHref(`/en/slips?source=tipster&slip=${encodeURIComponent(code)}`);
      setNotice("Slip published.");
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
  if (!account) return <CriteriaPanel aria-busy={!error || undefined}><p role={error ? "alert" : "status"}>{error ?? "Loading Tipster access…"}</p>
    {error && <Button type="button" variant="quiet" onClick={() => { setError(null); setAccountRetry(value => value + 1); }}>Retry</Button>}
  </CriteriaPanel>;
  if (!account.profile || account.application.status !== "approved") return <CriteriaPanel>
    <h2>Manual Build is for approved Tipsters</h2><p>Continue using Auto Build, or apply for Tipster access from your account.</p>
    <ButtonLink href="/en/account?section=tipster">Become a Tipster</ButtonLink>
  </CriteriaPanel>;

  const totalOddsLabel = totalOdds ?? (picks.some(pick => pick.oddsDecimal === null) && picks.some(pick => pick.oddsDecimal !== null)
    ? "Partial odds" : "Unavailable");
  const publishedToday = account.allowance?.publishedToday ?? 0, dailyLimit = account.allowance?.dailyLimit ?? 3;
  const priceIsValid = !!account.pricing && eligiblePrice(price, account.pricing);
  const publishDisabled = busy || !picks.length || !priceIsValid || publishedToday >= dailyLimit;
  return <div aria-busy={busy || loadingMarkets || undefined}>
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
        <FeedStateProvider initial={{ query: initialQuery, today, data: initialFeed.data }}>
          <ManualFixtureBrowser initialQuery={initialQuery} initialFeed={initialFeed} today={today} locale={locale} picks={picks}
            onOpen={openMarketPicker} onRemove={removePick} onRecords={onFixtureRecords} onAccess={setFullAccess} />
        </FeedStateProvider>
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
              return <TipsterSlipSelectionRow key={pick.fixtureId} selection={manualSlipSelection(pick, fixture)} compact showForecastProbability={fullAccess}
                position={index + 1} locale={locale} selectionAction={action} />;
            })}
          </ol>
          <CriteriaPanel as="section" aria-label="Optional bookmaker codes">
            <h3>Bookmaker Codes (optional)</h3>
            {bookmakerCodes.map(item => <Inline key={item.id}><BookmakerLogo bookmaker={item} /><strong>{item.name}</strong><code>{item.code}</code></Inline>)}
            <Button type="button" variant="secondary" onClick={() => setCodesOpen(true)}>
              {bookmakerCodes.length ? "Manage Bookmaker Codes" : "Add Bookmaker Code"}
            </Button>
          </CriteriaPanel>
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
    {codesOpen && <SlipBookmakerCodesDialog initial={bookmakerCodes} locale={locale} onClose={() => setCodesOpen(false)}
      onSave={value => { setBookmakerCodes(value); setCodesDirty(true); }} />}
    <CatalogueMarketPicker id={marketDialogId} locale={locale} open={!!editor} singleSelection allowedIds={catalogueIds}
      selectedIds={editorChoice ? [editorChoice] : []} groupModes={() => undefined} fallback={<Note>Choose one outcome for this fixture.</Note>}
      status={picks.length >= 30 && editor && !picks.some(pick => pick.fixtureId === editor.fixtureId) ? <p role="status">A slip can contain up to 30 selections.</p> : loadingMarkets ? <p role="status">Loading market values…</p> : marketError && editor ? <p role="alert">{marketError}{" "}
        <Button type="button" variant="quiet" onClick={() => void openMarketPicker(editor)}>Retry</Button></p> : null}
      pickFacts={id => {
        const entry = tipsterCatalogueByPick.get(id);
        const option = entry && editor?.manualPrices.find(item => item.marketFamily === entry.marketFamily && item.outcome === entry.outcome);
        const facts = [option?.odds, option?.probability == null ? null : messages.number(option.probability, { style: "percent", maximumFractionDigits: 0 })].filter(Boolean);
        return <OutcomeFacts>{facts.length ? ` · ${facts.join(" · ")}` : " · Unavailable"}</OutcomeFacts>;
      }}
      onPick={(id, checked) => setEditorChoice(checked ? id : null)} onReset={() => setEditorChoice(null)}
      onApply={applyMarketPicker} onCancel={closeMarketPicker} applyDisabled={!editorChoice || loadingMarkets || !!marketError || (picks.length >= 30 && !!editor && !picks.some(pick => pick.fixtureId === editor.fixtureId))} />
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
