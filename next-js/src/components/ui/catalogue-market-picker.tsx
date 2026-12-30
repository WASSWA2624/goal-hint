"use client";

import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import styled from "styled-components";
import { feedMarketGroupForPick, type FeedMarketGroupId, type FeedMarketPick } from "@/domain/feed-market-picks";
import { matchesMarketChooserGroups, matchesMarketChooserGroupLabel, matchesMarketChooserPicks } from "@/domain/feed-market-chooser";
import { searchMarketFilters, searchPublishedMarkets } from "@/domain/market-filter-search";
import { marketDisplayName } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, predictionMarketFilterOptions, type PredictionMarketFilterOption } from "@/domain/prediction-market-filter-options";
import { createMessages, type TextKey } from "@/i18n/messages";
import { TextButton } from "./controls";
import { MutedText } from "./layout";
import { MarketFilterCatalogue } from "./market-filter-catalogue";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, MarketFilterGoalRow, MarketFilterModes,
  MarketFilterTeam, MarketFilterTeamGroups, marketFilterCategories } from "./market-filter-dialog";

export const MarketPickerStatus = styled(MutedText)`padding-block: var(--gh-spacing-2); font-size: var(--gh-font-body);`;
const PriceList = styled.div`
  container-type: inline-size;
  display: grid;
  gap: var(--gh-spacing-2);
  fieldset + fieldset {
    padding-block-start: var(--gh-spacing-2);
    border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  }
  [data-price-head], > fieldset > label {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(calc(6 * var(--gh-measure-1)), auto) calc(5 * var(--gh-measure-1)) calc(7 * var(--gh-measure-1));
    column-gap: var(--gh-spacing-1);
    align-items: center;
    white-space: nowrap;
    font-size: var(--gh-font-secondary);
    font-variant-numeric: tabular-nums;
    text-align: end;
  }
  [data-price-head] {
    color: ${({ theme }) => theme.color.mutedText};
    font-weight: ${({ theme }) => theme.typography.weight.bold};
  }
  [data-price-head] > :first-child { text-align: start; }
  [data-price-name] {
    display: flex; align-items: center; gap: var(--gh-spacing-1);
    min-inline-size: 0; text-align: start; white-space: normal; overflow-wrap: anywhere;
    > span { min-inline-size: 0; }
    img { display: inline-block; inline-size: var(--gh-size-6); block-size: var(--gh-size-4); vertical-align: middle; }
  }
  [data-price-name] > input { flex: none; margin: 0; accent-color: ${({ theme }) => theme.color.brand}; inline-size: var(--gh-size-4); block-size: var(--gh-size-4); }
  [data-short-pick] { display: none; }
  @container (max-width: ${({ theme }) => theme.viewport[27]}) {
    [data-short-pick] { display: inline; }
    [data-long-pick] { display: none; }
  }
`;
const CombinationChoices = styled(MarketFilterChoices)`
  column-gap: var(--gh-spacing-3);
  grid-template-columns: repeat(auto-fit,
    minmax(min(100%, max(var(--gh-size-52), calc((100% - var(--gh-spacing-3)) / 2))), 1fr));
  > ${MarketFilterChoice} { white-space: nowrap; }
`;
const SelectionSummary = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 var(--gh-spacing-2);
  min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  > button { min-block-size: var(--form-control-height); }
