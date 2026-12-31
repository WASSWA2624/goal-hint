import { slipBuilderRules, defaultSlipCriteria, buildSlips, slipCombinationIdentity as bestSlipCombinationIdentity, slipSelectionIdentity as bestSlipSelectionIdentity,
  type BuiltSlip, type EditorialSlipSearch, type SlipBuildResult, type SlipCriteria, type SlipSelection } from "./slip-builder.ts";
export { bestSlipCombinationIdentity, bestSlipSelectionIdentity };
import { oddsRules, parseDecimalOdds } from "./odds.ts";
import { jointSlipBuilder, jointSlipProbability, jointSlipRanking, qualifiedJointModel, type JointSlipModel } from "./joint-slip-model.ts";
export { jointSlipProbability, qualifiedJointModel, type JointSlipModel } from "./joint-slip-model.ts";
import { addReportingDays, type ReportingDate } from "./calendar.ts";
import type { SlipBuildState } from "./slip-page.ts";
import type { PerformanceSummaryCounts } from "./performance-summary.ts";
import { slipMatchStateForSelection, type SlipMatchState } from "./slip-match-state.ts";
import type { BestSlipsQuery } from "./best-slips-query.ts";
import type { SlipStatus } from "./slip-status.ts";
import type { FixtureSnapshot } from "./fixture-snapshot.ts";
import type { CardSnapshotPick } from "./match-card.ts";
import type { PeriodPerformance } from "./browse-period.ts";
import type { ContentAccess } from "./paywall.ts";
import type { MatchFeedResponse } from "./match-feed.ts";
import { bestSlipBand, bestSlipBandLimit, bestSlipExactRange, bestSlipOddsBands, dailyBestSlipBandLimit, defaultBestSlipOddsBand,
  scheduledBestSlipRange, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipFixtureWindow, bestSlipKickoffBufferMs } from "./best-slip-publication-hour.ts";
import { slipKickoffProximity } from "./slip-kickoff-flow.ts";
import { isSlipMarketSelection, slipMarketFamilies } from "./slip-markets.ts";
import { independentSlipProbability, minimumGeneratedLegProbability, slipProbabilityLowerBound } from "./slip-probability.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";
import { publicPolicy } from "./public-policy.ts";

export const bestSlipsRules = Object.freeze({ minimumTotal: bestSlipBand().minimumTotal, maximumTotal: bestSlipBand().maximumTotal,
  count: bestSlipOddsBands.length * bestSlipBandLimit, perBand: dailyBestSlipBandLimit });
const legacyAutomaticSlipMinimumProbability = 0.75;
export const automaticSlipMinimumProbability = minimumGeneratedLegProbability;
const maximumBandSearchNodes = 15_000;

export function automaticSlipSelectionsEligible(slip: Pick<BuiltSlip, "selections">, minimum = automaticSlipMinimumProbability) {
  return slip.selections.length > 0 && slip.selections.every(({ probability }) => Number.isFinite(probability)
    && probability >= minimum && probability <= 1);
}

export type BestSlip = BuiltSlip & Readonly<{ estimatedProbability: number }>;
export function bestSlipExactTotal(selections: readonly SlipSelection[]) {
  const denominator = 10_000n ** BigInt(selections.length);
  const product = selections.reduce((value, selection) => value * (parseDecimalOdds(selection.odds)?.scaled ?? 0n), 1n);
  return { product, denominator };
}

