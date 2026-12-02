"use client";

import { useMemo, useState } from "react";
import styled from "styled-components";
import { TextButton } from "@/components/ui/controls";
import { MutedText } from "@/components/ui/layout";
import { MarketFilterCatalogue } from "@/components/ui/market-filter-catalogue";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, MarketFilterGoalRow, MarketFilterModes,
  MarketFilterTeam, MarketFilterTeamGroups, marketAllCheck, marketFilterCategories, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { activeFeedMarketPicks, applyFeedMarketEditor, setFeedMarketGroupAll, setFeedMarketGroupAutomatic, setFeedMarketPick,
  type FeedMarketDraft, type FeedMarketEditor } from "@/domain/feed-market-filter-draft";
import { feedMarketGroupForPick, feedMarketPickIdentity, feedPicksForMarketGroup, predictionCatalogueFeedPicks,
  type FeedMarketGroupId, type FeedMarketPick } from "@/domain/feed-market-picks";
import { isAnyMarkets } from "@/domain/feed-query";
import { searchMarketFilters, searchPublishedMarkets } from "@/domain/market-filter-search";
import { marketDisplayName } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, marketDialogPickOptions, predictionMarketFilterOptions,
  type PredictionMarketFilterOption } from "@/domain/prediction-market-filter-options";
import { publicPolicy } from "@/domain/public-policy";
import { createMessages, type Messages } from "@/i18n/messages";

const MarketStatus = styled(MutedText)`padding-block: var(--gh-spacing-2); font-size: var(--gh-font-body);`;
const SelectionSummary = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 var(--gh-spacing-2);
  min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  > button { min-block-size: var(--form-control-height); }
