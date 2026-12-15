import { z } from "zod";
import { modeledFeaturedReturn, inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding,
  type LocalFeaturedQuote, type LocalFeaturedBookmakerQuotes } from "./local-featured-decision.ts";
import { parseDecimalOdds } from "./odds.ts";

export const crossMarketCandidatePolicyVersion = "cross-market-candidate-v1";
export const crossMarketCandidateFeatureFlag = "GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED";

export const crossMarketCandidatePolicySchema = z.strictObject({
  minimumConfidence: z.number().int().min(0).max(100),
  minimumWinProbability: z.number().finite().min(0).max(1),
  maximumUnrepresentedProbability: z.number().finite().min(0).max(1),
  minimumDecimalOdds: z.string().refine((value) => parseDecimalOdds(value) !== null),
  reliabilityWeight: z.number().finite().min(0).max(1),
  minimumRiskAdjustedScore: z.number().finite().min(-1).max(1),
  quoteFreshnessMs: z.number().int().positive(),
});

export type CrossMarketCandidatePolicy = Readonly<z.infer<typeof crossMarketCandidatePolicySchema>>;
export const defaultCrossMarketCandidatePolicy: CrossMarketCandidatePolicy = Object.freeze({
  minimumConfidence: 50,
  minimumWinProbability: 0.5,
  maximumUnrepresentedProbability: 1e-6,
  minimumDecimalOdds: "1.10",
  reliabilityWeight: 0.65,
  minimumRiskAdjustedScore: 0,
  quoteFreshnessMs: 24 * 60 * 60 * 1000,
});

export type CrossMarketCandidateOutcome = Readonly<{
  marketKey: string;
  selection: string;
  winProbability: number;
  unrepresentedProbability?: number;
  confidence: number | null;
  modelVersion: string | null;
  calibrationVersion: string | null;
  settlementProbabilities: Readonly<{ win: number; loss: number; push: number; "half-win": number; "half-loss": number }>;
}>;

export type CrossMarketCandidateExclusion = Readonly<{ marketKey: string; selection: string; reason: string }>;
export type CrossMarketCandidate = Readonly<{
  marketKey: string;
  selection: string;
  probability: number;
  confidence: number;
  modelVersion: string;
  calibrationVersion: string | null;
  quote: LocalFeaturedQuote;
  decimalOdds: string;
  bookmakerId: number;
  bookmakerName: string | null;
  betId: number;
  betName: string;
  providerSelection: string;
  expectedNetReturn: string;
  riskAdjustedScore: number;
}>;

export type CrossMarketCandidateResult = Readonly<{
  version: typeof crossMarketCandidatePolicyVersion;
  policy: CrossMarketCandidatePolicy;
  enabled: false;
  selected: null;
  alternatives: readonly CrossMarketCandidate[];
  exclusions: readonly CrossMarketCandidateExclusion[];
}> | Readonly<{
  version: typeof crossMarketCandidatePolicyVersion;
  policy: CrossMarketCandidatePolicy;
  enabled: true;
  selected: CrossMarketCandidate | null;
  alternatives: readonly CrossMarketCandidate[];
  exclusions: readonly CrossMarketCandidateExclusion[];
}>;

export function crossMarketCandidateEnabled(input: Readonly<{ environment?: Readonly<Record<string, string | undefined>> }> = {}) {
  return (input.environment?.[crossMarketCandidateFeatureFlag]
    ?? (typeof process !== "undefined" ? process.env[crossMarketCandidateFeatureFlag] : undefined)
    ?? "false").trim().toLowerCase() === "true";
}

const validSettlement = (outcomes: CrossMarketCandidateOutcome["settlementProbabilities"], unrepresented: number) => {
  const values = [outcomes.win, outcomes.loss, outcomes.push, outcomes["half-win"], outcomes["half-loss"]];
  return unrepresented >= 0 && unrepresented <= 1 && values.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
    && Math.abs(values.reduce((sum, value) => sum + value, 0) + unrepresented - 1) <= 1e-12;
};

