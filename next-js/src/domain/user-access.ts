import type { OwnerCode } from "./owner-members.ts";
import { subscriptionDayMs } from "./subscription-period.ts";

// MemberAccount.trialOverrideDays is a signed SMALLINT.
export const maximumStoredTrialDays = 32_767;
export const trialOperations = ["adjust", "restart", "end"] as const;
export type TrialOperation = (typeof trialOperations)[number];

export function trialEndTime(startsAt: number, days: number): number | null {
  const end = startsAt + days * subscriptionDayMs;
  return Number.isSafeInteger(days) && days > 0 && days <= maximumStoredTrialDays
    && Number.isFinite(startsAt) && end <= Date.UTC(9999, 11, 31, 23, 59, 59, 999) ? end : null;
}

export type UserAccessPeriod = OwnerCode & Readonly<{
  sourceLabel: string;
  durationDays: number;
  createdAt: string;
}>;

export type UserTrialAccess = Readonly<{
  state: "active" | "available" | "expired" | "disabled" | "ineligible" | "forfeited";
  canAdjust: boolean;
  canRestart: boolean;
  canEnd: boolean;
  startsAt: string;
  endsAt: string | null;
  days: number;
  overrideDays: number | null;
  version: string;
}>;

export type UserAccessSummary = Readonly<{
  asOf: string;
  paidAccess: "on" | "off";
  globalPaidAccess: "on" | "off";
  paidAccessOverride: boolean;
  canManagePaidAccessOverride: boolean;
  current?: UserAccessPeriod;
  queued: readonly UserAccessPeriod[];
  queuedMore: boolean;
  grantAfter: string | null;
  canManage: boolean;
  trial: UserTrialAccess;
}>;

export type UserAccessHistoryRow = Readonly<{
  kind: "period";
  at: string;
  id: string;
  period: UserAccessPeriod;
  actor: string;
  reason: string | null;
}> | Readonly<{
  kind: "event";
  at: string;
  id: string;
  action: string;
  actor: string;
  reason: string | null;
  startsAt?: string;
  endsAt?: string;
  days?: number;
  trialOperation?: TrialOperation;
}>;
export type UserAccessHistory = Readonly<{
  rows: readonly UserAccessHistoryRow[];
  next: Pick<UserAccessHistoryRow, "kind" | "at" | "id"> | null;
}>;
