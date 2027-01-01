import "server-only";
import { occurrenceCoverage } from "../results/occurrence-coverage.ts";
import { buildFixtureModelEvidence } from "../evidence/fixture-model-evidence.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { estimateLocalGoals } from "../intelligence/local-goals-model.ts";
import { predictionRunOrder } from "../../domain/prediction-run-order.ts";

import { createPredictionWindow, getReportingDate, isInWindow, predictionWindowDays, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, evidenceSerialize, freezeEvidence, parseEvidenceContext } from "../evidence/evidence-input.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { JobQueueError, type JobLease, type JobQueue, type JobUsage, type StoredJob } from "../jobs/job-contract.ts";
import type { RefreshPublicationResult } from "../predictions/publication-contract.ts";
import { durableJobId, parseJobEnvelope } from "../jobs/job-input.ts";
import { storedCycle } from "../predictions/history-read.ts";
import { publicationResult, storedRefreshResult } from "../predictions/publication-read.ts";
import type { SelectionManifest } from "../selection/selection-contract.ts";
import { selectionRunWindow } from "../selection/selection-read.ts";
import { PredictionRefreshError, refreshFail, type RefreshIntent, type RefreshMember, type RefreshOutcome, type RefreshPhase } from "./refresh-contract.ts";
import { parseRefreshPlan, refreshPin } from "./refresh-input.ts";
import { decodeFallbackStage, encodeFallbackStage, refreshArchiveJson } from "./refresh-archive.ts";
import { compactRefreshIntent, hydrateRefreshIntent, refreshIntentManifestReference } from "./refresh-intent-archive.ts";

