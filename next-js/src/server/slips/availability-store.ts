import "server-only";
import { lockBudgetRow } from "./worker-settings.ts";
import { activeMappingVersion, countryPricingEnabled } from "../risk/rollout.ts";
import { randomUUID } from "node:crypto";
import { availabilityFilter, bookingQuoteSchema, canonicalAvailabilityKey, outcomeByKey,
  type Availability, type AvailabilityIndex, type BookingQuote, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import type { SlipSelection } from "../../domain/slip-builder.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma, type BookmakerAvailability } from "../generated/prisma/client.ts";
import { activeTargetSql, bookingTargetOptions, currentTarget } from "./bookmaker-targets.ts";
import { bookmakerLogoUrl } from "./manage-bet-codes.ts";
import { type Finding, discoverBatch, discoveryKey, unknownFinding, type DiscoveryFixture } from "./bookmaker-discovery.ts";
import { ProviderStop, type ProviderCall } from "./automatic-provider.ts";

type Occurrence = { fixtureId: string; kickoffAt: number | null };
export const quoteKey = (fixtureId: string, key: string) => fixtureId + "/" + key;
export const selectionKey = (pick: Pick<SlipSelection, "fixtureId" | "family" | "selection">) =>
  quoteKey(pick.fixtureId, canonicalAvailabilityKey(pick.family, pick.selection));

export function availabilityScope(country: string | null | undefined) {
  if (countryPricingEnabled()) return Prisma.sql`(SELECT v.id ${activeTargetSql} AND d.country=${country ?? ""} LIMIT 1)`;
  return Prisma.sql`(SELECT v.id ${activeTargetSql} AND d.country IN (${country ?? ""},'*') ORDER BY (d.country=${country ?? ""}) DESC LIMIT 1)`;
}

function targetPredicate(country: string | null | undefined, bookmakers: readonly string[]) {
  return bookmakers.length ? Prisma.sql`IN (SELECT v.id FROM BookmakerVerification v
    JOIN Bookmaker b ON b.manageBetCodesKey=v.providerKey AND b.active=TRUE
    WHERE v.active=TRUE AND v.legLimit>0 AND v.country IN (${country ?? ""},'*') AND b.id IN (${Prisma.join([...bookmakers])}))`
    : Prisma.sql`=${availabilityScope(country)}`;
}

/** A supported outcome must have at least one live availability row for this occurrence.
 * The exact market and selection are still checked by availabilityJoin. */
export function supportedAvailabilityExists(country: string | null | undefined, fixture: Prisma.Sql, at: Date,
  bookmakers: readonly string[] = []) {
  return Prisma.sql`EXISTS (SELECT 1 FROM BookmakerAvailability eligible
    WHERE eligible.targetId ${targetPredicate(country, bookmakers)} AND eligible.fixtureId=${fixture}.id
      AND eligible.kickoff=${fixture}.kickoff AND eligible.version=${activeMappingVersion()}
      AND eligible.footballDay=DATE(${fixture}.kickoff) AND eligible.status='supported'
      AND eligible.checkedAt<=${at} AND eligible.expiresAt>${at})`;
}

export function availabilityJoin(country: string | null | undefined, fixture: Prisma.Sql, market: Prisma.Sql, pick: Prisma.Sql, at: Date,
  bookmakers: readonly string[] = []) {
  return Prisma.sql`LEFT JOIN BookmakerAvailability av ON av.targetId ${targetPredicate(country, bookmakers)}
    AND av.fixtureId=${fixture}.id AND av.kickoff=${fixture}.kickoff AND av.version=${activeMappingVersion()}
    AND av.marketKey=CONVERT(${market} USING utf8mb4) COLLATE utf8mb4_bin
    AND av.pickKey=CONVERT(${pick} USING utf8mb4) COLLATE utf8mb4_bin AND av.footballDay=DATE(${fixture}.kickoff)
    AND av.checkedAt<=${at} AND av.expiresAt>${at}
    ${countryPricingEnabled() && !bookmakers.length ? Prisma.sql`AND av.checkedAt >=
      (SELECT d.updatedAt ${activeTargetSql} AND d.country=${country ?? ""} LIMIT 1)
      AND (av.status<>'supported' OR (av.eventKey<>'' AND av.outcomeKey<>'' AND av.price IS NOT NULL))` : Prisma.empty}`;
}
export async function availabilityRevision(tx: Prisma.TransactionClient, country: string | null | undefined,
  from: Date, to: Date, at: Date, bookmakers: readonly string[] = []) {
  const [row] = await tx.$queryRaw<{ targetId: number | null; checkAt: Date | null; entries: bigint }[]>`
    SELECT ${bookmakers.length ? Prisma.sql`MAX(targetId)` : availabilityScope(country)} AS targetId,MAX(checkedAt) AS checkAt,COUNT(*) AS entries
    FROM BookmakerAvailability WHERE targetId ${targetPredicate(country, bookmakers)} AND version=${activeMappingVersion()}
      AND footballDay BETWEEN ${from} AND ${to} AND checkedAt<=${at} AND expiresAt>${at}`;
  return { targetId: row?.targetId ?? null, checkedAt: row?.checkAt?.getTime() ?? null, entries: Number(row?.entries ?? 0) };
}

export const availabilityCondition = (state: Availability) => state === "unverified"
  ? Prisma.sql`(av.status IS NULL OR av.status='unverified')` : Prisma.sql`av.status=${state}`;

export async function availabilityRows(tx: Prisma.TransactionClient, occurrences: readonly Occurrence[], targetId: number, at: number, selectedAt?: number) {
  const times = new Map(occurrences.map(f => [f.fixtureId, f.kickoffAt]));
  if (!times.size) return [];
  const rows = await tx.bookmakerAvailability.findMany({ where: { targetId, fixtureId: { in: [...times.keys()] },
    version: activeMappingVersion(), checkedAt: { ...(selectedAt !== undefined && { gte: new Date(selectedAt) }), lte: new Date(at) }, expiresAt: { gt: new Date(at) } } });
  return rows.filter(row => +row.kickoff === times.get(row.fixtureId) && row.footballDay.toISOString().slice(0, 10) === row.kickoff.toISOString().slice(0, 10));
}

/** The same any-of scope as the feed. A different bookmaker cannot stand in for a selected one. */
export async function selectedAvailability(tx: Prisma.TransactionClient, occurrences: readonly Occurrence[], country: string,
  bookmakers: readonly string[], at: number) {
  const byFixture = new Map<string, AvailabilityIndex>();
  if (!occurrences.length || !bookmakers.length) return byFixture;
  const times = new Map(occurrences.map(f => [f.fixtureId, f.kickoffAt]));
  const rows = await tx.$queryRaw<(Pick<BookmakerAvailability, "fixtureId" | "kickoff" | "marketKey" | "pickKey" | "price" | "checkedAt">
    & { bookmaker: string; bookmakerId: string; logoKey: string | null; providerKey: string })[]>(Prisma.sql`
    SELECT av.fixtureId,av.kickoff,av.marketKey,av.pickKey,av.price,av.checkedAt,b.name bookmaker,b.id bookmakerId,b.logoKey,v.providerKey
    FROM BookmakerAvailability av JOIN BookmakerVerification v ON v.id=av.targetId
    JOIN Bookmaker b ON b.manageBetCodesKey=v.providerKey AND b.active=TRUE
    WHERE av.targetId ${targetPredicate(country, bookmakers)} AND av.status='supported'
      AND av.fixtureId IN (${Prisma.join([...times.keys()])}) AND av.version=${activeMappingVersion()}
      AND av.footballDay=DATE(av.kickoff) AND av.checkedAt<=${new Date(at)} AND av.expiresAt>${new Date(at)}
    ORDER BY av.checkedAt DESC,av.targetId,b.id`);
  for (const row of rows) {
    if (+row.kickoff !== times.get(row.fixtureId)) continue;
    const index = byFixture.get(row.fixtureId) ?? {};
    const logoUrl = bookmakerLogoUrl(row.bookmakerId, row.logoKey, row.providerKey);
    index[discoveryKey(row)] ??= { bookmaker: row.bookmaker, ...(logoUrl && { logoUrl }), status: "supported", price: row.price, checkedAt: +row.checkedAt };
    byFixture.set(row.fixtureId, index);
  }
  return byFixture;
}

export async function readAvailability(tx: Prisma.TransactionClient, occurrences: readonly Occurrence[], country: string | null | undefined, at: number) {
  const [option] = await bookingTargetOptions(tx, country ?? null);
  const target = option?.target;
  const byFixture = new Map<string, AvailabilityIndex>();
  if (target) for (const row of await availabilityRows(tx, occurrences, target.id, at, target.selectedAt)) {
    if (countryPricingEnabled() && row.status === "supported" && !exactBookingQuote(row)) continue;
    const index = byFixture.get(row.fixtureId) ?? {};
    index[discoveryKey(row)] = { bookmaker: target.name, ...(row.status === "supported" && option?.logoUrl && { logoUrl: option.logoUrl }), status: availabilityFilter.parse(row.status),
      price: row.price, checkedAt: +row.checkedAt };
    byFixture.set(row.fixtureId, index);
  }
  return { target, byFixture };
}

export function exactBookingQuote(row: BookmakerAvailability): BookingQuote | undefined {
  if (row.status !== "supported") return;
  const result = bookingQuoteSchema.safeParse({ checkedAt: +row.checkedAt, expiresAt: +row.expiresAt,
    eventKey: row.eventKey, outcomeKey: row.outcomeKey, price: row.price, targetId: row.targetId, version: row.version });
  return result.data;
}

/** A definite price or eligibility rejection only invalidates the exact working evidence sent.
 * A concurrently refreshed offer and the append-only observation history must survive. */
export async function invalidateRejectedOffers(tx: Prisma.TransactionClient, targetId: number,
  submitted: readonly { fixtureId: string; kickoffAt: number; bookingQuote?: Pick<BookingQuote, "eventKey" | "outcomeKey" | "price"> }[],
  through: number) {
  const legs = submitted.flatMap(({ fixtureId, kickoffAt, bookingQuote: q }) => q ? [Prisma.sql`
    (${fixtureId},${new Date(kickoffAt)},${q.eventKey},${q.outcomeKey},${q.price})`] : []);
  if (!legs.length) return;
  await tx.$executeRaw(Prisma.sql`UPDATE BookmakerAvailability SET expiresAt=UTC_TIMESTAMP(3)
    WHERE targetId=${targetId} AND version=3 AND status='supported' AND checkedAt<=${new Date(through)}
      AND expiresAt>UTC_TIMESTAMP(3) AND checkedAt<=UTC_TIMESTAMP(3)
      AND (fixtureId,kickoff,eventKey,outcomeKey,price) IN (${Prisma.join(legs)})`);
}

export async function confirmAvailability(tx: Prisma.TransactionClient, target: BookingTarget, picks: readonly SlipSelection[], at: number) {
  if (!await currentTarget(tx, target)) return false;
  const rows = await tx.$queryRaw<BookmakerAvailability[]>(Prisma.sql`SELECT * FROM BookmakerAvailability
    WHERE targetId=${target.id} AND fixtureId IN (${Prisma.join(picks.map(pick => pick.fixtureId))})
      AND version=${activeMappingVersion()} AND expiresAt>${new Date(at)} AND checkedAt<=${new Date(at)} LOCK IN SHARE MODE`);
  const quotes = new Map(rows.map(row => [quoteKey(row.fixtureId, discoveryKey(row)), row]));
  return picks.every(pick => {
    const row = quotes.get(selectionKey(pick));
    return row && +row.checkedAt >= (target.selectedAt ?? 0) && +row.kickoff === pick.kickoffAt && row.status === "supported" && row.price === pick.odds
      && pick.bookingQuote && row.eventKey === pick.bookingQuote.eventKey && row.outcomeKey === pick.bookingQuote.outcomeKey
      && +row.checkedAt === pick.bookingQuote.checkedAt && +row.expiresAt === pick.bookingQuote.expiresAt;
  });
}

export async function checkpointDiscovery(database: DatabaseRuntime, day: string, target: BookingTarget, fixtures: readonly DiscoveryFixture[],
  call: ProviderCall, supportsResolve: boolean, now = Date.now, searchOnly = false,
  options: { runId?: string; refresh?: boolean; observations?: Map<string, Map<string, Finding>>; observedAt?: number } = {}) {
  let phase = "lease";
  try {
    return await discoverAndStore(database, day, target, fixtures, call, supportsResolve, now, searchOnly, options, next => { phase = next; });
  } catch (error) {
    console.warn(JSON.stringify({ event: "bookmaker-discovery-failed", phase, day, country: target.country,
      fixtures: fixtures.length, reason: error instanceof ProviderStop ? error.reason : "operation-failed" }));
    throw error;
  }
}

async function discoverAndStore(database: DatabaseRuntime, day: string, target: BookingTarget, fixtures: readonly DiscoveryFixture[],
  call: ProviderCall, supportsResolve: boolean, now = Date.now, searchOnly = false,
  options: { runId?: string; refresh?: boolean; observations?: Map<string, Map<string, Finding>>; observedAt?: number } = {}, progress: (phase: string) => void = () => {}) {
  const owner = randomUUID(), version = activeMappingVersion(), footballDay = new Date(day);
  const ids = new Map(fixtures.map(({ fixtureId, kickoffAt }) => [fixtureId, evidenceFingerprint({ day, targetId: target.id, version, fixtureId, kickoffAt })]));
  const batch = await database.transaction(async tx => {
    // INSERT IGNORE on an existing lease can conflict with expiry pruning in
    // another transaction. Serialize admission and release the lock before lookup.
    await lockBudgetRow(tx, "leases");
    await tx.bookmakerDiscoveryLease.deleteMany({ where: { expiresAt: { lte: new Date(now()) } } });
    await tx.bookmakerDiscoveryLease.createMany({ data: [...ids.values()].sort().map(id => ({ id, owner, expiresAt: new Date(now() + 300_000) })),
      skipDuplicates: true });
    const held = new Set((await tx.bookmakerDiscoveryLease.findMany({ where: { id: { in: [...ids.values()] }, owner } })).map(row => row.id));
    const cached = new Set((await availabilityRows(tx, fixtures, target.id, now(), target.selectedAt)).map(row => quoteKey(row.fixtureId, discoveryKey(row))));
    return fixtures.flatMap(fixture => {
      if (!held.has(ids.get(fixture.fixtureId)!)) return [];
      const mapped = fixture.keys.filter(key => outcomeByKey.has(key));
      const missing = mapped.filter(key => !cached.has(quoteKey(fixture.fixtureId, key)));
      // A single event response can also reveal a withdrawal on a cached line.
      if (!missing.length && !(version === 3 && options.refresh)) return [];
      const keys = version === 3 ? mapped : missing;
      return keys.length ? [{ ...fixture, keys }] : [];
    });
  }, { isolationLevel: "ReadCommitted" });
  try {
    if (!batch.length) return 0;
    progress("search");
    const { results: findings, fallbackStop } = options.observations
      ? { results: options.observations, fallbackStop: undefined }
      : await discoverBatch(call, target.providerKey, batch, supportsResolve, searchOnly)
      .catch((error: unknown) => {
        if (!(error instanceof ProviderStop) || !["timeout", "inconclusive"].includes(error.reason)) throw error;
        return { fallbackStop: error, results: new Map(batch.map(fixture => [fixture.fixtureId,
          new Map(fixture.keys.map(key => [key, unknownFinding(error.reason)]))])) };
      });
    progress("store");
    const checkedAt = new Date(options.observedAt ?? now());
    await database.transaction(async tx => {
      if (!await currentTarget(tx, target)) return;
      const held = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM BookmakerDiscoveryLease
        WHERE id IN (${Prisma.join(batch.map(f => ids.get(f.fixtureId)!))}) AND owner=${owner} AND expiresAt>UTC_TIMESTAMP(3) FOR UPDATE`);
      if (held.length !== batch.length) throw new ProviderStop("inconclusive");
      if (version === 3) {
        const observations = batch.map(fixture => Prisma.sql`(${target.id},${target.country},${target.providerKey},${version},
          ${fixture.fixtureId},${new Date(fixture.kickoffAt)},${checkedAt},${options.runId ?? owner},
          ${JSON.stringify(Object.fromEntries(findings.get(fixture.fixtureId)!))})`);
        await tx.$executeRaw(Prisma.sql`INSERT INTO BookmakerObservation
          (targetId,country,providerKey,version,fixtureId,kickoff,checkedAt,runId,outcomes) VALUES ${Prisma.join(observations)}`);
        if (target.selectedAt !== undefined) await tx.bookmakerAvailability.deleteMany({ where: {
          targetId: target.id, footballDay, version, checkedAt: { lt: new Date(target.selectedAt) },
          fixtureId: { in: batch.map(f => f.fixtureId) } } });
      }
      // Partial reads never erase valid observations. Legacy observations stay frozen.
      await tx.bookmakerAvailability.deleteMany({ where: { targetId: target.id, footballDay, version,
        fixtureId: { in: batch.map(fixture => fixture.fixtureId) }, expiresAt: { lte: checkedAt } } });
      // Replace only definitive observations under the occurrence lease. Both
      // operations commit together and require no UPDATE rights on identity columns.
      const existing = version === 3 ? await availabilityRows(tx, batch, target.id, +checkedAt, target.selectedAt) : [];
      const previous = new Map(existing.map(row => [quoteKey(row.fixtureId, discoveryKey(row)), row]));
      const replace: Prisma.Sql[] = [];
      const values = batch.flatMap(fixture => [...findings.get(fixture.fixtureId)!].map(([key, value]) => {
        const { marketKey, pickKey } = outcomeByKey.get(key)!;
        const old = previous.get(quoteKey(fixture.fixtureId, key));
        // A gap query for another line must never advance this quote's clock.
        if (old && (value.status === "unverified" || old.status === value.status && old.price === value.price &&
          old.eventKey === value.eventKey && old.outcomeKey === value.outcomeKey)) return null;
        if (version === 3 && value.status !== "unverified")
          replace.push(Prisma.sql`(${fixture.fixtureId},${new Date(fixture.kickoffAt)},${marketKey},${pickKey})`);
        const expiresAt = new Date(Math.min(fixture.kickoffAt, value.status === "unverified" ? +checkedAt + 300_000 :
          version === 3 && value.status === "unsupported" ? +checkedAt + 3_600_000 : Infinity));
        return Prisma.sql`(${footballDay},${target.id},${fixture.fixtureId},${new Date(fixture.kickoffAt)},${version},${marketKey},${pickKey},
          ${value.status},${value.reason},${value.eventKey},${value.outcomeKey},${value.price},${checkedAt},${expiresAt})`;
      })).filter(value => value !== null);
      if (replace.length) await tx.$executeRaw(Prisma.sql`DELETE FROM BookmakerAvailability
        WHERE targetId=${target.id} AND version=${version} AND footballDay=${footballDay} AND checkedAt<=${checkedAt}
          AND (fixtureId,kickoff,marketKey,pickKey) IN (${Prisma.join(replace)})`);
      if (values.length) await tx.$executeRaw(Prisma.sql`INSERT IGNORE INTO BookmakerAvailability
        (footballDay,targetId,fixtureId,kickoff,version,marketKey,pickKey,status,reason,eventKey,outcomeKey,price,checkedAt,expiresAt)
        VALUES ${Prisma.join(values)}`);
    });
    if (fallbackStop) { progress("search"); throw fallbackStop; }
    return batch.length;
  } finally {
    await database.query(tx => tx.bookmakerDiscoveryLease.deleteMany({ where: { owner, id: { in: [...ids.values()] } } }));
  }
}
