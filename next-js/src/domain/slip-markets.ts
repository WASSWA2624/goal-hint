import { isMarketFamily, marketSelections, type MarketSelection } from "./markets.ts";
import { canonicalLegacyForecastSelection, legacyForecastMarketKey } from "./legacy-goal-market-identities.ts";
import { z } from "zod";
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

export const slipMarketFamilies = [...publicPolicy.markets, "team-goals"] as const;
export const slipMarketFamilySchema = z.enum(slipMarketFamilies);
export type SlipMarketFamily = typeof slipMarketFamilies[number];
const additionalMatchSelections = additionalMatchGoalMarkets.flatMap(({ over, under }) => [over, under]);
const teamSelections = teamGoalMarkets.flatMap(({ over, under }) => [over, under]);
export type SlipMarketSelection = MarketSelection | Total15SlipSelection | typeof additionalMatchSelections[number] | typeof teamSelections[number];
export const slipMarketSelections = {
  ...marketSelections,
  "total-goals": [...marketSelections["total-goals"], ...total15SlipSelections, ...additionalMatchSelections],
  "team-goals": teamSelections,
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

export function automaticSlipGroup(family: SlipMarketFamily, selection: SlipMarketSelection,
  criteria: Parameters<typeof allowedSlipMarketOutcomes>[1]): SlipMarketFamily | SlipTeamGoalSide | null {
  if (family !== "team-goals") return criteria.outcomes?.[family] === undefined ? family : null;
  const side = selection.startsWith("home-") ? "home" : "away";
  return slipTeamGoalMode(criteria.outcomes?.[family], criteria.automaticTeamGoals, side) === "automatic" ? side : null;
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
const additionalByKey = new Map<string, AdditionalSlipGoalMarket>(additionalSlipGoalMarkets.map((market) => [market.key, market]));
const additionalBySelection = new Map<string, AdditionalSlipGoalMarket>(additionalSlipGoalMarkets.flatMap((market) => [
  [market.over, market] as const, [market.under, market] as const,
]));

export const additionalSlipGoalMarket = (key: string) => additionalByKey.get(key);
export const additionalSlipGoalSelection = (selection: unknown) => typeof selection === "string" ? additionalBySelection.get(selection) : undefined;
export function isSlipGoalExtensionSelection(selection: unknown) {
  return isTotal15SlipSelection(selection) || additionalSlipGoalSelection(selection) !== undefined;
}

export function total15Direction(selection: Total15SlipSelection): "over" | "under" {
  return selection === "over-1.5" ? "over" : "under";
}

export function canonicalSlipOutcome(family: SlipMarketFamily, selection: SlipMarketSelection) {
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
    key: AdditionalSlipGoalMarketKey;
    source: SlipTotal15Forecast["source"];
    probabilities: Readonly<Record<"over" | "under", number>>;
  }>[];
}>;

export function matchesSlipForecast(left: SlipForecastReference, right: SlipForecastReference): boolean {
  return left.cycleId === right.cycleId && left.revisionId === right.revisionId && left.publishedAt === right.publishedAt;
}