function compareBestSlipPrices(a: ReturnType<typeof bestSlipExactTotal>, b: ReturnType<typeof bestSlipExactTotal>) {
  const price = b.product * a.denominator - a.product * b.denominator;
  return price > 0n ? 1 : price < 0n ? -1 : 0;
}
export function compareBestSlips(left: BestSlip, right: BestSlip): number {
  return right.estimatedProbability - left.estimatedProbability ||
    compareBestSlipPrices(bestSlipExactTotal(left.selections), bestSlipExactTotal(right.selections))
    || left.selections.length - right.selections.length || left.id.localeCompare(right.id);
}
export type BestSlipSummary = Readonly<{
  rank: number; totalOdds: string; estimatedProbability: number; averageProbability: number; matchCount: number;
}>;
export type SlipPreviewView = Omit<BestSlipSummary, "estimatedProbability"> & Readonly<{
  bookingCountry?: string; estimatedProbability?: number; slip?: BuiltSlip; matchStates?: readonly SlipMatchState[];
  preview?: readonly Readonly<{ fixture: FixtureSnapshot; pick: CardSnapshotPick | null }>[];
  /** Internal read proof; removed by the response projection. Never inferred from slip outcome. */
  completedFixtureIds?: readonly string[];
  id?: string; publicationDay?: ReportingDate; publishedAt?: number; outcome?: "won" | "lost" | "pending" | "void";
  status?: SlipStatus;
  /** Server proof that every original selection and its canonical fixture are complete. */
  completed?: boolean;
}>;
export type BestSlipView = SlipPreviewView;
export type SlipsBrowseResult<T extends SlipPreviewView = SlipPreviewView> = Readonly<{
  day: ReportingDate; state: SlipBuildState | "awaiting-publication"; slips: readonly T[];
  /** Unfinished prediction access, freshly checked at the response boundary. */
  entitled?: boolean;
  access?: ContentAccess;
  /** Public fixture locations available in this archive scope, before location filtering. */
  leagues?: MatchFeedResponse["leagues"];
  searchLimited: boolean; partialCoverage: boolean;
  /** The cohort matching the date, odds, probability and match count filters before result filtering or pagination. */
  statistics?: PerformanceSummaryCounts | null;
  summary?: PeriodPerformance;
  browse?: Readonly<{
    query: BestSlipsQuery; firstPage?: number; version?: string | null; total: number | null; pageSize: number; hasMore: boolean; nextCursor: string | null;
    wonFirst?: true;
    /** Audited band membership before probability, match count and result filters. Unknown across a bounded All dates scan. */
    bandTotal?: number | null;
    /** The current daily capacity when the entire selected day and band use the modern publication rules. */
    dailyBandLimit?: number;
    /** Requested range for exact totals; actually scanned publication dates for All dates. */
    from: ReportingDate | null; to: ReportingDate | null;
  }>;
}>;

export type BestSlipsResult = SlipsBrowseResult<BestSlipView>;

export function bestSlipCriteria(today: string, target: Readonly<{ minimumTotal: number; maximumTotal: number; count: number }>
  = { ...bestSlipBand(defaultBestSlipOddsBand), count: bestSlipBandLimit }): SlipCriteria {
  return { ...defaultSlipCriteria(today), probMin: slipBuilderRules.minimumPickPercent, dateTo: today, markets: publicPolicy.markets, totalMin: target.minimumTotal, totalMax: target.maximumTotal,
    oddsMin: oddsRules.minimumHundredths, oddsMax: oddsRules.maximumHundredths, teamsMax: 8, slips: target.count, reuse: false };
}

export function bestSlipBandCriteria(today: string, band: BestSlipOddsBand): SlipCriteria {
  return bestSlipCriteria(today, { ...bestSlipBand(band), count: bestSlipBandLimit });
}

type BestSlipBandPolicy = Readonly<{ independentBands?: boolean }>;

export function bestSlipDailyCriteria(today: string, band: BestSlipOddsBand, policy: BestSlipBandPolicy = {}): SlipCriteria {
  const { minimum, maximum } = bestSlipExactRange(band);
  const criteria = { ...bestSlipCriteria(today, { minimumTotal: minimum, maximumTotal: maximum, count: dailyBestSlipBandLimit }), probMin: 0 };
  if (policy.independentBands) delete criteria.teamsMax;
  return criteria;
}

export function scheduledBestSlipCriteria(today: string, band: BestSlipOddsBand): SlipCriteria {
  const { minimum, maximum } = scheduledBestSlipRange(band);
  const criteria = { ...bestSlipDailyCriteria(today, band, { independentBands: true }) };
  if (maximum === undefined) delete criteria.totalMax;
  else criteria.totalMax = maximum;
  return { ...criteria, totalMin: minimum, probMin: automaticSlipMinimumProbability * 100 };
}

