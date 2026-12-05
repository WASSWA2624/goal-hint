import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportingDate } from '../src/domain/calendar.ts';
import { parseFeedQuery } from '../src/domain/feed-query.ts';
import { officialFeedPickFilter, officialFixtureFeedQuery } from '../src/domain/official-feed-filters.ts';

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
