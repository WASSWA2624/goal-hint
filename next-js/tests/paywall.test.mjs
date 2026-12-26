import assert from 'node:assert/strict';
import test from 'node:test';
import { gateDetailResponse, gateFeedResponse, gateInsights, usesPremiumFeedOracle } from '../src/domain/paywall.ts';
import { matchDetailResponseSchema } from '../src/domain/match-detail.ts';
import { matchFeedResponseSchema } from '../src/domain/match-feed.ts';
import { parseFeedQuery } from '../src/domain/feed-query.ts';
import { mergeLiveDetail } from '../src/domain/live-refresh.ts';
import { appendFeedPage, initialLoadedFeed, replaceFeedPages } from '../src/domain/feed-pagination.ts';
import { createGatedReads } from '../src/server/members/gated-reads.ts';
import { createViewerAccess } from '../src/server/members/viewer-access.ts';
import { memberTokenHash } from '../src/server/members/member-sessions.ts';
import { defaultSubscriptionSettings } from '../src/domain/subscription-settings.ts';
import { createMatchFeedHandler } from '../src/server/matches/feed-http.ts';
import { publicMatchFailure } from '../src/server/matches/public-http.ts';
import { sameCardFixture } from '../src/domain/match-card.ts';
import { cheapestActivePlan } from '../src/domain/subscription-offer.ts';
import { createMessages } from '../src/i18n/messages.ts';
import { MatchFeedError } from '../src/server/matches/feed-error.ts';
import { isCompletedFixtureStatus } from '../src/domain/market-settlement.ts';
import { subscriptionHref } from '../src/domain/subscription-navigation.ts';
import { scenarios, today, sentinel, now } from './helpers/paywall-fixtures.mjs';
import { liveDetail, liveFeed, liveRecord } from './helpers/live-refresh-fixtures.mjs';

const free = { tier: 'free', signedIn: false, mode: 'on' }, full = { ...free, tier: 'full' };
const premiumKeys = new Set(['market', 'markets', 'selectedProbability', 'reasons', 'uncertainty', 'alternatives', 'analysis']);
function walk(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) { assert.equal(premiumKeys.has(key), false, key); walk(item); }
}
for (const [name, scenario] of Object.entries(scenarios)) test(`${name}: only completed fixtures unlock predictions and history, preserving raw data`, () => {
  const raw = JSON.stringify(scenario);
  const feed = gateFeedResponse(scenario.feed, free);
  const details = [scenario.detail, scenario.prior].map(value => matchDetailResponseSchema.parse(gateDetailResponse(value, free)));
  if (isCompletedFixtureStatus(scenario.detail.fixture.status)) {
    assert.equal(matchFeedResponseSchema.safeParse(feed).success, true);
    assert.deepEqual(feed.records, scenario.feed.records);
    assert.deepEqual(details[0].snapshot, scenario.detail.snapshot);
    assert.deepEqual(details[1].history, scenario.prior.history);
    assert.equal('odds' in details[0], true);
  } else {
    assert.equal(matchFeedResponseSchema.safeParse(feed).success, true, 'unfinished matches enter a public list only after redaction');
    for (const value of details) {
      assert.doesNotMatch(JSON.stringify(value), /SENTINEL-|7\.73|"home-win"/);
      for (const record of [value.fixture]) { walk(record.forecast); assert.deepEqual(record.prices, []); if (record.forecast) assert.deepEqual(record.forecast.probabilities, []); }
    }
    for (const value of details) { walk(value.snapshot); if (value.snapshot) assert.deepEqual(value.snapshot.probabilities, []); assert.deepEqual(value.history, { gated: true }); assert.equal('odds' in value, false); }
  }
  assert.deepEqual(gateFeedResponse(scenario.feed, full).records, scenario.feed.records);
  assert.deepEqual(gateDetailResponse(scenario.prior, full).snapshot, scenario.prior.snapshot);
  assert.equal(JSON.stringify(scenario), raw);
  const news = gateInsights(scenario.insights, free).sections.news.items;
  assert.equal(news.some(item => item.kind === 'analysis'), false);
  assert.deepEqual(news, []);
});
test('strict wire schemas reject full data disguised as free or gated and reject unordered families', () => {
  const scenario = scenarios.scheduled;
  const access = { tier: 'free', signedIn: false };
  assert.equal(matchFeedResponseSchema.safeParse({ ...scenario.feed, access }).success, false);
  assert.equal(matchDetailResponseSchema.safeParse({ ...scenario.detail, access }).success, false);
  const gated = gateDetailResponse(scenario.detail, free);
  for (const snapshot of [{ ...gated.snapshot, reasons: [sentinel.reason] }, { ...gated.snapshot, families: ['total-goals', 'match-result'] }]) {
    assert.equal(matchDetailResponseSchema.safeParse({ ...gated, snapshot }).success, false);
  }
});

