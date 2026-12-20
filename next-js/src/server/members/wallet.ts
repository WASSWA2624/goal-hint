import "server-only";

import { randomUUID } from "node:crypto";
import { formatPaymentReference } from "../../domain/payment.ts";
import type { WalletEntryView, WalletKind } from "../../domain/wallet.ts";
import type { Prisma } from "../generated/prisma/client.ts";

export type WalletActor = "admin" | "member" | "system";
export type WalletWrite = Readonly<{ currency?: string; kind: WalletKind; amountUgx: number; actor: WalletActor; at: Date; paymentSubmissionId?: string;
  accessCodeId?: string; requestKey?: string; note?: string; allowNegative?: boolean }>;
export type WalletResult = Readonly<{ id: string; entryNumber: number; balanceAfter: number }>;

/** Raised inside a transaction when a debit would take a balance below zero; callers roll back with an "insufficient" outcome. */
export class InsufficientCredit extends Error {
  readonly balanceUgx: number;
  constructor(balanceUgx: number) { super("Not enough credit."); this.balanceUgx = balanceUgx; }
}

/**
 * The account's balance as of this transaction, from a locking read: a plain read after the lock may predate a spend another
 * transaction committed (REPEATABLE READ snapshots), so balances are always read FOR UPDATE.
 */
export async function lockedCredit(tx: Prisma.TransactionClient, accountId: string, currency = "UGX"): Promise<number | null> {
  const [row] = await tx.$queryRaw<{ creditUgx: number | bigint }[]>`SELECT creditUgx FROM MemberAccount WHERE id = ${accountId} FOR UPDATE`;
  if (!row) return null;
  if (currency === "UGX") return Number(row.creditUgx);
  // Foreign balances are the latest append-only balance, serialized by the same account lock.
  const [entry] = await tx.$queryRaw<{ balanceAfter: number }[]>`SELECT balanceAfter FROM WalletEntry
    WHERE accountId = ${accountId} AND currency = ${currency} ORDER BY entryNumber DESC LIMIT 1 LOCK IN SHARE MODE`;
  return Number(entry?.balanceAfter ?? 0);
}

/** Credit held for pending checkout requests. */
export async function reservedWalletCredit(tx: Pick<Prisma.TransactionClient, "paymentSubmission">, accountId: string, currency = "UGX"): Promise<number> {
  const reserved = await tx.paymentSubmission.aggregate({ where: { accountId, currency, reservationActive: true }, _sum: { walletUgx: true } });
  return reserved._sum.walletUgx ?? 0;
}

/** Spendable credit under the account lock; ledger balances still record the full amount held. */
export async function spendableCredit(tx: Prisma.TransactionClient, accountId: string): Promise<number | null> {
  const balance = await lockedCredit(tx, accountId);
  return balance === null ? null : balance - await reservedWalletCredit(tx, accountId);
}

/**
 * The only way credit changes: one ledger row and the cached balance in the same transaction, under the account's row lock.
 * The next entry number comes from a locking read too (a shared lock: FOR UPDATE would need an UPDATE grant the append-only
 * role does not have), so it is never a stale snapshot; UNIQUE(accountId, entryNumber) still refuses a duplicate, retried as
 * a constraint conflict. Debits below zero throw InsufficientCredit unless `allowNegative` (a reversal or a transferred
 * debt); the database CHECKs enforce the same rules.
 */
export async function appendWalletEntry(tx: Prisma.TransactionClient, accountId: string, entry: WalletWrite): Promise<WalletResult> {
  const currency = entry.currency ?? "UGX";
  const balance = await lockedCredit(tx, accountId, currency);
  if (balance === null) throw new Error("The account no longer exists.");
  const balanceAfter = balance + entry.amountUgx, entryNumber = await lastEntryNumber(tx, accountId) + 1, id = randomUUID();
  if (entry.amountUgx < 0 && ["purchase", "renewal"].includes(entry.kind)) {
    const reserved = await reservedWalletCredit(tx, accountId, currency);
    if (balanceAfter < reserved) throw new InsufficientCredit(Math.max(0, balance - reserved));
  }
  if (entry.amountUgx < 0 && balanceAfter < 0 && !entry.allowNegative) throw new InsufficientCredit(balance);
  await tx.walletEntry.create({ data: { id, accountId, currency, entryNumber, kind: entry.kind, amountUgx: entry.amountUgx, balanceAfter,
    paymentSubmissionId: entry.paymentSubmissionId ?? null, accessCodeId: entry.accessCodeId ?? null, requestKey: entry.requestKey ?? null,
    actor: entry.actor, note: entry.note ?? null, createdAt: entry.at } });
  if (currency === "UGX") await tx.memberAccount.update({ where: { id: accountId }, data: { creditUgx: balanceAfter } });
  return { id, entryNumber, balanceAfter };
}

