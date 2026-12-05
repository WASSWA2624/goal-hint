import { parseReportingDate, validateReportingDateRange, type ReportingDate } from "./calendar.ts";
import { dateTimeIntervalRange, localDateTimeValue, parseLocalDateTime, type DateTimeInterval } from "./date-time.ts";
import { applyFeedDraft, parseProbabilityInputs, selectFeedDateScope } from "./feed-controls.ts";
import { feedQueryRules, formatProbabilityValue, parseProbabilityValue, pinnedDateSelection, resolveFeedDates, serializeFeedQuery, type FeedQuery } from "./feed-query.ts";
import { kickoffTimeWindows } from "./kickoff-time.ts";
import { matchFeedRules } from "./match-feed-rules.ts";
import { formatOddsHundredths, oddsDisplayHundredths, oddsRules, parseDecimalOdds, type OddsRange } from "./odds.ts";
import { publicPolicy } from "./public-policy.ts";

type RangeFields = Readonly<{ min: string; max: string }>;

export type FeedFilterDraft = Readonly<{
  query: FeedQuery; dateTimes: DateTimeInterval; zone: string; probability: RangeFields; confidence: string; odds: RangeFields;
  windowToday?: ReportingDate;
  probabilityEdited?: boolean;
}>;

function draftDay(value: string): ReportingDate | null {
  const day = value.slice(0, 10);
  if (day < "1000-01-01") return null;
  try { return parseReportingDate(day); } catch { return null; }
}

/** Seed the calendar even when an incomplete or invalid time interval is still being edited. */
export function feedFilterDraftDays({ dateTimes }: FeedFilterDraft, today: ReportingDate) {
  const from = draftDay(dateTimes.from) ?? draftDay(dateTimes.to) ?? today;
  const to = draftDay(dateTimes.to) ?? from;
  try {
    validateReportingDateRange(from, to, feedQueryRules.maximumDays);
    return { from, to };
  } catch { return { from, to: from }; }
}

/** Choose whole civil days from the default match window. Custom drafts keep their selected hours. */
export function selectFeedFilterDraftDays(draft: FeedFilterDraft, from: ReportingDate, to: ReportingDate): FeedFilterDraft {
  if (draft.windowToday && sameDateTimes(draft.dateTimes, feedFilterDraft(draft.query, draft.windowToday, draft.zone).dateTimes)) {
    return { ...draft, dateTimes: { from: `${from}T00:00`, to: `${to}T23:59` } };
  }
  const startTime = draft.dateTimes.from.slice(11) || "00:00", endTime = draft.dateTimes.to.slice(11) || "23:59";
  return { ...draft, dateTimes: { from: `${from}T${startTime}`, to: `${to}T${endTime}` } };
}

function sameDateTimes(left: DateTimeInterval, right: DateTimeInterval): boolean {
  return left.from === right.from && left.to === right.to;
}

function parseOddsBound(value: string, fallback: number): number | null {
  if (value === "") return fallback;
  const price = /^\d+(?:\.\d{1,2})?$/u.test(value) ? parseDecimalOdds(value) : null;
  if (!price) return null;
  const hundredths = oddsDisplayHundredths(price);
  return hundredths <= oddsRules.maximumHundredths ? hundredths : null;
}

function oddsDraftValues(odds: RangeFields) {
  const min = parseOddsBound(odds.min, oddsRules.minimumHundredths);
  const max = parseOddsBound(odds.max, oddsRules.maximumHundredths);
  return { min, max, reversed: min !== null && max !== null && min > max };
}

