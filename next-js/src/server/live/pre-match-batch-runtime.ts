import "server-only";
import { countryPricingEnabled } from "../risk/rollout.ts";

import { setTimeout as wait } from "node:timers/promises";
import { addReportingDays } from "../../domain/calendar.ts";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import type { JobHandlerContext, JobOutcome } from "../jobs/job-registry.ts";
import type { OddsPolicy } from "../odds/odds-contract.ts";
import { oddsPolicyHash, oddsScopeKey } from "../odds/odds-input.ts";
import { oddsQuotaAllows, type OddsQuotaAllowance, type OddsQuotaUsage } from "../odds/odds-jobs.ts";
import type { createMysqlOddsStore } from "../odds/odds-mysql-store.ts";
import { ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS } from "../odds/odds-reconciliation.ts";
import type { OddsImportService } from "../odds/odds-service.ts";
import type { QuotaDay } from "./live-account.ts";

const minute = 60_000;
const retry = { status: "failed", reason: "handler-failed", retryable: true } as const;
const complete = { status: "succeeded" } as const;

type BatchRun = Readonly<{ runId: string; total: number; terminal: number; ready: number }>;
type ScopedWork = (window: PreMatchBatchWindow, context: JobHandlerContext) => Promise<void>;

/** Complete each catalog once per batch and provider period. Price collection can use the previous verified catalog. */
export async function collectPreMatchBatchOddsCatalogs(window: PreMatchBatchWindow, context: JobHandlerContext, options: Readonly<{
  roundId: string; providerDay: Pick<QuotaDay, "accountId" | "periodId" | "endsAt">; policy: OddsPolicy;
  store: Pick<ReturnType<typeof createMysqlOddsStore>, "hasCompleteCatalog">; service: Pick<OddsImportService, "importCatalog">;
  usage(): Promise<OddsQuotaUsage | null>; allowance: OddsQuotaAllowance; maxRequests: number; now?: () => number;
}>): Promise<void> {
  const now = options.now ?? Date.now;
  const { accountId, periodId, endsAt } = options.providerDay, policyHash = oddsPolicyHash(options.policy);
  const through = Math.min(window.prepareDeadlineAt, context.deadlineAt, endsAt);
  for (const kind of ["bets", "bookmakers"] as const) {
    if (through - now() <= ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS) return;
    const id = evidenceFingerprint({ purpose: "pre-match-batch-odds-catalog", kind, slot: window.startAt, accountId, periodId });
    if (await options.store.hasCompleteCatalog(kind, window.startAt, { accountId, policyHash, requestId: id })) continue;
    const usage = await options.usage();
    if (!usage || !oddsQuotaAllows(usage, options.allowance, options.maxRequests)) return;
    await context.checkpoint();
    const summary = await options.service.importCatalog({ id, kind, date: null, slot: window.startAt, policy: options.policy },
      { signal: context.signal, requireEntries: true }).catch(() => null);
    await context.checkpoint();
    await context.recordUsage({ provider: "football", requestReference: evidenceFingerprint({ id, roundId: options.roundId }),
      costReference: null, phase: summary ? "completed" : "uncertain", requests: summary?.requestsDispatched ?? 0, durationMs: null });
  }
}

