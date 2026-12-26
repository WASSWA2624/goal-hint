import assert from 'node:assert/strict';
import test from 'node:test';
import { addReportingDays, getReportingDayBounds } from '../src/domain/calendar.ts';
import { bestSlipOddsBands } from '../src/domain/best-slip-odds-bands.ts';
import { bestSlipFixtureWindow, bestSlipPublicationHour, bestSlipPublicationIntervalMs, rollingStagedSlipKickoffAnchor } from '../src/domain/best-slip-publication-hour.ts';
import { bestSlipViews } from '../src/domain/best-slips.ts';
import { preMatchBatchForecastDeadline, preMatchBatchSlipPlanDeadline, preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { gateBestSlips } from '../src/server/slips/best-slips.ts';
import { createPublishedSlips, parsePublishedSlipHistoryQuery, slipPublicationIdentity } from '../src/server/slips/published-slips.ts';
import { createDailySlipPublisher, runDailySlipPublisher } from '../src/server/slips/daily-slip-publication.ts';
import { activateBestSlipPlan, runPreMatchSlipPublisher } from '../src/server/slips/staged-best-slip-plan.ts';
import { preMatchBatchStageEnvelope } from '../src/server/football/pre-match-batch-job.ts';
import { durableJobId } from '../src/server/jobs/job-input.ts';
import { today } from './helpers/live-refresh-fixtures.mjs';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';
import { parseDecimalOdds } from '../src/domain/odds.ts';

const now = getReportingDayBounds(today).startInclusive;
const model = { calibrationReference: 'synthetic-calibration', correlationReference: 'synthetic-correlation',
  validFrom: now - 1000, validUntil: now + 86_400_000, estimate: () => 0.75 };
const fixtureId = (last) => `10000000-0000-4000-8000-${String(last).padStart(12, '0')}`;
function slip(last = 1) {
  return { id: `original-${last}`, totalOdds: '4.00', oddsBasis: 'bookmaker', averageProbability: 0.75, estimatedProbability: 0.75,
    selections: [pricedEditorialSelection(last, { cycleId: fixtureId(90), revisionId: fixtureId(91), at: now + 900, kickoffAt: bestSlipFixtureWindow(today).startInclusive })] };
}
const priceSelection = (selection, odds) => ({ ...selection, odds, offer: { ...selection.offer, decimal: parseDecimalOdds(odds).text } });
function fixture(overrides = {}) {
  const parents = [], batches = [], rows = [], legs = [], combinations = [], bound = [], outcomes = new Map(), fixtureCompletion = new Map(), fixtureStatuses = new Map();
  const currentKickoffs = new Map();
  let at = now, corrupted = false, ignored = false, normalized = false, afterMembership = () => {};
  const databaseSnapshot = json => {
    const snapshot = JSON.parse(json);
    if (normalized) snapshot.estimatedProbability -= Number.EPSILON;
    return snapshot;
  };
  const statement = (query, values) => Array.isArray(query) ? { text: query.join('?'), values } : { text: query.sql, values: query.values };
  const tx = {
    dailySlipPublication: { async findUnique({ where }) { return parents.find(row => +row.eatDate === +where.eatDate) ?? null; } },
    publishedSlipLeg: { async createMany({ data }) { legs.push(...data); afterMembership(); },
      async findMany({ where }) { return legs.filter(leg => where.slipId.in.includes(leg.slipId)); } },
    async $queryRaw(query, ...values) {
      const sql = statement(query, values);
      if (sql.text.startsWith('SELECT UTC_TIMESTAMP')) return [{ at: new Date(at) }];
      if (sql.text.includes('SELECT JSON_EXTRACT')) return [{ snapshot: databaseSnapshot(sql.values[0]) }];
      if (sql.text.includes('FROM FootballFixture')) return sql.values.map(id => ({ id }));
      if (sql.text.includes('FROM FixtureOddsState')) return sql.values.map(fixtureId => ({ fixtureId }));
      if (sql.text.includes('FROM DailyBestSlipAppendBatch')) {
        if (sql.text.includes('LOCK IN SHARE MODE')) return batches.filter(row => row.publicationId === sql.values[0] &&
          (+row.hourAt === +sql.values[1] || row.firstRank === sql.values[2]));
        return batches.filter(row => sql.values.includes(row.publicationId)).map(row => ({ ...row, validIntegrity: corrupted ? 0 : 1 }));
      }
      if (sql.text.includes('FROM DailyBestSlipCombination')) return combinations.filter(([date, key]) =>
        +date === +sql.values[0] && key === sql.values[1]).map(([, , slipId]) => ({ slipId }));
      if (sql.text.includes('GROUP BY l.fixtureId')) {
        const [from, to, after, limit] = sql.values;
        const published = new Map(parents.filter(parent => +parent.eatDate === +from || +parent.eatDate === +to)
          .map(parent => [parent.id, parent.oddsBand]));
        const slipBands = new Map(rows.filter(row => published.has(row.publicationId)).map(row => [
          row.id, published.get(row.publicationId) === 'legacy' ? row.snapshotJson.slip.totalOdds : published.get(row.publicationId),
        ]));
        const byFixture = new Map();
        for (const { fixtureId, slipId } of legs) {
          if (!slipBands.has(slipId) || fixtureId <= after) continue;
          const bands = byFixture.get(fixtureId) ?? new Set();
          bands.add(slipBands.get(slipId));
          byFixture.set(fixtureId, bands);
        }
        return [...byFixture.keys()].sort().slice(0, limit)
          .map(fixtureId => ({ fixtureId, bandKeys: [...byFixture.get(fixtureId)].join(',') }));
      }
      if (sql.text.includes('JOIN PublishedSlip s')) return rows.filter(row =>
        parents.some(parent => parent.id === row.publicationId && +parent.eatDate === +sql.values[0]))
        .map(row => ({ ...row, validIntegrity: corrupted ? 0 : 1 }));
      if (sql.text.includes('FROM DailySlipPublication')) return parents.filter(row =>
        (!sql.text.includes('eatDate=?') || +row.eatDate === +sql.values[0]) &&
        (!sql.values.some(value => bestSlipOddsBands.some(band => band.id === value)) || sql.values.includes(row.oddsBand)))
        .map(row => ({ ...row, validIntegrity: corrupted ? 0 : 1 }));
      if (sql.text.includes('FROM PublishedSlip')) {
        let matches = rows.filter(row => sql.values.includes(row.publicationId));
        if (sql.text.includes('JSON_UNQUOTE')) return matches.filter(row => row.snapshotJson.slip.id === sql.values[1]).slice(0, 1)
          .map(row => ({ ...row, rank: BigInt(row.rank), validIntegrity: corrupted ? 0 : 1 }));
        if (sql.text.includes('`rank`>?')) matches = matches.filter(row => row.rank > sql.values[1]).sort((a, b) => a.rank - b.rank).slice(0, sql.values[2]);
        if (sql.text.includes('`rank`=?')) matches = matches.filter(row => row.rank === sql.values[1]);
        return matches.map(row => ({ ...row, validIntegrity: corrupted ? 0 : 1 }));
      }
      assert.fail(sql.text);
    },
    async $executeRaw(query, ...values) {
      const sql = statement(query, values), v = sql.values;
      if (sql.text.includes('INSERT IGNORE INTO DailySlipPublication')) {
        if (ignored) return 0;
        if (parents.some(row => +row.eatDate === +v[1] && row.oddsBand === v[2])) return 0;
        const modelLess = sql.text.includes(',NULL,');
        parents.push({ id: v[0], eatDate: v[1], oddsBand: v[2], publishedAt: v[3],
          modelId: modelLess ? null : v[4], bodyJson: JSON.parse(v[modelLess ? 4 : 5]) }); return 1;
      }
      if (sql.text.includes('INSERT IGNORE INTO DailyBestSlipAppendBatch')) {
        if (batches.some(row => row.publicationId === v[1] && (+row.hourAt === +v[2] || row.firstRank === v[4]))) return 0;
        batches.push({ id: v[0], publicationId: v[1], hourAt: v[2], publishedAt: v[3], firstRank: v[4],
          count: v[5], bodyJson: JSON.parse(v[6]) }); return 1;
      }
      if (sql.text.includes('INSERT INTO PublishedSlip')) {
        const appended = sql.text.includes('appendBatchId');
        rows.push({ id: v[0], publicationId: v[1], ...(appended ? { appendBatchId: v[2] } : {}),
          rank: v[appended ? 3 : 2], snapshotJson: databaseSnapshot(v[appended ? 4 : 3]) }); return 1;
      }
      if (sql.text.includes('INSERT IGNORE INTO DailyBestSlipCombination')) {
        if (combinations.some(([date, key]) => +date === +v[0] && key === v[1])) return 0;
        combinations.push(v); return 1;
      }
      if (sql.text.includes('INSERT INTO DailyBestSlipCombination')) {
        if (combinations.some(([date, key]) => +date === +v[0] && key === v[1])) throw new Error('duplicate combination');
        combinations.push(v); return 1;
      }
      assert.fail(sql.text);
    },
  };
  const store = createPublishedSlips({ async transaction(run) {
    const tables = [parents, rows, legs, combinations, batches], before = tables.map(table => table.length);
    try { return await run(tx); } catch (error) {
      tables.forEach((table, index) => { table.length = before[index]; }); throw error;
    }
  } }, {
    async verifyOffers() { return true; },
    async bindForecasts(_tx, value) {
      bound.push(value.id);
      if (value.selections.some(({ fixtureId, kickoffAt }) => currentKickoffs.has(fixtureId) && currentKickoffs.get(fixtureId) !== kickoffAt)) return null;
      return { ...value, selections: value.selections.map(item => ({ ...item,
        forecast: { cycleId: fixtureId(90), revisionId: fixtureId(91), publishedAt: now - 100 } })) };
    },
    async resolveResults(_tx, selections, asOf, { editorial } = {}) {
      return selections.map(item => {
        const status = fixtureStatuses.get(item.fixtureId) ?? (outcomes.get(item.fixtureId) === 'void' ? 'canceled' : 'finished-regulation');
        return { fixtureId: item.fixtureId, family: item.family, selection: item.selection, forecast: item.forecast,
          completed: outcomes.has(item.fixtureId), fixtureCompleted: fixtureCompletion.get(item.fixtureId) ?? outcomes.has(item.fixtureId),
          status: editorial && status === 'scheduled' && item.kickoffAt <= asOf ? 'unknown' : status,
          regulationVerified: true, regulationHome: outcomes.get(item.fixtureId) === 'lost' ? 0 : 2, regulationAway: 1 };
      });
    },
    ...overrides,
  });
  const publish = (changes = {}) => store.publish({ day: today, slips: [slip()], model,
    searchLimited: false, partialCoverage: false, verifyModel: () => true, verifyPublicOdds: () => true, ...changes });
  return { store, publish, parents, batches, rows, legs, bound, outcomes, fixtureCompletion, fixtureStatuses, currentKickoffs, advance(value) { at = value; }, corrupt() { corrupted = true; },
    ignoreInsert() { ignored = true; }, normalizeNumbers() { normalized = true; }, afterMembership(callback) { afterMembership = callback; } };
}
const query = { from: today, to: today, page: 1, pageSize: 1 };

test('sealed publication identities survive database JSON number normalization', async () => {
  const f = fixture(); f.normalizeNumbers(); await f.publish();
  const day = await f.store.day(today);
  assert.equal(day.slips.length, 1);
  assert.equal(day.slips[0].estimatedProbability, 0.75 - Number.EPSILON);
});

test('published share lookup reads the selected slip with an unsigned raw rank', async () => {
  const f = fixture(), first = slip(), selected = slip(2);
  await f.publish({ slips: [first, selected] });
  const result = await f.store.day(today, false, undefined, selected.id);
  assert.deepEqual(result.slips.map(view => [view.slip.id, view.rank]), [[selected.id, 2]]);
});

test('daily publication rejects legs below 75 percent and retains exact-threshold probabilities', async () => {
  const f = fixture(), probability = 0.62, original = slip();
  await assert.rejects(() => f.publish({ model: { ...model, estimate: () => probability }, slips: [{ ...original,
    averageProbability: probability, estimatedProbability: probability, selections: [{ ...original.selections[0], probability }] }] }));
  assert.equal(f.rows.length, 0);
  const accepted = { ...original, averageProbability: 0.75, estimatedProbability: 0.75,
    selections: [{ ...original.selections[0], probability: 0.75 }] };
  assert.equal(await f.publish({ model: { ...model, estimate: () => 0.75 }, slips: [accepted] }), 'published');
  const [view] = (await f.store.day(today)).slips;
  assert.equal(view.estimatedProbability, 0.75);
  assert.equal(f.rows[0].snapshotJson.slip.selections[0].probability, 0.75);
  assert.equal(new URLSearchParams(f.parents[0].bodyJson.criteria).get('probMin'), '75');
});

test('six version-three bands publish at most ten each, retain stable public ranks and read old twenty-slip bands', async () => {
  const f = fixture();
  for (const [index, band] of bestSlipOddsBands.entries()) {
    const price = ["4.00", "7.00", "15.00", "30.00", "60.00", "150.00"][index];
    const slips = Array.from({ length: 10 }, (_, n) => { const original = slip(index * 20 + n + 1); return { ...original, totalOdds: price,
      selections: original.selections.map(selection => priceSelection(selection, price)) }; });
    assert.equal(await f.publish({ slips, oddsBand: band.id }), 'published');
    assert.equal(await f.publish({ slips, oddsBand: band.id }), 'already-published');
    await assert.rejects(() => f.publish({ slips: [...slips, slip(21)], oddsBand: band.id }));
  }
  assert.equal(f.rows.length, 60);
  const day = await f.store.day(today);
  assert.equal(day.slips.length, 60); assert.equal(day.slips[59].rank, 110);
  assert.equal((await f.store.day(today, false, '1.5-5')).slips.length, 10);
  const old = f.parents[1]; old.bodyJson.version = 2; old.bodyJson.count = 20;
  for (let rank = 11; rank <= 20; rank++) {
    const seed = slip(20 + rank);
    const snapshot = { slip: { id: seed.id, averageProbability: 0.75, totalOdds: '7.00', oddsBasis: 'bookmaker',
      selections: seed.selections.map((selection) => priceSelection(selection, '7.00')) }, estimatedProbability: 0.75 };
    const id = evidenceFingerprint({ publicationId: old.id, rank, snapshot });
    f.rows.push({ id, rank, publicationId: old.id, snapshotJson: snapshot });
    f.legs.push(...snapshot.slip.selections.map(({ fixtureId, forecast }) => ({ slipId: id, fixtureId, ...forecast })));
  }
  Array.from({length:20}, (_,n) => f.outcomes.set(fixtureId(n+21), 'won'));
  const history = await f.store.history({ ...query, page: 2, pageSize: 10, oddsBand: '5-10' });
  assert.equal(history.total, 20); assert.equal(history.statistics.won, 20); assert.equal(history.records[9].rank, 40);
});

test('publication assigns probability order before sealing snapshot ranks', async () => {
  const f = fixture(), probabilities = [0.75, 0.8, 0.78];
  const slips = probabilities.map((probability, index) => ({ ...slip(index + 1), averageProbability: probability,
    estimatedProbability: probability, selections: slip(index + 1).selections.map(selection => ({ ...selection, probability })) }));
  await f.publish({ slips, model: { ...model, estimate: selections => selections[0].probability } });
  assert.deepEqual(f.rows.map(row => row.snapshotJson.estimatedProbability), [0.8, 0.78, 0.75]);
  assert.deepEqual((await f.store.day(today)).slips.map(view => view.estimatedProbability), [0.8, 0.78, 0.75]);
});

test('exact unrounded band assignment and cross-band duplicate prevention survive write and read', async () => {
  const f = fixture(), original = slip();
  const almost = { ...original, totalOdds: '5.00', selections: original.selections.map((value) => priceSelection(value, '4.9999')) };
  assert.equal(await f.publish({ slips: [almost] }), 'published');
  const current = await f.store.day(today, false, '1.5-5');
  assert.equal(current.slips[0].totalOdds, '5.00');
  assert.equal((await f.store.browse({ period: 'today', status: 'all', oddsBand: '5-10', page: 1 }, today)).browse.total, 0);
  const repriced = { ...original, totalOdds: '7.00', selections: original.selections.map((value) => priceSelection(value, '7.00')) };
  await assert.rejects(f.publish({ slips: [repriced], oddsBand: '5-10' }), /invalid-input/u);
  assert.equal(f.parents.length, 1); assert.equal(f.rows.length, 1);
});

test('historical 100.00 quotes appear in Above 50 without rewriting snapshots or public ranks', async () => {
    const f = fixture(), original = slip(), currentBand = '100-200', oldBand = '50-100', price = '100.00';
    await f.publish({ oddsBand: currentBand, slips: [{ ...original, totalOdds: price,
      selections: original.selections.map(selection => priceSelection(selection, price)) }] });
    // Reconstruct the original policy's inclusive final 100.00 boundary.
    const parent = f.parents[0], row = f.rows[0], previousId = row.id;
    parent.oddsBand = oldBand; parent.bodyJson.oddsBand = oldBand; parent.bodyJson.version = 2;
    const criteria = new URLSearchParams(parent.bodyJson.criteria);
    criteria.set('totalMin', '50.00'); criteria.set('totalMax', '100.00');
    parent.bodyJson.criteria = criteria.toString();
    parent.id = slipPublicationIdentity(today, oldBand); row.publicationId = parent.id;
    row.id = evidenceFingerprint({ publicationId: parent.id, rank: row.rank, snapshot: row.snapshotJson });
    f.legs.filter(leg => leg.slipId === previousId).forEach(leg => { leg.slipId = row.id; });
    f.outcomes.set(fixtureId(1), 'won');
    const sealed = JSON.stringify([f.parents, f.rows, f.legs]);
    const browse = await f.store.browse({ period: 'today', status: 'all', oddsBand: currentBand, page: 1 }, today);
    assert.equal(browse.browse.total, 1); assert.equal(browse.slips[0].rank, 81);
    assert.equal((await f.store.browse({ period: 'today', status: 'all', oddsBand: oldBand, page: 1 }, today)).browse.total, 1);
    assert.equal((await f.store.history({ ...query, oddsBand: currentBand })).total, 1);
    assert.equal((await f.store.day(today, false, currentBand)).slips.length, 1);
    assert.equal((await f.store.day(today)).slips[0].rank, 81);
    assert.equal(JSON.stringify([f.parents, f.rows, f.legs]), sealed);
});

test('larger custom-slip storage limits do not widen the daily publication match limit', async () => {
  const f = fixture(), source = slip();
  const nine = { ...source, totalOdds: '5.16', selections: Array.from({ length: 9 }, (_, index) => ({
    ...source.selections[0], fixtureId: fixtureId(index + 1), odds: '1.20',
  })) };
  await assert.rejects(() => f.publish({ slips: [nine] }));
  assert.equal(f.parents.length, 0);
});


const modelFreeSlip = (indices, { odds = '4.00', oddsPerLeg = '4.00', at = now, bookmakerId = 8, kickoffAt = now + 6 * 3_600_000 } = {}) => ({
  id: `hourly-${indices.join('-')}`, totalOdds: odds, oddsBasis: 'bookmaker', averageProbability: 0.75,
  selections: indices.map(index => pricedEditorialSelection(index, { odds: oddsPerLeg, at, bookmakerId, kickoffAt })),
});
const hourlyInput = (at, slips, oddsBand = '1.5-5') => ({ ...bestSlipPublicationHour(at), slips, oddsBand,
  searchLimited: false, partialCoverage: false, verifyPublicOdds: () => true });

test('rolling anchor accepts later half-hours only within the strict Kampala kickoff day', () => {
  const { startInclusive: start, endExclusive: end } = bestSlipFixtureWindow(today);
  const halfHour = bestSlipPublicationIntervalMs;
  const kickoffs = (...times) => times.map(kickoffAt => ({ kickoffAt }));
  assert.equal(rollingStagedSlipKickoffAnchor(kickoffs(start, start + 2 * halfHour, end - 1), start, end), 0);
  assert.equal(rollingStagedSlipKickoffAnchor(kickoffs(start + halfHour, end - 1), start, end), 1);
  for (const invalid of [kickoffs(), kickoffs(start - 1, start), kickoffs(start, end), kickoffs(start + halfHour, start)]) {
    assert.equal(rollingStagedSlipKickoffAnchor(invalid, start, end), null);
  }
});

test('a sealed version-four append can store and read a mixed-book rolling slip', async () => {
  const at = getReportingDayBounds(today).startInclusive + 60 * 60_000;
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(today);
  const runId = fixtureId(98), prices = ['1.50', '1.60', '2.50'], books = [8, 11, 19];
  const selections = prices.map((odds, index) => pricedEditorialSelection(index + 1, { odds, at, bookmakerId: books[index],
    kickoffAt: startInclusive + index * bestSlipPublicationIntervalMs }));
  const mixed = { id: 'rolling-mixed', totalOdds: '6.00', oddsBasis: 'bookmaker', averageProbability: 0.75, selections };
  const base = { ...hourlyInput(at, [mixed], '5-10'), commitBefore: at + bestSlipPublicationIntervalMs };
  let checked = 0;
  const f = fixture({ bindForecasts: async (_tx, value) => value,
    async verifyOffers(_tx, current, checkedAt, _quotes, _official, officialOnly, scopedRun) {
      checked++;
      assert.equal(checkedAt, at);
      assert.equal(officialOnly, true);
      assert.equal(scopedRun, runId);
      assert.deepEqual(current.map(leg => [leg.bookmaker.id, leg.odds, leg.offer.decimal]),
        books.map((book, index) => [book, prices[index], parseDecimalOdds(prices[index]).text]));
      return true;
    } });
  f.advance(at);
  const staged = { ...base, staged: true, independentBands: true, runId };
  await assert.rejects(() => f.store.append(base), /invalid-input/u);
  await assert.rejects(() => f.store.append(staged), /invalid-input/u);
  const rolling = { ...staged, stagedVersion: 4 };
  await assert.rejects(() => f.store.append({ ...rolling, slips: [{ ...mixed, totalOdds: '6.01' }] }), /invalid-input/u);
  await assert.rejects(() => f.store.append({ ...rolling, slips: [{ ...mixed, selections: [
    ...selections.slice(0, 2), { ...selections[2], kickoffAt: endExclusive },
  ] }] }), /invalid-input/u);
  assert.deepEqual(await f.store.append(rolling), { status: 'published', appended: 1 });
  assert.equal(checked, 1);
  const batch = f.batches[0].bodyJson;
  assert.equal(batch.version, 2);
  assert.deepEqual(batch.stagedPlan, { version: 4, runId });
  const [view] = (await f.store.day(today, false, '5-10')).slips;
  assert.deepEqual(view.slip.selections.map(leg => [leg.bookmaker.id, leg.odds]), books.map((book, index) => [book, prices[index]]));
  assert.ok(view.slip.selections.every(leg => leg.offer === undefined));
  assert.equal((await f.store.byRank(today, view.rank)).slips[0].slip.id, mixed.id);
  delete batch.stagedPlan;
  await assert.rejects(() => f.store.day(today, false, '5-10'), /unavailable/u);
});

test('incremental publication grows past ten and twenty through sealed batches while preserving the archive', async () => {
  const f = fixture(); await f.publish();
  const previous = structuredClone(f.rows[0]), parent = structuredClone(f.parents[0]);
  const later = bestSlipPublicationHour(now).hourAt; f.advance(later + 30_000);
  const one = modelFreeSlip([2, 3], { oddsPerLeg: '2.00', at: later });
  assert.deepEqual(await f.store.append(hourlyInput(later, [one])), { status: 'published', appended: 1 });
  assert.deepEqual(f.rows[0], previous); assert.deepEqual(f.parents[0], parent);
  assert.equal(f.rows[1].rank, 2); assert.equal('estimatedProbability' in f.rows[1].snapshotJson, false);
  const [legacy, added] = (await f.store.day(today, false, '1.5-5')).slips;
  assert.equal(legacy.estimatedProbability, 0.75); assert.equal('estimatedProbability' in added, false);
  assert.equal(added.publishedAt, later + 30_000);
  assert.deepEqual(await f.store.append(hourlyInput(later, [modelFreeSlip([3], { at: later })])), { status: 'already-published', appended: 0 });
  assert.equal((await f.store.hourlyState(today)).counts.get('1.5-5'), 2);

  const next = later + bestSlipPublicationIntervalMs; f.advance(next + 30_000);
  const proposals = Array.from({ length: 10 }, (_, i) => modelFreeSlip([i + 10], { at: next }));
  assert.deepEqual(await f.store.append(hourlyInput(next, proposals)), { status: 'published', appended: 10 });
  const subsequent = next + bestSlipPublicationIntervalMs;
  f.advance(subsequent + 30_000);
  const additions = Array.from({ length: 20 }, (_, i) => modelFreeSlip([i + 31], { at: subsequent }));
  assert.deepEqual(await f.store.append(hourlyInput(subsequent, additions)), { status: 'published', appended: 20 });
  const bulkSlot = bestSlipPublicationHour(subsequent).nextAt;
  f.advance(bulkSlot);
  const more = Array.from({ length: 32 }, (_, i) => modelFreeSlip([i + 100], { at: bulkSlot }));
  assert.deepEqual(await f.store.append(hourlyInput(bulkSlot, more)), { status: 'published', appended: 32 });
  const finalSlot = bestSlipPublicationHour(bulkSlot).nextAt;
  f.advance(finalSlot);
  assert.deepEqual(await f.store.append(hourlyInput(finalSlot, [modelFreeSlip([150], { at: finalSlot })])), { status: 'published', appended: 1 });
  assert.deepEqual(f.rows.map(row => row.rank), Array.from({ length: 65 }, (_, i) => i + 1));
  assert.deepEqual(f.rows[0], previous); assert.deepEqual(f.parents[0], parent);
  assert.equal((await f.store.day(today, false, '1.5-5')).slips.length, 65);
  assert.equal((await f.store.hourlyState(today)).counts.get('1.5-5'), 65);
});

test('midnight only opens the new date and keeps adjacent reservations for a rescheduled fixture', async () => {
  const f = fixture(), previous = addReportingDays(today, -1);
  const at = getReportingDayBounds(today).startInclusive, { startInclusive, endExclusive } = bestSlipFixtureWindow(today);
  f.advance(at);
  await assert.rejects(() => f.store.append(hourlyInput(at, [modelFreeSlip([1], { at, kickoffAt: startInclusive - 1 })])), /invalid-input/u);
  await assert.rejects(() => f.store.append(hourlyInput(at, [modelFreeSlip([1], { at, kickoffAt: endExclusive })])), /invalid-input/u);
  const priorSlot = getReportingDayBounds(previous).startInclusive;
  const early = modelFreeSlip([1], { at: priorSlot, kickoffAt: startInclusive - 1 });
  await assert.rejects(() => f.store.append({ ...hourlyInput(at, [early]), day: previous }), /invalid-input/u);
  f.advance(priorSlot);
  assert.deepEqual(await f.store.append(hourlyInput(priorSlot, [early])), { status: 'published', appended: 1 });
  f.advance(at);
  assert.equal(f.parents[0].bodyJson.version, 5);
  assert.equal(f.parents[0].bodyJson.day, previous);
  assert.equal(f.parents[0].publishedAt.getTime(), priorSlot);
  const moved = modelFreeSlip([1], { at, kickoffAt: startInclusive });
  assert.deepEqual(await f.store.append(hourlyInput(at, [moved])), { status: 'no-qualifying', appended: 0 });
  const opening = modelFreeSlip([2], { at, kickoffAt: startInclusive });
  const ending = modelFreeSlip([3], { at, kickoffAt: endExclusive - 1 });
  assert.deepEqual(await f.store.append(hourlyInput(at, [opening, ending])), { status: 'published', appended: 2 });
  assert.equal((await f.store.hourlyState(previous)).fixtures.size, 3);
  assert.equal((await f.store.hourlyState(today)).fixtures.size, 3);
  assert.equal(f.rows[0].snapshotJson.slip.selections[0].kickoffAt, startInclusive - 1);
  f.advance(startInclusive);
  await assert.rejects(() => f.store.append({ ...hourlyInput(startInclusive, [early]), day: previous }), /invalid-input/u);
});

test('incremental batches reject any repeated fixture within a batch and across all six bands', async () => {
  const f = fixture(), slot = bestSlipPublicationHour(now), at = slot.hourAt + 300_000; f.advance(at);
  const first = modelFreeSlip([1, 2], { oddsPerLeg: '2.00', at });
  const overlap = modelFreeSlip([2, 3], { oddsPerLeg: '2.00', at, bookmakerId: 19 });
  await assert.rejects(() => f.store.append(hourlyInput(at, [first, overlap])), /invalid-input/u);
  assert.equal(f.rows.length, 0);
  const independent = modelFreeSlip([3], { at });
  assert.deepEqual(await f.store.append(hourlyInput(at, [first, independent])), { status: 'published', appended: 2 });
  assert.equal(f.parents[0].modelId, null); assert.equal(f.parents[0].bodyJson.count, 0);
  assert.equal(f.batches[0].bodyJson.count, 2);
  assert.equal(f.rows[0].appendBatchId, f.batches[0].id);
  f.outcomes.set(fixtureId(2), 'void');
  for (const [band, odds] of [['5-10', '6.00'], ['10-20', '13.00'], ['20-50', '25.00'], ['50-100', '80.00'], ['100-200', '150.00']]) {
    const repriced = modelFreeSlip([2], { odds, oddsPerLeg: odds, at, bookmakerId: 19 });
    const changedMarket = { ...repriced, selections: repriced.selections.map(selection => ({ ...selection,
      family: 'total-goals', selection: 'over-2.5' })) };
    assert.deepEqual(await f.store.append(hourlyInput(at, [changedMarket], band)), { status: 'no-qualifying', appended: 0 });
  }
  assert.equal(f.parents.length, 1); assert.equal(f.rows.length, 2);
  const state = await f.store.hourlyState(today);
  assert.equal(state.counts.get('1.5-5'), 2);
  assert.equal(state.fixtures.size, 3);
  assert.equal(state.combinations.size, 2);
});

test('automatic append seals a wide qualifying pair across Kampala midnight', async () => {
  const f = fixture(), midnight = getReportingDayBounds(today).endExclusive, at = now;
  f.advance(at);
  const ready = modelFreeSlip([1, 2], { oddsPerLeg: '2.00', at, kickoffAt: midnight - 3_600_000 });
  const [early, late] = ready.selections;
  const wide = { ...ready, selections: [early, { ...late, kickoffAt: midnight + 3_600_000 }] };
  assert.deepEqual(await f.store.append(hourlyInput(at, [wide])), { status: 'published', appended: 1 });
  const sealed = structuredClone(f.rows[0]);
  const [view] = (await f.store.day(today, false, '1.5-5')).slips;
  assert.equal(view.id, sealed.id);
  assert.equal(view.rank, sealed.rank);
  assert.deepEqual(view.slip.selections.map(({ kickoffAt }) => kickoffAt), [midnight - 3_600_000, midnight + 3_600_000]);
  const state = await f.store.hourlyState(today);
  assert.equal(state.counts.get('1.5-5'), 1);
  assert.deepEqual(state.kickoffWindows, [{ start: midnight - 3_600_000, end: midnight + 3_600_000 }]);
  assert.deepEqual(f.rows[0], sealed);
});

test('automatic append rejects selections below 75 percent and accepts the exact threshold', async () => {
  const build = probability => {
    const slip = modelFreeSlip([17], { at: bestSlipPublicationHour(now).hourAt, probability });
    return { ...slip, averageProbability: probability,
      selections: slip.selections.map(selection => ({ ...selection, probability })) };
  };
  const weak = fixture(), at = bestSlipPublicationHour(now).hourAt;
  weak.advance(at);
  await assert.rejects(() => weak.store.append(hourlyInput(at, [build(0.74999)])), /invalid-input/u);
  assert.deepEqual([weak.parents.length, weak.batches.length, weak.rows.length], [0, 0, 0]);

  const exact = fixture();
  exact.advance(at);
  assert.deepEqual(await exact.store.append(hourlyInput(at, [build(0.75)])), { status: 'published', appended: 1 });
});

test('previously published rolling slips remain readable after the new selection floor', async () => {
  const f = fixture(), at = getReportingDayBounds(today).startInclusive + 60 * 60_000;
  const { startInclusive } = bestSlipFixtureWindow(today);
  f.advance(at);
  const slip = modelFreeSlip([17], { at, kickoffAt: startInclusive + 6 * 60 * 60_000 });
  assert.deepEqual(await f.store.append({ ...hourlyInput(at, [slip]), staged: true, independentBands: true,
    stagedVersion: 4, runId: fixtureId(98), commitBefore: at + bestSlipPublicationIntervalMs }), { status: 'published', appended: 1 });

  const row = f.rows[0];
  row.snapshotJson.slip.averageProbability = 0.74;
  row.snapshotJson.slip.selections = row.snapshotJson.slip.selections.map(selection => ({ ...selection,
    probability: 0.74, forecast: { ...selection.forecast, publishedAt: at - 100 } }));
  row.id = evidenceFingerprint({ publicationId: row.publicationId, rank: row.rank, snapshot: row.snapshotJson });
  for (const leg of f.legs) leg.slipId = row.id;

  const [published] = (await f.store.day(today)).slips;
  assert.equal(published.slip.selections[0].probability, 0.74);
});

test('automatic append drops a proposal when the locked forecast cannot bind its original kickoff', async () => {
  const f = fixture(), at = bestSlipPublicationHour(now).hourAt + 300_000;
  f.advance(at);
  const moved = modelFreeSlip([1, 2], { oddsPerLeg: '2.00', at });
  f.currentKickoffs.set(fixtureId(2), moved.selections[1].kickoffAt + 3_600_000);
  assert.deepEqual(await f.store.append(hourlyInput(at, [moved])), { status: 'no-qualifying', appended: 0 });
  assert.deepEqual(f.bound, [moved.id]);
  assert.deepEqual([f.parents.length, f.batches.length, f.rows.length, f.legs.length], [0, 0, 0, 0]);
  f.currentKickoffs.clear();
  assert.deepEqual(await f.store.append(hourlyInput(at, [moved])), { status: 'published', appended: 1 });
});

test('crossing a Kampala half-hour slot after durable writes rolls back the new batch and anchor', async () => {
  const f = fixture(), { hourAt, nextAt } = bestSlipPublicationHour(now), at = nextAt - 1000; f.advance(at);
  const ready = modelFreeSlip([17], { at });
  f.afterMembership(() => f.advance(nextAt));
  assert.deepEqual(await f.store.append(hourlyInput(hourAt, [ready])), { status: 'stale', appended: 0 });
  assert.deepEqual([f.parents.length, f.batches.length, f.rows.length, f.legs.length], [0, 0, 0, 0]);
  f.afterMembership(() => {});
  assert.deepEqual(await f.store.append(hourlyInput(nextAt, [ready])), { status: 'published', appended: 1 });
});

test('02:30 closes automatic publication even with a later requested commit deadline', async () => {
  const f = fixture(), cutoff = preMatchBatchWindow(today).deadlineAt, at = cutoff - 1;
  f.advance(at);
  const close = modelFreeSlip([17], { at, kickoffAt: bestSlipFixtureWindow(today).startInclusive });
  f.afterMembership(() => f.advance(cutoff));
  assert.deepEqual(await f.store.append({ ...hourlyInput(at, [close]), scheduled: true, commitBefore: cutoff + 60_000 }),
    { status: 'stale', appended: 0 });
  assert.deepEqual([f.parents.length, f.batches.length, f.rows.length, f.legs.length], [0, 0, 0, 0]);
  await assert.rejects(() => f.store.append(hourlyInput(cutoff, [close])), /invalid-input/u);
  await assert.rejects(() => f.publish(), /invalid-input/u);
});

test('first qualified publication preserves quotes, model evidence and original references; retries never replace it', async () => {
  const f = fixture();
  assert.equal(await f.publish(), 'published');
  const first = structuredClone(f.rows[0]);
  assert.equal(await f.publish({ slips: [slip(2)] }), 'already-published');
  assert.equal(f.rows.length, 1); assert.deepEqual(f.rows[0], first); assert.deepEqual(f.bound, ['original-1']);
  assert.equal(f.parents[0].bodyJson.model.calibrationReference, model.calibrationReference);
  assert.equal(f.legs[0].cycleId, fixtureId(90)); assert.equal(f.legs[0].revisionId, fixtureId(91));
  const day = await f.store.day(today);
  assert.equal(day.slips[0].slip.totalOdds, '4.00');
  assert.ok(f.rows[0].snapshotJson.slip.selections[0].offer.snapshotId);
  assert.equal(day.slips[0].slip.selections[0].offer, undefined);
  const publicViews = bestSlipViews(day.slips.map(view => view.slip), false);
  assert.deepEqual(publicViews, [{ rank: 1, matchCount: 1, totalOdds: '4.00', estimatedProbability: 0.75, averageProbability: 0.75 }]);
  const gated = gateBestSlips(day, { tier: 'free', signedIn: false, mode: 'off' });
  assert.equal(gated.slips.length, 1);
  assert.equal(gated.slips[0].slip, undefined);
  assert.equal(gated.slips[0].preview[0].fixture.fixtureId, fixtureId(1));
  assert.equal(gated.slips[0].preview[0].pick, null);
  assert.doesNotMatch(JSON.stringify(gated), /original-1|home-win|revisionId|selections/);
  assert.doesNotMatch(JSON.stringify(publicViews), /original-1|home-win|selections|cycleId|revisionId|fixtureId/);
});

test('active publications expose counts only; original-cycle completion releases original losses and quotes', async () => {
  const f = fixture(); await f.publish();
  const active = await f.store.history(query);
  assert.deepEqual(active.records, []); assert.equal(active.total, 0); assert.equal(active.statistics.pending, 1);
  assert.equal(active.statistics.meanQuotedOdds, null); assert.equal(active.statistics.returnsSampleCount, 0);
  assert.doesNotMatch(JSON.stringify(active), /home-win|5\.00|estimatedProbability|calibrationReference/);
  f.outcomes.set(fixtureId(1), 'lost');
  const completed = await f.store.history(query);
  assert.equal(completed.total, 1); assert.equal(completed.records[0].outcome, 'lost');
  assert.equal(completed.records[0].slip.totalOdds, '4.00'); assert.equal(completed.records[0].publicationDay, today);
  assert.equal(completed.statistics.profitUnits, -1); assert.equal(completed.statistics.winRate, 0);
  assert.equal('accountId' in completed.records[0], false);
});

test('pagination uses the whole publication-period denominator and retains void history', async () => {
  const f = fixture(); await f.publish({ slips: [slip(1), slip(2), slip(3)] });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost'); f.outcomes.set(fixtureId(3), 'void');
  const page = await f.store.history({ ...query, page: 2 });
  assert.equal(page.records.length, 1); assert.equal(page.records[0].rank, 2); assert.equal(page.total, 3);
  assert.equal(page.statistics.total, 3); assert.equal(page.statistics.returnsSampleCount, 2);
  assert.equal(page.statistics.roi, 1); assert.equal(page.statistics.cancelled, 1); assert.equal(page.statistics.void, 0);
  assert.equal((await f.store.history({ ...query, page: 3 })).records[0].outcome, 'void');
  assert.equal((await f.store.history({ ...query, page: 4 })).records.length, 0);
});

test('history status filters only visible records and pagination, retaining the full selected-period metrics', async () => {
  const f = fixture(); await f.publish({ slips: [slip(1), slip(2), slip(3), slip(4), slip(5)] });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost');
  f.outcomes.set(fixtureId(3), 'void'); f.outcomes.set(fixtureId(4), 'void');
  f.fixtureStatuses.set(fixtureId(4), 'abandoned');
  const all = await f.store.history(query);
  assert.equal(all.total, 4); assert.equal(all.statistics.total, 5);
  assert.equal(all.statistics.won, 1); assert.equal(all.statistics.lost, 1);
  assert.equal(all.statistics.void, 1); assert.equal(all.statistics.cancelled, 1); assert.equal(all.statistics.pending, 1);
  for (const status of ['won', 'lost', 'pending', 'void', 'cancelled']) {
    const filtered = await f.store.history({ ...query, status });
    assert.deepEqual(filtered.statistics, all.statistics, status);
    assert.equal(filtered.total, status === 'pending' ? 0 : 1, status);
    assert.equal(filtered.records.length, filtered.total, status);
    if (filtered.records.length) assert.equal(filtered.records[0].status, status);
    assert.equal((await f.store.history({ ...query, status, page: 2 })).records.length, 0);
    const publicAll = await f.store.history(query, true), publicFiltered = await f.store.history({ ...query, status }, true);
    assert.deepEqual(publicFiltered.statistics, publicAll.statistics, `public ${status}`);
  }
  assert.throws(() => parsePublishedSlipHistoryQuery({ ...query, status: 'incorrect' }));
});

test('public performance and daily counts filter canonical unfinished fixtures before pagination', async () => {
  const f = fixture(); await f.publish({ slips: [slip(1), slip(2), slip(3)] });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost'); f.outcomes.set(fixtureId(3), 'void');
  f.fixtureCompletion.set(fixtureId(2), false);
  const first = await f.store.history(query, true), second = await f.store.history({ ...query, page: 2 }, true);
  assert.equal(first.total, 2); assert.equal(first.statistics.total, 2); assert.equal(first.records[0].rank, 1);
  assert.equal(second.records[0].rank, 3); assert.equal(second.statistics.lost, 0);
  const day = await f.store.day(today, true);
  assert.deepEqual(day.slips.map(view => view.rank), [1, 3]); assert.equal(day.statistics.total, 2);
  assert.ok(day.slips.every(view => view.completed));
  const full = await f.store.history(query);
  assert.equal(full.total, 3); assert.equal(full.statistics.total, 3);
});

test('daily slip performance includes every published slip and updates from original-cycle results', async () => {
  const f = fixture(); await f.publish({ slips: [slip(1), slip(2), slip(3), slip(4)] });
  assert.deepEqual((await f.store.day(today)).statistics, { total: 4, won: 0, lost: 0, pending: 4, void: 0, cancelled: 0 });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost'); f.outcomes.set(fixtureId(3), 'void');
  const day = await f.store.day(today);
  assert.deepEqual(day.statistics, { total: 4, won: 1, lost: 1, pending: 1, void: 0, cancelled: 1 });
  assert.equal(day.slips.find((view) => view.outcome === 'void').status, 'cancelled');
});

test('a lost leg settles aggregate loss immediately while active selections and quotes stay private', async () => {
  const first = slip(1), second = slip(2);
  const mixed = { ...first, selections: [priceSelection(first.selections[0], '2.00'), priceSelection(second.selections[0], '2.00')] };
  const f = fixture(); await f.publish({ slips: [mixed] });
  f.outcomes.set(fixtureId(1), 'lost');
  assert.deepEqual((await f.store.day(today)).statistics, { total: 1, won: 0, lost: 1, pending: 0, void: 0, cancelled: 0 });
  const history = await f.store.history(query);
  assert.deepEqual(history.records, []); assert.equal(history.statistics.lost, 1); assert.equal(history.statistics.pending, 0);
  assert.equal(history.statistics.returnsSampleCount, 0); assert.equal(history.statistics.meanQuotedOdds, null);
  assert.doesNotMatch(JSON.stringify(history), /home-win|5\.00|estimatedProbability/);
});

test('publication refuses overlaps, invalid probability, revoked authority, late kickoff and unsealed reads', async () => {
  for (const changes of [{ slips: [slip(), slip()] }, { slips: [{ ...slip(), estimatedProbability: 0.9 }] },
    { slips: [{ ...slip(), totalOdds: '4.80' }] }, { slips: [{ ...slip(), averageProbability: 0.8 }] },
    { verifyModel: () => false }, { verifyPublicOdds: () => Promise.resolve(true) },
    { verifyModel: () => Promise.reject(new Error('synthetic asynchronous approval')) }]) {
    const f = fixture(); await assert.rejects(() => f.publish(changes)); assert.equal(f.rows.length, 0);
  }
  const late = fixture(); late.advance(now + 3 * 3_600_000); await assert.rejects(() => late.publish()); assert.equal(late.parents.length, 0);
  const f = fixture(); await f.publish(); f.corrupt(); await assert.rejects(() => f.store.day(today));
  await assert.rejects(() => f.store.history(query));
  for (const change of [{ from: '2026-01-01' }, { page: 0 }, { pageSize: 51 }])
    assert.throws(() => parsePublishedSlipHistoryQuery({ ...query, ...change }));
});

test('hourly publisher skips frozen legacy days and checks retained odds rights before reading', async () => {
  let reads = 0, writes = 0;
  const options = { database: {}, competitionIds: [], providerOdds: true, now: () => now,
    verifyPublicOdds: () => true, read: async () => { reads++; throw new Error('must not generate'); },
    store: { async hourlyState() { return { counts: new Map(), fixtures: new Set(), combinations: new Set(),
      publishedHours: new Map(), closed: new Set(bestSlipOddsBands.map(({ id }) => id)) }; },
    async append() { writes++; return { status: 'published', appended: 1 }; } } };
  assert.equal((await createDailySlipPublisher(options).publish()).status, 'already-published');
  assert.equal((await createDailySlipPublisher({ ...options, verifyPublicOdds: () => false }).publish()).status, 'odds-unavailable');
  assert.equal(reads, 0); assert.equal(writes, 0);
  const output = [], controller = new AbortController();
  await runDailySlipPublisher({ async publish() { return { day: today, status: 'no-qualifying' }; } }, controller.signal, value => output.push(value), true, { now: () => now });
  assert.deepEqual(output, [{ day: today, status: 'no-qualifying' }]);
  controller.abort(); await runDailySlipPublisher(options.store, controller.signal, () => assert.fail('aborted worker'), true);
});

test('ordinary version-four plans activate under the original run and reject an out-of-day seal', async () => {
  const date = '2026-12-05', window = preMatchBatchWindow(date);
  const preparedAt = window.deadlineAt - 60_000, runId = fixtureId(96);
  const prices = ['1.50', '1.60', '2.50'];
  const selections = prices.map((odds, index) => pricedEditorialSelection(index + 1, { odds, at: preparedAt, bookmakerId: [8, 11, 19][index],
    kickoffAt: window.firstKickoffAt + index * bestSlipPublicationIntervalMs }));
  const processJobId = durableJobId(preMatchBatchStageEnvelope(window, 'process'));
  const plan = { version: 4, day: date, processJobId, runId, preparedAt, startAt: window.startAt, deadlineAt: window.deadlineAt,
    releaseAt: window.releaseAt, firstKickoffAt: window.firstKickoffAt, endKickoffExclusive: window.endKickoffExclusive,
    batches: [{ oddsBand: '5-10', partialCoverage: false, searchLimited: false,
      slips: [{ id: 'rolling-plan', totalOdds: '6.00', oddsBasis: 'bookmaker', averageProbability: 0.75, selections }] }] };
  let writes = 0;
  const database = { query: run => run({ durableJob: { findUnique: async () => ({ state: 'succeeded', finishedAt: new Date(preparedAt) }) },
    $queryRaw: async () => [{ processJobId, preparedAt: new Date(preparedAt), deadlineAt: new Date(window.deadlineAt),
      releaseAt: new Date(window.releaseAt), planText: JSON.stringify(plan), valid: 1 }] }) };
  const activate = () => activateBestSlipPlan({ database, verifyPublicOdds: () => true, now: () => preparedAt,
    store: { async append(input) {
      writes++;
      assert.equal(input.runId, runId);
      assert.equal(input.stagedVersion, 4);
      assert.equal(input.commitBefore, window.deadlineAt);
      assert.ok(input.independentBands);
      assert.deepEqual(input.slips[0].selections.map(({ bookmaker }) => bookmaker.id), [8, 11, 19]);
      return { status: 'published', appended: 1 };
    } } }, window);
  const published = await activate();
  assert.equal(published.status, 'published');
  assert.equal(published.newSlips, 1);
  selections[2].kickoffAt = window.endKickoffExclusive;
  await assert.rejects(activate, /Invalid pre-match slip kickoff windows/u);
  assert.equal(writes, 1);
});

test('a dated forecast exception cannot prepare or publish slips outside the nightly window', async () => {
  const date = '2026-12-05', window = preMatchBatchWindow(date, date);
  const database = { query: () => assert.fail('Exception dates must not access the slip plan') };
  const publisher = createDailySlipPublisher({ database, competitionIds: [39], verifyPublicOdds: () => true, now: () => window.startAt });
  assert.equal(await publisher.prepareBatch(window, fixtureId(95)), null);
  const result = await activateBestSlipPlan({ database, verifyPublicOdds: () => true, now: () => window.releaseAt }, window);
  assert.equal(result.unavailableReason, 'outside-window');
});

for (const version of [1, 2, 3]) test(`archived plan v${version} binds the scoped batch run and rechecks before release`, async () => {
  const date = '2026-12-05', window = preMatchBatchWindow(date);
  const preparedAt = window.deadlineAt - 120_000, runId = fixtureId(95);
  const first = pricedEditorialSelection(1, { odds: '2.80', kickoffAt: window.firstKickoffAt, at: preparedAt });
  const second = pricedEditorialSelection(2, { odds: '2.40', kickoffAt: window.firstKickoffAt + bestSlipPublicationIntervalMs, at: preparedAt });
  const early = pricedEditorialSelection(3, { odds: '3.50', kickoffAt: window.firstKickoffAt - 60_000, at: preparedAt });
  const old = pricedEditorialSelection(4, { odds: '3.50', kickoffAt: window.firstKickoffAt + 3_600_000, at: preparedAt });
  const allocated = pricedEditorialSelection(5, { odds: '4.50', kickoffAt: window.firstKickoffAt + 3_600_000, at: preparedAt });
  const source = [first, second, early, old, allocated];
  let at = preparedAt, reads = 0;
  const prepared = fixture({ bindForecasts: async (_tx, slip) => slip });
  const publisher = createDailySlipPublisher({ database: {}, competitionIds: [39], verifyPublicOdds: () => true, now: () => at,
    async read(parameters, context, clock) {
      reads++;
      assert.equal(parameters.get('start'), `${date}T03:00`);
      assert.equal(context.independentBands, true);
      assert.equal(parameters.get('end'), '2026-12-06T02:59');
      assert.ok(context.currentForecastsOnly);
      assert.equal(context.officialFeaturedOnly, true);
      assert.equal(context.acceptedBatchOnly, true);
      assert.equal(context.forecastRunId, runId);
      assert.equal(clock.now(), preparedAt);
      return { asOf: preparedAt, today: date, range: { startInclusive: window.firstKickoffAt, endExclusive: window.endKickoffExclusive },
        records: source.map(({ fixtureId, kickoffAt, forecast }) => ({ fixtureId, kickoffAt,
          forecast: { ...forecast, runId: fixtureId === old.fixtureId ? 'another-run' : runId } })),
        featuredSelections: source, partialCoverage: false, searchLimited: false };
    }, store: { async hourlyState() { return { ...await prepared.store.hourlyState(date),
      bandFixtures: new Map([['5-10', new Set([allocated.fixtureId])]]) }; },
      append: () => assert.fail('Preparation must not append a public slip') } });
  const batches = await publisher.prepareBatch(window, runId);
  assert.equal(reads, 1);
  assert.equal(prepared.rows.length, 0);
  assert.ok(batches.some(({ oddsBand }) => oddsBand === '1.5-5'));
  const fiveToTen = batches.find(({ oddsBand }) => oddsBand === '5-10');
  assert.ok(fiveToTen);
  assert.deepEqual(fiveToTen.slips[0].selections.map(({ fixtureId, odds }) => [fixtureId, odds]),
    [[first.fixtureId, '2.80'], [second.fixtureId, '2.40']]);
  assert.deepEqual(batches.find(({ oddsBand }) => oddsBand === '10-20').slips[0].selections.map(({ fixtureId }) => fixtureId),
    [second.fixtureId, allocated.fixtureId]);

  const processJobId = durableJobId(preMatchBatchStageEnvelope(window, 'process'));
  const plan = { version, day: date, processJobId, runId, preparedAt, startAt: window.startAt,
    deadlineAt: window.deadlineAt, releaseAt: window.releaseAt, firstKickoffAt: window.firstKickoffAt,
    endKickoffExclusive: window.endKickoffExclusive, batches: [fiveToTen] };
  let jobState = 'running', valid = 1, stagedReads = 0;
  const stagedDatabase = { query: (callback) => callback({ durableJob: { findUnique: async ({ where }) => {
    assert.equal(where.id, processJobId);
    return { state: jobState, finishedAt: new Date(preparedAt + 1000) };
  } }, $queryRaw: async () => {
    stagedReads++;
    return [{ processJobId, preparedAt: new Date(preparedAt), deadlineAt: new Date(window.deadlineAt),
      releaseAt: new Date(window.releaseAt), planText: JSON.stringify(plan), valid }];
  } }) };
  const activate = () => activateBestSlipPlan({ database: stagedDatabase, verifyPublicOdds: () => true, now: () => at,
    store: { async append(input) {
      assert.equal(input.oddsBand, '5-10');
      assert.equal(input.staged, version >= 2 ? true : undefined);
      assert.equal(input.independentBands, version === 3 ? true : undefined);
      if (version >= 2) assert.equal(input.runId, runId);
      return prepared.store.append(input);
    } } }, window);
  assert.equal((await activate()).status, 'unavailable');
  assert.equal(stagedReads, 0);
  at = window.deadlineAt;
  assert.equal(await publisher.prepareBatch(window, runId), null);
  assert.equal((await activate()).unavailableReason, 'outside-window');
  at = preparedAt + 2_000;
  assert.equal((await activate()).unavailableReason, 'process-incomplete');
  jobState = 'succeeded';
  valid = 0;
  await assert.rejects(activate, /Invalid|unavailable/i);
  valid = 1;

  prepared.advance(window.deadlineAt);
  assert.equal((await activate()).status, 'unavailable');
  assert.equal(prepared.rows.length, 0, 'Actual commit needs the correct database clock.');
  prepared.advance(at);
  const published = await activate();
  assert.equal(published.status, 'published');
  assert.deepEqual(published.stagedBandResults.map(({ band, planned, published, reason }) => [band, planned, published, reason]), [
    ['1.5-5', 0, 0, 'no-planned-slip'],
    ['5-10', 1, 1, 'published'], ['10-20', 0, 0, 'no-planned-slip'], ['20-50', 0, 0, 'no-planned-slip'],
    ['50-100', 0, 0, 'no-planned-slip'],
  ]);
  assert.deepEqual(prepared.rows[0].snapshotJson.slip.selections.map(({ forecast, offer }) => [forecast, offer]),
    fiveToTen.slips[0].selections.map(({ forecast, offer }) => [forecast, offer]));
  assert.equal((await activate()).status, 'already-published');
  assert.equal(prepared.rows.length, 1);
  const readsBeforeArchive = stagedReads;
  at = window.deadlineAt;
  assert.equal((await activate()).status, 'unavailable');
  assert.equal(stagedReads, readsBeforeArchive, 'The daily plan is closed at 02:30 Kampala.');
  assert.equal(prepared.rows.length, 1);
});

test('the daily planner scans a busy day through the last Kampala window before cutoff', async (t) => {
  const window = preMatchBatchWindow('2026-12-06'), runId = fixtureId(95);
  const startedAt = preMatchBatchForecastDeadline(window);
  const slots = (window.endKickoffExclusive - window.firstKickoffAt) / bestSlipPublicationIntervalMs;
  const fixturesPerSlot = 22;
  const source = Array.from({ length: slots * fixturesPerSlot }, (_, index) => {
    const slot = Math.floor(index / fixturesPerSlot), offset = index % fixturesPerSlot;
    return pricedEditorialSelection(index + 1, { odds: offset === 0 ? '6.40' : '1.01', probability: offset === 0 ? 0.92 : 0.62,
      kickoffAt: window.firstKickoffAt + slot * bestSlipPublicationIntervalMs + offset * 60_000, at: startedAt });
  });
  const indexByFixture = new Map(source.map(({ fixtureId }, index) => [fixtureId, index]));
  const started = performance.now();
  const now = () => startedAt + Math.floor(performance.now() - started);
  let pages = 0;
  const publisher = createDailySlipPublisher({ database: {}, competitionIds: [39], verifyPublicOdds: () => true, now,
    async read(_parameters, context, clock) {
      assert.equal(context.officialFeaturedOnly, true);
      assert.equal(context.forecastRunId, runId);
      pages++;
      const start = context.automaticPage.after ? indexByFixture.get(context.automaticPage.after.fixtureId) + 1 : 0;
      const selections = source.slice(start, start + 100);
      return { asOf: clock.now(), today: window.date,
        range: { startInclusive: window.firstKickoffAt, endExclusive: window.endKickoffExclusive },
        records: selections.map(({ fixtureId, kickoffAt, forecast }) => ({ fixtureId, kickoffAt, forecast: { ...forecast, runId } })),
        featuredSelections: selections, partialCoverage: false, searchLimited: start + selections.length < source.length };
    }, store: { async hourlyState() { return { bandFixtures: new Map(), bandCombinations: new Map(),
      closed: new Set(), publishedHours: new Map() }; },
      append: () => assert.fail('Preparation must not append a public slip') } });
  const batches = await publisher.prepareBatch(window, runId);
  assert.equal(pages, Math.ceil(source.length / 100));
  assert.ok(batches);
  const firstBand = batches.find(({ oddsBand }) => oddsBand === '5-10');
  assert.equal(firstBand.slips.length, slots);
  assert.deepEqual(firstBand.slips.map(({ selections }) => selections[0].kickoffAt),
    Array.from({ length: slots }, (_, index) => window.firstKickoffAt + index * bestSlipPublicationIntervalMs));
  assert.ok(now() < window.deadlineAt);
  t.diagnostic(`${source.length} priced picks across ${slots} windows planned in ${Math.round(performance.now() - started)} ms`);
});

test('the daily planner stops when another cohort page would enter the publication reserve', async () => {
  const window = preMatchBatchWindow('2026-12-06'), runId = fixtureId(95);
  const planDeadline = preMatchBatchSlipPlanDeadline(window);
  assert.equal(planDeadline + 60_000, window.deadlineAt);
  let at = planDeadline - 1, reads = 0;
  const fixture = pricedEditorialSelection(1, { kickoffAt: window.firstKickoffAt, at });
  const publisher = createDailySlipPublisher({ database: {}, competitionIds: [39], verifyPublicOdds: () => true, now: () => at,
    async read(_parameters, _context, clock) {
      const asOf = clock.now();
      reads++;
      at = planDeadline;
      return { asOf, today: window.date, range: { startInclusive: window.firstKickoffAt, endExclusive: window.endKickoffExclusive },
        records: [{ ...fixture, forecast: { ...fixture.forecast, runId } }], featuredSelections: [fixture],
        partialCoverage: false, searchLimited: true };
    }, store: { async hourlyState() { return { bandFixtures: new Map(), bandCombinations: new Map(),
      closed: new Set(), publishedHours: new Map() }; },
      append: () => assert.fail('Preparation must not append a public slip') } });
  assert.equal(await publisher.prepareBatch(window, runId), null);
  assert.equal(reads, 1);
});

test('an ordinary batch append crossing its processing deadline rolls back the publication', async () => {
  const window = preMatchBatchWindow('2026-12-06'), at = window.deadlineAt - 1;
  const f = fixture(); f.advance(at);
  f.afterMembership(() => f.advance(window.deadlineAt));
  const eligible = modelFreeSlip([1], { at, kickoffAt: window.firstKickoffAt + 3_600_000 });
  const result = await f.store.append({ ...hourlyInput(at, [eligible]), day: window.date, commitBefore: window.deadlineAt });
  assert.equal(result.status, 'stale');
  assert.equal(f.rows.length, 0);
  assert.equal(f.batches.length, 0);
});

test('supervised release checks again promptly within its window and skips dated forecast exceptions', async () => {
  const date = '2026-12-06';
  for (const exception of [date, undefined]) {
    const window = preMatchBatchWindow(date, exception), start = exception ? preMatchBatchWindow(addReportingDays(date, 1)).startAt : window.startAt;
    let at = (exception ? window.startAt : start) - 1000;
    const controller = new AbortController(), activations = [], results = [], waits = [];
    await runPreMatchSlipPublisher({ windowForDate: day => preMatchBatchWindow(day, exception), signal: controller.signal, once: false,
      onResult: result => results.push(result.status), now: () => at, activate: async () => {
        activations.push(at);
        const status = !exception && activations.length === 1 ? 'unavailable' : 'published';
        if (status === 'published') controller.abort();
        return { day: date, status, newSlips: status === 'published' ? 1 : 0 };
      }, wait: async duration => { waits.push(duration); at += duration; } });
    assert.deepEqual(activations, exception ? [start] : [start, start + 5000]);
    assert.deepEqual(results, exception ? ['published'] : ['unavailable', 'published']);
    assert.deepEqual(waits.slice(0, exception ? 1 : 2), exception ? [start - window.startAt + 1000] : [1000, 5000]);
  }
});

test('supervised ordinary release reports an unresolved publication once at the real deadline', async () => {
  const date = '2026-12-07', window = preMatchBatchWindow(date);
  const controller = new AbortController(), reports = [];
  let at = window.deadlineAt - 1000;
  await runPreMatchSlipPublisher({
    windowForDate: preMatchBatchWindow, signal: controller.signal, once: false, now: () => at,
    activate: async () => ({ day: date, status: 'unavailable', unavailableReason: 'plan-missing' }),
    onResult: result => {
      reports.push([at, result.status, result.unavailableReason]);
      if (result.unavailableReason === 'deadline') controller.abort();
    },
    wait: async duration => { at += duration; },
  });
  assert.deepEqual(reports, [
    [window.deadlineAt - 1000, 'unavailable', 'plan-missing'],
    [window.deadlineAt, 'unavailable', 'deadline'],
  ]);
});

test('an ignored non-duplicate insert is unavailable and a slow write crossing cutoff rolls back the batch', async () => {
  const ignored = fixture(); ignored.ignoreInsert();
  await assert.rejects(() => ignored.publish(), error => error.reason === 'unavailable');
  assert.equal(ignored.parents.length, 0); assert.equal(ignored.rows.length, 0);
  const late = fixture(); late.afterMembership(() => late.advance(now + 3 * 3_600_000));
  await assert.rejects(() => late.publish(), error => error.reason === 'invalid-input');
  assert.equal(late.parents.length, 0); assert.equal(late.rows.length, 0); assert.equal(late.legs.length, 0);
});

test('published forecasts survive model expiry and preserve the historical odds-target criteria', async () => {
  const f = fixture(); await f.publish();
  f.parents[0].bodyJson.criteria = f.parents[0].bodyJson.criteria.replace('totalMin=2.50', 'totalMin=1.60').replace('totalMax=5.00', 'totalMax=4.99');
  f.parents[0].bodyJson.criteria = f.parents[0].bodyJson.criteria.replace('slips=20', 'slips=10');
  f.advance(model.validUntil + 1);
  assert.equal((await f.store.day(today)).slips[0].slip.totalOdds, '4.00');
  assert.match(f.parents[0].bodyJson.criteria, /totalMin=1.60/);
  assert.match(f.parents[0].bodyJson.criteria, /slips=10/);
});

test('published browse and direct reads retain the identical slip after its first kickoff', async () => {
  const f = fixture(), first = slip(1), later = slip(2);
  const selections = [priceSelection(first.selections[0], '2.00'),
    { ...priceSelection(later.selections[0], '2.00'), kickoffAt: later.selections[0].kickoffAt + 1_800_000 }];
  await f.publish({ slips: [{ ...first, selections }] });
  for (const { fixtureId } of selections) f.fixtureStatuses.set(fixtureId, 'scheduled');
  const before = (await f.store.day(today)).slips[0], sealed = structuredClone([f.parents, f.rows, f.legs]);
  assert.equal(before.status, 'not-started');

  f.advance(selections[0].kickoffAt);
  const direct = (await f.store.day(today)).slips[0];
  const browse = await f.store.browse({ period: 'today', status: 'pending', page: 1, oddsBand: '1.5-5' }, today);
  const view = browse.slips[0];
  assert.equal(direct.status, 'pending');
  assert.deepEqual(view, { ...before, status: 'pending', matchStates: direct.matchStates });
  assert.equal(browse.summary.asOf, selections[0].kickoffAt);
  assert.equal(browse.statistics.pending, 1);
  assert.equal((await f.store.history(query)).records.length, 0, 'unfinished original legs retain the existing history access rule');

  for (const { fixtureId } of selections) {
    f.fixtureStatuses.set(fixtureId, 'finished-regulation');
    f.outcomes.set(fixtureId, 'won');
  }
  const history = await f.store.history(query, true);
  assert.equal(history.records[0].outcome, 'won');
  assert.deepEqual(history.records[0].slip.selections, before.slip.selections);
  assert.equal(history.records[0].slip.totalOdds, before.totalOdds);
  assert.deepEqual([f.parents, f.rows, f.legs], sealed);
});
