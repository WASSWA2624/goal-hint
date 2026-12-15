import "server-only";

import { getReportingDate, utcInstantFromEpochMilliseconds, type ReportingDate } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceSerialize } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { historyId } from "../predictions/history-input.ts";
import { refreshArchiveJson } from "../refresh/refresh-archive.ts";
import { parseOffsetInstant } from "./api-football-normalize.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const FOOTBALL_HISTORY_RETENTION_DAYS = 730;
export const FOOTBALL_HISTORY_RETENTION_MS = FOOTBALL_HISTORY_RETENTION_DAYS * DAY_MS;
const FIXTURE_PURGE_BATCH_SIZE = 1_000;
const REFRESH_OPERATIONAL_BATCH_SIZE = 50;

export function footballHistoryCutoffAt(now: number): number {
  if (!Number.isSafeInteger(now) || now < FOOTBALL_HISTORY_RETENTION_MS) throw new RangeError("Invalid football history clock.");
  return now - FOOTBALL_HISTORY_RETENTION_MS;
}

export function footballHistoryCutoffDate(now: number): ReportingDate {
  return getReportingDate(utcInstantFromEpochMilliseconds(footballHistoryCutoffAt(now)));
}

export function retainedFootballKickoff(kickoff: number | null, now: number): boolean {
  return kickoff !== null && Number.isSafeInteger(kickoff) && kickoff >= footballHistoryCutoffAt(now);
}

export function retainedApiFootballFixture(value: unknown, now: number): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value) || !("fixture" in value)) return false;
  const fixture = value.fixture;
  if (fixture === null || typeof fixture !== "object" || Array.isArray(fixture) || !("date" in fixture) ||
      typeof fixture.date !== "string") return false;
  const kickoff = parseOffsetInstant(fixture.date);
  return kickoff !== false && retainedFootballKickoff(kickoff, now);
}

const protectedFixture = Prisma.sql`
  AND NOT EXISTS (SELECT 1 FROM PredictionCycle AS cycle WHERE cycle.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM PredictionSet AS prediction WHERE prediction.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM PublishedSlipLeg AS leg WHERE leg.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM SettlementBatch AS batch WHERE batch.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM MarketSettlement AS settlement WHERE settlement.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM MarketSettlementRevision AS revision WHERE revision.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM ExtendedMarketSettlement AS settlement WHERE settlement.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM ExtendedMarketSettlementRevision AS revision WHERE revision.fixtureId = fixture.id)
  AND NOT EXISTS (SELECT 1 FROM PredictionChangeEvent AS event
    WHERE event.fixtureId = fixture.id AND event.settlementId IS NOT NULL)`;

type FixtureChildTable =
  | "SettlementEventReceipt"
  | "PredictionChangeEvent"
  | "ResultProviderObservation"
  | "FootballFixtureAudit"
  | "FixtureEvidenceSnapshotSource"
  | "IntelligenceShadowCheck"
  | "NovemberReplayAction"
  | "FixtureOddsPrice"
  | "FixtureResultState"
  | "ImpliedMarketResultEvidence"
  | "FixtureLifecycleObservation"
  | "FixtureLifecycleState"
  | "FixtureInPlayOddsHistory"
  | "FixtureInPlayOdds"
  | "FixtureFacts"
  | "FootballHistoryDetailState"
  | "LiveMatchSnapshot"
  | "NovemberReplayProjection"
  | "NovemberReplayRevision"
  | "EvidenceSourceVersion"
  | "FixtureEvidenceSnapshot"
  | "IntelligenceShadowRevision"
  | "IntelligenceShadowState"
  | "FixtureOddsState"
  | "RecoveredPreMatchOddsSnapshot"
  | "FixtureResult";

