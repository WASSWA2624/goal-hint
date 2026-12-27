import { availabilityFilter, type Availability } from "./bookmaker-availability.ts";
import { isAnyKickoffTime, validKickoffTime, type KickoffTimeFilter } from "./kickoff-time.ts";
import {
  addReportingDays, kickoffReportingRange, parseReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type ReportingDate, type ReportingDateRange,
} from "./calendar.ts";
import { getDateInTimeZone, getDayBoundsInTimeZone, validTimeZone } from "./device-calendar.ts";
import { dateTimeIntervalRange, parseLocalDateTime, type DateTimeInterval } from "./date-time.ts";
import { defaultFeedGrouping, defaultFeedSectionSort, feedGroupingPreference, feedSectionSortOptions, selectFeedGrouping, withFeedGrouping,
  type FeedGrouping, type FeedSectionSort } from "./feed-grouping-preference.ts";
import { canonicalFeedAutomaticMarkets, canonicalFeedMarketGroups, canonicalFeedMarketPicks, expandFeedMarketGroups,
  feedAutomaticMarketGroups, feedMarketGroupForPick, feedMarketPickIdentity,
  type FeedAutomaticMarketId, type FeedMarketGroupId, type FeedMarketPick } from "./feed-market-picks.ts";
import { isMarketFamily, type MarketFamily } from "./markets.ts";
import { formatOddsRange, oddsRules, parseOddsRange, type OddsRange } from "./odds.ts";
import { publicPolicy } from "./public-policy.ts";
import { predictionResultFilters, type PredictionResultFilter } from "./performance-summary.ts";
import { resolveLocale, type Locale } from "../i18n/locales.ts";

export const feedStatuses = ["all", "scheduled", "live", "finished", "postponed", "canceled", "abandoned", "awarded", "unknown"] as const;
export type FeedStatus = (typeof feedStatuses)[number];
/** Shared status choices for the unified Matches interface; transport codes remain stable. */
export const feedFilterStatuses = ["all", "scheduled", "live", "finished", "postponed", "canceled"] as const satisfies readonly FeedStatus[];
export type FeedFilterStatus = (typeof feedFilterStatuses)[number];
export const feedDatePresets = ["last-30-days", "last-7-days", "last-3-days", "yesterday", "today", "tomorrow", "next-3-days", "next-7-days", "next-30-days"] as const;
export type FeedDatePreset = (typeof feedDatePresets)[number];
export const defaultFeedDatePreset: FeedDatePreset = "last-30-days";
const presetDays: Readonly<Record<FeedDatePreset, { offset: number; days: number }>> = Object.freeze({
  "last-30-days": { offset: -29, days: 30 },
  "last-7-days": { offset: -6, days: 7 }, "last-3-days": { offset: -2, days: 3 }, yesterday: { offset: -1, days: 1 },
  today: { offset: 0, days: 1 }, tomorrow: { offset: 1, days: 1 }, "next-3-days": { offset: 0, days: 3 },
  "next-7-days": { offset: 0, days: 7 }, "next-30-days": { offset: 0, days: 30 },
});
export type DateSelection =
  | Readonly<{ kind: FeedDatePreset }>
  | Readonly<{ kind: "date"; date: ReportingDate }>
  | Readonly<{ kind: "range"; from: ReportingDate; to: ReportingDate }>;
