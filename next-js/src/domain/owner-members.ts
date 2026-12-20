import type { CheckoutPayerRoute } from "./checkout.ts";
import type { PaymentCheck } from "./payment-checks.ts";
import type { MobileNetwork } from "./phone.ts";
import type { WalletEntryView } from "./wallet.ts";
import type { UserAccessSummary } from "./user-access.ts";
/** purpose `topup` is a credit top-up: no plan or days, and price is the amount the member chose to add. */
export type OwnerPayment = Readonly<{ id: string; reference: string; accountId: string; accountPhone: string | null; payerPhone: string | null;
  country?: string; currency?: string; workflowVersion?: number;
  method?: string | null;
  checkoutProvider?: "shulekeeper";
  payerRoute?: CheckoutPayerRoute | null;
  payerNetwork?: MobileNetwork | null;
  network: string; transactionId: string; amount: number; purpose: "plan" | "topup"; planId: string | null; planName: string; durationDays: number | null; price: number;
  submittedAt: string; status: string; hasImage: boolean; accountCreditUgx: number;
  decidedAt?: string | null;
  accessPeriod?: Readonly<{ startsAt: string; endsAt: string }>;
  receiptSummary?: Readonly<{ amount: number | null; payerPhone: string | null; paidAt: string | null }>;
  final: Readonly<{ network: string | null; transactionId: string; amount: number | null }> | null; checks: readonly PaymentCheck[] }>;
export type PaymentQueueCursor = Pick<OwnerPayment, "id" | "submittedAt">;
export type PaymentQueue = Readonly<{ pendingCount: number; payments: readonly (OwnerPayment & { workflowVersion?: number })[];
  page?: number; pageSize?: number; total?: number; search?: string; nextPendingId?: string; focusId?: string;
  continuation?: PaymentQueueCursor | null }>;
export type OwnerPaymentSummary = Pick<OwnerPayment, "id" | "reference" | "network" | "amount" | "submittedAt">;
export type OwnerCode = Readonly<{ id: string; accountId: string; reference: string; phone: string | null; planName: string; source: string; startsAt: string; endsAt: string; status: "revoked" | "queued" | "active" | "expired"; daysLeft: number }>;
/** An account update that needs the owner's attention; reference is the payment's (P…) or the renewal period's (C…). */
export type OwnerNotice = Readonly<{ id: string; accountId: string; phone: string | null; kind: string; reference: string | null; state: string;
  channel?: "sms" | "whatsapp"; lastError: string | null; attempts: number; createdAt: string; attemptedAt: string | null }>;

export type SubscriptionSummary = Readonly<Record<"today" | "week" | "month", Readonly<{ subscribers: number; revenue: number; localRevenue?: Record<string, number> }>>>;

/** creditHeld is all positive balances (credit members may still spend); creditOwed the negative ones after reversals. */
export type OwnerOverview = Readonly<{ pending: number; active: number; subscriptionSummary: SubscriptionSummary; trials: number; busy: number;
  creditHeld: number; creditOwed: number }>;
export type OwnerAccount = Readonly<{ id: string; phone: string | null; status: string; lastSignInAt: string }>;
export type OwnerUser = Readonly<{ id: string; phone: string | null; blockedAt: string | null; blockedReason: string | null; erasedAt: string | null; lastSignInAt: string;
  createdAt?: string; phoneVerifiedAt?: string | null;
  codes: readonly OwnerCode[]; submissions: readonly Readonly<{ id: string; reference: string; status: string; purpose: "plan" | "topup"; planName: string; currency?: string; claimedAmountUgx: number;
    amountReceivedUgx: number | null; submittedAt: string }>[];
  devices: readonly Readonly<{ id: string; createdAt: string; lastSeenAt: string; expiresAt: string }>[];
  creditUgx: number; autoRenew: boolean; autoRenewPlanName: string | null; wallet: readonly WalletEntryView[]; access?: UserAccessSummary }>;
export type OwnerAuditRow = Readonly<{ id: string; at: string; actor: string; action: string; accountId: string | null; targetType: string; targetId: string }>;
