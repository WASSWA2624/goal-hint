import { withinAverageProbability, withinBounds } from "./filter-bounds.ts";
import { addReportingDays, parseReportingDate, validateReportingDateRange, type ReportingDate } from "./calendar.ts";
import { matchesPredictionResult, predictionResultFilters, type PredictionResult } from "./performance-summary.ts";
import { slipPageSize } from "./slip-pagination.ts";
import { feedQueryRules, formatProbabilityValue, parseProbabilityValue } from "./feed-query.ts";
import { bestSlipsBrowseBands, defaultBestSlipsBrowseFilterBand, parseBestSlipPublicRank, type BestSlipsBrowseBand, type BestSlipsBrowseFilterBand } from "./best-slip-odds-bands.ts";
import { slipKickoffIntervalRange } from "./slip-filter-window.ts";
import type { DateTimeInterval } from "./date-time.ts";

export const bestSlipsPeriods = ["upcoming", "today", "yesterday", "tomorrow", "last3", "last7", "last30", "next3", "next7", "next30", "all", "custom"] as const;
export const bestSlipsStatuses = ["all", ...predictionResultFilters] as const;
export type BestSlipsPeriod = typeof bestSlipsPeriods[number];
export type BestSlipsStatus = typeof bestSlipsStatuses[number];
export function matchesBestSlipsStatus(result: PredictionResult, filter: BestSlipsStatus): boolean {
  return filter === "all" || matchesPredictionResult(result, filter);
}
export const bestSlipsQueryRules = Object.freeze({ maximumDays: 366, pageSize: slipPageSize, scanDays: 31, maximumPage: 9999, maximumWindowPages: 6 });
export type BestSlipsQuery = Readonly<{
  period: BestSlipsPeriod; status: BestSlipsStatus; oddsBand?: BestSlipsBrowseFilterBand; oddsBands?: readonly BestSlipsBrowseBand[];
  bookmakers?: readonly string[]; countries?: readonly string[]; leagues?: readonly string[]; from?: ReportingDate; to?: ReportingDate;
  probMin?: number; probMax?: number; matchesMin?: number; matchesMax?: number;
  interval?: DateTimeInterval;
  page: number; cursor?: string; summary?: "yesterday";
}>;
export const bestSlipsRangeFields = ["probMin", "probMax", "matchesMin", "matchesMax"] as const;
export type BestSlipsRangeField = typeof bestSlipsRangeFields[number];
export type BestSlipsDates = Readonly<{ from: ReportingDate | null; to: ReportingDate | null }>;
export type BestSlipsWindow = Readonly<{ through: number; knownVersion?: string }>;
export class BestSlipsQueryError extends Error {
  readonly code: "invalid-query" | "invalid-date" | "invalid-range" | "range-too-large";
  constructor(code: BestSlipsQueryError["code"]) {
    super(`Invalid Best Slips filter: ${code}.`); this.name = "BestSlipsQueryError"; this.code = code;
  }
}
const fail = (code: BestSlipsQueryError["code"]): never => { throw new BestSlipsQueryError(code); };
const todayDefaultStatus = "pending";
export const defaultBestSlipsQuery = (): BestSlipsQuery => ({ period: "upcoming", status: "all", oddsBand: defaultBestSlipsBrowseFilterBand, page: 1 });

export function defaultBestSlipsStatus({ period, from }: { period: BestSlipsPeriod; from?: string }, today: ReportingDate, wonFirst = false): BestSlipsStatus {
  return wonFirst || period === "upcoming" || period === "today" || period === "yesterday" || period === "all" || period.startsWith("last") || period === "custom" && !!from && from < today
    ? "all" : todayDefaultStatus;
}

export function parseBestSlipsWindow(query: BestSlipsQuery, through: string, knownVersion?: string): BestSlipsWindow {
  if (query.period === "all" || query.cursor !== undefined || !/^[1-9]\d{0,3}$/u.test(through)
    || knownVersion !== undefined && !/^[0-9a-f]{64}$/u.test(knownVersion)) return fail("invalid-query");
  const lastPage = Number(through);
  if (lastPage < query.page || lastPage > bestSlipsQueryRules.maximumPage
    || lastPage - query.page >= bestSlipsQueryRules.maximumWindowPages) return fail("invalid-query");
  return { through: lastPage, ...(knownVersion === undefined ? {} : { knownVersion }) };
}

function customDates(from: unknown, to: unknown): BestSlipsDates {
  let start: ReportingDate, end: ReportingDate;
  try { start = parseReportingDate(from); end = parseReportingDate(to); }
  catch { return fail("invalid-date"); }
  if (start > end) return fail("invalid-range");
  try { validateReportingDateRange(start, end, bestSlipsQueryRules.maximumDays); }
  catch { return fail("range-too-large"); }
  return { from: start, to: end };
}

