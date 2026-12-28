import assert from 'node:assert/strict';
import test from 'node:test';
import { getReportingDate, getReportingDayBounds } from '../src/domain/calendar.ts';
import { binaryFeaturedSettlement, verifiedLocalFeaturedBinding } from '../src/domain/local-featured-decision.ts';
import { decideOfficialBestPick, defaultOfficialBestPickPolicy } from '../src/domain/official-best-pick.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { collectPreMatchBatchOddsCatalogs } from '../src/server/live/pre-match-batch-runtime.ts';
import { OddsError } from '../src/server/odds/odds-contract.ts';
import { assertValidatedOdds, authorizeOddsRequest, oddsPolicyHash, oddsPricePageRestartRequestId, oddsPricePageScopeKey,
  oddsRequestParameters, oddsScopeKey, parseOddsPolicy, parseOddsRequest,
  validateOddsObservation } from '../src/server/odds/odds-input.ts';
import { createOddsJobDefinitions, latestOddsSlot, ODDS_CATALOG_TYPE, ODDS_HISTORY_TYPE, ODDS_IMPORT_TYPE, ODDS_JOB_TIMEOUT_MS, ODDS_PROVIDER_WINDOW_MS, ODDS_SWEEP_MS,
  oddsCatalogEnvelope, oddsHistoryScheduleEnvelopes, oddsHistoryScopeId, oddsImportEnvelope, oddsJobOutcome, oddsQuotaAllows, oddsScheduleEnvelopes, oddsSlotDates,
  oddsSlotEnvelopes, releasedBatchOddsSlot } from '../src/server/odds/odds-jobs.ts';
import { canonicalOddsValues, oddsValuesHash, storedOddsBatchSchema } from '../src/server/odds/odds-mysql-store.ts';
import { createOddsReconciliationCandidates, createOddsReconciliationJob, latestOddsReconciliationSlot, oddsReconciliationDue, oddsReconciliationEnvelope,
  ODDS_RECONCILIATION_FIXTURE_LIMIT, PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT, preMatchOddsCoverage } from '../src/server/odds/odds-reconciliation.ts';
import { classifyHistoricalOddsRow, classifyOddsRow, createOddsImportService } from '../src/server/odds/odds-service.ts';
import { createSyntheticOddsAdapter, launchBetCatalog, launchBets, oddsAuthority, oddsBounds, oddsHash, oddsPolicy, oddsRequest, oddsResponse, offsetTime,
  rawOddsRow } from './helpers/odds-fixtures.mjs';

// Synthetic policies, envelopes and prices only (prompt 052). The real adapter runs over a fake transport.
const NOW = Date.parse('2026-10-11T06:00:00.000Z'), DATE = '2026-10-13', KICKOFF = Date.parse('2026-10-13T12:00:00.000Z');
const HOUR = 3_600_000;
const denied = (reason) => (error) => error instanceof OddsError && error.reason === reason;

function harness() {
  let at = NOW;
  const clock = { now: () => at };
  const odds = createSyntheticOddsAdapter(clock, { setTime: (value) => { at = value; } });
  return { clock, odds, set(value) { at = value; } };
}
async function observed(rows, options = {}) {
  const h = harness(), request = oddsRequest('prices', NOW, { date: options.date ?? DATE }), bounds = oddsBounds(NOW, options.bounds);
  h.odds.state.rows = rows;
  if (options.respond) h.odds.state.respond = options.respond;
  const result = await h.odds.adapter.odds.prices({ date: options.queryDate ?? DATE, bookmakerId: 8 }, bounds);
  return { h, request, bounds, result };
}
const row = (id = 101, overrides = {}) => rawOddsRow(id, overrides.kickoff ?? KICKOFF, { update: offsetTime(NOW - 60_000), ...overrides });

test('explicitly suspended pre-match outcomes are excluded before a bookmaker receipt can seal them', async () => {
  const fixture = row();
  const [bet] = fixture.bookmakers[0].bets;
  bet.values[0].suspended = true;
  bet.values[0].odd = '0';
  const { result } = await observed([fixture]);
  const [book] = result.data[0].bookmakers;
  assert.equal(book.bets.find(({ id }) => id === bet.id).values.some(({ label }) => label === bet.values[0].value), false);
  assert.ok(book.bets.find(({ id }) => id === bet.id).values.length);
});

test('odds policies and requests are strict, frozen and bound to one documented bookmaker', () => {
  const policy = parseOddsPolicy(oddsPolicy());
  assert.ok(Object.isFrozen(policy));
  for (const change of [{ bookmakerId: 0 }, { bookmakerId: 4_294_967_296 }, { freshnessMs: 1_000 }, { method: 'shin-v1' }, { contractVersion: 'direct-v3' },
    { mappingVersion: 'launch-odds-v2' }, { retainAfterKickoffMs: HOUR }, { horizonDays: 8 }, { basis: 'median' }, { extra: true }, { evidenceRef: ' ' }]) {
    assert.throws(() => parseOddsPolicy(oddsPolicy(change)), denied('invalid-request'), JSON.stringify(change));
  }
  assert.equal(oddsPolicyHash(oddsPolicy()), oddsPolicyHash(oddsPolicy()));
  assert.notEqual(oddsPolicyHash(oddsPolicy()), oddsPolicyHash(oddsPolicy({ bookmakerId: 6 })));
  const prices = parseOddsRequest(oddsRequest('prices', NOW, { date: DATE }));
  assert.equal(oddsScopeKey(prices), `date:${DATE}:bookmaker:8`);
  assert.deepEqual(oddsRequestParameters(prices), { bookmaker: '8', date: DATE, timezone: 'Africa/Kampala' });
  const bets = parseOddsRequest(oddsRequest('bets', NOW));
  assert.equal(oddsScopeKey(bets), 'bets'); assert.deepEqual(oddsRequestParameters(bets), {});
  for (const request of [oddsRequest('prices', NOW), oddsRequest('bets', NOW, { date: DATE }), oddsRequest('prices', NOW, { date: '2026-02-30' }),
    { ...oddsRequest('bookmakers', NOW), id: 'not-a-hash' }, { ...oddsRequest('bets', NOW), kind: 'live' }]) {
    assert.throws(() => parseOddsRequest(request), denied('invalid-request'));
  }
});

test('authorization, the exact policy and the retention purpose are verified before any provider call', () => {
  const request = oddsRequest('prices', NOW, { date: DATE });
  assert.equal(authorizeOddsRequest(request, oddsAuthority()).date, DATE);
  assert.throws(() => authorizeOddsRequest(request, { ...oddsAuthority(), authorize() { throw new Error('denied'); } }), denied('operation-not-authorized'));
  assert.throws(() => authorizeOddsRequest(request, oddsAuthority({ publicDisplay: false }, oddsPolicy({ bookmakerId: 6 }))), denied('unverified-policy'));
  for (const verifyRetention of [() => 'yes', () => Promise.resolve(true), () => { throw new Error('no'); }]) {
    assert.throws(() => authorizeOddsRequest(request, { ...oddsAuthority(), verifyRetention }), denied('retention-not-authorized'));
  }
});

test('validation keeps exact selectors, ordered pages and each row\'s own retrieval and update times', async () => {
  const { h, request, bounds, result } = await observed([row(103), row(102), row(101)]);
  const observation = validateOddsObservation(request, result, bounds, oddsAuthority(), h.clock);
  assert.equal(observation.status, 'complete'); assert.deepEqual(observation.reasons, []);
  assert.deepEqual(observation.rows.map((entry) => entry.fixtureId), [101, 102, 103]);
  assert.equal(observation.rows[0].source.providerUpdatedAt, NOW - 60_000);
  assert.equal(observation.receivedAt, NOW); assert.equal(observation.requestsDispatched, 1);
  assert.equal(Object.hasOwn(observation.provenance[0], 'quota'), false);
  assert.ok(Object.isFrozen(observation.rows[0].bookmakers[0].bets[0]));
  assert.equal(assertValidatedOdds(observation), observation);
  assert.throws(() => assertValidatedOdds({ ...observation }), denied('invalid-request'));
  // Another bookmaker, an update after retrieval, or a repeated fixture is refused per row.
  const forged = structuredClone(result);
  forged.data[0].bookmakers[0].id = 6;
  forged.data[1].source.providerUpdatedAt = forged.data[1].source.retrievedAt + 1;
  forged.data.push(structuredClone(result.data[2]));
  const refused = validateOddsObservation(request, forged, bounds, oddsAuthority(), h.clock);
  assert.equal(refused.status, 'partial'); assert.deepEqual(refused.rows.map((entry) => entry.fixtureId), [101]);
  assert.deepEqual(refused.reasons, ['invalid-row-or-scope', 'invalid-rows']);
  // A request for another date never accepts this response's selectors or rows.
  const elsewhere = validateOddsObservation(oddsRequest('prices', NOW, { date: '2026-10-14' }), result, bounds, oddsAuthority(), h.clock);
  assert.equal(elsewhere.status, 'failed'); assert.ok(elsewhere.reasons.includes('invalid-source-provenance'));
  // Retrieval after the validation clock, or more requests than the bounds allow, is not an observation.
  assert.equal(validateOddsObservation(request, result, bounds, oddsAuthority(), { now: () => NOW - 1 }).status, 'failed');
  assert.throws(() => validateOddsObservation(request, { ...result, requestsDispatched: bounds.maxRequests + 1 }, bounds, oddsAuthority(), h.clock),
    denied('invalid-result'));
  assert.throws(() => validateOddsObservation(request, result, bounds, { ...oddsAuthority(), verifyObservation: () => false }, h.clock),
    denied('unverified-observation'));
});

test('failed and truncated sweeps are never complete; failed attempts never establish retrieval', async () => {
  const failed = await observed([], { respond: (url) => oddsResponse(url, [], { status: 503 }) });
  const none = validateOddsObservation(failed.request, failed.result, failed.bounds, oddsAuthority(), failed.h.clock);
  assert.equal(none.status, 'failed'); assert.equal(none.rows.length, 0);
  assert.ok(none.reasons.includes('missing-source-provenance') && none.reasons.includes('retrieval-incomplete'));
  assert.equal(none.receivedAt, NOW);
  const rows = Array.from({ length: 11 }, (_, index) => row(200 + index));
  const truncated = await observed(rows, { bounds: { maxPages: 1 } });
  const partial = validateOddsObservation(truncated.request, truncated.result, truncated.bounds, oddsAuthority(), truncated.h.clock);
  assert.equal(partial.status, 'partial'); assert.equal(partial.rows.length, 10); assert.ok(partial.reasons.includes('retrieval-incomplete'));
});

