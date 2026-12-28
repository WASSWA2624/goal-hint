import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { bestSlipOddsBands } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipAppendBatchSize, bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipPublicationHour, stagedBestSlipBandCapacity,
  rollingStagedSlipKickoffAnchor, rollingStagedSlipPlanVersion, stagedSlipKickoffAnchor } from "../../domain/best-slip-publication-hour.ts";
import { addReportingDays, getReportingDate, utcInstantFromEpochMilliseconds, type ReportingDate } from "../../domain/calendar.ts";
import { preMatchBatchSlipPlanDeadline, preMatchBatchAllowsWork, preMatchBatchIncludesKickoff, type PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { BuiltSlip } from "../../domain/slip-builder.ts";
import { slipSnapshotSchema } from "../../domain/slip-snapshot.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceSerialize } from "../evidence/evidence-input.ts";
import { preMatchBatchStageEnvelope } from "../football/pre-match-batch-job.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import type { JobQueue } from "../jobs/job-contract.ts";
import { durableJobId, jobHash, jobInstant } from "../jobs/job-input.ts";
import type { JobHandlerContext, JobOutcome } from "../jobs/job-registry.ts";
import { assertHistorySeal } from "../predictions/history-read.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import type { DailySlipPublicationResult } from "./daily-slip-publication.ts";
import { discoverPools } from "./automatic-cohort.ts";
import { publishVerified, readPools, sealedChunks } from "./automatic-publication.ts";
import { validRollingStagedSlip } from "./published-slips.ts";

const maximumPlanBytes = 4 * 1024 * 1024;
const planSchema = z.strictObject({ version: z.literal([1, 2, 3, rollingStagedSlipPlanVersion, 5]), chunks: z.array(jobHash).optional(), day: z.iso.date(), processJobId: jobHash, runId: z.uuid(),
  preparedAt: jobInstant, startAt: jobInstant, deadlineAt: jobInstant, releaseAt: jobInstant,
  firstKickoffAt: jobInstant, endKickoffExclusive: jobInstant,
  batches: z.array(z.strictObject({ oddsBand: z.enum(bestSlipOddsBands.map(({ id }) => id)),
    slips: z.array(slipSnapshotSchema).min(1).max(stagedBestSlipBandCapacity), searchLimited: z.boolean(),
    partialCoverage: z.boolean() })).max(bestSlipOddsBands.length) });
type Plan = z.infer<typeof planSchema>;
type PlanRow = Readonly<{ processJobId: string; preparedAt: Date; deadlineAt: Date; releaseAt: Date; planText: string; valid: number | bigint }>;
type PublisherDependencies = Readonly<{ database: DatabaseRuntime; competitionIds: readonly number[]; verifyPublicOdds(): boolean }>;
type ProcessDependencies = PublisherDependencies & Readonly<{ queue: Pick<JobQueue, "assertOwned">; runId: string; partialCoverage?: boolean }>;

const reportingDate = (window: PreMatchBatchWindow) => new Date(`${window.date}T00:00:00Z`);
const processJobId = (window: PreMatchBatchWindow) => durableJobId(preMatchBatchStageEnvelope(window, "process"));

function parsePlan(input: unknown, window: PreMatchBatchWindow, jobId: string): Plan {
  const plan = planSchema.parse(input);
  if (plan.version === 5 ? !plan.chunks || plan.batches.length || window.mode !== "daily"
    || plan.preparedAt >= preMatchBatchSlipPlanDeadline(window) : plan.chunks !== undefined) throw new Error("Invalid booking plan.");
  const fixtures = new Set<string>(), bands = new Set<string>();
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(window.date);
  const rolling = plan.version === rollingStagedSlipPlanVersion;
  if (plan.day !== window.date || plan.processJobId !== jobId || plan.startAt !== window.startAt ||
      plan.deadlineAt !== window.deadlineAt || plan.releaseAt !== window.releaseAt ||
      plan.firstKickoffAt !== window.firstKickoffAt || plan.endKickoffExclusive !== window.endKickoffExclusive ||
      rolling && window.mode !== "daily" || !preMatchBatchAllowsWork(window, plan.preparedAt)) throw new Error("Invalid pre-match slip plan scope.");
  for (const { oddsBand, slips } of plan.batches) {
    if (bands.has(oddsBand)) throw new Error("Duplicate pre-match slip band.");
    bands.add(oddsBand);
    if (plan.version === 1 && slips.length > bestSlipAppendBatchSize) throw new Error("Invalid legacy pre-match slip capacity.");
    const reservedFixtures = plan.version >= 3 ? new Set<string>() : fixtures;
    let previousAnchor = -1;
    for (const slip of slips) {
      const { selections } = slip;
      if (rolling && !validRollingStagedSlip(slip as BuiltSlip, window.date, oddsBand, plan.preparedAt))
        throw new Error("Invalid pre-match slip offer evidence.");
      if (plan.version >= 2) {
        const anchor = rolling ? rollingStagedSlipKickoffAnchor(selections, startInclusive, endExclusive)
          : stagedSlipKickoffAnchor(selections, startInclusive);
        // Rolling batches are ranked by quality and may contain several slips in one window.
        if (anchor === null || !rolling && anchor <= previousAnchor)
          throw new Error("Invalid pre-match slip kickoff windows.");
        previousAnchor = anchor;
      }
      for (const { fixtureId, kickoffAt, forecast, source, offer } of selections) {
        if (reservedFixtures.has(fixtureId) || !preMatchBatchIncludesKickoff(window, kickoffAt) || source !== "local-engine" ||
            !forecast || forecast.publishedAt < window.startAt || forecast.publishedAt > plan.preparedAt ||
            !offer || offer.checkedAt > plan.preparedAt) throw new Error("Invalid pre-match slip plan leg.");
        reservedFixtures.add(fixtureId);
      }
    }
  }
  return plan;
}

async function readPlan(tx: Prisma.TransactionClient, window: PreMatchBatchWindow): Promise<Plan | null> {
  const [row] = await tx.$queryRaw<PlanRow[]>`SELECT processJobId, preparedAt, deadlineAt, releaseAt, planText,
    integrity = SHA2(CONVERT(planText USING utf8mb4), 256) AS valid FROM StagedBestSlipPlan WHERE reportingDate = ${reportingDate(window)}`;
  if (!row) return null;
  assertHistorySeal(row.valid);
  const plan = parsePlan(JSON.parse(row.planText), window, processJobId(window));
  if (plan.processJobId !== row.processJobId || plan.preparedAt !== row.preparedAt.getTime() ||
      plan.deadlineAt !== row.deadlineAt.getTime() || plan.releaseAt !== row.releaseAt.getTime()) throw new Error("Invalid pre-match slip plan seal.");
  return plan;
}

async function readBestSlipPlanState(database: DatabaseRuntime, window: PreMatchBatchWindow): Promise<
  { reason: "process-incomplete" | "process-failed" | "process-expired" | "plan-missing"; plan: null } | { plan: Plan }> {
  return database.query(async tx => {
    const job = await tx.durableJob.findUnique({ where: { id: processJobId(window) }, select: { state: true, finishedAt: true } });
    if (job?.state !== "succeeded" || !job.finishedAt || !preMatchBatchAllowsWork(window, job.finishedAt.getTime())) {
      return { reason: job?.state === "expired" ? "process-expired" : job?.state === "failed" ? "process-failed" : "process-incomplete", plan: null };
    }
    const plan = await readPlan(tx, window);
    return plan ? { plan } : { reason: "plan-missing", plan: null };
  });
}

export async function readCompletedBestSlipPlan(database: DatabaseRuntime, window: PreMatchBatchWindow): Promise<Plan | null> {
  return (await readBestSlipPlanState(database, window)).plan;
}

class SlipPlanDeadlinePassed extends Error {}

/** Retain ranked prefixes fairly across bands if the sealed JSON would exceed the database limit. */
export function fitStagedSlipPlan(plan: Plan, maximumBytes = maximumPlanBytes): string {
  const text = evidenceSerialize(plan);
  if (Buffer.byteLength(text) <= maximumBytes) return text;
  const batches = plan.batches.map(batch => ({ ...batch, searchLimited: true, slips: [] as typeof batch.slips }));
  let remaining = maximumBytes - Buffer.byteLength(evidenceSerialize({ ...plan, batches: [] }));
  let included = 0;
  for (let rank = 0; rank < stagedBestSlipBandCapacity; rank++) {
    for (const [index, batch] of batches.entries()) {
      const slip = plan.batches[index]!.slips[rank];
      if (!slip || batch.slips.length !== rank) continue;
      const cost = rank ? 1 + Buffer.byteLength(evidenceSerialize(slip))
        : Number(included > 0) + Buffer.byteLength(evidenceSerialize({ ...batch, slips: [slip] }));
      if (cost > remaining) continue;
      if (!rank) included++;
      batch.slips.push(slip);
      remaining -= cost;
    }
  }
  if (!included) throw new Error("Pre-match slip plan exceeds its storage limit.");
  for (const [index, batch] of batches.entries()) {
    if (batch.slips.length === plan.batches[index]!.slips.length && remaining > 0 && !plan.batches[index]!.searchLimited) {
      batch.searchLimited = false;
      remaining--; // The JSON literal false takes one extra byte.
    }
  }
  return evidenceSerialize({ ...plan, batches: batches.filter(batch => batch.slips.length) });
}

async function savePlan(dependencies: ProcessDependencies, window: PreMatchBatchWindow,
  context: JobHandlerContext, chunks: ReturnType<typeof sealedChunks>) {
  const { database, queue } = dependencies;
  return database.transaction(async (tx) => {
    const preparedAt = await queue.assertOwned(tx, context.lease);
    if (!preMatchBatchAllowsWork(window, preparedAt)) throw new SlipPlanDeadlinePassed();
    const saved = await readPlan(tx, window);
    if (saved?.runId === dependencies.runId) return;
    if (saved) throw new Error("Conflicting pre-match slip plan run.");
    const version = 5;
    for (const chunk of chunks) await tx.automaticPlanChunk.create({ data: chunk });
    const plan = parsePlan({ version, day: window.date, processJobId: context.lease.jobId, runId: dependencies.runId, preparedAt, startAt: window.startAt,
      deadlineAt: window.deadlineAt, releaseAt: window.releaseAt, firstKickoffAt: window.firstKickoffAt, endKickoffExclusive: window.endKickoffExclusive,
      batches: [], chunks: chunks.map(chunk => chunk.id) }, window, processJobId(window));
    const text = fitStagedSlipPlan(plan);
    await tx.$executeRaw`INSERT INTO StagedBestSlipPlan (reportingDate, processJobId, preparedAt, deadlineAt, releaseAt, planText, integrity)
      VALUES (${reportingDate(window)}, ${plan.processJobId}, ${new Date(preparedAt)}, ${new Date(window.deadlineAt)}, ${new Date(window.releaseAt)},
        ${text}, SHA2(CONVERT(${text} USING utf8mb4), 256))`;
    if (await queue.assertOwned(tx, context.lease) >= preMatchBatchSlipPlanDeadline(window)) throw new SlipPlanDeadlinePassed();
  }, { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 15_000 });
}

/** Prepare a private set of exact candidates under the durable process lease. */
export async function processBestSlipBatch(dependencies: ProcessDependencies,
  window: PreMatchBatchWindow, context: JobHandlerContext): Promise<JobOutcome> {
  await context.checkpoint();
  if (window.mode !== "daily") return { status: "succeeded" };
  if (!provenTrue(dependencies.verifyPublicOdds)) {
    console.warn(JSON.stringify({ event: "pre-match-batch", day: window.date, stage: "discovery", reason: "odds-unavailable" }));
    return { status: "failed", reason: "non-retryable", retryable: false };
  }
  if (context.lease.jobId !== processJobId(window)) return { status: "failed", reason: "invalid-payload", retryable: false };
  const existing = await dependencies.database.query(tx => readPlan(tx, window));
  if (existing) return existing.runId === dependencies.runId ? { status: "succeeded" } : { status: "failed", reason: "invalid-payload", retryable: false };
  const deadline = preMatchBatchSlipPlanDeadline(window);
  const at = await dependencies.database.transaction(tx => dependencies.queue.assertOwned(tx, context.lease));
  if (at >= deadline || !bestSlipGenerationOpen(window.date, at)) return { status: "failed", reason: "eligibility-expired", retryable: false };
  const started = performance.now();
  const pools = await discoverPools({ ...dependencies, day: window.date, staged: true,
    signal: context.signal, checkpoint: context.checkpoint,
    deadline, now: () => at + Math.floor(performance.now() - started) });
  const chunks = sealedChunks(pools.map(pool => ({ ...pool, partialCoverage: pool.partialCoverage || dependencies.partialCoverage === true })),
    dependencies.runId);
  await context.checkpoint();
  try { await savePlan(dependencies, window, context, chunks); }
  catch (error) {
    if (error instanceof SlipPlanDeadlinePassed) return { status: "failed", reason: "eligibility-expired", retryable: false };
    throw error;
  }
  return { status: "succeeded" };
}

/** Release only staged combinations. The normal append transaction rebinds every forecast and offer at commit. */
export async function activateBestSlipPlan({ database, competitionIds = [], verifyPublicOdds, signal, now: providedClock }: Readonly<{
  database: DatabaseRuntime; competitionIds?: readonly number[]; verifyPublicOdds(): boolean; now?: () => number; signal?: AbortSignal;
}>, window: PreMatchBatchWindow, requestedSlot?: number): Promise<DailySlipPublicationResult> {
  const [clock] = await database.query(tx => tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  const start = performance.now();
  const now = providedClock ?? (() => +clock!.at + Math.floor(performance.now() - start));
  const at = now(), slot = bestSlipPublicationHour(at);
  const unavailable = { day: window.date, status: "unavailable" } as const;
  const canRelease = (checkedAt: number) => window.mode === "daily" && preMatchBatchAllowsWork(window, checkedAt)
    && bestSlipGenerationOpen(window.date, checkedAt);
  if (requestedSlot !== undefined && requestedSlot !== slot.hourAt || !canRelease(at)) {
    return { ...unavailable, unavailableReason: "outside-window" };
  }
  if (!provenTrue(verifyPublicOdds)) return { day: window.date, status: "odds-unavailable" };
  const state = await readBestSlipPlanState(database, window);
  if (!state.plan) return { ...unavailable, unavailableReason: state.reason };
  const { plan } = state;
  if (plan.version === 5) {
    const pools = await readPools(database, plan);
    return publishVerified({ database, verifyPublicOdds, competitionIds, day: window.date, runId: plan.runId,
      deadline: window.deadlineAt, staged: true, now, signal }, pools);
  }
  // Legacy plan readers remain available for historical diagnostics. They cannot authorize new codes.
  return { ...unavailable, unavailableReason: "plan-missing" };
}

/** Ordinary batches publish promptly after their process receipt, within the 02:30 deadline. */
export async function runPreMatchSlipPublisher({ windowForDate, activate, signal, once, onResult, now = Date.now,
  wait = (ms, stop) => sleep(ms, undefined, { signal: stop }) }: Readonly<{
  windowForDate(date: ReportingDate): PreMatchBatchWindow;
  activate(window: PreMatchBatchWindow): Promise<DailySlipPublicationResult>;
  signal: AbortSignal; once: boolean; onResult(result: DailySlipPublicationResult): void; now?: () => number;
  wait?(ms: number, signal: AbortSignal): Promise<unknown>;
}>) {
  let retries = 0;
  let completed: ReportingDate | undefined, previous: DailySlipPublicationResult | undefined;
  while (!signal.aborted) {
    const at = now(), date = getReportingDate(utcInstantFromEpochMilliseconds(at)), window = windowForDate(date);
    const { startAt: start, deadlineAt: end } = window;
    const next = windowForDate(addReportingDays(date, 1));
    let due: number = at < start && window.mode === "daily" ? start : next.startAt;
    if (window.mode === "daily" && at >= start && at < end && completed !== date) {
      const result = await activate(window).catch((): DailySlipPublicationResult => ({
        day: date, status: "unavailable", newSlips: 0, unavailableReason: "activation-failed",
      }));
      if (once || result.day !== previous?.day || result.status !== previous.status
        || result.unavailableReason !== previous.unavailableReason || result.newSlips) onResult(result);
      if (result.status === "unavailable" && !["no-verified-default", "partial-coverage", "search-limited",
        "process-failed", "process-expired"].includes(result.unavailableReason ?? "")) {
        retries = result.newSlips || previous?.day !== date || previous.unavailableReason !== result.unavailableReason
          ? 0 : Math.min(4, retries + 1);
        const delay = result.unavailableReason === "process-incomplete" ? 5_000 : Math.min(60_000, 5_000 * 2 ** retries);
        due = Math.min(now() + delay, end);
      } else {
        completed = date;
      }
      previous = result;
    } else if (once) onResult({ day: date, status: "unavailable", unavailableReason: "outside-window" });
    else if (at >= end && completed !== date && previous?.day === date && previous.status === "unavailable") {
      onResult({ ...previous, unavailableReason: "deadline" });
      completed = date;
    }
    if (once || signal.aborted) return;
    try { await wait(Math.max(1, due - now()), signal); }
    catch (error) { if (signal.aborted) return; throw error; }
  }
}
