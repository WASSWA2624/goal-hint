"use client";

import { useId, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import styled, { css } from "styled-components";
import { marketFilterCategoryLabel, searchMarketFilters, type MarketFilterMatches } from "@/domain/market-filter-search";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { createMessages, type Messages } from "@/i18n/messages";
import { CriteriaDialog, CriteriaDialogButton, CriteriaDialogTitle } from "./criteria-dialog";
import { dialogSurface } from "./dialog-surfaces";
import { FilterDialogTrigger } from "./filter-dialog-trigger";
import { focusRing } from "./filter-chrome";
import { ChartIcon, CheckIcon, ResetIcon } from "./icons";
import { SearchBar } from "./search-bar";

export { marketFilterCategories, marketFilterCategoryLabel } from "@/domain/market-filter-search";

const MarketRow = styled.div`
  display: grid; gap: var(--gh-spacing-1_5); min-inline-size: 0;
  > button { inline-size: 100%; }
  > span { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); overflow-wrap: anywhere; }
  [data-enhanced="false"] & { display: none; }
`;

const SearchHeader = styled.div<{ $pinned: boolean }>`
  ${({ $pinned }) => $pinned ? css`
    flex: none;
    padding-inline: var(--gh-spacing-3);
    padding-block-start: var(--gh-spacing-3);
  ` : css`
    position: sticky; inset-block-start: 0; z-index: var(--gh-layer-raised);
  `}
  display: grid; gap: var(--gh-spacing-2);
  padding-block-end: var(--gh-spacing-2_5);
  ${dialogSurface}
  [data-enhanced="false"] & { display: none; }
`;
const SelectionFooter = styled.div`
  flex: 1 1 100%;
  min-inline-size: 0;
`;

export function MarketFilterControl({ dialogId, summary, children, ...props }:
  Omit<ComponentProps<typeof FilterDialogTrigger>, "icon"> & { summary: ReactNode }) {
  const summaryId = `${dialogId}-summary`;
  return <MarketRow data-market-section>
    <FilterDialogTrigger {...props} dialogId={dialogId} icon={<ChartIcon />} aria-describedby={summaryId} data-market-trigger>
      {children}
    </FilterDialogTrigger>
    <span id={summaryId}>{summary}</span>
  </MarketRow>;
}

export const MarketFilterChoice = styled.label`
  display: flex; align-items: center; gap: var(--gh-spacing-1_5);
  min-inline-size: 0; min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.text}; font-size: var(--gh-font-body); cursor: pointer;
  &[hidden] { display: none; }
  &:has(> input:disabled), fieldset:disabled & {
    color: ${({ theme }) => theme.color.disabledText}; cursor: default;
  }
  > input {
    flex: none; inline-size: var(--gh-size-4); block-size: var(--gh-size-4); margin: 0;
    accent-color: ${({ theme }) => theme.color.brand}; ${focusRing}
  }
`;

const MarketFields = styled.fieldset`
  min-inline-size: 0; margin: 0; padding: 0; border: 0;
  &[hidden] { display: none; }
`;
const Category = styled(MarketFields)`
  padding-block: var(--gh-spacing-1) var(--gh-spacing-1_5);
  & + & { border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
`;
const CategoryHeading = styled.h3`
  display: flex; align-items: center; min-block-size: var(--form-control-height); margin: 0;
  font-size: var(--gh-font-body); font-weight: ${({ theme }) => theme.typography.weight.bold};
`;
const CategoryChoices = styled(MarketFields)`
  label { font-size: var(--gh-font-secondary); }
`;
export const MarketFilterChoices = styled.div`
  display: grid; column-gap: var(--gh-spacing-2);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--gh-size-24)), 1fr));
  &[hidden] { display: none; }
`;
export const MarketFilterGoalRow = styled(MarketFilterChoices)`
  grid-template-columns: repeat(2, minmax(0, 1fr));
`;
export const MarketFilterTeamGroups = styled.div`
  display: grid; gap: var(--gh-spacing-2);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--gh-size-44)), 1fr));
`;
const TeamHeading = styled.h4`
  display: flex; align-items: baseline; justify-content: space-between; gap: var(--gh-spacing-2);
  margin: 0; color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  > span { font-weight: ${({ theme }) => theme.typography.weight.body}; }
`;

type MarketModeChoice = Readonly<{
  checked: boolean | "mixed";
}> & ({ disabled?: boolean; onChange(checked: boolean): void } | { disabled: true; onChange?: undefined });

const MarketModes = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--gh-spacing-3);
  > label { font-size: var(--gh-font-secondary); }
