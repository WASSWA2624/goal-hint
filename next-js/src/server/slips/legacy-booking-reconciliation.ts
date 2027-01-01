import "server-only";
import { z } from "zod";
import type { DatabaseRuntime } from "../database/client.ts";
import { appendWalletEntry } from "../members/wallet.ts";
import type { ProviderCall } from "./automatic-provider.ts";

const failed = z.object({ status: z.literal("failed"), destination_code: z.nullish(z.null()),
  idempotency_key: z.string().optional(), action: z.literal("book").optional() });
const operations = z.object({ items: z.array(failed).length(1).optional(), operations: z.array(failed).length(1).optional(),
  total: z.literal(1).optional(), has_more: z.literal(false).optional() });

/** Operator recovery only, after old writers drain. Never create a replacement booking or infer failure from a timeout. */
export async function reconcileLegacyPurchase(database: DatabaseRuntime, key: string, call: ProviderCall) {
  if (!/^mbc:[a-f0-9]{64}$/u.test(key)) throw new RangeError("Invalid historical booking identity.");
  const refund = key + ":refund";
  const debit = await database.query(tx => tx.walletEntry.findFirst({ where: { requestKey: key, currency: "UGX",
    kind: "purchase", actor: "member", amountUgx: -1500, note: "Manage Bet Codes booking code" },
    select: { id: true, accountId: true } }));
  if (!debit) return "missing";
  const ledger = operations.safeParse(await call("history", "/operations?action=book&idempotency_key=" + encodeURIComponent(key), 0)).data;
  const op = ledger?.items?.[0] ?? ledger?.operations?.[0];
  if (!op || ledger?.items && ledger.operations || op.idempotency_key && op.idempotency_key !== key) return "unconfirmed";
  return database.transaction(async tx => {
    const [row] = await tx.$queryRaw<{ accountId: string; at: Date }[]>`SELECT accountId, UTC_TIMESTAMP(3) AS at FROM WalletEntry
      WHERE id=${debit.id} AND requestKey=${key} AND amountUgx=-1500 AND currency='UGX' AND kind='purchase' FOR UPDATE`;
    if (row?.accountId !== debit.accountId) throw new Error("Unbound debit.");
    if (await tx.walletEntry.findUnique({ where: { requestKey: refund }, select: { id: true } })) return "already-reversed";
    await appendWalletEntry(tx, debit.accountId, { kind: "reversal", amountUgx: 1500, actor: "system", at: row.at,
      requestKey: refund, note: "Refunded failed booking code generation" });
    return "reversed";
  }, { isolationLevel: "ReadCommitted" });
}
