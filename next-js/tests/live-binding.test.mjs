import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccountStatusReader, createQuotaRouter, LiveAccountError, parseAccountStatus, planMinuteLimit,
  PROVIDER_DAY_SETTLE_MS } from '../src/server/live/live-account.ts';
import { sharedFootballQuotaPolicy } from '../src/server/live/football-quota-database.ts';
import { missingOwnerApprovals, OwnerApprovalError, ownerEvidenceVerifier, parseOwnerApprovals } from '../src/server/live/live-approvals.ts';
import { assessLiveCapacity, liveWorkload, REFRESH_REQUESTS_PER_JOB, resultSyncPolicy, selectionPolicy, liveReferences, publicationPolicy,
  providerFallbackPolicy, cutoffPolicy, lifecyclePolicy, fallbackRefreshPlan, liveLocalFirstPlan, refreshEnvelopeFor, oddsPolicy, oddsImportBounds, oddsCatalogBounds,
  oddsMaxRequests, ODDS_MINIMUM_SPARE } from '../src/server/live/live-plan.ts';
import { parseOddsPolicy } from '../src/server/odds/odds-input.ts';
import { ODDS_SWEEP_MS, oddsQuotaAllows } from '../src/server/odds/odds-jobs.ts';
import { parseRefreshPlan } from '../src/server/refresh/refresh-input.ts';
import { refreshReference } from '../src/server/refresh/refresh-input.ts';
import { latestSelectionOccurrence } from '../src/server/live/live-runner.ts';
import { liveReadiness, LiveConfigurationError } from '../src/server/live/live-runtime.ts';
import { createLiveAuthorities } from '../src/server/live/live-authorities.ts';
import { liveAiEvidencePolicy } from '../src/server/live/live-ai-plan.ts';
import { parseRuntimePolicy } from '../src/server/config/runtime-policy.ts';
import { parseResultSyncPolicy } from '../src/server/results/result-sync-policy.ts';
import { parseSelectionPolicy, selectionWindow } from '../src/server/selection/selection-input.ts';
import { dailySelectionEnvelope } from '../src/server/selection/selection-trigger.ts';
import { parsePublicationPolicy } from '../src/server/predictions/publication-input.ts';
import { parseProviderFallbackPolicy } from '../src/server/fallback/fallback-adapter.ts';
import { parseCutoffPolicy } from '../src/server/predictions/cutoff-input.ts';
import { parseLifecyclePolicy } from '../src/server/predictions/lifecycle-input.ts';
import { recommendationPolicyForVersion } from '../src/domain/recommendation.ts';

// Synthetic accounts, approvals and responses only; no provider or database is contacted.
const DAY = 86_400_000, NOW = Date.parse('2026-10-10T12:00:00.000Z');
const status = (overrides = {}) => ({ get: 'status', parameters: [], errors: [], results: 1, paging: { current: 1, total: 1 },
  response: { account: { firstname: 'Synthetic', lastname: 'Owner', email: 'Owner@Example.test' },
    subscription: { plan: 'Free', end: '2027-01-01T00:00:00+00:00', active: true }, requests: { current: 10, limit_day: 100 }, ...overrides } });
const refsEnv = {
  NODE_ENV: 'production', GOAL_HINT_OPERATION_SCOPE: 'production', GOAL_HINT_FOOTBALL_ENABLED: 'true', API_FOOTBALL_KEY: 'synthetic-key',
  API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: '0', GOAL_HINT_BUDGET_APPROVAL_REF: 'synthetic-budget', GOAL_HINT_FOOTBALL_PRIVATE_USE_REF: 'synthetic-private-use',
  GOAL_HINT_FOOTBALL_ACCOUNT_EVIDENCE_REF: 'synthetic-account', GOAL_HINT_COMPETITION_IDS: '39,140', GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: '0',
  GOAL_HINT_EVIDENCE_POLICY_REF: 'synthetic-evidence', GOAL_HINT_FRESHNESS_POLICY_REF: 'synthetic-freshness', GOAL_HINT_JOB_REQUEST_LIMIT: '2',
  GOAL_HINT_JOB_TIMEOUT_SECONDS: '120', GOAL_HINT_PIPELINE_INTEGRITY_REF: 'synthetic-integrity', GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF: 'synthetic-rights',
  GOAL_HINT_QUALITY_QUALIFICATION_REF: 'synthetic-quality', GOAL_HINT_RELEASE_APPROVAL_REF: 'synthetic-release',
};

test('the live worker authorizes a verified fixture void without enabling manual voids', () => {
  const policy = parseRuntimePolicy(refsEnv), refs = liveReferences(policy);
  const selection = selectionPolicy(policy, refs, liveWorkload(150000, 12, 'Mega', 900));
  const { cutoff } = createLiveAuthorities({ policy, verify: () => true, refs, selection, statusEvidenceRef: `${refs.freshness}#status`,
    resultPolicy: () => null, clock: { now: () => NOW } });
  const target = { fixtureId: '0ae713f1-54af-45e1-814c-8902e59ae2f6', cycleId: 'cfe189b5-82b6-4f14-9479-917ca029ba09' };
  const action = { ...target, actor: 'fixture-result-sync', reason: 'fixture-awarded', evidenceRef: refs.results };
  const observation = { ...action, endpoint: '/fixtures', retrievedAt: NOW, status: 'awarded', providerStatus: 'AWD', regulationScore: null };
  assert.throws(() => cutoff.authorize('void', target), /Manual cutoff operation/);
  assert.equal(cutoff.verifyVoid(action), false);
  assert.doesNotThrow(() => cutoff.authorize('observe-void', target));
  assert.equal(cutoff.verifyLifecycleVoid(action, observation), true);
  assert.equal(cutoff.verifyLifecycleVoid(action, { ...observation, actor: 'operator' }), false);
  assert.equal(cutoff.verifyLifecycleVoid(action, { ...observation, evidenceRef: 'other-results' }), false);
  assert.equal(cutoff.verifyLifecycleVoid(action, { ...observation, providerStatus: 'FT' }), false);
});

