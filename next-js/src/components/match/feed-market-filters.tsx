"use client";

import { useMemo, useState } from "react";
import styled from "styled-components";
import { TextButton } from "@/components/ui/controls";
import { Disclosure } from "@/components/ui/disclosure";
import { MutedText } from "@/components/ui/layout";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, MarketFilterGoalRow,
  MarketFilterTeam, MarketFilterTeamGroups, marketFilterCategories, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { activeFeedMarketPicks, applyFeedMarketEditor, feedMarketCategory, type FeedMarketDraft, type FeedMarketEditor } from "@/domain/feed-market-filter-draft";
import { feedMarketPickIdentity, predictionCatalogueFeedPicks, type FeedMarketPick } from "@/domain/feed-market-picks";
import { isAnyMarkets } from "@/domain/feed-query";
import { searchMarketFilters, searchPublishedMarkets } from "@/domain/market-filter-search";
import { marketDisplayName } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, predictionMarketFilterOptions, type PredictionMarketFilterOption } from "@/domain/prediction-market-filter-options";
import { publicPolicy } from "@/domain/public-policy";
import { createMessages, type Messages } from "@/i18n/messages";

const MarketStatus = styled(MutedText)`padding-block: var(--gh-spacing-2); font-size: var(--gh-font-body);`;
const SelectionSummary = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 var(--gh-spacing-2);
  min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  > button { min-block-size: var(--form-control-height); }
