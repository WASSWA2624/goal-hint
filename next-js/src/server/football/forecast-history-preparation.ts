import "server-only";

import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { addReportingDays, calendarRules, getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { hasLocalGoalSamples, localGoalDefaults, weightLocalGoalHistory } from "../intelligence/local-goals-fit.ts";
import type { JobQueue } from "../jobs/job-contract.ts";
import { jobFingerprint, jobInstant, parseJobEnvelope } from "../jobs/job-input.ts";
import { defineJob, type JobHandlerContext } from "../jobs/job-registry.ts";
import type { CatalogSelection } from "./catalog-contract.ts";
import { catalogScopeKey } from "./catalog-input.ts";
import type { createFootballCatalogImporter } from "./catalog-service.ts";

const minute = 60_000, day = 24 * 60 * minute;
const interval = 10 * minute;
const forwardScanEvery = 3;
const requestTimeout = 12_000;
const forecastReserve = minute;
const scanFixtureLimit = 128;
const scanCompetitionLimit = 16;
const scanRequestLimit = 6;
const type = "football.forecast-history";
const payload = z.strictObject({ slot: jobInstant.refine(value => value % interval === 0), fixtureId: z.uuid().nullable() });

export function latestForecastHistorySlot(now: number) { return Math.floor(now / interval) * interval; }

export function forecastHistoryEnvelope(slot: number, fixtureId: string | null = null) {
  const body = payload.parse({ slot, fixtureId });
  return parseJobEnvelope({ version: 1, type, handlerVersion: 1, payload: body, refresh: null,
    idempotencyKey: jobFingerprint({ type, ...body }), priority: 7, notBefore: slot, expiresAt: slot + interval,
    maxAttempts: 2, timeoutMs: 2 * minute, leaseMs: 30_000, fallbackReserveMs: 0,
    backoff: { baseMs: 30_000, maxMs: minute } });
}

type Target = Readonly<{ fixtureId: string; competitionId: string; leagueId: bigint; season: number;
  homeTeamId: string; awayTeamId: string; homeExternalId: bigint; awayExternalId: bigint; kickoffAt: Date; cutoffAt: Date }>;
type KickoffWindow = Readonly<{ firstKickoffAt: number; endKickoffExclusive: number; prepareDeadlineAt?: number }>;
type ScanCursor = Pick<Target, "kickoffAt" | "fixtureId">;
type Support = Pick<ReturnType<typeof weightLocalGoalHistory>, "effectiveMatches" | "teamEffectiveMatches">;
type FixtureSelection = Extract<CatalogSelection, { kind: "fixtures" }>;

function supportSufficient(target: Target, support: Support) {
  return hasLocalGoalSamples(support.effectiveMatches, support.teamEffectiveMatches.get(target.homeTeamId) ?? 0,
    support.teamEffectiveMatches.get(target.awayTeamId) ?? 0);
}

/** Keep the model's competition boundary and closed dates, even when another league has the same team. */
export function forecastHistoryQueries(target: Target, support: Support, at: number): FixtureSelection[] {
  const today = getReportingDate(utcInstantFromEpochMilliseconds(at)), to = addReportingDays(today, -1);
  const competitionId = Number(target.leagueId), teams = ([
    [target.homeTeamId, target.homeExternalId], [target.awayTeamId, target.awayExternalId],
  ] as const).filter(([teamId]) => (support.teamEffectiveMatches.get(teamId) ?? 0) < localGoalDefaults.minimumTeamMatches);
  const queries: FixtureSelection[] = [];
  for (const season of [target.season, target.season - 1]) {
    if (support.effectiveMatches < localGoalDefaults.minimumMatches) queries.push({ kind: "fixtures", query: { competitionId, season,
      from: addReportingDays(today, season === target.season ? -120 : -365), to } });
    for (const [, id] of teams) queries.push({ kind: "fixtures", query: { competitionId, teamId: Number(id), season,
      from: addReportingDays(today, -Math.floor(localGoalDefaults.lookbackMs / day)), to } });
  }
  return queries;
}

export function createForecastHistoryPreparation({ database, queue, importer, competitionIds, retentionEvidenceRef, providerDayEndsAt, report,
  now = Date.now, kickoffWindow }: Readonly<{
  database: Pick<DatabaseRuntime, "query">; queue: Pick<JobQueue, "enqueue" | "inspect">;
  importer: Pick<ReturnType<typeof createFootballCatalogImporter>, "import">; competitionIds: readonly number[];
  retentionEvidenceRef: string; providerDayEndsAt(): number | null; now?(): number;
  kickoffWindow?(): KickoffWindow | null;
  report?(value: Readonly<{ targeted: boolean; checked: number; ready: number; insufficient: number; requests: number; skipped: number; deferred: boolean }>): void;
}>) {
  const leagues = competitionIds.map(BigInt);
  const positiveId = (value: bigint) => value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER);
  // Successive rounds in a sealed batch visit different parts of its kickoff range.
  let batchScan: { window: KickoffWindow; after: ScanCursor | null } | null = null;
  function targets(at: number, fixtureId: string | null, forward: boolean, scoped: KickoffWindow | null, after: ScanCursor | null = null) {
    const today = getReportingDate(utcInstantFromEpochMilliseconds(at));
    const from = Math.max(at, scoped?.firstKickoffAt ?? (forward ? getReportingDayBounds(addReportingDays(today, 2)).startInclusive : at));
    const until = scoped?.endKickoffExclusive ?? getReportingDayBounds(addReportingDays(today, forward ? 7 : 1)).endExclusive;
    const leadSeconds = -calendarRules.cutoffSecondsBeforeKickoff;
    if (!leagues.length) return Promise.resolve([]);
    return database.query(tx => tx.$queryRaw<Target[]>(Prisma.sql`
      SELECT f.id AS fixtureId, s.competitionId, league.externalId AS leagueId, s.year AS season,
        f.homeTeamId, f.awayTeamId, home.externalId AS homeExternalId, away.externalId AS awayExternalId, f.kickoff AS kickoffAt,
        COALESCE(c.cutoffAt, TIMESTAMPADD(SECOND, ${leadSeconds}, f.kickoff)) AS cutoffAt
      FROM FootballFixture f JOIN FootballSeason s ON s.id=f.seasonId
      JOIN FootballCompetitionProvider league ON league.competitionId=s.competitionId AND league.provider=f.provider
      JOIN FootballTeamProvider home ON home.teamId=f.homeTeamId AND home.provider=f.provider
      JOIN FootballTeamProvider away ON away.teamId=f.awayTeamId AND away.provider=f.provider
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
      LEFT JOIN PredictionCycle c ON c.id=f.activeCycleId AND c.fixtureId=f.id
      LEFT JOIN PredictionPublicationBarrier barrier ON barrier.cycleId=c.id AND barrier.fixtureId=f.id
      LEFT JOIN SelectionFixtureInput input ON input.fixtureId=f.id
      WHERE f.provider='api-football' AND f.status='scheduled' AND f.kickoff >= ${new Date(from)}
        AND f.kickoff < ${new Date(until)}
        AND league.externalId IN (${Prisma.join(leagues)}) AND life.issue IS NULL AND life.actualStartedAt IS NULL
        AND barrier.cycleId IS NULL AND (f.activeCycleId IS NULL OR (c.state='open' AND c.kickoffAt=f.kickoff))
        AND COALESCE(c.cutoffAt, TIMESTAMPADD(SECOND, ${leadSeconds}, f.kickoff))>${new Date(at + forecastReserve)}
        AND NOT EXISTS (SELECT 1 FROM FootballTeamProvider alternate WHERE alternate.provider=f.provider
          AND ((alternate.teamId=home.teamId AND alternate.externalId<>home.externalId) OR (alternate.teamId=away.teamId AND alternate.externalId<>away.externalId)))
        AND (input.fixtureId IS NULL OR input.cycleId<>c.id OR input.evidenceReady=FALSE)
        ${fixtureId === null ? Prisma.empty : Prisma.sql`AND f.id=${fixtureId}`}
        ${after === null ? Prisma.empty : Prisma.sql`AND (f.kickoff>${after.kickoffAt} OR (f.kickoff=${after.kickoffAt} AND f.id>${after.fixtureId}))`}
      ORDER BY f.kickoff,f.id,league.externalId,home.externalId,away.externalId LIMIT ${fixtureId === null ? scanFixtureLimit : 2}`));
  }
  async function readSupport(competitionId: string) {
    const at = now();
    const history = await database.query(tx => readLiveLocalGoalHistory(tx, competitionId, at));
    return weightLocalGoalHistory(history, at);
  }

  const definition = defineJob({ type, handlerVersion: 1, payload, async handle({ fixtureId, slot }, context) {
    const counts = { targeted: fixtureId !== null, checked: 0, ready: 0, insufficient: 0, requests: 0, skipped: 0, deferred: false };
    const supportByCompetition = new Map<string, Support>(), attempted = new Set<string>();
    // Reserve periodic checks for fixtures discovered farther ahead, even when today's gaps remain due.
    const forward = fixtureId === null && slot / interval % forwardScanEvery === forwardScanEvery - 1;
    const scoped = kickoffWindow?.() ?? null;
    const prepareDeadlineAt = scoped?.prepareDeadlineAt ?? Infinity;
    try {
      if (now() >= prepareDeadlineAt) { counts.deferred = true; return { status: "succeeded" } as const; }
      if (fixtureId === null && scoped && (batchScan?.window.firstKickoffAt !== scoped.firstKickoffAt ||
        batchScan.window.endKickoffExclusive !== scoped.endKickoffExclusive)) batchScan = { window: scoped, after: null };
      const progress = fixtureId === null && scoped ? batchScan : null;
      let rows = await targets(now(), fixtureId, forward, scoped, progress?.after);
      if (progress?.after && rows.length === 0) {
        progress.after = null;
        rows = await targets(now(), fixtureId, forward, scoped);
      }
      const seen = new Set<string>();
      for (const target of rows) {
        if (now() >= prepareDeadlineAt || (progress !== null && counts.requests >= scanRequestLimit)) { counts.deferred = true; break; }
        if (seen.has(target.fixtureId) || ![target.leagueId, target.homeExternalId, target.awayExternalId].every(positiveId)) {
          if (progress) progress.after = target;
          continue;
        }
        seen.add(target.fixtureId);
        await context.checkpoint();
        let support = supportByCompetition.get(target.competitionId);
        if (support === undefined) {
          if (supportByCompetition.size >= scanCompetitionLimit) break;
          support = await readSupport(target.competitionId);
          supportByCompetition.set(target.competitionId, support);
        }
        if (progress) progress.after = target;
        counts.checked++;
        for (const selection of forecastHistoryQueries(target, support, now())) {
          if (supportSufficient(target, support)) break;
          const { teamId } = selection.query;
          const targetTeam = teamId === Number(target.homeExternalId) ? target.homeTeamId : target.awayTeamId;
          if (teamId === undefined ? support.effectiveMatches >= localGoalDefaults.minimumMatches :
            (support.teamEffectiveMatches.get(targetTeam) ?? 0) >= localGoalDefaults.minimumTeamMatches) continue;
          const scopeKey = catalogScopeKey(selection);
          if (attempted.has(scopeKey)) continue;
          attempted.add(scopeKey);
          const last = await database.query(tx => tx.footballImport.findFirst({ where: { provider: "api-football", kind: "fixtures", scopeKey,
            retentionEvidenceRef, recordedAt: { gte: new Date(now() - day), lte: new Date(now()) } }, orderBy: [{ recordedAt: "desc" }, { sequence: "desc" }],
            select: { status: true, recordedAt: true, rejectedCount: true } }));
          if (last && (last.status === "complete" && last.rejectedCount === 0 || now() - last.recordedAt.getTime() < 30 * minute)) { counts.skipped++; continue; }
          const dayEnd = providerDayEndsAt();
          const deadlineAt = Math.min(context.deadlineAt, prepareDeadlineAt, target.cutoffAt.getTime() - forecastReserve, dayEnd ?? 0,
            now() + requestTimeout + 3_000);
          if (counts.requests >= (fixtureId === null ? scanRequestLimit : 3) || deadlineAt - now() <= 3_000) { counts.deferred = true; break; }
          const check = () => {
            if (context.signal.aborted || providerDayEndsAt() !== dayEnd || now() >= deadlineAt) throw new Error("Forecast history request expired.");
          };
          const requestAt = now();
          const receipt = await importer.import({ id: randomUUID(), selection, retentionEvidenceRef, bounds: {
            priority: "enrichment", deadlineAt, timeoutMs: requestTimeout, maxRequests: 1, maxPages: 1, maxRows: 1500,
            maxResponseBytes: 12_000_000, retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0 }, cacheMaxAgeMs: 0,
          } }, undefined, { signal: context.signal, deadlineAt: utcInstantFromEpochMilliseconds(deadlineAt), check, beforeReserve: check, beforeDispatch: check });
          counts.requests += receipt.requestsDispatched;
          await context.recordUsage({ provider: "football", requestReference: jobFingerprint({ scopeKey, requestAt }), costReference: null,
            phase: "completed", requests: receipt.requestsDispatched, durationMs: Math.max(0, now() - requestAt) });
          if (receipt.importedCount > 0) {
            support = await readSupport(target.competitionId);
            supportByCompetition.set(target.competitionId, support);
          }
          if (receipt.status === "failed" && receipt.requestsDispatched === 0) { counts.deferred = true; break; }
        }
        if (supportSufficient(target, support)) counts.ready++;
        else counts.insufficient++;
        if (counts.deferred) break;
      }
      return { status: "succeeded" } as const;
    } finally { report?.(counts); }
  } });

  return { definition, async prepare(fixtureId: string, context: JobHandlerContext) {
    const at = now(), scoped = kickoffWindow?.() ?? null, prepareDeadlineAt = scoped?.prepareDeadlineAt ?? Infinity;
    if (context.remainingMs() < 2 * minute || at >= prepareDeadlineAt) return;
    const [target, alias] = await targets(at, fixtureId, false, scoped);
    if (!target || alias || supportSufficient(target, await readSupport(target.competitionId))) return;
    if (now() >= prepareDeadlineAt) return;
    const job = await queue.enqueue(forecastHistoryEnvelope(latestForecastHistorySlot(now()), fixtureId));
    const until = Math.min(now() + 15_000, prepareDeadlineAt, target.cutoffAt.getTime() - forecastReserve);
    let current = job;
    while ((current.state === "pending" || current.state === "running") && now() < until && !context.signal.aborted) {
      await wait(1_000, undefined, { signal: context.signal });
      await context.checkpoint();
      current = await queue.inspect(job.id) ?? current;
    }
  } };
}
