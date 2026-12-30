import { z } from "zod";
import { feedQueryRules } from "./feed-query.ts";
import { parseReportingDate, validateReportingDateRange } from "./calendar.ts";
import { tipsterPerformanceRangeDays } from "./tipster-performance-window.ts";
import { bestSlipsBrowseBands } from "./best-slip-odds-bands.ts";
import { slipKickoffIntervalRange } from "./slip-filter-window.ts";

export const tipsterFeedPageSize = 20;
export const tipsterFiltersMaximumLength = 3000;
export const tipsterFeedSorts = ["live-first", "recent", "win-rate", "price-low", "highest-odds"] as const;
export type TipsterFeedSort = typeof tipsterFeedSorts[number];
export const tipsterFeedStatuses = ["all", "won", "lost", "pending", "void", "cancelled"] as const;
export type TipsterFeedStatus = typeof tipsterFeedStatuses[number];

const text = z.string().trim().min(1).max(100).optional();
const rating = z.number().min(0).max(10).optional();
const percent = z.number().min(0).max(100).optional();
const price = z.number().int().min(0).max(100_000).optional();
const odds = z.number().min(1).max(999_999).optional();
const matches = z.number().int().min(1).max(30).optional();
const days = z.number().int().min(0).max(36_600).optional();

export const tipsterFilterRanges = [
  ["ratingMin", "ratingMax"], ["winRateMin", "winRateMax"], ["priceMin", "priceMax"],
  ["oddsMin", "oddsMax"], ["matchesMin", "matchesMax"], ["probabilityMin", "probabilityMax"],
] as const;

export const tipsterFiltersSchema = z.strictObject({
  identity: text, ratingMin: rating, ratingMax: rating, winRateMin: percent, winRateMax: percent,
  membershipDays: days, joinedSince: z.string().refine(value => { try {
    if (value.length === 10) parseReportingDate(value); else slipKickoffIntervalRange({ from: value, to: value });
    return true;
  } catch { return false; } }).optional(),
  joinedUntil: z.string().refine(value => { try {
    slipKickoffIntervalRange({ from: value, to: value });
    return true;
  } catch { return false; } }).optional(),
  settledMin: z.number().int().min(0).max(100_000).optional(),
  pricing: z.enum(["free", "paid"]).optional(), priceMin: price, priceMax: price, oddsMin: odds, oddsMax: odds,
  matchesMin: matches, matchesMax: matches, probabilityMin: percent, probabilityMax: percent,
  countries: z.array(z.string().trim().min(1).max(128)).max(feedQueryRules.maximumCountries).optional(),
  leagues: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u)).max(feedQueryRules.maximumLeagues).optional(),
  league: text, team: text, bookmaker: z.uuid().optional(), bookmakers: z.array(z.uuid()).max(50).optional(),
  oddsBands: z.array(z.enum(bestSlipsBrowseBands.map(band => band.id))).max(bestSlipsBrowseBands.length).optional(),
  access: z.enum(["unlocked", "purchased", "not-purchased"]).optional(), codes: z.enum(["available", "unavailable"]).optional(),
}).superRefine((filters, context) => {
  if (filters.joinedUntil && filters.joinedSince && filters.joinedSince > filters.joinedUntil)
    context.addIssue({ code: "custom", message: "The joined end must follow the start." });
  if (JSON.stringify(filters).length > tipsterFiltersMaximumLength)
    context.addIssue({ code: "custom", message: "Select fewer countries or leagues to apply these filters." });
  for (const [min, max] of tipsterFilterRanges) {
    const lower = filters[min], upper = filters[max];
    if (lower !== undefined && upper !== undefined && lower > upper)
      context.addIssue({ code: "custom", path: [max], message: "The maximum must be at least the minimum." });
  }
});
export type TipsterFilters = z.infer<typeof tipsterFiltersSchema>;

export { withinBounds as withinTipsterBounds } from "./filter-bounds.ts";

/** Restore only valid public feed criteria. A shared target has its own server-checked lookup. */
export function tipsterFeedCriteria(values: Record<string, string | string[] | undefined>) {
  const query = typeof values.q === "string" ? values.q.slice(0, 100) : "";
  const sort = tipsterFeedSorts.find(value => value === values.sort) ?? "live-first";
  const status = tipsterFeedStatuses.find(value => value === values.status) ?? "all";
  let filters: TipsterFilters = {};
  if (typeof values.filters === "string" && values.filters.length <= tipsterFiltersMaximumLength) {
    try { filters = tipsterFiltersSchema.parse(JSON.parse(values.filters)); }
    catch { /* Ignore an invalid saved filter without discarding other criteria. */ }
  }
  let dates = null;
  if (typeof values.from === "string") {
    try {
      const range = validateReportingDateRange(values.from, values.to ?? values.from, tipsterPerformanceRangeDays);
      dates = { from: range.startDate, to: range.endDate };
    } catch { /* An invalid date never implies today. */ }
  }
  return { query, sort, status, filters, dates: values.period === "all" || values.from !== undefined ? dates : undefined };
}

export function tipsterRating(won: number, lost: number): number | null {
  const settled = won + lost;
  if (!settled) return null;
  const rate = won / settled, z = 1.959963984540054, square = z * z;
  const lower = (rate + square / (2 * settled) - z * Math.sqrt((rate * (1 - rate) + square / (4 * settled)) / settled))
    / (1 + square / settled);
  return Math.round(Math.max(0, lower) * 100) / 10;
}

export function averageTipsterProbability(values: readonly (number | null)[]) {
  if (!values.length || values.some(value => value === null)) return null;
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0) / values.length;
}
