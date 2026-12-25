import { defaultSlipCriteria, buildSlips, slipCombinationIdentity as bestSlipCombinationIdentity, slipSelectionIdentity as bestSlipSelectionIdentity,
  type BuiltSlip, type EditorialSlipSearch, type SlipBuildResult, type SlipCriteria, type SlipSelection } from "./slip-builder.ts";
export { bestSlipCombinationIdentity, bestSlipSelectionIdentity };
import { oddsRules, parseDecimalOdds } from "./odds.ts";
import { jointSlipBuilder, jointSlipRanking, qualifiedJointModel, type JointSlipModel } from "./joint-slip-model.ts";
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
import { bestSlipBand, bestSlipBandLimit, bestSlipExactRange, bestSlipOddsBands, dailyBestSlipBandLimit, defaultBestSlipOddsBand,
  scheduledBestSlipRange, type BestSlipOddsBand } from "./best-slip-odds-bands.ts";
import { bestSlipAppendBatchSize, bestSlipFixtureWindow, bestSlipKickoffBufferMs } from "./best-slip-publication-hour.ts";
import { compareSlipGenerationPriority, slipKickoffProximity, slipKickoffWindow } from "./slip-kickoff-flow.ts";
import { slipMarketFamilies } from "./slip-markets.ts";
import { slipProbabilityLowerBound } from "./slip-probability.ts";
import { isEditorialSlipOfferFresh } from "./slip-quote.ts";
import { publicPolicy } from "./public-policy.ts";

export const bestSlipsRules = Object.freeze({ minimumTotal: bestSlipBand().minimumTotal, maximumTotal: bestSlipBand().maximumTotal,
  count: bestSlipOddsBands.length * bestSlipBandLimit, perBand: dailyBestSlipBandLimit });
export const automaticSlipMinimumProbability = 0.75;

