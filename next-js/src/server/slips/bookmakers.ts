import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { bookmakerLogoMaxBytes, bookmakerLogoMaxSide, keepsBookmaker, bookmakerNameKey, bookmakerSchema, type BookmakerOption } from "../../domain/bookmaker-codes.ts";
import { writeOwnerAudit } from "../admin/audit.ts";
import { DatabaseBusinessError, type DatabaseRuntime } from "../database/client.ts";
import { appDownloadsRoot } from "../downloads/catalog.ts";
import type { Bookmaker, Prisma } from "../generated/prisma/client.ts";
import { imageInputFormat } from "../images/image-format.ts";
import { resizeBadge } from "../images/provider-badge.ts";
import { bookmakerLogoUrl, manageBetCodesBookmakers, type ManageBetCodesBookmaker } from "./manage-bet-codes.ts";

import { bookingTargets, targetSupported } from "./bookmaker-targets.ts";
import { countries } from "../../domain/payment-markets.ts";

const logoFormat = /^[a-f0-9-]{36}\.webp$/u;
export { bookmakerLogoMaxBytes };
const storedLogoMaxBytes = 128 * 1024;
const pageSize = 25;

export class BookmakerError extends DatabaseBusinessError {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "BookmakerError";
    this.status = status;
  }

  static is(error: unknown): error is BookmakerError {
    return DatabaseBusinessError.is(error) && error.name === "BookmakerError";
  }
}

const logoDirectory = () => path.join(appDownloadsRoot(), "bookmakers");
function logoPath(key: string) {
  if (!logoFormat.test(key)) throw new RangeError("Invalid logo reference.");
  return path.join(logoDirectory(), key);
}

function scopedBookmakerName(name: string, scope: string) {
  const suffix = ` (${scope})`;
  const room = Math.max(1, 100 - [...suffix].length);
  return `${[...name].slice(0, room).join("").trimEnd()}${suffix}`;
}

async function syncManageBetCodesCatalog(database: DatabaseRuntime, catalog: readonly ManageBetCodesBookmaker[]) {
  if (!catalog.length) return;
  const sync = () => database.transaction(async tx => {
    const rows = await tx.bookmaker.findMany({ include: { names: true } });
    const byKey = new Map<string, Bookmaker>(rows.flatMap(row => row.manageBetCodesKey ? [[row.manageBetCodesKey, row] as const] : []));
    const byName = new Map<string, Bookmaker>(rows.flatMap(row => row.names.map(name => [name.nameKey, row] as const)));
    const at = new Date();
    for (const config of catalog) {
      if (byKey.has(config.key)) continue;
      const aliasKeys = [config.name, ...config.aliases].map(bookmakerNameKey);
      const match = aliasKeys.map(key => byName.get(key)).find(row => row && !row.manageBetCodesKey);
      if (match) {
        const linked = await tx.bookmaker.update({ where: { id: match.id }, data: { manageBetCodesKey: config.key, updatedAt: at } });
        byKey.set(config.key, linked);
        for (const candidate of aliasKeys) if (byName.get(candidate)?.id === match.id) byName.set(candidate, linked);
        continue;
      }
      const scope = config.global ? "Global" : config.countries.length ? config.countries.join(", ") : config.key;
      const displayScope = [...scope].slice(0, 28).join("");
      const baseName = config.name;
      const nameCandidates = [baseName, scopedBookmakerName(baseName, displayScope), scopedBookmakerName(baseName, config.key),
        scopedBookmakerName(baseName, `${displayScope} ${config.key}`)];
      for (let suffix = 2; suffix < 100; suffix++) nameCandidates.push(scopedBookmakerName(baseName, `${config.key}-${suffix}`));
      const name = nameCandidates.find(candidate => !byName.has(bookmakerNameKey(candidate)));
      if (!name) throw new BookmakerError("The ManageBetCodes catalog contains duplicate bookmaker identities.", 503);
      const key = bookmakerNameKey(name);
      const row = await tx.bookmaker.create({ data: { id: randomUUID(), name, shortName: null, logoKey: null,
        manageBetCodesKey: config.key, active: true, createdAt: at, updatedAt: at } });
      await tx.bookmakerName.create({ data: { nameKey: key, bookmakerId: row.id } });
      byKey.set(config.key, row);
      byName.set(key, row);
    }
  }, { isolationLevel: "RepeatableRead" });
  try { await sync(); }
  catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
    await sync();
  }
}