/** Recover a stale restarted walk once per batch date, keeping each verified page available. */
export async function collectPreMatchBatchDateOdds(window: PreMatchBatchWindow, context: JobHandlerContext, options: Readonly<{
  database: Pick<DatabaseRuntime, "query">; providerDay: Pick<QuotaDay, "accountId" | "endsAt">; policy: OddsPolicy;
  service: Pick<OddsImportService, "importDate">; usage(): Promise<OddsQuotaUsage | null>; allowance: OddsQuotaAllowance; now?: () => number;
}>): Promise<void> {
  const now = options.now ?? Date.now;
  const { database, policy, providerDay } = options;
  const policyHash = oddsPolicyHash(policy), through = Math.min(window.prepareDeadlineAt, context.deadlineAt, providerDay.endsAt);
  for (const date of [window.date, addReportingDays(window.date, 1)]) {
    const at = now();
    if (through - at <= ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS) return;
    await context.checkpoint();
    const scopeKey = oddsScopeKey({ kind: "prices", date, policy });
    const first = evidenceFingerprint({ purpose: "pre-match-batch-odds", date, slot: window.startAt });
    const repair = evidenceFingerprint({ purpose: "pre-match-batch-odds-stale-repair", originalRequestId: first });
    const [receipt] = await database.query(tx => tx.$queryRaw<{ complete: bigint | number; firstStalled: bigint | number;
      repairStalled: bigint | number }[]>`
      SELECT COALESCE(MAX(status = 'complete'), 0) AS complete,
        COALESCE(MAX(requestId = ${first} AND stalled), 0) AS firstStalled,
        COALESCE(MAX(requestId = ${repair} AND stalled), 0) AS repairStalled
      FROM (
        SELECT status, JSON_VALUE(body, '$.requestId') AS requestId,
          (status = 'partial' AND JSON_CONTAINS(body, '"pagination-restarted"', '$.reasons')
            AND JSON_CONTAINS(body, '"stale-page-checkpoint"', '$.reasons')) AS stalled
        FROM OddsImportBatch
        WHERE kind = 'prices' AND scopeKey = ${scopeKey} AND policyHash = ${policyHash} AND accountId = ${providerDay.accountId}
          AND receivedAt BETWEEN ${new Date(window.startAt)} AND ${new Date(at)}
          AND JSON_VALUE(body, '$.date') = ${date} AND JSON_VALUE(body, '$.slot') = ${window.startAt}
          AND JSON_CONTAINS_PATH(body, 'one', '$.checkpoint', '$.recovery') = 0
          AND JSON_VALUE(body, '$.requestId') IN (${first}, ${repair})
          AND integrity = SHA2(CAST(body AS CHAR), 256)
      ) batchReceipts`);
    if (Number(receipt?.complete) === 1 || Number(receipt?.repairStalled) === 1) continue;
    const id = Number(receipt?.firstStalled) === 1 ? repair : first;
    const usage = await options.usage();
    if (!usage || !oddsQuotaAllows(usage, options.allowance, 1) || through - now() <= ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS) return;
    await context.checkpoint();
    try {
      const summary = await options.service.importDate({ id, kind: "prices", date, slot: window.startAt, policy }, context.signal,
        () => context.checkpoint());
      await context.recordUsage({ provider: "football", requestReference: evidenceFingerprint({ id, batchId: summary.batchId }),
        costReference: null, phase: "completed", requests: summary.requestsDispatched, durationMs: null });
      if (summary.status !== "complete") console.warn(JSON.stringify({ event: "pre-match-batch", stage: "odds",
        date, status: summary.status, batchId: summary.batchId, reason: summary.error ?? "partial-coverage" }));
    } catch {
      // A checkpoint failure must still stop this worker. The next cycle
      // resumes from saved pages, including on the other reporting date.
      await context.checkpoint();
      console.warn(JSON.stringify({ event: "pre-match-batch", stage: "odds", date, status: "retrying", reason: "collection-failed" }));
    }
  }
}

/** Count terminal jobs and potential coverage. Exact pick checks follow in discovery. */
export async function inspectPreMatchForecastJobs(database: Pick<DatabaseRuntime, "query">, runId: string, expectedTotal?: number): Promise<BatchRun> {
  const [counts] = await database.query(tx => tx.$queryRaw<{ total: bigint; terminal: bigint; ready: bigint }[]>`
    SELECT COUNT(*) AS total, COALESCE(SUM(job.state IN ('succeeded','failed','expired')), 0) AS terminal,
      COALESCE(SUM(job.state = 'succeeded' AND fixture.activeCycleId = entry.cycleId
        AND prediction.jobId = entry.jobId AND fixture.kickoff=entry.kickoffAt), 0) AS ready
    FROM RunFixture entry LEFT JOIN DurableJob job ON job.id = entry.jobId AND job.refreshRunId = entry.runId
      AND job.refreshFixtureId = entry.fixtureId AND job.refreshCycleId = entry.cycleId
    LEFT JOIN FootballFixture fixture ON fixture.id = entry.fixtureId
    LEFT JOIN PredictionCycle cycle ON cycle.id = entry.cycleId AND cycle.fixtureId = entry.fixtureId
    LEFT JOIN PredictionSet prediction ON prediction.id = cycle.currentSetId AND prediction.runId = entry.runId
    WHERE entry.runId = ${runId}`);
  const total = Number(counts?.total), terminal = Number(counts?.terminal), ready = Number(counts?.ready);
  if (!Number.isSafeInteger(total) || total < 0 || (expectedTotal !== undefined && total !== expectedTotal) ||
    !Number.isSafeInteger(terminal) || terminal < 0 || terminal > total ||
    !Number.isSafeInteger(ready) || ready < 0 || ready > terminal) {
    throw new Error("Unavailable pre-match forecast progress.");
  }
  return { runId, total, terminal, ready };
}

