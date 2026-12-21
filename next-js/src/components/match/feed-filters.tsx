"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import styled from "styled-components";
import { FilterDateTimeRow, FilterDialogSection, FilterFieldRow, FiltersDialog, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { DateTimeField } from "@/components/ui/date-time-field";
import { FloatingField } from "@/components/ui/floating-field";
import { MarketFilterChoice, MarketFilterControl } from "@/components/ui/market-filter-dialog";
import { SearchBar } from "@/components/ui/search-bar";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { UnavailableField } from "@/components/ui/unavailable-field";
import type { ReportingDate } from "@/domain/calendar";
import { resetFeedFilterSection, resetFeedFilters, selectFeedDates, selectFeedStatus } from "@/domain/feed-controls";
import { createFeedMarketEditor, feedMarketDraftKey, type FeedMarketEditor } from "@/domain/feed-market-filter-draft";
import type { FeedMarketPick } from "@/domain/feed-market-picks";
import { compileFeedFilterDraft, feedFilterDraft, feedFilterDraftDays, feedFilterDraftIssues, feedFilterQueryTooLong, selectFeedFilterDraftDays, type FeedFilterDraft } from "@/domain/feed-filter-draft";
import { defaultFeedGrouping } from "@/domain/feed-grouping-preference";
import { compatibleLeagueIds } from "@/domain/feed-presentation";
import { defaultMarkets, FeedQueryError, feedQueryRules, getFeedToday, matchFeedPageDefaults, matchesOddsScope, panelFilterCount, resolveFeedDates, serializeFeedQuery, type FeedQuery } from "@/domain/feed-query";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { matchesHref } from "@/domain/navigation";
import { formatOddsHundredths, oddsRules } from "@/domain/odds";
import { withoutPremiumFeedOracle } from "@/domain/paywall";
import { publicPolicy } from "@/domain/public-policy";
import { createMessages } from "@/i18n/messages";
import { useDeviceTimeZone } from "@/i18n/use-messages";
import { draftChanged, queryApplied } from "@/state/feed";
import { useAppDispatch } from "@/state/hooks";
import { DateNavigationFilters, DateStrip, FeedToolbar } from "./feed-dates";
import { FeedGroupingFields } from "./feed-grouping-controls";
import { FeedMarketPickerDialog, feedMarketLabels } from "./feed-market-filters";
import { FeedStatusSelect } from "./feed-query-selects";
import { LocationFilters, useLocationOptions } from "./location-options";
import { DialogContent, DraftDateFields, Muted, Panel, StatusGroupingFields } from "./feed-filter-styles";

const ManualLocations = styled.div`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gh-spacing-1_5); min-inline-size: 0;
`;
const ManualDateRow = styled.div`
  min-inline-size: 0;
  && [data-compact-date-controls] { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; }
  [data-date-strip-leading] { min-inline-size: 0; }
`;

/** One applied draft and shared field tree serve every viewport. */
export function FeedFilters({ query, today, dateQuery, dateToday, scope, performance, leagues, onApply, onApplyLeagues, searchText, onSearchChange, onSearchSubmit, publishedMarkets, marketsUnavailable,
  onMarketsOpen, onMarketsClose, onApplyDate, premiumOnly = false, pending = false, manualDefaults,
  providerOdds = publicPolicy.features.providerOdds }: {
  query: FeedQuery; today: ReportingDate; leagues: MatchFeedResponse["leagues"]; onApply: (next: FeedQuery) => void;
  onApplyLeagues: (leagues: string[]) => void;
  onApplyDate?: (next: FeedQuery) => void;
  dateQuery: FeedQuery; dateToday: ReportingDate; scope: string; performance: ReactNode;
  searchText: string; onSearchChange: (text: string, composing: boolean) => void; onSearchSubmit: (text: string) => void;
  premiumOnly?: boolean; pending?: boolean; manualDefaults?: FeedQuery; providerOdds?: boolean;
  publishedMarkets?: readonly FeedMarketPick[] | undefined; marketsUnavailable?: boolean | undefined;
  onMarketsOpen?: ((status: FeedQuery["status"]) => void) | undefined;
  onMarketsClose?: (() => void) | undefined;
}) {
  const manualUpcomingOnly = !!manualDefaults;
  const messages = createMessages(query.locale), prefix = useId(), dispatch = useAppDispatch();
  const deviceZone = useDeviceTimeZone();
  const [draft, setDraft] = useState(() => feedFilterDraft(query, today, deviceZone));
  const [draftScope, setDraftScope] = useState(scope);
  const [open, setOpen] = useState(false);
  const [marketEditor, setMarketEditor] = useState<FeedMarketEditor | null>(null);
  const [rememberedMarketPicks, setRememberedMarketPicks] = useState<readonly FeedMarketPick[]>([]);
  const appliedMarketMemory = useRef<{ key: string; picks: readonly FeedMarketPick[] } | null>(null);
  const marketsOpen = marketEditor !== null;
  useEffect(() => marketsOpen ? onMarketsClose : undefined, [marketsOpen, onMarketsClose]);
  const marketsId = `${prefix}-markets`;
  const [lastDate, setLastDate] = useState<"from" | "to">("to"), [lastProbability, setLastProbability] = useState<"min" | "max">("max");
  const [probabilityFocus, setProbabilityFocus] = useState<"min" | "max" | null>(null);
  const [lastOdds, setLastOdds] = useState<"min" | "max">("max"), [oddsFocus, setOddsFocus] = useState<"min" | "max" | null>(null);
  const snapshot = useRef<FeedFilterDraft | null>(null), form = useRef<HTMLFormElement>(null), composing = useRef(false);
  if (draftScope !== scope) {
    setDraftScope(scope);
    setDraft(feedFilterDraft(query, today, deviceZone));
    setOpen(false);
    setMarketEditor(null);
  }
  const locked = premiumOnly && draft.query.status !== "finished", live = draft.query.status === "live";
  const oddsEnabled = providerOdds && !locked;
  const complete = useMemo(() => {
    const compiled = compileFeedFilterDraft(draft, today, oddsEnabled);
    return compiled && manualUpcomingOnly ? { ...compiled, status: "scheduled" as const, picks: "all" as const, result: undefined,
      includeScheduled: undefined, pricedFixturesOnly: undefined } : compiled;
  }, [draft, manualUpcomingOnly, today, oddsEnabled]);
  const queryTooLong = useMemo(() => open && !!complete && feedFilterQueryTooLong(complete, today), [open, complete, today]);
  useEffect(() => { dispatch(queryApplied(query)); }, [dispatch, query]);
  useEffect(() => { if (complete) dispatch(draftChanged(complete)); }, [complete, dispatch]);
  if (draftScope === scope && !draft.query.matchWindow && draft.zone !== deviceZone) setDraft({ ...feedFilterDraft(complete ?? draft.query, today, deviceZone),
    probability: draft.probability, confidence: draft.confidence, odds: draft.odds });
  const { countryList, leagueList, appliedLeagueList } = useLocationOptions(leagues, draft.query.countries, query.locale, query.countries);
  const appliedLeagues = compatibleLeagueIds(leagues, query.countries, query.leagues);
  const { startDate: manualFrom, endDate: manualTo } = resolveFeedDates(dateQuery, dateToday);
  function updateLocation(base: FeedQuery, kind: "countries" | "leagues", values: string[]) {
    const countries = kind === "countries" ? values : base.countries;
    return { ...base, countries, leagues: compatibleLeagueIds(leagues, countries, kind === "leagues" ? values : base.leagues) };
  }
  const defaultSort = manualDefaults?.sort ?? matchFeedPageDefaults.sort;
  const grouping = draft.query.grouping ?? defaultFeedGrouping;
  const appliedGrouping = query.grouping ?? defaultFeedGrouping;
  const count = panelFilterCount(query) + Number(query.picks !== "all") + Number(!manualUpcomingOnly && query.status !== "all") + Number(!!query.result)
    + Number(manualDefaults ? JSON.stringify(query.dates) !== JSON.stringify(manualDefaults.dates) : query.dates.kind !== matchFeedPageDefaults.dates.kind)
    + Number(query.sort.by !== defaultSort.by || query.sort.direction !== defaultSort.direction);
  const marketSummary = feedMarketLabels(messages, draft.query).join(", ") || messages.text("feed.filters.any");
  const readPublishedMarkets = () => { if (!locked) onMarketsOpen?.(draft.query.status); };
  const issues = feedFilterDraftIssues(draft);
  const draftToday = draft.windowToday ?? today;
  const draftDays = open ? feedFilterDraftDays(draft, draftToday) : null;
  const dateError = issues.range === "order" ? messages.text(lastDate === "from" ? "feed.filters.fromAfterTo" : "feed.filters.toBeforeFrom")
    : issues.range === "maximum" ? messages.text("feed.filters.rangeLimit", { days: messages.number(feedQueryRules.maximumDays) }) : undefined;
  function probabilityError(field: "min" | "max") {
    if (field === "min" ? issues.minInvalid : issues.maxInvalid) {
      if (probabilityFocus === field && /^\d*\.$/u.test(draft.probability[field])) return undefined;
      return messages.text("feed.filters.invalidProbability");
    }
    return issues.probabilityOrder && lastProbability === field ? messages.text(field === "min" ? "feed.filters.minAboveMax" : "feed.filters.maxBelowMin") : undefined;
  }
  function openFilters() {
    snapshot.current = draft;
    setDraft(feedFilterDraft({ ...query, leagues: appliedLeagues, search: searchText }, today, deviceZone));
    const saved = appliedMarketMemory.current;
    setRememberedMarketPicks(saved?.key === feedMarketDraftKey(query) ? saved.picks : []);
    setLastDate("to");
    setLastProbability("max");
    setLastOdds("max");
    setOpen(true);
  }
  function cancel() {
    if (snapshot.current) setDraft(snapshot.current);
    snapshot.current = null; setMarketEditor(null); setOpen(false);
  }
  function apply() {
    const valid = form.current?.checkValidity();
    if (!complete || !valid || queryTooLong) return;
    appliedMarketMemory.current = locked ? null : { key: feedMarketDraftKey(complete), picks: rememberedMarketPicks };
    const groupingChanged = grouping.groupBy !== appliedGrouping.groupBy || grouping.sortBy !== appliedGrouping.sortBy;
    const sameFeed = groupingChanged && serializeFeedQuery({ ...query, page: 1 }, today).toString() === serializeFeedQuery(complete, today).toString();
    snapshot.current = null; setOpen(false); onApply(sameFeed ? { ...complete, page: query.page } : complete);
  }
  function locationConfirmation(kind: "countries" | "leagues", base: FeedQuery, pickerScope: string) {
    return {
      scope: pickerScope,
      applyLabel: messages.text("filters.apply"),
      cancelLabel: messages.text("feed.filters.cancel"),
      selectionLabel: (count: number) => messages.text("feed.filters.selectedCount", { count: messages.number(count) }),
      validate: (values: string[]) => {
        try {
          if (feedFilterQueryTooLong(updateLocation(base, kind, values), today)) return messages.text("feed.filters.queryTooLong");
        } catch (error) {
          if (!(error instanceof FeedQueryError)) throw error;
          return messages.text(kind === "leagues" ? "feed.filters.invalidLeagues" : "feed.filters.invalidCountries");
        }
      },
    };
  }
  function reset() {
    const reset = resetFeedFilters(draft.query);
    setMarketEditor(null);
    setRememberedMarketPicks([]);
    const scoped = manualDefaults ?? reset;
    setDraft(feedFilterDraft(scoped, getFeedToday(scoped, Date.now()), deviceZone));
  }
  function selectDraftDays(from: ReportingDate, to: ReportingDate) {
    setLastDate("to");
    setDraft(current => {
      if (from !== to || from !== draftToday) return selectFeedFilterDraftDays(current, from, to);
      const next = resetFeedFilterSection(current.query, "dates");
      const day = getFeedToday(next, Date.now());
      return { ...current, ...feedFilterDraft(next, day, deviceZone),
        probability: current.probability, confidence: current.confidence, odds: current.odds };
    });
  }
  const probabilityInput = (field: "min" | "max") => <FloatingField label={messages.text(field === "min" ? "filters.minimum" : "filters.maximum")}
    error={probabilityError(field)}><input value={draft.probability[field]} inputMode="decimal" autoComplete="off"
      aria-label={messages.text(field === "min" ? "feed.filters.minProbability" : "feed.filters.maxProbability")}
      onFocus={() => setProbabilityFocus(field)} onBlur={() => setProbabilityFocus(null)}
      onChange={event => { const value = event.target.value; setLastProbability(field); setDraft(current => ({ ...current, probabilityEdited: true, probability: { ...current.probability, [field]: value } })); }} /></FloatingField>;
  function oddsInput(field: "min" | "max") {
    const label = messages.text(field === "min" ? "filters.minimum" : "filters.maximum");
    const accessibleLabel = messages.text(field === "min" ? "feed.filters.minOdds" : "feed.filters.maxOdds");
    if (!oddsEnabled) return <UnavailableField label={label} accessibleLabel={accessibleLabel}
      reason={messages.text(providerOdds ? "feed.filters.oddsLocked" : "feed.filters.oddsUnavailable")} />;
    const invalid = field === "min" ? issues.oddsMinInvalid : issues.oddsMaxInvalid;
    const typingDecimal = oddsFocus === field && /^\d*\.$/u.test(draft.odds[field]);
    const error = invalid && !typingDecimal ? messages.text("feed.filters.invalidOdds", {
      min: formatOddsHundredths(oddsRules.minimumHundredths), max: formatOddsHundredths(oddsRules.maximumHundredths),
    }) : issues.oddsOrder && lastOdds === field ? messages.text("feed.filters.oddsOrder") : undefined;
    return <FloatingField label={label} error={error}><input value={draft.odds[field]} inputMode="decimal" autoComplete="off" aria-label={accessibleLabel}
      onFocus={() => setOddsFocus(field)} onBlur={() => setOddsFocus(null)}
      onChange={event => {
        const value = event.target.value;
        setLastOdds(field); setDraft(current => ({ ...current, odds: { ...current.odds, [field]: value } }));
      }} /></FloatingField>;
  }
  const resultFilter = draft.query.result;
  const nativeQuery = complete ?? query;
  const fixedNativeWindow = nativeQuery.matchWindow === true;
  const oddsRequired = draft.query.oddsRequired === true;
  const oddsScopeHint = !providerOdds ? messages.text("feed.filters.oddsRequiredUnavailable")
    : locked ? messages.text("feed.filters.oddsRequiredPublic") : undefined;
  const oddsScopeId = `${prefix}-odds-scope`;
  const native = useMemo(() => {
    const parameters = serializeFeedQuery({ ...nativeQuery, search: "", page: 1 }, today);
    if (!fixedNativeWindow) for (const key of ["date", "when"]) parameters.delete(key);
    for (const key of ["q", "from", "to", "start", "end", "timeFrom", "timeTo", "tz", "status", "result",
      "league", "country", "market", "marketPick", "marketAuto", "marketAll", "marketOff", "priced", "includeScheduled", "oddsRequired"]) parameters.delete(key);
    if (open) parameters.delete("picks");
    if (resultFilter) parameters.set("status", draft.query.status);
    if (!parameters.has("prob")) parameters.set("prob", "0-100");
    parameters.set("sort", draft.query.sort.by); parameters.set("dir", draft.query.sort.direction);
    return [...parameters];
  }, [draft.query, fixedNativeWindow, nativeQuery, open, resultFilter, today]);
  return <Panel ref={form} data-feed-filters action={matchesHref(query.locale)} method="get" aria-label={messages.text("feed.filters.form")} aria-busy={pending}
    onReset={event => { event.preventDefault(); reset(); }} onSubmit={event => {
      event.preventDefault();
      if (open) apply();
      else if (!composing.current) onSearchSubmit(searchText);
    }}>
    {native.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    {!fixedNativeWindow && <input type="hidden" name="tz" value={draft.zone} />}
    {performance}
    {manualUpcomingOnly ? <ManualDateRow data-manual-date-row><DateStrip locale={query.locale} today={dateToday}
      from={manualFrom} to={manualTo}
      compactControls flexLeading label={messages.text("bestSlips.filters.dateLabel")}
      leadingControl={<ManualLocations>
        <SearchableSelect label={messages.text("feed.filters.countries")} values={query.countries} options={countryList}
          maximum={feedQueryRules.maximumCountries} allLabel={messages.text("feed.filters.allCountries")}
          searchLabel={messages.text("feed.filters.findOption", { label: messages.text("feed.filters.countries") })}
          emptyLabel={messages.text("feed.filters.noOptionMatches")} disabled={pending}
          confirmation={locationConfirmation("countries", query, scope)}
          onValuesChange={values => onApply({ ...updateLocation(query, "countries", values), search: searchText, page: 1 })} />
        <SearchableSelect label={messages.text("feed.filters.league")} values={appliedLeagues} options={appliedLeagueList}
          maximum={feedQueryRules.maximumLeagues} allLabel={messages.text("feed.filters.allLeagues")}
          searchLabel={messages.text("feed.filters.searchLeagues")} emptyLabel={messages.text("feed.filters.noOptionMatches")}
          noOptionsLabel={messages.text("feed.filters.noLeaguesForDates")} disabled={pending} onValuesChange={onApplyLeagues}
          confirmation={locationConfirmation("leagues", query, scope)} />
      </ManualLocations>}
      onDatesChange={(from, to) => (onApplyDate ?? onApply)(selectFeedDates(dateQuery,
        from !== to ? { kind: "range", from, to } : from === dateToday ? { kind: "today" } : { kind: "date", date: from }, dateToday))} />
    </ManualDateRow> : <FeedToolbar query={dateQuery} today={dateToday} onApply={onApplyDate ?? onApply} leaguePicker={
      <SearchableSelect label={messages.text("feed.filters.league")} values={appliedLeagues} options={appliedLeagueList}
        maximum={feedQueryRules.maximumLeagues} allLabel={messages.text("feed.filters.allLeagues")} searchLabel={messages.text("feed.filters.searchLeagues")}
        emptyLabel={messages.text("feed.filters.noOptionMatches")} noOptionsLabel={messages.text("feed.filters.noLeaguesForDates")}
        disabled={pending} onValuesChange={onApplyLeagues} confirmation={locationConfirmation("leagues", query, scope)} />
    } filters={
      <DateNavigationFilters locale={query.locale} dialogId={`${prefix}-filters`} open={open}
        aria-description={count ? messages.plural("feed.filters.activeCount", count) : undefined}
        count={count} onClick={openFilters} data-search-filters />
    } />}
    <SearchBar name="q" maxLength={feedQueryRules.maximumSearchLength} value={searchText} autoComplete="off"
      label={messages.text("feed.filters.search")} submitLabel={messages.text("feed.search.submit")}
      {...(manualUpcomingOnly ? { filters: { label: messages.text("filters.title"), dialogId: `${prefix}-filters`, open, onOpen: openFilters, count, showLabel: true } } : {})}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={event => { composing.current = false; onSearchChange(event.currentTarget.value, false); }}
      onChange={event => onSearchChange(event.currentTarget.value, composing.current)} />
    <FiltersDialog id={`${prefix}-filters`} open={open} locale={query.locale} onCancel={cancel}
      closeLabel={messages.text("filters.close")} onApply={apply} onReset={reset} applyDisabled={!complete || pending || queryTooLong}
      applyError={queryTooLong ? messages.text("feed.filters.queryTooLong") : undefined}>
      <DialogContent data-feed-dialog>
        <FilterDialogSection><StatusGroupingFields data-fields data-status-sort-fields>
          <FeedStatusSelect name="status" locale={query.locale} value={manualUpcomingOnly ? "scheduled" : draft.query.status}
            disabled={pending || manualUpcomingOnly} result={manualUpcomingOnly ? undefined : resultFilter}
            onResultChange={result => setDraft(current => ({ ...current, query: { ...current.query, result, page: 1 } }))}
            onChange={status => { setDraft(current => {
              const compiled = compileFeedFilterDraft(current, today, oddsEnabled) ?? current.query;
              const base = status === "live" && !compiled.matchWindow
                ? { ...compiled, interval: undefined, time: null, zone: deviceZone } : compiled;
              const day = getFeedToday(base.matchWindow ? base : { ...base, zone: base.zone ?? deviceZone }, Date.now());
              const next = selectFeedStatus(base, status, day);
              return feedFilterDraft(premiumOnly && status !== "finished" ? withoutPremiumFeedOracle(next) : next, day, deviceZone);
            }); }} />
          <FeedGroupingFields locale={query.locale} grouping={grouping}
            onChange={next => setDraft(current => ({ ...current, query: { ...current.query, grouping: next } }))} />
        </StatusGroupingFields></FilterDialogSection>
        <FilterDialogSection><FilterSection>
          <legend>{messages.text("filters.dateTimeWindow")}</legend>
          <DraftDateFields>
            {draftDays && <DateStrip locale={query.locale} today={draftToday} {...draftDays} onDatesChange={selectDraftDays} />}
            <FilterDateTimeRow data-date-time-fields>
              <DateTimeField mode="datetime" locale={query.locale} timeZone={draft.zone} name={fixedNativeWindow ? undefined : "start"}
                label={messages.text("feed.filters.from")} required value={draft.dateTimes.from}
                min="1000-01-01T00:00" error={lastDate === "from" ? dateError : undefined}
                onValueChange={from => { setLastDate("from"); setDraft(current => ({ ...current, dateTimes: { ...current.dateTimes, from } })); }} />
              <DateTimeField mode="datetime" locale={query.locale} timeZone={draft.zone} name={fixedNativeWindow ? undefined : "end"}
                label={messages.text("feed.filters.to")} required value={draft.dateTimes.to}
                min="1000-01-01T00:00" error={lastDate === "to" ? dateError : undefined}
                onValueChange={to => { setLastDate("to"); setDraft(current => ({ ...current, dateTimes: { ...current.dateTimes, to } })); }} />
            </FilterDateTimeRow>
          </DraftDateFields>
          {live && <Muted data-help>{messages.text("feed.filters.liveToday")}</Muted>}
        </FilterSection></FilterDialogSection>
        <FilterDialogSection><LocationFilters messages={messages} countries={draft.query.countries} leagues={draft.query.leagues}
          countryList={countryList} leagueList={leagueList}
          confirmation={kind => locationConfirmation(kind, complete ?? draft.query, `${scope}:${open}:${draft.query[kind].join(",")}`)}
          onChange={(kind, values) => setDraft(current => ({ ...current, query: updateLocation(current.query, kind, values) }))} /></FilterDialogSection>
        <FilterDialogSection><FilterSection disabled={locked} data-probability-fields>
          <legend>{messages.text("feed.filters.probabilityLabel")}</legend>
          <FilterFieldRow data-fields>{probabilityInput("min")}{probabilityInput("max")}</FilterFieldRow>
        </FilterSection></FilterDialogSection>
        <FilterDialogSection><FilterSection disabled={locked}>
          <FloatingField label={messages.text("feed.filters.minimumConfidence")}
            error={issues.confidenceInvalid ? messages.text("feed.filters.invalidConfidence") : undefined}>
            <input value={draft.confidence} inputMode="decimal" autoComplete="off" onChange={event => {
              const confidence = event.currentTarget.value;
              setDraft(current => ({ ...current, confidence }));
            }} />
          </FloatingField>
        </FilterSection></FilterDialogSection>
        <FilterDialogSection><FilterSection data-odds-fields>
          <legend>{messages.text("feed.filters.oddsLabel")}</legend>
          <FilterFieldRow data-fields>{oddsInput("min")}{oddsInput("max")}</FilterFieldRow>
          <MarketFilterChoice>
            <input type="checkbox" name="oddsRequired" value="1" checked={oddsRequired}
              aria-describedby={oddsScopeHint ? oddsScopeId : undefined}
              onChange={event => {
                const required = event.currentTarget.checked;
                setDraft(current => ({ ...current, query: matchesOddsScope(current.query, required) }));
              }} />
            {messages.text("feed.filters.oddsRequired")}
          </MarketFilterChoice>
          {oddsScopeHint && <Muted id={oddsScopeId} data-help>{oddsScopeHint}</Muted>}
        </FilterSection></FilterDialogSection>
        <FilterDialogSection>
          {!manualUpcomingOnly && <MarketFilterChoice>
            <input type="checkbox" name="picks" value="best" checked={draft.query.picks === "best"}
              onChange={event => {
                const picks = event.currentTarget.checked ? "best" : "all";
                setDraft(current => ({ ...current, query: { ...current.query, picks, pricedFixturesOnly: undefined } }));
              }} />
            {messages.text("feed.filters.bestPicks")}
          </MarketFilterChoice>}
          <MarketFilterControl dialogId={marketsId} open={marketsOpen} summary={marketSummary}
            onClick={() => {
              setMarketEditor(createFeedMarketEditor(draft.query, rememberedMarketPicks, locked));
              readPublishedMarkets();
            }}>{messages.text("feed.filters.markets")}</MarketFilterControl>
          <FeedMarketPickerDialog id={marketsId} locale={query.locale} editor={marketEditor} onCancel={() => setMarketEditor(null)}
            value={draft.query} locked={locked} publishedMarkets={publishedMarkets} marketsUnavailable={marketsUnavailable}
            onChange={setMarketEditor} onRetry={readPublishedMarkets}
            onReset={() => setMarketEditor(createFeedMarketEditor({ markets: [...defaultMarkets] }, [], locked))}
            onApply={value => {
              setDraft(current => ({ ...current, query: { ...current.query, markets: value.markets,
                marketPicks: value.marketPicks, marketAutomatic: value.marketAutomatic, marketAll: value.marketAll,
                marketExcluded: value.marketExcluded } }));
              setRememberedMarketPicks(locked ? [] : marketEditor?.picks ?? []);
              setMarketEditor(null);
            }} />
        </FilterDialogSection>
      </DialogContent>
    </FiltersDialog>
  </Panel>;
}
