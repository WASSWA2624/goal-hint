import assert from 'node:assert/strict';
import test from 'node:test';
import { bestSlipFixtureWindow } from '../src/domain/best-slip-publication-hour.ts';
import { bestSlipCombinationIdentity } from '../src/domain/best-slips.ts';
import { buildStagedBestSlips } from '../src/domain/staged-best-slips.ts';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const date = '2026-12-05', minute = 60_000;
const { startInclusive: firstKickoffAt, endExclusive: endKickoffExclusive } = bestSlipFixtureWindow(date);
const window = { date, firstKickoffAt, endKickoffExclusive };
const asOf = firstKickoffAt - 30 * minute;
const priced = (id, minutes, options = {}) => pricedEditorialSelection(id, {
  kickoffAt: firstKickoffAt + minutes * minute, at: asOf, odds: '2.00', ...options,
});
const plan = (selections, options = {}) => buildStagedBestSlips({ window, asOf, selections, ...options });
const ids = (slip) => slip.selections.map(({ fixtureId }) => fixtureId);

test('the daily sweep covers 48 half-hour windows, respects the band cap and excludes the next day', () => {
  const slate = Array.from({ length: 48 }, (_, index) => priced(index + 1, index * 30, { odds: '6.00', probability: 0.9 }));
  const options = { oddsBands: ['5-10'] };
  const outer = [priced(100, -1, { odds: '6.00', probability: 0.99 }), priced(101, 24 * 60, { odds: '6.00', probability: 0.99 })];
  const result = plan([...slate, ...outer], options);
  assert.equal(result.timedOut, false);
  assert.equal(result.searchLimited, false);
  assert.equal(result.windows.length, 48);
  assert.equal(result.batches.length, 1);
  assert.deepEqual(result.batches[0].slips.map(ids), slate.map(selection => [selection.fixtureId]));
  assert.ok(result.windows.every(({ eligibleFixtures, slips }) => eligibleFixtures === 1 && slips === 1));
  assert.deepEqual(plan([...outer, ...slate.toReversed()], options), result);
});

test('a very low-price slate reaches the upper bands even beyond the weighted enumeration budget', () => {
  const slate = Array.from({ length: 400 }, (_, i) => priced(i + 1, i % 48 * 30, { odds: '1.01', probability: 0.88 }));
  const result = plan(slate);
  assert.deepEqual(result.batches.map(({ slips }) => slips[0].selections.length), [70, 162, 232, 302, 394]);
  assert.ok(result.bandSearchResults.every(({ reason }) => reason === 'selected'));
  assert.equal(result.searchLimited, true);
});

test('one failed band retains a diagnostic and leaves every other band eligible', () => {
  const picks = ['3.00', '5.00', '10.00', '20.00', '50.00'].map((odds, i) => priced(i + 1, 0, { odds }));
  const jointModel = { calibrationReference: 'test', correlationReference: 'test', validFrom: asOf, validUntil: firstKickoffAt,
    estimate: selections => {
      if (selections.length === 1 && selections[0].odds === '10.00') throw new Error('synthetic model failure');
      return null;
    } };
  const result = plan(picks, { jointModel });
  assert.deepEqual(result.bandSearchResults.map(({ reason }) => reason),
    ['selected', 'selected', 'search-failed', 'selected', 'selected']);
  assert.deepEqual(result.batches.map(({ oddsBand }) => oddsBand), ['1.5-5', '5-10', '20-50', '50-100']);
  assert.equal(plan([picks[0]]).bandSearchResults.at(-1).reason, 'unreachable-band');
});

test('each new automatic slip globally ranks every still-unused pick', () => {
  const first = [priced(1, 0, { odds: '6.00', probability: 0.98 }), priced(2, 1, { odds: '7.00', probability: 0.96 })];
  const later = priced(3, 60, { odds: '6.00', probability: 0.99 });
  const result = plan([later, ...first], { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [[later.fixtureId], [first[0].fixtureId], [first[1].fixtureId]]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ slips }) => slips), [2, 0, 1]);
});

