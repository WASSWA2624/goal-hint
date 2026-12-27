"use client";

import { useState } from "react";
import styled from "styled-components";
import { markets } from "@/domain/payment-markets";
import { BookmakerLogo } from "@/components/slips/slip-bookmaker-codes";
import { Button, SelectInput } from "./controls";
import { CriteriaDialog } from "./criteria-dialog";
import { MarketFilterChoice } from "./market-filter-dialog";
import { useBookmakerFilterOptions } from "./bookmaker-filter-options";
import { SearchBar } from "./search-bar";

const Choices = styled.div`
  display: grid; gap: var(--gh-spacing-1); margin-block-start: var(--gh-spacing-2);
  label > span { display: inline-flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0; }
`;

/** Select verified bookmakers using the same confirmation model as market filters. */
export function BookmakerFilterDialog({ id, locale, country: appliedCountry, values, onCancel, onApply }: {
  id: string; locale: string; country?: string | undefined; values: readonly string[];
  onCancel: () => void; onApply: (country: string | undefined, values: string[]) => void;
}) {
  const options = useBookmakerFilterOptions(true);
  const [country, setCountry] = useState(appliedCountry ?? ""), [selected, setSelected] = useState([...values]), [search, setSearch] = useState("");
  const effectiveCountry = country || options.country || "";
  const countries = [...new Set([...options.items.flatMap(item => item.countries), options.country ?? "", appliedCountry ?? ""]
    .filter(value => value !== "*" && value !== ""))].sort();
  const hasCountryDefault = options.items.some(item => item.defaultCountries.includes(effectiveCountry));
  const isDefault = (item: typeof options.items[number]) => item.defaultCountries.includes(effectiveCountry)
    || !hasCountryDefault && item.defaultCountries.includes("*");
  const shown = options.items.filter(item => item.countries.includes(effectiveCountry) || item.countries.includes("*"))
    .filter(item => item.name.toLocaleLowerCase("en").includes(search.trim().toLocaleLowerCase("en")))
    .sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)) || a.name.localeCompare(b.name));
  return <CriteriaDialog id={id} open locale={locale} title="Bookmakers" closeLabel="Close bookmaker filters" onCancel={onCancel}
    footer={<><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button type="button" disabled={selected.length > 0 && !effectiveCountry} onClick={() => onApply(selected.length ? effectiveCountry : undefined, selected)}>Apply</Button></>}>
    <SelectInput label="Bookmaker country" value={effectiveCountry} onChange={event => { setCountry(event.target.value); setSelected([]); }}>
      <option value="">Choose a country</option>
      {countries.map(value => <option key={value} value={value}>{markets[value as keyof typeof markets]?.name ?? value}</option>)}
    </SelectInput>
    <SearchBar label="Find bookmakers" value={search} onChange={event => setSearch(event.target.value)} />
    <Choices>
      <MarketFilterChoice><input type="checkbox" checked={!selected.length} onChange={() => setSelected([])} />Any bookmaker</MarketFilterChoice>
      {!!shown.length && <MarketFilterChoice><input type="checkbox" checked={shown.every(book => selected.includes(book.id))}
        disabled={!shown.every(book => selected.includes(book.id)) && new Set([...selected, ...shown.map(book => book.id)]).size > 50} onChange={event => setSelected(current => event.target.checked
          ? [...new Set([...current, ...shown.map(book => book.id)])] : current.filter(id => !shown.some(book => book.id === id)))} />Select shown bookmakers</MarketFilterChoice>}
      {shown.map(book => <MarketFilterChoice key={book.id}><input type="checkbox" checked={selected.includes(book.id)} disabled={selected.length >= 50 && !selected.includes(book.id)} onChange={event => setSelected(current =>
        event.target.checked ? [...current, book.id] : current.filter(value => value !== book.id))} />
        <span><BookmakerLogo bookmaker={book} />{book.name}{isDefault(book) ? " (default)" : ""}</span></MarketFilterChoice>)}
      {options.error && <p role="status">{options.error}</p>}
      {options.loading && <p role="status">Loading bookmakers…</p>}
      {!options.loading && !options.error && effectiveCountry && !shown.length && <p>No verified bookmakers match this search in this country.</p>}
      <small>Selected bookmakers use their last verified match check; unchecked matches are not treated as supported.</small>
    </Choices>
  </CriteriaDialog>;
}
