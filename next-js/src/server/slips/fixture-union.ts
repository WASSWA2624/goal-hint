import "server-only";

import { z } from "zod";
import { bestSlipFixtureWindow } from "../../domain/best-slip-publication-hour.ts";
import { outcomeByKey, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { lockCatalog } from "../football/catalog-mysql-store.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { countryPricingEnabled } from "../risk/rollout.ts";
import type { AutomaticContext } from "./automatic-cohort.ts";
import { automaticProvider, ProviderStop, type ProviderCall } from "./automatic-provider.ts";
import { availabilityRows, checkpointDiscovery, exactBookingQuote } from "./availability-store.ts";
import { fillMarketGaps, matchMarkets, normalizeDiscoveryName } from "./bookmaker-discovery.ts";
import { bookingTargets, currentTarget, targetSupported } from "./bookmaker-targets.ts";
import { joinOccurrences, listUpcoming, type NativeEvent, type UnionIdentity } from "./event-catalogue.ts";
import { manageBetCodesBookmakers } from "./manage-bet-codes.ts";

const approval = z.strictObject({
  country: z.string().regex(/^[A-Z]{2}$/u), providerKey: z.string(), evidence: z.string().regex(/^[a-f0-9]{64}$/u),
  rightsRef: z.string().trim().min(1), expiresAt: z.iso.datetime(), ttlSeconds: z.int().min(60).max(3600),
  seasons: z.array(z.strictObject({ league: z.string().trim().min(1), country: z.string().min(1), seasonId: z.uuid(),
    existingOnly: z.boolean().optional(), aliases: z.array(z.strictObject({ name: z.string().trim().min(1), id: z.uuid() })).optional(),
  })).min(1),
});
type Approval = z.infer<typeof approval>;

export function approvedCatalogue(country: string | null | undefined, now = Date.now()) {
  if (!country || !countryPricingEnabled() || process.env.GOAL_HINT_FIXTURE_UNION !== "true") return;
  try {
    const matches = z.array(approval).parse(JSON.parse(process.env.GOAL_HINT_CATALOGUE_APPROVALS ?? "[]"))
      .filter(a => a.country === country && Date.parse(a.expiresAt) > now);
    if (matches.length === 1) return matches[0];
  } catch { return; }
}

/** Only a server-resolved viewer country may enter this predicate. The SQL alias is f. */
export function regionalFixturePredicate(country: string | null | undefined) {
  const review = approvedCatalogue(country);
  const nativeSeasons = review?.seasons.filter(season => !season.existingOnly);
  if (!review || !nativeSeasons?.length) return Prisma.sql`FALSE`;
  return Prisma.sql`(f.provider='mbc' AND f.externalId IS NULL AND EXISTS (
    SELECT 1 FROM BookmakerFixtureLink link
      JOIN BookmakerVerification v ON v.id=link.targetId AND v.active=TRUE AND v.legLimit>0
      JOIN BookmakerDefault d ON d.providerKey=v.providerKey AND d.country=v.country AND d.enabled=TRUE
      JOIN Bookmaker b ON b.manageBetCodesKey=v.providerKey AND b.active=TRUE
    WHERE link.fixtureId=f.id AND link.kickoff=f.kickoff AND v.country=${review.country}
      AND v.evidence=${review.evidence} AND v.providerKey=${review.providerKey}
      AND link.linkedAt>=d.updatedAt AND link.linkedAt>=v.verifiedAt
      AND f.seasonId IN (${Prisma.join(nativeSeasons.map(s => s.seasonId))})))`;
}

export function catalogueScope(target: BookingTarget) {
  return evidenceFingerprint({ version: 3, target });
}

export function sourceIdentityIsSufficient(provider: string | undefined) {
  return provider === "api-football";
}

const keys = [...outcomeByKey.keys()];
const selectIdentity = { id: true, seasonId: true, homeTeamId: true, awayTeamId: true, kickoff: true, provider: true, status: true } as const;
const eventId = (target: BookingTarget, event: NativeEvent) =>
  ({ targetId: target.id, kickoff: new Date(event.kickoff!), eventKey: event.event_id });

export async function storeCataloguePage(tx: Prisma.TransactionClient, targetId: number, events: readonly NativeEvent[],
  context: { scope: string; receipt: string; observedAt: Date; expiresAt: Date }) {
  if (!events.length) return;
  const { scope, receipt, observedAt, expiresAt } = context;
  const rows = events.map(event => ({ eventKey: event.event_id, kickoff: new Date(event.kickoff!), body: JSON.stringify(event) }));
  const values = rows.map(({ eventKey, kickoff, body }) => Prisma.sql`
    (${targetId},${eventKey},${kickoff},${scope},${receipt},${observedAt},${expiresAt},${body},'unverified')`);
  // MariaDB checks UPDATE privileges on identity columns for a duplicate-key upsert.
  // Keep the identity immutable and update only the working fields in the same transaction.
  await tx.$executeRaw(Prisma.sql`INSERT IGNORE INTO BookmakerEvent
    (targetId,eventKey,kickoff,scope,receipt,observedAt,expiresAt,body,reason) VALUES ${Prisma.join(values)}`);
  const page = JSON.stringify(rows.map(({ eventKey, kickoff, body }) => ({
    eventKey, kickoff: kickoff.toISOString().slice(0, -1).replace("T", " "), body,
  })));
  await tx.$executeRaw(Prisma.sql`UPDATE BookmakerEvent e
    JOIN JSON_TABLE(${page}, '$[*]' COLUMNS (
      eventKey VARCHAR(160) PATH '$.eventKey', kickoff DATETIME(3) PATH '$.kickoff', body LONGTEXT PATH '$.body'
    )) incoming ON CONVERT(incoming.eventKey USING utf8mb4) COLLATE utf8mb4_bin=e.eventKey AND incoming.kickoff=e.kickoff
    SET e.body=incoming.body,e.scope=${scope},e.receipt=${receipt},e.expiresAt=${expiresAt},e.observedAt=${observedAt}
    WHERE e.targetId=${targetId} AND e.observedAt<=${observedAt}
      AND (e.observedAt<${observedAt} OR e.receipt<>${receipt})`);
}

/** Identities are resolved again under the same lock as source ingestion. No network calls under lock. */
export async function linkOccurrence(database: DatabaseRuntime, target: BookingTarget, identity: UnionIdentity,
  event: NativeEvent, receipt: string, observedAt: Date, deadline: number) {
  const scope = catalogueScope(target), native = eventId(target, event);
  return database.transaction(async tx => {
    await lockCatalog(tx);
    const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`;
    const review = clock && approvedCatalogue(target.country, +clock.at);
    if (!clock || +clock.at >= deadline || +clock.at >= +identity.kickoff || observedAt > clock.at ||
      !review || review.evidence !== target.evidence || review.providerKey !== target.providerKey || !await currentTarget(tx, target))
      throw new ProviderStop("disabled");
    const league = normalizeDiscoveryName(event.league ?? "");
    const reviewedLeague = review.seasons.filter(season => normalizeDiscoveryName(season.league) === league);
    const matchingSeasons = reviewedLeague.filter(season => season.seasonId === identity.seasonId);
    if (matchingSeasons.length !== 1) return null;
    const inventory = await tx.bookmakerEvent.findUnique({ where: { targetId_eventKey_kickoff: native } });
    if (!inventory || inventory.scope !== scope || inventory.receipt !== receipt || inventory.expiresAt <= clock.at) return null;
    const rows = await tx.footballFixture.findMany({ where: { kickoff: identity.kickoff,
      OR: [{ homeTeamId: { in: [identity.homeTeamId, identity.awayTeamId] } },
        { awayTeamId: { in: [identity.homeTeamId, identity.awayTeamId] } }] }, select: selectIdentity, take: 2 });
    const previous = rows[0];
    if (rows.length > 1 || previous && (previous.status !== "scheduled" || previous.homeTeamId !== identity.homeTeamId ||
      previous.awayTeamId !== identity.awayTeamId || previous.seasonId !== identity.seasonId)) return null;
    if (previous?.provider !== "api-football" && (reviewedLeague.length !== 1 || matchingSeasons[0]!.existingOnly)) return null;
    const linked = await tx.bookmakerFixtureLink.findFirst({ where: { targetId: target.id, eventKey: native.eventKey } });
    if (linked && (linked.fixtureId !== previous?.id || +linked.kickoff !== +native.kickoff || linked.scope !== scope)) return null;
    const fixture = previous ?? await tx.footballFixture.create({ data: { ...identity, provider: "mbc", externalId: null,
      status: "scheduled", retrievedAt: observedAt, eatDate: new Date(getReportingDate(utcInstantFromEpochMilliseconds(+identity.kickoff))) },
      select: selectIdentity });
    if (!linked) await tx.bookmakerFixtureLink.create({ data: { ...native, scope, receipt, fixtureId: fixture.id, linkedAt: clock.at } });
    await tx.bookmakerEvent.update({ where: { targetId_eventKey_kickoff: native }, data: { reason: "linked" } });
    return fixture;
  }, { isolationLevel: "ReadCommitted" });
}

async function collectTarget(context: AutomaticContext, target: BookingTarget, allowed: Approval, call: ProviderCall) {
  const { database, day, runId, now, deadline } = context;
  const window = bestSlipFixtureWindow(day), scope = catalogueScope(target), startedAt = new Date(now());
  const ttl = allowed.ttlSeconds * 1000;
  const id = evidenceFingerprint({ scope, day, slot: Math.floor(+startedAt / ttl) });
  const claim = await database.query(tx => tx.bookmakerCollection.createMany({ skipDuplicates: true, data: [{
    id, targetId: target.id, footballDay: new Date(day), runId, startedAt, state: "collecting", metrics: {},
  }] }));
  if (!claim.count) return;
  const receipts = new Map<string, string>();
  const clocks = new Map<string, Date>();
  const guard = async () => {
    await context.checkpoint?.();
    if (context.signal?.aborted || now() >= deadline || !context.verifyPublicOdds() || Date.parse(allowed.expiresAt) <= now())
      throw new ProviderStop("deadline");
  };
  const counts = { pages: 0, source: 0, listed: 0, matched: 0, both: 0, nativeOnly: 0, reused: 0, deferred: 0, marketReads: 0, marketUnverified: 0 };
  let state = "partial";
  try {
    await guard();
    // Expire only working bodies. Immutable link and observation receipts are independent.
    await database.query(tx => tx.$executeRaw`UPDATE BookmakerEvent SET body=NULL
      WHERE expiresAt<=UTC_TIMESTAMP(3) AND body IS NOT NULL LIMIT 2000`);
    const listing = await listUpcoming(call, target.providerKey, day, +startedAt, async (events, receipt, offset) => {
      await guard();
      const at = new Date(now()), expiry = new Date(Math.min(+at + ttl, Date.parse(allowed.expiresAt)));
      for (const event of events) { receipts.set(event.event_id, receipt); clocks.set(event.event_id, at); }
      await database.transaction(async tx => {
        if (!await currentTarget(tx, target)) throw new ProviderStop("disabled");
        await storeCataloguePage(tx, target.id, events, { scope, receipt, observedAt: at, expiresAt: expiry });
        await tx.bookmakerCollection.update({ where: { id }, data: { metrics: { offset, receipt, received: events.length } } });
      });
    });
    const seasons = await database.query(tx => tx.footballSeason.findMany({ where: { id: { in: allowed.seasons.map(s => s.seasonId) },
      competition: { providers: { some: { provider: "api-football", externalId: { in: context.competitionIds.map(BigInt) } } } } },
      select: { id: true, competition: { select: { country: true } }, fixtures: { where: { provider: "api-football" },
        select: { homeTeam: { select: { id: true, name: true } }, awayTeam: { select: { id: true, name: true } } } } } }));
    const roster = allowed.seasons.flatMap(config => {
      const season = seasons.find(s => s.id === config.seasonId && s.competition.country === config.country);
      if (!season) return [];
      const teams = season.fixtures.flatMap(r => [r.homeTeam, r.awayTeam]).flatMap(t => t.name ? [{ id: t.id, name: t.name }] : []);
      return [{ seasonId: config.seasonId, league: config.league, teams,
        aliases: config.aliases ?? [], existingOnly: config.existingOnly ?? false }];
    });
    const source = (await database.query(tx => tx.footballFixture.findMany({ where: {
      kickoff: { gte: new Date(window.startInclusive), lt: new Date(window.endExclusive) },
      season: { competition: { providers: { some: { provider: "api-football", externalId: { in: context.competitionIds.map(BigInt) } } } } },
    }, select: selectIdentity }))).flatMap(row => row.kickoff ? [{ ...row, kickoff: row.kickoff }] : []);
    const joined = joinOccurrences(source, listing.events, roster);
    const reasons: Record<string, number> = {};
    for (const reason of joined.pending.values()) reasons[reason] = (reasons[reason] ?? 0) + 1;
    const defer = (reason: string) => {
      counts.deferred++;
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    };
    Object.assign(counts, { reasons });
    counts.source = source.filter(row => row.provider === "api-football").length;
    counts.pages = listing.pages; counts.listed = listing.events.length;
    counts.deferred = joined.pending.size + listing.conflicts + listing.rejected;
    const known = new Map(source.map(s => [s.id, s]));
    const links = await database.query(tx => tx.bookmakerFixtureLink.findMany({ where: { scope,
      kickoff: { gte: new Date(window.startInclusive), lt: new Date(window.endExclusive) } } }));
    const mapped = new Map(links.map(l => [l.eventKey, l.fixtureId]));
    const cached = await database.query(tx => availabilityRows(tx, source.map(s => ({ fixtureId: s.id, kickoffAt: +s.kickoff })),
      target.id, now(), target.selectedAt));
    const supported = new Map(cached.flatMap(row => {
      const quote = exactBookingQuote(row);
      return quote ? [[row.fixtureId, quote.eventKey] as const] : [];
    }));
    const priorQuotes = new Map(cached.map(row => [[row.fixtureId, row.marketKey, row.pickKey].join("/"), row]));
    // A missing event in an incomplete page proves nothing. An explicit withdrawal for an
    // already bound event and kickoff invalidates the working quotes, never source history.
    for (const event of listing.events) {
      const fixtureId = mapped.get(event.event_id);
      if (!fixtureId || event.bookable && !event.live || known.get(fixtureId)?.kickoff.getTime() !== Date.parse(event.kickoff!)) continue;
      await guard();
      const withdrawn = matchMarkets(event, keys);
      await checkpointDiscovery(database, day, target, [{ fixtureId, kickoffAt: Date.parse(event.kickoff!), home: event.home,
        away: event.away, league: event.league!, keys, priority: new Set() }], call, false, now, false, {
        runId, refresh: true, observedAt: +clocks.get(event.event_id)!, observations: new Map([[fixtureId, withdrawn]]),
      });
    }
    const reusable = ({ event, fixtureId }: typeof joined.matches[number]) => fixtureId !== null && supported.get(fixtureId) === event.event_id;
    const matches = joined.matches.sort((a, b) => Number(reusable(b)) - Number(reusable(a)));
    // Preserve every proven source identity before any optional market request can exhaust
    // the provider budget or deadline. The link itself never supplies a price.
    const linkedSource = new Set<string>(), conflicts = new Set<string>();
    for (const { event, identity, fixtureId } of matches) {
      if (!fixtureId || !sourceIdentityIsSufficient(known.get(fixtureId)?.provider)) continue;
      await guard();
      const row = await linkOccurrence(database, target, identity, event, receipts.get(event.event_id)!, clocks.get(event.event_id)!, deadline);
      if (!row) { conflicts.add(event.event_id); defer("link-conflict"); continue; }
      linkedSource.add(event.event_id);
      mapped.set(event.event_id, row.id);
      counts.matched++; counts.both++;
    }
    for (const { event, identity, fixtureId } of matches) {
      if (conflicts.has(event.event_id)) continue;
      await guard();
      const found = matchMarkets(event, keys);
      const changed = fixtureId && [...found].some(([key, value]) => {
        const prior = priorQuotes.get(fixtureId + "/" + key);
        return value.status !== "unverified" && (!prior || prior.status !== value.status ||
          prior.price !== value.price || prior.outcomeKey !== value.outcomeKey || prior.eventKey !== value.eventKey);
      });
      if (fixtureId && !changed && supported.get(fixtureId) === event.event_id) {
        if (mapped.get(event.event_id) !== fixtureId) {
          const row = await linkOccurrence(database, target, identity, event, receipts.get(event.event_id)!, clocks.get(event.event_id)!, deadline);
          if (!row) { defer("link-conflict"); continue; }
        }
        counts.reused++;
        if (!linkedSource.has(event.event_id)) { counts.matched++; counts.nativeOnly++; }
        continue;
      }
      const gaps = keys.filter(key => found.get(key)?.status === "unverified");
      if (gaps.length && (!fixtureId || !supported.has(fixtureId))) {
        counts.marketReads++;
        await fillMarketGaps(call, target.providerKey, event, gaps, found, new Set(), false);
      }
      const supportedRows = [...found.values()].filter(v => v.status === "supported");
      const sourceIdentity = fixtureId !== null && sourceIdentityIsSufficient(known.get(fixtureId)?.provider);
      const requiresSupportedMarket = !sourceIdentity && (!fixtureId || !changed || mapped.get(event.event_id) !== fixtureId);
      if ((!supportedRows.length && requiresSupportedMarket) ||
        new Set(supportedRows.map(v => v.outcomeKey)).size !== supportedRows.length) {
        if (linkedSource.has(event.event_id)) counts.marketUnverified++;
        else defer(supportedRows.length ? "ambiguous-market" : "unverified-market");
        continue;
      }
      if (linkedSource.has(event.event_id) && !supportedRows.length) counts.marketUnverified++;
      await guard();
      const observedAt = clocks.get(event.event_id)!;
      const row = await linkOccurrence(database, target, identity, event, receipts.get(event.event_id)!, observedAt, deadline);
      if (!row) { defer("link-conflict"); continue; }
      const fixture = { fixtureId: row.id, kickoffAt: +identity.kickoff, home: event.home, away: event.away,
        league: event.league!, keys, priority: new Set<string>() };
      await checkpointDiscovery(database, day, target, [fixture], call, false, now, false, {
        runId, refresh: true, observedAt: +observedAt, observations: new Map([[row.id, found]]),
      });
      if (!linkedSource.has(event.event_id)) {
        counts.matched++;
        if (row.provider === "api-football") counts.both++; else counts.nativeOnly++;
      }
    }
    state = listing.complete && !counts.deferred && !counts.marketUnverified ? "complete" : listing.complete ? "partial" : "listing-" + listing.reason;
  } catch (error) {
    state = error instanceof ProviderStop ? error.reason : "failed";
  } finally {
    counts.deferred = Math.max(counts.deferred, counts.listed - counts.matched);
    const metrics = { ...counts, union: counts.source + counts.nativeOnly, elapsedMs: now() - +startedAt };
    await database.query(tx => tx.bookmakerCollection.update({ where: { id }, data: { state, metrics, finishedAt: new Date(now()) } }));
    console.info(JSON.stringify({ event: "fixture-union", id, day, runId, country: target.country, state, ...metrics }));
  }
}

export async function collectFixtureUnion(context: AutomaticContext) {
  if (process.env.GOAL_HINT_FIXTURE_UNION !== "true" || !countryPricingEnabled() || context.storedOnly ||
    !context.competitionIds.length || !context.verifyPublicOdds()) return;
  const targets = await context.database.query(tx => bookingTargets(tx));
  const client = automaticProvider(context.database, context.day, context.runId, context.deadline, { now: context.now, signal: context.signal });
  for (const target of targets) {
    const approved = approvedCatalogue(target.country, context.now());
    if (!approved || approved.providerKey !== target.providerKey || approved.evidence !== target.evidence) continue;
    const book = (await manageBetCodesBookmakers(context.signal)).find(b => b.key === target.providerKey);
    if (!targetSupported(book, target.country)) continue;
    await collectTarget(context, target, approved, client.forTarget(target));
  }
}
