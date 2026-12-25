"use client";

import styled, { css } from "styled-components";
import { alignedLedgerStyles, desktopMatchBaseStyles } from "@/components/match/desktop-match-styles";
import { singleLineCardText } from "@/components/match/fitted-card-text";
import { media } from "@/styles/theme";
import { slipDisclosureIndicator, slipHeaderActionMetrics } from "../slip-disclosure-styles";

export const slipLedgerStyles = css`
  ${alignedLedgerStyles}
  --review-status-width: var(--gh-size-26);
  --slip-market-width: var(--gh-size-56);
  [data-desktop-row] {
    --desktop-columns: var(--review-date-width) var(--gh-size-17_8) var(--review-country-width) var(--review-league-width) minmax(0, 1fr) var(--slip-market-width) var(--gh-size-21) var(--review-status-width);
  }
  /* The slip ledger pairs probability with the pick, leaving two tracks for a locked leg. */
  [data-row-unlock] { grid-column: span 2; }
  [data-centre] [data-clock] { inset-block-start: calc(-1 * var(--gh-spacing-2_25)); }
  [data-centre]:has([data-clock]) [data-score] { transform: translateY(var(--gh-spacing-0_75)); }
  [data-row-status] { justify-content: flex-end; padding-inline-start: 0; }
  [data-slip-match-number] { inline-size: var(--gh-size-4); text-align: center; color: ${({ theme }) => theme.color.accent.blue.text}; }
  [data-desktop-row][data-numbered-date] { --review-date-width: var(--gh-size-29); }
  @media (max-width: ${({ theme }) => theme.viewport[79.99]}) {
    --review-country-width: var(--gh-size-18);
    --review-league-width: var(--gh-size-21);
    --review-centre-width: var(--gh-size-12);
    --slip-market-width: clamp(var(--gh-size-36), 14vw, var(--gh-size-56));
    [data-desktop-row] [data-row-market]:has([data-row-market-label]) {
      display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gh-spacing-0_5);
    }
  }
  ${media.desktop} {
    &:has([data-toggle-chevron]) {
      --slip-header-end: calc(var(--slip-header-action-size) + var(--gh-spacing-1_5));
      [data-desktop-row] { padding-inline-end: var(--slip-header-end); }
      [data-slip-selections] [data-desktop-row] { padding-inline-end: calc(var(--slip-header-end) - var(--gh-spacing-1_5)); }
    }
    &&& [data-toggle-chevron] {
      ${slipDisclosureIndicator}
      --slip-chevron-size: var(--gh-size-1_75);
      inline-size: var(--slip-header-action-size); block-size: var(--slip-header-action-size);
      inset-inline-end: calc((var(--slip-header-end) - var(--slip-header-action-size)) / 2);
      inset-block-start: var(--slip-header-action-inset); transform: none;
    }
    &&& [data-slip-disclosure][open] > [data-slip-summary] [data-toggle-chevron] { --slip-chevron-rotation: 45deg; }
  }
`;

