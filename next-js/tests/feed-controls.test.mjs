import assert from 'node:assert/strict';
import test from 'node:test';
import { applyFeedDraft, parseProbabilityInputs, resetFeedFilterSection, resetFeedFilters } from '../src/domain/feed-controls.ts';
import { compileFeedFilterDraft, feedFilterDraft } from '../src/domain/feed-filter-draft.ts';
import { anyProbability, defaultMarkets, feedQueryHref, panelFilterCount, parseFeedQuery } from '../src/domain/feed-query.ts';
import { makeStore } from '../src/state/store.ts';
import { draftChanged } from '../src/state/feed.ts';
import { parseReportingDate } from '../src/domain/calendar.ts';

const today = parseReportingDate('2026-10-09');
test('typing preserves spaces in Redux; Apply normalizes once and resets page', () => {
  const query = parseFeedQuery({ when: 'next-7-days', page: '4' }, { today });
  const store = makeStore({ query, today, data: null });
  for (const search of [' Manchester ', ' Manchester  United ']) {
    store.dispatch(draftChanged({ ...query, search }));
    assert.equal(store.getState().feed.draft.search, search);
    assert.deepEqual(store.getState().feed.query, query);
  }
  const applied = applyFeedDraft(store.getState().feed.draft, today);
  assert.equal(applied.search, 'Manchester United'); assert.equal(applied.page, 1);
  assert.deepEqual(applied.dates, query.dates);
  assert.throws(() => applyFeedDraft({ ...query, search: '\u0000' }, today));
  assert.throws(() => applyFeedDraft({ ...query, search: 'a'.repeat(121) }, today));
});
test('native GET controls and canonical URLs produce the same applied query', () => {
  const query = parseFeedQuery(new URLSearchParams('when=next-7-days&q=++bEyOnD+++Alias+&league=&status=all&market=total-goals&sort=probability&pageSize=40'), { today });
  assert.deepEqual(query.leagues, []); assert.equal(query.search, 'bEyOnD Alias');
  assert.deepEqual(query.markets, ['total-goals']);
  assert.deepEqual(query.sort, { by: 'probability', direction: 'desc' });
  assert.deepEqual(parseFeedQuery(new URL(feedQueryHref(query, today), 'http://localhost').searchParams, { today }), query);
  assert.throws(() => applyFeedDraft({ ...query, markets: [] }, today));
  assert.throws(() => applyFeedDraft({ ...query, probability: { min: 80, max: 20 } }, today));
});
test('Clear filters restores the Kampala match window, status and fifty per page', () => {
  for (const dates of [{ date: today }, { from: today, to: '2026-10-15' }, { when: 'today' }, { when: 'tomorrow' }, { when: 'next-30-days' }]) {
    const query = parseFeedQuery({ ...dates, q: 'team', league: 'league-a,league-b', country: 'Spain', status: 'live', market: 'total-goals,both-teams-to-score',
      prob: '60-100', timeFrom: '12:00', timeTo: '18:00', tz: 'Africa/Kampala', picks: 'only', sort: 'probability', dir: 'asc', page: '3', pageSize: '40' }, { today });
    const reset = resetFeedFilters(query);
    assert.deepEqual(reset.dates, { kind: 'today' }); assert.equal(reset.pageSize, 50); assert.equal(reset.page, 1);
    assert.equal(reset.time, undefined); assert.equal(reset.zone, undefined); assert.equal(reset.matchWindow, true);
    assert.equal(reset.search, ''); assert.deepEqual(reset.leagues, []); assert.deepEqual(reset.countries, []);
    assert.equal(reset.status, 'all', 'Live and Completed are filters on the unified Matches page');
    assert.deepEqual(reset.markets, defaultMarkets); assert.deepEqual(reset.probability, anyProbability); assert.equal(reset.picks, 'best');
    assert.deepEqual(reset.sort, { by: 'kickoff', direction: 'asc' });
    assert.equal(reset.odds, null);
    assert.equal(panelFilterCount(reset), 0);
    assert.deepEqual(applyFeedDraft(reset, today), reset);
  }
});

test('Apply drops full-day time bounds while retaining the browsing zone and explicit dates', () => {
  const query = parseFeedQuery({ date: '2026-10-07', tz: 'America/New_York', page: '3' }, { today });
  const applied = applyFeedDraft({ ...query, time: { from: '00:00', to: '23:59', zone: query.zone } }, today);
  assert.equal(applied.time, undefined); assert.equal(applied.zone, query.zone);
  assert.deepEqual(applied.dates, query.dates); assert.equal(applied.page, 1);
  assert.equal(panelFilterCount(applied), 0);
  assert.equal(feedQueryHref(applied, today), '/en/predictions/2026-10-07?tz=America%2FNew_York&picks=all&sort=kickoff');
});

