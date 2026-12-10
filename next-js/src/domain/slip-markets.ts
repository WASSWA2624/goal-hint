import { isMarketFamily, marketSelections, type MarketSelection } from "./markets.ts";
import { canonicalLegacyForecastSelection, legacyForecastMarketKey } from "./legacy-goal-market-identities.ts";
import { z } from "zod";
import { doubleChanceTotal25MarketKey, resultTotal25MarketKey, supportedRegulationGoalMarkets } from "./goal-market-definitions.ts";
import { combinationOddsBinding } from "./odds-markets.ts";
import { binaryGoalLines } from "./goal-market-lines.ts";
import { publicPolicy } from "./public-policy.ts";
import type { SlipForecastReference } from "./slip-forecast-reference.ts";

export const total15SlipSelections = ["over-1.5", "under-1.5"] as const;
export type Total15SlipSelection = typeof total15SlipSelections[number];
// Keep existing bookmark and preset ordering while adding the outer lines.
const newLines = binaryGoalLines.filter((line) => line < 1.5 || line > 5.5);
const additionalMatchLines = [...binaryGoalLines.filter((line) => line > 2.5 && line <= 5.5), ...newLines];
const teamLines = [1.5, 2.5, ...additionalMatchLines] as const;
export const slipTeamGoalSides = ["home", "away"] as const;
export type SlipTeamGoalSide = typeof slipTeamGoalSides[number];
const additionalMatchGoalMarkets = additionalMatchLines.map((line) => ({ family: "total-goals", metric: "total", line,
  key: `goal:full-time:totals:total:${line}:binary`, over: `over-${line}`, under: `under-${line}` } as const));
const teamGoalMarkets = slipTeamGoalSides.flatMap((metric) => teamLines.map((line) => ({ family: "team-goals", metric, line,
  key: `goal:full-time:totals:${metric}:${line}:binary`, over: `${metric}-over-${line}`, under: `${metric}-under-${line}` } as const)));
export const additionalSlipGoalMarkets = [...additionalMatchGoalMarkets, ...teamGoalMarkets] as const;

const combinationKeys = {
  "result-total-2.5": resultTotal25MarketKey,
  "double-chance-total-2.5": doubleChanceTotal25MarketKey,
} as const;
export type SlipCombinationFamily = keyof typeof combinationKeys;
type CombinationKey = typeof combinationKeys[SlipCombinationFamily];
const supportedDefinitions = new Map(supportedRegulationGoalMarkets.map(({ definition }) => [definition.key, definition]));
export const slipCombinationMarkets = (Object.keys(combinationKeys) as SlipCombinationFamily[]).map(family => {
  const key = combinationKeys[family], definition = supportedDefinitions.get(key)!;
  return { family, key, definition, selections: definition.selections.map(selection => selection.key) };
});
export const slipCombinationMarket = (family: string) => slipCombinationMarkets.find(market => market.family === family);
export const slipMarketFamilies = [...publicPolicy.markets, "team-goals", "result-total-2.5", "double-chance-total-2.5"] as const;
export function slipMarketHasVerifiedBinding(family: SlipMarketFamily): boolean {
  const combination = slipCombinationMarket(family);
  return !combination || combination.selections.some(pick => combinationOddsBinding(combination.key, pick));
}
export const slipMarketFamilySchema = z.enum(slipMarketFamilies);
export type SlipMarketFamily = typeof slipMarketFamilies[number];
const additionalMatchSelections = additionalMatchGoalMarkets.flatMap(({ over, under }) => [over, under]);
const teamSelections = teamGoalMarkets.flatMap(({ over, under }) => [over, under]);
type CombinationPick = `${"home" | "draw" | "away" | "home-draw" | "draw-away" | "home-away"}-${"over" | "under"}`;
export type SlipMarketSelection = MarketSelection | Total15SlipSelection | typeof additionalMatchSelections[number] | typeof teamSelections[number] | CombinationPick;
export const slipMarketSelections = {
  ...marketSelections,
  "total-goals": [...marketSelections["total-goals"], ...total15SlipSelections, ...additionalMatchSelections],
  "team-goals": teamSelections,
  "result-total-2.5": slipCombinationMarket("result-total-2.5")!.selections as readonly CombinationPick[],
  "double-chance-total-2.5": slipCombinationMarket("double-chance-total-2.5")!.selections as readonly CombinationPick[],
} as const;

const teamSelectionsBySide = {
  home: teamSelections.filter((selection) => selection.startsWith("home-")),
  away: teamSelections.filter((selection) => selection.startsWith("away-")),
} as const;

export function slipTeamGoalSelections(side: SlipTeamGoalSide): readonly SlipMarketSelection[] {
  return teamSelectionsBySide[side];
}

export function slipTeamGoalMode(outcomes: readonly SlipMarketSelection[] | undefined,
  automaticTeamGoals: readonly SlipTeamGoalSide[] | undefined, side: SlipTeamGoalSide): "automatic" | "manual" | "excluded" {
  if (automaticTeamGoals?.includes(side) || !outcomes?.length && !automaticTeamGoals?.length) return "automatic";
  return outcomes?.some((selection) => selection.startsWith(`${side}-`)) ? "manual" : "excluded";
}

