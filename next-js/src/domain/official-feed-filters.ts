import type { FeaturedPrediction } from "./extended-markets.ts";
import { feedAutomaticMarketGroups, feedMarketPickIdentity, feedPicksForMarketGroup } from "./feed-market-picks.ts";
import { anyProbability, defaultMarkets, isAnyMarkets, type FeedQuery } from "./feed-query.ts";
import { parseDecimalOdds, withinOddsRange } from "./odds.ts";

/** Fetch fixture membership before applying constraints tied to the one official choice. */
export function officialFixtureFeedQuery(query: FeedQuery): FeedQuery {
  const scope = { ...query, markets: [...defaultMarkets], probability: anyProbability, odds: null };
  delete scope.marketAutomatic;
  delete scope.marketAll;
  delete scope.marketExcluded;
  delete scope.marketPicks;
  delete scope.minimumConfidence;
  delete scope.oddsRequired;
  delete scope.availability;
  if (scope.sort.by === "probability") scope.sort = { by: "kickoff", direction: "asc" };
  return scope;
}

/** Exact market, model probability and displayed price all belong to the same published choice. */
export function officialFeedPickFilter(query: FeedQuery) {
  const explicit = query.marketAutomatic !== undefined || Boolean(query.marketPicks?.length || query.marketAll?.length);
  const requested = explicit ? new Set([
    ...(query.marketPicks ?? []), ...[...feedAutomaticMarketGroups(query), ...(query.marketAll ?? [])].flatMap(feedPicksForMarketGroup),
  ]) : null;
  const unrestrictedMarket = isAnyMarkets(query.markets);
  const { min, max, minExclusive } = query.probability;
  return (pick: FeaturedPrediction) => {
    if (pick.source !== "local-engine" || !pick.featuredQuote || !pick.odds || pick.pricedFallback) return false;
    const identity = feedMarketPickIdentity(`${pick.key}~${pick.selection}`) ?? feedMarketPickIdentity(`${pick.key}:${pick.selection}`);
    if (!identity || (requested ? !requested.has(identity.id) : !unrestrictedMarket && !query.markets.some(family => family === identity.family))) return false;
    if ((minExclusive ? pick.probability <= min / 100 : pick.probability < min / 100) || pick.probability > max / 100 ||
      query.minimumConfidence !== undefined && (pick.confidence ?? -1) < query.minimumConfidence) return false;
    const price = parseDecimalOdds(pick.featuredQuote.decimal);
    return !!price && parseDecimalOdds(pick.odds)?.scaled === price.scaled && (!query.odds || withinOddsRange(price, query.odds));
  };
}
