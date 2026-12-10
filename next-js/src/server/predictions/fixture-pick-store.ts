import "server-only";

import { isIndexedForecastRegistry, SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION } from "../../domain/market-registry.ts";
import { predictionPickCatalogue, predictionPickDefinition, supportedPredictionPicks, type PredictionPickDefinition } from "../../domain/prediction-pick-catalogue.ts";
import { GOAL_MARKET_RULE_VERSION } from "../../domain/score-distribution-markets.ts";
import { Prisma, type FixturePickPrediction as StoredPick } from "../generated/prisma/client.ts";
import { localGoalDefaults } from "../intelligence/local-goals-fit.ts";
import { unavailableForecastMarkets, type ForecastDecision } from "./forecast-decision.ts";
import { historyFail } from "./history-contract.ts";
import type { RefreshPublicationResult } from "./publication-contract.ts";

type Tx = Prisma.TransactionClient;
export type FixturePickPrediction = Readonly<StoredPick & PredictionPickDefinition>;
type MarketEstimate = ForecastDecision["markets"][number];

/** Transfer the fraction of team-level evidence supported by the weaker of the
 * two recency-weighted samples. The model's minimum team count sets the scale.
 * The score describes sample support, independently of estimated win chance. */
export function predictionEvidenceConfidence(sample: MarketEstimate["confidence"]["sample"]): number {
  if (!sample) return 0;
  const effective = Math.min(Number(sample.homeEffectiveMatches), Number(sample.awayEffectiveMatches));
  return Math.round(100 * effective / (effective + localGoalDefaults.minimumTeamMatches));
}

/** Reuse the sealed decision for historical projections and for new indexed writes. */
export function fixturePickRowsFromDecision(refresh: Pick<RefreshPublicationResult,
  "id" | "cycleId" | "fixtureId" | "outcome" | "revisionId" | "forecastDecision">): readonly StoredPick[] {
  const { forecastDecision: decision, cycleId, fixtureId, outcome } = refresh;
  if (!decision || outcome === "skipped") return [];
  const revisionId = outcome === "published" ? refresh.revisionId : null;
  const complete = isIndexedForecastRegistry(decision.registryVersion);
  const catalogue = decision.registryVersion === SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION ? supportedPredictionPicks : predictionPickCatalogue;
  const estimated = new Map<string, MarketEstimate>(decision.markets.map((market) => [market.marketKey, market]));
  const unavailable = new Map(unavailableForecastMarkets(decision).map(({ marketKey, reason }) => [marketKey, reason]));
  return catalogue.map(({ marketKey, pickKey, family, period, line, side }, sortOrder): StoredPick => {
    const identity = { refreshResultId: refresh.id, revisionId, cycleId, fixtureId, marketKey, pickKey, family, period, line, side, sortOrder };
    const market = estimated.get(marketKey), pick = market?.selections.find(({ key }) => key === pickKey);
    if (market && pick) {
      if (revisionId === null || complete && Number(market.unrepresentedProbability) !== 0) return historyFail("invalid-state");
      const { outcomes } = pick;
      return { ...identity, status: "estimated", probability: Number(pick.winProbability), confidence: predictionEvidenceConfidence(market.confidence.sample),
        source: market.source, modelVersion: market.provenance.modelVersion, calibrationVersion: market.confidence.calibrationVersion,
        ruleVersion: market.ruleVersion, lossProbability: Number(outcomes.loss), pushProbability: Number(outcomes.push),
        halfWinProbability: Number(outcomes["half-win"]), halfLossProbability: Number(outcomes["half-loss"]), unavailableReason: null };
    }
    const reason = unavailable.get(marketKey);
    if (complete && (!reason || decision.registryVersion === SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION && revisionId !== null)) return historyFail("invalid-state");
    return { ...identity, status: "unavailable", probability: null, confidence: null, source: null, modelVersion: null, calibrationVersion: null,
      ruleVersion: GOAL_MARKET_RULE_VERSION, lossProbability: null, pushProbability: null, halfWinProbability: null, halfLossProbability: null,
      unavailableReason: reason ?? "not-in-forecast-registry" };
  });
}

/** Runs with the fixture lock, after the source receipt and before commit. */
export async function appendFixturePickPredictions(tx: Tx, refresh: RefreshPublicationResult): Promise<void> {
  if (!isIndexedForecastRegistry(refresh.forecastDecision?.registryVersion)) return;
  const rows = fixturePickRowsFromDecision(refresh);
  if (!rows.length) return historyFail("invalid-state");
  await tx.fixturePickPrediction.createMany({ data: [...rows] });
}

export function hydrateFixturePickPrediction(row: StoredPick): FixturePickPrediction {
  const definition = predictionPickDefinition(row.marketKey, row.pickKey);
  if (!definition || row.family !== definition.family || row.period !== definition.period || row.line !== definition.line || row.side !== definition.side)
    return historyFail("invalid-state");
  return Object.freeze({ ...row, ...definition });
}

export async function readFixturePickPredictions(tx: Tx, revisionIds: readonly string[], marketKeys?: readonly string[]):
  Promise<ReadonlyMap<string, readonly FixturePickPrediction[]>> {
  const groups = new Map<string, FixturePickPrediction[]>();
  if (revisionIds.length === 0 || marketKeys?.length === 0) return groups;
  const rows = await tx.fixturePickPrediction.findMany({ where: { revisionId: { in: [...revisionIds] },
    ...(marketKeys ? { marketKey: { in: [...marketKeys] } } : {}) }, orderBy: { sortOrder: "asc" } });
  for (const row of rows) {
    if (row.revisionId === null) return historyFail("invalid-state");
    const group = groups.get(row.revisionId) ?? [];
    group.push(hydrateFixturePickPrediction(row));
    groups.set(row.revisionId, group);
  }
  return groups;
}

/** Exact abstention for a fixture that has no accepted prediction in its current occurrence. */
export async function readUnavailableFixturePickPredictions(tx: Tx, fixtureIds: readonly string[]):
  Promise<ReadonlyMap<string, readonly FixturePickPrediction[]>> {
  const groups = new Map<string, FixturePickPrediction[]>();
  if (fixtureIds.length === 0) return groups;
  const attempts = await tx.$queryRaw<{ id: string }[]>`SELECT ranked.id FROM (
    SELECT receipt.id, ROW_NUMBER() OVER (PARTITION BY receipt.fixtureId
      ORDER BY receipt.fixtureVersion DESC,receipt.runSequence DESC,receipt.at DESC,receipt.id DESC) AS position
    FROM PredictionRefreshResult receipt
    JOIN FootballFixture fixture ON fixture.id=receipt.fixtureId AND fixture.activeCycleId=receipt.cycleId
    WHERE receipt.fixtureId IN (${Prisma.join(fixtureIds)}) AND receipt.outcome='unavailable'
      AND EXISTS (SELECT 1 FROM FixturePickPrediction pick WHERE pick.refreshResultId=receipt.id)
  ) ranked WHERE ranked.position=1`;
  if (!attempts.length) return groups;
  const rows = await tx.fixturePickPrediction.findMany({ where: { refreshResultId: { in: attempts.map(({ id }) => id) } },
    orderBy: { sortOrder: "asc" } });
  for (const row of rows) {
    if (row.revisionId !== null || row.status !== "unavailable") return historyFail("invalid-state");
    const group = groups.get(row.fixtureId) ?? [];
    group.push(hydrateFixturePickPrediction(row));
    groups.set(row.fixtureId, group);
  }
  return groups;
}