test('all played final statuses expose the original result and revision to guests and unsubscribed members', () => {
  const original = scenarios['finished-regulation'].detail;
  for (const status of ['finished-regulation', 'finished-extra-time', 'finished-penalties']) {
    const raw = { ...original, fixture: { ...original.fixture, status } };
    for (const signedIn of [false, true]) {
      const response = matchDetailResponseSchema.parse(gateDetailResponse(raw, { ...free, signedIn }));
      assert.deepEqual(response.snapshot, raw.snapshot);
      assert.deepEqual(response.history, raw.history);
      assert.deepEqual(response.fixture.prices, raw.fixture.prices);
    }
  }
});
test('priced fallback follows fixture access and is refreshed when the same pick becomes official', () => {
  const fallback = { key: 'match-result', family: 'match-result', label: 'Match result', code: null, selection: 'home-win',
    selectionLabel: 'Home Win', probability: 0.6, odds: '1.9', source: 'local-engine', pricedFallback: true,
    featuredQuote: { bookmakerId: 1, bookmakerName: 'Synthetic Book', betId: 1, betName: 'Match Winner', providerSelection: 'Home',
      decimal: '1.9', observedAt: now - 60_000, checkedAt: now - 50_000, providerUpdatedAt: null } };
  const record = liveRecord({ status: 'live', cycle: { state: 'closed', mode: 'locked', ordinal: 1, lockedAt: now - 1, voidReason: null },
    featuredPrediction: fallback });
  const detail = liveDetail(record), feed = liveFeed([record]);
  assert.equal(matchDetailResponseSchema.parse(gateDetailResponse(detail, free)).fixture.featuredPrediction, null);
  assert.equal(matchFeedResponseSchema.parse(gateFeedResponse(feed, free)).records[0].featuredPrediction, null);
  const finished = { ...record, status: 'finished-regulation' };
  assert.deepEqual(matchDetailResponseSchema.parse(gateDetailResponse({ ...detail, fixture: finished }, free)).fixture.featuredPrediction, fallback);
  assert.deepEqual(matchFeedResponseSchema.parse(gateFeedResponse({ ...feed, records: [finished] }, free)).records[0].featuredPrediction, fallback);
  const unmarked = { ...fallback, pricedFallback: undefined };
  assert.equal(sameCardFixture(record, { ...record, featuredPrediction: unmarked }), false);
  const official = { ...unmarked, featuredExpectedNetReturn: '0.14' };
  const next = liveDetail({ ...record, featuredDecisionFrozen: true, featuredPrediction: official }, { asOf: now + 1 });
  assert.equal(mergeLiveDetail(detail, next).fixture.featuredPrediction.pricedFallback, undefined);
});
test('finished filters are public; active probability, selection and price oracles stay locked', () => {
  for (const query of ['', 'prob=0-100', 'status=finished', 'market=total-goals', 'sort=kickoff&dir=asc', 'status=finished&sort=probability', 'status=finished&picks=only', 'status=finished&odds=1.50-3.00', 'status=finished&marketPick=total-goals:over-1.5', 'status=finished&marketAuto=team-goals']) assert.equal(usesPremiumFeedOracle(parseFeedQuery(new URLSearchParams(query), { today, providerOdds: true })), false);
  for (const query of ['picks=only', 'odds=1.50-3.00', 'prob=1-100', 'prob=0-99', 'sort=probability', 'marketPick=match-result:home-win', 'status=scheduled&marketPick=total-goals:over-1.5', 'marketAuto=team-goals', 'marketAuto=match-result&marketPick=total-goals:over-1.5']) {
    assert.equal(usesPremiumFeedOracle(parseFeedQuery(new URLSearchParams(query), { today, providerOdds: true })), true);
  }
});
test('oracle requests return nonrecoverable private 403 before any raw read', async () => {
  for (const query of ['picks=only', 'odds=1.50-3.00', 'prob=1-100', 'prob=0-99', 'sort=probability', 'marketPick=match-result:home-win', 'status=scheduled&marketPick=total-goals:over-1.5', 'marketAuto=team-goals', 'marketAuto=match-result&marketPick=total-goals:over-1.5']) {
    const response = await createMatchFeedHandler(async () => { assert.fail('oracle read'); }, { now: () => now }, async () => free)(new Request(`https://example.test/api/matches?${query}`));
    assert.equal(response.status, 403); assert.equal(response.headers.get('cache-control'), 'private, no-store'); assert.equal(response.headers.get('vary'), 'Cookie');
    assert.equal(response.headers.get('set-cookie'), null);
    const body = await response.json(); assert.equal(body.error.code, 'subscription-required'); assert.equal(body.error.recoverable, false);
  }
  assert.equal(publicMatchFailure(new MatchFeedError('subscription-required')).status, 403);
});
test('an unavailable member lookup returns a quiet, recoverable 503 instead of a subscription denial', async () => {
  let failed = true;
  const resolve = createViewerAccess({ failOnUnavailable: true,
    services: async () => ({ config: { production: false, cookies: { session: 'owner' } }, auth: null,
      database: { query: async () => {
        if (failed) throw new Error('private storage unavailable');
        return [];
      } } }),
    settings: async () => ({ settings: { ...defaultSubscriptionSettings, paywallMode: 'on' }, source: 'stored' }),
  });
  const handler = createMatchFeedHandler(async () => { assert.fail('oracle read'); }, { now: () => now },
    () => resolve(name => name === 'goal-hint-member' ? 'a'.repeat(43) : undefined));
  const request = new Request('https://example.test/api/matches?picks=only');
  const unavailable = await handler(request);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, 'unavailable');
  failed = false;
  const signedOut = await handler(request);
  assert.equal(signedOut.status, 403);
  assert.equal((await signedOut.json()).error.code, 'subscription-required');
});
test('the guest feed retains public projections in every mode including a policy outage', async () => {
  let paywallMode = 'off', source = 'stored';
  const resolve = createViewerAccess({
    settings: async () => ({ settings: { ...defaultSubscriptionSettings, paywallMode }, source }),
    services: async () => ({ config: { production: false, cookies: { session: 'owner' } },
      database: { query: () => assert.fail('guest should not load a session') }, auth: null }),
  });
  const handler = createMatchFeedHandler(async () => scenarios.scheduled.feed, { now: () => now }, () => resolve(() => undefined));
  const request = new Request('https://example.test/api/matches');
  for (const policy of [{ paywallMode: 'off', source: 'stored' }, { paywallMode: 'on', source: 'stored' }, { paywallMode: 'off', source: 'last-good' }]) {
    ({ paywallMode, source } = policy);
    const restricted = await handler(request);
    assert.equal(restricted.status, 200);
    assert.equal(restricted.headers.get('cache-control'), 'private, no-store');
    const body = await restricted.json();
    assert.deepEqual(body.access, { tier: 'free', signedIn: false });
    assert.doesNotMatch(JSON.stringify(body), /SENTINEL-|7\.73|home-win/);
  }
});
test('admission permits confirmed Off access and verified ownership does not bypass On entitlement', async () => {
  const at = new Date(now);
  const account = { accountId: 'admitted-member', phone: '256700000187', passwordHash: 'registered', blockedAt: null,
    memberAdmittedAt: at, phoneVerifiedAt: null, lastSeenAt: at, entitled: 0 };
  let paywallMode = 'on';
  const resolve = createViewerAccess({ now: () => +at,
    settings: async () => ({ settings: { ...defaultSubscriptionSettings, paywallMode, allowUnsubscribedMembers: true }, source: 'stored' }),
    services: async () => ({ config: { production: false, cookies: { session: 'owner' } }, auth: null,
      database: { query: run => run({ $queryRaw: async (sql) => {
        assert.match(sql.join(''), /a\.memberAdmittedAt/u);
        assert.match(sql.join(''), /s\.passwordResetAt IS NULL/u);
        return [account];
      } }) } }),
  });
  const read = () => resolve(name => name === 'goal-hint-member' ? 'a'.repeat(43) : undefined);
  assert.deepEqual(await read(), { ...free, signedIn: true, country: "UG" });
  paywallMode = 'off';
  assert.deepEqual(await read(), { ...full, signedIn: true, country: "UG", subscribed: false, mode: 'off' });
  paywallMode = 'on';
  account.entitled = 1;
  assert.deepEqual(await read(), { ...full, signedIn: true, country: "UG" });
  account.blockedAt = at;
  assert.deepEqual(await read(), { ...free, signedIn: true });
  Object.assign(account, { blockedAt: null, entitled: 0, memberAdmittedAt: null });
  assert.deepEqual(await read(), free);
  account.phoneVerifiedAt = at;
  assert.deepEqual(await read(), { ...free, signedIn: true, country: "UG" });
});

