import assert from 'node:assert/strict';
import test from 'node:test';
import { getFeedToday, resolveFeedDates, parseFeedQuery } from '../src/domain/feed-query.ts';
import { storedMatchFeedResponseSchema } from '../src/domain/match-feed.ts';
import { marketRules, validateMarketSnapshot } from '../src/domain/markets.ts';
import { buildSlips, defaultSlipCriteria, parseSlipCriteria } from '../src/domain/slip-builder.ts';
import { MatchFeedError } from '../src/server/matches/feed-error.ts';
import { readPublicSlipBuild } from '../src/server/slips/public-slips.ts';
import { createSlipBuildService, slipReadRules } from '../src/server/slips/slip-service.ts';
import { slipPricesFromBookmakers, storedSlipPricePools } from '../src/server/slips/price-read.ts';
import { liveRecord, now, today } from './helpers/live-refresh-fixtures.mjs';

const clock = { now: () => now }, token = 'a'.repeat(64);
function criteria(overrides = {}) {
  return { ...defaultSlipCriteria(today), dateTo: today, probMin: 50, oddsMin: 101, oddsMax: 100000,
    totalMin: 300, totalMax: 600, teamsMin: 2, teamsMax: 2, ...overrides };
}
function record(id, overrides = {}, homeProbability = 0.75) {
  const value = liveRecord({ fixtureId: id, kickoffAt: now + 3600000 });
  const snapshot = validateMarketSnapshot({ 'match-result': { source: 'ai', period: marketRules.period,
    probabilities: { 'home-win': homeProbability, draw: 0.1, 'away-win': Number((0.9 - homeProbability).toFixed(6)) } } });
  return { ...value, homeTeam: { id: `${id}-home`, name: `${id} home` }, awayTeam: { id: `${id}-away`, name: `${id} away` },
    forecast: { ...value.forecast, provisional: false, updateDelayed: false,
      markets: Object.values(snapshot.markets).filter(entry => entry.available)
        .map(entry => ({ market: entry.market, reasons: [], uncertainty: null })) },
    prices: [{ family: 'match-result', selection: 'home-win', price: '2.00', basis: 'bookmaker', retrievedAt: now - 1000, providerUpdatedAt: null }], ...overrides };
}
function page(parameters, records, overrides = {}) {
  const query = parseFeedQuery(parameters, { today }), range = resolveFeedDates(query, today), total = records.length;
  const totalPages = Math.ceil(total / query.pageSize), nextPage = query.page < totalPages ? query.page + 1 : null;
  const previousPage = query.page > 1 ? query.page - 1 : null;
  return storedMatchFeedResponseSchema.parse({ paginationVersion: token,
    records: records.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
    page: query.page, pageSize: query.pageSize, total, totalPages, nextPage, previousPage,
    links: { next: nextPage ? `/api/matches?page=${nextPage}` : null, previous: previousPage ? `/api/matches?page=${previousPage}` : null },
    asOf: now, today, range: { from: range.startDate, to: range.endDate, ...range.window }, state: total ? 'ready' : 'no-fixtures', message: null,
    coverage: { partial: false, knownFixtures: total, matchingWithMarket: total,
      dates: [{ date: today, status: 'complete', observedAt: now, authoritative: true }] }, run: null, ...overrides });
}
function service(read, overrides = {}) {
  return createSlipBuildService({ read, consume: async () => {}, providerOdds: true, clock, ...overrides });
}

test('qualified base picks use the requested probability range before display rounding', async () => {
  const records = [record('below', { kickoffAt: now + 5_400_000 }, 0.74999), record('boundary')];
  const reader = service(async parameters => page(parameters, records));
  const input = criteria({ probMin: 0, totalMin: 200, teamsMin: 1, teamsMax: 1, markets: ['match-result'] });
  const result = await reader.query(input);
  assert.equal(result.state, 'generated');
  assert.equal(result.data.qualifyingMatches, 2);
  assert.deepEqual(result.data.slips.map(slip => slip.selections.map(({ fixtureId, probability }) => [fixtureId, probability])),
    [[['boundary', 0.75]], [['below', 0.74999]]]);
  const belowDefault = await reader.query({ ...input, probMax: 74.999 });
  assert.equal(belowDefault.state, 'generated');
  assert.deepEqual(belowDefault.data.slips.map(slip => slip.selections[0].fixtureId), ['below']);
  for (const bounds of [{ probMin: 74.99, probMax: 74.998 }, { probMin: 75.001 }]) {
    const empty = await reader.query({ ...input, ...bounds });
    assert.equal(empty.state, 'no-qualifying');
    assert.deepEqual(empty.data.slips, []);
  }
});

test('combined filters without a verified joint model fail before cohort reads or budget charges', async () => {
  let reads = 0, consumes = 0;
  const read = async () => { reads++; throw new Error('No cohort read expected.'); };
  const consume = async () => { consumes++; };
  const model = { calibrationReference: 'synthetic-calibration', correlationReference: 'synthetic-correlation',
    validFrom: now - 1, validUntil: now + 1000, estimate: () => 0.5 };
  for (const jointModel of [null, { model, verifyModel: () => false }, { model: { ...model, validUntil: now }, verifyModel: () => true },
    { model, verifyModel: () => Promise.resolve(true) }, { model, verifyModel: () => { throw new Error('untrusted'); } }]) {
    const result = await service(read, { consume, jointModel }).query(criteria({ totalProbMin: 50 }));
    assert.equal(result.state, 'model-unavailable'); assert.equal(result.data, null);
  }
  assert.equal(reads, 0); assert.equal(consumes, 0);
});

