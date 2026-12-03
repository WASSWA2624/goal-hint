import "server-only";

import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { marketRules, validateMarketGroup, type AcceptedMarket, type ProbabilityDistribution } from "../../domain/markets.ts";

const wholePercent = z.string().regex(/^[1-9]\d?%$/u);
const reportedValue = (percent: string) => Number(percent.slice(0, -1));
const reportedTotal = ({ home, draw, away }: { home: string; draw: string; away: string }) =>
  reportedValue(home) + reportedValue(draw) + reportedValue(away);

/** Preserve the source tokens only for potentially correctable whole-percent reports. */
export const apiFootballWholePercentages = z.strictObject({ home: wholePercent, draw: wholePercent, away: wholePercent })
  .refine((percent) => [99, 101].includes(reportedTotal(percent)));
export type ApiFootballWholePercentages = Readonly<z.infer<typeof apiFootballWholePercentages>>;

export const apiFootballRoundingReceipt = z.strictObject({
  version: z.literal("api-football-nearest-whole-percent-v1"),
  evidenceRef: z.string().max(512).regex(/^[^\p{Cc}]+#api-football-nearest-whole-percent$/u),
  reported: apiFootballWholePercentages,
});
export type ApiFootballRoundingReceipt = Readonly<z.infer<typeof apiFootballRoundingReceipt>>;

export const apiFootballRoundingRef = (mappingRef: string) => `${mappingRef}#api-football-nearest-whole-percent`;

export function roundedApiFootballProbabilities({ reported }: ApiFootballRoundingReceipt): ProbabilityDistribution<"match-result"> {
  const correction = 100 - reportedTotal(reported);
  // Divide the one-point residual equally, keeping every value within its original half-point rounding interval.
  const fraction = (percent: string) => (3 * reportedValue(percent) + correction) / 300;
  return { "home-win": fraction(reported.home), draw: fraction(reported.draw), "away-win": fraction(reported.away) };
}

export function matchesApiFootballRoundedMarket(receipt: ApiFootballRoundingReceipt, market: AcceptedMarket): boolean {
  const checked = validateMarketGroup("match-result", { source: "api-football", period: marketRules.period,
    probabilities: roundedApiFootballProbabilities(receipt) });
  return checked.valid && checked.markets.some((expected) => isDeepStrictEqual(expected, market));
}