test('automatic ranking favors fewer selections at equal probability before price', () => {
  const first = (picks) => ids(plan(picks, { oddsBands: ['5-10'] }).batches[0].slips[0]);
  const highProbability = priced(1, 0, { odds: '6.00', probability: 0.95 });
  const higherOddsLowProbability = [
    priced(2, 1, { odds: '2.80', probability: 0.8 }), priced(3, 2, { odds: '2.50', probability: 0.8 }),
  ];
  assert.deepEqual(first([highProbability, ...higherOddsLowProbability]), [highProbability.fixtureId]);

  const lowerPriceSingle = priced(4, 0, { odds: '6.00', probability: 0.8 });
  const higherPricePair = [
    priced(5, 1, { odds: '2.50', probability: 0.9 }), priced(6, 2, { odds: '2.50', probability: 0.9 }),
  ];
  assert.deepEqual(first([lowerPriceSingle, ...higherPricePair]), [lowerPriceSingle.fixtureId]);

  const equalPriceSingle = priced(7, 0, { odds: '6.25', probability: 0.8 });
  const equalPricePair = [
    priced(8, 1, { odds: '2.50', probability: 0.9 }), priced(9, 2, { odds: '2.50', probability: 0.9 }),
  ];
  assert.deepEqual(first([equalPriceSingle, ...equalPricePair]), [equalPriceSingle.fixtureId]);

  const closePair = [
    priced(10, 0, { odds: '2.50', probability: 0.9 }), priced(11, 5, { odds: '2.50', probability: 0.9 }),
  ];
  const widePair = [
    priced(12, 10, { odds: '2.50', probability: 0.9 }), priced(13, 29, { odds: '2.50', probability: 0.9 }),
  ];
  assert.deepEqual(first([...closePair, ...widePair]), closePair.map(({ fixtureId }) => fixtureId));
});

test('the legacy planner ranks the strongest local slip in each populated window of a busy slate', () => {
  const offers = Array.from({ length: 24 }, (_, index) => Array.from({ length: 22 }, (_, position) => priced(
    index * 22 + position + 1, index * 60 + position, position === 0 ? { odds: '6.40', probability: 0.92 }
      : { odds: '1.01', probability: 0.62 },
  )));
  const result = plan(offers.flat(), { legacyRules: true });
  assert.equal(result.searchLimited, false);
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips.map(ids)]), [
    ['5-10', offers.map(([strongest]) => [strongest.fixtureId])],
  ]);
});

test('daily generation checks every public band with stable storage IDs and exact boundaries', () => {
  const picks = ['3.00', '5.00', '10.00', '20.00', '50.00', '100.00']
    .map((odds, index) => priced(index + 1, 0, { odds, bookmakerId: index + 1 }));
  const result = plan(picks);
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips[0].totalOdds]), [
    ['1.5-5', '3.00'], ['5-10', '5.00'], ['10-20', '10.00'], ['20-50', '20.00'], ['50-100', '100.00'],
  ]);
  assert.deepEqual(plan(picks, { oddsBands: ['100-200'] }).batches, []);
  assert.deepEqual(plan(picks.slice(0, 1)).bandSearchResults.map(({ oddsBand, selected, searchLimited }) =>
    [oddsBand, selected, searchLimited]), [
    ['1.5-5', 1, false], ['5-10', 0, false], ['10-20', 0, false], ['20-50', 0, false], ['50-100', 0, false],
  ]);
});

