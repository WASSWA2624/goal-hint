import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, isSupportedRegulationGoalMarket, registeredForecastGoalMarkets } from "./goal-market-definitions.ts";
import { marketRegistry, type RegisteredMarketFamily } from "./market-registry.ts";
import type { GoalMarketDefinition, GoalMarketPeriod, GoalRule } from "./score-distribution-markets.ts";

export { binaryGoalLines as regulationBinaryGoalLines } from "./goal-market-lines.ts";

export type PredictionPickDefinition = Readonly<{
  marketKey: string;
  pickKey: string;
  family: RegisteredMarketFamily;
  period: GoalMarketPeriod;
  line: number | null;
  side: "home" | "away" | null;
  label: string;
  rule: GoalRule;
  definition: GoalMarketDefinition;
}>;

function pickScope(rule: GoalRule): Pick<PredictionPickDefinition, "line" | "side"> {
  const line = "line" in rule ? rule.line : "homeHandicap" in rule ? rule.homeHandicap : null;
  const subject = "team" in rule ? rule.team : "metric" in rule ? rule.metric : "result" in rule ? rule.result : null;
  return { line, side: subject === "home" || subject === "away" ? subject : null };
}

/** Fixed market instances from the forecast registry, independent of fixture offers and model availability. */
export const predictionPickCatalogue: readonly PredictionPickDefinition[] = Object.freeze(
  registeredForecastGoalMarkets(COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE).flatMap(({ family, definition }) =>
    definition.selections.map(({ key, label, rule }) => Object.freeze({
      marketKey: definition.key, pickKey: key, family, period: definition.period, label, rule, definition, ...pickScope(rule),
    }))),
);

export const supportedPredictionPicks = Object.freeze(predictionPickCatalogue.filter(({ marketKey }) =>
  isSupportedRegulationGoalMarket(marketKey)));

const pickByKey = new Map(predictionPickCatalogue.map((pick) => [`${pick.marketKey}~${pick.pickKey}`, pick]));

export function predictionPickDefinition(marketKey: string, pickKey: string): PredictionPickDefinition | null {
  return pickByKey.get(`${marketKey}~${pickKey}`) ?? null;
}

/** These families remain registered, with no fixed independently modeled picks to enumerate. */
export const predictionCatalogueModelGaps = Object.freeze(
  (Object.keys(marketRegistry) as RegisteredMarketFamily[]).flatMap((family) => {
    const model = marketRegistry[family].models;
    return model.basis === "unsupported" ? [{ family, reason: model.reason, evidence: model.evidence }] : [];
  }),
);