test('an unrestricted price sweep resumes sealed pages and withdraws only after exact coverage', async () => {
  const h = harness(), policy = oddsPolicy({ bookmakerScope: 'all', fallbackBookmakerIds: [6, 7] });
  const request = oddsRequest('prices', NOW, { date: DATE, policy });
  const restartId = oddsPricePageRestartRequestId(request.id);
  assert.notEqual(restartId, request.id);
  const pages = new Map(), receipts = new Map(), withdrawals = [];
  const store = {
    async pricePageBatches(requestId) {
      return [...pages.values()].filter((page) => page.requestId === requestId);
    },
    async pricePageRestartRequested() { return [...receipts.values()].some(({ reasons }) => reasons.includes('pagination-incomplete')); },
    async resolveFixtures(ids) { return new Map(ids.includes(200) ? [[200, { fixtureId: '200', kickoff: KICKOFF, status: 'scheduled' }]] : []); },
    async saveAndApplyPricePage(batch, applications) {
      assert.ok(applications.every(({ fixtureId }) => fixtureId === '200'), 'unknown fixtures never become public offers');
      assert.equal(batch.scopeKey, oddsPricePageScopeKey(batch.requestId), 'old readers require the page scope to match its own request ID');
      const key = `${batch.scopeKey}:${batch.checkpoint.page}`;
      assert.ok(!pages.has(key));
      pages.set(key, batch);
      return { batch, outcomes: [] };
    },
    async saveBatch(batch) { receipts.set(batch.id, batch); return batch; },
    async markWithdrawn(input) { withdrawals.push(input); return 0; },
  };
  h.odds.state.rows = Array.from({ length: 23 }, (_, index) => row(200 + index));
  const service = (maxRequests) => createOddsImportService({ adapter: h.odds.adapter.odds, store,
    accountId: () => oddsHash('account'), authority: oddsAuthority({ publicDisplay: false }, policy),
    bounds: () => oddsBounds(NOW, { maxRequests, maxPages: 4 }), clock: h.clock, resumePricePages: true });
  const partial = await service(1).importDate(request);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.continuation, true);
  assert.equal(oddsJobOutcome(partial).retryable, true);
  assert.equal(withdrawals.length, 0);
  assert.equal(pages.size, 1);
  const initialRows = h.odds.state.rows;
  h.odds.state.rows = initialRows.slice(0, 20);
  const inconsistent = await service(2).importDate(request);
  assert.equal(inconsistent.status, 'partial');
  assert.equal(inconsistent.error.reason, 'pagination-incomplete');
  assert.equal(oddsJobOutcome(inconsistent).retryable, true);
  assert.equal(pages.size, 1, 'a changing provider listing cannot checkpoint the failed page');
  const restartedPartial = await service(1).importDate(request);
  assert.equal(restartedPartial.status, 'partial');
  assert.equal(restartedPartial.timing.restarted, true);
  assert.deepEqual((await store.pricePageBatches(request.id)).map(({ checkpoint }) => checkpoint.totalPages), [3]);
  assert.deepEqual((await store.pricePageBatches(restartId)).map(({ checkpoint }) => checkpoint.totalPages), [2]);
  const complete = await service(1).importDate(request);
  assert.equal(complete.status, 'complete');
  assert.equal(complete.outcomes['unknown-fixture'], 19);
  assert.equal(complete.requestsDispatched, 1);
  assert.equal(complete.timing.startedAt, NOW);
  assert.equal(complete.timing.restarted, true);
  assert.ok(complete.timing.adapterMs >= 0 && complete.timing.writeMs >= 0);
  assert.equal(withdrawals.length, 0);
  assert.deepEqual([...receipts.get(complete.batchId).reasons], ['pagination-restarted']);
  assert.equal(receipts.get(complete.batchId).requestId, request.id, 'the aggregate stays with the durable job');
  assert.equal(pages.size, 3, 'the abandoned page remains sealed with its observations');
  const queries = h.odds.network.map((entry) => new URL(entry.url ?? entry));
  assert.deepEqual(queries.map((query) => query.searchParams.get('page')), ['1', '2', '1', '2']);
  assert.ok(queries.every((query) => !query.searchParams.has('bookmaker') && !query.searchParams.has('bet')));
  assert.equal((await service(2).importDate(request)).batchId, complete.batchId, 'successful retry reuses the exact terminal receipt');
  assert.equal(h.odds.network.length, 4);
  assert.equal(receipts.size, 4);
});

test('a corrupt page is never checkpointed and a stale continuation cannot withdraw fixture prices', async () => {
  const h = harness(), request = oddsRequest('prices', NOW, { date: DATE }), pages = [];
  const rows = Array.from({ length: 11 }, (_, index) => row(200 + index));
  const store = {
    async pricePageBatches() { return [...pages]; },
    async pricePageRestartRequested() { return false; },
    async resolveFixtures() { return new Map(); },
    async saveAndApplyPricePage(batch) { pages.push(batch); return { batch, outcomes: [] }; },
    async saveBatch(batch) { return batch; },
    async markWithdrawn() { assert.fail('an incomplete sweep cannot withdraw fixture prices'); },
  };
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority(),
    accountId: () => oddsHash('account'), bounds: () => oddsBounds(h.clock.now(), { maxPages: 1 }), clock: h.clock, resumePricePages: true });
  h.odds.state.respond = (url) => oddsResponse(url, [...rows.slice(0, 9), { broken: true }], { total: 2 });
  const failed = await service.importDate(request);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.reason, 'schema-error');
  assert.equal(pages.length, 0);
  h.odds.state.respond = undefined;
  h.odds.state.rows = rows;
  assert.equal((await service.importDate(request)).continuation, true);
  assert.equal(pages.length, 1);
  h.set(NOW + HOUR);
  const stale = await service.importDate(request);
  assert.equal(stale.status, 'partial');
  assert.equal(stale.error.reason, 'stale-page-checkpoint');
  assert.equal(stale.continuation, true);
  assert.equal(stale.requestsDispatched, 0);
  assert.deepEqual(h.odds.network.map((url) => url.searchParams.get('page')), ['1', '1']);
});

test('verified empty date pages record provider unavailability without withdrawing existing prices', async () => {
  const h = harness(), request = oddsRequest('prices', NOW, { date: DATE }), receipts = [];
  const store = {
    async pricePageBatches() { return []; },
    async resolveFixtures() { return new Map(); },
    async saveAndApplyPricePage() { assert.fail('no fixture data was observed'); },
    async saveBatch(batch) { storedOddsBatchSchema.parse(batch); receipts.push(batch); return batch; },
    async markWithdrawn() { assert.fail('verified empty responses do not withdraw a date'); },
  };
  for (const [total, resumePricePages] of [[0, true], [1, true], [0, false]]) {
    h.odds.state.respond = (url) => oddsResponse(url, [], { total });
    const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority(),
      accountId: () => oddsHash('account'), bounds: () => oddsBounds(h.clock.now()), clock: h.clock, resumePricePages });
    const result = await service.importDate(request);
    assert.equal(result.status, 'complete');
    assert.equal(result.providerEmpty, true);
    assert.equal(receipts.at(-1).pages[0].totalPages, total);
    assert.deepEqual(receipts.at(-1).fixtures, []);
  }
});

test('targeted refreshes apply only the selected fixture and never withdraw a date', async () => {
  const h = harness(), policy = oddsPolicy({ bookmakerScope: 'all' });
  const request = (fixtureId) => ({ ...oddsRequest('prices', NOW + 5 * 60_000, { date: DATE, policy, id: oddsHash(`target:${fixtureId}`) }), fixtureId });
  const receipts = [], writes = [];
  const store = {
    async pricePageBatches() { return []; },
    async latestBetCatalog() { return null; },
    async resolveFixtures(ids) {
      return new Map(ids.map((externalId) => [externalId, { fixtureId: String(externalId), externalId, kickoff: KICKOFF, status: 'scheduled' }]));
    },
    async saveAndApplyPricePage(batch, applications) {
      storedOddsBatchSchema.parse(batch);
      writes.push(...applications.map(({ row: offer }) => offer.fixtureId));
      return { batch, outcomes: applications.map(() => 'changed') };
    },
    async saveBatch(batch) { storedOddsBatchSchema.parse(batch); receipts.push(batch); return batch; },
    async markWithdrawn() { assert.fail('fixture observations cannot withdraw odds for a date'); },
  };
  h.odds.state.rows = [row(101), row(102)];
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store,
    accountId: () => oddsHash('target-account'), authority: oddsAuthority({ publicDisplay: true }, policy),
    bounds: () => oddsBounds(h.clock.now(), { maxRequests: 1, maxPages: 1, maxRows: 1 }), clock: h.clock, recoverFromCurrentPages: true });
  await assert.rejects(service.importDate(request(101)), denied('invalid-request'));
  const result = await service.importFixture(request(101));
  assert.deepEqual(writes, [101]);
  assert.equal(result.status, 'complete');
  assert.equal(result.requestsDispatched, 1);
  assert.equal(receipts[0].scopeKey, `fixture:101:date:${DATE}:bookmakers:all`);
  assert.equal(h.odds.network[0].searchParams.get('fixture'), '101');
  assert.equal(h.odds.network[0].searchParams.has('date'), false);

  h.odds.state.respond = (url) => oddsResponse(url, [], { total: 0 });
  assert.equal((await service.importFixture(request(103))).status, 'complete');
  assert.deepEqual(receipts[1].fixtures, []);
  assert.equal(receipts[1].pages[0].totalPages, 0);

  h.odds.state.respond = (url) => oddsResponse(url, [row(104), row(102)]);
  assert.equal((await service.importFixture(request(104))).status, 'failed');
  assert.deepEqual(writes, [101]);

  h.odds.state.respond = (url) => oddsResponse(url, [{ ...row(105), bookmakers: [] }]);
  const missing = await service.importFixture(request(105));
  assert.equal(missing.providerEmpty, true);
  assert.equal(missing.outcomes['no-provider-odds'], 1);
  h.odds.state.respond = (url) => oddsResponse(url, [row(106, { bets: [{ id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '0' }] }] })]);
  const invalid = await service.importFixture(request(106));
  assert.equal(invalid.providerEmpty, undefined);
  assert.equal(invalid.outcomes['invalid-provider-odds'], 1);
  assert.deepEqual(writes, [101], 'empty and invalid observations cannot change the odds state');

  h.odds.state.respond = (url) => oddsResponse(url, [row(107, { bets: [{ id: 1, name: 'Match Winner',
    values: [{ value: 'Home', odd: '0', suspended: true }] }] })]);
  const suspended = await service.importFixture(request(107));
  assert.equal(suspended.providerEmpty, undefined);
  assert.equal(suspended.outcomes.apply, 1);
  assert.deepEqual(writes, [101, 107], 'a verified suspension changes current availability');
});

