import assert from 'node:assert/strict';
import test from 'node:test';
import { matchFeedRecordSchema } from '../src/domain/match-feed.ts';
import { marketRules, marketSelections, validateMarketSnapshot } from '../src/domain/markets.ts';
import { buildSlips, defaultSlipCriteria, parseSlipCriteria, serializeSlipCriteria, SlipCriteriaError, slipBuilderRules, slipCriteriaRange } from '../src/domain/slip-builder.ts';
import { jointSlipBuilder } from '../src/domain/joint-slip-model.ts';
import { slipMarketSelections } from '../src/domain/slip-markets.ts';

const today = '2026-10-13', asOf = Date.parse('2026-10-13T07:00:00Z');
const kickoffAt = Date.parse('2026-10-13T15:00:00Z');
function record(id, odds = '2.00', probability = 0.8, overrides = {}) {
  const snapshot = validateMarketSnapshot({
    'match-result': { source: 'ai', period: marketRules.period,
      probabilities: { 'home-win': probability, draw: (1 - probability) / 2, 'away-win': (1 - probability) / 2 } },
  });
  const markets = Object.values(snapshot.markets).filter((entry) => entry.available).map(({ market }) => ({ market, reasons: [], uncertainty: null }));
  return matchFeedRecordSchema.parse({ fixtureId: id, dataVersion: '1', homeTeam: { id: `${id}-h`, name: `${id} Home` },
    awayTeam: { id: `${id}-a`, name: `${id} Away` }, competition: { id: 'league-a', name: 'League A', country: 'Uganda' },
    kickoffAt, syncedAt: asOf, status: 'scheduled', score: null, cycleId: `cycle-${id}`,
    cycle: { state: 'open', mode: 'current', ordinal: 1, lockedAt: null, voidReason: null },
    forecast: { runId: 'run-a', revisionId: `revision-${id}`, publishedAt: asOf - 60_000, markets },
    update: { prediction: 'current', result: 'untracked' }, unavailableMarkets: [
      { family: 'total-goals', reason: 'not-published' }, { family: 'both-teams-to-score', reason: 'not-published' }],
    availabilityMessage: null, scorePeriod: null,
    prices: [{ family: 'match-result', selection: 'home-win', price: odds, basis: 'bookmaker', retrievedAt: asOf - 1000, providerUpdatedAt: null }],
    ...overrides });
}
function criteria(overrides = {}) {
  return { ...defaultSlipCriteria(today), markets: ['match-result'], oddsMin: 101, oddsMax: 100_000,
    probMin: 0, probMax: 100, totalMin: 101, totalMax: 10_000_000, teamsMin: 1, teamsMax: 8, slips: 10, reuse: true, ...overrides };
}
const fixtureIds = (slip) => slip.selections.map((selection) => selection.fixtureId).sort();

test('the full slip-count range and positive selection counts parse without an arbitrary match maximum', () => {
  for (const slips of [1, 10, 11, 99, 100]) {
    const parsed = parseSlipCriteria({ slips: String(slips) }, today);
    assert.equal(parsed.slips, slips);
    assert.equal(parseSlipCriteria(serializeSlipCriteria(parsed), today).slips, slips);
  }
  assert.equal(parseSlipCriteria({ teamsMax: '100' }, today).teamsMax, 100);
  assert.equal(parseSlipCriteria({ teamsMin: '9', teamsMax: '' }, today).teamsMin, 9);
});
// Synthetic evidence only; no production qualification follows from these tests.
const jointModel = { calibrationReference: 'synthetic-calibration', correlationReference: 'synthetic-correlation',
  validFrom: asOf - 1, validUntil: asOf + 1000, estimate: selections => selections.length === 1 ? selections[0].probability : 0.65 };

test('combined-probability criteria use exact percentages, preserve blank legacy criteria and reject invalid ranges', () => {
  assert.deepEqual(parseSlipCriteria({ totalProbMin: '', totalProbMax: '' }, today), defaultSlipCriteria(today));
  const parsed = parseSlipCriteria({ totalProbMin: '60.125', totalProbMax: '80' }, today);
  assert.equal(parsed.totalProbMin, 60.125); assert.equal(parsed.totalProbMax, 80);
  assert.deepEqual(parseSlipCriteria(serializeSlipCriteria(parsed), today), parsed);
  for (const input of [{ totalProbMin: '-1' }, { totalProbMax: '101' }, { totalProbMin: '90', totalProbMax: '80' },
    { totalProbMin: 'NaN' }, { totalProbMin: ['50', '60'] }]) {
    assert.throws(() => parseSlipCriteria(input, today), SlipCriteriaError);
  }
  const form = serializeSlipCriteria({ ...defaultSlipCriteria(today), outcomes: marketSelections });
  form.set('totalProbMin', ''); form.set('totalProbMax', '');
  assert.deepEqual(parseSlipCriteria(form, today), { ...defaultSlipCriteria(today), outcomes: marketSelections });
});

test('qualified custom ranking considers longer more probable slips and filters combined estimates separately from means', () => {
  const records = [record('single', '5.00', 0.60), record('pair-a', '2.20', 0.75), record('pair-b', '2.20', 0.75)];
  const input = criteria({ totalMin: 450, totalMax: 550, slips: 3 });
  const built = jointSlipBuilder(jointModel)(input, records, asOf);
  assert.deepEqual(fixtureIds(built.slips[0]), ['pair-a', 'pair-b']);
  assert.equal(built.jointProbabilities[built.slips[0].id], 0.65);
  assert.equal(built.slips[0].averageProbability, 0.75);
  const filtered = jointSlipBuilder(jointModel)({ ...input, totalProbMin: 62.5, totalProbMax: 65 }, records, asOf);
  assert.equal(filtered.slips.length, 1); assert.equal(filtered.slips[0].selections.length, 2);
  assert.equal(jointSlipBuilder(jointModel)({ ...input, totalProbMax: 60 }, records, asOf).slips.length, 1);
  assert.throws(() => buildSlips({ ...input, totalProbMin: 60 }, records, asOf), /qualified joint estimator/);
});

test('custom joint ranking withholds missing or impossible estimates and never multiplies marginals', () => {
  const records = [record('pair-a', '2.20', 0.75), record('pair-b', '2.20', 0.75)];
  const input = criteria({ teamsMin: 2, teamsMax: 2 });
  for (const estimate of [() => null, () => 0.9, () => 0.1, () => NaN]) {
    assert.equal(jointSlipBuilder({ ...jointModel, estimate })(input, records, asOf).slips.length, 0);
  }
  assert.throws(() => jointSlipBuilder({ ...jointModel, validUntil: asOf })(input, records, asOf), /current calibrated/);
});

