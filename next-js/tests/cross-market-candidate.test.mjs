import assert from "node:assert/strict";
import test from "node:test";
import {
  crossMarketCandidateFeatureFlag,
  crossMarketCandidateEnabled,
  defaultCrossMarketCandidatePolicy,
  evaluateCrossMarketCandidates,
} from "../src/domain/cross-market-candidate.ts";

const kickoffAt = Date.UTC(2026, 11, 20, 18);
const decisionAt = kickoffAt - 60 * 60 * 1000;
const fixtureId = "cross-market-fixture";
const resultTotal = "goal:full-time:combination:result:total:2.5";
const settlement = (win) => ({ win, loss: 1 - win, push: 0, "half-win": 0, "half-loss": 0 });

const outcome = (selection, probability, confidence = 70, marketKey = resultTotal) => ({
  marketKey, selection, winProbability: probability, unrepresentedProbability: 0,
  confidence, modelVersion: "local-goal-test-v1", calibrationVersion: null,
  settlementProbabilities: settlement(probability),
});

const quote = (selection, decimal) => ({
  betId: 25, betName: "Result/Total Goals",
  observedAt: decisionAt - 1000, checkedAt: decisionAt - 500,
  providerUpdatedAt: null, snapshotId: "a".repeat(64), receiptId: "b".repeat(64),
  values: [{ label: selection, odd: decimal }],
});

const quotes = (offers) => ({
  fixtureId, kickoffAt, checkedAt: decisionAt - 500,
  provenance: "historical-pre-match",
  bookmakers: offers.map(({ bookmakerId = 8, offer }) => ({
    bookmakerId, bookmakerName: `Bookmaker ${bookmakerId}`, offers: [offer],
  })),
});

test("the candidate strategy is default-off and never publishes an offline result", () => {
  assert.equal(crossMarketCandidateEnabled({ environment: {} }), false);
  assert.equal(crossMarketCandidateEnabled({ environment: { [crossMarketCandidateFeatureFlag]: "false" } }), false);
  assert.equal(crossMarketCandidateEnabled({ environment: { [crossMarketCandidateFeatureFlag]: "true" } }), true);
  const result = evaluateCrossMarketCandidates({
    fixtureId, kickoffAt, decisionAt, outcomes: [outcome("home-over", 0.58)],
    quotes: quotes([{ offer: quote("Home/Over 2.5", "2.20") }]), quotesPermitted: true,
  });
  assert.equal(result.enabled, false);
  assert.equal(result.selected, null);
  assert.deepEqual(result.alternatives, []);
});

test("exact result/total offers are ranked with reliability and value, but duplicate outcomes use one exact book", () => {
  const result = evaluateCrossMarketCandidates({
    fixtureId, kickoffAt, decisionAt, enabled: true,
    outcomes: [
      outcome("home-over", 0.58, 70),
      outcome("away-under", 0.72, 80),
      outcome("draw-under", 0.45, 90),
    ],
    quotes: quotes([
      { offer: quote("Home/Over 2.5", "2.20") },
      { bookmakerId: 9, offer: quote("Away/Under 2.5", "1.45") },
      { bookmakerId: 10, offer: quote("Away/Under 2.5", "1.52") },
    ]),
    quotesPermitted: true,
  });
  assert.equal(result.selected.selection, "away-under");
  assert.equal(result.alternatives.length, 2);
  assert.equal(result.alternatives[0].decimalOdds, "1.52");
  assert.ok(result.alternatives.every((candidate) => candidate.quote.snapshotId === "a".repeat(64)));
  assert.ok(result.exclusions.some(({ reason }) => reason === "below-win-probability-floor"));
});

test("missing, stale, unmapped, low-confidence and excessive-tail candidates abstain", () => {
  const base = {
    fixtureId, kickoffAt, decisionAt, enabled: true, quotesPermitted: true,
  };
  const missing = evaluateCrossMarketCandidates({
    ...base, outcomes: [outcome("home-over", 0.58)], quotes: null,
  });
  assert.deepEqual(missing.exclusions.map(({ reason }) => reason), ["no-verified-odds"]);

  const stale = evaluateCrossMarketCandidates({
    ...base,
    outcomes: [outcome("home-over", 0.58)],
    quotes: quotes([{ offer: {
      ...quote("Home/Over 2.5", "2.20"),
      observedAt: decisionAt - defaultCrossMarketCandidatePolicy.quoteFreshnessMs - 1,
      checkedAt: decisionAt - defaultCrossMarketCandidatePolicy.quoteFreshnessMs,
    } }]),
  });
  assert.deepEqual(stale.exclusions.map(({ reason }) => reason), ["no-exact-quote"]);

  const lowConfidence = evaluateCrossMarketCandidates({
    ...base,
    outcomes: [outcome("home-over", 0.58, 49)],
    quotes: quotes([{ offer: quote("Home/Over 2.5", "2.20") }]),
  });
  assert.equal(lowConfidence.exclusions[0].reason, "below-evidence-floor");

  const tail = evaluateCrossMarketCandidates({
    ...base,
    outcomes: [{ ...outcome("home-over", 0.58), unrepresentedProbability: 1e-5 }],
    quotes: quotes([{ offer: quote("Home/Over 2.5", "2.20") }]),
  });
  assert.equal(tail.exclusions[0].reason, "excessive-unrepresented-score-mass");

  const unmapped = evaluateCrossMarketCandidates({
    ...base,
    outcomes: [outcome("home-over", 0.58, 70, "goal:full-time:unknown")],
    quotes: quotes([{ offer: quote("Home/Over 2.5", "2.20") }]),
  });
  assert.equal(unmapped.exclusions[0].reason, "no-verified-price-binding");
});
