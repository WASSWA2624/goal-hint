import { isMarketFamily, presentMarketProbabilities, type AcceptedMarket, type MarketFamily, type MarketSelection, type MarketSource, type ProbabilityLabelKey } from "./markets.ts";
import type { FixtureSnapshot, liveClockPhases } from "./fixture-snapshot.ts";
import { isCompletedFixtureStatus, isPlayedFinalStatus, selectionOccurred, type SettlementOutcomeStatus } from "./market-settlement.ts";
import { recommendationMarket, type DisplayedMarketPick } from "./recommendation-view.ts";
import { displayMarketOddsPrice, marketOddsPrice, sameMarketOdds } from "./in-play-odds.ts";
import type { UtcInstant } from "./calendar.ts";
import { isSlipMarketSelection, type SlipMarketFamily, type SlipMarketSelection } from "./slip-markets.ts";
import { featuredSettlementTone, type FeaturedPrediction } from "./extended-markets.ts";
import { isFeaturedPickSuppressed } from "./fixture-snapshot.ts";
import { bestCardFamily } from "./feed-presentation.ts";
import { defaultMarkets } from "./feed-query.ts";

export function featuredCardPrediction(pick: FeaturedPrediction, publishedAt: UtcInstant | null, provisional: boolean) {
  const roundedPercent = Math.round(pick.probability * 100);
  const labelKey: ProbabilityLabelKey = roundedPercent === 0 && pick.probability > 0 ? "probability.less-than-one"
    : roundedPercent === 100 && pick.probability < 1 ? "probability.more-than-ninety-nine" : "probability.percent";
  return { item: { market: { family: pick.family, selection: pick.selection, source: pick.source, selectedProbability: pick.probability } },
    probability: { probability: pick.probability, roundedPercent, labelKey },
    status: pick.settlementStatus ? featuredSettlementTone(pick.settlementStatus) : "pending", publishedAt, provisional };
}

/** An original saved selection has one probability, not a complete current forecast distribution. */
export type CardSnapshotPick = Readonly<{
  family: SlipMarketFamily; selection: SlipMarketSelection; probability: number; odds: string;
  outcome: "correct" | "incorrect" | "pending" | "void";
  source?: MarketSource;
  confidence?: number;
  publishedAt?: UtcInstant;
}>;

/** Reuse the ordinary card presentation without manufacturing a source, publication or other outcomes. */
export function snapshotCardPrediction(pick: CardSnapshotPick) {
  if (!isSlipMarketSelection(pick.family, pick.selection) || !Number.isFinite(pick.probability) || pick.probability < 0 || pick.probability > 1)
    throw new RangeError("Invalid saved card selection.");
  const roundedPercent = Math.round(pick.probability * 1000) / 10;
  const labelKey: ProbabilityLabelKey = roundedPercent === 0 && pick.probability > 0 ? "probability.less-than-one"
    : roundedPercent === 100 && pick.probability < 1 ? "probability.more-than-ninety-nine" : "probability.percent";
  return { item: { market: { family: pick.family, selection: pick.selection, source: pick.source ?? null } },
    probability: { probability: pick.probability, roundedPercent, labelKey }, status: pick.outcome,
    publishedAt: pick.publishedAt ?? null, provisional: false };
}

export function teamInitials(name: string | null): string {
  const words = name?.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = words[0];
  if (!first) return "?";
  const last = words.length > 1 ? words.at(-1)! : first;
  const initials = words.length > 1 ? [...first][0]! + [...last][0]! : [...first].slice(0, 2).join("");
  return [...initials.toUpperCase()].slice(0, 2).join("");
}

