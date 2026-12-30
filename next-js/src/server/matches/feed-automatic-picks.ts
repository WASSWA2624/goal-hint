import "server-only";
import { assessForecast, readRiskPolicy, riskContexts } from "../risk/risk-service.ts";

import { getPublicationDeadline, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { feedAutomaticMarketGroups, feedMarketPickIdentity, feedPicksForMarketGroup } from "../../domain/feed-market-picks.ts";
import { isAnyProbability, probabilityFraction, type FeedQuery } from "../../domain/feed-query.ts";
import { verifiedLocalFeaturedBinding, type LocalFeaturedQuote } from "../../domain/local-featured-decision.ts";
import { decideOfficialBestPick, isOfficialBestPickDecision, type OfficialBestPickDecision } from "../../domain/official-best-pick.ts";
import { oddsDisplayHundredths, parseDecimalOdds, withinOddsRange } from "../../domain/odds.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes, storedCutoffCohortBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { readFixturePickPredictions } from "../predictions/fixture-pick-store.ts";
import type { feedSql } from "./feed-read.ts";
import { readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { officialPickOutcomes, readOfficialFeaturedDecisions } from "./official-best-pick-store.ts";

type AutomaticPick = { fixtureId: string; marketKey: string; selection: string; probability: number; confidence: number;
  priceHundredths: number; priceDecimal: string };
export type FeedAutomaticPick = Readonly<AutomaticPick>;
type Priced = Extract<OfficialBestPickDecision, { status: "priced" }>;
type Candidate = { id: string; cycleId: string; revisionId: string; kickoff: Date; cycleState: string };

const pickIdentity = (marketKey: string, selection: string) => `${marketKey}~${selection}`;

function requestedEstimate(query: FeedQuery, probability: number, confidence: number): boolean {
  if (query.minimumConfidence !== undefined && confidence < query.minimumConfidence) return false;
  if (isAnyProbability(query.probability)) return true;
  const { min, max, minExclusive } = query.probability;
  const lower = probabilityFraction(min);
  return (minExclusive ? probability > lower : probability >= lower) && probability <= probabilityFraction(max);
}

function requestedPrice(query: FeedQuery, value: string): boolean {
  if (!query.odds) return true;
  const quote = parseDecimalOdds(value);
  return !!quote && withinOddsRange(quote, query.odds);
}

function projectAutomaticSelection(fixtureId: string, selection: Priced): FeedAutomaticPick {
  const price = parseDecimalOdds(selection.quote.decimal)!;
  return { fixtureId, marketKey: selection.marketKey, selection: selection.selection, probability: selection.probability,
    confidence: selection.confidence, priceDecimal: price.text, priceHundredths: oddsDisplayHundredths(price) };
}

/** Use the explicit automatic groups to scope the decision rules in the same snapshot as list/count pagination. */
export async function readFeedAutomaticPicks(tx: Prisma.TransactionClient, query: FeedQuery, sql: ReturnType<typeof feedSql>,
  asOf: number, providerOdds: boolean): Promise<ReadonlyMap<string, FeedAutomaticPick>> {
  const selected = new Map<string, FeedAutomaticPick>();
  if (!providerOdds) return selected;
  const groups = feedAutomaticMarketGroups(query);
  if (!groups.length) return selected;
  const requested = groups.flatMap((group) => feedPicksForMarketGroup(group).flatMap((id) => {
    const pick = feedMarketPickIdentity(id);
    const binding = pick && verifiedLocalFeaturedBinding(pick.marketKey, pick.selection);
    return pick && binding ? [{ ...pick, betId: binding.betId }] : [];
  }));
  const identities = new Set(requested.map(({ marketKey, selection }) => pickIdentity(marketKey, selection)));
  if (!identities.size) return selected;
  const marketKeys = [...new Set(requested.map(({ marketKey }) => marketKey))];
  const betIds = [...new Set(requested.map(({ betId }) => betId))];
  const acceptQuote = (_pick: unknown, quote: LocalFeaturedQuote) => requestedPrice(query, quote.decimal);
  const { policy: riskPolicy } = await readRiskPolicy(tx);
  const now = new Date(asOf);
  let after: { id: string; kickoff: Date } | undefined;
  const batchSize = 100;
  for (;;) {
    const fixtures: Candidate[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN
      f.id,c.id AS cycleId,${sql.displayedSet} AS revisionId,f.kickoff,c.state AS cycleState
      ${sql.cohortJoins} ${sql.searchJoin}
      WHERE ${sql.cohortWhere} AND f.kickoff IS NOT NULL AND (
        (c.state='open' AND f.status='scheduled' AND c.cutoffAt>${now} AND f.kickoff>${now}
          AND NOT EXISTS (SELECT 1 FROM FixtureLifecycleState life WHERE life.fixtureId=f.id AND life.actualStartedAt<=${now})
          AND NOT EXISTS (SELECT 1 FROM PredictionPublicationBarrier barrier WHERE barrier.cycleId=c.id AND barrier.closedAt<=${now})
          AND EXISTS (SELECT 1 FROM FixtureOddsState receipt WHERE receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL))
        OR (c.state IN ('closed','void') AND c.lockedSetId IS NOT NULL AND EXISTS (SELECT 1 FROM PredictionCycleOperation closed
          WHERE closed.cycleId=c.id AND closed.kind='close' AND closed.featuredDecisionJson IS NOT NULL))
      ) AND EXISTS (SELECT 1 FROM FixturePickPrediction pick WHERE pick.revisionId=${sql.displayedSet}
        AND pick.status='estimated' AND pick.source='local-engine' AND pick.marketKey IN (${Prisma.join(marketKeys)}))
      ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!fixtures.length) break;
    const current = fixtures.filter(({ cycleState, kickoff }) => cycleState === "open" &&
      getPublicationDeadline(utcInstantFromEpochMilliseconds(kickoff.getTime())) > asOf);
    const archived = fixtures.filter(({ cycleState }) => cycleState !== "open");
    const fixtureScope = (fixture: Candidate) => ({ fixtureId: fixture.id, kickoffAt: fixture.kickoff.getTime() });
    const [frozen, currentQuotes] = await Promise.all([
      readFrozenLocalFeaturedPicks(tx, archived.map(({ id }) => id)),
      storedCurrentBookmakerQuotes(tx, current.map(fixtureScope), asOf, betIds),
    ]);
    const pointInTime = archived.flatMap((fixture) => {
      const decision = frozen.get(fixture.id);
      return isOfficialBestPickDecision(decision) && decision.status === "priced"
        ? [{ ...fixtureScope(fixture), decisionAt: decision.selectedAt }] : [];
    });
    const currentPriced = current.filter(({ id }) => currentQuotes.has(id)).map(({ revisionId }) => revisionId);
    const [archiveQuotes, localPolicies] = await Promise.all([
      storedCutoffCohortBookmakerQuotes(tx, pointInTime, asOf, betIds),
      readOfficialFeaturedDecisions(tx, currentPriced, asOf),
    ]);
    const revisions = await tx.predictionSet.findMany({ where: { id: { in: currentPriced } },
      select: { id: true, publishedAt: true, fixture: { select: { season: { select: { competitionId: true } } } } } });
    const contexts = await riskContexts(tx, currentPriced);
    const sources = new Map(revisions.map(rev => [rev.id, rev]));
    const predictions = await readFixturePickPredictions(tx, [...currentPriced,
      ...archived.flatMap(({ id, revisionId }) => archiveQuotes.has(id) ? [revisionId] : [])], marketKeys);
    for (const fixture of [...current, ...archived]) {
      const { id, cycleId, revisionId } = fixture;
      const scope = fixtureScope(fixture), isCurrent = fixture.cycleState === "open";
      const original = frozen.get(id);
      const archivedDecision = isOfficialBestPickDecision(original) && original.status === "priced" ? original : undefined;
      if (!isCurrent && !archivedDecision) continue;
      if (archivedDecision?.version === "local-featured-pre-match-v11") {
        if (identities.has(pickIdentity(archivedDecision.marketKey, archivedDecision.selection)) &&
          requestedEstimate(query, archivedDecision.probability, archivedDecision.confidence) && requestedPrice(query, archivedDecision.quote.decimal))
          selected.set(id, projectAutomaticSelection(id, archivedDecision));
        continue;
      }
      const currentQuote = currentQuotes.get(id);
      const quotes = isCurrent ? currentQuote && { ...currentQuote, provenance: "pre-match" as const } : archiveQuotes.get(id);
      if (!quotes) {
        if (archivedDecision && identities.has(pickIdentity(archivedDecision.marketKey, archivedDecision.selection)) &&
          requestedEstimate(query, archivedDecision.probability, archivedDecision.confidence) && requestedPrice(query, archivedDecision.quote.decimal))
          selected.set(id, projectAutomaticSelection(id, archivedDecision));
        continue;
      }
      const outcomes = officialPickOutcomes(predictions.get(revisionId) ?? [], { ...scope, cycleId }).filter((outcome) =>
        identities.has(pickIdentity(outcome.marketKey, outcome.selection)) && requestedEstimate(query, outcome.settlementProbabilities.win, outcome.confidence));
      if (!outcomes.length) continue;
      const saved = archivedDecision ?? localPolicies.get(revisionId);
      const policy = saved?.policy ?? getRuntimePolicy().choices.officialBestPick;
      const source = sources.get(revisionId);
      if (isCurrent && !source) continue;
      const risks = source && assessForecast(predictions.get(revisionId) ?? [], source.fixture.season.competitionId,
        scope.kickoffAt, +source.publishedAt, riskPolicy, asOf, contexts.get(revisionId));
      const safety = risks && new Map([...risks].flatMap(([key, r]) => r.eligible ? [[key, r.conservative] as const] : []));
      const decision = decideOfficialBestPick({ ...scope, decisionAt: archivedDecision?.selectedAt ?? asOf, outcomes, quotes,
        quotesPermitted: true, acceptQuote, ...(safety && { safety }) }, policy, safety ? undefined : saved?.version);
      if (decision.status === "priced") selected.set(id, projectAutomaticSelection(id, decision));
    }
    if (fixtures.length < batchSize) break;
    after = fixtures.at(-1);
  }
  return selected;
}
