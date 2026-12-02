"use client";

import { useMemo } from "react";
import styled from "styled-components";
import { MutedText } from "@/components/ui/layout";
import { MarketFilterCatalogue } from "@/components/ui/market-filter-catalogue";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterGoalRow, MarketFilterModes, MarketFilterTeam, MarketFilterTeamGroups,
  marketAllCheck, marketFilterCategories } from "@/components/ui/market-filter-dialog";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { predictionCatalogueFeedPicks } from "@/domain/feed-market-picks";
import { searchPublishedMarkets, slipMarketFamilyLabel, type MarketFilterMatches } from "@/domain/market-filter-search";
import { activeSlipMarketOutcomes, type SlipMarketFilterDraft } from "@/domain/slip-market-filter-draft";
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
const unpricedMode = { disabled: true, checked: false } as const;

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
    const all = messages.text("feed.filters.allPicks");
    const selected = new Set(values);
    if (marketAllCheck(slipMarketSelections[family], selected) === true) return `${label} (${all})`;
    const completeSides = family === "team-goals" ? slipTeamGoalSides.filter(side =>
      marketAllCheck(slipTeamGoalSelections(side), selected) === true) : [];
    const choices = slipMarketSelections[family].filter(value => selected.has(value) &&
      !completeSides.some(side => slipTeamGoalSelections(side).includes(value))).map(value => {
      const context = slipMarketDisplayContext(family, value);
      const pick = marketDisplayPick(messages, value, context);
      return family === "team-goals" ? `${marketDisplayName(messages, context)}: ${pick}` : pick;
    });
    if (family === "team-goals") {
      for (const side of slipTeamGoalSides) {
        if (completeSides.includes(side)) choices.push(`${teamGoalLabel(messages, side)} (${all})`);
        else if (slipTeamGoalMode(values, automaticTeamGoals, side) === "automatic") choices.push(messages.text("slips.marketAutomaticLabel", {
          market: teamGoalLabel(messages, side),
        }));
      }
    }
    const choice = choices.join(", ");
    return `${label} (${choice})`;
  }).join(" · ");
}