export function probabilityEntry(market: AcceptedMarket | DisplayedMarketPick, selection: MarketSelection = market.selection) {
  const original = "presentationOf" in market ? market.presentationOf : market;
  if (original !== market && (market.family !== original.family || market.ruleVersion !== original.ruleVersion ||
    market.source !== original.source || market.period !== original.period ||
    market.selectedProbability !== (original.probabilities as Readonly<Record<string, number>>)[market.selection] ||
    Object.keys(market.probabilities).length !== Object.keys(original.probabilities).length ||
    Object.entries(original.probabilities).some(([key, value]) => (market.probabilities as Readonly<Record<string, number>>)[key] !== value) ||
    (market.family === "total-goals" && original.family === "total-goals" && market.line !== original.line) ||
    (market.family === "double-chance" && original.family === "double-chance" && market.derivedFrom !== original.derivedFrom))) {
    throw new RangeError("Recommendation presentation must preserve its original forecast.");
  }
  const entry = presentMarketProbabilities(original).entries.find((item) => item.selection === selection);
  if (!entry) throw new RangeError("Probability selection does not belong to this market.");
  return entry;
}

/** Pick the score for presentation while keeping the regulation result available for settlement. */
export function matchCardScore(fixture: Pick<FixtureSnapshot, "status" | "score" | "scorePeriod" | "phaseScores">, showPhases: boolean) {
  const phase = showPhases && isPlayedFinalStatus(fixture.status) ? fixture.phaseScores : undefined;
  const score = phase?.extraTime ?? fixture.score;
  return { score, shootout: fixture.status === "finished-penalties" ? phase?.shootout ?? null : null,
    regulationOnly: !!score && !phase?.extraTime && fixture.scorePeriod === "regulation" &&
      (fixture.status === "finished-extra-time" || fixture.status === "finished-penalties") };
}

function sameScore(left: NonNullable<FixtureSnapshot["phaseScores"]>["extraTime"] | undefined,
  right: NonNullable<FixtureSnapshot["phaseScores"]>["extraTime"] | undefined) {
  return left?.home === right?.home && left?.away === right?.away;
}

/** Present supplied facts only; the card never adjudicates a score or combines families. */
export function selectedCardPrediction(fixture: FixtureSnapshot, family: MarketFamily = "match-result", preferRecommendation = true) {
  const forecast = fixture.forecast;
  if (forecast && "gated" in forecast) return null;
  const item = forecast?.markets.find((entry) => entry.market.family === family);
  if (!forecast || !item) return null;
  const selected = preferRecommendation ? recommendationMarket(item.market, forecast.recommendation) : item.market;
  const probability = probabilityEntry(item.market, selected.selection);
  const supplied = item.outcome;
  const matched = supplied && supplied.cycleId === fixture.cycleId && supplied.revisionId === forecast.revisionId &&
    supplied.selection === selected.selection &&
    (!["correct", "incorrect"].includes(supplied.status) || isPlayedFinalStatus(fixture.status));
  const recommendationSettled = selected.selection !== item.market.selection && supplied &&
    supplied.cycleId === fixture.cycleId && supplied.revisionId === forecast.revisionId &&
    ["correct", "incorrect"].includes(supplied.status) && fixture.cycle?.mode === "locked" &&
    isPlayedFinalStatus(fixture.status) && fixture.scorePeriod === "regulation" && fixture.score !== null;
  const status: SettlementOutcomeStatus = matched ? supplied.status : recommendationSettled
    ? selectionOccurred(selected.selection, fixture.score!.home, fixture.score!.away) ? "correct" : "incorrect" : "pending";
  return { item: selected === item.market ? item : { ...item, market: selected }, probability, publishedAt: forecast.publishedAt, status,
    explanation: matched ? supplied.explanation : null, provisional: forecast.provisional ?? true,
    updateDelayed: forecast.updateDelayed === true };
}

/** Show fixture progress until completion, without changing the market's audited settlement. */
export function cardResultStatus(status: FixtureSnapshot["status"], outcome: SettlementOutcomeStatus | "unavailable", awaitingResult = false, kickoffPassed = false) {
  if (awaitingResult && (status === "scheduled" || status === "unknown")) return kickoffPassed ? "delayed" : "pending";
  if (awaitingResult && isPlayedFinalStatus(status) && outcome === "unavailable") return "pending";
  if (status === "scheduled") return "upcoming";
  return status !== "canceled" && isCompletedFixtureStatus(status) && outcome !== "unavailable" ? outcome : status;
}

