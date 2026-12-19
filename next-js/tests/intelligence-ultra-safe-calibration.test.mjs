import assert from "node:assert/strict";
import test from "node:test";
import { calibratedProbability, fitCalibration } from "../scripts/lib/ultra-safe-calibration.mjs";

const cohort = (probability, wins, samples = 50) =>
  Array.from({ length: samples }, (_, i) => ({ probability, won: i < wins }));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} differs from ${expected}`);

test("logistic calibration reproduces observed frequencies and the analytical two-group fit", () => {
  const rows = [...cohort(0.2, 20), ...cohort(0.8, 40)];
  const fit = fitCalibration(rows);
  assert.equal(fit.samples, 100);
  close(fit.intercept, Math.log(8 / 3) / 2);
  close(fit.slope, Math.log(6) / Math.log(16));
  close(calibratedProbability(fit, 0.2), 0.4);
  close(calibratedProbability(fit, 0.8), 0.8);
  close(fitCalibration(rows.reverse()).slope, fit.slope);
});

test("logistic calibration handles forecast boundaries and exactly five losses", () => {
  const fit = fitCalibration([...cohort(0, 46), ...cohort(1, 49)]);
  close(calibratedProbability(fit, 0), 0.92);
  close(calibratedProbability(fit, 1), 0.98);
  assert.ok(calibratedProbability(fit, 0.5) > 0.92);
});

test("sparse, constant, inverted and separated samples yield no fit", () => {
  for (const rows of [
    [],
    [...cohort(0.7, 35), ...cohort(0.9, 42, 49)],
    [...cohort(0.7, 47), ...cohort(0.9, 49)],
    [...cohort(0.7, 1), ...cohort(0.9, 3)],
    cohort(0.9, 80, 100),
    [...cohort(0.7, 40), ...cohort(0.9, 40)],
    [...cohort(0.7, 48), ...cohort(0.9, 30)],
    [...cohort(0.7, 0), ...cohort(0.9, 50)],
    [...cohort(0.7, 0), ...cohort(0.8, 25), ...cohort(0.9, 50)],
  ]) assert.equal(fitCalibration(rows), null);
});

test("invalid observations and untrusted model coefficients cannot produce probabilities", () => {
  const model = { intercept: 0, slope: 1 };
  for (const probability of [NaN, -0.1, 1.01, Infinity, null, "0.9"]) {
    assert.throws(() => fitCalibration([{ probability, won: true }]), RangeError);
    assert.throws(() => calibratedProbability(model, probability), RangeError);
  }
  assert.throws(() => fitCalibration([{ probability: 0.8, won: 1 }]), TypeError);
  assert.throws(() => fitCalibration(null), TypeError);
  for (const invalid of [null, { ...model, intercept: Infinity }, { ...model, slope: 0 }, { ...model, slope: NaN }])
    assert.throws(() => calibratedProbability(invalid, 0.9), TypeError);
});
