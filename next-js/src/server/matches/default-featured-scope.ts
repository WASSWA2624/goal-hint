import "server-only";

import { searchesPredictionOutcomes, type FeedQuery } from "../../domain/feed-query.ts";
export { searchesPredictionOutcomes } from "../../domain/feed-query.ts";

/** Result and sort options keep the same featured selection. */
export function isDefaultFeaturedScope(query: FeedQuery): boolean {
  return !searchesPredictionOutcomes(query);
}
