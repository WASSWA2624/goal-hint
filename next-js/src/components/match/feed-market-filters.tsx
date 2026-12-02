"use client";

import { useMemo, useState } from "react";
import styled from "styled-components";
import { TextButton } from "@/components/ui/controls";
import { MutedText } from "@/components/ui/layout";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterDialog, MarketFilterGoalRow,
  MarketFilterTeam, MarketFilterTeamGroups, marketFilterCategories, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { periodShortForms } from "@/domain/betting-short-forms";
import { activeFeedMarketPicks, applyFeedMarketEditor, feedMarketCategory, type FeedMarketDraft, type FeedMarketEditor } from "@/domain/feed-market-filter-draft";
import { feedAutomaticMarketFamily, feedMarketPickIdentity, type FeedMarketPick, type FeedMarketPickIdentity } from "@/domain/feed-market-picks";
import { isAnyMarkets } from "@/domain/feed-query";
import { searchMarketFilters, searchPublishedMarkets } from "@/domain/market-filter-search";
import { marketRegistry, type RegisteredMarketFamily } from "@/domain/market-registry";
import { isMarketFamily } from "@/domain/markets";
import { marketDisplayName, marketDisplayPick, predictionLabel } from "@/domain/prediction-label";
import { publicPolicy } from "@/domain/public-policy";
import { goalMarketPeriods, type GoalRule } from "@/domain/score-distribution-markets";
import { createMessages, type Messages } from "@/i18n/messages";

const MarketStatus = styled(MutedText)`padding-block: var(--gh-spacing-2); font-size: var(--gh-font-body);`;
const SelectionSummary = styled.div`
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 var(--gh-spacing-2);
  min-block-size: var(--form-control-height);
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
  > button { min-block-size: var(--form-control-height); }
`;

const periods = {
  "full-time": "feed.filters.marketPeriodFull", "half-time": "feed.filters.marketPeriodFirst", "second-half": "feed.filters.marketPeriodSecond",
} as const;
const orderedFamilies = [...new Set<RegisteredMarketFamily>([...publicPolicy.markets, "team-goals", ...Object.keys(marketRegistry) as RegisteredMarketFamily[]])];
const familyTitle = (messages: Messages, family: RegisteredMarketFamily) => family === "match-result" ? messages.text("market.family.match-result")
  : isMarketFamily(family) ? marketDisplayName(messages, { market: family }) : marketRegistry[family].name;

function numericTerms(rule: GoalRule): { line: number | null; direction: "over" | "under" | null } {
  switch (rule.kind) {
    case "total": case "asian-total": return { line: rule.line, direction: rule.direction };
    case "asian-handicap": return { line: rule.line, direction: null };
    case "handicap-result": return { line: rule.homeHandicap, direction: null };
    case "all": case "none": return rule.rules.map(numericTerms).find(({ line }) => line !== null) ?? { line: null, direction: null };
    default: return { line: null, direction: null };
  }
}

function option(messages: Messages, { definition, family, id, marketKey, selection }: FeedMarketPickIdentity) {
  const choice = definition.selections.find(({ key }) => key === selection)!;
  const rule = choice.rule, context = { marketKey, rule, label: choice.label };
  const period = messages.text(periods[definition.period]), familyLabel = familyTitle(messages, family);
  const bareName = definition.label.split(" · ").slice(1).join(" · ") || definition.label;
  const totals = rule.kind === "total" || rule.kind === "asian-total";
  const subject = totals ? rule.metric === "total" ? messages.text("feed.filters.marketGoals")
    : marketDisplayName(messages, { market: "total-goals", scope: rule.metric })
    : bareName === familyLabel ? "" : bareName;
  const scopeKey = totals ? `${definition.period}:${rule.metric}` : definition.key;
  const label = marketDisplayPick(messages, selection, context), short = predictionLabel(messages, selection, context);
  const qualifier = rule.kind === "asian-total" ? messages.text("feed.filters.marketAsianTotal") : "";
  const code = periodShortForms[definition.period];
  return { id, family, marketKey, definition, period, subject, scopeKey, label, qualifier, ...numericTerms(rule),
    category: feedAutomaticMarketFamily({ family, definition }),
    side: totals && rule.metric !== "total" ? rule.metric : null,
    selectionOrder: definition.selections.indexOf(choice),
    detail: [family, familyLabel, bareName, period, code.code, code.label, definition.period === "half-time" ? "HT" : "", subject, definition.code, short, qualifier].join(" "),
    accessibleLabel: [familyLabel, period, subject, qualifier, label].filter(Boolean).join(" · ") };
}
type MarketOption = ReturnType<typeof option>;