test('only attributable unresolved result statuses can be retained without lifecycle application', () => {
  const policy = parseRuntimePolicy(refsEnv), refs = liveReferences(policy);
  const selection = selectionPolicy(policy, refs, liveWorkload(150000, 12, 'Mega', 900));
  const { lifecycle } = createLiveAuthorities({ policy, verify: () => true, refs, selection, statusEvidenceRef: `${refs.freshness}#status`,
    resultPolicy: () => null, clock: { now: () => NOW } });
  const legacy = { actor: 'fixture-result-sync', evidenceRef: refs.results, endpoint: '/fixtures', retrievedAt: NOW,
    status: 'unknown', providerStatus: 'Canc', regulationScore: null };
  assert.equal(lifecycle.verifyObservation(legacy), false);
  assert.equal(lifecycle.verifyUnresolvedStatus(legacy), true);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, providerStatus: 'Unknown_New_Provider_Code' }), true);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, evidenceRef: 'unapproved' }), false);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, actor: 'catalog-schedule-lifecycle' }), false);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, actor: 'catalog-schedule-lifecycle', evidenceRef: 'catalog-import:synthetic' }), true);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, endpoint: '/predictions' }), false);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, retrievedAt: NOW + 6_000 }), false);
  assert.equal(lifecycle.verifyUnresolvedStatus({ ...legacy, status: 'canceled' }), false);
  assert.equal(lifecycle.verifyObservation({ ...legacy, status: 'canceled', providerStatus: 'CANC' }), true);
});

function memoryQuotaStore(clock) {
  const accounts = new Map(), periods = new Map(), attempts = new Map();
  return { periods, async transaction(accountId, operation) {
    return operation({
      now: async () => clock.now, account: async () => structuredClone(accounts.get(accountId) ?? null),
      saveAccount: async (state) => { accounts.set(accountId, structuredClone(state)); },
      period: async (id) => structuredClone(periods.get(id) ?? null), savePeriod: async (state) => { periods.set(state.id, structuredClone(state)); },
      attempt: async (id) => structuredClone(attempts.get(id) ?? null), inFlight: async () => null,
      saveAttempt: async (attempt) => { attempts.set(attempt.id, structuredClone(attempt)); },
      rollingAttempts: async (since) => structuredClone([...attempts.values()].filter((attempt) => attempt.dispatchedAt > since)),
      periodAttempts: async (periodId, after) => structuredClone([...attempts.values()].filter((attempt) =>
        attempt.periodId === periodId && attempt.sequence > after)), unresolvedBefore: async () => 0, queueHead: async () => null,
    });
  } };
}

test('account status parsing keeps a stable credential-free identity and documented plan limits', () => {
  const free = parseAccountStatus(status(), NOW);
  assert.equal(free.dailyLimit, 100); assert.equal(free.usedToday, 10); assert.equal(free.minuteLimit, 10); assert.equal(free.secondLimit, 1);
  assert.match(free.accountKey, /^[a-f0-9]{64}$/u);
  const upper = parseAccountStatus(status({ account: { email: 'owner@example.test' } }), NOW);
  assert.equal(upper.accountKey, free.accountKey, 'email case does not split the account');
  const mega = parseAccountStatus(status({ subscription: { plan: 'Mega', end: null, active: true }, requests: { current: 0, limit_day: 150000 } }), NOW);
  assert.equal(mega.minuteLimit, 900); assert.equal(mega.secondLimit, 15); assert.equal(mega.expiresAt, null);
  assert.equal(planMinuteLimit('Unknown Custom'), 5);
  const unknown = status({ subscription: { plan: 'Unknown Custom', end: null, active: true } });
  assert.equal(parseAccountStatus(unknown, NOW).shortWindowKnown, false);
  assert.equal(parseAccountStatus(unknown, NOW, 30).minuteLimit, 30, 'a provider header can establish the missing limit');
  assert.equal(parseAccountStatus(status(), NOW, 9).minuteLimit, 9, 'a header can tighten documented terms');
  const tighter = parseAccountStatus(status({ requests: { current: 10, limit_day: 100 } }), NOW, 9, { limit: 80, remaining: 65 });
  assert.deepEqual([tighter.dailyLimit, tighter.usedToday], [80, 15]);
  const looser = parseAccountStatus(status({ requests: { current: 10, limit_day: 100 } }), NOW, 99, { limit: 130, remaining: 130 });
  assert.deepEqual([looser.dailyLimit, looser.usedToday], [100, 10]);
  assert.equal(parseAccountStatus(status({ requests: { current: 500, limit_day: 100 } }), NOW).usedToday, 100);
  assert.throws(() => parseAccountStatus({ errors: { token: 'synthetic rejection' }, response: [] }, NOW),
    (error) => error instanceof LiveAccountError && error.reason === 'credential-failure');
  assert.throws(() => parseAccountStatus({ errors: [], response: [] }, NOW), (error) => error.reason === 'unavailable');
});

test('unknown provider windows allow only five requests per minute and one counted dispatch at a time', async () => {
  const clock = { now: NOW }, store = memoryQuotaStore(clock);
  const router = createQuotaRouter({ store, clock: { now: () => clock.now }, readStatus: async () => parseAccountStatus(status({
    subscription: { plan: 'Unknown Custom', active: true } }), clock.now) });
  await router.refresh();
  const request = (suffix, priority = 'daily-inputs') => ({ requestId: suffix.repeat(64), workKey: suffix.repeat(64), priority,
    deadlineAt: NOW + 120_000, timeoutMs: 20_000 });
  const first = await router.limiter.reserve(request('a'));
  assert.equal(first.status, 'reserved');
  assert.equal((await router.limiter.claimLaunch(first.permit)).status, 'claimed');
  clock.now += 12_000;
  assert.deepEqual(await router.limiter.reserve(request('b')), { status: 'denied', reason: 'pacing', retryAt: NOW + 20_000 });
  await router.limiter.complete(first.permit, { kind: 'success' });
  assert.equal((await router.limiter.reserve(request('b'))).status, 'reserved');
  const counters = await router.counters();
  assert.equal(counters.minuteLimit, 5);
  assert.equal(counters.singleConcurrent, true);
});