test('inclusive joint filters tolerate marginal-bound decimal rounding without accepting material violations', () => {
  const records = [record('pair-a', '2.20', 0.9), record('pair-b', '2.20', 0.8)];
  const input = criteria({ teamsMin: 2, teamsMax: 2, totalProbMin: 70, totalProbMax: 70 });
  assert.equal(jointSlipBuilder({ ...jointModel, estimate: () => 0.7 })(input, records, asOf).slips.length, 1);
  assert.equal(jointSlipBuilder({ ...jointModel, estimate: () => 0.7 + 1e-10 })(input, records, asOf).slips.length, 0);
});

test('generated slip identity retains the exact source cycle/revision/probability and quote', () => {
  const source = record('source'), options = criteria({ teamsMin: 1, teamsMax: 1, slips: 1 });
  const build = value => buildSlips(options, [value], asOf).slips[0];
  const first = build(source);
  assert.deepEqual(first.selections[0].forecast, { cycleId: source.cycleId, revisionId: source.forecast.revisionId, publishedAt: source.forecast.publishedAt });
  assert.equal(build(structuredClone(source)).id, first.id);
  for (const change of [
    { ...source, cycleId: 'replacement-cycle' },
    { ...source, forecast: { ...source.forecast, revisionId: 'revised-source' } },
    { ...source, forecast: { ...source.forecast, publishedAt: source.forecast.publishedAt + 1 } },
    record('source', '2.00', 0.79), record('source', '2.10', 0.8),
  ]) assert.notEqual(build(change).id, first.id);
  assert.equal(buildSlips(options, [{ ...source, cycleId: null }], asOf).slips.length, 0);
});

test('builder defaults and canonical native GET criteria round trip with two-place total odds', () => {
  const defaults = defaultSlipCriteria(today);
  assert.deepEqual(defaults, { dateFrom: today, dateTo: today, timeFrom: '', timeTo: '',
    markets: ['match-result', 'double-chance', 'total-goals', 'both-teams-to-score', 'team-goals', 'result-total-2.5'],
    totalMin: 500, totalMax: 1000, oddsMin: 101,
    probMin: 75, probMax: 100, teamsMin: 1, slips: 5, reuse: false });
  assert.deepEqual(parseSlipCriteria({}, today), defaults);
  const serialized = serializeSlipCriteria(defaults);
  assert.equal(serialized.get('totalMin'), '5.00'); assert.equal(serialized.get('totalMax'), '10.00');
  assert.equal(serialized.get('oddsMin'), '1.01');
  assert.equal(serialized.get('probMin'), '75'); assert.equal(serialized.get('teamsMax'), '');
  assert.deepEqual(parseSlipCriteria(serialized, today), defaults);
  const repeated = parseSlipCriteria(new URLSearchParams('build=1&markets=total-goals&markets=match-result&reuse=0&reuse=1'), today);
  assert.deepEqual(repeated.markets, ['match-result', 'total-goals']); assert.equal(repeated.reuse, true);
  assert.equal(parseSlipCriteria({ markets: ['total-goals', 'match-result'], reuse: ['0', '1'] }, today).reuse, true);
  assert.equal(parseSlipCriteria({ reuse: '0' }, today).reuse, false);
  assert.equal(serializeSlipCriteria(repeated).getAll('reuse').length, 1);
  const smallProbability = criteria({ probMin: 0.0000001 });
  assert.deepEqual(parseSlipCriteria(serializeSlipCriteria(smallProbability), today), smallProbability);
});

test('explicit zero probability remains distinct from the default minimum', () => {
  const parsed = parseSlipCriteria({ probMin: '0' }, today);
  assert.equal(parsed.probMin, 0);
  const serialized = serializeSlipCriteria(parsed);
  assert.equal(serialized.get('probMin'), '0');
  assert.deepEqual(parseSlipCriteria(serialized, today), parsed);
  assert.equal(parseSlipCriteria({ probMin: '' }, today).probMin, 75);
});

test('default generation requests five slips within inclusive total odds and individual probability bounds', () => {
  const records = [record('minimum', '5.00', 0.75), record('six', '6.00', 0.8), record('seven', '7.00', 0.85),
    record('eight', '8.00', 0.9), record('maximum', '10.00', 0.95), record('below-total', '4.99', 0.99),
    record('above-total', '10.01', 0.99), record('below-probability', '9.00', 0.749)];
  const result = buildSlips(parseSlipCriteria({}, today), records, asOf);
  assert.equal(result.slips.length, 5);
  assert.deepEqual(result.slips.flatMap(fixtureIds).sort(), ['eight', 'maximum', 'minimum', 'seven', 'six']);
  assert.ok(result.slips.every((slip) => Number(slip.totalOdds) >= 5 && Number(slip.totalOdds) <= 10));
  assert.ok(result.slips.every((slip) => slip.selections.every((selection) => selection.probability >= 0.75)));
});

test('omitting reuse builds separate slips while an explicit opt-in still allows shared matches', () => {
  const records = [record('a', '2.00', 0.95), record('b', '2.00', 0.9), record('c', '2.00', 0.8), record('d', '2.00', 0.7)];
  const parameters = { totalMin: '1.01', probMin: '0', teamsMin: '2', teamsMax: '2', slips: '2' };
  const separate = buildSlips(parseSlipCriteria(parameters, today), records, asOf);
  assert.equal(separate.slips.length, 2);
  const chosen = separate.slips.flatMap(fixtureIds);
  assert.equal(new Set(chosen).size, chosen.length);
  const reusable = buildSlips(parseSlipCriteria({ ...parameters, reuse: '1' }, today), records, asOf);
  assert.equal(reusable.slips.length, 2);
  const repeated = reusable.slips.flatMap(fixtureIds);
  assert.ok(new Set(repeated).size < repeated.length);
});

test('total odds need a minimum and missing maxima retain Any through serialization', () => {
  const parsed = parseSlipCriteria({ totalMax: '', oddsMin: '', oddsMax: '', probMin: '' }, today);
  assert.equal(parsed.totalMin, 500); assert.equal(parsed.totalMax, undefined);
  assert.equal(parsed.oddsMin, 101); assert.equal(parsed.oddsMax, undefined);
  assert.equal(parsed.probMin, 75);
  assert.throws(() => parseSlipCriteria({ totalMin: '' }, today), { field: 'totalMin', code: 'invalid-odds-range' });
  assert.equal(parseSlipCriteria({ totalMin: '10.05' }, today).totalMax, undefined);
  assert.equal(parseSlipCriteria({ totalMax: '' }, today).totalMax, undefined);
  assert.equal(parseSlipCriteria({ oddsMin: '' }, today).oddsMin, 101);
  const serialized = serializeSlipCriteria(parsed);
  for (const field of ['totalMax', 'oddsMax', 'teamsMax']) assert.equal(serialized.get(field), '');
  assert.deepEqual(parseSlipCriteria(serialized, today), parsed);
});

