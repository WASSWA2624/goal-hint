import "server-only";

import { getPublicationDeadline, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { featuredPredictionSchema, type FeaturedPrediction } from "../../domain/extended-markets.ts";
import { canonicalLegacyForecastSelection, legacyForecastMarketKey } from "../../domain/legacy-goal-market-identities.ts";
import { binaryFeaturedSettlement, localFeaturedBookmakerBetIds, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { SettlementStatus } from "../../domain/market-settlement.ts";
import { predictionPickCatalogue } from "../../domain/prediction-pick-catalogue.ts";
import { rankPricedForecastFallback, type PricedFallbackOutcome } from "../../domain/priced-forecast-fallback.ts";
import type { ResolvedForecastMarket } from "../fallback/fallback-contract.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { mayRetainRecoveredPreMatchFixtureStatus } from "../odds/odds-contract.ts";
import { storedArchivedFallbackBookmakerQuotes, storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { cutoffOperationFromRow } from "../predictions/cutoff-read.ts";
import { readFeaturedGoalMarkets, type FeaturedGoalMarkets } from "../predictions/extended-market-read.ts";
import { predictionEvidenceConfidence, readFixturePickPredictions, type FixturePickPrediction } from "../predictions/fixture-pick-store.ts";
import type { StoredRevision } from "../predictions/history-contract.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { featuredPickIdentity } from "./featured-pick-presentation.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { readOfficialFeaturedDecisions } from "./official-best-pick-store.ts";

type Tx = Prisma.TransactionClient;
type ForecastIdentity = Readonly<{ cycleId: string; revisionId: string }>;
type Occurrence = ForecastIdentity & Readonly<{
  fixtureId: string; externalId: bigint; homeTeamId: string; awayTeamId: string; kickoff: Date; cutoff: Date;
  state: string; status: SettlementStatus; actualStartedAt: Date | null; voidReason: string | null;
}>;
type TimedOccurrence = Occurrence & Readonly<{ kickoffAt: number; decisionAt: number }>;

const exactMarkets = [...new Set(predictionPickCatalogue.flatMap(({ marketKey, pickKey }) =>
  verifiedLocalFeaturedBinding(marketKey, pickKey) ? [marketKey] : []))];

export async function readForecastPricingOccurrences(tx: Tx, ids: readonly string[], asOf: number, expected?: ReadonlyMap<string, ForecastIdentity>) {
  if (!ids.length) return [];
  const at = new Date(asOf);
  const rows = await tx.$queryRaw<Occurrence[]>(Prisma.sql`SELECT f.id AS fixtureId,f.externalId,f.homeTeamId,f.awayTeamId,f.kickoff,
    c.id AS cycleId,c.cutoffAt AS cutoff,c.state,c.voidReason,f.status,life.actualStartedAt,
    CASE WHEN c.state='open' THEN c.currentSetId ELSE c.lockedSetId END AS revisionId
    FROM FootballFixture f FORCE INDEX (PRIMARY)
    JOIN PredictionCycle c ON c.id=f.activeCycleId AND c.fixtureId=f.id AND c.kickoffAt=f.kickoff
    LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
    WHERE f.id IN (${Prisma.join(ids)}) AND f.provider='api-football' AND life.issue IS NULL AND (
      (c.state='open' AND f.status='scheduled' AND c.currentSetId IS NOT NULL AND c.cutoffAt>${at}
        AND (life.actualStartedAt IS NULL OR life.actualStartedAt>${at})
        AND EXISTS (SELECT 1 FROM FixtureOddsState odds WHERE odds.fixtureId=f.id AND odds.withdrawnAt IS NULL)
        AND NOT EXISTS (SELECT 1 FROM PredictionPublicationBarrier barrier WHERE barrier.cycleId=c.id AND barrier.closedAt<=${at}))
      OR (c.state IN ('closed','void') AND c.lockedSetId IS NOT NULL)
    )`);
  return rows.filter((row) => {
    const identity = expected?.get(row.fixtureId);
    return !expected || identity?.cycleId === row.cycleId && identity.revisionId === row.revisionId;
  });
}

async function readArchivedOccurrences(tx: Tx, rows: readonly Occurrence[], asOf: number): Promise<TimedOccurrence[]> {
  if (!rows.length) return [];
  const closeRows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT id,fixtureId,cycleId,kind,fixtureVersion,revisionId,at,
    operationJson,integrity=SHA2(CAST(operationJson AS CHAR),256) AS validIntegrity FROM PredictionCycleOperation
    WHERE cycleId IN (${Prisma.join(rows.map(({ cycleId }) => cycleId))}) AND kind='close' AND at<=${new Date(asOf)}`);
  const closes = new Map(closeRows.map((row) => [row.cycleId, cutoffOperationFromRow(row, "close")]));
  return rows.flatMap((row) => {
    const close = closes.get(row.cycleId), kickoffAt = row.kickoff.getTime();
    if (!close || close.fixtureId !== row.fixtureId || close.cycle.lockedSetId !== row.revisionId || close.cycle.kickoffAt !== kickoffAt) return [];
    const decisionAt = close.effectiveCloseAt - 1;
    return decisionAt >= 0 && decisionAt < kickoffAt && (!row.actualStartedAt || row.actualStartedAt.getTime() > decisionAt)
      ? [{ ...row, kickoffAt, decisionAt }] : [];
  });
}

function safeSource(item: ResolvedForecastMarket, externalId: bigint): item is Extract<ResolvedForecastMarket, { available: true }> {
  if (!item.available) return false;
  const { provenance } = item;
  return provenance.kind === "local-engine" || provenance.kind === "ai" && !provenance.provisional && provenance.evaluation.status === "evaluated" ||
    provenance.kind === "api-football" && BigInt(provenance.source.externalFixtureId) === externalId;
}

function acceptedOutcomes(occurrence: TimedOccurrence, revision: StoredRevision, indexed: readonly FixturePickPrediction[] | undefined,
  goals: FeaturedGoalMarkets | undefined): PricedFallbackOutcome[] {
  const context = revision.candidate.context.context;
  if (revision.fixtureId !== occurrence.fixtureId || revision.cycleId !== occurrence.cycleId || revision.publishedAt > occurrence.decisionAt ||
    context.kickoffAt !== occurrence.kickoffAt || context.home.teamId !== occurrence.homeTeamId || context.away.teamId !== occurrence.awayTeamId ||
    BigInt(context.externalFixtureId) !== occurrence.externalId) return [];
  const supported = Object.values(revision.candidate.markets).filter(item => safeSource(item, occurrence.externalId));
  const provider = new Set(supported.flatMap(item => item.provenance.kind === "api-football"
    ? [legacyForecastMarketKey(item.market.family)] : []));
  const qualifiedAi = supported.some(item => item.provenance.kind === "ai");
  if (indexed) return indexed.flatMap((row): PricedFallbackOutcome[] => {
    if (row.fixtureId !== occurrence.fixtureId || row.cycleId !== occurrence.cycleId || row.status !== "estimated" ||
      row.probability === null || row.lossProbability === null || row.pushProbability === null || row.halfWinProbability === null ||
      row.halfLossProbability === null || row.modelVersion === null) return [];
    const source = row.source === "local-engine" ? "local-engine" : row.source === "api-football" && provider.has(row.marketKey) ? "api-football"
      : (row.source === "ai" || row.source === "ai-score-distribution") && qualifiedAi ? "ai" : undefined;
    return source ? [{ marketKey: row.marketKey, selection: row.pickKey, source,
      ...(source === "local-engine" && row.confidence !== null ? { confidence: row.confidence } : {}),
      settlementProbabilities: { win: row.probability, loss: row.lossProbability, push: row.pushProbability,
        "half-win": row.halfWinProbability, "half-loss": row.halfLossProbability } }] : [];
  });

  const launch = supported.flatMap((item): PricedFallbackOutcome[] => {
    const { market, provenance } = item;
    return Object.entries(market.probabilities).flatMap(([legacy, probability]) => {
      const selection = canonicalLegacyForecastSelection(market.family, legacy);
      return selection ? [{ marketKey: legacyForecastMarketKey(market.family), selection, source: market.source,
        ...(provenance.kind === "local-engine" ? { confidence: predictionEvidenceConfidence(provenance.sample) } : {}),
        settlementProbabilities: binaryFeaturedSettlement(probability) }] : [];
    });
  });
  const used = new Set(launch.map(({ marketKey }) => marketKey));
  const confidence = launch.find(({ source }) => source === "local-engine")?.confidence;
  const extension = (goals?.published ?? []).flatMap((market): PricedFallbackOutcome[] => {
    if (used.has(market.key) || market.source !== "local-poisson" && !(market.source === "ai-score-distribution" && qualifiedAi)) return [];
    const source = market.source === "local-poisson" ? "local-engine" : "ai";
    return market.selections.flatMap(({ key, settlementProbabilities }) => settlementProbabilities ? [{ marketKey: market.key,
      selection: key, source, settlementProbabilities, ...(source === "local-engine" && confidence !== undefined ? { confidence } : {}),
      ...(market.unrepresentedProbability === undefined ? {} : { unrepresentedProbability: market.unrepresentedProbability }) }] : []);
  });
  return [...launch, ...extension];
}

/** Display-only research across an applicable occurrence after its strict official decision abstains. */
export async function readPricedForecastFallbacks(tx: Tx, fixtureIds: readonly string[], asOf: number, oddsPermitted: boolean, locale = "en",
  expectedOccurrences?: ReadonlyMap<string, ForecastIdentity>): Promise<ReadonlyMap<string, FeaturedPrediction>> {
  const picks = new Map<string, FeaturedPrediction>();
  if (!oddsPermitted) return picks;
  const ids = [...new Set(fixtureIds)];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const rows = await readForecastPricingOccurrences(tx, ids.slice(offset, offset + 100), asOf, expectedOccurrences);
    const open = rows.filter(({ state, kickoff }) => state === "open" &&
      getPublicationDeadline(utcInstantFromEpochMilliseconds(kickoff.getTime())) > asOf);
    const closed = rows.filter(({ state, status, voidReason }) => mayRetainRecoveredPreMatchFixtureStatus(status) && eligibleFrozenFeaturedStatus(status, state) &&
      (state !== "void" || voidReason === `fixture-${status}`));
    const [official, frozen] = await Promise.all([
      readOfficialFeaturedDecisions(tx, open.map(({ revisionId }) => revisionId), asOf),
      readFrozenLocalFeaturedPicks(tx, closed.map(({ fixtureId }) => fixtureId)),
    ]);
    const current = open.flatMap(row => official.get(row.revisionId)?.status === "priced" ? [] :
      [{ ...row, kickoffAt: row.kickoff.getTime(), decisionAt: asOf }]);
    const archived = await readArchivedOccurrences(tx, closed.filter(({ fixtureId }) => frozen.get(fixtureId)?.status !== "priced"), asOf);
    const [currentQuotes, archivedQuotes] = await Promise.all([
      storedCurrentBookmakerQuotes(tx, current, asOf, localFeaturedBookmakerBetIds),
      storedArchivedFallbackBookmakerQuotes(tx, archived, asOf),
    ]);
    const candidates = [...current.filter(({ fixtureId }) => currentQuotes.has(fixtureId)),
      ...archived.filter(({ fixtureId }) => archivedQuotes.has(fixtureId))];
    const revisions = candidates.map(({ revisionId }) => revisionId);
    const [stored, indexed] = await Promise.all([storedRevisions(tx, revisions), readFixturePickPredictions(tx, revisions, exactMarkets)]);
    const extensions = await readFeaturedGoalMarkets(tx, revisions.filter((id) => !indexed.has(id)));
    for (const occurrence of candidates) {
      const { fixtureId, kickoffAt, decisionAt, revisionId } = occurrence;
      const revision = stored.get(revisionId);
      const quotes = currentQuotes.get(fixtureId) ?? archivedQuotes.get(fixtureId);
      if (!revision || !quotes) continue;
      const result = rankPricedForecastFallback({ fixtureId, kickoffAt, decisionAt, quotesPermitted: true,
        quotes: { ...quotes, provenance: occurrence.state === "open" ? "pre-match" : "historical-pre-match" },
        outcomes: acceptedOutcomes(occurrence, revision, indexed.get(revisionId), extensions.get(revisionId)) });
      if (!result) continue;
      const { marketKey, selection, settlementProbabilities, confidence, source } = result.pick;
      const identity = featuredPickIdentity(marketKey, selection, locale);
      if (!identity) continue;
      const { snapshotId: _snapshotId, receiptId: _receiptId, ...featuredQuote } = result.quote;
      void _snapshotId; void _receiptId;
      picks.set(fixtureId, featuredPredictionSchema.parse({ ...identity, source, ...(confidence === undefined ? {} : { confidence }),
        probability: settlementProbabilities.win, odds: featuredQuote.decimal, featuredQuote, pricedFallback: true }));
    }
  }
  return picks;
}