function marketOptions(messages: Messages, ids: readonly FeedMarketPick[]) {
  return [...new Set(ids)].flatMap((id) => {
    const identity = feedMarketPickIdentity(id);
    return identity ? [option(messages, identity)] : [];
  }).sort((left, right) => orderedFamilies.indexOf(left.family) - orderedFamilies.indexOf(right.family)
    || goalMarketPeriods.indexOf(left.definition.period) - goalMarketPeriods.indexOf(right.definition.period)
    || left.scopeKey.localeCompare(right.scopeKey) || (left.line ?? 0) - (right.line ?? 0)
    || left.marketKey.localeCompare(right.marketKey) || left.selectionOrder - right.selectionOrder);
}

export function feedMarketLabels(messages: Messages, value: FeedMarketDraft) {
  const families = value.marketAutomatic ?? (isAnyMarkets(value.markets) ? [] : value.markets);
  const outcomes = marketOptions(messages, value.marketPicks ?? []).map(({ id, label, accessibleLabel }) => id.includes("~") ? accessibleLabel : label);
  return [...families.map(family => marketFilterCategoryLabel(messages, family)), ...outcomes];
}

function toggled<Value>(values: readonly Value[], value: Value, checked: boolean): readonly Value[] {
  return checked ? [...new Set([...values, value])] : values.filter(item => item !== value);
}

function goalRows(options: readonly MarketOption[]) {
  const rows = new Map<string, MarketOption[]>();
  for (const option of options) {
    const row = rows.get(option.marketKey);
    if (row) row.push(option);
    else rows.set(option.marketKey, [option]);
  }
  return [...rows.values()];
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
  const selectedOnly = view.open === open && view.selectedOnly && selectedIds.length > 0;
  const next = editor ? applyFeedMarketEditor(editor, locked) : null;
  const available = useMemo(() => open && !locked ? marketOptions(messages, publishedMarkets ?? noPicks)
    .filter(option => option.category !== null) : [], [messages, open, locked, publishedMarkets]);
  const availableIds = new Set(available.map(({ id }) => id));
  const kept = marketOptions(messages, selectedIds.filter(pick => !availableIds.has(pick)));
  const selected = new Set(selectedIds);
  const resultsBusy = !locked && publishedMarkets === undefined && !marketsUnavailable;

  function results(query: string) {
    if (!editor) return null;
    const edit = (values: Partial<Pick<FeedMarketEditor, "enabled" | "automatic" | "picks">>) => onChange({ ...editor, ...values, edited: true });
    const categorySearch = searchMarketFilters(query, messages);
    const results = [...searchPublishedMarkets(available.filter(({ id }) => !selectedOnly || selected.has(id)), query)]
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.selectionOrder - b.selectionOrder);
    const retained = searchPublishedMarkets(kept, query);
    const shown = marketFilterCategories.filter(family => results.some(option => option.category === family) ||
      !selectedOnly && (!categorySearch || categorySearch.families.has(family)));
    const renderOption = (option: MarketOption, enabled: boolean) => {
      const { id, label } = option;
      return <MarketFilterChoice key={id} data-market-outcome={id}>
        <input type="checkbox" checked={selected.has(id)} disabled={!enabled}
          aria-label={option.side ? option.accessibleLabel : undefined} onChange={event => {
            const family = feedMarketCategory(id);
            edit({ picks: toggled(editor.picks, id, event.currentTarget.checked),
              ...(family ? { automatic: toggled(editor.automatic, family, false) } : {}) });
          }} />
        {label}
      </MarketFilterChoice>;
    };
    const goals = (choices: readonly MarketOption[], enabled: boolean) => goalRows(choices).map(row =>
      <MarketFilterGoalRow key={row[0]!.marketKey}>{row.map(option => renderOption(option, enabled))}</MarketFilterGoalRow>);

    return <>
      {locked ? <MarketStatus role="status">{messages.text("feed.filters.publishedOutcomesLocked")}</MarketStatus>
        : publishedMarkets === undefined || !available.length ? <MarketStatus role="status">
          {messages.text(publishedMarkets === undefined
            ? marketsUnavailable ? "feed.filters.marketsUnavailable" : "feed.filters.marketsLoading" : "feed.filters.marketsEmpty")}
          {publishedMarkets === undefined && marketsUnavailable && <>{" "}<TextButton onClick={onRetry}>{messages.text("feed.retry")}</TextButton></>}
        </MarketStatus> : null}
      {!next && <MarketStatus role="status">{messages.text("feed.filters.chooseMarketOutcome")}</MarketStatus>}
      {!shown.length && !retained.length && !resultsBusy &&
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
    setView({ open, selectedOnly: false }); onReset();
  }} onApply={() => { if (next) onApply(next); }} onCancel={onCancel} applyDisabled={!next} selection={{
    summary: !locked && <SelectionSummary>
      <span aria-live="polite">{messages.plural("feed.filters.marketSelected", selectedIds.length)}</span>
      {selectedIds.length > 0 && <TextButton onClick={() => setView({ open, selectedOnly: !selectedOnly })}>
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
