import "server-only";
import { countryPricingEnabled } from "../risk/rollout.ts";
import { z } from "zod";
import { targetSchema, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import { isCountry } from "../../domain/payment-markets.ts";
import { writeOwnerAudit } from "../admin/audit.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { bookmakerLogoUrl, manageBetCodesBookmakers, type ManageBetCodesBookmaker } from "./manage-bet-codes.ts";

export const activeTargetSql = Prisma.sql`FROM BookmakerDefault d
  JOIN Bookmaker b ON b.manageBetCodesKey=d.providerKey AND b.active=TRUE
  JOIN BookmakerVerification v ON v.country=d.country AND v.providerKey=d.providerKey AND v.active=TRUE
  WHERE d.enabled=TRUE AND v.legLimit>0`;

export async function bookingTargets(tx: Prisma.TransactionClient, country?: string | null, lock = false) {
  return (await bookingTargetOptions(tx, country, lock)).map(({ target }) => target);
}

export async function bookingTargetOptions(tx: Prisma.TransactionClient, country?: string | null, lock = false) {
  const rows = await tx.$queryRaw<(BookingTarget & { logoKey: string | null; changed: Date })[]>(Prisma.sql`SELECT v.id,d.country,d.providerKey,d.updatedAt changed,b.id bookmakerId,b.logoKey,
    b.name,v.legLimit,v.evidence ${activeTargetSql}
    ${country === undefined ? Prisma.empty : Prisma.sql`AND d.country IN (${country ?? ""},'*')`}
    ORDER BY ${country === undefined ? Prisma.sql`d.country` : Prisma.sql`(d.country=${country ?? ""}) DESC`} ${lock ? Prisma.sql`LOCK IN SHARE MODE` : Prisma.empty}`);
  return rows.flatMap(({ logoKey, changed, ...row }) => {
    if (countryPricingEnabled() && row.country === "*") return [];
    const target = targetSchema.safeParse({ ...row, ...(countryPricingEnabled() && { selectedAt: +changed }), id: Number(row.id), legLimit: Math.min(50, Number(row.legLimit)) });
    return target.success && (isCountry(row.country) || row.country === "*") ? [{
      target: target.data, logoUrl: bookmakerLogoUrl(row.bookmakerId, logoKey, row.providerKey),
    }] : [];
  });
}

/** Additional targets are available only for explicit, authorized admin requests. */
export async function verifiedRegionalTargets(tx: Prisma.TransactionClient, country: string) {
  if (!countryPricingEnabled() || !isCountry(country)) return [];
  const rows = await tx.$queryRaw<(BookingTarget & { verifiedAt: Date })[]>`SELECT v.id,v.country,v.providerKey,b.id bookmakerId,
    b.name,v.legLimit,v.evidence,v.verifiedAt FROM BookmakerVerification v
    JOIN Bookmaker b ON b.manageBetCodesKey=v.providerKey AND b.active=TRUE
    WHERE v.active=TRUE AND v.country=${country} AND v.legLimit>0 LOCK IN SHARE MODE`;
  return rows.flatMap(({ verifiedAt, ...row }) => {
    const target = targetSchema.safeParse({ ...row, selectedAt: +verifiedAt, legLimit: Math.min(50, Number(row.legLimit)) });
    return target.success ? [target.data] : [];
  });
}

export async function currentTarget(tx: Prisma.TransactionClient, target: BookingTarget) {
  return (await bookingTargets(tx, target.country, true)).some(row => row.id === target.id && row.selectedAt === target.selectedAt && row.providerKey === target.providerKey
    && row.bookmakerId === target.bookmakerId && row.country === target.country && row.legLimit === target.legLimit && row.evidence === target.evidence);
}

export function targetSupported(item: ManageBetCodesBookmaker | undefined, region: string) {
  return !!item && item.supportsBook && item.supportsSearch && item.supportsMarkets
    && (item.global || item.countries.includes(region));
}

export async function setBookmakerDefault(database: DatabaseRuntime, actor: string, input: unknown) {
  const { country, enabled, id } = z.object({ country: z.string().refine(isCountry), enabled: z.boolean(), id: z.uuid() }).parse(input);
  const catalog = enabled ? await manageBetCodesBookmakers() : [];
  return database.transaction(async tx => {
    const [book] = await tx.$queryRaw<{ manageBetCodesKey: string | null; active: boolean }[]>`
      SELECT manageBetCodesKey,active FROM Bookmaker WHERE id=${id} FOR UPDATE`;
    const providerKey = book?.manageBetCodesKey;
    if (!providerKey || enabled && (!book.active || !targetSupported(catalog.find(item => item.key === providerKey), country)))
      throw new RangeError("Choose an active bookmaker with search, markets and booking for this country.");
    if (enabled && countryPricingEnabled()) {
      const verified = await tx.bookmakerVerification.findFirst({ where: { country, providerKey, active: true, legLimit: { gt: 0 } } });
      if (!verified) throw new RangeError("Verify regional booking and leg limits before switching.");
    }
    const updatedAt = new Date();
    if (enabled) await tx.$executeRaw`INSERT INTO BookmakerDefault (country,providerKey,enabled,updatedAt)
      VALUES (${country},${providerKey},TRUE,${updatedAt}) ON DUPLICATE KEY UPDATE
      issue=IF(providerKey=${providerKey},issue,NULL),providerKey=${providerKey},enabled=TRUE,updatedAt=${updatedAt}`;
    else await tx.bookmakerDefault.updateMany({ where: { country, providerKey }, data: { enabled, updatedAt } });
    await writeOwnerAudit(tx, { at: updatedAt, actor, action: "bookmaker_saved", targetType: "bookmaker", targetId: id,
      details: { country, providerKey, enabled } });
    return { country, enabled };
  });
}
