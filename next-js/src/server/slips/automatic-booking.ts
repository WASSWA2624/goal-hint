import "server-only";
import { canUseAdvice } from "./ai-ledger.ts";
import { inWorkerBand, workerBandSchema, type WorkerBand } from "../../domain/worker-settings.ts";
import { allocationAllowed, lockAllocation } from "./worker-settings.ts";
import { activeMappingVersion, workerSettingsEnabled } from "../risk/rollout.ts";
import { readRiskPolicy, scheduledRisk } from "../risk/risk-service.ts";
import { z } from "zod";
import { targetSchema, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import { bookmakerBookingCode } from "../../domain/bookmaker-codes.ts";
import { publicationAuthorized } from "./publication-window.ts";
import { hasAutomaticLead } from "../../domain/best-slip-publication-hour.ts";
import { automaticBestSlipBandLimit, bestSlipBrowseBandForExactTotal, scheduledBestSlipBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { automaticSlipSelectionsEligible, bestSlipExactTotal } from "../../domain/best-slips.ts";
import { addReportingDays, type ReportingDate } from "../../domain/calendar.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import { slipSelectionSnapshotSchema, slipSnapshotSchema } from "../../domain/slip-snapshot.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, evidenceSerialize } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { confirmAvailability, invalidateRejectedOffers, selectionKey } from "./availability-store.ts";
import { ProviderStop, type ProviderCall } from "./automatic-provider.ts";
import { sameEvent, normalizeProviderOutcome } from "./bookmaker-discovery.ts";
import { providerMarket } from "./manage-bet-codes.ts";
import { verifyFeaturedSlipOffers } from "./best-slip-recommendations.ts";
import { bindSlipForecasts } from "./slip-forecast.ts";
import { automaticBandPublishedCount, automaticStorageBands } from "./automatic-band-capacity.ts";

const bandSnapshot = z.strictObject({ revision: z.int().nonnegative(), rule: workerBandSchema });
export const bookingProof = z.strictObject({ rollingSlot: z.int().optional(), settings: bandSnapshot.optional(), target: targetSchema, requestId: z.string().regex(/^[a-f0-9]{64}$/u),
  verifiedAt: z.number().int().positive(), runId: z.string().max(64), staged: z.boolean() });
export type BookingProof = z.infer<typeof bookingProof>;
export type BookingScope = { rollingSlot?: number | undefined; settings?: { revision: number; rule: WorkerBand } | undefined; day: ReportingDate; target: BookingTarget; band: BestSlipOddsBand; runId: string; staged: boolean };
export const claimIdentity = (pick: SlipSelection) => evidenceFingerprint([selectionKey(pick), pick.kickoffAt]);
const oddsValue = z.union([z.string(), z.number()]);
const requestPick = z.object({ available: z.literal(true).optional(), suspended: z.literal(false).optional(),
  bookable: z.literal(true).optional(), event_id: z.string().min(1), key: z.string().min(1), odds: oddsValue });
const resolvedPick = z.object({ status: z.literal("resolved"), bookable: z.literal(true),
  canonical: z.literal(true), confidence: z.literal("exact"),
  event: z.object({ id: z.string().min(1), home: z.string(), away: z.string(), league: z.string().optional(), kickoff: z.string().optional() }),
  market: z.object({ key: z.string(), period: z.literal("full"), sport: z.literal("football"), stat: z.literal("goals"),
    kind: z.string(), subject: z.string(), line: z.union([z.string(), z.number()]).nullish() }),
  outcome: z.object({ canonical: z.string(), odds: oddsValue }),
});
const envelope = z.object({ bookmaker: z.object({ key: z.string() }).optional(), target: z.union([z.string(), z.object({ key: z.string() }).transform(value => value.key)]).optional(),
  code: bookmakerBookingCode, total_odds: oddsValue, selections_count: z.int().nonnegative().optional(),
  has_unknown: z.literal(false).optional(), dropped: z.union([z.literal(0), z.array(z.unknown()).length(0)]).nullish() });
const booked = envelope.extend({ success: z.literal(true), verified: z.literal(true), failures: z.array(z.unknown()).length(0),
  partial: z.literal(false).optional(), original_count: z.number().int().nonnegative().optional(),
  selections_count: z.number().int().nonnegative().optional(), picks: z.array(z.unknown()).optional() });

function matchesBookmaker(result: { bookmaker?: { key: string } | undefined; target?: string | undefined }, key: string) {
  return (result.target ?? result.bookmaker?.key) === key && (!result.bookmaker || result.bookmaker.key === key);
}

type CountedBookingEnvelope = z.infer<typeof envelope> & {
  original_count?: number | null | undefined; selections_count?: number | null | undefined;
};

export function bookingRequest({ day, target, band, settings }: BookingScope, slip: BuiltSlip, historical: boolean | "strict-archive" = false) {
  const { product, denominator } = bestSlipExactTotal(slip.selections);
  if (!historical && !automaticSlipSelectionsEligible(slip) || !slip.selections.length || slip.selections.length > Math.min(50, target.legLimit) ||
    new Set(slip.selections.map(p => p.fixtureId)).size !== slip.selections.length ||
    (settings ? settings.rule.id !== scheduledBestSlipBands.find(b => b.storageId === band)?.id ||
      !inWorkerBand(settings.rule, product, denominator) :
      bestSlipBrowseBandForExactTotal(product, denominator) !== scheduledBestSlipBands.find(b => b.storageId === band)?.id))
    throw new RangeError("Invalid booking scope.");
  const picks = slip.selections.map(({ bookingQuote: quote, odds, bookmaker }) => {
    if (!quote || quote.targetId !== target.id || !historical && quote.version !== activeMappingVersion() || quote.price !== odds ||
      bookmaker?.id !== target.id || bookmaker.name !== target.name) throw new RangeError("Unbound booking quote.");
    return { event_id: quote.eventKey, key: quote.outcomeKey, odds };
  }).sort((a, b) => a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0);
  if (new Set(picks.map(p => p.event_id)).size !== picks.length) throw new RangeError("Duplicate booking event.");
  const body = { bookmaker: target.providerKey, picks, strict: true, accept_odds_change: historical === true && !settings && !slip.selections.every(pick => pick.bookingQuote?.version === 3) };
  return { body, id: evidenceFingerprint({ day, country: target.country, body }) };
}

export type BookingRequest = ReturnType<typeof bookingRequest>;
type ProofSelection = {
  family: string; selection: string; kickoffAt: number; bookingQuote?: { eventKey: string };
  homeTeam: { name?: string | null }; awayTeam: { name?: string | null }; competition: { name?: string | null };
};
export type BookingIntent = { selections: readonly ProofSelection[]; totalOdds: string };
function matchesResolvedMarket(result: z.infer<typeof resolvedPick>, selection: ProofSelection, bookmaker: string) {
  const { event, market, outcome } = result;
  const binding = providerMarket(selection.family, selection.selection);
  if (!binding || !selection.homeTeam.name || !selection.awayTeam.name || !selection.competition.name) return false;
  const line = "line" in binding ? binding.line : undefined;
  // Direct event-ID bookings can omit all descriptive event fields. exactPicks
  // has already bound the ID to a unique, verified discovery occurrence.
  const idOnly = !event.home && !event.away && !event.league && !event.kickoff;
  return (idOnly || sameEvent({ home: selection.homeTeam.name, away: selection.awayTeam.name,
    league: selection.competition.name }, event, bookmaker) && (!event.league || event.league === selection.competition.name))
    && market.key === binding.key && market.kind === binding.key.split(":")[3] && market.subject === binding.key.split(":").at(-1)
    && (line === undefined ? market.line == null || market.line === "" : market.line != null && Number(market.line) === Number(line))
    && !!binding.outcome && normalizeProviderOutcome(outcome.canonical) === normalizeProviderOutcome(binding.outcome);
}

function exactPicks(picks: unknown[], request: BookingRequest, slip: BookingIntent) {
  const expected = new Map(request.body.picks.map(pick => [pick.event_id, pick]));
  const selections = new Map(slip.selections.map(pick => [pick.bookingQuote?.eventKey, pick]));
  if (expected.size !== picks.length) return false;
  for (const item of picks) {
    const native = requestPick.safeParse(item).data, resolved = native ? undefined : resolvedPick.safeParse(item).data;
    const id = native?.event_id ?? resolved?.event.id;
    const match = id && expected.get(id), selection = id && selections.get(id);
    if (!id || !match || !selection) return false;
    if (native ? native.key !== match.key : !resolved || !matchesResolvedMarket(resolved, selection, request.body.bookmaker)) return false;
    if (!request.body.accept_odds_change) {
      const quoted = native?.odds ?? resolved?.outcome.odds;
      if (parseDecimalOdds(String(quoted))?.scaled !== parseDecimalOdds(match.odds)?.scaled) return false;
      if (resolved?.event.kickoff && (!/(?:Z|[+-]\d{2}:?\d{2})$/iu.test(resolved.event.kickoff) ||
        Date.parse(resolved.event.kickoff) !== selection.kickoffAt)) return false;
    }
    expected.delete(id);
  }
  return expected.size === 0;
}

function bookingMatches(result: CountedBookingEnvelope, request: BookingRequest, slip: BookingIntent) {
  if (!request.body.accept_odds_change &&
    parseDecimalOdds(String(result.total_odds))?.scaled !== parseDecimalOdds(slip.totalOdds)?.scaled) return false;
  const total = request.body.picks.length;
  return matchesBookmaker(result, request.body.bookmaker) && parseDecimalOdds(String(result.total_odds)) !== null
    && (result.original_count ?? total) === total && (result.selections_count ?? total) === total;
}

export function verifiedCode(raw: unknown, request: BookingRequest, slip: BookingIntent) {
  const result = booked.safeParse(raw).data;
  return result && bookingMatches(result, request, slip) && result.picks && exactPicks(result.picks, request, slip) ? result.code : null;
}

export async function proveContents(raw: unknown, request: BookingRequest, slip: BookingIntent, call: ProviderCall) {
  const result = booked.safeParse(raw).data;
  if (!result) {
    // A lost or malformed acknowledgement may still represent a paid operation.
    const acknowledgement = z.object({ success: z.boolean(), verified: z.boolean(), failures: z.array(z.unknown()) }).safeParse(raw).data;
    if (!acknowledgement || acknowledgement.success) throw new ProviderStop("inconclusive");
    return null;
  }
  if (!bookingMatches(result, request, slip)) throw new ProviderStop("inconclusive");
  if (result.picks && !exactPicks(result.picks, request, slip)) throw new ProviderStop("inconclusive");
  const code = await verifyReadback(result.code, request, slip, call);
  if (!code) throw new ProviderStop("inconclusive");
  return code;
}

async function verifyReadback(code: string, request: BookingRequest, slip: BookingIntent, call: ProviderCall) {
  const params = new URLSearchParams({ bookmaker: request.body.bookmaker, code });
  const read = envelope.extend({ selections: z.array(requestPick), success: z.literal(true).optional(),
    failures: z.array(z.unknown()).length(0).optional(), verified: z.literal(true).optional(), has_unknown: z.literal(false).optional(),
    partial: z.literal(false).optional(), original_count: z.literal(request.body.picks.length).nullish(),
    dropped: z.union([z.literal(0), z.array(z.unknown()).length(0)]).nullish() })
    .safeParse(await call("readback", "/view?" + params, 0)).data;
  // A changed strict quote requires reconciliation before append.
  return read?.code === code && bookingMatches(read, request, slip)
    && exactPicks(read.selections, request, slip) ? code : null;
}

async function bookingOperation(call: ProviderCall, request: BookingRequest) {
  const response = await call("history", "/operations?action=book&idempotency_key=" + request.id, 0);
  const list = z.array(z.object({ status: z.string(), target: z.object({ key: z.string() }),
    destination_code: bookmakerBookingCode.nullish() })).length(1);
  const page = z.object({ items: list.optional(), operations: list.optional(), total: z.literal(1).optional() }).safeParse(response).data;
  const operations = page?.items ?? page?.operations;
  const op = operations?.[0];
  if (!op || op.target.key !== request.body.bookmaker) throw new ProviderStop("inconclusive");
  if (op.status === "failed") throw new ProviderStop("book_failed");
  if (op.status !== "succeeded" || !op.destination_code) throw new ProviderStop("inconclusive");
  return { code: op.destination_code };
}

export async function reconcile(call: ProviderCall, request: BookingRequest, slip: BookingIntent) {
  const op = await bookingOperation(call, request);
  const receipt = z.object({ code: z.literal(op.code), success: z.literal(true), verified: z.literal(true),
    bookmaker: z.object({ key: z.literal(request.body.bookmaker) }), picks_count: z.literal(request.body.picks.length) });
  let offset = 0;
  for (let page = 0; page < 100; page++) {
    const history = z.object({ items: z.array(z.unknown()).optional(), books: z.array(z.unknown()).optional(),
      next_offset: z.number().int().nullish() }).safeParse(await call("history", "/books?limit=50&offset=" + offset, 0)).data;
    if (history?.items?.some(item => receipt.safeParse(item).success)) return verifyReadback(op.code, request, slip, call);
    const result = history?.books?.find(item => booked.safeParse(item).data?.code === op.code);
    if (result) return proveContents(result, request, slip, call);
    if (!history?.next_offset || history.next_offset <= offset) throw new ProviderStop("inconclusive");
    offset = history.next_offset;
  }
  throw new ProviderStop("inconclusive");
}

/** The fixture locks serialize overlapping scopes and schedule changes.
 * Claims omit price, slot, configuration and mapping version by design. */
async function reserve(database: DatabaseRuntime, scope: BookingScope, slip: BuiltSlip, id: string, deadline: number, recoveredCode?: string, aiRevision?: number) {
  const { day, band, target, runId, staged } = scope;
  return database.transaction(async tx => {
    const ids = slip.selections.map(p => p.fixtureId).sort(), country = target.country;
    // A short allocation mutex also serializes global/country and adjacent-day checks.
    await lockAllocation(tx);
    if (aiRevision !== undefined && !await canUseAdvice(tx, aiRevision, country)) return "stale";
    await tx.$queryRaw(Prisma.sql`SELECT id FROM FootballFixture WHERE id IN (${Prisma.join(ids)}) ORDER BY id LOCK IN SHARE MODE`);
    const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
    if (!clock || !publicationAuthorized(day, +clock.at, scope.rollingSlot) || !hasAutomaticLead(slip.selections, +clock.at) || +clock.at >= deadline) return "closed";
    if (!await allocationAllowed(tx, new Date(day), band, country, runId, id, slip, scope.settings?.revision)) return "full";
    const existing = await tx.automaticBooking.findUnique({ where: { id } });
    const proposal = evidenceSerialize({ scope, slip }), seal = evidenceFingerprint({ id, proposal });
    const recovering = existing?.state === "failed" && recoveredCode && existing.country === country &&
      existing.targetId === target.id && existing.oddsBand === band && !existing.slipId;
    if (recoveredCode && !recovering) return "conflict";
    if (existing && !recovering) {
      if (existing.state === "failed") return "failed";
      if (existing.seal !== seal || existing.proposal !== proposal) return "conflict";
      if (existing.state === "verified" || existing.state === "pending") return existing.state;
      if (existing.state !== "reserved") return "conflict";
    }
    // Count in-flight reservations before publications so a concurrent append
    // cannot make a transition invisible to this capacity check.
    const { policy } = await readRiskPolicy(tx);
    if (!(await scheduledRisk(tx, policy, +clock.at, slip.selections)).evaluate(slip).eligible) return "stale";
    const uses = await tx.automaticPickClaim.groupBy({ by: ["fixtureId"], where: { footballDay: new Date(day),
      fixtureId: { in: ids }, bookingId: { not: id } }, _count: { _all: true } });
    if (uses.some(row => row._count._all >= policy.maximumRepetition)) return "conflict";
    const heldCount = await tx.automaticBooking.count({ where: { footballDay: new Date(day), oddsBand: { in: automaticStorageBands(band) },
      state: { in: ["reserved", "pending", "verified"] }, id: { not: id } } });
    if (!workerSettingsEnabled() && heldCount + await automaticBandPublishedCount(tx, day, band) >= automaticBestSlipBandLimit) return "full";
    if (!await confirmAvailability(tx, target, slip.selections, +clock.at) ||
      !await bindSlipForecasts(tx, slip, +clock.at) ||
      !await verifyFeaturedSlipOffers(tx, slip.selections, +clock.at, undefined, undefined, staged, staged ? runId : undefined)) return "stale";
    if (existing && !recovering) {
      const held = await tx.automaticPickClaim.count({ where: { bookingId: id, footballDay: new Date(day), country, oddsBand: band,
        identity: { in: slip.selections.map(claimIdentity) } } });
      return held === ids.length ? "reserved" : "conflict";
    }
    const footballDay = new Date(day), start = new Date(addReportingDays(day, -1)), end = new Date(addReportingDays(day, 1));
    const claims = slip.selections.map(pick => ({ footballDay, country, oddsBand: band, fixtureId: pick.fixtureId,
      kickoff: new Date(pick.kickoffAt), identity: claimIdentity(pick), bookingId: id }));
    const prior = await tx.automaticPickClaim.findMany({ where: { fixtureId: { in: ids }, oddsBand: { in: automaticStorageBands(band) },
      footballDay: { gte: start, lte: end }, ...(country !== "*" && { country: { in: [country, "*"] } }) } });
    if (prior.some(row => +row.footballDay !== +footballDay || claims.some(c => c.fixtureId === row.fixtureId &&
      (+c.kickoff !== +row.kickoff || c.identity === row.identity)))) return "conflict";
    const legacy = await tx.$queryRaw<{ fixtureId: string; day: Date; leg: unknown; sealed: unknown }[]>(Prisma.sql`
      SELECT l.fixtureId,p.eatDate AS day,JSON_EXTRACT(s.snapshotJson,'$.slip.selections') AS leg,
        s.integrity=SHA2(CAST(s.snapshotJson AS CHAR),256) AS sealed
      FROM PublishedSlipLeg l JOIN PublishedSlip s ON s.id=l.slipId
      JOIN DailySlipPublication p ON p.id=s.publicationId LEFT JOIN AutomaticBooking a ON a.slipId=s.id
      WHERE l.fixtureId IN (${Prisma.join(ids)}) AND p.eatDate BETWEEN ${start} AND ${end} AND a.id IS NULL
      AND (p.oddsBand IN (${Prisma.join(automaticStorageBands(band))}) OR p.oddsBand='legacy')`);
    for (const row of legacy) {
      if (!Number(row.sealed) || +row.day !== +footballDay || !Array.isArray(row.leg)) return "conflict";
      const matches = row.leg.filter(pick => pick?.fixtureId === row.fixtureId);
      const saved = matches.length === 1 && slipSelectionSnapshotSchema.safeParse(matches[0]).data;
      const claim = claims.find(item => item.fixtureId === row.fixtureId);
      if (!saved || !claim || saved.kickoffAt !== +claim.kickoff || claimIdentity(saved as SlipSelection) === claim.identity) return "conflict";
    }
    const [sealedAt] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
    if (!sealedAt || +sealedAt.at >= deadline || !publicationAuthorized(day, +sealedAt.at, scope.rollingSlot) || !hasAutomaticLead(slip.selections, +sealedAt.at)) return "closed";
    if (recovering) {
      await tx.automaticBooking.update({ where: { id }, data: { state: "verified", code: recoveredCode!,
        verifiedAt: sealedAt.at, proposal, seal, runId } });
    } else await tx.automaticBooking.create({ data: { id, country, footballDay, targetId: target.id, oddsBand: band,
      state: "reserved", createdAt: sealedAt.at, proposal, seal, runId } });
    await tx.automaticPickClaim.createMany({ data: claims });
    return recovering ? "verified" : "new";
  }, { isolationLevel: "ReadCommitted", timeout: 30_000 });
}

export async function bookCandidate(database: DatabaseRuntime, scope: BookingScope, slip: BuiltSlip,
  call: ProviderCall, deadline: number, resume = false, aiRevision?: number) {
  const request = bookingRequest(scope, slip), { id } = request;
  let status = await reserve(database, scope, slip, id, deadline, undefined, aiRevision);
  if (status === "failed") {
    // Earlier parsers discarded some successful responses. Never POST a failed
    // identity again. Reclaim it only after history and native readback agree.
    try {
      const recovered = await reconcile(call, request, slip);
      if (recovered) status = await reserve(database, scope, slip, id, deadline, recovered, aiRevision);
    } catch (error) {
      if (!(error instanceof ProviderStop) || !["book_failed", "inconclusive"].includes(error.reason)) throw error;
    }
  }
  if (status === "verified") return { status, id } as const;
  if (status !== "new" && !(resume && (status === "pending" || status === "reserved")))
    return { status, id } as const;
  const changed = await database.query(tx => tx.automaticBooking.updateMany({ where: { id, state: "reserved" }, data: { state: "pending" } }));
  let code: string | null, received = false;
  try {
    if (changed.count) {
      const response = await call("book", "/book", 0, request.body, id, () => database.transaction(async tx => {
        const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
        if (!clock || +clock.at >= deadline || !publicationAuthorized(scope.day, +clock.at, scope.rollingSlot) ||
          !hasAutomaticLead(slip.selections, +clock.at) || !await confirmAvailability(tx, scope.target, slip.selections, +clock.at) ||
          !await bindSlipForecasts(tx, slip, +clock.at) ||
          !await verifyFeaturedSlipOffers(tx, slip.selections, +clock.at, undefined, undefined, scope.staged, scope.staged ? scope.runId : undefined)) return false;
        const [final] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
        return !!final && +final.at < deadline && publicationAuthorized(scope.day, +final.at, scope.rollingSlot) &&
          hasAutomaticLead(slip.selections, +final.at);
      }, { isolationLevel: "ReadCommitted" }));
      received = true;
      code = await proveContents(response, request, slip, call);
    } else code = await reconcile(call, request, slip);
  } catch (error) {
    if (!(error instanceof ProviderStop)) throw error;
    console.warn(JSON.stringify({ event: "automatic-booking", day: scope.day, country: scope.target.country, band: scope.band, reason: error.reason }));
    if (["budget", "configuration", "quota", "rate-limit", "disabled", "deadline"].includes(error.reason)) {
      if (changed.count && !received) await database.query(tx => tx.automaticBooking.updateMany({ where: { id, state: "pending" }, data: { state: "reserved" } }));
      throw error;
    }
    if (!["games_not_bookable", "book_failed", "odds_changed"].includes(error.reason)) return { status: "pending", id } as const;
    if (error.reason !== "book_failed" && slip.selections.every(p => p.bookingQuote?.version === 3)) {
      const through = Math.max(...slip.selections.map(p => p.bookingQuote!.checkedAt));
      await database.query(tx => invalidateRejectedOffers(tx, scope.target.id, slip.selections, through));
    }
    code = null;
  }
  await database.transaction(async tx => {
    const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
    const update = await tx.automaticBooking.updateMany({ where: { id, state: "pending" },
      data: code ? { state: "verified", code, verifiedAt: clock!.at } : { state: "failed" } });
    if (!code && update.count) await tx.automaticPickClaim.deleteMany({ where: { bookingId: id } });
  });
  return { status: code ? "verified" : "failed", id } as const;
}

export const proposalSchema = z.object({ scope: z.object({ rollingSlot: z.int().optional(), settings: bandSnapshot.optional(), target: targetSchema, runId: z.string(), staged: z.boolean(),
  day: z.iso.date(), band: z.enum(scheduledBestSlipBands.map(b => b.storageId)) }), slip: slipSnapshotSchema });

export async function attachBooking(tx: Prisma.TransactionClient, proof: BookingProof, slip: BuiltSlip, slipId: string,
  day: ReportingDate, band: BestSlipOddsBand, at: number) {
  const { target, requestId: id } = proof;
  const request = bookingRequest({ ...proof, day, band }, slip);
  const row = await tx.automaticBooking.findUnique({ where: { id } });
  if (!hasAutomaticLead(slip.selections, at) || !publicationAuthorized(day, at, proof.rollingSlot) || request.id !== id || !row?.code || row.state !== "verified" || row.targetId !== target.id || row.country !== target.country ||
    row.oddsBand !== band || !row.verifiedAt || +row.verifiedAt !== proof.verifiedAt || +row.verifiedAt > at ||
    row.runId !== proof.runId || row.seal !== evidenceFingerprint({ id, proposal: row.proposal }) ||
    row.proposal !== evidenceSerialize({ scope: { ...(proof.rollingSlot !== undefined && { rollingSlot: proof.rollingSlot }), target, day, band, runId: proof.runId, staged: proof.staged, ...(proof.settings && { settings: proof.settings }) }, slip }) ||
    !await confirmAvailability(tx, target, slip.selections, at)) return false;
  const claims = await tx.automaticPickClaim.count({ where: { bookingId: id, country: target.country, oddsBand: band,
    footballDay: new Date(day), identity: { in: slip.selections.map(claimIdentity) } } });
  if (claims !== slip.selections.length) return false;
  const updated = await tx.automaticBooking.updateMany({ where: { id, state: "verified", slipId: null },
    data: { state: "published", slipId, proposal: null, code: null } });
  if (!updated.count) return false;
  await tx.publishedSlipBookmakerCode.create({ data: { bookmakerId: target.bookmakerId, slipId, code: row.code, updatedAt: row.verifiedAt } });
  return true;
}