export function SlipMarketFilterFields({ messages, matches, query, enhanced, draft, invalidField, errorId,
  onMarketToggle, onAutomaticChange, onOutcomesChange }: Readonly<{
  messages: Messages;
  matches: MarketFilterMatches | null;
  query?: string | undefined;
  enhanced: boolean;
  draft: SlipMarketFilterDraft;
  invalidField: string | undefined;
  errorId: string;
  onMarketToggle: (family: SlipMarketFamily) => void;
  onAutomaticChange: (family: SlipMarketFamily, checked: boolean, side?: SlipTeamGoalSide) => void;
  onOutcomesChange: (family: SlipMarketFamily, values: readonly SlipMarketSelection[], checked: boolean, side?: SlipTeamGoalSide) => void;
}>) {
  const { markets, automatic, automaticTeamGoals } = draft;
  const activeOutcomes = activeSlipMarketOutcomes(draft);
  const marketSearchOpen = query !== undefined;
  const advanced = useMemo(() => marketSearchOpen
    ? predictionMarketFilterOptions(messages, predictionCatalogueFeedPicks).filter(({ category }) => category === null) : [],
  [messages, marketSearchOpen]);
  const unpriced = groupPredictionMarketOptions(searchPublishedMarkets(advanced, query ?? ""));
  const noPricedMatches = matches !== null && matches.families.size === 0 && matches.outcomes.size === 0;
  // Preserve the untouched side when a native GET switches the other side to manual.
  const nativeAutomaticSides = automatic.includes("team-goals") ? slipTeamGoalSides : automaticTeamGoals;

  return <MarketFields data-criteria-field="markets" aria-invalid={invalidField === "outcomes" || undefined}
    aria-describedby={invalidField === "markets" || invalidField === "outcomes" ? errorId : undefined}>
    <VisuallyHidden as="legend">{messages.text("slips.accordion.markets")}</VisuallyHidden>
    {noPricedMatches && !unpriced.length && <MutedText role="status">{messages.text("filters.noMatchingMarkets")}</MutedText>}
    {marketFilterCategories.map((family) => {
      const enabled = markets.includes(family), allAutomatic = enabled && automatic.includes(family);
      const selected = new Set(activeOutcomes[family]);
      const visible = matches?.outcomes.get(family);
      const all = (choices: readonly SlipMarketSelection[], side?: SlipTeamGoalSide) => ({
        checked: marketAllCheck(choices, selected),
        onChange: (checked: boolean) => onOutcomesChange(family, choices, checked, side),
      });
      const automaticChoice = (side?: SlipTeamGoalSide) => ({
        checked: allAutomatic || !!side && enabled && automaticTeamGoals.includes(side),
        onChange: (checked: boolean) => onAutomaticChange(family, checked, side),
      });
      const renderChoice = (selection: SlipMarketSelection, side?: SlipTeamGoalSide) => {
        const context = slipMarketDisplayContext(family, selection);
        const optionLabel = marketDisplayPick(messages, selection, context);
        return <MarketFilterChoice key={selection} hidden={visible !== undefined && !visible.has(selection)}>
          <input type="checkbox" name={`picks.${family}`} value={selection}
            checked={selected.has(selection)}
            aria-label={side ? `${marketDisplayName(messages, context)}: ${optionLabel}` : undefined}
            onChange={event => onOutcomesChange(family, [selection], event.currentTarget.checked, side)} />
          {optionLabel}
        </MarketFilterChoice>;
      };
      const renderPair = (row: readonly [SlipMarketSelection, SlipMarketSelection], side?: SlipTeamGoalSide) =>
        <MarketFilterGoalRow key={row[0]} hidden={visible !== undefined && !row.some((selection) => visible.has(selection))}>
          {row.map(selection => renderChoice(selection, side))}
        </MarketFilterGoalRow>;

      return <MarketFilterCategory key={family} messages={messages} family={family}
        hidden={matches !== null && !matches.families.has(family) && !visible}
        enabled={enhanced ? undefined : { name: "markets", value: family, checked: enabled, onChange: () => onMarketToggle(family),
          "aria-invalid": invalidField === "markets" || undefined }}
        {...(enhanced && family !== "team-goals" ? { all: all(slipMarketSelections[family]), automatic: automaticChoice() } : {})}>
        {family === "total-goals" ? matchGoalRows.map(row => renderPair(row)) : family === "team-goals"
          ? <MarketFilterTeamGroups>
            {!enhanced && enabled && nativeAutomaticSides.length > 0 &&
              <input type="hidden" name="auto.team-goals" value={nativeAutomaticSides.join(",")} />}
            {teamGoalRows.map(({ side, rows }) => {
              const label = teamGoalLabel(messages, side);
              return <MarketFilterTeam key={side} label={label}
                hidden={visible !== undefined && !rows.some(row => row.some(selection => visible.has(selection)))}>
                {enhanced && <MarketFilterModes messages={messages} label={label} all={all(slipTeamGoalSelections(side), side)}
                  automatic={automaticChoice(side)} />}
                {rows.map(row => renderPair(row, side))}
              </MarketFilterTeam>;
            })}
          </MarketFilterTeamGroups>
          : <MarketFilterChoices>{slipMarketSelections[family].map(selection => renderChoice(selection))}</MarketFilterChoices>}
      </MarketFilterCategory>;
    })}
    {enhanced && query !== undefined && <MarketFilterCatalogue messages={messages} rows={unpriced} query={query}
      note={<MutedText role="status">{messages.text("slips.unpricedMarkets")}</MutedText>}>
        {row => <MarketFilterTeam key={row[0]!.marketKey} label={row[0]!.marketLabel} heading="h5">
          <MarketFilterModes messages={messages} label={row[0]!.definition.label} all={unpricedMode} automatic={unpricedMode} />
          <MarketFilterChoices>{row.map(({ id, label, accessibleLabel }) => <MarketFilterChoice key={id} data-unpriced-pick={id}>
            <input type="checkbox" disabled aria-label={accessibleLabel} />{label}
          </MarketFilterChoice>)}</MarketFilterChoices>
        </MarketFilterTeam>}
    </MarketFilterCatalogue>}
  </MarketFields>;
}