export type AutomaticSlipEvidence = Readonly<{
  historicalWinRates?: ReadonlyMap<string, number>;
  /** Only an operator-approved binding may supply an estimate. */
  jointModel?: JointSlipModel;
}>;

type HourlyBestSlipResult = Omit<SlipBuildResult, "editorialSearch"> & Readonly<{
  alternatives?: readonly BuiltSlip[];
  searchDiagnostics: Omit<NonNullable<SlipBuildResult["editorialSearch"]>, "alternatives"> & Readonly<{
    priorCombinationConflicts: number; rejectedSelections: number; unreachable: boolean; fixtureConflicts: number;
  }>;
}>;

// A missing history sample supplies no adjustment to the forecast.
const historyRate = (pick: SlipSelection, history?: ReadonlyMap<string, number>) =>
  history?.get(bestSlipSelectionIdentity(pick)) ?? history?.get(pick.fixtureId) ?? pick.probability;

export function automaticBestSlipPriority(slip: BuiltSlip, evidence: AutomaticSlipEvidence = {}) {
  const timing = slipKickoffProximity(slip.selections);
  let sum = 0, weakest = 1, strongest = 0, confidence = 0, historical = 0;
  for (const selection of slip.selections) {
    sum += selection.probability;
    weakest = Math.min(weakest, selection.probability);
    strongest = Math.max(strongest, selection.probability);
    confidence += selection.confidence ?? 0;
    historical += historyRate(selection, evidence.historicalWinRates);
  }
  const matchCount = slip.selections.length;
  const lowerBound = slipProbabilityLowerBound(sum, matchCount);
  const estimate = evidence.jointModel && jointSlipProbability(evidence.jointModel, slip);
  // The Fréchet bound is safe under arbitrary dependence. Long slips can all have a zero
  // bound. Use the independent product only to distinguish those uninformative ties.
  return { probability: estimate ?? lowerBound, lowerBound,
    productTieBreak: estimate == null && !lowerBound ? independentSlipProbability(slip.selections)! : 0,
    matchCount, weakest, spread: strongest - weakest, confidence, historical, ...timing };
}

type AutomaticBestSlipPriority = ReturnType<typeof automaticBestSlipPriority>;

export function compareAutomaticBestSlipPriority(left: AutomaticBestSlipPriority, right: AutomaticBestSlipPriority) {
  return right.probability - left.probability || right.productTieBreak - left.productTieBreak
    || left.matchCount - right.matchCount || right.weakest - left.weakest || left.spread - right.spread
    || right.confidence - left.confidence || right.historical - left.historical
    || left.largestGap - right.largestGap || left.span - right.span;
}

type SearchPoolFixturePrices = Map<number, Map<string, { lowest: bigint; highest: bigint }>>;

/** Exact price bounds per search pool and distinct fixture give a safe range of search depths. */
function stagedBandDepths(pricesByPool: SearchPoolFixturePrices, releasedPools: ReadonlySet<number>,
  { minimum, maximum, exclusiveMaximum }: Readonly<{ minimum: number; maximum: number | undefined; exclusiveMaximum: boolean }>) {
  const scale = 10_000n, lower = BigInt(minimum), upper = maximum === undefined ? undefined : BigInt(maximum);
  const pools = new Set<number>();
  let teamsMin = Infinity, teamsMax = 0;
  for (const [pool, prices] of pricesByPool) {
    if (!releasedPools.has(pool)) continue;
    const highest = [...prices.values()].sort((a, b) => a.highest > b.highest ? -1 : a.highest < b.highest ? 1 : 0);
    const lowest = [...prices.values()].sort((a, b) => a.lowest < b.lowest ? -1 : a.lowest > b.lowest ? 1 : 0);
    let denominator = 1n, high = 100n, low = 100n, first = 0, last = 0;
    for (let index = 0; index < highest.length; index++) {
      denominator *= scale;
      high *= highest[index]!.highest;
      low *= lowest[index]!.lowest;
      if (upper !== undefined && (exclusiveMaximum ? low >= upper * denominator : low > upper * denominator)) break;
      if (high >= lower * denominator && !first) first = index + 1;
      last = index + 1;
    }
    if (!first) continue;
    pools.add(pool);
    teamsMin = Math.min(teamsMin, first);
    teamsMax = Math.max(teamsMax, last);
  }
  return { pools, teamsMin, teamsMax };
}