const feedSortFields = ["live-first", "kickoff", "probability"] as const;
export type FeedSortField = (typeof feedSortFields)[number];
export type FeedSortDirection = "asc" | "desc";
export type FeedSort = Readonly<{ by: FeedSortField; direction: FeedSortDirection }>;
export function feedSortLabelKey({ by, direction }: FeedSort) {
  return by === "live-first" ? "feed.sort.live-first-desc" : `feed.sort.${by}-${direction}` as const;
}
export type ProbabilityRange = Readonly<{ min: number; max: number; minExclusive?: true }>;
/** Matches defaults to official Best Picks and can include stored Local Engine forecasts. */
export type PicksFilter = "best" | "forecast" | "only" | "all";
export type FeedQuery = Readonly<{
  summary?: "today" | "yesterday" | undefined;
  result?: PredictionResultFilter | undefined;
  locale: Locale;
  dates: DateSelection;
  search: string;
  /** Kampala match days from 03:00, addressed by their civil start dates. */
  matchWindow?: true | undefined;
  /** Browsing calendar zone; independent of whether a kickoff-time constraint is active. */
  zone?: string | null;
  /** Local kickoff minutes and IANA device zone; absent means all times. */
  time?: KickoffTimeFilter | null;
  /** One continuous local date-time interval, resolved in zone; independent of legacy daily time windows. */
  interval?: DateTimeInterval | undefined;
  /** Canonical competition IDs, sorted; empty means every league. */
  leagues: string[];
  /** Canonical competition country names, sorted; empty means every country. */
  countries: string[];
  status: FeedStatus;
  /** Selected market families in policy order. Each fixture shows its best pick among them. */
  markets: MarketFamily[];
  /** Optional cohort constraint on at least one engine-published outcome on the visible revision. */
  marketPicks?: FeedMarketPick[] | undefined;
  /** Presence selects the unified market query. "all" includes groups outside manual overrides and exclusions. */
  marketAutomatic?: FeedAutomaticMarketId[] | undefined;
  /** Includes every exact outcome in each group without expanding the URL. */
  marketAll?: FeedMarketGroupId[] | undefined;
  /** Individually disabled groups in the all-Automatic mode. */
  marketExcluded?: FeedMarketGroupId[] | undefined;
  /** Unrounded percentage bounds on the shown pick. Custom bounds are inclusive; the page default is strict. */
  probability: ProbabilityRange;
  /** Inclusive evidence-quality floor on the 0–100 scale. */
  minimumConfidence?: number | undefined;
  /** Inclusive two-place price bounds (hundredths) on the shown pick's own market price; null applies no
   * filter. Accepted when the caller permits provider odds (052). */
  odds: OddsRange | null;
  availability?: Availability | undefined;
  /** Selected verified bookmaker IDs and their country; empty retains all fixtures. */
  bookmakers?: string[] | undefined;
  bookmakerCountry?: string | undefined;
  /** Server-only scope, never parsed from request parameters. */
  viewerCountry?: string | null;
  oddsRequired?: true | undefined;
  /** Fixture membership requires a verified pre-match price without exposing the quote. */
  pricedFixturesOnly?: true | undefined;
  /** Legacy API flag for browsing future imported fixtures. */
  includeScheduled?: true | undefined;
  /** Restrict scheduled fixtures to kickoffs after the read time. */
  futureOnly?: true | undefined;
  picks: PicksFilter;
  sort: FeedSort;
  /** Page-only grouping and in-section sort omitted from the stored feed and API. */
  grouping?: FeedGrouping | undefined;
  page: number;
  pageSize: number;
}>;
/** Configured provider competitions; API-Football currently lists about 1,250 current leagues. */
export const maximumCompetitionScope = 2000;
export type FeedParameters = URLSearchParams | Readonly<Record<string, string | string[] | undefined>>;
// The default is the last 30 days; explicit ranges may span up to a year (a safety bound, not a product limit).
export const feedQueryRules = Object.freeze({ maximumDays: 366, maximumSearchLength: 120, pageSize: 50, maximumPageSize: 100,
  maximumPage: 10_000, maximumLeagues: 50, maximumCountries: 50 });
/** Any market: each fixture shows its highest-probability available pick across all supported families. */
export const defaultMarkets: readonly MarketFamily[] = publicPolicy.markets;
export const anyProbability: ProbabilityRange = Object.freeze({ min: 0, max: 100 });
export const defaultMatchProbability: ProbabilityRange = Object.freeze({ min: 75, max: 100, minExclusive: true });
const defaultProbabilityParameter = "above-75";
export const defaultSortDirection: Readonly<Record<FeedSortField, FeedSortDirection>> = Object.freeze({ "live-first": "desc", kickoff: "desc", probability: "desc" });
/** Matches screen and Reset defaults; the public API keeps its existing date and sort defaults. */
export const matchFeedPageDefaults = Object.freeze({
  dates: Object.freeze({ kind: "today" }),
  matchWindow: true,
  sort: Object.freeze({ by: "live-first", direction: "desc" }),
  pageSize: feedQueryRules.pageSize,
  picks: "all",
  probability: anyProbability,
} as const satisfies Pick<FeedQuery, "dates" | "matchWindow" | "sort" | "pageSize" | "picks" | "probability">);
export const feedDefaults = Object.freeze({
  today: Object.freeze({ dayOffset: 0, status: "all" }),
  results: Object.freeze({ dayOffset: -1, status: "finished" }),
} as const);

export class FeedQueryError extends RangeError {
  constructor() { super("Invalid or incompatible feed parameters."); this.name = "FeedQueryError"; }
}
function fail(): never { throw new FeedQueryError(); }
export function parseFeedPageGrouping(input: FeedParameters): FeedGrouping | undefined {
  const read = (key: "groupBy" | "groupSort") => {
    if (!(input instanceof URLSearchParams)) {
      const value = input[key];
      if (Array.isArray(value)) fail();
      return value;
    }
    const values = input.getAll(key);
    if (values.length > 1) fail();
    return values[0];
  };
  const groupBy = read("groupBy") ?? defaultFeedGrouping.groupBy;
  if (groupBy !== "kickoff" && groupBy !== "league") fail();
  const sortBy = read("groupSort") as FeedSectionSort | undefined;
  if (sortBy !== undefined && !Object.values(feedSectionSortOptions).some(options => options.includes(sortBy))) fail();
  // A native form can send the previous group's sort when another group is chosen.
  return feedGroupingPreference(selectFeedGrouping({ groupBy, sortBy: sortBy ?? defaultFeedSectionSort[groupBy] }, groupBy));
}