test('custom service rechecks joint approval after the scan and after estimating without changing the mean', async () => {
  const records = [record('fixture-1'), record('fixture-2')];
  const model = { calibrationReference: 'synthetic-calibration', correlationReference: 'synthetic-correlation',
    validFrom: now - 1, validUntil: now + 1000, estimate: () => 0.5 };
  const input = criteria({ totalProbMin: 45, totalProbMax: 55 });
  const success = await service(async parameters => page(parameters, records), { jointModel: { model, verifyModel: () => true } }).query(input);
  assert.equal(success.state, 'generated'); assert.equal(success.data.slips[0].averageProbability, 0.75);
  assert.equal(success.data.jointProbabilities[success.data.slips[0].id], 0.5);
  let approved = true;
  const revokedWhileReading = await service(async parameters => { approved = false; return page(parameters, records); },
    { jointModel: { model, verifyModel: () => approved } }).query(input);
  assert.equal(revokedWhileReading.state, 'model-unavailable'); assert.equal(revokedWhileReading.data, null);
  approved = true;
  const revokedWhileEstimating = await service(async parameters => page(parameters, records), {
    jointModel: { model: { ...model, estimate: () => { approved = false; return 0.5; } }, verifyModel: () => approved },
  }).query(input);
  assert.equal(revokedWhileEstimating.state, 'model-unavailable'); assert.equal(revokedWhileEstimating.data, null);
  let ticks = 0;
  const expired = await service(async parameters => page(parameters, records), {
    clock: { now: () => ticks++ < 2 ? now : now + 1000 }, jointModel: { model, verifyModel: () => true },
  }).query(input);
  assert.equal(expired.state, 'model-unavailable'); assert.equal(expired.data, null);
});

test('disabled public odds policy makes no stored-price, database or rate-limit reads', async () => {
  let reads = 0, consumes = 0;
  const result = await service(async () => { reads++; throw new Error('should not read'); }, {
    providerOdds: false, consume: async () => { consumes++; throw new Error('should not consume'); },
  }).query(criteria());
  assert.equal(result.state, 'odds-unavailable'); assert.equal(result.data, null);
  assert.equal(reads, 0); assert.equal(consumes, 0);
  assert.equal((await readPublicSlipBuild(criteria(), clock)).state, 'odds-unavailable');
  // The odds policy is checked before the whole-slip estimate requirement.
  assert.equal((await readPublicSlipBuild(criteria({ totalProbMin: 50 }), clock)).state, 'odds-unavailable');
});

// Synthetic test evidence only: this model is never bound to the production service.
const jointModel = { calibrationReference: 'synthetic-test-calibration', correlationReference: 'synthetic-test-joint-outcomes',
  validFrom: now - 1000, validUntil: now + 60_000, estimate: selections => Math.min(...selections.map(item => item.probability)) - 0.05 * (selections.length - 1) };

test('whole-slip bounds without a current qualified model are unavailable before any read or limiter charge', async () => {
  for (const model of [null, { ...jointModel, validUntil: now }, undefined]) {
    let reads = 0, consumes = 0;
    const result = await service(async () => { reads++; throw new Error('should not read'); }, {
      consume: async () => { consumes++; }, ...(model === undefined ? {} : { jointModel: () => model ? { model, verifyModel: () => true } : null }) }).query(criteria({ totalProbMin: 50 }));
    assert.equal(result.state, 'model-unavailable'); assert.equal(result.data, null);
    assert.equal(reads, 0); assert.equal(consumes, 0);
  }
});

test('a current qualified model ranks and bounds custom builds with a separate whole-slip estimate', async () => {
  const records = [record('fixture-1'), record('fixture-2')], read = async parameters => page(parameters, records);
  const result = await service(read, { jointModel: () => ({ model: jointModel, verifyModel: () => true }) }).query(criteria({ totalProbMin: 65 }));
  assert.equal(result.state, 'generated'); assert.equal(result.data.excludedUnestimated, 0);
  assert.ok(result.data.slips.length > 0 && result.data.slips.every(slip => Math.abs(result.data.jointProbabilities[slip.id] - 0.7) < 1e-12));
  assert.equal(result.data.slips[0].averageProbability, 0.75);
  assert.equal((await service(read, { jointModel: () => ({ model: jointModel, verifyModel: () => true }) }).query(criteria({ totalProbMin: 71 }))).state, 'no-combinations');
});

test('a reviewed Builder estimate breaks equal probabilities by odds and then fewer selections', async () => {
  const records = [record('compact'), record('single-high'), record('pair-first', {}, 0.8), record('pair-second', {}, 0.8)];
  records[0].prices[0].price = '4.00';
  records[1].prices[0].price = '4.50';
  const model = { ...jointModel, estimate: () => 0.75 };
  const reader = service(async parameters => page(parameters, records), { jointModel: { model, verifyModel: () => true } });
  const input = criteria({ totalMin: 400, totalMax: 450, teamsMin: 1, slips: 3, reuse: true, markets: ['match-result'] });
  const result = await reader.query({ ...input, outcomes: { 'match-result': ['home-win'] } });
  assert.equal(result.state, 'generated');
  assert.deepEqual(result.data.slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId)),
    [['single-high'], ['compact'], ['pair-first', 'pair-second']]);
  const automatic = await reader.query(input);
  assert.deepEqual(automatic.data.slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId)),
    [['single-high'], ['compact'], ['pair-first', 'pair-second']]);
  assert.ok(automatic.data.slips.every(({ id }) => automatic.data.jointProbabilities[id] === 0.75));
});

test('a model expiring during the bounded read withholds the build', async () => {
  const run = (validUntil) => {
    let ticks = 0;
    return service(async parameters => page(parameters, [record('fixture-1'), record('fixture-2')]), {
      clock: { now: () => ticks++ === 0 ? now : now + 2000 }, jointModel: () => ({ model: { ...jointModel, validUntil }, verifyModel: () => true }) }).query(criteria());
  };
  const expired = await run(now + 1000);
  assert.equal(expired.state, 'model-unavailable'); assert.equal(expired.data, null);
  assert.equal((await run(now + 60_000)).state, 'generated');
});

