import type { AvailabilityEvidence } from "./bookmaker-availability.ts";
import { feedAutomaticMarketGroups, feedPicksForMarketGroup, type FeedMarketPick } from "./feed-market-picks.ts";
import { filtersPublishedFeedOutcomes, isAnyMarkets, isAnyProbability, probabilityFraction, type FeedQuery } from "./feed-query.ts";
import { parseDecimalOdds } from "./odds.ts";

type Option = { odds: string | null; probability?: number | null; confidence?: number | null };

/** Apply the accepted feed filters to each choice, not just the fixture's best outcome. */
export function manualMarketFilter(query: FeedQuery) {
  const requested = filtersPublishedFeedOutcomes(query) ? new Set([...(query.marketPicks ?? []),
    ...[...(query.marketAll ?? []), ...feedAutomaticMarketGroups(query)].flatMap(feedPicksForMarketGroup)])
    : isAnyMarkets(query.markets) ? null : new Set(query.markets.flatMap(feedPicksForMarketGroup));
  const minimum = probabilityFraction(query.probability.min), maximum = probabilityFraction(query.probability.max);
  const requiresForecast = !!requested || !isAnyProbability(query.probability) || query.minimumConfidence !== undefined
    || !!query.odds || !!query.oddsRequired || !!query.availability;
  return <T extends Option>(id: FeedMarketPick, option: T, evidence?: AvailabilityEvidence) => {
    if (requested && !requested.has(id)) return;
    if (query.availability && (evidence?.status ?? "unverified") !== query.availability) return;
    const probability = option.probability;
    if (requiresForecast && (probability == null || !Number.isFinite(probability) || probability < minimum
      || query.probability.minExclusive && probability === minimum || probability > maximum)) return;
    if (query.minimumConfidence !== undefined && (option.confidence ?? -1) < query.minimumConfidence) return;
    // Named bookmakers filter availability. Only the default-bookmaker mode substitutes the cached price.
    const useDefault = query.availability === "supported" && !query.bookmakers?.length;
    const odds = useDefault ? evidence?.price ?? null : option.odds;
    const price = odds && parseDecimalOdds(odds)?.scaled;
    if ((useDefault || query.oddsRequired || query.odds) && !price) return;
    if (price && query.odds && (price < BigInt(query.odds.min) * 100n || price > BigInt(query.odds.max) * 100n)) return;
    return { ...option, odds };
  };
}
