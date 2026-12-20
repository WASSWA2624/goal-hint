export const predictionResults = ["won", "lost", "pending", "void", "cancelled"] as const;
export type PredictionResult = typeof predictionResults[number];
export const predictionResultFilters = [...predictionResults, "others"] as const;
export type PredictionResultFilter = typeof predictionResultFilters[number];

export function matchesPredictionResult(result: PredictionResult | "unavailable", filter: PredictionResultFilter): boolean {
  return filter === "others" ? result === "void" || result === "cancelled" : result === filter;
}

/** Outcome counts for an entire selected cohort, independent of visible pagination. */
export type PerformanceSummaryCounts = Readonly<{
  total: number;
  won: number;
  lost: number;
  pending: number;
  void?: number;
  cancelled?: number;
  unavailable?: number;
  pricedFallbacks?: number | undefined;
  /** Current official Best Picks already counted in Pending. */
  provisional?: number | undefined;
  filteredOut?: number;
}>;

/** Slip browsing compares settled results with each other and other outcomes with all slips. */
export function slipBrowsePercentage(counts: PerformanceSummaryCounts, result: PredictionResult): number {
  const denominator = result === "won" || result === "lost" ? counts.won + counts.lost : counts.total;
  return denominator ? (counts[result] ?? 0) / denominator : 0;
}

/** Predictions retain void outcomes; fixtures without a qualifying prediction are outside this denominator. */
export function predictedPerformanceSummary(counts: PerformanceSummaryCounts) {
  const total = counts.won + counts.lost + counts.pending + (counts.void ?? 0) + (counts.cancelled ?? 0);
  return { total, won: total > 0 ? counts.won / total : null,
    lost: total > 0 ? counts.lost / total : null, pending: total > 0 ? counts.pending / total : null };
}
