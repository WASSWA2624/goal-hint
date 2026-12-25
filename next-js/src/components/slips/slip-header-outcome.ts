import type { SlipResultView } from "../../domain/slip-snapshot.ts";
import type { BuiltSlip } from "../../domain/slip-builder.ts";
import { slipMatchStateForSelection, type SlipMatchState } from "../../domain/slip-match-state.ts";
import { slipOutcome } from "../../domain/slip-outcome.ts";
import { slipStatus, type SlipStatus } from "../../domain/slip-status.ts";

/** The header follows the same original-cycle observations as its rows. Scores alone never settle a slip. */
export function slipHeaderOutcome(slip: BuiltSlip, results?: SlipResultView["results"], states?: readonly SlipMatchState[],
  fallback: SlipResultView["outcome"] = "pending"): SlipResultView["outcome"] {
  if (!slip.selections.length || results === undefined && !states?.length) return fallback;
  const byFixture = new Map(results?.map((result) => [result.fixtureId, result]));
  return slipOutcome(slip.selections.map((selection) => {
    const state = slipMatchStateForSelection(selection, states);
    return state ? { fixtureId: selection.fixtureId, home: null, away: null, outcome: state.outcome }
      : byFixture.get(selection.fixtureId) ?? null;
  }));
}

/** Presentation progress follows the same observations and original-selection binding as the settled result. */
export function slipHeaderState(slip: BuiltSlip, results?: SlipResultView["results"], states?: readonly SlipMatchState[],
  fallbackOutcome: SlipResultView["outcome"] = "pending", fallbackStatus?: SlipStatus, preMatchExpired = false, published = false) {
  const outcome = fallbackOutcome !== "pending" ? fallbackOutcome : slipHeaderOutcome(slip, results, states, fallbackOutcome);
  // Published cards use the same progress that ranked the feed, including finished + upcoming legs.
  const observedStatus = slipStatus(slip, states, outcome, fallbackStatus);
  const status = published && fallbackStatus && outcome === fallbackOutcome && observedStatus !== "in-progress"
    ? fallbackStatus : observedStatus;
  return { outcome, status: preMatchExpired && status === "not-started" ? "pending" as const : status };
}
