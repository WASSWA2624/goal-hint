import "server-only";

import { z } from "zod";
import { parseReportingDate, type ReportingDate } from "../../domain/calendar.ts";
import {
  preMatchBatchAllowsWork, preMatchBatchProcessReserve, preMatchBatchWindow, type PreMatchBatchWindow,
} from "../../domain/pre-match-batch.ts";
import type { JobEnvelope, JobQueue, StoredJob } from "../jobs/job-contract.ts";
import { durableJobId, jobFingerprint, parseJobEnvelope } from "../jobs/job-input.ts";
import { defineJob, type JobHandlerContext, type JobOutcome } from "../jobs/job-registry.ts";

export const PRE_MATCH_BATCH_TYPE = "football.pre-match-batch";
const handlerVersion = 1;
const stageSchema = z.enum(["prepare", "process"]);
type Stage = z.infer<typeof stageSchema>;
const payload = z.strictObject({ date: z.iso.date().refine(value => !value.startsWith("0000")), mode: z.enum(["daily", "exception"]), stage: stageSchema,
  processReserveMinutes: z.number().int().min(preMatchBatchProcessReserve.minimumMinutes).max(preMatchBatchProcessReserve.maximumMinutes) });
type Payload = z.infer<typeof payload>;
type StageWork = (window: PreMatchBatchWindow, context: JobHandlerContext) => Promise<JobOutcome>;
type StageQueue = Pick<JobQueue, "enqueue" | "inspect">;

function fromPayload(value: Payload): PreMatchBatchWindow {
  const date = parseReportingDate(value.date);
  return preMatchBatchWindow(date, value.mode === "exception" ? date : undefined, value.processReserveMinutes);
}

function stageDeadline(window: PreMatchBatchWindow, stage: Stage) {
  return stage === "prepare" ? window.prepareDeadlineAt : window.deadlineAt;
}

export function preMatchBatchStageEnvelope(window: PreMatchBatchWindow, stage: Stage): JobEnvelope {
  const body = payload.parse({ date: window.date, mode: window.mode, processReserveMinutes: window.processReserveMinutes, stage });
  return parseJobEnvelope({ version: 1, type: PRE_MATCH_BATCH_TYPE, handlerVersion, payload: body, refresh: null,
    idempotencyKey: jobFingerprint({ type: PRE_MATCH_BATCH_TYPE, date: body.date, stage }),
    notBefore: window.startAt, expiresAt: stageDeadline(window, stage), priority: 10,
    maxAttempts: 16, timeoutMs: 60 * 60_000, leaseMs: 30_000, fallbackReserveMs: 0,
    backoff: { baseMs: 30_000, maxMs: 5 * 60_000 } });
}

function pinnedWindow(job: StoredJob, date: ReportingDate, stage: Stage): PreMatchBatchWindow | null {
  const parsed = payload.safeParse(job.envelope.payload);
  if (!parsed.success || parsed.data.date !== date || parsed.data.stage !== stage) return null;
  const window = fromPayload(parsed.data);
  const envelope = preMatchBatchStageEnvelope(window, stage);
  return job.id === durableJobId(envelope) && jobFingerprint(job.envelope) === jobFingerprint(envelope) ? window : null;
}

/** Enqueue the next eligible stage. Persisted timing wins over runtime reserve changes after a stage is queued. */
export async function reconcilePreMatchBatchStages(queue: StageQueue, window: PreMatchBatchWindow, at: number) {
  const prepareEnvelope = preMatchBatchStageEnvelope(window, "prepare");
  let prepare = await queue.inspect(durableJobId(prepareEnvelope));
  if (!prepare && preMatchBatchAllowsWork(window, at) && at < window.prepareDeadlineAt) prepare = await queue.enqueue(prepareEnvelope);
  const pinned = prepare ? pinnedWindow(prepare, window.date, "prepare") : null;
  if (prepare && pinned?.mode !== window.mode) return { prepare, process: null, policyMatches: false };

  const effective = pinned ?? window, processEnvelope = preMatchBatchStageEnvelope(effective, "process");
  let process = await queue.inspect(durableJobId(processEnvelope));
  if (process && pinnedWindow(process, effective.date, "process")?.prepareDeadlineAt !== effective.prepareDeadlineAt)
    return { prepare, process, policyMatches: false };
  if (!process && prepare?.state === "succeeded" && preMatchBatchAllowsWork(effective, at)) process = await queue.enqueue(processEnvelope);
  return { prepare, process, policyMatches: true };
}

export function createPreMatchBatchStageJob(options: Readonly<{
  queue: Pick<StageQueue, "inspect">;
  windowForDate(date: ReportingDate): PreMatchBatchWindow | null;
  prepare: StageWork;
  process: StageWork;
  now?: () => number;
}>) {
  const now = options.now ?? Date.now;
  function eligible(value: Payload) {
    const window = fromPayload(value), current = options.windowForDate(window.date), at = now();
    return current?.mode === window.mode && preMatchBatchAllowsWork(window, at) && at < stageDeadline(window, value.stage);
  }
  return defineJob({ type: PRE_MATCH_BATCH_TYPE, handlerVersion, payload, eligible, async handle(value, context) {
    const window = pinnedWindow(context.lease.job, parseReportingDate(value.date), value.stage);
    if (!window) return { status: "failed", reason: "invalid-payload", retryable: false };
    if (!eligible(value)) return { status: "failed", reason: "eligibility-expired", retryable: false };
    await context.checkpoint();
    if (value.stage === "process") {
      const prepare = await options.queue.inspect(durableJobId(preMatchBatchStageEnvelope(window, "prepare")));
      if (prepare?.state !== "succeeded" || pinnedWindow(prepare, window.date, "prepare")?.prepareDeadlineAt !== window.prepareDeadlineAt)
        return { status: "failed", reason: "non-retryable", retryable: false };
      await context.checkpoint();
    }
    return options[value.stage](window, context);
  } });
}
