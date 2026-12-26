import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { automaticBestSlipOddsBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipPublicationHour, bestSlipPublicationIntervalMs } from "../../domain/best-slip-publication-hour.ts";
import { automaticSelectionPrice, bestSlipCombinationIdentity, buildHourlyBestSlips, type AutomaticSlipEvidence } from "../../domain/best-slips.ts";
import { targetSchema } from "../../domain/bookmaker-availability.ts";
import { parseReportingDate, utcInstantFromEpochMilliseconds, type ReportingDate } from "../../domain/calendar.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import { slipSelectionSnapshotSchema } from "../../domain/slip-snapshot.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, evidenceSerialize } from "../evidence/evidence-input.ts";
import { bookCandidate, bookingRequest, claimIdentity, proposalSchema, type BookingScope } from "./automatic-booking.ts";
import { discoverPools, type AutomaticContext, type TargetPool } from "./automatic-cohort.ts";
import { automaticProvider, ProviderStop } from "./automatic-provider.ts";
import { readAutomaticSlipWinRates } from "./best-slip-history.ts";
import { approvedSlipJointModel, boundJointSlipModel } from "./joint-model.ts";
import { createPublishedSlips } from "./published-slips.ts";
import { recordScheduledBandRun } from "./scheduled-band-run.ts";
import type { DailySlipPublicationResult } from "./daily-slip-publication.ts";

export async function publicationRanking(database: DatabaseRuntime, asOf: ReturnType<typeof utcInstantFromEpochMilliseconds>,
  competitionIds: readonly number[], selections: readonly SlipSelection[]) {
  const historicalWinRates = await readAutomaticSlipWinRates(database, asOf, competitionIds, selections);
  const binding = boundJointSlipModel();
  return { historicalWinRates, ...(binding && approvedSlipJointModel(binding, asOf) && { jointModel: binding.model }) };
}

const chunkSchema = z.object({ target: targetSchema, partialCoverage: z.boolean(),
  selections: z.array(slipSelectionSnapshotSchema).max(200) });
export function sealedChunks(pools: TargetPool[], runId: string) {
  const chunks: { id: string; planText: string; ordinal: number; runId: string }[] = [];
  for (const pool of pools) {
    for (let start = 0; start < Math.max(pool.selections.length, 1); start += 200) {
      const chunk = chunkSchema.parse({ ...pool, selections: pool.selections.slice(start, start + 200) });
      const planText = evidenceSerialize(chunk), ordinal = chunks.length;
      if (Buffer.byteLength(planText) > 4 * 1024 * 1024) throw new Error("Oversized automatic plan chunk.");
      chunks.push({ runId, planText, ordinal, id: evidenceFingerprint({ runId, ordinal, planText }) });
    }
  }
  return chunks;
}

export async function readPools(database: DatabaseRuntime, plan: { runId: string; preparedAt: number; day: string; chunks?: string[] | undefined }) {
  const pools = new Map<string, TargetPool>();
  const chunks = plan.chunks ?? [];
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(parseReportingDate(plan.day));
  for (let ordinal = 0; ordinal < chunks.length; ordinal++) {
    const row = await database.query(tx => tx.automaticPlanChunk.findUnique({ where: { runId_ordinal: { runId: plan.runId, ordinal } } }));
    if (!row || row.id !== chunks[ordinal] || evidenceFingerprint({ runId: plan.runId, ordinal, planText: row.planText }) !== row.id)
      throw new Error("Invalid automatic plan seal.");
    const { target, selections, partialCoverage } = chunkSchema.parse(JSON.parse(row.planText));
    const pool = pools.get(target.country) ?? { target, selections: [] as SlipSelection[], partialCoverage };
    if (evidenceFingerprint(pool.target) !== evidenceFingerprint(target)) throw new Error("Conflicting booking target.");
    for (const selection of selections) {
      if (selection.kickoffAt < startInclusive || selection.kickoffAt >= endExclusive ||
        selection.bookingQuote?.targetId !== target.id || selection.bookingQuote.checkedAt > plan.preparedAt ||
        selection.bookingQuote.expiresAt <= plan.preparedAt || !selection.forecast || selection.forecast.publishedAt > plan.preparedAt || selection.offer?.checkedAt === undefined ||
        selection.offer.checkedAt > plan.preparedAt) throw new Error("Invalid automatic plan evidence.");
      pool.selections.push(selection as SlipSelection);
    }
    pools.set(target.country, pool);
  }
  return [...pools.values()];
}

/** Search memory is bounded per pass. Exhausted passes rotate through later
 * candidates. A successful pass removes only the chosen outcomes. */
