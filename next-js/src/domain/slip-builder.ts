import { conflictsWithSelection, riskSearchSeeds } from "./slip-risk-search.ts";
import { availabilityFilter, type Availability, type BookingQuote } from "./bookmaker-availability.ts";
import { calendarRules, parseReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange } from "./calendar.ts";
import { dateTimeIntervalRange, type DateTimeInterval } from "./date-time.ts";
import { formatProbabilityValue, parseProbabilityValue, probabilityFraction, type FeedParameters } from "./feed-query.ts";
import { kickoffTimeWindows, validKickoffTime } from "./kickoff-time.ts";
import type { StoredMatchFeedRecord } from "./match-feed.ts";
import type { MarketSource } from "./markets.ts";
import { formatOddsHundredths, oddsRules, parseDecimalOdds } from "./odds.ts";
import { compareDisplayOdds } from "./reference-odds.ts";
import { publicPolicy } from "./public-policy.ts";
import type { SlipForecastReference } from "./slip-forecast-reference.ts";
import { buildSuccessiveKickoffSlips, compareKickoffWindows, compareSlipGenerationPriority, groupSlipKickoffs,
  kickoffOverlap, slipKickoffIntervalMs, slipKickoffProximity, slipKickoffWindow } from "./slip-kickoff-flow.ts";
import { defaultPickPercent, minimumConfigurablePickPercent, slipProbabilityLowerBound } from "./slip-probability.ts";
import type { EditorialSlipOffer, SlipBookmaker } from "./slip-quote.ts";
import { slipGoalExtension, slipMarketHasVerifiedBinding, allowedSlipMarketOutcomes, isSlipGoalExtensionSelection, isSlipMarketFamily, isSlipMarketSelection, matchesSlipForecast,
  slipMarketFamilies, slipMarketOutcomeMaximumLength, slipMarketSelections, type SlipAdditionalGoalForecast, type SlipMarketFamily, type SlipMarketSelection,
  slipTeamGoalSides, type SlipTeamGoalSide, type SlipTotal15Forecast } from "./slip-markets.ts";
export type { SlipForecastReference } from "./slip-forecast-reference.ts";

const maximumCandidates = 800;
/** Builder criteria and operational search limits. */
export const slipBuilderRules = Object.freeze({
  maximumDays: 31, maximumSelections: maximumCandidates, maximumSlips: 100,
  minimumPickPercent: 75,
  minimumOddsHundredths: oddsRules.minimumHundredths, maximumOddsHundredths: Number.MAX_SAFE_INTEGER,
  maximumTotalOddsHundredths: Number.MAX_SAFE_INTEGER,
  maximumCandidates, maximumSearchNodes: 100_000, maximumSearchWork: 100_000,
  maximumCombinations: 2_000, maximumRetainedSelections: 16_000, maximumBatchNodes: 100_000,
});

export type SlipDateTimeInterval = DateTimeInterval & Readonly<{ zone: string }>;
export type SlipCriteria = Readonly<{
  availability?: Availability;
  dateFrom: string; dateTo: string;
  /** Daily kickoff minutes in Africa/Kampala for legacy criteria, or the civil minutes of the interval endpoints. */
  timeFrom: string; timeTo: string;
  /** An exact continuous range takes precedence over the legacy recurring kickoff window. */
  interval?: SlipDateTimeInterval;
  markets: readonly SlipMarketFamily[];
  /** Missing family admits all supported outcomes; explicit lists restrict the choices. */
  outcomes?: Readonly<Partial<Record<SlipMarketFamily, readonly SlipMarketSelection[]>>>;
  /** Independent Automatic sides when team goals uses a partial selection. */
  automaticTeamGoals?: readonly SlipTeamGoalSide[];
  /** Inclusive decimal odds bounds in hundredths; an omitted maximum means unrestricted. */
  totalMin: number; totalMax?: number; oddsMin: number; oddsMax?: number;
  /** Optional whole-slip probability percentage bounds require a qualified joint estimator. */
  totalProbMin?: number; totalProbMax?: number;
  probMin: number; probMax: number; teamsMin: number; teamsMax?: number; slips: number; reuse: boolean;
}>;
export const slipInputFields = ["dateFrom", "dateTo", "timeFrom", "timeTo", "totalMin", "totalMax", "oddsMin", "oddsMax",
  "probMin", "probMax", "totalProbMin", "totalProbMax", "teamsMin", "teamsMax", "slips"] as const;
export type SlipInputs = Partial<Record<typeof slipInputFields[number] | "availability", string>>;
/** Slip-only approved outcome prices leave the ordinary selected-pick feed contract intact. */
export type SlipSelectionPrice = Omit<StoredMatchFeedRecord["prices"][number], "family"> & Readonly<{
  family: SlipMarketFamily; bookmaker?: SlipBookmaker | undefined;
}>;
export type SlipMatchRecord = StoredMatchFeedRecord & Readonly<{
  selectionPrices?: readonly SlipSelectionPrice[];
  total15Forecast?: SlipTotal15Forecast;
  additionalGoalForecast?: SlipAdditionalGoalForecast;
}>;
export type SlipSelection = Readonly<{
  fixtureId: string; kickoffAt: number;
  homeTeam: StoredMatchFeedRecord["homeTeam"]; awayTeam: StoredMatchFeedRecord["awayTeam"]; competition: StoredMatchFeedRecord["competition"];
  family: SlipMarketFamily; selection: SlipMarketSelection; probability: number; odds: string; oddsBasis: "bookmaker" | "median";
  bookmaker?: SlipBookmaker;
  forecast?: SlipForecastReference;
  source?: MarketSource;
  confidence?: number;
  offer?: EditorialSlipOffer;
  /** Private verified target quote. The existing offer retains the independent source receipt. */
  bookingQuote?: BookingQuote;
}>;
export type BuiltSlip = Readonly<{
  id: string; selections: readonly SlipSelection[]; totalOdds: string; oddsBasis: "bookmaker" | "median";
  /** Arithmetic mean of the selected forecasts, never a joint chance of winning the accumulator. */
  averageProbability: number;
}>;
export type SlipBuildResult = Readonly<{
  slips: readonly BuiltSlip[]; qualifyingMatches: number; excludedMissingOdds: number; excludedMissingForecast: number;
  /** A candidate, enumeration, retained-combination or compatible-batch budget was reached. */
  searchLimited: boolean;
  /** Qualified joint estimates for the returned slips only; absent when no joint model is bound. */
  jointProbabilities?: Readonly<Record<string, number>>;
  /** Examined combinations excluded because the joint estimator supplied no valid estimate. */
  excludedUnestimated?: number;
  /** Retained alternatives and branch counts from the bounded editorial search. */
  editorialSearch?: Readonly<{
    alternatives: readonly BuiltSlip[];
    candidateOffers: number;
    bookmakerPrunedBranches: number;
    oddsPrunedBranches: number;
  }>;
}>;
export type SlipRiskRanking = Readonly<{
  assess: (pick: SlipSelection) => { eligible: boolean; conservative: number };
  evaluate: (slip: BuiltSlip) => { eligible: boolean; preferred?: number };
  compare: (a: BuiltSlip, b: BuiltSlip) => number;
  policy: { maximumRepetition: number; maximumLegs: number; maximumSlipRisk: number };
}>;
export type SlipRanking = Readonly<{
  accepts: (slip: BuiltSlip) => boolean;
  compare?: (left: BuiltSlip, right: BuiltSlip) => number;
  /** Compare editorial quality without price, ID or other deterministic ordering tie-breaks. */
  compareQuality?: (left: BuiltSlip, right: BuiltSlip) => number;
  probability?: (slip: BuiltSlip) => number | null;
}>;

export type SlipCriteriaErrorCode = "invalid-query" | "invalid-date-range" | "invalid-time-range" | "invalid-market" | "invalid-pick"
  | "invalid-odds-range" | "invalid-probability-range" | "invalid-selection-range" | "invalid-slip-count";
export class SlipCriteriaError extends RangeError {
  readonly field: keyof SlipCriteria | "query";
  readonly code: SlipCriteriaErrorCode;
  constructor(field: keyof SlipCriteria | "query", code: SlipCriteriaErrorCode) {
    super("Invalid or incompatible slip criteria."); this.name = "SlipCriteriaError"; this.field = field; this.code = code;
  }
}
function fail(field: keyof SlipCriteria | "query", code: SlipCriteriaErrorCode): never { throw new SlipCriteriaError(field, code); }

export function defaultSlipCriteria(today: string): SlipCriteria {
  const from = parseReportingDate(today);
  return { dateFrom: from, dateTo: from, timeFrom: "", timeTo: "", markets: slipMarketFamilies.filter(slipMarketHasVerifiedBinding),
    totalMin: 500, totalMax: 1000, oddsMin: slipBuilderRules.minimumOddsHundredths,
    probMin: defaultPickPercent, probMax: 100, teamsMin: 1, slips: 5, reuse: false };
}
export function slipCriteriaRange({ dateFrom, dateTo, interval }: Pick<SlipCriteria, "dateFrom" | "dateTo" | "interval">) {
  return interval ? dateTimeIntervalRange(interval, interval.zone, slipBuilderRules.maximumDays)
    : validateReportingDateRange(dateFrom, dateTo, slipBuilderRules.maximumDays);
}