test('an account override requires paid access only for that account and updates existing sessions', async () => {
  const at = new Date(now), selected = 'a'.repeat(43), inherited = 'b'.repeat(43);
  const member = { accountId: 'member', phone: '256700000187', passwordHash: 'registered', blockedAt: null,
    memberAdmittedAt: at, phoneVerifiedAt: null, lastSeenAt: at, entitled: 0 };
  const accounts = new Map([[memberTokenHash(selected), { ...member, paidAccessOverride: 1n }],
    [memberTokenHash(inherited), { ...member, accountId: 'other', paidAccessOverride: false }]]);
  const resolve = createViewerAccess({ now: () => +at,
    settings: async () => ({ settings: defaultSubscriptionSettings, source: 'stored' }),
    services: async () => ({ config: { production: false, cookies: { session: 'owner' } }, auth: null,
      database: { query: run => run({ $queryRaw: async (sql, ...values) => {
        assert.match(sql.join(''), /a\.paidAccessOverride/u);
        const account = accounts.get(values.find(value => typeof value === 'string'));
        return account ? [account] : [];
      } }) } }),
  });
  const read = token => resolve(name => name === 'goal-hint-member' ? token : undefined);
  assert.deepEqual(await read(selected), { tier: 'free', signedIn: true, country: "UG", mode: 'on' });
  assert.deepEqual(await read(inherited), { tier: 'full', signedIn: true, country: "UG", subscribed: false, mode: 'off' });
  assert.deepEqual(await read(), { tier: 'free', signedIn: false, mode: 'off' });

  const account = accounts.get(memberTokenHash(selected));
  account.entitled = 1;
  assert.deepEqual(await read(selected), { tier: 'full', signedIn: true, country: "UG", mode: 'on' });
  account.entitled = 0;
  account.paidAccessOverride = false;
  assert.deepEqual(await read(selected), { tier: 'full', signedIn: true, country: "UG", subscribed: false, mode: 'off' });
});