test('explicit criteria above the old odds caps round trip with exact safe-integer precision', () => {
  const parsed = parseSlipCriteria({ totalMin: '100000.01', totalMax: '90071992547409.91', oddsMin: '1000.01', oddsMax: '2000.25' }, today);
  assert.equal(parsed.totalMin, 10_000_001);
  assert.equal(parsed.totalMax, Number.MAX_SAFE_INTEGER);
  assert.equal(parsed.oddsMin, 100_001);
  assert.equal(parsed.oddsMax, 200_025);
  assert.deepEqual(parseSlipCriteria(serializeSlipCriteria(parsed), today), parsed);
});

test('Any maximum permits nine-match slips and prices/totals beyond the old filter caps', () => {
  const parsed = parseSlipCriteria({ totalMax: '', teamsMin: '9', slips: '1' }, today);
  const records = Array.from({ length: 9 }, (_, index) => record('nine-' + index, '2000.00'));
  const result = buildSlips(parsed, records, asOf);
  assert.equal(result.slips.length, 1);
  assert.equal(result.slips[0].selections.length, 9);
  assert.equal(result.slips[0].totalOdds, String(2000n ** 9n) + '.00');
  assert.equal(result.searchLimited, false);
  assert.equal(buildSlips({ ...parsed, oddsMax: 100_000 }, records, asOf).slips.length, 0);
  assert.equal(buildSlips({ ...parsed, totalMax: 10_000_000 }, records, asOf).slips.length, 0);
});

test('individual and total odds bounds accept 1.01 and reject values below it', () => {
  const options = parseSlipCriteria({ totalMin: '1.01', totalMax: '1.01', oddsMin: '1.01', oddsMax: '1.01' }, today);
  for (const field of ['totalMin', 'totalMax', 'oddsMin', 'oddsMax']) {
    assert.equal(options[field], 101);
    for (const value of ['0.01', '1.00']) {
      assert.throws(() => parseSlipCriteria({ [field]: value }, today), { field, code: 'invalid-odds-range' });
    }
    assert.throws(() => serializeSlipCriteria({ ...options, [field]: 100 }), { field, code: 'invalid-odds-range' });
  }
  assert.equal(buildSlips(options, [record('minimum-price', '1.01')], asOf).slips[0].totalOdds, '1.01');
  for (const price of ['0.01', '0.50', '1.00', '1.0099']) {
    const source = record('invalid-price');
    const result = buildSlips(options, [{ ...source, prices: [{ ...source.prices[0], price }] }], asOf);
    assert.equal(result.qualifyingMatches, 0);
    assert.equal(result.slips.length, 0);
  }
});

test('unrestricted match lengths remain bounded by available candidates and disclose truncated searches', () => {
  const records = Array.from({ length: slipBuilderRules.maximumCandidates + 1 }, (_, index) => record('bounded-' + index));
  const result = buildSlips(parseSlipCriteria({ totalMax: '', teamsMin: String(records.length), slips: '1' }, today), records, asOf);
  assert.equal(result.slips.length, 0);
  assert.equal(result.qualifyingMatches, records.length);
  assert.equal(result.searchLimited, true);
  const impossible = buildSlips(parseSlipCriteria({ teamsMin: '9007199254740991', slips: '1' }, today), [records[0]], asOf);
  assert.equal(impossible.slips.length, 0);
  assert.equal(impossible.searchLimited, false);
});

test('long reused requests respect aggregate retained-leg and response hydration budgets', () => {
  const records = Array.from({ length: 240 }, (_, index) => record('long-' + index));
  const input = parseSlipCriteria({ totalMax: '', teamsMin: '239', teamsMax: '239', slips: '100', reuse: '1' }, today);
  let estimates = 0;
  const result = jointSlipBuilder({ ...jointModel, estimate: () => { estimates++; return 0.65; } })(input, records, asOf);
  assert.ok(result.slips.length > 0 && result.slips.length < 100);
  assert.ok(result.slips.every((slip) => slip.selections.length === 239));
  assert.ok(result.slips.reduce((count, slip) => count + slip.selections.length, 0) <= slipBuilderRules.maximumRetainedSelections);
  assert.ok(estimates > 0 && estimates < 240, 'weighted work stops before enumerating every long combination');
  assert.equal(result.searchLimited, true);
});

test('aggregate retained-leg capacity bounds mixed search results before response hydration', () => {
  const records = Array.from({ length: 260 }, (_, index) => record('retained-' + index));
  const input = parseSlipCriteria({ totalMax: '', teamsMin: '200', teamsMax: '200', slips: '100', reuse: '1' }, today);
  let estimates = 0;
  const result = jointSlipBuilder({ ...jointModel, estimate: () => { estimates++; return 0.65; } })(input, records, asOf);
  assert.ok(result.slips.length > 0 && result.slips.length < 100);
  assert.ok(estimates > result.slips.length, 'the heap discards examined combinations that exceed its aggregate capacity');
  assert.ok(result.slips.reduce((count, slip) => count + slip.selections.length, 0) <= slipBuilderRules.maximumRetainedSelections);
  assert.equal(result.searchLimited, true);
});

test('blank Any dates, probabilities and selection counts resolve to supported bounds', () => {
  assert.deepEqual(parseSlipCriteria({ dateFrom: '', dateTo: '', probMin: '', probMax: '', teamsMin: '', teamsMax: '' }, today), defaultSlipCriteria(today));
  assert.equal(parseSlipCriteria({ dateFrom: '2026-10-20', dateTo: '' }, today).dateTo, '2026-10-20');
  const onlyUpper = parseSlipCriteria({ dateFrom: '', dateTo: '2026-10-20' }, today);
  assert.equal(onlyUpper.dateFrom, today); assert.equal(onlyUpper.dateTo, '2026-10-20');
  assert.throws(() => parseSlipCriteria({ dateFrom: '', dateTo: '2026-11-13' }, today), (error) => error.code === 'invalid-date-range');
  assert.throws(() => parseSlipCriteria({ slips: '' }, today), (error) => error.code === 'invalid-slip-count');
});

