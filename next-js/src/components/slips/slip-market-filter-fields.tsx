"use client";

import styled from "styled-components";
import { Button } from "@/components/ui/controls";
import { MarketFilterChoice } from "@/components/ui/market-filter-dialog";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { slipMarketFamilyLabel, type MarketFilterMatches } from "@/domain/market-filter-search";
import { marketSelections } from "@/domain/markets";
import { marketDisplayName, marketDisplayPick, slipMarketDisplayContext } from "@/domain/prediction-label";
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
const Family = styled(MarketFields)`
  padding-block: var(--gh-spacing-1) var(--gh-spacing-1_5);
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  [data-enhanced="false"] &:first-of-type { border-block-start: 0; }
`;
const FamilyHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  column-gap: var(--gh-spacing-2);
  > label { font-weight: ${({ theme }) => theme.typography.weight.bold}; }
`;
const AutomaticButton = styled(Button)`
  && {
    flex: none;
    padding-inline: var(--gh-spacing-2);
    font-size: var(--gh-font-secondary);
    &[aria-pressed="true"]:enabled {
      background: ${({ theme }) => theme.color.brandSoft};
      color: ${({ theme }) => theme.color.link};
    }
  }
`;
const Outcomes = styled(MarketFields)`
  &:disabled label { color: ${({ theme }) => theme.color.disabledText}; cursor: default; }
  label { font-size: var(--gh-font-secondary); }
`;
const OutcomeRow = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--gh-size-24)), 1fr));
  column-gap: var(--gh-spacing-2);
`;
const GoalRow = styled(OutcomeRow)`
  grid-template-columns: repeat(2, minmax(0, 1fr));
  &[hidden] { display: none; }
`;
const TeamGroups = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--gh-size-44)), 1fr));
  gap: var(--gh-spacing-2);
`;
const SideHeader = styled(FamilyHeader)`
  font-size: var(--gh-font-secondary);
  strong {
    color: ${({ theme }) => theme.color.mutedText};
    font-weight: ${({ theme }) => theme.typography.weight.bold};
  }
  span { color: ${({ theme }) => theme.color.mutedText}; }