/** Presets are civil publication dates in EAT, independent of the browser's zone. */
export function resolveBestSlipsDates(query: BestSlipsQuery, today: ReportingDate): BestSlipsDates {
  const day = parseReportingDate(today);
  if (query.period === "all") return { from: null, to: null };
  if (query.period === "upcoming") return { from: day, to: addReportingDays(day, bestSlipsQueryRules.maximumDays - 1) };
  if (query.period === "custom") return customDates(query.from, query.to);
  if (query.period === "today") return { from: day, to: day };
  if (query.period === "yesterday" || query.period === "tomorrow") {
    const date = addReportingDays(day, query.period === "yesterday" ? -1 : 1);
    return { from: date, to: date };
  }
  if (query.period === "last3" || query.period === "last7" || query.period === "last30") {
    return { from: addReportingDays(day, 1 - Number(query.period.slice(4))), to: day };
  }
  if (query.period === "next3" || query.period === "next7" || query.period === "next30") {
    return { from: addReportingDays(day, 1), to: addReportingDays(day, Number(query.period.slice(4))) };
  }
  return fail("invalid-query");
}

/** Archive continuation keeps the original address and the active ordering pass. */
export function parseBestSlipsCursor(value: string): Readonly<{ day: ReportingDate; rank: number; phase?: "won" | "rest" | "ordered"; anchor?: ReportingDate }> {
  const match = /^(\d{4}-\d{2}-\d{2}):([1-9]\d{0,10})(?::(won|rest|ordered))?(?::(\d{4}-\d{2}-\d{2}))?$/u.exec(value);
  if (!match) return fail("invalid-query");
  let day: ReportingDate;
  try { day = parseReportingDate(match[1]); } catch { return fail("invalid-query"); }
  const rank = parseBestSlipPublicRank(match[2]!);
  if (rank === null) return fail("invalid-query");
  if (match[4]) {
    if (!match[3] || match[4] < day) return fail("invalid-query");
    try { return { day, rank, phase: match[3] as "ordered" | "won" | "rest", anchor: parseReportingDate(match[4]) }; }
    catch { return fail("invalid-query"); }
  }
  return { day, rank, ...(match[3] && { phase: match[3] as "won" | "rest" | "ordered" }) };
}

function parseMatchCount(value: string): number | null {
  const count = Number(value);
  return /^\d+$/u.test(value) && Number.isSafeInteger(count) && count > 0 ? count : null;
}

/** Average probability bounds use percentage points, match bounds use whole matches, and both are inclusive. */
export function matchesBestSlipsRanges(query: BestSlipsQuery, { averageProbability, matchCount }: {
  averageProbability: number; matchCount: number;
}): boolean {
  return withinAverageProbability(averageProbability, query.probMin ?? 0, query.probMax ?? 100)
    && withinBounds(matchCount, query.matchesMin ?? 1, query.matchesMax ?? Number.MAX_SAFE_INTEGER);
}

