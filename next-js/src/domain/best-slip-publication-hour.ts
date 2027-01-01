import { addReportingDays, getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds, type ReportingDate } from "./calendar.ts";
import { dateTimeIntervalRange, type DateTimeInterval } from "./date-time.ts";
import { publicPolicy } from "./public-policy.ts";
import { slipKickoffIntervalMs, slipKickoffWindowStart } from "./slip-kickoff-flow.ts";

export const bestSlipPublicationIntervalMs = slipKickoffIntervalMs;
// Retain the original forecast and archive buffer. Only new automated slips use the longer lead.
export const bestSlipKickoffBufferMs = 30 * 60_000;
export const automaticKickoffLeadMs = 60 * 60_000;
export function hasAutomaticLead(selections: readonly { kickoffAt: number }[], at: number) {
  return Number.isSafeInteger(at) && selections.length > 0 &&
    selections.every(p => Number.isSafeInteger(p.kickoffAt) && p.kickoffAt - at >= automaticKickoffLeadMs);
}

export function rollingPublicationOpen(day: ReportingDate, at: number, slot: number) {
  const start = bestSlipFixtureWindow(day).startInclusive;
  return Number.isSafeInteger(slot) && slot >= start && (slot - start) % 3_600_000 === 0 &&
    at >= slot && at < slot + bestSlipPublicationIntervalMs && at < getReportingDayBounds(day).endExclusive;
}
export const bestSlipPreferredKickoffWindowMs = 6 * 3_600_000;
export const bestSlipAppendBatchSize = 32;
export const stagedBestSlipBandCapacity = 24 * 3_600_000 / bestSlipPublicationIntervalMs;

/** An ordered staged slip starts in its own window and can extend only into the next one. */
export function stagedSlipKickoffAnchor(selections: readonly Readonly<{ kickoffAt: number }>[], dayStart: number): number | null {
  const first = selections[0];
  if (!first || first.kickoffAt < dayStart) return null;
  const start = slipKickoffWindowStart(first.kickoffAt, dayStart);
  const anchor = (start - dayStart) / bestSlipPublicationIntervalMs;
  const borrowThrough = start + 2 * bestSlipPublicationIntervalMs;
  return selections.some(({ kickoffAt }, index) => kickoffAt >= borrowThrough
    || index > 0 && kickoffAt < selections[index - 1]!.kickoffAt) ? null : anchor;
}

export const rollingStagedSlipPlanVersion = 4;

/** The first half-hour owns the slip. Consecutive windows can supply legs within the same kickoff day. */
export function rollingStagedSlipKickoffAnchor(selections: readonly Readonly<{ kickoffAt: number }>[], dayStart: number,
  dayEnd: number): number | null {
  const first = selections[0];
  if (!first || selections.some(({ kickoffAt }, index) => !Number.isSafeInteger(kickoffAt)
    || kickoffAt < dayStart || kickoffAt >= dayEnd || index > 0 && kickoffAt < selections[index - 1]!.kickoffAt)) return null;
  return (slipKickoffWindowStart(first.kickoffAt, dayStart) - dayStart) / bestSlipPublicationIntervalMs;
}

export function bestSlipKickoffSpanMs(selections: readonly Readonly<{ kickoffAt: number }>[]): number {
  if (selections.length < 2) return 0;
  let earliest = selections[0]!.kickoffAt, latest = earliest;
  for (const { kickoffAt } of selections) {
    earliest = Math.min(earliest, kickoffAt);
    latest = Math.max(latest, kickoffAt);
  }
  return latest - earliest;
}

/** Feed intervals use inclusive local minutes. The last minute ends at 03:00 exactly. */
export function bestSlipFixtureInterval(day: ReportingDate): DateTimeInterval {
  return { from: `${day}T03:00`, to: `${addReportingDays(day, 1)}T02:59` };
}

export function bestSlipFixtureWindow(day: ReportingDate) {
  return dateTimeIntervalRange(bestSlipFixtureInterval(day), publicPolicy.reportingTimeZone, 2).window;
}

/** Today's batch must finish before 02:30, leaving the full lead before the first 03:00 kickoff. */
export function bestSlipGenerationWindow(day: ReportingDate) {
  const { startInclusive } = getReportingDayBounds(day);
  const endExclusive = utcInstantFromEpochMilliseconds(bestSlipFixtureWindow(day).startInclusive - bestSlipKickoffBufferMs);
  return { startInclusive, endExclusive };
}

export function bestSlipGenerationOpen(day: ReportingDate, at: number): boolean {
  const { startInclusive, endExclusive } = bestSlipGenerationWindow(day);
  return at >= startInclusive && at < endExclusive;
}

/** The dated owner exception is used only by verified publication and its reader. */
export function bestSlipPublicationOpen(day: ReportingDate, at: number): boolean {
  const { startInclusive, endExclusive } = bestSlipGenerationWindow(day);
  // Owner-authorized late publications are restricted to these civil dates.
  const exceptionEnd = day === "2026-12-27" || day === "2026-12-28" || day === "2026-12-29" || day === "2026-12-31" ? getReportingDayBounds(day).endExclusive : endExclusive;
  return at >= startInclusive && at < exceptionEnd;
}

export function goalHintBusinessDay(now: number): ReportingDate {
  const civilDay = getReportingDate(utcInstantFromEpochMilliseconds(now));
  return now < bestSlipFixtureWindow(civilDay).startInclusive ? addReportingDays(civilDay, -1) : civilDay;
}

/** Preserve the original four-date scope when auditing archived scheduled publications. */
export function scheduledBestSlipDays(now: number): readonly ReportingDate[] {
  const today = goalHintBusinessDay(now);
  return [today, addReportingDays(today, 1), addReportingDays(today, 2), addReportingDays(today, 3)];
}

/** Wake a rolling Today view at the kickoff handoff, even during quiet polling. */
export function overnightRefreshInterval(now: number, interval: number): number {
  const day = getReportingDate(utcInstantFromEpochMilliseconds(now));
  const startsAt = bestSlipFixtureWindow(day).startInclusive;
  return Math.min(interval, (now < startsAt ? startsAt : getReportingDayBounds(day).endExclusive) - now);
}

export function goalHintRefreshInterval(now: number, interval: number): number {
  return Math.min(interval, bestSlipFixtureWindow(goalHintBusinessDay(now)).endExclusive - now);
}

/** Browsing and archived batches retain the preceding set until the kickoff handoff at 03:00. */
export function bestSlipActivePublicationDays(value: number): readonly ReportingDate[] {
  const at = utcInstantFromEpochMilliseconds(value), day = getReportingDate(at);
  return at < bestSlipFixtureWindow(day).startInclusive ? [addReportingDays(day, -1), day] : [day];
}

/** Derive the slot from Kampala's reporting day. `hourAt` is the existing batch key. */
export function bestSlipPublicationHour(value: number) {
  const at = utcInstantFromEpochMilliseconds(value), day = getReportingDate(at);
  const { startInclusive, endExclusive } = getReportingDayBounds(day);
  const hourAt = utcInstantFromEpochMilliseconds(startInclusive + Math.floor((at - startInclusive) / bestSlipPublicationIntervalMs) * bestSlipPublicationIntervalMs);
  return { day, hourAt, nextAt: utcInstantFromEpochMilliseconds(Math.min(hourAt + bestSlipPublicationIntervalMs, endExclusive)) };
}
