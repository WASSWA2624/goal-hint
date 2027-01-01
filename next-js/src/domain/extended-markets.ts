import { z } from "zod";
import { bookmakerOddsId, oddsDisplayText } from "./bookmaker-odds.ts";
import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, goalDefinitionsForLocalFirstProfile } from "./goal-market-definitions.ts";
import { featuredExpectedReturnSchema, featuredNetReturnSchema, localFeaturedQuoteSchema } from "./local-featured-decision.ts";
import { parseDecimalOdds } from "./odds.ts";
import { marketSources } from "./markets.ts";
import { publicPolicy } from "./public-policy.ts";

export const total15MarketKey = "goal:full-time:totals:total:1.5:binary" as const;
export const total15Selections = ["over", "under"] as const;

export const extendedMarketSources = ["ai-score-distribution", "local-poisson", "market-implied"] as const;
export type ExtendedMarketSource = typeof extendedMarketSources[number];
export const extendedMarketSourceLabels = {
  "ai-score-distribution": "AI score distribution", "local-poisson": "Local Engine", "market-implied": "Market-implied",
} as const;
export const extendedSettlementStatuses = ["correct", "incorrect", "half-win", "half-loss", "push", "pending", "void", "unavailable"] as const;
export type ExtendedSettlementStatus = typeof extendedSettlementStatuses[number];
export const settledExtendedStatuses = ["correct", "incorrect", "half-win", "half-loss", "push"] as const;
export function featuredSettlementTone(status: ExtendedSettlementStatus) {
  return status === "half-win" ? "correct" : status === "half-loss" ? "incorrect" : status === "push" ? "void" : status;
}
const text = z.string().min(1).refine((value) => value === value.trim() && !/[\p{Cc}<>]/u.test(value));
const label = text.max(128), selectionLabel = text.max(512);
const probability = z.number().finite().min(0).max(1);
const outcomes = z.strictObject({ win: probability, "half-win": probability, push: probability, "half-loss": probability, loss: probability });
const forecastOnlyReasonSchema = z.enum(["odds-not-permitted", "no-verified-odds", "no-comparable-quote", "no-qualifying-outcome"]);
const standardFeaturedPrice = parseDecimalOdds("1.10")!.scaled;
const featuredPredictionFields = z.strictObject({ key: label, family: z.enum(publicPolicy.markets),
  label, code: label.max(16).nullable(), selection: label.max(64), selectionLabel, probability,
  confidence: z.number().int().min(0).max(100).optional(),
  odds: z.string().refine((price) => parseDecimalOdds(price) !== null).nullable(), source: z.enum(marketSources),
  regionalBookmaker: z.string().min(1).max(100).optional(),
  pricedFallback: z.literal(true).optional(),
  tier: z.enum(["standard", "priced-fallback", "forecast-only"]).optional(), forecastOnlyReason: forecastOnlyReasonSchema.optional(),
  featuredQuote: localFeaturedQuoteSchema.optional(), featuredExpectedNetReturn: featuredNetReturnSchema.optional(),
  settlementStatus: z.enum(extendedSettlementStatuses).optional(),
});
function qualifyingQuoteCoherent({ tier, forecastOnlyReason, featuredQuote, featuredExpectedNetReturn, odds, source, confidence,
  pricedFallback, regionalBookmaker }: z.infer<typeof featuredPredictionFields>) {
  if (regionalBookmaker) return source === "local-engine" && odds !== null && confidence !== undefined &&
    !featuredQuote && !pricedFallback && !tier && !forecastOnlyReason && !featuredExpectedNetReturn;
  if (pricedFallback) return !!featuredQuote && odds === featuredQuote.decimal &&
    featuredQuote.snapshotId === undefined && featuredQuote.receiptId === undefined &&
    (source === "local-engine" || confidence === undefined) && tier === undefined &&
    forecastOnlyReason === undefined && featuredExpectedNetReturn === undefined;
  if (tier === "forecast-only") return source === "local-engine" && odds === null && forecastOnlyReason !== undefined &&
    featuredQuote === undefined && featuredExpectedNetReturn === undefined;
  if (forecastOnlyReason !== undefined) return false;
  if (featuredQuote === undefined) return tier === undefined && featuredExpectedNetReturn === undefined;
  if (source !== "local-engine" || odds !== featuredQuote.decimal || featuredExpectedNetReturn === undefined) return false;
  if (confidence !== undefined) return tier === undefined;
  const standard = parseDecimalOdds(odds)!.scaled >= standardFeaturedPrice && featuredExpectedReturnSchema.safeParse(featuredExpectedNetReturn).success;
  return tier === "priced-fallback" ? !standard : standard;
}