export function createPreMatchBatchWork(options: Readonly<{
  prepareFixtures(window: PreMatchBatchWindow, context: JobHandlerContext): Promise<boolean>;
  collectOdds: ScopedWork;
  collectHistory: ScopedWork;
  collectDiscovery?: ScopedWork;
  inspectRun(window: PreMatchBatchWindow): Promise<BatchRun | null>;
  processSlips(window: PreMatchBatchWindow, context: JobHandlerContext, runId: string, partialCoverage: boolean): Promise<JobOutcome>;
  reportCollectionFailure?(phase: "odds" | "history" | "discovery"): void;
  now?: () => number;
  pause?(milliseconds: number, signal: AbortSignal): Promise<void>;
}>) {
  const now = options.now ?? Date.now;
  const pause = options.pause ?? ((milliseconds, signal) => wait(milliseconds, undefined, { signal }));
  async function collect(phase: "odds" | "history" | "discovery", work: ScopedWork, window: PreMatchBatchWindow, context: JobHandlerContext) {
    await context.checkpoint();
    try { await work(window, context); }
    catch {
      await context.checkpoint();
      options.reportCollectionFailure?.(phase);
      return false;
    }
  }
  return {
    async prepare(window: PreMatchBatchWindow, context: JobHandlerContext, segmentEndAt: number = window.prepareDeadlineAt,
      fixturesPrepared = false): Promise<JobOutcome> {
      if (!fixturesPrepared && !await options.prepareFixtures(window, context)) return retry;
      const through = Math.min(segmentEndAt, context.deadlineAt);
      while (through - now() > minute) {
        if (window.mode === "daily" && process.env.GOAL_HINT_EARLY_PREPARATION === "true") {
          const [odds] = await Promise.all([collect("odds", options.collectOdds, window, context),
            options.collectDiscovery && collect("discovery", options.collectDiscovery, window, context)]);
          const history = through - now() > minute && await collect("history", options.collectHistory, window, context);
          await context.checkpoint();
          // Forecast jobs are themselves fenced by this successful preparation receipt.
          const run = await options.inspectRun(window);
          return run && odds !== false && history !== false ? complete : retry;
        }
        await collect("odds", options.collectOdds, window, context);
        if (options.collectDiscovery && window.mode === "daily" && through - now() > minute &&
          (countryPricingEnabled() || window.prepareDeadlineAt - now() <= 30 * minute)) {
          await collect("discovery", options.collectDiscovery, window, context);
        }
        if (through - now() > minute) await collect("history", options.collectHistory, window, context);
        const remaining = through - now() - minute;
        if (remaining > 0) await pause(Math.min(5 * minute, remaining), context.signal);
      }
      await context.checkpoint();
      return through < segmentEndAt ? retry : complete;
    },
    async process(window: PreMatchBatchWindow, context: JobHandlerContext): Promise<JobOutcome> {
      let terminal = -1, progressedAt = now();
      while (context.deadlineAt - now() > 5_000) {
        await context.checkpoint();
        const run = await options.inspectRun(window);
        if (!run) {
          console.warn(JSON.stringify({ event: "pre-match-batch", stage: "forecast", day: window.date, reason: "run-missing" }));
          return retry;
        }
        if (terminal !== run.terminal) { terminal = run.terminal; progressedAt = now(); }
        else if (now() - progressedAt >= minute) {
          console.warn(JSON.stringify({ event: "pre-match-batch", stage: "forecast", day: window.date, ...run, reason: "stalled" }));
          progressedAt = now();
        }
        // An accepted forecast can seed the publisher while the remaining jobs run.
        if (run.terminal === run.total || window.mode === "daily" && run.ready > 0)
          return options.processSlips(window, context, run.runId, run.ready < run.total);
        await pause(5_000, context.signal);
      }
      return retry;
    },
  };
}
