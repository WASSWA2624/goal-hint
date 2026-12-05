import "server-only";

import type { PredictionResult } from "../../domain/performance-summary.ts";

type Counts = { total: number; won: number; lost: number; pending: number; void: number; cancelled: number; unavailable: number };

/** Current official choices are a subset of Pending. Completed outcomes use the frozen choice. */
export function summarizeOfficialFeedMembership(total: number,
  membership: Iterable<Readonly<{ frozen: boolean; result: PredictionResult | "unavailable" }>>) {
  const summary: Counts & { provisional: number } = { total, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0, unavailable: total, provisional: 0 };
  for (const { frozen, result } of membership) {
    if (!frozen) summary.provisional++;
    const outcome = frozen ? result : "pending";
    if (outcome !== "unavailable") {
      summary.unavailable--;
      summary[outcome]++;
    }
  }
  return summary;
}