async function deleteFixtureChildren(tx: Prisma.TransactionClient, table: FixtureChildTable, fixtureIds: readonly string[]) {
  return tx.$executeRaw(Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE fixtureId IN (${Prisma.join(fixtureIds)})`);
}

async function deleteProviderOddsSnapshotChains(tx: Prisma.TransactionClient, fixtureIds: readonly string[], batchSize: number) {
  let deleted = 0;
  while (true) {
    const batch = await tx.$executeRaw(Prisma.sql`
      DELETE FROM ProviderOddsSnapshot
      WHERE id IN (
        SELECT leaf.id FROM (
          SELECT snapshot.id
          FROM ProviderOddsSnapshot AS snapshot
          WHERE snapshot.fixtureId IN (${Prisma.join(fixtureIds)})
            AND NOT EXISTS (SELECT 1 FROM ProviderOddsSnapshot AS successor WHERE successor.previousId = snapshot.id)
          LIMIT ${batchSize}
        ) AS leaf
      )`);
    deleted += batch;
    if (batch < batchSize) return deleted;
  }
}

export function createFootballFixtureDataRetention(database: DatabaseRuntime, batchSize = FIXTURE_PURGE_BATCH_SIZE) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > FIXTURE_PURGE_BATCH_SIZE) {
    throw new RangeError("Choose a football fixture purge batch size between 1 and 1000.");
  }
  return async function reconcile(at: number) {
    const cutoff = new Date(footballHistoryCutoffAt(at));
    return database.transaction(async (tx) => {
      const expired = await tx.$queryRaw<{ id: unknown }[]>(Prisma.sql`
        SELECT fixture.id
        FROM FootballFixture AS fixture FORCE INDEX (FootballFixture_kickoff_idx)
        WHERE fixture.kickoff IS NOT NULL AND fixture.kickoff < ${cutoff}
          ${protectedFixture}
        LIMIT ${batchSize}`);
      const fixtureIds = expired.map(({ id }) => historyId.parse(id));
      if (fixtureIds.length === 0) return { deletedFixtures: 0, deletedRows: 0, deletedByTable: {}, complete: true };

      const deletedByTable: Partial<Record<FixtureChildTable | "ProviderOddsSnapshot", number>> = {};
      const deleteTable = async (table: FixtureChildTable) => {
        const deleted = await deleteFixtureChildren(tx, table, fixtureIds);
        deletedByTable[table] = (deletedByTable[table] ?? 0) + deleted;
      };

      await deleteTable("SettlementEventReceipt");
      await deleteTable("PredictionChangeEvent");
      await deleteTable("ResultProviderObservation");
      await deleteTable("FootballFixtureAudit");
      await deleteTable("FixtureEvidenceSnapshotSource");
      await tx.$executeRaw(Prisma.sql`UPDATE IntelligenceShadowState
        SET latestRevisionId = NULL, latestEligibleRevisionId = NULL
        WHERE fixtureId IN (${Prisma.join(fixtureIds)})`);
      await deleteTable("IntelligenceShadowCheck");
      await deleteTable("NovemberReplayAction");
      await deleteTable("FixtureOddsPrice");
      await deleteTable("FixtureResultState");
      await deleteTable("ImpliedMarketResultEvidence");
      await deleteTable("FixtureLifecycleObservation");
      await deleteTable("FixtureLifecycleState");
      await deleteTable("FixtureInPlayOddsHistory");
      await deleteTable("FixtureInPlayOdds");
      await deleteTable("FixtureFacts");
      await deleteTable("FootballHistoryDetailState");
      await deleteTable("LiveMatchSnapshot");
      await deleteTable("NovemberReplayProjection");
      await deleteTable("NovemberReplayRevision");
      await deleteTable("EvidenceSourceVersion");
      await deleteTable("FixtureEvidenceSnapshot");
      await deleteTable("IntelligenceShadowRevision");
      await deleteTable("IntelligenceShadowState");
      await deleteTable("FixtureOddsState");
      await deleteTable("RecoveredPreMatchOddsSnapshot");
      deletedByTable.ProviderOddsSnapshot = await deleteProviderOddsSnapshotChains(tx, fixtureIds, batchSize);
      await deleteTable("FixtureResult");

      const deletedFixtures = await tx.$executeRaw(Prisma.sql`DELETE FROM FootballFixture
        WHERE id IN (${Prisma.join(fixtureIds)})`);
      const deletedRows = deletedFixtures + Object.values(deletedByTable).reduce((total, count) => total + count, 0);
      return { deletedFixtures, deletedRows, deletedByTable, complete: fixtureIds.length < batchSize };
    }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
  };
}

export function createHistoricalPayloadRetention(database: DatabaseRuntime, batchSize = FIXTURE_PURGE_BATCH_SIZE) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > FIXTURE_PURGE_BATCH_SIZE) {
    throw new RangeError("Choose a football payload purge batch size between 1 and 1000.");
  }
  return async function reconcile() {
    return database.transaction(async (tx) => {
      const sourcePages = await tx.$queryRaw<{ id: unknown }[]>(Prisma.sql`
        SELECT id FROM FootballHistorySourcePage
        ORDER BY retrievedAt, id
        LIMIT ${batchSize}`);
      const sourceIds = sourcePages.map(({ id }) => String(id));
      let deletedSourcePages = 0;
      if (sourceIds.length > 0) {
        await tx.$executeRaw(Prisma.sql`
          UPDATE FootballProviderCoverage
          SET lastResponseId = NULL
          WHERE lastResponseId IN (${Prisma.join(sourceIds)})`);
        deletedSourcePages = await tx.$executeRaw(Prisma.sql`
          DELETE FROM FootballHistorySourcePage
          WHERE id IN (${Prisma.join(sourceIds)})`);
      }

      const resultBatches = await tx.$queryRaw<{ id: unknown }[]>(Prisma.sql`
        SELECT batch.id
        FROM ResultSyncBatch AS batch
        WHERE batch.completedAt IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM ResultProviderObservation AS observation WHERE observation.batchId = batch.id)
        ORDER BY batch.completedAt, batch.id
        LIMIT ${batchSize}`);
      const batchIds = resultBatches.map(({ id }) => String(id));
      let deletedObservations = 0;
      let deletedResultBatches = 0;
      if (batchIds.length > 0) {
        deletedObservations = await tx.$executeRaw(Prisma.sql`
          DELETE FROM ResultProviderObservation
          WHERE batchId IN (${Prisma.join(batchIds)})`);
        deletedResultBatches = await tx.$executeRaw(Prisma.sql`
          DELETE FROM ResultSyncBatch
          WHERE id IN (${Prisma.join(batchIds)})
            AND NOT EXISTS (SELECT 1 FROM ResultProviderObservation AS observation WHERE observation.batchId = ResultSyncBatch.id)`);
      }

      const deletedRows = deletedSourcePages + deletedObservations + deletedResultBatches;
      return {
        deletedRows,
        deletedByTable: {
          FootballHistorySourcePage: deletedSourcePages,
          ResultProviderObservation: deletedObservations,
          ResultSyncBatch: deletedResultBatches,
        },
        complete: sourceIds.length < batchSize && batchIds.length < batchSize,
      };
    }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
  };
}

function compactTerminalFallbackStage(jobId: string, parsed: unknown): unknown {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("A terminal fallback stage is not a valid record.");
  }
  const stage = parsed as Record<string, unknown>;
  if (stage.jobId !== jobId || stage.phase !== "fallback" || stage.kind !== "completed" ||
      typeof stage.attemptId !== "string" || !/^[a-f0-9]{64}$/u.test(stage.attemptId) ||
      typeof stage.at !== "number" || !Number.isSafeInteger(stage.at) ||
      stage.value === null || typeof stage.value !== "object" || Array.isArray(stage.value)) {
    throw new Error("A terminal fallback stage failed its identity checks.");
  }
  const value = stage.value as Record<string, unknown>;
  return {
    jobId,
    phase: "fallback",
    kind: "completed",
    attemptId: stage.attemptId,
    at: stage.at,
    value: Object.hasOwn(value, "sources") ? { sources: value.sources } : {},
  };
}

export function createPredictionRefreshOperationalRetention(database: DatabaseRuntime, batchSize = REFRESH_OPERATIONAL_BATCH_SIZE) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
    throw new RangeError("Choose a prediction refresh cleanup batch size between 1 and 1000.");
  }
  return async function reconcile() {
    return database.transaction(async (tx) => {
      const jobs = await tx.$queryRaw<{ jobId: string }[]>(Prisma.sql`
        SELECT intent.jobId
        FROM PredictionRefreshIntent AS intent
        JOIN DurableJob AS job ON job.id = intent.jobId
        JOIN PredictionRefreshOutcome AS outcome ON outcome.jobId = job.id
        WHERE job.state IN ('succeeded','failed','expired','cancelled','dead')
          AND job.finishedAt IS NOT NULL
        ORDER BY job.finishedAt, job.id
        LIMIT ${batchSize}`);
      const jobIds = jobs.map(({ jobId }) => String(jobId));
      if (jobIds.length === 0) {
        return { deletedIntents: 0, deletedStages: 0, compactedFallbackStages: 0, complete: true };
      }

      const fallbackStages = await tx.$queryRaw<{ jobId: string; integrity: string; sealed: unknown; body: unknown }[]>(Prisma.sql`
        SELECT jobId, integrity, integrity = SHA2(CAST(body AS CHAR), 256) AS sealed, body
        FROM PredictionRefreshStage
        WHERE jobId IN (${Prisma.join(jobIds)}) AND phase = 'fallback' AND kind = 'completed'`);
      for (const row of fallbackStages) {
        if (![true, 1, 1n].includes(row.sealed as boolean | number | bigint)) {
          throw new Error("A terminal fallback stage failed its database seal.");
        }
        const parsed = refreshArchiveJson(row.body);
        const compact = evidenceSerialize(compactTerminalFallbackStage(row.jobId, parsed));
        if (evidenceSerialize(parsed) === compact) continue;
        const updated = await tx.$executeRaw(Prisma.sql`
          UPDATE PredictionRefreshStage
          SET integrity = SHA2(CAST(JSON_EXTRACT(${compact}, '$') AS CHAR), 256),
            body = JSON_EXTRACT(${compact}, '$')
          WHERE jobId = ${row.jobId} AND phase = 'fallback' AND kind = 'completed'
            AND integrity = ${row.integrity}`);
        if (updated !== 1) throw new Error("A terminal fallback stage changed during cleanup.");
      }

      const deletedStages = await tx.$executeRaw(Prisma.sql`
        DELETE FROM PredictionRefreshStage
        WHERE jobId IN (${Prisma.join(jobIds)})
          AND NOT (phase = 'fallback' AND kind = 'completed')`);
      const deletedIntents = await tx.$executeRaw(Prisma.sql`
        DELETE FROM PredictionRefreshIntent WHERE jobId IN (${Prisma.join(jobIds)})`);
      return {
        deletedIntents,
        deletedStages,
        compactedFallbackStages: fallbackStages.length,
        complete: jobIds.length < batchSize,
      };
    }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
  };
}
