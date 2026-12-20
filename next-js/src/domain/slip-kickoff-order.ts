import type { BuiltSlip } from "./slip-builder.ts";
import { matchingSlipResult, type SlipResult } from "./slip-snapshot.ts";
import type { SlipStatus } from "./slip-status.ts";

type Leg = { status: string; kickoff: number | null; finalAt?: number | undefined };
type Result = Exclude<SlipStatus, "in-progress" | "not-started">;

/** Settlement takes precedence. A passed kickoff is never evidence of play. */
export function slipProgress(outcome: Result, fixtures: readonly Leg[], asOf: number) {
  let live = Infinity, upcoming = Infinity, next = Infinity, settled = 0;
  for (const { status, kickoff, finalAt } of fixtures) {
    settled = Math.max(settled, finalAt ?? 0);
    if (status === "live") live = Math.min(live, kickoff ?? Number.MAX_SAFE_INTEGER);
    else if (kickoff !== null && kickoff > asOf) {
      if (status === "scheduled") upcoming = Math.min(upcoming, kickoff);
      else if (status === "postponed" || status === "unknown") next = Math.min(next, kickoff);
    }
  }
  if (outcome !== "pending") return { priority: 3, time: -settled, status: outcome };
  if (live < Infinity) return { priority: 0, time: live, status: "in-progress" as const };
  if (upcoming < Infinity) return { priority: 1, time: upcoming, status: "not-started" as const };
  return { priority: 2, time: next, status: "pending" as const };
}

export type SlipKickoffRank = ReturnType<typeof slipProgress> & { id: string };

export function compareSlipProgress(a: SlipKickoffRank, b: SlipKickoffRank) {
  return a.priority - b.priority || a.time - b.time || a.id.localeCompare(b.id);
}

export function slipKickoffPriority(slip: BuiltSlip, results: readonly SlipResult[], asOf: number, outcome: Result): SlipKickoffRank {
  const fixtures = slip.selections.map(selection => {
    const result = matchingSlipResult(selection, results);
    return { status: result?.status ?? "unknown", kickoff: selection.kickoffAt, finalAt: result?.firstFinalAt };
  });
  return { id: slip.id, ...slipProgress(outcome, fixtures, asOf) };
}