export function parseBestSlipsQuery(input: URLSearchParams | Readonly<Record<string, string | string[] | undefined>>,
  today: ReportingDate, defaultStatus?: BestSlipsStatus): BestSlipsQuery {
  const value = (key: string): string | undefined => {
    const values = input instanceof URLSearchParams ? input.getAll(key) : input[key];
    if (Array.isArray(values)) {
      if (values.length > 1) return fail("invalid-query");
      return values[0];
    }
    return values;
  };
  const period = value("period") ?? "upcoming", status = value("status") ?? defaultStatus, pageValue = value("page") ?? "1";
  if (!bestSlipsPeriods.includes(period as BestSlipsPeriod) || status !== undefined && !bestSlipsStatuses.includes(status as BestSlipsStatus)
    || !/^[1-9]\d{0,3}$/u.test(pageValue)) return fail("invalid-query");
  const summary = value("summary");
  const rawOddsBand = value("oddsBand") ?? defaultBestSlipsBrowseFilterBand;
  const oddsBand = rawOddsBand === "1.5-5" ? "2-5"
    : rawOddsBand === "50-100" || rawOddsBand === "100-200" ? "above-50" : rawOddsBand;
  if (oddsBand !== "all" && !bestSlipsBrowseBands.some(band => band.id === oddsBand)) return fail("invalid-query");
  const rawBands = value("oddsBands"), requestedBands = rawBands?.split(",") ?? [];
  if (requestedBands.length && (oddsBand !== "all" || requestedBands.some(id => !bestSlipsBrowseBands.some(band => band.id === id))
    || new Set(requestedBands).size !== requestedBands.length)) return fail("invalid-query");
  const oddsBands = bestSlipsBrowseBands.map(band => band.id).filter(id => requestedBands.includes(id));
  const rawBookmakers = value("bookmakers"), bookmakers = rawBookmakers?.split(",") ?? [];
  if (bookmakers.length > 50 || bookmakers.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id))
    || new Set(bookmakers).size !== bookmakers.length) return fail("invalid-query");
  bookmakers.sort();
  const countries = value("countries")?.split(",") ?? [], leagues = value("leagues")?.split(",") ?? [];
  if (countries.length > feedQueryRules.maximumCountries || leagues.length > feedQueryRules.maximumLeagues
    || countries.some(country => !/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .'()&-]{0,127}$/u.test(country))
    || leagues.some(id => !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(id))
    || new Set(countries).size !== countries.length || new Set(leagues).size !== leagues.length) return fail("invalid-query");
  countries.sort(); leagues.sort();
  if (summary !== undefined && summary !== "yesterday") return fail("invalid-query");
  const page = Number(pageValue), cursor = value("cursor");
  if (page > bestSlipsQueryRules.maximumPage || cursor !== undefined && period !== "all") return fail("invalid-query");
  if (cursor !== undefined) parseBestSlipsCursor(cursor);
  const dates = period === "custom" ? customDates(value("from"), value("to")) : null;
  const start = value("start"), end = value("end");
  let interval: DateTimeInterval | undefined;
  if (start !== undefined || end !== undefined) {
    if (!start || !end || period !== "custom") return fail("invalid-query");
    try {
      const parsed = slipKickoffIntervalRange({ from: start, to: end });
      if (dates?.from !== parsed.startDate || dates.to !== parsed.endDate) return fail("invalid-range");
      interval = { from: start, to: end };
    } catch { return fail("invalid-range"); }
  }
  const ranges: Partial<Record<BestSlipsRangeField, number>> = {};
  for (const field of bestSlipsRangeFields) {
    const raw = value(field);
    if (raw === undefined || raw === "") continue;
    const number = field.startsWith("prob") ? parseProbabilityValue(raw) : parseMatchCount(raw);
    if (number === null) return fail("invalid-query");
    ranges[field] = number;
  }
  if ((ranges.probMin ?? 0) > (ranges.probMax ?? 100)
    || (ranges.matchesMin ?? 1) > (ranges.matchesMax ?? Number.MAX_SAFE_INTEGER)) return fail("invalid-range");
  const scope = { period: period as BestSlipsPeriod, ...(dates?.from && dates.to ? { from: dates.from, to: dates.to } : {}) };
  const query: BestSlipsQuery = { ...scope, status: status === undefined ? defaultBestSlipsStatus(scope, today) : status as BestSlipsStatus,
    oddsBand: oddsBand as BestSlipsBrowseFilterBand, ...(oddsBands.length && oddsBands.length < bestSlipsBrowseBands.length ? { oddsBands } : {}),
    ...(bookmakers.length ? { bookmakers } : {}), ...(countries.length ? { countries } : {}), ...(leagues.length ? { leagues } : {}), ...(interval && { interval }), page, ...ranges,
    ...(cursor === undefined ? {} : { cursor }), ...(summary ? { summary } : {}) };
  resolveBestSlipsDates(query, today);
  return query;
}

export function serializeBestSlipsQuery(query: BestSlipsQuery): URLSearchParams {
  const result = new URLSearchParams({ period: query.period, status: query.status, page: String(query.page) });
  result.set("oddsBand", query.oddsBand ?? defaultBestSlipsBrowseFilterBand);
  if (query.oddsBands?.length) result.set("oddsBands", query.oddsBands.join(","));
  if (query.bookmakers?.length) result.set("bookmakers", [...query.bookmakers].sort().join(","));
  if (query.countries?.length) result.set("countries", [...query.countries].sort().join(","));
  if (query.leagues?.length) result.set("leagues", [...query.leagues].sort().join(","));
  if (query.summary) result.set("summary", query.summary);
  if (query.period === "custom") { result.set("from", query.from ?? ""); result.set("to", query.to ?? ""); }
  if (query.interval) { result.set("start", query.interval.from); result.set("end", query.interval.to); }
  for (const field of bestSlipsRangeFields) {
    const value = query[field];
    if (value !== undefined) result.set(field, field.startsWith("prob") ? formatProbabilityValue(value) : String(value));
  }
  if (query.period === "all" && query.cursor !== undefined) result.set("cursor", query.cursor);
  return result;
}

/** Keep the default collection URL clean; nondefault queries can be reloaded or shared. */
export function bestSlipsPageSearch(query: BestSlipsQuery): string {
  const search = serializeBestSlipsQuery(query).toString();
  return search === serializeBestSlipsQuery(defaultBestSlipsQuery()).toString() ? "?source=goalhint" : `?source=goalhint&${search}`;
}

/** Outcome drilldowns retain the selected period and odds band, restarting pagination. */
export function selectSlipSummaryResult(applied: BestSlipsQuery, status: BestSlipsStatus): BestSlipsQuery {
  const scope = { ...applied };
  delete scope.cursor;
  return { ...scope, status, oddsBand: applied.oddsBand ?? defaultBestSlipsBrowseFilterBand, page: 1 };
}

/** Replace the previous date's status default while retaining other filters. */
export function selectBestSlipsDates(applied: BestSlipsQuery, from: ReportingDate, to: ReportingDate, today: ReportingDate, wonFirst = false): BestSlipsQuery {
  const scope = { ...applied };
  delete scope.cursor;
  delete scope.from;
  delete scope.to;
  delete scope.interval;
  const dates = { period: "custom" as const, from, to };
  const status = applied.status === defaultBestSlipsStatus(applied, today, wonFirst) ? defaultBestSlipsStatus(dates, today, wonFirst) : applied.status;
  return { ...scope, ...dates, status, page: 1 };
}
