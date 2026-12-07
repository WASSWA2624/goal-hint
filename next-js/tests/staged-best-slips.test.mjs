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

test('the daily sweep covers all 48 half-hour windows, keeps a single slip per band and excludes the next day', () => {
  const slate = Array.from({ length: 48 }, (_, index) => [
    priced(index * 2 + 1, index * 30, { odds: '6.00', probability: 0.9 }),
    priced(index * 2 + 2, index * 30 + 29, { odds: '7.50', probability: 0.8 }),
  ]);
  const options = { oddsBands: ['5-10'] };
  const outer = [priced(100, -1, { odds: '6.00', probability: 0.99 }), priced(101, 24 * 60, { odds: '6.00', probability: 0.99 })];
  const result = plan([...slate.flat(), ...outer], options);
  assert.equal(result.timedOut, false);
  assert.equal(result.searchLimited, false);
  assert.equal(result.windows.length, 48);
  assert.equal(result.batches.length, 1);
  assert.deepEqual(result.batches[0].slips.map(ids), slate.map(([selection]) => [selection.fixtureId]));
  assert.ok(result.windows.every(({ eligibleFixtures, slips }) => eligibleFixtures === 2 && slips === 1));
  assert.deepEqual(plan([...outer, ...slate.flat().reverse()], options), result);
});

test('a busy full-day slate still checks every band and ranks the strongest slip in each populated window', () => {
  const offers = Array.from({ length: 24 }, (_, index) => Array.from({ length: 22 }, (_, position) => priced(
    index * 22 + position + 1, index * 60 + position, position === 0 ? { odds: '6.40', probability: 0.92 }
      : { odds: '1.01', probability: 0.62 },
  )));
  const result = plan(offers.flat());
  assert.equal(result.searchLimited, false);
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips.map(ids)]), [
    ['5-10', offers.map(([strongest]) => [strongest.fixtureId])],
  ]);
});

test('daily generation checks all four supported ranges and ignores explicitly requested retired bands', () => {
  const picks = ['4.9999', '5.00', '10.00', '20.00', '50.00', '100.00']
    .map((odds, index) => priced(index + 1, 0, { odds, bookmakerId: index + 1 }));
  const result = plan(picks);
  assert.deepEqual(result.batches.map(({ oddsBand, slips }) => [oddsBand, slips[0].totalOdds]), [
    ['5-10', '5.00'], ['10-20', '10.00'], ['20-50', '20.00'], ['50-100', '50.00'],
  ]);
  assert.deepEqual(plan(picks, { oddsBands: ['1.5-5', '100-200'] }).batches, []);
  assert.deepEqual(plan(picks.slice(0, 1)).bandSearchResults.map(({ oddsBand, selected, searchLimited }) =>
    [oddsBand, selected, searchLimited]), [
    ['5-10', 0, false], ['10-20', 0, false], ['20-50', 0, false], ['50-100', 0, false],
  ]);
});

test('each band searches its own current window before borrowing from the immediately following window', () => {
  const early = [priced(1, 0, { odds: '3.00', probability: 0.96 }), priced(2, 1, { odds: '3.00', probability: 0.97 })];
  const later = [priced(3, 30, { odds: '6.00', probability: 0.99 }), priced(4, 40, { odds: '1.30', probability: 0.88 })];
  const result = plan([...later, ...early], { oddsBands: ['5-10', '10-20'] });
  assert.deepEqual(result.batches.map(({ oddsBand }) => oddsBand), ['5-10', '10-20']);
  assert.deepEqual(result.batches[0].slips.map(ids), [early.map(({ fixtureId }) => fixtureId), [later[0].fixtureId]]);
  assert.deepEqual(result.batches[1].slips.map(ids), [[early[1].fixtureId, later[0].fixtureId]]);
  assert.deepEqual(result.windows.slice(0, 2).map(({ slips }) => slips), [2, 1]);
});

test('an anchored slip borrows the minimum from the next window, which is then processed with its remaining picks', () => {
  const early = [priced(1, 0, { probability: 0.63 }), priced(2, 1, { probability: 0.64 })];
  const later = Array.from({ length: 4 }, (_, index) => priced(index + 3, 30 + index, { probability: 0.99 - index * 0.01 }));
  const result = plan([...later, ...early], { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [
    [...early, later[0]].map(({ fixtureId }) => fixtureId),
    later.slice(1).map(({ fixtureId }) => fixtureId),
  ]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ eligibleFixtures, slips }) => [eligibleFixtures, slips]), [[2, 1], [3, 1], [0, 0]]);
});

test('a later-only combination must wait for its own window and an empty next window prevents borrowing farther', () => {
  const tooEarly = priced(1, 0);
  const later = [priced(2, 60, { odds: '3.00' }), priced(3, 89, { odds: '3.00' })];
  const result = plan([tooEarly, ...later], { oddsBands: ['5-10'] });
  assert.deepEqual(result.batches[0].slips.map(ids), [later.map(({ fixtureId }) => fixtureId)]);
  assert.deepEqual(result.windows.slice(0, 3).map(({ slips }) => slips), [0, 0, 1]);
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

test('uses Local Engine prices, a common bookmaker, unclaimed fixtures and the inclusive 30-minute lead', () => {
  const pass = priced(1, 5, { odds: '3.00' });
  const tooClose = priced(2, 4, { odds: '6.00' });
  const reserved = priced(3, 5, { odds: '6.00' });
  const fallback = { ...priced(4, 5, { odds: '6.00' }), source: 'api-football' };
  const unrelatedBook = priced(5, 5, { odds: '3.00', bookmakerId: 2 });
  const next = priced(6, 30, { odds: '3.00' });
  const exactAsOf = asOf + 5 * minute;
  const result = plan([tooClose, fallback, pass, reserved, unrelatedBook, next], {
    asOf: exactAsOf, oddsBands: ['5-10'], priorFixtures: new Map([['5-10', new Set([reserved.fixtureId])]]),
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
