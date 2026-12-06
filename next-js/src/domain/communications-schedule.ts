import { addReportingDays, utcInstantFromEpochMilliseconds, validateReportingDateRange, type ReportingDate } from "./calendar.ts";
import { dateTimeIntervalRange, localDateTimeValue } from "./date-time.ts";
import { getDateInTimeZone } from "./device-calendar.ts";
import { kickoffTimeWindows } from "./kickoff-time.ts";
import { communicationPrecedence, communicationTargetsOverlap, isCommunicationEvent, type CommunicationCandidate,
  type CommunicationConfig, type CommunicationConflict, type CommunicationSchedule, type CommunicationStatus } from "./communications.ts";

const minute = 60_000;
const day = 1440 * minute;
const maximumInstant = Date.parse("9999-12-31T23:59:59.999Z");
const comparisonDays = 370;
export type StoredCommunicationStatus = "draft" | "active" | "suspended" | "cancelled" | "archived";

export function communicationLocalTime(value: string, timeZone: string): string {
  try { return localDateTimeValue(Date.parse(value), timeZone); } catch { return ""; }
}

export function communicationInstant(value: string, timeZone: string): string | null {
  try { return new Date(dateTimeIntervalRange({ from: value, to: value }, timeZone).window.startInclusive).toISOString(); }
  catch { return null; }
}

export function communicationStatus(status: StoredCommunicationStatus, publishAt: number | null, expiresAt: number | null, now: number): CommunicationStatus {
  if (status !== "active") return status;
  if (expiresAt !== null && expiresAt <= now) return "expired";
  return publishAt !== null && publishAt > now ? "scheduled" : "published";
}

type Window = Readonly<{ start: number; end: number }>;
type RecurringWindow = Window & Readonly<{ key: string }>;
type Slot = Window & Readonly<{ key: string }>;
type Trigger = Readonly<{ at: number; key: string; followUp: boolean }>;
const windowsByDay = new Map<string, readonly RecurringWindow[]>();
const utcDate = (date: ReportingDate) => new Date(date + "T00:00:00Z");
const clock = (value: number) => String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
const epoch = (value: string | null) => value === null ? null : Date.parse(value);

function localWindows(date: ReportingDate, start: number, end: number, timeZone: string): Window[] {
  return kickoffTimeWindows(validateReportingDateRange(date, date, 1), { from: clock(start), to: clock(end - 1), zone: timeZone });
}

function recurringDay(schedule: CommunicationSchedule, date: ReportingDate): readonly RecurringWindow[] {
  const recurrence = schedule.recurrence;
  if (!recurrence || !recurrence.weekdays.includes(utcDate(date).getUTCDay())) return [];
  const { startMinute, endMinute } = recurrence;
  const cacheKey = [schedule.timeZone, date, startMinute, endMinute].join("|");
  const cached = windowsByDay.get(cacheKey);
  if (cached) return cached;
  const key = "window:" + date;
  const windows = localWindows(date, startMinute, endMinute > startMinute ? endMinute : 1440, schedule.timeZone);
  if (endMinute > 0 && endMinute <= startMinute) {
    windows.push(...localWindows(addReportingDays(date, 1), 0, endMinute, schedule.timeZone));
  }
  const combined: RecurringWindow[] = [];
  for (const window of windows) {
    const previous = combined.at(-1);
    if (previous && previous.end >= window.start) combined[combined.length - 1] = { ...previous, end: Math.max(previous.end, window.end) };
    else combined.push({ ...window, key });
  }
  if (windowsByDay.size >= 2048) windowsByDay.delete(windowsByDay.keys().next().value!);
  windowsByDay.set(cacheKey, combined);
  return combined;
}

function recurringWindows(schedule: CommunicationSchedule, from: number, to: number): readonly RecurringWindow[] {
  const first = addReportingDays(getDateInTimeZone(utcInstantFromEpochMilliseconds(from), schedule.timeZone), -1);
  const last = getDateInTimeZone(utcInstantFromEpochMilliseconds(to), schedule.timeZone);
  const windows: RecurringWindow[] = [];
  for (let date = first; date <= last; date = addReportingDays(date, 1)) {
    windows.push(...recurringDay(schedule, date).filter(window => window.end > from && window.start <= to));
  }
  return windows;
}