export function automaticChunk(day: ReportingDate, band: BestSlipOddsBand, at: number, pool: TargetPool,
  evidence: AutomaticSlipEvidence, excluded: ReadonlySet<string>, hasTime: () => boolean) {
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  const eligible = pool.selections.filter(pick => automaticSelectionPrice(pick, at, startInclusive, endExclusive) !== null)
    .sort((a, b) => b.probability - a.probability || (b.confidence ?? 0) - (a.confidence ?? 0) || a.kickoffAt - b.kickoffAt);
  const interval = bestSlipPublicationIntervalMs, windows = new Set<number>();
  for (const pick of eligible) windows.add(startInclusive + Math.floor((pick.kickoffAt - startInclusive) / interval) * interval);
  const identities = new Set(excluded), slips: BuiltSlip[] = [];
  let limited = false;
  for (const start of [...windows].sort((a, b) => a - b)) {
    if (!hasTime()) break;
    const selections = eligible.filter(pick => pick.kickoffAt >= start && pick.kickoffAt < start + interval * 2);
    const found = buildHourlyBestSlips(day, band, 12, at, { ...evidence, selections, byPick: true,
      legLimit: pool.target.legLimit, shouldContinue: hasTime }, identities, undefined, { scheduled: true });
    limited ||= found.searchLimited;
    for (const slip of found.slips) {
      const identity = bestSlipCombinationIdentity(slip.selections);
      if (identities.has(identity)) continue;
      identities.add(identity);
      slips.push(slip);
      if (slips.length >= 12) return { slips, limited };
    }
  }
  return { slips, limited };
}

async function queueFor(context: AutomaticContext, pool: TargetPool, band: BestSlipOddsBand, evidence: AutomaticSlipEvidence) {
  const { day, database, runId } = context;
  const scope: BookingScope = { day, target: pool.target, band, runId, staged: !!context.staged };
  const where = { footballDay: new Date(day), country: pool.target.country, oddsBand: band };
  const [prior, pending] = await database.query(tx => Promise.all([
    tx.automaticPickClaim.findMany({ where, select: { identity: true } }),
    tx.automaticBooking.findMany({ where: { ...where, targetId: pool.target.id, state: { in: ["verified", "pending", "reserved"] } },
      orderBy: { createdAt: "asc" }, select: { id: true, proposal: true, seal: true } }),
  ]));
  const used = new Set(prior.map(item => item.identity));
  const remaining = { ...pool, selections: pool.selections.filter(pick => !used.has(claimIdentity(pick))) };
  const recovery = pending.flatMap(row => {
    if (row.seal !== evidenceFingerprint({ id: row.id, proposal: row.proposal })) throw new Error("Invalid booking proposal.");
    const saved = row.proposal && proposalSchema.safeParse(JSON.parse(row.proposal)).data;
    if (!saved || context.staged !== saved.scope.staged || context.staged && runId !== saved.scope.runId ||
      saved.scope.day !== day || saved.scope.band !== band || saved.scope.target.id !== pool.target.id) return [];
    const slip = saved.slip as BuiltSlip;
    const original = { ...saved.scope, day };
    return bookingRequest(original, slip).id === row.id ? [{ scope: original, slip, resume: true }] : [];
  });
  return { pool: remaining, evidence, scope, recovery, excluded: new Set<string>(), proposals: [] as BuiltSlip[],
    stats: { band, country: pool.target.country, eligible: pool.selections.length, generated: 0, published: 0,
      failures: 0, pending: 0, searchLimited: false, reason: "" } };
}