export function bookmakerOption(bookmaker: Pick<Bookmaker, "id" | "name" | "shortName" | "logoKey" | "manageBetCodesKey">): BookmakerOption {
  const { id, name, shortName, logoKey, manageBetCodesKey } = bookmaker;
  return { id, name, shortName, logoUrl: bookmakerLogoUrl(id, logoKey, manageBetCodesKey),
    ...(manageBetCodesKey ? { manageBetCodesKey } : {}) };
}

export async function ensureManageBetCodesBookmaker(tx: Prisma.TransactionClient, key: string) {
  const existing = await tx.bookmaker.findUnique({ where: { manageBetCodesKey: key } });
  if (existing) {
    if (!existing.active) throw new BookmakerError("This bookmaker is disabled in bookmaker management.", 409);
    return existing;
  }
  const option = (await manageBetCodesBookmakers()).find(item => item.key === key);
  if (!option) throw new BookmakerError("Choose a bookmaker that supports booking codes.");
  const nameKey = bookmakerNameKey(option.name);
  const nameRecord = await tx.bookmakerName.findUnique({ where: { nameKey } });
  if (nameRecord) {
    const sameName = await tx.bookmaker.findUnique({ where: { id: nameRecord.bookmakerId } });
    if (sameName && !sameName.manageBetCodesKey) {
      const linked = await tx.bookmaker.update({ where: { id: sameName.id }, data: { manageBetCodesKey: key, updatedAt: new Date() } });
      if (!linked.active) throw new BookmakerError("This bookmaker is disabled in bookmaker management.", 409);
      return linked;
    }
  }
  const at = new Date();
  const row = await tx.bookmaker.create({ data: { id: randomUUID(), name: option.name, shortName: null, logoKey: null,
    manageBetCodesKey: key, active: true, createdAt: at, updatedAt: at } });
  await tx.bookmakerName.createMany({ data: [{ nameKey, bookmakerId: row.id }], skipDuplicates: true });
  return row;
}

export async function bookmakerOptions(tx: Prisma.TransactionClient, search: string) {
  const nameKey = bookmakerNameKey(search).slice(0, 100);
  const rows = await tx.bookmaker.findMany({ where: { active: true, ...(nameKey && { names: { some: { nameKey: { contains: nameKey } } } }) },
    orderBy: [{ name: "asc" }, { id: "asc" }], take: pageSize });
  return rows.map(bookmakerOption);
}

export async function readBookmakerLogo(database: DatabaseRuntime, id: string) {
  const row = await database.query(tx => tx.bookmaker.findUnique({ where: { id }, select: { logoKey: true } }));
  if (!row?.logoKey) return null;
  const file = await realpath(logoPath(row.logoKey)).catch(() => null);
  const directory = await realpath(logoDirectory()).catch(() => null);
  if (!file || !directory || path.dirname(file) !== directory) return null;
  const image = await readFile(file);
  return image.length <= storedLogoMaxBytes ? image : null;
}

async function putLogo(file: File): Promise<string> {
  if (!file.size || file.size > bookmakerLogoMaxBytes) throw new RangeError("Choose a PNG or JPEG up to 2 MB.");
  const input = Buffer.from(await file.arrayBuffer());
  const format = imageInputFormat(input, { formats: ["png", "jpeg"], maxBytes: bookmakerLogoMaxBytes, maxSide: bookmakerLogoMaxSide });
  if (!format) throw new RangeError("Choose a PNG or JPEG up to 2,048 pixels on each side.");
  const bytes = await resizeBadge(input, 256, format).catch(() => null);
  if (!bytes || bytes.length > storedLogoMaxBytes) throw new RangeError("Choose a smaller logo.");
  await mkdir(logoDirectory(), { recursive: true, mode: 0o700 });
  const key = `${randomUUID()}.webp`;
  await writeFile(logoPath(key), bytes, { flag: "wx", mode: 0o600 });
  return key;
}

