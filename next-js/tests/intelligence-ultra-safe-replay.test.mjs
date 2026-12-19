import assert from "node:assert/strict";
import test from "node:test";
import { evidenceFingerprint } from "../src/server/evidence/evidence-input.ts";
import { replayUltraSafe } from "../scripts/lib/ultra-safe-replay.mjs";

function row(id, date, probability, won, modelVersion = "first") {
  const kickoff = Date.parse(date + "T15:00:00Z");
  return {
    id, date, competition: "league", modelVersion, leadMinutes: 60,
    decisionAt: kickoff - 3_600_000, verifiedAt: kickoff + 7_200_000,
    official: { market: "home", won: false, probability: 0.75, odds: "1.3" },
    replay: {
      highest: { market: "total", won, probability, odds: "1.0285" },
      shortest: { market: "away", won: true, probability: 0.7, odds: "1.01" },
    },
  };
}

const fitThrough = "2026-12-10", testFrom = "2026-12-12", testThrough = "2026-12-13";
function archive() {
  const training = Array.from({ length: 100 }, (_, i) =>
    row("fit-" + i, fitThrough, i < 50 ? 0.8 : 0.96, i < 40 || (i >= 50 && i < 99)));
  const missing = row("missing", testFrom, 0.99, true);
  missing.replay = null;
  return { version: "ultra-safe-replay-v1", policy: "local-featured-pre-match-v9", fitThrough, testFrom, testThrough,
    rows: [...training, row("gap", "2026-12-11", 0.97, false), row("win", testFrom, 0.96, true),
      row("loss", testFrom, 0.96, false), row("low", testFrom, 0.8, true), missing,
      row("new", testThrough, 0.96, true, "second"), row("last", testThrough, 0.96, true)] };
}
const run = bundle => replayUltraSafe(bundle, evidenceFingerprint(bundle));

test("paired metrics separate missing quotes, abstentions and model changes with exact unit returns", () => {
  const report = run(archive());
  assert.equal(report.productionQualified, false);
  assert.equal(report.publicationAuthorized, false);
  assert.equal(report.publicClaimAuthorized, false);
  assert.equal(report.split.gap, 1);
  assert.equal(report.official.samples, 6);
  assert.equal(report.matchedOfficial.samples, 5);
  assert.equal(report.frozen.model.samples, 100);
  assert.equal(report.frozen.candidate.samples, 4);
  assert.equal(report.frozen.candidate.wins, 3);
  assert.equal(report.frozen.candidate.netUnits, -0.9145);
  assert.equal(report.frozen.candidate.returnRate, -0.9145 / 4);
  assert.equal(report.frozen.officialOnSameFixtures.netUnits, -4);
  assert.equal(report.frozen.shortestOnSameFixtures.netUnits, 0.04);
  assert.equal(report.walkForward.calibration.raw.samples, 4);
  assert.equal(report.walkForward.calibration.adjusted.samples, 4);
  assert.equal(report.walkForward.candidate.samples, 3);
  assert.equal(report.walkForward.belowThreshold, 1);
  assert.equal(report.walkForward.unavailable, 1);
  assert.equal(report.walkForward.coverage, 3 / 5);
  const second = report.byModel.find(group => group.modelVersion === "second");
  assert.equal(second.walkForward.candidate.hitRate, null);
  assert.equal(second.walkForward.candidate.interval95, null);
  assert.equal(second.walkForward.candidate.returnRate, null);
});

test("a label at the first decision cannot train that day's models, even when rows arrive out of order", () => {
  const bundle = archive();
  bundle.rows[0].verifiedAt = bundle.rows.find(r => r.id === "win").decisionAt;
  const report = run(bundle);
  assert.equal(report.split.trainingTooLate, 1);
  assert.equal(report.frozen.model, null);
  assert.equal(report.frozen.candidate.samples, 0);
  assert.equal(report.walkForward.fits[0].available, 99);
  assert.equal(report.walkForward.fits[0].model, null);
  // The late label and three matched outcomes from the first test day have matured.
  assert.equal(report.walkForward.fits[1].available, 103);
  assert.equal(report.walkForward.fits[1].model.samples, 103);
  bundle.rows.reverse();
  const reversed = run(bundle);
  assert.deepEqual(report.walkForward, reversed.walkForward);
});

test("current labels cannot influence selection, and missing replay evidence never becomes an invented pick", () => {
  const bundle = archive(), before = run(bundle);
  bundle.rows.find(r => r.id === "win").replay.highest.won = false;
  const after = run(bundle);
  assert.deepEqual(before.frozen.model, after.frozen.model);
  assert.deepEqual(before.walkForward.fits[0], after.walkForward.fits[0]);
  assert.equal(before.byDay[0].walkForward.candidate.samples, after.byDay[0].walkForward.candidate.samples);
  assert.equal(before.byDay[0].walkForward.candidate.wins, after.byDay[0].walkForward.candidate.wins + 1);
  for (const record of bundle.rows) record.replay = null;
  const empty = run(bundle);
  assert.equal(empty.split.unmatched, 6);
  assert.equal(empty.frozen.coverage, null);
  assert.equal(empty.walkForward.candidate.samples, 0);
});

test("reject changed archives, duplicate rows, overlapping splits, invalid timing and conflicting prices or grades", () => {
  assert.throws(() => replayUltraSafe(archive(), "0".repeat(64)), /fingerprint/);
  for (const mutate of [
    bundle => bundle.rows.push(bundle.rows[0]),
    bundle => { bundle.fitThrough = testFrom; },
    bundle => { bundle.rows[0].verifiedAt = bundle.rows[0].decisionAt; },
    bundle => { bundle.rows[0].date = testFrom; },
    bundle => { bundle.rows[0].official.odds = "1.001"; },
    bundle => { bundle.rows[0].replay.highest.probability = 0.6; },
    bundle => { bundle.rows[0].replay.shortest = { ...bundle.rows[0].replay.highest, won: false }; },
    bundle => { bundle.rows[0].official.won = null; },
  ]) {
    const bundle = archive();
    mutate(bundle);
    assert.throws(() => run(bundle));
  }
});

test("a rounded lead at the midnight boundary stays on the correct match day", () => {
  const bundle = archive();
  const item = bundle.rows.find(r => r.id === "win");
  item.decisionAt = Date.parse(testFrom + "T23:53:30Z");
  item.leadMinutes = 6;
  item.verifiedAt = Date.parse(testThrough + "T02:05:00Z");
  assert.equal(run(bundle).split.matched, 5);
});
