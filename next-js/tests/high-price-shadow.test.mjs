import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultHighPriceShadowPolicy,
  evaluateHighPriceShadow,
  highPriceShadowFeatureFlag,
  highPriceShadowEnabled,
} from "../src/domain/high-price-shadow.ts";

const candidate = (changes = {}) => ({
  marketKey: "goal:full-time:totals:total:3.5:binary",
  selection: "over",
  probability: 0.98,
  sampleSize: 100,
  wins: 98,
  decimalOdds: "2.50",
  evidence: {
    evaluationKind: "out-of-sample-holdout",
    evaluationId: "holdout-2026-01",
    modelVersion: "local-goals-v2",
    calibrationVersion: "calibration-v3",
    marketKey: "goal:full-time:totals:total:3.5:binary",
    selection: "over",
    probabilityBandMinimum: 0.9,
    probabilityBandMaximum: 1,
    oddsBandMinimum: "2.00",
    oddsBandMaximum: "3.00",
    sampleStartedAt: "2025-01-01T00:00:00Z",
    sampleEndedAt: "2025-12-01T00:00:00Z",
    quoteId: "quote-123",
    quoteSource: "bookmaker-1",
    quoteCapturedAt: "2026-01-01T12:00:00Z",
    kickoffAt: "2026-01-02T12:00:00Z",
  },
  ...changes,
});

test("high-price shadow is default-off and cannot publish a production pick", () => {
  assert.equal(highPriceShadowEnabled({ environment: {} }), false);
  assert.equal(highPriceShadowEnabled({ environment: { [highPriceShadowFeatureFlag]: "true" } }), true);
  const result = evaluateHighPriceShadow([candidate()]);
  assert.equal(result.enabled, false);
  assert.equal(result.selected, null);
});

test("high-price shadow applies the accuracy gate and values candidates at conservative probability", () => {
  const result = evaluateHighPriceShadow([
    candidate(),
    candidate({ marketKey: "goal:full-time:btts", selection: "yes", probability: 0.99,
      wins: 96, decimalOdds: "2.00",
      evidence: { ...candidate().evidence, marketKey: "goal:full-time:btts", selection: "yes" } }),
  ], { enabled: true });
  assert.equal(result.selected.marketKey, candidate().marketKey);
  assert.ok(result.selected.expectedNetReturn > 0);
  assert.ok(result.selected.probabilityLowerBound >= 0.85);
  assert.equal(result.selected.expectedNetReturn, result.selected.probabilityLowerBound * 2.5 - 1);
  assert.notEqual(result.selected.expectedNetReturn, candidate().probability * 2.5 - 1);
  assert.equal(result.selected.rankScore, result.selected.expectedNetReturn);
});

test("high-price shadow enforces expected value using the conservative probability bound", () => {
  const result = evaluateHighPriceShadow([
    candidate({ decimalOdds: "2.00" }),
  ], {
    enabled: true,
    policy: { ...defaultHighPriceShadowPolicy, minimumExpectedNetReturn: 0.9 },
  });
  assert.equal(result.selected, null);
  assert.equal(result.exclusions[0].reason, "negative-or-insufficient-value");
});

test("high-price shadow excludes out-of-band odds, weak holdout accuracy and undersized samples", () => {
  const result = evaluateHighPriceShadow([
    candidate({ decimalOdds: "1.50" }),
    candidate({ wins: 90 }),
    candidate({ probability: 0.84, wins: 100,
      evidence: { ...candidate().evidence, probabilityBandMinimum: 0.8 } }),
    candidate({ sampleSize: 99 }),
  ], { enabled: true });
  assert.equal(result.selected, null);
  assert.ok(result.exclusions.some(({ reason }) => reason === "odds-outside-high-price-band"));
  assert.ok(result.exclusions.some(({ reason }) => reason === "below-calibrated-confidence"));
  assert.ok(result.exclusions.filter(({ reason }) => reason === "below-calibrated-confidence").length >= 2);
  assert.ok(result.exclusions.some(({ reason }) => reason === "insufficient-or-mismatched-calibration-evidence"));
});

test("high-price shadow requires matching holdout scope and strictly prior quote evidence", () => {
  const result = evaluateHighPriceShadow([
    candidate({ evidence: { ...candidate().evidence, selection: "under" } }),
    candidate({ evidence: { ...candidate().evidence, quoteCapturedAt: "2026-01-02T12:00:00Z" } }),
    candidate({ evidence: { ...candidate().evidence, evaluationKind: "in-sample" } }),
    candidate({ evidence: { ...candidate().evidence, probabilityBandMinimum: 0.99 } }),
  ], { enabled: true });
  assert.equal(result.selected, null);
  assert.equal(result.exclusions.length, 4);
  assert.ok(result.exclusions.every(({ reason }) => reason === "invalid-or-unverified-evidence"
    || reason === "insufficient-or-mismatched-calibration-evidence"));
});

test("policy cannot weaken the minimum holdout sample, accuracy or value safeguards", () => {
  assert.throws(() => evaluateHighPriceShadow([], {
    enabled: true,
    policy: { minimumSample: 20 },
  }));
  assert.throws(() => evaluateHighPriceShadow([], {
    enabled: true,
    policy: { minimumWilsonLowerBound: 0.5 },
  }));
  assert.throws(() => evaluateHighPriceShadow([], {
    enabled: true,
    policy: { minimumExpectedNetReturn: -0.1 },
  }));
});
