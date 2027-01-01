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
const attemptLimitMs = 60 * 60_000;
const earlyPreparationStages = ["prepare-early", "prepare-middle"] as const;
const stageSchema = z.enum([...earlyPreparationStages, "prepare", "process"]);
type Stage = z.infer<typeof stageSchema>;
const payload = z.strictObject({ date: z.iso.date().refine(value => !value.startsWith("0000")), mode: z.enum(["daily", "exception"]), stage: stageSchema,
  processReserveMinutes: z.number().int().min(preMatchBatchProcessReserve.minimumMinutes).max(preMatchBatchProcessReserve.maximumMinutes) });
type Payload = z.infer<typeof payload>;
type StageWork = (window: PreMatchBatchWindow, context: JobHandlerContext) => Promise<JobOutcome>;
type PrepareWork = (window: PreMatchBatchWindow, context: JobHandlerContext, segmentEndAt: number, fixturesPrepared: boolean) => Promise<JobOutcome>;
type StageQueue = Pick<JobQueue, "enqueue" | "inspect">;

function fromPayload(value: Payload): PreMatchBatchWindow {
  const date = parseReportingDate(value.date);
  return preMatchBatchWindow(date, value.mode === "exception" ? date : undefined, value.processReserveMinutes);
}

function preparationStages(window: PreMatchBatchWindow): readonly Exclude<Stage, "process">[] {
  const segments = Math.ceil((window.prepareDeadlineAt - window.startAt) / attemptLimitMs);
  return [...earlyPreparationStages.slice(0, segments - 1), "prepare"];
}

function stageInterval(window: PreMatchBatchWindow, stage: Stage) {
  if (stage === "process") return { notBefore: window.startAt, expiresAt: window.deadlineAt };
  const index = preparationStages(window).indexOf(stage);
  if (index < 0) return null;
  const notBefore = window.startAt + index * attemptLimitMs;
  return { notBefore, expiresAt: Math.min(notBefore + attemptLimitMs, window.prepareDeadlineAt) };
}

export function preMatchBatchStageEnvelope(window: PreMatchBatchWindow, stage: Stage): JobEnvelope {
  const body = payload.parse({ date: window.date, mode: window.mode, processReserveMinutes: window.processReserveMinutes, stage });
  const interval = stageInterval(window, stage);
  if (!interval) throw new RangeError("Unexpected pre-match preparation segment.");
  return parseJobEnvelope({ version: 1, type: PRE_MATCH_BATCH_TYPE, handlerVersion, payload: body, refresh: null,
    idempotencyKey: jobFingerprint({ type: PRE_MATCH_BATCH_TYPE, date: body.date, stage }),
    ...interval, priority: 10, maxAttempts: 16, timeoutMs: attemptLimitMs, leaseMs: 30_000, fallbackReserveMs: 0,
    backoff: { baseMs: 30_000, maxMs: 5 * 60_000 } });
}

function pinnedWindow(job: StoredJob, date: ReportingDate, stage: Stage): PreMatchBatchWindow | null {
  const parsed = payload.safeParse(job.envelope.payload);
  if (!parsed.success || parsed.data.date !== date || parsed.data.stage !== stage) return null;
  const window = fromPayload(parsed.data);
  if (!stageInterval(window, stage)) return null;
  const envelope = preMatchBatchStageEnvelope(window, stage);
  if (job.id !== durableJobId(envelope)) return null;
  // A canonical preparation queued on the former schedule keeps its original identity and lease.
  const expected = stage === "prepare" && job.envelope.notBefore === window.startAt ? { ...envelope, notBefore: window.startAt } : envelope;
  return jobFingerprint(job.envelope) === jobFingerprint(expected) ? window : null;
}

export function hasSuccessfulPreMatchPreparation(job: StoredJob | null, window: PreMatchBatchWindow): boolean {
  const pinned = job?.state === "succeeded" && pinnedWindow(job, window.date, "prepare");
  return !!pinned && pinned.mode === window.mode && pinned.prepareDeadlineAt === window.prepareDeadlineAt;
}

