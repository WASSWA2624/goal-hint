import assert from 'node:assert/strict';
import test from 'node:test';
import { addReportingDays, getReportingDayBounds } from '../src/domain/calendar.ts';
import { bestSlipOddsBands } from '../src/domain/best-slip-odds-bands.ts';
import { bestSlipFixtureWindow, bestSlipPublicationIntervalMs, rollingStagedSlipKickoffAnchor } from '../src/domain/best-slip-publication-hour.ts';
import { bestSlipDailyCriteria, compareBestSlips } from '../src/domain/best-slips.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { createPublishedSlips, parsePublishedSlipHistoryQuery, slipPublicationIdentity } from '../src/server/slips/published-slips.ts';
import { runPreMatchSlipPublisher } from '../src/server/slips/staged-best-slip-plan.ts';
import { today } from './helpers/live-refresh-fixtures.mjs';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';
import { serializeSlipCriteria } from '../src/domain/slip-builder.ts';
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
  // Seed the historical format so these reader checks do not require a retired writer.
  const seed = ({ day = today, slips = [slip()], oddsBand = '1.5-5', model: archivedModel = model } = {}) => {
    const id = slipPublicationIdentity(day, oddsBand);
    const { calibrationReference, correlationReference, validFrom, validUntil } = archivedModel;
    const metadata = { calibrationReference, correlationReference, validFrom, validUntil };
    const bodyJson = { version: 3, oddsBand, day, publishedAt: at, model: { id: evidenceFingerprint(metadata), ...metadata },
      criteria: serializeSlipCriteria(bestSlipDailyCriteria(day, oddsBand)).toString(),
      count: slips.length, searchLimited: false, partialCoverage: false };
    parents.push({ id, eatDate: new Date(day), oddsBand, publishedAt: new Date(at), modelId: bodyJson.model.id, bodyJson });
    const ordered = [...slips].sort(compareBestSlips);
    for (const [index, archived] of ordered.entries()) {
      const { estimatedProbability, ...value } = archived;
      const rank = index + 1, snapshotJson = databaseSnapshot(JSON.stringify({ slip: value, estimatedProbability }));
      const slipId = evidenceFingerprint({ publicationId: id, rank, snapshot: snapshotJson });
      rows.push({ id: slipId, publicationId: id, rank, snapshotJson, appendBatchId: null });
      legs.push(...value.selections.map(leg => ({ slipId, fixtureId: leg.fixtureId, cycleId: leg.forecast.cycleId, revisionId: leg.forecast.revisionId })));
    }
  };
  return { store, seed, parents, batches, rows, legs, bound, outcomes, fixtureCompletion, fixtureStatuses, currentKickoffs, advance(value) { at = value; }, corrupt() { corrupted = true; },
    ignoreInsert() { ignored = true; }, normalizeNumbers() { normalized = true; }, afterMembership(callback) { afterMembership = callback; } };
}
const query = { from: today, to: today, page: 1, pageSize: 1 };

test('sealed publication identities survive database JSON number normalization', async () => {
  const f = fixture(); f.normalizeNumbers(); f.seed();
  const day = await f.store.day(today);
  assert.equal(day.slips.length, 1);
  assert.equal(day.slips[0].estimatedProbability, 0.75 - Number.EPSILON);
});

test('published share lookup reads the selected slip with an unsigned raw rank', async () => {
  const f = fixture(), first = slip(), selected = slip(2);
  f.seed({ slips: [first, selected] });
  const result = await f.store.day(today, false, undefined, selected.id);
  assert.deepEqual(result.slips.map(view => [view.slip.id, view.rank]), [[selected.id, 2]]);
});

