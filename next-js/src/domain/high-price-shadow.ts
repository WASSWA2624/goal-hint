import { z } from "zod";
import { parseDecimalOdds } from "./odds.ts";
import { wilsonInterval } from "./selective-prediction.ts";

export const highPriceShadowPolicyVersion = "high-price-shadow-v2";
export const highPriceShadowFeatureFlag = "GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED";

const minimumHighPriceScaled = 20_000n;
const maximumHighPriceScaled = 2_000_000n;
const instantSchema = z.iso.datetime({ offset: true });

export const highPriceShadowPolicySchema = z.strictObject({
  minimumDecimalOdds: z.string().refine((value) => {
    const odds = parseDecimalOdds(value);
    return odds !== null && odds.scaled >= minimumHighPriceScaled;
  }),
  maximumDecimalOdds: z.string().refine((value) => {
    const odds = parseDecimalOdds(value);
    return odds !== null && odds.scaled <= maximumHighPriceScaled;
  }),
  minimumSample: z.number().int().min(100),
  confidenceZ: z.number().finite().min(1.96),
  minimumWilsonLowerBound: z.number().finite().min(0.85).max(1),
  minimumExpectedNetReturn: z.number().finite().min(0).max(1),
}).superRefine((policy, context) => {
  const minimum = parseDecimalOdds(policy.minimumDecimalOdds);
  const maximum = parseDecimalOdds(policy.maximumDecimalOdds);
  if (minimum && maximum && minimum.scaled > maximum.scaled) {
    context.addIssue({ code: "custom", path: ["maximumDecimalOdds"], message: "Must not be below the minimum odds." });
  }
});

export type HighPriceShadowPolicy = Readonly<z.infer<typeof highPriceShadowPolicySchema>>;
export const defaultHighPriceShadowPolicy: HighPriceShadowPolicy = Object.freeze({
  minimumDecimalOdds: "2.00",
  maximumDecimalOdds: "200.00",
  minimumSample: 100,
  confidenceZ: 1.96,
  minimumWilsonLowerBound: 0.85,
  minimumExpectedNetReturn: 0,
});

const highPriceShadowEvidenceSchema = z.strictObject({
  evaluationKind: z.literal("out-of-sample-holdout"),
  evaluationId: z.string().trim().min(1),
  modelVersion: z.string().trim().min(1),
  calibrationVersion: z.string().trim().min(1),
  marketKey: z.string().trim().min(1),
  selection: z.string().trim().min(1),
  probabilityBandMinimum: z.number().finite().min(0).max(1),
  probabilityBandMaximum: z.number().finite().min(0).max(1),
  oddsBandMinimum: z.string().refine((value) => parseDecimalOdds(value) !== null),
  oddsBandMaximum: z.string().refine((value) => parseDecimalOdds(value) !== null),
  sampleStartedAt: instantSchema,
  sampleEndedAt: instantSchema,
  quoteId: z.string().trim().min(1),
  quoteSource: z.string().trim().min(1),
  quoteCapturedAt: instantSchema,
  kickoffAt: instantSchema,
}).superRefine((evidence, context) => {
  if (evidence.probabilityBandMinimum > evidence.probabilityBandMaximum) {
    context.addIssue({ code: "custom", path: ["probabilityBandMaximum"], message: "Must not be below the minimum probability." });
  }
  const oddsMinimum = parseDecimalOdds(evidence.oddsBandMinimum);
  const oddsMaximum = parseDecimalOdds(evidence.oddsBandMaximum);
  if (oddsMinimum && oddsMaximum && oddsMinimum.scaled > oddsMaximum.scaled) {
    context.addIssue({ code: "custom", path: ["oddsBandMaximum"], message: "Must not be below the minimum odds." });
  }
  const sampleStartedAt = Date.parse(evidence.sampleStartedAt);
  const sampleEndedAt = Date.parse(evidence.sampleEndedAt);
  const quoteCapturedAt = Date.parse(evidence.quoteCapturedAt);
  const kickoffAt = Date.parse(evidence.kickoffAt);
  if (!(sampleStartedAt < sampleEndedAt && sampleEndedAt < quoteCapturedAt && quoteCapturedAt < kickoffAt)) {
    context.addIssue({ code: "custom", path: ["quoteCapturedAt"], message: "Calibration evidence, quote and kickoff must be strictly chronological." });
  }
});

export type HighPriceShadowObservation = Readonly<{
  marketKey: string;
  selection: string;
  probability: number;
  sampleSize: number;
  wins: number;
  decimalOdds: string;
  unrepresentedProbability?: number;
  evidence: Readonly<z.infer<typeof highPriceShadowEvidenceSchema>>;
}>;

export type HighPriceShadowCandidate = HighPriceShadowObservation & Readonly<{
  expectedNetReturn: number;
  probabilityLowerBound: number;
  rankScore: number;
}>;

