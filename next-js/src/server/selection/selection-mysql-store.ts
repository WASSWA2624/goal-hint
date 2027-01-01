import "server-only";
import { bookingTargets } from "../slips/bookmaker-targets.ts";
import { regionalFixturePredicate } from "../slips/fixture-union.ts";

import { randomUUID } from "node:crypto";
import { bestSlipFixtureWindow } from "../../domain/best-slip-publication-hour.ts";
import { predictionRunOrder } from "../../domain/prediction-run-order.ts";
import { addReportingDays, createPredictionWindow, getPublicationDeadline, getReportingDate, isInWindow, parseReportingDate, predictionWindowDays,
  utcInstantFromEpochMilliseconds, type PredictionWindowDays } from "../../domain/calendar.ts";
import { preMatchBatchAllowsWork, preMatchBatchWorkDeadline } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { catalogScopeKey, parseCatalogImportRequest } from "../football/catalog-input.ts";
import { lockCatalog } from "../football/catalog-mysql-store.ts";
import { Prisma } from "../generated/prisma/client.ts";
import type { JobQueue } from "../jobs/job-contract.ts";
import { durableJobId, jobHash, parseJobEnvelope } from "../jobs/job-input.ts";
import type { CreateCycleInput } from "../predictions/history-contract.ts";
import { createMysqlPredictionHistoryStore } from "../predictions/history-mysql-store.ts";
import { coordinatedLiveDetailDefaults } from "../live-match/live-match-contract.ts";
import { FORECAST_JOB_COALESCE_MS, forecastJobIdentity, observedForecastLineup } from "../refresh/forecast-orchestration.ts";
import { DailySelectionError, outsidePreMatchBatchCoverage, selectionFail, type CycleSelectionEligibility, type DegradedSelectionAction, type PreMatchBatchSelectionScope,
  type SelectionAuthority, type SelectionCoverage, type SelectionEntry, type SelectionImport,
  type SelectionLease, type SelectionManifest, type SelectionPolicy } from "./selection-contract.ts";
import { parseCycleSelectionEligibility, parseSelection, parseSelectionPolicy, SELECTION_HOUR_MS } from "./selection-input.ts";
import { createHourlyEvidenceReader } from "./hourly-evidence.ts";
import { selectionRunWindow, storedSelectionManifest } from "./selection-read.ts";
import { verifiedFixtureDatePage } from "./fixture-import-receipt.ts";