test('an unavailable configured estimator fails closed; explicit builds never consult it', async () => {
  const records = [record('fixture-1'), record('fixture-2')], read = async parameters => page(parameters, records);
  const average = await service(read, { jointModel: () => { throw new Error('estimator unavailable'); } }).query(criteria());
  assert.equal(average.state, 'model-unavailable'); assert.equal(average.data, null);
  let resolutions = 0, builds = 0;
  const build = (...args) => { builds++; return buildSlips(...args); };
  const explicit = await service(read, { build, jointModel: () => { resolutions++; return { model: jointModel, verifyModel: () => true }; } }).query(criteria());
  assert.equal(explicit.state, 'generated'); assert.equal(builds, 1); assert.equal(resolutions, 0); assert.equal('joint' in explicit.data, false);
});

test('build uses one EAT stored cohort, all requested families, one budget charge and a final uncached probe', async () => {
  const records = [record('fixture-1'), record('fixture-2')], supplied = criteria({ markets: ['match-result', 'double-chance'], timeFrom: '12:00', timeTo: '16:00' });
  let reads = 0, consumes = 0;
  const result = await service(async (parameters, context, suppliedClock) => {
    reads++;
    const query = parseFeedQuery(parameters, { today, ...context });
    assert.deepEqual(query.markets, supplied.markets); assert.equal(query.status, 'scheduled');
    assert.deepEqual(query.time, { from: '12:00', to: '16:00', zone: 'Africa/Kampala' });
    assert.deepEqual(query.probability, { min: 0, max: 100 }); assert.equal(query.odds, null);
    assert.equal(query.picks, 'all'); assert.deepEqual(query.sort, { by: 'live-first', direction: 'desc' });
    assert.equal(query.pageSize, 100); assert.equal(context.locale, 'en'); assert.equal(suppliedClock.now(), now);
    return page(parameters, records);
  }, { consume: async () => { consumes++; } }).query(supplied);
  assert.equal(consumes, 1); assert.equal(reads, 2); assert.equal(result.state, 'generated');
  assert.equal(result.examined, 2); assert.equal(result.searchLimited, false);
  assert.equal(result.data.slips[0].totalOdds, '4.00'); assert.equal(result.data.slips[0].averageProbability, 0.75);
  assert.deepEqual(result.data.slips[0].selections[0].forecast, { cycleId: records[0].cycleId,
    revisionId: records[0].forecast.revisionId, publishedAt: records[0].forecast.publishedAt });
});

test('mixed goal-line filters send the exact extension and only the requested core families to the cohort', async () => {
  const fixtures = [record('core-first'), record('core-second')];
  const input = criteria({ markets: ['match-result', 'total-goals'],
    outcomes: { 'total-goals': ['under-3.5'] }, totalMin: 400, totalMax: 400 });
  const result = await service(undefined, { readCohort: async (parameters, context) => {
    assert.equal(parameters.get('market'), 'match-result');
    assert.deepEqual(context.additionalGoals, { keys: ['goal:full-time:totals:total:3.5:binary'], only: false });
    assert.equal(context.total15, undefined);
    const query = parseFeedQuery(parameters, { today, ...context });
    const range = resolveFeedDates(query, today);
    return { records: fixtures, selectionPrices: Object.fromEntries(fixtures.map(fixture => [fixture.fixtureId, fixture.prices])),
      asOf: now, today, range: { from: range.startDate, to: range.endDate, ...range.window }, partialCoverage: false, searchLimited: false };
  } }).query(input);
  assert.equal(result.state, 'generated');
  assert.equal(result.data.slips[0].totalOdds, '4.00');
});

test('a continuous Build reads the exact zoned cohort when its browsing day differs from EAT', async () => {
  const asOf = Date.parse('2026-11-10T22:30:00Z'), reportingDay = '2026-11-11';
  const input = parseSlipCriteria({ start: '2026-11-10T20:00', end: '2026-11-11T00:30', tz: 'America/New_York',
    markets: 'match-result', totalMin: '1.01', totalMax: '', teamsMax: '1' }, reportingDay);
  const fixture = record('zoned-match', { kickoffAt: Date.parse('2026-11-11T04:00:00Z') }, 0.80);
  const candidate = { ...fixture, forecast: { ...fixture.forecast, publishedAt: asOf - 60_000 },
    prices: fixture.prices.map(price => ({ ...price, retrievedAt: asOf - 1000 })) };
  let reads = 0;
  const result = await createSlipBuildService({ providerOdds: true, consume: async () => {}, clock: { now: () => asOf },
    readCohort: async (parameters, context, pinnedClock) => {
      reads++;
      assert.equal(pinnedClock.now(), asOf);
      assert.equal(parameters.has('from'), false); assert.equal(parameters.has('timeFrom'), false);
      const query = parseFeedQuery(parameters, { today: reportingDay, ...context });
      assert.deepEqual(query.interval, { from: input.interval.from, to: input.interval.to });
      assert.equal(query.zone, input.interval.zone);
      const browsingDay = getFeedToday(query, asOf), range = resolveFeedDates(query, browsingDay);
      assert.equal(browsingDay, '2026-11-10');
      assert.deepEqual(range.window, { startInclusive: Date.parse('2026-11-11T01:00:00Z'), endExclusive: Date.parse('2026-11-11T05:31:00Z') });
      return { records: [candidate], selectionPrices: { [candidate.fixtureId]: candidate.prices }, asOf, today: browsingDay,
        range: { from: range.startDate, to: range.endDate, ...range.window }, searchLimited: false, partialCoverage: false };
    },
  }).query(input);
  assert.equal(reads, 1);
  assert.equal(result.state, 'generated');
  assert.equal(result.data.slips[0].selections[0].fixtureId, candidate.fixtureId);
});

