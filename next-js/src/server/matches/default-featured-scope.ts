import "server-only";

import { filtersPublishedFeedOutcomes, isAnyMarkets, isAnyProbability, type FeedQuery } from "../../domain/feed-query.ts";

export function searchesPredictionOutcomes(query: FeedQuery): boolean {
  return filtersPublishedFeedOutcomes(query) || !isAnyMarkets(query.markets) || !isAnyProbability(query.probability) ||
    query.odds !== null || query.minimumConfidence !== undefined || query.oddsRequired === true;
}

/** Result and sort options keep the same featured selection. */
export function isDefaultFeaturedScope(query: FeedQuery): boolean {
  return !searchesPredictionOutcomes(query);
}
