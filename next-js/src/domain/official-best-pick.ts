import { z } from "zod";
import { featuredNetReturnSchema, inspectExactLocalFeaturedQuote, localFeaturedDecisionSchema,
  localFeaturedQuoteSchema, localFeaturedQuoteScopeReason, modeledFeaturedReturn, validLocalFeaturedDecisionTime,
  verifiedLocalFeaturedBinding, type FeaturedDecisionInput, type LocalFeaturedOutcome, type LocalFeaturedQuote } from "./local-featured-decision.ts";
import { goalLineOrder } from "./goal-market-lines.ts";
import { parseDecimalOdds } from "./odds.ts";
import { preMatchReferenceOddsFreshMs } from "./reference-odds.ts";

const v10 = "local-featured-pre-match-v10";
export const officialBestPickDecisionVersion = "local-featured-pre-match-v11";
const v9 = "local-featured-pre-match-v9";
export const officialBestPickDecisionVersions = ["local-featured-pre-match-v7", "local-featured-pre-match-v8", v9, v10, officialBestPickDecisionVersion] as const;
type OfficialBestPickDecisionVersion = typeof officialBestPickDecisionVersions[number];
const preferredOddsThreshold = parseDecimalOdds("1.10")!.scaled;
const minimumWinProbability = 0.5;
const sharedPolicy = {
  minimumConfidence: z.number().min(0).max(100),
  probabilityTieTolerance: z.number().min(0).max(0.1),
  quoteFreshnessMs: z.number().int().positive().max(preMatchReferenceOddsFreshMs),
};
export const officialBestPickPolicySchema = z.strictObject({ ...sharedPolicy, minimumWinProbability: z.literal(minimumWinProbability) });
const historicalPolicySchema = z.strictObject({
  ...sharedPolicy, minimumOdds: z.string().refine((value) => parseDecimalOdds(value)?.text === value),
});
export type OfficialBestPickPolicy = Readonly<z.infer<typeof officialBestPickPolicySchema>>;
type StoredOfficialPolicy = OfficialBestPickPolicy | Readonly<z.infer<typeof historicalPolicySchema>>;
export const v9OfficialBestPickPolicy: OfficialBestPickPolicy = Object.freeze({ minimumConfidence: 50,
  minimumWinProbability, probabilityTieTolerance: 0.01, quoteFreshnessMs: preMatchReferenceOddsFreshMs });
export const defaultOfficialBestPickPolicy: OfficialBestPickPolicy = Object.freeze({ ...v9OfficialBestPickPolicy, probabilityTieTolerance: 0 });
const probabilityFirst = "highest-probability-then-evidence-then-odds";
const historicalRanking = "probability-band-then-evidence-then-odds";

const instant = z.number().int().nonnegative().max(253_402_300_799_999);
const decisionBase = { version: z.literal(officialBestPickDecisionVersions), selectedAt: instant,
  policy: z.union([officialBestPickPolicySchema, historicalPolicySchema]) };
const identity = z.string().min(1).max(128);
const modelVersion = z.string().min(1).max(512);
const probability = z.number().min(0).max(1);
const reasons = ["no-local-forecast", "below-evidence-floor", "odds-not-permitted", "no-verified-odds", "no-comparable-quote",
  "below-win-probability-floor", "below-minimum-odds", "unusable-modeled-outcome", "invalid-decision-time"] as const;
type AbstentionReason = typeof reasons[number];
export const officialBestPickDecisionSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...decisionBase, status: z.literal("priced"), marketKey: identity, selection: identity, probability,
    confidence: z.number().int().min(0).max(100), modelVersion, calibrationVersion: modelVersion.nullable(),
    quote: localFeaturedQuoteSchema, expectedNetReturn: featuredNetReturnSchema,
    reason: z.literal([historicalRanking, probabilityFirst]),
    highestEligibleProbability: probability, eligibleOutcomes: z.number().int().positive(), supportingBookmakers: z.number().int().positive(),
  }),
  z.strictObject({ ...decisionBase, status: z.literal("abstained"), code: z.literal("NO_ELIGIBLE_BEST_PICK"), reason: z.enum(reasons) }),
]).refine((decision) => {
  const { policy, version } = decision;
  const current = "minimumWinProbability" in policy;
  const strict = version === officialBestPickDecisionVersion || version === v10;
  if (current !== (strict || version === v9) || (strict && policy.probabilityTieTolerance !== 0)) return false;
  if (decision.status === "abstained") return true;
  if (decision.reason !== (strict ? probabilityFirst : historicalRanking) ||
    (strict && decision.probability !== decision.highestEligibleProbability)) return false;
  const { quote } = decision, binding = verifiedLocalFeaturedBinding(decision.marketKey, decision.selection);
  return !!binding && quote.betId === binding.betId && quote.betName === binding.betName && quote.providerSelection === binding.label &&
    (!current || decision.probability >= policy.minimumWinProbability) &&
    decision.confidence >= policy.minimumConfidence && decision.probability <= decision.highestEligibleProbability &&
    withinProbabilityBand(decision.probability, decision.highestEligibleProbability, policy.probabilityTieTolerance) &&
    officialBestPickQuoteIsEligible(quote, decision.selectedAt, policy);
});
export type OfficialBestPickDecision = Readonly<z.infer<typeof officialBestPickDecisionSchema>>;
export const featuredPickDecisionSchema = z.union([localFeaturedDecisionSchema, officialBestPickDecisionSchema]);
export type FeaturedPickDecision = Readonly<z.infer<typeof featuredPickDecisionSchema>>;