test('manual builds group overnight fixtures without a hard kickoff span', async () => {
  const input = parseSlipCriteria({ start: `${today}T22:00`, end: '2026-10-10T06:00', tz: 'Africa/Kampala',
    markets: 'match-result', 'picks.match-result': 'home-win', probMin: '50', totalMin: '3.00', totalMax: '6.00',
    teamsMin: '2', teamsMax: '2', slips: '2', reuse: '0' }, today);
  const first = record('before-midnight', { kickoffAt: Date.parse(`${today}T23:15:00+03:00`) });
  const second = record('after-midnight', { kickoffAt: Date.parse('2026-10-10T01:15:00+03:00') });
  const third = record('early-morning', { kickoffAt: Date.parse('2026-10-10T04:00:00+03:00') });
  const fourth = record('before-dawn', { kickoffAt: Date.parse('2026-10-10T05:45:00+03:00') });
  const build = (records) => service(undefined, { readCohort: async (parameters, context) => {
    const query = parseFeedQuery(parameters, { today, ...context });
    assert.deepEqual(query.sort, { by: 'live-first', direction: 'desc' });
    const range = resolveFeedDates(query, today);
    return { records, asOf: now, today, range: { from: range.startDate, to: range.endDate, ...range.window },
      selectionPrices: Object.fromEntries(records.map((fixture) => [fixture.fixtureId, fixture.prices])),
      partialCoverage: false, searchLimited: false };
  } }).query(input);

  const laterAfterMidnight = { ...second, kickoffAt: second.kickoffAt + 25 * 60_000 };
  const result = await build([fourth, third, laterAfterMidnight, first]);
  assert.equal(result.state, 'generated');
  assert.equal(result.data.qualifyingMatches, 4);
  assert.deepEqual(result.data.slips.map(slip => slip.selections.map(leg => leg.fixtureId)),
    [[first.fixtureId, second.fixtureId], [third.fixtureId, fourth.fixtureId]]);
  assert.equal(result.searchLimited, false);
});

test('an unchanged quote cannot conceal a source revision changing during the final cohort probe', async () => {
  const records = [record('fixture-1'), record('fixture-2')];
  let reads = 0;
  const result = await service(async parameters => {
    reads++;
    const changed = reads === 1 ? records : records.map(value => ({ ...value, forecast: { ...value.forecast, revisionId: 'replacement-revision' } }));
    return page(parameters, changed);
  }).query(criteria());
  assert.equal(result.state, 'data-unavailable'); assert.equal(result.data, null);
});

test('blank kickoff times are omitted from feed queries and per-selection criteria decide qualification', async () => {
  let reads = 0;
  const records = [record('fixture-1'), record('fixture-2')];
  const result = await service(async (parameters) => {
    reads++; assert.equal(parameters.has('timeFrom'), false); assert.equal(parameters.has('timeTo'), false); assert.equal(parameters.has('tz'), false);
    return page(parameters, records);
  }).query(criteria({ oddsMin: 210 }));
  assert.equal(reads, 2); assert.equal(result.state, 'odds-unavailable'); assert.equal(result.data.slips.length, 0);
  const noCombination = await service(async (parameters) => page(parameters, records)).query(criteria({ totalMin: 500, totalMax: 600 }));
  assert.equal(noCombination.state, 'no-combinations'); assert.equal(noCombination.data.qualifyingMatches, 2);
});

test('bounded pagination marks a truncated cohort explicitly and does not scan beyond 500 records', async () => {
  const records = Array.from({ length: slipReadRules.maximumRecords + 1 }, (_, index) => record(`fixture-${index}`, { prices: [] })), visited = [];
  const result = await service(async (parameters) => {
    visited.push(Number(parameters.get('page'))); return page(parameters, records);
  }).query(criteria());
  assert.deepEqual(visited, [1, 2, 3, 4, 5, 1, 2, 3, 4, 5]); assert.equal(result.examined, 500);
  assert.equal(result.searchLimited, true); assert.equal(result.state, 'odds-unavailable');
});

test('changed cohorts, overlapping pages and stale or malformed page envelopes fail atomically', async () => {
  const records = Array.from({ length: 101 }, (_, index) => record(`fixture-${index}`, { prices: [] }));
  for (const kind of ['version', 'total', 'overlap', 'null-version', 'as-of', 'range', 'page-size', 'final-probe']) {
    let reads = 0;
    const result = await service(async (parameters) => {
      reads++; const response = page(parameters, records), number = Number(parameters.get('page'));
      if (kind === 'version' && number === 2) return { ...response, paginationVersion: 'b'.repeat(64) };
      if (kind === 'total' && number === 2) return page(parameters, records.slice(0, 100));
      if (kind === 'overlap' && number === 2) return { ...response, records: [records[0]] };
      if (kind === 'null-version') return { ...response, paginationVersion: null };
      if (kind === 'as-of') return { ...response, asOf: now - 1 };
      if (kind === 'range') return { ...response, range: { ...response.range, from: '2026-10-10' } };
      if (kind === 'page-size') return { ...response, pageSize: 99 };
      if (kind === 'final-probe' && reads === 3) return { ...response, records: response.records.map(value => ({ ...value, dataVersion: '10' })) };
      return response;
    }).query(criteria());
    assert.equal(result.state, 'data-unavailable', kind); assert.equal(result.data, null, kind); assert.equal(result.examined, 0, kind);
  }
});

test('matches entering kickoff cutoff during the scan are excluded at completion', async () => {
  const records = [record('fixture-1', { kickoffAt: now + 330000 }), record('fixture-2', { kickoffAt: now + 330000 })];
  let ticks = 0;
  const result = await service(async (parameters) => page(parameters, records), {
    clock: { now: () => ticks++ === 0 ? now : now + 60000 },
  }).query(criteria());
  assert.equal(result.state, 'no-qualifying'); assert.equal(result.asOf, now + 60000); assert.equal(result.examined, 2);
});