const highPriceShadowObservationSchema = z.strictObject({
  marketKey: z.string().trim().min(1),
  selection: z.string().trim().min(1),
  probability: z.number().finite().min(0).max(1),
  sampleSize: z.number().int().positive(),
  wins: z.number().int().nonnegative(),
  decimalOdds: z.string().refine((value) => parseDecimalOdds(value) !== null),
  unrepresentedProbability: z.number().finite().min(0).max(1).optional(),
  evidence: highPriceShadowEvidenceSchema,
});

export function highPriceShadowEnabled(input: Readonly<{ environment?: Readonly<Record<string, string | undefined>> }> = {}) {
  return (input.environment?.[highPriceShadowFeatureFlag]
    ?? (typeof process !== "undefined" ? process.env[highPriceShadowFeatureFlag] : undefined)
    ?? "false").trim().toLowerCase() === "true";
}

export function evaluateHighPriceShadow(
  observations: readonly HighPriceShadowObservation[],
  input: Readonly<{ enabled?: boolean; policy?: HighPriceShadowPolicy }> = {},
) {
  const policy = highPriceShadowPolicySchema.parse(input.policy ?? defaultHighPriceShadowPolicy);
  const enabled = input.enabled ?? highPriceShadowEnabled();
  if (!enabled) return { enabled: false, selected: null, candidates: [] as HighPriceShadowCandidate[], exclusions: [] };
  const minimum = parseDecimalOdds(policy.minimumDecimalOdds)!;
  const maximum = parseDecimalOdds(policy.maximumDecimalOdds)!;
  const candidates: HighPriceShadowCandidate[] = [];
  const exclusions: { marketKey: string; selection: string; reason: string }[] = [];

  for (const observation of observations) {
    const add = (reason: string) => { exclusions.push({ marketKey: observation.marketKey, selection: observation.selection, reason }); };
    const parsedObservation = highPriceShadowObservationSchema.safeParse(observation);
    if (!parsedObservation.success) {
      add("invalid-or-unverified-evidence"); continue;
    }
    const verifiedObservation = parsedObservation.data;
    const odds = parseDecimalOdds(verifiedObservation.decimalOdds);
    if (!odds || odds.scaled < minimum.scaled || odds.scaled > maximum.scaled) {
      add("odds-outside-high-price-band"); continue;
    }
    const evidence = verifiedObservation.evidence;
    const evidenceOddsMinimum = parseDecimalOdds(evidence.oddsBandMinimum)!;
    const evidenceOddsMaximum = parseDecimalOdds(evidence.oddsBandMaximum)!;
    if (verifiedObservation.sampleSize < policy.minimumSample
      || verifiedObservation.wins > verifiedObservation.sampleSize
      || (verifiedObservation.unrepresentedProbability ?? 0) > 1e-6
      || evidence.marketKey !== verifiedObservation.marketKey
      || evidence.selection !== verifiedObservation.selection
      || verifiedObservation.probability < evidence.probabilityBandMinimum
      || verifiedObservation.probability > evidence.probabilityBandMaximum
      || odds.scaled < evidenceOddsMinimum.scaled
      || odds.scaled > evidenceOddsMaximum.scaled) {
      add("insufficient-or-mismatched-calibration-evidence"); continue;
    }
    const interval = wilsonInterval(verifiedObservation.wins, verifiedObservation.sampleSize, policy.confidenceZ);
    const probabilityLowerBound = Math.min(interval.lower, verifiedObservation.probability);
    if (interval.lower < policy.minimumWilsonLowerBound || probabilityLowerBound < policy.minimumWilsonLowerBound) {
      add("below-calibrated-confidence"); continue;
    }
    const decimalOdds = Number(odds.scaled) / 10_000;
    const expectedNetReturn = probabilityLowerBound * decimalOdds - 1;
    if (expectedNetReturn <= policy.minimumExpectedNetReturn) {
      add("negative-or-insufficient-value"); continue;
    }
    candidates.push({
      marketKey: verifiedObservation.marketKey,
      selection: verifiedObservation.selection,
      probability: verifiedObservation.probability,
      sampleSize: verifiedObservation.sampleSize,
      wins: verifiedObservation.wins,
      decimalOdds: verifiedObservation.decimalOdds,
      evidence: verifiedObservation.evidence,
      ...(verifiedObservation.unrepresentedProbability === undefined
        ? {} : { unrepresentedProbability: verifiedObservation.unrepresentedProbability }),
      expectedNetReturn,
      probabilityLowerBound,
      rankScore: expectedNetReturn,
    });
  }
  candidates.sort((left, right) =>
    right.expectedNetReturn - left.expectedNetReturn
    || right.probabilityLowerBound - left.probabilityLowerBound
    || left.marketKey.localeCompare(right.marketKey)
    || left.selection.localeCompare(right.selection));
  return { enabled: true, selected: candidates[0] ?? null, candidates, exclusions };
}
