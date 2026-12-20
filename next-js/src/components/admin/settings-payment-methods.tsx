"use client";

import { useState } from "react";
import styled from "styled-components";
import { CardIcon, PhoneIcon, UserIcon } from "@/components/ui/icons";
import { defaultPaymentRoutes, supportedPaymentRoutes, type Country } from "@/domain/payment-markets";
import { CheckField, FieldError, Hint } from "./admin-form";
import { PaymentCountrySelect } from "./payment-country";

const Method = styled(CheckField)`
  && {
    align-items: center;
    gap: var(--gh-spacing-2_5);
    padding-block: var(--gh-spacing-1);
    font-weight: ${({ theme }) => theme.typography.weight.medium};
  }
  & + & { border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
  > svg { flex: none; color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-section); }
  &:has(:checked) > svg { color: ${({ theme }) => theme.color.link}; }
  > span { min-inline-size: 0; flex: 1; }
  > small { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption); }
  &:has(:disabled) { cursor: default; }
`;

const Methods = styled.div`
  display: grid;
  min-inline-size: 0;
  gap: var(--gh-spacing-2);
`;

export function SettingsPaymentMethods({ value, onChange, disabled, error }: {
  value: readonly string[]; onChange: (routes: readonly string[]) => void; disabled: boolean; error?: string | undefined;
}) {
  const [country, setCountry] = useState<Country>("UG");
  const methods = supportedPaymentRoutes.filter(route => route.startsWith(country + ":"));
  return <Methods id="setting-paymentRoutes" tabIndex={-1}>
    <PaymentCountrySelect id="payment-country" value={country} onChange={setCountry} disabled={disabled} />
    {methods.length ? <div role="group" aria-label="Payment methods">{methods.map(route => {
      const card = route.endsWith(":card"), alternate = route.endsWith(":alternate");
      const Icon = card ? CardIcon : alternate ? PhoneIcon : UserIcon;
      return <Method key={route}>
        <Icon aria-hidden="true" />
        <span>{card ? "Visa Card" : alternate ? "Another number" : "Registered number"}</span>
        <small>{defaultPaymentRoutes.includes(route) ? "ShuleKeeper" : "Flutterwave"}</small>
        <input type="checkbox" checked={value.includes(route)} disabled={disabled} onChange={event => {
          const checked = event.currentTarget.checked;
          onChange(supportedPaymentRoutes.filter(key => key === route ? checked : value.includes(key)));
        }} />
      </Method>;
    })}</div> : <Hint>No supported methods yet.</Hint>}
    {error && <FieldError role="alert">{error}</FieldError>}
  </Methods>;
}