export function allowedSlipMarketOutcomes(family: SlipMarketFamily, criteria: Readonly<{
  outcomes?: Readonly<Partial<Record<SlipMarketFamily, readonly SlipMarketSelection[]>>>;
  automaticTeamGoals?: readonly SlipTeamGoalSide[];
}>): readonly SlipMarketSelection[] {
  const choices = criteria.outcomes?.[family], automaticSides = criteria.automaticTeamGoals;
  if (family !== "team-goals" || !automaticSides?.length) return choices ?? slipMarketSelections[family];
  return slipMarketSelections[family].filter((selection) => choices?.includes(selection) ||
    automaticSides.some((side) => selection.startsWith(`${side}-`)));
}

const teamOutcomeMaximumLength = teamSelections.join(",").length;
export const slipMarketOutcomeMaximumLength = (family: SlipMarketFamily) => family === "team-goals" ? teamOutcomeMaximumLength : 256;

export function isSlipMarketFamily(family: unknown): family is SlipMarketFamily {
  return typeof family === "string" && Object.hasOwn(slipMarketSelections, family);
}

export function isTotal15SlipSelection(selection: unknown): selection is Total15SlipSelection {
  return total15SlipSelections.some((outcome) => outcome === selection);
}

export function isSlipMarketSelection(family: unknown, selection: unknown): selection is SlipMarketSelection {
  return isSlipMarketFamily(family) && (slipMarketSelections[family] as readonly unknown[]).includes(selection);
}

export type AdditionalSlipGoalMarket = typeof additionalSlipGoalMarkets[number];
export type AdditionalSlipGoalMarketKey = AdditionalSlipGoalMarket["key"];
export type SlipGoalExtensionKey = AdditionalSlipGoalMarketKey | CombinationKey;
const additionalByKey = new Map<string, AdditionalSlipGoalMarket>(additionalSlipGoalMarkets.map((market) => [market.key, market]));
const additionalBySelection = new Map<string, AdditionalSlipGoalMarket>(additionalSlipGoalMarkets.flatMap((market) => [
  [market.over, market] as const, [market.under, market] as const,
]));

export const additionalSlipGoalMarket = (key: string) => additionalByKey.get(key);
export const additionalSlipGoalSelection = (selection: unknown) => typeof selection === "string" ? additionalBySelection.get(selection) : undefined;
export function slipGoalExtension(key: string) {
  const combination = slipCombinationMarkets.find(market => market.key === key);
  if (combination) return { family: combination.family, key: combination.key,
    selections: slipMarketSelections[combination.family], picks: combination.selections, totalProbability: combination.family === "result-total-2.5" ? 1 : 2 };
  const total = additionalSlipGoalMarket(key);
  return total ? { family: total.family, key: total.key, selections: [total.over, total.under] as const,
    picks: ["over", "under"] as const, totalProbability: 1 } : undefined;
}
export const slipGoalExtensions = [...additionalSlipGoalMarkets, ...slipCombinationMarkets].map(({ key }) => slipGoalExtension(key)!);

export function isSlipGoalExtensionSelection(selection: unknown) {
  return isTotal15SlipSelection(selection) || additionalSlipGoalSelection(selection) !== undefined ||
    typeof selection === "string" && slipCombinationMarkets.some(market => market.selections.includes(selection));
}

export function total15Direction(selection: Total15SlipSelection): "over" | "under" {
  return selection === "over-1.5" ? "over" : "under";
}

export function slipGoalExtensionOutcome(family: SlipMarketFamily, selection: SlipMarketSelection) {
  const outcome = canonicalSlipOutcome(family, selection);
  const market = outcome ? slipGoalExtension(outcome.marketKey) : undefined;
  return outcome && market ? { marketKey: market.key, pickKey: outcome.pickKey } : null;
}

export function canonicalSlipOutcome(family: SlipMarketFamily, selection: SlipMarketSelection) {
  const combination = slipCombinationMarket(family);
  if (combination?.selections.includes(selection)) return { marketKey: combination.key, pickKey: selection };
  const extension = additionalSlipGoalSelection(selection);
  if (extension?.family === family) return { marketKey: extension.key, pickKey: selection === extension.over ? "over" : "under" };
  if (family === "total-goals" && isTotal15SlipSelection(selection)) {
    return { marketKey: "goal:full-time:totals:total:1.5:binary", pickKey: total15Direction(selection) };
  }
  if (isMarketFamily(family)) {
    const pickKey = canonicalLegacyForecastSelection(family, selection);
    if (pickKey) return { marketKey: legacyForecastMarketKey(family), pickKey };
  }
  return null;
}

/** The two complementary probabilities are from the same sealed goal-model revision. */
export type SlipTotal15Forecast = Readonly<{
  reference: SlipForecastReference;
  source: "ai-score-distribution" | "local-poisson";
  probabilities: Readonly<Record<Total15SlipSelection, number>>;
}>;

export type SlipAdditionalGoalForecast = Readonly<{
  reference: SlipForecastReference;
  markets: readonly Readonly<{
    key: SlipGoalExtensionKey;
    source: SlipTotal15Forecast["source"];
    probabilities: Readonly<Record<string, number>>;
  }>[];
}>;

export function matchesSlipForecast(left: SlipForecastReference, right: SlipForecastReference): boolean {
  return left.cycleId === right.cycleId && left.revisionId === right.revisionId && left.publishedAt === right.publishedAt;
}
