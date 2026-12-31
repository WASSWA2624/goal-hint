"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import styled from "styled-components";
import { AdvancedFilterDialog, FilterDialogContent, FilterDialogSection, FilterFieldRow, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { SelectInput, TextInput } from "@/components/ui/controls";
import { DateTimeField } from "@/components/ui/date-time-field";
import { MarketFilterChoice } from "@/components/ui/market-filter-dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Stack } from "@/components/ui/layout";
import { LocationFilters, useLocationOptions } from "@/components/match/location-options";
import { compatibleLeagueIds } from "@/domain/feed-presentation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { createMessages } from "@/i18n/messages";
import { resolveBestSlipsDates, type BestSlipsPeriod } from "@/domain/best-slips-query";
import { bestSlipsBrowseBands, type BestSlipsBrowseBand, type BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import { parseReportingDate, type ReportingDate } from "@/domain/calendar";
import { defaultSlipKickoffInterval, defaultTipsterJoinedSince, slipKickoffIntervalRange } from "@/domain/slip-filter-window";
import type { DateTimeInterval } from "@/domain/date-time";
import { localDateTimeValue } from "@/domain/date-time";
import { publicPolicy } from "@/domain/public-policy";
import { tipsterFiltersSchema, tipsterFeedSorts, tipsterFeedStatuses, type TipsterFeedSort, type TipsterFeedStatus, type TipsterFilters } from "@/domain/tipster-feed";
import { BookmakerLogo } from "./slip-bookmaker-codes";
import { useBookmakerFilterOptions } from "@/components/ui/bookmaker-filter-options";

const numericFields = ["ratingMin", "ratingMax", "winRateMin", "winRateMax", "membershipDays", "settledMin", "priceMin", "priceMax",
  "oddsMin", "oddsMax", "matchesMin", "matchesMax", "probabilityMin", "probabilityMax"] as const;
type Numeric = typeof numericFields[number];
const numbers = { ratingMin: "Minimum rating", ratingMax: "Maximum rating", winRateMin: "Minimum win rate (%)",
  winRateMax: "Maximum win rate (%)", membershipDays: "Member for at least (days)", settledMin: "Minimum settled slips",
  priceMin: "Minimum price (UGX)", priceMax: "Maximum price (UGX)", oddsMin: "Minimum combined odds", oddsMax: "Maximum combined odds",
  matchesMin: "Minimum matches", matchesMax: "Maximum matches", probabilityMin: "Minimum average probability (%)",
  probabilityMax: "Maximum average probability (%)" };
const shortNumbers: Record<Numeric, string> = {
  ratingMin: "Min rating", ratingMax: "Max rating", winRateMin: "Min win %", winRateMax: "Max win %",
  membershipDays: "Member days", settledMin: "Min settled", priceMin: "Min price (UGX)", priceMax: "Max price (UGX)",
  oddsMin: "Min odds", oddsMax: "Max odds", matchesMin: "Min matches", matchesMax: "Max matches",
  probabilityMin: "Min avg. %", probabilityMax: "Max avg. %",
};
const TipsterFilterContent = styled(FilterDialogContent)`
  [data-floating-filled="false"]:not(:focus-within) > label,
  [data-select-trigger][data-select-empty]:not(:focus-within):not([aria-expanded="true"]) > [data-select-label] { font-size: var(--gh-font-secondary); }
`;
const Group = styled.details`
  min-inline-size: 0;
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  summary {
    min-block-size: var(--form-control-height); cursor: pointer;
    padding-block: var(--gh-spacing-2); overflow-wrap: anywhere;
  }
  summary small { margin-inline-start: var(--gh-spacing-2); color: ${({ theme }) => theme.color.link}; }
`;
function FilterGroup({ title, count, summary, children }: { title: string; count: number; summary: string; children: ReactNode }) {
  return <Group>
    <summary>{title}{count > 0 && " (" + count + ")"}<small>{summary}</small></summary>
    <Stack $gap="sm">{children}</Stack>
  </Group>;
}
const SortStatusRow = styled(FilterFieldRow)`
  grid-template-columns: minmax(var(--gh-size-56), 2fr) minmax(var(--gh-size-28), 1fr);
  @container (max-width: ${({ theme }) => theme.size[80]}) { grid-template-columns: minmax(0, 1fr); }
`;
const SortStatusContainer = styled.div`container-type: inline-size;`;
const FullWidthField = styled.div`min-inline-size: 0; > * { inline-size: 100%; }`;
const InlineError = styled.p`margin: 0; color: ${({ theme }) => theme.color.outcome.incorrect.text}; font-size: var(--gh-font-secondary);`;
const OddsChoices = styled.div`
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 var(--gh-spacing-1);
`;
const Preferences = styled(FilterFieldRow)`
  > fieldset + fieldset { border-inline-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; padding-inline-start: var(--gh-spacing-2_5); }
`;
const max = { ratingMin: 10, ratingMax: 10, winRateMin: 100, winRateMax: 100, membershipDays: 36600, settledMin: 100000,
  priceMin: 100000, priceMax: 100000, oddsMin: 999999, oddsMax: 999999, matchesMin: 30, matchesMax: 30, probabilityMin: 100, probabilityMax: 100 };
const statusNames = { all: "All", won: "Won", lost: "Lost", pending: "Pending", void: "Void", cancelled: "Cancelled" };
const sortNames: Record<TipsterFeedSort, string> = { "live-first": "Status and tipster rank", recent: "Most recent", "win-rate": "Tipster win rate",
  "price-low": "Price: low to high", "highest-odds": "Highest odds" };

export function TipsterFeedFilters({ id, locale, today, value, status, period, dates, interval, sort, oddsBand, leagues, locationsLoading, locationsError, onClose, onApply }: {
  id: string; locale: string; today: ReportingDate; leagues: MatchFeedResponse["leagues"]; value: TipsterFilters; status: TipsterFeedStatus;
  period: BestSlipsPeriod; dates: { from: ReportingDate; to: ReportingDate } | null | undefined; interval?: DateTimeInterval | undefined; sort: TipsterFeedSort; oddsBand: BestSlipsBrowseFilterBand;
  locationsLoading?: boolean; locationsError?: string | null;
  onClose: () => void;
  onApply: (value: TipsterFilters, status: TipsterFeedStatus, browse: { period: BestSlipsPeriod; dates: { from: ReportingDate; to: ReportingDate } | undefined;
    interval: DateTimeInterval; sort: TipsterFeedSort; oddsBand: BestSlipsBrowseFilterBand }) => void;
}) {
  const messages = createMessages(locale);
  const joinedInput = useRef<HTMLInputElement>(null);
  const [countries, setCountries] = useState(value.countries ?? []);
  const [selectedLeagues, setLeagues] = useState(() => value.leagues ?? []);
  const { countryList, leagueList } = useLocationOptions(leagues, countries, locale);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(
    Object.entries(value).filter(([name, field]) => field !== undefined && !Array.isArray(field) && name !== "team" && name !== "bookmaker")
      .map(([field, value]) => [field, field === "joinedSince" && String(value).length === 10 ? `${value}T00:00` : String(value)])));
  const [outcome, setOutcome] = useState(status);
  const [browseSort, setBrowseSort] = useState(sort);
  const [bands, setBands] = useState<readonly { id: BestSlipsBrowseBand; label: string }[]>(bestSlipsBrowseBands);
  const [selected, setSelected] = useState<BestSlipsBrowseBand[] | null>(() => value.oddsBands ?? (oddsBand === "all" ? null : [oddsBand]));
  const browseOddsBands = bands.filter(band => selected === null || selected.includes(band.id)).map(band => band.id);
  const [now] = useState(() => localDateTimeValue(Date.now(), publicPolicy.reportingTimeZone));
  const [bandsError, setBandsError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/slips/bands", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.bands)) throw new Error();
        if (!controller.signal.aborted) setBands(data.bands);
      }).catch(() => { if (!controller.signal.aborted) setBandsError(true); });
    return () => controller.abort();
  }, []);
  const count = (...fields: string[]) => fields.filter(key => !!draft[key] &&
    !(key === "joinedSince" && draft[key] === defaultTipsterJoinedSince)).length;
  const tipsterCount = count("identity", "ratingMin", "ratingMax", "winRateMin", "winRateMax", "membershipDays", "settledMin", "joinedSince", "joinedUntil");
  const accessCount = count("pricing", "priceMin", "priceMax", "matchesMin", "matchesMax", "probabilityMin", "probabilityMax", "access", "codes");
  const [bookmakers, setBookmakers] = useState<string[]>(() => value.bookmakers ?? (value.bookmaker ? [value.bookmaker] : []));
  const initialRange = resolveBestSlipsDates({ period: period === "custom" && !dates ? "today" : period, status: "all", page: 1,
    ...(period === "custom" && dates ? { from: dates.from, to: dates.to } : {}) }, today);
  const initialInterval = interval ?? (period !== "today" && initialRange.from && initialRange.to
    ? { from: `${initialRange.from}T00:00`, to: `${initialRange.to}T23:59` } : defaultSlipKickoffInterval(today));
  const [rangeFrom, setRangeFrom] = useState(initialInterval.from), [rangeTo, setRangeTo] = useState(initialInterval.to);
  const [rolling, setRolling] = useState(period === "today");
  const books = useBookmakerFilterOptions(true);
  const confirmation = (scope: string) => ({ scope, resetLabel: messages.text("feed.filters.reset"),
    cancelLabel: messages.text("feed.filters.cancel"), applyLabel: messages.text("filters.apply"),
    selectionLabel: (count: number) => messages.text("feed.filters.selectedCount", { count: messages.number(count) }) });
  const field = (name: string) => ({ value: draft[name] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft(current => ({ ...current, [name]: event.target.value })) });
  const number = (name: Numeric) => <TextInput label={shortNumbers[name]} aria-label={numbers[name]} type="number" step="any"
    min={name.startsWith("matches") || name.startsWith("odds") ? 1 : 0} max={max[name]} {...field(name)} />;
  const parsed = tipsterFiltersSchema.safeParse({
    ...(countries.length && { countries }), ...(selectedLeagues.length && { leagues: selectedLeagues }),
    ...(bookmakers.length && { bookmakers }), ...(browseOddsBands.length && selected !== null && { oddsBands: browseOddsBands }),
    ...Object.fromEntries(Object.entries(draft).flatMap(([name, value]) => value.trim()
    ? [[name, numericFields.some(field => field === name) ? Number(value) : value.trim()]] : [])) });
  const option = (value: string, label: string) => <option key={value} value={value}>{label}</option>;
  let dateError: string | undefined;
  try { slipKickoffIntervalRange({ from: rangeFrom, to: rangeTo }); }
  catch { dateError = "Choose a valid start and end date and time within 366 days."; }
  return <AdvancedFilterDialog id={id} compactActions open locale={locale} closeLabel="Close filters" onCancel={onClose}
    onReset={() => { setDraft({ joinedSince: defaultTipsterJoinedSince }); setCountries([]); setLeagues([]); setBookmakers([]); setOutcome("all");
      const reset = defaultSlipKickoffInterval(today); setRolling(true); setRangeFrom(reset.from); setRangeTo(reset.to); setBrowseSort("live-first");
      setSelected(null); }} applyDisabled={!parsed.success || !!dateError || (selected !== null && (!browseOddsBands.length || bandsError))}
    applyError={!parsed.success ? parsed.error.issues[0]?.message : (selected !== null && (!browseOddsBands.length || bandsError)) ? "Select at least one odds band." : undefined}
    onApply={() => { if (joinedInput.current && !joinedInput.current.reportValidity()) return;
      if (parsed.success && !dateError) onApply(parsed.data, outcome, { period: rolling ? "today" : "custom",
      dates: { from: parseReportingDate(rangeFrom.slice(0, 10)), to: parseReportingDate(rangeTo.slice(0, 10)) }, interval: { from: rangeFrom, to: rangeTo },
      sort: browseSort, oddsBand: "all" }); }}>
    <TipsterFilterContent>
      <FilterDialogSection><Stack $gap="sm">
        <SortStatusContainer><SortStatusRow>
          <SelectInput label="Sort slips" value={browseSort} onChange={event => setBrowseSort(event.target.value as TipsterFeedSort)}>
            {tipsterFeedSorts.map(value => option(value, sortNames[value]))}
          </SelectInput>
          <SelectInput label="Slip status" value={outcome} onChange={event => setOutcome(event.target.value as TipsterFeedStatus)}>
            {tipsterFeedStatuses.map(value => option(value, statusNames[value]))}</SelectInput>
        </SortStatusRow></SortStatusContainer>
        <FilterSection><legend>Kickoff date and time</legend><Stack $gap="sm">
            <DateTimeField mode="datetime" name="from" label="From" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeFrom} required onValueChange={value => { setRolling(false); setRangeFrom(value); }} />
            <DateTimeField mode="datetime" name="to" label="To" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeTo} required onValueChange={value => { setRolling(false); setRangeTo(value); }} />
            {dateError && <InlineError role="alert">{dateError}</InlineError>}
          </Stack>
        </FilterSection>
      </Stack></FilterDialogSection>
      <FilterGroup title="Odds" count={(selected === null ? 0 : browseOddsBands.length) + count("oddsMin", "oddsMax")}
        summary={selected === null ? "All odds" : bands.filter(band => browseOddsBands.includes(band.id)).map(band => band.label).join(", ")}>
          {bandsError && <InlineError role="alert">Could not load the current ranges. All odds is still available.</InlineError>}
          <OddsChoices>
          <MarketFilterChoice><input type="checkbox" checked={selected === null}
            onChange={() => setSelected(null)} />All odds</MarketFilterChoice>
          {!bandsError && bands.map(({ id, label }) => <MarketFilterChoice key={id}><input type="checkbox" checked={selected !== null && browseOddsBands.includes(id)}
            onChange={event => setSelected(event.target.checked ? [...(selected ?? []), id] : browseOddsBands.filter(value => value !== id))} />{label}</MarketFilterChoice>)}
          </OddsChoices>
          <FilterFieldRow>{number("oddsMin")}{number("oddsMax")}</FilterFieldRow>
      </FilterGroup>
      <FilterGroup title="Tipster" count={tipsterCount} summary={draft.identity || (tipsterCount ? "Filtered" : "All tipsters")}>
        <FullWidthField><TextInput label="Tipster ID or name" aria-label="Tipster code or nickname" {...field("identity")} /></FullWidthField>
        <FilterFieldRow>{number("ratingMin")}{number("ratingMax")}{number("winRateMin")}{number("winRateMax")}
          {number("membershipDays")}{number("settledMin")}</FilterFieldRow>
        <DateTimeField ref={joinedInput} mode="datetime" label="Joined since" locale={locale} timeZone={publicPolicy.reportingTimeZone} value={draft.joinedSince ?? ""}
          onValueChange={joinedSince => setDraft(current => ({ ...current, joinedSince }))} />
        <DateTimeField mode="datetime" label="Joined until" locale={locale} timeZone={publicPolicy.reportingTimeZone}
          value={draft.joinedUntil ?? now} onValueChange={joinedUntil => setDraft(current => ({ ...current, joinedUntil }))} />
      </FilterGroup>
      <FilterGroup title="Countries and leagues" count={countries.length + selectedLeagues.length}
        summary={countries.length || selectedLeagues.length ? countries.length + " countries · " + selectedLeagues.length + " leagues" : "All"}>
          <LocationFilters messages={messages} countries={countries} leagues={selectedLeagues} countryList={countryList} leagueList={leagueList}
            noOptionsLabel={locationsLoading ? "Loading locations…" : locationsError ?? undefined}
            confirmation={kind => confirmation(kind)}
            onChange={(kind, values) => {
              if (kind === "countries") {
                setCountries(values);
                setLeagues(current => {
                  const known = new Set(leagues.map(league => league.id));
                  const compatible = new Set(compatibleLeagueIds(leagues, values, current));
                  return current.filter(id => !known.has(id) || compatible.has(id));
                });
              } else setLeagues(values);
            }} />
      </FilterGroup>
      <FilterGroup title="Bookmakers" count={bookmakers.length} summary={bookmakers.length ? "Selected" : "Any"}>
          <SearchableSelect label="Bookmakers" values={bookmakers} options={books.items.map(book => ({ value: book.id, label: book.name,
            icon: <BookmakerLogo bookmaker={book} /> }))} allLabel="Any bookmaker" searchLabel="Find bookmakers" emptyLabel="No matching bookmakers"
            {...(books.loading || books.error ? { noOptionsLabel: books.loading ? "Loading bookmakers…" : books.error! } : {})} confirmation={confirmation("bookmakers")}
            onValuesChange={setBookmakers} maximum={50} />
          {books.error && <small role="status">{books.error}</small>}
      </FilterGroup>
      <FilterGroup title="Access and preferences" count={accessCount} summary={accessCount ? "Filtered" : "All"}>
        <SelectInput label="Pricing" {...field("pricing")}>{option("", "All")}{option("free", "Free")}{option("paid", "Paid")}</SelectInput>
        <FilterFieldRow>
          {number("priceMin")}{number("priceMax")}{number("matchesMin")}{number("matchesMax")}
          {number("probabilityMin")}{number("probabilityMax")}
        </FilterFieldRow>
        <Preferences>
        <FilterSection><legend>Access</legend>{[["", "All"], ["unlocked", "Unlocked"], ["purchased", "Purchased"], ["not-purchased", "Not purchased"]].map(([value, label]) =>
          <MarketFilterChoice key={value}><input type="radio" name="slip-access" value={value} checked={(draft.access ?? "") === value}
            onChange={() => setDraft(current => ({ ...current, access: value! }))} />{label}</MarketFilterChoice>)}</FilterSection>
        <FilterSection><legend>Booking codes</legend>{[["", "Any"], ["available", "Available"], ["unavailable", "Unavailable"]].map(([value, label]) =>
          <MarketFilterChoice key={value}><input type="radio" name="slip-codes" value={value} checked={(draft.codes ?? "") === value}
            onChange={() => setDraft(current => ({ ...current, codes: value! }))} />{label}</MarketFilterChoice>)}</FilterSection>
      </Preferences></FilterGroup>
    </TipsterFilterContent>
  </AdvancedFilterDialog>;
}