export async function publishVerified(context: AutomaticContext, pools: TargetPool[], preview = false): Promise<DailySlipPublicationResult> {
  const { database, competitionIds, day, runId, deadline, now, verifyPublicOdds } = context;
  const slot = bestSlipPublicationHour(now()), store = createPublishedSlips(database);
  const hasTime = () => now() < deadline && bestSlipGenerationOpen(day, now()) && bestSlipPublicationHour(now()).hourAt === slot.hourAt && verifyPublicOdds();
  const client = preview ? null : automaticProvider(database, day, runId, deadline, { now });
  const queues: Awaited<ReturnType<typeof queueFor>>[] = [];
  for (const pool of pools) {
    const ranking = await publicationRanking(database, utcInstantFromEpochMilliseconds(now()), competitionIds, pool.selections);
    for (const { id } of automaticBestSlipOddsBands) queues.push(await queueFor(context, pool, id, ranking));
  }
  // Give each target one attempt before starting a second band for any target.
  const bands = automaticBestSlipOddsBands.map(band => band.id);
  queues.sort((a, b) => bands.indexOf(a.scope.band) - bands.indexOf(b.scope.band));
  const halted = new Map<number, string>();
  while (hasTime() && queues.some(q => !q.stats.reason)) {
    for (const queue of queues) {
      const { pool, stats, excluded, proposals } = queue;
      if (stats.reason || !hasTime()) continue;
      const { target } = pool;
      const blocked = halted.get(target.id);
      if (blocked) { stats.reason = blocked; continue; }
      try {
        const saved = queue.recovery.shift();
        if (!saved && !proposals.length) {
          const chunk = automaticChunk(day, stats.band, now(), pool, queue.evidence, excluded, hasTime);
          proposals.push(...chunk.slips);
          stats.searchLimited ||= chunk.limited;
        }
        const slip = saved?.slip ?? proposals.shift();
        if (!slip) {
          stats.reason = !hasTime() ? "deadline" : !pool.selections.length ? "exhausted" : stats.searchLimited ? "search-limited" : "no-combination";
          continue;
        }
        const scope = saved?.scope ?? queue.scope;
        const keys = new Set(slip.selections.map(claimIdentity));
        stats.generated++;
        if (client) {
          if (!hasTime()) { stats.reason = "deadline"; continue; }
          const result = await bookCandidate(database, scope, slip, client.forTarget(target), deadline, !!saved);
          if (result.status === "verified") {
            const row = await database.query(tx => tx.automaticBooking.findUnique({ where: { id: result.id }, select: { verifiedAt: true } }));
            if (!row?.verifiedAt || !hasTime()) { stats.reason = "deadline"; continue; }
            const append = await store.append({ day, oddsBand: stats.band, hourAt: slot.hourAt, slip,
              verifyPublicOdds, searchLimited: stats.searchLimited, partialCoverage: pool.partialCoverage, commitBefore: deadline,
              booking: { target, requestId: result.id, runId: scope.runId, staged: scope.staged, verifiedAt: +row.verifiedAt } });
            stats.published += append.appended;
            if (!append.appended) stats.failures++;
          } else if (result.status === "pending") stats.pending++;
          else if (result.status === "closed") stats.reason = "deadline";
          else {
            stats.failures++;
            excluded.add(bestSlipCombinationIdentity(slip.selections));
            if (!saved && result.status === "failed") continue;
          }
        }
        if (!saved) pool.selections = pool.selections.filter(pick => !keys.has(claimIdentity(pick)));
      } catch (error) {
        stats.reason = error instanceof ProviderStop ? error.reason : "unavailable";
        if (error instanceof ProviderStop) halted.set(target.id, error.reason);
      }
    }
  }
  const reports = queues.map(({ stats }) => ({ ...stats, reason: stats.reason || "deadline" }));
  if (client) for (const stats of reports) console.info(JSON.stringify({ event: "automatic-publication", day, runId, ...stats, runUsage: client.totals }));
  const stagedBandResults = automaticBestSlipOddsBands.map(({ id: band }) => {
    const rows = reports.filter(report => report.band === band);
    const planned = rows.reduce((sum, row) => sum + row.generated, 0), published = rows.reduce((sum, row) => sum + row.published, 0);
    const failed = rows.some(row => row.pending || row.failures || !["exhausted", "no-combination", "search-limited"].includes(row.reason));
    return { band, planned, published, searchLimited: rows.some(row => row.searchLimited),
      reason: published ? published === planned ? "published" : "partially-published" : failed ? "unavailable" : "no-planned-slip" } as const;
  });
  const newSlips = reports.reduce((sum, row) => sum + row.published, 0);
  const eligibleSelections = pools.reduce((sum, pool) => sum + pool.selections.length, 0);
  if (client) for (const result of stagedBandResults) await recordScheduledBandRun(database, slot.hourAt, {
    day, ...result, reason: pools.length ? result.reason : "no-verified-default", eligibleFixtures: new Set(pools.flatMap(p => p.selections.map(s => s.fixtureId))).size,
    exactOffers: eligibleSelections });
  return { day, status: newSlips ? "published" : reports.some(row => row.pending || row.reason === "unavailable") ? "unavailable" : "no-qualifying",
    newSlips, eligibleSelections, newBands: stagedBandResults.filter(row => row.published).length, stagedBandResults };
}

export async function publishStoredSlot(options: Pick<AutomaticContext, "database" | "competitionIds" | "verifyPublicOdds">,
  requestedHour?: number): Promise<DailySlipPublicationResult> {
  const [clock] = await options.database.query(tx => tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  const at = +clock!.at, slot = bestSlipPublicationHour(at), start = performance.now();
  if (!bestSlipGenerationOpen(slot.day, at) || requestedHour !== undefined && slot.hourAt !== requestedHour)
    return { day: slot.day, status: "unavailable", unavailableReason: "outside-window" };
  if (!options.verifyPublicOdds()) return { day: slot.day, status: "odds-unavailable" };
  const context = { ...options, runId: randomUUID(), deadline: slot.nextAt, day: slot.day,
    now: () => at + Math.floor(performance.now() - start), staged: false };
  return publishVerified(context, await discoverPools(context));
}