/** Validate before ranking so a bad offer cannot displace an eligible fixture. */
export function automaticSelectionPrice(selection: SlipSelection, asOf: number, start: number, end: number, minimum = automaticSlipMinimumProbability) {
  const { fixtureId, kickoffAt, bookmaker, offer, forecast, probability } = selection;
  if (!fixtureId || !Number.isSafeInteger(kickoffAt) || kickoffAt < start || kickoffAt >= end
    || kickoffAt - asOf < bestSlipKickoffBufferMs || !forecast || !Number.isSafeInteger(forecast.publishedAt)
    || forecast.publishedAt > asOf || !bookmaker || selection.oddsBasis !== "bookmaker"
    || selection.source !== "local-engine" || !isSlipMarketSelection(selection.family, selection.selection)
    || (selection.bookingQuote ? selection.bookingQuote.targetId !== bookmaker.id || selection.bookingQuote.checkedAt > asOf
      || selection.bookingQuote.expiresAt <= asOf || (selection.bookingQuote.version < 3 && (!offer || !isEditorialSlipOfferFresh(offer, asOf)))
      : !offer || bookmaker.id !== offer.bookmakerId || bookmaker.name !== offer.bookmakerName || !isEditorialSlipOfferFresh(offer, asOf))
    || !Number.isFinite(probability) || probability < minimum || probability > 1) return null;
  const price = parseDecimalOdds(selection.odds)?.scaled;
  return price !== undefined && price === parseDecimalOdds(selection.bookingQuote?.price ?? offer?.decimal ?? "")?.scaled
    && price <= BigInt(oddsRules.maximumHundredths) * 100n ? price : null;
}