`;

const combinationNames: Readonly<Partial<Record<string, TextKey>>> = {
  "goal:full-time:combination:double-chance:total:2.5": "feed.filters.doubleChanceAndTotalGoals",
  "goal:full-time:combination:result:total:2.5": "feed.filters.matchResultAndTotalGoals",
};
type MarketPickerModes = Pick<ComponentProps<typeof MarketFilterModes>, "all" | "automatic">;
type MarketPickerCategory = (typeof marketFilterCategories)[number];
type CategoryToggle = ComponentProps<typeof MarketFilterCategory>["enabled"];

/** Matches and Builder share one exact catalogue, layout and browsing state. Each caller owns its criteria. */
export function CatalogueMarketPicker({ id, locale, open, selectedIds, showCatalogue = true, locked = false, resultsBusy = false,
  status, additionalResults, unavailableNote, fallback, invalid, describedBy, onPick, pickDisabled, groupModes, categoryEnabled, onReset, onApply, onCancel,
  applyDisabled, singleSelection = false, inlineMarkets = false, allowedIds, pickFacts, pickIndicator }: Readonly<{
  id: string; locale: string; open: boolean; selectedIds: readonly FeedMarketPick[];
  showCatalogue?: boolean; locked?: boolean; resultsBusy?: boolean;
  status?: ReactNode; additionalResults?: (query: string) => ReactNode; unavailableNote?: ReactNode; fallback: ReactNode;
  invalid?: boolean | undefined; describedBy?: string | undefined;
  onPick: (id: FeedMarketPick, checked: boolean) => void;
  pickDisabled?: (id: FeedMarketPick) => boolean;
  inlineMarkets?: boolean; pickIndicator?: (id: FeedMarketPick) => ReactNode;
  singleSelection?: boolean; allowedIds?: ReadonlySet<FeedMarketPick>; pickFacts?: (id: FeedMarketPick) => ReactNode;
  groupModes: (group: FeedMarketGroupId) => MarketPickerModes | undefined;
  categoryEnabled?: (family: MarketPickerCategory) => CategoryToggle;
  onReset: () => void; onApply: () => void; onCancel: () => void; applyDisabled?: boolean | undefined;
}>) {
  const messages = useMemo(() => createMessages(locale), [locale]);
  const radioName = `${id}-outcome`;
  const [view, setView] = useState({ open, selectedOnly: false });
  if (view.open !== open) setView({ open, selectedOnly: false });
  const available = useMemo(() => open && showCatalogue ? predictionMarketFilterOptions(messages,
    allowedIds ? matchesMarketChooserPicks.filter(id => allowedIds.has(id)) : matchesMarketChooserPicks) : [],
    [allowedIds, messages, open, showCatalogue]);
  const selected = new Set(selectedIds);
  const selectionCount = selected.size;
  const selectedOnly = view.open === open && view.selectedOnly && selectionCount > 0;

  function results(query: string) {
    const matches = searchPublishedMarkets(available.filter(({ id }) => !selectedOnly || selected.has(id)), query);
    if (singleSelection) {
      const groups = matchesMarketChooserGroups.flatMap(group => {
        const choices = matches.filter(option => feedMarketGroupForPick(option) === group);
        if (!choices.length) return [];
        choices.sort((left, right) => (left.line ?? 0) - (right.line ?? 0) || left.selectionOrder - right.selectionOrder);
        return [<MarketFilterTeam key={group} label={matchesMarketChooserGroupLabel(messages, group)}>
          <div data-price-head aria-hidden="true"><span>Pick</span><span>{messages.text("details.odds")}</span>
            <abbr title={messages.text("details.probability")}>Prob.</abbr><abbr title={messages.text("details.confidence")}>Conf.</abbr></div>
          {choices.map(({ id, label, short, category, accessibleLabel }) =>
            <MarketFilterChoice key={id} data-market-outcome={id} title={label}>
              <span data-price-name>
                <input type="radio" name={radioName} checked={selected.has(id)} aria-label={accessibleLabel}
                  disabled={locked || pickDisabled?.(id)} onChange={() => onPick(id, true)} />
                <span>{category === null ? <><span data-long-pick>{label}</span><span data-short-pick>{short}</span></> : label}{pickIndicator?.(id)}</span>
              </span>
              {pickFacts?.(id)}
            </MarketFilterChoice>)}
        </MarketFilterTeam>];
      });
      return <>{status}{groups.length ? <PriceList>{groups}</PriceList> : <MarketPickerStatus role="status">
        {messages.text("filters.noMatchingMarkets")}</MarketPickerStatus>}</>;
    }
    const categorySearch = searchMarketFilters(query, messages);
    const standard = matches.filter(option => option.category !== null)
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.selectionOrder - b.selectionOrder);
    const advanced = groupPredictionMarketOptions(matches.filter(option => option.category === null));
    const extra = additionalResults?.(query);
    const shown = marketFilterCategories.filter(family => standard.some(option => option.category === family) ||
      !selectedOnly && (!categorySearch || categorySearch.families.has(family)));
    const renderOption = ({ id, label, side, category, accessibleLabel }: PredictionMarketFilterOption) => {
      const unavailable = pickDisabled?.(id);
      return <MarketFilterChoice key={id} data-market-outcome={id} data-unpriced-pick={unavailable ? id : undefined}>
        <input type="checkbox" checked={selected.has(id)} disabled={locked || unavailable}
          aria-label={side || category === null ? accessibleLabel : undefined}
          onChange={locked || unavailable ? undefined : event => onPick(id, event.currentTarget.checked)} />
        {label}
      </MarketFilterChoice>;
    };
    const goalColumns = (scope: "total" | "home" | "away", choices: readonly PredictionMarketFilterOption[]) =>
      <MarketFilterGoalRow data-market-goal-columns={scope}>
        {(["under", "over"] as const).map(direction => <div key={direction} data-market-goal-direction={direction}>
          {choices.filter(option => option.direction === direction).map(renderOption)}
        </div>)}
      </MarketFilterGoalRow>;

    return <>
      {status}
      {!shown.length && !advanced.length && !extra && !resultsBusy && <MarketPickerStatus role="status">
        {messages.text("filters.noMatchingMarkets")}
      </MarketPickerStatus>}
      {shown.map(family => {
        const choices = standard.filter(option => option.category === family);
        return <MarketFilterCategory key={family} messages={messages} family={family}
          enabled={categoryEnabled?.(family)} {...(!locked && family !== "team-goals" && groupModes(family))}>
          {family === "team-goals" ? <MarketFilterTeamGroups>
            {(["home", "away"] as const).map(side => {
              const label = marketDisplayName(messages, { market: "team-goals", scope: side });
              const sideChoices = choices.filter(option => option.side === side);
              return <MarketFilterTeam key={side} label={label}
                hidden={!sideChoices.length && (selectedOnly || !!query.trim() && !categorySearch?.families.has(family))}>
                {!locked && <MarketFilterModes messages={messages} label={label} {...groupModes(`${side}-team-goals`)} />}
                {goalColumns(side, sideChoices)}
              </MarketFilterTeam>;
            })}
          </MarketFilterTeamGroups> : family === "total-goals" ? goalColumns("total", choices)
            : <MarketFilterChoices>{choices.map(renderOption)}</MarketFilterChoices>}
        </MarketFilterCategory>;
      })}
      <MarketFilterCatalogue inline={inlineMarkets} messages={messages} rows={advanced} query={query} selectedOnly={selectedOnly} showSectionHeadings={false} note={unavailableNote}>
        {row => {
          const option = row[0]!;
          const { marketKey, definition, marketLabel } = option;
          const name = combinationNames[marketKey];
          return <MarketFilterTeam key={marketKey} label={name ? messages.text(name) : marketLabel}>
            {!locked && <MarketFilterModes messages={messages} label={definition.label} {...groupModes(feedMarketGroupForPick(option))} />}
            <CombinationChoices data-market-combination-options>{row.map(renderOption)}</CombinationChoices>
          </MarketFilterTeam>;
        }}
      </MarketFilterCatalogue>
      {extra}
    </>;
  }

  return <MarketFilterDialog id={id} locale={locale} open={open} group="markets" onReset={() => {
    setView({ open, selectedOnly: false });
    onReset();
  }} onApply={onApply} onCancel={onCancel} applyDisabled={applyDisabled ?? false} selection={{
    summary: !locked && !singleSelection && <SelectionSummary>
      <span aria-live="polite">{messages.plural("feed.filters.marketSelected", selectionCount)}</span>
      {selectionCount > 0 && <TextButton onClick={() => setView(current => ({ ...current, selectedOnly: !selectedOnly }))}>
        {messages.text(selectedOnly ? "feed.filters.marketShowAll" : "feed.filters.marketShowSelected")}
      </TextButton>}
    </SelectionSummary>,
    fallback, resultsBusy, results, invalid, describedBy,
  }} />;
}
