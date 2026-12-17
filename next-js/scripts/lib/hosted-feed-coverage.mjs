const periods = ["yesterday", "today"];
const bestSlipBrowseBands = ["5-10", "10-20", "20-50", "above-50", "2-5"];

/** Probe real public cohorts in every supported browse band without relaxing the populated-feed gate. */
export const productionBestSlipsCoverageAlternatives = Object.freeze(periods.flatMap(period =>
  bestSlipBrowseBands.map(oddsBand => [
    `best-slips-${period}-${oddsBand}`,
    new URLSearchParams({ period, status: "all", oddsBand }).toString(),
  ]),
));