export function normalizeFeedSearch(value: string): string {
  if (value.length > feedQueryRules.maximumSearchLength || /[\u0000-\u001f\u007f]/u.test(value)) fail();
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}
const keys = new Set(["result", "summary", "date", "from", "to", "when", "start", "end", "matchWindow", "timeFrom", "timeTo", "tz", "q", "league", "country", "status", "market", "marketAuto", "marketAll", "marketOff", "marketPick", "prob", "confidence", "odds", "oddsRequired", "availability", "bookmakers", "bookmakerCountry", "priced", "picks", "includeScheduled", "futureOnly", "sort", "dir", "page", "pageSize"]);
export const feedQueryKeys: ReadonlySet<string> = keys;
const leaguePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u;
const countryPattern = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .'()&-]{0,127}$/u;

export function parseFeedStatus(value: unknown): FeedStatus {
  const status = value ?? feedDefaults.today.status;
  return typeof status === "string" && (feedStatuses as readonly string[]).includes(status) ? status as FeedStatus : fail();
}
export function isFeedDatePreset(value: unknown): value is FeedDatePreset {
  return typeof value === "string" && (feedDatePresets as readonly string[]).includes(value);
}

/** Plain checkbox forms repeat list keys; they join exactly like comma lists. Other keys stay unique. */
const listKeys = new Set(["league", "country", "market", "marketAuto", "marketAll", "marketOff", "marketPick"]);
function parameters(input: FeedParameters): Map<string, string> {
  const result = new Map<string, string>();
  const entries: [string, unknown][] = input instanceof URLSearchParams ? [...input.entries()]
    : Object.entries(input).flatMap(([key, value]) => Array.isArray(value) && listKeys.has(key) ? value.map((item) => [key, item] as [string, unknown]) : [[key, value]]);
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    if (!keys.has(key) || typeof value !== "string") fail();
    const previous = result.get(key);
    if (previous !== undefined && (!listKeys.has(key) || previous === "" || value === "")) fail();
    result.set(key, previous === undefined ? value : `${previous},${value}`);
  }
  return result;
}

function integer(value: string | undefined, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(value) || value.length > 5) fail();
  const number = Number(value);
  return number <= maximum ? number : fail();
}

/** Comma lists are deduplicated and sorted so equivalent selections share one URL. */
function list(value: string | undefined, pattern: RegExp, maximum: number): string[] {
  // Native GET forms submit the empty "all" option.
  if (value === undefined || value === "") return [];
  const items = value.split(",").map((item) => item.normalize("NFC"));
  if (items.length > maximum || items.some((item) => !pattern.test(item) || item !== item.trim())) fail();
  return [...new Set(items)].sort();
}

export function canonicalMarkets(markets: readonly string[]): MarketFamily[] {
  if (markets.length === 0 || markets.some((market) => !isMarketFamily(market))) fail();
  return publicPolicy.markets.filter((family) => markets.includes(family));
}

/** Complete plain decimal percentage; no signs, exponents, leading zeros, or silent nonzero underflow. */
export function parseProbabilityValue(value: string): number | null {
  if (typeof value !== "string") return null;
  const match = /^(0|[1-9]\d{0,2})(?:\.(\d+))?$/u.exec(value);
  if (!match || match[1] === "100" && /[1-9]/u.test(match[2] ?? "")) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 && !(number === 0 && /[1-9]/u.test(value)) ? number : null;
}

export function validProbabilityRange(range: ProbabilityRange): boolean {
  return Number.isFinite(range.min) && Number.isFinite(range.max) && range.min >= 0 && range.max <= 100 && range.min <= range.max &&
    (range.minExclusive === undefined || range.minExclusive === true && range.min === defaultMatchProbability.min && range.max === defaultMatchProbability.max);
}

/** Shortest round-trippable decimal, with scientific notation expanded for plain-decimal URLs. */
export function formatProbabilityValue(value: number): string {
  if (!validProbabilityRange({ min: value, max: value })) fail();
  const [mantissa, exponent] = String(value).split("e");
  return exponent === undefined ? mantissa! : `0.${"0".repeat(-Number(exponent) - 1)}${mantissa!.replace(".", "")}`;
}

/** Shift the decimal percentage text before reading the fraction: arithmetic division can move exact boundaries. */
export function probabilityFraction(value: number): number {
  const [whole, fraction = ""] = formatProbabilityValue(value).split(".");
  const digits = whole!.padStart(3, "0");
  return Number(`${digits.slice(0, -2)}.${digits.slice(-2)}${fraction}`);
}

