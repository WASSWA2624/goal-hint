import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportingDate } from '../src/domain/calendar.ts';
import { dateTimeIntervalRange, localDateTimeValue, parseLocalDateTime } from '../src/domain/date-time.ts';
import { compileFeedFilterDraft, feedFilterDraft, feedFilterDraftDays, feedFilterDraftIssues, feedFilterQueryTooLong, selectFeedFilterDraftDays } from '../src/domain/feed-filter-draft.ts';
import { applyFeedPageDefaults, feedQueryHref, feedQueryKey, feedQueryRules, parseFeedQuery, resolveFeedDates, serializeFeedQuery } from '../src/domain/feed-query.ts';
import { resetFeedFilters, selectFeedStatus } from '../src/domain/feed-controls.ts';
import { performanceFeedQuery } from '../src/domain/feed-performance-summary.ts';
import { feedDateNavigation } from '../src/domain/feed-date-navigation.ts';
import { feedDiscovery } from '../src/domain/discovery.ts';
import { feedMarketPickId } from '../src/domain/feed-market-picks.ts';
import { feedPageApiHref } from '../src/domain/feed-pagination.ts';
import { registeredForecastGoalMarkets } from '../src/domain/goal-market-definitions.ts';
import { matchFeedRules } from '../src/domain/match-feed-rules.ts';
import { publicPolicy } from '../src/domain/public-policy.ts';
import { feedSql } from '../src/server/matches/feed-read.ts';

const today = parseReportingDate('2026-11-04'), zone = 'Africa/Kampala';
const parse = values => parseFeedQuery(new URLSearchParams(values), { today });
const iso = value => new Date(value).toISOString();
const sample = { from: '2026-11-04T09:00', to: '2026-11-06T17:00' };

test('draft validation separates incomplete dates, range limits and individual probability errors', () => {
  const draft = feedFilterDraft(parse({}), today, zone);
  assert.equal(feedFilterDraftIssues({ ...draft, dateTimes: { from: '', to: sample.to } }).range, null);
  assert.equal(feedFilterDraftIssues({ ...draft, dateTimes: { from: sample.to, to: sample.from } }).range, 'order');
  assert.equal(feedFilterDraftIssues({ ...draft, dateTimes: { from: '2026-01-01T00:00', to: '2027-01-02T00:00' } }).range, 'maximum');
  assert.equal(feedFilterDraftIssues({ ...draft, probability: { min: '0', max: '100' } }).minInvalid, false);
  assert.equal(feedFilterDraftIssues({ ...draft, probability: { min: '101', max: '' } }).minInvalid, true);
  assert.equal(feedFilterDraftIssues({ ...draft, probability: { min: '', max: 'no' } }).maxInvalid, true);
  assert.equal(feedFilterDraftIssues({ ...draft, probability: { min: '80', max: '20' } }).probabilityOrder, true);
});

test('choosing days edits just the draft and keeps interval clocks in the browsing zone', () => {
  const browserZone = 'America/New_York';
  const query = parse({ start: sample.from, end: sample.to, tz: browserZone, q: 'Club', country: 'Uganda', page: '2' });
  const draft = feedFilterDraft(query, today, browserZone);
  const from = parseReportingDate('2026-11-05'), to = parseReportingDate('2026-11-07');
  const changed = selectFeedFilterDraftDays(draft, from, to);
  assert.equal(changed.query, query);
  assert.deepEqual(draft.dateTimes, sample);
  assert.deepEqual(feedFilterDraftDays(changed, today), { from, to });
  assert.deepEqual(changed.dateTimes, { from: `${from}T09:00`, to: `${to}T17:00` });
  const selected = compileFeedFilterDraft(changed, today);
  assert.deepEqual(selected.interval, changed.dateTimes);
  assert.equal(selected.zone, browserZone);
  assert.equal(selected.page, 1);
  assert.equal(selected.search, query.search);
  assert.deepEqual(selected.countries, query.countries);
});