test('each dialog reset changes only its own filters and preserves the original draft', () => {
  const applied = parseFeedQuery({ from: '2026-10-02', to: '2026-10-08', q: 'team', league: 'league-a', country: 'Spain',
    status: 'finished', market: 'total-goals', prob: '65-90', odds: '1.50-3.00', timeFrom: '08:00', timeTo: '18:00',
    tz: 'America/New_York', picks: 'only', sort: 'probability', dir: 'asc', page: '4', pageSize: '40' }, { today, providerOdds: true });
  const draft = Object.freeze({ ...applied, search: '  Raw team  ' }), original = structuredClone(draft);
  const groupFields = { dates: ['dates', 'time', 'zone'], leagues: ['leagues'], countries: ['countries'], markets: ['markets'], limits: ['probability', 'odds'] };
  for (const [section, fields] of Object.entries(groupFields)) {
    const reset = resetFeedFilterSection(draft, section);
    assert.notEqual(reset, draft); assert.equal(reset.page, 1);
    for (const field of Object.keys(draft)) {
      if (field !== 'page' && !fields.includes(field)) assert.equal(reset[field], draft[field], `${section} must preserve ${field}`);
    }
    if (section === 'dates') {
      assert.deepEqual(reset.dates, { kind: 'today' }); assert.equal(reset.time, undefined);
      assert.equal(reset.zone, undefined); assert.equal(reset.matchWindow, true);
    } else if (section === 'leagues') {
      assert.deepEqual(reset.leagues, []);
    } else if (section === 'countries') {
      assert.deepEqual(reset.countries, []);
    } else if (section === 'markets') {
      assert.deepEqual(reset.markets, defaultMarkets); assert.notEqual(reset.markets, defaultMarkets);
    } else {
      assert.deepEqual(reset.probability, { min: 0, max: 100 }); assert.equal(reset.odds, null);
    }
    assert.deepEqual(draft, original); assert.deepEqual(applied.search, 'team');
    assert.deepEqual(resetFeedFilterSection(reset, section), reset, `${section} reset is idempotent`);
  }
});

test('local dialog resets remain draft edits without replacing the applied query', () => {
  const query = parseFeedQuery({ when: 'last-7-days', q: 'team', league: 'league-a', country: 'Spain', market: 'total-goals',
    prob: '65-90', timeFrom: '08:00', timeTo: '18:00', tz: 'Africa/Kampala', picks: 'only', sort: 'probability' }, { today });
  const store = makeStore({ query, today, data: null }), applied = store.getState().feed.query;
  for (const section of ['dates', 'leagues', 'countries', 'markets', 'limits']) {
    store.dispatch(draftChanged(resetFeedFilterSection(store.getState().feed.draft, section)));
    assert.equal(store.getState().feed.query, applied);
    assert.deepEqual(store.getState().feed.query, query);
  }
  assert.equal(store.getState().feed.draft.search, 'team');
  assert.equal(store.getState().feed.draft.picks, 'only');
  assert.deepEqual(store.getState().feed.draft.sort, query.sort);
});

test('discarding a local reset restores its draft without changing the applied query', () => {
  const query = parseFeedQuery({ when: 'last-7-days', league: 'league-a', country: 'Spain', market: 'total-goals',
    prob: '65-90', timeFrom: '08:00', timeTo: '18:00', tz: 'Africa/Kampala', page: '3' }, { today });
  const store = makeStore({ query, today, data: null });
  store.dispatch(draftChanged({ ...query, search: '  Unsaved team  ', picks: 'only' }));
  const applied = store.getState().feed.query;
  for (const section of ['dates', 'leagues', 'countries', 'markets', 'limits']) {
    const snapshot = store.getState().feed.draft;
    store.dispatch(draftChanged(resetFeedFilterSection(snapshot, section)));
    assert.equal(store.getState().feed.query, applied, `${section} reset must stay in the draft`);
    store.dispatch(draftChanged(snapshot));
    assert.deepEqual(store.getState().feed.draft, snapshot, `${section} reset can be discarded`);
    assert.equal(store.getState().feed.draft.search, '  Unsaved team  ');
    assert.equal(store.getState().feed.draft.picks, 'only');
    assert.equal(store.getState().feed.query, applied, `${section} discard must preserve the applied query`);
  }
});

test('Any probability inputs accept open bounds while incomplete or invalid numeric drafts cannot apply', () => {
  for (const [values, expected] of [
    [{ min: '', max: '' }, { min: 0, max: 100 }],
    [{ min: '58.2', max: '' }, { min: 58.2, max: 100 }],
    [{ min: '', max: '58.2' }, { min: 0, max: 58.2 }],
    [{ min: '58.2', max: '58.2' }, { min: 58.2, max: 58.2 }],
  ]) assert.deepEqual(parseProbabilityInputs(values), expected);
  for (const values of [{ min: '1.', max: '' }, { min: '.', max: '' }, { min: '', max: '100.1' },
    { min: '80', max: '20' }, { min: 'NaN', max: '' }]) assert.equal(parseProbabilityInputs(values), null);
});
test('Reset clears odds bounds (052); Apply never carries them while provider odds are off', () => {
  const query = parseFeedQuery({ odds: '1.50-3.00', prob: '60-100' }, { today, providerOdds: true });
  assert.deepEqual(query.odds, { min: 150, max: 300 });
  const reset = resetFeedFilters(query);
  assert.equal(reset.odds, null); assert.equal(feedQueryHref(reset, today), '/en/matches?when=today&matchWindow=1&priced=1&picks=best&dir=asc&sort=kickoff');
  // The odds controls stay disabled while publicPolicy.features.providerOdds is false; a forged draft fails closed.
  assert.throws(() => applyFeedDraft(query, today));
  assert.equal(applyFeedDraft(reset, today).odds, null);
});

test('server-enabled odds bounds survive the browser filter and state handoff', () => {
  const query = parseFeedQuery({ odds: '1.50-3.00', tz: 'Africa/Kampala' }, { today, providerOdds: true });
  const draft = feedFilterDraft(query, today, 'Africa/Kampala');
  const next = compileFeedFilterDraft(draft, today, true);
  assert.deepEqual(next.odds, { min: 150, max: 300 });
  assert.deepEqual(makeStore({ query: next, today, data: null }).getState().feed.query.odds, next.odds);
  assert.equal(compileFeedFilterDraft(draft, today, false).odds, null);
});
