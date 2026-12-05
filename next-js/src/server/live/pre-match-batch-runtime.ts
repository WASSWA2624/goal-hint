import "server-only";

import { setTimeout as wait } from "node:timers/promises";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { JobHandlerContext, JobOutcome } from "../jobs/job-registry.ts";

const minute = 60_000;
const retry = { status: "failed", reason: "handler-failed", retryable: true } as const;
const complete = { status: "succeeded" } as const;

type BatchRun = Readonly<{ runId: string; total: number; terminal: number }>;
type ScopedWork = (window: PreMatchBatchWindow, context: JobHandlerContext) => Promise<void>;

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
