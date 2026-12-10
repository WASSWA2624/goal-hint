import "server-only";

import type { Prisma } from "../generated/prisma/client.ts";

export const hostedPending = "provider-pending";

/** Local link expiry alone cannot clear a direct charge for a new start or account transfer. */
export function activeHostedCheckoutWhere(accountId: string, at: Date): Prisma.PaymentSubmissionWhereInput {
  return { accountId, method: "flw", status: { in: [hostedPending, "cancelled", "rejected"] },
    OR: [{ status: hostedPending, payerRoute: { not: null } }, { checkoutUrlExpiresAt: { gt: at } },
      { checkoutLeaseUntil: { gt: at } }, { reservationActive: true }, { amountReceivedUgx: { gt: 0 } }] };
}