export function isOfficialBestPickDecision(decision: FeaturedPickDecision | null | undefined): decision is OfficialBestPickDecision {
  return officialBestPickDecisionVersions.some((version) => decision?.version === version);
}

type OfficialOutcome = LocalFeaturedOutcome & Readonly<{ confidence: number; modelVersion: string; calibrationVersion: string | null }>;
type OfficialInput = Omit<FeaturedDecisionInput, "outcomes"> & Readonly<{
  outcomes: readonly OfficialOutcome[];
  safety?: ReadonlyMap<string, number>;
  acceptQuote?: (pick: OfficialOutcome, quote: LocalFeaturedQuote) => boolean;
}>;

export function officialBestPickQuoteIsCurrent(quote: LocalFeaturedQuote, asOf: number, policy: Pick<OfficialBestPickPolicy, "quoteFreshnessMs">): boolean {
  return Boolean(quote.snapshotId && quote.receiptId) && quote.observedAt <= quote.checkedAt && quote.checkedAt <= asOf &&
    asOf - quote.observedAt <= policy.quoteFreshnessMs &&
    (quote.providerUpdatedAt === null || quote.providerUpdatedAt <= quote.checkedAt && asOf - quote.providerUpdatedAt <= policy.quoteFreshnessMs);
}

export function officialBestPickQuoteIsEligible(quote: LocalFeaturedQuote, asOf: number, policy: StoredOfficialPolicy): boolean {
  const price = parseDecimalOdds(quote.decimal);
  if (!price || !officialBestPickQuoteIsCurrent(quote, asOf, policy)) return false;
  if (!("minimumOdds" in policy)) return true;
  const minimum = parseDecimalOdds(policy.minimumOdds);
  return !!minimum && price.scaled >= minimum.scaled;
}

function withinProbabilityBand(probability: number, highest: number, tolerance: number) {
  return highest - probability <= tolerance + Number.EPSILON;
}

export function officialLineOrder(pick: Pick<OfficialOutcome, "marketKey" | "selection">) {
  const line = /:totals:(?:total|home|away):(\d+\.5):binary$/u.exec(pick.marketKey)?.[1];
  return line ? goalLineOrder({ selection: pick.selection + "-" + line }) : 0;
}

const lexical = (left: string, right: string) => left < right ? -1 : Number(left > right);
const comparePrice = (left: bigint, right: bigint) => left > right ? -1 : Number(left < right);

