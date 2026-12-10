import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedFeedPerformance, emptyFeedPerformanceReply, feedPerformanceApiHref, retainedFeedPerformance } from '../src/domain/feed-performance-summary.ts';
import { createMatchFeedSummaryHandler } from '../src/server/matches/feed-summary-http.ts';
import { summarizeOfficialFeedMembership } from '../src/server/matches/official-performance.ts';
import { makeStore } from '../src/state/store.ts';
import { consumeRefresh, refreshApi } from '../src/state/refresh-api.ts';
import { fullAccess } from './helpers/full-access.ts';
import { liveFeed, liveRecord, query, today, now } from './helpers/live-refresh-fixtures.mjs';

const counts = { total: 1, won: 0, lost: 0, pending: 1, void: 0, unavailable: 0 };
const data = () => liveFeed([liveRecord()], { performance: counts });
const summary = (feed = data()) => ({ performance: feed.performance, asOf: feed.asOf,
  paginationVersion: feed.performanceVersion, access: feed.access });
const stored = () => { const feed = data(); Reflect.deleteProperty(feed, "access"); return feed; };

test('deferred summaries retain period filters, exclude table outcomes and pagination, and reject another cohort or viewer', () => {
  const applied = query('when=last-7-days&status=finished&tz=Africa%2FKampala&picks=only&page=2');
  const href = new URL(feedPerformanceApiHref(applied, today), 'https://example.test');
  assert.equal(href.pathname, '/api/matches/summary');
  assert.equal(href.searchParams.get('status'), 'finished');
  assert.equal(href.searchParams.has('page'), false);
  assert.equal(href.searchParams.get('tz'), 'Africa/Kampala');
  assert.equal(href.searchParams.has('when'), false, 'relative dates are pinned for a pending request');
  const feed = data(), value = summary(feed);
  assert.deepEqual(checkedFeedPerformance(value, feed), value);
  for (const invalid of [{ ...value, paginationVersion: 'b'.repeat(64) },
    { ...value, access: { tier: 'free', signedIn: false } },
    { ...value, access: { tier: 'full', signedIn: true } }]) {
    assert.throws(() => checkedFeedPerformance(invalid, feed), error => error.code === 'changed');
  }
  assert.deepEqual(checkedFeedPerformance({ ...value, performance: { ...counts, total: 20, pending: 20 } }, feed).performance,
    { ...counts, total: 20, pending: 20 }, 'full-period counts can exceed a status-filtered table');
  assert.deepEqual(checkedFeedPerformance(value, { ...feed, paginationVersion: 'b'.repeat(64), total: 0 }), value);
  const result = { ...applied, result: 'won', page: 5, pageSize: 100, sort: { by: 'probability', direction: 'asc' } };
  assert.equal(feedPerformanceApiHref(result, today), feedPerformanceApiHref(applied, today));
  assert.throws(() => checkedFeedPerformance({ ...value, performance: { ...counts, won: 1 } }, feed), error => error.code === 'invalid-response');
});

test('provisional Best Picks contribute to Pending while priced fallbacks stay outside the official outcomes', () => {
  const feed = data(), seed = summary(feed);
  const performance = { ...counts, total: 2, unavailable: 1, pricedFallbacks: 1, provisional: 1 };
  assert.deepEqual(checkedFeedPerformance({ ...seed, performance }, feed).performance, performance);
  for (const extra of [{ provisional: 2 }, { pricedFallbacks: 2 }]) {
    assert.throws(() => checkedFeedPerformance({ ...seed, performance: { ...performance, ...extra } }, feed),
      (error) => error.code === 'invalid-response');
  }
});

test('the official audit counts each frozen settlement once and includes open choices in Pending', () => {
  const settled = ['won', 'lost', 'pending', 'void', 'cancelled'].map(result => ({ frozen: true, result }));
  const membership = [...settled, { frozen: true, result: 'unavailable' }, { frozen: false, result: 'pending' }];
  assert.deepEqual(summarizeOfficialFeedMembership(8, membership),
    { total: 8, won: 1, lost: 1, pending: 2, void: 1, cancelled: 1, unavailable: 2, provisional: 1 });
});

