"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { Button, SelectInput } from "@/components/ui/controls";
import { DateStrip } from "@/components/match/feed-dates";
import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { overnightRefreshInterval } from "@/domain/best-slip-publication-hour";
import { media } from "@/styles/theme";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { SearchBar } from "@/components/ui/search-bar";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { type ReportingDate } from "@/domain/calendar";
import { bestSlipsHref } from "@/domain/navigation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import type { TipsterId } from "@/domain/tipster-id";
import { type tipsterFeedCriteria, tipsterFeedPageSize, type TipsterFeedStatus, type TipsterFilters } from "@/domain/tipster-feed";
import type { PerformanceSummaryCounts } from "@/domain/performance-summary";
import { CriteriaPanel, SlipList, SlipStack } from "./slip-styles";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { FiltersPanel } from "./best-slips-filter-styles";
import { BestSlipsPagination } from "./best-slips-browse-presentation";
import { TipsterFeedFilters } from "./tipster-feed-filters";
import { TipsterSlipCard, readTipsterSlip, type TipsterCardData } from "./tipster-slip-card";
import { getMemberSessionSnapshot, getServerMemberSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { useOrdinarySlipView } from "./use-ordinary-slip-view";

type Result = { today: ReportingDate; leagues: MatchFeedResponse["leagues"]; slips: TipsterCardData[]; statistics: PerformanceSummaryCounts; nextCursor: string | null; signedIn: boolean };

const SortControl = styled.div`
  min-inline-size: 0;
  select, option { white-space: nowrap; }
`;

const TipsterControls = styled(FiltersPanel)`
  && [data-compact-date-controls] { grid-template-columns: minmax(0, 1fr) auto; }
  ${media.desktop} {
    [data-compact-date-controls] { gap: var(--gh-spacing-1_5); }
    && [data-compact-date-controls] > [data-date-strip-leading] { margin-block-start: 0; }
  }
`;

export function SlipSourceSwitch({ tipsterSelected, locale = "en" }: { tipsterSelected: boolean; locale?: string }) {
  const root = bestSlipsHref(locale);
  return <UnderlinedTabs label="Slip source" tabs={[
    { href: root + "?source=goalhint", label: "Goal Hint Slips", active: !tipsterSelected },
    { href: root + "?source=tipster", label: "Tipster Slips", active: tipsterSelected },
  ]} />;
}

export function TipsterSlips({ initial, initialCode, initialTipsterId, locale, today }: {
  initial: ReturnType<typeof tipsterFeedCriteria>;
  initialCode?: string; initialTipsterId?: TipsterId; locale: string; today: ReportingDate;
}) {
  const [query, setQuery] = useState(initialTipsterId ?? initial.query), [search, setSearch] = useState(initialTipsterId ?? initial.query);
  const [dates, setDates] = useState(initial.dates);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const loaded = useRef({ parameters: "", count: 0 });
  const [sort, setSort] = useState<string>(initial.sort), [status, setStatus] = useState<TipsterFeedStatus>(initial.status);
  const [filters, setFilters] = useState<TipsterFilters>(initial.filters), [filterOpen, setFilterOpen] = useState(false);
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

  const parameters = new URLSearchParams({ q: search, ...dates, ...(dates === null && { period: "all" }), sort, status, filters: JSON.stringify(filters) }).toString();
  useEffect(() => {
    const active = new AbortController();
    request.current?.abort(); request.current = active;
    let reading = false;
    async function read(quiet: boolean) {
      if (reading || request.current !== active) return;
      reading = true;
      if (!quiet) { setPending(true); setAppending(false); setError(null); setAppendFailed(false); }
      try {
        const params = new URLSearchParams(parameters);
        const count = loaded.current.parameters === parameters ? loaded.current.count : 0;
        const slips: TipsterCardData[] = [];
        let data: Result;
        do {
          params.set("limit", String(Math.min(120, Math.max(tipsterFeedPageSize, count - slips.length))));
          const response = await fetch("/api/tipster-slips?" + params, { cache: "no-store", signal: active.signal });
          if (!response.ok) throw new Error("Tipster slips are temporarily unavailable.");
          data = await response.json() as Result;
          slips.push(...data.slips);
          if (data.nextCursor) params.set("before", data.nextCursor);
        } while (data.nextCursor && data.slips.length && slips.length < count);
        if (!active.signal.aborted && request.current === active) {
          loaded.current = { parameters, count: slips.length };
          setResult({ identity, data: { ...data, slips } });
        }
      } catch (issue) {
        if (!quiet && !active.signal.aborted) setError(issue instanceof Error ? issue.message : "Unable to load Tipster slips.");
      } finally { reading = false; if (!quiet && !active.signal.aborted) setPending(false); }
    }
    const timer = setTimeout(() => void read(false), 0);
    const resume = () => { if (!document.hidden) void read(true); };
    let poll: ReturnType<typeof setTimeout>;
    const schedule = () => { poll = setTimeout(() => { resume(); schedule(); }, overnightRefreshInterval(Date.now(), 60_000)); };
    schedule();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      clearTimeout(timer); clearTimeout(poll); request.current?.abort(); active.abort();
    };
  }, [parameters, revision, identity]);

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
    if (!page?.nextCursor || appending || pending) return;
    const active = new AbortController();
    const previous = request.current;
    request.current = active; setAppending(true); setAppendFailed(false);
    const query = new URLSearchParams(parameters);
    query.set("before", page.nextCursor);
    try {
      const response = await fetch("/api/tipster-slips?" + query, { cache: "no-store", signal: active.signal });
      if (response.status === 409) { refresh(); return; }
      if (!response.ok) throw new Error("Unable to load more slips.");
      const data = await response.json() as Result;
      if (!active.signal.aborted) {
        const slips = [...new Map([...page.slips, ...data.slips].map(item => [item.code, item])).values()];
        loaded.current = { parameters, count: slips.length };
        setResult({ identity, data: { ...data, slips } });
      }
    } catch { if (!active.signal.aborted) setAppendFailed(true); }
    finally { if (!active.signal.aborted) { request.current = previous; setAppending(false); } }
  }

  const cards = page?.slips ?? [];
  const showShared = filterCount === 0 && search === (initialTipsterId ?? "") && dates === undefined;
  const normal = initialCode && showShared ? cards.filter(card => card.code !== initialCode) : cards;
  const visible = shared && showShared ? [shared, ...normal] : normal;
  const target = showShared ? shared?.code : undefined;
  const focusTarget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    focusTarget.current?.focus({ preventScroll: true });
    focusTarget.current?.scrollIntoView({ block: "center" });
  }, [target]);
  useMobileScreenRefresh({ refresh, blocked: pending || appending });
  const day = page?.today ?? today;
  const sortControl = <SortControl>
    <SelectInput label="Sort slips" fitOptions value={sort} onChange={event => setSort(event.target.value)}>
      <option value="live-first">Live first</option><option value="recent">Most recent</option>
      <option value="win-rate">Tipster win rate</option><option value="price-low">Price: low to high</option>
      <option value="highest-odds">Highest odds</option>
    </SelectInput>
  </SortControl>;
  const searchBar = <SearchBar label="Search tipster or slip" value={query} onChange={event => setQuery(event.target.value)}
    submitLabel="Search" onSearch={() => { if (query === search) refresh(); else setSearch(query); }}
    filters={{ label: "Filters", dialogId, open: filterOpen, onOpen: () => setFilterOpen(true), count: filterCount, showLabel: true }} />;
  return <SlipStack data-tipster-slips data-best-slips-page aria-busy={pending || appending || undefined}>
    <AppBrandBar locale={locale} />
    <AppLoading active={pending || appending} />
    <TipsterControls aria-label="Tipster slips filters">
      <PerformanceSummary locale={locale} kind="slips" counts={page?.statistics ?? null} compactHeader showHeader={false} slipBrowseRates={ordinary}
        showPricedFallbacks={false} showCoverage={false} activeResult={status === "all" ? undefined : status}
        onResult={result => setStatus(result ?? "all")} />
      <DateStrip locale={locale} today={day} from={dates === undefined ? day : dates?.from ?? null}
        to={dates === undefined ? day : dates?.to ?? null} compactControls flexLeading
        label="Match kick-off dates" onDatesChange={(from, to) => setDates({ from, to })} onClearDates={() => setDates(null)}
        leadingControl={sortControl} filters={null} />
      {searchBar}
    </TipsterControls>
    {filterOpen && <TipsterFeedFilters id={dialogId} leagues={page?.leagues ?? []} locale={locale} value={filters} status={status} onClose={() => setFilterOpen(false)}
      onApply={(value, nextStatus) => { setFilters(value); setStatus(nextStatus); setFilterOpen(false); }} />}
    {initialCode && unavailable === initialCode && <CriteriaPanel role="alert">This shared slip is unavailable.</CriteriaPanel>}
    {error && <CriteriaPanel role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={refresh}>Retry</Button></CriteriaPanel>}
    {visible.length > 0 && <SlipList data-slip-list>{visible.map(slip =>
      <div key={identity + "/" + slip.code + (target === slip.code ? "/target" : "")} data-slip-key={slip.code}
        {...(target === slip.code && { tabIndex: -1, ref: focusTarget })}>
        <TipsterSlipCard slip={slip} locale={locale} ordinary={ordinary} signedIn={page?.signedIn ?? !!identity} onRefresh={refresh}
          target={target === slip.code} restoreOpen={expanded.has(slip.code)} onToggle={(code, open) => setExpanded(current => {
            const next = new Set(current);
            if (open) next.add(code); else next.delete(code);
            return next;
          })} />
      </div>)}</SlipList>}
    {!pending && !error && !visible.length && <CriteriaPanel role="status"><p>No Tipster Slips match these filters.</p></CriteriaPanel>}
    <BestSlipsPagination onShowMore={() => void loadMore()} hasMore={!!page?.nextCursor} loading={appending} failed={appendFailed}
      disabled={pending} locale={locale} scope={parameters} retryable retryAfter={undefined} />
  </SlipStack>;
}