/**
 * The accounts credit given to `accountId` as its ledger entry `entryNumber` passed through, ending where it is now. A number
 * change carries the whole balance, so the credit left with the first move recorded at or after that entry, then with each
 * later move out of the account it reached; sequence orders moves exactly and only grows along the walk, so it ends. An
 * account with moves is never deleted, so every step is a real account. Locking reads see moves committed after this transaction's snapshot, so a caller holding the
 * returned accounts' locks knows the path cannot change.
 */
export async function creditPath(tx: Pick<Prisma.TransactionClient, "$queryRaw">, accountId: string, entryNumber: number): Promise<string[]> {
  type Move = { sequence: bigint | number; toAccountId: string };
  const path = [accountId];
  let [move] = await tx.$queryRaw<Move[]>`SELECT sequence, toAccountId FROM AccountMove WHERE fromAccountId = ${accountId}
    AND fromEntryNumber >= ${entryNumber} ORDER BY sequence LIMIT 1 LOCK IN SHARE MODE`;
  while (move) {
    path.push(move.toAccountId);
    [move] = await tx.$queryRaw<Move[]>`SELECT sequence, toAccountId FROM AccountMove WHERE fromAccountId = ${move.toAccountId}
      AND sequence > ${move.sequence} ORDER BY sequence LIMIT 1 LOCK IN SHARE MODE`;
  }
  return path;
}

/** The account's newest ledger entry number (0 for none), from a locking read so it is never an older snapshot's. */
export async function lastEntryNumber(tx: Pick<Prisma.TransactionClient, "$queryRaw">, accountId: string): Promise<number> {
  const [last] = await tx.$queryRaw<{ entryNumber: number | bigint }[]>`SELECT entryNumber FROM WalletEntry WHERE accountId = ${accountId}
    ORDER BY entryNumber DESC LIMIT 1 LOCK IN SHARE MODE`;
  return Number(last?.entryNumber ?? 0);
}

/** The newest ledger rows of an account, newest first, with the payment and period they name. */
export async function walletHistory(tx: Pick<Prisma.TransactionClient, "walletEntry">, accountId: string, take = 20): Promise<WalletEntryView[]> {
  return (await walletHistoryRows(tx, accountId, take)).map(walletHistoryEntry);
}

function walletHistoryRows(tx: Pick<Prisma.TransactionClient, "walletEntry">, accountId: string, take: number, before?: number) {
  return tx.walletEntry.findMany({ where: { accountId, ...(before === undefined ? {} : { entryNumber: { lt: before } }) },
    orderBy: { entryNumber: "desc" }, take,
    select: { id: true, currency: true, entryNumber: true, kind: true, amountUgx: true, balanceAfter: true, createdAt: true, actor: true, note: true,
      paymentSubmission: { select: { id: true, reference: true, purpose: true, status: true, checkoutProvider: true,
        network: true, transactionRef: true, amountReceivedUgx: true, submittedAt: true, decidedAt: true,
        receiptClaims: { where: { receipt: { allocatedSubmissionId: { not: null } } }, orderBy: { id: "asc" },
          select: { receipt: { select: { provider: true, transactionId: true, amountUgx: true,
            receivedAt: true, allocatedSubmissionId: true } } } } } },
      accessCode: { select: { reference: true } } } });
}

function walletHistoryEntry(row: Awaited<ReturnType<typeof walletHistoryRows>>[number]): WalletEntryView {
  const payment = row.paymentSubmission;
  const receipts = payment?.receiptClaims.flatMap(({ receipt }) => receipt.allocatedSubmissionId === payment.id
    ? [{ provider: receipt.provider, reference: receipt.transactionId, amountUgx: receipt.amountUgx,
      receivedAt: receipt.receivedAt?.toISOString() ?? null }] : []) ?? [];
  const singleReceipt = receipts.length === 1 ? receipts[0] : undefined;
  return { id: row.id, currency: row.currency, kind: row.kind as WalletKind, amountUgx: row.amountUgx, balanceAfter: row.balanceAfter,
    createdAt: row.createdAt.toISOString(), actor: row.actor as WalletEntryView["actor"], note: row.note,
    payment: row.paymentSubmission ? formatPaymentReference(row.paymentSubmission.reference) : null,
    period: row.accessCode ? `C-${row.accessCode.reference}` : null,
    ...(payment && { sourcePayment: { purpose: payment.purpose, status: payment.status, currency: row.currency,
      provider: payment.checkoutProvider ?? singleReceipt?.provider ?? payment.network,
      transactionRef: payment.transactionRef ?? singleReceipt?.reference ?? null, amountUgx: payment.amountReceivedUgx,
      submittedAt: payment.submittedAt.toISOString(), decidedAt: payment.decidedAt?.toISOString() ?? null,
      receipts } }) };
}

export async function walletHistoryPage(tx: Pick<Prisma.TransactionClient, "walletEntry">, accountId: string, take: number, before?: number) {
  const rows = await walletHistoryRows(tx, accountId, take + 1, before);
  const continuation = rows.length > take ? rows[take - 1]?.entryNumber ?? null : null;
  return { entries: rows.slice(0, take).map(walletHistoryEntry), continuation };
}
