import type { BuiltSlip } from "./slip-builder.ts";

export type SlipKickoffWindow = Readonly<{ start: number; end: number }>;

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