test('a build crossing kickoff cutoff during combination search withholds stale results', async () => {
  const records = [record('fixture-1', { kickoffAt: now + 330000 }), record('fixture-2', { kickoffAt: now + 330000 })];
  let ticks = 0;
  const result = await service(async parameters => page(parameters, records), {
    clock: { now: () => ticks++ < 2 ? now : now + 30000 },
  }).query(criteria());
  assert.equal(result.state, 'data-unavailable');
  assert.equal(result.data, null);
});

test('a later-page progress flag change is rejected even when the pagination generation is unchanged', async () => {
  const records = Array.from({ length: 101 }, (_, index) => record(`fixture-${index}`, { prices: [] }));
  let reads = 0;
  const result = await service(async (parameters) => {
    reads++; const response = page(parameters, records);
    return reads === 4 ? { ...response, records: response.records.map(value => ({ ...value,
      update: { ...value.update, prediction: 'delayed' },
    })) } : response;
  }).query(criteria());
  assert.equal(reads, 4); assert.equal(result.state, 'data-unavailable'); assert.equal(result.data, null);
});

test('clock rollback or EAT day rollover during a build requires a new coherent request', async () => {
  for (const completedAt of [now - 1, now + 86400000]) {
    let ticks = 0;
    const result = await service(async (parameters) => page(parameters, [record('fixture-1'), record('fixture-2')]), {
      clock: { now: () => ticks++ === 0 ? now : completedAt },
    }).query(criteria());
    assert.equal(result.state, 'data-unavailable'); assert.equal(result.data, null);
  }
});

test('source coverage stays visible and unavailable coverage does not masquerade as an empty cohort', async () => {
  const coverage = { partial: true, knownFixtures: 2, matchingWithMarket: 2,
    dates: [{ date: today, status: 'partial', observedAt: now, authoritative: false }] };
  const result = await service(async (parameters) => page(parameters, [record('fixture-1'), record('fixture-2')], { coverage })).query(criteria());
  assert.equal(result.state, 'generated'); assert.equal(result.partialCoverage, true);
  const unavailable = await service(async (parameters) => page(parameters, [], {
    state: 'data-unavailable', coverage: { ...coverage, knownFixtures: 0, matchingWithMarket: 0 },
  })).query(criteria());
  assert.equal(unavailable.state, 'data-unavailable'); assert.equal(unavailable.data, null);
});

test('outages and rate-limit refusal remain distinct and never expose private diagnostics', async () => {
  for (const failure of [new Error('mysql://private-password'), new MatchFeedError('rate-limited', 11)]) {
    const result = await service(async () => { throw failure; }).query(criteria());
    assert.equal(result.state, failure instanceof MatchFeedError ? 'rate-limited' : 'data-unavailable');
    assert.equal(result.data, null); assert.doesNotMatch(JSON.stringify(result), /private-password|mysql:/);
    assert.equal(result.retryAfterSeconds, failure instanceof MatchFeedError ? 11 : null);
  }
  let reads = 0;
  const result = await service(async () => { reads++; }, { consume: async () => { throw new MatchFeedError('rate-limited', 7); } }).query(criteria());
  assert.equal(result.state, 'rate-limited'); assert.equal(reads, 0); assert.equal(result.retryAfterSeconds, 7);
});

function alternativeRecord(id, source = 'ai') {
  const value = record(id), snapshot = validateMarketSnapshot({ 'match-result': { source, period: marketRules.period,
    probabilities: { 'home-win': 0.72, draw: 0.13, 'away-win': 0.15 } } });
  return { ...value, forecast: { ...value.forecast, markets: Object.values(snapshot.markets).filter(entry => entry.available)
    .map(entry => ({ market: entry.market, reasons: [], uncertainty: null })) },
    prices: [{ ...value.prices[0], family: 'double-chance', selection: 'home-or-away', price: '1.30' }] };
}
function alternativePrices() {
  return [['home-or-draw', '2.00'], ['away-or-draw', '3.00'], ['home-or-away', '1.30']].map(([selection, price]) => ({
    family: 'double-chance', selection, price, basis: 'bookmaker', retrievedAt: now - 1000, providerUpdatedAt: null,
  }));
}

test('manual alternatives use the own published outcome probability and supplementary approved price', async () => {
  const records = [alternativeRecord('fixture-1'), alternativeRecord('fixture-2')];
  const reader = async parameters => ({ feed: page(parameters, records),
    selectionPrices: Object.fromEntries(records.map(value => [value.fixtureId, alternativePrices()])) });
  const result = await service(reader).query(criteria({ markets: ['double-chance'], probMin: 0,
    outcomes: { 'double-chance': ['home-or-draw'] } }));
  assert.equal(result.state, 'generated'); assert.equal(result.data.slips[0].averageProbability, 0.85);
  assert.equal(result.data.slips[0].totalOdds, '4.00');
  assert.ok(result.data.slips[0].selections.every(value => value.selection === 'home-or-draw' && value.probability === 0.85 && value.odds === '2.00'));
  assert.ok(records.every(value => value.forecast.markets.find(item => item.market.family === 'double-chance').market.selection === 'home-or-away'));
  const automatic = await service(reader).query(criteria({ markets: ['double-chance'], probMin: 0, totalMin: 101 }));
  assert.equal(automatic.data.slips[0].averageProbability, 0.87);
  assert.ok(automatic.data.slips[0].selections.every(value => value.selection === 'home-or-away'));
});