type Transaction = Prisma.TransactionClient;
type Table = "PredictionRefreshIntent" | "PredictionRefreshStage" | "PredictionRefreshOutcome";
type Stage = Readonly<{ jobId: string; phase: RefreshPhase; kind: "started" | "completed"; attemptId: string; at: number; value: unknown }>;
async function read<Value>(tx: Transaction, table: Table, jobId: string, phase?: RefreshPhase, kind?: Stage["kind"]): Promise<Value | null> {
  // Identifiers are closed internal constants; all external values remain bound parameters.
  const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT body, integrity = SHA2(CAST(body AS CHAR), 256) AS sealed
    FROM ${table} WHERE jobId = ?${phase === undefined ? "" : " AND phase = ? AND kind = ?"}`, jobId, ...(phase === undefined ? [] : [phase, kind]));
  if (!rows[0]) return null;
  if (![true, 1, 1n].includes(rows[0].sealed as boolean | number | bigint)) return refreshFail("unavailable");
  return freezeEvidence(refreshArchiveJson(rows[0].body) as Value);
}
export async function storedRefreshStage(tx: Transaction, jobId: string, phase: RefreshPhase, kind: Stage["kind"]) {
  const value = await read<Stage>(tx, "PredictionRefreshStage", jobId, phase, kind);
  if (value && (value.jobId !== jobId || value.phase !== phase || value.kind !== kind)) return refreshFail("unavailable");
  return value && phase === "fallback" && kind === "completed"
    ? freezeEvidence({ ...value, value: decodeFallbackStage(value.value) }) : value;
}
async function insert(tx: Transaction, table: Table, jobId: string, body: unknown, phase?: RefreshPhase, kind?: Stage["kind"]) {
  const encoded = evidenceSerialize(body);
  if (Buffer.byteLength(encoded) > 8_388_608) return refreshFail("invalid-request");
  await tx.$executeRawUnsafe(`INSERT INTO ${table} (jobId, ${phase === undefined ? "" : "phase, kind,"} integrity, body)
    VALUES (?, ${phase === undefined ? "" : "?, ?,"} SHA2(CAST(JSON_EXTRACT(?, '$') AS CHAR), 256), JSON_EXTRACT(?, '$'))`,
    jobId, ...(phase === undefined ? [] : [phase, kind]), encoded, encoded);
}

async function readIntent(tx: Transaction, jobId: string): Promise<RefreshIntent | null> {
  const archive = await read<unknown>(tx, "PredictionRefreshIntent", jobId);
  if (archive === null) return null;
  const reference = refreshIntentManifestReference(archive);
  const manifest = reference === null ? null : await tx.dailyRunManifest.findUnique({ where: { runId: reference.runId },
    select: { runId: true, manifestHash: true, manifestJson: true } });
  const intent = hydrateRefreshIntent(archive, manifest ?? undefined);
  if (intent.member.jobId !== jobId || evidenceFingerprint(parseRefreshPlan(intent.plan, intent.member)) !== evidenceFingerprint(intent.plan) ||
      evidenceFingerprint(refreshPin(intent.member, intent.plan)) !== evidenceFingerprint(intent.pin)) return refreshFail("unavailable");
  return intent;
}

/** Repair the outcome in the same transaction as an authenticated queue acknowledgement. */
export async function recoverPublicationOutcome(tx: Transaction, job: StoredJob, publication: RefreshPublicationResult) {
  const identity = job.envelope.refresh;
  if (!identity || job.state !== "succeeded" || job.finishedAt === null || publication.jobId !== job.id ||
    publication.runId !== identity.runId || publication.fixtureId !== identity.fixtureId || publication.cycleId !== identity.cycleId)
    return refreshFail("invalid-request");
  if (await read(tx, "PredictionRefreshOutcome", job.id)) return;
  const value: RefreshOutcome = { ...identity, jobId: job.id, at: job.finishedAt, outcome: publication.outcome, reason: publication.reason,
    revisionId: publication.revisionId, publicationId: publication.id,
    ...(publication.forecastDecision === undefined ? {} : { forecastDecisionHash: publication.forecastDecision.hash }),
    costs: { ai: { status: "denied", reason: "service-unavailable" }, research: null }, phases: {} };
  await insert(tx, "PredictionRefreshOutcome", job.id, value);
}
export function createMysqlRefreshStore(database: DatabaseRuntime, queue: JobQueue) {
  async function transact<Value>(operation: (tx: Transaction) => Promise<Value>): Promise<Value> {
    let failure: unknown;
    try {
      return await database.transaction(async (tx) => {
        try { return await operation(tx); } catch (error) { failure = error; throw error; }
      }, { isolationLevel: "RepeatableRead", timeout: 30_000 });
    } catch {
      if (failure instanceof PredictionRefreshError || failure instanceof JobQueueError) throw failure;
      return refreshFail("unavailable");
    }
  }
  async function member(tx: Transaction, lease: Pick<JobLease, "job" | "jobId">): Promise<{ value: RefreshMember; manifestHash: string }> {
    const identity = lease.job.envelope.refresh;
    if (!identity) return refreshFail("invalid-request");
    const row = await tx.runFixture.findUnique({ where: { runId_fixtureId_cycleId: identity }, include: { run: { include: { manifest: true } } } });
    if (!row?.run.manifest || row.run.committedAt === null) return refreshFail("invalid-request");
    const manifest = row.run.manifest.manifestJson as unknown as SelectionManifest;
    const window = selectionRunWindow(row.run);
    const entry = manifest.entries.find((item) => item.fixtureId === identity.fixtureId && item.cycleId === identity.cycleId);
    const envelope = parseJobEnvelope(row.envelopeJson);
    if (!entry || row.jobId !== lease.jobId || durableJobId(envelope) !== lease.jobId ||
      evidenceFingerprint(envelope) !== evidenceFingerprint(lease.job.envelope) || evidenceFingerprint(entry.envelope) !== evidenceFingerprint(envelope) ||
      evidenceFingerprint(manifest) !== row.run.manifest.manifestHash || manifest.runId !== row.runId || manifest.sequence !== String(row.run.sequence) ||
      manifest.selectionHash !== row.run.selectionHash || evidenceFingerprint(row.run.selectionJson) !== row.run.selectionHash ||
      manifest.committedAt !== row.run.committedAt.getTime() || manifest.runDate !== window.runDate || manifest.startInclusive !== window.startInclusive ||
      manifest.endExclusive !== window.endExclusive || row.run.windowStart?.getTime() !== window.startInclusive || row.run.windowEnd?.getTime() !== window.endExclusive ||
      entry.rank !== row.rank || entry.kickoffAt !== row.kickoffAt.getTime() || !isInWindow(utcInstantFromEpochMilliseconds(entry.kickoffAt), window))
      return refreshFail("invalid-request");
    const fixture = await tx.footballFixture.findUniqueOrThrow({ where: { id: identity.fixtureId }, include: { homeTeam: { include: { providers: true } }, awayTeam: { include: { providers: true } } } });
    const cycle = await storedCycle(tx, identity.cycleId);
    if (!cycle || fixture.activeCycleId !== cycle.id) return refreshFail("ineligible", "wrong-cycle");
    if (cycle.state !== "open") return refreshFail("ineligible", "closed-cycle");
    if (fixture.status !== "scheduled") return refreshFail("ineligible", "status-ineligible");
    if (fixture.kickoff?.getTime() !== cycle.kickoffAt || entry.kickoffAt !== cycle.kickoffAt)
      return refreshFail("ineligible", "schedule-changed");
    if ((await tx.fixtureLifecycleState.findUnique({ where: { fixtureId: fixture.id } }))?.issue) return refreshFail("ineligible", "lifecycle-conflict");
    const now = utcInstantFromEpochMilliseconds((await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)[0]!.at.getTime());
    if (now >= cycle.cutoffAt) return refreshFail("ineligible", "cutoff-passed");
    if (!isInWindow(cycle.kickoffAt, window) ||
      !isInWindow(cycle.kickoffAt, createPredictionWindow(getReportingDate(now), predictionWindowDays(window)))) return refreshFail("ineligible", "outside-window");
    const latest = await tx.predictionSet.findFirst({ where: { fixtureId: fixture.id }, orderBy: { fixtureRevision: "desc" }, select: { runSequence: true } });
    if (latest && predictionRunOrder(latest.runSequence) >= predictionRunOrder(row.run.sequence)) return refreshFail("ineligible", "older-run");
    if (fixture.externalId === null || fixture.provider !== "api-football") {
      if (fixture.provider !== "mbc" || fixture.externalId !== null ||
        process.env.GOAL_HINT_FIXTURE_UNION !== "true") return refreshFail("ineligible", "source-unavailable");
      const cutoffAt = manifest.preMatchBatch ? Math.min(now, manifest.preMatchBatch.window.prepareDeadlineAt) : now;
      const target = { fixtureId: fixture.id, homeTeamId: fixture.homeTeamId, awayTeamId: fixture.awayTeamId, kickoffAt: cycle.kickoffAt };
      const coverage = occurrenceCoverage(target, now);
      const history = await readLiveLocalGoalHistory(tx, null, cutoffAt, { ...target, externalFixtureId: null });
      const competitionId = history[0]?.competitionId;
      const evidence = competitionId && buildFixtureModelEvidence({
        fixture: { ...target, competitionId, forecastAt: cutoffAt }, history,
      });
      const forecast = evidence && estimateLocalGoals({ fixture: evidence.fixture,
        history: evidence.history.map(({ halfTime, ...score }) => { void halfTime; return score; }) });
      // The event feed has no authorized early-play or regulation-score authority.
      // Persist a terminal abstention through the leased refresh outcome, never an API-Football observation.
      return refreshFail("ineligible", forecast && forecast.expectedGoals
        ? coverage.reason : "mbc-insufficient-history");
    }
    const external = (team: typeof fixture.homeTeam) => Number(team.providers.find((item) => item.provider === "api-football")?.externalId);
    const cutoffAt = manifest.preMatchBatch ? Math.min(now, manifest.preMatchBatch.window.prepareDeadlineAt) : now;
    const context = parseEvidenceContext({ ...identity, fixtureVersion: fixture.dataVersion, provider: "api-football", externalFixtureId: Number(fixture.externalId),
      home: { teamId: fixture.homeTeamId, externalId: external(fixture.homeTeam) }, away: { teamId: fixture.awayTeamId, externalId: external(fixture.awayTeam) },
      kickoffAt: cycle.kickoffAt, analysisAt: now, cutoffAt });
    return { value: freezeEvidence({ jobId: lease.jobId, manifest, entry, cycle, context, now }), manifestHash: row.run.manifest.manifestHash };
  }
  return Object.freeze({
    /** Reuse publication eligibility for reviewed queue recovery, without dispatching I/O. */
    recoveryMember: async (tx: Transaction, job: JobLease["job"]) => (await member(tx, { job, jobId: job.id })).value,
    loadMember: (lease: JobLease) => transact(async (tx) => (await member(tx, lease)).value),
    intent: (jobId: string) => transact((tx) => readIntent(tx, jobId)),
    saveIntent: (lease: JobLease, intent: RefreshIntent) => transact(async (tx) => {
      await queue.assertOwned(tx, lease);
      const known = await readIntent(tx, lease.jobId);
      if (known) return known;
      const { value, manifestHash } = await member(tx, lease);
      const compact = compactRefreshIntent(intent);
      if (intent.member.jobId !== lease.jobId || compact.manifestHash !== manifestHash ||
          compact.member.context.fixtureId !== value.context.fixtureId || compact.member.context.cycleId !== value.context.cycleId)
        return refreshFail("invalid-request");
      await insert(tx, "PredictionRefreshIntent", lease.jobId, compact); return intent;
    }),
    stage: (jobId: string, phase: RefreshPhase, kind: Stage["kind"]) => transact((tx) => storedRefreshStage(tx, jobId, phase, kind)),
    start: (lease: JobLease, phase: RefreshPhase) => transact(async (tx) => {
      const at = await queue.assertOwned(tx, lease);
      if (await read(tx, "PredictionRefreshStage", lease.jobId, phase, "started")) return false;
      await insert(tx, "PredictionRefreshStage", lease.jobId, { jobId: lease.jobId, phase, kind: "started", attemptId: lease.attemptId, at, value: null }, phase, "started");
      return true;
    }),
    complete: (lease: JobLease, phase: RefreshPhase, value: unknown, usage: readonly JobUsage[] = []) => transact(async (tx) => {
      const at = await queue.assertOwned(tx, lease);
      const known = await storedRefreshStage(tx, lease.jobId, phase, "completed");
      if (known) { if (evidenceFingerprint(known.value) !== evidenceFingerprint(value)) return refreshFail("invalid-request"); return; }
      if (!await read(tx, "PredictionRefreshStage", lease.jobId, phase, "started")) return refreshFail("invalid-request");
      for (const item of usage) await queue.recordUsageInTransaction(tx, lease, item);
      await insert(tx, "PredictionRefreshStage", lease.jobId, { jobId: lease.jobId, phase, kind: "completed", attemptId: lease.attemptId, at,
        value: phase === "fallback" ? encodeFallbackStage(value) : value }, phase, "completed");
    }),
    outcome: (jobId: string) => transact((tx) => read<RefreshOutcome>(tx, "PredictionRefreshOutcome", jobId)),
    finish: (lease: JobLease, value: RefreshOutcome) => transact(async (tx) => {
      await queue.assertOwned(tx, lease);
      const known = await read<RefreshOutcome>(tx, "PredictionRefreshOutcome", lease.jobId);
      if (known) return known;
      if (value.jobId !== lease.jobId || evidenceFingerprint(lease.job.envelope.refresh) !== evidenceFingerprint({ runId: value.runId, fixtureId: value.fixtureId, cycleId: value.cycleId })) return refreshFail("invalid-request");
      await insert(tx, "PredictionRefreshOutcome", lease.jobId, value); return value;
    }),
    publication: (jobId: string) => transact(async (tx) => {
      const row = await tx.predictionRefreshResult.findFirst({ where: { jobId }, orderBy: [{ outcome: "asc" }, { at: "desc" }], select: { id: true } });
      return row ? publicationResult(tx, (await storedRefreshResult(tx, row.id))!) : null;
    }),
    unrecordedTerminal: (runId: string) => transact(async (tx) => (await tx.runFixture.findMany({ where: { runId,
      job: { state: { in: ["succeeded", "failed", "expired"] }, refreshOutcome: null } }, select: { jobId: true } })).flatMap((row) => row.jobId ? [row.jobId] : [])),
    async reconcileTerminal(runId: string, summaries: ReadonlyMap<string, RefreshOutcome["costs"]>) {
      // Terminal jobs cannot dispatch again. Repair missing receipts after a process
      // dies between publication/queue completion/progress, including pre-claim expiry.
      return transact(async (tx) => {
        await tx.$queryRaw`SELECT id FROM DailyRun WHERE id = ${runId} FOR UPDATE`;
        const entries = await tx.runFixture.findMany({ where: { runId,
          job: { state: { in: ["succeeded", "failed", "expired"] }, refreshOutcome: null } }, include: { job: true } });
        for (const entry of entries) {
          const job = entry.job;
          if (!job || !["succeeded", "failed", "expired"].includes(job.state) || await read(tx, "PredictionRefreshOutcome", job.id)) continue;
          const result = await tx.predictionRefreshResult.findFirst({ where: { jobId: job.id }, orderBy: [{ outcome: "asc" }, { at: "desc" }], select: { id: true } });
          const published = result ? await storedRefreshResult(tx, result.id) : null;
          const value: RefreshOutcome = { jobId: job.id, runId, fixtureId: entry.fixtureId, cycleId: entry.cycleId,
            at: job.finishedAt!.getTime(), outcome: published?.outcome ?? (job.state === "expired" ? "skipped" : "failed"),
            reason: published?.reason ?? job.terminalReason ?? "handler-failed", revisionId: published?.revisionId ?? null,
            publicationId: published?.id ?? null,
            ...(published?.forecastDecision === undefined ? {} : { forecastDecisionHash: published.forecastDecision.hash }),
            costs: summaries.get(job.id) ?? { ai: { status: "denied", reason: "service-unavailable" }, research: null }, phases: {} };
          await insert(tx, "PredictionRefreshOutcome", job.id, value);
        }
      });
    },
  });
}
export type RefreshStore = ReturnType<typeof createMysqlRefreshStore>;