test('bet catalogs validate as sorted unique names without prices', async () => {
  const h = harness(), request = oddsRequest('bets', NOW), bounds = oddsBounds(NOW);
  h.odds.state.bets = [...launchBetCatalog()].reverse();
  const result = await h.odds.adapter.odds.bets(bounds);
  const observation = validateOddsObservation(request, result, bounds, oddsAuthority(), h.clock);
  assert.equal(observation.status, 'complete'); assert.deepEqual(observation.catalog, launchBetCatalog()); assert.deepEqual(observation.rows, []);
  assert.equal(validateOddsObservation(oddsRequest('bookmakers', NOW), result, bounds, oddsAuthority(), h.clock).status, 'failed',
    'a bets response never satisfies a bookmakers request');
});

test('classification never prices unknown, started, rescheduled or non-scheduled fixtures', async () => {
  const { result } = await observed([row(101)]);
  const observation = result.data[0], target = { fixtureId: '00000000-0000-4000-8000-000000000101', externalId: 101, kickoff: KICKOFF, status: 'scheduled' };
  assert.equal(classifyOddsRow(observation, target), 'apply');
  assert.equal(classifyOddsRow(observation, undefined), 'unknown-fixture');
  assert.equal(classifyOddsRow(observation, { ...target, status: 'postponed' }), 'not-scheduled');
  assert.equal(classifyOddsRow(observation, { ...target, kickoff: KICKOFF + 60_000 }), 'kickoff-mismatch');
  assert.equal(classifyOddsRow(observation, { ...target, kickoff: null }), 'kickoff-mismatch');
  assert.equal(classifyOddsRow({ ...observation, source: { ...observation.source, retrievedAt: KICKOFF } }, target), 'after-kickoff');
});

test('historical recovery retains all books and exact quoted lines across UTC quota resets without reviving closing prices', async () => {
  const h = harness(), policy = oddsPolicy(), pages = [], recovered = [], finished = new Map();
  const dateEnd = getReportingDayBounds(DATE).endExclusive;
  const request = { ...oddsRequest('prices', dateEnd, { date: DATE, policy, id: oddsHistoryScopeId(oddsHash('provider'), DATE) }), recovery: true };
  const firstAt = dateEnd + 60_000, secondAt = firstAt + 6 * HOUR;
  h.set(firstAt);
  const first = rawOddsRow(101, KICKOFF, { update: offsetTime(KICKOFF - HOUR) });
  const other = rawOddsRow(101, KICKOFF, { bookmakerId: 9 });
  first.bookmakers.push(...other.bookmakers);
  h.odds.state.rows = [first, ...Array.from({ length: 10 }, (_, index) => rawOddsRow(102 + index, KICKOFF))];
  const store = {
    async completedRecoveryBatch({ requestId }) { return finished.get(requestId) ?? null; },
    async pricePageBatches() { return [...pages]; },
    async resolveFixtures(ids) { return new Map(ids.map(externalId => [externalId, { fixtureId: String(externalId), externalId,
      kickoff: externalId === 103 ? KICKOFF + HOUR : KICKOFF,
      status: externalId === 102 ? 'scheduled' : externalId === 101 ? 'live' : externalId === 104 ? 'postponed' : 'finished-regulation' }])); },
    async saveAndApplyPricePage(batch, applications) {
      pages.push(batch);
      recovered.push(...applications);
      assert.ok(batch.recovery);
      assert.ok(applications.every(({ publicDisplay }) => !publicDisplay), 'historical import does not publish a current price');
      return { batch, outcomes: applications.map(() => 'changed') };
    },
    async saveBatch(batch) { if (batch.status === 'complete') finished.set(batch.requestId, batch); return batch; },
    async markWithdrawn() { assert.fail('a historical scope never withdraws any offer'); },
  };
  const service = (maxRequests, admission) => createOddsImportService({ adapter: h.odds.adapter.odds, store,
    accountId: () => oddsHash(admission), authority: oddsAuthority({ publicDisplay: true }, policy),
    bounds: () => oddsBounds(h.clock.now(), { maxRequests }), clock: h.clock });
  const partial = await service(1, 'day-1').importHistoricalDate(request);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.continuation, true);
  h.set(secondAt);
  const complete = await service(2, 'day-2').importHistoricalDate(request);
  assert.equal(complete.status, 'complete');
  assert.equal(complete.requestsDispatched, 1);
  assert.equal(complete.outcomes.recover, 9);
  assert.equal(complete.outcomes['awaiting-start'], 1);
  assert.equal(complete.outcomes['kickoff-mismatch'], 1);
  assert.deepEqual(recovered[0].row.bookmakers.map(({ id }) => id), [8, 9]);
  assert.deepEqual(recovered[0].row.bookmakers[1].bets.find(({ id }) => id === 5).values.map(({ label }) => label),
    ['Over 1.5', 'Under 1.5', 'Over 2.5', 'Under 2.5']);
  assert.equal(recovered[0].row.source.providerUpdatedAt, KICKOFF - HOUR);
  assert.equal(recovered[0].row.source.retrievedAt, firstAt);
  assert.equal(recovered[1].row.fixtureId, 102, 'past-kickoff offers can wait privately for authoritative status evidence');
  assert.equal(recovered.at(-1).row.source.providerUpdatedAt, null);
  assert.equal(recovered.at(-1).row.source.retrievedAt, secondAt);
  assert.deepEqual(pages.map(({ accountId }) => accountId), [oddsHash('day-1'), oddsHash('day-2')]);
  assert.equal((await service(1, 'day-3').importHistoricalDate(request)).batchId, complete.batchId);
  const queries = h.odds.network.map((entry) => new URL(entry.url ?? entry));
  assert.deepEqual(queries.map((url) => url.searchParams.get('page')), ['1', '2']);
  assert.ok(queries.every((url) => url.pathname === '/odds' && !url.searchParams.has('bookmaker') && !url.searchParams.has('bet')));
});

test('the current date reuses one provider page for scheduled and recovered observations', async () => {
  const h = harness(), policy = oddsPolicy({ bookmakerScope: 'all' }), at = KICKOFF + 60_000;
  h.set(at);
  h.odds.state.rows = [rawOddsRow(101, KICKOFF), rawOddsRow(102, KICKOFF + HOUR)];
  const store = {
    async pricePageBatches() { return []; },
    async resolveFixtures(ids) { return new Map(ids.map((externalId) => [externalId, { fixtureId: String(externalId), externalId,
      kickoff: externalId === 101 ? KICKOFF : KICKOFF + HOUR, status: externalId === 101 ? 'live' : 'scheduled' }])); },
    async saveAndApplyPricePage(batch, applications) {
      assert.equal(batch.recovery, undefined);
      assert.deepEqual(batch.fixtures.map(({ outcome }) => outcome), ['recover', 'apply']);
      assert.equal(applications.length, 2);
      assert.equal(classifyHistoricalOddsRow(applications[1].row, { kickoff: KICKOFF + HOUR, status: 'scheduled' }), 'awaiting-start');
      return { batch, outcomes: ['changed', 'changed'] };
    },
    async saveBatch(batch) { return batch; },
    async markWithdrawn() { return 0; },
  };
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority({ publicDisplay: false }, policy),
    accountId: () => oddsHash('current-quota'), clock: h.clock, bounds: () => oddsBounds(at), resumePricePages: true, recoverFromCurrentPages: true });
  const summary = await service.importDate(oddsRequest('prices', latestOddsSlot(at), { date: DATE, policy }));
  assert.equal(summary.outcomes.recover, 1);
  assert.equal(summary.outcomes.apply, 1);
  assert.equal(summary.requestsDispatched, 1);
  assert.equal(h.odds.network.length, 1);
});

test('an empty historical response seals no coverage without starting a fixture page or withdrawing a price', async () => {
  const h = harness(), dateEnd = getReportingDayBounds(DATE).endExclusive;
  h.set(dateEnd + 60_000);
  h.odds.state.respond = (url) => oddsResponse(url, [], { total: 0 });
  let saved;
  const store = {
    async pricePageBatches() { return []; },
    async completedRecoveryBatch() { return saved ?? null; },
    async saveBatch(batch) { saved = batch; return batch; },
    async saveAndApplyPricePage() { assert.fail('an explicit provider zero page has no observations'); },
    async markWithdrawn() { assert.fail('empty historical scope cannot withdraw'); },
  };
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority(),
    accountId: () => oddsHash('empty-history'), bounds: () => oddsBounds(h.clock.now()), clock: h.clock });
  const request = { ...oddsRequest('prices', dateEnd, { date: DATE }), recovery: true };
  assert.equal((await service.importHistoricalDate(request)).status, 'complete');
  assert.equal(saved.pages[0].totalPages, 0);
  assert.deepEqual(saved.fixtures, []);
  assert.ok(saved.missingCoverage.includes('odds-coverage-not-established'));
  assert.equal((await service.importHistoricalDate(request)).requestsDispatched, 0);
});

test('canonical snapshot values ignore provider ordering', () => {
  const values = [{ label: 'Home', odd: '1.85' }, { label: 'Away', odd: '4.2' }, { label: 'Draw', odd: '3.4' }];
  assert.deepEqual(canonicalOddsValues(values).map((value) => value.label), ['Away', 'Draw', 'Home']);
  assert.equal(oddsValuesHash(values), oddsValuesHash([...values].reverse()));
  assert.notEqual(oddsValuesHash(values), oddsValuesHash([{ label: 'Home', odd: '1.9' }, ...values.slice(1)]));
});

test('reconciliation distinguishes usable odds, missing bets, partial selections, and stale near-kickoff prices', () => {
  const offers = launchBets().map(({ id: betId, name: betName, values }) => ({ betId, betName,
    values: values.map(({ value: label, odd }) => ({ label, odd })) }));
  const quote = { checkedAt: NOW - HOUR, bookmakers: [{ offers }] };
  assert.equal(preMatchOddsCoverage(undefined, true, NOW), 'missing-odds');
  assert.equal(preMatchOddsCoverage({ ...quote, bookmakers: [{ offers: offers.slice(1) }] }, true, NOW), 'missing-market');
  assert.equal(preMatchOddsCoverage({ ...quote, bookmakers: [{ offers: [{ ...offers[0], values: offers[0].values.slice(1) }, ...offers.slice(1)] }] },
    true, NOW), 'missing-selection');
  assert.equal(preMatchOddsCoverage(quote, true, NOW), 'complete');
  assert.equal(preMatchOddsCoverage({ ...quote, checkedAt: NOW - 3 * HOUR }, true, NOW), 'complete');
  assert.equal(preMatchOddsCoverage({ ...quote, checkedAt: NOW - 3 * HOUR }, false, NOW), 'complete');
  const providerStale = [{ ...offers[0], providerUpdatedAt: NOW - 3 * HOUR }, ...offers.slice(1)];
  assert.equal(preMatchOddsCoverage({ ...quote, bookmakers: [{ offers: providerStale }] }, true, NOW), 'complete',
    'a recent fetch does not refresh the provider clock');
  assert.equal(preMatchOddsCoverage({ ...quote, bookmakers: [{ offers: providerStale }, { offers: [offers[0]] }] }, true, NOW), 'complete',
    'another fresh exact quote fills the same selection');
});