async function removeLogo(key: string | null | undefined) {
  if (key) await unlink(logoPath(key)).catch(() => undefined);
}

/** Order the complete eligible catalogue once before the dialog filters it. */
export function defaultFirst<T extends { id: string; key: string }>(items: readonly T[], providerKey: string | null) {
  const unique = [...new Map(items.map(item => [item.id,item])).values()];
  const index = unique.findIndex(item => item.key === providerKey);
  if (index > 0) unique.unshift(...unique.splice(index,1));
  return unique;
}

export function createBookmakerRegistry(database: DatabaseRuntime) {
  return {
    async manageBetCodesOptions(search: string, country: string | null = null) {
      const catalog = await manageBetCodesBookmakers();
      await syncManageBetCodesCatalog(database, catalog);
      const normalized = search.trim().toLocaleLowerCase("en");
      const matches = catalog.filter(item => item.supportsBook && (item.global || !!country && item.countries.includes(country))
        && (!normalized || [item.key, item.name, ...item.aliases].some(value => value.toLocaleLowerCase("en").includes(normalized))));
      if (!matches.length) return [];
      const rows = await database.query(tx => tx.bookmaker.findMany({ where: { active: true,
        manageBetCodesKey: { in: matches.map(item => item.key) } }, select: { id: true, name: true, shortName: true, logoKey: true, manageBetCodesKey: true } }));
      const byKey = new Map(rows.map(row => [row.manageBetCodesKey, row]));
      const preferred = country && await database.query(tx => tx.bookmakerDefault.findFirst({
        where: { country, enabled: true }, select: { providerKey: true },
      }));
      const options = matches.flatMap(item => {
        const row = byKey.get(item.key);
        return row ? [{ ...bookmakerOption(row), key: item.key, countries: item.countries, global: item.global, supportsBook: true }] : [];
      }).sort((left, right) => left.name.localeCompare(right.name, "en"));
      return defaultFirst(options, preferred ? preferred.providerKey : null);
    },
    async list({ search, active, page }: { search: string; active?: boolean; page: number }) {
      const catalog = await manageBetCodesBookmakers().catch(() => null);
      if (catalog) await syncManageBetCodesCatalog(database, catalog);
      const configurations = new Map(catalog?.map(item => [item.key, item]) ?? []);
      const key = bookmakerNameKey(search).slice(0, 100);
      const where: Prisma.BookmakerWhereInput = { ...(active !== undefined && { active }),
        ...(key && { OR: [{ names: { some: { nameKey: { contains: key } } } }, { manageBetCodesKey: { contains: search.trim() } }] }) };
      return database.transaction(async tx => {
        const [rows, count, defaults, targets] = await Promise.all([
          tx.bookmaker.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize,
            include: { _count: { select: { tipsterCodes: true, goalHintCodes: true, privateCodes: true } } } }),
          tx.bookmaker.count({ where }), tx.bookmakerDefault.findMany({ where: { enabled: true } }), bookingTargets(tx),
        ]);
        return { defaults: defaults.map(({ country, providerKey, issue }) => ({ country, providerKey, issue,
          verified: targets.some(target => target.country === country && target.providerKey === providerKey) })),
          items: rows.map(row => ({ ...bookmakerOption(row),
          automaticCountries: countries.filter(country => targetSupported(configurations.get(row.manageBetCodesKey ?? ""), country)),
          ...(row.manageBetCodesKey && configurations.has(row.manageBetCodesKey) ? {
            countries: configurations.get(row.manageBetCodesKey)!.countries,
            global: configurations.get(row.manageBetCodesKey)!.global,
          supportsBook: configurations.get(row.manageBetCodesKey)!.supportsBook,
          } : {}), active: row.active, linkedSlips: row._count.tipsterCodes + row._count.goalHintCodes + row._count.privateCodes })),
          count, page, hasMore: page * pageSize < count };
      }, { isolationLevel: "RepeatableRead" });
    },
    async save(actor: string, id: string | undefined, input: unknown, file?: File, clearLogo = false) {
      const parsed = bookmakerSchema.safeParse(input);
      if (!parsed.success) throw new RangeError("Enter a full name and an optional short name.");
      const { name, shortName, active } = parsed.data;
      const keys = [...new Set([name, ...(shortName ? [shortName] : [])].map(bookmakerNameKey))];
      if (keys.some(key => key.length > 150)) throw new RangeError("Choose shorter bookmaker names.");
      const logoKey = file ? await putLogo(file) : clearLogo ? null : undefined;
      const at = new Date();
      const duplicateName = "A full name or short name is already in use.";
      let conflictedName = false;
      const saved = await database.transaction(async tx => {
        if (id) await tx.$queryRaw`SELECT id FROM Bookmaker WHERE id=${id} FOR UPDATE`;
        const existing = id ? await tx.bookmaker.findUnique({ where: { id } }) : null;
        if (id && !existing) throw new BookmakerError("Bookmaker unavailable.");
        if (await tx.bookmakerName.count({ where: { nameKey: { in: keys }, ...(id && { bookmakerId: { not: id } }) } }))
          return null;
        const data = { name, shortName, active, ...(logoKey !== undefined && { logoKey }), updatedAt: at };
        const row = existing ? await tx.bookmaker.update({ where: { id: existing.id }, data })
          : await tx.bookmaker.create({ data: { id: randomUUID(), ...data, createdAt: at } });
        await tx.bookmakerName.deleteMany({ where: { bookmakerId: row.id } });
        const names = await tx.bookmakerName.createMany({ data: keys.map(nameKey => ({ nameKey, bookmakerId: row.id })), skipDuplicates: true });
        if (names.count !== keys.length) {
          conflictedName = true;
          throw new BookmakerError(duplicateName, 409);
        }
        await writeOwnerAudit(tx, { at, actor, action: "bookmaker_saved", targetType: "bookmaker", targetId: row.id,
          details: { before: existing && { name: existing.name, shortName: existing.shortName, active: existing.active, logo: !!existing.logoKey },
            after: { name, shortName, active, logo: !!row.logoKey } } });
        return { row, oldLogo: existing?.logoKey };
      }).catch(async error => {
        await removeLogo(logoKey);
        if (conflictedName) throw new BookmakerError(duplicateName, 409);
        throw error;
      });
      if (!saved) {
        await removeLogo(logoKey);
        throw new BookmakerError(duplicateName, 409);
      }
      if (logoKey !== undefined) await removeLogo(saved.oldLogo);
      return bookmakerOption(saved.row);
    },
    async remove(actor: string, id: string, reason: string) {
      const at = new Date();
      const result = await database.transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM Bookmaker WHERE id=${id} FOR UPDATE`;
        const row = await tx.bookmaker.findUnique({ where: { id }, include: { _count: { select: { tipsterCodes: true, goalHintCodes: true, privateCodes: true } } } });
        if (!row) throw new BookmakerError("Bookmaker unavailable.");
        const linkedSlips = row._count.tipsterCodes + row._count.goalHintCodes + row._count.privateCodes;
        const deactivated = keepsBookmaker({ linkedSlips, manageBetCodesKey: row.manageBetCodesKey });
        if (deactivated) await tx.bookmaker.update({ where: { id }, data: { active: false, updatedAt: at } });
        else await tx.bookmaker.delete({ where: { id } });
        await writeOwnerAudit(tx, { at, actor, action: deactivated ? "bookmaker_deactivated" : "bookmaker_deleted",
          targetType: "bookmaker", targetId: id, details: { name: row.name, previousActive: row.active, linkedSlips,
            manageBetCodesKey: row.manageBetCodesKey, reason } });
        return { deactivated, logoKey: row.logoKey };
      });
      if (!result.deactivated) await removeLogo(result.logoKey);
      return { deactivated: result.deactivated };
    },
  };
}
