import "server-only";

import { formatPaymentReference } from "../../domain/payment.ts";
import type { UserCreditSummary, UserPaymentPage } from "../../domain/user-records.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { json } from "../http/private-http.ts";
import { reservedWalletCredit, walletHistoryPage } from "../members/wallet.ts";
import { createCheckoutReview } from "./checkout-review.ts";
import { invalidAction, uuid } from "./codes-http.ts";
import { createPaymentReview } from "./payment-review.ts";

const paymentPageSize = 10;
const paymentNotFound = () => json({ message: "This payment is unavailable for this user." }, 404);

function readPaymentPage(database: DatabaseRuntime, accountId: string, after?: { id: string; submittedAt: Date }): Promise<UserPaymentPage> {
  return database.query(async tx => {
    const rows = await tx.paymentSubmission.findMany({
      where: { accountId, ...(after ? { OR: [
        { submittedAt: { lt: after.submittedAt } },
        { submittedAt: after.submittedAt, id: { gt: after.id } },
      ] } : {}) },
      orderBy: [{ submittedAt: "desc" }, { id: "asc" }], take: paymentPageSize + 1,
      select: { id: true, reference: true, status: true, purpose: true, planName: true, submittedAt: true,
        currency: true, method: true, network: true, claimedNetwork: true, amountReceivedUgx: true, claimedAmountUgx: true },
    });
    const payments = rows.slice(0, paymentPageSize).map(row => ({
      id: row.id, reference: formatPaymentReference(row.reference), status: row.status, purpose: row.purpose,
      currency: row.currency, amountUgx: row.amountReceivedUgx ?? row.claimedAmountUgx, method: row.method || row.network || row.claimedNetwork,
      planName: row.planName, submittedAt: row.submittedAt.toISOString(),
    }));
    const last = rows.length > paymentPageSize ? payments.at(-1) : undefined;
    return { payments, continuation: last ? { id: last.id, submittedAt: last.submittedAt } : null };
  });
}

type CreditTotals = { [K in "credited" | "used" | "reversed" | "corrected" | "transferred"]: bigint | number | null };

function readCreditSummary(database: DatabaseRuntime, accountId: string): Promise<UserCreditSummary | null> {
  return database.transaction(async tx => {
    const account = await tx.memberAccount.findUnique({ where: { id: accountId }, select: { creditUgx: true } });
    if (!account) return null;
    const [reservedUgx, [totals]] = await Promise.all([
      reservedWalletCredit(tx, accountId),
      tx.$queryRaw<CreditTotals[]>`SELECT
        SUM(CASE WHEN kind IN ('topup', 'overpayment') AND amountUgx > 0 THEN amountUgx ELSE 0 END) AS credited,
        SUM(CASE WHEN kind IN ('purchase', 'renewal') AND amountUgx < 0 THEN -amountUgx ELSE 0 END) AS used,
        SUM(CASE WHEN kind = 'reversal' THEN amountUgx ELSE 0 END) AS reversed,
        SUM(CASE WHEN kind = 'adjustment' THEN amountUgx ELSE 0 END) AS corrected,
        SUM(CASE WHEN kind = 'transfer' THEN amountUgx ELSE 0 END) AS transferred
        FROM WalletEntry WHERE currency = 'UGX' AND accountId = ${accountId}`,
    ]);
    return { creditUgx: account.creditUgx, reservedUgx, creditedUgx: Number(totals?.credited ?? 0),
      usedUgx: Number(totals?.used ?? 0), reversedUgx: Number(totals?.reversed ?? 0),
      correctedUgx: Number(totals?.corrected ?? 0), transferredUgx: Number(totals?.transferred ?? 0) };
  }, { isolationLevel: "RepeatableRead" });
}

/** The user route verifies the owner and canonical account ID before reading any section. */
export async function readUserRecordSection(database: DatabaseRuntime, accountId: string, params: URLSearchParams): Promise<Response> {
  switch (params.get("section")) {
    case "payments": {
      const id = params.get("afterId"), instant = params.get("afterAt");
      if (id === null && instant === null) return json(await readPaymentPage(database, accountId));
      if (!uuid(id) || instant?.length !== 24 || !Number.isFinite(Date.parse(instant))) return invalidAction();
      const submittedAt = new Date(instant);
      if (submittedAt.toISOString() !== instant) return invalidAction();
      return json(await readPaymentPage(database, accountId, { id: id.toLowerCase(), submittedAt }));
    }
    case "payment": {
      const id = params.get("paymentId");
      if (!uuid(id)) return invalidAction();
      const record = await createPaymentReview(database).forAccount(accountId, id.toLowerCase());
      if (!record) return paymentNotFound();
      const checkout = record.payment.workflowVersion === 2 ? await createCheckoutReview(database).detail(record.payment.id, true, accountId) : null;
      return json({ ...record, checkout });
    }
    case "credit": {
      const credit = await readCreditSummary(database, accountId);
      return credit ? json({ credit }) : json({ message: "This user could not be found." }, 404);
    }
    case "wallet": {
      const pageSize = params.get("limit"), take = pageSize === "5" ? 5 : 10;
      const cursor = params.get("before"), before = cursor === null ? undefined : Number(cursor);
      if (pageSize !== null && pageSize !== "5" && pageSize !== "10"
        || cursor !== null && (!/^\d{1,10}$/u.test(cursor) || !before || before > 4_294_967_295)) return invalidAction();
      return json(await database.query(tx => walletHistoryPage(tx, accountId, take, before)));
    }
    default: return invalidAction();
  }
}