test('new fixtures are immediately due while empty odds and failures have independent retry pacing', () => {
  const future = { kickoffAt: NOW + 12 * HOUR, observedAt: null };
  const near = { ...future, kickoffAt: NOW + HOUR };
  const prior = (ms, status, providerEmpty = false) => ({ lastCheck: { receivedAt: new Date(NOW - ms), status, providerEmpty } });
  assert.equal(oddsReconciliationDue(NOW, future), true);
  assert.equal(oddsReconciliationDue(NOW, { ...future, ...prior(HOUR, 'complete', true) }), false);
  assert.equal(oddsReconciliationDue(NOW, { ...future, ...prior(3 * HOUR, 'complete', true) }), true);
  assert.equal(oddsReconciliationDue(NOW, { ...near, ...prior(HOUR / 2, 'complete', true) }), true);
  assert.equal(oddsReconciliationDue(NOW, { ...near, ...prior(10_000, 'failed') }), false);
  assert.equal(oddsReconciliationDue(NOW, { ...near, ...prior(60_000, 'failed') }), true);
  assert.equal(oddsReconciliationDue(NOW, { ...near, ...prior(60_000, 'failed'), observedAt: NOW - 30_000 }), false);
  assert.equal(oddsReconciliationDue(NOW, { ...future,
    lastCheck: { receivedAt: new Date(NOW - 10_000), status: 'complete', providerInvalid: 1 } }), false);
  assert.equal(oddsReconciliationDue(NOW, { ...future,
    lastCheck: { receivedAt: new Date(NOW - 60_000), status: 'complete', providerInvalid: 1 } }), true);
  assert.equal(oddsReconciliationDue(NOW, { ...near, kickoffAt: NOW }), false);
});

test('reconciliation prioritizes published forecasts with no exact price in effective cutoff order', async () => {
  const fixture = (id, minutes, cutoff = null, overrides = {}) => {
    const kickoff = new Date(NOW + minutes * 60_000);
    const cycle = cutoff === null ? null : { id: `cycle-${id}`, state: 'open', kickoffAt: kickoff, scheduleVersion: 1,
      cutoffAt: new Date(NOW + cutoff * 60_000), currentSet: { id: `revision-${id}`, publishedAt: new Date(NOW - 1), scheduleVersion: 1 },
      publicationBarrier: null, ...overrides };
    return { id: `fixture-${id}`, externalId: BigInt(id), kickoff, activeCycle: cycle, oddsState: null, lifecycleState: null };
  };
  const fixtures = [fixture(101, 15), fixture(102, 60, 35), fixture(103, 80, 25), fixture(104, 45, 32,
    { publicationBarrier: { closedAt: new Date(NOW) } }), fixture(105, 30, 20, { currentSet: null }), fixture(106, 40, 10),
    fixture(107, 85, 5), fixture(108, 88, 5, { scheduleVersion: 2 })];
  const marketKey = 'goal:full-time:totals:total:1.5:binary', selection = 'over';
  const { betId, betName, label } = verifiedLocalFeaturedBinding(marketKey, selection);
  const observedAt = NOW - 1_000, pricedFixture = fixtures.find(({ externalId }) => externalId === 106n);
  const kickoffAt = pricedFixture.kickoff.getTime();
  const decision = decideOfficialBestPick({ fixtureId: pricedFixture.id, kickoffAt, decisionAt: NOW, quotesPermitted: true,
    outcomes: [{ marketKey, selection, confidence: 70, modelVersion: 'poisson-test', calibrationVersion: null,
      settlementProbabilities: binaryFeaturedSettlement(0.8) }],
    quotes: { fixtureId: pricedFixture.id, kickoffAt, checkedAt: observedAt, provenance: 'pre-match', bookmakers: [{ bookmakerId: 1,
      bookmakerName: 'Synthetic bookmaker', offers: [{ betId, betName, values: [{ label, odd: '1.15' }], observedAt, checkedAt: observedAt,
        providerUpdatedAt: observedAt, snapshotId: oddsHash('forecast-price-snapshot'), receiptId: oddsHash('forecast-price-receipt') }] }] } });
  assert.equal(decision.status, 'priced');
  const revisionId = pricedFixture.activeCycle.currentSet.id, triggerKey = oddsHash('forecast-price-trigger');
  const priced = { id: evidenceFingerprint({ revisionId, triggerKey, decisionVersion: decision.version }), revisionId, triggerKey,
    fixtureId: pricedFixture.id, cycleId: pricedFixture.activeCycle.id, valid: true, decisionVersion: decision.version,
    decisionJson: decision, status: decision.status, marketKey, pickKey: selection, decidedAt: new Date(decision.selectedAt) };
  const tx = { footballFixture: { findMany: async () => fixtures }, oddsImportBatch: { findFirst: async () => ({ id: 'catalog' }) },
    async $queryRaw(query) {
      if (query.text?.includes('FROM OfficialBestPickRevision')) return query.values.includes(revisionId) ? [priced] : [];
      if (!query.text?.includes('CASE WHEN c.state')) return [];
      return fixtures.filter(({ id }) => query.values.includes(id)).map(({ id, externalId, kickoff, activeCycle }) => ({
        fixtureId: id, externalId, kickoff: externalId === 107n ? new Date(kickoff.getTime() + HOUR) : kickoff,
        state: activeCycle.state, cycleId: activeCycle.id, revisionId: activeCycle.currentSet.id,
      }));
    } };
  const database = { transaction: async (read) => read(tx) };
  const select = createOddsReconciliationCandidates({ database, competitionIds: [39], policy: oddsPolicy() });
  const result = await select(NOW, 3);
  assert.deepEqual(result.candidates.map(({ fixtureId, forecastCutoffAt }) => [fixtureId, forecastCutoffAt]),
    [[103, NOW + 25 * 60_000], [102, NOW + 35 * 60_000], [101, undefined]]);
  assert.equal(result.selectedWithoutForecastOdds, 2);
  assert.equal(result.backlog, 5);
  assert.equal(result.forecastPriceReadFailed, false);

  const fallback = await createOddsReconciliationCandidates({ database: { transaction: async (read, { timeout }) => {
    if (timeout === 5000) throw new Error('Exact price read timed out.');
    return read(tx);
  } }, competitionIds: [39], policy: oddsPolicy() })(NOW, 3);
  assert.deepEqual(fallback.candidates.map(({ fixtureId }) => fixtureId), [101, 105, 106]);
  assert.equal(fallback.selectedWithoutForecastOdds, 0);
  assert.equal(fallback.forecastPriceReadFailed, true);

  const unavailable = Array.from({ length: 10 }, (_, i) => fixture(200 + i, 30 + i, 15 + i));
  const checked = [];
  const shortlisting = { transaction: async (read) => read({ ...tx, footballFixture: { findMany: async () => unavailable },
    async $queryRaw(query) {
      if (query.text?.includes('CASE WHEN c.state')) checked.push(...query.values.filter(value => typeof value === 'string' && value.startsWith('fixture-')));
      return [];
    } }) };
  const bounded = await createOddsReconciliationCandidates({ database: shortlisting, competitionIds: [39], policy: oddsPolicy() })(NOW, 2);
  assert.equal(checked.length, 6);
  assert.deepEqual(bounded.candidates.map(({ fixtureId }) => fixtureId), [200, 201]);
  assert.equal(bounded.selectedWithoutForecastOdds, 0);
});

test('batch targets unchecked fixtures with evidence of odds coverage ahead of repeats and retains all competitions', async () => {
  const policy = oddsPolicy(), window = preMatchBatchWindow(getReportingDate(NOW)), now = window.startAt + HOUR;
  const fixture = (externalId, odds, oddsState = null) => ({ id: `fixture-${externalId}`, externalId: BigInt(externalId),
    kickoff: new Date(window.firstKickoffAt + externalId * 60_000), activeCycle: null, lifecycleState: null, oddsState,
    season: { coverage: odds === null ? null : { odds } } });
  const fixtures = [fixture(101, false), fixture(102, true), fixture(103, false, {
    policyHash: oddsPolicyHash(policy), lastRetrievedAt: new Date(now - 1_000), withdrawnAt: null,
  }), fixture(104, true), fixture(105, true)];
  const date = window.date;
  const check = (fixtureId, status) => ({ scopeKey: oddsScopeKey({ kind: 'prices', fixtureId, date, policy }), status,
    receivedAt: new Date(now - 60_000), providerEmpty: status === 'complete', providerInvalid: false });
  const tx = { footballFixture: { findMany: async () => fixtures }, oddsImportBatch: { findFirst: async () => ({ id: 'catalog' }) },
    async $queryRaw(query) {
      return query.text?.includes('ROW_NUMBER() OVER (PARTITION BY scopeKey') ? [check(104, 'failed'), check(105, 'complete')] : [];
    } };
  const choose = createOddsReconciliationCandidates({ database: { transaction: (read) => read(tx) }, competitionIds: [39], policy,
    batchScope: { window, officialPolicy: defaultOfficialBestPickPolicy } });
  const result = await choose(now, PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT);
  assert.deepEqual(result.candidates.map(item => item.fixtureId), [103, 102, 101, 104]);
  assert.ok(result.candidates.every(item => item.forecastCutoffAt === window.prepareDeadlineAt));
  assert.equal(result.readyAtPreparationClose, 0);
  assert.equal(result.deferred, 1);
});

