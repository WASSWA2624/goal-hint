import assert from 'node:assert/strict';
import test from 'node:test';
import { bestSlipKickoffSpanMs, goalHintBusinessDay, scheduledBestSlipDays } from '../src/domain/best-slip-publication-hour.ts';
import { automaticBestSlipPriority, buildHourlyBestSlips } from '../src/domain/best-slips.ts';
import { scheduledBestSlipBands } from '../src/domain/best-slip-odds-bands.ts';
import { getReportingDayBounds } from '../src/domain/calendar.ts';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const day = '2026-11-26';
const { startInclusive: midnight, endExclusive: nextMidnight } = getReportingDayBounds(day);
const minute = 60_000;
const selection = (index, minutes, odds, probability, extra = {}) => pricedEditorialSelection(index, {
  at: midnight, kickoffAt: midnight + minutes * minute, odds, probability, ...extra,
});
const build = (selections, capacity = 1, asOf = midnight, priorFixtures) => buildHourlyBestSlips(day, '1.5-5', capacity,
  asOf, { selections, priorFixtures }, new Set()).slips;
const fixtureIds = (slips) => slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId));
const ids = (...selections) => selections.map(({ fixtureId }) => fixtureId);
const scheduled = (band, selections, extra = {}) => buildHourlyBestSlips(day, band, 32, midnight,
  { selections, ...extra }, new Set(), undefined, { scheduled: true });

test('48 modest prices that cannot reach 5 in eight legs populate all five independent bands', () => {
  const slate = Array.from({ length: 48 }, (_, i) => selection(i + 1, 180 + 30 * i, '1.20', 0.88));
  const results = scheduledBestSlipBands.map(({ storageId }) => scheduled(storageId, slate));
  assert.deepEqual(results.map(({ slips }) => slips.length), [12, 5, 3, 2, 2]);
  assert.deepEqual(results.map(({ slips }) => slips[0].selections.length), [4, 9, 13, 17, 22]);
  for (const { slips } of results) {
    const fixtures = fixtureIds(slips).flat();
    assert.equal(new Set(fixtures).size, fixtures.length);
    assert.ok(fixtures.includes(slate[0].fixtureId));
  }
});

test('confidence, supported win rate and proximity break equal forecast ties in that order', () => {
  const anchor = selection(1, 180, '3.00', 0.99);
  const candidates = [181, 210, 270].map((at, i) => ({ ...selection(i + 2, at, '2.00', 0.9), confidence: 84 }));
  const [near, middle, far] = candidates;
  const run = (picks, historicalWinRates) => fixtureIds(scheduled('5-10', [anchor, ...picks], { historicalWinRates }).slips)[0];
  const rates = new Map([[near.fixtureId, 0.83], [middle.fixtureId, 0.95], [far.fixtureId, 0.91]]);
  assert.deepEqual(run(candidates), ids(anchor, near));
  assert.deepEqual(run(candidates, rates), ids(anchor, middle));
  assert.deepEqual(run([near, middle, { ...far, confidence: 85 }], rates), ids(anchor, far));
  assert.deepEqual(run([near, middle, { ...far, confidence: 60, probability: 0.91 }], rates), ids(anchor, far));
});

test('an alternative assignment avoids stranding fixtures without sacrificing the best quality', () => {
  const picks = ['3.00', '3.00', '2.00', '2.00'].map((odds, i) => selection(i + 1, 180, odds, 0.91));
  const result = scheduled('5-10', picks);
  // Using 3 × 3 first strands 2 × 2 below the band. Both 3 × 2 pairs have identical quality.
  assert.deepEqual(result.slips.map(slip => slip.totalOdds), ['6.00', '6.00']);
  assert.equal(new Set(fixtureIds(result.slips).flat()).size, 4);
  assert.deepEqual(scheduled('5-10', picks.toReversed()).slips, result.slips);
  const stronger = picks.map((pick, i) => i < 2 ? { ...pick, probability: 0.99 } : pick);
  assert.deepEqual(fixtureIds(scheduled('5-10', stronger).slips), [ids(picks[0], picks[1])]);
});

