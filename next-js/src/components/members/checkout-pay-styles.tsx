"use client";

import styled, { css } from "styled-components";
import { Button } from "@/components/ui/controls";
import { controlHeight } from "@/components/ui/control-layout";
import { media } from "@/styles/theme";

const iconSize = css`
  svg { inline-size: var(--gh-size-4_5); block-size: var(--gh-size-4_5); flex: none; }
`;
const groupHeading = css`
  margin: 0; padding: 0; color: ${({ theme }) => theme.color.text};
  font-size: var(--gh-font-reading); line-height: var(--gh-leading-heading);
  font-weight: ${({ theme }) => theme.typography.weight.heavy};
`;
const choiceSurface = css`
  ${controlHeight}
  min-inline-size: 0;
  padding: var(--gh-spacing-2) var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.surface};
  border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
  cursor: pointer;
  input {
    inline-size: var(--gh-size-4_5); block-size: var(--gh-size-4_5); min-block-size: 0;
    flex: none; margin: 0; accent-color: ${({ theme }) => theme.color.link}; cursor: inherit;
  }
  &:has(input:checked) {
    background: ${({ theme }) => theme.color.brandSoft};
    border-color: ${({ theme }) => theme.color.link};
    box-shadow: inset 0 0 0 ${({ theme }) => theme.border.thin} ${({ theme }) => theme.color.link};
  }
  &:has(input:focus-visible) {
    outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus};
    outline-offset: ${({ theme }) => theme.border.focusOffset};
  }
  &:has(input:disabled) { opacity: var(--gh-opacity-55); cursor: not-allowed; }
  ${media.hover} { &:has(input:not(:disabled)):hover { border-color: ${({ theme }) => theme.color.link}; } }
`;

export const PayLayout = styled.div`
  display: grid; gap: var(--gh-spacing-4); min-inline-size: 0;
  p { margin: 0; }
`;
export const EarnedDaysRedemption = styled.div`
  display: grid; gap: var(--gh-spacing-4); min-inline-size: 0;
  > p { margin: 0; color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-reading); line-height: var(--gh-leading-reading); }
`;
export const PayNote = styled.p`
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary); line-height: var(--gh-leading-reading);
  overflow-wrap: anywhere;
`;
export const PayPackage = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
  gap: 0 var(--gh-spacing-2); min-inline-size: 0; padding: var(--gh-spacing-2) var(--gh-spacing-3);
  border-inline-start: var(--gh-size-0_75) solid ${({ theme }) => theme.color.link};
  border-radius: ${({ theme }) => theme.radius.control};
  background: ${({ theme }) => theme.color.section};
  > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--gh-spacing-2); min-inline-size: 0; }
  [data-pay-package-part="name"] { overflow-wrap: anywhere; }
  [data-pay-package-part="duration"] { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); }
  [data-pay-package-part="amount"] { grid-column: 1; font-variant-numeric: tabular-nums; }
  [data-pay-package-part="amount"] > span { font-size: var(--gh-font-secondary); }
  ${media.desktop} { [data-pay-package-part="amount"] > span { font-size: inherit; } }
  && > button {
    grid-column: 2; grid-row: 1 / span 2; padding-inline: 0;
    font-size: var(--gh-font-secondary); text-decoration: underline; text-underline-offset: var(--gh-size-0_5);
  }
`;
export const PayTextAction = styled(Button)`
  && { background: transparent; padding-inline: var(--gh-spacing-2); font-size: var(--gh-font-emphasis); }
  ${iconSize}
`;
export const PayTransferSlot = styled.div`
  min-inline-size: 0;
`;
export const PayMethods = styled.section`
  display: grid; gap: var(--gh-spacing-4); min-inline-size: 0;
  max-inline-size: ${({ theme }) => theme.layout.formMaxWidth};
  > div { min-inline-size: 0; }
`;
export const PayDirectForm = styled.form`
  display: grid; gap: var(--gh-spacing-4); min-inline-size: 0;
  max-inline-size: ${({ theme }) => theme.layout.formMaxWidth};
`;
export const PayPrimary = styled(Button)`
  && { border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.link}; }
  &&:disabled { border-color: ${({ theme }) => theme.color.border}; }
`;
export const PayProviders = styled.fieldset`
  min-inline-size: 0; border: 0; margin: 0; padding: 0;
  legend { ${groupHeading} margin-block-end: var(--gh-spacing-2_5); }
  > p { margin-block-start: var(--gh-spacing-2); }
