import "server-only";

import { getReportingDate, utcInstantFromEpochMilliseconds, type ReportingDate } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { parseOffsetInstant } from "./api-football-normalize.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const FOOTBALL_HISTORY_RETENTION_DAYS = 730;
export const FOOTBALL_HISTORY_RETENTION_MS = FOOTBALL_HISTORY_RETENTION_DAYS * DAY_MS;
const AUDIT_PURGE_BATCH_SIZE = 1_000;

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

export function createFootballFixtureAuditRetention(database: DatabaseRuntime, batchSize = AUDIT_PURGE_BATCH_SIZE) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > AUDIT_PURGE_BATCH_SIZE) {
    throw new RangeError("Choose a football audit purge batch size between 1 and 1000.");
  }
  let completedDate: ReportingDate | null = null;
  return async function reconcile(at: number) {
    const date = getReportingDate(utcInstantFromEpochMilliseconds(at));
    if (completedDate === date) return { deleted: 0, complete: true };
    const cutoff = new Date(footballHistoryCutoffAt(at));
    const batch = await database.transaction(async (tx) => {
      const deleted = await tx.$executeRaw(Prisma.sql`
        DELETE FROM FootballFixtureAudit
        WHERE fixtureId IN (
          SELECT fixture.id
          FROM FootballFixture AS fixture FORCE INDEX (FootballFixture_kickoff_idx)
          WHERE fixture.provider = 'api-football' AND fixture.kickoff < ${cutoff}
            AND NOT EXISTS (SELECT 1 FROM PredictionSet AS prediction
              WHERE prediction.fixtureId = fixture.id AND prediction.publishedAt IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM PublishedSlipLeg AS leg WHERE leg.fixtureId = fixture.id)
        )
        ORDER BY id
        LIMIT ${batchSize}`);
      const remaining = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT audit.id
        FROM FootballFixture AS fixture FORCE INDEX (FootballFixture_kickoff_idx)
        JOIN FootballFixtureAudit AS audit ON audit.fixtureId = fixture.id
        WHERE fixture.provider = 'api-football' AND fixture.kickoff < ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM PredictionSet AS prediction
            WHERE prediction.fixtureId = fixture.id AND prediction.publishedAt IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM PublishedSlipLeg AS leg WHERE leg.fixtureId = fixture.id)
        LIMIT 1`);
      return { deleted, more: remaining.length > 0 };
    }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
    if (!batch.more) completedDate = date;
    return { deleted: batch.deleted, complete: !batch.more };
  };
}