/**
 * Whether a card renders a refreshed record exactly as before. A version bump replaces the whole
 * record; at an equal version only the fields `mergeFixtureObservation` refreshes can differ.
 * Keep this list in step with it. `syncedAt` is not shown on cards. Team names, codes and logos are
 * not compared: a catalog change to a shared team bumps the version of every fixture that renders it.
 */
export function sameCardFixture(previous: FixtureSnapshot, next: FixtureSnapshot): boolean {
  return previous === next || previous.fixtureId === next.fixtureId && previous.dataVersion === next.dataVersion &&
    !!(previous.forecast && "gated" in previous.forecast) === !!(next.forecast && "gated" in next.forecast) &&
    previous.partialCoverage === next.partialCoverage && previous.availabilityMessage === next.availabilityMessage &&
    previous.update?.prediction === next.update?.prediction && previous.update?.result === next.update?.result &&
    previous.update?.statusFreshness?.state === next.update?.statusFreshness?.state &&
    sameScore(previous.phaseScores?.extraTime, next.phaseScores?.extraTime) && sameScore(previous.phaseScores?.shootout, next.phaseScores?.shootout) &&
    previous.forecast?.updateDelayed === next.forecast?.updateDelayed && samePrices(previous.prices, next.prices) &&
    sameMarketOdds(previous.marketOdds, next.marketOdds) && previous.featuredDecisionFrozen === next.featuredDecisionFrozen &&
    sameFeatured(previous.featuredPrediction, next.featuredPrediction) &&
    sameFeatured(previous.filteredPrediction, next.filteredPrediction) &&
    sameBaseline(previous.baselinePrediction, next.baselinePrediction) &&
    previous.matchesForecastSettlement === next.matchesForecastSettlement &&
    previous.retrospectiveSuppression?.revisionId === next.retrospectiveSuppression?.revisionId &&
    previous.retrospective?.revisionId === next.retrospective?.revisionId &&
    sameFeatured(previous.retrospective?.pick, next.retrospective?.pick);
}
function sameBaseline(left: FixtureSnapshot["baselinePrediction"], right: FixtureSnapshot["baselinePrediction"]) {
  return left === right || !!left && !!right &&
    ("gated" in left ? "gated" in right : !("gated" in right) && left.basis === right.basis &&
      left.evidenceCutoffAt === right.evidenceCutoffAt && sameFeatured(left.pick, right.pick));
}
function sameFeatured(left: FixtureSnapshot["featuredPrediction"], right: FixtureSnapshot["featuredPrediction"]): boolean {
  return left === right || !!left && !!right && left.key === right.key && left.selection === right.selection &&
    left.probability === right.probability && left.confidence === right.confidence && left.odds === right.odds && left.source === right.source &&
    left.featuredExpectedNetReturn === right.featuredExpectedNetReturn && left.tier === right.tier && left.forecastOnlyReason === right.forecastOnlyReason &&
    left.pricedFallback === right.pricedFallback &&
    left.settlementStatus === right.settlementStatus &&
    left.featuredQuote?.bookmakerId === right.featuredQuote?.bookmakerId && left.featuredQuote?.bookmakerName === right.featuredQuote?.bookmakerName &&
    left.featuredQuote?.observedAt === right.featuredQuote?.observedAt && left.featuredQuote?.providerUpdatedAt === right.featuredQuote?.providerUpdatedAt;
}
function samePrices(previous: FixtureSnapshot["prices"], next: FixtureSnapshot["prices"]): boolean {
  const left = previous ?? [], right = next ?? [];
  return left.length === right.length && left.every((item, index) => {
    const other = right[index]!;
    return item.family === other.family && item.selection === other.selection && item.price === other.price &&
      item.basis === other.basis && item.retrievedAt === other.retrievedAt && item.providerUpdatedAt === other.providerUpdatedAt &&
      item.recovery?.bookmakerId === other.recovery?.bookmakerId && item.recovery?.kickoffAt === other.recovery?.kickoffAt;
  });
}

