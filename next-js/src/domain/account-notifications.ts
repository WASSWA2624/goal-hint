import { activeSubscriptionUntil } from "./subscription-summary.ts";
import type { SubscriptionPeriod } from "./subscription-period.ts";
import { walletRules } from "./wallet.ts";
import type { ReferralReviewReason } from "./referral-reviews.ts";

export const accountNotificationKinds = ["payment-approved", "payment-rejected", "payment-updated", "payment-submitted", "payment-pending", "payment-proof-updated", "payment-withdrawn", "payment-cancelled",
  "payment-auth-cancelled", "payment-failed", "payment-correction", "payment-resubmitted", "payment-shortfall", "payment-disputed", "payment-reconfirm",
  "access-activated", "access-expiring", "access-expired", "referral-earned",
  "referral-reviewed", "referral-reversed", "referral-restored"] as const;
export type AccountNotificationKind = typeof accountNotificationKinds[number];
export type PaymentNotificationKind = Extract<AccountNotificationKind, `payment-${string}`>;
export const isPaymentNotification = (kind: AccountNotificationKind): kind is PaymentNotificationKind => kind.startsWith("payment-");
export const accountNotificationRules = Object.freeze({ pageSize: 20, retentionMs: 90 * 86_400_000, leadMs: walletRules.renewLeadMs, pollMs: 60_000, sweepMs: walletRules.jobSlotMs });
export type AccountNotification = Readonly<{ id: string; kind: AccountNotificationKind; occurredAt: string; expiresAt: string | null; read: boolean;
  relatedCaseId?: string; reason?: ReferralReviewReason; relatedPaymentId?: string; paymentReference?: string; memberCancelled?: true }>;
export type AccountNotificationPage = Readonly<{ items: readonly AccountNotification[]; unread: number; next: string | null }>;
export type NotificationCursor = Readonly<{ at: Date; id: string }>;
export const notificationId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id);
export function notificationCursor(value: unknown): NotificationCursor | null {
  if (typeof value !== "string" || value.length !== 61) return null;
  const stamp = value.slice(0, 24), id = value.slice(25), at = new Date(stamp);
  return value[24] === "_" && notificationId(id) && Number.isFinite(+at) && at.toISOString() === stamp ? { at, id } : null;
}

/** The same uninterrupted schedule used for subscription status; future gaps never extend current access. */
export function subscriptionReminder(periods: readonly Pick<SubscriptionPeriod, "startsAt" | "endsAt" | "revokedAt">[], at: Date) {
  const active = activeSubscriptionUntil(periods, at);
  if (active) {
    const end = new Date(active);
    return +end - +at <= accountNotificationRules.leadMs ? { kind: "access-expiring" as const, end, occurredAt: new Date(+end - accountNotificationRules.leadMs) } : null;
  }
  const ended = periods.filter(row => !row.revokedAt && row.endsAt <= at).reduce<Date | null>((end, row) => !end || row.endsAt > end ? row.endsAt : end, null);
  return ended && +ended >= +at - accountNotificationRules.retentionMs ? { kind: "access-expired" as const, end: ended, occurredAt: ended } : null;
}

export const notificationSection = (kind: AccountNotificationKind) => kind.startsWith("payment-") ? "payments" as const
  : kind.startsWith("referral-") ? "referrals" as const : "subscription" as const;

/** Approval and rejection continue to use the existing decision notices. */
export function checkoutNoticeKind(action: string, reason?: string): PaymentNotificationKind | null {
  switch (action) {
    case "submitted": return "payment-submitted";
    case "provider_checkout_started": return "payment-pending";
    case "receipt_corrected": return "payment-proof-updated";
    case "evidence_withdrawn": return "payment-withdrawn";
    case "cancelled": return "payment-cancelled";
    case "provider_payment_closed": return reason === "cancelled" ? "payment-auth-cancelled" : null;
    case "correction_requested": return "payment-correction";
    case "reconfirmed": return "payment-resubmitted";
    case "awaiting_remaining": return "payment-shortfall";
    case "competing_claim":
    case "marked_disputed": return "payment-disputed";
    case "reservation_expired": return "payment-reconfirm";
    default: return null;
  }
}