test('custom slips filter the displayed exact price before building and preserve the bookmaker', async () => {
  for (const source of ['api-football', 'local-engine', 'ai']) {
    const value = alternativeRecord('fixture-1', source);
    const fixture = { ...value, forecast: { ...value.forecast, provisional: true } };
    const selected = alternativePrices()[0];
    const selectionPrices = { [fixture.fixtureId]: [
      { ...selected, price: '2.001', bookmaker: { id: 8, name: 'Outside bounds' } },
      { ...selected, price: '1.9905', bookmaker: { id: 6, name: 'Second book' } },
      { ...selected, price: '1.9989', bookmaker: { id: 2, name: 'Best book' } },
    ] };
    const read = async parameters => ({ feed: page(parameters, [fixture]), selectionPrices });
    const input = criteria({ markets: ['double-chance'], outcomes: { 'double-chance': ['home-or-draw'] }, probMin: 0,
      oddsMax: 200, totalMin: 101, totalMax: 300, teamsMin: 1, teamsMax: 1 });
    assert.equal((await service(read).query(input)).state, 'no-qualifying');
    const result = await service(read).query({ ...input, oddsMax: 201 });
    if (source === 'ai') {
      assert.equal(result.state, 'no-qualifying');
      continue;
    }
    assert.equal(result.state, 'generated');
    assert.equal(result.data.slips[0].selections[0].odds, '2.001');
    assert.deepEqual(result.data.slips[0].selections[0].bookmaker, { id: 8, name: 'Outside bounds' });
    assert.equal(result.data.slips[0].selections[0].probability, 0.85);
    const reviewed = await service(read, { jointModel: { model: jointModel, verifyModel: () => true } }).query(input);
    assert.equal(reviewed.state, 'no-qualifying');
  }
});

test('stored generation meets all custom limits when the recommended pick does not qualify', async () => {
  const records = ['fixture-1', 'fixture-2', 'fixture-3', 'fixture-4'].map((id, index) => {
    const value = alternativeRecord(id);
    return { ...value, kickoffAt: value.kickoffAt + Math.floor(index / 2) * 1_800_000,
      forecast: { ...value.forecast, recommendation: { status: 'selected', selected: {
      family: 'double-chance', selection: 'home-or-away', probability: 0.87, source: 'ai', period: marketRules.period, line: null,
    } } } };
  });
  const original = structuredClone(records);
  let consumes = 0;
  const result = await service(async parameters => ({ feed: page(parameters, records),
    selectionPrices: Object.fromEntries(records.map(value => [value.fixtureId, alternativePrices()])) }),
  { consume: async () => { consumes++; } }).query(criteria({ markets: ['double-chance'],
    oddsMin: 150, oddsMax: 250, probMin: 80, probMax: 86, totalMin: 400, totalMax: 400,
    teamsMin: 2, teamsMax: 2, slips: 2, reuse: false }));
  assert.equal(result.state, 'generated');
  assert.equal(result.data.slips.length, 2);
  assert.equal(consumes, 1);
  const selections = result.data.slips.flatMap(slip => {
    assert.equal(slip.selections.length, 2);
    assert.equal(slip.totalOdds, '4.00');
    return slip.selections;
  });
  assert.equal(new Set(selections.map(selection => selection.fixtureId)).size, 4);
  assert.ok(selections.every(selection => selection.family === 'double-chance' && selection.selection === 'home-or-draw'
    && selection.odds === '2.00' && selection.probability === 0.85));
  assert.deepEqual(records, original);
});

test('exact and ranged totals use only displayed prices without duplicating the same picks', async () => {
  const records = ['a', 'b', 'c'].map(id => alternativeRecord(id));
  const selectionPrices = Object.fromEntries(records.map(value => [value.fixtureId, [
    { ...alternativePrices()[0], price: '2.10', bookmaker: { id: 4, name: 'First book' } },
    { ...alternativePrices()[0], price: '2.00', bookmaker: { id: 3, name: 'Second book' } },
  ]]));
  const read = async parameters => ({ feed: page(parameters, records), selectionPrices });
  const reader = service(read), reviewed = service(read, { jointModel: { model: jointModel, verifyModel: () => true } });
  const input = criteria({ markets: ['double-chance'], outcomes: { 'double-chance': ['home-or-draw'] },
    oddsMin: 200, oddsMax: 210, totalMin: 441, totalMax: 441, slips: 20, reuse: true });
  const original = structuredClone({ records, selectionPrices });
  const [exact, separate, ranged, withModel] = await Promise.all([
    reader.query(input), reader.query({ ...input, reuse: false }), reader.query({ ...input, totalMin: 400, totalMax: 450 }),
    reviewed.query({ ...input, totalProbMin: 75 }),
  ]);
  assert.equal(exact.state, 'generated');
  assert.equal(exact.data.slips.length, 3);
  assert.ok(exact.data.slips.every(slip => slip.totalOdds === '4.41' && slip.selections.every(item => item.bookmaker.id === 4)));
  assert.equal(separate.data.slips.length, 1);
  assert.equal(ranged.data.slips.length, 3);
  assert.ok(ranged.data.slips.every(slip => slip.totalOdds === '4.41' && slip.selections.every(item => item.selection === 'home-or-draw')));
  assert.equal(withModel.state, 'generated');
  assert.deepEqual(withModel.data.slips, exact.data.slips);
  assert.equal(Object.keys(withModel.data.jointProbabilities).length, 3);
  assert.equal((await reader.query({ ...input, totalMin: 400, totalMax: 420 })).state, 'no-combinations');
  assert.deepEqual({ records, selectionPrices }, original);
});

test('all requested manual slips may share a qualifying match when reuse is enabled', async () => {
  const records = [record('anchor'), record('first'), record('second'), record('third')];
  records[0].prices[0].price = '3.00';
  const reader = service(async parameters => page(parameters, records));
  const input = criteria({ totalMin: 600, totalMax: 600, slips: 3, markets: ['match-result'], outcomes: { 'match-result': ['home-win'] } });
  const [first, separate, second] = await Promise.all([
    reader.query({ ...input, reuse: true }), reader.query(input), reader.query({ ...input, reuse: true }),
  ]);
  assert.equal(first.data.slips.length, 3);
  assert.ok(first.data.slips.every(slip => slip.selections.length === 2 && slip.selections.some(item => item.fixtureId === 'anchor')));
  assert.equal(separate.data.slips.length, 1);
  assert.deepEqual(second.data.slips, first.data.slips);
});

