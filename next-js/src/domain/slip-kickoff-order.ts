import type { BuiltSlip } from "./slip-builder.ts";
import { matchingSlipResult, type SlipResult } from "./slip-snapshot.ts";
import type { SlipStatus } from "./slip-status.ts";
import { playedFinalFixtureStatuses } from "./market-settlement.ts";

/** Find the first known kickoff, independently of leg order or settlement. */
export function earliestSlipKickoff(times: Iterable<number | string | Date | null | undefined>): number | null {
  let earliest = Infinity;
  for (const time of times) {
    const at = typeof time === "string" ? Date.parse(time) : time instanceof Date ? time.getTime() : time;
    if (typeof at === "number" && Number.isFinite(at) && Math.abs(at) <= 8.64e15) earliest = Math.min(earliest, at);
  }
  return earliest === Infinity ? null : earliest;
}

/** Date filters apply to the first leg, with an inclusive start and exclusive end. */
export function firstKickoffInWindow(kickoff: number | null, window: Readonly<{ startInclusive: number; endExclusive: number }>) {
  return kickoff !== null && kickoff >= window.startInclusive && kickoff < window.endExclusive;
}

type Leg = { status: string; kickoff: number | null; finalAt?: number | undefined };
type Result = Exclude<SlipStatus, "in-progress" | "not-started">;

/** Hide a pending slip from the unfiltered feed when only postponed or delayed legs remain. */
export function isPostponedOrDelayedOnlyPendingSlip(legs: readonly Readonly<{ status: string; kickoff: number | null; outcome: string }>[], asOf: number) {
  let concluded = 0, deferred = 0;
  for (const leg of legs) {
    if (leg.outcome !== "pending") { concluded++; continue; }
    if (leg.status === "postponed" || ((leg.status === "scheduled" || leg.status === "unknown")
      && leg.kickoff !== null && leg.kickoff <= asOf)) { deferred++; continue; }
    return false;
  }
  return concluded > 0 && deferred > 0;
}

/** Settled outcomes take precedence; live, played-final or abandoned fixtures establish progress. */
export function slipProgress(outcome: Result, fixtures: readonly Leg[], asOf: number) {
  let live = Infinity, upcoming = Infinity, next = Infinity, settled = 0, started = false;
  for (const { status, kickoff, finalAt } of fixtures) {
    settled = Math.max(settled, finalAt ?? 0);
    if (status === "live") { started = true; live = Math.min(live, kickoff ?? Number.MAX_SAFE_INTEGER); }
    else if (playedFinalFixtureStatuses.some(finalStatus => finalStatus === status) || status === "abandoned") started = true;
    else if (kickoff !== null && kickoff > asOf) {
      if (status === "scheduled") upcoming = Math.min(upcoming, kickoff);
      else if (status === "postponed" || status === "unknown") next = Math.min(next, kickoff);
    }
  }
  if (outcome !== "pending") return { priority: 3, time: -settled, status: outcome };
  if (started) return { priority: 0, time: live < Infinity ? live : -settled, status: "in-progress" as const };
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