type Transaction = Prisma.TransactionClient;
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const strings = (value: unknown): string[] => {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return selectionFail("unavailable");
  return value;
};
async function serverNow(tx: Transaction) {
  const rows = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
  return utcInstantFromEpochMilliseconds(rows[0]!.at.getTime());
}
async function lockRun(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM DailyRun WHERE id = ${id} FOR UPDATE`;
  return tx.dailyRun.findUniqueOrThrow({ where: { id } });
}
async function assertOwned(tx: Transaction, lease: SelectionLease) {
  const row = await lockRun(tx, lease.runId), now = await serverNow(tx);
  if (row.ownerId !== lease.ownerId || row.fence !== lease.fence || row.leaseExpiresAt === null || row.leaseExpiresAt.getTime() <= now) return selectionFail("lost-lease");
  return { row, now };
}
async function selectionFixtures(tx: Transaction, ids: readonly string[]) {
  const select = {
    id: true, kickoff: true, status: true, homeTeamId: true, awayTeamId: true, seasonId: true, round: true,
    season: { select: { competitionId: true, competition: { select: {
      providers: { where: { provider: "api-football" }, select: { externalId: true } },
    } } } },
    activeCycle: { select: { id: true, state: true, version: true, kickoffAt: true, cutoffAt: true, currentSetId: true } },
    lifecycleState: { select: { issue: true } },
    _count: { select: { predictionCycles: true } },
  } satisfies Prisma.FootballFixtureSelect;
  const rows: Prisma.FootballFixtureGetPayload<{ select: typeof select }>[] = [];
  if (ids.length === 0) return rows;
  await lockCatalog(tx);
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    // Lock in the catalog's order before reading the fields used for eligibility.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM FootballFixture WHERE id IN (${Prisma.join(batch)}) ORDER BY id FOR UPDATE`);
    rows.push(...await tx.footballFixture.findMany({ where: { id: { in: batch } }, select, orderBy: { id: "asc" } }));
  }
  return rows.length === ids.length ? rows : selectionFail("unavailable");
}
export function createMysqlDailySelectionStore(database: DatabaseRuntime, queue: JobQueue, options: Readonly<{
  hourly?: { localEvidence: boolean; reuseFutureDates?: number; futureKickoffsOnly?: boolean;
    scheduleCutoff?(entry: { fixtureId: string; cycleId: string }, tx: Transaction): Promise<unknown> };
}> = {}) {
  const history = createMysqlPredictionHistoryStore(database);
  const emptyEvidenceHash = evidenceFingerprint(null);
  type MaterialInput = { scheduleHash: string; evidenceHash: string; evidenceReady: boolean };
  type StoredMaterialInput = MaterialInput & { cycleId: string; runId: string };
  async function recordInput(tx: Transaction, fixtureId: string, value: StoredMaterialInput) {
    // Update only mutable columns, including on MariaDB's stricter duplicate-key path.
    const changed = await tx.selectionFixtureInput.updateMany({ where: { fixtureId }, data: value });
    if (changed.count === 0) await tx.selectionFixtureInput.create({ data: { fixtureId, ...value } });
  }
  async function transact<Result>(operation: (tx: Transaction) => Promise<Result>): Promise<Result> {
    let failure: DailySelectionError | undefined;
    try { return await database.transaction(async (tx) => {
      try { return await operation(tx); } catch (error) { if (error instanceof DailySelectionError) failure = error; throw error; }
    }, { isolationLevel: "ReadCommitted", timeout: 60_000 }); }
    catch { if (failure) throw failure; return selectionFail("unavailable"); }
  }
  async function recentFixtureDate(tx: Transaction, date: string, slot: number, observedThrough: number, observedSince = slot - 3 * SELECTION_HOUR_MS) {
    const selection = { kind: "fixtures", query: { date } } as const;
    const receipt = await tx.footballImport.findFirst({ where: {
      scopeKey: catalogScopeKey(selection), provider: "api-football", kind: "fixtures", status: "complete",
      rejectedCount: 0, requestsDispatched: { gte: 1 }, observedAt: { gte: new Date(observedSince), lte: new Date(observedThrough) },
    }, orderBy: [{ observedAt: "desc" }, { sequence: "desc" }] });
    return receipt && verifiedFixtureDatePage(receipt, date) ? receipt : null;
  }
  async function coverage(tx: Transaction, runId: string, runDate: string, days: PredictionWindowDays, slotHour: number,
    batch?: PreMatchBatchSelectionScope): Promise<SelectionCoverage[]> {
    const hourly = slotHour > 0;
    const slot = createPredictionWindow(parseReportingDate(runDate), days).startInclusive + slotHour * SELECTION_HOUR_MS;
    const attempts = await tx.dailyRunImport.findMany({ where: { runId }, orderBy: { attempt: "desc" } });
    const result: SelectionCoverage[] = [];
    const observedThrough = batch ? await serverNow(tx) : slot;
    for (let offset = 0; offset < days; offset++) {
      const date = addReportingDays(parseReportingDate(runDate), offset);
      // Retain the database's seven/eight-date manifest shape while sealing only two requested dates.
      if (batch && offset >= 2) {
        result.push({ date, status: outsidePreMatchBatchCoverage, importId: null, fixtureIds: [],
          reasons: [outsidePreMatchBatchCoverage], missingCoverage: [], provenance: [] });
        continue;
      }
      const latest = attempts.find((row) => row.eatDate.toISOString().slice(0, 10) === date);
      const imported = latest ? await tx.footballImport.findUnique({ where: { id: latest.id } })
        : batch ? await recentFixtureDate(tx, date, slot, observedThrough, batch.window.startAt)
        : hourly && offset > 0 && offset < (options.hourly?.reuseFutureDates ?? 0) ? await recentFixtureDate(tx, date, slot, slot) : null;
      const expected = { kind: "fixtures", query: { date } };
      if (imported && evidenceFingerprint(imported.selection) !== evidenceFingerprint(expected)) return selectionFail("unavailable");
      const retained = hourly || batch ? [] : await tx.footballFixture.findMany({ where: { provider: "api-football", eatDate: new Date(`${date}T00:00:00Z`) }, select: { id: true } });
      const missing = imported ? strings(imported.missingCoverage) : ["date-not-retrieved"];
      result.push({ date, status: imported?.status ?? "failed", importId: imported?.id ?? null,
        fixtureIds: [...new Set([...(imported && (!hourly && !batch || imported.status === "complete") ? strings(imported.fixtureIds) : []),
          ...retained.map((row) => row.id)])].sort(),
        reasons: imported ? strings(imported.reasons) : [latest?.failure ?? "missing-import"],
        missingCoverage: imported?.status !== "complete" && missing.length === 0 ? ["date-retrieval-incomplete"] : missing,
        provenance: imported?.provenance ?? [] });
    }
    return result;
  }
  async function selectionCandidateIds(tx: Transaction, dates: readonly SelectionCoverage[], confirmed: readonly string[],
    window: ReturnType<typeof selectionRunWindow>, policy: SelectionPolicy, at: number, recover: boolean,
    earliestKickoff = window.startInclusive) {
    const incompleteDates = new Set(recover ? dates.filter(({ status }) => status !== "complete").map(({ date }) => date) : []);
    const retained = incompleteDates.size === 0 ? [] : await tx.footballFixture.findMany({
      where: { provider: "api-football", eatDate: { in: [...incompleteDates].map((date) => new Date(`${date}T00:00:00Z`)) }, status: "scheduled",
        kickoff: { gte: new Date(earliestKickoff), gt: new Date(at), lt: new Date(window.endExclusive) },
        season: { competition: { providers: { some: { provider: "api-football", externalId: { in: policy.competitionIds.map(BigInt) } } } } } },
      select: { id: true }, orderBy: [{ kickoff: "asc" }, { id: "asc" }], take: policy.maxFixtures + 1,
    });
    const verified = new Set([...dates.flatMap(({ fixtureIds }) => fixtureIds), ...confirmed]);
    if (process.env.GOAL_HINT_FIXTURE_UNION === "true") {
      const regions = (await bookingTargets(tx)).map(t => regionalFixturePredicate(t.country));
      if (regions.length && policy.competitionIds.length) {
        const additional = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT f.id FROM FootballFixture f
          JOIN FootballSeason season ON season.id=f.seasonId
          WHERE f.status='scheduled' AND f.kickoff>=${new Date(earliestKickoff)} AND f.kickoff>${new Date(at)}
            AND f.kickoff<${new Date(window.endExclusive)} AND (${Prisma.join(regions, " OR ")})
            AND EXISTS (SELECT 1 FROM FootballCompetitionProvider p WHERE p.competitionId=season.competitionId
              AND p.provider='api-football' AND p.externalId IN (${Prisma.join(policy.competitionIds)}))
          ORDER BY f.kickoff,f.id LIMIT ${policy.maxFixtures + 1}`);
        for (const item of additional) verified.add(item.id);
      }
    }
    const retainedOnly = new Set(retained.map(({ id }) => id).filter((id) => !verified.has(id)));
    return { ids: [...verified, ...retainedOnly].sort(), retainedOnly, incompleteDates };
  }
  async function inspect(runId: string) {
    return transact(async (tx) => {
      const row = await tx.dailyRun.findUnique({ where: { id: runId } });
      if (!row) return null;
      const manifest = await storedSelectionManifest(tx, row);
      const batch = row.selectionJson === null ? undefined : parseSelectionPolicy(row.selectionJson).preMatchBatch;
      return freezeEvidence({ manifest, total: row.totalJobs, completed: row.completedJobs,
        terminal: row.terminalJobs, coverage: manifest?.coverage ?? await coverage(tx, row.id, row.eatDate.toISOString().slice(0, 10),
          predictionWindowDays(selectionRunWindow(row)), row.slotHour, batch) });
    });
  }
  return Object.freeze({
    inspect,
    async inspectPreMatchBatch(batch: PreMatchBatchSelectionScope) {
      const day = new Date(`${batch.window.date}T00:00:00Z`);
      const slotHour = batch.window.mode === "exception" ? 4 : 0;
      const row = await database.query(tx => tx.dailyRun.findUnique({ where: { eatDate_slotHour: { eatDate: day, slotHour } },
        select: { id: true, selectionJson: true } }));
      if (!row) return null;
      if (row.selectionJson === null || evidenceFingerprint(parseSelectionPolicy(row.selectionJson).preMatchBatch ?? null) !== evidenceFingerprint(batch))
        return selectionFail("conflicting-request");
      const progress = await inspect(row.id);
      return progress && { runId: row.id, ...progress };
    },
    async acquire(runDate: string, policy: SelectionPolicy, ownerId: string, slotHour = 0): Promise<SelectionLease | null> {
      parseSelection(jobHash, ownerId);
      const window = createPredictionWindow(parseReportingDate(runDate), policy.windowDays ?? 7);
      const batch = policy.preMatchBatch?.window;
      if (slotHour !== 0 && !options.hourly) return selectionFail("unauthorized");
      const slot = window.startInclusive + slotHour * SELECTION_HOUR_MS;
      if (batch && (batch.date !== runDate || batch.startAt !== slot)) return selectionFail("invalid-request");
      if (batch) {
        const now = await database.query(serverNow);
        if (!preMatchBatchAllowsWork(batch, now) || now >= batch.prepareDeadlineAt) return selectionFail("lost-lease");
      }
      const run = await history.createRun(runDate, slot, slotHour);
      return transact(async (tx) => {
        const row = await lockRun(tx, run.id), now = await serverNow(tx), hash = evidenceFingerprint(policy);
        if (row.selectionHash !== null && evidenceFingerprint(row.selectionJson) !== row.selectionHash) return selectionFail("unavailable");
        const original = row.selectionJson === null ? null : parseSelectionPolicy(row.selectionJson);
        if (row.selectionHash !== null && row.selectionHash !== hash && (row.committedAt === null || batch || original?.preMatchBatch))
          return selectionFail("conflicting-request");
        if (row.selectionHash !== null) selectionRunWindow(row);
        if (row.leaseExpiresAt !== null && row.leaseExpiresAt.getTime() > now) return null;
        const deadline = batch ? batch.prepareDeadlineAt : slotHour > 0 ? slot + SELECTION_HOUR_MS : Infinity;
        if (now >= deadline && (batch || row.committedAt === null))
          return selectionFail("lost-lease");
        if (row.committedAt !== null) {
          if (!await storedSelectionManifest(tx, row)) return selectionFail("unavailable");
          if (!original) return selectionFail("unavailable");
          await tx.dailyRun.update({ where: { id: row.id }, data: {
            ownerId, fence: { increment: 1 }, leaseExpiresAt: new Date(now + original.leaseMs) } });
          return freezeEvidence({ runId: row.id, ownerId, fence: row.fence + 1, leaseMs: original.leaseMs });
        }
        await tx.dailyRun.update({ where: { id: row.id }, data: { selectionHash: hash, selectionJson: json(policy),
          windowStart: new Date(window.startInclusive), windowEnd: new Date(window.endExclusive),
          ownerId, fence: { increment: 1 }, leaseExpiresAt: new Date(now + policy.leaseMs) } });
        return freezeEvidence({ runId: row.id, ownerId, fence: row.fence + 1 });
      });
    },
    async renew(lease: SelectionLease, leaseMs: number) {
      return transact(async (tx) => {
        const { row, now } = await assertOwned(tx, lease);
        const policy = row.selectionJson as unknown as SelectionPolicy;
        if (leaseMs !== policy.leaseMs) return selectionFail("invalid-request");
        if (policy.preMatchBatch && now >= policy.preMatchBatch.window.prepareDeadlineAt) return selectionFail("lost-lease");
        await tx.dailyRun.update({ where: { id: row.id }, data: { leaseExpiresAt: new Date(now + leaseMs) } });
      });
    },
    async release(lease: SelectionLease) {
      return transact(async (tx) => {
        const { row } = await assertOwned(tx, lease);
        await tx.dailyRun.update({ where: { id: row.id }, data: { ownerId: null, leaseExpiresAt: null } });
      });
    },
    async hasIncompleteHourlyImport(lease: SelectionLease): Promise<boolean> {
      return transact(async (tx) => {
        const { row } = await assertOwned(tx, lease);
        if (row.slotHour === 0 || row.committedAt !== null) return false;
        const found = await tx.$queryRaw<{ attempted: number }[]>`SELECT 1 AS attempted FROM DailyRunImport attempt
          LEFT JOIN FootballImport receipt ON receipt.id = attempt.id AND receipt.status = 'complete'
          WHERE attempt.runId = ${row.id} AND receipt.id IS NULL
            AND NOT EXISTS (SELECT 1 FROM DailyRunImport later
              WHERE later.runId = attempt.runId AND later.eatDate = attempt.eatDate AND later.attempt > attempt.attempt)
          LIMIT 1`;
        return found.length !== 0;
      });
    },
    async beginImport(lease: SelectionLease, date: string, policy: SelectionPolicy): Promise<SelectionImport | null> {
      return transact(async (tx) => {
        const { row, now } = await assertOwned(tx, lease);
        if (row.committedAt !== null) return selectionFail("conflicting-request");
        const eatDate = new Date(`${parseReportingDate(date)}T00:00:00Z`);
        const window = selectionRunWindow(row);
        const batch = policy.preMatchBatch?.window;
        const lastDate = batch ? addReportingDays(window.runDate, 2) : window.endDateExclusive;
        if (date < window.runDate || date >= lastDate || row.selectionHash !== evidenceFingerprint(policy)) return selectionFail("invalid-request");
        if (batch && now >= batch.prepareDeadlineAt) return selectionFail("lost-lease");
        const previous = await tx.dailyRunImport.findFirst({ where: { runId: row.id, eatDate }, orderBy: { attempt: "desc" } });
        const slot = window.startInclusive + row.slotHour * SELECTION_HOUR_MS;
        if (!previous && batch && await recentFixtureDate(tx, date, slot, now, batch.startAt)) return null;
        if (!previous && row.slotHour > 0 && date > window.runDate &&
          !batch && date < addReportingDays(window.runDate, options.hourly?.reuseFutureDates ?? 0) && await recentFixtureDate(tx, date, slot, slot)) return null;
        if (previous) {
          const receipt = await tx.footballImport.findUnique({ where: { id: previous.id } });
          if (receipt?.status === "complete") {
            if (previous.finishedAt === null) await tx.dailyRunImport.update({ where: { id: previous.id }, data: { finishedAt: new Date(now), failure: null } });
            return null;
          }
          const request = parseCatalogImportRequest(previous.requestJson);
          // A crash after catalog commit needs only receipt reconciliation, never another fetch.
          if (previous.finishedAt === null && (receipt !== null || request.bounds.deadlineAt > now)) return { id: previous.id, request, finished: false };
          if (previous.finishedAt === null) await tx.dailyRunImport.update({ where: { id: previous.id }, data: { finishedAt: new Date(now), failure: "attempt-expired" } });
        }
        const id = randomUUID(), { deadlineMs, ...bounds } = policy.importBounds;
        if (row.slotHour > 0 && (previous?.attempt ?? 0) >= 2) return null;
        const deadlineAt = batch ? Math.min(now + deadlineMs, batch.prepareDeadlineAt) : row.slotHour === 0 ? now + deadlineMs
          : Math.min(now + deadlineMs, window.startInclusive + (row.slotHour + 1) * SELECTION_HOUR_MS);
        if (deadlineAt <= now) return null;
        const request = parseCatalogImportRequest({ id, selection: { kind: "fixtures", query: { date } },
          retentionEvidenceRef: policy.retentionEvidenceRef, bounds: { ...bounds, deadlineAt } });
        await tx.dailyRunImport.create({ data: { id, runId: row.id, eatDate, attempt: (previous?.attempt ?? 0) + 1, requestJson: json(request) } });
        return { id, request, finished: false };
      });
    },
    async finishImport(lease: SelectionLease, id: string, failed: boolean) {
      return transact(async (tx) => {
        const { now } = await assertOwned(tx, lease);
        const attempt = await tx.dailyRunImport.findUnique({ where: { id } });
        if (!attempt || attempt.runId !== lease.runId) return selectionFail("invalid-request");
        if (attempt.finishedAt !== null) return;
        const receipt = await tx.footballImport.findUnique({ where: { id } });
        if (!failed && receipt === null) return selectionFail("unavailable");
        await tx.dailyRunImport.update({ where: { id }, data: { finishedAt: new Date(now), failure: receipt ? null : "import-unavailable" } });
      });
    },
    async recordCycleEligibility(input: CycleSelectionEligibility, authority: SelectionAuthority) {
      const value = parseCycleSelectionEligibility(input);
      let verified = false;
      try { verified = authority.verifyCycleEligibility(value) === true; } catch { /* Fail closed. */ }
      if (!verified) return selectionFail("unauthorized");
      return history.withFixtureTransaction(value.fixtureId, async (_writer, tx) => {
        const previous = await tx.selectionCycleEligibility.findUnique({ where: { previousCycleId: value.previousCycleId } });
        if (previous) {
          const same = previous.id === value.id && previous.previousVersion === value.previousVersion && previous.kickoffAt.getTime() === value.kickoffAt &&
            previous.state === value.state && previous.actor === value.actor && previous.evidenceRef === value.evidenceRef;
          if (!same) return selectionFail("conflicting-request");
          return;
        }
        const cycle = await tx.predictionCycle.findUnique({ where: { id: value.previousCycleId } });
        const fixture = await tx.footballFixture.findUniqueOrThrow({ where: { id: value.fixtureId } });
        if (!cycle || cycle.fixtureId !== value.fixtureId || cycle.version !== value.previousVersion || fixture.activeCycleId !== cycle.id ||
          (value.state === "void" ? cycle.state !== "void" : cycle.state !== "closed" || fixture.status !== "postponed") ||
          cycle.closedAt === null) return selectionFail("invalid-request");
        await tx.selectionCycleEligibility.create({ data: { ...value, kickoffAt: new Date(value.kickoffAt), recordedAt: new Date(await serverNow(tx)) } });
      });
    },
    async commit(lease: SelectionLease, policy: SelectionPolicy, degradedAction: DegradedSelectionAction | null,
      confirmed: readonly string[] = [], recover = false): Promise<SelectionManifest> {
      const lifecycle = policy.forecastLifecycle;
      const batch = policy.preMatchBatch;
      if (batch && (confirmed.length > 0 || recover)) return selectionFail("invalid-request");
      const futureKickoffStart = (window: ReturnType<typeof selectionRunWindow>, hourly: boolean) =>
        hourly && !batch && options.hourly?.futureKickoffsOnly ? bestSlipFixtureWindow(window.runDate).endExclusive : null;
      const leadMs = lifecycle ? FORECAST_JOB_COALESCE_MS : policy.refreshLeadMs ?? 0;
      const requiredMissing = (dates: readonly SelectionCoverage[], hourly: boolean) =>
        (batch ? dates.slice(0, 2) : hourly && lifecycle ? dates.slice(0, 1) : dates).some(({ status }) => status !== "complete");
      const evidenceByFixture = new Map<string, { identity: string; fingerprint: string; evidenceReady: boolean }>();
      if (options.hourly?.localEvidence) {
        const prepared = await database.query(async (tx) => {
          const run = await tx.dailyRun.findUniqueOrThrow({ where: { id: lease.runId } });
          if (run.committedAt !== null) return null;
          const at = await serverNow(tx);
          const window = selectionRunWindow(run);
          const hourly = run.slotHour > 0;
          const futureStart = futureKickoffStart(window, hourly);
          const dates = await coverage(tx, run.id, window.runDate, policy.windowDays ?? 7, run.slotHour, batch);
          if (degradedAction === null && requiredMissing(dates, hourly)) return null;
          const { ids, retainedOnly } = await selectionCandidateIds(tx, dates, confirmed, window, policy, at,
            recover && hourly && degradedAction !== null, futureStart ?? window.startInclusive);
          if (ids.length > policy.maxFixtures) return null;
          // The refresh job checks evidence independently. Recovery should not rebuild
          // fingerprints for every retained fixture before the bounded queue can commit.
          const candidates = await tx.footballFixture.findMany({ where: { id: { in: ids.filter((id) => !retainedOnly.has(id)) }, status: "scheduled",
            kickoff: { gt: new Date(at + leadMs), ...(batch ? { gte: new Date(batch.window.firstKickoffAt), lt: new Date(batch.window.endKickoffExclusive) }
              : futureStart === null ? {} : { gte: new Date(futureStart) }) },
            season: { competition: { providers: { some: { provider: "api-football", externalId: { in: policy.competitionIds.map(BigInt) } } } } } },
          select: { id: true, kickoff: true, homeTeamId: true, awayTeamId: true, season: { select: { competitionId: true } } } });
          return { at, candidates };
        }).catch(() => selectionFail("unavailable"));
        // Prepare evidence before holding the catalog lock used by live score and lifecycle writes.
        if (prepared) {
          const { candidates, at } = prepared;
          const reader = createHourlyEvidenceReader({ $queryRaw: (...args) => database.query((tx) => tx.$queryRaw(...args)) }, at);
          const concurrency = 2;
          for (let offset = 0; offset < candidates.length; offset += concurrency) {
            await Promise.all(candidates.slice(offset, offset + concurrency).map(async (fixture) => {
              if (fixture.kickoff === null) return;
              const target = { id: fixture.id, competitionId: fixture.season.competitionId,
                homeTeamId: fixture.homeTeamId, awayTeamId: fixture.awayTeamId, kickoffAt: fixture.kickoff.getTime() };
              const evidence = await reader(target).catch(() => null);
              if (evidence) evidenceByFixture.set(fixture.id, { identity: evidenceFingerprint(target), ...evidence });
            }));
          }
        }
      }
      return transact(async (tx) => {
        const { row, now } = await assertOwned(tx, lease), known = await storedSelectionManifest(tx, row);
        if (known) return known;
        if (row.selectionHash !== evidenceFingerprint(policy)) return selectionFail("conflicting-request");
        if (batch && now >= batch.window.prepareDeadlineAt) return selectionFail("lost-lease");
        const runDate = row.eatDate.toISOString().slice(0, 10), window = selectionRunWindow(row);
        const hourly = row.slotHour > 0;
        const futureStart = futureKickoffStart(window, hourly);
        const dates = await coverage(tx, row.id, runDate, policy.windowDays ?? 7, row.slotHour, batch);
        const partial = (batch ? dates.slice(0, 2) : dates).some(({ status }) => status !== "complete");
        if (degradedAction === null && requiredMissing(dates, hourly)) return selectionFail("incomplete-import");
        const { ids, retainedOnly, incompleteDates } = await selectionCandidateIds(tx, dates, confirmed, window, policy, now,
          recover && hourly && degradedAction !== null, futureStart ?? window.startInclusive);
        if (ids.length > policy.maxFixtures) return selectionFail("capacity-exceeded");
        const entries: Omit<SelectionEntry, "rank" | "envelope">[] = [], exclusions: { fixtureId: string; reason: string }[] = [];
        const capacity = lifecycle ? undefined : hourly && policy.refreshCapacity !== undefined
          ? Math.ceil(policy.refreshCapacity / 24) : policy.refreshCapacity;
        const competitions = new Set(policy.competitionIds), initial: CreateCycleInput[] = [];
        const fixtures = await selectionFixtures(tx, ids);
        // Budgeted runs visit nearest kickoffs first so deferral never displaces an earlier match.
        if (capacity !== undefined) fixtures.sort((a, b) => (a.kickoff?.getTime() ?? Number.MAX_SAFE_INTEGER) -
          (b.kickoff?.getTime() ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
        const { now: selectedAt } = await assertOwned(tx, lease);
        const batchNotBefore = batch ? Math.max(selectedAt + leadMs, batch.processNotBefore) : null;
        const inputByFixture = new Map<string, MaterialInput>();
        const lineups = new Map<string, string>();
        if (lifecycle) for (let offset = 0; offset < ids.length; offset += 500) {
          const mappedTeam = { select: { providers: { where: { provider: "api-football" }, select: { externalId: true }, take: 2 } } } as const;
          const facts = await tx.fixtureFacts.findMany({ where: { fixtureId: { in: ids.slice(offset, offset + 500) },
            updatedAt: { lte: new Date(selectedAt) }, lineups: { not: Prisma.DbNull }, fixture: { provider: "api-football", status: "scheduled",
              kickoff: { gt: new Date(selectedAt), lte: new Date(selectedAt + coordinatedLiveDetailDefaults.lineupLeadMs) } } },
          select: { fixtureId: true, providerFixtureId: true, lineups: true, fixture: { select: {
            externalId: true, kickoff: true, homeTeam: mappedTeam, awayTeam: mappedTeam,
            activeCycle: { select: { id: true, ordinal: true, openedAt: true } },
          } } } });
          for (const { fixtureId, providerFixtureId, fixture, lineups: rows } of facts) {
            const { kickoff, homeTeam, awayTeam, activeCycle } = fixture;
            if (providerFixtureId !== fixture.externalId || kickoff === null || homeTeam.providers.length !== 1 || awayTeam.providers.length !== 1) continue;
            const scope = { kickoffAt: kickoff.getTime(), homeExternalId: Number(homeTeam.providers[0]!.externalId),
              awayExternalId: Number(awayTeam.providers[0]!.externalId), cycleId: activeCycle?.id ?? null,
              ...(activeCycle?.ordinal === 1 ? { initialCycleOpenedAt: activeCycle.openedAt.getTime() } : {}) };
            const verified = observedForecastLineup(rows, scope, selectedAt);
            if (verified) lineups.set(fixtureId, verified.hash);
          }
        }
        const forecastKey = (fixtureId: string, cycleId: string) => {
          if (!lifecycle) return batch ? evidenceFingerprint(["pre-match-batch", batch.window.date, fixtureId, cycleId]) : null;
          const input = inputByFixture.get(fixtureId);
          if (!input) return selectionFail("unavailable");
          const identity = forecastJobIdentity({ fixtureId, cycleId, scheduleHash: input.scheduleHash, evidenceHash: input.evidenceHash,
            lineupHash: lineups.get(fixtureId) ?? null, ...lifecycle });
          return batch ? evidenceFingerprint(["pre-match-batch", batch.window.date, identity]) : identity;
        };
        const cycles = fixtures.flatMap((fixture) => fixture.activeCycle?.state === "open" ? [fixture.activeCycle.id] : []);
        type PreviousJob = { cycleId: string; runId: string; kickoffAt: Date; sequence: bigint; jobId: string | null;
          jobState: string | null; identity: string | null };
        const latest = new Map<string, PreviousJob>();
        // The dated batch owns its own forecast attempt. Legacy or earlier scoped jobs keep their original receipts.
        const sameBatch = batch ? Prisma.sql`AND JSON_UNQUOTE(JSON_EXTRACT(d.selectionJson, '$.preMatchBatch.window.date')) = ${batch.window.date}` : Prisma.empty;
        if (hourly || lifecycle) for (let offset = 0; offset < cycles.length; offset += 500) {
          const rows = await tx.$queryRaw<PreviousJob[]>(Prisma.sql`
            SELECT r.cycleId, r.runId, r.kickoffAt, d.sequence, j.id AS jobId, j.state AS jobState, j.idempotencyKey AS identity FROM RunFixture r
            JOIN DailyRun d ON d.id = r.runId LEFT JOIN DurableJob j ON j.id = r.jobId
            WHERE r.cycleId IN (${Prisma.join(cycles.slice(offset, offset + 500))}) ${sameBatch}
            ORDER BY d.eatDate DESC, d.slotHour DESC`);
          for (const entry of rows) if (!latest.has(entry.cycleId)) latest.set(entry.cycleId, entry);
        }
        const staleObservationJobs = new Set<string>(), observationRetryKeys = new Map<string, string>();
        const unpublishedJobs = hourly ? fixtures.flatMap(({ activeCycle }) => {
          if (activeCycle?.state !== "open" || activeCycle.currentSetId !== null) return [];
          const job = latest.get(activeCycle.id);
          return job?.jobState === "succeeded" && job.jobId !== null ? [job.jobId] : [];
        }) : [];
        for (let offset = 0; offset < unpublishedJobs.length; offset += 500) {
          const rows = await tx.$queryRaw<{ jobId: string }[]>(Prisma.sql`
            SELECT o.jobId FROM PredictionRefreshOutcome o JOIN DurableJob j ON j.id = o.jobId
            WHERE o.jobId IN (${Prisma.join(unpublishedJobs.slice(offset, offset + 500))})
              AND JSON_VALUE(o.body, '$.outcome') = 'skipped' AND JSON_VALUE(o.body, '$.reason') = 'stale-observation'
              AND JSON_VALUE(o.body, '$.jobId') = j.id AND JSON_VALUE(o.body, '$.runId') = j.refreshRunId
              AND JSON_VALUE(o.body, '$.fixtureId') = j.refreshFixtureId AND JSON_VALUE(o.body, '$.cycleId') = j.refreshCycleId
              AND o.integrity = SHA2(CAST(o.body AS CHAR), 256)`);
          for (const { jobId } of rows) staleObservationJobs.add(jobId);
        }
        const previousInputs = (options.hourly || lifecycle) && ids.length
          ? await tx.selectionFixtureInput.findMany({ where: { fixtureId: { in: ids } } }) : [];
        const inputs = new Map(previousInputs.map((entry) => [entry.fixtureId, entry]));
        for (const fixture of fixtures) {
          const fixtureId = fixture.id;
          const exclude = (reason: string) => exclusions.push({ fixtureId, reason });
          if (!fixture.season.competition.providers.some((mapping) => competitions.has(Number(mapping.externalId)))) { exclude("competition-ineligible"); continue; }
          if (fixture.lifecycleState?.issue) { exclude("lifecycle-conflict"); continue; }
          if (!policy.eligibleStatuses.includes(fixture.status as "scheduled")) { exclude("status-ineligible"); continue; }
          if (fixture.kickoff === null || !isInWindow(utcInstantFromEpochMilliseconds(fixture.kickoff.getTime()), window)) { exclude("outside-window"); continue; }
          const kickoffAt = utcInstantFromEpochMilliseconds(fixture.kickoff.getTime()), cutoffAt = getPublicationDeadline(kickoffAt);
          if (futureStart !== null && kickoffAt < futureStart) { exclude("outside-future-kickoff-window"); continue; }
          if (batch && batchNotBefore !== null) {
            const deadline = preMatchBatchWorkDeadline(batch.window, kickoffAt);
            if (deadline === null) { exclude("outside-pre-match-batch"); continue; }
            if (deadline <= batchNotBefore) { exclude("pre-match-batch-too-close"); continue; }
          }
          if (retainedOnly.has(fixtureId) && !incompleteDates.has(getReportingDate(kickoffAt))) { exclude("retained-scope-changed"); continue; }
          if (cutoffAt <= selectedAt) { exclude("cutoff-passed"); continue; }
          if (cutoffAt <= selectedAt + leadMs) { exclude("cutoff-too-close"); continue; }
          const cycle = fixture.activeCycle;
          if (options.hourly || lifecycle) {
            const round = lifecycle ? fixture.round?.trim().replace(/\s+/gu, " ").toLowerCase() ?? null : fixture.round;
            const scheduleHash = evidenceFingerprint({ kickoffAt, homeTeamId: fixture.homeTeamId, awayTeamId: fixture.awayTeamId,
              seasonId: fixture.seasonId, round });
            const target = { id: fixtureId, competitionId: fixture.season.competitionId,
              homeTeamId: fixture.homeTeamId, awayTeamId: fixture.awayTeamId, kickoffAt };
            const candidateEvidence = evidenceByFixture.get(fixtureId);
            const evidence = candidateEvidence?.identity === evidenceFingerprint(target) ? candidateEvidence : undefined;
            const previous = inputs.get(fixtureId);
            const retainedEvidence = previous?.cycleId === cycle?.id ? previous : undefined;
            const evidenceReady = evidence?.evidenceReady ?? retainedEvidence?.evidenceReady ?? false;
            const evidenceHash = evidence?.fingerprint ?? retainedEvidence?.evidenceHash ?? emptyEvidenceHash;
            inputByFixture.set(fixtureId, { scheduleHash, evidenceHash, evidenceReady });
            if ((hourly || lifecycle) && cycle?.state === "open") {
              const lastRun = latest.get(cycle.id);
              if (lastRun && predictionRunOrder(lastRun.sequence) >= predictionRunOrder(row.sequence)) { exclude("newer-run"); continue; }
              const pending = lastRun !== undefined && (lastRun.jobState === null || ["pending", "running"].includes(lastRun.jobState));
              const mayRetryObservation = lastRun?.jobId != null && staleObservationJobs.has(lastRun.jobId);
              if (lifecycle) {
                if (pending) { exclude("refresh-pending"); continue; }
                const identity = forecastKey(fixtureId, cycle.id);
                if (lastRun?.identity === identity) {
                  if (!mayRetryObservation) { exclude("inputs-unchanged"); continue; }
                  observationRetryKeys.set(fixtureId, evidenceFingerprint(["stale-observation-retry-v1", identity]));
                }
              } else {
                const known = previous?.cycleId === cycle.id;
                const scheduleChanged = known ? previous.scheduleHash !== scheduleHash
                  : lastRun !== undefined && lastRun.kickoffAt.getTime() !== kickoffAt;
                const newCandidate = !lastRun && (batch !== undefined || cycle.currentSetId === null);
                const nowReady = evidenceReady && (known ? !previous.evidenceReady : cycle.currentSetId === null);
                const evidenceChanged = evidenceReady && known && previous.evidenceHash !== evidenceHash;
                const becameInsufficient = known && previous.evidenceReady && !evidenceReady && evidence !== undefined;
                const unchanged = !scheduleChanged && !newCandidate && !nowReady && !evidenceChanged;
                const retryObservation = unchanged && mayRetryObservation && known && previous.runId === lastRun.runId;
                if (retryObservation) {
                  const retryKey = evidenceFingerprint(["stale-observation-retry-v1", { fixtureId, cycleId: cycle.id, scheduleHash, evidenceHash }]);
                  if (lastRun.identity === retryKey) { exclude("inputs-unchanged"); continue; }
                  observationRetryKeys.set(fixtureId, retryKey);
                } else if (unchanged || (pending && lastRun.kickoffAt.getTime() === kickoffAt)) {
                  if ((!known || becameInsufficient) && !pending) {
                    await recordInput(tx, fixtureId, { cycleId: cycle.id, runId: row.id, scheduleHash, evidenceHash, evidenceReady });
                  }
                  exclude(pending ? "refresh-pending" : "inputs-unchanged"); continue;
                }
              }
            }
          }
          if (capacity !== undefined && entries.length + initial.length >= capacity) { exclude("refresh-capacity"); continue; }
          if (!cycle) {
            if (fixture._count.predictionCycles > 0) { exclude("no-active-cycle"); continue; }
            initial.push({ fixtureId, creationKey: evidenceFingerprint({ fixtureId, kind: "initial-selection-cycle" }), kickoffAt,
              openedAt: selectedAt, activate: true, actor: hourly ? "hourly-selection" : "daily-selection",
              reason: hourly ? "Initial hourly fixture selection" : "Initial daily selection", evidenceRef: policy.evidenceRef });
          } else if (cycle.state === "open") {
            if (cycle.kickoffAt.getTime() !== kickoffAt || cycle.cutoffAt.getTime() <= selectedAt) { exclude("cycle-schedule-ineligible"); continue; }
            entries.push({ fixtureId, cycleId: cycle.id, kickoffAt });
          } else {
            const eligible = await tx.selectionCycleEligibility.findUnique({ where: { previousCycleId: cycle.id } });
            if (!eligible || eligible.consumedRunId !== null || eligible.previousVersion !== cycle.version ||
              eligible.eligibleAfter !== null && eligible.eligibleAfter.getTime() >= (hourly ? selectedAt : window.startInclusive) ||
              eligible.kickoffAt.getTime() !== kickoffAt || (eligible.state === "void" ? cycle.state !== "void" : cycle.state !== "closed")) { exclude("closed-cycle"); continue; }
            const next = await history.withFixtureTransaction(fixtureId, (writer) => writer.createCycle({
              fixtureId, creationKey: evidenceFingerprint({ eligibility: eligible.id }), kickoffAt, openedAt: selectedAt,
              activate: true, actor: hourly ? "hourly-selection" : "daily-selection", reason: "Recorded eligible rescheduled cycle", evidenceRef: eligible.evidenceRef,
            }), tx);
            await tx.selectionCycleEligibility.update({ where: { id: eligible.id }, data: { consumedRunId: row.id } });
            entries.push({ fixtureId, cycleId: next.id, kickoffAt });
          }
        }
        for (const cycle of await history.createInitialCyclesInTransaction(tx, initial, selectedAt))
          entries.push({ fixtureId: cycle.fixtureId, cycleId: cycle.id, kickoffAt: cycle.kickoffAt });
        entries.sort((a, b) => a.kickoffAt - b.kickoffAt || a.fixtureId.localeCompare(b.fixtureId));
        const candidates = entries.map((entry) => ({ entry, identity: observationRetryKeys.get(entry.fixtureId) ?? forecastKey(entry.fixtureId, entry.cycleId) }));
        const knownJobKeys = new Set<string>();
        const candidateKeys = candidates.flatMap(({ identity }) => identity === null ? [] : [identity]);
        for (let offset = 0; offset < candidateKeys.length; offset += 500) {
          const keys = candidateKeys.slice(offset, offset + 500);
          const rows = await tx.durableJob.findMany({ where: { type: policy.refresh.type, handlerVersion: policy.refresh.handlerVersion,
            idempotencyKey: { in: keys } }, select: { idempotencyKey: true } });
          for (const row of rows) knownJobKeys.add(row.idempotencyKey);
        }
        const selected = candidates.filter(({ entry, identity }) => {
          if (identity === null || !knownJobKeys.has(identity)) return true;
          exclusions.push({ fixtureId: entry.fixtureId, reason: "inputs-unchanged" });
          return false;
        }).map(({ entry, identity }, rank): SelectionEntry => {
          const refresh = { runId: row.id, fixtureId: entry.fixtureId, cycleId: entry.cycleId };
          const cutoffAt = getPublicationDeadline(utcInstantFromEpochMilliseconds(entry.kickoffAt));
          const expiresAt = batch ? Math.min(cutoffAt, preMatchBatchWorkDeadline(batch.window, entry.kickoffAt) ?? selectionFail("unavailable")) : cutoffAt;
          const notBefore = batchNotBefore === null ? lifecycle ? selectedAt + FORECAST_JOB_COALESCE_MS : (hourly ? selectedAt : window.startInclusive) + rank
            : Math.min(batchNotBefore + rank, expiresAt - 1);
          const envelope = parseJobEnvelope({ ...policy.refresh, version: 1, idempotencyKey: identity ?? evidenceFingerprint(refresh), refresh,
            payload: { input: policy.refresh.payload, ...refresh, runDate, rank, ...(lifecycle ? { forecastLifecycle: lifecycle } : {}),
              ...(batch ? { preMatchBatch: batch } : {}) },
            notBefore, expiresAt,
            priority: lifecycle ? 128 : 255 - Math.min(rank, 255) });
          return { ...entry, rank, envelope };
        });
        // Restore canonical exclusion order after the kickoff and material-identity reads.
        if (capacity !== undefined || lifecycle) exclusions.sort((a, b) => a.fixtureId < b.fixtureId ? -1 : a.fixtureId > b.fixtureId ? 1 : 0);
        for (let offset = 0; offset < selected.length; offset += 200)
          await tx.runFixture.createMany({ data: selected.slice(offset, offset + 200).map((entry) => ({ runId: row.id, fixtureId: entry.fixtureId,
            cycleId: entry.cycleId, rank: entry.rank, kickoffAt: new Date(entry.kickoffAt), envelopeJson: json(entry.envelope) })) });
        for (const entry of selected) {
          const input = inputByFixture.get(entry.fixtureId);
          if (!input) continue;
          const previous = inputs.get(entry.fixtureId);
          if (!hourly && previous && previous.runId !== row.id) {
            const previousRun = await tx.dailyRun.findUniqueOrThrow({ where: { id: previous.runId }, select: { sequence: true } });
            if (predictionRunOrder(previousRun.sequence) > predictionRunOrder(row.sequence)) continue;
          }
          await recordInput(tx, entry.fixtureId, { cycleId: entry.cycleId, runId: row.id, ...input });
        }
        if (hourly && !lifecycle) for (const entry of selected) {
          const job = await queue.enqueueInTransaction(tx, entry.envelope);
          await tx.runFixture.update({ where: { runId_fixtureId_cycleId: { runId: row.id, fixtureId: entry.fixtureId, cycleId: entry.cycleId } },
            data: { jobId: job.id, jobState: job.state, terminalReason: job.terminalReason } });
          await options.hourly?.scheduleCutoff?.(entry, tx);
        }
        // Check ownership again after potentially long fixture work; all effects roll back on expiry.
        const { now: committedAt } = await assertOwned(tx, lease);
        if (batch ? committedAt >= batch.window.prepareDeadlineAt
          : hourly && committedAt >= window.startInclusive + (row.slotHour + 1) * SELECTION_HOUR_MS) return selectionFail("lost-lease");
        const manifest: SelectionManifest = { version: 1, runId: row.id, runDate, sequence: String(row.sequence), selectionHash: row.selectionHash!,
          startInclusive: window.startInclusive, endExclusive: window.endExclusive, committedAt, partial,
          degradedAction: partial ? degradedAction : null, coverage: dates, exclusions, entries: selected, ...(batch ? { preMatchBatch: batch } : {}) };
        await tx.dailyRunManifest.create({ data: { runId: row.id, manifestHash: evidenceFingerprint(manifest), manifestJson: json(manifest) } });
        await tx.dailyRun.update({ where: { id: row.id }, data: { committedAt: new Date(committedAt), partial, totalJobs: selected.length } });
        return freezeEvidence(manifest);
      });
    },
    async reconcile(lease: SelectionLease) {
      const inspected = await inspect(lease.runId), manifest = inspected?.manifest;
      if (!manifest) return selectionFail("incomplete-import");
      for (const entry of manifest.entries) {
        // One transaction per entry avoids shard lock ordering and preserves recovery prefixes.
        await queue.withTransaction(async (enqueue, tx) => {
          const { row, now } = await assertOwned(tx, lease);
          if (manifest.preMatchBatch && now >= manifest.preMatchBatch.window.prepareDeadlineAt) return selectionFail("lost-lease");
          const key = { runId: lease.runId, fixtureId: entry.fixtureId, cycleId: entry.cycleId };
          const stored = await tx.runFixture.findUniqueOrThrow({ where: { runId_fixtureId_cycleId: key } });
          if (evidenceFingerprint(stored.envelopeJson) !== evidenceFingerprint(entry.envelope) || stored.rank !== entry.rank ||
            stored.kickoffAt.getTime() !== entry.kickoffAt) return selectionFail("unavailable");
          if (stored.jobId !== null) {
            if (stored.jobId !== durableJobId(entry.envelope)) return selectionFail("unavailable");
            return;
          }
          const job = await enqueue(entry.envelope);
          await tx.runFixture.update({ where: { runId_fixtureId_cycleId: key }, data: { jobId: job.id, jobState: job.state, terminalReason: job.terminalReason } });
          if (row.slotHour > 0 && (row.selectionJson as unknown as SelectionPolicy).forecastLifecycle) {
            await options.hourly?.scheduleCutoff?.(entry, tx);
          }
        });
      }
      return this.progress(lease.runId);
    },
    async progress(runId: string) {
      return transact(async (tx) => {
        const row = await lockRun(tx, runId), manifest = await storedSelectionManifest(tx, row);
        if (!manifest) return selectionFail("incomplete-import");
        // Match all four durable-job identity columns while avoiding per-job hydration and writes.
        const linkage = Prisma.sql`job.id = entry.jobId AND job.refreshRunId = entry.runId
          AND job.refreshFixtureId = entry.fixtureId AND job.refreshCycleId = entry.cycleId`;
        await tx.$executeRaw(Prisma.sql`UPDATE RunFixture entry JOIN DurableJob job ON ${linkage}
          SET entry.jobState = job.state, entry.terminalReason = job.terminalReason
          WHERE entry.runId = ${runId} AND NOT (entry.jobState <=> job.state AND entry.terminalReason <=> job.terminalReason)`);
        const [counts] = await tx.$queryRaw<{ total: bigint; completed: bigint; terminal: bigint }[]>(Prisma.sql`
          SELECT COUNT(*) AS total, COALESCE(SUM(job.id IS NOT NULL AND entry.jobState = 'succeeded'), 0) AS completed,
            COALESCE(SUM(job.id IS NOT NULL AND entry.jobState IN ('succeeded', 'failed', 'expired')), 0) AS terminal
          FROM RunFixture entry LEFT JOIN DurableJob job ON ${linkage} WHERE entry.runId = ${runId}`);
        if (!counts || Number(counts.total) !== manifest.entries.length) return selectionFail("unavailable");
        const completed = Number(counts.completed), terminal = Number(counts.terminal);
        if (row.completedJobs !== completed || row.terminalJobs !== terminal)
          await tx.dailyRun.update({ where: { id: runId }, data: { completedJobs: completed, terminalJobs: terminal } });
        return freezeEvidence({ total: row.totalJobs, completed, terminal });
      });
    },
  });
}
export type DailySelectionStore = ReturnType<typeof createMysqlDailySelectionStore>;