test('supplementary price-pool drift or a future observation rejects the entire build', async () => {
  const records = [alternativeRecord('fixture-1'), alternativeRecord('fixture-2')];
  for (const kind of ['drift', 'future']) {
    let reads = 0;
    const result = await service(async parameters => {
      reads++; const prices = alternativePrices();
      if (kind === 'future') prices[0].retrievedAt = now + 1;
      if (kind === 'drift' && reads === 2) prices[0].price = '2.10';
      return { feed: page(parameters, records), selectionPrices: Object.fromEntries(records.map(value => [value.fixtureId, prices])) };
    }).query(criteria({ markets: ['double-chance'], probMin: 0, outcomes: { 'double-chance': ['home-or-draw'] } }));
    assert.equal(result.state, 'data-unavailable', kind); assert.equal(result.data, null); assert.equal(result.examined, 0);
  }
});

test('reviewed price pools batch current primary quotes and supplement only complete published groups', async () => {
  let reads = 0;
  const source = record('fixture-1');
  const at = new Date(now - 1000), rows = [
    ['match-result', 'home-win', 200], ['match-result', 'draw', 300], ['match-result', 'away-win', 400],
    ['double-chance', 'home-or-draw', 150], ['both-teams-to-score', 'yes', 180], ['both-teams-to-score', 'no', 220],
  ].map(([marketKey, selection, displayHundredths]) => ({ marketKey, selection, displayHundredths, priceDecimal: (displayHundredths / 100).toFixed(4),
    basis: 'bookmaker', impliedProbability: '0.5', overround: '1.1', method: 'proportional-v1', snapshotId: 'synthetic-snapshot',
    fixtureId: source.fixtureId, kickoff: new Date(source.kickoffAt), checkedAt: at,
    retrievedAt: new Date(now - 2000), providerUpdatedAt: null, bookmakerExternalId: 'private-identifier' }));
  const tx = { $queryRaw: async ({ sql, values }) => {
    reads++;
    assert.match(sql, /s\.withdrawnAt IS NULL/);
    assert.match(sql, /LEAST\(p\.retrievedAt,COALESCE\(p\.providerUpdatedAt,p\.retrievedAt\)\) BETWEEN/);
    assert.ok(values.includes(source.fixtureId));
    return rows;
  } };
  const disabled = await storedSlipPricePools(tx, [source], now, { enabled: false, primaryBookmakerOnly: true });
  assert.deepEqual(disabled, { 'fixture-1': [] }); assert.equal(reads, 0);
  const enabled = await storedSlipPricePools(tx, [source], now, { enabled: true, primaryBookmakerOnly: true });
  assert.equal(reads, 1); assert.deepEqual(enabled['fixture-1'].map(price => price.selection), ['home-win', 'draw', 'away-win']);
  assert.ok(enabled['fixture-1'].every(price => price.family === 'match-result'));
  assert.doesNotMatch(JSON.stringify(enabled), /private-identifier|bookmakerExternalId|impliedProbability|overround|snapshotId/);
  rows[1].snapshotId = 'different-snapshot';
  assert.deepEqual((await storedSlipPricePools(tx, [source], now, { enabled: true, primaryBookmakerOnly: true }))['fixture-1']
    .map(({ selection }) => selection), ['home-win']);
});

test('reviewed price pools ignore old publication quotes and require the current fixture kickoff', async () => {
  const source = record('fixture-1', { prices: [{ family: 'match-result', selection: 'home-win', price: '1.80', basis: 'bookmaker',
    retrievedAt: now - 2000, providerUpdatedAt: null }] });
  const settings = { enabled: true, primaryBookmakerOnly: true };
  assert.deepEqual(await storedSlipPricePools({ $queryRaw: async () => [] }, [source], now, settings), { 'fixture-1': [] });
  const rows = [['home-win', 210], ['draw', 300], ['away-win', 400]].map(([selection, displayHundredths]) => ({
    marketKey: 'match-result', selection, displayHundredths, priceDecimal: (displayHundredths / 100).toFixed(4), basis: 'bookmaker', impliedProbability: '0.5', overround: '1.1',
    method: 'proportional-v1', snapshotId: 'complete-snapshot', retrievedAt: new Date(now - 2000), providerUpdatedAt: null,
    fixtureId: source.fixtureId, kickoff: new Date(source.kickoffAt), checkedAt: new Date(now - 1000),
  }));
  const prices = await storedSlipPricePools({ $queryRaw: async () => rows }, [source], now, settings);
  assert.equal(prices['fixture-1'].length, 3); assert.equal(prices['fixture-1'].find(price => price.selection === 'home-win').price, '2.10');
  assert.equal(prices['fixture-1'].find(price => price.selection === 'home-win').retrievedAt, now - 1000);
  assert.deepEqual(await storedSlipPricePools({ $queryRaw: async () => rows }, [{ ...source, kickoffAt: source.kickoffAt + 1 }], now, settings),
    { 'fixture-1': [] });
  assert.deepEqual(await storedSlipPricePools({ $queryRaw: async () => rows }, [source], now, { ...settings, enabled: false }), { 'fixture-1': [] });
});