`;
export const PayChoiceList = styled.div<{ $twoColumns?: boolean }>`
  display: grid; gap: var(--gh-spacing-2);
  grid-template-columns: ${({ $twoColumns }) => $twoColumns ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)"};
  ${media.desktop} { grid-template-columns: repeat(2, minmax(0, 1fr)); }
`;
export const PayMethod = styled.label`
  ${choiceSurface}
  display: flex; align-items: center; gap: var(--gh-spacing-2);
  padding-block: var(--gh-spacing-1);
  font-size: var(--gh-font-emphasis); line-height: var(--gh-leading-reading);
  > span { display: grid; min-inline-size: 0; }
  small { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); font-variant-numeric: tabular-nums; }
`;
export const PayProvider = styled.label`
  ${choiceSurface}
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: var(--gh-spacing-2); align-items: center;
  padding-block: var(--gh-spacing-1);
  > input { grid-column: 3; grid-row: 1; }
  > span { grid-column: 1; grid-row: 1; }
  > strong { grid-column: 2; grid-row: 1; min-inline-size: 0; font-size: var(--gh-font-emphasis); line-height: var(--gh-leading-reading); overflow-wrap: anywhere; }
  > small { grid-column: 1 / -1; font-size: var(--gh-font-secondary); line-height: var(--gh-leading-heading); color: ${({ theme }) => theme.color.mutedText}; overflow-wrap: anywhere; }
  [data-pay-provider-full] { display: none; }
  ${media.desktop} {
    [data-pay-provider-short] { display: none; }
    [data-pay-provider-full] { display: inline; }
  }
`;
export const PayProviderMark = styled.span`
  display: flex; align-items: center; min-inline-size: 0;
  [data-payment-logo] { inline-size: var(--gh-size-7_5); block-size: var(--gh-size-6); }
`;
export const PayWallet = styled.label`
  ${choiceSurface}
  ${iconSize}
  display: flex; align-items: center; gap: var(--gh-spacing-3);
  padding: var(--gh-spacing-3);
  > svg { color: ${({ theme }) => theme.color.link}; }
  > span { display: grid; gap: var(--gh-spacing-0_5); flex: 1; min-inline-size: 0; }
  strong { font-size: var(--gh-font-emphasis); line-height: var(--gh-leading-reading); }
  small { font-size: var(--gh-font-secondary); color: ${({ theme }) => theme.color.mutedText}; line-height: var(--gh-leading-reading); }
  + p { margin-block-start: var(--gh-spacing-2); }
`;
export const PayRewards = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--gh-spacing-1) var(--gh-spacing-2);
  padding-block-start: var(--gh-spacing-2); border-block-start: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  > p { flex: 1; }
  > button { padding-inline: 0; font-size: var(--gh-font-secondary); }
`;
export const PayTransfer = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  ${iconSize}
`;
export const PayTransferCard = styled.div`
  display: grid; gap: var(--gh-spacing-1); min-inline-size: 0; padding: var(--gh-spacing-3) var(--gh-spacing-4);
  background: ${({ theme }) => theme.color.section};
  border-block-start: var(--gh-size-0_75) solid ${({ theme }) => theme.color.link};
`;
export const PayTransferHeading = styled(PayNote)`
  display: flex; align-items: center; gap: var(--gh-spacing-2);
`;
export const PayAmount = styled.p`
  && { margin-block-start: var(--gh-spacing-1); }
  font-size: var(--gh-font-displaySmall); line-height: var(--gh-leading-heading);
  font-weight: ${({ theme }) => theme.typography.weight.heavy}; font-variant-numeric: tabular-nums;
  letter-spacing: var(--gh-tracking-tight); overflow-wrap: anywhere;
  + p { margin-block-start: var(--gh-spacing-2); }
`;
export const PayRecipient = styled.div`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0; padding: var(--gh-spacing-3) var(--gh-spacing-4);
  background: ${({ theme }) => theme.color.section};
`;
export const PayRecipientDetails = styled.dl`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gh-spacing-3); margin: 0;
  dt { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); }
  dd { margin: 0; overflow-wrap: anywhere; font-weight: ${({ theme }) => theme.typography.weight.bold}; }
  [data-pay-recipient] { font-variant-numeric: tabular-nums; }
`;
