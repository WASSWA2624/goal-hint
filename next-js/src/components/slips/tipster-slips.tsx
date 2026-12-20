"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { Button, SelectInput } from "@/components/ui/controls";
import { DateStrip } from "@/components/match/feed-dates";
import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { SearchBar } from "@/components/ui/search-bar";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { type ReportingDate } from "@/domain/calendar";
import { bestSlipsHref } from "@/domain/navigation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import type { TipsterId } from "@/domain/tipster-id";
import type { TipsterFeedStatus, TipsterFilters } from "@/domain/tipster-feed";
import type { PerformanceSummaryCounts } from "@/domain/performance-summary";
import { CriteriaPanel, SlipList, SlipStack } from "./slip-styles";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { FiltersPanel } from "./best-slips-filter-styles";
import { BestSlipsPagination } from "./best-slips-browse-presentation";
import { TipsterFeedFilters } from "./tipster-feed-filters";
import { TipsterSlipCard, readTipsterSlip, type TipsterCardData } from "./tipster-slip-card";
import { getMemberSessionSnapshot, getServerMemberSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { useOrdinarySlipView } from "./use-ordinary-slip-view";

type Result = { leagues: MatchFeedResponse["leagues"]; slips: TipsterCardData[]; statistics: PerformanceSummaryCounts; nextCursor: string | null; signedIn: boolean };

const SortControl = styled.div`
  inline-size: min(100%, var(--gh-size-48)); min-inline-size: 0;
  &[data-flex-sort] { inline-size: 100%; }
  select, option { white-space: nowrap; }
`;

export function SlipSourceSwitch({ tipsterSelected, locale = "en" }: { tipsterSelected: boolean; locale?: string }) {
  const root = bestSlipsHref(locale);
  return <UnderlinedTabs label="Slip source" tabs={[
    { href: root + "?source=tipster", label: "Tipster Slips", active: tipsterSelected },
    { href: root + "?source=goalhint", label: "Goal Hint Slips", active: !tipsterSelected },
  ]} />;
}

export function TipsterSlips({ initialCode, initialTipsterId, locale, today }: {
  initialCode?: string; initialTipsterId?: TipsterId; locale: string; today: ReportingDate;
}) {
  const [query, setQuery] = useState(initialTipsterId ?? ""), [search, setSearch] = useState(initialTipsterId ?? "");
  const [dates, setDates] = useState({ from: today, to: today });
  const [sort, setSort] = useState("recent"), [status, setStatus] = useState<TipsterFeedStatus>("all");
  const [filters, setFilters] = useState<TipsterFilters>({}), [filterOpen, setFilterOpen] = useState(false);
  const [result, setResult] = useState<{ identity: string; data: Result } | null>(null);
  const [sharedResult, setShared] = useState<{ identity: string; code: string; data: TipsterCardData } | null>(null);
  const [pending, setPending] = useState(true), [appending, setAppending] = useState(false);
  const [error, setError] = useState<string | null>(null), [appendFailed, setAppendFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const dialogId = useId(), request = useRef<AbortController | null>(null);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const identity = useSyncExternalStore(subscribeMemberSession, getMemberSessionSnapshot, getServerMemberSessionSnapshot) ?? "";
  const ordinary = useOrdinarySlipView();
  const page = result?.identity === identity ? result.data : null;
  const shared = sharedResult?.identity === identity && sharedResult.code === initialCode ? sharedResult.data : null;
  const filterCount = Object.values(filters).filter(value => value !== undefined).length + Number(status !== "all");

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), 180);
    return () => clearTimeout(timer);
  }, [query]);

  const parameters = new URLSearchParams({ q: search, from: dates.from, to: dates.to, sort, status, filters: JSON.stringify(filters) }).toString();
  useEffect(() => {
    const active = new AbortController();
    request.current?.abort(); request.current = active;
    const timer = setTimeout(async () => {
      setPending(true); setAppending(false); setError(null); setAppendFailed(false);
      try {
        const response = await fetch("/api/tipster-slips?" + parameters, { cache: "no-store", signal: active.signal });
        if (!response.ok) throw new Error("Tipster slips are temporarily unavailable.");
        const data = await response.json() as Result;
        if (!active.signal.aborted) setResult({ identity, data });
      } catch (issue) {
        if (!active.signal.aborted) setError(issue instanceof Error ? issue.message : "Unable to load Tipster slips.");
      } finally { if (!active.signal.aborted) setPending(false); }
    }, 0);
    return () => { clearTimeout(timer); request.current?.abort(); active.abort(); };
  }, [parameters, revision, identity]);

  useEffect(() => {
    if (!initialCode) return;
    const active = new AbortController();
    void readTipsterSlip(initialCode, active.signal, true).then(summary => {
      if (!active.signal.aborted) setShared({ identity, code: initialCode, data: summary });
    }).catch(() => { if (!active.signal.aborted) setError("This shared slip is unavailable."); });
    return () => active.abort();
  }, [initialCode, identity]);

  async function loadMore() {
    if (!page?.nextCursor || appending || pending) return;
    const active = new AbortController();
    request.current = active; setAppending(true); setAppendFailed(false);
    const query = new URLSearchParams(parameters);
    query.set("before", page.nextCursor);
    try {
      const response = await fetch("/api/tipster-slips?" + query, { cache: "no-store", signal: active.signal });
      if (response.status === 409) { refresh(); return; }
      if (!response.ok) throw new Error("Unable to load more slips.");
      const data = await response.json() as Result;
      if (!active.signal.aborted) setResult(current => ({ identity, data: { ...data,
        slips: [...new Map([...(current?.data.slips ?? []), ...data.slips].map(item => [item.code, item])).values()] } }));
    } catch { if (!active.signal.aborted) setAppendFailed(true); }
    finally { if (!active.signal.aborted) setAppending(false); }
  }

  const cards = page?.slips ?? [];
  const showShared = filterCount === 0 && search === (initialTipsterId ?? "") && dates.from === today && dates.to === today;
  const visible = shared && showShared && !cards.some(card => card.code === shared.code) ? [shared, ...cards] : cards;
  return <SlipStack data-tipster-slips data-best-slips-page aria-busy={pending || appending || undefined}>
    <AppBrandBar locale={locale} />
    <AppLoading active={pending || appending} />
    <FiltersPanel aria-label="Tipster slips filters">
      <PerformanceSummary locale={locale} kind="slips" counts={page?.statistics ?? null} compactHeader showHeader={false} slipBrowseRates={ordinary}
        showPricedFallbacks={false} showCoverage={false} activeResult={status === "all" ? undefined : status}
        onResult={result => setStatus(result ?? "all")} />
      <DateStrip locale={locale} today={today} from={dates.from} to={dates.to} compactControls flexLeading={ordinary} label="Slip publication dates"
        onDatesChange={(from, to) => setDates({ from, to })}
        {...(ordinary ? { leadingControl: <SortControl data-flex-sort><SelectInput label="Sort slips" fitOptions value={sort} onChange={event => setSort(event.target.value)}>
          <option value="recent">Most recent</option><option value="win-rate">Tipster win rate</option>
          <option value="price-low">Price: low to high</option><option value="highest-odds">Highest odds</option>
        </SelectInput></SortControl> } : { filters: <SortControl><SelectInput label="Sort slips" fitOptions value={sort} onChange={event => setSort(event.target.value)}>
          <option value="recent">Most recent</option><option value="win-rate">Tipster win rate</option>
          <option value="price-low">Price: low to high</option><option value="highest-odds">Highest odds</option>
        </SelectInput></SortControl> })} />
      <SearchBar label="Search tipster or slip" value={query} onChange={event => setQuery(event.target.value)}
        submitLabel="Search" onSearch={() => { if (query === search) refresh(); else setSearch(query); }}
        filters={{ label: "Filters", dialogId, open: filterOpen, onOpen: () => setFilterOpen(true), count: filterCount, showLabel: true }} />
    </FiltersPanel>
    {filterOpen && <TipsterFeedFilters id={dialogId} leagues={page?.leagues ?? []} locale={locale} value={filters} status={status} onClose={() => setFilterOpen(false)}
      onApply={(value, nextStatus) => { setFilters(value); setStatus(nextStatus); setFilterOpen(false); }} />}
    {error && <CriteriaPanel role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={refresh}>Retry</Button></CriteriaPanel>}
    {visible.length > 0 && <SlipList data-slip-list>{visible.map(slip =>
      <TipsterSlipCard key={identity + "/" + slip.code} slip={slip} locale={locale} ordinary={ordinary} signedIn={page?.signedIn ?? !!identity} onRefresh={refresh} />)}</SlipList>}
    {!pending && !error && !visible.length && <CriteriaPanel role="status"><p>No Tipster Slips match these filters.</p></CriteriaPanel>}
    <BestSlipsPagination onShowMore={() => void loadMore()} hasMore={!!page?.nextCursor} loading={appending} failed={appendFailed}
      disabled={pending} locale={locale} scope={parameters} retryable retryAfter={undefined} />
  </SlipStack>;
}