test('free and failing resolvers never read slips and malformed gated bodies fail closed', async () => {
  for (const resolveAccess of [async () => free, async () => { throw Error('private'); }]) {
    const reads = createGatedReads({ resolveAccess, readSlips: async () => { assert.fail('slips read'); }, readDetail: async () => ({ ...scenarios.scheduled.detail, secret: 'private' }) });
    await assert.rejects(reads.slips({}), e => e.code === 'subscription-required');
    await assert.rejects(reads.detail(scenarios.scheduled.detail.fixture.fixtureId), e => e.code === 'unavailable');
  }
});
test('equal-version expiry or revocation withdraws all accepted prediction content', () => {
  const before = gateDetailResponse(scenarios.scheduled.detail, full), after = gateDetailResponse(scenarios.scheduled.detail, free);
  const merged = mergeLiveDetail(before, after);
  assert.deepEqual(merged, after); assert.doesNotMatch(JSON.stringify(merged), /SENTINEL-|7\.73/);
  assert.deepEqual(mergeLiveDetail(before, { ...after, asOf: after.asOf - 1 }), { ...after, asOf: after.asOf - 1 });
  const view = initialLoadedFeed(gateFeedResponse(scenarios.scheduled.feed, full)), page = gateFeedResponse(scenarios.scheduled.feed, free);
  assert.throws(() => appendFeedPage(view, page), e => e.code === 'changed');
  assert.throws(() => replaceFeedPages(view, [page]), e => e.code === 'changed');
});


test('equal-version card variants invalidate memoization in both directions', () => {
  const full = scenarios.scheduled.feed.records[0];
  const gated = { ...full, forecast: gateFeedResponse(scenarios.scheduled.feed, free).records[0].forecast };
  assert.equal(sameCardFixture(full, gated), false);
  assert.equal(sameCardFixture(gated, full), false);
  assert.equal(sameCardFixture(gated, { ...gated }), true);
});
test('public offer uses the cheapest active purchase, retains owner ordering for ties, and exposes only price and days', () => {
  const plan = (priceUgx, durationDays, active = true) => ({ priceUgx, durationDays, active, id: 'private', name: 'Owner plan' });
  assert.equal(cheapestActivePlan([]), null);
  assert.equal(cheapestActivePlan([plan(100, 1, false)]), null);
  assert.deepEqual(cheapestActivePlan([plan(5000, 7), plan(100, 30, false), plan(1000, 1), plan(1000, 2)]), { priceUgx: 1000, durationDays: 1 });
  const messages = createMessages('en');
  assert.equal(messages.text('paywall.from', { price: messages.number(1000), days: messages.plural('paywall.days', 1) }), 'From UGX 1,000 for 1 day.');
  assert.equal(messages.plural('paywall.days', 2), '2 days');
});


