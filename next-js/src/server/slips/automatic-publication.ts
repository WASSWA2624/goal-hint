import "server-only";
import { type SettingsRevision, activeWorkerSettings, capacityFor, capacityLedger, dayClaims } from "./worker-settings.ts";
import { workerBandFor, sharedFixtures } from "../../domain/worker-settings.ts";
import type { AutomaticSearchOptions } from "../../domain/automatic-slip-selector.ts";
import { aiRevision } from "./ai-ledger.ts";
import { currentReview, reviewQueue, type Advice } from "./ai-review.ts";
import { effectiveAi } from "../../domain/slip-ai.ts";
import { countryPricingEnabled, activeMappingVersion } from "../risk/rollout.ts";
import { auditRisk, readRiskPolicy, scheduledRisk, type SlipRisk } from "../risk/risk-service.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { automaticBestSlipBandLimit, automaticBestSlipOddsBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipPublicationOpen, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import { automaticSelectionPrice, automaticSlipSelectionsEligible, bestSlipCombinationIdentity } from "../../domain/best-slips.ts";
import { compareAutomaticPickPriority, selectAutomaticSlip } from "../../domain/automatic-slip-selector.ts";
import { targetSchema } from "../../domain/bookmaker-availability.ts";
import { addReportingDays, parseReportingDate, type ReportingDate } from "../../domain/calendar.ts";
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
const alternativePackingPasses = 8;
const pendingBookingSliceMs = 15_000;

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
        selection.bookingQuote.expiresAt <= plan.preparedAt || !selection.forecast || selection.forecast.publishedAt > plan.preparedAt || (selection.offer && selection.offer.checkedAt > plan.preparedAt)) throw new Error("Invalid automatic plan evidence.");
      pool.selections.push(selection as SlipSelection);
    }
    pools.set(target.country, pool);
  }
  return [...pools.values()];
}

/** Fill the band where possible, using the strongest packing first and testing alternatives for unused capacity. */
export function automaticChunk(day: ReportingDate, band: BestSlipOddsBand, at: number, pool: TargetPool,
  excluded: ReadonlySet<string>, hasTime: () => boolean, limit = automaticBestSlipBandLimit, retrySearch = false, risk?: SlipRisk, options: AutomaticSearchOptions = {}) {
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  const eligible = pool.selections.filter(pick => pick.bookingQuote?.targetId === pool.target.id &&
    pick.bookingQuote.version === activeMappingVersion() && pick.bookmaker?.name === pool.target.name && automaticSelectionPrice(pick, at, startInclusive, endExclusive) !== null)
    .sort(compareAutomaticPickPriority);
  const capacity = Math.min(limit, eligible.length, options.band ? options.band.cap ?? Infinity : automaticBestSlipBandLimit);
  const candidates = eligible.map(pick => ({ pick, claim: claimIdentity(pick) }));
  let limited = false;
  function pack(omit: readonly string[], nodeLimit: number | undefined) {
    const identities = new Set([...excluded, ...omit]), slips: BuiltSlip[] = [];
    const used = new Set<string>(), counts = new Map<string, number>();
    const prior = [...(options.prior ?? [])];
    let previousEnd = -Infinity;
    while (slips.length < capacity && hasTime()) {
      const available = candidates.filter(({ claim, pick }) => !used.has(claim) &&
        (!risk || (counts.get(pick.fixtureId) ?? 0) < risk.policy.maximumRepetition)).map(({ pick }) => pick);
      const found = selectAutomaticSlip(band, available, pool.target.legLimit, identities, hasTime, previousEnd, nodeLimit, risk, { ...options, prior });
      limited ||= found.limited;
      if (!found.slip) break;
      for (const pick of found.slip.selections) {
        used.add(claimIdentity(pick));
        counts.set(pick.fixtureId, (counts.get(pick.fixtureId) ?? 0) + 1);
      }
      prior.push(found.slip.selections.map(p => p.fixtureId));
      previousEnd = found.slip.selections.at(-1)!.kickoffAt;
      slips.push(found.slip);
    }
    return slips;
  }
  let slips = pack([], retrySearch ? 60_000 : undefined);
  const alternatives: string[][] = [];
  const branch = (omit: string[], packing: BuiltSlip[]) => {
    for (const slip of packing) if (slip.selections.length > 1)
      alternatives.push([...omit, slip.id]);
  };
  branch([], slips);
  const visited = new Set<string>();
  for (let pass = 0; pass < alternativePackingPasses && slips.length < capacity && alternatives.length && hasTime();) {
    const omit = alternatives.shift()!;
    const key = JSON.stringify([...omit].sort());
    if (visited.has(key)) continue;
    visited.add(key);
    pass++;
    const candidate = pack(omit, retrySearch ? 15_000 : 4_000);
    const weaker = risk && slips.some((slip, i) => !candidate[i] || risk.evaluate(candidate[i]).probability <
      risk.evaluate(slip).probability - (options.tolerance ?? 0) / 100);
    if (!weaker && candidate.length > slips.length) slips = candidate;
    if (candidate.length && candidate.length + 1 >= slips.length) branch(omit, candidate);
  }
  if (slips.length < capacity && alternatives.length) limited = true;
  slips.sort((a, b) => a.selections[0]!.kickoffAt - b.selections[0]!.kickoffAt
    || compareAutomaticPickPriority(a.selections[0]!, b.selections[0]!));
  return { slips, limited: limited || !hasTime() };
}