test('released-batch reconciliation targets missing prices without refreshing saved odds', async () => {
  const policy = oddsPolicy(), policyHash = oddsPolicyHash(policy), window = preMatchBatchWindow(getReportingDate(NOW));
  const fixture = (externalId, minutes, cycleOverrides = {}) => {
    const kickoff = new Date(NOW + minutes * 60_000);
    return { id: `00000000-0000-4000-8000-${String(externalId).padStart(12, '0')}`,
      externalId: BigInt(externalId), kickoff, oddsState: null, lifecycleState: null,
      activeCycle: { id: `cycle-${externalId}`, state: 'open', kickoffAt: kickoff, scheduleVersion: 1,
        cutoffAt: new Date(kickoff.getTime() - 15 * 60_000), publicationBarrier: null,
        currentSet: { id: `revision-${externalId}`, publishedAt: new Date(NOW - HOUR), scheduleVersion: 1 }, ...cycleOverrides } };
  };
  const missing = fixture(101, 60), overnight = fixture(102, 16 * 60);
  const fixtures = [missing, overnight, fixture(103, 50, { currentSet: null }), fixture(104, 55, { state: 'closed' }),
    fixture(105, 70, { publicationBarrier: { closedAt: new Date(NOW) } }), fixture(106, 20, { cutoffAt: new Date(NOW) })];
  const aging = fixture(107, 150), fresh = fixture(108, 160), checkedAt = NOW - 2 * HOUR;
  const pricedFixtures = [aging, fresh].map((record) => ({ ...record,
    oddsState: { policyHash, lastRetrievedAt: new Date(checkedAt), withdrawnAt: null } }));
  const values = [{ label: 'Home', odd: '1.85' }], bookmakerId = 8, betId = 1, betName = 'Match Winner';
  const bet = { betId, betName, valuesHash: oddsValuesHash(values) };
  const sealed = (body) => ({ id: body.id, validIntegrity: 1, integrity: oddsHash(body.id), body });
  const receipt = (kind, additions) => sealed({ id: oddsHash(`released-${kind}`), kind, scopeKey: kind, policyHash,
    accountId: oddsHash('released-account'), requestId: oddsHash('released-request'), status: 'complete', requestsDispatched: 1,
    receivedAt: checkedAt, slot: checkedAt, date: null, contractVersion: 'test', reasons: [], missingCoverage: [],
    pages: [], fixtures: [], catalog: [], ...additions });
  const catalog = receipt('bets', { catalog: [{ id: betId, name: betName }] });
  const prices = receipt('prices', { pages: [{ provider: 'api-football', endpoint: 'odds', fromCache: false, retrievedAt: checkedAt,
    providerUpdatedAt: null, currentPage: 1, totalPages: 1, requestParameters: {}, contractVersion: 'test' }],
    fixtures: pricedFixtures.map(({ externalId, kickoff }) => ({ externalId: Number(externalId),
      observationHash: oddsHash(String(externalId)), outcome: 'apply', quoteManifest: { bookmakerId, kickoffAt: kickoff.getTime(), bets: [bet] } })) });
  const states = pricedFixtures.map(({ id: fixtureId, externalId, kickoff }, index) => ({ fixtureId, externalId, kickoff, policyHash,
    latestBatchId: prices.id, lastRetrievedAt: new Date(checkedAt), lastProviderUpdatedAt: new Date(index === 0 ? NOW - 6 * HOUR : checkedAt) }));
  const snapshots = states.map(({ fixtureId }) => {
    const identity = { fixtureId, bookmakerId, bookmakerName: 'Synthetic bookmaker', previousId: null, ...bet };
    return { ...sealed({ ...identity, id: evidenceFingerprint(identity), retrievedAt: checkedAt, providerUpdatedAt: null,
      retainUntil: NOW + HOUR, values }), batchId: prices.id, fixtureId, bookmakerId, betId };
  });
  let transactions = 0;
  const tx = {
    footballFixture: { async findMany({ where }) {
      assert.equal(where.status, 'scheduled');
      assert.equal(where.kickoff.gte.getTime(), window.firstKickoffAt);
      assert.equal(where.kickoff.lt.getTime(), window.endKickoffExclusive);
      return [...fixtures, ...pricedFixtures];
    } },
    oddsImportBatch: { findFirst: async () => ({ id: 'catalog' }) },
    async $queryRaw(query) {
      const sql = Array.isArray(query) ? query.join(' ') : query.text;
      if (sql.includes('JOIN FixtureOddsState s')) return states;
      if (sql.includes("WHERE scopeKey='bets'")) return [catalog];
      if (sql.includes('FROM OddsImportBatch WHERE id IN')) return [prices];
      if (sql.includes('FROM ProviderOddsSnapshot')) return snapshots;
      assert.match(sql, /WHERE scopeKey IN|FROM FootballFixtureAudit/u, 'odds-only reconciliation does not read official picks');
      return [];
    },
  };
  const select = createOddsReconciliationCandidates({ database: { transaction: (read) => { transactions++; return read(tx); } },
    competitionIds: [39], policy, releasedBatchWindow: (at) => at >= window.releaseAt ? window : null });
  assert.deepEqual((await select(window.releaseAt - 1, 24)).candidates, []);
  assert.equal(transactions, 0);

  const result = await select(NOW, 24);
  assert.equal(transactions, 1);
  assert.equal(result.captured, 2);
  assert.deepEqual(result.candidates, [missing, overnight].map(({ externalId, kickoff, activeCycle }) => ({
    fixtureId: Number(externalId), kickoffAt: kickoff.getTime(), date: getReportingDate(kickoff.getTime()),
    forecastCutoffAt: activeCycle.cutoffAt.getTime(),
  })));
});

test('reconciliation uses one fenced job per staggered slot, reports provider empties, and retries a transient failure', async () => {
  const now = NOW + 5 * 60_000;
  const slot = latestOddsReconciliationSlot(now);
  const envelope = oddsReconciliationEnvelope(slot);
  assert.equal(slot, now);
  assert.equal(latestOddsReconciliationSlot(now - 1), now - HOUR / 2);
  assert.equal(oddsReconciliationEnvelope(latestOddsReconciliationSlot(now + 5_000)).idempotencyKey, envelope.idempotencyKey);
  const requests = [], records = [], reports = [];
  const service = { async importFixture(request) {
    requests.push(request);
    return request.fixtureId === 101 ? oddsSummary({ requestsDispatched: 1, providerEmpty: true }) :
      oddsSummary({ status: 'failed', requestsDispatched: 1, error: { reason: 'rate-limited', retryable: true } });
  } };
  const dependencies = { enabled: () => true, now: () => now, policy: () => oddsPolicy(), service,
    candidates: async (at, limit) => {
      assert.equal(at, now); assert.equal(limit, ODDS_RECONCILIATION_FIXTURE_LIMIT);
      return { candidates: [101, 102, 103].map(fixtureId => ({ fixtureId, date: DATE, kickoffAt: KICKOFF, reason: 'missing-odds' })),
        coverage: { 'missing-odds': 3 }, backlog: 0 };
    },
    usage: async () => ({ remaining: 100, used: 10, oddsUsed: 2 }), allowance: { floor: 50, spare: 20, reserve: 5 },
    report: (report) => reports.push(report),
  };
  const context = { lease: { jobId: oddsHash('reconciliation-job'), attemptId: oddsHash('first-attempt') }, signal: new AbortController().signal,
    async checkpoint() {}, async recordUsage(record) { records.push(record); }, remainingMs: () => 300_000 };
  const job = createOddsReconciliationJob(dependencies);
  assert.deepEqual(await job.handle(envelope.payload, context), { status: 'failed', reason: 'rate-limited', retryable: true });
  assert.deepEqual(requests.map(({ fixtureId, reconciliationDeadlineAt }) => [fixtureId, reconciliationDeadlineAt]),
    [[101, envelope.expiresAt], [102, envelope.expiresAt]]);
  assert.deepEqual(requests.map(({ id }) => id), [101, 102].map(fixtureId => evidenceFingerprint({ jobId: context.lease.jobId, fixtureId })));
  assert.deepEqual(records.map(({ requests, phase }) => [requests, phase]), [[1, 'completed'], [1, 'completed']]);
  assert.deepEqual(records.map(({ requestReference }) => requestReference), requests.map(({ id }) => evidenceFingerprint({ id, attemptId: context.lease.attemptId })));
  assert.deepEqual(reports.map(({ selected, completed, empty, failed, requests }) => [selected, completed, empty, failed, requests]), [[3, 1, 1, 1, 2]]);
  const deferred = createOddsReconciliationJob({ ...dependencies, usage: async () => ({ remaining: 3, used: 100, oddsUsed: 5 }) });
  assert.deepEqual(await deferred.handle(envelope.payload, context), { status: 'failed', reason: 'rate-limited', retryable: false });
  assert.equal(requests.length, 2);
});

test('batch reconciliation repeats a fixture in the same and later slots with independent checkpoints and usage', async () => {
  const h = harness(), policy = oddsPolicy(), pages = [], receipts = [], reports = [], requests = [], records = new Map();
  const fixtureId = 101, cutoff = NOW + 2 * HOUR;
  h.odds.state.rows = [row(fixtureId)];
  const store = {
    async pricePageBatches(id) { return pages.filter(({ requestId }) => requestId === id); },
    async resolveFixtures() { return new Map([[fixtureId, { fixtureId: String(fixtureId), kickoff: KICKOFF, status: 'scheduled' }]]); },
    async saveAndApplyPricePage(batch) { pages.push(batch); return { batch, outcomes: ['changed'] }; },
    async saveBatch(batch) { receipts.push(batch); return batch; },
  };
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority(), clock: h.clock,
    accountId: () => oddsHash('account'), bounds: () => oddsBounds(h.clock.now(), { maxRequests: 1, maxPages: 1 }), resumePricePages: true });
  const dependencies = { enabled: () => true, now: h.clock.now, policy: () => policy,
    service: { importFixture(request, ...args) { requests.push(request); return service.importFixture(request, ...args); } },
    candidates: async (_now, limit) => {
      assert.equal(limit, PRE_MATCH_BATCH_ODDS_FIXTURE_LIMIT);
      return { candidates: [{ fixtureId, date: DATE, kickoffAt: KICKOFF, forecastCutoffAt: cutoff }] };
    },
    usage: async () => ({ remaining: 100, used: 10, oddsUsed: 2 }), allowance: { floor: 50, spare: 20, reserve: 5 },
    report: (report) => reports.push(report) };
  const context = { lease: { jobId: oddsHash('batch-prepare'), attemptId: oddsHash('batch-attempt') }, signal: new AbortController().signal,
    async checkpoint() {}, async recordUsage(record) {
      assert.equal(records.has(record.requestReference), false, 'one prepare attempt must record each targeted call separately');
      records.set(record.requestReference, record);
    }, deadlineAt: NOW + 3 * HOUR, remainingMs: () => 300_000 };
  const roundTimes = [NOW + 5 * 60_000, NOW + 10 * 60_000, NOW + 35 * 60_000];
  for (const [round, at] of roundTimes.entries()) {
    h.set(at);
    const { payload } = oddsReconciliationEnvelope(latestOddsReconciliationSlot(at));
    const job = createOddsReconciliationJob({ ...dependencies, batchRoundId: `round-${round}` });
    assert.deepEqual(await job.handle(payload, context), { status: 'succeeded' });
  }
  assert.deepEqual(h.odds.network.map(url => url.searchParams.get('fixture')), ['101', '101', '101']);
  assert.deepEqual(requests.map(({ reconciliationDeadlineAt }) => reconciliationDeadlineAt), roundTimes.map(() => cutoff));
  assert.deepEqual(pages.map(({ slot }) => slot), roundTimes.map(at => latestOddsReconciliationSlot(at)));
  assert.equal(new Set(pages.map(({ scopeKey }) => scopeKey)).size, 3);
  assert.equal(new Set(receipts.map(({ scopeKey }) => scopeKey)).size, 1, 'the fixture cooldown uses the same scope in every round');
  assert.deepEqual([...records.values()].map(({ phase, requests }) => [phase, requests]), Array.from({ length: 3 }, () => ['completed', 1]));
  assert.deepEqual(reports.map(({ selected, completed, requests }) => [selected, completed, requests]), [[1, 1, 1], [1, 1, 1], [1, 1, 1]]);
});