/** The market price for exactly the shown pick's family and selection (052). Never falls back to another
 * family, line or selection: no price means none is shown. */
export function selectedCardPrice(fixture: FixtureSnapshot, family: MarketFamily, preferRecommendation = true) {
  if (fixture.forecast && "gated" in fixture.forecast) return null;
  const pick = fixture.forecast?.markets.find((entry) => entry.market.family === family);
  const selected = pick && (preferRecommendation ? recommendationMarket(pick.market, fixture.forecast?.recommendation) : pick.market);
  return selected ? fixture.prices?.find((entry) => entry.family === family && entry.selection === selected.selection) ?? null : null;
}

export function isPricedFallbackPick(pick: FeaturedPrediction | null | undefined): boolean {
  return pick?.pricedFallback === true || pick?.tier === "priced-fallback";
}

type MatchCardPredictionOptions = Readonly<{
  markets?: readonly MarketFamily[] | undefined; selectedFamily?: MarketFamily | undefined;
  publishedMarket?: boolean; gated?: boolean; phoneFeed?: boolean; signedIn?: boolean; offline?: boolean;
  snapshotPick?: CardSnapshotPick | undefined; lockedPrediction?: boolean;
}>;

/** Resolve the visible card fields and enforce the same access rules for presentation and sorting. */
export function resolveMatchCardPrediction(fixture: FixtureSnapshot, {
  markets, selectedFamily, publishedMarket = false, gated: requiresAccess = false, phoneFeed = false,
  signedIn = false, offline = false, snapshotPick, lockedPrediction = false,
}: MatchCardPredictionOptions) {
  const eligible = markets && markets.length > 0 ? markets : selectedFamily ? [selectedFamily] : defaultMarkets;
  const gatedForecast = fixture.forecast !== null && "gated" in fixture.forecast ? fixture.forecast : null;
  const filtered = publishedMarket && !snapshotPick ? fixture.filteredPrediction : undefined;
  const retrospective = publishedMarket && !snapshotPick && filtered === undefined && fixture.featuredPrediction === undefined ? fixture.retrospective : null;
  const baseline = publishedMarket && !snapshotPick ? fixture.baselinePrediction : undefined;
  const gatedBaseline = !!baseline && "gated" in baseline;
  const matchesBaseline = baseline && "pick" in baseline ? baseline.pick : null;
  const missingFilteredPick = !baseline && filtered === null && gatedForecast === null;
  const featuredSuppressed = fixture.featuredPrediction === undefined ? isFeaturedPickSuppressed(fixture) : fixture.featuredPrediction === null;
  const missingFeaturedPick = !baseline && publishedMarket && !snapshotPick && filtered === undefined && gatedForecast === null && featuredSuppressed;
  const suppressPick = missingFilteredPick || missingFeaturedPick;
  const featured = matchesBaseline ?? retrospective?.pick ?? filtered ?? (publishedMarket && !snapshotPick && !suppressPick
    && (fixture.status === "scheduled" || fixture.featuredDecisionFrozen || isPricedFallbackPick(fixture.featuredPrediction)) ? fixture.featuredPrediction : null);
  // Only a published eligible family is locked. A filter outside the gated families shows the no-pick reason.
  const best = snapshotPick?.family ?? featured?.family ?? (suppressPick ? null : bestCardFamily(fixture, eligible, !publishedMarket));
  const guestFeed = phoneFeed && !offline && !signedIn;
  const gated = lockedPrediction || (snapshotPick ? requiresAccess || gatedForecast !== null
    : !isCompletedFixtureStatus(fixture.status) && (gatedBaseline || best !== null && (requiresAccess || gatedForecast !== null || guestFeed)));
  const shownFamily = best ?? eligible[0]!;
  const coreFamily = isMarketFamily(shownFamily) ? shownFamily : "total-goals";
  const prediction = offline || gated || suppressPick ? null : snapshotPick ? snapshotCardPrediction(snapshotPick)
    : featured ? featuredCardPrediction(featured, retrospective || matchesBaseline ? null : fixture.forecast?.publishedAt ?? null,
      matchesBaseline ? true : retrospective ? false : fixture.forecast?.provisional ?? true)
      : selectedCardPrediction(fixture, coreFamily, !publishedMarket);
  const observation = !prediction || snapshotPick || featured || fixture.marketOdds?.kind !== (fixture.status === "live" ? "in-play" : "pre-match")
    ? null : fixture.marketOdds;
  const selection = prediction?.item.market.selection;
  const livePrice = selection && observation?.kind === "in-play" ? marketOddsPrice(observation, coreFamily, selection) : null;
  const preMatchPrice = featured?.odds ?? (selection && fixture.status === "scheduled" && observation?.kind === "pre-match"
    ? marketOddsPrice(observation, coreFamily, selection) : null);
  const candidatePrice = retrospective || snapshotPick || featured || !selection ? null
    : selectedCardPrice(fixture, coreFamily, !publishedMarket);
  const storedPrice = !filtered && fixture.status === "live" && (!phoneFeed || !candidatePrice?.recovery) ? null : candidatePrice;
  const replayPick = retrospective?.pick;
  const historicalReplayPrice = selection && replayPick?.historicalOdds && replayPick.odds ? displayMarketOddsPrice(replayPick.odds) : null;
  const confirmedPrice = retrospective ? historicalReplayPrice : filtered ? filtered.odds && displayMarketOddsPrice(filtered.odds) : featured?.odds && preMatchPrice
    ? displayMarketOddsPrice(preMatchPrice) : fixture.status === "live" ? livePrice : preMatchPrice;
  const price = !selection ? null : snapshotPick ? { price: snapshotPick.odds }
    : confirmedPrice ? { price: confirmedPrice } : storedPrice;
  const oddsKind = historicalReplayPrice ? "historical-pre-match"
    : (price === storedPrice ? storedPrice?.recovery?.kind : undefined) ?? observation?.kind ?? ((featured?.odds || filtered) && price?.price ? "pre-match" : undefined);
  return { gated, gatedForecast, filtered, retrospective, matchesBaseline, missingFilteredPick, missingFeaturedPick, featured,
    shownFamily, coreFamily, prediction, selection, price, historicalReplayPrice, oddsKind };
}