test('Today shows Kampala clocks on another device and an actual date or time edit creates a custom interval', () => {
  const query = parse({ when: 'today', matchWindow: '1', country: 'Uganda' });
  const deviceToday = parseReportingDate('2026-11-03');
  const draft = feedFilterDraft(query, today, 'America/Los_Angeles');
  assert.equal(draft.zone, 'Africa/Kampala');
  assert.deepEqual(draft.dateTimes, { from: '2026-11-04T03:00', to: '2026-11-05T02:59' });
  const applied = compileFeedFilterDraft({ ...draft, query: { ...draft.query, search: 'Club' } }, deviceToday);
  assert.equal(applied.search, 'Club'); assert.equal(applied.matchWindow, true); assert.equal(applied.zone, undefined);
  const partialDay = compileFeedFilterDraft({ ...draft, dateTimes: { ...draft.dateTimes, from: '2026-11-04T04:00' } }, deviceToday);
  assert.equal(partialDay.matchWindow, undefined); assert.equal(partialDay.zone, 'Africa/Kampala');
  assert.equal(partialDay.interval.from, '2026-11-04T04:00');
  const explicitDay = compileFeedFilterDraft(selectFeedFilterDraftDays(draft, deviceToday, deviceToday), deviceToday);
  assert.equal(explicitDay.matchWindow, undefined);
  assert.deepEqual(explicitDay.interval, { from: '2026-11-03T00:00', to: '2026-11-03T23:59' });
});

test('the draft calendar can repair incomplete dates and preserves same-day order and Live validation', () => {
  const draft = feedFilterDraft(parse({ status: 'live', when: 'today', tz: zone }), today, zone);
  const yesterday = parseReportingDate('2026-11-03');
  const invalid = { ...draft, dateTimes: { from: '', to: `${yesterday}T08:00` } };
  assert.deepEqual(feedFilterDraftDays(invalid, today), { from: yesterday, to: yesterday });
  assert.equal(compileFeedFilterDraft(invalid, today), null);
  const selected = selectFeedFilterDraftDays(invalid, yesterday, yesterday);
  assert.deepEqual(selected.dateTimes, { from: `${yesterday}T00:00`, to: `${yesterday}T08:00` });
  assert.equal(compileFeedFilterDraft(selected, today).status, 'all');
  const overMidnight = { ...draft, dateTimes: { from: `${yesterday}T23:00`, to: `${today}T02:00` } };
  assert.equal(feedFilterDraftIssues(selectFeedFilterDraftDays(overMidnight, today, today)).range, 'order');
  assert.equal(compileFeedFilterDraft(selectFeedFilterDraftDays(overMidnight, today, today), today), null);
});

test('filter size reserves encoded pinned dates, the question mark and the longest page number', () => {
  const ids = [...new Set(registeredForecastGoalMarkets(true).flatMap(({ definition }) =>
    definition.selections.map(({ key }) => feedMarketPickId(definition.key, key))).filter(Boolean))];
  const bytes = (query, page = feedQueryRules.maximumPage) => Buffer.byteLength(new URL(feedPageApiHref(query, today, page), 'https://goalhint.com').search);
  const { maximumQueryBytes } = matchFeedRules;
  const qPrefixBytes = '&q='.length;
  const queryWithPicks = count => parse({ when: 'last-30-days', tz: zone, marketPick: ids.slice(0, count).join(',') });
  const lastPick = ids.findIndex((_, index) => {
    const remaining = maximumQueryBytes - bytes(queryWithPicks(index + 1)) - qPrefixBytes;
    return remaining >= 1 && remaining < feedQueryRules.maximumSearchLength;
  });
  assert.ok(lastPick >= 0);
  const query = queryWithPicks(lastPick + 1);
  const search = 'x'.repeat(maximumQueryBytes - bytes(query) - qPrefixBytes);
  const atLimit = { ...query, search }, aboveLimit = { ...query, search: `${search}x` };
  assert.equal(bytes(atLimit), maximumQueryBytes);
  assert.equal(feedFilterQueryTooLong(atLimit, today), false);
  assert.equal(bytes(aboveLimit), maximumQueryBytes + 1);
  assert.ok(bytes(aboveLimit, 1) < maximumQueryBytes);
  assert.equal(feedFilterQueryTooLong(compileFeedFilterDraft(feedFilterDraft(aboveLimit, today, zone), today), today), true);
});

