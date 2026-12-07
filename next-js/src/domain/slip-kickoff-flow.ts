import type { BuiltSlip } from "./slip-builder.ts";

export type SlipKickoffWindow = Readonly<{ start: number; end: number }>;
export const slipKickoffIntervalMs = 30 * 60_000;

export function slipKickoffWindowStart(kickoffAt: number, origin = 0): number {
  return origin + Math.floor((kickoffAt - origin) / slipKickoffIntervalMs) * slipKickoffIntervalMs;
}

export function groupSlipKickoffs<T>(items: readonly T[], kickoffAt: (item: T) => number, origin = 0): Map<number, T[]> {
  const windows = new Map<number, T[]>();
  for (const item of items) {
    const start = slipKickoffWindowStart(kickoffAt(item), origin);
    const group = windows.get(start);
    if (group) group.push(item);
    else windows.set(start, [item]);
  }
  return windows;
}

/** Built slip legs are already in kickoff order. */
export function slipKickoffWindow(slip: BuiltSlip): SlipKickoffWindow {
  return { start: slip.selections[0]!.kickoffAt, end: slip.selections.at(-1)!.kickoffAt };
}

export function compareKickoffWindows(left: SlipKickoffWindow, right: SlipKickoffWindow): number {
  return left.start - right.start || left.end - right.end;
}

/** Total time in the windows beyond their union. Joining at one kickoff adds no overlap. */
export function kickoffOverlap(windows: readonly SlipKickoffWindow[]): number {
  let end = -Infinity, overlap = 0;
  for (const window of [...windows].sort(compareKickoffWindows)) {
    overlap += Math.max(0, Math.min(end, window.end) - window.start);
    end = Math.max(end, window.end);
  }
  return overlap;
}