function probabilityRange(value: string | undefined): ProbabilityRange {
  if (value === undefined) return anyProbability;
  if (value === defaultProbabilityParameter) return defaultMatchProbability;
  const parts = value.split("-");
  if (parts.length !== 2) fail();
  const min = parseProbabilityValue(parts[0]!), max = parseProbabilityValue(parts[1]!);
  return min !== null && max !== null && validProbabilityRange({ min, max }) ? { min, max } : fail();
}

export function isAnyProbability(range: ProbabilityRange): boolean {
  return range.min === anyProbability.min && range.max === anyProbability.max;
}

type FeedCalendarQuery = Partial<Pick<FeedQuery, "zone" | "time" | "interval" | "matchWindow">>;
export function isRollingMatchDay(query: Pick<FeedQuery, "dates" | "matchWindow">): boolean {
  return query.matchWindow === true && query.dates.kind === "today";
}

export function getFeedToday(query: FeedCalendarQuery, asOf: number): ReportingDate {
  const zone = query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone;
  if (!validTimeZone(zone)) fail();
  return getDateInTimeZone(utcInstantFromEpochMilliseconds(asOf), zone);
}

/** `today` is the caller's browsing date; server callers may supply one captured instant instead. */
export function resolveFeedDates(query: Pick<FeedQuery, "dates"> & FeedCalendarQuery, today: ReportingDate, asOf?: number): ReportingDateRange {
  const zone = query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone;
  if (!validTimeZone(zone)) fail();
  const localToday = asOf === undefined ? today : getFeedToday(query, asOf);
  const dates = query.dates;
  if (query.matchWindow && (query.zone || query.time || query.interval)) fail();
  if (query.interval) return dateTimeIntervalRange(query.interval, zone, feedQueryRules.maximumDays);
  let range: ReportingDateRange;
  if (dates.kind === "date" || dates.kind === "range") {
    const from = dates.kind === "date" ? dates.date : dates.from;
    range = validateReportingDateRange(from, dates.kind === "range" ? dates.to : from, feedQueryRules.maximumDays);
  } else {
    const preset = presetDays[dates.kind];
    if (!preset) fail();
    const from = addReportingDays(parseReportingDate(localToday), preset.offset);
    range = validateReportingDateRange(from, addReportingDays(from, preset.days - 1), feedQueryRules.maximumDays);
  }
  if (query.matchWindow) return kickoffReportingRange(range);
  if (zone === publicPolicy.reportingTimeZone) return range;
  const start = getDayBoundsInTimeZone(range.startDate, zone), end = getDayBoundsInTimeZone(range.endDate, zone);
  return { ...range, window: { startInclusive: start.startInclusive, endExclusive: end.endExclusive } };
}

/** True for the slider's two extremes (1.01 and 1000.00): no bound at all, so the canonical form is null. */
export function isAnyOdds(range: OddsRange | null): boolean {
  return range === null || range.min === oddsRules.minimumHundredths && range.max === oddsRules.maximumHundredths;
}
/** Strict odds bounds; while provider odds are off, `odds` is an unknown key (any value, even empty, fails).
 * Both extremes mean no filter and are omitted, like `prob=0-100`. */
function oddsRange(value: string | undefined, enabled: boolean): OddsRange | null {
  if (value === undefined) return null;
  if (!enabled) fail();
  const range = parseOddsRange(value) ?? fail();
  return isAnyOdds(range) ? null : range;
}

/** Shared by pages, future public endpoints and browser URL controls. No clock reads.
 * Hosted callers pass their effective provider odds permission. */