test('completed analysis is public only with verified canonical terminal status', async () => {
  const fixture = scenarios['finished-regulation'];
  for (const status of ['finished-regulation', 'finished-extra-time', 'finished-penalties', 'canceled', 'abandoned', 'awarded']) {
    const insights = await createGatedReads({ resolveAccess: async () => free, readInsights: async () => fixture.insights, readStatus: async () => status }).insights(fixture.detail.fixture.fixtureId);
    assert.equal(insights.sections.news.items.some(item => item.kind === 'analysis'), true);
  }
  await assert.rejects(createGatedReads({ resolveAccess: async () => free, readInsights: async () => fixture.insights,
    readStatus: async () => { throw Error('unavailable'); } }).insights(fixture.detail.fixture.fixtureId), (error) => error.code === 'subscription-required');
});

test('locked destinations carry checkout intent only with a safe return path', () => {
  for (const [signedIn, path] of [[false, '/en/slips/2026-10-09/1'], [false, '/en/matches'],
    [true, '/en/builder'], [false, '/en/builder'], [false, '/en']]) {
    const href = new URL(subscriptionHref(signedIn, path), 'https://goalhint.test');
    assert.equal(href.pathname, signedIn ? '/en/subscribe' : '/en/account');
    assert.equal(href.searchParams.get('view'), signedIn ? null : 'login');
    assert.equal(href.searchParams.get('return'), path);
    assert.equal(href.searchParams.get('checkout'), '1');
  }
  assert.equal(subscriptionHref(false, 'https://outside.test'), '/en/account?view=login');
  assert.equal(subscriptionHref(true, '//outside.test'), '/en/subscribe');
});

test('the final access check redacts unfinished feed rows after expiry without hiding matches', async () => {
  let checks = 0, reads = 0;
  const data = await createGatedReads({ resolveAccess: async () => checks++ === 0 ? full : free,
    readFeed: async (_query, context) => { reads++; assert.equal(context.completedOnly, false); return scenarios.scheduled.feed; }
  }).feed(new URLSearchParams(), {}, { now: () => now });
  assert.equal(reads, 1); assert.equal(data.records.length, scenarios.scheduled.feed.records.length);
  assert.equal(data.access.tier, 'free'); assert.doesNotMatch(JSON.stringify(data), /SENTINEL-|7\.73|home-win/);
});

test('expiry discards counts and rows from a protected Automatic Markets query', async () => {
  let checks = 0, reads = 0;
  await assert.rejects(createGatedReads({ resolveAccess: async () => checks++ === 0 ? full : free,
    readFeed: async () => { reads++; return scenarios.scheduled.feed; }
  }).feed(new URLSearchParams({ marketAuto: 'team-goals' }), {}, { now: () => now }), error => error.code === 'subscription-required');
  assert.equal(checks, 2);
  assert.equal(reads, 1);
});

test('missing forecasts remain unavailable for every viewer; locked previews do not invent a forecast', () => {
  const raw = { ...scenarios.scheduled.feed, records: scenarios.scheduled.feed.records.map(fixture => ({ ...fixture, forecast: null })) };
  const data = gateFeedResponse(raw, free);
  assert.ok(data.records.every(fixture => fixture.forecast === null && fixture.prices.length === 0));
});

test('unfinished detailed analysis is denied before reading it and rechecked after access expires', async () => {
  await assert.rejects(createGatedReads({ resolveAccess: async () => free, readStatus: async () => 'live',
    readInsights: async () => assert.fail('protected read') }).insights(scenarios.scheduled.detail.fixture.fixtureId), e => e.code === 'subscription-required');
  let checks = 0;
  await assert.rejects(createGatedReads({ resolveAccess: async () => checks++ === 0 ? full : free, readStatus: async () => 'live',
    readInsights: async () => scenarios.scheduled.insights }).insights(scenarios.scheduled.detail.fixture.fixtureId), e => e.code === 'subscription-required');
});