export function evaluateCrossMarketCandidates(input: Readonly<{
  fixtureId: string;
  kickoffAt: number;
  decisionAt: number;
  outcomes: readonly CrossMarketCandidateOutcome[];
  quotes: LocalFeaturedBookmakerQuotes | null | undefined;
  quotesPermitted: boolean;
  enabled?: boolean;
  policy?: CrossMarketCandidatePolicy;
}>): CrossMarketCandidateResult {
  const policy = crossMarketCandidatePolicySchema.parse(input.policy ?? defaultCrossMarketCandidatePolicy);
  const enabled = input.enabled ?? crossMarketCandidateEnabled();
  const base = { version: crossMarketCandidatePolicyVersion, policy, enabled } as const;
  if (!enabled) return { ...base, selected: null, alternatives: [], exclusions: [] };
  const exclusions: CrossMarketCandidateExclusion[] = [];
  const candidates: CrossMarketCandidate[] = [];
  if (!input.quotesPermitted) return { ...base, enabled: true, selected: null, alternatives: [], exclusions:
    input.outcomes.map(({ marketKey, selection }) => ({ marketKey, selection, reason: "odds-not-permitted" })) };
  if (!input.quotes || input.quotes.fixtureId !== input.fixtureId || input.quotes.kickoffAt !== input.kickoffAt
    || input.quotes.checkedAt > input.decisionAt) {
    return { ...base, enabled: true, selected: null, alternatives: [], exclusions:
      input.outcomes.map(({ marketKey, selection }) => ({ marketKey, selection, reason: "no-verified-odds" })) };
  }
  const minimumOdds = parseDecimalOdds(policy.minimumDecimalOdds)!;

  for (const outcome of input.outcomes) {
    const add = (reason: string) => exclusions.push({ marketKey: outcome.marketKey, selection: outcome.selection, reason });
    const unrepresented = outcome.unrepresentedProbability ?? 0;
    if (!Number.isInteger(outcome.confidence) || outcome.confidence === null || outcome.confidence < policy.minimumConfidence
      || outcome.confidence > 100) { add("below-evidence-floor"); continue; }
    if (!outcome.modelVersion?.trim()) { add("no-qualified-model"); continue; }
    if (outcome.winProbability < policy.minimumWinProbability) { add("below-win-probability-floor"); continue; }
    if (unrepresented > policy.maximumUnrepresentedProbability) { add("excessive-unrepresented-score-mass"); continue; }
    if (!validSettlement(outcome.settlementProbabilities, unrepresented)) { add("unusable-modeled-outcome"); continue; }
    const binding = verifiedLocalFeaturedBinding(outcome.marketKey, outcome.selection);
    if (!binding) { add("no-verified-price-binding"); continue; }
    const offers: Array<NonNullable<ReturnType<typeof inspectExactLocalFeaturedQuote>>> = [];
    for (const bookmaker of input.quotes?.bookmakers ?? []) {
      const inspected = inspectExactLocalFeaturedQuote(bookmaker, binding, input.decisionAt);
      if (inspected && "quote" in inspected) offers.push(inspected);
    }
    if (!offers.length) { add("no-exact-quote"); continue; }
    for (const offer of offers) {
      if (!("quote" in offer)) continue;
      const price = parseDecimalOdds(offer.quote.decimal);
      if (!price || price.scaled < minimumOdds.scaled) { add("below-minimum-odds"); continue; }
      if (input.decisionAt - offer.quote.observedAt > policy.quoteFreshnessMs
        || offer.quote.providerUpdatedAt !== null && input.decisionAt - offer.quote.providerUpdatedAt > policy.quoteFreshnessMs) {
        add("stale-quote"); continue;
      }
      const net = modeledFeaturedReturn(outcome.settlementProbabilities, price, binding.terms, unrepresented);
      if (net === null) { add("unusable-modeled-outcome"); continue; }
      const boundedNet = Math.max(-1, Math.min(1, Number(net)));
      const riskAdjustedScore = policy.reliabilityWeight * outcome.winProbability
        + (1 - policy.reliabilityWeight) * boundedNet;
      if (!Number.isFinite(riskAdjustedScore) || riskAdjustedScore < policy.minimumRiskAdjustedScore) {
        add("below-risk-adjusted-score"); continue;
      }
      candidates.push({
        marketKey: outcome.marketKey, selection: outcome.selection, probability: outcome.winProbability,
        confidence: outcome.confidence, modelVersion: outcome.modelVersion,
        calibrationVersion: outcome.calibrationVersion, quote: offer.quote,
        decimalOdds: offer.quote.decimal, bookmakerId: offer.quote.bookmakerId,
        bookmakerName: offer.quote.bookmakerName, betId: offer.quote.betId, betName: offer.quote.betName,
        providerSelection: offer.quote.providerSelection, expectedNetReturn: net, riskAdjustedScore,
      });
    }
  }

  const exactOutcomeQuotes = new Map<string, CrossMarketCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.marketKey}\u0000${candidate.selection}`;
    const existing = exactOutcomeQuotes.get(key);
    if (!existing || parseDecimalOdds(candidate.decimalOdds)!.scaled > parseDecimalOdds(existing.decimalOdds)!.scaled) {
      exactOutcomeQuotes.set(key, candidate);
    }
  }
  const ranked = [...exactOutcomeQuotes.values()].sort((left, right) =>
    right.riskAdjustedScore - left.riskAdjustedScore
    || right.probability - left.probability
    || right.confidence - left.confidence
    || (() => {
      const leftOdds = parseDecimalOdds(left.decimalOdds)!.scaled, rightOdds = parseDecimalOdds(right.decimalOdds)!.scaled;
      return leftOdds === rightOdds ? 0 : rightOdds > leftOdds ? 1 : -1;
    })()
    || left.marketKey.localeCompare(right.marketKey)
    || left.selection.localeCompare(right.selection));
  return { ...base, enabled: true, selected: ranked[0] ?? null, alternatives: ranked, exclusions };
}