test('custom slip pools expose partial Double Chance quotes across books without stale recommendation prices', () => {
  const fixture = alternativeRecord('fixture-1', 'api-football');
  const current = { fixtureId: fixture.fixtureId, kickoffAt: fixture.kickoffAt, checkedAt: now - 200, primaryBookmakerId: 8, bookmakers: [
    { bookmakerId: 8, bookmakerName: 'Primary book', offers: [
      { betId: 12, betName: 'Double Chance', values: [{ label: 'Home/Draw', odd: '1.9019' }], providerUpdatedAt: now - 1000 },
      { betId: 5, betName: 'Goals Over/Under', values: [{ label: 'Over 1.5', odd: '1.12' }], providerUpdatedAt: null },
    ] },
    { bookmakerId: 2, bookmakerName: 'Other book', offers: [
      { betId: 12, betName: 'Double Chance', values: [{ label: 'Home/Draw', odd: '2.10' }, { label: 'Home/Away', odd: '1.50' },
        { label: 'Home/Away', odd: '1.51' }], providerUpdatedAt: null },
    ] },
  ] };
  const prices = slipPricesFromBookmakers(fixture, current);
  assert.deepEqual(prices.map(({ family, selection, price, bookmaker }) => [family, selection, price, bookmaker.id]), [
    ['double-chance', 'home-or-draw', '2.10', 2],
  ]);
  assert.deepEqual(slipPricesFromBookmakers(fixture, { ...current, kickoffAt: current.kickoffAt + 1000 }), []);
});

test('Build Slips chooses the earliest qualifying half-hour window', async () => {
  const early = record('earlier', { kickoffAt: now + 1_800_000 }, 0.65);
  const late = record('later', { kickoffAt: now + 3_600_000 }, 0.8);
  const result = await service(async parameters => page(parameters, [late, early])).query(criteria({
    markets: ['match-result'], totalMin: 200, totalMax: 200, teamsMin: 1, teamsMax: 1, slips: 1,
  }));
  assert.equal(result.state, 'generated');
  assert.equal(result.data.slips[0].selections[0].fixtureId, 'earlier');
});

test('Automatic Builder ranks each qualifying window and re-evaluates unused fixtures', async () => {
  const minute = 60_000, halfHour = 30 * minute, start = Math.ceil((now + halfHour) / halfHour) * halfHour;
  const at = (id, offset, probability, price) => {
    const fixture = record(id, { kickoffAt: start + offset * minute }, probability);
    return { ...fixture, prices: fixture.prices.map(quote => ({ ...quote, price })) };
  };
  const records = [
    at('d', 20, 0.7, '2.40'), at('b', 10, 0.7, '2.20'),
    at('c', 15, 0.8, '2.00'), at('a', 5, 0.85, '1.60'),
    at('later-2', 45, 0.88, '2.00'), at('later-1', 35, 0.89, '2.00'),
  ];
  const reader = service(async parameters => page(parameters, records));
  const input = criteria({ markets: ['match-result'], totalMin: 310, totalMax: 479, slips: 2, reuse: false });
  const [disjoint, reuse, three] = await Promise.all([
    reader.query(input), reader.query({ ...input, reuse: true }), reader.query({ ...input, slips: 3 }),
  ]);
  const pairs = result => {
    assert.equal(result.state, 'generated');
    return result.data.slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId));
  };
  assert.deepEqual(pairs(disjoint), [['a', 'c'], ['b', 'later-1']]);
  assert.deepEqual(pairs(reuse), [['a', 'c'], ['a', 'd']]);
  assert.deepEqual(pairs(three).slice(0, 2), pairs(disjoint));
  assert.deepEqual(pairs(three), pairs(disjoint));
  assert.equal(new Set(pairs(three).flat()).size, 4);
});

test('Automatic Builder progressively extends windows and maximizes use of eligible disjoint fixtures', async () => {
  const minute = 60_000, halfHour = 30 * minute, start = Math.ceil((now + halfHour) / halfHour) * halfHour;
  const at = (id, offset, probability) => record(id, { kickoffAt: start + offset * minute }, probability);
  const records = [
    at('distant', 185, 0.88), at('later-partner', 75, 0.88), at('same-second', 10, 0.68),
    at('borrowed', 65, 0.89), at('isolated', 125, 0.88), at('same-first', 5, 0.69), at('mixed-first', 35, 0.87),
  ];
  const reader = service(async parameters => page(parameters, records));
  const input = criteria({ markets: ['match-result'], totalMin: 400, totalMax: 400, slips: 8 });
  const [disjoint, reuse] = await Promise.all([reader.query(input), reader.query({ ...input, reuse: true })]);
  const pairs = result => result.data.slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId));
  assert.equal(disjoint.state, 'generated');
  assert.equal(disjoint.data.qualifyingMatches, records.length);
  assert.deepEqual(pairs(disjoint), [['same-first', 'same-second'], ['mixed-first', 'borrowed'], ['later-partner', 'isolated']]);
  const reused = pairs(reuse);
  assert.equal(reused.length, 8);
  assert.equal(new Set(reused.map(pair => pair.join('|'))).size, reused.length);
  assert.ok(reused.flat().length > new Set(reused.flat()).size);
});

test('Automatic Builder ranks probability before closeness across viable combinations in a window', async () => {
  const minute = 60_000, halfHour = 30 * minute, start = Math.ceil((now + halfHour) / halfHour) * halfHour;
  const at = (id, offset, probability) => record(id, { kickoffAt: start + offset * minute }, probability);
  const records = [at('early-anchor', 5, 0.7), at('first-local', 10, 0.89), at('second-local', 20, 0.88), at('next', 35, 0.8)];
  const result = await service(async parameters => page(parameters, records)).query(criteria({
    markets: ['match-result'], totalMin: 400, totalMax: 400, slips: 2, reuse: false,
  }));
  assert.equal(result.state, 'generated');
  assert.deepEqual(result.data.slips.map(({ selections }) => selections.map(({ fixtureId }) => fixtureId)),
    [['first-local', 'second-local'], ['early-anchor', 'next']]);
});
