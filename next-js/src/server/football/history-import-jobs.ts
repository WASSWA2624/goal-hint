import "server-only";

import { z } from "zod";
import { getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { historyImportPhases, type historyImportCoverage, type historyImportStatus, type HistoryImportPhase } from "../../domain/football-coverage.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import type { JobQueue } from "../jobs/job-contract.ts";
import { jobFingerprint, jobInstant, parseJobEnvelope } from "../jobs/job-input.ts";
import { defineJob, type JobHandlerContext, type JobOutcome } from "../jobs/job-registry.ts";
import { DAILY_SELECTION_TYPE, HOURLY_SELECTION_TYPE } from "../selection/selection-trigger.ts";

type HistoryImportReport = Readonly<{ coverage?: z.infer<typeof historyImportCoverage>; complete: boolean; stopped: string | null }>;
type ArchiveStep = (signal: AbortSignal) => Promise<HistoryImportReport>;
const workerPhases = [...historyImportPhases, "reference"] as const;
type WorkerPhase = HistoryImportPhase | "reference";

const type = "football.history";
const handlerVersion = 1;
const intervalMs = 30 * 60_000;
const providerDayMs = 24 * 60 * 60_000;
const timeoutMs = 5 * 60_000;
const payload = z.strictObject({ phase: z.enum(workerPhases), slot: jobInstant });
const quotaStops = new Set(["quota-denied", "rate-limited", "provider-day-ended", "odds-mapping-quota-unavailable"]);
const unavailableStops = new Set(["operation-not-authorized", "authentication-error", "invalid-credential", "subscription-expired", "unconfigured"]);
const plannedStops = new Set(["request-budget", "target-limit", "chunk-budget", "interrupted", "shared-work-pending", "detail-work-busy"]);
const recheckNextProviderDay = new Set<WorkerPhase>(["fixtures", "odds-mapping"]);

/** The scheduled selection lanes own due fixture discovery for today and the upcoming window. */
export async function currentFixtureWorkDue(database: Pick<DatabaseRuntime, "query">, at: number): Promise<boolean> {
  const now = new Date(at);
  const job = await database.query((tx) => tx.durableJob.findFirst({ where: {
    type: { in: [DAILY_SELECTION_TYPE, HOURLY_SELECTION_TYPE] }, handlerVersion: 1, expiresAt: { gt: now },
    OR: [{ state: "pending", availableAt: { lte: now } },
      { state: "running", leaseExpiresAt: { gt: now }, attemptDeadlineAt: { gt: now } }],
  }, select: { id: true } }));
  return job !== null;
}

export function latestHistoryImportSlot(now: number) {
  return Math.floor(now / intervalMs) * intervalMs;
}

export function historyImportEnvelopes(slot: number, { includeReference = false } = {}) {
  return (includeReference ? workerPhases : historyImportPhases).map((phase) => {
    const identity = { phase, slot };
    return parseJobEnvelope({ version: 1, type, handlerVersion, idempotencyKey: jobFingerprint(identity),
      payload: identity, refresh: null, priority: 0, notBefore: slot, expiresAt: slot + intervalMs,
      maxAttempts: 3, timeoutMs, leaseMs: 30_000, fallbackReserveMs: 0,
      backoff: { baseMs: 60_000, maxMs: 300_000 } });
  });
}

export function createHistoryImportJob({ database, queue, enabled, steps }: Readonly<{
  database: DatabaseRuntime; queue: Pick<JobQueue, "assertOwned">; enabled: boolean;
  steps: Readonly<Partial<Record<WorkerPhase, ArchiveStep>>>;
}>) {
  async function record(context: JobHandlerContext, phase: WorkerPhase, status: z.infer<typeof historyImportStatus>,
    coverage?: HistoryImportReport["coverage"]) {
    await context.checkpoint();
    await database.transaction(async (tx) => {
      const now = await queue.assertOwned(tx, context.lease);
      const update = { status, updatedAt: new Date(now), ...(coverage && { coverage }) };
      await tx.footballHistoryImportStatus.upsert({ where: { phase }, update,
        create: { phase, ...update, coverage: coverage ?? Prisma.DbNull } });
    });
  }

  return defineJob({ type, handlerVersion, payload, eligible: () => enabled,
    async handle({ phase, slot }, context): Promise<JobOutcome> {
      const step = steps[phase];
      if (step && recheckNextProviderDay.has(phase)) {
        const checkpoint = await database.query((tx) => tx.footballHistoryImportStatus.findUnique({ where: { phase },
          select: { status: true, updatedAt: true } }));
        const providerDayStart = Math.floor(slot / providerDayMs) * providerDayMs;
        const recheckSince = phase === "fixtures" ? Math.max(providerDayStart,
          getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(slot))).startInclusive) : providerDayStart;
        if (checkpoint?.status === "caught-up" && checkpoint.updatedAt.getTime() >= recheckSince)
          return { status: "succeeded" };
      }
      await record(context, phase, "running");
      if (!step) {
        await record(context, phase, "unavailable");
        return { status: "succeeded" };
      }

      let report: HistoryImportReport;
      try { report = await step(context.signal); }
      catch {
        await record(context, phase, "retrying");
        return { status: "failed", reason: "handler-failed", retryable: true };
      }
      const { stopped } = report;
      if (stopped && quotaStops.has(stopped)) {
        await record(context, phase, "waiting-quota", report.coverage);
        return { status: "succeeded" };
      }
      if (stopped && unavailableStops.has(stopped)) {
        await record(context, phase, "unavailable", report.coverage);
        return { status: "succeeded" };
      }
      if (stopped === "current-fixture-work-due") {
        await record(context, phase, "pending", report.coverage);
        return { status: "failed", reason: "handler-failed", retryable: true };
      }
      if (stopped && !plannedStops.has(stopped)) {
        await record(context, phase, "retrying", report.coverage);
        return { status: "failed", reason: "handler-failed", retryable: true };
      }
      await record(context, phase, report.complete ? "caught-up" : "pending", report.coverage);
      return { status: "succeeded" };
    } });
}