`;

function groupLabel(messages: Messages, group: FeedMarketGroupId) {
  switch (group) {
    case "home-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "home" });
    case "away-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "away" });
    case "match-result": case "double-chance": case "total-goals": case "both-teams-to-score": case "team-goals":
      return marketFilterCategoryLabel(messages, group);
    default: {
      const pick = feedPicksForMarketGroup(group)[0];
      return (pick && feedMarketPickIdentity(pick)?.definition.label) || group;
    }
  }
}

export function feedMarketLabels(messages: Messages, value: FeedMarketDraft) {
  const automatic = messages.text("slips.automatic");
  const modes = value.marketAutomatic?.map(group => group === "all" ? automatic : `${groupLabel(messages, group)} (${automatic})`)
    ?? (isAnyMarkets(value.markets) ? [] : value.markets.map(family => groupLabel(messages, family)));
  const all = (value.marketAll ?? []).map(group => `${groupLabel(messages, group)} (${messages.text("feed.filters.allPicks")})`);
  const outcomes = predictionMarketFilterOptions(messages, value.marketPicks ?? [])
    .map(({ id, label, accessibleLabel }) => id.includes("~") ? accessibleLabel : label);
  return [...modes, ...all, ...outcomes];
}

function toggled<Value>(values: readonly Value[], value: Value, checked: boolean): readonly Value[] {
  return checked ? [...new Set([...values, value])] : values.filter(item => item !== value);
}

const noPicks: readonly FeedMarketPick[] = [];

export function FeedMarketPickerDialog({ id, locale, editor, value, locked, publishedMarkets, marketsUnavailable, onRetry,
  onChange, onApply, onReset, onCancel }: {
  id: string; locale: string; editor: FeedMarketEditor | null; value: FeedMarketDraft; locked: boolean;
  publishedMarkets?: readonly FeedMarketPick[] | undefined;
  marketsUnavailable?: boolean | undefined; onRetry: () => void;
  onChange: (editor: FeedMarketEditor) => void; onApply: (value: FeedMarketDraft) => void; onReset: () => void; onCancel: () => void;
}) {
  const messages = useMemo(() => createMessages(locale), [locale]);
  const open = editor !== null;
  const [view, setView] = useState({ open, selectedOnly: false });
  if (view.open !== open) setView({ open, selectedOnly: false });
  const selectedIds = editor && !locked ? activeFeedMarketPicks(editor) : noPicks;
  const next = editor ? applyFeedMarketEditor(editor, locked) : null;
  // The endpoint verifies access. The canonical catalogue supplies choices beyond the currently priced or selected outcomes.
  const available = useMemo(() => open && !locked && publishedMarkets
    ? marketDialogPickOptions(messages, [...predictionCatalogueFeedPicks, ...publishedMarkets]) : [], [messages, open, locked, publishedMarkets]);
  const availableIds = new Set(available.map(({ id }) => id));
  const kept = marketDialogPickOptions(messages, selectedIds.filter(pick => !availableIds.has(pick)));
  const selectionCount = selectedIds.filter(pick => availableIds.has(pick)).length + kept.length;
  const selectedOnly = view.open === open && view.selectedOnly && selectionCount > 0;
  const selected = new Set(selectedIds);
  const resultsBusy = open && !locked && publishedMarkets === undefined && !marketsUnavailable;

  function results(query: string) {
    if (!editor) return null;
    const categorySearch = searchMarketFilters(query, messages);
    const matches = searchPublishedMarkets(available.filter(({ id }) => !selectedOnly || selected.has(id)), query);
    const results = matches.filter(option => option.category !== null)
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.selectionOrder - b.selectionOrder);
    const advanced = groupPredictionMarketOptions(matches.filter(option => option.category === null));
    const retained = searchPublishedMarkets(kept, query);
    const shown = marketFilterCategories.filter(family => results.some(option => option.category === family) ||
      !selectedOnly && (!categorySearch || categorySearch.families.has(family)));
    const automatic = new Set(editor.automatic);
    const modes = (group: FeedMarketGroupId) => ({
      all: { checked: marketAllCheck(feedPicksForMarketGroup(group), selected), disabled: publishedMarkets === undefined,
        onChange: (checked: boolean) => onChange(setFeedMarketGroupAll(editor, group, checked)) },
      automatic: { checked: automatic.has(group),
        onChange: (checked: boolean) => onChange(setFeedMarketGroupAutomatic(editor, group, checked)) },
    });
    const renderOption = (option: PredictionMarketFilterOption) => {
      const { id, label } = option;
      return <MarketFilterChoice key={id} data-market-outcome={id}>
        <input type="checkbox" checked={selected.has(id)}
          aria-label={option.side || option.category === null ? option.accessibleLabel : undefined}
          onChange={event => onChange(setFeedMarketPick(editor, id, event.currentTarget.checked))} />
        {label}
      </MarketFilterChoice>;
    };
    const goals = (choices: readonly PredictionMarketFilterOption[]) => groupPredictionMarketOptions(choices).map(row =>
      <MarketFilterGoalRow key={row[0]!.marketKey}>{row.map(renderOption)}</MarketFilterGoalRow>);

    return <>
      {locked ? <MarketStatus role="status">{messages.text("feed.filters.publishedOutcomesLocked")}</MarketStatus>
        : publishedMarkets === undefined || !available.length ? <MarketStatus role="status">
          {messages.text(publishedMarkets === undefined
            ? marketsUnavailable ? "feed.filters.marketsUnavailable" : "feed.filters.marketsLoading" : "feed.filters.marketsEmpty")}
          {publishedMarkets === undefined && marketsUnavailable && <>{" "}<TextButton onClick={onRetry}>{messages.text("feed.retry")}</TextButton></>}
        </MarketStatus> : null}
      {!next && <MarketStatus role="status">{messages.text("feed.filters.chooseMarketOutcome")}</MarketStatus>}
      {!shown.length && !advanced.length && !retained.length && !resultsBusy &&
        <MarketStatus role="status">{messages.text("filters.noMatchingMarkets")}</MarketStatus>}
      {shown.map(family => {
        const choices = results.filter(option => option.category === family);
        return <MarketFilterCategory key={family} messages={messages} family={family}
          enabled={locked ? { checked: editor.enabled.includes(family), disabled: family === "team-goals",
            onChange: event => onChange({ ...editor, enabled: toggled(editor.enabled, family, event.currentTarget.checked), edited: true }) } : undefined}
          {...(!locked && family !== "team-goals" ? modes(family) : {})}>
          {!locked && family === "team-goals" ? <MarketFilterTeamGroups>
            {(["home", "away"] as const).map(side => {
              const label = marketDisplayName(messages, { market: "team-goals", scope: side });
              const sideChoices = choices.filter(option => option.side === side);
              return <MarketFilterTeam key={side} label={label}
                hidden={!sideChoices.length && (selectedOnly || !!query.trim() && !categorySearch?.families.has(family))}>
                <MarketFilterModes messages={messages} label={label} {...modes(`${side}-team-goals`)} />
                {goals(sideChoices)}
              </MarketFilterTeam>;
            })}
          </MarketFilterTeamGroups> : family === "total-goals" ? goals(choices)
            : <MarketFilterChoices>{choices.map(renderOption)}</MarketFilterChoices>}
        </MarketFilterCategory>;
      })}
      <MarketFilterCatalogue messages={messages} rows={advanced} query={query} selectedOnly={selectedOnly}>
        {row => {
          const option = row[0]!;
          const { marketKey, definition, marketLabel } = option;
          return <MarketFilterTeam key={marketKey} label={marketLabel} heading="h5">
            <MarketFilterModes messages={messages} label={definition.label} {...modes(feedMarketGroupForPick(option))} />
            <MarketFilterChoices>{row.map(renderOption)}</MarketFilterChoices>
          </MarketFilterTeam>;
        }}
      </MarketFilterCatalogue>
      {retained.length > 0 && <fieldset>
        <legend>{messages.text("feed.filters.retainedMarketOutcomes")}</legend>
        {retained.map(({ id, accessibleLabel, category }) => <MarketFilterChoice key={id} data-market-outcome={id}>
          <input type="checkbox" checked onChange={() => onChange(setFeedMarketPick(editor, id, false))}
            title={category ? messages.text("feed.filters.marketUnavailableSelection") : undefined} />
          {accessibleLabel}
        </MarketFilterChoice>)}
      </fieldset>}
    </>;
  }

  return <MarketFilterDialog id={id} locale={locale} open={open} group="markets" onReset={() => {
    setView({ open, selectedOnly: false }); onReset();
  }} onApply={() => { if (next) onApply(next); }} onCancel={onCancel} applyDisabled={!next} selection={{
    summary: !locked && <SelectionSummary>
      <span aria-live="polite">{messages.plural("feed.filters.marketSelected", selectionCount)}</span>
      {selectionCount > 0 && <TextButton onClick={() => setView(current => ({ ...current, selectedOnly: !selectedOnly }))}>
        {messages.text(selectedOnly ? "feed.filters.marketShowAll" : "feed.filters.marketShowSelected")}
      </TextButton>}
    </SelectionSummary>,
    fallback: <>
      <MarketFilterChoices>{value.marketAutomatic === undefined && !value.marketAll?.length && publicPolicy.markets.map(family => {
        const checked = value.markets.includes(family), last = checked && value.markets.length === 1;
        return <MarketFilterChoice key={family}>
          {last && <input type="hidden" name="market" value={family} />}
          <input type="checkbox" name="market" value={family} defaultChecked={checked} disabled={last}
            title={last ? messages.text("feed.filters.oneMarket") : undefined} />
          {marketFilterCategoryLabel(messages, family)}
        </MarketFilterChoice>;
      })}</MarketFilterChoices>
      {!locked && !!value.marketPicks?.length && <input type="hidden" name="marketPick" value={value.marketPicks.join(",")} />}
      {!locked && value.marketAutomatic !== undefined && <input type="hidden" name="marketAuto" value={value.marketAutomatic.join(",")} />}
      {!locked && !!value.marketAll?.length && <input type="hidden" name="marketAll" value={value.marketAll.join(",")} />}
      {!locked && !!value.marketExcluded?.length && <input type="hidden" name="marketOff" value={value.marketExcluded.join(",")} />}
    </>,
    resultsBusy,
    results,
  }} />;
}