test('known limits, historical rolling caps, and verified daily exhaustion share one limiter', async () => {
  const clock = { now: NOW }, store = memoryQuotaStore(clock);
  const router = createQuotaRouter({ store, clock: { now: () => clock.now }, readStatus: async () => parseAccountStatus(status(), clock.now) });
  const day = await router.refresh();
  assert.equal((await router.counters()).minuteLimit, 8);
  const request = (suffix, priority) => ({ requestId: suffix.repeat(64), workKey: suffix.repeat(64), priority,
    deadlineAt: NOW + 120_000, timeoutMs: 1_000 });
  const archive = await router.limiter.reserve(request('a', 'historical-backfill'));
  assert.equal(archive.status, 'reserved');
  assert.equal((await router.limiter.claimLaunch(archive.permit)).status, 'claimed');
  await router.limiter.complete(archive.permit, { kind: 'success' });
  clock.now += 7_500;
  assert.deepEqual(await router.limiter.reserve(request('b', 'historical-backfill')),
    { status: 'denied', reason: 'minute-limit', retryAt: NOW + 60_000 });
  const live = await router.limiter.reserve(request('c', 'results-cutoff'));
  assert.equal(live.status, 'reserved', 'the historical cap leaves unrelated slots available for live results');
  assert.equal((await router.limiter.claimLaunch(live.permit)).status, 'claimed');
  await router.limiter.complete(live.permit, { kind: 'rate-limited', dailyRemaining: 0, retryAfterMs: 1_000 });
  assert.deepEqual(await router.limiter.reserve(request('d', 'results-cutoff')),
    { status: 'denied', reason: 'daily-limit', retryAt: day.endsAt + 15_000 });
  clock.now = day.endsAt + 15_000;
  await assert.rejects(router.refresh(), (error) => error.reason === 'settling');
});

test('quota pressure gates archive before slower live cadence and preserves the last safe tier', () => {
  const workload = liveWorkload(150_000, 15, 'Mega', 900);
  const at = (remaining) => assessLiveCapacity(workload, 60 * 60_000, 150_000, remaining, 720);
  assert.equal(at(8_000).reserve, 7_952);
  assert.equal(at(8_000).archiveAllowed, true);
  assert.equal(at(7_900).archiveAllowed, false);
  assert.equal(at(7_900).enrichmentMultiplier, 2);
  assert.equal(at(7_900).cadence.liveMs, 15_000, 'optional work yields before the live poll');
  assert.equal(at(200).cadence.liveMs, 60_000);
  assert.equal(at(115).cadence.liveMs, 120_000);
  assert.equal(at(55).cadence.liveMs, 300_000);
  assert.equal(at(51).criticalShortfall, true);
});

test('the status reader enforces the football gate before sending the server-only key', async () => {
  const policy = parseRuntimePolicy(refsEnv), seen = [];
  const reader = createAccountStatusReader({ policy, verifyEvidence: () => true, clock: { now: () => NOW },
    fetcher: async (url, init) => { seen.push({ url: String(url), key: init.headers['x-apisports-key'] }); return Response.json(status()); } });
  assert.equal((await reader()).plan, 'Free');
  assert.deepEqual(seen, [{ url: 'https://v3.football.api-sports.io/status', key: 'synthetic-key' }]);
  const denied = createAccountStatusReader({ policy, verifyEvidence: () => false, fetcher: async () => assert.fail('no dispatch without approval') });
  await assert.rejects(denied());
});

test('operator quota profiles require the approved hosted database and verified TLS', () => {
  assert.throws(() => sharedFootballQuotaPolicy({ GOAL_HINT_DEPLOYMENT_ENVIRONMENT: 'development',
    DATABASE_URL: 'mysql://operator@example.test/goal_hint_football_261101' }), /approved production football quota database/u);
  assert.throws(() => sharedFootballQuotaPolicy({ GOAL_HINT_DEPLOYMENT_ENVIRONMENT: 'production',
    DATABASE_URL: 'mysql://operator@example.test/ghstage_localcopy' }), /approved production football quota database/u);
  const policy = sharedFootballQuotaPolicy({ GOAL_HINT_DEPLOYMENT_ENVIRONMENT: 'production',
    DATABASE_URL: 'mysql://operator@example.test/ghprod_prod', GOAL_HINT_DATABASE_TLS_MODE: 'disabled',
    GOAL_HINT_DATABASE_ACCESS_REF: 'synthetic-football-db', GOAL_HINT_INFRASTRUCTURE_MONTHLY_BUDGET_USD_CENTS: '0',
    GOAL_HINT_BUDGET_APPROVAL_REF: 'synthetic-budget' });
  assert.equal(policy.choices.database.tlsMode, 'required');
  assert.equal(policy.choices.database.poolLimit, 2);
  assert.deepEqual([policy.choices.footballScheduler.secondLimit, policy.choices.footballScheduler.minuteLimit], [10, 600]);
  assert.throws(() => sharedFootballQuotaPolicy({ GOAL_HINT_DEPLOYMENT_ENVIRONMENT: 'production',
    DATABASE_URL: 'mysql://operator@example.test/ghprod_prod', GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE: '900' }),
  /GOAL_HINT_FOOTBALL_REQUESTS_PER_MINUTE/u);
});

test('status rate limits honor Retry-After, block traffic from another router and avoid repeat status probes', async () => {
  const clock = { now: NOW }, store = memoryQuotaStore(clock);
  const policy = parseRuntimePolicy(refsEnv);
  let fetches = 0;
  const readStatus = createAccountStatusReader({ policy, verifyEvidence: () => true, clock: { now: () => clock.now },
    fetcher: async () => ++fetches === 1 ? Response.json(status()) : new Response(null, { status: 429, headers: { 'Retry-After': '120' } }) });
  const router = createQuotaRouter({ store, readStatus, clock: { now: () => clock.now } });
  const other = createQuotaRouter({ store, clock: { now: () => clock.now }, readStatus: async () => parseAccountStatus(status(), clock.now) });
  await router.refresh();
  await other.refresh();
  clock.now += 30_000;
  await assert.rejects(router.refresh(), (error) => error.reason === 'rate-limited' && error.retryAfterMs === 120_000);
  await assert.rejects(router.refresh(), (error) => error.reason === 'rate-limited');
  assert.equal(fetches, 2);
  const request = { requestId: 'e'.repeat(64), workKey: 'b'.repeat(64), priority: 'results-cutoff',
    deadlineAt: NOW + 180_000, timeoutMs: 1_000 };
  assert.deepEqual(await other.limiter.reserve(request), { status: 'denied', reason: 'retry-delay', retryAt: NOW + 150_000 });
  clock.now = NOW + 150_000;
  assert.equal((await other.limiter.reserve(request)).status, 'reserved');
});

