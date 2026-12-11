import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesMarketChooserPicks } from '../src/domain/feed-market-chooser.ts';
import { forecastMarketTables, forecastMarketTarget } from '../src/domain/forecast-market-tables.ts';
import { gateDetailResponse } from '../src/domain/paywall.ts';
import { predictionPickCatalogue } from '../src/domain/prediction-pick-catalogue.ts';
import { createMessages } from '../src/i18n/messages.ts';
import { scenarios, sentinel } from './helpers/paywall-fixtures.mjs';

const messages = createMessages('en');
const full = { tier: 'full', signedIn: true }, free = { tier: 'free', signedIn: false };
const scheduled = scenarios.scheduled.detail;
const resultKey = 'goal:full-time:result';
const over15Key = 'goal:full-time:totals:total:1.5:binary';
const resultAndTotal = 'goal:full-time:combination:result:total:2.5';
const estimate = (marketKey, pickKey, probability, confidence = null) => ({ marketKey, pickKey, status: 'estimated', probability, confidence,
  official: false, settlement: 'pending' });
const render = (data, access = full) => forecastMarketTables(gateDetailResponse(data, access), messages);
const choice = (tables, id) => tables.flatMap(({ lines }) => lines).flatMap(({ outcomes }) => outcomes).find(row => row.id === id);

test('keeps only the eight chooser families and full-time registered outcomes', () => {
  const exactPicks = predictionPickCatalogue.map(({ marketKey, pickKey }) => estimate(marketKey, pickKey, 0.1, 0));
  const tables = render({ ...scheduled, exactPicks });
  assert.deepEqual(tables.map(table => table.label), ['Match result', 'Double chance', 'Match goals', 'Both teams to score',
    'Home team goals', 'Away team goals', 'Double chance and total goals 2.5', 'Match result and total goals 2.5']);
  assert.deepEqual(new Set(tables.flatMap(table => table.lines.flatMap(line => line.outcomes.map(row => row.id)))), new Set(matchesMarketChooserPicks));
  assert.deepEqual(choice(tables, 'match-result:home-win'), { id: 'match-result:home-win', name: 'Home Win', probability: 0.1,
    confidence: 0, odds: '7.73', oddsKind: 'pre-match' });
  const matchGoals = tables.find(({ id }) => id === 'total-goals');
  assert.deepEqual(matchGoals.lines.find(({ id }) => id === over15Key).outcomes.map(row => row.name), ['Under 1.5', 'Over 1.5']);
  assert.equal(tables.find(({ id }) => id === resultAndTotal).lines[0].total, null, 'the combination header already includes the line');
  assert.equal(forecastMarketTarget(tables, 'match-result', ''), 'match-result');
  assert.equal(forecastMarketTarget(tables, null, matchGoals.lines.find(({ id }) => id === over15Key).sourceLabel), 'total-goals');
  assert.equal(forecastMarketTarget(tables, null, 'Correct score'), null);
});

test('retains historic model probabilities and withholds an explicit unavailable outcome', () => {
  assert.equal(choice(render(scheduled), 'match-result:home-win').probability, sentinel.probability);
  const exactPicks = [{ ...estimate(resultKey, 'home', null), status: 'unavailable', unavailableReason: 'insufficient-data' }];
  const modelTotal = { key: over15Key, source: 'local-poisson', selection: 'over', result: { status: 'pending' },
    selections: [{ key: 'over', probability: 0.7 }, { key: 'under', probability: 0.3 }] };
  const data = { ...scheduled, exactPicks, extendedMarkets: { markets: [modelTotal, { ...modelTotal, key: 'goal:full-time:totals:away:1.5:binary', source: 'market-implied' }] } };
  const tables = render(data);
  assert.equal(choice(tables, 'match-result:home-win'), undefined);
  assert.equal(choice(tables, 'match-result:draw').probability, 0.2);
  assert.equal(choice(tables, 'total-goals:over-1.5').probability, 0.7);
  assert.equal(choice(tables, 'total-goals:over-1.5').confidence, null);
  assert.equal(tables.find(({ id }) => id === 'away-team-goals').lines.length, 0);
  assert.deepEqual(render(data, free), [], 'free users cannot read an unfinished market');
  assert.equal(choice(render(scenarios['finished-regulation'].detail, free), 'match-result:home-win').probability, sentinel.probability);
});

test('a partially returned exact line never fills missing choices from another model', () => {
  const tables = render({ ...scheduled, exactPicks: [estimate(resultKey, 'home', 0.9, 47)] });
  const result = tables.find(({ id }) => id === 'match-result');
  assert.deepEqual(result.lines[0].outcomes.map(({ id, probability }) => [id, probability]), [['match-result:home-win', 0.9]]);
});

test('uses authorized prices for the exact outcome and leaves archived prices isolated', () => {
  const exactPicks = [estimate(resultKey, 'home', 0.41, 47), estimate(resultKey, 'draw', 0.18, 54)];
  const inPlayOdds = { prices: { state: 'available', markets: [{ family: 'match-result', selections: [{ selection: 'home-win', price: '2.1' }] }] } };
  const active = { ...scenarios.live.detail, exactPicks, inPlayOdds };
  assert.deepEqual(choice(render(active), 'match-result:home-win'), { id: 'match-result:home-win', name: 'Home Win', probability: 0.41,
    confidence: 47, odds: '2.10', oddsKind: 'in-play' });
  assert.equal(choice(render(active), 'match-result:draw').odds, null);
  const historical = { ...scenarios.live.prior, exactPicks, inPlayOdds };
  const archived = choice(render(historical), 'match-result:home-win');
  assert.equal(archived.odds, null);
  const archivedPick = { key: 'match-result', selection: 'home-win', odds: '3.265', featuredQuote: {} };
  const sealed = { ...historical, snapshot: { ...historical.snapshot, applicability: 'void' }, selectedFeaturedPrediction: { pick: archivedPick } };
  const original = choice(render(sealed), 'match-result:home-win');
  assert.equal(original.odds, '3.265');
  assert.equal(original.oddsKind, 'pre-match');
});

test('projects a replay without substituting current probabilities or odds', () => {
  const replay = { key: 'match-result', selection: 'home-win', probability: 0.3, confidence: 53, settlementStatus: 'correct', odds: '3.4', historicalOdds: {} };
  const completed = scenarios['finished-regulation'].detail;
  const data = { ...completed, exactPicks: [estimate(resultKey, 'home', 0.8)], retrospectiveMarkets: [replay] };
  const played = render({ ...data, snapshot: null }, free);
  assert.deepEqual(choice(played, 'match-result:home-win'), { id: 'match-result:home-win', name: 'Home Win', probability: 0.3,
    confidence: 53, odds: '3.40', oddsKind: 'historical-pre-match' });
  assert.equal(choice(played, 'match-result:draw'), undefined);
  assert.equal(choice(render(data, free), 'match-result:home-win').probability, 0.8, 'an available publication keeps its own exact outcome');
});