/** V10 ranks exact win probabilities first. Archived decisions retain their price tiers and anchored bands. */
export function decideOfficialBestPick(input: OfficialInput, requestedPolicy: StoredOfficialPolicy = defaultOfficialBestPickPolicy,
  version: OfficialBestPickDecisionVersion = input.safety ? officialBestPickDecisionVersion : v10): OfficialBestPickDecision {
  const strict = version === officialBestPickDecisionVersion || version === v10;
  const policy = strict && requestedPolicy.probabilityTieTolerance !== 0 ? { ...requestedPolicy, probabilityTieTolerance: 0 } : requestedPolicy;
  const { decisionAt, kickoffAt, quotes, outcomes, quotesPermitted } = input;
  const base = { version, selectedAt: decisionAt, policy } as const;
  const abstain = (reason: AbstentionReason) => officialBestPickDecisionSchema.parse({ ...base,
    status: "abstained", code: "NO_ELIGIBLE_BEST_PICK", reason });
  if (!validLocalFeaturedDecisionTime(kickoffAt, decisionAt)) return abstain("invalid-decision-time");
  if (!outcomes.length) return abstain("no-local-forecast");
  const supported = outcomes.filter(({ confidence }) => Number.isInteger(confidence) && confidence >= policy.minimumConfidence && confidence <= 100);
  if (!supported.length) return abstain("below-evidence-floor");
  const probabilityFloor = "minimumWinProbability" in policy ? policy.minimumWinProbability : 0;
  const safety = (pick: OfficialOutcome) => input.safety?.get(pick.marketKey + "/" + pick.selection) ?? 0;
  if (version === officialBestPickDecisionVersion && !input.safety) return abstain("below-evidence-floor");
  const estimates = supported.filter(pick => pick.settlementProbabilities.win >= probabilityFloor && (!input.safety || safety(pick) > 0));
  if (!estimates.length) return abstain("below-win-probability-floor");
  if (!quotesPermitted) return abstain("odds-not-permitted");
  if (!quotes || quotes.provenance !== "pre-match" && quotes.provenance !== "historical-pre-match" || localFeaturedQuoteScopeReason(input))
    return abstain("no-verified-odds");

  const occurrenceCounts = new Map<number, number>();
  for (const { bookmakerId } of quotes.bookmakers) occurrenceCounts.set(bookmakerId, (occurrenceCounts.get(bookmakerId) ?? 0) + 1);
  const books = quotes.bookmakers.filter(({ bookmakerId }) => occurrenceCounts.get(bookmakerId) === 1);
  const minimumOdds = "minimumOdds" in policy ? parseDecimalOdds(policy.minimumOdds)!.scaled : null;
  let comparableQuotes = 0, quotedAboveFloor = 0;
  const candidates = estimates.flatMap((pick) => {
    const binding = verifiedLocalFeaturedBinding(pick.marketKey, pick.selection);
    if (!binding) return [];
    const offers = books.flatMap((book) => {
      const offer = inspectExactLocalFeaturedQuote(book, binding, decisionAt);
      return offer && "quote" in offer && officialBestPickQuoteIsCurrent(offer.quote, decisionAt, policy) ? [offer] : [];
    }).sort((left, right) => comparePrice(left.price.scaled, right.price.scaled) || left.quote.bookmakerId - right.quote.bookmakerId);
    const best = offers[0];
    if (!best || input.acceptQuote && !input.acceptQuote(pick, best.quote)) return [];
    comparableQuotes++;
    if (minimumOdds !== null && best.price.scaled < minimumOdds) return [];
    quotedAboveFloor++;
    const expectedNetReturn = modeledFeaturedReturn(pick.settlementProbabilities, best.price, binding.terms, pick.unrepresentedProbability);
    if (expectedNetReturn === null || !featuredNetReturnSchema.safeParse(expectedNetReturn).success) return [];
    return [{ pick, expectedNetReturn, ...best, supportingBookmakers: offers.length }];
  });
  if (!candidates.length) return abstain(quotedAboveFloor ? "unusable-modeled-outcome" : comparableQuotes ? "below-minimum-odds" : "no-comparable-quote");
  const preferred = strict || version === "local-featured-pre-match-v7" ? [] : candidates.filter(({ price }) =>
    version === v9 ? price.scaled >= preferredOddsThreshold : price.scaled > preferredOddsThreshold);
  const safest = input.safety ? Math.max(...candidates.map(({ pick }) => safety(pick))) : 0;
  const eligible = input.safety ? candidates.filter(({ pick }) => safety(pick) === safest) : preferred.length ? preferred : candidates;
  const highest = Math.max(...eligible.map(({ pick }) => pick.settlementProbabilities.win));
  const lineOrder = (pick: OfficialOutcome) => input.safety ? officialLineOrder(pick) : 0;
  const chosen = eligible.filter(({ pick }) => strict ? pick.settlementProbabilities.win === highest :
    withinProbabilityBand(pick.settlementProbabilities.win, highest, policy.probabilityTieTolerance))
    .sort((left, right) => right.pick.confidence - left.pick.confidence || lineOrder(left.pick) - lineOrder(right.pick) || comparePrice(left.price.scaled, right.price.scaled) ||
      right.supportingBookmakers - left.supportingBookmakers || right.pick.settlementProbabilities.win - left.pick.settlementProbabilities.win ||
      lexical(left.pick.marketKey, right.pick.marketKey) || lexical(left.pick.selection, right.pick.selection))[0]!;
  const { marketKey, selection, settlementProbabilities, confidence, modelVersion, calibrationVersion } = chosen.pick;
  return officialBestPickDecisionSchema.parse({ ...base, status: "priced", marketKey, selection, probability: settlementProbabilities.win,
    confidence, modelVersion, calibrationVersion, quote: chosen.quote, expectedNetReturn: chosen.expectedNetReturn,
    reason: strict ? probabilityFirst : historicalRanking, highestEligibleProbability: highest, eligibleOutcomes: eligible.length,
    supportingBookmakers: chosen.supportingBookmakers });
}
