import type { OwnerCode } from "./owner-members.ts";

export type UserAccessPeriod = OwnerCode & Readonly<{
  sourceLabel: string;
  durationDays: number;
  createdAt: string;
}>;

export type UserTrialAccess = Readonly<{
  state: "active" | "available" | "expired" | "disabled" | "ineligible" | "forfeited";
  canAdjust: boolean;
  startsAt: string;
  endsAt: string | null;
  days: number;
  overrideDays: number | null;
  version: string;
}>;

export type UserAccessSummary = Readonly<{
  asOf: string;
  paidAccess: "on" | "off";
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
}>;
export type UserAccessHistory = Readonly<{
  rows: readonly UserAccessHistoryRow[];
  next: Pick<UserAccessHistoryRow, "kind" | "at" | "id"> | null;
}>;

export type UserAccessReset = Readonly<{
  overrideDays: number | null;
  trialEndAfterReset: string | null;
  grants: readonly UserAccessPeriod[];
  version: string;
  tooMany: boolean;
}>;
