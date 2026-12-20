"use client";

import { useState } from "react";
import styled from "styled-components";
import { AdvancedFilterDialog, FilterDialogContent, FilterDialogSection, FilterFieldRow, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { SelectInput, TextInput } from "@/components/ui/controls";
import { LocationFilters, useLocationOptions } from "@/components/match/location-options";
import { compatibleLeagueIds } from "@/domain/feed-presentation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { createMessages } from "@/i18n/messages";
import { SearchBar } from "@/components/ui/search-bar";
import { Stack } from "@/components/ui/layout";
import { tipsterFiltersSchema, tipsterFeedStatuses, type TipsterFeedStatus, type TipsterFilters } from "@/domain/tipster-feed";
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

export function TipsterFeedFilters({ id, locale, value, status, leagues, onClose, onApply }: {
  id: string; locale: string; leagues: MatchFeedResponse["leagues"]; value: TipsterFilters; status: TipsterFeedStatus; onClose: () => void;
  onApply: (value: TipsterFilters, status: TipsterFeedStatus) => void;
}) {
  const messages = createMessages(locale);
  const [countries, setCountries] = useState(value.countries ?? []);
  const [selectedLeagues, setLeagues] = useState(() => compatibleLeagueIds(leagues, countries, value.leagues ?? []));
  const { countryList, leagueList } = useLocationOptions(leagues, countries, locale);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined && !Array.isArray(field)).map(([field, value]) => [field, String(value)])));
  const [outcome, setOutcome] = useState(status), [bookmakersOpen, setBookmakersOpen] = useState(false), [search, setSearch] = useState("");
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
  return <AdvancedFilterDialog id={id} open locale={locale} closeLabel="Close filters" onCancel={onClose}
    onReset={() => { setDraft({}); setCountries([]); setLeagues([]); setOutcome("all"); setSearch(""); }} applyDisabled={!parsed.success}
    applyError={parsed.success ? undefined : parsed.error.issues[0]?.message}
    onApply={() => { if (parsed.success) onApply(parsed.data, outcome); }}>
    <TipsterFilterContent>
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
        <SelectInput label="Bookmaker codes" {...field("codes")}>{option("", "Any")}{option("available", "Available")}{option("unavailable", "Unavailable")}</SelectInput>
      </FilterFieldRow></details></FilterDialogSection>
    </TipsterFilterContent>
  </AdvancedFilterDialog>;
}
