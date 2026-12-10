"use client";

import type { ReactNode } from "react";
import styled from "styled-components";
import { CatalogueMarketPicker, MarketPickerStatus } from "@/components/ui/catalogue-market-picker";
import { MarketFilterCategory, MarketFilterChoice, MarketFilterChoices, MarketFilterGoalRow, MarketFilterTeam, MarketFilterTeamGroups,
  marketAllCheck } from "@/components/ui/market-filter-dialog";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { matchesMarketPicksForGroup } from "@/domain/feed-market-chooser";
import { feedMarketPickId, type FeedMarketPick } from "@/domain/feed-market-picks";
import { slipMarketFamilyLabel } from "@/domain/market-filter-search";
import { activeSlipMarketOutcomes, type SlipMarketFilterDraft } from "@/domain/slip-market-filter-draft";
import { marketSelections } from "@/domain/markets";
import { marketDisplayName, marketDisplayPick } from "@/domain/prediction-label";
import { slipMarketDisplayContext } from "@/domain/slip-market-display";
import type { SlipCriteria } from "@/domain/slip-builder";
import { additionalSlipGoalMarkets, canonicalSlipOutcome, slipMarketHasVerifiedBinding, slipMarketFamilies, slipMarketSelections, total15SlipSelections,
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
type SlipPickerChoice = { family: SlipMarketFamily; side?: SlipTeamGoalSide; selection: SlipMarketSelection };
const slipPickerChoices = new Map<FeedMarketPick, SlipPickerChoice>(slipMarketFamilies.flatMap(family =>
  (slipMarketHasVerifiedBinding(family) ? slipMarketSelections[family] : []).flatMap(selection => {
    const identity = canonicalSlipOutcome(family, selection);
    const id = identity && feedMarketPickId(identity.marketKey, identity.pickKey);
    const side = family === "team-goals" ? slipTeamGoalSides.find(value => slipTeamGoalSelections(value).includes(selection)) : undefined;
    return id ? [[id, { family, selection, ...(side && { side }) }] as const] : [];
  })));

type SelectedOutcomes = NonNullable<SlipCriteria["outcomes"]>;

const teamGoalLabel = (messages: Messages, side: SlipTeamGoalSide) => marketDisplayName(messages, { market: "team-goals", scope: side });

function isAutomatic(family: SlipMarketFamily, outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  return family === "team-goals"
    ? slipTeamGoalSides.every(side => slipTeamGoalMode(outcomes[family], automaticTeamGoals, side) === "automatic")
    : !outcomes[family]?.length;
}

function allSlipMarketsAutomatic(markets: readonly SlipMarketFamily[], outcomes: SelectedOutcomes, automaticTeamGoals?: readonly SlipTeamGoalSide[]) {
  return slipMarketFamilies.filter(slipMarketHasVerifiedBinding).every(family => markets.includes(family) && isAutomatic(family, outcomes, automaticTeamGoals));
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

/** Retain the same field names and team-side inputs when JavaScript cannot enhance the form. */
function NativeSlipMarketFields({ messages, draft, invalidField, errorId, onMarketToggle, onOutcomesChange }: Readonly<{
  messages: Messages;
  draft: SlipMarketFilterDraft;
  invalidField: string | undefined;
  errorId: string;
  onMarketToggle: (family: SlipMarketFamily) => void;
  onOutcomesChange: (family: SlipMarketFamily, values: readonly SlipMarketSelection[], checked: boolean, side?: SlipTeamGoalSide) => void;
}>) {
  const { markets, automatic, automaticTeamGoals } = draft;
  const activeOutcomes = activeSlipMarketOutcomes(draft);
  // Preserve the untouched side when a native GET switches the other side to manual.
  const nativeAutomaticSides = automatic.includes("team-goals") ? slipTeamGoalSides : automaticTeamGoals;

  return <MarketFields data-criteria-field="markets" aria-invalid={invalidField === "outcomes" || undefined}
    aria-describedby={invalidField === "markets" || invalidField === "outcomes" ? errorId : undefined}>
    <VisuallyHidden as="legend">{messages.text("slips.accordion.markets")}</VisuallyHidden>
    {slipMarketFamilies.filter(slipMarketHasVerifiedBinding).map((family) => {
      const enabled = markets.includes(family);
      const selected = new Set(activeOutcomes[family]);
      const renderChoice = (selection: SlipMarketSelection, side?: SlipTeamGoalSide) => {
        const context = slipMarketDisplayContext(family, selection);
        const optionLabel = marketDisplayPick(messages, selection, context);
        return <MarketFilterChoice key={selection}>
          <input type="checkbox" name={`picks.${family}`} value={selection}
            checked={selected.has(selection)}
            aria-label={side ? `${marketDisplayName(messages, context)}: ${optionLabel}` : undefined}
            onChange={event => onOutcomesChange(family, [selection], event.currentTarget.checked, side)} />
          {optionLabel}
        </MarketFilterChoice>;
      };
      const renderPair = (row: readonly [SlipMarketSelection, SlipMarketSelection], side?: SlipTeamGoalSide) =>
        <MarketFilterGoalRow key={row[0]}>
          {row.map(selection => renderChoice(selection, side))}
        </MarketFilterGoalRow>;

      return <MarketFilterCategory key={family} messages={messages} family={family}
        enabled={{ name: "markets", value: family, checked: enabled, onChange: () => onMarketToggle(family),
          "aria-invalid": invalidField === "markets" || undefined }}>
        {family === "total-goals" ? matchGoalRows.map(row => renderPair(row)) : family === "team-goals"
          ? <MarketFilterTeamGroups>
            {enabled && nativeAutomaticSides.length > 0 &&
              <input type="hidden" name="auto.team-goals" value={nativeAutomaticSides.join(",")} />}
            {teamGoalRows.map(({ side, rows }) => {
              const label = teamGoalLabel(messages, side);
              return <MarketFilterTeam key={side} label={label}>
                {rows.map(row => renderPair(row, side))}
              </MarketFilterTeam>;
            })}
          </MarketFilterTeamGroups>
          : <MarketFilterChoices>{slipMarketSelections[family].map(selection => renderChoice(selection))}</MarketFilterChoices>}
      </MarketFilterCategory>;
    })}
  </MarketFields>;
}

export function SlipMarketPickerDialog({ id, locale, messages, open, enhanced, draft, activeOutcomes, error, invalidField, errorId,
  onMarketToggle, onAutomaticChange, onOutcomesChange, onReset, onApply, onCancel }: Readonly<{
  id: string; locale: string; messages: Messages; open: boolean; enhanced: boolean; draft: SlipMarketFilterDraft; activeOutcomes: SelectedOutcomes;
  error?: ReactNode; invalidField: string | undefined; errorId: string;
  onMarketToggle: (family: SlipMarketFamily) => void;
  onAutomaticChange: (family: SlipMarketFamily, checked: boolean, side?: SlipTeamGoalSide) => void;
  onOutcomesChange: (family: SlipMarketFamily, values: readonly SlipMarketSelection[], checked: boolean, side?: SlipTeamGoalSide) => void;
  onReset: () => void; onApply: () => void; onCancel: () => void;
}>) {
  const selectedIds = [...slipPickerChoices].filter(([, { family, selection }]) => activeOutcomes[family]?.includes(selection))
    .map(([id]) => id);
  const invalid = invalidField === "markets" || invalidField === "outcomes";
  return <CatalogueMarketPicker id={id} locale={locale} open={enhanced && open} selectedIds={selectedIds} status={error}
    invalid={invalid || undefined} describedBy={invalid ? errorId : undefined}
    onReset={onReset} onApply={onApply} onCancel={onCancel} pickDisabled={id => !slipPickerChoices.has(id)}
    onPick={(id, checked) => {
      const pick = slipPickerChoices.get(id);
      if (pick) onOutcomesChange(pick.family, [pick.selection], checked, pick.side);
    }}
    groupModes={group => {
      const choices = matchesMarketPicksForGroup(group).flatMap(id => slipPickerChoices.get(id) ?? []);
      const first = choices[0];
      if (!first) return { all: unpricedMode, automatic: unpricedMode };
      const { family, side } = first, selections = choices.map(({ selection }) => selection);
      const automatic = draft.markets.includes(family) &&
        (draft.automatic.includes(family) || (side !== undefined && draft.automaticTeamGoals.includes(side)));
      return {
        all: { checked: marketAllCheck(selections, new Set(activeOutcomes[family])),
          onChange: checked => onOutcomesChange(family, selections, checked, side) },
        automatic: { checked: automatic, onChange: checked => onAutomaticChange(family, checked, side) },
      };
    }}
    unavailableNote={<MarketPickerStatus>{messages.text("slips.unpricedMarkets")}</MarketPickerStatus>}
    fallback={!enhanced && <>{error}<NativeSlipMarketFields {...{ messages, draft, invalidField, errorId, onMarketToggle, onOutcomesChange }} /></>} />;
}