export function automaticSlipSelectionsEligible(slip: Pick<BuiltSlip, "selections">) {
  return slip.selections.length > 0 && slip.selections.every(({ probability }) => Number.isFinite(probability)
    && probability >= automaticSlipMinimumProbability && probability <= 1);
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
  estimatedProbability?: number; slip?: BuiltSlip; matchStates?: readonly SlipMatchState[];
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
  return { ...defaultSlipCriteria(today), dateTo: today, markets: publicPolicy.markets, totalMin: target.minimumTotal, totalMax: target.maximumTotal,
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

export function scheduledBestSlipCriteria(today: string, band: BestSlipOddsBand, policy: BestSlipBandPolicy = {}): SlipCriteria {
  const { minimum, maximum } = scheduledBestSlipRange(band);
  const criteria = { ...bestSlipDailyCriteria(today, band, policy) };
  if (maximum === undefined) delete criteria.totalMax;
  else criteria.totalMax = maximum;
  return { ...criteria, totalMin: minimum };
}

type HourlyBestSlipResult = Omit<SlipBuildResult, "editorialSearch"> & Readonly<{
  alternatives?: readonly BuiltSlip[];
  searchDiagnostics?: Omit<NonNullable<SlipBuildResult["editorialSearch"]>, "alternatives"> & Readonly<{ priorCombinationConflicts: number }>;
}>;

/** The Fréchet bound ranks stored marginal probabilities without assuming independent legs. */
export function automaticBestSlipPriority(slip: BuiltSlip) {
  const window = slipKickoffWindow(slip);
  let probabilitySum = 0, longestGap = 0, previousKickoff = window.start;
  for (const { kickoffAt, probability } of slip.selections) {
    probabilitySum += probability;
    longestGap = Math.max(longestGap, kickoffAt - previousKickoff);
    previousKickoff = kickoffAt;
  }
  return { window, span: window.end - window.start, longestGap, matchCount: slip.selections.length,
    exactTotal: bestSlipExactTotal(slip.selections), lowerBound: slipProbabilityLowerBound(probabilitySum, slip.selections.length) };
}

type AutomaticBestSlipPriority = ReturnType<typeof automaticBestSlipPriority>;

export function compareAutomaticBestSlipPriority(left: AutomaticBestSlipPriority, right: AutomaticBestSlipPriority) {
  return right.lowerBound - left.lowerBound || compareBestSlipPrices(left.exactTotal, right.exactTotal)
    || left.matchCount - right.matchCount || compareAutomaticBestSlipTiming(left, right);
}

export function compareAutomaticBestSlipTiming(left: AutomaticBestSlipPriority, right: AutomaticBestSlipPriority) {
  return left.longestGap - right.longestGap || left.span - right.span || left.window.end - right.window.end ||
    left.window.start - right.window.start;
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

/** Rank combinations across the remaining operational day unless a staged caller supplies a narrower horizon. */
export function buildHourlyBestSlips(day: ReportingDate, band: BestSlipOddsBand, capacity: number, asOf: number,
  editorial: Omit<EditorialSlipSearch, "exclusiveMaximum" | "combinationIdentity" | "allowMixedBookmakers">, priorCombinations: ReadonlySet<string>,
  releaseLookaheadMs = Math.max(0, bestSlipFixtureWindow(day).endExclusive - asOf),
  options: BestSlipBandPolicy & Readonly<{ includeAlternatives?: boolean; allowMixedBookmakers?: boolean; scheduled?: boolean;
    scheduledBand?: boolean }> = {}): HourlyBestSlipResult {
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  const latestFirstKickoffAt = asOf + releaseLookaheadMs;
  const exactRange = options.scheduled || options.scheduledBand ? scheduledBestSlipRange(band) : bestSlipExactRange(band);
  const upperPrice = exactRange.maximum === undefined ? undefined : BigInt(exactRange.maximum) * 100n;
  type SelectionSupport = { minimumPrice: bigint; bookmakers: Set<number> };
  const eligible: SlipSelection[] = [], supportByOutcome = new Map<string, SelectionSupport>();
  const selectionSupport = new Map<SlipSelection, SelectionSupport>();
  const pricesByPool: SearchPoolFixturePrices | undefined = options.independentBands ? new Map() : undefined;
  const releasedPools = new Set<number>();
  const searchPool = (bookmakerId: number) => options.allowMixedBookmakers ? 0 : bookmakerId;
  for (const selection of editorial.selections) {
    const { fixtureId, kickoffAt, bookmaker, offer } = selection;
    if (editorial.priorFixtures?.has(fixtureId) || kickoffAt < startInclusive || kickoffAt >= endExclusive
      || kickoffAt - asOf < bestSlipKickoffBufferMs || !bookmaker || !offer
      || bookmaker.id !== offer.bookmakerId || !isEditorialSlipOfferFresh(offer, asOf)) continue;
    if (!Number.isFinite(selection.probability) || selection.probability < automaticSlipMinimumProbability || selection.probability > 1) continue;
    const price = parseDecimalOdds(selection.odds)?.scaled;
    if (price === undefined || price !== parseDecimalOdds(offer.decimal)?.scaled) continue;
    const key = `${kickoffAt}:${bestSlipSelectionIdentity(selection)}`;
    const support = supportByOutcome.get(key) ?? { minimumPrice: price, bookmakers: new Set<number>() };
    if (price < support.minimumPrice) support.minimumPrice = price;
    support.bookmakers.add(bookmaker.id);
    supportByOutcome.set(key, support);
    selectionSupport.set(selection, support);
    eligible.push(selection);
    if (pricesByPool && (upperPrice === undefined || (exactRange.exclusiveMaximum ? price < upperPrice : price <= upperPrice))) {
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
  // The shared search creates each combination in kickoff order.
  const firstKickoff = (slip: BuiltSlip) => slip.selections[0]!.kickoffAt;
  function summarize(slip: BuiltSlip) {
    let maximumPrice = 0n, minimumSupport = Infinity, totalSupport = 0, laterLegs = 0;
    for (const selection of slip.selections) {
      const { minimumPrice, bookmakers } = selectionSupport.get(selection)!;
      if (editorial.preferFewerLaterLegs && selection.kickoffAt > latestFirstKickoffAt) laterLegs++;
      // A different verified quote for the same pick does not change its outcome risk.
      if (minimumPrice > maximumPrice) maximumPrice = minimumPrice;
      minimumSupport = Math.min(minimumSupport, bookmakers.size);
      totalSupport += bookmakers.size;
    }
    return { ...automaticBestSlipPriority(slip), laterLegs, maximumPrice, minimumSupport, meanSupport: totalSupport / slip.selections.length };
  }
  const scores = new WeakMap<BuiltSlip, ReturnType<typeof summarize>>();
  const score = (slip: BuiltSlip) => {
    const current = scores.get(slip);
    if (current) return current;
    const summary = summarize(slip);
    scores.set(slip, summary);
    return summary;
  };
  const prices = new WeakMap<BuiltSlip, ReturnType<typeof bestSlipExactTotal>>();
  const exactPrice = (slip: BuiltSlip) => {
    const price = prices.get(slip) ?? bestSlipExactTotal(slip.selections);
    prices.set(slip, price);
    return price;
  };
  const compare = (left: BuiltSlip, right: BuiltSlip) => {
    const a = score(left), b = score(right);
    const leftPrice = exactPrice(left), rightPrice = exactPrice(right);
    return compareSlipGenerationPriority({ probability: a.lowerBound, oddsProduct: leftPrice.product,
      oddsDenominator: leftPrice.denominator, matchCount: left.selections.length,
      kickoff: slipKickoffProximity(left.selections) }, { probability: b.lowerBound, oddsProduct: rightPrice.product,
      oddsDenominator: rightPrice.denominator, matchCount: right.selections.length,
      kickoff: slipKickoffProximity(right.selections) }) ||
      b.minimumSupport - a.minimumSupport || b.meanSupport - a.meanSupport
      || (a.maximumPrice < b.maximumPrice ? -1 : a.maximumPrice > b.maximumPrice ? 1 : 0)
      || left.id.localeCompare(right.id);
  };
  let priorCombinationConflicts = 0;
  const criteria = options.scheduled || options.scheduledBand
    ? scheduledBestSlipCriteria(day, band, options)
    : bestSlipDailyCriteria(day, band, options);
  const { editorialSearch, ...result } = buildSlips({ ...criteria,
    ...(depths?.pools.size && { teamsMin: depths.teamsMin, teamsMax: depths.teamsMax }), dateTo: addReportingDays(day, 1),
    ...(options.allowMixedBookmakers && capacity === 1 && { reuse: true }),
    markets: [...slipMarketFamilies], slips: capacity }, [], asOf, {
    accepts: (slip) => {
      if (firstKickoff(slip) > latestFirstKickoffAt) return false;
      if (priorCombinations.size && priorCombinations.has(bestSlipCombinationIdentity(slip.selections))) {
        priorCombinationConflicts++;
        return false;
      }
      return true;
    },
    compare,
  }, { chronologicalKickoffs: options.scheduled === true, editorial: { ...editorial,
    selections: depths ? eligible.filter(({ bookmaker }) => depths.pools.has(searchPool(bookmaker!.id))) : eligible,
    prioritizeRank: true,
    latestFirstKickoffAt, searchAcrossKickoffs: true, includeAlternatives: options.includeAlternatives === true,
    allowMixedBookmakers: options.allowMixedBookmakers === true,
    combinationIdentity: bestSlipCombinationIdentity, exclusiveMaximum: options.scheduled || exactRange.exclusiveMaximum } });
  const slips = options.scheduled ? result.slips : [...result.slips].sort(compare);
  if (!editorialSearch) return { ...result, slips };
  const { alternatives, ...diagnostics } = editorialSearch;
  return { ...result, slips, alternatives, searchDiagnostics: { ...diagnostics, priorCombinationConflicts } };
}

type UpcomingBestSlipProof = Readonly<{ slip: BuiltSlip; priority: ReturnType<typeof automaticBestSlipPriority> }>;

/** Find currently qualified combinations beyond the supplied horizon for comparison only. */
export function buildUpcomingBestSlipProofs(day: ReportingDate, band: BestSlipOddsBand, asOf: number,
  selections: readonly SlipSelection[], priorCombinations: ReadonlySet<string>,
  releaseLookaheadMs = Math.max(0, bestSlipFixtureWindow(day).endExclusive - asOf)):
  Readonly<{ byFixture: ReadonlyMap<string, readonly UpcomingBestSlipProof[]>; searchLimited: boolean }> {
  const { endExclusive } = bestSlipFixtureWindow(day);
  const releaseThrough = asOf + releaseLookaheadMs;
  const upcoming = selections.filter(({ kickoffAt }) => kickoffAt > releaseThrough && kickoffAt < endExclusive);
  const byFixture = new Map<string, UpcomingBestSlipProof[]>();
  if (!upcoming.length) return { byFixture, searchLimited: false };

  const search = buildHourlyBestSlips(day, band, bestSlipAppendBatchSize, asOf, { selections: upcoming }, priorCombinations,
    endExclusive - asOf, { includeAlternatives: true, scheduledBand: true });
  for (const slip of search.alternatives ?? search.slips) {
    const proof = { slip, priority: automaticBestSlipPriority(slip) };
    for (const { fixtureId } of slip.selections) {
      const matches = byFixture.get(fixtureId);
      if (matches) matches.push(proof);
      else byFixture.set(fixtureId, [proof]);
    }
  }
  return { byFixture, searchLimited: search.searchLimited };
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
  return ((criteria, records, asOf) => {
    const result = jointSlipBuilder(model)(criteria, records, asOf);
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