test('automatic outcomes canonicalize to omitted criteria and manual choices use family order', () => {
  const automatic = new URLSearchParams(Object.keys(marketSelections).map((family) => [`picks.${family}`, 'auto']));
  assert.deepEqual(parseSlipCriteria(automatic, today), defaultSlipCriteria(today));
  assert.equal([...serializeSlipCriteria(parseSlipCriteria(automatic, today)).keys()].some((key) => key.startsWith('picks.')), false);
  const manual = parseSlipCriteria(new URLSearchParams('picks.match-result=away-win&' + 'picks.match-result=home-win&' + 'picks.match-result=draw&picks.total-goals=under-2.5'), today);
  assert.deepEqual(manual.outcomes, { 'match-result': ['home-win', 'draw', 'away-win'], 'total-goals': ['under-2.5'] });
  const reversedMap = { ...manual, outcomes: { 'total-goals': ['under-2.5'], 'match-result': ['away-win', 'home-win', 'draw'] } };
  assert.equal(serializeSlipCriteria(reversedMap).toString(), serializeSlipCriteria(manual).toString());
});

test('all 56 verified manual outcome checkboxes fit the bounded full native GET contract', () => {
  const defaults = defaultSlipCriteria(today);
  const outcomes = Object.fromEntries(defaults.markets.map(family => [family, slipMarketSelections[family]]));
  const expected = { ...defaults, outcomes, reuse: true };
  const form = serializeSlipCriteria(expected); form.delete('markets'); form.delete('reuse');
  for (const [family, choices] of Object.entries(outcomes)) {
    form.delete(`picks.${family}`);
    for (const selection of choices) form.append(`picks.${family}`, selection);
    form.append('markets', family);
  }
  form.append('reuse', '0'); form.append('reuse', '1'); form.append('build', '1');
  assert.equal([...form].length, 78); assert.deepEqual(parseSlipCriteria(form, today), expected);
});

