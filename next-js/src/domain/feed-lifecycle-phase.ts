import type { SettlementStatus } from "./market-settlement.ts";

export const feedLifecyclePhases = ["live", "upcoming", "results"] as const;
export type FeedLifecyclePhase = typeof feedLifecyclePhases[number];

export const feedUpcomingStatuses = ["scheduled", "unknown"] as const satisfies readonly SettlementStatus[];

export function feedLifecyclePhase(status: SettlementStatus): FeedLifecyclePhase {
  if (status === "live") return "live";
  return feedUpcomingStatuses.some(upcoming => upcoming === status) ? "upcoming" : "results";
}