const legacyDateTimeKeys = ["dateFrom", "dateTo", "timeFrom", "timeTo"] as const;
const teamAutomaticKey = "auto.team-goals";
const outcomeKeys = new Map(slipMarketFamilies.map((family) => [`picks.${family}`, family]));
const keys = new Set(["availability", ...legacyDateTimeKeys, "start", "end", "tz", "markets", "totalMin", "totalMax", "oddsMin", "oddsMax",
  "probMin", "probMax", "totalProbMin", "totalProbMax", "teamsMin", "teamsMax", "slips", "reuse", "build", teamAutomaticKey, ...outcomeKeys.keys()]);
const parameterLimits = Object.freeze({ maximumEntries: keys.size + slipMarketFamilies.length
  + slipTeamGoalSides.length - 1 + Object.values(slipMarketSelections).reduce((total, selections) => total + selections.length - 1, 0),
  maximumBytes: 2048, maximumValueLength: 256 });
function parameters(input: FeedParameters): Map<string, string> {
  const result = new Map<string, string>();
  // Stream submitted entries: a large repeated key must not allocate an intermediate array or joined string.
  function* entries(): Generator<[string, unknown]> {
    if (input instanceof URLSearchParams) { yield* input.entries(); return; }
    for (const key in input) {
      if (!Object.hasOwn(input, key)) continue;
      const value = input[key];
      const family = outcomeKeys.get(key);
      if (Array.isArray(value) && (key === "markets" || key === "reuse" || key === teamAutomaticKey || family)) {
        const maximum = key === "markets" ? slipMarketFamilies.length : family ? slipMarketSelections[family].length : slipTeamGoalSides.length;
        if (value.length > maximum) fail("query", "invalid-query");
        if ((family || key === teamAutomaticKey) && value.length === 0) fail("outcomes", "invalid-pick");
        for (const item of value) yield [key, item];
      } else yield [key, value];
    }
  }
  let entryCount = 0, queryBytes = 0, marketCount = 0;
  const outcomeCounts = new Map<SlipMarketFamily, number>();
  for (const [key, value] of entries()) {
    if (++entryCount > parameterLimits.maximumEntries) fail("query", "invalid-query");
    if (value === undefined) continue;
    const family = outcomeKeys.get(key);
    const maximumValueLength = family ? slipMarketOutcomeMaximumLength(family) : parameterLimits.maximumValueLength;
    if (!keys.has(key) || typeof value !== "string" || value.length > maximumValueLength) fail("query", "invalid-query");
    // Form encoding is ASCII; this measures encoded UTF-8 bytes, including separators, before any aggregation.
    queryBytes += new URLSearchParams([[key, value]]).toString().length + 1;
    if (queryBytes > parameterLimits.maximumBytes) fail("query", "invalid-query");
    if (key === "markets") {
      marketCount += value.split(",").length;
      if (marketCount > slipMarketFamilies.length) fail("markets", "invalid-market");
    }
    if (family) {
      const count = (outcomeCounts.get(family) ?? 0) + value.split(",").length;
      if (count > slipMarketSelections[family].length) fail("outcomes", "invalid-pick");
      outcomeCounts.set(family, count);
    }
    const previous = result.get(key);
    if (key === "reuse" && previous === "0" && value === "1") { result.set(key, "1"); continue; }
    if (previous !== undefined && (key !== "markets" && key !== teamAutomaticKey && !family || previous === "" || value === "")) {
      fail("query", "invalid-query");
    }
    result.set(key, previous === undefined ? value : `${previous},${value}`);
  }
  if (result.has("build") && result.get("build") !== "1") fail("query", "invalid-query");
  return result;
}
function oddsBound(value: string, field: keyof SlipCriteria): number {
  const match = /^(0|[1-9]\d{0,13})(?:\.(\d{1,2}))?$/u.exec(value);
  if (!match) fail(field, "invalid-odds-range");
  const result = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  return result >= BigInt(slipBuilderRules.minimumOddsHundredths) && result <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(result) : fail(field, "invalid-odds-range");
}
function integer(value: string | undefined, fallback: number, maximum: number, field: keyof SlipCriteria): number {
  const code = field === "slips" ? "invalid-slip-count" : "invalid-selection-range";
  if (value === undefined || value === "" && field !== "slips") return fallback;
  if (!/^[1-9]\d{0,15}$/u.test(value)) fail(field, code);
  const result = Number(value);
  return Number.isSafeInteger(result) && result <= maximum ? result : fail(field, code);
}

function parseSlipInterval(values: Map<string, string>): SlipDateTimeInterval | undefined {
  const from = values.get("start"), to = values.get("end"), zone = values.get("tz");
  if (from === undefined && to === undefined && zone === undefined) return undefined;
  if (legacyDateTimeKeys.some(key => values.has(key))) fail("query", "invalid-query");
  if (!from || !to || !zone) fail("dateFrom", "invalid-date-range");
  try { dateTimeIntervalRange({ from, to }, zone, slipBuilderRules.maximumDays); }
  catch { fail("dateFrom", "invalid-date-range"); }
  return { from, to, zone };
}

export function generatedSlipCriteria(criteria: SlipCriteria): SlipCriteria {
  const probMin = Math.max(criteria.probMin, minimumConfigurablePickPercent);
  if (criteria.probMax < probMin) fail("probMax", "invalid-probability-range");
  return { ...criteria, probMin };
}

export function parseSlipCriteria(input: FeedParameters, today: string): SlipCriteria {
  const defaults = defaultSlipCriteria(today), values = parameters(input), get = (key: string) => values.get(key);
  const interval = parseSlipInterval(values);
  const dateFrom = interval?.from.slice(0, 10) ?? (get("dateFrom") || defaults.dateFrom);
  const dateTo = interval?.to.slice(0, 10) ?? (get("dateTo") || dateFrom);
  const timeFrom = interval?.from.slice(11) ?? get("timeFrom") ?? "", timeTo = interval?.to.slice(11) ?? get("timeTo") ?? "";
  if (!interval) {
    try { validateReportingDateRange(dateFrom, dateTo, slipBuilderRules.maximumDays); }
    catch { fail("dateFrom", "invalid-date-range"); }
    if ((timeFrom !== "" || timeTo !== "") && !validKickoffTime({ from: timeFrom, to: timeTo, zone: publicPolicy.reportingTimeZone })) {
      fail("timeFrom", "invalid-time-range");
    }
  }
  if (get("build") === "1" && get("markets") === undefined) fail("markets", "invalid-market");
  const requested = get("markets")?.split(",") ?? defaults.markets;
  if (requested.length === 0 || requested.length > slipMarketFamilies.length ||
    requested.some((family) => !isSlipMarketFamily(family))) fail("markets", "invalid-market");
  const markets = slipMarketFamilies.filter((family) => requested.includes(family));
  const outcomes: Partial<Record<SlipMarketFamily, readonly SlipMarketSelection[]>> = {};
  for (const family of slipMarketFamilies) {
    const value = get(`picks.${family}`);
    if (value === undefined || value === "auto") continue;
    const choices = value.split(",");
    if (choices.length === 0 || choices.some((selection) => !isSlipMarketSelection(family, selection))) fail("outcomes", "invalid-pick");
    // Native forms retain checked outcome drafts when their market checkbox is unchecked.
    if (!markets.includes(family)) continue;
    outcomes[family] = slipMarketSelections[family].filter((selection) => choices.includes(selection));
  }
  const requestedAutomaticSides = get(teamAutomaticKey)?.split(",");
  let automaticTeamGoals: readonly SlipTeamGoalSide[] | undefined;
  if (requestedAutomaticSides) {
    const sides = slipTeamGoalSides.filter((side) => requestedAutomaticSides.includes(side));
    if (sides.length !== requestedAutomaticSides.length) fail("outcomes", "invalid-pick");
    if (markets.includes("team-goals")) {
      // A native checkbox edit takes precedence over the prior hidden side mode.
      const remaining = sides.filter((side) => !outcomes["team-goals"]?.some((selection) => selection.startsWith(`${side}-`)));
      if (remaining.length && remaining.length < slipTeamGoalSides.length) automaticTeamGoals = remaining;
    }
  }
  const totalMinValue = get("totalMin"), totalMaxValue = get("totalMax");
  const totalMin = totalMinValue === undefined ? defaults.totalMin : oddsBound(totalMinValue, "totalMin");
  const totalMax = totalMaxValue ? oddsBound(totalMaxValue, "totalMax")
    : totalMinValue === undefined && totalMaxValue === undefined ? defaults.totalMax : undefined;
  const oddsMin = get("oddsMin") ? oddsBound(get("oddsMin")!, "oddsMin") : defaults.oddsMin;
  const oddsMax = get("oddsMax") ? oddsBound(get("oddsMax")!, "oddsMax") : undefined;
  if (totalMax !== undefined && totalMin > totalMax) fail("totalMin", "invalid-odds-range");
  if (oddsMax !== undefined && oddsMin > oddsMax) fail("oddsMin", "invalid-odds-range");
  const probMin = !get("probMin") ? defaults.probMin : parseProbabilityValue(get("probMin")!);
  const probMax = !get("probMax") ? defaults.probMax : parseProbabilityValue(get("probMax")!);
  if (probMin === null || probMax === null || probMin > probMax) fail("probMin", "invalid-probability-range");
  const totalProbMin = get("totalProbMin") ? parseProbabilityValue(get("totalProbMin")!) : undefined;
  const totalProbMax = get("totalProbMax") ? parseProbabilityValue(get("totalProbMax")!) : undefined;
  if (totalProbMin === null || totalProbMax === null || (totalProbMin ?? 0) > (totalProbMax ?? 100)) fail("totalProbMin", "invalid-probability-range");
  const teamsMin = integer(get("teamsMin"), defaults.teamsMin, Number.MAX_SAFE_INTEGER, "teamsMin");
  const teamsMax = get("teamsMax") ? integer(get("teamsMax"), 1, Number.MAX_SAFE_INTEGER, "teamsMax") : undefined;
  if (teamsMax !== undefined && teamsMin > teamsMax) fail("teamsMin", "invalid-selection-range");
  const slips = integer(get("slips"), defaults.slips, slipBuilderRules.maximumSlips, "slips"), reuseValue = get("reuse") ?? (defaults.reuse ? "1" : "0");
  if (reuseValue !== "0" && reuseValue !== "1") fail("reuse", "invalid-query");
  const availability = availabilityFilter.optional().safeParse(get("availability") || undefined);
  if (!availability.success) fail("query", "invalid-query");
  return { ...(availability.data && { availability: availability.data }), dateFrom, dateTo, timeFrom, timeTo, ...(interval ? { interval } : {}), markets, ...(Object.keys(outcomes).length > 0 ? { outcomes } : {}),
    ...(automaticTeamGoals ? { automaticTeamGoals } : {}),
    totalMin, ...(totalMax !== undefined ? { totalMax } : {}), oddsMin, ...(oddsMax !== undefined ? { oddsMax } : {}), probMin, probMax,
    ...(totalProbMin !== undefined ? { totalProbMin } : {}), ...(totalProbMax !== undefined ? { totalProbMax } : {}),
    teamsMin, ...(teamsMax !== undefined ? { teamsMax } : {}), slips, reuse: reuseValue === "1" };
}

