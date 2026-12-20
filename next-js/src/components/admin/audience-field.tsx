"use client";

import { countries, isCountry, markets, regions, type Audience } from "@/domain/payment-markets";
import { PaymentFlag } from "./payment-country";
import { FieldBlock } from "./admin-form";
import { ContactOptions } from "./settings-feature-styles";

export function AudienceField({ value, disabled, onChange }: {
  value?: Audience | undefined; disabled: boolean; onChange: (value: Audience) => void;
}) {
  const values = value && value.kind !== "global" ? value.values : [];
  return <>
    <FieldBlock label="Audience"><select disabled={disabled} value={value?.kind ?? "global"}
      onChange={event => onChange(event.target.value === "countries" ? { kind: "countries", values: [] }
        : event.target.value === "regions" ? { kind: "regions", values: [] } : { kind: "global" })}>
      <option value="global">All countries</option><option value="countries">Selected countries</option>
      <option value="regions">Selected regions</option>
    </select></FieldBlock>
    {value && value.kind !== "global" && <ContactOptions>
      {(value.kind === "countries" ? countries : regions).map(item =>
        <label key={item}><input type="checkbox" disabled={disabled} checked={values.some(v => v === item)}
          onChange={event => {
            const next = event.target.checked ? [...values, item] : values.filter(v => v !== item);
            onChange(value.kind === "countries" ? { kind: "countries", values: next.filter(isCountry) }
              : { kind: "regions", values: regions.filter(region => next.some(v => v === region)) });
          }} />{isCountry(item) ? <><PaymentFlag country={item} />{markets[item].name}</> : item}</label>)}
    </ContactOptions>}
  </>;
}