test('publication assigns probability order before sealing snapshot ranks', async () => {
  const f = fixture(), probabilities = [0.75, 0.8, 0.78];
  const slips = probabilities.map((probability, index) => ({ ...slip(index + 1), averageProbability: probability,
    estimatedProbability: probability, selections: slip(index + 1).selections.map(selection => ({ ...selection, probability })) }));
  f.seed({ slips, model: { ...model, estimate: selections => selections[0].probability } });
  assert.deepEqual(f.rows.map(row => row.snapshotJson.estimatedProbability), [0.8, 0.78, 0.75]);
  assert.deepEqual((await f.store.day(today)).slips.map(view => view.estimatedProbability), [0.8, 0.78, 0.75]);
});

test('historical 100.00 quotes appear in Above 50 without rewriting snapshots or public ranks', async () => {
    const f = fixture(), original = slip(), currentBand = '100-200', oldBand = '50-100', price = '100.00';
    f.seed({ oddsBand: currentBand, slips: [{ ...original, totalOdds: price,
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

test('active publications expose counts only; original-cycle completion releases original losses and quotes', async () => {
  const f = fixture(); f.seed();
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
  const f = fixture(); f.seed({ slips: [slip(1), slip(2), slip(3)] });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost'); f.outcomes.set(fixtureId(3), 'void');
  const page = await f.store.history({ ...query, page: 2 });
  assert.equal(page.records.length, 1); assert.equal(page.records[0].rank, 2); assert.equal(page.total, 3);
  assert.equal(page.statistics.total, 3); assert.equal(page.statistics.returnsSampleCount, 2);
  assert.equal(page.statistics.roi, 1); assert.equal(page.statistics.cancelled, 1); assert.equal(page.statistics.void, 0);
  assert.equal((await f.store.history({ ...query, page: 3 })).records[0].outcome, 'void');
  assert.equal((await f.store.history({ ...query, page: 4 })).records.length, 0);
});

test('history status filters only visible records and pagination, retaining the full selected-period metrics', async () => {
  const f = fixture(); f.seed({ slips: [slip(1), slip(2), slip(3), slip(4), slip(5)] });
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
  const f = fixture(); f.seed({ slips: [slip(1), slip(2), slip(3)] });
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
  const f = fixture(); f.seed({ slips: [slip(1), slip(2), slip(3), slip(4)] });
  assert.deepEqual((await f.store.day(today)).statistics, { total: 4, won: 0, lost: 0, pending: 4, void: 0, cancelled: 0 });
  f.outcomes.set(fixtureId(1), 'won'); f.outcomes.set(fixtureId(2), 'lost'); f.outcomes.set(fixtureId(3), 'void');
  const day = await f.store.day(today);
  assert.deepEqual(day.statistics, { total: 4, won: 1, lost: 1, pending: 1, void: 0, cancelled: 1 });
  assert.equal(day.slips.find((view) => view.outcome === 'void').status, 'cancelled');
});

test('a lost leg waits for every result while active selections and quotes stay private', async () => {
  const first = slip(1), second = slip(2);
  const mixed = { ...first, selections: [priceSelection(first.selections[0], '2.00'), priceSelection(second.selections[0], '2.00')] };
  const f = fixture(); f.seed({ slips: [mixed] });
  f.outcomes.set(fixtureId(1), 'lost');
  assert.deepEqual((await f.store.day(today)).statistics, { total: 1, won: 0, lost: 0, pending: 1, void: 0, cancelled: 0 });
  const history = await f.store.history(query);
  assert.deepEqual(history.records, []); assert.equal(history.statistics.lost, 0); assert.equal(history.statistics.pending, 1);
  assert.equal(history.statistics.returnsSampleCount, 0); assert.equal(history.statistics.meanQuotedOdds, null);
  assert.doesNotMatch(JSON.stringify(history), /home-win|5\.00|estimatedProbability/);
  f.outcomes.set(fixtureId(2), 'won');
  assert.equal((await f.store.day(today)).statistics.lost, 1);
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

test('published forecasts survive model expiry and preserve the historical odds-target criteria', async () => {
  const f = fixture(); f.seed();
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
  f.seed({ slips: [{ ...first, selections }] });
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