export function parseFeedQuery(input: FeedParameters, context: { today: ReportingDate; asOf?: number; locale?: string; routeDate?: string; providerOdds?: boolean }): FeedQuery {
  const values = parameters(input);
  const get = (key: string) => values.get(key);
  const result = get("result");
  if (result !== undefined && result !== "all" && !predictionResultFilters.includes(result as PredictionResultFilter)) fail();
  const summary = get("summary");
  if (summary !== undefined && summary !== "today" && summary !== "yesterday") fail();
  const date = get("date");
  const from = get("from");
  const to = get("to");
  const when = get("when");
  const start = get("start"), end = get("end");
  const interval = start === undefined && end === undefined ? undefined : { from: parseLocalDateTime(start), to: parseLocalDateTime(end) };
  let dates: DateSelection;
  if (interval) {
    if (context.routeDate !== undefined || [date, from, to, when, get("timeFrom"), get("timeTo")].some(value => value !== undefined)) fail();
    const first = parseReportingDate(interval.from.slice(0, 10)), last = parseReportingDate(interval.to.slice(0, 10));
    dates = first === last ? { kind: "date", date: first } : { kind: "range", from: first, to: last };
  } else if (context.routeDate !== undefined) {
    if (date !== undefined || from !== undefined || when !== undefined) fail();
    const start = parseReportingDate(context.routeDate);
    dates = to === undefined ? { kind: "date", date: start } : { kind: "range", from: start, to: parseReportingDate(to) };
  } else {
    if (Number(date !== undefined) + Number(from !== undefined || to !== undefined) + Number(when !== undefined) > 1) fail();
    if (date !== undefined) dates = { kind: "date", date: parseReportingDate(date) };
    else if (from !== undefined || to !== undefined) {
      if (from === undefined || to === undefined) fail();
      dates = { kind: "range", from: parseReportingDate(from), to: parseReportingDate(to) };
    } else {
      if (when !== undefined && !isFeedDatePreset(when)) fail();
      dates = { kind: (when ?? defaultFeedDatePreset) as FeedDatePreset };
    }
  }
  const timeFrom = get("timeFrom"), timeTo = get("timeTo"), zone = get("tz"), windowParameter = get("matchWindow");
  if (windowParameter !== undefined && (windowParameter !== "1" || zone !== undefined || timeFrom !== undefined || timeTo !== undefined)) fail();
  const matchWindow = windowParameter === "1" ? true : undefined;
  if (zone !== undefined && !validTimeZone(zone)) fail();
  const bounds = { from: timeFrom ?? "", to: timeTo ?? timeFrom ?? "" };
  const time = (bounds.from === "" && bounds.to === "") || isAnyKickoffTime(bounds) ? null
    : { ...bounds, zone: zone ?? "" };
  if (time && !validKickoffTime(time)) fail();
  resolveFeedDates({ dates, matchWindow, ...(zone === undefined ? {} : { zone }), ...(time ? { time } : {}), ...(interval ? { interval } : {}) }, context.today, context.asOf);
  const search = normalizeFeedSearch(get("q") ?? "");
  const leagues = list(get("league"), leaguePattern, feedQueryRules.maximumLeagues);
  const countries = list(get("country"), countryPattern, feedQueryRules.maximumCountries);
  const marketValue = get("market");
  const markets = marketValue === undefined ? [...defaultMarkets] : canonicalMarkets(marketValue.split(","));
  if (marketValue !== undefined && marketValue.split(",").length !== markets.length) fail();
  const marketPicks = canonicalFeedMarketPicks(get("marketPick")?.split(",") ?? []) ?? fail();
  const automaticValue = get("marketAuto");
  const marketAutomatic = automaticValue === undefined ? undefined
    : canonicalFeedAutomaticMarkets(automaticValue ? automaticValue.split(",") : []) ?? fail();
  const marketAll = canonicalFeedMarketGroups(get("marketAll")?.split(",") ?? []) ?? fail();
  const marketExcluded = canonicalFeedMarketGroups(get("marketOff")?.split(",") ?? []) ?? fail();
  if (marketExcluded.length && marketAutomatic?.[0] !== "all") fail();
  if (marketAutomatic !== undefined || marketAll.length) {
    if (marketValue !== undefined) fail();
    const automatic = feedAutomaticMarketGroups({ marketAutomatic, marketAll, marketExcluded, marketPicks });
    if (!automatic.length && !marketAll.length && !marketPicks.length) fail();
    const manual = [...new Set(marketPicks.map((id) => feedMarketGroupForPick(feedMarketPickIdentity(id)!)))];
    const groups = expandFeedMarketGroups([...automatic, ...marketAll, ...marketExcluded, ...manual]);
    if (new Set(groups).size !== groups.length) fail();
  }
  const picks = get("picks") ?? "all";
  if (picks !== "best" && picks !== "forecast" && picks !== "only" && picks !== "all") fail();
  const by = get("sort") ?? "kickoff", direction = get("dir");
  if (by !== "live-first" && by !== "kickoff" && by !== "probability" ||
      direction !== undefined && direction !== "desc" && (direction !== "asc" || by === "live-first")) fail();
  const providerOdds = context.providerOdds ?? publicPolicy.features.providerOdds;
  const availability = availabilityFilter.optional().safeParse(get("availability") || undefined);
  if (!availability.success) fail();
  const bookmakers = list(get("bookmakers"), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu, 50);
  const bookmakerCountry = get("bookmakerCountry");
  if (bookmakers.length && (!bookmakerCountry || !/^[A-Z]{2}$/u.test(bookmakerCountry) || availability.data !== "supported")
    || !bookmakers.length && bookmakerCountry !== undefined) fail();
  const confidence = get("confidence"), oddsRequired = get("oddsRequired"), priced = get("priced");
  const includeScheduled = get("includeScheduled"), futureOnly = get("futureOnly");
  if (oddsRequired !== undefined && oddsRequired !== "1") fail();
  if (priced !== undefined && priced !== "1") fail();
  if (includeScheduled !== undefined && (includeScheduled !== "1" || picks !== "all" || priced || oddsRequired)) fail();
  if (futureOnly !== undefined && (futureOnly !== "1" || get("status") !== "scheduled" || picks !== "all")) fail();
  return {
    locale: resolveLocale(context.locale), ...(summary ? { summary } : {}), ...(result && result !== "all" ? { result: result as PredictionResultFilter } : {}), dates, search, ...(zone === undefined ? {} : { zone }), ...(time ? { time } : {}), ...(interval ? { interval } : {}),
    ...(matchWindow ? { matchWindow } : {}),
    leagues, countries, status: parseFeedStatus(get("status")), markets, ...(marketPicks.length ? { marketPicks } : {}),
    ...(marketAutomatic !== undefined ? { marketAutomatic } : {}),
    ...(marketAll.length ? { marketAll } : {}), ...(marketExcluded.length ? { marketExcluded } : {}),
    probability: probabilityRange(get("prob")), odds: oddsRange(get("odds"), providerOdds), picks,
    ...(confidence === undefined ? {} : { minimumConfidence: parseProbabilityValue(confidence) ?? fail() }),
    ...(availability.data && { availability: availability.data }),
    ...(bookmakers.length && { bookmakers, bookmakerCountry }),
    ...(oddsRequired === undefined ? {} : { oddsRequired: true }),
    ...(priced === undefined ? {} : { pricedFixturesOnly: true }),
    ...(includeScheduled === undefined ? {} : { includeScheduled: true }),
    ...(futureOnly === undefined ? {} : { futureOnly: true }),
    sort: { by, direction: direction ?? defaultSortDirection[by] },
    page: integer(get("page"), 1, feedQueryRules.maximumPage),
    pageSize: integer(get("pageSize"), feedQueryRules.pageSize, feedQueryRules.maximumPageSize),
  };
}

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

