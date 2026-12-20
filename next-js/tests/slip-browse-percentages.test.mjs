import assert from "node:assert/strict";
import { test } from "node:test";
import { slipBrowsePercentage } from "../src/domain/performance-summary.ts";

test("slip browsing compares settled outcomes and all other outcomes against their requested cohorts", () => {
  const counts = { total: 47, won: 13, lost: 29, pending: 4, void: 1, cancelled: 0 };
  assert.equal(slipBrowsePercentage(counts, "won"), 13 / 42);
  assert.equal(slipBrowsePercentage(counts, "lost"), 29 / 42);
  assert.equal(slipBrowsePercentage(counts, "pending"), 4 / 47);
  assert.equal(slipBrowsePercentage(counts, "void"), 1 / 47);
  assert.equal(slipBrowsePercentage(counts, "cancelled"), 0);
  for (const status of ["won", "lost", "pending", "void", "cancelled"])
    assert.equal(slipBrowsePercentage({ total: 0, won: 0, lost: 0, pending: 0 }, status), 0);
  assert.equal(slipBrowsePercentage({ total: 4, won: 0, lost: 0, pending: 4 }, "won"), 0);
});
