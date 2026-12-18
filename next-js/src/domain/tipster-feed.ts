import { z } from "zod";
import { parseReportingDate } from "./calendar.ts";

export const tipsterFeedPageSize = 20;
export const tipsterFeedSorts = ["recent", "win-rate", "price-low", "highest-odds"] as const;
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
  membershipDays: days, joinedSince: z.string().refine(value => { try { parseReportingDate(value); return true; } catch { return false; } }).optional(),
  settledMin: z.number().int().min(0).max(100_000).optional(),
  pricing: z.enum(["free", "paid"]).optional(), priceMin: price, priceMax: price, oddsMin: odds, oddsMax: odds,
  matchesMin: matches, matchesMax: matches, probabilityMin: percent, probabilityMax: percent,
  league: text, team: text, bookmaker: z.uuid().optional(),
  access: z.enum(["unlocked", "purchased", "not-purchased"]).optional(), codes: z.enum(["available", "unavailable"]).optional(),
}).superRefine((filters, context) => {
  for (const [min, max] of tipsterFilterRanges) {
    const lower = filters[min], upper = filters[max];
    if (lower !== undefined && upper !== undefined && lower > upper)
      context.addIssue({ code: "custom", path: [max], message: "The maximum must be at least the minimum." });
  }
});
export type TipsterFilters = z.infer<typeof tipsterFiltersSchema>;

export function withinTipsterBounds(value: number | null, min?: number, max?: number) {
  return min === undefined && max === undefined || value !== null && value >= (min ?? -Infinity) && value <= (max ?? Infinity);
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
