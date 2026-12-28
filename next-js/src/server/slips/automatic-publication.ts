import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { automaticBestSlipBandLimit, automaticBestSlipOddsBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipPublicationOpen, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import { automaticSelectionPrice, automaticSlipSelectionsEligible, bestSlipCombinationIdentity } from "../../domain/best-slips.ts";
import { compareAutomaticPickPriority, selectAutomaticSlip } from "../../domain/automatic-slip-selector.ts";
import { availabilityVersion, targetSchema } from "../../domain/bookmaker-availability.ts";
import { parseReportingDate, type ReportingDate } from "../../domain/calendar.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import { slipSelectionSnapshotSchema } from "../../domain/slip-snapshot.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, evidenceSerialize } from "../evidence/evidence-input.ts";
import { bookCandidate, bookingRequest, claimIdentity, proposalSchema, type BookingScope } from "./automatic-booking.ts";
import { discoverPools, type AutomaticContext, type TargetPool } from "./automatic-cohort.ts";
import { automaticProvider, ProviderStop } from "./automatic-provider.ts";
import { createPublishedSlips } from "./published-slips.ts";
import { recordScheduledBandRun } from "./scheduled-band-run.ts";
import { automaticBandPublishedCount, automaticBandRemaining, automaticStorageBands } from "./automatic-band-capacity.ts";
import type { DailySlipPublicationResult } from "./daily-slip-publication.ts";

const maximumConsecutiveBookingFailures = 5;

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

/** Select the highest-probability feasible pick first. Slip legs retain kickoff order. */
export function automaticChunk(day: ReportingDate, band: BestSlipOddsBand, at: number, pool: TargetPool,
  excluded: ReadonlySet<string>, hasTime: () => boolean, limit = automaticBestSlipBandLimit) {
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  const eligible = pool.selections.filter(pick => pick.bookingQuote?.targetId === pool.target.id &&
    pick.bookingQuote.version === availabilityVersion && pick.bookmaker?.name === pool.target.name && automaticSelectionPrice(pick, at, startInclusive, endExclusive) !== null)
    .sort(compareAutomaticPickPriority);
  const identities = new Set(excluded), slips: BuiltSlip[] = [];
  const used = new Set<string>();
  let previousEnd = -Infinity;
  let limited = false;
  while (slips.length < Math.min(limit, automaticBestSlipBandLimit) && hasTime()) {
    const available = eligible.filter(pick => !used.has(claimIdentity(pick)));
    const found = selectAutomaticSlip(band, available, pool.target.legLimit, identities, hasTime, previousEnd);
    limited ||= found.limited;
    const selected = found.slip;
    if (!selected) break;
    identities.add(bestSlipCombinationIdentity(selected.selections));
    selected.selections.forEach(pick => used.add(claimIdentity(pick)));
    previousEnd = selected.selections.at(-1)!.kickoffAt;
    slips.push(selected);
  }
  slips.sort((a, b) => a.selections[0]!.kickoffAt - b.selections[0]!.kickoffAt
    || compareAutomaticPickPriority(a.selections[0]!, b.selections[0]!));
  return { slips, limited: limited || !hasTime() };
}

