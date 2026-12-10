import type { FixtureSnapshot } from "./fixture-snapshot.ts";
import { compareFixtureVersions } from "./fixture-version.ts";
import { predictionRunOrder } from "./prediction-run-order.ts";

/** Versions order whole snapshots; cycle/reference checks also reject malformed regressions. */
export function fixtureAdvance(previous: FixtureSnapshot, next: FixtureSnapshot): -1 | 0 | 1 {
  if (next.fixtureId !== previous.fixtureId) throw new RangeError("Fixture identity changed.");
  const order = compareFixtureVersions(next.dataVersion, previous.dataVersion);
  if (order <= 0) return order;
  const oldCycle = previous.cycle, cycle = next.cycle;
  if (oldCycle && (!cycle || cycle.ordinal < oldCycle.ordinal || cycle.ordinal === oldCycle.ordinal && next.cycleId !== previous.cycleId)) return -1;
  if (next.cycleId === previous.cycleId && oldCycle && cycle) {
    if (oldCycle.state === "void" && cycle.state !== "void" || oldCycle.state === "closed" && cycle.state === "open") return -1;
    if (oldCycle.state === "closed" && previous.forecast?.revisionId !== next.forecast?.revisionId) return -1;
    if (previous.forecast && (!next.forecast || next.forecast.publishedAt < previous.forecast.publishedAt)) return -1;
    const sequence = previous.forecast?.runSequence, incoming = next.forecast?.runSequence;
    if (sequence && (!incoming || predictionRunOrder(BigInt(incoming)) < predictionRunOrder(BigInt(sequence)) || incoming === sequence &&
        next.forecast?.revisionId !== previous.forecast?.revisionId)) return -1;
  }
  return order;
}

/** Observation/job metadata can change without a material fixture-version bump.
 * Its enclosing read clock is checked by the caller; forecast content stays atomic. */
export function mergeFixtureObservation<T extends FixtureSnapshot>(previous: T, next: T): T {
  if (!!(previous.forecast && "gated" in previous.forecast) !== !!(next.forecast && "gated" in next.forecast)) return next;
  if (next.cycleId !== previous.cycleId || next.forecast?.revisionId !== previous.forecast?.revisionId ||
      next.forecast?.runId !== previous.forecast?.runId) return previous;
  return { ...previous, syncedAt: next.syncedAt !== null && (previous.syncedAt === null || next.syncedAt >= previous.syncedAt)
    ? next.syncedAt : previous.syncedAt, partialCoverage: next.partialCoverage, update: next.update,
    availabilityMessage: next.availabilityMessage,
    ...(next.phaseScores ? { phaseScores: next.phaseScores } : {}),
    // Prices (052) are observation fields: they change without a fixture version bump.
    ...(next.prices === undefined ? {} : { prices: next.prices }),
    ...("marketOdds" in previous || "marketOdds" in next ? { marketOdds: next.marketOdds ?? null } : {}),
    ...("featuredPrediction" in previous || "featuredPrediction" in next ? { featuredPrediction: next.featuredPrediction } : {}),
    ...("featuredDecisionFrozen" in previous || "featuredDecisionFrozen" in next ? { featuredDecisionFrozen: next.featuredDecisionFrozen ?? null } : {}),
    ...("filteredPrediction" in previous || "filteredPrediction" in next ? { filteredPrediction: next.filteredPrediction } : {}),
    ...("matchesForecastSettlement" in previous || "matchesForecastSettlement" in next ? { matchesForecastSettlement: next.matchesForecastSettlement } : {}),
    ...("baselinePrediction" in previous || "baselinePrediction" in next ? { baselinePrediction: next.baselinePrediction } : {}),
    ...("retrospective" in previous || "retrospective" in next ? { retrospective: next.retrospective ?? null } : {}),
    ...("retrospectiveSuppression" in previous || "retrospectiveSuppression" in next ? { retrospectiveSuppression: next.retrospectiveSuppression ?? null } : {}),
    forecast: previous.forecast && { ...previous.forecast, updateDelayed: next.forecast?.updateDelayed } };
}