test('batch odds reuse a verified catalog after an empty result and retry only missing catalog receipts', async () => {
  const h = harness(), policy = oddsPolicy(), receipts = [], prices = [], records = [];
  const window = preMatchBatchWindow(getReportingDate(NOW)), kickoff = window.firstKickoffAt + HOUR, fixtureId = 101;
  const providerDay = { accountId: oddsHash('batch-catalog-account'), periodId: oddsHash('batch-catalog-period'), endsAt: window.prepareDeadlineAt };
  const store = {
    async hasCompleteCatalog(kind, since, scope) {
      assert.equal(since, window.startAt);
      assert.equal(scope.accountId, providerDay.accountId);
      assert.equal(scope.policyHash, oddsPolicyHash(policy));
      return receipts.some(batch => batch.kind === kind && batch.requestId === scope.requestId && batch.status === 'complete');
    },
    async saveBatch(batch) { storedOddsBatchSchema.parse(batch); receipts.push(batch); return batch; },
    async saveBetObservations() {},
    async latestBetCatalog() {
      const batch = receipts.findLast(({ kind, status }) => kind === 'bets' && status === 'complete');
      return batch ? new Map(batch.catalog.map(({ id, name }) => [id, name])) : null;
    },
    async resolveFixtures() { return new Map([[fixtureId, { fixtureId: String(fixtureId), kickoff, status: 'scheduled' }]]); },
    async pricePageBatches() { return []; },
    async saveAndApplyPricePage(batch, applications) { prices.push(...applications); return { batch, outcomes: ['changed'] }; },
    async markWithdrawn() { return 0; },
  };
  const service = createOddsImportService({ adapter: h.odds.adapter.odds, store, authority: oddsAuthority({ publicDisplay: true }),
    accountId: () => providerDay.accountId, bounds: () => oddsBounds(h.clock.now()), clock: h.clock, resumePricePages: true });
  h.odds.state.bets = launchBetCatalog();
  h.set(window.startAt - 60_000);
  await service.importCatalog(oddsRequest('bets', h.clock.now()));
  h.odds.state.bets = [];
  h.set(window.startAt + 60_000);
  h.odds.state.rows = [rawOddsRow(fixtureId, kickoff, { update: offsetTime(h.clock.now() - 60_000) })];
  const context = { deadlineAt: window.prepareDeadlineAt, signal: new AbortController().signal,
    async checkpoint() {}, async recordUsage(record) { records.push(record); } };
  const dependencies = { providerDay, policy, store, service, now: h.clock.now,
    usage: async () => ({ remaining: 100, used: 10, oddsUsed: 2 }), allowance: { floor: 50, spare: 20, reserve: 5 }, maxRequests: 3 };
  await collectPreMatchBatchOddsCatalogs(window, context, { ...dependencies, roundId: 'first' });
  assert.deepEqual(receipts.slice(1).map(({ kind, status }) => [kind, status]), [['bets', 'failed'], ['bookmakers', 'complete']]);
  assert.ok(receipts[1].reasons.includes('catalog-unavailable'));
  const date = getReportingDate(kickoff);
  assert.equal((await service.importDate(oddsRequest('prices', window.startAt, { date }))).status, 'complete');
  assert.equal(prices[0].catalog.get(1), 'Match Winner');

  h.odds.state.bets = launchBetCatalog();
  h.set(h.clock.now() + 5 * 60_000);
  await collectPreMatchBatchOddsCatalogs(window, context, { ...dependencies, roundId: 'second' });
  assert.equal(receipts[1].requestId, receipts.at(-1).requestId, 'the retry fills the same catalog receipt scope');
  await collectPreMatchBatchOddsCatalogs(window, context, { ...dependencies, roundId: 'third' });
  assert.deepEqual(h.odds.network.map(url => url.pathname), ['/odds/bets', '/odds/bets', '/odds/bookmakers', '/odds', '/odds/bets']);
  assert.equal(new Set(records.map(({ requestReference }) => requestReference)).size, 3);
  assert.ok(records.every(({ phase, requests }) => phase === 'completed' && requests === 1));
});

test('reconciliation binds priority requests to the cutoff and reports invalid fixtures apart from provider empties', async () => {
  const slot = latestOddsReconciliationSlot(NOW), forecastCutoffAt = slot + 60_000;
  const requests = [], reports = [];
  const summary = (outcomes) => oddsSummary({ requestsDispatched: 1, outcomes });
  const job = createOddsReconciliationJob({ enabled: () => true, now: () => slot, policy: () => oddsPolicy(),
    candidates: async () => ({ candidates: [
      { fixtureId: 101, date: DATE, kickoffAt: KICKOFF, forecastCutoffAt: slot },
      { fixtureId: 102, date: DATE, kickoffAt: KICKOFF, forecastCutoffAt },
      { fixtureId: 103, date: DATE, kickoffAt: KICKOFF },
    ] }), usage: async () => ({ remaining: 100, used: 10, oddsUsed: 2 }), allowance: { floor: 50, spare: 20, reserve: 5 },
    service: { async importFixture(request) {
      requests.push(request);
      return request.fixtureId === 102 ? summary({ 'kickoff-mismatch': 1 }) : oddsSummary({ requestsDispatched: 1, providerEmpty: true });
    } }, report: (report) => reports.push(report) });
  const context = { lease: { jobId: oddsHash('priority-odds-job'), attemptId: oddsHash('priority-odds-attempt') },
    signal: new AbortController().signal, async checkpoint() {}, async recordUsage() {}, remainingMs: () => 300_000 };
  const envelope = oddsReconciliationEnvelope(slot);
  assert.deepEqual(await job.handle(envelope.payload, context), { status: 'failed', reason: 'invalid-output', retryable: false });
  assert.deepEqual(requests.map(({ fixtureId, reconciliationDeadlineAt }) => [fixtureId, reconciliationDeadlineAt]),
    [[102, forecastCutoffAt], [103, envelope.expiresAt]]);
  assert.deepEqual(reports.map(({ completed, empty, failed }) => [completed, empty, failed]), [[1, 1, 1]]);
});

test('odds envelopes carry only the slot and date; nearest dates run first and expire with their slot', () => {
  const slot = latestOddsSlot(NOW + 1_000);
  assert.equal(slot, NOW); assert.equal(slot % ODDS_SWEEP_MS, 0);
  const dates = oddsSlotDates(slot, 7);
  assert.equal(dates.length, 7); assert.equal(dates[0], getReportingDate(NOW)); assert.equal(dates[6], '2026-10-17');
  assert.deepEqual(oddsSlotDates(slot, 2), dates.slice(0, 2), 'the free-plan horizon sweeps only the dates it imports');
  assert.equal(oddsSlotDates(Date.parse('2026-10-11T21:00:00Z'), 1)[0], '2026-10-12', 'the 21:00 UTC slot already sweeps the next EAT date');
  const first = oddsImportEnvelope(slot, dates[0], 0), again = oddsImportEnvelope(slot, dates[0], 0), later = oddsImportEnvelope(slot, dates[3], 3);
  assert.equal(first.type, ODDS_IMPORT_TYPE); assert.equal(first.idempotencyKey, again.idempotencyKey); assert.notEqual(first.idempotencyKey, later.idempotencyKey);
  assert.deepEqual(first.payload, { slot, date: dates[0] }); assert.equal(first.refresh, null);
  assert.deepEqual([first.priority, later.priority], [7, 4]);
  assert.deepEqual([first.notBefore, first.expiresAt], [slot, slot + ODDS_SWEEP_MS]);
  assert.equal(first.fallbackReserveMs, 0); assert.equal(first.maxAttempts, 8);
  assert.equal(first.timeoutMs, ODDS_JOB_TIMEOUT_MS);
  assert.ok(ODDS_JOB_TIMEOUT_MS - ODDS_PROVIDER_WINDOW_MS >= 120_000, 'the provider walk leaves the writes at least two minutes');
  assert.throws(() => oddsImportEnvelope(slot + 1, dates[0], 0), RangeError);
  assert.throws(() => oddsImportEnvelope(slot, dates[0], 7), RangeError);
  const catalog = oddsCatalogEnvelope(NOW + 5 * HOUR);
  assert.equal(catalog.type, ODDS_CATALOG_TYPE); assert.deepEqual(catalog.payload, { utcDay: '2026-10-11' });
  assert.equal(catalog.idempotencyKey, oddsCatalogEnvelope(NOW).idempotencyKey);
  assert.deepEqual([catalog.notBefore, catalog.expiresAt], [Date.parse('2026-10-11T00:00:00Z'), Date.parse('2026-10-12T00:00:00Z')]);
  assert.ok(catalog.priority > first.priority, 'the catalog of the day is claimed before any price sweep');
  // Each slot enqueues the catalog of the UTC day first (one row per day), then its imports, nearest date first.
  const schedule = oddsScheduleEnvelopes(NOW + 2 * HOUR + 59 * 60_000, 7);
  assert.deepEqual(schedule.map((envelope) => envelope.type), [ODDS_CATALOG_TYPE, ...Array(7).fill(ODDS_IMPORT_TYPE)]);
  assert.deepEqual(schedule.slice(1), oddsSlotEnvelopes(slot, 7));
  assert.deepEqual(schedule.slice(1).map((envelope) => envelope.payload.date), dates);
  assert.equal(schedule[0].idempotencyKey, oddsScheduleEnvelopes(NOW + 9 * HOUR, 7)[0].idempotencyKey);
  assert.notEqual(schedule[1].idempotencyKey, oddsScheduleEnvelopes(NOW + 3 * HOUR, 7)[1].idempotencyKey, 'a new slot is a new sweep');
  assert.ok(Object.isFrozen(schedule));
});