test('the 75 percent selection threshold is inclusive and removes weaker candidates from every band', () => {
  const below = priced(1, 0, { odds: '6.00', probability: 0.74999 });
  const exact = priced(2, 1, { odds: '6.00', probability: 0.75 });
  const result = plan([below, exact], { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [[exact.fixtureId]]);
  assert.equal(result.bandSearchResults.find(({ oddsBand }) => oddsBand === '5-10').selected, 1);
});

test('each band globally ranks its own qualifying slips across kickoff windows', () => {
  const early = [priced(1, 0, { odds: '3.00', probability: 0.96 }), priced(2, 1, { odds: '3.00', probability: 0.97 })];
  const later = [priced(3, 30, { odds: '6.00', probability: 0.99 }), priced(4, 40, { odds: '1.30', probability: 0.88 })];
  const result = plan([...later, ...early], { oddsBands: ['5-10', '10-20'] });
  assert.deepEqual(result.batches.map(({ oddsBand }) => oddsBand), ['5-10', '10-20']);
  assert.deepEqual(result.batches[0].slips.map(ids), [[later[0].fixtureId], early.map(({ fixtureId }) => fixtureId)]);
  assert.deepEqual(result.batches[1].slips.map(ids), [[early[1].fixtureId, later[0].fixtureId]]);
  assert.deepEqual(result.windows.slice(0, 2).map(({ slips }) => slips), [2, 1]);
});

test('legacy borrowing minimizes next-window legs and processes that window with its remaining picks', () => {
  const early = [priced(1, 0, { probability: 0.76 }), priced(2, 1, { probability: 0.77 })];
  const later = Array.from({ length: 4 }, (_, index) => priced(index + 3, 30 + index, { probability: 0.99 - index * 0.01 }));
  const result = plan([...later, ...early], { oddsBands: ['5-10'], legacyRules: true });
  assert.deepEqual(result.batches[0].slips.map(ids), [
    [...early, later[0]].map(({ fixtureId }) => fixtureId),
    later.slice(1).map(({ fixtureId }) => fixtureId),
  ]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ eligibleFixtures, slips }) => [eligibleFixtures, slips]), [[2, 1], [4, 1], [0, 0]]);
});

test('a later-only combination must wait for its own anchor', () => {
  const cannotCombine = priced(1, 0, { odds: '4.00' });
  const later = [priced(2, 60, { odds: '3.00' }), priced(3, 89, { odds: '3.00' })];
  const result = plan([cannotCombine, ...later], { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [later.map(({ fixtureId }) => fixtureId)]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ slips }) => slips), [0, 0, 1]);
});

test('rolling generation chooses the strongest unused qualifying combinations globally', () => {
  const anchor = priced(1, 10, { odds: '3.00' });
  const weak = priced(2, 60, { odds: '3.00', probability: 0.75 });
  const strong = priced(3, 80, { odds: '3.00', probability: 0.8 });
  const strongest = priced(4, 120, { odds: '3.00', probability: 0.99 });
  const options = { oddsBands: ['5-10'] };
  const picks = [strongest, strong, anchor, weak];
  const result = plan(picks, options);
  assert.deepEqual(result.batches[0].slips.map(ids), [[strong.fixtureId, strongest.fixtureId], [anchor.fixtureId, weak.fixtureId]]);
  assert.deepEqual(result.windows.slice(0, 5).map(({ slips }) => slips), [1, 0, 1, 0, 0]);
  assert.deepEqual(plan(picks, { ...options, legacyRules: true }).batches[0].slips.map(ids), [[weak.fixtureId, strong.fixtureId]]);
});

test('verified mixed-book legs retain their own quotes and exact odds-band placement', () => {
  const first = priced(1, 0, { odds: '2.50' });
  const below = priced(2, 60, { odds: '3.9996', bookmakerId: 2 });
  const boundary = priced(2, 60, { odds: '4.00', bookmakerId: 3 });
  const invalid = priced(3, 30, { odds: '4.00', bookmakerId: 4, probability: 0.99 });
  const forged = { ...invalid, offer: { ...invalid.offer, decimal: '3.99' } };
  const result = plan([forged, boundary, below, first], { oddsBands: ['5-10', '10-20'] });
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips[0].totalOdds, slips[0].selections]), [
    ['5-10', '10.00', [first, below]], ['10-20', '10.00', [first, boundary]],
  ]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ slips }) => slips), [2, 0, 0]);
});

