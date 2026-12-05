import "server-only";

import { setTimeout as wait } from "node:timers/promises";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import type { JobHandlerContext, JobOutcome } from "../jobs/job-registry.ts";
import type { OddsPolicy } from "../odds/odds-contract.ts";
import { oddsPolicyHash } from "../odds/odds-input.ts";
import { oddsQuotaAllows, type OddsQuotaAllowance, type OddsQuotaUsage } from "../odds/odds-jobs.ts";
import type { createMysqlOddsStore } from "../odds/odds-mysql-store.ts";
import { ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS } from "../odds/odds-reconciliation.ts";
import type { OddsImportService } from "../odds/odds-service.ts";
import type { QuotaDay } from "./live-account.ts";

const minute = 60_000;
const retry = { status: "failed", reason: "handler-failed", retryable: true } as const;
const complete = { status: "succeeded" } as const;

type BatchRun = Readonly<{ runId: string; total: number; terminal: number }>;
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

/** Durable job state also includes expiry before claim, when no handler can project the outcome. */
export async function inspectPreMatchForecastJobs(database: Pick<DatabaseRuntime, "query">, runId: string, total: number): Promise<BatchRun> {
  const [counts] = await database.query(tx => tx.$queryRaw<{ total: bigint; terminal: bigint }[]>`
    SELECT COUNT(*) AS total, COALESCE(SUM(job.state IN ('succeeded','failed','expired')), 0) AS terminal
    FROM RunFixture entry LEFT JOIN DurableJob job ON job.id = entry.jobId AND job.refreshRunId = entry.runId
      AND job.refreshFixtureId = entry.fixtureId AND job.refreshCycleId = entry.cycleId
    WHERE entry.runId = ${runId}`);
  const terminal = Number(counts?.terminal);
  if (Number(counts?.total) !== total || !Number.isSafeInteger(terminal) || terminal < 0 || terminal > total) {
    throw new Error("Unavailable pre-match forecast progress.");
  }
  return { runId, total, terminal };
}

export function createPreMatchBatchWork(options: Readonly<{
  prepareFixtures(window: PreMatchBatchWindow, context: JobHandlerContext): Promise<boolean>;
  collectOdds: ScopedWork;
  collectHistory: ScopedWork;
  inspectRun(window: PreMatchBatchWindow): Promise<BatchRun | null>;
  processSlips(window: PreMatchBatchWindow, context: JobHandlerContext, runId: string): Promise<JobOutcome>;
  reportCollectionFailure?(phase: "odds" | "history"): void;
  now?: () => number;
  pause?(milliseconds: number, signal: AbortSignal): Promise<void>;
}>) {
  const now = options.now ?? Date.now;
  const pause = options.pause ?? ((milliseconds, signal) => wait(milliseconds, undefined, { signal }));
  async function collect(phase: "odds" | "history", work: ScopedWork, window: PreMatchBatchWindow, context: JobHandlerContext) {
    await context.checkpoint();
    try { await work(window, context); }
    catch {
      await context.checkpoint();
      options.reportCollectionFailure?.(phase);
    }
  }
  return {
    async prepare(window: PreMatchBatchWindow, context: JobHandlerContext): Promise<JobOutcome> {
      if (!await options.prepareFixtures(window, context)) return retry;
      const through = Math.min(window.prepareDeadlineAt, context.deadlineAt);
      while (through - now() > minute) {
        await collect("odds", options.collectOdds, window, context);
        if (through - now() > minute) await collect("history", options.collectHistory, window, context);
        const remaining = through - now() - minute;
        if (remaining > 0) await pause(Math.min(5 * minute, remaining), context.signal);
      }
      await context.checkpoint();
      return through < window.prepareDeadlineAt ? retry : complete;
    },
    async process(window: PreMatchBatchWindow, context: JobHandlerContext): Promise<JobOutcome> {
      while (context.deadlineAt - now() > 5_000) {
        await context.checkpoint();
        const run = await options.inspectRun(window);
        if (!run) return retry;
        if (run.terminal === run.total) return options.processSlips(window, context, run.runId);
        await pause(5_000, context.signal);
      }
      return retry;
    },
  };
}
