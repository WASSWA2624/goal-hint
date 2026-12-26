import { bestSlipFixtureWindow, bestSlipGenerationWindow, bestSlipKickoffBufferMs } from "./best-slip-publication-hour.ts";
import { utcInstantFromEpochMilliseconds, type ReportingDate, type UtcInstant } from "./calendar.ts";

const minute = 60_000;
export const preMatchBatchProcessReserve = Object.freeze({ minimumMinutes: 15, maximumMinutes: 120, defaultMinutes: 45 });

export type PreMatchBatchWindow = Readonly<{
  date: ReportingDate;
  mode: "daily" | "exception";
  startAt: UtcInstant;
  prepareDeadlineAt: UtcInstant;
  deadlineAt: UtcInstant;
  processReserveMinutes: number;
  releaseAt: UtcInstant;
  firstKickoffAt: UtcInstant;
  endKickoffExclusive: UtcInstant;
}>;

/** A dated exception changes one operational set. The next date uses the ordinary windows. */
export function preMatchBatchWindow(date: ReportingDate, exceptionDate?: string,
  processReserveMinutes: number = preMatchBatchProcessReserve.defaultMinutes): PreMatchBatchWindow {
  if (!Number.isInteger(processReserveMinutes) || processReserveMinutes < preMatchBatchProcessReserve.minimumMinutes ||
      processReserveMinutes > preMatchBatchProcessReserve.maximumMinutes) throw new RangeError("Invalid pre-match processing reserve.");
  const generation = bestSlipGenerationWindow(date);
  const fixtures = bestSlipFixtureWindow(date);
  const exception = date === exceptionDate;
  const delay = exception ? 4 * 60 * minute : 0;
  const startAt = utcInstantFromEpochMilliseconds(generation.startInclusive + delay);
  const deadlineAt = utcInstantFromEpochMilliseconds(generation.endExclusive + delay);
  const prepareDeadlineAt = utcInstantFromEpochMilliseconds(deadlineAt - processReserveMinutes * minute);
  const releaseAt = exception ? utcInstantFromEpochMilliseconds(deadlineAt + 30 * minute) : deadlineAt;
  return Object.freeze({ date, mode: exception ? "exception" : "daily", startAt, prepareDeadlineAt, deadlineAt, processReserveMinutes, releaseAt,
    firstKickoffAt: exception ? utcInstantFromEpochMilliseconds(releaseAt + bestSlipKickoffBufferMs) : fixtures.startInclusive,
    endKickoffExclusive: fixtures.endExclusive });
}

export function preMatchBatchAllowsWork(window: PreMatchBatchWindow, at: number): boolean {
  return at >= window.startAt && at < window.deadlineAt;
}

export function preMatchBatchMayRelease(window: PreMatchBatchWindow, at: number): boolean {
  return at >= window.releaseAt && at < window.endKickoffExclusive;
}

export function preMatchBatchIncludesKickoff(window: PreMatchBatchWindow, kickoffAt: number): boolean {
  return kickoffAt >= window.firstKickoffAt && kickoffAt < window.endKickoffExclusive;
}

/** Leave the final five minutes for building and validating slips from the completed forecasts. */
export function preMatchBatchForecastDeadline(window: PreMatchBatchWindow): UtcInstant {
  return utcInstantFromEpochMilliseconds(window.deadlineAt - 5 * minute);
}

/** Leave time for the publisher to observe the plan and revalidate its selections. */
export function preMatchBatchSlipPlanDeadline(window: PreMatchBatchWindow): UtcInstant {
  return utcInstantFromEpochMilliseconds(window.deadlineAt - (window.mode === "daily" ? minute : 0));
}

/** Work for a scoped kickoff also preserves the publisher's minimum fixture lead. */
export function preMatchBatchWorkDeadline(window: PreMatchBatchWindow, kickoffAt: number): UtcInstant | null {
  if (!preMatchBatchIncludesKickoff(window, kickoffAt)) return null;
  return utcInstantFromEpochMilliseconds(Math.min(preMatchBatchForecastDeadline(window), kickoffAt - bestSlipKickoffBufferMs));
}