test('a current joint estimator can change the preferred pair and impossible estimates cannot', () => {
  const anchor = selection(1, 180, '3.00', 0.92);
  const near = selection(2, 181, '2.00', 0.90);
  const far = selection(3, 350, '2.00', 0.89);
  const jointModel = { calibrationReference: 'test', correlationReference: 'test', validFrom: midnight, validUntil: nextMidnight,
    estimate: picks => picks.some(pick => pick.fixtureId === far.fixtureId) ? 0.88 : 0.83 };
  const run = model => fixtureIds(scheduled('5-10', [anchor, near, far], { jointModel: model }).slips);
  assert.deepEqual(run(jointModel), [ids(anchor, far)]);
  assert.deepEqual(run({ ...jointModel, validUntil: midnight }), [ids(anchor, near)]);
  assert.deepEqual(run({ ...jointModel, estimate: () => 0.99 }), [ids(anchor, near)]);
});

test('malformed prices, future or stale quotes, invalid probabilities and invalid kickoff times are never selected', () => {
  const pick = selection(1, 180, '2.00', 0.75);
  const bad = [NaN, Infinity, 1.01, 0.749999].map((probability, i) => selection(i + 2, 181, '2.00', probability));
  const base = selection(6, 181, '2.00', 0.99);
  const candidates = [...bad, { ...base, odds: '1.00' }, { ...base, odds: 'not-odds' }, { ...base, odds: '3.00' },
    { ...base, kickoffAt: NaN }, { ...base, forecast: { ...base.forecast, publishedAt: midnight + 1 } },
    selection(7, 185, '2.00', 0.95, { at: midnight - 8 * 86_400_000 }),
    { ...base, offer: { ...base.offer, observedAt: midnight + 1 } },
    { ...base, offer: { ...base.offer, providerUpdatedAt: midnight + 1 } },
    { ...base, offer: { ...base.offer, checkedAt: midnight + 1 } }];
  const result = scheduled('1.5-5', [...candidates, pick]);
  assert.deepEqual(fixtureIds(result.slips), [ids(pick)]);
  assert.equal(result.searchDiagnostics.rejectedSelections, candidates.length);
});

test('scheduled bands own exact disjoint boundaries and continue beyond the historical upper range', () => {
  const picks = ['1.99', '2.00', '4.99', '5.00', '10.00', '20.00', '50.00', '255.00'].map((odds, index) =>
    selection(index + 1, 240, odds, 0.9, { bookmakerId: index + 1 }));
  const run = band => buildHourlyBestSlips(day, band, 32, midnight, { selections: picks }, new Set(), undefined, { scheduled: true });
  assert.deepEqual(['1.5-5', '5-10', '10-20', '20-50', '50-100'].map(band =>
    run(band).slips.filter(slip => slip.selections.length === 1).map(slip => slip.totalOdds)),
  [['4.99', '2.00'], ['5.00'], ['10.00'], ['20.00'], ['255.00', '50.00']]);
});

test('scheduled generation compares later verified offers before committing an earlier window', () => {
  const offer = (index, time, probability, bookmakerId = 8) => selection(index, time, '2.50', probability, { bookmakerId });
  const picks = [offer(1, 241, 0.96), offer(2, 244, 0.95), offer(3, 248, 0.91), offer(4, 250, 0.88),
    offer(5, 254, 0.86), offer(6, 282, 0.99), offer(7, 280, 0.99, 9)];
  const run = priorFixtures => buildHourlyBestSlips(day, '5-10', 32, midnight, { selections: picks, priorFixtures },
    new Set(), undefined, { scheduled: true }).slips;
  assert.deepEqual(fixtureIds(run()), [ids(picks[6], picks[5]), ids(picks[0], picks[1]), ids(picks[2], picks[3])]);
  assert.deepEqual(fixtureIds(run(new Set(ids(picks[0], picks[1])))), [ids(picks[6], picks[5]), ids(picks[2], picks[3])]);
});

