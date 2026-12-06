import "server-only";

import { z } from "zod";
import { addReportingDays, getPublicationDeadline, getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { total15Selections } from "../../domain/extended-markets.ts";
import { localFeaturedBookmakerBetIds } from "../../domain/local-featured-decision.ts";
import type { OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { binaryGoalTotalOddsMapping, launchOddsMapping } from "../../domain/odds-markets.ts";
import { preMatchBatchMayRelease, type PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { jobInstant, parseJobEnvelope } from "../jobs/job-input.ts";
import { defineJob, type JobOutcome } from "../jobs/job-registry.ts";
import { readUpcomingFeaturedCoverage } from "../matches/upcoming-featured-pick.ts";
import { OddsError, preMatchOddsFreshMs, type OddsPolicy } from "./odds-contract.ts";
import { oddsPolicyHash, oddsScopeKey } from "./odds-input.ts";
import { oddsJobOutcome, oddsQuotaAllows, PRE_MATCH_PROVIDER_LOOKAHEAD_DAYS, type OddsQuotaAllowance, type OddsQuotaUsage } from "./odds-jobs.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "./odds-mysql-store.ts";
import type { OddsImportService } from "./odds-service.ts";
import { hasVerifiedPreMatchQuote } from "./pre-match-quote-readiness.ts";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const STAGGER_MS = 5 * MINUTE;
export const ODDS_RECONCILIATION_NEAR_KICKOFF_MS = 90 * MINUTE;
const PROVIDER_UPDATE_MS = 3 * HOUR;
const PROVIDER_FAILURE_RETRY_MS = 30_000;
const ODDS_RECONCILIATION_TYPE = "odds.reconcile";
export const ODDS_RECONCILIATION_MS = 30 * MINUTE;
export const ODDS_RECONCILIATION_FIXTURE_LIMIT = 24;
export const PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT = 60;
export const ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS = 8_000;
const FORECAST_COVERAGE_BATCHES = 3;

const interval = z.number().int().min(15 * MINUTE).max(HOUR).refine(value => DAY % value === 0 && value % MINUTE === 0);
const payload = z.strictObject({ slot: jobInstant, intervalMs: interval })
  .refine(({ slot, intervalMs }) => (slot - STAGGER_MS) % intervalMs === 0);

export function latestOddsReconciliationSlot(now: number, intervalMs = ODDS_RECONCILIATION_MS): number {
  return Math.floor((now - STAGGER_MS) / intervalMs) * intervalMs + STAGGER_MS;
}

export function oddsReconciliationEnvelope(slot: number, intervalMs = ODDS_RECONCILIATION_MS) {
  const body = payload.parse({ slot, intervalMs });
  return parseJobEnvelope({ version: 1, type: ODDS_RECONCILIATION_TYPE, handlerVersion: 1,
    idempotencyKey: evidenceFingerprint({ type: ODDS_RECONCILIATION_TYPE, ...body }), payload: body, refresh: null,
    notBefore: slot, expiresAt: slot + intervalMs, priority: 7, maxAttempts: 4, timeoutMs: 300_000, leaseMs: 30_000,
    fallbackReserveMs: 0, backoff: { baseMs: MINUTE, maxMs: 5 * MINUTE } });
}

const requiredMarkets = launchOddsMapping.map(({ betId, betName, selections }) => ({ betId, betName,
  labels: [...Object.values(selections), ...(betId === binaryGoalTotalOddsMapping["full-time"].betId
    ? total15Selections.map((selection) => selection === "over" ? "Over 1.5" : "Under 1.5") : [])] }));
const marketIds = requiredMarkets.map(({ betId }) => betId);

type Coverage = "complete" | "missing-odds" | "missing-market" | "missing-selection" | "stale-near-kickoff";
type Candidate = Readonly<{ fixtureId: number; date: string; kickoffAt: number; forecastCutoffAt?: number }>;
type ForecastCandidate = Readonly<{
  candidate: Candidate & { forecastCutoffAt: number };
  fixture: Parameters<typeof readUpcomingFeaturedCoverage>[1][number];
}>;
type CandidateSelection = Readonly<{ candidates: readonly Candidate[]; coverage: Readonly<Record<Coverage, number>>;
  providerEmpty: number; providerFailures: number; catalogUnavailable: number; deferred: number; backlog: number;
  captured: number; selectedWithoutForecastOdds: number; forecastPriceReadFailed: boolean; priceAgeP95Ms: number | null;
  readyAtPreparationClose?: number }>;
type BatchOddsScope = Readonly<{ window: Pick<PreMatchBatchWindow, "startAt" | "prepareDeadlineAt" | "firstKickoffAt" | "endKickoffExclusive">;
  officialPolicy: OfficialBestPickPolicy }>;

/** Existing mapped markets and exact labels, across the same recorded books available to price consumers. */
export function preMatchOddsCoverage(quote: StoredCurrentBookmakerQuotes | undefined, nearKickoff: boolean, now: number): Coverage {
  if (!quote?.bookmakers.some(({ offers }) => offers.length)) return "missing-odds";
  const offers = quote.bookmakers.flatMap(book => book.offers);
  const available = requiredMarkets.map(({ betId, betName, labels }) => {
    const markets = offers.filter(offer => offer.betId === betId && offer.betName === betName);
    const observations = labels.map(label => markets.filter(({ values }) => values.some(value => value.label === label)));
    return { present: markets.length > 0, priced: observations.every(offers => offers.length > 0),
      fresh: !nearKickoff || observations.every(offers => offers.some(({ providerUpdatedAt, checkedAt }) =>
        now - Math.min(checkedAt ?? quote.checkedAt, providerUpdatedAt ?? Infinity) < PROVIDER_UPDATE_MS)) };
  });
  if (available.some(({ present }) => !present)) return "missing-market";
  if (available.some(({ priced }) => !priced)) return "missing-selection";
  if (available.some(({ fresh }) => !fresh)) return "stale-near-kickoff";
  return "complete";
}

type LastCheck = Readonly<{ receivedAt: Date; status: string; providerEmpty: unknown; providerInvalid?: unknown }>;
type TargetTiming = Readonly<{ kickoffAt: number; observedAt: number | null; lastCheck?: LastCheck }>;

export function oddsReconciliationDue(now: number, { kickoffAt, observedAt, lastCheck }: TargetTiming): boolean {
  const near = kickoffAt - now <= ODDS_RECONCILIATION_NEAR_KICKOFF_MS;
  if (kickoffAt <= now) return false;
  const checkedAt = lastCheck?.receivedAt.getTime() ?? -Infinity;
  const failed = lastCheck && (lastCheck.status !== "complete" || Boolean(Number(lastCheck.providerInvalid)));
  if (failed && checkedAt >= (observedAt ?? -Infinity)) {
    return now - checkedAt >= PROVIDER_FAILURE_RETRY_MS;
  }
  const latest = Math.max(observedAt ?? -Infinity, checkedAt);
  const providerEmpty = lastCheck?.status === "complete" && Boolean(Number(lastCheck.providerEmpty)) && latest === checkedAt;
  return now - latest >= (near ? ODDS_RECONCILIATION_MS : providerEmpty ? PROVIDER_UPDATE_MS : HOUR);
}

export function createOddsReconciliationCandidates({ database, competitionIds, policy, batchScope, releasedBatchWindow }: Readonly<{
  database: DatabaseRuntime; competitionIds: readonly number[]; policy: OddsPolicy;
  batchScope?: BatchOddsScope;
  releasedBatchWindow?: (now: number) => PreMatchBatchWindow | null;
}>) {
  const policyHash = oddsPolicyHash(policy), externalIds = [...new Set(competitionIds)].map(BigInt);
  return async (now: number, limit: number): Promise<CandidateSelection> => {
    const maxFixtures = batchScope ? PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT : ODDS_RECONCILIATION_FIXTURE_LIMIT;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxFixtures) throw new RangeError("Invalid odds reconciliation limit.");
    const coverage = { complete: 0, "missing-odds": 0, "missing-market": 0, "missing-selection": 0, "stale-near-kickoff": 0 };
    const counts = { providerEmpty: 0, providerFailures: 0, catalogUnavailable: 0, deferred: 0, captured: 0 };
    const candidates: (Candidate & { checkedAt: number; missingPrice: boolean })[] = [], priceAges: number[] = [];
    const batchCandidates: (Candidate & { checkedAt: number; triedInBatch: boolean; oddsEvidence: number })[] = [];
    const releasedCandidates: (Candidate & { forecastCutoffAt: number; previouslyPriced: boolean; checkedAt: number })[] = [];
    let readyAtPreparationClose = 0;
    const forecastCandidates: ForecastCandidate[] = [];
    const releasedBatch = releasedBatchWindow?.(now);
    if (externalIds.length === 0 || (releasedBatchWindow && (!releasedBatch || !preMatchBatchMayRelease(releasedBatch, now)))) {
      return { candidates, coverage, ...counts, backlog: 0,
        selectedWithoutForecastOdds: 0, forecastPriceReadFailed: false, priceAgeP95Ms: null };
    }
    const today = getReportingDate(utcInstantFromEpochMilliseconds(now));
    const { endExclusive } = getReportingDayBounds(addReportingDays(today, PRE_MATCH_PROVIDER_LOOKAHEAD_DAYS));
    const scoped = batchScope?.window ?? releasedBatch;

    await database.transaction(async (tx) => {
      const fixtures = await tx.footballFixture.findMany({
        where: { provider: "api-football", status: "scheduled", kickoff: { gt: new Date(now),
          ...(scoped ? { gte: new Date(scoped.firstKickoffAt) } : {}), lt: new Date(scoped?.endKickoffExclusive ?? endExclusive) },
          season: { competition: { providers: { some: { provider: "api-football", externalId: { in: externalIds } } } } } },
        select: { id: true, externalId: true, kickoff: true, ...(batchScope ? { season: { select: { coverage: true } } } : {}),
          activeCycle: { select: { id: true, state: true, kickoffAt: true, cutoffAt: true, scheduleVersion: true,
            currentSet: { select: { id: true, publishedAt: true, scheduleVersion: true } }, publicationBarrier: { select: { closedAt: true } } } },
          lifecycleState: { select: { issue: true, actualStartedAt: true } },
          oddsState: { select: { policyHash: true, lastRetrievedAt: true, withdrawnAt: true } } },
      });
      const hasCatalog = !!await tx.oddsImportBatch.findFirst({ where: { scopeKey: "bets", kind: "bets", status: "complete",
        receivedAt: { lte: new Date(now) } }, select: { id: true } });
      for (let index = 0; index < fixtures.length; index += 100) {
        const batch = fixtures.slice(index, index + 100).flatMap(fixture => {
          const fixtureId = Number(fixture.externalId), kickoffAt = fixture.kickoff?.getTime();
          if (!Number.isSafeInteger(fixtureId) || fixtureId < 1 || kickoffAt === undefined) return [];
          const date = getReportingDate(utcInstantFromEpochMilliseconds(kickoffAt));
          const scopeKey = oddsScopeKey({ kind: "prices", fixtureId, date, policy });
          return [{ ...fixture, fixtureId, kickoffAt, date, scopeKey }];
        });
        if (!batch.length) continue;
        const quotes = await storedCurrentBookmakerQuotes(tx, batch.map(({ id, kickoffAt }) => ({ fixtureId: id, kickoffAt })), now,
          batchScope ? localFeaturedBookmakerBetIds : marketIds);
        const cutoff = new Date(now - PROVIDER_UPDATE_MS);
        const checks = await tx.$queryRaw<(LastCheck & { scopeKey: string })[]>(Prisma.sql`
          SELECT scopeKey, receivedAt, status, providerEmpty, providerInvalid FROM (
            SELECT scopeKey, receivedAt, status,
              (JSON_LENGTH(body, '$.fixtures') = 0 OR JSON_UNQUOTE(JSON_EXTRACT(body, '$.fixtures[0].outcome')) = 'no-provider-odds') AS providerEmpty,
              JSON_UNQUOTE(JSON_EXTRACT(body, '$.fixtures[0].outcome')) IN ('invalid-provider-odds','kickoff-mismatch') AS providerInvalid,
              ROW_NUMBER() OVER (PARTITION BY scopeKey ORDER BY receivedAt DESC, id DESC) AS checkOrder
            FROM OddsImportBatch WHERE scopeKey IN (${Prisma.join(batch.map(({ scopeKey }) => scopeKey))}) AND policyHash = ${policyHash}
              AND receivedAt BETWEEN ${cutoff} AND ${new Date(now)}
          ) recent WHERE checkOrder = 1`);
        const lastChecks = new Map(checks.map(check => [check.scopeKey, check]));
        const changes = await tx.$queryRaw<{ fixtureId: string; scheduleAt: Date }[]>(Prisma.sql`
          SELECT fixtureId, MAX(observedAt) AS scheduleAt FROM FootballFixtureAudit
          WHERE fixtureId IN (${Prisma.join(batch.map(({ id }) => id))}) AND observedAt >= ${cutoff}
            AND JSON_CONTAINS_PATH(changes, 'one', '$.kickoff', '$.status')
          GROUP BY fixtureId`);
        const scheduleChanges = new Map(changes.map(({ fixtureId, scheduleAt }) => [fixtureId, scheduleAt.getTime()]));
        for (const fixture of batch) {
          const { id, fixtureId, kickoffAt, date, scopeKey, activeCycle, lifecycleState } = fixture;
          const stored = quotes.get(id), quote = stored?.policyHash === policyHash ? stored : undefined;
          const reason = preMatchOddsCoverage(quote, kickoffAt - now <= ODDS_RECONCILIATION_NEAR_KICKOFF_MS, now);
          coverage[reason]++;
          if (quote) {
            counts.captured++;
            for (const { offers } of quote.bookmakers) for (const { providerUpdatedAt, checkedAt } of offers) {
              if (checkedAt !== undefined) priceAges.push(now - (providerUpdatedAt ?? checkedAt));
            }
          }
          const kickoff = utcInstantFromEpochMilliseconds(kickoffAt);
          const forecastCutoffAt = Math.min(getPublicationDeadline(kickoff), activeCycle?.cutoffAt.getTime() ?? Infinity,
            activeCycle?.publicationBarrier?.closedAt.getTime() ?? Infinity, lifecycleState?.actualStartedAt?.getTime() ?? Infinity);
          const currentSet = activeCycle?.state === "open" && activeCycle.kickoffAt.getTime() === kickoffAt &&
            lifecycleState?.issue == null && forecastCutoffAt > now ? activeCycle.currentSet : null;
          const forecast = currentSet && currentSet.scheduleVersion === activeCycle?.scheduleVersion && currentSet.publishedAt.getTime() <= now
            ? currentSet : null;
          const incomplete = reason !== "complete";
          if (!batchScope && !incomplete && !forecast) continue;
          const scheduleAt = scheduleChanges.get(id) ?? -Infinity;
          const state = fixture.oddsState;
          const observedAt = state?.policyHash === policyHash && state.withdrawnAt === null && state.lastRetrievedAt.getTime() >= scheduleAt
            ? state.lastRetrievedAt.getTime() : null;
          const check = lastChecks.get(scopeKey);
          const lastCheck = check && check.receivedAt.getTime() >= scheduleAt ? check : undefined;
          if (releasedBatch) {
            if (!forecast) continue;
            // Give half the freshness window to recover a missing or aging quote after an incomplete date sweep.
            const needsRefresh = !quote || quote.bookmakers.some(({ offers }) => offers.some(({ checkedAt, providerUpdatedAt }) =>
              now - Math.min(checkedAt ?? quote.checkedAt, providerUpdatedAt ?? Infinity) >= preMatchOddsFreshMs / 2));
            if (!needsRefresh) continue;
            if (!hasCatalog) { counts.catalogUnavailable++; continue; }
            if (!oddsReconciliationDue(now, { kickoffAt, observedAt, ...(lastCheck && { lastCheck }) })) {
              counts.deferred++;
              continue;
            }
            releasedCandidates.push({ fixtureId, kickoffAt, date, forecastCutoffAt, previouslyPriced: observedAt !== null,
              checkedAt: Math.max(lastCheck?.receivedAt.getTime() ?? 0, observedAt ?? 0) });
            continue;
          }
          if (incomplete && lastCheck && lastCheck.receivedAt.getTime() >= (observedAt ?? -Infinity)) {
            if (lastCheck.status !== "complete" || Boolean(Number(lastCheck.providerInvalid))) counts.providerFailures++;
            else if (Boolean(Number(lastCheck.providerEmpty))) counts.providerEmpty++;
          }
          if (batchScope) {
            const { window, officialPolicy } = batchScope;
            const decisionAt = window.prepareDeadlineAt;
            if (hasVerifiedPreMatchQuote({ fixtureId: id, kickoffAt, decisionAt, quotes: quote, quotesPermitted: true }, officialPolicy)) {
              readyAtPreparationClose++;
              continue;
            }
            if (!hasCatalog) { counts.catalogUnavailable++; continue; }
            if (forecastCutoffAt <= now || !oddsReconciliationDue(now, { kickoffAt, observedAt: null, ...(lastCheck && { lastCheck }) })) {
              counts.deferred++;
              continue;
            }
            const seasonCoverage = fixture.season?.coverage;
            const coverageFlag = seasonCoverage && typeof seasonCoverage === "object" && !Array.isArray(seasonCoverage) ? seasonCoverage.odds : null;
            const checkedAt = lastCheck?.receivedAt.getTime() ?? 0;
            batchCandidates.push({ fixtureId, kickoffAt, date, forecastCutoffAt: Math.min(forecastCutoffAt, decisionAt), checkedAt,
              triedInBatch: checkedAt >= window.startAt, oddsEvidence: observedAt !== null ? 2 : coverageFlag === true ? 1 : 0 });
            continue;
          }
          if (!hasCatalog && observedAt !== null) {
            if (incomplete) counts.catalogUnavailable++;
            continue;
          }
          if (!oddsReconciliationDue(now, { kickoffAt, observedAt, ...(lastCheck && { lastCheck }) })) {
            if (incomplete) counts.deferred++;
            continue;
          }
          const candidate = { fixtureId, kickoffAt, date };
          if (incomplete) candidates.push({ ...candidate, missingPrice: reason === "missing-odds",
            checkedAt: Math.max(lastCheck?.receivedAt.getTime() ?? 0, observedAt ?? 0) });
          if (forecast && activeCycle) forecastCandidates.push({ candidate: { ...candidate, forecastCutoffAt },
            fixture: { fixtureId: id, cycleId: activeCycle.id, kickoffAt: kickoff, status: "scheduled", cycle: activeCycle,
              forecast: { revisionId: forecast.id, publishedAt: forecast.publishedAt.getTime() } } });
        }
      }
    }, { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30_000 });
    priceAges.sort((left, right) => left - right);
    const priceAgeP95Ms = priceAges[Math.ceil(priceAges.length * 0.95) - 1] ?? null;
    if (batchScope) {
      batchCandidates.sort((left, right) => Number(left.triedInBatch) - Number(right.triedInBatch) || right.oddsEvidence - left.oddsEvidence ||
        left.checkedAt - right.checkedAt || left.kickoffAt - right.kickoffAt || left.fixtureId - right.fixtureId);
      return { candidates: batchCandidates.slice(0, limit), coverage, ...counts, backlog: Math.max(0, batchCandidates.length - limit),
        selectedWithoutForecastOdds: 0, forecastPriceReadFailed: false, priceAgeP95Ms, readyAtPreparationClose };
    }
    if (releasedBatch) {
      releasedCandidates.sort((left, right) => Number(right.previouslyPriced) - Number(left.previouslyPriced) ||
        left.forecastCutoffAt - right.forecastCutoffAt || left.checkedAt - right.checkedAt || left.fixtureId - right.fixtureId);
      const selected = releasedCandidates.slice(0, limit).map(({ fixtureId, kickoffAt, date, forecastCutoffAt }) =>
        ({ fixtureId, kickoffAt, date, forecastCutoffAt }));
      return { candidates: selected, coverage, ...counts, backlog: Math.max(0, releasedCandidates.length - limit),
        selectedWithoutForecastOdds: 0, forecastPriceReadFailed: false, priceAgeP95Ms };
    }
    candidates.sort((left, right) => {
      const leftNear = left.kickoffAt - now <= ODDS_RECONCILIATION_NEAR_KICKOFF_MS;
      const rightNear = right.kickoffAt - now <= ODDS_RECONCILIATION_NEAR_KICKOFF_MS;
      const leftTodayMissing = left.date === today && left.missingPrice, rightTodayMissing = right.date === today && right.missingPrice;
      return Number(rightNear) - Number(leftNear) || Number(rightTodayMissing) - Number(leftTodayMissing) ||
        (leftNear || leftTodayMissing ? left.kickoffAt - right.kickoffAt : left.checkedAt - right.checkedAt) ||
        left.kickoffAt - right.kickoffAt || left.fixtureId - right.fixtureId;
    });
    // Keep an early chance at a first price when urgent forecast repairs fill the queue.
    const early = candidates.filter(({ kickoffAt, missingPrice }) => missingPrice && kickoffAt - now > ODDS_RECONCILIATION_NEAR_KICKOFF_MS)
      .sort((left, right) => left.checkedAt - right.checkedAt || left.kickoffAt - right.kickoffAt || left.fixtureId - right.fixtureId)
      .slice(0, Math.floor(limit / 4));
    const earlyIds = new Set(early.map(({ fixtureId }) => fixtureId));
    const priorityLimit = limit - early.length;
    forecastCandidates.sort((left, right) => left.candidate.forecastCutoffAt - right.candidate.forecastCutoffAt ||
      left.candidate.fixtureId - right.candidate.fixtureId);
    const shortlist = forecastCandidates.filter(({ candidate }) => !earlyIds.has(candidate.fixtureId))
      .slice(0, priorityLimit * FORECAST_COVERAGE_BATCHES);
    const priority = shortlist.length ? await database.transaction(async (tx) => {
      const selected: Candidate[] = [];
      // Keep the ordinary recovery work available if this independent exact-price read times out.
      for (let offset = 0; offset < shortlist.length && selected.length < priorityLimit; offset += limit) {
        const batch = shortlist.slice(offset, offset + limit);
        const { eligible, available } = await readUpcomingFeaturedCoverage(tx, batch.map(({ fixture }) => fixture), now, true);
        for (const { candidate, fixture } of batch) {
          if (eligible.has(fixture.fixtureId) && !available.has(fixture.fixtureId) && selected.length < priorityLimit) selected.push(candidate);
        }
      }
      return selected;
    }, { isolationLevel: "RepeatableRead", maxWait: 2000, timeout: 5000 }).catch(() => null) : [];
    const selected = new Set((priority ?? []).map(({ fixtureId }) => fixtureId));
    const ordinary = candidates.filter(({ fixtureId }) => !selected.has(fixtureId) && !earlyIds.has(fixtureId));
    const remaining = priorityLimit - selected.size;
    return { candidates: [...(priority ?? []), ...early, ...ordinary.slice(0, remaining)], coverage, ...counts,
      backlog: Math.max(0, ordinary.length - remaining), selectedWithoutForecastOdds: selected.size, forecastPriceReadFailed: priority === null,
      priceAgeP95Ms };
  };
}

export type OddsReconciliationReport = Omit<CandidateSelection, "candidates"> & Readonly<{
  slot: number; selected: number; completed: number; empty: number; failed: number; requests: number; durationMs: number;
  slotToStartMs: number; candidateReadMs: number; adapterMs: number; writeMs: number;
}>;

export function createOddsReconciliationJob(dependencies: Readonly<{
  enabled(slot: z.infer<typeof payload>): boolean; policy(): OddsPolicy; candidates(now: number, limit: number): Promise<CandidateSelection>;
  usage(): Promise<OddsQuotaUsage | null>; allowance: OddsQuotaAllowance; service: Pick<OddsImportService, "importFixture">;
  batchRoundId?: string; report?(report: OddsReconciliationReport): void; now?: () => number;
}>) {
  const now = dependencies.now ?? Date.now;
  const { batchRoundId } = dependencies;
  return defineJob({ type: ODDS_RECONCILIATION_TYPE, handlerVersion: 1, payload, eligible: dependencies.enabled,
    async handle({ slot, intervalMs }, context) {
      const startingAt = now();
      await context.checkpoint();
      const candidateReadStarted = performance.now();
      const fixtureLimit = batchRoundId ? PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT : ODDS_RECONCILIATION_FIXTURE_LIMIT;
      const { candidates, ...selection } = await dependencies.candidates(startingAt, fixtureLimit);
      const candidateReadMs = Math.round(performance.now() - candidateReadStarted);
      const policy = dependencies.policy(), requestSlot = utcInstantFromEpochMilliseconds(slot);
      const roundDeadlineAt = batchRoundId ? context.deadlineAt : slot + intervalMs;
      const counts = { completed: 0, empty: 0, failed: 0, requests: 0, adapterMs: 0, writeMs: 0 };
      let failure: JobOutcome | null = null;
      for (const { fixtureId, date, kickoffAt, forecastCutoffAt } of candidates) {
        const reconciliationDeadlineAt = utcInstantFromEpochMilliseconds(Math.min(roundDeadlineAt, forecastCutoffAt ?? Infinity));
        const stopAt = Math.min(kickoffAt, reconciliationDeadlineAt);
        await context.checkpoint();
        if (now() >= stopAt) continue;
        if (context.remainingMs() < ODDS_RECONCILIATION_REQUEST_TIMEOUT_MS + 10_000) {
          failure = { status: "failed", reason: "timeout", retryable: true }; break;
        }
        const usage = await dependencies.usage();
        if (!usage || !oddsQuotaAllows(usage, dependencies.allowance, 1)) {
          failure = { status: "failed", reason: "rate-limited", retryable: usage === null }; break;
        }
        const { jobId, attemptId } = context.lease;
        const id = evidenceFingerprint(batchRoundId === undefined ? { jobId, fixtureId } : { jobId, fixtureId, batchRoundId });
        const startedAt = now();
        if (startedAt >= stopAt) continue;
        const recordUsage = (phase: "completed" | "uncertain", requests: number) => context.recordUsage({
          provider: "football", requestReference: evidenceFingerprint({ id, attemptId }), costReference: null, phase, requests,
          durationMs: Math.min(HOUR, Math.max(0, now() - startedAt)),
        });
        const summary = await dependencies.service.importFixture({ id, kind: "prices", slot: requestSlot, date, policy, fixtureId,
          reconciliationDeadlineAt }, context.signal, () => context.checkpoint()).catch(async (error: unknown) => {
          await recordUsage("uncertain", 0);
          counts.failed++;
          failure = { status: "failed", reason: "handler-failed", retryable: error instanceof OddsError && error.reason === "unavailable" };
          return null;
        });
        if (!summary) break;
        await recordUsage("completed", summary.requestsDispatched);
        counts.requests += summary.requestsDispatched;
        counts.adapterMs += summary.timing?.adapterMs ?? 0;
        counts.writeMs += summary.timing?.writeMs ?? 0;
        const outcome = summary.outcomes["invalid-provider-odds"] > 0 || summary.outcomes["kickoff-mismatch"] > 0
          ? { status: "failed", reason: "invalid-output", retryable: false } as const : oddsJobOutcome(summary);
        if (outcome.status === "succeeded") {
          counts.completed++;
          if (summary.providerEmpty) counts.empty++;
        } else {
          counts.failed++;
          failure = outcome;
          if (outcome.retryable || outcome.reason === "rate-limited" || outcome.reason === "eligibility-expired" || outcome.reason === "non-retryable") break;
        }
      }
      dependencies.report?.({ slot, selected: candidates.length, ...selection, ...counts, slotToStartMs: Math.max(0, startingAt - slot),
        candidateReadMs, durationMs: Math.max(0, now() - startingAt) });
      await context.checkpoint();
      return failure ?? { status: "succeeded" };
    },
  });
}