test('rolling combinations cannot borrow across the operational day boundary', () => {
  const picks = [priced(1, 23 * 60 + 59, { odds: '2.00' }), priced(2, 24 * 60, { odds: '3.00' })];
  const result = plan(picks, { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches, []);
  assert.equal(result.windows.at(-1).eligibleFixtures, 1);
  assert.equal(result.searchLimited, false);
});

test('bounded reachability finds a qualifying long slip and prefers closer kickoffs at a tie', () => {
  const anchors = [priced(1, 0, { odds: '6.40' }), priced(2, 1, { odds: '6.40', probability: 0.75 })];
  const later = Array.from({ length: 45 }, (_, index) => priced(index + 3, 30 + index, { odds: '1.01', bookmakerId: 2 }));
  const result = plan([...anchors, ...later], { oddsBands: ['10-20'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [[anchors[1], ...later].map(({ fixtureId }) => fixtureId)]);
});

test('a fixture can be selected independently in more than one odds band', () => {
  const strong = priced(1, 0, { odds: '3.00', probability: 0.98 });
  const second = priced(2, 1, { odds: '3.00', probability: 0.94 });
  const third = priced(3, 2, { odds: '1.50', probability: 0.91 });
  const unused = priced(4, 3, { odds: '3.00', probability: 0.91 });
  const result = plan([third, unused, second, strong], { oddsBands: ['5-10', '10-20'] });
  assert.deepEqual(result.batches.map(({ slips }) => ids(slips[0])), [
    [strong.fixtureId, second.fixtureId], [strong.fixtureId, second.fixtureId, third.fixtureId],
  ]);
});

test('a higher band can use more than eight distinct legs from one bookmaker', () => {
  const picks = Array.from({ length: 10 }, (_, index) => priced(index + 1, index, { odds: '1.50' }));
  const result = plan(picks, { oddsBands: ['50-100'] });
  assert.equal(result.searchLimited, false);
  assert.equal(result.batches[0].slips[0].totalOdds, '57.67');
  assert.deepEqual(ids(result.batches[0].slips[0]), picks.map(({ fixtureId }) => fixtureId));
});

test('a previously published fixture is excluded only from its own band', () => {
  const shared = priced(1, 0, { odds: '6.00', probability: 0.98 });
  const other = priced(2, 1, { odds: '6.00', probability: 0.94 });
  const companion = priced(3, 2, { odds: '2.50', probability: 0.91 });
  const result = plan([shared, other, companion], {
    oddsBands: ['5-10', '10-20'], priorFixtures: new Map([['5-10', new Set([shared.fixtureId])]]),
  });
  assert.deepEqual(result.batches.map(({ slips }) => ids(slips[0])), [[other.fixtureId], [shared.fixtureId, companion.fixtureId]]);
});

test('the same selection can reach adjacent bands at different exact bookmaker odds', () => {
  const below = priced(1, 0, { odds: '9.9999' });
  const boundary = priced(1, 0, { odds: '10.00', bookmakerId: 2 });
  const options = { oddsBands: ['5-10', '10-20'] };
  const offers = [below, boundary];
  const result = plan(offers, options);
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips[0].selections[0].odds]), [
    ['5-10', below.odds], ['10-20', boundary.odds],
  ]);
  const existing = new Map([['5-10', new Set([bestSlipCombinationIdentity([below])])]]);
  assert.deepEqual(plan(offers, { ...options, priorCombinations: existing }).batches.map(({ oddsBand }) => oddsBand), ['10-20']);
});

test('legacy uses Local Engine prices, a common bookmaker, unclaimed fixtures and the inclusive 30-minute lead', () => {
  const pass = priced(1, 5, { odds: '3.00' });
  const tooClose = priced(2, 4, { odds: '6.00' });
  const reserved = priced(3, 5, { odds: '6.00' });
  const fallback = { ...priced(4, 5, { odds: '6.00' }), source: 'api-football' };
  const unrelatedBook = priced(5, 5, { odds: '3.00', bookmakerId: 2 });
  const next = priced(6, 30, { odds: '3.00' });
  const exactAsOf = asOf + 5 * minute;
  const result = plan([tooClose, fallback, pass, reserved, unrelatedBook, next], {
    asOf: exactAsOf, oddsBands: ['5-10'], priorFixtures: new Map([['5-10', new Set([reserved.fixtureId])]]), legacyRules: true,
  });
  assert.deepEqual(result.batches[0].slips.map(ids), [[pass.fixtureId, next.fixtureId]]);
});

test('an exhausted batch deadline stops the staged search', () => {
  const result = plan([priced(1, 0, { odds: '3.00' })], { hasTime: () => false });
  assert.deepEqual(result.batches, []);
  assert.deepEqual(result.windows, []);
  assert.equal(result.timedOut, true);
  assert.equal(result.searchLimited, true);
  assert.ok(result.bandSearchResults.every(({ searchLimited }) => searchLimited));
});