/** Search the complete kickoff day for each public band. Legacy study callers can request a shorter horizon. */
export function buildHourlyBestSlips(day: ReportingDate, band: BestSlipOddsBand, capacity: number, asOf: number,
  editorial: Omit<EditorialSlipSearch, "exclusiveMaximum" | "combinationIdentity" | "allowMixedBookmakers"> & AutomaticSlipEvidence,
  priorCombinations: ReadonlySet<string>, releaseLookaheadMs = Math.max(0, bestSlipFixtureWindow(day).endExclusive - asOf),
  options: BestSlipBandPolicy & Readonly<{ includeAlternatives?: boolean; allowMixedBookmakers?: boolean; scheduled?: boolean;
    scheduledBand?: boolean }> = {}): HourlyBestSlipResult {
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  const latestFirstKickoffAt = asOf + releaseLookaheadMs;
  const scheduled = options.scheduled || options.scheduledBand;
  const independentBands = scheduled || options.independentBands;
  const allowMixedBookmakers = !editorial.byPick && (options.scheduled === true || options.allowMixedBookmakers === true);
  const exactRange = scheduled ? scheduledBestSlipRange(band) : bestSlipExactRange(band);
  const upperPrice = exactRange.maximum === undefined ? undefined : BigInt(exactRange.maximum) * 100n;
  const eligible: SlipSelection[] = [];
  const pricesByPool: SearchPoolFixturePrices | undefined = independentBands ? new Map() : undefined;
  const releasedPools = new Set<number>();
  const searchPool = (bookmakerId: number) => allowMixedBookmakers ? 0 : bookmakerId;
  for (const selection of editorial.selections) {
    const { fixtureId, kickoffAt, bookmaker } = selection;
    if (editorial.priorFixtures?.has(fixtureId) || !bookmaker) continue;
    const price = automaticSelectionPrice(selection, asOf, startInclusive, endExclusive, legacyAutomaticSlipMinimumProbability);
    if (price === null || upperPrice !== undefined && (exactRange.exclusiveMaximum ? price >= upperPrice : price > upperPrice)) continue;
    eligible.push(selection);
    if (pricesByPool) {
      const pool = searchPool(bookmaker.id);
      if (kickoffAt <= latestFirstKickoffAt) releasedPools.add(pool);
      const prices = pricesByPool.get(pool) ?? new Map();
      const previous = prices.get(fixtureId);
      prices.set(fixtureId, {
        lowest: previous && previous.lowest < price ? previous.lowest : price,
        highest: previous && previous.highest > price ? previous.highest : price,
      });
      pricesByPool.set(pool, prices);
    }
  }
  const depths = pricesByPool && stagedBandDepths(pricesByPool, releasedPools, exactRange);
  const { historicalWinRates, jointModel, ...search } = editorial;
  const evidence: AutomaticSlipEvidence = { ...(historicalWinRates && { historicalWinRates }),
    ...(jointModel && qualifiedJointModel(jointModel, asOf) && { jointModel }) };
  const scores = new WeakMap<BuiltSlip, AutomaticBestSlipPriority>();
  const score = (slip: BuiltSlip) => {
    const current = scores.get(slip);
    if (current) return current;
    const summary = automaticBestSlipPriority(slip, evidence);
    scores.set(slip, summary);
    return summary;
  };
  const prices = new WeakMap<BuiltSlip, ReturnType<typeof bestSlipExactTotal>>();
  const exactPrice = (slip: BuiltSlip) => {
    const price = prices.get(slip) ?? bestSlipExactTotal(slip.selections);
    prices.set(slip, price);
    return price;
  };
  const compareQuality = (left: BuiltSlip, right: BuiltSlip) => compareAutomaticBestSlipPriority(score(left), score(right));
  const compare = (left: BuiltSlip, right: BuiltSlip) => compareQuality(left, right)
    || score(left).last - score(right).last || compareBestSlipPrices(exactPrice(left), exactPrice(right))
    || left.id.localeCompare(right.id);
  let priorCombinationConflicts = 0;
  const criteria = scheduled ? { ...scheduledBestSlipCriteria(day, band), probMin: legacyAutomaticSlipMinimumProbability * 100 } : bestSlipDailyCriteria(day, band, options);
  const depth = Math.min(depths?.teamsMax ?? Infinity, editorial.legLimit ?? Infinity);
  if (depths && depth < depths.teamsMin) depths.pools.clear();
  const { editorialSearch, ...result } = buildSlips({ ...criteria,
    ...(depths?.pools.size && { teamsMin: depths.teamsMin, teamsMax: depth }), dateTo: addReportingDays(day, 1),
    markets: [...slipMarketFamilies], slips: capacity }, [], asOf, {
    accepts: (slip) => {
      if (slip.selections[0]!.kickoffAt > latestFirstKickoffAt) return false;
      if (priorCombinations.size && priorCombinations.has(bestSlipCombinationIdentity(slip.selections))) {
        priorCombinationConflicts++;
        return false;
      }
      score(slip);
      return true;
    },
    compare, compareQuality,
  }, { editorial: { ...(scheduled && { maximumSearchNodes: maximumBandSearchNodes }), ...search,
    selections: depths ? eligible.filter(({ bookmaker }) => depths.pools.has(searchPool(bookmaker!.id))) : eligible,
    order: search.order ?? (values => [...values].sort((a, b) => b.probability - a.probability
      || (b.confidence ?? 0) - (a.confidence ?? 0) || historyRate(b, historicalWinRates) - historyRate(a, historicalWinRates)
      || a.kickoffAt - b.kickoffAt)),
    ...(scheduled && allowMixedBookmakers && { progressiveKickoffOrigin: startInclusive }),
    latestFirstKickoffAt, searchAcrossKickoffs: true, includeAlternatives: true, allowMixedBookmakers,
    combinationIdentity: bestSlipCombinationIdentity, exclusiveMaximum: exactRange.exclusiveMaximum } });
  const { alternatives, ...diagnostics } = editorialSearch!;
  const allocated = new Set(result.slips.flatMap(slip => slip.selections.map(pick => editorial.byPick ? bestSlipSelectionIdentity(pick) : pick.fixtureId)));
  const fixtureConflicts = alternatives.filter(slip => slip.selections.some(pick => allocated.has(editorial.byPick ? bestSlipSelectionIdentity(pick) : pick.fixtureId))).length
    - result.slips.length;
  return { ...result, ...(options.includeAlternatives && { alternatives }),
    searchDiagnostics: { ...diagnostics, priorCombinationConflicts, fixtureConflicts,
      rejectedSelections: editorial.selections.length - eligible.length, unreachable: depths?.pools.size === 0 } };
}