for (const input of [
  { 'picks.match-result': 'auto,home-win' }, { 'picks.match-result': ['auto', 'home-win'] },
  { 'picks.match-result': 'over-2.5' }, { 'picks.total-goals': 'over-7.5' }, { 'picks.match-result': '' },
  { 'picks.match-result': [] },
]) {
  test(`manual outcome criteria reject ${JSON.stringify(input)}`, () => {
    assert.throws(() => parseSlipCriteria(input, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-pick');
  });
}

test('an unchecked market ignores its valid native outcome draft and preserves active market choices', () => {
  const parsed = parseSlipCriteria(new URLSearchParams('build=1&markets=match-result&picks.match-result=home-win,draw&picks.total-goals=under-2.5'), today);
  assert.deepEqual(parsed.markets, ['match-result']); assert.deepEqual(parsed.outcomes, { 'match-result': ['home-win', 'draw'] });
  assert.equal(serializeSlipCriteria(parsed).has('picks.total-goals'), false);
  assert.throws(() => parseSlipCriteria({ markets: 'match-result', 'picks.total-goals': 'home-win' }, today), (error) => error.code === 'invalid-pick');
});

test('invalid typed outcome mappings cannot bypass serialization validation', () => {
  for (const outcomes of [{ corners: ['over-2.5'] }, { 'match-result': [] }, { 'match-result': ['yes'] }, { 'match-result': ['auto'] }]) {
    assert.throws(() => serializeSlipCriteria(criteria({ outcomes })), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-pick');
  }
  assert.throws(() => parseSlipCriteria({ 'picks.corners': 'auto' }, today), (error) => error.code === 'invalid-query');
});

test('bounded parsing preserves the complete native GET form with four repeated markets and hidden reuse pair', () => {
  const allMarkets = ['match-result', 'double-chance', 'total-goals', 'both-teams-to-score'];
  const expected = { ...defaultSlipCriteria(today), markets: allMarkets, reuse: true };
  const form = serializeSlipCriteria(expected); form.delete('markets'); form.delete('reuse');
  for (const market of allMarkets) form.append('markets', market);
  form.append('reuse', '0'); form.append('reuse', '1'); form.append('build', '1');
  assert.equal([...form].length, 20);
  assert.deepEqual(parseSlipCriteria(form, today), expected);
  assert.deepEqual(parseSlipCriteria(new URLSearchParams('markets=total-goals,match-result&markets=double-chance&markets=both-teams-to-score'), today).markets, allMarkets);
});

test('market aggregation bounds the total number of CSV and repeated checkbox tokens', () => {
  const tooMany = new URLSearchParams();
  for (let index = 0; index < 8; index++) tooMany.append('markets', 'match-result');
  assert.throws(() => parseSlipCriteria(tooMany, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-market');
  assert.throws(() => parseSlipCriteria({ markets: [
    'match-result,double-chance,total-goals,both-teams-to-score', 'team-goals,result-total-2.5,double-chance-total-2.5,match-result',
  ] }, today),
    (error) => error instanceof SlipCriteriaError && error.code === 'invalid-market');
  const oversized = Array(100_000).fill('match-result');
  // An oversized array is rejected from its length without inspecting or copying its entries.
  Object.defineProperty(oversized, 0, { get: () => { throw new Error('Oversized array was read.'); } });
  assert.throws(() => parseSlipCriteria({ markets: oversized }, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-query');
});

test('the market parser accepts the full catalogue and still bounds native form values', () => {
  const markets = ['match-result', 'double-chance', 'total-goals', 'both-teams-to-score', 'team-goals',
    'result-total-2.5', 'double-chance-total-2.5'];
  assert.deepEqual(parseSlipCriteria({ markets }, today).markets, markets);
  assert.throws(() => parseSlipCriteria(new URLSearchParams({ markets: [...markets, 'match-result'].join(',') }), today),
    (error) => error instanceof SlipCriteriaError && error.code === 'invalid-market');
  assert.throws(() => parseSlipCriteria({ markets: 'team-goals', 'picks.team-goals': 'home-over-2.25' }, today),
    (error) => error instanceof SlipCriteriaError && error.code === 'invalid-pick');
});

test('aggregate encoded bytes and entry counts are bounded before query values are combined', () => {
  const longValues = new URLSearchParams();
  for (const field of ['dateFrom', 'dateTo', 'timeFrom']) longValues.append(field, '😀'.repeat(128));
  assert.throws(() => parseSlipCriteria(longValues, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-query');
  const oversizedAscii = new URLSearchParams();
  for (const field of ['dateFrom', 'dateTo', 'timeFrom', 'timeTo', 'totalMin', 'totalMax', 'oddsMin', 'oddsMax']) oversizedAscii.append(field, '1'.repeat(256));
  assert.throws(() => parseSlipCriteria(oversizedAscii, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-query');
  const tooMany = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`unused-${index}`, undefined]));
  assert.throws(() => parseSlipCriteria(tooMany, today), (error) => error instanceof SlipCriteriaError && error.code === 'invalid-query');
});
for (const [parameters, code] of [
  [{ dateFrom: '2026-02-30' }, 'invalid-date-range'], [{ dateTo: '2026-10-12' }, 'invalid-date-range'],
  [{ dateTo: '2026-11-13' }, 'invalid-date-range'], [{ timeFrom: '10:00' }, 'invalid-time-range'],
  [{ timeTo: '10:00' }, 'invalid-time-range'], [{ timeFrom: '18:00', timeTo: '08:00' }, 'invalid-time-range'],
  [{ timeFrom: '24:00', timeTo: '24:00' }, 'invalid-time-range'], [{ markets: '' }, 'invalid-market'],
  [{ markets: 'corners' }, 'invalid-market'], [{ build: '1' }, 'invalid-market'],
  [{ oddsMin: '0' }, 'invalid-odds-range'], [{ totalMax: '0' }, 'invalid-odds-range'],
  [{ oddsMax: '90071992547409.92' }, 'invalid-odds-range'], [{ oddsMin: '90071992547409.92' }, 'invalid-odds-range'],
  [{ totalMin: '90071992547409.92' }, 'invalid-odds-range'], [{ oddsMin: '1e2' }, 'invalid-odds-range'],
  [{ totalMin: '3.001' }, 'invalid-odds-range'], [{ probMin: '100.01' }, 'invalid-probability-range'],
  [{ probMin: '80', probMax: '69.99' }, 'invalid-probability-range'], [{ teamsMin: '5', teamsMax: '4' }, 'invalid-selection-range'],
  [{ teamsMax: '0' }, 'invalid-selection-range'], [{ teamsMin: '0' }, 'invalid-selection-range'],
  [{ teamsMax: '9007199254740992' }, 'invalid-selection-range'], [{ slips: '101' }, 'invalid-slip-count'],
  [{ slips: '1000' }, 'invalid-slip-count'], [{ slips: '010' }, 'invalid-slip-count'],
  [{ slips: '0' }, 'invalid-slip-count'], [{ reuse: 'yes' }, 'invalid-query'],
  [{ build: '0' }, 'invalid-query'], [{ locale: 'en' }, 'invalid-query'],
  [{ totalMax: ['6', '8'] }, 'invalid-query'], [{ reuse: ['1', '0'] }, 'invalid-query'],
]) {
  test(`criteria rejects ${JSON.stringify(parameters)} with a localized error code`, () => {
    assert.throws(() => parseSlipCriteria(parameters, today), (error) => error instanceof SlipCriteriaError && error.code === code);
  });
}

test('ranks the conservative whole-slip bound first across lengths, then exact odds', () => {
  const result = buildSlips(criteria({ teamsMin: 2, teamsMax: 3, totalMin: 400, totalMax: 600, slips: 2 }), [
    record('a', '2.10', 0.71), record('b', '2.10', 0.71), record('c', '1.70', 0.99), record('d', '1.70', 0.99), record('e', '1.70', 0.99),
  ], asOf);
  assert.deepEqual(result.slips.map(fixtureIds), [['c', 'd', 'e'], ['a', 'b']]);
  assert.equal(result.slips[0].totalOdds, '4.91'); assert.equal(result.slips[1].totalOdds, '4.41');
  assert.equal(result.searchLimited, false);
  const singles = buildSlips(criteria({ teamsMax: 1, slips: 3 }), [record('a', '1.50'), record('b', '3.00'), record('c', '2.00')], asOf);
  assert.deepEqual(singles.slips.map(fixtureIds), [['b'], ['c'], ['a']]);
});

test('a higher bound outranks a higher independence product and remains an internal ranking value', () => {
  const result = buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMin: 269, totalMax: 271 }), [
    record('a', '1.33', 0.99), record('b', '2.03', 0.75), record('c', '1.64', 0.865), record('d', '1.65', 0.865),
  ], asOf);
  assert.deepEqual(result.slips.map(fixtureIds), [['a', 'b'], ['c', 'd']]);
  assert.equal('jointProbabilities' in result, false);
  assert.equal('probabilityLowerBound' in result.slips[0], false);
});

test('averages the selected forecasts, without presenting the accumulator product as probability', () => {
  const result = buildSlips(criteria({ teamsMin: 2, teamsMax: 2, slips: 1 }), [record('a', '1.80', 0.8), record('b', '1.70', 0.9)], asOf);
  assert.equal(result.slips[0].totalOdds, '3.06');
  assert.ok(Math.abs(result.slips[0].averageProbability - 0.85) < 1e-15);
  assert.notEqual(result.slips[0].averageProbability, 0.72);
});

test('exact odds constraints are evaluated before rounding the displayed total', () => {
  const records = [record('a', '1.01'), record('b', '1.99')];
  assert.equal(buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMax: 200 }), records, asOf).slips.length, 0);
  assert.equal(buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMin: 201 }), records, asOf).slips.length, 0);
  const boundary = buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMin: 300, totalMax: 300 }), [record('a', '1.50'), record('b', '2.00')], asOf);
  assert.equal(boundary.slips[0].totalOdds, '3.00');
});

test('individual odds and unrounded probability bounds are inclusive', () => {
  const result = buildSlips(criteria({ teamsMax: 1, oddsMin: 150, oddsMax: 200, probMin: 70, probMax: 80 }), [
    record('minimum', '1.50', 0.7), record('maximum', '2.00', 0.8), record('too-high', '2.01', 0.8),
    record('too-low', '1.49', 0.7), record('prob-low', '1.80', 0.699999), record('prob-high', '1.80', 0.800001),
  ], asOf);
  assert.deepEqual(result.slips.map(fixtureIds), [['maximum'], ['minimum']]); assert.equal(result.qualifyingMatches, 2);
});

test('examines each selected market but never puts two picks from one fixture in a slip', () => {
  const a = record('a'), b = record('b');
  for (const fixture of [a, b]) fixture.prices.push({ family: 'double-chance', selection: fixture.forecast.markets[1].market.selection,
    price: '1.50', basis: 'bookmaker', retrievedAt: asOf - 1, providerUpdatedAt: null });
  const result = buildSlips(criteria({ markets: ['match-result', 'double-chance'], teamsMin: 2, teamsMax: 2 }), [a, b], asOf);
  assert.equal(result.slips.length, 4); assert.equal(new Set(result.slips.map((slip) => slip.id)).size, 4);
  for (const slip of result.slips) assert.deepEqual(fixtureIds(slip), ['a', 'b']);
  // The best forecast is unpriced; its absence must not hide a priced qualifying second family.
  const ownPrice = buildSlips(criteria({ markets: ['double-chance'], teamsMax: 1 }), [record('own-price')], asOf);
  assert.equal(ownPrice.slips.length, 0); assert.equal(ownPrice.excludedMissingOdds, 1);
});