test('historical odds schedule preserves the seven Kampala dates and prioritizes the expiring date', () => {
  const now = Date.parse('2026-10-11T08:00:00Z');
  const schedule = oddsHistoryScheduleEnvelopes(now);
  assert.deepEqual(schedule.map(({ payload }) => payload.date), ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10']);
  assert.ok(schedule.every(({ type }) => type === ODDS_HISTORY_TYPE));
  assert.equal(schedule[0].expiresAt, Date.parse('2026-10-11T21:00:00Z'));
  assert.equal(schedule[0].priority, 7);
  assert.equal(schedule.at(-1).priority, 1);
  const crossedKampalaMidnight = oddsHistoryScheduleEnvelopes(Date.parse('2026-10-11T21:00:00Z'));
  assert.deepEqual(crossedKampalaMidnight.slice(0, -1), schedule.slice(1));
  assert.equal(crossedKampalaMidnight.at(-1).payload.date, '2026-10-11');
  assert.equal(crossedKampalaMidnight.at(-1).notBefore, Date.parse('2026-10-11T21:00:00Z'));
  const nextQuotaDay = oddsHistoryScheduleEnvelopes(Date.parse('2026-10-12T00:00:00Z'));
  assert.notEqual(nextQuotaDay[0].idempotencyKey, crossedKampalaMidnight[0].idempotencyKey);
  assert.equal(nextQuotaDay[0].payload.date, crossedKampalaMidnight[0].payload.date);
});

test('extended pre-match collection keeps the reviewed near-date priorities and reaches the provider horizon', () => {
  const base = oddsScheduleEnvelopes(NOW, 7, 'all');
  const expanded = oddsScheduleEnvelopes(NOW, 7, 'all', { providerLookahead: true });
  assert.deepEqual(expanded.slice(0, base.length), base);
  const extra = expanded.slice(base.length);
  assert.deepEqual(extra.map(({ payload }) => payload.date), ['2026-10-18', '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22',
    '2026-10-23', '2026-10-24', '2026-10-25']);
  assert.ok(extra.every(({ type, priority, payload }) => type === ODDS_IMPORT_TYPE && priority === 0 && payload.bookmakerScope === 'all'));
  assert.equal(new Set(expanded.map(({ idempotencyKey }) => idempotencyKey)).size, 16);
});

test('a configurable sweep pins its UTC slot and expires previous cadence jobs', async () => {
  const sweepMs = 2 * HOUR;
  const base = oddsScheduleEnvelopes(NOW, 7, 'all');
  assert.deepEqual(oddsScheduleEnvelopes(NOW, 7, 'all', { sweepMs: ODDS_SWEEP_MS }), base);
  const [, configured] = oddsScheduleEnvelopes(NOW + 2 * HOUR, 7, 'all', { sweepMs });
  assert.equal(configured.notBefore, NOW + 2 * HOUR);
  assert.equal(configured.expiresAt, NOW + 4 * HOUR);
  assert.equal(configured.payload.sweepMs, sweepMs);
  assert.notEqual(configured.idempotencyKey, base[1].idempotencyKey);
  const job = oddsJobHarness({ policy: oddsPolicy({ bookmakerScope: 'all', sweepMs }), at: configured.notBefore });
  assert.deepEqual(await job.importJob.handle(base[1].payload, job.context), EXPIRED);
  assert.equal(job.calls.length, 0);
  assert.deepEqual(await job.importJob.handle(configured.payload, job.context), { status: 'succeeded' });
  assert.equal(job.calls.length, 1);
  assert.throws(() => oddsScheduleEnvelopes(NOW, 7, 'all', { sweepMs: 5 * HOUR }), RangeError);
});

function oddsSummary(changes = {}) {
  return { batchId: oddsHash('batch'), status: 'complete', requestsDispatched: 3, error: null,
    outcomes: { apply: 0, 'unknown-fixture': 0, 'after-kickoff': 0, 'kickoff-mismatch': 0, 'not-scheduled': 0, changed: 0, unchanged: 0, skipped: 0, withdrawn: 0 },
    ...changes };
}
// The Pro plan's odds allowance (liveWorkload(7500)): floor 6,639, spare 861, reserve 750.
const PRO = Object.freeze({ floor: 6_639, spare: 861, reserve: 750 });
const day = (used, oddsUsed = 0, remaining = 7_500 - used) => ({ remaining, used, oddsUsed });
function oddsJobHarness(options = {}) {
  const calls = [], usages = [];
  const state = { enabled: true, usage: day(0), at: NOW + HOUR, summary: oddsSummary(), failure: null, policy: oddsPolicy(), ...options };
  const answer = async (request) => { calls.push(request); if (state.failure) throw state.failure; return state.summary; };
  const service = { importDate: answer, importCatalog: answer, importHistoricalDate: answer, historicalComplete: async () => state.historyCompleted ?? null, expire: async () => 0 };
  const [importJob, catalogJob, historyJob] = createOddsJobDefinitions({ service, policy: () => state.policy, enabled: () => state.enabled,
    usage: async () => state.usage, allowance: PRO, maxRequests: (kind) => kind === 'prices' ? 154 : 3,
    resumePricePages: state.resumePricePages, historical: state.historical, allowPriceImport: state.allowPriceImport, now: () => state.at });
  const context = { lease: { jobId: oddsHash('job'), attemptId: oddsHash('attempt') }, signal: new AbortController().signal,
    checkpoint: async () => {}, recordUsage: async (usage) => { usages.push(usage); } };
  return { calls, usages, state, importJob, catalogJob, historyJob, context };
}
const EXPIRED = { status: 'failed', reason: 'eligibility-expired', retryable: false };

test('batch mode protects the overnight window and runs future odds sweeps after release', async () => {
  const date = '2026-10-11', far = '2026-10-25';
  const regular = preMatchBatchWindow(date), exception = preMatchBatchWindow(date, date);
  const during = (window, at) => releasedBatchOddsSlot(window, latestOddsSlot(at), ODDS_SWEEP_MS, at);
  assert.equal(during(regular, regular.releaseAt - 1), false);
  assert.equal(during(regular, NOW), true);
  assert.equal(during(exception, exception.releaseAt - 1), false);
  assert.equal(during(exception, exception.releaseAt), true);

  const crossingSlot = Date.parse('2026-10-11T20:00:00Z');
  assert.equal(releasedBatchOddsSlot(regular, crossingSlot, 4 * HOUR, crossingSlot + 60_000), false,
    'a slot must end by Kampala midnight');

  const schedule = oddsScheduleEnvelopes(NOW, 7, undefined, { providerLookahead: true });
  const importDates = new Set(schedule.slice(1).map(({ payload }) => payload.date));
  const h = oddsJobHarness({ allowPriceImport: (slot, queuedDate) => releasedBatchOddsSlot(
    preMatchBatchWindow(getReportingDate(h.state.at)), slot, ODDS_SWEEP_MS, h.state.at) && importDates.has(queuedDate) });
  const eligible = (payload) => h.importJob.eligible(payload, h.context.signal);
  const futureJob = schedule.find(({ payload }) => payload.date === far);
  assert.ok(futureJob);
  assert.equal(await eligible(oddsImportEnvelope(NOW, date, 0).payload), true);
  assert.equal(await eligible(futureJob.payload), true);
  assert.equal(await eligible(oddsImportEnvelope(NOW, '2026-10-26', 6).payload), false, 'a queued date beyond the horizon stays outside scope');
  assert.deepEqual(await h.importJob.handle(futureJob.payload, h.context), { status: 'succeeded' });
  assert.deepEqual(h.calls.map(({ date }) => date), [far]);

  h.state.at = futureJob.expiresAt;
  assert.equal(await eligible(futureJob.payload), false, 'a delayed attempt cannot run after its slot');
  assert.deepEqual(await h.importJob.handle(futureJob.payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 1);
});

test('historical jobs defer on quota and reuse a complete date before asking for provider capacity', async () => {
  const reports = [], providerKey = oddsHash('stable-account');
  const h = oddsJobHarness({ historical: { scopeId: (date) => oddsHistoryScopeId(providerKey, date),
    report: (date, summary, state) => reports.push({ date, summary, state }) }, usage: day(1000, 861) });
  const [envelope] = oddsHistoryScheduleEnvelopes(h.state.at);
  assert.equal(await h.historyJob.eligible(envelope.payload, h.context), true);
  assert.deepEqual(await h.historyJob.handle(envelope.payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(reports.map(({ state }) => state), ['deferred']);
  h.state.historyCompleted = { id: oddsHash('complete') };
  assert.deepEqual(await h.historyJob.handle(envelope.payload, h.context), { status: 'succeeded' });
  assert.equal(h.calls.length, 0);
  h.state.historyCompleted = null;
  h.state.usage = day(1000, 860);
  assert.deepEqual(await h.historyJob.handle(envelope.payload, h.context), { status: 'succeeded' });
  assert.equal(h.calls[0].id, oddsHistoryScopeId(providerKey, envelope.payload.date));
  assert.equal(h.calls[0].recovery, true);
  assert.deepEqual(reports.map(({ state }) => state), ['deferred', 'stored', 'scanned']);
});

test('the scope change starts one new bounded sweep and expires queued jobs for the former scope', async () => {
  const standard = oddsImportEnvelope(NOW, DATE, 0), broader = oddsImportEnvelope(NOW, DATE, 0, 'all');
  assert.notEqual(broader.idempotencyKey, standard.idempotencyKey);
  assert.equal(broader.idempotencyKey, oddsImportEnvelope(NOW, DATE, 0, 'all').idempotencyKey);
  assert.equal(broader.timeoutMs, standard.timeoutMs);
  const h = oddsJobHarness({ policy: oddsPolicy({ bookmakerScope: 'all' }) });
  assert.deepEqual(await h.importJob.handle(standard.payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 0);
  assert.equal((await h.importJob.handle(broader.payload, h.context)).status, 'succeeded');
  assert.equal(h.calls.length, 1);
  assert.equal(oddsScopeKey(h.calls[0]), `date:${DATE}:bookmakers:all`);
});

test('disabled odds jobs expire without a provider call; the definitions stay registered so queues drain', async () => {
  const h = oddsJobHarness({ enabled: false }), payload = { slot: NOW, date: DATE };
  assert.equal(await h.importJob.eligible(payload, h.context.signal), false, 'the worker expires disabled jobs at their first checkpoint');
  assert.equal(await h.catalogJob.eligible({ utcDay: '2026-10-11' }, h.context.signal), false);
  assert.deepEqual(await h.importJob.handle(payload, h.context), EXPIRED);
  assert.deepEqual(await h.catalogJob.handle({ utcDay: '2026-10-11' }, h.context), EXPIRED);
  assert.equal(h.calls.length, 0); assert.equal(h.usages.length, 0);
  h.state.enabled = true;
  assert.equal(await h.importJob.eligible(payload, h.context.signal), true);
});

test('the quota gate counts ordinary use once: odds spend only their own spare, and never the ordinary need left', () => {
  // 12:00 UTC on Pro: the one-minute date poll has used 720 requests and odds nothing. The old gate
  // (remaining >= floor + 154) reserved those requests twice and closed after 707 for the rest of the day.
  assert.ok(day(720).remaining < PRO.floor + 154, 'the double-counting gate would refuse');
  assert.equal(oddsQuotaAllows(day(720), PRO, 154), true);
  assert.equal(oddsQuotaAllows(day(1_500, 707), PRO, 154), true, 'a sweep starts while its whole ceiling fits under the spare (707 + 154 = 861)');
  assert.equal(oddsQuotaAllows(day(1_500, 708), PRO, 154), false, 'one more odds request and the ceiling no longer fits');
  assert.equal(oddsQuotaAllows(day(1_500, 858), PRO, 3), true, 'a catalog needs only its own ceiling');
  assert.equal(oddsQuotaAllows(day(1_500, 859), PRO, 3), false);
  // The provider reports fewer requests left than the limiter counted (use outside this runner): the ordinary need
  // that is left (6,639 - 707 = 5,932) must still be covered after the sweep's ceiling.
  assert.equal(oddsQuotaAllows(day(707, 0, 5_932 + 154), PRO, 154), true);
  assert.equal(oddsQuotaAllows(day(707, 0, 5_932 + 153), PRO, 154), false);
  // Ordinary work past its plan: odds still never take the reserve.
  assert.equal(oddsQuotaAllows(day(6_596, 0), PRO, 154), true, '904 left = reserve 750 + 154');
  assert.equal(oddsQuotaAllows(day(6_597, 0), PRO, 154), false);
  for (const broken of [day(-1), day(10, 20.5), { ...day(0), remaining: Number.NaN }]) assert.equal(oddsQuotaAllows(broken, PRO, 154), false);
  assert.equal(oddsQuotaAllows(day(0), PRO, -1), false);
  // A whole Pro day: the date poll uses one request a minute and each 3-hour slot sweeps seven dates of ten pages.
  // Every slot sweeps, the evening slots included, and odds stay within the spare.
  let oddsUsed = 0;
  const swept = [];
  for (let hour = 0; hour < 24; hour += 3) {
    let dates = 0;
    for (let date = 0; date < 7; date++) {
      if (!oddsQuotaAllows(day(hour * 60 + oddsUsed, oddsUsed), PRO, 154)) continue;
      oddsUsed += 10; dates++;
    }
    swept.push(dates);
  }
  assert.deepEqual(swept, [7, 7, 7, 7, 7, 7, 7, 7]);
  assert.ok(oddsUsed <= PRO.spare);
  // The gate's slack never grows inside a provider day, so a refused slot expires instead of retrying.
  for (const [before, after] of [[day(1_500, 708), day(1_600, 708)], [day(6_597, 0), day(6_700, 0)], [day(707, 0, 6_000), day(800, 0, 5_907)]]) {
    assert.equal(oddsQuotaAllows(before, PRO, 154), false); assert.equal(oddsQuotaAllows(after, PRO, 154), false);
  }
});

test('the odds job applies the gate before any provider call: a refused slot expires, a settling provider day waits', async () => {
  const h = oddsJobHarness(), payload = { slot: NOW, date: DATE };
  h.state.usage = day(1_500, 708);
  assert.deepEqual(await h.importJob.handle(payload, h.context), EXPIRED, 'the odds spare cannot recover inside one provider day');
  assert.equal(h.calls.length, 0, 'odds never spend beyond their own spare');
  h.state.usage = day(6_597);
  assert.deepEqual(await h.importJob.handle(payload, h.context), EXPIRED, 'odds never take the reserve');
  assert.equal(h.calls.length, 0);
  h.state.usage = null;
  assert.deepEqual(await h.importJob.handle(payload, h.context), { status: 'failed', reason: 'rate-limited', retryable: true },
    'before the new UTC provider day opens, the job retries within its slot');
  assert.equal(h.calls.length, 0);
  h.state.usage = day(707);
  assert.deepEqual(await h.importJob.handle(payload, h.context), { status: 'succeeded' }, 'mid-day ordinary use leaves the spare to odds');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].id, h.context.lease.jobId); assert.equal(h.calls[0].date, DATE);
  assert.equal(h.calls[0].kind, 'prices'); assert.equal(h.calls[0].slot, NOW);
  assert.deepEqual(h.usages.map((usage) => [usage.provider, usage.phase, usage.requests, usage.costReference]), [['football', 'completed', 3, null]]);
  h.state.at = NOW + ODDS_SWEEP_MS;
  assert.deepEqual(await h.importJob.handle(payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 1);
});

test('the catalog job imports bets then bookmakers, gates each and records each usage separately', async () => {
  const h = oddsJobHarness({ usage: day(2_000, 858) }), payload = { utcDay: '2026-10-11' }, start = Date.parse('2026-10-11T00:00:00Z');
  h.state.at = Date.parse('2026-10-11T23:00:00Z');
  assert.deepEqual(await h.catalogJob.handle(payload, h.context), { status: 'succeeded' });
  assert.deepEqual(h.calls.map((request) => [request.kind, request.date, request.slot]), [['bets', null, start], ['bookmakers', null, start]]);
  assert.equal(new Set(h.usages.map((usage) => usage.requestReference)).size, 2);
  h.state.usage = day(2_000, 859);
  assert.deepEqual(await h.catalogJob.handle(payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 2);
  h.state.usage = day(2_000, 858);
  h.state.summary = oddsSummary({ status: 'failed', requestsDispatched: 1, error: { reason: 'transport-error', retryable: true } });
  assert.deepEqual(await h.catalogJob.handle(payload, h.context), { status: 'failed', reason: 'handler-failed', retryable: true });
  assert.equal(h.calls.length, 3, 'a failed bet catalog stops before the bookmaker catalog');
  h.state.at = Date.parse('2026-10-12T00:00:00Z');
  assert.deepEqual(await h.catalogJob.handle(payload, h.context), EXPIRED);
});

test('coordinated price jobs can resume with one request left in their spare allowance', async () => {
  const h = oddsJobHarness({ resumePricePages: true, usage: day(1_500, 860),
    summary: oddsSummary({ status: 'partial', continuation: true, requestsDispatched: 1,
      error: { reason: 'request-budget-exhausted', retryable: true } }) });
  const payload = { slot: NOW, date: DATE };
  assert.deepEqual(await h.importJob.handle(payload, h.context), { status: 'failed', reason: 'handler-failed', retryable: true });
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.usages.map(({ phase, requests }) => [phase, requests]), [['completed', 1]]);
  h.state.usage = day(1_501, 861);
  assert.deepEqual(await h.importJob.handle(payload, h.context), EXPIRED);
  assert.equal(h.calls.length, 1, 'a resumed sweep still needs admission for its next request');
});

test('receipt outcomes: transient failures retry in the slot, exhausted quota expires, refusals fail, data faults keep the receipt', async () => {
  const outcome = (status, reason, retryable) => oddsJobOutcome({ status, error: reason === null ? null : { reason, retryable } });
  assert.deepEqual(outcome('complete', null), { status: 'succeeded' });
  for (const reason of ['transport-error', 'rate-limited', 'quota-denied', 'deadline-exceeded', 'shared-work-pending']) {
    assert.deepEqual(outcome('partial', reason, true), { status: 'failed', retryable: true,
      reason: ['rate-limited', 'quota-denied'].includes(reason) ? 'rate-limited' : 'handler-failed' });
  }
  assert.deepEqual(outcome('partial', null), { status: 'failed', reason: 'invalid-output', retryable: false });
  assert.deepEqual(outcome('failed', 'transport-error', true), { status: 'failed', reason: 'handler-failed', retryable: true });
  assert.deepEqual(outcome('failed', 'deadline-exceeded', false), { status: 'failed', reason: 'handler-failed', retryable: true });
  assert.deepEqual(outcome('failed', 'rate-limited', true), { status: 'failed', reason: 'rate-limited', retryable: true });
  assert.deepEqual(outcome('failed', 'quota-denied', true), { status: 'failed', reason: 'rate-limited', retryable: true }, 'pacing and priority waits clear');
  assert.deepEqual(outcome('failed', 'quota-denied', false), EXPIRED, 'the essential reserve and daily limit only tighten within a day');
  for (const reason of ['invalid-credential', 'authentication-error', 'subscription-expired', 'operation-not-authorized', 'invalid-request']) {
    assert.deepEqual(outcome('failed', reason, false), { status: 'failed', reason: 'non-retryable', retryable: false }, reason);
  }
  for (const reason of ['schema-error', 'coverage-error', 'pagination-incomplete', 'response-too-large', 'request-budget-exhausted']) {
    assert.deepEqual(outcome('failed', reason, false), { status: 'failed', reason: 'invalid-output', retryable: false });
  }
  const h = oddsJobHarness({ summary: oddsSummary({ status: 'failed', requestsDispatched: 2, error: { reason: 'quota-denied', retryable: false } }) });
  assert.deepEqual(await h.importJob.handle({ slot: NOW, date: DATE }, h.context), EXPIRED);
  assert.deepEqual(h.usages.map((usage) => [usage.phase, usage.requests]), [['completed', 2]], 'dispatched requests are recorded even when the job expires');
});

test('a storage failure after the provider call records uncertain usage; only unavailability retries', async () => {
  const h = oddsJobHarness({ failure: new OddsError('unavailable') }), payload = { slot: NOW, date: DATE };
  assert.deepEqual(await h.importJob.handle(payload, h.context), { status: 'failed', reason: 'handler-failed', retryable: true });
  h.state.failure = new OddsError('unverified-observation');
  assert.deepEqual(await h.importJob.handle(payload, h.context), { status: 'failed', reason: 'handler-failed', retryable: false });
  assert.deepEqual(h.usages.map((usage) => [usage.provider, usage.phase, usage.requests]), [['football', 'uncertain', 0], ['football', 'uncertain', 0]]);
});