/** Return the exact saved edge only when the displayed price itself clears the 5% badge threshold. */
export function featuredPriceValue(pick: FeaturedPrediction | null | undefined, displayedPrice: string | null | undefined): string | null {
  const value = pick?.featuredExpectedNetReturn, quote = pick?.featuredQuote;
  if (!quote || !displayedPrice || parseDecimalOdds(displayedPrice)?.text !== quote.decimal ||
    !value || !featuredExpectedReturnSchema.safeParse(value).success) return null;
  const [whole, fraction = ""] = value.split(".");
  return whole !== "0" || fraction.padEnd(2, "0").slice(0, 2) >= "05" ? value : null;
}
export const featuredPredictionSchema = featuredPredictionFields.refine(qualifyingQuoteCoherent);
export type FeaturedPrediction = Readonly<z.infer<typeof featuredPredictionSchema>>;
const observationInstant = z.number().int().nonnegative().max(253_402_300_799_999);
export const retrospectivePredictionSchema = featuredPredictionFields.extend({
  source: z.literal("local-engine"),
  historicalOdds: z.strictObject({ bookmakerId: bookmakerOddsId, bookmakerName: oddsDisplayText(128).nullable(),
    observedAt: observationInstant, providerUpdatedAt: observationInstant.nullable(),
  }).refine(({ observedAt, providerUpdatedAt }) => providerUpdatedAt === null || providerUpdatedAt <= observedAt).optional(),
}).refine((pick) => !pick.pricedFallback && qualifyingQuoteCoherent(pick) && (pick.odds !== null) === (pick.historicalOdds !== undefined));
export type RetrospectivePrediction = Readonly<z.infer<typeof retrospectivePredictionSchema>>;
export type FeaturedGoalMarket = Pick<PublicExtendedMarket, "key" | "label" | "code" | "source" | "selections">;

/** Additive public contract. Model events and normalized bookmaker prices retain distinct meanings. */
const publicFields = {
  key: z.string().regex(/^(?:goal|implied):[a-z0-9:._-]{1,122}$/u), label, code: label.max(16),
  period: z.enum(["full-time", "half-time", "second-half"]), ruleVersion: label,
  source: z.enum(extendedMarketSources), sourceLabel: z.enum(extendedMarketSourceLabels),
  probabilityBasis: z.enum(["model-event", "model-positive-payout", "normalized-bookmaker-price", "conditional-payout-price"]),
  selection: label.max(64), selectionLabel, selectedProbability: probability,
  result: z.strictObject({ status: z.enum(extendedSettlementStatuses), reason: label,
    correctedAt: z.number().int().nonnegative().nullable() }),
};
const localRegulationScoreMarketKeys = new Set(goalDefinitionsForLocalFirstProfile(COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE).map(({ key }) => key));
function sourceCoherent(market: z.infer<z.ZodObject<typeof publicFields>>): boolean {
  const model = market.source !== "market-implied";
  if (market.source === "local-poisson" && !/^goal:[^:]+:(?:totals|exact-count|count-range|odd-even):/u.test(market.key) &&
    !localRegulationScoreMarketKeys.has(market.key)) return false;
  return market.key.split(":")[1] === market.period && model === market.key.startsWith("goal:") &&
    market.sourceLabel === extendedMarketSourceLabels[market.source] && model === market.probabilityBasis.startsWith("model-");
}
/** Lightweight selected values used on a feed card; detailed alternatives remain on demand. */
export const publicExtendedPickSchema = z.strictObject(publicFields).refine(sourceCoherent);
export type PublicExtendedPick = Readonly<z.infer<typeof publicExtendedPickSchema>>;
export const publicExtendedMarketSchema = z.strictObject({ ...publicFields,
  selections: z.array(z.strictObject({ key: label.max(64), label: selectionLabel, probability,
    settlementProbabilities: outcomes.optional() })).min(2).max(1000),
}).superRefine((market, context) => {
  const selected = market.selections.find(({ key }) => key === market.selection);
  const model = market.source !== "market-implied";
  if (!sourceCoherent(market) || new Set(market.selections.map(({ key }) => key)).size !== market.selections.length ||
      selected?.label !== market.selectionLabel || selected.probability !== market.selectedProbability ||
      market.selections.some(({ settlementProbabilities }) => model !== (settlementProbabilities !== undefined))) {
    context.addIssue({ code: "custom", message: "Market identity, selected value and source semantics must describe the same published pick." });
  }
});
export type PublicExtendedMarket = Readonly<Omit<z.infer<typeof publicExtendedMarketSchema>, "selections"> & {
  selections: readonly z.infer<typeof publicExtendedMarketSchema>["selections"][number][];
}>;

export type PublicExtendedMarketSnapshot = Readonly<{
  version: 1; fixtureId: string; cycleId: string; revisionId: string; publishedAt: number;
  mode: "current" | "locked" | "void"; markets: readonly PublicExtendedMarket[];
}>;
export const publicExtendedMarketSnapshotSchema = z.strictObject({
  version: z.literal(1), fixtureId: z.uuid(), cycleId: z.uuid(), revisionId: z.uuid(), publishedAt: z.number().int().nonnegative(),
  mode: z.enum(["current", "locked", "void"]), markets: z.array(publicExtendedMarketSchema).max(512),
}).refine(({ markets }) => new Set(markets.map(({ key }) => key)).size === markets.length);

const exactDecimal = z.string().refine((price) => parseDecimalOdds(price)?.text === price);
export const total15PricesSchema = z.tuple([
  z.strictObject({ selection: z.literal(total15Selections[0]), price: exactDecimal }),
  z.strictObject({ selection: z.literal(total15Selections[1]), price: exactDecimal }),
]);
export const total15OddsSchema = z.strictObject({
  marketKey: z.literal(total15MarketKey), kind: z.enum(["pre-match", "in-play"]),
  checkedAt: z.number().int().nonnegative(), selections: total15PricesSchema,
});
export type Total15Odds = z.infer<typeof total15OddsSchema>;
