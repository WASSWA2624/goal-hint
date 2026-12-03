import type { SubscriptionOffer } from "./subscription-offer.ts";
import type { SubscriptionPeriod } from "./subscription-period.ts";
import { defaultSubscriptionSettings, effectivePaywallMode } from "./subscription-settings.ts";

/**
 * Private navigation state; never embed this account-specific summary in shared public HTML. creditUgx is the account's
 * credit (negative after a reversal of spent credit); renewsFromCredit says auto-renewal is on and the credit covers its plan.
 * offer is the cheapest plan, sent only to a member without access who can subscribe. expired is emitted only when an
 * inactive account has a confirmed non-revoked period that ended; older servers omit it.
 */
export type SubscriptionSummary = Readonly<{ activeUntil: string | null; paymentPending: boolean; canSubscribe: boolean;
  creditUgx: number; autoRenew: boolean; renewsFromCredit: boolean; offer?: SubscriptionOffer; expired?: boolean }>;
export type TrialStatus = Readonly<{ state: "available"; days?: number }> | Readonly<{ state: "forfeited" }>
  | (Readonly<{ state: "active" }> | Readonly<{ state: "expired" }>) & Readonly<{ startsAt: string; endsAt: string }>;
export type SubscriptionStatus = Pick<SubscriptionSummary, "activeUntil" | "paymentPending" | "creditUgx" | "autoRenew" | "renewsFromCredit" | "expired">
  & Readonly<{ trial?: TrialStatus }>;

export function offeredTrialDays(settings: Readonly<{ paywallMode: string; trialDays: number }> | null | undefined, overrideDays?: number | null,
  paidAccessOverride?: boolean): number {
  return effectivePaywallMode(settings?.paywallMode, paidAccessOverride) === "on"
    ? Math.max(0, overrideDays ?? settings?.trialDays ?? defaultSubscriptionSettings.trialDays) : 0;
}

/** An account with no credit or auto-renewal, as older servers and signed-out states report it. */
export const noCredit = Object.freeze({ creditUgx: 0, autoRenew: false, renewsFromCredit: false });
type Period = Pick<SubscriptionPeriod, "startsAt" | "endsAt" | "revokedAt">;

/** Only an active period and its uninterrupted renewals contribute to the current expiry. */
export function activeSubscriptionUntil(periods: readonly Period[], now: Date): string | null {
  const at = now.getTime();
  let until = at;
  for (const period of [...periods].filter(period => !period.revokedAt && period.endsAt.getTime() > at)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    if (period.startsAt.getTime() > until) break;
    until = Math.max(until, period.endsAt.getTime());
  }
  return until > at ? new Date(until).toISOString() : null;
}