export function buildDailyBestSlips(day: ReportingDate, band: BestSlipOddsBand, model: JointSlipModel, asOf: number,
  editorial: Omit<EditorialSlipSearch, "exclusiveMaximum" | "combinationIdentity">, priorCombinations: ReadonlySet<string>) {
  if (!qualifiedJointModel(model, asOf)) throw new RangeError("A current calibrated joint model is required.");
  const joint = jointSlipRanking(model);
  const result = buildSlips({ ...bestSlipDailyCriteria(day, band), probMin: automaticSlipMinimumProbability * 100 }, [], asOf, {
    probability: joint.probability,
    accepts: (slip) => !priorCombinations.has(bestSlipCombinationIdentity(slip.selections)) && joint.ranking.accepts(slip),
    compare: (left, right) => joint.probability(right)! - joint.probability(left)!
      || compareBestSlipPrices(bestSlipExactTotal(left.selections), bestSlipExactTotal(right.selections))
      || left.selections.length - right.selections.length || left.id.localeCompare(right.id),
  }, { editorial: { ...editorial, combinationIdentity: bestSlipCombinationIdentity, exclusiveMaximum: bestSlipExactRange(band).exclusiveMaximum } });
  return { ...result, excludedUnestimated: joint.unestimated(), slips: result.slips.map((slip): BestSlip =>
    ({ ...slip, estimatedProbability: result.jointProbabilities![slip.id]! })) };
}

export function bestSlipBuilder(model: JointSlipModel) {
  return ((criteria, records, asOf, ranking, options) => {
    const result = jointSlipBuilder(model)(criteria, records, asOf, ranking, options);
    return { ...result, slips: result.slips.map((slip): BestSlip => ({ ...slip, estimatedProbability: result.jointProbabilities![slip.id]!,
      selections: [...slip.selections].sort((left, right) => right.probability - left.probability || left.fixtureId.localeCompare(right.fixtureId)) })) };
  }) satisfies typeof buildSlips;
}

/** Aggregate projection allowlist; viewer access and completion eligibility are enforced by the slip service. */
export function bestSlipView(slip: BuiltSlip & Readonly<{ estimatedProbability?: number }>, rank: number,
  entitled: boolean, matchStates?: readonly SlipMatchState[]): BestSlipView {
  return { rank, matchCount: slip.selections.length, totalOdds: slip.totalOdds,
    ...(slip.estimatedProbability === undefined ? {} : { estimatedProbability: slip.estimatedProbability }),
    averageProbability: slip.averageProbability,
    ...(entitled ? { slip, ...(matchStates ? { matchStates: slip.selections.flatMap((selection) => {
      const state = slipMatchStateForSelection(selection, matchStates); return state ? [state] : [];
    }) } : {}) } : {}) };
}

export function bestSlipViews(slips: readonly BestSlip[], entitled: boolean, matchStates?: readonly SlipMatchState[]): readonly BestSlipView[] {
  return [...slips].sort(compareBestSlips).map((slip, index) => bestSlipView(slip, index + 1, entitled, matchStates));
}
