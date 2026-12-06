import { kickoffPriority } from "./kickoff-priority.ts";
import { isPlayedFinalStatus } from "./market-settlement.ts";
import type { BuiltSlip } from "./slip-builder.ts";
import { matchingSlipResult, type SlipResult } from "./slip-snapshot.ts";

export function slipKickoffPriority(slip: BuiltSlip, results: readonly SlipResult[], asOf: number) {
  let priority: number = kickoffPriority.other, progress = -1, finalAt = -1;
  for (const selection of slip.selections) {
    const result = matchingSlipResult(selection, results);
    const status = result?.status ?? "unknown";
    if (status === "live") {
      priority = kickoffPriority.live;
      const clock = result?.progress?.liveClock;
      const phase = clock?.phase === "penalties" ? 7 : clock?.phase === "extra-time" ? 6
        : clock?.phase === "break" ? 5 : clock?.phase === "second-half" ? 4
          : clock?.phase === "half-time" ? 3 : clock?.phase === "first-half" ? 2
            : clock?.phase === "interrupted" || clock?.phase === "suspended" ? 0 : 1;
      progress = Math.max(progress, phase * 1_000_000 + (clock?.minute ?? 0) * 1_000 + (clock?.stoppageMinutes ?? 0));
    } else if (!result?.completed && (status === "scheduled" || status === "unknown")) {
      priority = Math.min(priority, selection.kickoffAt <= asOf ? kickoffPriority.delayed : kickoffPriority.upcoming);
    } else if (isPlayedFinalStatus(status)) {
      priority = Math.min(priority, kickoffPriority.finished);
      finalAt = Math.max(finalAt, result?.firstFinalAt ?? -1);
    }
  }
  return { kickoff: Math.min(...slip.selections.map(({ kickoffAt }) => kickoffAt)), priority, progress, finalAt };
}

export type SlipKickoffRank = ReturnType<typeof slipKickoffPriority> & { rank: number; day: string; won: boolean };
export function orderSlipKickoffGroups<T extends SlipKickoffRank>(rows: readonly T[], wonFirst: boolean): T[] {
  const groups = new Map<string, { priority: number; finalAt: number }>();
  const key = (row: T) => `${wonFirst && row.won}:${row.kickoff}`;
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) {
      group.priority = Math.min(group.priority, row.priority);
      group.finalAt = Math.max(group.finalAt, row.finalAt);
    } else groups.set(key(row), { priority: row.priority, finalAt: row.finalAt });
  }
  return [...rows].sort((left, right) => {
    const a = groups.get(key(left))!, b = groups.get(key(right))!;
    return (wonFirst ? Number(right.won) - Number(left.won) : 0) || a.priority - b.priority
      || (a.priority === kickoffPriority.finished ? b.finalAt - a.finalAt || right.kickoff - left.kickoff : left.kickoff - right.kickoff)
      || left.priority - right.priority || right.progress - left.progress || right.finalAt - left.finalAt
      || right.day.localeCompare(left.day) || left.rank - right.rank;
  });
}
