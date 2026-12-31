import { getReportingDate, kickoffReportingRange, utcInstantFromEpochMilliseconds, validateReportingDateRange, addReportingDays, type ReportingDate } from "./calendar.ts";
import { dateTimeIntervalRange, type DateTimeInterval } from "./date-time.ts";
import { publicPolicy } from "./public-policy.ts";

export const defaultTipsterJoinedSince = "2026-11-01T00:00";

/** Matches and Slips use the same half-open Kampala kickoff day. */
export function slipToday(at: number) {
  const civil = getReportingDate(utcInstantFromEpochMilliseconds(at));
  const current = kickoffReportingRange(validateReportingDateRange(civil, civil, 1));
  const day = at < current.window.startInclusive ? addReportingDays(civil, -1) : civil;
  return { day, ...kickoffReportingRange(validateReportingDateRange(day, day, 1)).window };
}

export function defaultSlipKickoffInterval(today: ReportingDate): DateTimeInterval {
  return { from: `${today}T03:00`, to: `${addReportingDays(today, 1)}T02:59` };
}

/** Inputs are local Kampala minutes; the final minute is included by the shared converter. */
export function slipKickoffIntervalRange(interval: DateTimeInterval) {
  return dateTimeIntervalRange(interval, publicPolicy.reportingTimeZone, 366);
}
