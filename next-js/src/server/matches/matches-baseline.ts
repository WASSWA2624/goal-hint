import "server-only";

import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { StoredFixtureSnapshot } from "../../domain/fixture-snapshot.ts";
import type { MarketFamily } from "../../domain/markets.ts";
import { feedMarketPickIdentity } from "../../domain/feed-market-picks.ts";
import { filtersPublishedFeedOutcomes, probabilityFraction, type FeedQuery } from "../../domain/feed-query.ts";
import { verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import { parseDecimalOdds, oddsDisplayHundredths, withinOddsRange } from "../../domain/odds.ts";
import { playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { goalProbabilities, localGoalDefaults, weightLocalGoalHistory } from "../intelligence/local-goals-model.ts";
import { supportedGoalRate } from "../intelligence/local-goals-fit.ts";
import { featuredPickIdentity } from "./featured-pick-presentation.ts";
import { readFeedFixtureExactQuotes, type RequestedManualQuote } from "./feed-manual-quotes.ts";
import type { feedSql } from "./feed-read.ts";
import { exactFeedPicks } from "./feed-selected-picks.ts";

const dayMs = 86_400_000;
const preMatchLeadMs = 5 * 60_000;
const historyLimit = 120;
const priorMatches = 12;
type Target = Readonly<{ fixtureId: string; competitionId: string; kickoffAt: number | null; homeTeamId: string; awayTeamId: string;
  actualStartedAt?: Date | null }>;
type History = Readonly<{ fixtureId: string; homeTeamId: string; awayTeamId: string; kickoffAt: number; availableAt: number; homeGoals: number; awayGoals: number }>;
type Prediction = NonNullable<StoredFixtureSnapshot["baselinePrediction"]>;

// Maher (1982), 12 English league division/seasons (1971ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œ74), observed zero-score
// proportions. P(X=0)=exp(-rate); these are conservative shared priors without local results.
const leaguePrior = { home: -Math.log(0.217), away: -Math.log(0.388) };
const priorProbabilities = goalProbabilities(leaguePrior.home, leaguePrior.away);

export function matchesBaselineCutoff(kickoffAt: number | null, asOf: number, actualStartedAt?: number) {
  return Math.floor(Math.min(asOf, (kickoffAt ?? Infinity) - preMatchLeadMs,
    (actualStartedAt ?? Infinity) - preMatchLeadMs) / dayMs) * dayMs;
}

export function matchesBaselineForecast(target: Target, evidenceCutoffAt: number, history: readonly History[]) {
  const eligible = history.filter((row) => row.fixtureId !== target.fixtureId &&
    row.kickoffAt < evidenceCutoffAt && row.kickoffAt >= evidenceCutoffAt - localGoalDefaults.lookbackMs &&
    row.availableAt > row.kickoffAt && row.availableAt <= evidenceCutoffAt &&
    row.homeTeamId !== row.awayTeamId && [row.homeGoals, row.awayGoals].every((goals) => Number.isInteger(goals) && goals >= 0 && goals <= 100));
  if (!eligible.length) return { probabilities: priorProbabilities, evidenceCutoffAt: utcInstantFromEpochMilliseconds(evidenceCutoffAt),
    basis: "historical-prior" as const };
  const { weighted, effectiveMatches } = weightLocalGoalHistory(eligible, evidenceCutoffAt);
  const homeMean = (priorMatches * leaguePrior.home + weighted.reduce((sum, { row, weight }) => sum + row.homeGoals * weight, 0)) /
    (priorMatches + effectiveMatches);
  const awayMean = (priorMatches * leaguePrior.away + weighted.reduce((sum, { row, weight }) => sum + row.awayGoals * weight, 0)) /
    (priorMatches + effectiveMatches);
  const strength = (teamId: string) => {
    let attack = priorMatches, defense = priorMatches, matches = priorMatches;
    for (const { row, weight } of weighted) {
      if (row.homeTeamId === teamId) {
        attack += row.homeGoals / homeMean * weight;
        defense += row.awayGoals / awayMean * weight;
      } else if (row.awayTeamId === teamId) {
        attack += row.awayGoals / awayMean * weight;
        defense += row.homeGoals / homeMean * weight;
      } else continue;
      matches += weight;
    }
    return { attack: attack / matches, defense: defense / matches };
  };
  const home = strength(target.homeTeamId), away = strength(target.awayTeamId);
  const homeRate = homeMean * home.attack * away.defense, awayRate = awayMean * away.attack * home.defense;
  const probabilities = goalProbabilities(supportedGoalRate(homeRate) ? homeRate : leaguePrior.home,
    supportedGoalRate(awayRate) ? awayRate : leaguePrior.away);
  return { probabilities, evidenceCutoffAt: utcInstantFromEpochMilliseconds(evidenceCutoffAt), basis: "competition-history" as const };
}
type MatchesBaselineForecast = ReturnType<typeof matchesBaselineForecast>;

export function matchesBaselinePick(forecast: MatchesBaselineForecast, locale: string, families: readonly MarketFamily[]): Prediction {
  const ranked = families.flatMap((family) => Object.entries(forecast.probabilities[family]).map(([selection, probability]) => ({ family, selection, probability })));
  const { family, selection, probability } = ranked.sort((a, b) => b.probability - a.probability || a.family.localeCompare(b.family) || a.selection.localeCompare(b.selection))[0]!;
  const identity = featuredPickIdentity(family, selection, locale)!;
  return { basis: forecast.basis, evidenceCutoffAt: forecast.evidenceCutoffAt, pick: { ...identity, probability, source: "local-engine", odds: null } };
}

/** Bounded history per competition/cutoff, batched over a hydrated page. Archive
 * reads use the same point-in-time calculation and do not write official history. */
export async function readMatchesBaselineForecasts(tx: Prisma.TransactionClient, targets: readonly Target[], asOf: number,
  byScope = new Map<string, History[]>()) {
  if (targets.length === 0) return new Map<string, MatchesBaselineForecast>();
  const unknownStarts = targets.filter(({ actualStartedAt }) => actualStartedAt === undefined).map(({ fixtureId }) => fixtureId);
  const starts = unknownStarts.length ? await tx.fixtureLifecycleState.findMany({ where: { fixtureId: { in: unknownStarts },
    actualStartedAt: { not: null } }, select: { fixtureId: true, actualStartedAt: true } }) : [];
  const actualStarts = new Map(starts.map(({ fixtureId, actualStartedAt }) => [fixtureId, actualStartedAt!.getTime()]));
  const cutoffs = targets.map((target) => ({ target, cutoffAt: matchesBaselineCutoff(target.kickoffAt, asOf,
    target.actualStartedAt?.getTime() ?? actualStarts.get(target.fixtureId)) }));
  const scope = new Map(cutoffs.map(({ target, cutoffAt }) => [`${target.competitionId}:${cutoffAt}`, { competitionId: target.competitionId, cutoffAt }]));
  for (const key of scope.keys()) if (byScope.has(key)) scope.delete(key);
  const history = scope.size ? await tx.$queryRaw<(Omit<History, "kickoffAt" | "availableAt"> & { kickoff: Date; verifiedAt: Date; scopeKey: string })[]>(Prisma.sql`
    SELECT scopeKey,fixtureId,homeTeamId,awayTeamId,kickoff,verifiedAt,homeGoals,awayGoals FROM (
      SELECT scope.scopeKey,h.id AS fixtureId,h.homeTeamId,h.awayTeamId,h.kickoff,h.regulationVerifiedAt AS verifiedAt,
        h.regulationHome AS homeGoals,h.regulationAway AS awayGoals,
        ROW_NUMBER() OVER (PARTITION BY scope.scopeKey ORDER BY h.kickoff DESC,h.id) AS recent
      FROM JSON_TABLE(${JSON.stringify([...scope].map(([key, { competitionId, cutoffAt }]) => [key, competitionId,
      new Date(cutoffAt - localGoalDefaults.lookbackMs).toISOString().slice(0, 10), new Date(cutoffAt).toISOString().slice(0, 10)]))},'$[*]' COLUMNS (
        scopeKey VARCHAR(64) PATH '$[0]', competitionId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[1]',
        historyFrom DATE PATH '$[2]', cutoffAt DATE PATH '$[3]'
      )) scope
      STRAIGHT_JOIN FootballSeason season ON season.competitionId=scope.competitionId
      STRAIGHT_JOIN FootballFixture h FORCE INDEX (FootballFixture_seasonId_kickoff_idx)
        ON h.seasonId=season.id AND h.kickoff>=scope.historyFrom AND h.kickoff<scope.cutoffAt
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=h.id
      WHERE h.status IN (${Prisma.join(playedFinalFixtureStatuses)}) AND h.regulationVerifiedAt>h.kickoff
        AND h.regulationVerifiedAt<=scope.cutoffAt AND h.regulationEvidenceRef IS NOT NULL AND life.issue IS NULL
        AND h.regulationHome BETWEEN 0 AND 100 AND h.regulationAway BETWEEN 0 AND 100
    ) ranked WHERE recent<=${historyLimit}`) : [];
  for (const key of scope.keys()) byScope.set(key, []);
  for (const { scopeKey, kickoff, verifiedAt, ...data } of history) {
    const rows = byScope.get(scopeKey) ?? [];
    rows.push({ ...data, kickoffAt: kickoff.getTime(), availableAt: verifiedAt.getTime() });
    byScope.set(scopeKey, rows);
  }
  const forecasts = new Map(cutoffs.map(({ target, cutoffAt }) => [target.fixtureId,
    matchesBaselineForecast(target, cutoffAt, byScope.get(`${target.competitionId}:${cutoffAt}`) ?? [])]));
  // Adjacent keyset pages reuse the same day's evidence while memory stays bounded.
  for (const key of byScope.keys()) {
    if (byScope.size <= 128) break;
    byScope.delete(key);
  }
  return forecasts;
}

type QuoteTarget = Readonly<{ id: string; kickoff: Date; actualStartedAt: Date | null }>;
export type FeedBaselinePick = Readonly<{ fixtureId: string; marketKey: string; selection: string; priceHundredths: number | null;
  projection: Prediction }>;

function quoteRequest(marketKey: string, selection: string): RequestedManualQuote | null {
  const binding = verifiedLocalFeaturedBinding(marketKey, selection);
  return binding && { marketKey, selection, binding, includeClosing: true };
}

type ShownPick = { key: string; selection: string; odds: string | null };
const shownIdentity = (pick: ShownPick) => feedMarketPickIdentity(`${pick.key}~${pick.selection}`)
  ?? feedMarketPickIdentity(`${pick.key}:${pick.selection}`);

/** A projection with no price criteria only needs quotes for the visible page. */
export async function withMatchesPickPrices<T extends { pick: ShownPick }>(tx: Prisma.TransactionClient,
  predictions: ReadonlyMap<string, T>, asOf: number) {
  if (!predictions.size) return new Map<string, T>();
  const now = new Date(asOf);
  const fixtures = await tx.$queryRaw<QuoteTarget[]>(Prisma.sql`
    SELECT f.id,f.kickoff,life.actualStartedAt FROM FootballFixture f
    JOIN FixtureOddsState receipt ON receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL
    LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
    WHERE f.id IN (${Prisma.join([...predictions.keys()])}) AND f.kickoff IS NOT NULL AND (
      f.status='scheduled' AND f.kickoff>${now} AND (life.actualStartedAt IS NULL OR life.actualStartedAt>${now})
      OR f.kickoff<=${now} AND f.status IN (${Prisma.join(["live", ...playedFinalFixtureStatuses])}))`);
  const requested = new Map<string, RequestedManualQuote>();
  for (const { pick } of predictions.values()) {
    const identity = shownIdentity(pick);
    const request = identity && quoteRequest(identity.marketKey, identity.selection);
    if (identity && request) requested.set(identity.id, request);
  }
  const quotes = await readFeedFixtureExactQuotes(tx, fixtures, [...requested.values()], asOf);
  const withPrices = new Map(predictions);
  for (const { fixtureId, marketKey, selection, priceDecimal } of quotes) {
    const projected = withPrices.get(fixtureId)!;
    const wanted = shownIdentity(projected.pick);
    if (wanted?.marketKey === marketKey && wanted.selection === selection)
      withPrices.set(fixtureId, { ...projected, pick: { ...projected.pick, odds: priceDecimal } });
  }
  return withPrices;
}

/** Calculate only absent stored editions in the existing filtered fixture
 * scope. Price-sensitive queries preselect occurrences with an odds receipt. */
export async function readMatchesBaselineChoices(tx: Prisma.TransactionClient, query: FeedQuery, sql: ReturnType<typeof feedSql>,
  providerOdds: boolean, asOf: number) {
  const needsPrice = !!query.oddsRequired || query.odds !== null;
  if (query.minimumConfidence !== undefined || needsPrice && !providerOdds) return [];
  const explicit = filtersPublishedFeedOutcomes(query);
  const wanted = explicit ? exactFeedPicks(query, true).filter(({ legacy }) => legacy) : [];
  if (explicit && wanted.length === 0) return [];
  const winnerChoices: FeedBaselinePick[] = [];
  const history = new Map<string, History[]>();
  const now = new Date(asOf);
  type Row = QuoteTarget & Omit<Target, "kickoffAt" | "fixtureId"> & { canHavePrice: boolean | number | bigint };
  const quotesAvailable = providerOdds ? Prisma.sql`receipt.fixtureId IS NOT NULL AND (
    f.status='scheduled' AND f.kickoff>${now} AND (life.actualStartedAt IS NULL OR life.actualStartedAt>${now})
    OR f.kickoff<=${now} AND f.status IN (${Prisma.join(["live", ...playedFinalFixtureStatuses])}))` : Prisma.sql`FALSE`;
  let after: Pick<Row, "id" | "kickoff"> | undefined;
  const batchSize = 100;
  for (;;) {
    const rows: Row[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,life.actualStartedAt,
        s.competitionId,f.homeTeamId,f.awayTeamId,${quotesAvailable} AS canHavePrice
      ${sql.cohortJoins}
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
      ${providerOdds ? Prisma.sql`LEFT JOIN FixtureOddsState receipt ON receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL` : Prisma.empty}
      ${sql.searchJoin} WHERE ${sql.cohortWhere} AND f.kickoff IS NOT NULL AND ${sql.displayedSet} IS NULL
      ${needsPrice ? Prisma.sql`AND ${quotesAvailable}` : Prisma.empty}
      ${after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!rows.length) break;
    const forecasts = await readMatchesBaselineForecasts(tx, rows.map(({ id, kickoff, competitionId, homeTeamId, awayTeamId, actualStartedAt }) => ({
      fixtureId: id, competitionId, homeTeamId, awayTeamId, kickoffAt: kickoff.getTime(), actualStartedAt,
    })), asOf, history);
    const requests = new Map<string, RequestedManualQuote>();
    type Choice = { marketKey: string; selection: string; projection: Prediction };
    const choices = new Map<string, Choice[]>();
    for (const [fixtureId, forecast] of forecasts) {
      const { evidenceCutoffAt, basis, probabilities } = forecast;
      const defaultPick = matchesBaselinePick(forecast, query.locale, query.markets);
      const identities = explicit ? wanted : [feedMarketPickIdentity(`${defaultPick.pick.family}:${defaultPick.pick.selection}`)!];
      const estimates = identities.flatMap(({ marketKey, selection, legacy }) => {
        const { family, selection: knownPick } = legacy!;
        const probability = (probabilities[family] as Readonly<Record<string, number>>)[knownPick]!;
        const { min, max, minExclusive } = query.probability, lower = probabilityFraction(min);
        if (probability < lower || minExclusive && probability === lower || probability > probabilityFraction(max)) return [];
        const shown = featuredPickIdentity(marketKey, selection, query.locale)!;
        const request = quoteRequest(marketKey, selection);
        if (request) requests.set(`${marketKey}:${selection}`, request);
        return [{ marketKey, selection, projection: { evidenceCutoffAt, basis, pick: { ...shown, probability, odds: null,
          source: "local-engine" as const } } }];
      });
      choices.set(fixtureId, estimates);
    }
    const quotes = await readFeedFixtureExactQuotes(tx, rows.filter(({ canHavePrice }) => Boolean(canHavePrice)), [...requests.values()], asOf);
    const prices = new Map(quotes.map(({ fixtureId, marketKey, selection, priceDecimal }) => [`${fixtureId}:${marketKey}:${selection}`, priceDecimal]));
    for (const [fixtureId, estimates] of choices) {
      const eligible = estimates.flatMap(({ projection, marketKey, selection }) => {
        const price = parseDecimalOdds(prices.get(`${fixtureId}:${marketKey}:${selection}`) ?? "");
        const priceHundredths = price ? oddsDisplayHundredths(price) : null;
        if (needsPrice && !price || query.odds && (!price || !withinOddsRange(price, query.odds))) return [];
        return [{ fixtureId, marketKey, selection, priceHundredths, projection: { ...projection,
          pick: { ...projection.pick, odds: price?.text ?? null } } }];
      });
      const winner = eligible.sort((a, b) => b.projection.pick.probability - a.projection.pick.probability ||
        (b.priceHundredths ?? 0) - (a.priceHundredths ?? 0) || a.marketKey.localeCompare(b.marketKey) || a.selection.localeCompare(b.selection))[0];
      if (winner) winnerChoices.push(winner);
    }
    if (rows.length < batchSize) break;
    after = rows.at(-1);
  }
  return winnerChoices;
}
