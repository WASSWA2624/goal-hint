import assert from 'node:assert/strict';
import test from 'node:test';
import { hashFeedContinuation } from '../src/domain/feed-continuation.ts';
import { maximumFeedWindowRecords } from '../src/domain/match-feed-rules.ts';
import { storedMatchFeedResponseSchema } from '../src/domain/match-feed.ts';
import { createPublicResponseCache } from '../src/server/cache/public-cache.ts';
import { createMatchFeedService } from '../src/server/matches/feed-service.ts';

const at = Date.parse('2026-10-09T08:00:00Z');
const parameters = { date: '2026-10-09', pageSize: '100' };

function fixtureWindow({ knownFixtures, fixtures = 105 } = {}) {
  const firstOrder = Array.from({ length: fixtures }, (_, index) => `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
  const homeTeam = { id: 'home', name: 'Synthetic Home', code: null, logoUrl: null };
  const awayTeam = { id: 'away', name: 'Synthetic Away', code: null, logoUrl: null };
  const competition = { id: 'competition-1', name: 'Synthetic league', country: null, logoUrl: null, countryFlagUrl: null };
  let order = firstOrder, generation = 1n, cached = 0, completedTransactions = 0;
  const transactions = [], selections = [], hydration = [];
  const database = { async transaction(read, options) {
    transactions.push(options);
    const snapshotOrder = order, snapshotGeneration = generation;
    const result = await read({
      publicCacheTag: { findMany: async () => [{ tag: 'date:2026-10-09', generation: snapshotGeneration }] },
      footballImport: { findMany: async () => [] }, dailyRunImport: { findMany: async () => [] },
      dailyRun: { findUnique: async () => null, findMany: async () => [] },
      footballFixture: { async findMany({ where }) {
        const ids = where.id.in;
        hydration.push(ids);
        return ids.toReversed().map((id) => ({ id, homeTeam, awayTeam, season: { competition }, dataVersion: snapshotGeneration,
          kickoff: new Date(at + 3_600_000), retrievedAt: new Date(at - 1), status: 'scheduled', providerStatus: 'NS', activeCycleId: null,
          regulationHome: null, regulationAway: null, regulationVerifiedAt: null, regulationEvidenceRef: null, resultState: null, lifecycleState: null }));
      } },
      async $queryRaw(statement) {
        const text = statement.sql;
        if (text.includes('GROUP BY l.id')) return [{ ...competition, fixtures: BigInt(snapshotOrder.length), knownFixtures: BigInt(knownFixtures ?? snapshotOrder.length) }];
        if (text.includes(' AS performanceAvailable')) return [{ total: BigInt(snapshotOrder.length), available: 0n, performanceAvailable: 0n, void: 0n, exact: null }];
        assert.match(text, /ORDER BY .* LIMIT \? OFFSET \?/su);
        const [limit, offset] = statement.values.slice(-2);
        selections.push({ limit, offset });
        return snapshotOrder.slice(offset, offset + limit).map((id) => ({ id }));
      },
    });
    completedTransactions++;
    return result;
  } };
  const entries = new Map();
  const responseCache = createPublicResponseCache({
    async lookup(key) {
      const generations = { date: String(generation) }, entry = entries.get(key);
      return entry?.generations.date === generations.date ? entry : { generations, value: null, createdAt: null, expiresAt: null };
    },
    async fill(key, _tags, generations, value, createdAt, expiresAt) {
      entries.set(key, { generations, value, createdAt, expiresAt });
      return true;
    },
    async reconcile() { return { acknowledged: 0, removed: 0 }; },
  }, () => at);
  const cache = { read: async (...args) => { cached++; return responseCache.read(...args); } };
  const service = createMatchFeedService({ database, cache, competitionIds: [39], clock: { now: () => at },
    providerOdds: false, includePerformance: false });
  return { service, firstOrder, transactions, selections, hydration, get cached() { return cached; },
    get completedTransactions() { return completedTransactions; },
    advance() { generation++; }, rotate() { generation++; order = [...order.slice(1), order[0]]; return order; },
    replace(ids) { generation++; order = ids; } };
}

test('page validation rejects an inconsistent response after the read transaction completes', async () => {
  const fixture = fixtureWindow({ knownFixtures: 0 });
  await assert.rejects(fixture.service.queryWindow(parameters, 2), (error) => error.code === 'unavailable');
  assert.equal(fixture.completedTransactions, 1);
});

test('a changed source yields adjacent exact pages from one new transaction and 100-fixture hydration batches', async () => {
  const fixture = fixtureWindow(), before = await fixture.service.query(parameters);
  const revisedOrder = fixture.rotate();
  const pages = await fixture.service.queryWindow(parameters, 2);
  const [first, second] = pages;
  assert.equal(fixture.cached, 2);
  assert.deepEqual(fixture.transactions, Array.from({ length: 2 }, () => ({ isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 30_000 })));
  assert.deepEqual(fixture.selections, [{ limit: 100, offset: 0 }, { limit: 200, offset: 0 }]);
  assert.deepEqual(fixture.hydration.map((batch) => batch.length), [100, 100, 5]);
  assert.notEqual(first.paginationVersion, before.paginationVersion);
  assert.equal(first.paginationVersion, second.paginationVersion);
  assert.equal(first.performanceVersion, second.performanceVersion);
  assert.equal(first.asOf, second.asOf);
  assert.deepEqual(pages.flatMap((page) => page.records.map(({ fixtureId }) => fixtureId)), revisedOrder);
  assert.deepEqual(pages.map(({ page, pageSize, nextPage, previousPage, total }) => [page, pageSize, nextPage, previousPage, total]),
    [[1, 100, 2, null, 105], [2, 100, null, 1, 105]]);
  assert.match(first.links.next, /page=2&pageSize=100$/u);
  assert.ok(Object.isFrozen(pages) && pages.every((page) => Object.isFrozen(page.records) && storedMatchFeedResponseSchema.safeParse(page).success));
});

test('an unchanged source reuses the complete window, and a date generation change reloads it', async () => {
  const fixture = fixtureWindow(), first = await fixture.service.queryWindow(parameters, 2);
  assert.deepEqual(await fixture.service.queryWindow(parameters, 2), first);
  assert.equal(fixture.transactions.length, 1);

  const revised = fixture.rotate();
  const next = await fixture.service.queryWindow(parameters, 2);
  assert.equal(fixture.transactions.length, 2);
  assert.notEqual(next[0].paginationVersion, first[0].paginationVersion);
  assert.deepEqual(next.flatMap((page) => page.records.map(({ fixtureId }) => fixtureId)), revised);
});

test('windows keep the requested offset, stop at the genuine end and reject unsafe ranges before opening a transaction', async () => {
  const fixture = fixtureWindow();
  for (const through of [0, 1, 4, 2.5, 10001]) {
    await assert.rejects(fixture.service.queryWindow(parameters, through), (error) => error.code === 'invalid-query');
  }
  assert.equal(fixture.transactions.length, 0);
  const pages = await fixture.service.queryWindow({ ...parameters, page: '2', pageSize: '30' }, 6);
  assert.deepEqual(fixture.selections, [{ limit: 150, offset: 30 }]);
  assert.deepEqual(pages.map(({ page, nextPage, records }) => [page, nextPage, records.length]), [[2, 3, 30], [3, 4, 30], [4, null, 15]]);
  assert.deepEqual(pages.flatMap((page) => page.records.map(({ fixtureId }) => fixtureId)), fixture.firstOrder.slice(30));
});

test('stable checked appends hydrate only the new 50 rows, even when the live generation changes', async () => {
  const fixture = fixtureWindow({ fixtures: 293 });
  const filters = { ...parameters, pageSize: '50' };
  const first = await fixture.service.query(filters);
  let latestVersion = first.paginationVersion;
  for (let page = 2; page <= 6; page++) {
    const start = (page - 1) * 50;
    const hash = await hashFeedContinuation(1, fixture.firstOrder.slice(0, start));
    fixture.advance();
    const response = await fixture.service.query({ ...filters, page: String(page) }, { continuation: { firstPage: 1, hash } });
    assert.notEqual(response.paginationVersion, latestVersion);
    latestVersion = response.paginationVersion;
    assert.deepEqual(response.records.map(({ fixtureId }) => fixtureId), fixture.firstOrder.slice(start, start + 50));
    assert.deepEqual(fixture.hydration.at(-1), fixture.firstOrder.slice(start, start + 50));
    assert.deepEqual(fixture.selections.at(-1), { limit: start + 50, offset: 0 });
  }
  assert.deepEqual(fixture.hydration.map(batch => batch.length), [50, 50, 50, 50, 50, 43]);
  const hash = await hashFeedContinuation(1, fixture.firstOrder.slice(0, 100));
  const revised = fixture.rotate();
  await assert.rejects(fixture.service.query({ ...filters, page: '3' }, { continuation: { firstPage: 1, hash } }),
    error => error.code === 'changed');
  assert.equal(fixture.hydration.length, 6, 'A changed prefix never hydrates or exposes the next page');
  const rebase = await fixture.service.queryWindow(filters, 6);
  assert.deepEqual(rebase.flatMap(page => page.records.map(record => record.fixtureId)), revised);
  assert.deepEqual(fixture.selections.at(-1), { limit: maximumFeedWindowRecords, offset: 0 });
});

test('an opt-in prefix drift uses the same ordered selection and transaction for the bounded rebase', async () => {
  const fixture = fixtureWindow({ fixtures: 400, knownFixtures: 400 });
  const filters = { ...parameters, pageSize: '50', page: '3' };
  const prefix = { firstPage: 1, hash: await hashFeedContinuation(1, fixture.firstOrder.slice(0, 100)) };
  const stable = await fixture.service.queryContinuation(filters, prefix);
  assert.deepEqual(stable.page.records.map(({ fixtureId }) => fixtureId), fixture.firstOrder.slice(100, 150));
  assert.deepEqual(fixture.hydration.map(batch => batch.length), [50]);

  const drift = fixture.rotate(), rebased = await fixture.service.queryContinuation(filters, prefix);
  assert.deepEqual(rebased.pages.map(({ page, records }) => [page, records.length]), [[1, 50], [2, 50], [3, 50]]);
  assert.deepEqual(rebased.pages.flatMap(({ records }) => records.map(({ fixtureId }) => fixtureId)), drift.slice(0, 150));
  assert.ok(rebased.pages.every(page => page.paginationVersion === rebased.pages[0].paginationVersion && page.asOf === rebased.pages[0].asOf));
  assert.deepEqual(fixture.hydration.map(batch => batch.length), [50, 100, 50]);
  assert.deepEqual(fixture.selections, [{ limit: 150, offset: 0 }, { limit: 150, offset: 0 }]);
  assert.equal(fixture.transactions.length, 2);

  fixture.replace(drift.slice(0, 12));
  const shrunken = await fixture.service.queryContinuation(filters, prefix);
  assert.deepEqual(shrunken.pages.map(({ page, nextPage, total, records }) => [page, nextPage, total, records.length]), [[1, null, 12, 12]]);
  fixture.replace([]);
  const empty = await fixture.service.queryContinuation(filters, prefix);
  assert.deepEqual(empty.pages.map(({ page, nextPage, state, records }) => [page, nextPage, state, records.length]), [[1, null, 'no-filter-matches', 0]]);
  const overBudget = { firstPage: 1, hash: await hashFeedContinuation(1, fixture.firstOrder.slice(0, 300)) };
  await assert.rejects(fixture.service.queryContinuation({ ...filters, page: '7' }, overBudget), error => error.code === 'changed');
});