test('odds drafts prefill shared links, validate decimal bounds and omit unavailable criteria', () => {
  const query = parseFeedQuery(new URLSearchParams({ odds: '1.01-2.25' }), { today, providerOdds: true });
  const draft = feedFilterDraft(query, today, zone);
  assert.deepEqual(draft.odds, { min: '', max: '2.25' });
  assert.equal(feedFilterDraftIssues({ ...draft, odds: { min: '1.001', max: '' } }).oddsMinInvalid, true);
  assert.equal(feedFilterDraftIssues({ ...draft, odds: { min: '', max: '1000.01' } }).oddsMaxInvalid, true);
  const reversed = { ...draft, odds: { min: '3', max: '2' } };
  assert.equal(feedFilterDraftIssues(reversed).oddsOrder, true);
  assert.equal(compileFeedFilterDraft(reversed, today, false).odds, null);

  const edited = { ...draft, dateTimes: sample, odds: { min: '1.5', max: '' } };
  const applied = compileFeedFilterDraft(edited, today);
  assert.deepEqual(applied.interval, sample);
  assert.equal(serializeFeedQuery(applied, today).get('odds'), publicPolicy.features.providerOdds ? '1.50-1000.00' : null);
  assert.equal(compileFeedFilterDraft({ ...draft, odds: { min: '', max: '' } }, today).odds, null);
});

test('continuous intervals include intervening nights and the complete final minute', () => {
  const range = dateTimeIntervalRange(sample, zone);
  assert.equal(iso(range.window.startInclusive), '2026-11-04T06:00:00.000Z');
  assert.equal(iso(range.window.endExclusive), '2026-11-06T14:01:00.000Z');
  assert.equal(range.dayCount, 3);
  const middleNight = Date.parse('2026-11-05T02:00:00+03:00');
  assert.ok(middleNight >= range.window.startInclusive && middleNight < range.window.endExclusive);
  assert.doesNotThrow(() => dateTimeIntervalRange({ from: '2026-11-04T18:00', to: '2026-11-05T09:00' }, zone));
});

test('invalid, incomplete, reversed and excessive date-time ranges fail without normalizing user input', () => {
  for (const value of ['', '2026-02-30T10:00', '2026-11-04', '2026-11-04T24:00', '2026-11-04T09:00Z', undefined]) assert.throws(() => parseLocalDateTime(value));
  assert.throws(() => dateTimeIntervalRange({ ...sample, to: '2026-11-04T08:59' }, zone));
  assert.throws(() => dateTimeIntervalRange({ ...sample, to: '2027-11-06T17:00' }, zone));
  assert.throws(() => dateTimeIntervalRange(sample, 'Invalid/Zone'));
});

test('DST gaps are rejected and repeated endpoint minutes retain both occurrences', () => {
  assert.throws(() => dateTimeIntervalRange({ from: '2026-03-08T02:30', to: '2026-03-08T03:30' }, 'America/New_York'));
  const fold = dateTimeIntervalRange({ from: '2026-11-01T01:30', to: '2026-11-01T01:30' }, 'America/New_York');
  assert.equal(iso(fold.window.startInclusive), '2026-11-01T05:30:00.000Z');
  assert.equal(iso(fold.window.endExclusive), '2026-11-01T06:31:00.000Z');
  const spring = dateTimeIntervalRange({ from: '2026-03-08T00:00', to: '2026-03-08T23:59' }, 'America/New_York');
  assert.equal(spring.window.endExclusive - spring.window.startInclusive, 23 * 3_600_000);
});

test('canonical interval URLs round-trip through Matches without ambiguous legacy date/time keys', () => {
  const query = parse({ start: sample.from, end: sample.to, tz: zone, page: '2', country: 'Uganda' });
  const href = new URL(feedQueryHref(query, today), 'https://goalhint.com');
  assert.equal(href.pathname, '/en/matches');
  assert.deepEqual(parse(href.searchParams), query);
  assert.deepEqual(parse(serializeFeedQuery(query, today)), query);
  assert.equal(feedDiscovery(query, today).eligible, false);
  assert.notEqual(feedQueryKey(query, today), feedQueryKey(parse({ start: sample.from, end: '2026-11-06T16:59', tz: zone, country: 'Uganda' }), today));
  for (const extra of [{ date: today }, { when: 'today' }, { from: today, to: today }, { timeFrom: '09:00', timeTo: '17:00' }]) {
    assert.throws(() => parse({ start: sample.from, end: sample.to, tz: zone, ...extra }));
  }
  assert.throws(() => parse({ start: sample.from, tz: zone }));
});

