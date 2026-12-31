"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/controls";
import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { overnightRefreshInterval } from "@/domain/best-slip-publication-hour";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { SearchBar } from "@/components/ui/search-bar";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { addReportingDays, type ReportingDate } from "@/domain/calendar";
import type { MatchFeedResponse } from "@/domain/match-feed";
import type { TipsterId } from "@/domain/tipster-id";
import { tipsterFeedCriteria, tipsterFeedPageSize, tipsterRating, type TipsterFeedSort, type TipsterFeedStatus, type TipsterFilters } from "@/domain/tipster-feed";
import type { PerformanceSummaryCounts } from "@/domain/performance-summary";
import type { BestSlipsResult } from "@/domain/best-slips";
import type { SlipSelection } from "@/domain/slip-builder";
import type { SlipMatchState } from "@/domain/slip-match-state";
import { earliestSlipKickoff } from "@/domain/slip-kickoff-order";
import { publicBestSlipPath } from "@/domain/public-best-slip";
import { CriteriaPanel, SlipList, SlipStack } from "./slip-styles";
import { FiltersPanel } from "./best-slips-filter-styles";
import { BestSlipsPagination } from "./best-slips-browse-presentation";
import { TipsterFeedFilters } from "./tipster-feed-filters";
import { TipsterSlipCard, readTipsterSlip, type TipsterCardData } from "./tipster-slip-card";
import { getMemberSessionSnapshot, getServerMemberSessionSnapshot, getSubscriptionSnapshot, getServerSubscriptionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { useSlipViewerRole } from "./use-ordinary-slip-view";
import { useGoalHintCodeCounts } from "./goal-hint-code-actions";
import { SlipMatchRefreshProvider } from "./slip-match-refresh";
import type { BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import { resolveBestSlipsDates, type BestSlipsPeriod } from "@/domain/best-slips-query";
import type { TipsterSlipSelectionView } from "@/domain/tipster-slips";
import { defaultSlipKickoffInterval, defaultTipsterJoinedSince, slipToday } from "@/domain/slip-filter-window";
import type { DateTimeInterval } from "@/domain/date-time";

type TipsterResult = { today: ReportingDate; leagues: MatchFeedResponse["leagues"]; slips: TipsterCardData[]; statistics: PerformanceSummaryCounts; nextCursor: string | null; signedIn: boolean };
type Result = { today: ReportingDate; leagues: MatchFeedResponse["leagues"]; slips: TipsterCardData[]; statistics: PerformanceSummaryCounts;
  nextCursor: string | null; signedIn: boolean; bestPage: number; bestHasMore: boolean; bestEntitled: boolean; wonFirst: boolean };

const defaultBand: BestSlipsBrowseFilterBand = "all";

function tipsterSelection(selection: SlipSelection, states: readonly SlipMatchState[] = []): TipsterSlipSelectionView {
  const state = states.find(item => item.fixtureId === selection.fixtureId && item.family === selection.family && item.selection === selection.selection);
  const line = /(?:^|[-:])(\d+(?:\.\d+)?)(?:$|[-:])/u.exec(selection.selection);
  return { fixtureId: selection.fixtureId, kickoffAt: new Date(selection.kickoffAt).toISOString(), homeTeam: selection.homeTeam.name ?? "Unknown team",
    awayTeam: selection.awayTeam.name ?? "Unknown team", competition: selection.competition.name ?? "Unknown competition", marketFamily: selection.family, outcome: selection.selection,
    line: line ? Number(line[1]) : null, oddsDecimal: selection.odds, probability: selection.probability,
    homeTeamLogoUrl: selection.homeTeam.logoUrl ?? null, awayTeamLogoUrl: selection.awayTeam.logoUrl ?? null,
    competitionLogoUrl: selection.competition.logoUrl ?? null, competitionCountry: selection.competition.country ?? null,
    competitionCountryFlagUrl: selection.competition.countryFlagUrl ?? null, fixtureStatus: state?.status ?? "unknown",
    liveClock: state?.liveClock ?? null, score: state?.score ?? null, selectionResult: state?.outcome ?? "pending" };
}

function goalHintCards(result: BestSlipsResult, locale: string): TipsterCardData[] {
  const statistics = result.statistics ?? { total: 0, won: 0, lost: 0, pending: 0 };
  const settledCount = statistics.won + statistics.lost;
  const performance = { published: statistics.total, won: statistics.won, settledCount,
    winRate: settledCount ? Math.round(statistics.won / settledCount * 10_000) / 100 : null,
    rating: tipsterRating(statistics.won, statistics.lost) };
  return result.slips.map(view => {
    const publicationDay = view.publicationDay ?? result.day;
    const publishedAt = new Date(view.publishedAt ?? Date.parse(`${publicationDay}T00:00:00+03:00`)).toISOString();
    const code = `GH:${view.id ?? `${publicationDay}:${view.rank}`}`;
    return { source: "goalhint", code, tipsterNickname: "Goal Hint", tipsterCode: "Goal Hint", joinedAt: publishedAt, publishedAt,
      kickoffAt: earliestSlipKickoff(view.slip?.selections.map(selection => selection.kickoffAt)
        ?? view.preview?.map(({ fixture }) => fixture.kickoffAt) ?? []),
      priceUgx: 0, totalOdds: Number(view.totalOdds), averageProbability: view.averageProbability, selectionCount: view.matchCount,
      status: view.outcome ?? "pending", ...(view.status ? { displayStatus: view.status } : {}), performance, locked: !view.slip, purchaseRequired: false,
      paymentStatus: null, own: false, shareable: true, canManageCodes: false, ...(view.id ? { goalHintId: view.id } : {}),
      ...(view.bookingCountry && { bookingCountry: view.bookingCountry }), goalHintRank: view.rank, publicHref: publicBestSlipPath(locale, publicationDay, view.rank),
      ...(view.slip ? { selections: view.slip.selections.map(selection => tipsterSelection(selection, view.matchStates)) } : {}),
      ...(view.slip ? { goalHintSlip: view.slip, matchStates: view.matchStates ?? [] } : {}),
      ...(view.preview ? { preview: view.preview } : {}) };
  });
}

function bestSlipsParameters(period: BestSlipsPeriod, dates: { from: ReportingDate; to: ReportingDate } | null | undefined, status: TipsterFeedStatus,
  filters: TipsterFilters, oddsBand: BestSlipsBrowseFilterBand, page = 1, interval?: DateTimeInterval) {
  const params = new URLSearchParams({ period, status, oddsBand: filters.oddsBands?.length ? "all" : oddsBand, page: String(page) });
  if (filters.oddsBands?.length) params.set("oddsBands", filters.oddsBands.join(","));
  if (filters.bookmakers?.length) params.set("bookmakers", filters.bookmakers.join(","));
  if (filters.countries?.length) params.set("countries", filters.countries.join(","));
  if (filters.leagues?.length) params.set("leagues", filters.leagues.join(","));
  if (period === "custom" && dates) { params.set("from", dates.from); params.set("to", dates.to); }
  if (interval && period === "custom") { params.set("start", interval.from); params.set("end", interval.to); }
  if (filters.probabilityMin !== undefined) params.set("probMin", String(filters.probabilityMin));
  if (filters.probabilityMax !== undefined) params.set("probMax", String(filters.probabilityMax));
  if (filters.matchesMin !== undefined) params.set("matchesMin", String(filters.matchesMin));
  if (filters.matchesMax !== undefined) params.set("matchesMax", String(filters.matchesMax));
  return params.toString();
}

function compareUnifiedSlips(left: TipsterCardData, right: TipsterCardData, wonFirst: boolean, sort: string) {
  const category = (slip: TipsterCardData) => {
    if (slip.status === "won") return wonFirst ? 0 : 2;
    if (slip.status === "lost" || slip.status === "void" || slip.status === "cancelled") return 3;
    if (slip.displayStatus === "in-progress") return wonFirst ? 1 : 0;
    return wonFirst ? 2 : 1;
  };
  const statusOrder = category(left) - category(right);
  if (statusOrder) return statusOrder;
  const performanceOrder = sort === "recent" ? 0 : sort === "price-low" ? left.priceUgx - right.priceUgx
    : sort === "highest-odds" ? (right.totalOdds ?? -1) - (left.totalOdds ?? -1)
      : sort === "win-rate" ? (right.performance.winRate ?? -1) - (left.performance.winRate ?? -1)
        : (right.performance.rating ?? -1) - (left.performance.rating ?? -1)
          || (right.performance.winRate ?? -1) - (left.performance.winRate ?? -1);
  return performanceOrder || (sort === "recent" ? right.publishedAt.localeCompare(left.publishedAt) : 0)
    || right.publishedAt.localeCompare(left.publishedAt) || left.code.localeCompare(right.code);
}

export function TipsterSlips({ initial, initialCode, initialTipsterId, initialBestPage = 1, initialBand = defaultBand, initialPeriod = "today", initialOperationalDay, initialInterval, locale, today }: {
  initial: ReturnType<typeof tipsterFeedCriteria>;
  initialCode?: string; initialTipsterId?: TipsterId; initialBestPage?: number; initialBand?: BestSlipsBrowseFilterBand;
  initialOperationalDay?: ReportingDate; initialPeriod?: BestSlipsPeriod; initialInterval?: DateTimeInterval | undefined; locale: string; today: ReportingDate;
}) {
  const [query, setQuery] = useState(initialTipsterId ?? initial.query), [search, setSearch] = useState(initialTipsterId ?? initial.query);
  const [period, setPeriod] = useState<BestSlipsPeriod>(initialPeriod), [dates, setDates] = useState(initial.dates);
  const [chosenInterval, setKickoffInterval] = useState(initialInterval);
  const [day, setDay] = useState(initialOperationalDay ?? today);
  const rolling = period === "today";
  const interval = useMemo(() => rolling ? defaultSlipKickoffInterval(day) : chosenInterval, [rolling,day,chosenInterval]);
  const requestPeriod = rolling ? "custom" : period;
  const [oddsBand, setOddsBand] = useState<BestSlipsBrowseFilterBand>(initialBand);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const loaded = useRef({ parameters: "", tipsterCount: 0, bestPage: 0 });
  const [sort, setSort] = useState<TipsterFeedSort>(initial.sort), [status, setStatus] = useState<TipsterFeedStatus>(initial.status);
  const [filters, setFilters] = useState<TipsterFilters>(() => ({ joinedSince: defaultTipsterJoinedSince, ...initial.filters,
    ...(initial.filters.oddsBands?.length || initialBand === "all" ? {} : { oddsBands: [initialBand] }) })), [filterOpen, setFilterOpen] = useState(false);
  const [result, setResult] = useState<{ identity: string; data: Result } | null>(null);
  const [sharedResult, setShared] = useState<{ identity: string; code: string; data: TipsterCardData } | null>(null);
  const [pending, setPending] = useState(true), [appending, setAppending] = useState(false);
  const [error, setError] = useState<string | null>(null), [appendFailed, setAppendFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const initialPage = useRef(initialBestPage);
  const dialogId = useId(), request = useRef<AbortController | null>(null);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const identity = useSyncExternalStore(subscribeMemberSession, getMemberSessionSnapshot, getServerMemberSessionSnapshot) ?? "";
  const { ordinary, tipster, noTipsterProfile } = useSlipViewerRole();
  const subscription = useSyncExternalStore(subscribeMemberSession, getSubscriptionSnapshot, getServerSubscriptionSnapshot);
  const unsubscribedOrdinary = ordinary && noTipsterProfile && subscription !== null && !subscription.activeUntil;
  const subscribedOrdinary = ordinary && noTipsterProfile && subscription !== null && !!subscription.activeUntil;
  const resultIdentity = rolling ? JSON.stringify([identity,day]) : identity;
  const page = result?.identity === resultIdentity ? result.data : null;
  const shared = sharedResult?.identity === identity && sharedResult.code === initialCode ? sharedResult.data : null;
  const defaultInterval = defaultSlipKickoffInterval(day);
  const defaultWindow = rolling || period === "custom" && interval?.from === defaultInterval.from && interval.to === defaultInterval.to;
  const filterCount = Object.entries(filters).filter(([key, value]) => value !== undefined && !(key === "joinedSince" && value === defaultTipsterJoinedSince)).length + Number(status !== "all")
    + Number(period !== "upcoming" && !defaultWindow) + Number(sort !== "live-first") + Number(oddsBand !== "all");
  const activeDates = useMemo((): { from: ReportingDate; to: ReportingDate } | null | undefined => {
    if (period === "today") return { from: day, to: addReportingDays(day,1) };
    if (period === "all") return null;
    if (period === "custom") return dates;
    const range = resolveBestSlipsDates({ period, status: "all", page: 1 }, today);
    return range.from && range.to ? { from: range.from, to: range.to } : undefined;
  }, [dates, period, today, day]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), 180);
    return () => clearTimeout(timer);
  }, [query]);

  const tipsterParameters = new URLSearchParams({ q: search, ...(activeDates && activeDates !== null ? activeDates : {}), ...(activeDates === null && { period: "all" }), sort, status,
    ...(interval ? { start: interval.from, end: interval.to } : {}), filters: JSON.stringify(filters) }).toString();
  const bestParameters = bestSlipsParameters(requestPeriod, activeDates, status, filters, oddsBand, 1, interval);
  const parameters = JSON.stringify([tipsterParameters, bestParameters]);
  useEffect(() => {
    const active = new AbortController();
    request.current?.abort(); request.current = active;
    let reading = false;
    async function read(quiet: boolean) {
      if (reading || request.current !== active) return;
      reading = true;
      if (!quiet) { setPending(true); setAppending(false); setError(null); setAppendFailed(false); }
      try {
        const sameParameters = loaded.current.parameters === parameters;
        const target = sameParameters ? loaded.current : { parameters, tipsterCount: 0, bestPage: initialPage.current };
        const params = new URLSearchParams(tipsterParameters);
        const tipsterCount = Math.max(tipsterFeedPageSize, target.tipsterCount);
        const tipsterSlips: TipsterCardData[] = [];
        let tipsterData: TipsterResult;
        do {
          params.set("limit", String(Math.min(120, Math.max(tipsterFeedPageSize, tipsterCount - tipsterSlips.length))));
          const response = await fetch("/api/tipster-slips?" + params, { cache: "no-store", signal: active.signal });
          if (!response.ok) throw new Error("Tipster slips are temporarily unavailable.");
          tipsterData = await response.json() as TipsterResult;
          tipsterSlips.push(...tipsterData.slips);
          if (tipsterData.nextCursor) params.set("before", tipsterData.nextCursor);
        } while (tipsterData.nextCursor && tipsterData.slips.length && tipsterSlips.length < tipsterCount);

        const bestPageCount = Math.max(1, target.bestPage);
        const firstBestPage = bestPageCount > 6 ? bestPageCount : 1;
        const bestPages: BestSlipsResult[] = [];
        let bestData: BestSlipsResult | undefined;
        for (let pageNumber = firstBestPage; pageNumber <= bestPageCount; pageNumber++) {
          const response = await fetch("/api/best-slips?" + bestSlipsParameters(requestPeriod, activeDates, status, filters, oddsBand, pageNumber, interval),
            { cache: "no-store", signal: active.signal });
          if (!response.ok) throw new Error("Goal Hint slips are temporarily unavailable.");
          bestData = await response.json() as BestSlipsResult;
          bestPages.push(bestData);
          if (!bestData.browse?.hasMore) break;
        }
        if (!bestData) throw new Error("Goal Hint slips are temporarily unavailable.");
        if (!active.signal.aborted && request.current === active) {
          const goalHint = goalHintCards({ ...bestData, slips: bestPages.flatMap(page => page.slips) }, locale);
          const statistics = { total: tipsterData.statistics.total + (bestData.statistics?.total ?? 0),
            won: tipsterData.statistics.won + (bestData.statistics?.won ?? 0),
            lost: tipsterData.statistics.lost + (bestData.statistics?.lost ?? 0),
            pending: tipsterData.statistics.pending + (bestData.statistics?.pending ?? 0),
            void: (tipsterData.statistics.void ?? 0) + (bestData.statistics?.void ?? 0),
            cancelled: (tipsterData.statistics.cancelled ?? 0) + (bestData.statistics?.cancelled ?? 0) };
          loaded.current = { parameters, tipsterCount: tipsterSlips.length,
            bestPage: bestPages.at(-1)?.browse?.query.page ?? bestPages.length };
          const leagues = new Map([...tipsterData.leagues, ...bestPages.flatMap(page => page.leagues ?? [])].map(league => [league.id, league]));
          setResult({ identity: resultIdentity, data: { today: bestData.day, leagues: [...leagues.values()],
            slips: [...tipsterSlips, ...goalHint], statistics, nextCursor: tipsterData.nextCursor,
            signedIn: bestData.access?.signedIn ?? tipsterData.signedIn, bestPage: bestPages.at(-1)?.browse?.query.page ?? bestPages.length,
            bestHasMore: bestData.browse?.hasMore ?? false, bestEntitled: bestData.entitled === true,
            wonFirst: bestData.browse?.wonFirst === true } });
          initialPage.current = 1;
        }
      } catch (issue) {
        if (!quiet && !active.signal.aborted) setError(issue instanceof Error ? issue.message : "Unable to load Tipster slips.");
      } finally { reading = false; if (!quiet && !active.signal.aborted) setPending(false); }
    }
    const timer = setTimeout(() => void read(false), 0);
    const resume = () => {
      if (document.hidden) return;
      const current = slipToday(Date.now()).day;
      if (current !== day) {
        if (rolling) { request.current?.abort(); active.abort(); initialPage.current = 1; }
        setDay(current);
        if (rolling) return;
      }
      void read(true);
    };
    let poll: ReturnType<typeof setTimeout>;
    const schedule = () => { poll = setTimeout(() => { resume(); schedule(); }, overnightRefreshInterval(Date.now(), 60_000)); };
    schedule();
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      clearTimeout(timer); clearTimeout(poll); request.current?.abort(); active.abort();
    };
  }, [activeDates, dates, filters, interval, oddsBand, parameters, revision, resultIdentity, locale, requestPeriod, status, tipsterParameters, rolling, day]);

  useEffect(() => {
    if (!initialCode) return;
    const active = new AbortController();
    const read = () => readTipsterSlip(initialCode, active.signal, true).then(summary => {
      if (!active.signal.aborted) { setUnavailable(null); setShared({ identity, code: initialCode, data: summary }); }
    }).catch(() => { if (!active.signal.aborted) { setShared(null); setUnavailable(initialCode); } });
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, 60_000);
    return () => { active.abort(); clearInterval(timer); };
  }, [initialCode, identity, revision]);

  async function loadMore() {
    if (!page || (!page.nextCursor && !page.bestHasMore) || appending || pending) return;
    const active = new AbortController();
    const previous = request.current;
    request.current = active; setAppending(true); setAppendFailed(false);
    try {
      const [tipsterData, bestData] = await Promise.all([
        page.nextCursor ? (() => {
          const params = new URLSearchParams(tipsterParameters); params.set("before", page.nextCursor!);
          return fetch("/api/tipster-slips?" + params, { cache: "no-store", signal: active.signal }).then(async response => {
            if (response.status === 409) { refresh(); return null; }
            if (!response.ok) throw new Error("Unable to load more Tipster slips.");
            return await response.json() as TipsterResult;
          });
        })() : Promise.resolve(null),
        page.bestHasMore ? fetch("/api/best-slips?" + bestSlipsParameters(requestPeriod, activeDates, status, filters, oddsBand, page.bestPage + 1, interval),
          { cache: "no-store", signal: active.signal }).then(async response => {
            if (!response.ok) throw new Error("Unable to load more Goal Hint slips.");
            return await response.json() as BestSlipsResult;
          }) : Promise.resolve(null),
      ]);
      if (!tipsterData && !bestData) return;
      if (!active.signal.aborted) {
        const goalHint = bestData ? goalHintCards(bestData, locale) : [];
        const slips = [...new Map([...page.slips, ...(tipsterData?.slips ?? []), ...goalHint].map(item => [item.code, item])).values()];
        const nextTipsterCount = page.slips.filter(item => item.source !== "goalhint").length + (tipsterData?.slips.length ?? 0);
        const nextBestPage = bestData?.browse?.query.page ?? page.bestPage;
        loaded.current = { parameters, tipsterCount: nextTipsterCount, bestPage: nextBestPage };
        setResult({ identity: resultIdentity, data: { ...page, today: bestData?.day ?? page.today, slips,
          nextCursor: tipsterData ? tipsterData.nextCursor : page.nextCursor, bestPage: nextBestPage,
          bestHasMore: bestData?.browse?.hasMore ?? page.bestHasMore, bestEntitled: bestData?.entitled ?? page.bestEntitled,
          wonFirst: bestData?.browse?.wonFirst === true } });
      }
    } catch { if (!active.signal.aborted) setAppendFailed(true); }
    finally { if (!active.signal.aborted) { request.current = previous; setAppending(false); } }
  }

  const codeIds = useMemo(() => {
    const params = new URLSearchParams();
    for (const card of page?.slips ?? []) if (card.source === "goalhint" && card.goalHintId) params.append("id", card.goalHintId);
    return params.toString();
  }, [page?.slips]);
  const codeCounts = useGoalHintCodeCounts(codeIds, page?.bestEntitled ?? false);
  const cards = useMemo(() => (page?.slips ?? []).map(card => card.source === "goalhint" ? { ...card,
    codeCount: card.goalHintId ? codeCounts?.counts[card.goalHintId] ?? 0 : 0, codeAdmin: codeCounts?.admin ?? false } : card), [page?.slips, codeCounts]);
  const watchedSlips = useMemo(() => cards.flatMap(card => card.source === "goalhint" && card.goalHintSlip ? [card.goalHintSlip] : []), [cards]);
  const initialStates = useMemo(() => cards.flatMap(card => card.source === "goalhint" ? card.matchStates ?? [] : []), [cards]);
  const showShared = filterCount === 0 && search === (initialTipsterId ?? "") && (period === "upcoming" || period === "today" || defaultWindow);
  const normal = initialCode && showShared ? cards.filter(card => card.code !== initialCode) : cards;
  const text = search.trim().toLocaleLowerCase("en");
  const visible = (shared && showShared ? [shared, ...normal] : normal).filter(card => card.source !== "goalhint" ||
    (!text || [card.code, card.tipsterNickname, card.tipsterCode, card.totalOdds === null ? "" : String(card.totalOdds)].some(value => value.toLocaleLowerCase("en").includes(text))) &&
    (!filters.identity || card.tipsterNickname.toLocaleLowerCase("en").includes(filters.identity.toLocaleLowerCase("en"))) &&
    (!filters.pricing || (filters.pricing === "free") === (card.priceUgx === 0)) &&
    (!filters.priceMin || card.priceUgx >= filters.priceMin) && (!filters.priceMax || card.priceUgx <= filters.priceMax) &&
    (!filters.oddsMin || (card.totalOdds ?? -1) >= filters.oddsMin) && (!filters.oddsMax || (card.totalOdds ?? -1) <= filters.oddsMax) &&
    (!filters.ratingMin || (card.performance.rating ?? -1) >= filters.ratingMin) &&
    (!filters.ratingMax || (card.performance.rating ?? Infinity) <= filters.ratingMax) &&
    (!filters.winRateMin || (card.performance.winRate ?? -1) >= filters.winRateMin) &&
    (!filters.winRateMax || (card.performance.winRate ?? Infinity) <= filters.winRateMax) &&
    (!filters.settledMin || card.performance.settledCount >= filters.settledMin))
    .sort((left, right) => compareUnifiedSlips(left, right, page?.wonFirst ?? true, sort));
  const target = showShared ? shared?.code : undefined;
  const focusTarget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    focusTarget.current?.focus({ preventScroll: true });
    focusTarget.current?.scrollIntoView({ block: "center" });
  }, [target]);
  useMobileScreenRefresh({ refresh, blocked: pending || appending });
  const searchBar = <SearchBar label="Search tipster or slip" value={query} onChange={event => setQuery(event.target.value)}
    submitLabel="Search" onSearch={() => { if (query === search) refresh(); else setSearch(query); }}
    filters={{ label: "Filters", dialogId, open: filterOpen, onOpen: () => setFilterOpen(true), count: filterCount, showLabel: true,
      mobileIconOnly: true }} />;
  return <SlipStack data-unified-slips data-best-slips-page aria-busy={pending || appending || undefined}>
    <AppBrandBar locale={locale} />
    <AppLoading active={pending || appending} />
    <FiltersPanel aria-label="Tipster slips filters">
      <PerformanceSummary locale={locale} kind="slips" counts={page?.statistics ?? null} compactHeader showHeader={false} slipBrowseRates
        showPricedFallbacks={false} showCoverage={false} activeResult={status === "all" ? undefined : status}
        onResult={result => setStatus(result ?? "all")} />
      {searchBar}
    </FiltersPanel>
    {filterOpen && <TipsterFeedFilters id={dialogId} leagues={page?.leagues ?? []} locationsLoading={pending && !page} locationsError={error} locale={locale} today={rolling ? day : page?.today ?? today} value={filters} status={status}
      period={period} dates={dates} interval={interval} sort={sort} oddsBand={oddsBand} onClose={() => setFilterOpen(false)}
      onApply={(value, nextStatus, browse) => { setFilters(value); setStatus(nextStatus); setPeriod(browse.period); setDates(browse.dates);
        setKickoffInterval(browse.interval); setSort(browse.sort); setOddsBand(browse.oddsBand); setFilterOpen(false); }} />}
    {initialCode && unavailable === initialCode && <CriteriaPanel role="alert">This shared slip is unavailable.</CriteriaPanel>}
    {error && <CriteriaPanel role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={refresh}>Retry</Button></CriteriaPanel>}
    {visible.length > 0 && <SlipMatchRefreshProvider slips={watchedSlips} initialStates={initialStates}
      enabled={page?.bestEntitled === true} editorial onAccessRevoked={refresh}>
      <SlipList data-slip-list>{visible.map(slip =>
        <div key={identity + "/" + slip.code + (target === slip.code ? "/target" : "")} data-slip-key={slip.code}
          {...(target === slip.code && { tabIndex: -1, ref: focusTarget })}>
          <TipsterSlipCard slip={slip} locale={locale} ordinary={ordinary} tipster={tipster} signedIn={!!identity || page?.signedIn === true} unsubscribedOrdinary={unsubscribedOrdinary} subscribedOrdinary={subscribedOrdinary} onRefresh={refresh}
            target={target === slip.code} restoreOpen={expanded.has(slip.code)} onToggle={(code, open) => setExpanded(current => {
              const next = new Set(current);
              if (open) next.add(code); else next.delete(code);
              return next;
            })} />
        </div>)}</SlipList>
    </SlipMatchRefreshProvider>}
    {!pending && !error && !visible.length && <CriteriaPanel role="status"><p>No slips match these filters.</p></CriteriaPanel>}
    <BestSlipsPagination onShowMore={() => void loadMore()} hasMore={!!page?.nextCursor || page?.bestHasMore === true} loading={appending} failed={appendFailed}
      disabled={pending} locale={locale} scope={parameters} retryable retryAfter={undefined} />
  </SlipStack>;
}
