import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportingDate } from '../src/domain/calendar.ts';
import { parseFeedQuery, resolveFeedDates } from '../src/domain/feed-query.ts';
import { officialFeedPickFilter, officialFixtureFeedQuery } from '../src/domain/official-feed-filters.ts';
import { feedSql } from '../src/server/matches/feed-read.ts';

const today = parseReportingDate('2026-12-05');
const query = (...parameters) => parseFeedQuery(new URLSearchParams(parameters), { today, providerOdds: true });
const accepts = (filters, choice) => officialFeedPickFilter(query(...filters))(choice);
const pick = { key: 'goal:full-time:totals:total:1.5:binary', selection: 'over',
  probability: 0.5, confidence: 77, odds: '1.1041', source: 'local-engine', featuredQuote: { decimal: '1.1041' } };

test('official scope applies exact market and group filters to the same saved outcome', () => {
  assert.ok(accepts([], pick));
  assert.ok(accepts([['market', 'total-goals']], pick));
  assert.ok(accepts([['marketPick', 'total-goals:over-1.5']], pick));
  assert.ok(accepts([['marketAll', 'total-goals']], pick));
  assert.ok(accepts([['marketAuto', 'all']], pick));
  assert.ok(!accepts([['marketAuto', 'all'], ['marketOff', 'total-goals']], pick));
  assert.ok(!accepts([['marketPick', 'total-goals:under-1.5']], pick));
  assert.ok(!accepts([['marketPick', 'both-teams-to-score:no']], pick));
  assert.ok(!accepts([['marketAuto', 'away-team-goals']], pick));
  for (const candidate of [{ ...pick, source: 'api-football' }, { ...pick, pricedFallback: true },
    { ...pick, featuredQuote: undefined }, { ...pick, odds: '1.20' }]) assert.ok(!accepts([], candidate));
});

test('official probability, confidence and price bounds use the original unrounded evidence', () => {
  assert.ok(accepts([['prob', '50-50'], ['odds', '1.10-1.11'], ['confidence', '77']], pick));
  assert.ok(!accepts([['odds', '1.10-1.10']], pick));
  assert.ok(!accepts([['confidence', '78']], pick));
  assert.ok(!accepts([['prob', '50-50']], { ...pick, probability: 0.49999999 }));
  assert.ok(accepts([['odds', '1.01-1.01']], { ...pick, odds: '1.01', featuredQuote: { decimal: '1.01' } }));

  const request = query(['marketPick', 'total-goals:over-1.5'], ['odds', '1.10-1.11'], ['confidence', '77'], ['prob', '50-50'],
    ['date', '2026-12-01'], ['matchWindow', '1'], ['country', 'Uganda'], ['sort', 'probability'], ['picks', 'best']);
  const cohort = officialFixtureFeedQuery(request);
  assert.deepEqual(cohort.dates, request.dates);
  assert.deepEqual(cohort.countries, ['Uganda']);
  assert.equal(cohort.matchWindow, true);
  assert.equal(cohort.marketPicks, undefined);
  assert.equal(cohort.odds, null);
  assert.equal(cohort.minimumConfidence, undefined);
  assert.deepEqual(cohort.probability, { min: 0, max: 100 });
  assert.equal(cohort.sort.by, 'kickoff');
});

test('supplemental Local Engine rows rank the reduced date cohort before any requested quote verification', () => {
  const fixtureIds = ['54141477-0d35-4ac1-9cd3-247a3d279858'];
  const at = Date.parse('2026-12-06T05:00:00Z');
  const selection = (...filters) => {
    const scoped = query(['date', today], ['matchWindow', '1'], ['picks', 'forecast'], ...filters);
    return feedSql(scoped, resolveFeedDates(scoped, today), [39], true, null, false, false,
      null, true, [], [], [], at, { supplementalScope: { officialIds: fixtureIds, fixtures: null } }).joins;
  };
  const unpriced = selection();
  assert.match(unpriced.sql, /WITH FeedPickScope AS \(SELECT DISTINCT STRAIGHT_JOIN[\s\S]*FootballFixture_kickoff_idx[\s\S]*CAST\(f.id AS BINARY\)\s+NOT\s+IN/u);
  assert.ok(unpriced.values.includes(JSON.stringify(fixtureIds)));
  assert.match(unpriced.sql, /FORCE INDEX \(FixturePickPrediction_revision_key\)[\s\S]*p.source='local-engine'/u);
  assert.doesNotMatch(unpriced.sql, /JOIN OddsImportBatch/u);
  assert.match(selection(['odds', '1.10-2.00']).sql, /JOIN OddsImportBatch/u);
});