/** Explicit filters and archive dates take precedence over Matches defaults. */
export function applyFeedPageDefaults(query: FeedQuery, input: FeedParameters, _today: ReportingDate,
  { dated = false }: { dated?: boolean } = {}): FeedQuery {
  const get = (key: string) => input instanceof URLSearchParams ? input.get(key) ?? undefined : input[key];
  const has = (key: string) => get(key) !== undefined;
  const explicitDates = query.dates.kind === "date" || query.dates.kind === "range" || ["date", "from", "to", "when"].some(has);
  // A legacy summary-only link now sets the date for the entire view.
  const { summary, grouping: previousGrouping, ...scope } = query; void previousGrouping;
  const dates: DateSelection = dated || explicitDates ? query.dates : summary ? { kind: summary } : matchFeedPageDefaults.dates;
  const grouping = parseFeedPageGrouping(input);
  const defaultWindow = !query.zone && !query.time && !query.interval && !["tz", "timeFrom", "timeTo"].some(has);
  const pageQuery = { ...scope,
    pageSize: matchFeedPageDefaults.pageSize,
    picks: query.picks === "forecast" ? "all" as const : query.picks,
    dates,
    ...(defaultWindow && { matchWindow: matchFeedPageDefaults.matchWindow }),
    ...(grouping ? { grouping } : {}),
    sort: has("sort") || has("dir") ? query.sort : matchFeedPageDefaults.sort,
  };
  delete pageQuery.includeScheduled;
  // Existing Best Picks archive links pin the original official occurrence and quote.
  if (query.picks === "best" && query.pricedFixturesOnly && !query.oddsRequired) return pageQuery;
  return matchesOddsScope(pageQuery, Boolean(query.oddsRequired || query.pricedFixturesOnly));
}

/** Older browse links may still request scheduled rows or use the previous forecast alias. */
export function matchesBrowseFeedQuery(query: FeedQuery): FeedQuery {
  if (query.picks !== "forecast" && !query.includeScheduled) return query;
  const browse = { ...query, picks: "all" as const };
  delete browse.includeScheduled;
  return browse;
}

/** Restrict the selected forecast to a verified exact price while preserving Best Picks mode. */
export function matchesOddsScope(query: FeedQuery, required: boolean): FeedQuery {
  const scope = { ...query };
  delete scope.pricedFixturesOnly;
  delete scope.includeScheduled;
  if (required) scope.oddsRequired = true;
  else delete scope.oddsRequired;
  return scope;
}

export function isAnyMarkets(markets: readonly MarketFamily[]): boolean {
  return sameList(canonicalMarkets(markets), defaultMarkets);
}

export function filtersPublishedFeedOutcomes(query: Pick<FeedQuery, "marketPicks" | "marketAutomatic" | "marketAll">): boolean {
  return query.marketAutomatic !== undefined || !!query.marketPicks?.length || !!query.marketAll?.length;
}

export function searchesPredictionOutcomes(query: FeedQuery): boolean {
  return filtersPublishedFeedOutcomes(query) || !isAnyMarkets(query.markets) || !isAnyProbability(query.probability) ||
    query.odds !== null || query.minimumConfidence !== undefined || !!query.availability || query.oddsRequired === true;
}

/** Match the selected stored outcome independently of the fixture’s official choice. */
export function selectsIndependentFeedOutcome(query: FeedQuery) {
  const legacyOfficial = !query.availability && query.picks === "best" && query.pricedFixturesOnly && !query.oddsRequired;
  return !legacyOfficial && (query.picks === "all" || query.picks === "best") && searchesPredictionOutcomes(query);
}

