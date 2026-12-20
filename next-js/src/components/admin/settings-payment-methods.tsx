"use client";

import { useState } from "react";
import { countries, defaultPaymentRoutes, markets, supportedPaymentRoutes, type Country } from "@/domain/payment-markets";
import { CheckField, FieldBlock, FieldError, Hint } from "./admin-form";
import { FeatureBody, FeatureHeading } from "./settings-feature-styles";

export function SettingsPaymentMethods({ value, onChange, disabled, error }: {
  value: readonly string[]; onChange: (routes: readonly string[]) => void; disabled: boolean; error?: string | undefined;
}) {
  const [country, setCountry] = useState<Country>("UG");
  const methods = supportedPaymentRoutes.filter(route => route.startsWith(country + ":"));
  return <FeatureBody id="setting-paymentRoutes" tabIndex={-1}>
    <FeatureHeading><div><h2>Payment methods by country</h2>
      <p>Changes apply to new checkouts after you save.</p></div></FeatureHeading>
    <FieldBlock label="Payment country"><select value={country} disabled={disabled} onChange={event => setCountry(event.target.value as Country)}>
      {countries.map(code => <option key={code} value={code}>{markets[code].name} · {markets[code].currency}</option>)}
    </select></FieldBlock>
    {methods.map(route => <CheckField key={route}>
      <input type="checkbox" checked={value.includes(route)} disabled={disabled} onChange={event => {
        const checked = event.currentTarget.checked;
        onChange(supportedPaymentRoutes.filter(key => key === route ? checked : value.includes(key)));
      }} />
      {route.endsWith(":card") ? "Visa Card" : route.endsWith(":alternate") ? "Another number" : "Registered number"}
      {" · "}{defaultPaymentRoutes.includes(route) ? "ShuleKeeper" : "Flutterwave"}
    </CheckField>)}
    <Hint>{methods.length ? "Enable only verified methods. Confirm pricing, public support, settlement and the webhook. For Visa, confirm the hosted page offers only card payment."
      : "No verified payment methods are available for this currency."}</Hint>
    {error && <FieldError role="alert">{error}</FieldError>}
  </FeatureBody>;
}