test('scheduled business dates stay on the same day through midnight and roll at 03:00 Kampala', () => {
  const boundary = Date.parse('2026-12-01T03:00:00+03:00');
  assert.equal(goalHintBusinessDay(boundary - 1), '2026-11-30');
  assert.equal(goalHintBusinessDay(boundary), '2026-12-01');
  assert.deepEqual(scheduledBestSlipDays(boundary), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
});

test('probability ranks qualifying kickoff groups across the remaining operational day', () => {
  const early = [selection(1, 185, '2.00', 0.88), selection(2, 190, '2.00', 0.89)];
  const later = [selection(3, 295, '2.00', 0.94, { bookmakerId: 9 }), selection(4, 300, '2.00', 0.95, { bookmakerId: 9 })];
  const evening = [selection(5, 1100, '2.00', 0.90, { bookmakerId: 10 }), selection(6, 1110, '2.00', 0.91, { bookmakerId: 10 })];
  const offers = [evening[0], later[1], ...early, later[0], evening[1]];
  assert.deepEqual(fixtureIds(build(offers, 3)), [ids(...later), ids(...evening), ids(...early)]);
  const asOf = midnight + 900 * minute;
  const refreshed = [selection(5, 1100, '2.00', 0.90, { at: asOf, bookmakerId: 10 }),
    selection(6, 1110, '2.00', 0.91, { at: asOf, bookmakerId: 10 })];
  assert.deepEqual(fixtureIds(build([...early, ...later, ...refreshed], 3, asOf, new Set(ids(...early, ...later)))), [ids(...evening)]);
});

test('a stronger legal slip ranks ahead of a nearby pair even ten hours apart', () => {
  const wide = [selection(1, 240, '2.00', 0.97), selection(2, 840, '2.05', 0.98)];
  const nearby = [selection(3, 295, '2.00', 0.94, { bookmakerId: 9 }), selection(4, 300, '2.00', 0.95, { bookmakerId: 9 })];
  assert.deepEqual(fixtureIds(build([...nearby, ...wide], 2)), [ids(...wide), ids(...nearby)]);
  assert.equal(bestSlipKickoffSpanMs(wide), 600 * minute);
});

test('stronger probability ranks ahead of an earlier adaptive kickoff group', () => {
  const early = [selection(1, 185, '2.00', 0.61), selection(2, 186, '2.00', 0.87),
    selection(3, 187, '2.00', 0.88), selection(4, 188, '2.00', 0.62)];
  const later = Array.from({ length: 4 }, (_, index) => selection(5 + index, 206 + index, '2.00', 0.93));
  assert.deepEqual(fixtureIds(build([...early, ...later])), [ids(later[0], later[1])]);
});

test('probability outranks price, exact span and selection count', () => {
  const single = selection(1, 200, '4.60', 0.82);
  const pair = [selection(2, 196, '2.04', 0.93), selection(3, 205, '2.01', 0.92)];
  const [slip] = build([single, ...pair]);
  assert.deepEqual(fixtureIds([slip]), [ids(...pair)]);
  assert.equal(slip.totalOdds, '4.10');
  assert.equal(Object.hasOwn(slip, 'estimatedProbability'), false);
});

test('equal probability favors higher exact odds for different and identical picks', () => {
  const riskier = selection(1, 200, '4.60', 0.82);
  const conservative = selection(2, 200, '2.80', 0.82);
  const betterSamePick = selection(2, 200, '3.00', 0.82, { bookmakerId: 9 });
  const [slip] = build([riskier, conservative, betterSamePick]);
  assert.deepEqual(fixtureIds([slip]), [ids(riskier)]);
  assert.equal(build([conservative, betterSamePick])[0].totalOdds, betterSamePick.odds);
  assert.deepEqual(fixtureIds(build([riskier, { ...conservative, probability: 0.81 }])), [ids(riskier)]);
});

test('exact current offers from distinct bookmakers break probability ties ahead of price', () => {
  const rare = selection(1, 200, '2.60', 0.84), common = selection(2, 200, '3.20', 0.84);
  const otherBook = selection(2, 200, '3.20', 0.84, { bookmakerId: 9 });
  const stale = selection(1, 200, '2.60', 0.84, { bookmakerId: 10, at: midnight - 13 * 60 * minute });
  const opposite = selection(1, 200, '2.60', 0.80, { bookmakerId: 11 });
  const offers = [rare, { ...rare }, common, otherBook, stale,
    { ...opposite, selection: 'away-win', offer: { ...opposite.offer, providerSelection: 'Away' } }];
  assert.deepEqual(fixtureIds(build(offers)), [ids(common)]);
  assert.deepEqual(fixtureIds(build([{ ...rare, probability: 0.85 }, ...offers.slice(2)])), [ids(rare)]);
});

test('equally qualified pairs prefer simultaneous, 15 minute and 30 minute starts before price', () => {
  const spread = [selection(1, 185, '1.80', 0.90), selection(2, 215, '1.80', 0.90)];
  const nearby = [selection(3, 255, '1.90', 0.90), selection(4, 270, '1.90', 0.90)];
  const simultaneous = [selection(5, 310, '2.10', 0.90), selection(6, 310, '2.10', 0.90)];
  assert.deepEqual(fixtureIds(build([...spread, ...nearby, ...simultaneous], 3)), [ids(...simultaneous), ids(...nearby), ids(...spread)]);
});

test('former span-step boundaries do not override stronger probability', () => {
  const minuteSpans = [0, 15, 15 + 1 / minute, 30, 30 + 1 / minute, 45, 45 + 1 / minute];
  const probabilities = [0.85, 0.96, 0.86, 0.97, 0.87, 0.98, 0.99];
  const pairs = minuteSpans.map((span, index) => {
    const bookmakerId = index + 1;
    const first = selection(2 * index + 1, 240, '2.00', probabilities[index], { bookmakerId });
    const last = selection(2 * index + 2, 240 + span, '2.00', probabilities[index],
      { bookmakerId, kickoffAt: first.kickoffAt + Math.round(span * minute) });
    return [first, last];
  });
  const slips = build(pairs.flat().reverse(), pairs.length);
  const expected = [6, 5, 3, 1, 4, 2, 0];
  assert.deepEqual(fixtureIds(slips), expected.map(index => ids(...pairs[index])));
  assert.deepEqual(slips.map(slip => automaticBestSlipPriority(slip).span), expected.map(index => Math.round(minuteSpans[index] * minute)));
});

test('used fixtures are excluded and remaining fixtures can form wider slips', () => {
  const picks = [240, 248, 275, 320].map((kickoff, index) => selection(index + 1, kickoff, '2.00', 0.96 - index * 0.01));
  const slips = build(picks, 2);
  assert.deepEqual(fixtureIds(slips), [ids(...picks.slice(0, 2)), ids(...picks.slice(2))]);
  assert.deepEqual(slips.map(slip => automaticBestSlipPriority(slip).span), [8 * minute, 45 * minute]);
});

test('consistent probabilities beat a shorter span and higher odds at the same joint bound', () => {
  const nearby = [selection(1, 240, '2.10', 0.9375), selection(2, 255, '2.10', 0.8125)];
  const wide = [selection(3, 240, '1.80', 0.875, { bookmakerId: 9 }), selection(4, 840, '1.80', 0.875, { bookmakerId: 9 })];
  const extraOffers = [selection(3, 240, '1.80', 0.875, { bookmakerId: 10 }),
    selection(4, 840, '1.80', 0.875, { bookmakerId: 10 })];
  assert.deepEqual(fixtureIds(build([...wide, ...extraOffers, ...nearby], 2)), [ids(...wide), ids(...nearby)]);
});

test('kickoff proximity breaks a tie on a zero joint lower bound and equal odds', () => {
  const stronger = [selection(1, 240, '1.50', 0.75), selection(2, 360, '1.50', 0.75),
    selection(5, 480, '1.50', 0.75), selection(6, 600, '1.50', 0.75)];
  const nearer = [selection(3, 240, '1.50', 0.75, { bookmakerId: 9 }), selection(4, 240, '1.50', 0.75, { bookmakerId: 9 }),
    selection(7, 240, '1.50', 0.75, { bookmakerId: 9 }), selection(8, 240, '1.50', 0.75, { bookmakerId: 9 })];
  const { slips } = buildHourlyBestSlips(day, '5-10', 1, midnight, { selections: [...nearer, ...stronger] }, new Set());
  assert.deepEqual(fixtureIds(slips), [ids(...nearer)]);
  assert.equal(automaticBestSlipPriority(slips[0]).lowerBound, 0);
  assert.equal(Object.hasOwn(slips[0], 'estimatedProbability'), false);
});

test('every band can publish a wide pair when it is the only eligible combination', () => {
  for (const [band, price] of [['1.5-5', '2.00'], ['5-10', '2.50'], ['10-20', '3.50'], ['20-50', '5.00'],
    ['50-100', '8.00'], ['100-200', '11.00']]) {
    const first = selection(1, 240, price, 0.90), last = selection(2, 840, price, 0.90);
    const result = buildHourlyBestSlips(day, band, 1, midnight, { selections: [last, first] }, new Set(), undefined,
      { includeAlternatives: true });
    assert.deepEqual(fixtureIds(result.slips), [ids(first, last)]);
    assert.deepEqual(fixtureIds(result.alternatives), [ids(first, last)]);
    assert.equal(result.searchLimited, false);
  }
});

test('overlapping fixtures retain all eligible alternatives in deterministic span order', () => {
  const picks = [180, 195, 210, 225].map((at, index) => selection(index + 1, at, '2.00', 0.90));
  const run = (selections) => buildHourlyBestSlips(day, '5-10', 1, midnight, { selections }, new Set(), undefined,
    { includeAlternatives: true });
  const result = run([...picks].reverse());
  assert.deepEqual(fixtureIds(result.alternatives), [ids(...picks.slice(0, 3)), ids(...picks.slice(1)),
    ids(picks[0], picks[1], picks[3]), ids(picks[0], picks[2], picks[3])]);
  assert.deepEqual(fixtureIds(result.slips), [ids(...picks.slice(0, 3))]);
  assert.deepEqual(run(picks), result);
});

test('kickoff ranking uses elapsed time across midnight and only the first leg must be released', () => {
  const at = nextMidnight - 6 * 60 * minute;
  const before = selection(1, 1430, '2.00', 0.87, { at });
  const after = selection(2, 1460, '2.00', 0.89, { at });
  const wide = [selection(3, 1290, '2.00', 0.87, { at, bookmakerId: 9 }), selection(4, 1500, '2.00', 0.89, { at, bookmakerId: 9 })];
  const search = selections => buildHourlyBestSlips(day, '1.5-5', 2, at, { selections }, new Set(), 355 * minute).slips;
  assert.deepEqual(fixtureIds(search([after, ...wide, before])), [ids(before, after), ids(...wide)]);
  assert.equal(bestSlipKickoffSpanMs([after, before]), 30 * minute);
  assert.deepEqual(search([after, { ...before, kickoffAt: nextMidnight + 1 }]), []);
});

test('fixture ownership includes 03:00 exactly and stops before the next 03:00', () => {
  const prior = selection(1, 180, '4.00', 0.95, { kickoffAt: midnight + 180 * minute - 1 });
  const first = selection(2, 180, '4.00', 0.82);
  const last = selection(3, 1620, '4.00', 0.85, { at: nextMidnight, kickoffAt: nextMidnight + 180 * minute - 1 });
  const next = selection(4, 1620, '4.00', 0.94, { at: nextMidnight });
  const offers = [prior, first, last, next];
  assert.deepEqual(fixtureIds(build(offers, 10)), [ids(first)]);
  assert.deepEqual(fixtureIds(build(offers, 10, nextMidnight)), [ids(last)]);
});

test('the bounded selector accepts every distinct qualifying slip up to its requested batch size', () => {
  for (const count of [2, 10, 24]) {
    const offers = Array.from({ length: count }, (_, index) => selection(index + 1, 200, '4.00', 0.83));
    assert.equal(new Set(fixtureIds(build(offers, 32)).flat()).size, count);
  }
});

test('bounded full-day search discovers stronger distant legs while keeping a released kickoff', () => {
  const short = Array.from({ length: 8 }, (_, index) => selection(index + 1, 240 + 2 * index, '1.90', 0.90));
  const wide = Array.from({ length: 47 }, (_, index) => selection(index + 9, 500 + index * 7, '1.90', 0.99));
  const result = buildHourlyBestSlips(day, '100-200', 1, midnight, { selections: [...wide, ...short] }, new Set(), 270 * minute,
    { includeAlternatives: true });
  assert.equal(result.searchLimited, true);
  const [slip] = result.slips;
  assert.equal(slip.selections[0].probability, 0.90);
  assert.deepEqual(slip.selections.slice(1).map(({ probability }) => probability), Array(7).fill(0.99));
  assert.deepEqual(result.alternatives[0], slip);
});

test('the candidate cap retains a released anchor at each relevant bookmaker', () => {
  const anchor = selection(1, 240, '2.40', 0.75);
  const higherAlternateOffer = selection(1, 240, '4.00', 0.75, { bookmakerId: 9 });
  const distant = Array.from({ length: 805 }, (_, index) => selection(index + 2, 500 + index % 300, '4.50', 0.99));
  const result = buildHourlyBestSlips(day, '10-20', 1, midnight,
    { selections: [higherAlternateOffer, ...distant, anchor] }, new Set(), 270 * minute);
  assert.equal(result.searchLimited, true);
  assert.equal(result.slips[0]?.totalOdds, '10.80');
  assert.equal(result.slips[0].selections[0].fixtureId, anchor.fixtureId);
  assert.ok(result.slips[0].selections.every(({ bookmaker }) => bookmaker.id === anchor.bookmaker.id));
});

test('the disjoint reserve carries a wider slip past a full retained heap of narrow alternatives', () => {
  const narrow = Array.from({ length: 16 }, (_, index) => selection(index + 1, 240, '1.60', 0.90));
  const wide = [selection(17, 240, '3.30', 0.90, { bookmakerId: 9 }), selection(18, 285, '3.30', 0.90, { bookmakerId: 9 })];
  const result = buildHourlyBestSlips(day, '10-20', 4, midnight, { selections: [...wide, ...narrow] }, new Set(), undefined,
    { includeAlternatives: true });
  assert.equal(result.searchLimited, true);
  assert.equal(result.slips.length, 4);
  assert.deepEqual(fixtureIds(result.slips.slice(0, 1)), [ids(...wide)]);
});

test('the bounded same-book search can prove an odds band is infeasible across many books', () => {
  const selections = Array.from({ length: 210 }, (_, index) => selection(index + 1, 240 + index % 7,
    '1.90', 0.90, { bookmakerId: 1 + Math.floor(index / 7) }));
  const result = buildHourlyBestSlips(day, '100-200', 4, midnight, { selections }, new Set(), undefined,
    { includeAlternatives: true });
  assert.deepEqual(result.slips, []);
  assert.equal(result.searchDiagnostics.candidateOffers, 210);
  assert.equal(result.searchDiagnostics.bookmakerPrunedBranches, 0);
  assert.equal(result.searchLimited, false);
});