/** Canonical, complete criteria so a native GET form and an interactive form share one URL. */
export function serializeSlipCriteria(criteria: SlipCriteria): URLSearchParams {
  const result = new URLSearchParams();
  if (criteria.availability) result.set("availability", criteria.availability);
  if (criteria.interval) {
    const { from, to, zone } = criteria.interval;
    result.set("start", from); result.set("end", to); result.set("tz", zone);
  } else {
    for (const key of legacyDateTimeKeys) result.set(key, criteria[key]);
  }
  if (!Array.isArray(criteria.markets) || criteria.markets.length === 0 || criteria.markets.some((family) => !isSlipMarketFamily(family))) fail("markets", "invalid-market");
  result.set("markets", slipMarketFamilies.filter((family) => criteria.markets.includes(family)).join(","));
  if (criteria.outcomes !== undefined) {
    if (!criteria.outcomes || typeof criteria.outcomes !== "object" || Array.isArray(criteria.outcomes)) fail("outcomes", "invalid-pick");
    for (const family in criteria.outcomes) {
      if (!Object.hasOwn(criteria.outcomes, family)) continue;
      if (!isSlipMarketFamily(family)) fail("outcomes", "invalid-pick");
      const choices = criteria.outcomes[family];
      if (!criteria.markets.includes(family) || !Array.isArray(choices) || choices.length === 0 || choices.length > slipMarketSelections[family].length
        || choices.some((selection) => !isSlipMarketSelection(family, selection))) fail("outcomes", "invalid-pick");
    }
    for (const family of slipMarketFamilies) {
      const choices = criteria.outcomes[family];
      if (choices) result.set(`picks.${family}`, slipMarketSelections[family].filter((selection) => choices.includes(selection)).join(","));
    }
  }
  const automaticSides = criteria.automaticTeamGoals;
  if (automaticSides !== undefined) {
    if (!criteria.markets.includes("team-goals") || !Array.isArray(automaticSides) || !automaticSides.length) {
      fail("outcomes", "invalid-pick");
    }
    const sides = slipTeamGoalSides.filter((side) => automaticSides.includes(side));
    if (sides.length !== automaticSides.length ||
      sides.some((side) => criteria.outcomes?.["team-goals"]?.some((selection) => selection.startsWith(`${side}-`)))) fail("outcomes", "invalid-pick");
    if (sides.length < slipTeamGoalSides.length) result.set(teamAutomaticKey, sides.join(","));
  }
  for (const field of ["totalMin", "totalMax", "oddsMin", "oddsMax"] as const) {
    if (criteria[field] === undefined && field.endsWith("Max")) { result.set(field, ""); continue; }
    if (!Number.isSafeInteger(criteria[field]) || criteria[field]! < slipBuilderRules.minimumOddsHundredths) fail(field, "invalid-odds-range");
    result.set(field, formatOddsHundredths(criteria[field]!));
  }
  for (const field of ["probMin", "probMax"] as const) result.set(field, formatProbabilityValue(criteria[field]));
  for (const field of ["totalProbMin", "totalProbMax"] as const) {
    if (criteria[field] !== undefined) result.set(field, formatProbabilityValue(criteria[field]));
  }
  for (const field of ["teamsMin", "teamsMax", "slips"] as const) {
    if (criteria[field] === undefined && field === "teamsMax") { result.set(field, ""); continue; }
    if (!Number.isSafeInteger(criteria[field]) || criteria[field]! < 1) fail(field, field === "slips" ? "invalid-slip-count" : "invalid-selection-range");
    result.set(field, String(criteria[field]));
  }
  if (typeof criteria.reuse !== "boolean") fail("reuse", "invalid-query");
  result.set("reuse", criteria.reuse ? "1" : "0");
  parseSlipCriteria(result, criteria.dateFrom);
  return result;
}

type Candidate = { selection: SlipSelection; scaledOdds: bigint; key: string };
type QuotedPrice = { quote: SlipSelectionPrice; scaled: bigint };
type UnpricedPick = Omit<SlipSelection, "odds" | "oddsBasis" | "bookmaker" | "forecast"> & { forecast: SlipForecastReference };
type Combination = { slip: BuiltSlip; product: bigint; denominator: bigint; key: string; probabilityLowerBound: number; laterLegs: number;
  weakestProbability: number };
