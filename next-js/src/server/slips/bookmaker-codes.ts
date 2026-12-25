import "server-only";

import { BookmakerError, bookmakerOption, ensureManageBetCodesBookmaker } from "./bookmakers.ts";
import type { SlipBookmakerCode, SlipBookmakerCodeView } from "../../domain/bookmaker-codes.ts";
import { Prisma } from "../generated/prisma/client.ts";

type Slip = Readonly<{ kind: "tipster" | "goalhint" | "private"; id: string }>;

async function codeRows(tx: Prisma.TransactionClient, { kind, id }: Slip) {
  const query = { where: { slipId: id }, include: { bookmaker: true }, orderBy: { bookmaker: { name: "asc" } } } as const;
  if (kind === "tipster") return tx.tipsterSlipBookmakerCode.findMany(query);
  if (kind === "private") return tx.memberPrivateSlipBookmakerCode.findMany(query);
  return tx.publishedSlipBookmakerCode.findMany(query);
}

export async function slipBookmakerCodes(tx: Prisma.TransactionClient, slip: Slip): Promise<SlipBookmakerCodeView[]> {
  return (await codeRows(tx, slip)).map(({ bookmaker, code }) => ({ ...bookmakerOption(bookmaker), code }));
}

/** Call under the parent slip lock. Registry foreign keys protect every linked code. */
export async function saveSlipBookmakerCodes(tx: Prisma.TransactionClient, slip: Slip, values: readonly SlipBookmakerCode[], at: Date, mayAdd: boolean) {
  const resolved = await Promise.all(values.map(async ({ bookmakerId, code }) => {
    if (!bookmakerId.startsWith("mbc:")) return { bookmakerId, code };
    const key = bookmakerId.slice(4);
    if (!/^[a-z0-9._-]{1,64}$/u.test(key)) throw new BookmakerError("Choose a valid API bookmaker.");
    const bookmaker = await ensureManageBetCodesBookmaker(tx, key);
    return { bookmakerId: bookmaker.id, code };
  }));
  const existing = new Map((await codeRows(tx, slip)).map(row => [row.bookmakerId, row.code]));
  const changes = resolved.filter(({ bookmakerId, code }) => existing.get(bookmakerId) !== code);
  const additions = changes.filter(({ bookmakerId }) => !existing.has(bookmakerId));
  if (additions.length) {
    if (!mayAdd) throw new BookmakerError("Bookmaker codes can be added while at least one match is upcoming.");
    const bookIds = additions.map(({ bookmakerId }) => bookmakerId);
    const active = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM Bookmaker WHERE active = TRUE AND id IN (${Prisma.join(bookIds)}) ORDER BY id LOCK IN SHARE MODE`;
    if (active.length !== additions.length) throw new BookmakerError("Choose an active bookmaker for each new code.");
  }
  const kept = resolved.map(({ bookmakerId }) => bookmakerId);
  const deleted = [...existing.keys()].filter(id => !kept.includes(id));
  const where = { slipId: slip.id, bookmakerId: { in: deleted } };
  if (deleted.length) {
    if (slip.kind === "tipster") await tx.tipsterSlipBookmakerCode.deleteMany({ where });
    else if (slip.kind === "private") await tx.memberPrivateSlipBookmakerCode.deleteMany({ where });
    else await tx.publishedSlipBookmakerCode.deleteMany({ where });
  }
  for (const { bookmakerId, code } of changes) {
    const create = { slipId: slip.id, bookmakerId, code, updatedAt: at };
    const task = { where: { slipId_bookmakerId: { slipId: slip.id, bookmakerId } }, create, update: { code, updatedAt: at } };
    if (slip.kind === "tipster") await tx.tipsterSlipBookmakerCode.upsert(task);
    else if (slip.kind === "private") await tx.memberPrivateSlipBookmakerCode.upsert(task);
    else await tx.publishedSlipBookmakerCode.upsert(task);
  }
  return { added: additions.map(({ bookmakerId }) => bookmakerId), updated: changes.filter(({ bookmakerId }) => existing.has(bookmakerId)).map(({ bookmakerId }) => bookmakerId),
    removed: deleted };
}
