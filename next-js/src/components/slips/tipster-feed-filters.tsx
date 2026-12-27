"use client";

import { useState } from "react";
import styled from "styled-components";
import { AdvancedFilterDialog, FilterDateTimeRow, FilterDialogContent, FilterDialogSection, FilterFieldRow, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { SelectInput, TextInput } from "@/components/ui/controls";
import { DateTimeField } from "@/components/ui/date-time-field";
import { DateStrip } from "@/components/match/feed-dates";
import { MarketFilterChoice } from "@/components/ui/market-filter-dialog";
import { Button } from "@/components/ui/controls";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { MutedText, Stack } from "@/components/ui/layout";
import { LocationFilters, useLocationOptions } from "@/components/match/location-options";
import { compatibleLeagueIds } from "@/domain/feed-presentation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { createMessages } from "@/i18n/messages";
import { bestSlipsQueryRules, resolveBestSlipsDates, type BestSlipsPeriod } from "@/domain/best-slips-query";
import { bestSlipsBrowseBands, type BestSlipsBrowseBand, type BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import { addReportingDays, parseReportingDate, type ReportingDate } from "@/domain/calendar";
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
const max = { ratingMin: 10, ratingMax: 10, winRateMin: 100, winRateMax: 100, membershipDays: 36600, settledMin: 100000,
  priceMin: 100000, priceMax: 100000, oddsMin: 999999, oddsMax: 999999, matchesMin: 30, matchesMax: 30, probabilityMin: 100, probabilityMax: 100 };
const statusNames = { all: "All", won: "Won", lost: "Lost", pending: "Pending", void: "Void", cancelled: "Cancelled" };
const sortNames: Record<TipsterFeedSort, string> = { "live-first": "Status and tipster rank", recent: "Most recent", "win-rate": "Tipster win rate",
  "price-low": "Price: low to high", "highest-odds": "Highest odds" };

export function TipsterFeedFilters({ id, locale, today, value, status, period, dates, sort, oddsBand, leagues, onClose, onApply }: {
  id: string; locale: string; today: ReportingDate; leagues: MatchFeedResponse["leagues"]; value: TipsterFilters; status: TipsterFeedStatus;
  period: BestSlipsPeriod; dates: { from: ReportingDate; to: ReportingDate } | null | undefined; sort: TipsterFeedSort; oddsBand: BestSlipsBrowseFilterBand;
  onClose: () => void;
  onApply: (value: TipsterFilters, status: TipsterFeedStatus, browse: { period: BestSlipsPeriod; dates: { from: ReportingDate; to: ReportingDate } | undefined;
    sort: TipsterFeedSort; oddsBand: BestSlipsBrowseFilterBand }) => void;
}) {
  const messages = createMessages(locale);
  const [countries, setCountries] = useState(value.countries ?? []);
  const [selectedLeagues, setLeagues] = useState(() => compatibleLeagueIds(leagues, countries, value.leagues ?? []));
  const { countryList, leagueList } = useLocationOptions(leagues, countries, locale);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(
    Object.entries(value).filter(([name, field]) => field !== undefined && !Array.isArray(field) && name !== "team" && name !== "bookmaker")
      .map(([field, value]) => [field, String(value)])));
  const [outcome, setOutcome] = useState(status);
  const [browsePeriod, setBrowsePeriod] = useState(period), [browseSort, setBrowseSort] = useState(sort);
  const [browseOddsBands, setBrowseOddsBands] = useState<BestSlipsBrowseBand[]>(() => value.oddsBands ?? (oddsBand === "all" ? bestSlipsBrowseBands.map(band => band.id) : [oddsBand]));
  const [bookmakers, setBookmakers] = useState<string[]>(() => value.bookmakers ?? (value.bookmaker ? [value.bookmaker] : []));
  const initialRange = resolveBestSlipsDates({ period: period === "custom" && !dates ? "today" : period, status: "all", page: 1,
    ...(period === "custom" && dates ? { from: dates.from, to: dates.to } : {}) }, today);
  const [rangeFrom, setRangeFrom] = useState(initialRange.from ?? today), [rangeTo, setRangeTo] = useState(initialRange.to ?? today);
  const books = useBookmakerFilterOptions(true);
  const field = (name: string) => ({ value: draft[name] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft(current => ({ ...current, [name]: event.target.value })) });
  const number = (name: Numeric) => <TextInput label={shortNumbers[name]} aria-label={numbers[name]} type="number" step="any"
    min={name.startsWith("matches") || name.startsWith("odds") ? 1 : 0} max={max[name]} {...field(name)} />;
  const parsed = tipsterFiltersSchema.safeParse({
    ...(countries.length && { countries }), ...(selectedLeagues.length && { leagues: selectedLeagues }),
    ...(bookmakers.length && { bookmakers }), ...(browseOddsBands.length && browseOddsBands.length < bestSlipsBrowseBands.length && { oddsBands: browseOddsBands }),
    ...Object.fromEntries(Object.entries(draft).flatMap(([name, value]) => value.trim()
    ? [[name, numericFields.some(field => field === name) ? Number(value) : value.trim()]] : [])) });
  const option = (value: string, label: string) => <option key={value} value={value}>{label}</option>;
  let dateError: string | undefined;
  if (browsePeriod === "custom") {
    try {
      const from = parseReportingDate(rangeFrom), to = parseReportingDate(rangeTo);
      if (from > to) dateError = "Choose a valid start and end date.";
      else if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1 > bestSlipsQueryRules.maximumDays)
        dateError = `Choose a range of ${bestSlipsQueryRules.maximumDays} days or fewer.`;
    } catch { dateError = "Choose a valid start and end date."; }
  }
  return <AdvancedFilterDialog id={id} open locale={locale} closeLabel="Close filters" onCancel={onClose}
    onReset={() => { setDraft({}); setCountries([]); setLeagues([]); setBookmakers([]); setOutcome("all"); setBrowsePeriod("upcoming");
      setRangeFrom(today); setRangeTo(addReportingDays(today, bestSlipsQueryRules.maximumDays - 1)); setBrowseSort("live-first");
      setBrowseOddsBands(bestSlipsBrowseBands.map(band => band.id)); }} applyDisabled={!parsed.success || !!dateError || !browseOddsBands.length}
    applyError={!parsed.success ? parsed.error.issues[0]?.message : dateError ?? (!browseOddsBands.length ? "Select at least one odds band." : undefined)}
    onApply={() => { if (parsed.success && !dateError) onApply(parsed.data, outcome, { period: browsePeriod,
      dates: browsePeriod === "custom" ? { from: rangeFrom as ReportingDate, to: rangeTo as ReportingDate } : undefined,
      sort: browseSort, oddsBand: "all" }); }}>
    <TipsterFilterContent>
      <FilterDialogSection><FilterSection><legend>Feed</legend><Stack $gap="sm">
        <FilterSection><legend>Date window</legend>
          <DateStrip locale={locale} today={today} {...resolveBestSlipsDates({ period: browsePeriod === "custom" && dateError ? "today" : browsePeriod,
            status: "all", page: 1, ...(browsePeriod === "custom" && !dateError ? { from: rangeFrom as ReportingDate, to: rangeTo as ReportingDate } : {}) }, today)}
            onDatesChange={(from, to) => { setBrowsePeriod("custom"); setRangeFrom(from); setRangeTo(to); }} />
          <FilterDateTimeRow>
            <DateTimeField mode="date" name="from" label="From" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeFrom} disabled={browsePeriod === "all"} required onValueChange={value => { setBrowsePeriod("custom"); setRangeFrom(value as ReportingDate); }} />
            <DateTimeField mode="date" name="to" label="To" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeTo} disabled={browsePeriod === "all"} required onValueChange={value => { setBrowsePeriod("custom"); setRangeTo(value as ReportingDate); }} />
          </FilterDateTimeRow>
          <FilterFieldRow><Button type="button" variant="secondary" aria-pressed={browsePeriod === "upcoming"} onClick={() => {
            setBrowsePeriod("upcoming"); setRangeFrom(today); setRangeTo(addReportingDays(today, bestSlipsQueryRules.maximumDays - 1));
          }}>Today & upcoming</Button>
            <Button type="button" variant="secondary" aria-pressed={browsePeriod === "all"} onClick={() => setBrowsePeriod("all")}>All dates</Button></FilterFieldRow>
          <MutedText>Choose up to {bestSlipsQueryRules.maximumDays} days.</MutedText>
        </FilterSection>
        <SelectInput label="Sort slips" value={browseSort} onChange={event => setBrowseSort(event.target.value as TipsterFeedSort)}>
          {tipsterFeedSorts.map(value => option(value, sortNames[value]))}
        </SelectInput>
        <FilterSection><legend>Slip odds</legend>
          <MarketFilterChoice><input type="checkbox" checked={browseOddsBands.length === bestSlipsBrowseBands.length}
            onChange={event => setBrowseOddsBands(event.target.checked ? bestSlipsBrowseBands.map(band => band.id) : [])} />All odds bands</MarketFilterChoice>
          {bestSlipsBrowseBands.map(({ id, label }) => <MarketFilterChoice key={id}><input type="checkbox" checked={browseOddsBands.includes(id)}
            onChange={event => setBrowseOddsBands(current => event.target.checked ? [...current, id] : current.filter(value => value !== id))} />{label}</MarketFilterChoice>)}
        </FilterSection>
      </Stack></FilterSection></FilterDialogSection>
      <FilterDialogSection><FilterSection><legend>Tipster information</legend><Stack $gap="sm">
        <TextInput label="Tipster ID or name" aria-label="Tipster code or nickname" {...field("identity")} />
        <FilterFieldRow>{number("ratingMin")}{number("ratingMax")}{number("winRateMin")}{number("winRateMax")}
          {number("membershipDays")}{number("settledMin")}</FilterFieldRow>
        <DateTimeField mode="date" label="Joined since" locale={locale} value={draft.joinedSince ?? ""}
          onValueChange={joinedSince => setDraft(current => ({ ...current, joinedSince }))} />
      </Stack></FilterSection></FilterDialogSection>
      <FilterDialogSection><FilterSection><legend>Slip information</legend><Stack $gap="sm">
        <FilterFieldRow>
          <SelectInput label="Pricing" {...field("pricing")}>{option("", "All")}{option("free", "Free")}{option("paid", "Paid")}</SelectInput>
          <SelectInput label="Status" value={outcome} onChange={event => setOutcome(event.target.value as TipsterFeedStatus)}>
            {tipsterFeedStatuses.map(value => option(value, statusNames[value]))}</SelectInput>
          {number("priceMin")}{number("priceMax")}{number("oddsMin")}{number("oddsMax")}{number("matchesMin")}{number("matchesMax")}
          {number("probabilityMin")}{number("probabilityMax")}
        </FilterFieldRow>
      </Stack></FilterSection></FilterDialogSection>
      <FilterDialogSection><FilterSection><legend>Match and bookmaker information</legend>
        <Stack $gap="sm">
          <LocationFilters messages={messages} countries={countries} leagues={selectedLeagues} countryList={countryList} leagueList={leagueList}
            onChange={(kind, values) => {
              if (kind === "countries") {
                setCountries(values);
                setLeagues(compatibleLeagueIds(leagues, values, selectedLeagues));
              } else setLeagues(values);
            }} />
          <SearchableSelect label="Bookmakers" values={bookmakers} options={books.items.map(book => ({ value: book.id, label: book.name,
            icon: <BookmakerLogo bookmaker={book} /> }))} allLabel="Any bookmaker" searchLabel="Find bookmakers" emptyLabel="No matching bookmakers"
            onValuesChange={setBookmakers} maximum={50} />
          {books.error && <small role="status">{books.error}</small>}
        </Stack>
      </FilterSection></FilterDialogSection>
      <FilterDialogSection><FilterSection><legend>Access and preferences</legend><FilterFieldRow>
        <FilterSection><legend>Access</legend>{[["", "All"], ["unlocked", "Unlocked"], ["purchased", "Purchased"], ["not-purchased", "Not purchased"]].map(([value, label]) =>
          <MarketFilterChoice key={value}><input type="radio" name="slip-access" value={value} checked={(draft.access ?? "") === value}
            onChange={() => setDraft(current => ({ ...current, access: value! }))} />{label}</MarketFilterChoice>)}</FilterSection>
        <FilterSection><legend>Booking codes</legend>{[["", "Any"], ["available", "Available"], ["unavailable", "Unavailable"]].map(([value, label]) =>
          <MarketFilterChoice key={value}><input type="radio" name="slip-codes" value={value} checked={(draft.codes ?? "") === value}
            onChange={() => setDraft(current => ({ ...current, codes: value! }))} />{label}</MarketFilterChoice>)}</FilterSection>
      </FilterFieldRow></FilterSection></FilterDialogSection>
    </TipsterFilterContent>
  </AdvancedFilterDialog>;
}