test('Automatic can use an outcome below the top forecast when only its own odds qualify', () => {
  const fixture = record('automatic', '3.00', 0.6);
  fixture.selectionPrices = [...fixture.prices, { ...fixture.prices[0], selection: 'away-win', price: '1.70' }];
  const result = buildSlips(criteria({ oddsMin: 150, oddsMax: 200, probMin: 10, probMax: 100, teamsMax: 1 }), [fixture], asOf);
  assert.equal(result.slips.length, 1); assert.equal(result.slips[0].selections[0].selection, 'away-win');
  assert.equal(result.slips[0].selections[0].probability, 0.2); assert.equal(result.slips[0].totalOdds, '1.70');
  assert.equal(fixture.forecast.markets[0].market.selection, 'home-win');
});

test('Automatic applies the requested limits independently of the feed recommendation', () => {
  const base = record('recommended', '3.00', 0.6);
  const selected = (family, selection, probability) => ({ status: 'selected', selected: {
    family, selection, probability, source: 'ai', period: marketRules.period, line: null,
  } });
  const recommendations = [selected('match-result', 'home-win', 0.6),
    selected('double-chance', 'home-or-draw', 0.8), { status: 'no-qualified-recommendation', selected: null }];
  for (const recommendation of recommendations) {
    const fixture = matchFeedRecordSchema.parse({ ...base, forecast: { ...base.forecast, recommendation } });
    fixture.selectionPrices = [...fixture.prices, { ...fixture.prices[0], selection: 'away-win', price: '1.70' }];
    const original = structuredClone(fixture);
    const result = buildSlips(criteria({ oddsMin: 150, oddsMax: 200, probMin: 10, probMax: 30, teamsMax: 1 }), [fixture], asOf);
    assert.equal(result.slips.length, 1, recommendation.status);
    assert.equal(result.slips[0].selections[0].selection, 'away-win');
    assert.equal(result.slips[0].selections[0].probability, 0.2);
    assert.equal(result.slips[0].totalOdds, '1.70');
    assert.deepEqual(fixture, original);
  }
});

test('manual Home win uses its own probability and price when Away win is the published top pick', () => {
  const base = record('base');
  const snapshot = validateMarketSnapshot({ 'match-result': { source: 'ai', period: marketRules.period,
    probabilities: { 'home-win': 0.3, draw: 0.2, 'away-win': 0.5 } } });
  const markets = Object.values(snapshot.markets).filter((entry) => entry.available).map(({ market }) => ({ market, reasons: [], uncertainty: null }));
  const fixture = record('manual', '3.00', 0.8, { forecast: { ...base.forecast, markets },
    prices: [{ ...base.prices[0], selection: 'away-win', price: '3.00' }] });
  fixture.selectionPrices = [...fixture.prices, { ...fixture.prices[0], selection: 'home-win', price: '1.80' }];
  const result = buildSlips(criteria({ outcomes: { 'match-result': ['home-win'] }, probMin: 25, probMax: 35, teamsMax: 1 }), [fixture], asOf);
  assert.equal(result.slips.length, 1); assert.equal(result.slips[0].selections[0].selection, 'home-win');
  assert.equal(result.slips[0].averageProbability, 0.3); assert.equal(result.slips[0].totalOdds, '1.80');
});

test('multiple explicit outcomes are distinct combinations with at most one pick from each fixture', () => {
  const records = [record('a', '2.00', 0.6), record('b', '2.00', 0.6)];
  for (const fixture of records) fixture.selectionPrices = [...fixture.prices,
    { ...fixture.prices[0], selection: 'draw', price: '2.50' }, { ...fixture.prices[0], selection: 'away-win', price: '3.00' }];
  const result = buildSlips(criteria({ outcomes: { 'match-result': ['home-win', 'away-win'] }, teamsMin: 2, teamsMax: 2 }), records, asOf);
  assert.equal(result.slips.length, 4); assert.equal(new Set(result.slips.map((slip) => slip.id)).size, 4);
  for (const slip of result.slips) {
    assert.deepEqual(fixtureIds(slip), ['a', 'b']);
    assert.equal(slip.selections.some((item) => item.selection === 'draw'), false);
  }
});

test('manual outcome prices cannot fall back to another selection or a legacy price hidden by the slip projection', () => {
  const fixture = record('unpriced');
  const missingManual = buildSlips(criteria({ outcomes: { 'match-result': ['away-win'] }, teamsMax: 1 }), [fixture], asOf);
  assert.equal(missingManual.slips.length, 0); assert.equal(missingManual.excludedMissingOdds, 1);
  fixture.selectionPrices = [];
  const emptyApproved = buildSlips(criteria({ teamsMax: 1 }), [fixture], asOf);
  assert.equal(emptyApproved.slips.length, 0); assert.equal(emptyApproved.excludedMissingOdds, 1);
});

test('no-reuse finds a full compatible batch when the individually best slip would block it', () => {
  const records = [record('a', '4.00', 0.99), record('b', '1.50', 0.98), record('c', '1.60', 0.7), record('d', '4.40', 0.7)];
  const bounds = criteria({ teamsMin: 2, teamsMax: 2, totalMin: 600, totalMax: 700, slips: 2 });
  const reusable = buildSlips(bounds, records, asOf);
  assert.deepEqual(fixtureIds(reusable.slips[0]), ['a', 'b']);
  const separate = buildSlips({ ...bounds, reuse: false }, records, asOf);
  assert.deepEqual(separate.slips.map(fixtureIds), [['a', 'c'], ['b', 'd']]); assert.equal(separate.searchLimited, false);
  const all = separate.slips.flatMap((slip) => fixtureIds(slip)); assert.equal(new Set(all).size, all.length);
});

test('Builder puts the stronger whole slip first in selection even when the wider kickoff span exceeds two hours', () => {
  const scheduled = (id, minutes, probability) => record(id, '2.00', probability, { kickoffAt: kickoffAt + minutes * 60_000 });
  const records = [scheduled('late', 270, 0.98), scheduled('last', 90, 0.97), scheduled('near', 45, 0.80), scheduled('first', 0, 0.95)];
  const bounds = criteria({ teamsMin: 2, teamsMax: 2, slips: 1 });
  const ranked = buildSlips(bounds, records, asOf, undefined, { groupByKickoff: true });
  assert.deepEqual(ranked.slips.map(fixtureIds), [['last', 'late']]);
  const model = { ...jointModel, estimate: selections => Math.min(...selections.map(({ probability }) => probability)) };
  const modelRanked = jointSlipBuilder(model)(bounds, records, asOf, undefined, { groupByKickoff: true });
  assert.deepEqual(modelRanked.slips.map(fixtureIds), [['last', 'late']]);
});

