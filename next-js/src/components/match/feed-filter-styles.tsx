"use client";

import styled from "styled-components";
import { controlRow } from "@/components/ui/control-layout";
import { contentGutter } from "@/components/ui/layout";
import { focusRing } from "@/components/ui/filter-chrome";
import { FilterDialogContent, FilterFieldRow } from "@/components/ui/advanced-filter-dialog";
import { darkTheme, lightTheme, media } from "@/styles/theme";
import { themeColorVariables } from "@/styles/theme-css";
import { themePreferenceAttribute } from "@/styles/theme-preference";

/** Date, performance and search controls share the page rails. */
const darkFilterColors = themeColorVariables(darkTheme).join("\n");
const lightFilterColors = themeColorVariables(lightTheme).join("\n");

export const Panel = styled.form`
  display: grid;
  gap: var(--gh-spacing-2);
  min-inline-size: 0;
  padding: var(--gh-spacing-0_5) ${contentGutter};
  color: ${({ theme }) => theme.color.text};
  html[${themePreferenceAttribute}="light"] & { ${lightFilterColors} color-scheme: light; }
  html[${themePreferenceAttribute}="dark"] & { ${darkFilterColors} color-scheme: dark; }
  @media (prefers-color-scheme: dark) {
    html:not([${themePreferenceAttribute}]) & { ${darkFilterColors} color-scheme: dark; }
  }
  /* Keep the inline GET controls available when scripting is disabled. */
  @media (scripting: enabled) {
    & > dialog[data-enhanced="false"] { display: none; }
  }
  ${media.desktop} { padding-block: var(--gh-spacing-1); }
`;

export const DialogContent = styled(FilterDialogContent)`
  fieldset { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
  [data-filter-section] > fieldset > legend {
    font-size: var(--gh-font-reading);
    font-weight: var(--gh-weight-bold);
  }
  && [data-status-sort-fields] [data-floating-control] > select {
    font-size: var(--gh-font-body); padding-inline-end: var(--gh-spacing-4); text-overflow: ellipsis;
  }
  && [data-status-sort-fields] [data-select-trigger] { font-size: var(--gh-font-body); }
  [data-probability-fields] label, [data-odds-fields] label { font-size: var(--gh-font-secondary); }
  && [data-probability-fields] label { max-inline-size: calc(100% - var(--gh-size-3)); }
  input[type="checkbox"] { flex: none; inline-size: var(--gh-size-4); block-size: var(--gh-size-4); margin: 0; accent-color: ${({ theme }) => theme.color.brand}; ${focusRing} }
  [data-options] { max-block-size: var(--gh-size-45); overflow-y: auto; overscroll-behavior: contain; }
  [data-help] { margin-block-start: var(--gh-spacing-1_75); color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); line-height: var(--gh-leading-compact); }
`;

export const DraftDateFields = styled.div`
  display: grid;
  gap: var(--gh-spacing-1_5);
  min-inline-size: 0;
`;

export const StatusGroupingFields = styled(FilterFieldRow)`
  grid-template-columns: minmax(0, 1fr);
  [data-select-options] {
    background: ${({ theme }) => theme.color.section};
    border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.controlBorder};
    > [aria-selected="false"] { background: ${({ theme }) => theme.color.field}; }
    > [aria-selected="false"][data-active="true"] { background: ${({ theme }) => theme.color.fieldHover}; }
  }
  [data-select-trigger]:focus-visible ~ [data-select-options] > [data-active="true"] {
    outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus};
    outline-offset: calc(-1 * var(--gh-stroke-strong));
  }
  ${media.desktop} {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    > :first-child { grid-column: 1 / -1; }
  }
`;

export const LocationFields = styled(FilterFieldRow)`
  ${controlRow}
  && [data-select-popup] { inline-size: calc(2 * var(--anchored-panel-trigger-width, 100%) + var(--gh-spacing-2_5)); }
  && [data-select-trigger] { padding-block: var(--gh-spacing-1); }
  && [data-current] {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: var(--gh-leading-caption);
  }
`;

export const Muted = styled.p`
  margin: 0;
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary);
  line-height: var(--gh-leading-compact);
`;