/** Enqueue the next eligible stage. Persisted timing wins over runtime reserve changes after a stage is queued. */
export async function reconcilePreMatchBatchStages(queue: StageQueue, window: PreMatchBatchWindow, at: number) {
  const regular = preMatchBatchStageEnvelope(window, "prepare");
  // A fresh run can claim preparation immediately. Existing jobs retain their pinned intervals.
  const prepareEnvelope = window.mode === "daily" && globalThis.process.env.GOAL_HINT_EARLY_PREPARATION === "true"
    ? { ...regular, notBefore: window.startAt } : regular;
  let prepare = await queue.inspect(durableJobId(prepareEnvelope));
  if (!prepare && preMatchBatchAllowsWork(window, at) && at < window.prepareDeadlineAt) prepare = await queue.enqueue(prepareEnvelope);
  const pinned = prepare ? pinnedWindow(prepare, window.date, "prepare") : null;
  if (prepare && pinned?.mode !== window.mode) return { prepare, process: null, policyMatches: false };

  const effective = pinned ?? window, processEnvelope = preMatchBatchStageEnvelope(effective, "process");
  if (pinned && prepare && prepare.envelope.notBefore > pinned.startAt && at < pinned.prepareDeadlineAt) {
    for (const stage of preparationStages(pinned)) {
      if (stage === "prepare") break;
      const envelope = preMatchBatchStageEnvelope(pinned, stage);
      if (at < envelope.expiresAt && !await queue.inspect(durableJobId(envelope))) await queue.enqueue(envelope);
    }
  }
  let process = await queue.inspect(durableJobId(processEnvelope));
  if (process && pinnedWindow(process, effective.date, "process")?.prepareDeadlineAt !== effective.prepareDeadlineAt)
    return { prepare, process, policyMatches: false };
  if (!process && prepare?.state === "succeeded" && preMatchBatchAllowsWork(effective, at)) process = await queue.enqueue(processEnvelope);
  return { prepare, process, policyMatches: true };
}

export function createPreMatchBatchStageJob(options: Readonly<{
  queue: Pick<StageQueue, "inspect">;
  windowForDate(date: ReportingDate): PreMatchBatchWindow | null;
  prepare: PrepareWork;
  process: StageWork;
  now?: () => number;
}>) {
  const now = options.now ?? Date.now;
  function eligible(value: Payload) {
    const window = fromPayload(value), current = options.windowForDate(window.date), at = now();
    const interval = stageInterval(window, value.stage);
    // The queue checks notBefore for a newly segmented final preparation. The same handler can resume a legacy lease.
    return current?.mode === window.mode && preMatchBatchAllowsWork(window, at) && interval !== null &&
      at >= (value.stage === "prepare" ? window.startAt : interval.notBefore) && at < interval.expiresAt;
  }
  return defineJob({ type: PRE_MATCH_BATCH_TYPE, handlerVersion, payload, eligible, async handle(value, context) {
    const window = pinnedWindow(context.lease.job, parseReportingDate(value.date), value.stage);
    if (!window) return { status: "failed", reason: "invalid-payload", retryable: false };
    if (!eligible(value) || now() < context.lease.job.envelope.notBefore) return { status: "failed", reason: "eligibility-expired", retryable: false };
    await context.checkpoint();
    if (value.stage === "process") {
      const prepare = await options.queue.inspect(durableJobId(preMatchBatchStageEnvelope(window, "prepare")));
      if (!hasSuccessfulPreMatchPreparation(prepare, window))
        return { status: "failed", reason: "non-retryable", retryable: false };
      await context.checkpoint();
      return options.process(window, context);
    }
    const { notBefore, expiresAt } = context.lease.job.envelope;
    let fixturesPrepared = false;
    if (notBefore > window.startAt) {
      const stages = preparationStages(window), previousStage = stages[stages.indexOf(value.stage) - 1];
      if (previousStage) {
        const previous = await options.queue.inspect(durableJobId(preMatchBatchStageEnvelope(window, previousStage)));
        const previousWindow = previous?.state === "succeeded" && pinnedWindow(previous, window.date, previousStage);
        fixturesPrepared = !!previousWindow && previousWindow.mode === window.mode && previousWindow.prepareDeadlineAt === window.prepareDeadlineAt;
      }
    }
    return options.prepare(window, context, expiresAt, fixturesPrepared);
  } });
}