test('a nonempty Matches list must audit forecasts even when the list reports no market coverage', () => {
  const feed = data();
  const coverage = { ...feed.coverage, matchingWithPerformancePick: 0 };
  assert.equal(emptyFeedPerformanceReply(query('picks=only'), { ...feed, coverage }), null);
  const noMarket = { ...feed, coverage: { ...coverage, matchingWithMarket: 0 } };
  assert.equal(emptyFeedPerformanceReply(query(), noMarket), null);
  assert.equal(emptyFeedPerformanceReply(query('status=finished'), noMarket), null);
  const empty = { ...noMarket, total: 0, records: [] };
  assert.equal(emptyFeedPerformanceReply(query('status=finished'), empty)?.performance.provisional, 0);
  assert.equal(emptyFeedPerformanceReply(query('picks=best'), empty)?.performance.pricedFallbacks, undefined);
  assert.equal(emptyFeedPerformanceReply(query('result=won'), empty), null, 'An empty drilldown does not prove an empty card cohort');
  const guest = { ...empty, access: { tier: 'free', signedIn: false } };
  assert.equal(emptyFeedPerformanceReply(query(), guest)?.performance.total, 0);
  assert.equal(emptyFeedPerformanceReply(query(), guest)?.performance.pricedFallbacks, undefined);
  assert.equal(emptyFeedPerformanceReply(query('picks=only'), guest)?.performance.pricedFallbacks, 0);
  assert.equal(emptyFeedPerformanceReply(query(), guest)?.performance.provisional, undefined);
});

