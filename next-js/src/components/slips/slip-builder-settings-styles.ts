"use client";

import styled, { css } from "styled-components";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { Button, ButtonLink } from "@/components/ui/controls";
import { FilterDialogTrigger } from "@/components/ui/filter-dialog-trigger";
import { media } from "@/styles/theme";

export const SettingsLayout = styled.div`
  display: grid;
  gap: var(--gh-spacing-3_5);
  min-inline-size: 0;

  ${media.desktop} {
    grid-template-columns: minmax(0, 1fr) clamp(var(--gh-size-36), 16%, var(--gh-size-60));
    column-gap: var(--gh-spacing-4);
  }
`;

export const CriteriaSummary = styled.dl`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gh-spacing-1);
  min-inline-size: 0;
  margin: 0;

  > div {
    position: relative;
    min-block-size: var(--form-control-height);
    border: var(--gh-stroke-thin) solid ${({ theme }) => `color-mix(in srgb, ${theme.color.controlBorder} 40%, ${theme.color.border})`};
    border-radius: ${({ theme }) => theme.radius.control};
    display: grid;
    align-content: center;
    gap: var(--gh-spacing-0_25);
    min-inline-size: 0;
    padding: var(--gh-spacing-1) var(--gh-spacing-2);
    background: ${({ theme }) => theme.color.section};
  }
  dt {
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-secondary);
    line-height: var(--gh-leading-caption);
  }
  dt button {
    min-block-size: 0; background: transparent; padding: 0; border: 0; font: inherit; color: inherit; text-align: start;
    cursor: pointer;
    &::after { content: ""; position: absolute; inset: 0; border-radius: ${({ theme }) => theme.radius.control}; }
    &:focus-visible { outline: 0; }
    &:focus-visible::after { outline: var(--gh-stroke-focus) solid ${({ theme }) => theme.color.focus}; }
    &:disabled { cursor: default; }
  }
  ${media.hover} { > div:has(button:enabled:hover) { background: ${({ theme }) => theme.color.fieldHover}; } }
  > div:has(button:enabled:active) { background: ${({ theme }) => theme.color.rowHover}; }
  dd {
    margin: 0;
    color: ${({ theme }) => theme.color.text};
    font-size: var(--gh-font-emphasis);
    font-weight: var(--gh-weight-medium);
    font-variant-numeric: tabular-nums;
    line-height: var(--gh-leading-snug);
    overflow-wrap: anywhere;
  }
  [data-settings-field="kickoff"], [data-settings-field="markets"], [data-settings-field="joint"] {
    grid-column: 1 / -1;
    grid-template-columns: fit-content(34%) minmax(0, 1fr);
    align-items: baseline;
    column-gap: var(--gh-spacing-2);
  }
  [data-settings-field="kickoff"] dd, [data-settings-field="markets"] dd {
    font-size: var(--gh-font-secondary);
  }

  ${media.desktop} {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    [data-settings-field="kickoff"] { grid-column: span 3; }
    [data-settings-field="markets"] { grid-column: span 3; }
  }
`;

export const BuilderOptions = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gh-spacing-1_5);
  align-items: center;
  min-inline-size: 0;
  &:has(> [hidden]) { grid-template-columns: minmax(0, 1fr); }
  > [hidden] { display: none; }
  > div { min-inline-size: 0; }

  ${media.desktop} {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: 1fr;
    gap: var(--gh-spacing-2);
    padding-inline-start: var(--gh-spacing-4);
    border-inline-start: ${({ theme }) => theme.phoneCardFrame.ruleWidth} solid ${({ theme }) => theme.color.border};
  }
`;

const builderAction = css`
  ${controlBodyHeight}
  gap: var(--gh-spacing-1_5);
  inline-size: 100%;
  min-inline-size: 0;
  padding: var(--gh-spacing-0_5) var(--gh-spacing-1_5);
  border-radius: ${({ theme }) => theme.radius.control};
  font-size: var(--gh-font-emphasis);
  font-weight: var(--gh-weight-semibold);
  line-height: var(--gh-leading-control);
  > svg { flex: none; font-size: var(--gh-font-title); }

  ${media.desktop} {
    gap: var(--gh-spacing-2);
    > svg { font-size: var(--gh-font-heading); }
  }
`;

export const BuilderFilters = styled(FilterDialogTrigger)`
  && {
    ${builderAction}
    &:enabled {
      background: ${({ theme }) => theme.color.section};
      color: ${({ theme }) => theme.color.mutedText};
      box-shadow: inset 0 0 0 ${({ theme }) => theme.phoneCardFrame.ruleWidth} ${({ theme }) => theme.color.border};
    }
    ${media.hover} { &:enabled:hover { background: ${({ theme }) => theme.color.fieldHover}; } }
    &:enabled:active { background: ${({ theme }) => theme.color.fieldHover}; }
    > b {
      display: inline-grid;
      place-items: center;
      min-inline-size: var(--gh-size-4_5);
      min-block-size: var(--gh-size-4_5);
      padding: 0 var(--gh-spacing-0_75);
      border-radius: ${({ theme }) => theme.radius.pill};
      background: ${({ theme }) => theme.color.surface};
      color: ${({ theme }) => theme.color.mutedText};
      font-size: var(--gh-font-secondary);
      font-weight: var(--gh-weight-medium);
      font-variant-numeric: tabular-nums;
    }
    ${media.desktop} {
      > b { min-inline-size: var(--gh-size-6_5); min-block-size: var(--gh-size-6_5); font-size: var(--gh-font-emphasis); }
    }
  }
`;

const buildAction = css`
  && { ${builderAction} }
`;

export const BuildButton = styled(Button).attrs({ variant: "secondary" as const })`${buildAction}`;
export const BuildLink = styled(ButtonLink).attrs({ variant: "secondary" as const })`${buildAction}`;
