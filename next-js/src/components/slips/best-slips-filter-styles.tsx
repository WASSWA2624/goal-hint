"use client";

import styled, { css } from "styled-components";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { controlFeedback, filterButtonColors, filterPanelColors, focusRing, pageFilterPanel } from "@/components/ui/filter-chrome";
import { desktopContentPadding } from "@/components/ui/layout";
import { media } from "@/styles/theme";

const compactControl = css`
  box-sizing: border-box; min-inline-size: 0; max-inline-size: 100%;
  ${controlBodyHeight}
  padding: var(--gh-spacing-1) var(--gh-spacing-2_25);
  color: ${({ theme }) => theme.color.text}; border: 0;
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit; font-size: var(--gh-font-secondary); line-height: var(--gh-leading-label);
  ${controlFeedback}
  ${focusRing}
`;

export const FiltersPanel = styled.section`
  ${filterPanelColors}
  ${pageFilterPanel}
  display: grid; gap: var(--gh-spacing-1_25); min-inline-size: 0;
  padding: 0; border: 0; border-radius: ${({ theme }) => theme.radius.none};
  color: ${({ theme }) => theme.color.text}; background: ${({ theme }) => theme.color.page};
  ${media.desktop} {
    gap: var(--gh-spacing-3); padding-block: var(--gh-spacing-1);
    background: ${({ theme }) => theme.color.page};
    [data-performance-summary] { background: transparent; }
  }
  ${media.belowDesktop} {
    &&& { padding-block-end: 0; }
    &:has(+ div > [data-slip-list]) { margin-block-end: calc(-1 * var(--gh-spacing-1)); }
  }
  ${desktopContentPadding()}
`;

export const FilterButton = styled.button`
  ${compactControl}
  ${filterButtonColors}
  font-weight: ${({ theme }) => theme.typography.weight.medium}; cursor: pointer;
  ${media.hover} { &:hover:not(:disabled) { background: ${({ theme }) => theme.color.rowHover}; } }
  &:disabled { cursor: wait; }
`;

export const OddsBandButtons = styled.div`
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--gh-spacing-1);
  > button[aria-pressed="true"] {
    color: ${({ theme }) => theme.color.onAction};
    background: ${({ theme }) => theme.gradient.action};
    ${media.hover} {
      &:hover:not(:disabled) { background: ${({ theme }) => theme.gradient.actionHover}; }
    }
  }
  > button { font-variant-numeric: tabular-nums; }
`;

/** Desktop browsing details and the mobile today summary share the same outer card rails. */
export const AppliedSummary = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline;
  gap: var(--gh-spacing-1) var(--gh-spacing-3); min-inline-size: 0;
  padding-block: var(--gh-spacing-2) 0; padding-inline: 0;
  color: ${({ theme }) => theme.color.mutedText}; background: transparent;
  border-radius: ${({ theme }) => theme.radius.none};
  font-size: var(--gh-font-caption); line-height: var(--gh-leading-compact);
  [data-applied-result] { color: ${({ theme }) => theme.color.text}; }
  [data-best-slips-summary] {
    display: flex; align-items: baseline; gap: var(--gh-spacing-2);
    grid-column: -2 / -1; grid-row: 1; text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums;
  }
  ${media.belowDesktop} {
    grid-template-columns: minmax(0, 1fr);
    [data-best-slips-summary] { display: none; }
  }
  ${media.desktop} {
    padding: 0; background: transparent; font-size: var(--gh-font-secondary);
  }
`;

export const AppliedSelection = styled.div`
  display: flex; flex-wrap: wrap; justify-content: flex-start; align-items: baseline;
  gap: var(--gh-spacing-0_5) var(--gh-spacing-1_5); min-inline-size: 0; text-align: start;
  > span { min-inline-size: 0; overflow-wrap: anywhere; }
  [data-browse-scope="mobile"] { display: none; }
  ${media.desktop} {
    flex-wrap: nowrap;
    > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
  ${media.belowDesktop} {
    [data-browse-scope="mobile"] { display: inline; }
    [data-browse-scope="desktop"] { display: none; }
    [data-applied-odds-range] { margin-inline-start: auto; text-align: end; white-space: nowrap; }
  }
`;
