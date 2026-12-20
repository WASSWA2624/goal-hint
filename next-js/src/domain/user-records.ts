import type { PaymentQueueCursor } from "./owner-members.ts";
import type { WalletEntryView } from "./wallet.ts";

export type UserPaymentRow = Readonly<PaymentQueueCursor & { reference: string; status: string; currency?: string; amountUgx: number;
  method: string; purpose: string; planName: string }>;
export type UserPaymentPage = Readonly<{ payments: readonly UserPaymentRow[]; continuation: PaymentQueueCursor | null }>;

export type UserWalletPage = Readonly<{ entries: readonly WalletEntryView[]; continuation: number | null }>;
export type UserCreditSummary = Readonly<{ creditUgx: number; reservedUgx: number; creditedUgx: number;
  usedUgx: number; reversedUgx: number; correctedUgx: number; transferredUgx: number }>;

export function ownerPaymentApi(id: string, { accountId, screenshot, claimId, evidenceId, compact }: {
  accountId?: string | undefined; screenshot?: boolean; claimId?: string; evidenceId?: string; compact?: boolean;
} = {}): string {
  const params = new URLSearchParams();
  if (accountId) params.set("accountId", accountId);
  if (claimId) params.set("claimId", claimId);
  if (evidenceId) params.set("evidenceId", evidenceId);
  if (compact) params.set("view", "compact");
  return `/api/admin/payments/${encodeURIComponent(id)}${screenshot ? "/screenshot" : ""}${params.size ? `?${params}` : ""}`;
}