const SCALE = 10_000n;
/** Compare canonical two-place slip totals without Number rounding or overflow. */
export function compareSlipTotalOdds(left: string, right: string): number {
  const first = BigInt(left.replace(".", "")), second = BigInt(right.replace(".", ""));
  return first < second ? -1 : first > second ? 1 : 0;
}
export function hasJointProbabilityBounds(criteria: SlipCriteria): boolean {
  return (criteria.totalProbMin ?? 0) > 0 || (criteria.totalProbMax ?? 100) < 100;
}
function compareText(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
function compareCandidates(left: Candidate, right: Candidate): number {
  return right.selection.probability - left.selection.probability
    || (left.scaledOdds > right.scaledOdds ? -1 : left.scaledOdds < right.scaledOdds ? 1 : 0) || compareText(left.key, right.key);
}
function compareSlipKickoffs(left: BuiltSlip, right: BuiltSlip): number {
  const a = slipKickoffWindow(left), b = slipKickoffWindow(right);
  return (a.end - a.start) - (b.end - b.start) || a.end - b.end;
}
function compareCombinationPrices(left: Combination, right: Combination): number {
  const oddsDifference = left.denominator === right.denominator ? left.product - right.product
    : left.product * right.denominator - right.product * left.denominator;
  return (oddsDifference > 0n ? -1 : oddsDifference < 0n ? 1 : 0)
    || left.slip.selections.length - right.slip.selections.length || compareText(left.key, right.key);
}
function candidateWithQuote(pick: UnpricedPick, { quote, scaled }: QuotedPrice): Candidate {
  const { fixtureId, family, selection, probability, forecast } = pick;
  const key = `${fixtureId}:${family}:${selection}:${probability}:${quote.price}`
    + `:${forecast.cycleId}:${forecast.revisionId}:${forecast.publishedAt}` + (quote.bookmaker ? `:${quote.bookmaker.id}` : "");
  return { key, scaledOdds: scaled, selection: { ...pick, odds: quote.price, oddsBasis: quote.basis,
    ...(quote.bookmaker ? { bookmaker: quote.bookmaker } : {}) } };
}
export function totalText(product: bigint, denominator: bigint): string {
  const hundredths = (product * 200n + denominator) / (denominator * 2n);
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}
export function slipSelectionIdentity({ fixtureId, family, selection }: SlipSelection): string {
  return `${fixtureId}:${family}:${selection}`;
}
export function slipCombinationIdentity(selections: readonly SlipSelection[]): string {
  return selections.map(slipSelectionIdentity).sort().join("|");
}
function combination(selected: readonly Candidate[], product: bigint, laterLegs: number): Combination {
  const ordered = [...selected].sort((left, right) => left.selection.kickoffAt - right.selection.kickoffAt || compareText(left.key, right.key));
  const selections = ordered.map((candidate) => candidate.selection), key = selected.map((candidate) => candidate.key).sort().join("|");
  const denominator = SCALE ** BigInt(selected.length);
  let probabilitySum = 0, weakestProbability = 1;
  for (const { probability } of selections) {
    probabilitySum += probability;
    weakestProbability = Math.min(weakestProbability, probability);
  }
  return { key, product, denominator, laterLegs, probabilityLowerBound: slipProbabilityLowerBound(probabilitySum, selections.length), weakestProbability,
    slip: { id: key, selections, totalOdds: totalText(product, denominator),
      oddsBasis: selections[0]!.oddsBasis, averageProbability: probabilitySum / selections.length } };
}

/**
 * Carry unfinished groups into the next kickoff window. Keep these proposals alongside
 * full-day alternatives so enumeration limits cannot exhaust the budget on one early
 * window or one slip length. No proposal reserves a fixture before batch comparison.
 */
function progressiveCombinations(candidates: readonly Candidate[], origin: number, minimum: number, maximum: number | undefined,
  accepts: (slip: BuiltSlip) => boolean, shouldContinue?: () => boolean) {
  const windows = groupSlipKickoffs(candidates, item => item.selection.kickoffAt, origin);
  const accumulated: Candidate[] = [];
  const proposals = new Map<string, Combination>();
  const floor = BigInt(minimum), ceiling = maximum === undefined ? undefined : BigInt(maximum);
  const draft: Candidate[] = [], fixtures = new Set<string>();
  let product = 1n, denominator = 1n;
  function reset() {
    draft.length = 0;
    fixtures.clear();
    product = denominator = 1n;
  }
  function extend(values: readonly Candidate[]) {
    for (const candidate of values) {
      if (fixtures.has(candidate.selection.fixtureId)) continue;
      draft.push(candidate);
      fixtures.add(candidate.selection.fixtureId);
      product *= candidate.scaledOdds;
      denominator *= SCALE;
      while (ceiling !== undefined && product * 100n >= ceiling * denominator) {
        const first = draft.shift()!;
        product /= first.scaledOdds;
        denominator /= SCALE;
        fixtures.delete(first.selection.fixtureId);
      }
      if (product * 100n < floor * denominator) continue;
      const value = combination(draft, product, 0);
      if (!proposals.has(value.key) && accepts(value.slip)) proposals.set(value.key, value);
      reset();
    }
  }
  for (const start of [...windows.keys()].sort((a, b) => a - b)) {
    if (shouldContinue?.() === false) return [];
    const current = windows.get(start)!;
    extend(current);
    accumulated.push(...current);
  }
  // Also cover stronger later picks and the shortest reachable depths even on very low prices.
  reset();
  extend(candidates);
  reset();
  extend(accumulated.sort((a, b) => Number(b.scaledOdds - a.scaledOdds)));
  return [...proposals.values()];
}

type CompletionBounds = Readonly<{ minimum: (start: number, count: number) => bigint | undefined;
  maximum: (start: number, count: number) => bigint | undefined;
  fitsTwoPrices?: (start: number, count: number, minimum: bigint, maximum: bigint) => boolean }>;
type PriceNode = Readonly<{ count: number; product: bigint; left?: PriceNode | undefined; right?: PriceNode | undefined }>;
/**
 * Persistent suffix price multisets give exact cheapest/dearest k-product bounds in O(log n).
 * Sharing unchanged branches avoids an O(n × maximum slip length) matrix of large BigInts.
 * Ignoring fixture conflicts only widens the bounds, so pruning remains conservative.
 */
function completionBounds(candidates: readonly Candidate[], checkTwoPrices = false): CompletionBounds {
  const prices = [...new Set(candidates.map((candidate) => candidate.scaledOdds))]
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  const positions = new Map(prices.map((price, index) => [price, index]));
  const suffixes: (PriceNode | undefined)[] = Array(candidates.length + 1);
  function insert(node: PriceNode | undefined, low: number, high: number, position: number, price: bigint): PriceNode {
    if (low === high) return { count: (node?.count ?? 0) + 1, product: (node?.product ?? 1n) * price };
    const middle = Math.floor((low + high) / 2);
    const left = position <= middle ? insert(node?.left, low, middle, position, price) : node?.left;
    const right = position > middle ? insert(node?.right, middle + 1, high, position, price) : node?.right;
    return { count: (left?.count ?? 0) + (right?.count ?? 0), product: (left?.product ?? 1n) * (right?.product ?? 1n), left, right };
  }
  for (let index = candidates.length - 1; index >= 0; index--) {
    const price = candidates[index]!.scaledOdds;
    suffixes[index] = insert(suffixes[index + 1], 0, prices.length - 1, positions.get(price)!, price);
  }
  function bound(start: number, count: number, greatest: boolean): bigint | undefined {
    if (count === 0) return 1n;
    const root = suffixes[start];
    if (!root || root.count < count) return undefined;
    function take(node: PriceNode, low: number, high: number, count: number): bigint {
      if (count === node.count) return node.product;
      if (low === high) return prices[low]! ** BigInt(count);
      const middle = Math.floor((low + high) / 2), first = greatest ? node.right : node.left, second = greatest ? node.left : node.right;
      if (count <= (first?.count ?? 0)) return greatest
        ? take(first!, middle + 1, high, count) : take(first!, low, middle, count);
      const remaining = count - (first?.count ?? 0);
      return (first?.product ?? 1n) * (greatest ? take(second!, low, middle, remaining) : take(second!, middle + 1, high, remaining));
    }
    return take(root, 0, prices.length - 1, count);
  }
  // With two prices, a gap between possible products can rule out a large range of slip lengths.
  function fitsTwoPrices(start: number, count: number, minimum: bigint, maximum: bigint): boolean {
    const root = suffixes[start]!;
    let low = Math.max(0, count - (root.left?.count ?? 0));
    let high = Math.min(count, root.right?.count ?? 0);
    while (low <= high) {
      const expensiveCount = Math.floor((low + high) / 2);
      const product = prices[0]! ** BigInt(count - expensiveCount) * prices[1]! ** BigInt(expensiveCount);
      if (product < minimum) low = expensiveCount + 1;
      else if (product > maximum) high = expensiveCount - 1;
      else return true;
    }
    return false;
  }
  return { minimum: (start, count) => bound(start, count, false), maximum: (start, count) => bound(start, count, true),
    ...(checkTwoPrices && prices.length === 2 && { fitsTwoPrices }) };
}

/** The Builder maximizes count first. Editorial batches can only gain volume at equal or better quality. */
function compatibleBatch(combinations: readonly Combination[], requested: number, seed: readonly Combination[],
  options?: Readonly<{ compareQuality: (left: Combination, right: Combination) => number; reuse: boolean;
    byPick?: boolean; qualityFirst?: boolean; shouldContinue?: () => boolean }>,
  maximumNodes: number = slipBuilderRules.maximumBatchNodes): { slips: BuiltSlip[]; limited: boolean; nodes: number } {
  const allocation = (pick: SlipSelection) => options?.byPick ? slipSelectionIdentity(pick) : pick.fixtureId;
  const order = new Map(combinations.map((item, index) => [item.key, index]));
  let best = [...seed].sort((left, right) => order.get(left.key)! - order.get(right.key)!), nodes = 0, limited = false, complete = false;
  const selected: Combination[] = [], fixtures = new Set<string>();
  const compareQuality = options?.compareQuality;
  const qualityFirst = options?.qualityFirst;
  const windows = new Map(compareQuality && !qualityFirst ? combinations.map(({ key, slip }) => [key, slipKickoffWindow(slip)] as const) : []);
  function kickoffCost(batch: readonly Combination[]) {
    const intervals = batch.map(({ key }) => windows.get(key)!);
    return { overlap: kickoffOverlap(intervals), span: intervals.reduce((sum, { start, end }) => sum + end - start, 0) };
  }
  let bestKickoff = compareQuality && !qualityFirst ? kickoffCost(best) : null;
  function betterBatch() {
    if (!qualityFirst && selected.length !== best.length) return selected.length > best.length;
    if (compareQuality) {
      for (let index = 0; index < Math.min(selected.length, best.length); index++) {
        const difference = compareQuality(selected[index]!, best[index]!);
        if (difference !== 0) return difference < 0;
      }
      if (qualityFirst) return selected.length > best.length;
      const current = kickoffCost(selected);
      const difference = current.overlap - bestKickoff!.overlap || current.span - bestKickoff!.span;
      if (difference !== 0) return difference < 0;
    }
    const firstDifferent = selected.findIndex((item, index) => item.key !== best[index]!.key);
    return firstDifferent >= 0 && order.get(selected[firstDifferent]!.key)! < order.get(best[firstDifferent]!.key)!;
  }
  function couldMatchBest(start: number) {
    const available = selected.length + combinations.length - start;
    if (!qualityFirst && available < best.length) return false;
    if (!compareQuality || !qualityFirst && best.length < requested) return true;
    // The suffix's first candidates are an upper bound even when some of their fixtures conflict.
    for (let index = 0; index < Math.min(available, best.length); index++) {
      const candidate = selected[index] ?? combinations[start + index - selected.length]!;
      const difference = compareQuality(candidate, best[index]!);
      if (difference !== 0) return difference < 0;
    }
    return !qualityFirst || best.length < requested && available > best.length;
  }
  function visit(start: number) {
    if (betterBatch()) {
      best = [...selected];
      if (bestKickoff) bestKickoff = kickoffCost(best);
    }
    if (selected.length === requested) {
      if (!compareQuality) { best = [...selected]; complete = true; }
      return;
    }
    if (!couldMatchBest(start)) return;
    for (let index = start; index < combinations.length && !complete && !limited; index++) {
      if (!couldMatchBest(index)) break;
      if (nodes >= maximumNodes || nodes % 256 === 0 && options?.shouldContinue?.() === false) { limited = true; break; }
      nodes++;
      const current = combinations[index]!;
      if (!options?.reuse) {
        if (current.slip.selections.some((item) => fixtures.has(allocation(item)))) continue;
        current.slip.selections.forEach((item) => fixtures.add(allocation(item)));
      }
      selected.push(current);
      visit(index + 1);
      selected.pop();
      if (!options?.reuse) current.slip.selections.forEach((item) => fixtures.delete(allocation(item)));
    }
  }
  visit(0);
  return { slips: best.map((item) => item.slip), limited, nodes };
}

/** Uses only public, current, pre-cutoff published outcome probabilities and their own approved fresh prices.
 * No provider calls, synthetic prices, score guesses, stored slip writes or joint-probability assumptions. */
export type EditorialSlipSearch = Readonly<{
  selections: readonly SlipSelection[];
  exclusiveMaximum: boolean;
  priorFixtures?: ReadonlySet<string>;
  byPick?: boolean;
  legLimit?: number;
  order?: (values: readonly SlipSelection[]) => readonly SlipSelection[];
  combinationIdentity?: (values: readonly SlipSelection[]) => string;
  /** Seed the full-day search from each 30-minute window, using this day's kickoff origin. */
  progressiveKickoffOrigin?: number;
  latestFirstKickoffAt?: number;
  /** Search the full eligible window, keeping bookmaker pools separate by default. */
  searchAcrossKickoffs?: boolean;
  allowMixedBookmakers?: boolean;
  includeAlternatives?: boolean;
  preferFewerLaterLegs?: boolean;
  /** The selector ranks within each permitted later-leg count by its conservative probability lower bound. */
  rankSingleByLowerBound?: boolean;
  maximumSearchNodes?: number;
  recordSearchWork?: (work: number) => void;
  shouldContinue?: () => boolean;
}>;

/** Apply the very same per-pick constraints before limiting a stored Builder cohort. */
export function qualifyingSlipFixtures(criteria: SlipCriteria, records: readonly SlipMatchRecord[], asOf: number) {
  return collectCandidates(criteria, records, asOf, undefined, { allowPublishedFallback: true }).qualifying;
}

function collectCandidates(criteria: SlipCriteria, records: readonly SlipMatchRecord[], asOf: number, ranking: SlipRanking | undefined,
  options: Readonly<{ allowPublishedFallback?: boolean; editorial?: EditorialSlipSearch }>) {
  const range = slipCriteriaRange(criteria);
  const interval = criteria.interval;
  const repeatedMinute = interval && interval.from === interval.to &&
    range.window.endExclusive - range.window.startInclusive > 60_000;
  // A repeated local minute can have two distinct occurrences. Exclude the intervening clock values.
  const timeWindows = repeatedMinute
    ? kickoffTimeWindows(range, { from: interval.from.slice(11), to: interval.to.slice(11), zone: interval.zone })
    : !interval && criteria.timeFrom !== ""
      ? kickoffTimeWindows(range, { from: criteria.timeFrom, to: criteria.timeTo, zone: publicPolicy.reportingTimeZone })
      : null;
  const candidates: Candidate[] = [];
  const seen = new Set<string>(), qualifying = new Set<string>();
  let excludedMissingOdds = 0, excludedMissingForecast = 0;
  const minimumProbability = probabilityFraction(criteria.probMin);
  const maximumProbability = probabilityFraction(criteria.probMax);
  const minimumOdds = BigInt(criteria.oddsMin) * 100n;
  const maximumOdds = Math.min(criteria.oddsMax ?? Infinity, criteria.totalMax ?? Infinity);
  const maximumScaledOdds = Number.isFinite(maximumOdds) ? BigInt(maximumOdds) * 100n : null;
  const marketOutcomes = new Map(criteria.markets.map((family) => [family, allowedSlipMarketOutcomes(family, criteria)]));
  for (const selection of options.editorial?.selections ?? []) {
    const { bookmaker, forecast, offer } = selection, scaled = parseDecimalOdds(selection.odds)?.scaled;
    if (!bookmaker || !forecast || !offer || selection.oddsBasis !== "bookmaker" ||
      !criteria.markets.includes(selection.family) || !Number.isFinite(selection.probability)
      || selection.probability < minimumProbability || selection.probability > maximumProbability ||
      selection.kickoffAt < range.window.startInclusive || selection.kickoffAt >= range.window.endExclusive ||
      selection.kickoffAt <= asOf + calendarRules.cutoffSecondsBeforeKickoff * 1000 ||
      scaled === undefined || scaled < minimumOdds || maximumScaledOdds !== null && scaled > maximumScaledOdds) continue;
    const fixtureBook = `${options.editorial?.byPick ? slipSelectionIdentity(selection) : selection.fixtureId}:${bookmaker.id}`;
    if (seen.has(fixtureBook)) continue;
    seen.add(fixtureBook);
    qualifying.add(selection.fixtureId);
    const key = [selection.fixtureId, selection.family, selection.selection, selection.probability, selection.odds,
      forecast.cycleId, forecast.revisionId, forecast.publishedAt, bookmaker.id].join(":");
    candidates.push({ selection, key, scaledOdds: scaled });
  }
  for (const record of options.editorial ? [] : records) {
    if (seen.has(record.fixtureId)) continue;
    seen.add(record.fixtureId);
    const kickoff = record.kickoffAt;
    if (record.status !== "scheduled" || kickoff === null || kickoff <= asOf + calendarRules.cutoffSecondsBeforeKickoff * 1000
      || kickoff < range.window.startInclusive || kickoff >= range.window.endExclusive
      || timeWindows && !timeWindows.some((window) => kickoff >= window.start && kickoff < window.end)) continue;
    const forecast = record.forecast;
    if (record.cycle?.state !== "open" || record.cycle.mode !== "current" || record.update.prediction !== "current"
      || !forecast || record.cycleId === null || forecast.provisional && (!options.allowPublishedFallback || ranking !== undefined)
      || forecast.updateDelayed || forecast.publishedAt > asOf
      || forecast.publishedAt >= kickoff - calendarRules.cutoffSecondsBeforeKickoff * 1000) { excludedMissingForecast++; continue; }
    const provisionalMinimum = Math.max(minimumProbability, slipBuilderRules.minimumPickPercent / 100);
    const quotes: readonly SlipSelectionPrice[] = record.selectionPrices ?? record.prices;
    const quotesByPick = new Map<string, SlipSelectionPrice[]>();
    for (const quote of quotes) {
      const key = `${quote.family}\0${quote.selection}`;
      const offers = quotesByPick.get(key);
      if (offers) offers.push(quote);
      else quotesByPick.set(key, [quote]);
    }
    const reference: SlipForecastReference = { cycleId: record.cycleId, revisionId: forecast.revisionId, publishedAt: forecast.publishedAt };
    const available: { family: SlipMarketFamily; probabilities: Readonly<Record<string, number>>; minimum: number }[] =
      forecast.markets.flatMap(({ market, outcome }) =>
      criteria.markets.includes(market.family) && (!outcome || outcome.status === "pending") && (!forecast.provisional || market.source !== "ai")
        ? [{ family: market.family, probabilities: market.probabilities as Readonly<Record<string, number>>,
          minimum: forecast.provisional && market.source !== "local-engine" ? provisionalMinimum : minimumProbability }] : []);
    const total15 = record.total15Forecast;
    if (options.allowPublishedFallback && ranking === undefined && criteria.markets.includes("total-goals") && total15
      && matchesSlipForecast(total15.reference, reference) && (!forecast.provisional || total15.source === "local-poisson")) {
      available.push({ family: "total-goals", probabilities: total15.probabilities,
        minimum: total15.source === "local-poisson" ? minimumProbability : provisionalMinimum });
    }
    const additional = record.additionalGoalForecast;
    if (options.allowPublishedFallback && ranking === undefined && additional && matchesSlipForecast(additional.reference, reference)) {
      for (const { key, source, probabilities } of additional.markets) {
        const market = slipGoalExtension(key);
        if (!market || !criteria.markets.includes(market.family) || forecast.provisional && source !== "local-poisson") continue;
        available.push({ family: market.family, probabilities: Object.fromEntries(market.selections.flatMap((selection, index) => {
            const probability = probabilities[market.picks[index]!];
            return probability === undefined ? [] : [[selection, probability]];
          })),
          minimum: source === "local-poisson" ? minimumProbability : provisionalMinimum });
      }
    }
    let hasRequestedForecast = false, missingOdds = false;
    for (const { family, probabilities, minimum } of available) {
      // The feed's featured recommendation does not constrain this custom search.
      const requested = marketOutcomes.get(family)!;
      for (const selection of requested) {
        const probability = probabilities[selection];
        if (!isSlipMarketSelection(family, selection) || probability === undefined || !Number.isFinite(probability)) continue;
        hasRequestedForecast = true;
        if (probability < minimum || probability > maximumProbability) continue;
        let chosen: QuotedPrice | null = null;
        for (const quote of quotesByPick.get(`${family}\0${selection}`) ?? []) {
          if (quote.basis !== "bookmaker" ||
            isSlipGoalExtensionSelection(selection) && !quote.bookmaker ||
            quote.retrievedAt > asOf || quote.providerUpdatedAt !== null && quote.providerUpdatedAt > asOf) continue;
          const odds = parseDecimalOdds(quote.price);
          if (!odds) continue;
          if (!chosen || compareDisplayOdds(odds.scaled, chosen.scaled, quote.bookmaker?.id ?? 0, chosen.quote.bookmaker?.id ?? 0) < 0)
            chosen = { quote, scaled: odds.scaled };
        }
        if (!chosen) { missingOdds = true; continue; }
        if (chosen.scaled < minimumOdds || maximumScaledOdds !== null && chosen.scaled > maximumScaledOdds) continue;
        const pick = { fixtureId: record.fixtureId, kickoffAt: kickoff,
          homeTeam: record.homeTeam, awayTeam: record.awayTeam, competition: record.competition, family,
          selection, probability, forecast: reference };
        candidates.push(candidateWithQuote(pick, chosen));
        qualifying.add(record.fixtureId);
      }
    }
    if (!hasRequestedForecast) excludedMissingForecast++;
    if (missingOdds && !qualifying.has(record.fixtureId)) excludedMissingOdds++;
  }
  return { candidates, qualifying, range, excludedMissingOdds, excludedMissingForecast };
}

export function buildSlips(criteria: SlipCriteria, records: readonly SlipMatchRecord[], asOf: number, ranking?: SlipRanking,
  options: Readonly<{ allowPublishedFallback?: boolean; reserveCandidateFixtures?: boolean; groupByKickoff?: boolean; kickoffFirst?: boolean;
    risk?: SlipRiskRanking; chronologicalKickoffs?: boolean; generationPriority?: boolean; editorial?: EditorialSlipSearch }> = {}): SlipBuildResult {
  serializeSlipCriteria(criteria); utcInstantFromEpochMilliseconds(asOf);
  if (hasJointProbabilityBounds(criteria) && !ranking?.probability) throw new RangeError("Whole-slip probability bounds require a qualified joint estimator.");
  const collected = collectCandidates(criteria, records, asOf, ranking, options);
  const { qualifying, range, excludedMissingOdds, excludedMissingForecast } = collected;
  let candidates = collected.candidates, searchLimited = false;
  const risk = options.risk;
  if (risk) {
    candidates = candidates.filter(({ selection }) => risk.assess(selection).eligible);
    qualifying.clear();
    for (const { selection } of candidates) qualifying.add(selection.fixtureId);
  }
  const allocation = (pick: SlipSelection) => options.editorial?.byPick ? slipSelectionIdentity(pick) : pick.fixtureId;
  const isAboveMaximum = (scaled: bigint, maximum: bigint) => options.editorial?.exclusiveMaximum ? scaled >= maximum : scaled > maximum;
  const chronologicalKickoffs = !risk && options.chronologicalKickoffs === true;
  const groupByKickoff = options.groupByKickoff === true && !options.editorial;
  const generationPriority = options.generationPriority === true && !options.editorial;
  const candidateOrder = options.kickoffFirst || chronologicalKickoffs && !!options.editorial ? (left: Candidate, right: Candidate) =>
    left.selection.kickoffAt - right.selection.kickoffAt || compareCandidates(left, right) : compareCandidates;
  candidates.sort(risk ? (a, b) => risk.assess(b.selection).conservative - risk.assess(a.selection).conservative || candidateOrder(a,b) : candidateOrder);
  if (options.editorial?.order) {
    const bySelection = new Map(candidates.map((candidate) => [candidate.selection, candidate]));
    candidates = options.editorial.order(candidates.map(({ selection }) => selection)).map((selection) => bySelection.get(selection)!);
  }
  const latestFirstKickoffAt = options.editorial?.latestFirstKickoffAt;
  const searchAcrossKickoffs = options.editorial?.searchAcrossKickoffs === true;
  const sameBookmaker = options.editorial !== undefined && !options.editorial.allowMixedBookmakers;
  const preferFewerLaterLegs = options.editorial?.preferFewerLaterLegs === true && latestFirstKickoffAt !== undefined;
  const singleKickoffSlip = chronologicalKickoffs && criteria.slips === 1;
  const rankSingleByLowerBound = singleKickoffSlip && !ranking?.probability ||
    options.editorial?.rankSingleByLowerBound === true && criteria.slips === 1 && !options.editorial.includeAlternatives;
  const shouldContinue = options.editorial?.shouldContinue;
  const origin = options.editorial?.progressiveKickoffOrigin;
  const progressive = origin !== undefined && ranking && !sameBookmaker && options.editorial?.exclusiveMaximum
    ? progressiveCombinations(candidates, origin, criteria.totalMin, criteria.totalMax, ranking.accepts, shouldContinue) : [];
  if (latestFirstKickoffAt !== undefined && (!searchAcrossKickoffs || !sameBookmaker || preferFewerLaterLegs)) {
    // Put first legs inside the release horizon ahead of later legs. Preserve candidate order within both groups.
    candidates.sort((left, right) => Number(left.selection.kickoffAt > latestFirstKickoffAt)
      - Number(right.selection.kickoffAt > latestFirstKickoffAt));
  }
  if (candidates.length > slipBuilderRules.maximumCandidates) {
    if (options.reserveCandidateFixtures || options.editorial) {
      const firstByFixture = new Map<string, Candidate>(), releasedByBookmaker = new Map<number, Candidate>();
      for (const candidate of candidates) {
        const { fixtureId, kickoffAt, bookmaker } = candidate.selection;
        if (!firstByFixture.has(fixtureId)) firstByFixture.set(fixtureId, candidate);
        if (searchAcrossKickoffs && sameBookmaker && latestFirstKickoffAt !== undefined && kickoffAt <= latestFirstKickoffAt
          && bookmaker && !releasedByBookmaker.has(bookmaker.id)) releasedByBookmaker.set(bookmaker.id, candidate);
      }
      // A bounded same-book search needs a released leg before it can use distant high-probability offers.
      const kept = new Set([...releasedByBookmaker.values()].slice(0, slipBuilderRules.maximumCandidates));
      const coveredFixtures = new Set([...kept].map(({ selection }) => selection.fixtureId));
      for (const [fixtureId, candidate] of firstByFixture) {
        if (kept.size === slipBuilderRules.maximumCandidates) break;
        if (!coveredFixtures.has(fixtureId)) kept.add(candidate);
      }
      for (const candidate of candidates) {
        if (kept.size === slipBuilderRules.maximumCandidates) break;
        kept.add(candidate);
      }
      candidates = candidates.filter((candidate) => kept.has(candidate));
    }
    candidates.length = Math.min(candidates.length, slipBuilderRules.maximumCandidates);
    searchLimited = true;
  }
  let candidateGroups = [candidates];
  if (searchAcrossKickoffs && sameBookmaker) {
    // A same-book slip never needs completion bounds or branch visits from another bookmaker.
    const byBookmaker = new Map<number, Candidate[]>();
    for (const candidate of candidates) {
      const bookmakerId = candidate.selection.bookmaker!.id;
      const group = byBookmaker.get(bookmakerId);
      if (group) group.push(candidate);
      else byBookmaker.set(bookmakerId, [candidate]);
    }
    candidateGroups = [...byBookmaker.values()];
  }
  const pools = chronologicalKickoffs ? [] : candidateGroups.map((values) => {
    const bounds = completionBounds(values, options.editorial?.allowMixedBookmakers);
    return { candidates: values, bounds, available: values, availableBounds: bounds, reservedFixtures: 0 };
  });
  const retained: Combination[] = [], diversified: Combination[] = [], diversifiedFixtures = new Set<string>();
  const probability = ranking?.probability;
  const compareSlips = ranking?.compare;
  const quality = (item: Combination) => probability ? probability(item.slip)! : item.probabilityLowerBound;
  const compareQuality = (left: Combination, right: Combination) => quality(right) - quality(left);
  const compareGeneration = (left: Combination, right: Combination) => compareSlipGenerationPriority({
    probability: quality(left), oddsProduct: left.product, oddsDenominator: left.denominator,
    matchCount: left.slip.selections.length, kickoff: slipKickoffProximity(left.slip.selections),
  }, {
    probability: quality(right), oddsProduct: right.product, oddsDenominator: right.denominator,
    matchCount: right.slip.selections.length, kickoff: slipKickoffProximity(right.slip.selections),
  });
  const compareRank = compareSlips ? (left: Combination, right: Combination) => compareSlips(left.slip, right.slip)
    : (left: Combination, right: Combination) => quality(right) - quality(left) || compareCombinationPrices(left, right);
  const compareGenerationRank = (left: Combination, right: Combination) => compareGeneration(left, right) || compareRank(left, right);
  const compareBatchPriority = options.kickoffFirst ? (left: Combination, right: Combination) =>
    compareKickoffWindows(slipKickoffWindow(left.slip), slipKickoffWindow(right.slip)) || compareQuality(left, right) : compareQuality;
  const compare = risk ? (a: Combination, b: Combination) => risk.compare(a.slip, b.slip) || compareRank(a, b)
    : generationPriority ? compareGenerationRank : chronologicalKickoffs ? (left: Combination, right: Combination) => compareGeneration(left, right)
    || compareRank(left, right)
    : groupByKickoff ? (left: Combination, right: Combination) => compareBatchPriority(left, right)
      || compareSlipKickoffs(left.slip, right.slip) || compareRank(left, right) : compareRank;
  let searchNodes = 0, searchWork = 0, exhausted = false, retainedSelections = 0;
  let remainingBatchNodes: number = slipBuilderRules.maximumBatchNodes;
  let retainedSelectionLimit: number = slipBuilderRules.maximumRetainedSelections;
  const availableFixtures = new Set(candidates.map((candidate) => candidate.selection.fixtureId)).size;
  const maximumSelections = Math.min(criteria.teamsMax ?? availableFixtures, availableFixtures, risk?.policy.maximumLegs ?? Infinity);
  const denominators = Array.from({ length: maximumSelections + 1 }, (_, count) => SCALE ** BigInt(count));
  const minimumProducts = denominators.map((denominator) => BigInt(criteria.totalMin) * denominator);
  const maximumProducts = criteria.totalMax === undefined ? null : denominators.map((denominator) => BigInt(criteria.totalMax!) * denominator);
  const candidateIndexes = new Map(candidates.map((candidate, index) => [candidate, index]));
  const maximumSearchNodes = options.editorial?.maximumSearchNodes ?? slipBuilderRules.maximumSearchNodes;
  const maximumSearchWork = Math.min(maximumSearchNodes, slipBuilderRules.maximumSearchWork);
  // At most one quarter of the existing node budget seeds disjoint slips before broad ranked enumeration.
  const diversificationBudget = Math.floor(maximumSearchNodes / 4), seedResults = new Map<string, boolean>();
  const diversificationWork = Math.floor(maximumSearchWork / 4);
  let diversificationLimited = false;
  let fewestLaterLegs = Infinity;
  const selected: Candidate[] = [], fixtures = new Set<string>();
  const lastReleasedByPool = new WeakMap<readonly Candidate[], number>();
  const alternatives: BuiltSlip[] | undefined = options.editorial?.includeAlternatives ? [] : undefined;
  let bookmakerPrunedBranches = 0, oddsPrunedBranches = 0;
  function setRetained(index: number, value: Combination) {
    retained[index] = value;
  }
  function swapRetained(first: number, second: number) {
    const value = retained[first]!;
    setRetained(first, retained[second]!);
    setRetained(second, value);
  }
  function sinkRetained(index: number) {
    while (index * 2 + 1 < retained.length) {
      let worse = index * 2 + 1;
      if (worse + 1 < retained.length && compare(retained[worse + 1]!, retained[worse]!) > 0) worse++;
      if (compare(retained[worse]!, retained[index]!) <= 0) break;
      swapRetained(index, worse);
      index = worse;
    }
  }
  function retain(value: Combination): boolean {
    if (risk && !risk.evaluate(value.slip).eligible) return false;
    if (ranking && !ranking.accepts(value.slip)) return false;
    if (ranking?.probability) {
      const probability = ranking.probability(value.slip), tolerance = Number.EPSILON * value.slip.selections.length * 2;
      if (probability === null || !Number.isFinite(probability) || probability < 0 || probability > 1
        || probability < probabilityFraction(criteria.totalProbMin ?? 0) - tolerance
        || probability > probabilityFraction(criteria.totalProbMax ?? 100) + tolerance) return false;
    }
    // A small disjoint reserve prevents the best-scoring heap from crowding out a feasible large batch.
    if (!criteria.reuse && diversified.length < criteria.slips
      && value.slip.selections.every((item) => !diversifiedFixtures.has(allocation(item)))) {
      diversified.push(value); value.slip.selections.forEach((item) => diversifiedFixtures.add(allocation(item)));
    }
    if (rankSingleByLowerBound || singleKickoffSlip) {
      if (!retained.length || compare(value, retained[0]!) < 0) retained[0] = value;
      return true;
    }
    // The worst-ranked root can be discarded until both combination and aggregate-leg budgets fit.
    // The disjoint reserve contains at most maximumCandidates further legs, keeping final payloads bounded.
    retainedSelections += value.slip.selections.length;
    let index = retained.length;
    setRetained(index, value);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (compare(retained[index]!, retained[parent]!) <= 0) break;
      swapRetained(index, parent);
      index = parent;
    }
    while (retained.length > slipBuilderRules.maximumCombinations || retainedSelections > retainedSelectionLimit) {
      searchLimited = true;
      retainedSelections -= retained[0]!.slip.selections.length;
      const last = retained.pop()!;
      if (!retained.length) break;
      setRetained(0, last);
      sinkRetained(0);
    }
    return true;
  }
  function enumerate(pool: readonly Candidate[], prices: CompletionBounds, start: number, target: number, product: bigint,
    diversifying = false, laterLegs = 0, bestPossibleBound = 1, borrowThrough?: number): boolean {
    const anchorThrough = borrowThrough ?? latestFirstKickoffAt;
    const minimizeBorrowing = preferFewerLaterLegs;
    if (minimizeBorrowing && laterLegs > fewestLaterLegs) return false;
    // Remaining selections can contribute at most one each, so they cannot improve this partial bound.
    if (rankSingleByLowerBound && (!minimizeBorrowing || laterLegs === fewestLaterLegs)
      && (retained[0]?.probabilityLowerBound ?? 0) > Math.max(0, bestPossibleBound) + Number.EPSILON * target * 4) return false;
    const remaining = target - selected.length;
    let end = pool.length;
    // A full-window search visits legs by quality. The earliest kickoff can be any leg in the combination.
    const needsReleasedLeg = (searchAcrossKickoffs || borrowThrough !== undefined) && anchorThrough !== undefined
      && selected.every(({ selection }) => selection.kickoffAt > anchorThrough);
    if (needsReleasedLeg && remaining > 0) {
      let last = lastReleasedByPool.get(pool);
      if (last === undefined) {
        last = pool.length - 1;
        while (last >= 0 && pool[last]!.selection.kickoffAt > anchorThrough!) last--;
        lastReleasedByPool.set(pool, last);
      }
      end = Math.min(end, last + 1);
    }
    if (remaining > 0 && start >= end) return false;
    const minimum = prices.minimum(start, remaining), maximum = prices.maximum(start, remaining);
    if (minimum === undefined || maximum === undefined) return false;
    const scaledProduct = product * 100n;
    if (scaledProduct * maximum < minimumProducts[target]!
      || maximumProducts !== null && isAboveMaximum(scaledProduct * minimum, maximumProducts[target]!)) {
      oddsPrunedBranches++;
      return false;
    }
    if (remaining > 0 && prices.fitsTwoPrices && maximumProducts !== null) {
      const minimumCompletion = (minimumProducts[target]! + scaledProduct - 1n) / scaledProduct;
      const maximumCompletion = (maximumProducts[target]! - BigInt(options.editorial?.exclusiveMaximum === true)) / scaledProduct;
      if (!prices.fitsTwoPrices(start, remaining, minimumCompletion, maximumCompletion)) {
        oddsPrunedBranches++;
        return false;
      }
    }
    if (selected.length === target) {
      // The borrowing phase only adds combinations containing a leg from each window.
      if (borrowThrough !== undefined && (laterLegs === 0 || needsReleasedLeg)) return false;
      // Compact candidate indexes keep the bounded seed memo small and prevent duplicate model estimates.
      const seedKey = !criteria.reuse ? selected.map((candidate) => candidateIndexes.get(candidate)!).join(",") : "";
      if (seedResults.has(seedKey)) return seedResults.get(seedKey)!;
      const accepted = retain(combination(selected, product, laterLegs));
      if (accepted && (preferFewerLaterLegs || singleKickoffSlip && borrowThrough !== undefined)) {
        fewestLaterLegs = Math.min(fewestLaterLegs, laterLegs);
      }
      if (diversifying) seedResults.set(seedKey, accepted);
      return accepted;
    }
    const first = selected[0]?.selection;
    for (let index = start; index < end && !exhausted; index++) {
      const candidate = pool[index]!;
      if (!first && !searchAcrossKickoffs && latestFirstKickoffAt !== undefined && candidate.selection.kickoffAt > latestFirstKickoffAt) break;
      if (needsReleasedLeg && remaining === 1 && candidate.selection.kickoffAt > anchorThrough!) continue;
      // Preserve the former <=8-leg node allowance while charging longer paths for materialization work.
      const weight = Math.max(1, Math.ceil(target / 8));
      if (shouldContinue && searchNodes % 256 === 0 && !shouldContinue()) {
        exhausted = true; diversificationLimited = true; searchLimited = true; break;
      }
      if (diversifying && (searchNodes >= diversificationBudget || searchWork + weight > diversificationWork)) {
        diversificationLimited = true; searchLimited = true; break;
      }
      if (searchNodes >= maximumSearchNodes || searchWork + weight > maximumSearchWork) {
        exhausted = true; searchLimited = true; break;
      }
      searchNodes++; searchWork += weight;
      const nextLaterLegs = laterLegs + Number(anchorThrough !== undefined && candidate.selection.kickoffAt > anchorThrough);
      if (minimizeBorrowing && nextLaterLegs > fewestLaterLegs) continue;
      if (fixtures.has(candidate.selection.fixtureId) || first && candidate.selection.oddsBasis !== first.oddsBasis) continue;
      if (risk && selected.some(other => conflictsWithSelection(other.selection, candidate.selection))) continue;
      if (first && sameBookmaker && candidate.selection.bookmaker?.id !== first.bookmaker?.id) {
        bookmakerPrunedBranches++;
        continue;
      }
      const nextProduct = product * candidate.scaledOdds, denominator = SCALE ** BigInt(selected.length + 1);
      if (criteria.totalMax !== undefined && isAboveMaximum(nextProduct * 100n, BigInt(criteria.totalMax) * denominator)) {
        oddsPrunedBranches++;
        continue;
      }
      selected.push(candidate); fixtures.add(candidate.selection.fixtureId);
      const nextBound = rankSingleByLowerBound ? bestPossibleBound - (1 - candidate.selection.probability) : 1;
      const accepted = enumerate(pool, prices, index + 1, target, nextProduct, diversifying, nextLaterLegs, nextBound, borrowThrough);
      selected.pop(); fixtures.delete(candidate.selection.fixtureId);
      if (diversifying && (accepted || diversificationLimited)) return accepted;
    }
    return false;
  }
  function select(limit = criteria.slips, excludedSlipIdentities: ReadonlySet<string> = new Set()): BuiltSlip[] {
    let combinations = [...new Map([...retained, ...diversified, ...progressive].map((item) => [item.key, item])).values()];
    if (excludedSlipIdentities.size) combinations = combinations.filter(({ slip }) => !excludedSlipIdentities.has(slip.id));
    const prior = options.editorial?.priorFixtures;
    const overlaps = new Map(prior?.size ? combinations.map((item) => [item,
      item.slip.selections.filter(({ fixtureId }) => prior.has(fixtureId)).length]) : []);
    combinations.sort((left, right) => (overlaps.get(left) ?? 0) - (overlaps.get(right) ?? 0) || compare(left, right));
    let seed = diversified;
    const editorialIdentity = options.editorial?.combinationIdentity;
    if (editorialIdentity) {
      const identity = (item: Combination) => editorialIdentity(item.slip.selections);
      const best = new Map<string, Combination>();
      for (const item of combinations) {
        const key = identity(item);
        if (!best.has(key)) best.set(key, item);
      }
      combinations = [...best.values()];
      seed = diversified.map((item) => best.get(identity(item))!);
    }
    if (alternatives) {
      for (const { slip } of combinations) alternatives.push(slip);
    }
    if (groupByKickoff && !chronologicalKickoffs) {
      const requested = Math.min(limit, combinations.length), first = combinations.slice(0, requested);
      const boundaryTie = requested > 1 && combinations.length > requested && compareBatchPriority(first.at(-1)!, combinations[requested]!) === 0;
      const hasKickoffSpans = requested > 1 && combinations.some(({ slip }) => slip.selections[0]!.kickoffAt !== slip.selections.at(-1)!.kickoffAt);
      const batch = requested <= 1 || criteria.reuse && !(boundaryTie && hasKickoffSpans)
        ? { slips: first.map(({ slip }) => slip), limited: false }
        : compatibleBatch(combinations, requested, criteria.reuse ? first : seed, hasKickoffSpans ? { compareQuality: compareBatchPriority, reuse: criteria.reuse } : undefined);
      searchLimited ||= batch.limited;
      return batch.slips.sort((left, right) => compareKickoffWindows(slipKickoffWindow(left), slipKickoffWindow(right)));
    }
    if (risk && criteria.reuse) {
      const counts = new Map<string, number>(), chosen: BuiltSlip[] = [];
      for (const { slip } of combinations) {
        if (slip.selections.some(p => (counts.get(p.fixtureId) ?? 0) >= risk.policy.maximumRepetition)) continue;
        for (const p of slip.selections) counts.set(p.fixtureId, (counts.get(p.fixtureId) ?? 0) + 1);
        chosen.push(slip);
        if (chosen.length === limit) break;
      }
      return chosen;
    }
    if (criteria.reuse) return combinations.slice(0, limit).map((item) => item.slip);
    const editorialQuality = risk?.compare ?? ranking?.compareQuality;
    if (editorialQuality) {
      const used = new Set<string>(), initial: Combination[] = [];
      for (const item of combinations) {
        const { slip } = item;
        if (slip.selections.some(pick => used.has(allocation(pick)))) continue;
        slip.selections.forEach(pick => used.add(allocation(pick)));
        initial.push(item);
        if (initial.length === limit) break;
      }
      const batch = compatibleBatch(combinations, limit, initial, { qualityFirst: true, reuse: false, byPick: !!options.editorial?.byPick,
        compareQuality: (a, b) => editorialQuality(a.slip, b.slip), ...(shouldContinue && { shouldContinue }) });
      searchLimited ||= batch.limited;
      return batch.slips;
    }
    const batch = compatibleBatch(combinations, limit, seed.slice(0, limit), generationPriority
      ? { compareQuality: compareGeneration, reuse: criteria.reuse } : undefined, remainingBatchNodes);
    remainingBatchNodes -= batch.nodes;
    searchLimited ||= batch.limited;
    return prior?.size && compareSlips ? batch.slips.sort(compareSlips) : batch.slips;
  }
  function search() {
    if (risk && !options.editorial) {
      for (const pool of pools) {
        for (const path of riskSearchSeeds(pool.candidates, risk, criteria.totalMin, criteria.totalMax,
          false, criteria.teamsMin, maximumSelections, shouldContinue)) {
          if (path.picks.every(item => item.selection.oddsBasis === path.picks[0]!.selection.oddsBasis))
            retain(combination(path.picks, path.product, 0));
        }
      }
    }
    if (!criteria.reuse) {
      for (let count = criteria.teamsMin; count <= maximumSelections && diversified.length < criteria.slips && !diversificationLimited; count++) {
        for (const pool of pools) {
          while (diversified.length < criteria.slips && !diversificationLimited) {
            if (pool.reservedFixtures !== diversifiedFixtures.size) {
              pool.available = pool.candidates.filter(({ selection }) => !diversifiedFixtures.has(allocation(selection)));
              pool.availableBounds = completionBounds(pool.available);
              pool.reservedFixtures = diversifiedFixtures.size;
            }
            const prior = options.editorial?.priorFixtures;
            if (prior?.size) {
              const unused = pool.available.filter(({ selection }) => !prior.has(selection.fixtureId));
              if (unused.length !== pool.available.length && enumerate(unused, completionBounds(unused), 0, count, 1n, true)) continue;
              if (diversificationLimited) break;
            }
            if (!enumerate(pool.available, pool.availableBounds, 0, count, 1n, true)) break;
          }
        }
      }
    }
    for (let count = criteria.teamsMin; count <= maximumSelections && !exhausted; count++) {
      for (const pool of pools) {
        if (exhausted) break;
        enumerate(pool.candidates, pool.bounds, 0, count, 1n);
      }
    }
  }
  function searchKickoffWindows(): BuiltSlip[] {
    const result = buildSuccessiveKickoffSlips<Candidate, BuiltSlip>(candidates, {
      kickoffAt: ({ selection }) => selection.kickoffAt,
      fixtureId: ({ selection }) => selection.fixtureId,
      origin: range.window.startInclusive,
      reuseFixtures: criteria.reuse,
      slipIdentity: ({ id }) => id,
      maximumSlips: criteria.slips,
      ...(shouldContinue && { hasTime: shouldContinue }),
      buildBest: (pool, anchorStart, throughExclusive, seenSlipIdentities) => {
        if (retainedSelectionLimit < criteria.teamsMin) return { searchLimited: true, stop: true };
        retained.length = 0;
        retainedSelections = 0;
        diversified.length = 0;
        diversifiedFixtures.clear();
        fewestLaterLegs = Infinity;
        const inWindow = new Set(pool);
        const ordered = sameBookmaker ? candidateGroups.map(group => group.filter(candidate => inWindow.has(candidate))) : [pool];
        const borrowThrough = throughExclusive > anchorStart + slipKickoffIntervalMs
          ? anchorStart + slipKickoffIntervalMs - 1 : undefined;
        for (const windowCandidates of ordered) {
          const depth = Math.min(maximumSelections, new Set(windowCandidates.map(({ selection }) => selection.fixtureId)).size);
          if (depth < criteria.teamsMin || exhausted) continue;
          const bounds = completionBounds(windowCandidates, options.editorial?.allowMixedBookmakers);
          for (let count = criteria.teamsMin; count <= depth && !exhausted; count++) {
            enumerate(windowCandidates, bounds, 0, count, 1n, false, 0, 1, borrowThrough);
          }
        }
        const slip = select(1, seenSlipIdentities)[0];
        if (slip) retainedSelectionLimit -= slip.selections.length;
        return { ...(slip ? { slip } : {}), searchLimited, stop: exhausted };
      },
    });
    searchLimited ||= result.searchLimited || result.timedOut;
    return result.slips.map(({ slip }) => slip);
  }
  if (!chronologicalKickoffs) search();
  const slips = chronologicalKickoffs ? searchKickoffWindows() : select();
  options.editorial?.recordSearchWork?.(searchWork);
  return { slips, qualifyingMatches: qualifying.size, excludedMissingOdds, excludedMissingForecast, searchLimited,
    ...(alternatives ? { editorialSearch: { alternatives, candidateOffers: candidates.length,
      bookmakerPrunedBranches, oddsPrunedBranches } } : {}),
    ...(ranking?.probability ? { jointProbabilities: Object.fromEntries(slips.map((slip) => [slip.id, ranking.probability!(slip)!])) } : {}) };
}

/** Persist original selections and quotes only; transient ranking fields never acquire an unaudited history. */
export function modelIndependentSlip(slip: BuiltSlip): BuiltSlip {
  return { id: slip.id, selections: slip.selections, totalOdds: slip.totalOdds, oddsBasis: slip.oddsBasis, averageProbability: slip.averageProbability };
}