test('SQL uses exact interval bounds rather than repeating a daily clock window', () => {
  const query = parse({ start: sample.from, end: sample.to, tz: zone });
  const range = resolveFeedDates(query, today), sql = feedSql(query, range, [39]);
  assert.equal(query.time, undefined);
  for (const boundary of [range.window.startInclusive, range.window.endExclusive]) {
    assert.ok(sql.scope.values.some(value => value instanceof Date && value.getTime() === boundary));
  }
  assert.equal((sql.scope.sql.match(/f\.kickoff>=/gu) ?? []).length, 1);
});

test('applied instants prefill in the device zone and an unchanged draft preserves the exact original query', () => {
  const query = parse({ start: sample.from, end: sample.to, tz: zone, country: 'Uganda', league: 'league-1' });
  const draft = feedFilterDraft(query, today, 'America/New_York');
  assert.deepEqual(draft.dateTimes, { from: '2026-11-04T01:00', to: '2026-11-06T09:00' });
  assert.deepEqual(compileFeedFilterDraft(draft, today), query);
  assert.equal(localDateTimeValue(Date.parse('2026-11-04T06:00:00Z'), 'Asia/Kathmandu'), '2026-11-04T11:45');
});

test('editing a bound creates the requested continuous device-zone interval and keeps other criteria', () => {
  const query = applyFeedPageDefaults(parse({ q: 'Club', country: 'Uganda', page: '4' }), {}, today);
  const draft = { ...feedFilterDraft(query, today, zone), dateTimes: sample };
  const selected = compileFeedFilterDraft(draft, today);
  assert.deepEqual(selected.interval, sample); assert.equal(selected.zone, zone); assert.equal(selected.page, 1);
  assert.equal(selected.summary, undefined); assert.equal(selected.time, undefined);
  assert.equal(selected.search, query.search); assert.deepEqual(selected.countries, query.countries);
  assert.equal(compileFeedFilterDraft({ ...draft, dateTimes: { ...sample, to: '' } }, today), null);
  assert.equal(compileFeedFilterDraft({ ...draft, probability: { min: '90', max: '20' } }, today), null);
});

test('legacy daily-time links remain readable; editing their bounds opts into a continuous range', () => {
  const query = parse({ from: '2026-11-04', to: '2026-11-06', timeFrom: '09:00', timeTo: '17:00', tz: zone });
  const draft = feedFilterDraft(query, today, zone);
  assert.deepEqual(draft.dateTimes, sample);
  assert.deepEqual(compileFeedFilterDraft(draft, today), query);
  const changed = compileFeedFilterDraft({ ...draft, dateTimes: { ...sample, to: '2026-11-06T18:00' } }, today);
  assert.equal(changed.time, undefined); assert.equal(changed.interval.to, '2026-11-06T18:00');
});

test('advanced filters keep the legacy strict filter until a probability edit or a historical period', () => {
  const query = applyFeedPageDefaults(parse({ status: 'live', prob: 'above-75' }), { prob: 'above-75' }, today);
  const draft = feedFilterDraft(query, today, zone);
  assert.deepEqual(compileFeedFilterDraft(draft, today).probability, { min: 75, max: 100, minExclusive: true });
  assert.deepEqual(compileFeedFilterDraft({ ...draft, probabilityEdited: true }, today).probability, { min: 75, max: 100 });
  const archived = compileFeedFilterDraft({ ...draft, dateTimes: { from: '2026-10-27T00:00', to: '2026-10-27T23:59' } }, today);
  assert.equal(archived.status, 'all');
  assert.deepEqual(archived.probability, { min: 0, max: 100 });
});

test('Live, Reset and date navigation clear interval bounds while the summary retains them', () => {
  const query = parse({ start: sample.from, end: sample.to, tz: zone });
  assert.equal(selectFeedStatus(query, 'live', today).interval, undefined);
  assert.equal(resetFeedFilters(query).interval, undefined); assert.equal(resetFeedFilters(query).pageSize, 50);
  const previous = new URL(feedDateNavigation(query, today).previous.href, 'https://goalhint.com');
  assert.equal(previous.searchParams.has('start'), false);
  assert.deepEqual(performanceFeedQuery(query).interval, query.interval);
  assert.equal(applyFeedPageDefaults(parse({ pageSize: '100' }), { pageSize: '100' }, today).pageSize, 50);
  assert.equal(parse({ pageSize: '100' }).pageSize, 100, 'bounded API readers retain their separate limit');
});
