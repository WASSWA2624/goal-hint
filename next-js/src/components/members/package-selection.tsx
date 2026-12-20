"use client";

import styled from "styled-components";
import { Button } from "@/components/ui/controls";
import { controlHeight, controlRow } from "@/components/ui/control-layout";
import { CheckIcon, ChevronRightIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { formatMoney } from "@/domain/payment-markets";
import { formatPlanLength, type SubscriptionPlanView } from "@/domain/subscription-plans";
import { media } from "@/styles/theme";

const Selection = styled.div`
  display: grid;
  gap: var(--gh-spacing-4);
  min-inline-size: 0;
`;
const EmptyState = styled.p`
  margin: 0;
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-reading);
  line-height: var(--gh-leading-reading);
`;
const Packages = styled.fieldset`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--gh-spacing-2_5);
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  ${media.desktop} { grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--gh-size-46)), 1fr)); }
`;
const Package = styled.label`
  ${controlHeight}
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto var(--gh-size-4_5);
  align-items: center;
  column-gap: var(--gh-spacing-3);
  row-gap: var(--gh-spacing-2);
  min-inline-size: 0;
  padding: var(--gh-spacing-3);
  color: ${({ theme }) => theme.color.text};
  background: ${({ theme }) => theme.color.surface};
  border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
  cursor: pointer;
  font: inherit;
  text-align: start;
  > input, > svg {
    grid-column: 3;
    grid-row: 1;
    inline-size: var(--gh-size-4_5);
    block-size: var(--gh-size-4_5);
    margin: 0;
    accent-color: ${({ theme }) => theme.color.link};
    cursor: inherit;
  }
  &[data-selected="true"] {
    border-color: ${({ theme }) => theme.color.link};
    background: ${({ theme }) => theme.color.brandSoft};
    box-shadow: inset 0 0 0 ${({ theme }) => theme.border.thin} ${({ theme }) => theme.color.link};
    > svg { color: ${({ theme }) => theme.color.link}; }
  }
  &:focus-visible, &:has(input:focus-visible) {
    outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus};
    outline-offset: ${({ theme }) => theme.border.focusOffset};
  }
  &:disabled, &:has(input:disabled) { opacity: var(--gh-opacity-55); cursor: not-allowed; }
  ${media.hover} {
    &:not(:disabled, :has(input:disabled)):hover { border-color: ${({ theme }) => theme.color.link}; }
  }
  ${media.desktop} {
    grid-template-columns: minmax(0, 1fr) var(--gh-size-4_5);
    grid-template-rows: 1fr auto;
    align-items: start;
    > input, > svg { grid-column: 2; margin-block-start: var(--gh-spacing-0_5); }
  }
`;
const PackageDetails = styled.span`
  display: grid;
  grid-column: 1;
  grid-row: 1;
  gap: var(--gh-spacing-0_5);
  min-inline-size: 0;
  strong { min-inline-size: 0; font-size: var(--gh-font-section); line-height: var(--gh-leading-heading); overflow-wrap: anywhere; }
  small { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-emphasis); line-height: var(--gh-leading-reading); }
`;
const Price = styled.strong`
  display: flex;
  grid-column: 2;
  grid-row: 1;
  align-items: baseline;
  gap: var(--gh-spacing-1);
  font-size: var(--gh-font-heading);
  line-height: var(--gh-leading-heading);
  font-weight: ${({ theme }) => theme.typography.weight.heavy};
  font-variant-numeric: tabular-nums;
  small { font-size: var(--gh-font-secondary); font-weight: ${({ theme }) => theme.typography.weight.medium}; }
  ${media.desktop} { grid-column: 1 / -1; grid-row: 2; font-size: var(--gh-font-headline); }
`;
const Footer = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--gh-spacing-3);
  min-inline-size: 0;
  padding-block-start: var(--gh-spacing-4);
  border-block-start: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  ${controlRow}
  > button { inline-size: 100%; }
  svg { inline-size: var(--gh-size-4_5); block-size: var(--gh-size-4_5); flex: none; }
  ${media.desktop} { grid-template-columns: minmax(0, 1fr) auto; }
`;
const Summary = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: var(--gh-spacing-3);
  min-inline-size: 0;
  margin: 0;
  font-size: var(--gh-font-emphasis);
  line-height: var(--gh-leading-reading);
  overflow-wrap: anywhere;
  > span { display: grid; gap: var(--gh-spacing-1); color: ${({ theme }) => theme.color.mutedText}; }
  > span:only-child { grid-column: 1 / -1; }
  strong { color: ${({ theme }) => theme.color.text}; font-weight: ${({ theme }) => theme.typography.weight.bold}; }
  > strong { font-size: var(--gh-font-section); white-space: nowrap; font-variant-numeric: tabular-nums; }
`;

/** Package selection remains independent of payment methods and checkout validation. */
export function PackageSelection({ plans, selectedPlanId, disabled, onSelect, onContinue }: {
  plans: readonly SubscriptionPlanView[];
  selectedPlanId: string;
  disabled: boolean;
  onSelect: (planId: string) => void;
  onContinue?: () => void;
}) {
  const selectedPlan = plans.find(plan => plan.id === selectedPlanId);
  return <Selection data-package-selection>
    {plans.length > 0 ? <Packages disabled={disabled}>
      <VisuallyHidden as="legend">Packages</VisuallyHidden>
      {plans.map(plan => {
        const selected = plan.id === selectedPlanId;
        const content = <>
          <PackageDetails><strong>{plan.name}</strong><small>{formatPlanLength(plan.durationDays)}</small></PackageDetails>
          <Price><small>{plan.currency ?? "UGX"}</small><span>{formatMoney(plan.priceUgx, plan.currency).slice(4)}</span></Price>
        </>;
        return onContinue ? <Package key={plan.id} data-selected={selected}>
          <input type="radio" name="checkout-package" value={plan.id} checked={selected}
            disabled={disabled} onChange={() => onSelect(plan.id)} />{content}
        </Package> : <Package as="button" type="button" key={plan.id} data-selected={selected} aria-current={selected || undefined}
          disabled={disabled} onClick={() => onSelect(plan.id)}>
          {content}{selected ? <CheckIcon /> : <ChevronRightIcon />}
        </Package>;
      })}
    </Packages> : <EmptyState role="status">No packages are available right now.</EmptyState>}
    {onContinue && <Footer>
      <Summary aria-live="polite">{selectedPlan ? <>
        <span><span>Selected package</span><strong>{selectedPlan.name} · {formatPlanLength(selectedPlan.durationDays)}</strong></span>
        <strong>{formatMoney(selectedPlan.priceUgx, selectedPlan.currency)}</strong>
      </> : <span>Select a package to continue.</span>}</Summary>
      <Button type="button" disabled={disabled || !selectedPlan} onClick={onContinue}>Continue to Pay<ChevronRightIcon /></Button>
    </Footer>}
  </Selection>;
}