/** Canonical parameter order and omitted defaults make equivalent URLs share a key. */
export function serializeFeedQuery(query: FeedQuery, today: ReportingDate): URLSearchParams {
  if (![...feedDatePresets, "date", "range"].includes(query.dates.kind) || !feedSortFields.includes(query.sort.by) ||
      !["asc", "desc"].includes(query.sort.direction)) fail();
  const result = new URLSearchParams();
  const dates = query.dates;
  if (query.summary) result.set("summary", query.summary);
  if (query.result) result.set("result", query.result);
  if (query.interval) {
    if (query.time) fail();
    const range = dateTimeIntervalRange(query.interval, query.zone ?? publicPolicy.reportingTimeZone, feedQueryRules.maximumDays);
    if (dates.kind !== "date" && dates.kind !== "range" || (dates.kind === "date" ? dates.date !== range.startDate || dates.date !== range.endDate
      : dates.from !== range.startDate || dates.to !== range.endDate)) fail();
    result.set("start", query.interval.from); result.set("end", query.interval.to);
  } else if (dates.kind === "date") result.set("date", dates.date);
  else if (dates.kind === "range") { result.set("from", dates.from); result.set("to", dates.to); }
  else if (dates.kind !== defaultFeedDatePreset) result.set("when", dates.kind);
  if (query.matchWindow) result.set("matchWindow", "1");
  if (query.time) {
    if (!validKickoffTime(query.time)) fail();
    if (!isAnyKickoffTime(query.time)) {
      result.set("timeFrom", query.time.from); result.set("timeTo", query.time.to);
    }
    result.set("tz", query.time.zone);
  }
  if (query.zone !== undefined && query.zone !== null) {
    if (!validTimeZone(query.zone) || query.time && query.time.zone !== query.zone) fail();
    result.set("tz", query.zone);
  }
  if (query.search) result.set("q", query.search);
  const leagues = [...new Set(query.leagues)].sort(), countries = [...new Set(query.countries.map((item) => item.normalize("NFC")))].sort();
  if (leagues.length > 0) result.set("league", leagues.join(","));
  if (countries.length > 0) result.set("country", countries.join(","));
  if (query.status !== feedDefaults.today.status) result.set("status", query.status);
  const markets = canonicalMarkets(query.markets);
  if (!isAnyMarkets(markets)) result.set("market", markets.join(","));
  const marketAutomatic = query.marketAutomatic === undefined ? undefined : canonicalFeedAutomaticMarkets(query.marketAutomatic) ?? fail();
  if (marketAutomatic !== undefined) result.set("marketAuto", marketAutomatic.join(","));
  const marketAll = canonicalFeedMarketGroups(query.marketAll ?? []) ?? fail();
  if (marketAll.length) result.set("marketAll", marketAll.join(","));
  const marketExcluded = canonicalFeedMarketGroups(query.marketExcluded ?? []) ?? fail();
  if (marketExcluded.length) result.set("marketOff", marketExcluded.join(","));
  const marketPicks = canonicalFeedMarketPicks(query.marketPicks ?? []) ?? fail();
  if (marketPicks.length) result.set("marketPick", marketPicks.join(","));
  if (!validProbabilityRange(query.probability)) fail();
  if (!isAnyProbability(query.probability)) result.set("prob", query.probability.minExclusive ? defaultProbabilityParameter
    : `${formatProbabilityValue(query.probability.min)}-${formatProbabilityValue(query.probability.max)}`);
  if (query.minimumConfidence !== undefined) result.set("confidence", formatProbabilityValue(query.minimumConfidence));
  const requested = query.odds ?? null;
  if (requested !== null && (![requested.min, requested.max].every((value) => Number.isSafeInteger(value) &&
    value >= oddsRules.minimumHundredths && value <= oddsRules.maximumHundredths) || requested.min > requested.max)) fail();
  const odds = isAnyOdds(requested) ? null : requested;
  if (odds !== null) result.set("odds", formatOddsRange(odds));
  if (query.availability) result.set("availability", query.availability);
  if (query.bookmakers?.length) { result.set("bookmakers", [...query.bookmakers].sort().join(",")); result.set("bookmakerCountry", query.bookmakerCountry ?? ""); }
  if (query.oddsRequired === true) result.set("oddsRequired", "1");
  if (query.pricedFixturesOnly === true) result.set("priced", "1");
  if (query.includeScheduled === true) result.set("includeScheduled", "1");
  if (query.futureOnly === true) result.set("futureOnly", "1");
  if (query.picks === "best" || query.picks === "forecast" || query.picks === "only") result.set("picks", query.picks);
  else if (query.picks !== "all") fail();
  if (query.sort.by !== "kickoff") result.set("sort", query.sort.by);
  if (query.sort.direction !== defaultSortDirection[query.sort.by]) result.set("dir", query.sort.direction);
  if (query.page !== 1) result.set("page", String(query.page));
  if (query.pageSize !== feedQueryRules.pageSize) result.set("pageSize", String(query.pageSize));
  // Validate callers as well as URL inputs; never silently normalize an invalid query.
  // An odds range can only exist in a query that parsed it, so the re-check accepts the key it serialized.
  const checked = parseFeedQuery(result, { today, locale: query.locale, ...(odds === null ? {} : { providerOdds: true }) });
  if (checked.result !== query.result || checked.summary !== query.summary || checked.search !== query.search || checked.page !== query.page || checked.pageSize !== query.pageSize ||
      checked.locale !== query.locale || !sameList(checked.leagues, leagues) || !sameList(checked.countries, countries) ||
      checked.status !== query.status || !sameList(checked.markets, markets) || !sameList(checked.marketPicks ?? [], marketPicks) ||
      !sameList(checked.marketAll ?? [], marketAll) || !sameList(checked.marketExcluded ?? [], marketExcluded) ||
      checked.probability.min !== query.probability.min || checked.probability.max !== query.probability.max ||
      checked.probability.minExclusive !== query.probability.minExclusive ||
      checked.availability !== query.availability || !sameList(checked.bookmakers ?? [], [...(query.bookmakers ?? [])].sort()) || checked.bookmakerCountry !== query.bookmakerCountry || checked.minimumConfidence !== query.minimumConfidence || checked.oddsRequired !== query.oddsRequired ||
      checked.pricedFixturesOnly !== query.pricedFixturesOnly || checked.includeScheduled !== query.includeScheduled || checked.futureOnly !== query.futureOnly || checked.matchWindow !== query.matchWindow ||
      checked.odds?.min !== odds?.min || checked.odds?.max !== odds?.max || checked.picks !== query.picks ||
      checked.zone !== (query.zone ?? query.time?.zone)) fail();
  return result;
}

