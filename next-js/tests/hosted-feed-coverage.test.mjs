import assert from "node:assert/strict";
import test from "node:test";
import { productionBestSlipsCoverageAlternatives } from "../scripts/lib/hosted-feed-coverage.mjs";

test("production Best Slips coverage checks both reporting periods across every public band", () => {
  const views = productionBestSlipsCoverageAlternatives.map(([name, query]) => {
    const parameters = new URLSearchParams(query);
    return { name, period: parameters.get("period"), status: parameters.get("status"), oddsBand: parameters.get("oddsBand") };
  });
  assert.deepEqual(views, ["yesterday", "today"].flatMap(period => ["5-10", "10-20", "20-50", "above-50", "2-5"]
    .map(oddsBand => ({ name: `best-slips-${period}-${oddsBand}`, period, status: "all", oddsBand }))));
});