async function queueFor(context: AutomaticContext, pool: TargetPool, band: BestSlipOddsBand) {
  const { day, database, runId } = context;
  const scope: BookingScope = { day, target: pool.target, band, runId, staged: !!context.staged };
  const where = { footballDay: new Date(day), country: pool.target.country, oddsBand: band };
  const [prior, pending] = await database.query(tx => Promise.all([
    tx.automaticPickClaim.findMany({ where: { footballDay: where.footballDay, oddsBand: { in: automaticStorageBands(band) },
      ...(where.country !== "*" && { country: { in: [where.country, "*"] } }) }, select: { identity: true } }),
    tx.automaticBooking.findMany({ where: { ...where, targetId: pool.target.id, state: { in: ["verified", "pending", "reserved"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, proposal: true, seal: true } }),
  ]));
  const used = new Set(prior.map(item => item.identity));
  const remaining = { ...pool, selections: pool.selections.filter(pick => !used.has(claimIdentity(pick))) };
  const recovery = pending.flatMap(row => {
    if (row.seal !== evidenceFingerprint({ id: row.id, proposal: row.proposal })) throw new Error("Invalid booking proposal.");
    const saved = row.proposal && proposalSchema.safeParse(JSON.parse(row.proposal)).data;
    if (!saved || !!context.staged !== saved.scope.staged || context.staged && runId !== saved.scope.runId ||
      saved.scope.day !== day || saved.scope.band !== band || saved.scope.target.id !== pool.target.id) return [];
    const slip = saved.slip as BuiltSlip;
    const original = { ...saved.scope, day };
    return automaticSlipSelectionsEligible(slip) && bookingRequest(original, slip).id === row.id ? [{ scope: original, slip, resume: true }] : [];
  });
  return { pool: remaining, scope, recovery, excluded: new Set<string>(), proposals: [] as BuiltSlip[], consecutiveFailures: 0,
    stats: { band, country: pool.target.country, eligible: pool.selections.length, reserved: used.size, partialCoverage: pool.partialCoverage, generated: 0, published: 0,
      failures: 0, pending: 0, searchLimited: false, reason: "" } };
}

export async function publishVerified(context: AutomaticContext, pools: TargetPool[], preview = false): Promise<DailySlipPublicationResult> {
  const { database, day, runId, deadline, now, verifyPublicOdds } = context;
  const slot = bestSlipPublicationHour(now()), store = createPublishedSlips(database);
  const hasTime = () => !context.signal?.aborted && now() < deadline && bestSlipPublicationOpen(day, now()) && verifyPublicOdds();
  const client = preview ? null : automaticProvider(database, day, runId, deadline, { now, signal: context.signal });
  const queues: Awaited<ReturnType<typeof queueFor>>[] = [];
  const capacity = new Map<BestSlipOddsBand, number>(), unavailable = new Set<BestSlipOddsBand>();
  const publishedBefore = new Set<BestSlipOddsBand>();
  for (const { id } of automaticBestSlipOddsBands) {
    if (!hasTime()) { unavailable.add(id); continue; }
    try {
      const count = await database.query(tx => automaticBandPublishedCount(tx, day, id));
      capacity.set(id, automaticBandRemaining(count));
      if (count) publishedBefore.add(id);
      for (const pool of pools) queues.push(await queueFor(context, pool, id));
    } catch {
      unavailable.add(id);
      console.warn(JSON.stringify({ event: "automatic-publication", stage: "read-claims", day, runId, band: id, reason: "unavailable" }));
    }
  }
  const halted = new Map<number, string>();
  while (hasTime() && queues.some(q => !q.stats.reason)) {
    for (const queue of queues) {
      const { pool, stats, excluded, proposals } = queue;
      if (stats.reason || !hasTime()) continue;
      const remaining = capacity.get(stats.band) ?? 0;
      if (!remaining) { stats.reason = "band-limit"; continue; }
      const { target } = pool;
      const blocked = halted.get(target.id);
      if (blocked) { stats.reason = blocked; continue; }
      try {
        const saved = queue.recovery.shift();
        if (!saved && !proposals.length) {
          const chunk = automaticChunk(day, stats.band, now(), pool, excluded, hasTime, remaining);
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
        if (!client) {
          // A preview consumes the same shared band capacity without writing claims.
          capacity.set(stats.band, remaining - 1);
        } else {
          if (!hasTime()) { stats.reason = "deadline"; continue; }
          const result = await bookCandidate(database, scope, slip, client.forTarget(target), deadline, !!saved);
          if (result.status === "verified") {
            queue.consecutiveFailures = 0;
            const row = await database.query(tx => tx.automaticBooking.findUnique({ where: { id: result.id }, select: { verifiedAt: true } }));
            if (!row?.verifiedAt || !hasTime()) { stats.reason = "deadline"; continue; }
            const append = await store.append({ day, oddsBand: stats.band, hourAt: bestSlipPublicationHour(now()).hourAt, slip,
              verifyPublicOdds, searchLimited: stats.searchLimited, partialCoverage: pool.partialCoverage, commitBefore: deadline,
              booking: { target, requestId: result.id, runId: scope.runId, staged: scope.staged, verifiedAt: +row.verifiedAt } });
            stats.published += append.appended;
            if (append.appended) capacity.set(stats.band, remaining - append.appended);
            if (append.status === "already-published") publishedBefore.add(stats.band);
            else if (!append.appended && append.status !== "full") stats.failures++;
            if (append.status === "full") stats.reason = "band-limit";
          } else if (result.status === "pending") {
            stats.pending++;
            stats.reason = "booking-inconclusive";
          }
          else if (result.status === "full") stats.reason = "band-limit";
          else if (result.status === "closed") stats.reason = "deadline";
          else {
            stats.failures++;
            if (++queue.consecutiveFailures >= maximumConsecutiveBookingFailures) stats.reason = "booking-failures";
            excluded.add(bestSlipCombinationIdentity(slip.selections));
            if (!saved && result.status === "failed" && !stats.reason) continue;
          }
        }
        if (!saved) pool.selections = pool.selections.filter(pick => !keys.has(claimIdentity(pick)));
      } catch (error) {
        stats.reason = error instanceof ProviderStop ? error.reason : "unavailable";
        if (error instanceof ProviderStop && !["inconclusive", "timeout"].includes(error.reason)) halted.set(target.id, error.reason);
      }
    }
  }
  const reports = queues.map(({ stats }) => ({ ...stats, reason: stats.reason || "deadline" }));
  if (client) for (const stats of reports) console.info(JSON.stringify({ event: "automatic-publication", day, runId, ...stats, runUsage: client.totals }));
  const stagedBandResults = automaticBestSlipOddsBands.map(({ id: band }) => {
    const rows = reports.filter(report => report.band === band);
    const planned = rows.reduce((sum, row) => sum + row.generated, 0), published = rows.reduce((sum, row) => sum + row.published, 0);
    const failed = unavailable.has(band) || !rows.length || rows.some(row => row.pending || row.failures ||
      !["exhausted", "no-combination", "search-limited", "band-limit"].includes(row.reason));
    const partial = rows.some(row => row.partialCoverage);
    const limited = rows.some(row => row.searchLimited);
    return { band, planned, published, searchLimited: limited, partialCoverage: partial,
      reason: failed ? published ? "partially-published" : "unavailable" : published ? "published" :
        publishedBefore.has(band) ? "already-published" : limited ? "search-limited" : partial ? "partial-coverage" : "no-planned-slip" } as const;
  });
  const newSlips = reports.reduce((sum, row) => sum + row.published, 0);
  const eligibleSelections = pools.reduce((sum, pool) => sum + pool.selections.length, 0);
  if (client) for (const result of stagedBandResults) await recordScheduledBandRun(database, slot.hourAt, {
    day, ...result, reason: pools.length ? result.reason : "no-verified-default", eligibleFixtures: new Set(pools.flatMap(p => p.selections.map(s => s.fixtureId))).size,
    exactOffers: eligibleSelections });
  const incomplete = stagedBandResults.some(({ reason }) => reason === "unavailable" || reason === "partially-published");
  const empty = !newSlips && !publishedBefore.size;
  const emptyReason = context.signal?.aborted ? "cancelled" : now() >= deadline ? "deadline" :
    !pools.length ? "no-verified-default" : incomplete ? "append-unavailable" :
    empty && stagedBandResults.some(row => row.searchLimited) ? "search-limited" :
    empty && pools.some(pool => pool.partialCoverage) ? "partial-coverage" : undefined;
  return { day, status: emptyReason ? "unavailable" : newSlips ? "published" : publishedBefore.size ? "already-published" : "no-qualifying",
    ...(emptyReason && { unavailableReason: emptyReason }),
    newSlips, eligibleSelections, newBands: stagedBandResults.filter(row => row.published).length, stagedBandResults };
}

export async function publishStoredSlot(options: Pick<AutomaticContext, "database" | "competitionIds" | "verifyPublicOdds" | "signal">,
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