`;

export function marketAllCheck<Value>(choices: readonly Value[], selected: ReadonlySet<Value>): boolean | "mixed" {
  const count = choices.filter(choice => selected.has(choice)).length;
  if (count === 0) return false;
  return count === choices.length ? true : "mixed";
}

export function MarketFilterModes({ messages, label, all, automatic }: Readonly<{
  messages: Messages; label: string; all?: MarketModeChoice | undefined; automatic?: MarketModeChoice | undefined;
}>) {
  return <MarketModes data-market-modes>
    {all && <MarketFilterChoice>
      <input type="checkbox" data-market-all checked={all.checked === true} disabled={all.disabled}
        ref={input => { if (input) input.indeterminate = all.checked === "mixed"; }}
        aria-label={messages.text("feed.filters.allMarketPicks", { market: label })}
        onChange={event => all.onChange?.(event.currentTarget.checked)} />
      {messages.text("feed.filters.allPicks")}
    </MarketFilterChoice>}
    {automatic && <MarketFilterChoice>
      <input type="checkbox" data-market-automatic checked={automatic.checked === true} disabled={automatic.disabled}
        ref={input => { if (input) input.indeterminate = automatic.checked === "mixed"; }}
        aria-label={messages.text("slips.marketAutomaticLabel", { market: label })}
        onChange={event => automatic.onChange?.(event.currentTarget.checked)} />
      {messages.text("slips.automatic")}
    </MarketFilterChoice>}
  </MarketModes>;
}

export function MarketFilterCategory({ messages, family, enabled, all, automatic, choicesDisabled, hidden, children, ...props }: Readonly<{
  messages: Messages; family: SlipMarketFamily; enabled?: Omit<ComponentProps<"input">, "type"> | undefined;
  all?: MarketModeChoice | undefined; automatic?: MarketModeChoice | undefined;
  choicesDisabled?: boolean | undefined; hidden?: boolean | undefined; children: ReactNode;
  "aria-invalid"?: boolean | undefined; "aria-describedby"?: string | undefined;
}>) {
  const headingId = useId(), label = marketFilterCategoryLabel(messages, family);
  return <Category data-market-family={family} hidden={hidden} aria-labelledby={headingId} {...props}>
    <CategoryHeading id={headingId}>
      {enabled ? <MarketFilterChoice><input {...enabled} type="checkbox" />{label}</MarketFilterChoice> : label}
    </CategoryHeading>
    {(all || automatic) && <MarketFilterModes messages={messages} label={label} all={all} automatic={automatic} />}
    <CategoryChoices disabled={choicesDisabled}>{children}</CategoryChoices>
  </Category>;
}

export function MarketFilterTeam({ label, status, hidden, heading = "h4", children }: Readonly<{
  label: string; status?: ReactNode; hidden?: boolean | undefined; heading?: "h4" | "h5"; children: ReactNode;
}>) {
  const headingId = useId();
  return <MarketFields hidden={hidden} aria-labelledby={headingId}>
    <TeamHeading as={heading}><strong id={headingId}>{label}</strong>{status && <span>{status}</span>}</TeamHeading>
    {children}
  </MarketFields>;
}

type MarketSelectionBody = Readonly<{
  summary?: ReactNode; fallback: ReactNode; resultsBusy?: boolean; results(query: string): ReactNode;
}>;
type MarketFilterBody = { children: (matches: MarketFilterMatches | null, query?: string) => ReactNode; selection?: never } |
  { children?: never; selection: MarketSelectionBody };

export function MarketFilterDialog({ id, locale, open, children, selection, summary, onApply, onCancel, onReset, applyDisabled = false, ...props }: {
  locale: string; id: string; open: boolean; group?: string;
  onApply: () => void; onCancel: () => void; onReset?: () => void; applyDisabled?: boolean; summary?: ReactNode;
} & MarketFilterBody) {
  const messages = useMemo(() => createMessages(locale), [locale]);
  const title = messages.text("feed.filters.markets");
  const resultsId = `${id}-results`;
  const [search, setSearch] = useState({ open, query: "" });
  if (search.open !== open) setSearch({ open, query: "" });
  const query = search.open === open ? search.query : "";
  const footerSummary = summary ?? selection?.summary;
  const searchesBuilderMarkets = open && !selection;
  const matches = useMemo(() => searchesBuilderMarkets ? searchMarketFilters(query, messages) : null,
    [searchesBuilderMarkets, query, messages]);
  const searchHeader = open ? <SearchHeader $pinned={!!selection} data-market-search-header>
    <SearchBar label={messages.text("filters.searchMarkets")} aria-controls={resultsId} value={query} autoComplete="off"
      onChange={event => setSearch({ open, query: event.currentTarget.value })}
      onSearch={() => document.getElementById(resultsId)?.focus({ preventScroll: true })} />
  </SearchHeader> : null;

  return <CriteriaDialog {...props} id={id} locale={locale} windowControls open={open} onCancel={onCancel} onApply={onApply} applyDisabled={applyDisabled}
    closeLabel={messages.text("feed.filters.closeSection", { section: title })}
    title={<CriteriaDialogTitle><ChartIcon />{title}</CriteriaDialogTitle>}
    beforeBody={selection ? searchHeader : undefined}
    footer={<>
      {footerSummary && <SelectionFooter>{footerSummary}</SelectionFooter>}
      {onReset && <CriteriaDialogButton type="button" variant="secondary" data-dialog-reset onClick={onReset}>
        <ResetIcon />{messages.text("feed.filters.reset")}
      </CriteriaDialogButton>}
      <CriteriaDialogButton type="button" variant="quiet" onClick={onCancel}>{messages.text("feed.filters.cancel")}</CriteriaDialogButton>
      <CriteriaDialogButton type="button" onClick={onApply} disabled={applyDisabled}><CheckIcon />{messages.text("filters.apply")}</CriteriaDialogButton>
    </>}>
    {!selection && searchHeader}
    <div id={resultsId} tabIndex={-1} aria-busy={selection?.resultsBusy}>
      {selection ? open ? selection.results(query) : selection.fallback : children(matches, open ? query : undefined)}
    </div>
  </CriteriaDialog>;
}
