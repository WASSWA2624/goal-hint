import { validateReportingDateRange, type InstantWindow } from "./calendar.ts";

export const tipsterPerformanceRangeDays = 366;

/** Resolve an inclusive reporting-date filter to its exact civil-day window. */
export function tipsterPerformanceDateWindow(from?: string, to?: string): InstantWindow | null {
  if (from === undefined && to === undefined) return null;
  return validateReportingDateRange(from, to, tipsterPerformanceRangeDays).window;
}
