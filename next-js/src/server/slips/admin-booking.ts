import "server-only";

import { z } from "zod";
import type { BookingCodeGenerationRequest, ManageBetCodesBooking } from "../../domain/booking-code-generation.ts";
import { canonicalAvailabilityKey, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import { goalHintBusinessDay } from "../../domain/best-slip-publication-hour.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { totalText } from "../../domain/slip-builder.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { canCopySlipForAiEditor } from "../members/member-admin.ts";
import type { MemberIdentity } from "../members/member-sessions.ts";
import { memberCountry } from "../members/payment-markets.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { automaticProvider, ProviderStop } from "./automatic-provider.ts";
import { proveContents, reconcile, type BookingRequest } from "./automatic-booking.ts";
import { availabilityRows, exactBookingQuote, invalidateRejectedOffers, quoteKey } from "./availability-store.ts";
import { discoverBatch, discoveryKey, type Finding } from "./bookmaker-discovery.ts";
import { targetSupported, verifiedRegionalTargets } from "./bookmaker-targets.ts";
import { manageBetCodesBookmakers, providerMarket, type ManageBetCodesBookmaker, type ManageBetCodesPick } from "./manage-bet-codes.ts";

type Original = Omit<ManageBetCodesPick, "oddsDecimal"> & { oddsDecimal: string | null };
const proposalSchema = z.strictObject({
  bookmaker: z.string(), strict: z.literal(true), accept_odds_change: z.literal(false),
  picks: z.array(z.strictObject({ event_id: z.string(), key: z.string(), odds: z.string() })).min(1).max(50),
});
const refuse = (): never => { throw new ProviderStop("disabled"); };

export async function adminBookingTargets(database: DatabaseRuntime, country: string | null | undefined, catalog: ManageBetCodesBookmaker[]) {
  const budget = getRuntimePolicy().choices.bookingBudget;
  if (!country || !publicOddsEnabled() || !budget.daily || !budget.monthly || process.env.GOAL_HINT_ADMIN_BOOKING !== "true") return [];
  const targets = await database.query(tx => verifiedRegionalTargets(tx, country));
  return targets.filter(t => targetSupported(catalog.find(b => b.key === t.providerKey), country));
}

export function strictAdminIntent(target: BookingTarget, originals: readonly Original[], quotes: ReadonlyMap<string,
  Pick<Finding, "eventKey" | "outcomeKey" | "price" | "status">>) {
  if (!originals.length || originals.length > Math.min(target.legLimit, 50) ||
    new Set(originals.map(p => p.fixtureId)).size !== originals.length) return refuse();
  let product = 1n;
  const selections = originals.map(p => {
    const key = canonicalAvailabilityKey(p.marketFamily, p.outcome);
    const quote = quotes.get(quoteKey(p.fixtureId, key));
    const price = quote?.price && parseDecimalOdds(quote.price);
    if (!price || quote?.status !== "supported" || !quote.eventKey || !quote.outcomeKey ||
      !providerMarket(p.marketFamily, p.outcome) || !Number.isFinite(Date.parse(p.kickoffAt))) return refuse();
    product *= price.scaled;
    return { fixtureId: p.fixtureId, kickoffAt: Date.parse(p.kickoffAt), family: p.marketFamily, selection: p.outcome,
      homeTeam: { name: p.homeTeam }, awayTeam: { name: p.awayTeam }, competition: { name: p.competition },
      bookingQuote: { eventKey: quote.eventKey, outcomeKey: quote.outcomeKey, price: price.text } };
  });
  const picks = selections.map(({ bookingQuote: q }) => ({ event_id: q.eventKey, key: q.outcomeKey, odds: q.price }))
    .sort((a, b) => a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0);
  if (new Set(picks.map(p => p.event_id)).size !== picks.length) return refuse();
  const body = { bookmaker: target.providerKey, picks, strict: true, accept_odds_change: false };
  return { body, slip: { selections, totalOdds: totalText(product, 10_000n ** BigInt(picks.length)) } };
}

/** The browser request UUID cannot make an unresolved mint safe to repeat. */
export async function generateAdminBooking(database: DatabaseRuntime, member: MemberIdentity, input: BookingCodeGenerationRequest,
  readPicks: () => Promise<Original[]>, verifySession: () => Promise<boolean>): Promise<ManageBetCodesBooking & { chargeUgx: 0 }> {
  if (!canCopySlipForAiEditor(member) || !await verifySession() || process.env.GOAL_HINT_ADMIN_BOOKING !== "true") return refuse();
  const originals = await readPicks();
  const country = memberCountry(member.phone);
  const targets = await adminBookingTargets(database, country, await manageBetCodesBookmakers());
  const target = targets.find(t => t.providerKey === input.bookmakerKey);
  if (!target || !originals.length || originals.length > target.legLimit) return refuse();
  const occurrences = originals.map(p => ({ fixtureId: p.fixtureId, kickoffAt: Date.parse(p.kickoffAt) }));
  const identity = originals.map(p => [p.fixtureId, p.kickoffAt, p.marketFamily, p.outcome]);
  const id = evidenceFingerprint({ actor: member.accountId, target: target.id, source: input.privateSlipId ?? input.goalHintSlipId ??
    input.draftId ?? input.slipCode ?? "builder", identity });
  const cachedProofs = new Map<string, string>();
  async function authorize() {
    if (!await verifySession() || !publicOddsEnabled() || process.env.GOAL_HINT_ADMIN_BOOKING !== "true" ||
      evidenceFingerprint(await readPicks()) !== evidenceFingerprint(originals)) return false;
    return database.query(async tx => {
      if (!(await verifiedRegionalTargets(tx, country!)).some(t => evidenceFingerprint(t) === evidenceFingerprint(target))) return false;
      const count = await tx.footballFixture.count({ where: { status: "scheduled", provider: "api-football", externalId: { not: null },
        AND: [{ OR: occurrences.map(o => ({ id: o.fixtureId, kickoff: new Date(o.kickoffAt) })) },
          { OR: [{ lifecycleState: null }, { lifecycleState: { is: { actualStartedAt: null, issue: null } } }] }] } });
      const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
      if (clock && cachedProofs.size) {
        const rows = await availabilityRows(tx, occurrences, target!.id, +clock.at, target!.selectedAt);
        const exact = new Map(rows.map(row => [quoteKey(row.fixtureId, discoveryKey(row)), exactBookingQuote(row)]));
        for (const [key, seal] of cachedProofs) {
          const fresh = exact.get(key);
          if (!fresh || evidenceFingerprint(fresh) !== seal) return false;
        }
      }
      return count === occurrences.length && !!clock && occurrences.every(o => o.kickoffAt > +clock.at);
    });
  }
  if (!await authorize()) return refuse();
  const now = Date.now(), deadline = Math.min(now + 90_000, ...occurrences.map(o => o.kickoffAt));
  const call = automaticProvider(database, goalHintBusinessDay(now), id, deadline, { admin: true }).forTarget(target);
  // Recover against the original target keys and prices even if the live catalogue has changed.
  const existing = await database.query(tx => tx.adminBookingIntent.findUnique({ where: { id } }));
  if (input.verifyIntent && (input.verifyIntent !== id || existing?.state !== "verified")) return refuse();
  if (existing && existing.state !== "reserved") {
    const body = proposalSchema.parse(existing.proposal);
    if (existing.seal !== evidenceFingerprint({ target, body, identity }) || existing.targetId !== target.id) return refuse();
    const { slip } = strictAdminIntent(target, originals, new Map(originals.map((p, index) => {
      const pick = body.picks[index]!;
      return [quoteKey(p.fixtureId, canonicalAvailabilityKey(p.marketFamily, p.outcome)),
        { eventKey: pick.event_id, outcomeKey: pick.key, price: pick.odds, status: "supported" as const }];
    })));
    if (slip.totalOdds !== existing.totalOdds) return refuse();
    let code = existing.code;
    if (existing.state === "pending") {
      const request = { body: { ...body, picks: [...body.picks].sort((a, b) => a.event_id < b.event_id ? -1 : Number(a.event_id > b.event_id)) }, id };
      try { code = await reconcile(call, request, slip); }
      catch (error) {
        if (error instanceof ProviderStop && error.reason === "book_failed") await database.query(tx =>
          tx.adminBookingIntent.updateMany({ where: { id, state: "pending" }, data: { state: "failed" } }));
        throw error;
      }
      if (!code) return refuse();
      await database.query(tx => tx.adminBookingIntent.updateMany({ where: { id, state: "pending" },
        data: { state: "verified", code, verifiedAt: new Date() } }));
    } else if (existing.state !== "verified") return refuse();
    if (!code || !await authorize()) return refuse();
    return { intentId: id, code, verified: true, totalOdds: slip.totalOdds, exclusions: [], chargeUgx: 0 };
  }
  const cached = await database.query(tx => availabilityRows(tx, occurrences, target.id, now, target.selectedAt));
  const quotes = new Map<string, Finding>();
  for (const row of cached) {
    const quote = exactBookingQuote(row);
    const key = quoteKey(row.fixtureId, discoveryKey(row));
    if (quote && originals.some(p => key === quoteKey(p.fixtureId, canonicalAvailabilityKey(p.marketFamily, p.outcome)))) {
      cachedProofs.set(key, evidenceFingerprint(quote));
      quotes.set(key, { ...quote, status: "supported", reason: "exact" });
    }
  }
  const gaps = originals.flatMap(p => {
    const key = canonicalAvailabilityKey(p.marketFamily, p.outcome);
    return quotes.has(quoteKey(p.fixtureId, key)) ? [] : [{ fixtureId: p.fixtureId, home: p.homeTeam, away: p.awayTeam,
      league: p.competition, kickoffAt: Date.parse(p.kickoffAt), keys: [key], priority: new Set([key]) }];
  });
  for (let start = 0; start < gaps.length; start += 20) {
    if (!await authorize()) return refuse();
    const { results } = await discoverBatch(call, target.providerKey, gaps.slice(start, start + 20));
    for (const [fixture, findings] of results) for (const [key, finding] of findings) quotes.set(quoteKey(fixture, key), finding);
  }
  const { body, slip } = strictAdminIntent(target, originals, quotes);
  // Keep the proposal in source order for immutable leg-to-event binding during recovery.
  const proposal = { ...body, picks: slip.selections.map(({ bookingQuote: q }) =>
    ({ event_id: q.eventKey, key: q.outcomeKey, odds: q.price })) };
  const seal = evidenceFingerprint({ target, body: proposal, identity });
  const request: BookingRequest = { id, body };
  const reserved = await database.query(tx => tx.adminBookingIntent.createMany({ skipDuplicates: true, data: [{
    id, seal, proposal, createdAt: new Date(), totalOdds: slip.totalOdds, targetId: target.id, state: "reserved",
  }] }));
  const prior = await database.query(tx => tx.adminBookingIntent.findUniqueOrThrow({ where: { id } }));
  if (prior.seal !== seal || !await authorize()) return refuse();
  let code = prior.code;
  if (prior.state !== "verified") {
    const claimed = prior.state === "reserved" && await database.query(tx => tx.adminBookingIntent.updateMany({
      where: { id, seal, state: "reserved" }, data: { state: "pending" },
    }));
    if (claimed && claimed.count) {
      let dispatched = false;
      let raw;
      try {
        raw = await call("book", "/book", 0, body, id, async () => {
          dispatched = await authorize();
          return dispatched;
        });
      } catch (error) {
        if (dispatched && error instanceof ProviderStop && ["games_not_bookable", "odds_changed"].includes(error.reason))
          await database.query(tx => invalidateRejectedOffers(tx, target.id, slip.selections, now));
        if (!dispatched || error instanceof ProviderStop && ["book_failed", "games_not_bookable", "odds_changed"].includes(error.reason))
          await database.query(tx => tx.adminBookingIntent.updateMany({ where: { id, state: "pending" },
            data: { state: dispatched ? "failed" : "reserved" } }));
        throw error;
      }
      if (raw && typeof raw === "object" && "operation_id" in raw && typeof raw.operation_id === "string" &&
        /^[a-zA-Z0-9_-]{1,128}$/u.test(raw.operation_id)) {
        await database.query(tx => tx.adminBookingIntent.update({ where: { id }, data: { operationId: String(raw.operation_id) } }));
      }
      code = await proveContents(raw, request, slip, call);
    } else if (!reserved.count && prior.state === "pending") code = await reconcile(call, request, slip);
    else return refuse();
    if (!code) return refuse();
    await database.query(tx => tx.adminBookingIntent.updateMany({ where: { id, seal, state: "pending" },
      data: { state: "verified", code, verifiedAt: new Date() } }));
  }
  if (!code || !await authorize()) return refuse();
  return { intentId: id, code, verified: true, totalOdds: slip.totalOdds, exclusions: [], chargeUgx: 0 };
}