`;

const matchGoalRows = [total15SlipSelections, marketSelections["total-goals"],
  ...additionalSlipGoalMarkets.filter(({ metric }) => metric === "total").map(({ over, under }) => [over, under] as const)];
const teamGoalRows = slipTeamGoalSides.map((side) => ({
  side,
  rows: additionalSlipGoalMarkets.filter(({ metric }) => metric === side).map(({ over, under }) => [over, under] as const),
}));

type SelectedOutcomes = NonNullable<SlipCriteria["outcomes"]>;

const teamGoalLabel = (messages: Messages, side: SlipTeamGoalSide) => marketDisplayName(messages, { market: "team-goals", scope: side });

function isSideSelection(side: SlipTeamGoalSide, selection: SlipMarketSelection) {
  const choices: readonly SlipMarketSelection[] = slipTeamGoalSelections(side);
  return choices.includes(selection);
}

function isAutomatic(family: SlipMarketFamily, outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  return family === "team-goals"
    ? slipTeamGoalSides.every(side => slipTeamGoalMode(outcomes[family], automaticTeamGoals, side) === "automatic")
    : !outcomes[family]?.length;
}

export function allSlipMarketsAutomatic(markets: readonly SlipMarketFamily[], outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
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

export function SlipMarketFilterFields({ messages, matches, enhanced, selectedMarkets, outcomes, automaticTeamGoals, invalidField, errorId,
  onMarketToggle, onOutcomesChange, onTeamGoalsChange }: Readonly<{
  messages: Messages;
  matches: MarketFilterMatches | null;
  enhanced: boolean;
  selectedMarkets: readonly SlipMarketFamily[];
  outcomes: SelectedOutcomes;
  automaticTeamGoals: readonly SlipTeamGoalSide[];
  invalidField: string | undefined;
  errorId: string;
  onMarketToggle: (family: SlipMarketFamily) => void;
  onOutcomesChange: (family: SlipMarketFamily, values: readonly SlipMarketSelection[]) => void;
  onTeamGoalsChange: (values: readonly SlipMarketSelection[], automaticSides: readonly SlipTeamGoalSide[]) => void;
}>) {
  const automatic = messages.text("slips.automatic");
  // Preserve the untouched side when a native GET switches the other side to manual.
  const submittedAutomaticSides = enhanced || !isAutomatic("team-goals", outcomes, automaticTeamGoals) ? automaticTeamGoals : slipTeamGoalSides;

  function changeTeamSide(side: SlipTeamGoalSide, next: readonly SlipMarketSelection[]) {
    const selected = outcomes["team-goals"] ?? [];
    const retained = selected.filter(value => !isSideSelection(side, value));
    const automaticSides = slipTeamGoalSides.filter(team => team === side ? next.length === 0
      : slipTeamGoalMode(selected, automaticTeamGoals, team) === "automatic");
    const selections = [...retained, ...next];
    const allAutomatic = !selections.length && automaticSides.length === slipTeamGoalSides.length;
    onTeamGoalsChange(selections, allAutomatic ? [] : automaticSides);
  }

  return <MarketFields data-criteria-field="markets"
    hidden={matches !== null && matches.families.size === 0 && matches.outcomes.size === 0}
    aria-describedby={invalidField === "markets" || invalidField === "outcomes" ? errorId : undefined}>
    <VisuallyHidden as="legend">{messages.text("slips.accordion.markets")}</VisuallyHidden>
    {slipMarketFamilies.map((family) => {
      const enabled = selectedMarkets.includes(family), label = slipMarketFamilyLabel(messages, family);
      const selected: readonly SlipMarketSelection[] = outcomes[family] ?? [];
      const visible = matches?.outcomes.get(family);
      const name = `picks.${family}`;
      const renderChoice = (selection: SlipMarketSelection, side?: SlipTeamGoalSide) => {
        const context = slipMarketDisplayContext(family, selection);
        const optionLabel = marketDisplayPick(messages, selection, context);
        return <MarketFilterChoice key={selection} hidden={visible !== undefined && !visible.has(selection)}>
          <input type="checkbox" name={name} value={selection} checked={enabled && selected.includes(selection)}
            aria-label={side ? `${marketDisplayName(messages, context)}: ${optionLabel}` : undefined} onChange={event => {
              const checked = event.currentTarget.checked;
              const current = side ? selected.filter(value => isSideSelection(side, value)) : selected;
              const next = checked ? [...current, selection] : current.filter(value => value !== selection);
              if (side) changeTeamSide(side, next);
              else onOutcomesChange(family, next);
            }} />
          {optionLabel}
        </MarketFilterChoice>;
      };
      const renderPair = (row: readonly [SlipMarketSelection, SlipMarketSelection], side?: SlipTeamGoalSide) =>
        <GoalRow key={row[0]} hidden={visible !== undefined && !row.some((selection) => visible.has(selection))}>
          {row.map(selection => renderChoice(selection, side))}
        </GoalRow>;
      const automaticButton = (market: string, active: boolean, select: () => void) => enhanced &&
        <AutomaticButton type="button" variant="quiet" aria-label={messages.text("slips.marketAutomaticLabel", { market })}
          aria-pressed={enabled && active} disabled={!enabled} onClick={() => { if (!active) select(); }}>
          {automatic}
        </AutomaticButton>;

      return <Family key={family} data-market-family={family} hidden={matches !== null && !matches.families.has(family) && !visible}>
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
        <FamilyHeader>
          <MarketFilterChoice>
            <input type="checkbox" name="markets" value={family} checked={enabled} onChange={() => onMarketToggle(family)}
              aria-invalid={invalidField === "markets" || undefined} />
            {label}
          </MarketFilterChoice>
          {automaticButton(label, isAutomatic(family, outcomes, automaticTeamGoals), () => {
            if (family === "team-goals") onTeamGoalsChange([], []);
            else onOutcomesChange(family, []);
          })}
        </FamilyHeader>
        <Outcomes disabled={enhanced && !enabled} aria-invalid={invalidField === "outcomes" || undefined}
          aria-describedby={invalidField === "outcomes" ? errorId : undefined}>
          <VisuallyHidden as="legend">{messages.text("slips.outcomeLabel", { market: label })}</VisuallyHidden>
          {family === "total-goals" ? matchGoalRows.map((row) => renderPair(row)) : family === "team-goals"
            ? <TeamGroups>
              {enabled && !!submittedAutomaticSides?.length && <input type="hidden" name="auto.team-goals" value={submittedAutomaticSides.join(",")} />}
              {teamGoalRows.map(({ side, rows }) => {
                const team = teamGoalLabel(messages, side);
                const mode = slipTeamGoalMode(selected, automaticTeamGoals, side);
                return <MarketFields key={side} hidden={visible !== undefined && !rows.some(row => row.some(selection => visible.has(selection)))}>
                  <VisuallyHidden as="legend">{team}</VisuallyHidden>
                  <SideHeader>
                    <strong aria-hidden="true">{team}</strong>
                    {enhanced && enabled && mode === "excluded" && <span>{messages.text("slips.marketExcluded")}</span>}
                    {automaticButton(team, mode === "automatic", () => changeTeamSide(side, []))}
                  </SideHeader>
                  {rows.map(row => renderPair(row, side))}
                </MarketFields>;
              })}
            </TeamGroups>
            : <OutcomeRow>{slipMarketSelections[family].map((selection) => renderChoice(selection))}</OutcomeRow>}
        </Outcomes>
      </Family>;
    })}
  </MarketFields>;
}