/** Cross-field issues stay separate from incomplete editor text, which belongs to the date input itself. */
export function feedFilterDraftIssues(draft: FeedFilterDraft) {
  let range: "order" | "maximum" | null = null;
  try {
    const from = parseLocalDateTime(draft.dateTimes.from), to = parseLocalDateTime(draft.dateTimes.to);
    if (from > to) range = "order";
    else if ((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000 + 1 > feedQueryRules.maximumDays) range = "maximum";
  } catch { /* Partial values are validated beside the editor on blur, not in a form-wide banner. */ }
  const min = draft.probability.min === "" ? 0 : parseProbabilityValue(draft.probability.min);
  const max = draft.probability.max === "" ? 100 : parseProbabilityValue(draft.probability.max);
  const odds = oddsDraftValues(draft.odds);
  return { range, minInvalid: min === null, maxInvalid: max === null, probabilityOrder: min !== null && max !== null && min > max,
    confidenceInvalid: draft.confidence !== "" && parseProbabilityValue(draft.confidence) === null,
    oddsMinInvalid: odds.min === null, oddsMaxInvalid: odds.max === null, oddsOrder: odds.reversed };
}

/** Reserve the pinned dates and longest page number used by feed API requests. */
export function feedFilterQueryTooLong(query: FeedQuery, today: ReportingDate): boolean {
  const dates = pinnedDateSelection(resolveFeedDates(query, today));
  const parameters = serializeFeedQuery({ ...query, dates, page: feedQueryRules.maximumPage }, today);
  // URLSearchParams percent-encodes to ASCII. The API counts the leading question mark as well.
  return 1 + parameters.toString().length > matchFeedRules.maximumQueryBytes;
}

/** Keep the fixed Today window in Kampala. Show other applied instants in the device zone. */
export function feedFilterDraft(query: FeedQuery, today: ReportingDate, zone: string): FeedFilterDraft {
  const range = resolveFeedDates(query, today);
  const windows = query.time ? kickoffTimeWindows(range, query.time) : [];
  const first = windows[0]?.start ?? range.window.startInclusive, last = windows.at(-1)?.end ?? range.window.endExclusive;
  const editorZone = query.matchWindow ? publicPolicy.reportingTimeZone : zone;
  return { query, zone: editorZone, ...(query.matchWindow && { windowToday: today }),
    dateTimes: { from: localDateTimeValue(first, editorZone), to: localDateTimeValue(last - 60_000, editorZone) },
    probability: { min: query.probability.min === 0 ? "" : formatProbabilityValue(query.probability.min),
      max: query.probability.max === 100 ? "" : formatProbabilityValue(query.probability.max) },
    confidence: query.minimumConfidence === undefined ? "" : formatProbabilityValue(query.minimumConfidence),
    odds: {
      min: query.odds && query.odds.min !== oddsRules.minimumHundredths ? formatOddsHundredths(query.odds.min) : "",
      max: query.odds && query.odds.max !== oddsRules.maximumHundredths ? formatOddsHundredths(query.odds.max) : "",
    } };
}

/** Unedited legacy links retain their scope; editing either endpoint creates one continuous interval. */
export function compileFeedFilterDraft(draft: FeedFilterDraft, today: ReportingDate, oddsEnabled = publicPolicy.features.providerOdds): FeedQuery | null {
  try {
    const editorToday = draft.windowToday ?? today;
    const parsed = parseProbabilityInputs(draft.probability);
    const minimumConfidence = draft.confidence === "" ? undefined : parseProbabilityValue(draft.confidence);
    if (!parsed || minimumConfidence === null) return null;
    let odds: OddsRange | null = null;
    if (oddsEnabled) {
      const { min, max, reversed } = oddsDraftValues(draft.odds);
      if (min === null || max === null || reversed) return null;
      odds = { min, max };
    }
    const original = feedFilterDraft(draft.query, editorToday, draft.zone);
    const probability = !draft.probabilityEdited && draft.probability.min === original.probability.min &&
      draft.probability.max === original.probability.max ? draft.query.probability : parsed;
    const query = { ...draft.query, probability, minimumConfidence, odds,
      oddsRequired: oddsEnabled ? draft.query.oddsRequired : undefined, page: 1 };
    if (sameDateTimes(original.dateTimes, draft.dateTimes)) {
      return applyFeedDraft(query, editorToday, oddsEnabled);
    }
    const range = dateTimeIntervalRange(draft.dateTimes, draft.zone);
    const dates: FeedQuery["dates"] = range.startDate === range.endDate ? { kind: "date", date: parseReportingDate(range.startDate) }
      : { kind: "range", from: range.startDate, to: range.endDate };
    const changed = { ...query, summary: undefined, matchWindow: undefined, time: null, interval: draft.dateTimes, zone: draft.zone, dates };
    return applyFeedDraft(selectFeedDateScope(changed, editorToday), editorToday, oddsEnabled);
  } catch { return null; }
}