export type LiveClock = { phase: (typeof liveClockPhases)[number]; minute: number | null; stoppageMinutes?: number | null; observedAt?: UtcInstant };
const providerClockPhases: Readonly<Record<string, LiveClock["phase"]>> = Object.freeze({
  "1H": "first-half", HT: "half-time", "2H": "second-half", ET: "extra-time", BT: "break",
  P: "penalties", INT: "interrupted", SUSP: "suspended", LIVE: "in-play",
});
const runningPhases: ReadonlySet<LiveClock["phase"]> = new Set(["first-half", "second-half", "extra-time", "in-play"]);

/** Paused phases never show a stale minute; an unmapped in-play code stays generic. */
export function liveClockFromProvider(providerStatus: string | null, elapsedMinutes: number | null, stoppageMinutes?: number | null,
  observedAt?: UtcInstant): LiveClock {
  const phase = providerStatus !== null && Object.hasOwn(providerClockPhases, providerStatus) ? providerClockPhases[providerStatus]! : "in-play";
  const minute = runningPhases.has(phase) && Number.isSafeInteger(elapsedMinutes) && elapsedMinutes! >= 0 && elapsedMinutes! <= 200
    ? elapsedMinutes : null;
  const stoppage = minute !== null && Number.isSafeInteger(stoppageMinutes) && stoppageMinutes! > 0 && stoppageMinutes! <= 1000
    ? stoppageMinutes! : null;
  return { phase, minute, ...(stoppage !== null ? { stoppageMinutes: stoppage } : {}),
    ...(minute !== null && observedAt !== undefined ? { observedAt } : {}) };
}

export { isPlayedFinalStatus as hasFinalScoreStatus } from "./market-settlement.ts";