test('a stale prior-day usage sample cannot open a new UTC quota period', async () => {
  const startsAt = Date.parse('2026-12-02T00:00:00Z');
  const clock = { now: startsAt - 60_000 }, store = memoryQuotaStore(clock);
  let usedToday = 44_360;
  const readStatus = async () => parseAccountStatus(status({ subscription: { plan: 'Mega', active: true },
    requests: { current: usedToday, limit_day: 150_000 } }), clock.now);
  const router = createQuotaRouter({ store, readStatus, clock: { now: () => clock.now } });
  const yesterday = await router.refresh();
  assert.equal((await router.counters()).used, usedToday);
  clock.now = startsAt + 84_000;
  await assert.rejects(router.refresh(), (error) => error.reason === 'reset-unconfirmed');
  assert.equal(router.current(), null);
  assert.equal(store.periods.size, 1);
  clock.now = startsAt + 70 * 60_000;
  await assert.rejects(router.refresh(), (error) => error.reason === 'reset-unconfirmed');
  usedToday = 24;
  const today = await router.refresh();
  assert.notEqual(today.periodId, yesterday.periodId);
  assert.equal((await router.counters()).used, 24);
  assert.equal(store.periods.get(yesterday.periodId).used, 44_360);
});

test('prepaid operation requires an active paid plan with a future expiry on every account check', async () => {
  const policy = parseRuntimePolicy({ ...refsEnv, API_FOOTBALL_PAYABLE_MONTHLY_USD_CENTS: undefined, GOAL_HINT_FOOTBALL_EXISTING_PREPAID: 'true' });
  const clock = { now: () => NOW };
  const subscription = { plan: 'Ultra', end: '2027-01-01T00:00:00Z', active: true };
  let body = status({ subscription, requests: { current: 10, limit_day: 75000 } });
  const readStatus = createAccountStatusReader({ policy, verifyEvidence: () => true, clock,
    fetcher: async (url, init) => {
      assert.equal(String(url), 'https://v3.football.api-sports.io/status');
      assert.equal(init.redirect, 'error');
      return Response.json(body);
    } });
  const store = memoryQuotaStore({ now: NOW });
  const router = createQuotaRouter({ store, readStatus, clock });
  assert.equal((await router.refresh()).status.plan, 'Ultra');
  const reserved = await router.limiter.reserve({ requestId: 'a'.repeat(64), workKey: 'b'.repeat(64), priority: 'daily-inputs',
    deadlineAt: NOW + 60_000, timeoutMs: 1000 });
  assert.equal(reserved.status, 'reserved');
  for (const override of [{ plan: 'Free' }, { plan: 'Unknown' }, { active: false }, { end: null }, { end: new Date(NOW).toISOString() }]) {
    body = status({ subscription: { ...subscription, ...override } });
    await assert.rejects(router.refresh(), (error) => error instanceof LiveAccountError && error.reason === 'prepaid-subscription-unverified');
    assert.equal(router.current(), null);
    assert.deepEqual(await router.limiter.claimLaunch(reserved.permit), { status: 'denied', reason: 'dispatch-expired' });
  }
});

test('quota router shares one durable limiter across plan changes and opens after the UTC day settles', async () => {
  const clock = { now: Date.parse('2026-10-10T00:00:30.000Z') }, store = memoryQuotaStore(clock);
  let body = status();
  const router = createQuotaRouter({ store, clock: { now: () => clock.now }, readStatus: async () => parseAccountStatus(body, clock.now) });
  const request = { requestId: 'a'.repeat(64), workKey: 'b'.repeat(64), priority: 'daily-inputs', deadlineAt: clock.now + 60_000, timeoutMs: 1000 };
  assert.deepEqual(await router.limiter.reserve(request), { status: 'denied', reason: 'reset-unconfirmed' });
  await assert.rejects(router.refresh(), (error) => error.reason === 'settling');
  clock.now = Date.parse('2026-10-10T00:00:00.000Z') + PROVIDER_DAY_SETTLE_MS;
  const first = await router.refresh();
  assert.equal(first.startsAt, Date.parse('2026-10-10T00:00:00.000Z')); assert.equal(first.endsAt, first.startsAt + DAY);
  assert.equal(await router.remaining(), 90);
  assert.deepEqual(store.periods.get(first.periodId).providerUsage, { observedAt: clock.now, limit: 100, remaining: 90 });
  assert.deepEqual(await router.limiter.complete({ periodId: 'c'.repeat(64) }, { kind: 'success' }), { status: 'denied', reason: 'dispatch-expired' });
  body = status({ requests: { current: 40, limit_day: 100 } });
  assert.equal((await router.refresh()).accountId, first.accountId);
  assert.equal(await router.remaining(), 60, 'provider usage only ever tightens the same day');
  assert.deepEqual(store.periods.get(first.periodId).providerUsage, { observedAt: clock.now, limit: 100, remaining: 60 });
  body = status({ requests: { current: 5, limit_day: 100 } });
  await router.refresh(); assert.equal(await router.remaining(), 60, 'a higher provider count cannot restore spent capacity');
  body = status({ subscription: { plan: 'Pro', end: '2027-01-01T00:00:00+00:00', active: true }, requests: { current: 41, limit_day: 7500 } });
  const upgraded = await router.refresh();
  assert.equal(upgraded.accountId, first.accountId);
  assert.equal(await router.remaining(), 59, 'an upgrade counts verified use without expanding the shared open day');
  clock.now = first.endsAt + PROVIDER_DAY_SETTLE_MS;
  assert.equal(router.current(), null);
  body = status({ subscription: { plan: 'Pro', end: '2027-01-01T00:00:00+00:00', active: true }, requests: { current: 0, limit_day: 7500 } });
  const next = await router.refresh();
  assert.equal(next.startsAt, first.endsAt); assert.notEqual(next.accountId, upgraded.accountId);
  clock.now += 3 * DAY;
  assert.equal((await router.refresh()).startsAt, Math.floor(clock.now / DAY) * DAY, 'missed days reconcile from provider usage');
  body = status({ subscription: { plan: 'Pro', end: '2026-10-01T00:00:00+00:00', active: true } });
  await assert.rejects(router.refresh(), (error) => error.reason === 'subscription-expired');
  body = status({ subscription: { plan: 'Pro', end: null, active: false } });
  await assert.rejects(router.refresh(), (error) => error.reason === 'subscription-inactive');
});

