"use client";

import Image from "next/image";
import styled from "styled-components";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { countries, isCountry, markets, type Country } from "@/domain/payment-markets";

const Flag = styled(Image)`
  flex: none;
  inline-size: var(--gh-size-5);
  block-size: var(--gh-size-3_5);
  object-fit: contain;
  vertical-align: middle;
`;

export function PaymentFlag({ country }: { country: Country }) {
  return <Flag src={`/flags/${country.toLowerCase()}.svg`} alt="" width={20} height={14} unoptimized />;
}

const Pair = styled.span`
  display: inline-flex;
  align-items: center;
  gap: var(--gh-spacing-2);
  max-inline-size: 100%;
  vertical-align: middle;
  > span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  > strong { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption); }
`;

const options = countries.map(country => {
  const { name, currency } = markets[country];
  return { value: country, label: `${name} · ${currency}`,
    content: <Pair><PaymentFlag country={country} /><span>{name}</span><strong>{currency}</strong></Pair> };
});

export function PaymentCountrySelect({ value, onChange, disabled, id, invalid }: {
  value: Country; onChange: (country: Country) => void; disabled: boolean; id: string; invalid?: boolean;
}) {
  return <SearchableSelect single label="Country and currency" searchLabel="Find country or currency"
    emptyLabel="No matching countries" values={[value]} options={options} disabled={disabled}
    triggerProps={{ id, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? id + "-error" : undefined }}
    onValuesChange={([next]) => { if (isCountry(next) && next !== value) onChange(next); }} />;
}