export function feedQueryHref(query: FeedQuery, today: ReportingDate): string {
  const parameters = serializeFeedQuery(query, today);
  if (query.picks === "all") parameters.set("picks", "all");
  const dates = query.dates;
  let path = `/${resolveLocale(query.locale)}`;
  if (!query.interval && (dates.kind === "date" || dates.kind === "range")) {
    path += `/predictions/${dates.kind === "date" ? dates.date : dates.from}`;
    parameters.delete("date"); parameters.delete("from");
  } else {
    path += "/matches";
    // Keep the API's rolling date choice explicit on Matches.
    if (dates.kind === defaultFeedDatePreset) parameters.set("when", dates.kind);
  }
  // Preserve explicit latest-first links, which otherwise serialize without sort or direction on the API.
  if (query.sort.by === "kickoff") parameters.set("sort", "kickoff");
  const search = parameters.toString();
  return withFeedGrouping(search ? `${path}?${search}` : path, query.grouping);
}

/** Data/list identity excludes page position and includes resolved browsing dates, zone and locale. */
export function feedQueryKey(query: FeedQuery, today: ReportingDate): string {
  const range = resolveFeedDates(query, today);
  const resolved: FeedQuery = { ...query, page: 1, dates: pinnedDateSelection(range) };
  return `${resolveLocale(query.locale)}?${serializeFeedQuery(resolved, today).toString()}`;
}

/** One resolved day pins to a date, several to an explicit range; keys, pagination and canonical URLs share this. */
export function pinnedDateSelection(range: ReportingDateRange): DateSelection {
  return range.dayCount === 1 ? { kind: "date", date: range.startDate } : { kind: "range", from: range.startDate, to: range.endDate };
}

/** Filters that narrow the cohort (dates and order excluded). */
/** Choices made inside the filter panel itself: leagues, countries, markets, probability and odds. */
export function panelFilterCount(query: Pick<FeedQuery, "leagues" | "countries" | "markets" | "probability" | "marketPicks" | "marketAutomatic" | "marketAll"> &
  Partial<Pick<FeedQuery, "odds" | "availability" | "oddsRequired" | "minimumConfidence" | "time" | "interval">>): number {
  return query.leagues.length + query.countries.length +
    Number(!isAnyMarkets(query.markets) || filtersPublishedFeedOutcomes(query)) + Number(!isAnyProbability(query.probability)) +
    Number(!!query.availability) + Number(query.minimumConfidence !== undefined) + Number(!!query.oddsRequired || !isAnyOdds(query.odds ?? null)) +
    Number(!!query.interval || !isAnyKickoffTime(query.time));
}

export function activeFeedFilterCount(query: FeedQuery): number {
  return Number(query.search !== "") + panelFilterCount(query) + Number(query.picks !== "all") +
    Number(query.status !== feedDefaults.today.status) + Number(query.result !== undefined);
}