test('workload scales from verified limits without code changes', () => {
  const free = liveWorkload(100, 1, 'Free');
  assert.equal(free.importDays, 2, 'the free plan only requests the dates it can serve');
  assert.equal(free.cadence.liveMs, null); assert.ok(free.cadence.dateMs >= 3_000_000 && free.cadence.dateMs <= 7_200_000);
  assert.equal(free.workers, 1);
  const freeRequests = 16 + free.refreshCapacity * REFRESH_REQUESTS_PER_JOB + Math.ceil(DAY / free.cadence.dateMs);
  assert.ok(freeRequests + free.refreshFloor - Math.floor(100 * 0.25) <= 100, `free plan fits its day (${freeRequests})`);
  assert.ok(free.refreshCapacity > 0);
  const mega = liveWorkload(150_000, 12, 'Mega');
  assert.equal(mega.importDays, 8);
  assert.equal(mega.cadence.liveMs, 15_000); assert.equal(mega.cadence.dateMs, 60_000); assert.equal(mega.cadence.activeMs, 60_000);
  assert.equal(mega.refreshCapacity, 2000); assert.equal(mega.workers, 6);
  for (const limit of [1, 100, 7500, 75_000, 150_000]) {
    const workload = liveWorkload(limit, 12);
    assert.ok(workload.refreshCapacity >= 0 && workload.refreshFloor <= Math.min(limit, 120_000));
    parseResultSyncPolicy(resultSyncPolicy(liveReferences(parseRuntimePolicy(refsEnv)), workload, [{ competitionId: 39, season: 2026 }]));
  }
});

test('primary workloads reserve football history, fallback and status within the same daily quota', () => {
  for (const [limit, secondLimit, plan, minuteLimit] of [[100, 1, 'Free', 10], [7500, 5, 'Pro', 300], [150_000, 12, 'Mega', 900]]) {
    const primary = liveWorkload(limit, secondLimit, plan, minuteLimit, true);
    const fallback = liveWorkload(limit, secondLimit, plan, minuteLimit);
    assert.equal(primary.refreshRequestsPerJob, 8);
    assert.equal(fallback.refreshRequestsPerJob, 8);
    assert.ok(primary.refreshCapacity <= fallback.refreshCapacity);
    const usable = Math.min(limit, 120_000), results = Math.max(4, Math.floor(usable * 0.25));
    const reserve = Math.max(16, Math.floor(usable * 0.1));
    assert.ok(16 + results + reserve + primary.refreshCapacity * primary.refreshRequestsPerJob <= usable);
    assert.equal(primary.odds.floor + primary.odds.spare, usable);
    assert.ok(primary.odds.floor >= 16 + results + reserve + primary.refreshCapacity * REFRESH_REQUESTS_PER_JOB);
    assert.equal(primary.importDays, plan === 'Free' ? 2 : 8);
  }
  assert.equal(refreshEnvelopeFor('standard', true).timeoutMs, 300_000);
  assert.equal(refreshEnvelopeFor('slow', true).timeoutMs, 480_000);
  assert.equal(refreshEnvelopeFor('standard', true).fallbackReserveMs, refreshEnvelopeFor('standard').fallbackReserveMs);
  assert.equal(refreshEnvelopeFor('slow', true).fallbackReserveMs, refreshEnvelopeFor('slow').fallbackReserveMs);
});