test('Builder plans equally strong slips together and displays them in kickoff order', () => {
  const records = [0, 100, 101, 200].map((minutes, index) => record(`match-${index}`, '2.00', 0.80,
    { kickoffAt: kickoffAt + minutes * 60_000 }));
  const bounds = criteria({ teamsMin: 2, teamsMax: 2, slips: 2, reuse: false });
  const result = buildSlips(bounds, records.reverse(), asOf, undefined, { groupByKickoff: true });
  // The tightest individual pair is the two middle kickoffs. Using it creates an avoidable overlap across the batch.
  assert.deepEqual(result.slips.map(fixtureIds), [['match-0', 'match-1'], ['match-2', 'match-3']]);
  assert.equal(result.searchLimited, false);
  const reusable = buildSlips({ ...bounds, reuse: true }, records, asOf, undefined, { groupByKickoff: true });
  assert.deepEqual(reusable.slips.map(fixtureIds), [['match-1', 'match-2'], ['match-2', 'match-3']]);
});

test('Builder applies odds before match count when the combined probability ties at zero', () => {
  const at = (id, minutes, probability, odds) => record(id, odds, probability, { kickoffAt: kickoffAt + minutes * 60_000 });
  const records = [at('high-odds-a', 0, 0.5, '2.00'), at('high-odds-b', 1, 0.5, '2.00'),
    at('low-odds-a', 2, 0.5, '1.40'), at('low-odds-b', 3, 0.5, '1.40'), at('low-odds-c', 4, 0.5, '1.40')];
  const result = buildSlips(criteria({ teamsMin: 2, teamsMax: 3, slips: 1, probMin: 0 }), records, asOf, undefined, { groupByKickoff: true });
  assert.deepEqual(result.slips.map(fixtureIds), [['high-odds-a', 'high-odds-b']]);
});

test('missing forecasts, provisional/delayed/closed records and nonfuture fixtures never build slips', () => {
  const base = record('base');
  const records = [
    record('none', '2.00', 0.8, { forecast: null, prices: [], unavailableMarkets: ['match-result', 'double-chance', 'total-goals', 'both-teams-to-score']
      .map((family) => ({ family, reason: 'not-published' })) }),
    record('delayed', '2.00', 0.8, { update: { ...base.update, prediction: 'delayed' } }),
    record('provisional', '2.00', 0.8, { forecast: { ...base.forecast, provisional: true } }),
    record('forecast-delayed', '2.00', 0.8, { forecast: { ...base.forecast, updateDelayed: true } }),
    record('future-publication', '2.00', 0.8, { forecast: { ...base.forecast, publishedAt: asOf + 1 } }),
    record('closed', '2.00', 0.8, { cycle: { ...base.cycle, state: 'closed', mode: 'locked', lockedAt: asOf } }),
    record('past', '2.00', 0.8, { kickoffAt: asOf - 1 }),
    record('cutoff', '2.00', 0.8, { kickoffAt: asOf + 300_000 }),
    record('live', '2.00', 0.8, { status: 'live' }),
    record('postponed', '2.00', 0.8, { status: 'postponed' }),
  ];
  const result = buildSlips(criteria(), records, asOf);
  assert.equal(result.slips.length, 0); assert.equal(result.excludedMissingForecast, 6);
});

test('missing, future-observed, invalid or median prices are excluded without fabricating odds', () => {
  const base = record('base'), price = base.prices[0];
  const badPrice = record('invalid'); badPrice.prices[0].price = '1.00';
  const result = buildSlips(criteria(), [record('missing', '2.00', 0.8, { prices: [] }),
    record('median', '2.00', 0.8, { prices: [{ ...price, basis: 'median' }] }),
    record('retrieval-future', '2.00', 0.8, { prices: [{ ...price, retrievedAt: asOf + 1 }] }),
    record('provider-future', '2.00', 0.8, { prices: [{ ...price, providerUpdatedAt: asOf + 1 }] }), badPrice], asOf);
  assert.equal(result.slips.length, 0); assert.equal(result.excludedMissingOdds, 5);
});

test('a partially unpriced or unpublished market does not count an otherwise qualifying fixture as excluded', () => {
  const result = buildSlips(criteria({ markets: ['match-result', 'double-chance', 'total-goals'], teamsMax: 1 }), [record('priced')], asOf);
  assert.equal(result.slips.length, 1); assert.equal(result.qualifyingMatches, 1);
  assert.equal(result.excludedMissingOdds, 0); assert.equal(result.excludedMissingForecast, 0);
});