async function queueFor(context: AutomaticContext, pool: TargetPool, band: BestSlipOddsBand, readRecovery = true) {
  const { day, database, runId } = context;
  const scope: BookingScope = { day, target: pool.target, band, runId, staged: !!context.staged };
  const where = { footballDay: new Date(day), country: pool.target.country, oddsBand: band };
  const [prior, bookings] = await database.query(tx => Promise.all([
    tx.automaticPickClaim.findMany({ where: { footballDay: { gte: new Date(addReportingDays(day, -1)), lte: new Date(addReportingDays(day, 1)) },
      oddsBand: { in: automaticStorageBands(band) }, ...(where.country !== "*" && { country: { in: [where.country, "*"] } }) },
      select: { identity: true, footballDay: true, fixtureId: true, kickoff: true } }),
    !readRecovery ? [] : tx.automaticBooking.findMany({ where: { ...where, targetId: pool.target.id, state: { in: ["verified", "pending", "reserved", "failed"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, proposal: true, seal: true, state: true } }),
  ]));
  const used = new Set(prior.map(item => item.identity));
  const occurrences = new Map<string, number | null>();
  for (const item of prior) {
    const kickoff = +item.footballDay === +where.footballDay ? +item.kickoff : null;
    const existing = occurrences.get(item.fixtureId);
    occurrences.set(item.fixtureId, existing === undefined || existing === kickoff ? kickoff : null);
  }
  const remaining = { ...pool, selections: pool.selections.filter(pick => !used.has(claimIdentity(pick)) &&
    (!occurrences.has(pick.fixtureId) || occurrences.get(pick.fixtureId) === pick.kickoffAt)) };
  const failed = new Set(bookings.filter(row => row.state === "failed").map(row => row.id));
  const recovery = bookings.filter(row => row.state !== "failed").flatMap(row => {
    if (row.seal !== evidenceFingerprint({ id: row.id, proposal: row.proposal })) throw new Error("Invalid booking proposal.");
    const saved = row.proposal && proposalSchema.safeParse(JSON.parse(row.proposal)).data;
    if (!saved || !!context.staged !== saved.scope.staged || context.staged && runId !== saved.scope.runId ||
      saved.scope.day !== day || saved.scope.band !== band || saved.scope.target.id !== pool.target.id) return [];
    const slip = saved.slip as BuiltSlip;
    if (slip.selections.some(pick => pick.bookingQuote?.version !== activeMappingVersion())) return [];
    const original = { ...saved.scope, day };
    return automaticSlipSelectionsEligible(slip) && bookingRequest(original, slip).id === row.id ? [{ scope: original, slip, state: row.state }] : [];
  }).sort((a, b) => Number(a.state === "pending") - Number(b.state === "pending"));
  return { pool: remaining, scope, recovery, failed, excluded: new Set<string>(), proposals: [] as BuiltSlip[], consecutiveFailures: 0,
    capacityHeld: false, tryPending: false,
    stats: { band, country: pool.target.country, eligible: pool.selections.length, reserved: used.size, partialCoverage: pool.partialCoverage, generated: 0, published: 0,
      failures: 0, pending: 0, searchLimited: false, reason: "" } };
}

export async function publishVerified(context: AutomaticContext, pools: TargetPool[], {
  preview = false, draft, reconcileFailed = false, book = bookCandidate, append = createPublishedSlips(context.database).append,
}: Readonly<{ preview?: boolean; draft?: { config: SettingsRevision; record: (slip: BuiltSlip, band: BestSlipOddsBand) => void;
    report: (reasons: Record<string, number>, queues: { band: BestSlipOddsBand; country: string; reason: string }[]) => void };
  reconcileFailed?: boolean; book?: typeof bookCandidate;
  append?: ReturnType<typeof createPublishedSlips>["append"] }> = {}): Promise<DailySlipPublicationResult> {
  if (draft && (!preview || !context.storedOnly)) throw new Error("A draft requires stored-only preview.");
  const { database, day, runId, deadline, now, verifyPublicOdds } = context;
  const { policy, revision } = await database.query(tx => readRiskPolicy(tx));
  const assessedAt = now();
  const risk = await database.query(tx => scheduledRisk(tx, policy, assessedAt, pools.flatMap(pool => pool.selections)));
  const slot = bestSlipPublicationHour(now());
  const hasTime = () => !context.signal?.aborted && now() < deadline && (draft !== undefined || bestSlipPublicationOpen(day, now())) && verifyPublicOdds();
  const client = preview ? null : automaticProvider(database, day, runId, deadline, { now, signal: context.signal });
  const queues: Awaited<ReturnType<typeof queueFor>>[] = [];
  const capacity = new Map<BestSlipOddsBand, number>(), unavailable = new Set<BestSlipOddsBand>();
  const publishedBefore = new Set<BestSlipOddsBand>();
  const active = draft?.config ?? await database.query(tx => activeWorkerSettings(tx));
  const settings = active?.settings;
  const ledger = active ? await database.query(tx => capacityLedger(tx, new Date(day))) : [];
  const prior = settings && settings.overlap !== null ? [...(await database.query(tx => dayClaims(tx, new Date(day)))).values()] : [];
  const assistance = new Map<typeof queues[number], { advice: Advice; current: () => Promise<boolean> }>();
  const reviewAudit: { country: string; band: string; revision: number; model: string; mode: string; source: string }[] = [];
  const reviewed = new Set<typeof queues[number]>();
  const reviewUntil = Math.min(deadline - 60_000, assessedAt + 30_000);
  const orderedBands = [...automaticBestSlipOddsBands];
  if (settings) orderedBands.sort((a, b) => workerBandFor(settings, a.id)!.priority - workerBandFor(settings, b.id)!.priority);
  for (const { id } of orderedBands) {
    if (!hasTime()) { unavailable.add(id); continue; }
    try {
      const count = await database.query(tx => automaticBandPublishedCount(tx, day, id));
      const rule = settings && workerBandFor(settings, id);
      capacity.set(id, rule ? rule.enabled ? Math.max(0, (rule.cap ?? Infinity) - count) : 0 : automaticBandRemaining(count));
      if (count) publishedBefore.add(id);
      for (const pool of pools) {
        const queue = await queueFor(context, pool, id, !draft);
        if (active && rule) queue.scope.settings = { revision: active.revision, rule };
        queues.push(queue);
      }
    } catch {
      unavailable.add(id);
      console.warn(JSON.stringify({ event: "automatic-publication", stage: "read-claims", day, runId, band: id, reason: "unavailable" }));
    }
  }
  const claims = await database.query(tx => tx.automaticPickClaim.findMany({ where: { footballDay: new Date(day) },
    select: { fixtureId: true } }));
  const counts = new Map<string, number>();
  const count = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  claims.forEach(row => count(row.fixtureId));
  const exhausted = (pick: SlipSelection) => (counts.get(pick.fixtureId) ?? 0) >= policy.maximumRepetition;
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
      const nextSaved = queue.recovery[0];
      const saved = nextSaved && (nextSaved.state !== "pending" || queue.tryPending || queue.capacityHeld) ? queue.recovery.shift() : undefined;
      queue.tryPending = !saved;
      if (saved) queue.capacityHeld = false;
      const callDeadline = saved?.state === "pending" ? Math.min(deadline, now() + pendingBookingSliceMs) : deadline;
      try {
        const cached = assistance.get(queue);
        if (!saved && cached && !await cached.current()) {
          proposals.length = 0;
          assistance.delete(queue);
        }
        if (!saved && queue.capacityHeld) { stats.reason = "band-limit"; continue; }
        if (!saved && !proposals.length) {
          pool.selections = pool.selections.filter(pick => !exhausted(pick) && risk.assess(pick).eligible);
          const available = settings && capacityFor(settings, ledger, stats.band, target.country, runId);
          if (available && !available.remaining) { stats.reason = draft ? available.binding + "-limit" : "band-limit"; continue; }
          if (client && active && settings && countryPricingEnabled() && pool.selections.length &&
            !reviewed.has(queue) && now() < reviewUntil && !context.signal?.aborted) {
            reviewed.add(queue);
            try {
              const ai = await database.query(tx => aiRevision(tx));
              const resolved = effectiveAi(ai.settings, target.country);
              if (resolved.enabled) {
                const info = { context, pool, policyRevision: revision, workerRevision: active.revision,
                  configRevision: ai.revision, until: reviewUntil };
                const advice = await reviewQueue(info, risk, workerBandFor(settings,stats.band)!,resolved);
                reviewAudit.push({ country: target.country, band: stats.band, revision: ai.revision, model: resolved.model, mode: resolved.mode,
                  source: advice ? "ai-assisted" : resolved.mode === "shadow" ? "local-shadow" : "local-fallback" });
                if (advice && await currentReview(info))
                  assistance.set(queue,{ advice, current: () => currentReview({ ...info, until: deadline }).catch(() => false) });
              }
            } catch {
              console.warn(JSON.stringify({ event: "slip-ai-local-fallback", day, country: target.country, band: stats.band }));
            }
          }
          const chunk = automaticChunk(day, stats.band, now(), pool, excluded, hasTime,
            Math.min(remaining, available?.remaining ?? Infinity), context.retrySearch, risk, settings ? {
              advice: assistance.get(queue)?.advice, band: workerBandFor(settings, stats.band)!, tolerance: settings.tolerance, overlap: settings.overlap, prior,
            } : {});
          proposals.push(...chunk.slips);
          stats.searchLimited ||= chunk.limited;
        }
        const slip = saved?.slip ?? proposals.shift();
        if (!slip) {
          if (queue.recovery.length) continue;
          stats.reason = !hasTime() ? "deadline" : !pool.selections.length ? "exhausted" : stats.searchLimited ? "search-limited" : "no-combination";
          continue;
        }
        if (!risk.evaluate(slip).eligible || !saved && slip.selections.some(exhausted)) continue;
        if (!saved && settings) {
          if (!capacityFor(settings, ledger, stats.band, target.country, runId).remaining) { stats.reason = "band-limit"; continue; }
          if (settings.overlap !== null && prior.some(ids =>
            sharedFixtures(ids, slip.selections.map(p => p.fixtureId)) > settings.overlap!)) {
            excluded.add(slip.id);
            proposals.length = 0;
            continue;
          }
        }
        const scope = saved?.scope ?? queue.scope;
        const consume = () => {
          if (saved) return;
          slip.selections.forEach(p => count(p.fixtureId));
          ledger.push({ id: slip.id, country: target.country, oddsBand: stats.band, runId, state: "reserved" });
          prior.push(slip.selections.map(p => p.fixtureId));
        };
        const keys = new Set(slip.selections.map(claimIdentity));
        stats.generated++;
        if (!client) {
          draft?.record(slip, stats.band);
          // A preview consumes the same shared band capacity without writing claims.
          capacity.set(stats.band, remaining - 1);
          consume();
        } else {
          if (!hasTime()) { stats.reason = "deadline"; continue; }
          if (!saved && !reconcileFailed && queue.failed.has(bookingRequest(scope, slip).id)) {
            excluded.add(slip.id);
            continue;
          }
          const review = !saved && assistance.get(queue);
          if (review && !await review.current()) {
            assistance.delete(queue);
            proposals.length = 0;
            continue;
          }
          const result = await book(database, scope, slip, client.forTarget(target, callDeadline), deadline, !!saved);
          if (result.status === "verified" || result.status === "pending") consume();
          if (result.status === "verified") {
            queue.consecutiveFailures = 0;
            const row = await database.query(tx => tx.automaticBooking.findUnique({ where: { id: result.id }, select: { verifiedAt: true } }));
            if (!row?.verifiedAt || !hasTime()) { stats.reason = "deadline"; continue; }
            if (review && !await review.current()) {
              // Keep the verified reservation for ordinary local reconciliation.
              stats.reason = "review-superseded";
              continue;
            }
            const written = await append({ day, oddsBand: stats.band, hourAt: bestSlipPublicationHour(now()).hourAt, slip,
              verifyPublicOdds, searchLimited: stats.searchLimited, partialCoverage: pool.partialCoverage, commitBefore: deadline,
              booking: { ...(scope.settings && { settings: scope.settings }), target, requestId: result.id, runId: scope.runId, staged: scope.staged, verifiedAt: +row.verifiedAt } });
            stats.published += written.appended;
            if (written.appended) capacity.set(stats.band, remaining - written.appended);
            if (written.status === "already-published") publishedBefore.add(stats.band);
            else if (!written.appended && written.status !== "full") {
              stats.failures++;
              pool.partialCoverage = stats.partialCoverage = true;
            }
            if (written.status === "full") stats.reason = "band-limit";
          } else if (result.status === "pending") {
            stats.pending++;
          }
          else if (result.status === "full") queue.capacityHeld = true;
          else if (result.status === "closed") stats.reason = "deadline";
          else {
            stats.failures++;
            if (++queue.consecutiveFailures >= maximumConsecutiveBookingFailures) stats.reason = "booking-failures";
            excluded.add(bestSlipCombinationIdentity(slip.selections));
            if (result.status === "stale") pool.partialCoverage = stats.partialCoverage = true;
            if (!saved) { proposals.length = 0; continue; }
          }
        }
        if (!saved) pool.selections = pool.selections.filter(pick => !keys.has(claimIdentity(pick)));
      } catch (error) {
        if (error instanceof ProviderStop && error.reason === "deadline" && callDeadline < deadline) {
          stats.pending++;
          continue;
        }
        stats.reason = error instanceof ProviderStop ? error.reason : "unavailable";
        if (error instanceof ProviderStop && !["inconclusive", "timeout"].includes(error.reason)) halted.set(target.id, error.reason);
      }
    }
  }
  if (!preview) await database.query(tx => auditRisk(tx, "scheduled", runId, revision, assessedAt, { ...risk.report([]), ...(reviewAudit.length && { reviewAudit }) }));
  const reports = queues.map(({ stats }) => ({ ...stats, reason: stats.reason || "deadline" }));
  draft?.report(risk.report([]).rejected, reports);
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
  const openQueues = queues.filter(({ stats }) => (capacity.get(stats.band) ?? 0) > 0);
  const needsDiscovery = !pools.length ? [...capacity.values()].some(remaining => remaining > 0)
    : openQueues.some(({ stats }) => stats.partialCoverage);
  const searchLimited = openQueues.some(({ stats }) => stats.searchLimited);
  const empty = !newSlips && !publishedBefore.size;
  const emptyReason = context.signal?.aborted ? "cancelled" : now() >= deadline ? "deadline" :
    !pools.length ? "no-verified-default" : incomplete ? "append-unavailable" :
    empty && stagedBandResults.some(row => row.searchLimited) ? "search-limited" :
    empty && pools.some(pool => pool.partialCoverage) ? "partial-coverage" : undefined;
  return { day, status: emptyReason ? "unavailable" : newSlips ? "published" : publishedBefore.size ? "already-published" : "no-qualifying",
    ...(emptyReason && { unavailableReason: emptyReason }),
    newSlips, eligibleSelections, newBands: stagedBandResults.filter(row => row.published).length, stagedBandResults, needsDiscovery, searchLimited };
}

export async function publishStoredSlot(options: Pick<AutomaticContext, "database" | "competitionIds" | "verifyPublicOdds" | "signal">,
  requestedHour?: number): Promise<DailySlipPublicationResult> {
  const [clock] = await options.database.query(tx => tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  const at = +clock!.at, slot = bestSlipPublicationHour(at), start = performance.now();
  if (!bestSlipGenerationOpen(slot.day, at) || requestedHour !== undefined && slot.hourAt !== requestedHour)
    return { day: slot.day, status: "unavailable", unavailableReason: "outside-window" };
  if (!options.verifyPublicOdds()) return { day: slot.day, status: "odds-unavailable" };
  const context = { ...options, runId: (await options.database.query(tx => activeWorkerSettings(tx))) ?
    evidenceFingerprint({ kind: "automatic-slot", day: slot.day, hour: slot.hourAt }) : randomUUID(), deadline: slot.nextAt, day: slot.day,
    now: () => at + Math.floor(performance.now() - start), staged: false };
  return publishVerified(context, await discoverPools(context));
}