test('odds spend only quota above every ordinary need of the day and stay off on free and slow plans', () => {
  // [daily limit, plan, minute limit] -> [floor, spare, eligible]; Mega keeps the internal 120,000 ceiling.
  const plans = [[100, 'Free', 10, 97, 3, false], [100, 'Free', Number.POSITIVE_INFINITY, 97, 3, false], [7500, 'Pro', 300, 6745, 755, true],
    [75_000, 'Ultra', 450, 42_266, 32_734, true], [150_000, 'Mega', 900, 58_016, 61_984, true]];
  for (const [limit, plan, minuteLimit, floor, spare, eligible] of plans) {
    const workload = liveWorkload(limit, 12, plan, minuteLimit), usable = Math.min(limit, 120_000);
    const resultsShare = Math.max(4, Math.floor(usable * 0.25)), reserve = Math.max(16, Math.floor(usable * 0.1));
    const ordinary = 16 + workload.refreshCapacity * REFRESH_REQUESTS_PER_JOB + resultsShare + reserve;
    assert.deepEqual([workload.odds.floor, workload.odds.spare, workload.odds.eligible], [floor, spare, eligible], `${plan} ${limit}`);
    assert.equal(workload.odds.reserve, Math.min(workload.odds.floor, reserve), 'odds never take the ordinary reserve');
    assert.ok(ordinary <= workload.odds.floor && workload.odds.floor <= usable, 'the floor protects selection, every refresh, results and the reserve');
    assert.equal(workload.odds.floor + workload.odds.spare, usable);
    assert.ok(workload.odds.floor >= workload.refreshFloor, 'odds stop before refresh jobs would');
    assert.equal(workload.odds.eligible, workload.odds.spare >= ODDS_MINIMUM_SPARE && workload.pacing === 'standard');
    assert.deepEqual([workload.odds.sweepMs, workload.odds.dates, workload.odds.maxPages], [ODDS_SWEEP_MS, Math.min(7, workload.importDays), 150]);
  }
  assert.equal(liveWorkload(75_000, 12, 'Ultra', 30).odds.eligible, false, 'slow pacing keeps odds off whatever the spare');
  const mega = liveWorkload(150_000, 12, 'Mega', 900);
  assert.equal(mega.refreshCapacity, 2000); assert.equal(mega.workers, 6, 'odds add no refresh worker');

  const policy = parseRuntimePolicy({ ...refsEnv, GOAL_HINT_ODDS_IMPORT_ENABLED: 'true', GOAL_HINT_ODDS_BOOKMAKER_ID: '8' }), refs = liveReferences(policy);
  assert.equal(oddsPolicy(parseRuntimePolicy(refsEnv), liveReferences(parseRuntimePolicy(refsEnv)), mega), null, 'no bookmaker is ever assumed');
  const free = parseOddsPolicy(oddsPolicy(policy, refs, liveWorkload(100, 1, 'Free', 10)));
  assert.equal(free.horizonDays, 2); assert.equal(free.bookmakerId, 8);
  const pro = parseOddsPolicy(oddsPolicy(policy, refs, liveWorkload(7500, 5, 'Pro', 300)));
  assert.equal(pro.bookmakerScope, undefined, 'hosted odds default to the primary bookmaker');
  const allBooks = parseRuntimePolicy({ ...refsEnv, GOAL_HINT_ODDS_IMPORT_ENABLED: 'true', GOAL_HINT_ODDS_BOOKMAKER_ID: '8', GOAL_HINT_ODDS_BOOKMAKER_SCOPE: 'all' });
  assert.equal(parseOddsPolicy(oddsPolicy(allBooks, liveReferences(allBooks), mega)).bookmakerScope, 'all');
  assert.equal(parseOddsPolicy(oddsPolicy(policy, refs, mega, true)).bookmakerScope, 'all', 'the owned local sweeps keep their all-bookmaker scope');
  assert.deepEqual([pro.horizonDays, pro.sweepMs, pro.freshnessMs, pro.retainAfterKickoffMs], [7, ODDS_SWEEP_MS, 12 * 3_600_000, 30 * DAY]);
  assert.equal(pro.retentionEvidenceRef, refs.retention); assert.equal(pro.evidenceRef, refs.odds);
  assert.equal(refs.oddsRights, null, 'without a rights reference odds stay private');
  // Sweeps run at enrichment priority, uncached, and the gate reserves exactly each operation's dispatch ceiling.
  const deadline = NOW + 270_000, prices = oddsImportBounds(deadline, 150), catalog = oddsCatalogBounds(deadline);
  assert.deepEqual([prices.priority, prices.cacheMaxAgeMs, prices.maxRequests, prices.maxPages, prices.maxRows], ['enrichment', 0, 154, 150, 1500]);
  assert.deepEqual([catalog.priority, catalog.cacheMaxAgeMs, catalog.maxRequests, catalog.maxPages], ['enrichment', 0, 3, 1]);
  assert.deepEqual([oddsMaxRequests('prices', 150), oddsMaxRequests('bets', 150), oddsMaxRequests('bookmakers', 1)], [154, 3, 3]);
  assert.ok(Object.isFrozen(prices) && Object.isFrozen(catalog));
});

test('partly spent ordinary quota leaves the odds spare intact: on Pro the gate counts ordinary use once', async () => {
  const pro = liveWorkload(7500, 5, 'Pro', 300), allowance = { floor: pro.odds.floor, spare: pro.odds.spare, reserve: pro.odds.reserve };
  assert.deepEqual(allowance, { floor: 6745, spare: 755, reserve: 750 });
  const need = oddsMaxRequests('prices', pro.odds.maxPages), pollsPerHour = 3_600_000 / pro.cadence.dateMs;
  assert.equal(pollsPerHour, 60, 'Pro polls the date feed every minute');
  // One request per date poll; every 3-hour slot sweeps all seven dates at ten pages each.
  let oddsUsed = 0;
  const slots = [];
  for (let hour = 0; hour < 24; hour += 3) {
    const ordinary = hour * pollsPerHour;
    let dates = 0;
    for (let date = 0; date < pro.odds.dates; date++) {
      if (!oddsQuotaAllows({ remaining: 7500 - ordinary - oddsUsed, used: ordinary + oddsUsed, oddsUsed }, allowance, need)) continue;
      oddsUsed += 10; dates++;
    }
    slots.push(dates);
    // The previous gate (remaining >= floor + ceiling) reserved the spent poll requests a second time.
    if (hour >= 12) assert.ok(7500 - ordinary - oddsUsed < allowance.floor + need, `the double-counting gate was closed by ${hour}:00 UTC`);
  }
  assert.deepEqual(slots, Array(8).fill(7), 'the 18:00 and 21:00 UTC slots still reconfirm prices for late kickoffs');
  assert.ok(oddsUsed <= allowance.spare);
  // Odds stop once their own spend leaves less than one ceiling of the spare, whatever ordinary work has used.
  const lastAllowed = allowance.spare - need;
  assert.equal(oddsQuotaAllows({ remaining: 7500 - 1500 - lastAllowed, used: 1500 + lastAllowed, oddsUsed: lastAllowed }, allowance, need), true);
  assert.equal(oddsQuotaAllows({ remaining: 7500 - 1500 - lastAllowed - 1, used: 1500 + lastAllowed + 1, oddsUsed: lastAllowed + 1 }, allowance, need), false);

  // The router reads the gate's counters from the open provider day's durable limiter.
  const clock = { now: Date.parse('2026-10-10T12:00:00.000Z') }, store = memoryQuotaStore(clock);
  const router = createQuotaRouter({ store, clock: { now: () => clock.now }, readStatus: async () => parseAccountStatus(status({
    subscription: { plan: 'Pro', end: '2027-01-01T00:00:00+00:00', active: true }, requests: { current: 720, limit_day: 7500 } }), clock.now) });
  assert.equal(await router.counters(), null, 'no provider day is open before the first account check');
  const opened = await router.refresh(), counters = await router.counters();
  assert.deepEqual([counters.day.accountId, counters.day.periodId, counters.remaining, counters.used], [opened.accountId, opened.periodId, 6780, 720]);
  assert.equal(oddsQuotaAllows({ remaining: counters.remaining, used: counters.used, oddsUsed: 0 }, allowance, need), true);
  clock.now = opened.endsAt;
  assert.equal(await router.counters(), null, 'a closed provider day has no counters');
});