test('summary HTTP uses the ordinary gated feed boundary and returns only complete counts', async () => {
  let reads = 0;
  const handler = createMatchFeedSummaryHandler(async (parameters, _context, clock) => {
    reads++; assert.equal(parameters.get('when'), 'today'); assert.equal(clock.now(), now); return stored();
  }, { now: () => now }, fullAccess);
  const response = await handler(new Request('https://example.test/api/matches/summary?when=today'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('vary'), 'Cookie');
  const value = await response.json();
  assert.deepEqual(value, summary());
  assert.equal(reads, 1);
  assert.doesNotMatch(JSON.stringify(value), /fixtureId|forecast|prices|revisionId|records/);
});

test('a summary without viewer credentials has guest access and no membership dependency', async () => {
  let reads = 0;
  const handler = createMatchFeedSummaryHandler(async () => {
    reads++;
    return { ...stored(), performance: { ...counts, total: 2, unavailable: 1, provisional: 1 } };
  }, { now: () => now });
  const url = 'https://example.test/api/matches/summary?when=today';
  for (const cookie of ['', 'preferences=1; __Host-goal-hint-member=invalid']) {
    const response = await handler(new Request(url, { headers: { cookie } }));
    assert.equal(response.status, 200);
    const value = await response.json();
    assert.deepEqual(value.access, { tier: 'free', signedIn: false });
    assert.equal(value.performance.provisional, undefined);
  }
  assert.equal((await handler(new Request(`${url}&picks=only`))).status, 403);
  assert.equal(reads, 2);
});

test('final viewer access controls disclosure of provisional counts without changing official totals', async () => {
  const performance = { ...counts, total: 2, unavailable: 1, provisional: 1 };
  const request = new Request('https://example.test/api/matches/summary?when=today');
  const allowed = createMatchFeedSummaryHandler(async () => ({ ...stored(), performance }), { now: () => now }, fullAccess);
  assert.deepEqual((await (await allowed(request)).json()).performance, performance);

  let checks = 0;
  const denied = createMatchFeedSummaryHandler(async () => ({ ...stored(), performance }), { now: () => now },
    async () => ({ tier: ++checks === 1 ? 'full' : 'free', signedIn: true, mode: 'on' }));
  const filtered = await denied(new Request(`${request.url}&picks=only`));
  assert.equal(filtered.status, 403);
  assert.equal(checks, 2);
});

test('confirmed metrics survive an empty status table and cannot cross a period, source version or viewer change', () => {
  const feed = data(), href = feedPerformanceApiHref(query(), today), seed = { href, reply: summary(feed) };
  assert.equal(retainedFeedPerformance(seed, href, { ...feed, total: 0, paginationVersion: 'b'.repeat(64) }), seed);
  assert.equal(retainedFeedPerformance(seed, `${href}&country=France`, feed), null);
  assert.equal(retainedFeedPerformance(seed, href, { ...feed, performanceVersion: 'b'.repeat(64) }), null);
  assert.equal(retainedFeedPerformance(seed, href, { ...feed, access: { tier: 'free', signedIn: false } }), null);
  assert.equal(retainedFeedPerformance({ href, reply: null }, href, feed), null);
});

test('missing audits and private filter oracles fail explicitly instead of producing invented zero outcomes', async () => {
  let reads = 0;
  const read = async () => { reads++; return { ...stored(), performance: null }; };
  const absent = await createMatchFeedSummaryHandler(read, { now: () => now }, fullAccess)(
    new Request('https://example.test/api/matches/summary?when=today'));
  assert.equal(absent.status, 503);
  assert.equal((await absent.json()).error.code, 'unavailable');
  const gated = createMatchFeedSummaryHandler(read, { now: () => now }, async () => ({ tier: 'free', signedIn: false, mode: 'off' }));
  const forbidden = await gated(new Request('https://example.test/api/matches/summary?when=today&picks=only'));
  assert.equal(forbidden.status, 403);
  assert.equal(reads, 1, 'premium-only filters are checked before reading');
});

test('summary consumers share one request and a cancelled view cannot cancel another user', async t => {
  const original = globalThis.fetch, calls = [], pending = [];
  globalThis.fetch = async (href, options) => { calls.push({ href, options }); return new Promise(resolve => pending.push(resolve)); };
  const store = makeStore({ today, query: query(), data: null });
  t.after(() => { globalThis.fetch = original; store.dispatch(refreshApi.util.resetApiState()); });
  const args = { query: query(), today };
  const first = store.dispatch(refreshApi.endpoints.feedSummary.initiate(args));
  const second = store.dispatch(refreshApi.endpoints.feedSummary.initiate(args, { forceRefetch: true }));
  const controller = new AbortController(), cancelled = consumeRefresh(first, controller.signal);
  controller.abort(); await assert.rejects(cancelled, error => error.name === 'AbortError');
  assert.equal(calls.length, 1); assert.equal(calls[0].options.signal.aborted, false);
  assert.match(calls[0].href, /^\/api\/matches\/summary\?date=/u);
  assert.equal(calls[0].options.cache, 'no-store'); assert.equal(calls[0].options.credentials, 'same-origin');
  pending.shift()(Response.json(summary()));
  assert.deepEqual(await second.unwrap(), summary()); second.unsubscribe();
});

test('summary fetch failures retain retry limits and access errors across the request cache', async t => {
  const original = globalThis.fetch, store = makeStore({ today, query: query(), data: null });
  t.after(() => { globalThis.fetch = original; store.dispatch(refreshApi.util.resetApiState()); });
  for (const [status, code, delay] of [[503, 'unavailable', 12_000], [429, 'rate-limited', 45_000],
    [400, 'invalid-response', undefined], [403, 'subscription-required', undefined]]) {
    globalThis.fetch = async () => new Response(null, { status, headers: delay === undefined ? {} : { 'Retry-After': String(delay / 1000) } });
    const read = store.dispatch(refreshApi.endpoints.feedSummary.initiate({ query: query(), today }, { forceRefetch: true }));
    await assert.rejects(consumeRefresh(read, new AbortController().signal), error => error.code === code && error.retryAfterMs === delay);
  }
});

test('an audit rechecks expired access before returning private-filter counts or a viewer projection', async () => {
  const full = await fullAccess(), free = { tier: 'free', signedIn: false, mode: 'off' };
  for (const parameters of ['when=today&picks=only', 'when=today']) {
    let checks = 0;
    const protectedScope = parameters.includes('picks=only');
    const handler = createMatchFeedSummaryHandler(async () => stored(), { now: () => now }, async () => checks++ === 0 && protectedScope ? full : free);
    const response = await handler(new Request(`https://example.test/api/matches/summary?${parameters}`));
    assert.equal(checks, protectedScope ? 2 : 1);
    assert.equal(response.status, protectedScope ? 403 : 200);
    const body = await response.json();
    if (response.ok) assert.deepEqual(body.access, { tier: 'free', signedIn: false });
    else assert.equal(body.error.code, 'subscription-required');
  }
});