`;

export function feedMarketLabels(messages: Messages, value: FeedMarketDraft) {
  const families = value.marketAutomatic ?? (isAnyMarkets(value.markets) ? [] : value.markets);
  const outcomes = predictionMarketFilterOptions(messages, value.marketPicks ?? [])
    .map(({ id, label, accessibleLabel }) => id.includes("~") ? accessibleLabel : label);
  return [...families.map(family => marketFilterCategoryLabel(messages, family)), ...outcomes];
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
  const [view, setView] = useState({ open, selectedOnly: false, expanded: false });
  if (view.open !== open) setView({ open, selectedOnly: false, expanded: false });
  const selectedIds = editor && !locked ? activeFeedMarketPicks(editor) : noPicks;
  const selectedOnly = view.open === open && view.selectedOnly && selectedIds.length > 0;
  const next = editor ? applyFeedMarketEditor(editor, locked) : null;
  // The endpoint verifies access. The canonical catalogue supplies choices beyond the currently priced or selected outcomes.
  const available = useMemo(() => open && !locked && publishedMarkets
    ? predictionMarketFilterOptions(messages, [...predictionCatalogueFeedPicks, ...publishedMarkets]) : [], [messages, open, locked, publishedMarkets]);
  const availableIds = new Set(available.map(({ id }) => id));
  const kept = predictionMarketFilterOptions(messages, selectedIds.filter(pick => !availableIds.has(pick)));
  const selected = new Set(selectedIds);
  const resultsBusy = !locked && publishedMarkets === undefined && !marketsUnavailable;

  function results(query: string) {
    if (!editor) return null;
    const edit = (values: Partial<Pick<FeedMarketEditor, "enabled" | "automatic" | "picks">>) => onChange({ ...editor, ...values, edited: true });
    const categorySearch = searchMarketFilters(query, messages);
    const matches = searchPublishedMarkets(available.filter(({ id }) => !selectedOnly || selected.has(id)), query);
    const results = matches.filter(option => option.category !== null)
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.selectionOrder - b.selectionOrder);
    const advanced = groupPredictionMarketOptions(matches.filter(option => option.category === null));
    const advancedOpen = view.expanded || query.trim() !== "" || selectedOnly;
    const retained = searchPublishedMarkets(kept, query);
    const shown = marketFilterCategories.filter(family => results.some(option => option.category === family) ||
      !selectedOnly && (!categorySearch || categorySearch.families.has(family)));
    const renderOption = (option: PredictionMarketFilterOption, enabled: boolean) => {
      const { id, label } = option;
      return <MarketFilterChoice key={id} data-market-outcome={id}>
        <input type="checkbox" checked={selected.has(id)} disabled={!enabled}
          aria-label={option.side || option.category === null ? option.accessibleLabel : undefined} onChange={event => {
            const family = feedMarketCategory(id);
            edit({ picks: toggled(editor.picks, id, event.currentTarget.checked),
              ...(family ? { automatic: toggled(editor.automatic, family, false) } : {}) });
          }} />
        {label}
      </MarketFilterChoice>;
    };
    const goals = (choices: readonly PredictionMarketFilterOption[], enabled: boolean) => groupPredictionMarketOptions(choices).map(row =>
      <MarketFilterGoalRow key={row[0]!.marketKey}>{row.map(option => renderOption(option, enabled))}</MarketFilterGoalRow>);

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
        const enabled = editor.enabled.includes(family), automatic = editor.automatic.includes(family);
        const choices = results.filter(option => option.category === family);
        return <MarketFilterCategory key={family} messages={messages} family={family}
          enabled={{ checked: enabled, disabled: locked && family === "team-goals",
            onChange: event => edit({ enabled: toggled(editor.enabled, family, event.currentTarget.checked) }) }}
          automatic={{ checked: automatic, disabled: locked || !enabled,
            onChange: checked => edit({ automatic: toggled(editor.automatic, family, checked) }) }}
          choicesDisabled={locked || !enabled}>
          {family === "team-goals" ? <MarketFilterTeamGroups>
            {(["home", "away"] as const).map(side => <MarketFilterTeam key={side}
              label={marketDisplayName(messages, { market: "team-goals", scope: side })}>
              {goals(choices.filter(option => option.side === side), enabled)}
            </MarketFilterTeam>)}
          </MarketFilterTeamGroups> : family === "total-goals" ? goals(choices, enabled)
            : <MarketFilterChoices>{choices.map(option => renderOption(option, enabled))}</MarketFilterChoices>}
        </MarketFilterCategory>;
      })}
      {advanced.length > 0 && <Disclosure $plain open={advancedOpen} onToggle={event => {
        if (!query.trim() && !selectedOnly) {
          const expanded = event.currentTarget.open;
          setView(current => current.expanded === expanded ? current : { ...current, expanded });
        }
      }}>
        <summary>{messages.text("feed.filters.moreMarkets")}</summary>
        {advancedOpen && advanced.map(row => {
          const { marketKey, definition } = row[0]!;
          const ids = definition.selections.flatMap(({ key }) => {
            const pick = feedMarketPickIdentity(`${marketKey}~${key}`);
            return pick ? [pick.id] : [];
          });
          const all = ids.every(id => selected.has(id));
          return <MarketFilterTeam key={marketKey} label={definition.label}>
            <MarketFilterChoice>
              <input type="checkbox" checked={all} ref={input => { if (input) input.indeterminate = !all && ids.some(id => selected.has(id)); }}
                aria-label={messages.text("feed.filters.allMarketPicks", { market: definition.label })}
                onChange={event => edit({ picks: event.currentTarget.checked ? [...new Set([...editor.picks, ...ids])]
                  : editor.picks.filter(id => !ids.includes(id)) })} />
              {messages.text("feed.filters.allPicks")}
            </MarketFilterChoice>
            <MarketFilterChoices>{row.map(option => renderOption(option, true))}</MarketFilterChoices>
          </MarketFilterTeam>;
        })}
      </Disclosure>}
      {retained.length > 0 && <fieldset>
        <legend>{messages.text("feed.filters.retainedMarketOutcomes")}</legend>
        {retained.map(({ id, accessibleLabel, category }) => <MarketFilterChoice key={id} data-market-outcome={id}>
          <input type="checkbox" checked onChange={() => edit({ picks: toggled(editor.picks, id, false) })}
            title={category ? messages.text("feed.filters.marketUnavailableSelection") : undefined} />
          {accessibleLabel}
        </MarketFilterChoice>)}
      </fieldset>}
    </>;
  }

  return <MarketFilterDialog id={id} locale={locale} open={open} group="markets" onReset={() => {
    setView({ open, selectedOnly: false, expanded: false }); onReset();
  }} onApply={() => { if (next) onApply(next); }} onCancel={onCancel} applyDisabled={!next} selection={{
    summary: !locked && <SelectionSummary>
      <span aria-live="polite">{messages.plural("feed.filters.marketSelected", selectedIds.length)}</span>
      {selectedIds.length > 0 && <TextButton onClick={() => setView(current => ({ ...current, selectedOnly: !selectedOnly }))}>
        {messages.text(selectedOnly ? "feed.filters.marketShowAll" : "feed.filters.marketShowSelected")}
      </TextButton>}
    </SelectionSummary>,
    fallback: <>
      <MarketFilterChoices>{value.marketAutomatic === undefined && publicPolicy.markets.map(family => {
        const checked = value.markets.includes(family), last = checked && value.markets.length === 1;
        return <MarketFilterChoice key={family}>
          {last && <input type="hidden" name="market" value={family} />}
          <input type="checkbox" name="market" value={family} defaultChecked={checked} disabled={last}
            title={last ? messages.text("feed.filters.oneMarket") : undefined} />
          {marketFilterCategoryLabel(messages, family)}
        </MarketFilterChoice>;
      })}</MarketFilterChoices>
      {!locked && !!value.marketPicks?.length && <input type="hidden" name="marketPick" value={value.marketPicks.join(",")} />}
    </>,
    resultsBusy,
    results,
  }} />;
}