/** Shared desktop browse header. The final column stays anchored for both sources. */
export const BrowseHeader = styled.header`
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(max-content, 1fr);
  align-items: center; gap: var(--gh-spacing-2); padding: var(--gh-spacing-1_25) var(--gh-spacing-2);
  background: var(--slip-edge); color: ${({ theme }) => theme.color.text};
  [data-browse-profile] { min-inline-size: 0; overflow-wrap: anywhere; }
  h3 { margin: 0; font-size: var(--gh-font-reading); }
  [data-browse-date] { display: flex; align-items: center; gap: var(--gh-spacing-0_75); margin-block-start: var(--gh-spacing-0_75); }
  [data-browse-date] > svg { flex: none; inline-size: var(--gh-font-body); block-size: var(--gh-font-body); color: ${({ theme }) => theme.color.mutedText}; }
  [data-browse-date] [data-slip-publication-date] { white-space: normal; }
  [data-browse-facts] { display: grid; justify-items: start; gap: var(--gh-spacing-1); min-inline-size: 0; }
  [data-browse-metrics] {
    display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1) var(--gh-spacing-2_5);
    color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-body);
    font-variant-numeric: tabular-nums;
    strong { font-size: var(--gh-font-reading); color: ${({ theme }) => theme.color.accent.blue.text}; }
  }
  [data-browse-actions], && [data-slip-card-actions] {
    display: flex; align-items: center; justify-content: end; gap: var(--gh-spacing-1_5);
    > div { padding: 0; }
    > div:has([data-slip-login]) { flex: 1; }
  }
  && [data-slip-card-actions] { flex: none; white-space: nowrap; }
  && [data-slip-card-actions] > button, && [data-share-slip] {
    min-inline-size: var(--form-control-height); min-block-size: var(--form-control-height);
    padding-inline: var(--gh-spacing-2_25); color: ${({ theme }) => theme.color.accent.blue.text};
    background: ${({ theme }) => theme.color.accent.blue.soft};
  }
  && [aria-expanded][aria-controls]:not([data-share-slip]) {
    background: ${({ theme }) => theme.color.rowHover};
    svg { inline-size: var(--gh-size-5); block-size: var(--gh-size-5); }
  }
  @media (max-width: ${({ theme }) => theme.viewport[79.99]}) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) var(--gh-size-80);
    [data-browse-metrics] { gap: var(--gh-spacing-1_5); font-size: var(--gh-font-secondary); }
    [data-browse-actions] { max-inline-size: var(--gh-size-80); }
  }
`;

/** Shared desktop geometry for production slips and the design review. */
export const DesktopSlipBase = styled.div`
  ${slipHeaderActionMetrics}
  --slip-header-separator-offset: calc(-1 * var(--gh-size-1_75));
  --slip-header-gap: var(--gh-spacing-3_5);
  --slip-header-end: var(--gh-size-2_5);
  min-inline-size: 0; position: relative;

  &&& [data-slip-summary] {
    grid-template-columns: minmax(0, 1fr) auto auto auto var(--review-status-width, var(--gh-size-28));
    grid-template-areas: "identity odds count average status"; grid-template-rows: auto;
    min-block-size: var(--form-control-height); block-size: auto;
    column-gap: var(--slip-header-gap); row-gap: 0; padding: 0 var(--slip-header-end) 0 var(--gh-spacing-3);
    white-space: nowrap; font-size: var(--gh-font-secondary); line-height: var(--gh-leading-heading);
    background: ${({ theme }) => theme.phoneCardFrame.header};
  }
  &&& [data-summary-identity] { flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-0_75) var(--gh-spacing-2_25); padding-inline-start: var(--gh-spacing-0_5); white-space: nowrap; font-size: var(--gh-font-emphasis); }
  &&& [data-slip-publication-date] {
    border-inline-start: 0; padding-inline-start: var(--gh-spacing-2);
  }
  &&& [data-rank] { font-size: var(--gh-font-secondary); }
  &&& [data-summary-fact] { flex-wrap: nowrap; flex-direction: row; align-items: baseline; gap: var(--gh-spacing-1_5); }
  &&& [data-summary-fact] strong { font-size: var(--gh-font-emphasis); }
  &&& [data-summary-odds] { justify-self: start; min-inline-size: 0; max-inline-size: var(--gh-size-56); }
  &&& [data-summary-odds] strong { min-inline-size: 0; flex-shrink: 1; overflow: hidden; text-overflow: ellipsis; }
  &&& [data-summary-count], &&& [data-summary-average] { justify-self: end; }
  &&& [data-summary-average] [data-fact-label] { max-inline-size: none; }
  /* Match the final match-row track, including its border and inner padding. */
  &&& [data-summary-status] {
    grid-area: status; justify-self: stretch; display: flex; align-items: center; justify-content: flex-end;
    inline-size: 100%; box-sizing: border-box;
    border-inline-start: 0;
  }
  &&& [data-summary-action-space] { grid-area: action; inline-size: var(--gh-size-18); block-size: var(--form-control-height); }
  &&& [data-toggle-chevron] { inset-inline-end: var(--gh-spacing-1); }
  &&&[data-shareable] [data-slip-summary] {
    grid-template-columns: minmax(0, 1fr) auto auto auto var(--gh-size-18) var(--review-status-width, var(--gh-size-28));
    grid-template-areas: "identity odds count average action status";
  }
  &&&[data-shareable] header[data-slip-summary] {
    grid-template-columns: minmax(0, 1fr) auto auto auto minmax(0, max-content) var(--review-status-width, var(--gh-size-28));
    [data-slip-header-action] { grid-area: action; min-inline-size: 0; }
  }
  > [data-slip-header-action] {
    position: absolute;
    inset-inline-end: calc(var(--slip-header-end) + var(--review-status-width, var(--gh-size-28)) + var(--slip-header-gap) + ${({ theme }) => theme.spacing[2]});
    inset-block-start: calc(var(--slip-header-action-inset) + ${({ theme }) => theme.spacing[2]});
    block-size: var(--slip-header-action-size); display: flex; align-items: center; gap: var(--gh-spacing-1);
    z-index: var(--gh-layer-raised);
  }

  ${desktopMatchBaseStyles}
  [data-row-market] > [data-row-market-label] { ${singleLineCardText} }
  [data-row-market] > [data-pick-label] { flex: 0 1 auto; min-inline-size: 0; }
  [data-numbered-date] [data-row-date] { display: flex; align-items: center; gap: var(--gh-spacing-1_25); }
  @media (max-width: ${({ theme }) => theme.viewport[79.99]}) {
    --slip-header-separator-offset: calc(-1 * var(--gh-size-1_25));
    --slip-header-gap: var(--gh-spacing-2_25);
    &&& [data-slip-summary] { padding-inline-start: var(--gh-spacing-2); }
  }
`;

