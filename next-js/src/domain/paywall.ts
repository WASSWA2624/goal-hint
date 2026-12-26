import { filtersPublishedFeedOutcomes, matchFeedPageDefaults, type FeedQuery } from "./feed-query.ts";
import type { FixtureSnapshot, StoredFixtureSnapshot } from "./fixture-snapshot.ts";
import type { MatchDetailResponse, StoredMatchDetailResponse } from "./match-detail.ts";
import type { MatchFeedResponse, StoredMatchFeedResponse } from "./match-feed.ts";
import type { MatchInsights, StoredMatchInsights } from "./match-insights.ts";
import { publicPolicy } from "./public-policy.ts";
import { isCompletedFixtureStatus } from "./market-settlement.ts";

export type ContentAccess = Readonly<{ tier: "full" | "free"; signedIn: boolean }>;
export const prefersWonFirst = (access: ContentAccess & { subscribed?: boolean }) =>
  !access.signedIn || access.tier === "free" || access.subscribed === false;

export const usesPremiumFeedOracle = (query: FeedQuery) => query.status !== "finished" &&
  (query.picks === "only" || query.odds !== null || query.minimumConfidence !== undefined ||
    filtersPublishedFeedOutcomes(query) || query.probability.min > 0 || query.probability.max < 100 ||
    query.sort.by === "probability");
/** Price membership must never expose an unfinished outcome the viewer cannot see. */
export const restrictToPublicFeedPrices = (query: FeedQuery, access: ContentAccess) =>
  (query.oddsRequired === true || !!query.availability) && query.status !== "finished" && access.tier === "free";

export function withoutPremiumFeedOracle(query: FeedQuery): FeedQuery {
  const safe = { ...query };
  delete safe.marketPicks;
  delete safe.marketAutomatic;
  delete safe.marketAll;
  delete safe.marketExcluded;
  delete safe.minimumConfidence;
  const sort = safe.sort.by === "probability" ? matchFeedPageDefaults.sort : safe.sort;
  return { ...safe, odds: null, picks: safe.picks === "only" ? "all" : safe.picks, probability: { min: 0, max: 100 }, sort, page: 1 };
}
const wireAccess = ({ tier, signedIn }: ContentAccess): ContentAccess => ({ tier, signedIn });
const families = (items: readonly { market: { family: (typeof publicPolicy.markets)[number] } }[]) =>
  publicPolicy.markets.filter((family) => items.some((item) => item.market.family === family));

export function gateFixture<T extends StoredFixtureSnapshot>(fixture: T, access: ContentAccess): Omit<T, "forecast" | "baselinePrediction"> & Pick<FixtureSnapshot, "forecast" | "baselinePrediction"> {
  if (access.tier === "full" || isCompletedFixtureStatus(fixture.status)) return fixture;
  const forecast = fixture.forecast;
  return { ...fixture, prices: [], ...(fixture.marketOdds === undefined ? {} : { marketOdds: null }),
    ...(fixture.featuredPrediction === undefined ? {} : { featuredPrediction: null }),
    ...(fixture.featuredDecisionFrozen === undefined ? {} : { featuredDecisionFrozen: null }),
    ...(fixture.filteredPrediction === undefined ? {} : { filteredPrediction: null }),
    ...(fixture.baselinePrediction === undefined ? {} : { baselinePrediction: { gated: true as const } }),
    ...(fixture.matchesForecastSettlement === undefined ? {} : { matchesForecastSettlement: undefined }),
    ...(fixture.retrospective === undefined ? {} : { retrospective: null }),
    ...(fixture.retrospectiveSuppression === undefined ? {} : { retrospectiveSuppression: null }),
    forecast: forecast ? { gated: true, runId: forecast.runId, revisionId: forecast.revisionId,
    publishedAt: forecast.publishedAt, families: families(forecast.markets), probabilities: [],
    ...(forecast.runSequence !== undefined ? { runSequence: forecast.runSequence } : {}),
    ...(forecast.provisional !== undefined ? { provisional: forecast.provisional } : {}),
    ...(forecast.updateDelayed !== undefined ? { updateDelayed: forecast.updateDelayed } : {}) } : null };
}

export function gateFeedResponse(response: StoredMatchFeedResponse, access: ContentAccess): MatchFeedResponse {
  if (access.tier === "full") return { ...response, access: wireAccess(access) };
  const performance = response.performance && { ...response.performance };
  if (performance) delete performance.provisional;
  return { ...response, performance, records: response.records.map((record) => gateFixture(record, access)), access: wireAccess(access) };
}

export function gateDetailResponse(response: StoredMatchDetailResponse, access: ContentAccess): MatchDetailResponse {
  if (access.tier === "full" || isCompletedFixtureStatus(response.fixture.status)) return { ...response, access: wireAccess(access) };
  const { odds: _odds, inPlayOdds: _inPlayOdds, bookmakerOdds: _bookmakerOdds, recoveredBookmakerOdds: _recoveredBookmakerOdds,
    extendedMarkets: _extendedMarkets, extendedOdds: _extendedOdds, retrospectiveMarkets: _retrospectiveMarkets, exactPicks: _exactPicks,
    selectedFeaturedPrediction: _selectedFeaturedPrediction, ...rest } = response;
  void _odds; void _inPlayOdds; void _bookmakerOdds; void _recoveredBookmakerOdds; void _extendedMarkets; void _extendedOdds;
  void _retrospectiveMarkets; void _exactPicks; void _selectedFeaturedPrediction;
  const snapshot = response.snapshot;
  return { ...rest, ...(response.liveMatch !== undefined ? { liveMatch: null } : {}), fixture: gateFixture(response.fixture, access), history: { gated: true },
    snapshot: snapshot ? { gated: true, revisionId: snapshot.revisionId, cycleId: snapshot.cycleId, historical: snapshot.historical,
      applicability: snapshot.applicability, publishedAt: snapshot.publishedAt, families: families(snapshot.markets), probabilities: [] } : null, access: wireAccess(access) };
}

export function gateInsights(response: StoredMatchInsights, access: ContentAccess, finished = false): MatchInsights {
  if (access.tier === "full" || finished) return { ...response, access: wireAccess(access) };
  return { fixtureId: response.fixtureId, asOf: response.asOf, home: response.home, away: response.away, access: wireAccess(access), sections: {
    form: { home: [], away: [] }, h2h: { meetings: [] }, stats: { evidence: [], evidenceRetrievedAt: null },
    lineups: { home: null, away: null }, players: { players: [] }, injuries: { injuries: [] },
    news: { items: [], limitedNews: false }, referee: { state: "not-available" }, history: { state: "available" },
    context: { competition: { ...response.sections.context.competition, round: null }, kickoffAt: null,
      restDays: { home: null, away: null }, lastResults: { home: null, away: null }, nextFixtures: { home: null, away: null } },
  } };
}