function fixedTriggers(schedule: CommunicationSchedule, publication: number, end: number): Trigger[] {
  const eventStart = epoch(schedule.eventStartAt);
  const eventEnd = epoch(schedule.eventEndAt);
  const triggers: Trigger[] = [];
  if (schedule.onPublication) triggers.push({ at: publication, key: "publication", followUp: false });
  if (eventStart !== null) {
    for (const offset of schedule.offsetsMinutes) {
      const at = eventStart + offset * minute;
      triggers.push({ at, key: "offset:" + offset, followUp: eventEnd !== null && at >= eventEnd });
    }
  }
  for (const date of schedule.reminderTimes) {
    const at = Date.parse(date);
    triggers.push({ at, key: "absolute:" + at, followUp: eventEnd !== null && at >= eventEnd });
  }
  return triggers.filter(trigger => trigger.at >= publication && trigger.at < end)
    .sort((first, second) => first.at - second.at)
    .filter((trigger, index, sorted) => index === 0 || trigger.at !== sorted[index - 1]!.at);
}

function slotsInRange(config: CommunicationConfig, publication: number, from: number, through: number): Slot[] {
  const { schedule } = config;
  const end = epoch(schedule.expiresAt) ?? maximumInstant;
  if (from >= end || through < publication) return [];
  const eventEnd = epoch(schedule.eventEndAt);
  const recurring = schedule.recurrence ? recurringWindows(schedule, Math.max(from, publication), Math.min(through, end - 1)) : [];
  if (schedule.recurrence && !recurring.length) return [];
  const fixed = fixedTriggers(schedule, publication, end);
  const windows: readonly (Window | RecurringWindow)[] = schedule.recurrence ? recurring : [{ start: publication, end }];
  const slots: Slot[] = [];
  for (const window of windows) {
    const recurrenceTrigger = "key" in window && !isCommunicationEvent(config.type)
      ? [{ at: Math.max(window.start, publication), key: window.key, followUp: false }]
      : [];
    const triggers = [...fixed, ...recurrenceTrigger].sort((first, second) => first.at - second.at)
      .filter((trigger, index, sorted) => index === 0 || trigger.at !== sorted[index - 1]!.at);
    for (let index = 0; index < triggers.length; index++) {
      const trigger = triggers[index]!;
      const limit = Math.min(end, window.end, triggers[index + 1]?.at ?? maximumInstant,
        schedule.windowMinutes === null ? maximumInstant : trigger.at + schedule.windowMinutes * minute,
        !trigger.followUp && eventEnd !== null ? eventEnd : maximumInstant);
      const start = Math.max(window.start, publication, trigger.at);
      if (start < limit && limit > from && start <= through) slots.push({ key: trigger.key, start, end: limit });
    }
  }
  return slots.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function communicationDeadline(config: CommunicationConfig, now: number): number {
  const { eventStartAt, eventEndAt, expiresAt } = config.schedule;
  const start = epoch(eventStartAt), end = epoch(eventEndAt);
  return start !== null && start >= now ? start : end !== null && end > now ? end : epoch(expiresAt) ?? maximumInstant;
}

type Schedulable = Readonly<{ id: string; config: CommunicationConfig; revision: number; publishAt: number }>;
export function currentCommunicationCandidate(communication: Schedulable, now: number): CommunicationCandidate | null {
  const { id, config, revision, publishAt } = communication;
  const slot = slotsInRange(config, publishAt, now, now).at(-1);
  if (!slot) return null;
  const { type, content, priority, frequency, schedule } = config;
  const eventEnd = epoch(schedule.eventEndAt);
  const meeting = type === "meeting" || type === "training";
  const endedMeeting = meeting && eventEnd !== null && eventEnd <= now;
  const expiry = epoch(schedule.expiresAt);
  // A newer reminder ends claim eligibility, while an open dialog stays available through the campaign.
  const visibleUntil = meeting && !endedMeeting && content.action && eventEnd !== null
    ? Math.min(expiry ?? eventEnd, eventEnd) : expiry;
  return { id, type, content: endedMeeting ? { ...content, action: null } : content, priority, slot: revision + ":" + slot.key,
    deadline: communicationDeadline(config, now), expiresAt: slot.end, visibleUntil, acknowledge: frequency.acknowledge, frequency };
}

/** A bounded pull can sleep through empty periods and wake at a future publication or reminder. */
export function nextCommunicationTime(communication: Schedulable, now: number): number | null {
  const { config, publishAt } = communication;
  const from = Math.max(publishAt, now + 1);
  const direct = fixedTriggers(config.schedule, publishAt, epoch(config.schedule.expiresAt) ?? maximumInstant);
  const horizon = Math.max(from + 8 * day, ...direct.map(trigger => trigger.at + 8 * day));
  const ranges = [{ from, through: Math.min(horizon, from + 8 * day) },
    ...direct.filter(trigger => trigger.at > from + 8 * day).map(trigger => ({ from: trigger.at, through: trigger.at + 8 * day }))];
  for (const range of ranges) {
    const next = slotsInRange(config, publishAt, range.from, range.through).find(slot => slot.start > now)?.start;
    if (next !== undefined) return next;
  }
  return null;
}

export function prepareCommunicationPublication(config: CommunicationConfig, now: number): CommunicationConfig {
  const { schedule, type, content } = config;
  const meaningfulBody = content.body.some(block => block.lines.some(line => line.some(run => Boolean(run.text.trim()))));
  if (!content.title && !meaningfulBody) throw new RangeError("Enter a title or message body.");
  const published = epoch(schedule.publishAt) ?? now;
  const eventStart = epoch(schedule.eventStartAt), eventEnd = epoch(schedule.eventEndAt);
  if (isCommunicationEvent(type) && (eventStart === null || eventEnd === null)) throw new RangeError("Set the event start and end times.");
  if (!isCommunicationEvent(type) && (eventStart !== null || eventEnd !== null || schedule.offsetsMinutes.length)) {
    throw new RangeError("Event times and offsets apply to meetings, training, and maintenance.");
  }
  const hasFollowUp = eventEnd !== null && (schedule.reminderTimes.some(time => Date.parse(time) >= eventEnd)
    || (eventStart !== null && schedule.offsetsMinutes.some(offset => eventStart + offset * minute >= eventEnd)));
  if (hasFollowUp && !schedule.expiresAt) throw new RangeError("Set an expiry for post-event reminders.");
  const expiry = epoch(schedule.expiresAt);
  const expires = eventEnd !== null && !hasFollowUp ? Math.min(expiry ?? maximumInstant, eventEnd)
    : expiry ?? (type === "advertisement" ? published + 7 * day : null);
  if (expires !== null && (expires <= published || expires <= now)) throw new RangeError("Expiry must follow publication and the current time.");
  if (hasFollowUp && eventEnd !== null && expires !== null && expires <= eventEnd) throw new RangeError("Allow time for the post-event reminders before expiry.");
  if (!schedule.onPublication && !schedule.recurrence && !schedule.offsetsMinutes.length && !schedule.reminderTimes.length) {
    throw new RangeError("Add a publication, recurring window, or reminder time.");
  }
  const prepared = { ...config, schedule: { ...schedule, publishAt: new Date(published).toISOString(),
    expiresAt: expires === null ? null : new Date(expires).toISOString() } };
  const entry = { id: "", config: prepared, publishAt: published, revision: 1 };
  if (!currentCommunicationCandidate(entry, Math.max(published, now)) && nextCommunicationTime(entry, Math.max(published, now)) === null) {
    throw new RangeError("Choose a reminder or display window that remains available after publication.");
  }
  return prepared;
}

function firstOverlap(left: readonly Slot[], right: readonly Slot[]): Window | null {
  let a = 0, b = 0;
  while (a < left.length && b < right.length) {
    const current = left[a]!, existing = right[b]!;
    const start = Math.max(current.start, existing.start), end = Math.min(current.end, existing.end);
    if (start < end) return { start, end };
    if (current.end < existing.end) a++;
    else b++;
  }
  return null;
}

export function communicationConflict(current: Schedulable, existing: Schedulable, now: number): CommunicationConflict | null {
  if (!communicationTargetsOverlap(current.config.targeting, existing.config.targeting)) return null;
  const from = Math.max(now, current.publishAt, existing.publishAt);
  const dates = [current, existing].flatMap(item => fixedTriggers(item.config.schedule, item.publishAt, maximumInstant).map(trigger => trigger.at));
  const end = Math.min(epoch(current.config.schedule.expiresAt) ?? maximumInstant, epoch(existing.config.schedule.expiresAt) ?? maximumInstant);
  const ranges = [from, ...dates.filter(value => value > from + comparisonDays * day && value < end)].sort((left, right) => left - right);
  for (const begin of ranges) {
    if (begin >= end) break;
    const through = Math.min(end - 1, begin + comparisonDays * day);
    const overlap = firstOverlap(slotsInRange(current.config, current.publishAt, begin, through), slotsInRange(existing.config, existing.publishAt, begin, through));
    if (!overlap || overlap.start > through) continue;
    const startsAt = Math.max(begin, overlap.start);
    const priority = existing.config.priority;
    const currentWins = communicationPrecedence({ id: current.id, priority: current.config.priority, deadline: communicationDeadline(current.config, startsAt) },
      { id: existing.id, priority, deadline: communicationDeadline(existing.config, startsAt) }) <= 0;
    return { id: existing.id, title: existing.config.content.title, type: existing.config.type, startsAt: new Date(startsAt).toISOString(),
      endsAt: overlap.end === maximumInstant ? null : new Date(overlap.end).toISOString(), priority, precedence: currentWins ? "current" : "existing",
      targeting: existing.config.targeting };
  }
  return null;
}

export function adsSince(now: number, intervalHours: number) {
  return new Date(now - intervalHours * 60 * minute);
}