/** Blue Signal is shared by Best Slips, the builder and saved desktop slips. */
export const DesktopSlipLayout = styled(DesktopSlipBase)`
  ${slipLedgerStyles}
  ${media.desktop} {
    /* Draw on the outer frame so the rail spans matches without affecting their layout. */
    &::before {
      content: "";
      position: absolute;
      inset: 0;
      z-index: var(--gh-layer-content);
      border-inline-start: 0;
      border-radius: ${({ theme }) => theme.frame.desktopCardRadius};
      pointer-events: none;
    }
    [data-compact-slip] {
      --slip-edge: ${({ theme }) => theme.phoneCardFrame.header};
      border-radius: ${({ theme }) => theme.frame.desktopCardRadius};
    }
    [data-slip-content] {
      border-end-start-radius: var(--slip-inner-radius);
      border-end-end-radius: var(--slip-inner-radius);
    }
    &&& [data-slip-disclosure]:not([open]) > [data-slip-summary],
    &&& [data-compact-slip] > header[data-slip-summary] {
      min-block-size: var(--form-control-height);
      color: ${({ theme }) => theme.color.text};
      background: var(--slip-edge);
      [data-summary-identity] > span:first-child { font-size: var(--gh-font-reading); font-weight: var(--gh-weight-bold); }
      [data-summary-odds] strong, [data-summary-average] strong {
        color: ${({ theme }) => theme.color.accent.blue.text}; font-size: var(--gh-font-reading); font-weight: var(--gh-weight-bold);
      }
      [data-fact-label], [data-summary-count] { font-size: var(--gh-font-body); font-weight: var(--gh-weight-medium); }
      [data-slip-publication-date], [data-rank] { font-size: var(--gh-font-secondary); font-weight: var(--gh-weight-medium); line-height: var(--gh-leading-caption); }
      [data-rank] { color: ${({ theme }) => theme.color.accent.blue.text}; }
      [data-slip-status] { font-size: var(--gh-font-body); font-weight: var(--gh-weight-semibold); }
      &:focus-visible { outline-color: ${({ theme }) => theme.color.accent.blue.text}; }
    }
    &:not(:has([data-slip-disclosure][open])) {
      [data-share-slip] {
        color: ${({ theme }) => theme.color.accent.blue.text}; background: ${({ theme }) => theme.color.surface};
        font-size: var(--gh-font-body); font-weight: var(--gh-weight-semibold);
        &:focus-visible { outline-color: ${({ theme }) => theme.color.accent.blue.text}; }
      }
    }
  }
`;
