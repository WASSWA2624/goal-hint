import "server-only";
import { randomUUID } from "node:crypto";
import { availabilityFilter, availabilityVersion, bookingQuoteSchema, canonicalAvailabilityKey, outcomeByKey,
  type Availability, type AvailabilityIndex, type BookingQuote, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import type { SlipSelection } from "../../domain/slip-builder.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma, type BookmakerAvailability } from "../generated/prisma/client.ts";
import { activeTargetSql, bookingTargetOptions, currentTarget } from "./bookmaker-targets.ts";
import { bookmakerLogoUrl } from "./manage-bet-codes.ts";
import { discoverBatch, discoveryKey, unknownFinding, type DiscoveryFixture } from "./bookmaker-discovery.ts";
import { ProviderStop, type ProviderCall } from "./automatic-provider.ts";

type Occurrence = { fixtureId: string; kickoffAt: number | null };
export const quoteKey = (fixtureId: string, key: string) => fixtureId + "/" + key;
export const selectionKey = (pick: Pick<SlipSelection, "fixtureId" | "family" | "selection">) =>
  quoteKey(pick.fixtureId, canonicalAvailabilityKey(pick.family, pick.selection));

export function availabilityScope(country: string | null | undefined) {
  return Prisma.sql`(SELECT v.id ${activeTargetSql} AND d.country IN (${country ?? ""},'*') ORDER BY (d.country=${country ?? ""}) DESC LIMIT 1)`;
}

function targetPredicate(country: string | null | undefined, bookmakers: readonly string[]) {
  return bookmakers.length ? Prisma.sql`IN (SELECT v.id FROM BookmakerVerification v
    JOIN Bookmaker b ON b.manageBetCodesKey=v.providerKey AND b.active=TRUE
    WHERE v.active=TRUE AND v.legLimit>0 AND v.country IN (${country ?? ""},'*') AND b.id IN (${Prisma.join([...bookmakers])}))`
    : Prisma.sql`=${availabilityScope(country)}`;
}

export function availabilityJoin(country: string | null | undefined, fixture: Prisma.Sql, market: Prisma.Sql, pick: Prisma.Sql, at: Date,
  bookmakers: readonly string[] = []) {
  return Prisma.sql`LEFT JOIN BookmakerAvailability av ON av.targetId ${targetPredicate(country, bookmakers)}
    AND av.fixtureId=${fixture}.id AND av.kickoff=${fixture}.kickoff AND av.version=${availabilityVersion}
    AND av.marketKey=CONVERT(${market} USING utf8mb4) COLLATE utf8mb4_bin
    AND av.pickKey=CONVERT(${pick} USING utf8mb4) COLLATE utf8mb4_bin AND av.footballDay=DATE(${fixture}.kickoff)
    AND av.checkedAt<=${at} AND av.expiresAt>${at}`;
}
export async function availabilityRevision(tx: Prisma.TransactionClient, country: string | null | undefined,
  from: Date, to: Date, at: Date, bookmakers: readonly string[] = []) {
  const [row] = await tx.$queryRaw<{ targetId: number | null; checkAt: Date | null; entries: bigint }[]>`
    SELECT ${bookmakers.length ? Prisma.sql`MAX(targetId)` : availabilityScope(country)} AS targetId,MAX(checkedAt) AS checkAt,COUNT(*) AS entries
    FROM BookmakerAvailability WHERE targetId ${targetPredicate(country, bookmakers)} AND version=${availabilityVersion}
      AND footballDay BETWEEN ${from} AND ${to} AND checkedAt<=${at} AND expiresAt>${at}`;
  return { targetId: row?.targetId ?? null, checkedAt: row?.checkAt?.getTime() ?? null, entries: Number(row?.entries ?? 0) };
}

export const availabilityCondition = (state: Availability) => state === "unverified"
  ? Prisma.sql`(av.status IS NULL OR av.status='unverified')` : Prisma.sql`av.status=${state}`;

export async function availabilityRows(tx: Prisma.TransactionClient, occurrences: readonly Occurrence[], targetId: number, at: number) {
  const times = new Map(occurrences.map(f => [f.fixtureId, f.kickoffAt]));
  if (!times.size) return [];
  const rows = await tx.bookmakerAvailability.findMany({ where: { targetId, fixtureId: { in: [...times.keys()] },
    version: availabilityVersion, checkedAt: { lte: new Date(at) }, expiresAt: { gt: new Date(at) } } });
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
      AND av.fixtureId IN (${Prisma.join([...times.keys()])}) AND av.version=${availabilityVersion}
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
  if (target) for (const row of await availabilityRows(tx, occurrences, target.id, at)) {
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

export async function confirmAvailability(tx: Prisma.TransactionClient, target: BookingTarget, picks: readonly SlipSelection[], at: number) {
  if (!await currentTarget(tx, target)) return false;
  const rows = await tx.$queryRaw<BookmakerAvailability[]>(Prisma.sql`SELECT * FROM BookmakerAvailability
    WHERE targetId=${target.id} AND fixtureId IN (${Prisma.join(picks.map(pick => pick.fixtureId))})
      AND version=${availabilityVersion} AND expiresAt>${new Date(at)} AND checkedAt<=${new Date(at)} LOCK IN SHARE MODE`);
  const quotes = new Map(rows.map(row => [quoteKey(row.fixtureId, discoveryKey(row)), row]));
  return picks.every(pick => {
    const row = quotes.get(selectionKey(pick));
    return row && +row.kickoff === pick.kickoffAt && row.status === "supported" && row.price === pick.odds
      && pick.bookingQuote && row.eventKey === pick.bookingQuote.eventKey && row.outcomeKey === pick.bookingQuote.outcomeKey
      && +row.checkedAt === pick.bookingQuote.checkedAt && +row.expiresAt === pick.bookingQuote.expiresAt;
  });
}

export async function checkpointDiscovery(database: DatabaseRuntime, day: string, target: BookingTarget, fixtures: readonly DiscoveryFixture[],
  call: ProviderCall, supportsResolve: boolean, now = Date.now, searchOnly = false) {
  const owner = randomUUID(), version = availabilityVersion, footballDay = new Date(day);
  const ids = new Map(fixtures.map(({ fixtureId, kickoffAt }) => [fixtureId, evidenceFingerprint({ day, targetId: target.id, version, fixtureId, kickoffAt })]));
  const batch = await database.transaction(async tx => {
    // INSERT IGNORE on an existing lease can conflict with expiry pruning in
    // another transaction. Serialize admission and release the lock before lookup.
    const leaseLock = "leases";
    await tx.$executeRaw`INSERT IGNORE INTO AutomaticBudget (month) VALUES (${leaseLock})`;
    await tx.$queryRaw`SELECT month FROM AutomaticBudget WHERE month=${leaseLock} FOR UPDATE`;
    await tx.bookmakerDiscoveryLease.deleteMany({ where: { expiresAt: { lte: new Date(now()) } } });
    await tx.bookmakerDiscoveryLease.createMany({ data: [...ids.values()].sort().map(id => ({ id, owner, expiresAt: new Date(now() + 300_000) })),
      skipDuplicates: true });
    const held = new Set((await tx.bookmakerDiscoveryLease.findMany({ where: { id: { in: [...ids.values()] }, owner } })).map(row => row.id));
    const cached = new Set((await availabilityRows(tx, fixtures, target.id, now())).map(row => quoteKey(row.fixtureId, discoveryKey(row))));
    return fixtures.flatMap(fixture => {
      const keys = fixture.keys.filter(key => outcomeByKey.has(key) && !cached.has(quoteKey(fixture.fixtureId, key)));
      return held.has(ids.get(fixture.fixtureId)!) && keys.length ? [{ ...fixture, keys }] : [];
    });
  }, { isolationLevel: "ReadCommitted" });
  try {
    if (!batch.length) return 0;
    const { results: findings, fallbackStop } = await discoverBatch(call, target.providerKey, batch, supportsResolve, searchOnly)
      .catch((error: unknown) => {
        if (!(error instanceof ProviderStop) || !["timeout", "inconclusive"].includes(error.reason)) throw error;
        return { fallbackStop: error, results: new Map(batch.map(fixture => [fixture.fixtureId,
          new Map(fixture.keys.map(key => [key, unknownFinding(error.reason)]))])) };
      });
    const checkedAt = new Date(now());
    await database.transaction(async tx => {
      if (!await currentTarget(tx, target)) return;
      const held = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM BookmakerDiscoveryLease
        WHERE id IN (${Prisma.join(batch.map(f => ids.get(f.fixtureId)!))}) AND owner=${owner} AND expiresAt>${checkedAt} FOR UPDATE`);
      if (held.length !== batch.length) throw new ProviderStop("inconclusive");
      // Only expired unknowns can be replaced. Even a concurrent importer
      // cannot rewrite a terminal positive or negative observation.
      await tx.bookmakerAvailability.deleteMany({ where: { targetId: target.id, footballDay, version,
        fixtureId: { in: batch.map(fixture => fixture.fixtureId) }, status: "unverified", expiresAt: { lte: checkedAt } } });
      const values = batch.flatMap(fixture => [...findings.get(fixture.fixtureId)!].map(([key, value]) => {
        const { marketKey, pickKey } = outcomeByKey.get(key)!;
        const expiresAt = new Date(Math.min(fixture.kickoffAt, value.status === "unverified" ? +checkedAt + 300_000 : Infinity));
        return Prisma.sql`(${footballDay},${target.id},${fixture.fixtureId},${new Date(fixture.kickoffAt)},${version},${marketKey},${pickKey},
          ${value.status},${value.reason},${value.eventKey},${value.outcomeKey},${value.price},${checkedAt},${expiresAt})`;
      }));
      if (values.length) await tx.$executeRaw(Prisma.sql`INSERT IGNORE INTO BookmakerAvailability
        (footballDay,targetId,fixtureId,kickoff,version,marketKey,pickKey,status,reason,eventKey,outcomeKey,price,checkedAt,expiresAt)
        VALUES ${Prisma.join(values)}`);
    });
    if (fallbackStop) throw fallbackStop;
    return batch.length;
  } finally {
    await database.query(tx => tx.bookmakerDiscoveryLease.deleteMany({ where: { owner, id: { in: [...ids.values()] } } }));
  }
}