test('kickoff dates are inclusive EAT days and the time range includes the final selected minute daily', () => {
  const result = buildSlips(criteria({ dateFrom: today, dateTo: '2026-10-14', timeFrom: '18:00', timeTo: '18:30', teamsMax: 1 }), [
    record('start', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-13T15:00:00Z') }),
    record('end', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-14T15:30:59.999Z') }),
    record('before', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-13T14:59:59.999Z') }),
    record('after', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-14T15:31:00Z') }),
    record('day-after', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-15T15:00:00Z') }),
  ], asOf);
  assert.deepEqual(result.slips.map(fixtureIds), [['end'], ['start']]);
  const midnight = buildSlips(criteria({ dateTo: today, teamsMax: 1 }), [
    record('last-minute', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-13T20:59:59.999Z') }),
    record('next-eat-day', '2.00', 0.8, { kickoffAt: Date.parse('2026-10-13T21:00:00Z') }),
  ], asOf);
  assert.deepEqual(midnight.slips.map(fixtureIds), [['last-minute']]);
});

test('a zoned Builder interval includes intervening hours and the complete final minute', () => {
  const exact = parseSlipCriteria({ start: '2026-10-13T23:00', end: '2026-10-14T02:30', tz: 'America/New_York',
    markets: 'match-result', totalMin: '1.01', totalMax: '', teamsMax: '1', slips: '10' }, today);
  const saved = serializeSlipCriteria(exact);
  assert.deepEqual(parseSlipCriteria(saved, '2026-10-18'), exact);
  assert.equal(saved.has('dateFrom'), false);
  assert.equal(saved.has('timeFrom'), false);
  assert.deepEqual(slipCriteriaRange(exact).window, { startInclusive: Date.parse('2026-10-14T03:00:00Z'),
    endExclusive: Date.parse('2026-10-14T06:31:00Z') });
  const records = [
    ['before', '2026-10-14T02:59:59.999Z'], ['start', '2026-10-14T03:00:00Z'], ['midnight', '2026-10-14T04:00:00Z'],
    ['end', '2026-10-14T06:30:59.999Z'], ['after', '2026-10-14T06:31:00Z'],
  ].map(([id, at]) => record(id, '2.00', 0.8, { kickoffAt: Date.parse(at) }));
  const result = buildSlips(exact, records, asOf);
  assert.deepEqual(result.slips.flatMap(fixtureIds).sort(), ['end', 'midnight', 'start']);
});

test('continuous Builder intervals reject incomplete, mixed, reversed, excessive and nonexistent local ranges', () => {
  const interval = { start: '2026-03-08T01:45', end: '2026-03-08T03:30', tz: 'America/New_York' };
  for (const invalid of [{ start: undefined }, { start: '2026-03-08T02:30' }, { end: '2026-03-08T01:44' },
    { tz: 'Invalid/Zone' }, { end: '2026-04-08T03:30' }, { timeFrom: '01:45' }]) {
    assert.throws(() => parseSlipCriteria({ ...interval, ...invalid }, today), SlipCriteriaError);
  }
  const repeated = parseSlipCriteria({ start: '2026-11-01T01:30', end: '2026-11-01T01:30', tz: interval.tz }, today);
  assert.deepEqual(slipCriteriaRange(repeated).window, { startInclusive: Date.parse('2026-11-01T05:30:00Z'),
    endExclusive: Date.parse('2026-11-01T06:31:00Z') });
});

test('equal kickoff endpoints only admit the selected local minute, including its two repeated occurrences', () => {
  const input = parseSlipCriteria({ start: '2026-11-01T01:30', end: '2026-11-01T01:30', tz: 'America/New_York',
    markets: 'match-result', totalMin: '1.01', teamsMax: '1' }, today);
  const records = [
    ['before', '2026-11-01T05:29:59.999Z'], ['first', '2026-11-01T05:30:00Z'], ['between', '2026-11-01T06:00:00Z'],
    ['second', '2026-11-01T06:30:59.999Z'], ['after', '2026-11-01T06:31:00Z'],
  ].map(([id, at]) => record(id, '2.00', 0.8, { kickoffAt: Date.parse(at) }));
  assert.deepEqual(buildSlips(input, records, asOf).slips.flatMap(fixtureIds).sort(), ['first', 'second']);
});

test('small exhaustive oracle agrees with ranked exact two-pick combinations', () => {
  const records = [record('a', '1.41', 0.7), record('b', '2.07', 0.8), record('c', '1.93', 0.9), record('d', '2.14', 0.8), record('e', '1.52', 0.7)];
  const expected = [];
  for (let a = 0; a < records.length; a++) for (let b = a + 1; b < records.length; b++) {
    const product = BigInt(records[a].prices[0].price.replace('.', '')) * BigInt(records[b].prices[0].price.replace('.', ''));
    if (product < 300n * 100n || product > 420n * 100n) continue;
    expected.push({ ids: [records[a].fixtureId, records[b].fixtureId], product,
      average: (records[a].forecast.markets[0].market.selectedProbability + records[b].forecast.markets[0].market.selectedProbability) / 2 });
  }
  expected.sort((a, b) => b.average - a.average || (a.product > b.product ? -1 : a.product < b.product ? 1 : 0) || a.ids.join().localeCompare(b.ids.join()));
  const result = buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMin: 300, totalMax: 420 }), records, asOf);
  assert.deepEqual(result.slips.map(fixtureIds), expected.map((slip) => slip.ids)); assert.equal(result.searchLimited, false);
  assert.deepEqual(buildSlips(criteria({ teamsMin: 2, teamsMax: 2, totalMin: 300, totalMax: 420 }), [...records].reverse(), asOf), result);
});

test('bounded candidate and search budgets disclose limited results and remain deterministic', () => {
  const records = Array.from({ length: slipBuilderRules.maximumCandidates + 1 }, (_, index) => record(`fixture-${String(index).padStart(3, '0')}`));
  const result = buildSlips(criteria({ teamsMax: 1 }), records, asOf);
  assert.equal(result.searchLimited, true); assert.equal(result.qualifyingMatches, records.length); assert.equal(result.slips.length, 10);
  assert.deepEqual(buildSlips(criteria({ teamsMax: 1 }), [...records].reverse(), asOf), result);
  const impossible = buildSlips(criteria({ teamsMin: 4, teamsMax: 4, totalMin: 2000 }), records.slice(0, 60), asOf);
  assert.equal(impossible.searchLimited, false); assert.equal(impossible.slips.length, 0, 'exact price bounds prove the target is impossible');
  const boundedSearch = buildSlips(criteria({ teamsMin: 4, teamsMax: 4, totalMin: 1500 }), records.slice(0, 60), asOf);
  assert.equal(boundedSearch.searchLimited, true); assert.equal(boundedSearch.slips.length, 10);
  const retained = buildSlips(criteria({ teamsMin: 3, teamsMax: 3 }), records.slice(0, 60), asOf);
  assert.equal(retained.searchLimited, true); assert.equal(retained.slips.length, 10);
});

test('the candidate cap keeps one offer per fixture before retaining more picks from the same fixture', () => {
  const records = Array.from({ length: 300 }, (_, index) => {
    const fixture = record(`crowded-${index}`, '1.05', 0.6);
    return { ...fixture, selectionPrices: ['home-win', 'draw', 'away-win'].map(selection => ({ ...fixture.prices[0], selection })) };
  });
  const lowRanked = record('low-ranked', '2.00', 0.15, { prices: [] });
  const last = { ...lowRanked, selectionPrices: [{ ...records[0].prices[0], price: '2.00' }] };
  const result = buildSlips(criteria({ teamsMax: 1, totalMin: 200, totalMax: 200 }), [...records, last], asOf, undefined,
    { reserveCandidateFixtures: true });
  assert.equal(result.searchLimited, true);
  assert.equal(result.qualifyingMatches, 301);
  assert.deepEqual(result.slips.map(fixtureIds), [['low-ranked']]);
});

test('price reachability bounds remain safe when probability order puts the lowest odds first', () => {
  const result = buildSlips(criteria({ totalMin: 480, totalMax: 490, teamsMax: 2, slips: 1 }), [
    record('highest-probability', '1.20', 0.95), record('first-priced', '2.20', 0.7), record('second-priced', '2.20', 0.7),
  ], asOf);
  assert.equal(result.slips.length, 1);
  assert.deepEqual(fixtureIds(result.slips[0]), ['first-priced', 'second-priced']);
  assert.equal(result.slips[0].totalOdds, '4.84');
  assert.equal(result.searchLimited, false);
});
