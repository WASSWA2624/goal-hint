"use client";

import { useState } from "react";
import styled from "styled-components";
import { AdvancedFilterDialog, FilterDateTimeRow, FilterDialogContent, FilterDialogSection, FilterFieldRow, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { SelectInput, TextInput } from "@/components/ui/controls";
import { DateTimeField } from "@/components/ui/date-time-field";
import { MutedText, Stack } from "@/components/ui/layout";
import { LocationFilters, useLocationOptions } from "@/components/match/location-options";
import { compatibleLeagueIds } from "@/domain/feed-presentation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { createMessages } from "@/i18n/messages";
import { SearchBar } from "@/components/ui/search-bar";
import { bestSlipsPeriods, bestSlipsQueryRules, type BestSlipsPeriod } from "@/domain/best-slips-query";
import { bestSlipsBrowseBands, type BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import { parseReportingDate, type ReportingDate } from "@/domain/calendar";
import { publicPolicy } from "@/domain/public-policy";
import { tipsterFiltersSchema, tipsterFeedSorts, tipsterFeedStatuses, type TipsterFeedSort, type TipsterFeedStatus, type TipsterFilters } from "@/domain/tipster-feed";
import { useBookmakerOptions } from "./slip-bookmaker-codes";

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
const periodNames: Record<BestSlipsPeriod, string> = { upcoming: "Today & upcoming", today: "Today", yesterday: "Yesterday", tomorrow: "Tomorrow", last3: "Last 3 days",
  last7: "Last 7 days", last30: "Last 30 days", next3: "Next 3 days", next7: "Next 7 days", next30: "Next 30 days", all: "All dates", custom: "Custom range" };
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
    Object.entries(value).filter(([, field]) => field !== undefined && !Array.isArray(field)).map(([field, value]) => [field, String(value)])));
  const [outcome, setOutcome] = useState(status), [bookmakersOpen, setBookmakersOpen] = useState(false), [search, setSearch] = useState("");
  const [browsePeriod, setBrowsePeriod] = useState(period), [browseSort, setBrowseSort] = useState(sort), [browseOddsBand, setBrowseOddsBand] = useState(oddsBand);
  const [rangeFrom, setRangeFrom] = useState(dates ? dates.from : today), [rangeTo, setRangeTo] = useState(dates ? dates.to : today);
  const books = useBookmakerOptions(search, bookmakersOpen);
  const field = (name: string) => ({ value: draft[name] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft(current => ({ ...current, [name]: event.target.value })) });
  const number = (name: Numeric) => <TextInput label={shortNumbers[name]} aria-label={numbers[name]} type="number" step="any"
    min={name.startsWith("matches") || name.startsWith("odds") ? 1 : 0} max={max[name]} {...field(name)} />;
  const parsed = tipsterFiltersSchema.safeParse({
    ...(countries.length && { countries }), ...(selectedLeagues.length && { leagues: selectedLeagues }),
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
    onReset={() => { setDraft({}); setCountries([]); setLeagues([]); setOutcome("all"); setSearch(""); setBrowsePeriod("upcoming");
      setRangeFrom(today); setRangeTo(today); setBrowseSort("live-first"); setBrowseOddsBand("all"); }} applyDisabled={!parsed.success || !!dateError}
    applyError={!parsed.success ? parsed.error.issues[0]?.message : dateError}
    onApply={() => { if (parsed.success && !dateError) onApply(parsed.data, outcome, { period: browsePeriod,
      dates: browsePeriod === "custom" ? { from: rangeFrom as ReportingDate, to: rangeTo as ReportingDate } : undefined,
      sort: browseSort, oddsBand: browseOddsBand }); }}>
    <TipsterFilterContent>
      <FilterDialogSection><FilterSection><legend>Feed</legend><Stack $gap="sm">
        <FilterFieldRow>
          <SelectInput label="Slip dates" value={browsePeriod} onChange={event => {
            const next = event.target.value as BestSlipsPeriod;
            if (next === "custom" && browsePeriod !== "custom") { setRangeFrom(today); setRangeTo(today); }
            setBrowsePeriod(next);
          }}>{bestSlipsPeriods.map(value => option(value, periodNames[value]))}</SelectInput>
          <SelectInput label="Sort slips" value={browseSort} onChange={event => setBrowseSort(event.target.value as TipsterFeedSort)}>
            {tipsterFeedSorts.map(value => option(value, sortNames[value]))}
          </SelectInput>
        </FilterFieldRow>
        {browsePeriod === "custom" && <>
          <FilterDateTimeRow>
            <DateTimeField mode="date" name="from" label="From" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeFrom} required onValueChange={value => setRangeFrom(value as ReportingDate)} />
            <DateTimeField mode="date" name="to" label="To" locale={locale} timeZone={publicPolicy.reportingTimeZone}
              value={rangeTo} required onValueChange={value => setRangeTo(value as ReportingDate)} />
          </FilterDateTimeRow>
          <MutedText>Choose up to {bestSlipsQueryRules.maximumDays} days.</MutedText>
        </>}
        <SelectInput label="Goal Hint odds" value={browseOddsBand} onChange={event => setBrowseOddsBand(event.target.value as BestSlipsBrowseFilterBand)}>
          {option("all", "All odds bands")}{bestSlipsBrowseBands.map(({ id, label }) => option(id, label))}
        </SelectInput>
      </Stack></FilterSection></FilterDialogSection>
      <FilterDialogSection><FilterSection><legend>Tipster information</legend><Stack $gap="sm">
        <TextInput label="Tipster ID or name" aria-label="Tipster code or nickname" {...field("identity")} />
        <FilterFieldRow>{number("ratingMin")}{number("ratingMax")}{number("winRateMin")}{number("winRateMax")}
          {number("membershipDays")}{number("settledMin")}</FilterFieldRow>
        <TextInput label="Joined since" type="date" {...field("joinedSince")} />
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
      <FilterDialogSection><details onToggle={event => setBookmakersOpen(event.currentTarget.open)}>
        <summary>Match and bookmaker information</summary>
        <Stack $gap="sm">
          <LocationFilters messages={messages} countries={countries} leagues={selectedLeagues} countryList={countryList} leagueList={leagueList}
            onChange={(kind, values) => {
              if (kind === "countries") {
                setCountries(values);
                setLeagues(compatibleLeagueIds(leagues, values, selectedLeagues));
              } else setLeagues(values);
            }} />
          <TextInput label="Team" {...field("team")} />
          <SearchBar label="Search bookmakers" value={search} onChange={event => setSearch(event.currentTarget.value)} />
          <SelectInput label="Bookmaker" {...field("bookmaker")}>
            {option("", "Any")}{draft.bookmaker && !books.items.some(book => book.id === draft.bookmaker) && option(draft.bookmaker, "Selected bookmaker")}
            {books.items.map(book => option(book.id, book.shortName ? `${book.name} (${book.shortName})` : book.name))}
          </SelectInput>
          {books.error && <small role="status">{books.error}</small>}
        </Stack>
      </details></FilterDialogSection>
      <FilterDialogSection><details><summary>Access and preferences</summary><FilterFieldRow>
        <SelectInput label="Access" {...field("access")}>{option("", "All")}{option("unlocked", "Unlocked")}{option("purchased", "Purchased")}
          {option("not-purchased", "Not purchased")}</SelectInput>
        <SelectInput label="Booking codes" {...field("codes")}>{option("", "Any")}{option("available", "Available")}{option("unavailable", "Unavailable")}</SelectInput>
      </FilterFieldRow></details></FilterDialogSection>
    </TipsterFilterContent>
  </AdvancedFilterDialog>;
}