test('every generated policy passes its owning service parser', () => {
  const policy = parseRuntimePolicy(refsEnv), refs = liveReferences(policy), workload = liveWorkload(100, 1, 'Free');
  const selection = parseSelectionPolicy(selectionPolicy(policy, refs, workload));
  assert.deepEqual(selection.competitionIds, [39, 140]); assert.equal(selection.refreshCapacity, workload.refreshCapacity);
  assert.equal(selection.importDays, 2);
  assert.equal('importDays' in parseSelectionPolicy(selectionPolicy(policy, refs, liveWorkload(150_000, 12, 'Mega'))), false,
    'full-horizon plans need no shortened import horizon');
  assert.equal(selection.windowDays, 8, 'new runs include the visitor-local edge day');
  parsePublicationPolicy(publicationPolicy(refs)); parseProviderFallbackPolicy(providerFallbackPolicy(refs));
  parseCutoffPolicy(cutoffPolicy(refs)); parseLifecyclePolicy(lifecyclePolicy(refs));
});

test('daily selection is scheduled at 21:00 UTC (00:00 EAT) with one durable key per run date', () => {
  assert.equal(new Date(latestSelectionOccurrence(Date.parse('2026-10-10T20:59:59Z'))).toISOString(), '2026-10-09T21:00:00.000Z');
  assert.equal(new Date(latestSelectionOccurrence(Date.parse('2026-10-10T21:00:00Z'))).toISOString(), '2026-10-10T21:00:00.000Z');
  const bounds = { maxAttempts: 16, timeoutMs: 2_700_000, leaseMs: 60_000, fallbackReserveMs: 0, backoff: { baseMs: 60_000, maxMs: 3_600_000 }, expiresAfterMs: 2 * DAY };
  const occurrence = Date.parse('2026-10-09T21:00:00Z'), envelope = dailySelectionEnvelope(occurrence, bounds);
  assert.equal(envelope.notBefore, selectionWindow(occurrence).startInclusive);
  assert.deepEqual(dailySelectionEnvelope(occurrence, bounds), envelope);
  assert.throws(() => dailySelectionEnvelope(occurrence + 1, bounds));
  assert.throws(() => dailySelectionEnvelope(occurrence, { ...bounds, expiresAfterMs: 8 * DAY }));
});

test('owner approvals verify exact references per requirement and readiness names every gap', () => {
  const approvals = parseOwnerApprovals({ version: 1, owner: 'Synthetic owner', approvals: [
    { requirement: 'budget-approval', reference: 'synthetic-budget', approvedAt: '2026-10-10', decision: 'Synthetic approval.' }] });
  const verify = ownerEvidenceVerifier(approvals);
  assert.equal(verify('synthetic-budget', 'budget-approval'), true);
  assert.equal(verify('synthetic-budget', 'release-approval'), false);
  assert.equal(verify('other', 'budget-approval'), false);
  const missing = missingOwnerApprovals(parseRuntimePolicy(refsEnv), verify);
  assert.ok(missing.some((item) => item.startsWith('GOAL_HINT_RELEASE_APPROVAL_REF')));
  assert.ok(!missing.some((item) => item.startsWith('GOAL_HINT_BUDGET_APPROVAL_REF')));
  assert.throws(() => parseOwnerApprovals({ version: 1, owner: 'x', approvals: [] }), OwnerApprovalError);
  assert.throws(() => liveReadiness(parseRuntimePolicy({ ...refsEnv, GOAL_HINT_OPERATION_SCOPE: 'shadow',
    GOAL_HINT_SHADOW_MAX_JOBS: '1', GOAL_HINT_SHADOW_BUDGET_USD_CENTS: '1', GOAL_HINT_SHADOW_PROTOCOL_REF: 'synthetic-protocol' })),
  (error) => error instanceof LiveConfigurationError && error.issues.some((issue) => issue.includes('GOAL_HINT_OPERATION_SCOPE')));
});

test('live provider rounding requires its own approval at resolution and publication', () => {
  const policy = parseRuntimePolicy(refsEnv), refs = liveReferences(policy), fallbackPolicy = providerFallbackPolicy(refs);
  const reference = `${refs.freshness}#api-football-nearest-whole-percent`;
  const selection = selectionPolicy(policy, refs, liveWorkload(150000, 12, 'Mega', 900));
  const grant = (requirement) => ownerEvidenceVerifier(parseOwnerApprovals({ version: 1, owner: 'Synthetic owner', approvals: [
    { requirement, reference, approvedAt: '2026-10-10', decision: 'Synthetic confirmation.' },
    { requirement: 'football-public-rights', reference: refs.publicRights, approvedAt: '2026-10-10', decision: 'Synthetic display rights.' },
  ] }));
  let check = grant('freshness-policy');
  const { providerFallback, fallback, publication } = createLiveAuthorities({ policy, verify: (...args) => check(...args), refs, selection,
    statusEvidenceRef: `${refs.freshness}#status`, resultPolicy: () => null });
  const context = { jobId: 'a'.repeat(64), context: { fixtureId: 'example-fixture' } };
  const strictSource = { provider: 'api-football', jobId: context.jobId };
  const correctedSource = { ...strictSource, percentageRounding: { evidenceRef: reference } };
  const verifyProvider = (provenance) => fallback.verifyProvider({ context: context.context, policyVersion: fallbackPolicy.version, provenance }, context);
  const verifyPublication = (source) => publication.verifyCandidate({ candidate: { markets: { 'match-result': { available: true,
    provenance: { kind: 'api-football', policyVersion: fallbackPolicy.version, policyEvidenceRef: fallbackPolicy.evidenceRef, source } } } } });
  assert.equal(providerFallback.verifyPercentageRounding(reference), false);
  assert.equal(verifyProvider(strictSource), true);
  assert.equal(verifyProvider(correctedSource), false);
  assert.equal(verifyPublication(strictSource), true);
  assert.equal(verifyPublication(correctedSource), false);
  check = grant('football-prediction-rounding');
  assert.equal(providerFallback.verifyPercentageRounding(reference), true);
  assert.equal(providerFallback.verifyPercentageRounding(`${reference}-other`), false);
  assert.equal(verifyProvider(correctedSource), true);
  assert.equal(verifyPublication(correctedSource), true);
  check = grant('freshness-policy');
  assert.equal(verifyPublication(correctedSource), false);
});

