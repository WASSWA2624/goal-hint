"use client";

import { useMemo, useState } from "react";
import styled from "styled-components";
import { Disclosure } from "@/components/ui/disclosure";
import { MutedText } from "@/components/ui/layout";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterGoalRow, MarketFilterTeam, MarketFilterTeamGroups,
  marketFilterCategories } from "@/components/ui/market-filter-dialog";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { predictionCatalogueFeedPicks } from "@/domain/feed-market-picks";
import { searchPublishedMarkets, slipMarketFamilyLabel, type MarketFilterMatches } from "@/domain/market-filter-search";
import type { SlipMarketFilterDraft } from "@/domain/slip-market-filter-draft";
import { marketSelections } from "@/domain/markets";
import { marketDisplayName, marketDisplayPick, slipMarketDisplayContext } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, predictionMarketFilterOptions } from "@/domain/prediction-market-filter-options";
import type { SlipCriteria } from "@/domain/slip-builder";
import { additionalSlipGoalMarkets, slipMarketFamilies, slipMarketSelections, total15SlipSelections,
  slipTeamGoalMode, slipTeamGoalSelections, slipTeamGoalSides, type SlipMarketFamily, type SlipMarketSelection,
  type SlipTeamGoalSide } from "@/domain/slip-markets";
import type { Messages } from "@/i18n/messages";

const MarketFields = styled.fieldset`
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  &[hidden] { display: none; }
`;

const goalRows = (metric: "total" | SlipTeamGoalSide) => additionalSlipGoalMarkets.filter((market) => market.metric === metric)
  .sort((left, right) => left.line - right.line).map(({ over, under }) => [over, under] as const);
const otherMatchGoalRows = goalRows("total");
const matchGoalRows = [...otherMatchGoalRows.slice(0, 1), total15SlipSelections, marketSelections["total-goals"], ...otherMatchGoalRows.slice(1)];
const teamGoalRows = slipTeamGoalSides.map((side) => ({
  side,
  rows: goalRows(side),
}));

type SelectedOutcomes = NonNullable<SlipCriteria["outcomes"]>;

const teamGoalLabel = (messages: Messages, side: SlipTeamGoalSide) => marketDisplayName(messages, { market: "team-goals", scope: side });

function isAutomatic(family: SlipMarketFamily, outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  return family === "team-goals"
    ? slipTeamGoalSides.every(side => slipTeamGoalMode(outcomes[family], automaticTeamGoals, side) === "automatic")
    : !outcomes[family]?.length;
}

function allSlipMarketsAutomatic(markets: readonly SlipMarketFamily[], outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  return slipMarketFamilies.every(family => markets.includes(family) && isAutomatic(family, outcomes, automaticTeamGoals));
}

export function slipMarketFilterSummary(messages: Messages, markets: readonly SlipMarketFamily[], outcomes: SelectedOutcomes,
  automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  const count = messages.plural("slips.marketCount", markets.length);
  if (!markets.length) return count;
  if (allSlipMarketsAutomatic(markets, outcomes, automaticTeamGoals)) return messages.text("slips.summary.markets", {
    markets: count, results: messages.text("slips.summary.automaticResults"),
  });
  return slipMarketFamilies.filter((family) => markets.includes(family)).map((family) => {
    const label = slipMarketFamilyLabel(messages, family), values = outcomes[family];
    const automatic = messages.text("slips.automatic");
    if (isAutomatic(family, outcomes, automaticTeamGoals)) return `${label} (${automatic})`;
    const choices = slipMarketSelections[family].filter(value => values?.includes(value)).map(value => {
      const context = slipMarketDisplayContext(family, value);
      const pick = marketDisplayPick(messages, value, context);
      return family === "team-goals" ? `${marketDisplayName(messages, context)}: ${pick}` : pick;
    });
    if (family === "team-goals") {
      for (const side of slipTeamGoalSides) {
        if (slipTeamGoalMode(values, automaticTeamGoals, side) === "automatic") choices.push(messages.text("slips.marketAutomaticLabel", {
          market: teamGoalLabel(messages, side),
        }));
      }
    }
    const choice = choices.join(", ");
    return `${label} (${choice})`;
  }).join(" · ");
}

