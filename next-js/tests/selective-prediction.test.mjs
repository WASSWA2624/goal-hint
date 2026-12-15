import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultSelectivePredictionPolicy,
  selectSelectivePredictionThreshold,
  thresholdCoverage,
  wilsonInterval,
} from "../src/domain/selective-prediction.ts";

test("Wilson intervals and coverage report high-confidence subsets", () => {
  const interval = wilsonInterval(85, 100, 1.96);
  assert.ok(interval.lower > 0.76 && interval.lower < 0.79);
  const observations = [
    { probability: 0.91, correct: true },
    { probability: 0.88, correct: true },
    { probability: 0.82, correct: false },
  ];
  assert.deepEqual(thresholdCoverage(observations, 0.85), {
    threshold: 0.85,
    samples: 2,
    wins: 2,
    accuracy: 1,
    coverage: 2 / 3,
    interval: wilsonInterval(2, 2, 1.96),
  });
});

test("selective threshold requires validation evidence and 85 percent lower Wilson bound", () => {
  const observations = Array.from({ length: 40 }, (_, index) => ({
    probability: 0.5 + index / 100,
    correct: index >= 10,
  }));
  assert.equal(selectSelectivePredictionThreshold([], defaultSelectivePredictionPolicy), null);
  const selected = selectSelectivePredictionThreshold(observations, {
    ...defaultSelectivePredictionPolicy,
    minimumSample: 20,
  });
  assert.ok(selected);
  assert.ok(selected.accuracy >= 0.85);
  assert.ok(selected.interval.lower >= 0.85);
});

test("unvalidated or sparse cohorts do not qualify a threshold", () => {
  const sparse = Array.from({ length: 10 }, () => ({ probability: 0.95, correct: true }));
  assert.equal(selectSelectivePredictionThreshold(sparse, defaultSelectivePredictionPolicy), null);
});
