import { z } from "zod";

export const selectivePredictionPolicyVersion = "selective-prediction-v1";

export const selectivePredictionPolicySchema = z.strictObject({
  minimumAccuracy: z.number().finite().min(0).max(1),
  minimumCoverage: z.number().finite().min(0).max(1),
  minimumSample: z.number().int().positive(),
  confidenceZ: z.number().finite().positive(),
});

export type SelectivePredictionPolicy = Readonly<z.infer<typeof selectivePredictionPolicySchema>>;
export const defaultSelectivePredictionPolicy: SelectivePredictionPolicy = Object.freeze({
  minimumAccuracy: 0.85,
  minimumCoverage: 0.05,
  minimumSample: 20,
  confidenceZ: 1.96,
});

export type SelectiveObservation = Readonly<{ probability: number; correct: boolean }>;

export function wilsonInterval(successes: number, sample: number, z: number) {
  if (!Number.isInteger(successes) || successes < 0 || successes > sample || !Number.isInteger(sample) || sample < 1
    || !Number.isFinite(z) || z <= 0) throw new RangeError("Invalid Wilson interval input.");
  const probability = successes / sample;
  const denominator = 1 + z * z / sample;
  const center = (probability + z * z / (2 * sample)) / denominator;
  const margin = z * Math.sqrt(probability * (1 - probability) / sample + z * z / (4 * sample * sample)) / denominator;
  return { lower: Math.max(0, center - margin), upper: Math.min(1, center + margin) };
}

export function thresholdCoverage(observations: readonly SelectiveObservation[], threshold: number, confidenceZ = 1.96) {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError("Invalid confidence threshold.");
  const rows = observations.filter((row) => row.probability >= threshold);
  const successes = rows.filter((row) => row.correct).length;
  return {
    threshold,
    samples: rows.length,
    wins: successes,
    accuracy: rows.length ? successes / rows.length : null,
    coverage: observations.length ? rows.length / observations.length : null,
    interval: rows.length ? wilsonInterval(successes, rows.length, confidenceZ) : null,
  };
}

export function selectSelectivePredictionThreshold(
  validation: readonly SelectiveObservation[],
  policy: SelectivePredictionPolicy = defaultSelectivePredictionPolicy,
) {
  const parsed = selectivePredictionPolicySchema.parse(policy);
  if (!validation.length) return null;
  const thresholds = Array.from({ length: 91 }, (_, index) => 0.5 + index / 200);
  const candidates = thresholds.map((threshold) => thresholdCoverage(validation, threshold, parsed.confidenceZ))
    .filter((row) => row.samples >= parsed.minimumSample
      && (row.coverage ?? 0) >= parsed.minimumCoverage
      && (row.interval?.lower ?? 0) >= parsed.minimumAccuracy);
  if (!candidates.length) return null;
  return [...candidates].sort((left, right) =>
    (right.interval?.lower ?? 0) - (left.interval?.lower ?? 0)
    || (right.coverage ?? 0) - (left.coverage ?? 0)
    || right.accuracy! - left.accuracy!
    || right.threshold - left.threshold)[0];
}
