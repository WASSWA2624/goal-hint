import "server-only";

import type { Prisma } from "../generated/prisma/client.ts";

export const hostedPending = "provider-pending";

/** Local link expiry alone cannot clear a direct charge for an account transfer or erasure. */
export function activeHostedCheckoutWhere(accountId: string, at: Date): Prisma.PaymentSubmissionWhereInput {
  return { accountId, method: "flw", status: { in: [hostedPending, "cancelled", "rejected"] },
    OR: [{ status: hostedPending, payerRoute: { not: null } }, { status: hostedPending, checkoutProvider: "shulekeeper" },
      { checkoutUrlExpiresAt: { gt: at } },
      { checkoutLeaseUntil: { gt: at } }, { reservationActive: true }, { amountReceivedUgx: { gt: 0 } }] };
}