export function SlipMarketFilterFields({ messages, matches, query, enhanced, draft, invalidField, errorId,
  onMarketToggle, onAutomaticChange, onOutcomeChange }: Readonly<{
  messages: Messages;
  matches: MarketFilterMatches | null;
  query?: string | undefined;
  enhanced: boolean;
  draft: SlipMarketFilterDraft;
  invalidField: string | undefined;
  errorId: string;
  onMarketToggle: (family: SlipMarketFamily) => void;
  onAutomaticChange: (family: SlipMarketFamily, checked: boolean) => void;
  onOutcomeChange: (family: SlipMarketFamily, value: SlipMarketSelection, checked: boolean) => void;
}>) {
  const { markets, outcomes, automatic, automaticTeamGoals } = draft;
  const [moreMarkets, setMoreMarkets] = useState(false);
  const searching = Boolean(query?.trim());
  const showAdvanced = query !== undefined && (moreMarkets || searching);
  const advanced = useMemo(() => showAdvanced
    ? predictionMarketFilterOptions(messages, predictionCatalogueFeedPicks).filter(({ category }) => category === null) : [],
  [messages, showAdvanced]);
  const unpriced = groupPredictionMarketOptions(searchPublishedMarkets(advanced, query ?? ""));
  const noPricedMatches = matches !== null && matches.families.size === 0 && matches.outcomes.size === 0;
  // Preserve the untouched side when a native GET switches the other side to manual.
  const nativeAutomaticSides = automatic.includes("team-goals") ? slipTeamGoalSides : automaticTeamGoals;

  return <MarketFields data-criteria-field="markets" aria-invalid={invalidField === "outcomes" || undefined}
    aria-describedby={invalidField === "markets" || invalidField === "outcomes" ? errorId : undefined}>
    <VisuallyHidden as="legend">{messages.text("slips.accordion.markets")}</VisuallyHidden>
    {noPricedMatches && !unpriced.length && <MutedText role="status">{messages.text("filters.noMatchingMarkets")}</MutedText>}
    {marketFilterCategories.map((family) => {
      const enabled = markets.includes(family), allAutomatic = automatic.includes(family);
      const mixed = family === "team-goals" && automaticTeamGoals.length > 0;
      const automaticChecked = enabled && (allAutomatic || (mixed ? "mixed" : false));
      const selected: readonly SlipMarketSelection[] = allAutomatic ? [] : (outcomes[family] ?? []);
      const visible = matches?.outcomes.get(family);
      const renderChoice = (selection: SlipMarketSelection, side?: SlipTeamGoalSide) => {
        const context = slipMarketDisplayContext(family, selection);
        const optionLabel = marketDisplayPick(messages, selection, context);
        return <MarketFilterChoice key={selection} hidden={visible !== undefined && !visible.has(selection)}>
          <input type="checkbox" name={`picks.${family}`} value={selection}
            checked={enabled && selected.includes(selection)}
            aria-label={side ? `${marketDisplayName(messages, context)}: ${optionLabel}` : undefined}
            onChange={event => onOutcomeChange(family, selection, event.currentTarget.checked)} />
          {optionLabel}
        </MarketFilterChoice>;
      };
      const renderPair = (row: readonly [SlipMarketSelection, SlipMarketSelection], side?: SlipTeamGoalSide) =>
        <MarketFilterGoalRow key={row[0]} hidden={visible !== undefined && !row.some((selection) => visible.has(selection))}>
          {row.map(selection => renderChoice(selection, side))}
        </MarketFilterGoalRow>;

      return <MarketFilterCategory key={family} messages={messages} family={family}
        hidden={matches !== null && !matches.families.has(family) && !visible}
        enabled={{ name: "markets", value: family, checked: enabled, onChange: () => onMarketToggle(family),
          "aria-invalid": invalidField === "markets" || undefined }}
        {...(enhanced ? { automatic: { checked: automaticChecked, disabled: !enabled,
          onChange: (checked: boolean) => onAutomaticChange(family, checked) } } : {})}
        choicesDisabled={enhanced && !enabled}>
        {family === "total-goals" ? matchGoalRows.map(row => renderPair(row)) : family === "team-goals"
          ? <MarketFilterTeamGroups>
            {!enhanced && enabled && nativeAutomaticSides.length > 0 &&
              <input type="hidden" name="auto.team-goals" value={nativeAutomaticSides.join(",")} />}
            {teamGoalRows.map(({ side, rows }) => {
              const status = automaticTeamGoals.includes(side) ? messages.text("slips.automatic")
                : !allAutomatic && !selected.some(choice => slipTeamGoalSelections(side).includes(choice)) ? messages.text("slips.marketExcluded") : undefined;
              return <MarketFilterTeam key={side} label={teamGoalLabel(messages, side)} status={enhanced && enabled ? status : undefined}
                hidden={visible !== undefined && !rows.some(row => row.some(selection => visible.has(selection)))}>
                {rows.map(row => renderPair(row, side))}
              </MarketFilterTeam>;
            })}
          </MarketFilterTeamGroups>
          : <MarketFilterChoices>{slipMarketSelections[family].map(selection => renderChoice(selection))}</MarketFilterChoices>}
      </MarketFilterCategory>;
    })}
    {enhanced && query !== undefined && (!searching || unpriced.length > 0) && <Disclosure $plain open={showAdvanced} onToggle={event => {
      if (!searching) setMoreMarkets(event.currentTarget.open);
    }}>
      <summary>{messages.text("feed.filters.moreMarkets")}</summary>
      {showAdvanced && <>
        <MutedText role="status">{messages.text("slips.unpricedMarkets")}</MutedText>
        {unpriced.map(row => <MarketFilterTeam key={row[0]!.marketKey} label={row[0]!.definition.label}>
          <MarketFilterChoices>{row.map(({ id, label, accessibleLabel }) => <MarketFilterChoice key={id} data-unpriced-pick={id}>
            <input type="checkbox" disabled aria-label={accessibleLabel} />{label}
          </MarketFilterChoice>)}</MarketFilterChoices>
        </MarketFilterTeam>)}
      </>}
    </Disclosure>}
  </MarketFields>;
}