test('slow per-minute plans wait out the rolling minute and skip cutoffs the queue cannot reach', () => {
  const free = liveWorkload(100, 1, 'Free', 10), mega = liveWorkload(150_000, 12, 'Mega', 900);
  assert.equal(free.pacing, 'slow'); assert.equal(mega.pacing, 'standard');
  assert.equal(liveWorkload(100, 1, 'Free').pacing, 'standard', 'an unknown minute limit keeps the original timings');
  assert.equal(free.refreshLeadMs, free.refreshCapacity * 8 * 60_000, 'one worker drains the whole budget before the last cutoff');
  assert.equal(mega.refreshLeadMs, 2 * 60 * 60_000, 'large plans cap the lead at two hours');
  const policy = parseRuntimePolicy(refsEnv), refs = liveReferences(policy);
  const selection = parseSelectionPolicy(selectionPolicy(policy, refs, free));
  assert.equal(selection.refreshLeadMs, free.refreshLeadMs);
  assert.equal(selection.refresh.timeoutMs, 480_000); assert.equal(selection.refresh.fallbackReserveMs, 200_000);
  assert.equal(parseSelectionPolicy(selectionPolicy(policy, refs, mega)).refresh.timeoutMs, 300_000);

  const now = Date.parse('2026-10-10T08:00:00Z'), jobId = 'a'.repeat(64);
  const member = (pacing, cutoffInMs) => ({ jobId, now, cycle: { cutoffAt: now + cutoffInMs },
    entry: { envelope: { ...refreshEnvelopeFor(pacing), expiresAt: now + 3_600_000 } },
    context: { fixtureId: '0ae713f1-54af-45e1-814c-8902e59ae2f6', fixtureVersion: 1n, provider: 'api-football', externalFixtureId: 1234,
      home: { teamId: '25be93db-17de-4132-ac27-a3ce599f87ad', externalId: 1 }, away: { teamId: '2ed7644e-34d7-42f7-a1db-8a4e15ffcbad', externalId: 2 },
      // The evidence cutoff precedes analysis; the cycle carries the publication cutoff.
      kickoffAt: now + cutoffInMs + 300_000, analysisAt: now, cutoffAt: now, cycleId: 'cfe189b5-82b6-4f14-9479-917ca029ba09',
      runId: '27dec311-9453-4b58-9603-d4443307d8ea' } });
  for (const pacing of ['slow', 'standard']) {
    const candidate = member(pacing, 3_600_000), plan = fallbackRefreshPlan(candidate, refs, pacing);
    assert.equal(plan.evidence.requestId, refreshReference(jobId, 'evidence'));
    const parsed = parseRefreshPlan(plan, candidate);
    const authorities = createLiveAuthorities({ policy, verify: () => true, refs, selection,
      statusEvidenceRef: `${refs.freshness}#status`, resultPolicy: () => null, refreshPacing: pacing });
    assert.equal(authorities.refresh.verifyPlan(parsed, candidate), true, `${pacing} refresh plans retain their approved pacing`);
    const previousPolicy = recommendationPolicyForVersion('probability-qualified-odds-v1');
    assert.ok(previousPolicy);
    const previousPlan = { ...parsed, recommendationPolicy: previousPolicy };
    assert.equal(authorities.refresh.verifyPlan(parseRefreshPlan(previousPlan, candidate), candidate), true,
      'a recovered odds-first intent retains its original policy');
    assert.equal(authorities.refresh.verifyPlan({ ...previousPlan, recommendationPolicy: { ...previousPolicy, minimumProbability: .5 } }, candidate), false,
      'replay still requires the exact frozen policy');
    assert.equal(authorities.refresh.verifyPlan({ ...parsed, fallback: { ...parsed.fallback,
      bounds: { ...parsed.fallback.bounds, timeoutMs: parsed.fallback.bounds.timeoutMs + 1 } } }, candidate), false,
    `${pacing} authority rejects timing changes outside its approved plan`);
    const localWorker = createLiveAuthorities({ policy: parseRuntimePolicy({ ...refsEnv, GOAL_HINT_API_PREDICTION_FALLBACK_ENABLED: 'false' }),
      verify: () => true, refs, selection, statusEvidenceRef: `${refs.freshness}#status`, resultPolicy: () => null,
      refreshPacing: pacing, localFirstForecasts: true });
    const localBase = { ...plan, evidence: { ...plan.evidence, policy: liveAiEvidencePolicy(refs) } };
    const disabled = parseRefreshPlan(liveLocalFirstPlan(localBase, false), candidate);
    const previouslyAllowed = parseRefreshPlan(liveLocalFirstPlan(localBase, true), candidate);
    assert.equal(disabled.fallback.bounds, null);
    assert.equal(disabled.footballRequestLimit, 1);
    assert.equal(previouslyAllowed.footballRequestLimit, 2);
    assert.equal(localWorker.refresh.verifyPlan(disabled, candidate), true);
    assert.equal(localWorker.refresh.verifyPlan(previouslyAllowed, candidate), true, 'an existing intent retains its sealed allowance');
    assert.equal(localWorker.refresh.verifyPlan(parseRefreshPlan(previousPlan, candidate), candidate), true,
      'a legacy intent is still verified with its own policy');
    assert.equal(authorities.refresh.verifyPlan(disabled, candidate), false, 'the legacy worker cannot approve a new cascade');
    if (pacing === 'slow') {
      assert.equal(plan.observation.bounds.timeoutMs, 75_000, 'a status read can wait for the next rolling-minute slot');
      assert.ok(plan.fallback.bounds.retry.maxAttempts * plan.fallback.bounds.retry.maxDelayMs >= 60_000);
      assert.equal(plan.fallback.bounds.maxRequests, 1, 'waiting never adds a second dispatch');
    }
  }
  assert.throws(() => fallbackRefreshPlan(member('slow', 120_000), refs, 'slow'), (error) => error.reason === 'ineligible' && error.detail === 'insufficient-time');
  assert.throws(() => fallbackRefreshPlan({ ...member('slow', 3_600_000), entry: { envelope: { ...refreshEnvelopeFor('standard'), expiresAt: now + 3_600_000 } } }, refs, 'slow'),
    (error) => error.reason === 'ineligible', 'a job created with the old short reserve is skipped instead of failing validation');
});
