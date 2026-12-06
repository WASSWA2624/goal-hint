import { fullAccess } from './helpers/full-access.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReportingDate, utcInstantFromEpochMilliseconds } from '../src/domain/calendar.ts';
import { defaultMarkets, maximumCompetitionScope } from '../src/domain/feed-query.ts';
import { matchFeedErrorSchema, matchFeedResponseSchema, storedMatchFeedResponseSchema } from '../src/domain/match-feed.ts';
import { MatchFeedError } from '../src/server/matches/feed-error.ts';
import { parseMatchFeedQuery, createMatchFeedService } from '../src/server/matches/feed-service.ts';
import { createMatchFeedHandler } from '../src/server/matches/feed-http.ts';

import { resolveMatchFeedCohort } from '../src/server/matches/feed-read.ts';
import { overnightRefreshInterval } from '../src/domain/best-slip-publication-hour.ts';
import { feedPageApiHref } from '../src/domain/feed-pagination.ts';

test('rolling Matches Today carries the closing kickoff window until 03:00 Kampala time', () => {
  const day = parseReportingDate('2026-12-07');
  const at = time => utcInstantFromEpochMilliseconds(Date.parse(`2026-12-07T${time}+03:00`));
  const parse = query => parseMatchFeedQuery(new URLSearchParams(query), day);
  const rolling = parse('when=today&matchWindow=1');
  for (const time of ['00:00:00.000', '02:59:59.999']) {
    const { nominal, range } = resolveMatchFeedCohort(rolling, day, at(time));
    assert.equal(range.window.startInclusive, Date.parse('2026-12-06T03:00:00+03:00'));
    assert.equal(range.window.endExclusive, nominal.window.endExclusive);
    assert.equal(+range.overnight.cutoff, at('03:00:00.000'));
    assert.equal(+range.overnight.observedAt, at(time));
  }
  assert.equal(resolveMatchFeedCohort(rolling, day, at('03:00:00.000')).range.overnight, undefined);
  assert.equal(resolveMatchFeedCohort(parse('date=2026-12-07&matchWindow=1'), day, at('02:00:00.000')).range.overnight, undefined);
  assert.equal(resolveMatchFeedCohort(parse('when=today'), day, at('02:00:00.000')).range.overnight, undefined);
  assert.equal(new URL(feedPageApiHref(rolling, day, 2), 'http://localhost').searchParams.get('when'), 'today');
  assert.equal(overnightRefreshInterval(at('02:59:00.000'), 60_000), 60_000);
  assert.equal(overnightRefreshInterval(at('02:59:59.999'), 60_000), 1);
  assert.equal(overnightRefreshInterval(at('03:00:00.000'), 60_000), 60_000);
  assert.equal(overnightRefreshInterval(at('23:59:59.999'), 60_000), 1);
});

const today = parseReportingDate('2026-10-09');
const request = (query = '') => new Request(`http://localhost/api/matches${query ? `?${query}` : ''}`);
function emptyPage() {
  return { records: [], page: 1, nextPage: null, previousPage: null, pageSize: 30, total: 0, totalPages: 0,
    links: { next: null, previous: null }, asOf: Date.parse('2026-10-09T08:00:00Z'), today,
    range: { from: today, to: today, startInclusive: Date.parse('2026-10-08T21:00:00Z'), endExclusive: Date.parse('2026-10-09T21:00:00Z') },
    state: 'no-fixtures', message: 'No fixtures.', coverage: { partial: false, knownFixtures: 0, matchingWithMarket: 0,
      dates: [{ date: today, status: 'complete', observedAt: Date.parse('2026-10-09T08:00:00Z'), authoritative: true }] }, run: null };
}

for (const query of ['date=2026-02-30', 'date=0999-12-31', 'date=1000-01-01', 'from=2026-10-09&to=2027-10-10',
  'from=2026-10-09', 'from=2026-10-10&to=2026-10-09', 'date=2026-10-09&when=today',
  'date=2026-10-09&date=2026-10-10', 'status=FT', 'status=untrusted', 'market=corners',
  'sort=probability&dir=up', 'market=match-result&sort=probability&sortMarket=total-goals', 'sort=score', 'prob=90-10', 'country=x%3Cscript%3E',
  'page=0', 'page=10001', 'page=01', 'pageSize=101', 'pageSize=0', 'pageSize=1.5',
  'league=x%27+OR+1=1', 'q=%00', `q=${'x'.repeat(121)}`, `q=${'%F0%9F%98%80'.repeat(240)}`, 'token=anonymous',
  'leagues=1', 'leagues=', 'leagues=0&leagues=0', 'leagues=0&token=anonymous',
  // Odds (052): unknown while provider odds are not public, whatever the value.
  'odds=1.50-3.00', 'odds=', 'odds=1.01-1000.00', 'prob=50-100&odds=1.50-3.00', 'leagues=0&odds=2.00-5.00']) {
  test(`public query rejects ${query.slice(0, 70)}`, async () => {
    let reads = 0;
    const response = await createMatchFeedHandler(async () => { reads++; return emptyPage(); }, undefined, fullAccess)(request(query));
    assert.equal(response.status, 400); assert.equal(reads, 0);
    const body = matchFeedErrorSchema.parse(await response.json());
    assert.equal(body.error.code, 'invalid-query'); assert.equal(body.error.recoverable, false);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  });
}
test('public parsing preserves shared URL defaults, historical dates and SSR route context', () => {
  const defaults = parseMatchFeedQuery(new URLSearchParams(), today);
  assert.equal(defaults.pageSize, 50); assert.equal(defaults.page, 1); assert.deepEqual(defaults.markets, defaultMarkets);
  assert.deepEqual(defaults.sort, { by: 'kickoff', direction: 'desc' }); assert.deepEqual(defaults.probability, { min: 0, max: 100 });
  assert.equal(parseMatchFeedQuery(new URLSearchParams('from=2026-10-09&to=2026-11-08'), today).dates.kind, 'range');
  assert.equal(parseMatchFeedQuery(new URLSearchParams('date=1000-01-02'), today).dates.date, '1000-01-02');
  assert.equal(parseMatchFeedQuery({ to: '2026-10-15', pageSize: '100' }, today, { routeDate: today }).dates.kind, 'range');
  assert.throws(() => parseMatchFeedQuery({ page: ['1', '2'] }, today), MatchFeedError);
  // Odds bounds (052) parse only where the effective provider-odds flag is on (isolated tests); public parsing rejects them.
  assert.equal(defaults.odds, null);
  assert.deepEqual(parseMatchFeedQuery(new URLSearchParams('odds=1.50-3.00'), today, { providerOdds: true }).odds, { min: 150, max: 300 });
  assert.throws(() => parseMatchFeedQuery(new URLSearchParams('odds=1.50-3.00'), today), (error) => error instanceof MatchFeedError && error.code === 'invalid-query');
  assert.throws(() => parseMatchFeedQuery(new URLSearchParams('odds=3.00-1.50'), today, { providerOdds: true }), MatchFeedError);
});
test('anonymous GET uses no account, authentication cookie, token or cache', async () => {
  const response = await createMatchFeedHandler(async () => emptyPage(), undefined, fullAccess)(request('date=2026-10-09'));
  assert.equal(response.status, 200); assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(matchFeedResponseSchema.parse(await response.json()).state, 'no-fixtures');
});
test('leagues=0 omits filter options and never reaches the feed query parser', async () => {
  const league = { id: 'league-a', name: 'Example', country: null, logoUrl: null, fixtures: 1 }, seen = [];
  const handler = createMatchFeedHandler(async (parameters) => { seen.push(parameters.toString()); return { ...emptyPage(), leagues: [league] }; }, undefined, fullAccess);
  const lean = await handler(request('date=2026-10-09&leagues=0'));
  assert.equal(lean.status, 200); assert.deepEqual(matchFeedResponseSchema.parse(await lean.json()).leagues, []);
  const full = await handler(request('date=2026-10-09'));
  assert.deepEqual(matchFeedResponseSchema.parse(await full.json()).leagues, [league]);
  assert.deepEqual(seen, ['date=2026-10-09', 'date=2026-10-09']);
});
test('leagues=0 is not charged to the 2 KiB query limit', async () => {
  const handler = createMatchFeedHandler(async () => emptyPage(), undefined, fullAccess);
  const base = `date=2026-10-09&league=${Array.from({ length: 19 }, (_, index) => `league-${index}`.padEnd(100, 'x')).join('%2C')}&q=`;
  // "?" plus this query is exactly 2,048 bytes, as sent and as re-serialized.
  const largest = base + 'a'.repeat(2047 - base.length);
  assert.equal((await handler(request(largest))).status, 200);
  assert.equal((await handler(request(`${largest}&leagues=0`))).status, 200);
  assert.equal((await handler(request(`${largest}a&leagues=0`))).status, 400);
});
test('through requests one window and applies current viewer access to every page', async () => {
  const events = [], league = { id: 'league-a', name: 'Example', country: null, logoUrl: null, fixtures: 1 };
  const access = async () => {
    events.push('access');
    return events.length === 1 ? fullAccess() : { tier: 'free', signedIn: false, mode: 'free' };
  };
  const handler = createMatchFeedHandler(async () => { assert.fail('ordinary page reader ran'); }, undefined, access,
    async (query, through) => {
      events.push('window');
      assert.equal(query.toString(), 'date=2026-10-09&pageSize=30');
      assert.equal(through, 2);
      return [{ ...emptyPage(), leagues: [league] }];
    });
  const response = await handler(request('date=2026-10-09&pageSize=30&leagues=0&through=2'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { pages } = await response.json();
  assert.deepEqual(events, ['access', 'window', 'access']);
  assert.deepEqual(pages[0].access, { tier: 'free', signedIn: false });
  assert.deepEqual(pages[0].leagues, []);
});
test('invalid through options never reach a stored reader', async () => {
  const read = async () => assert.fail('invalid options reached storage');
  const handler = createMatchFeedHandler(read, undefined, fullAccess, read);
  for (const query of ['through=', 'through=0', 'through=01', 'through=2.5', 'through=10001', 'through=2&through=3']) {
    const response = await handler(request(query));
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).error.code, 'invalid-query');
  }
});
test('a checked continuation strips the prefix option, applies access, and returns its proof with a single page', async () => {
  const hash = 'a'.repeat(64), accesses = [];
  const handler = createMatchFeedHandler(async (parameters, context) => {
    assert.equal(parameters.toString(), 'date=2026-10-09&page=3');
    assert.deepEqual(context.continuation, { firstPage: 1, hash });
    if (accesses.length > 2) throw new MatchFeedError('changed');
    return emptyPage();
  }, undefined, async () => { accesses.push(true); return fullAccess(); });
  const search = `date=2026-10-09&page=3&leagues=0&prefix=1%3A${hash}`;
  const success = await handler(request(search));
  assert.equal(success.status, 200);
  assert.equal(success.headers.get('cache-control'), 'private, no-store');
  const body = await success.json();
  assert.equal(body.prefix, hash);
  assert.deepEqual(matchFeedResponseSchema.parse(body.page).leagues, []);
  assert.equal(accesses.length, 2);
  const conflict = await handler(request(search));
  assert.equal(conflict.status, 409);
  assert.equal(matchFeedErrorSchema.parse(await conflict.json()).error.code, 'changed');
  for (const query of ['prefix=', `prefix=01:${hash}`, `prefix=10001:${hash}`, `prefix=1:${hash}&through=2`,
    `prefix=1:${hash}&prefix=1:${hash}`, 'prefix=1:bad', 'rebase=1', `prefix=1:${hash}&rebase=0`,
    `prefix=1:${hash}&rebase=1&rebase=1`]) {
    assert.equal((await handler(request(query))).status, 400);
  }
});
test('opt-in checked continuations gate every page and can return the full rebase in one response', async () => {
  const hash = 'a'.repeat(64), checks = [];
  const unused = async () => assert.fail('Opt-in continuation must use its own single stored read');
  const handler = createMatchFeedHandler(unused, undefined, async () => {
    checks.push('viewer');
    return checks.length === 1 ? fullAccess() : { tier: 'free', signedIn: false, mode: 'free' };
  }, unused, async (parameters, prefix) => {
    checks.push('continuation');
    assert.equal(parameters.toString(), 'date=2026-10-09&page=2');
    assert.deepEqual(prefix, { firstPage: 1, hash });
    return { pages: [emptyPage()] };
  });
  const response = await handler(request(`date=2026-10-09&page=2&leagues=0&prefix=1%3A${hash}&rebase=1`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.deepEqual(checks, ['viewer', 'continuation', 'viewer']);
  assert.equal(body.prefix, hash);
  assert.equal(body.pages[0].access.tier, 'free');
  assert.deepEqual(body.pages[0].leagues, []);
});
test('an oversized window fails before returning partial pages', async () => {
  const handler = createMatchFeedHandler(async () => emptyPage(), undefined, fullAccess,
    async () => [{ ...emptyPage(), message: 'x'.repeat(1_048_576) }]);
  const response = await handler(request('date=2026-10-09&pageSize=30&through=2'));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'unavailable');
});
test('a multi-page window may exceed one MiB in aggregate when each response page fits its individual budget', async () => {
  const fixture = { ...emptyPage(), message: 'x'.repeat(550_000) };
  const handler = createMatchFeedHandler(async () => emptyPage(), undefined, fullAccess, async () => [fixture, fixture]);
  const response = await handler(request('date=2026-10-09&pageSize=30&through=2'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).pages.length, 2);
});
for (const [error, status, code, retry] of [[new Error('mysql://private:password@internal/prompt-log'), 503, 'unavailable', '5'],
  [new MatchFeedError('rate-limited', 17), 429, 'rate-limited', '17']]) {
  test(`HTTP ${status} is structured, recoverable and excludes private diagnostics`, async () => {
    const response = await createMatchFeedHandler(async () => { throw error; }, undefined, fullAccess)(request());
    assert.equal(response.status, status); assert.equal(response.headers.get('retry-after'), retry);
    const serialized = await response.text(), body = matchFeedErrorSchema.parse(JSON.parse(serialized));
    assert.equal(body.error.code, code); assert.equal(body.error.recoverable, true);
    assert.doesNotMatch(serialized, /password|internal|prompt-log|mysql:/u);
  });
}
test('missing competition configuration and database failure never masquerade as empty data', async () => {
  assert.throws(() => createMatchFeedService({ database: {}, competitionIds: [] }), MatchFeedError);
  const service = createMatchFeedService({ database: { transaction: async () => { throw new Error('private'); } }, competitionIds: [39] });
  await assert.rejects(service.query({ date: '2026-10-09' }), (error) => error.code === 'unavailable');
});
test('public response schema rejects unknown internals and incoherent counts', () => {
  assert.equal(storedMatchFeedResponseSchema.safeParse({ ...emptyPage(), workerLogs: [] }).success, false);
  assert.equal(storedMatchFeedResponseSchema.safeParse({ ...emptyPage(), total: 1 }).success, false);
  assert.equal(storedMatchFeedResponseSchema.safeParse({ ...emptyPage(), nextPage: 3 }).success, false);
  const league = { id: 'league-a', name: 'Example', country: null };
  // Older cached pages without logos or counts still parse, with explicit defaults.
  assert.deepEqual(storedMatchFeedResponseSchema.parse({ ...emptyPage(), leagues: [league] }).leagues, [{ ...league, logoUrl: null, fixtures: 0 }]);
  const logo = { ...league, logoUrl: 'https://media.example.test/league.png', fixtures: 12 };
  assert.deepEqual(storedMatchFeedResponseSchema.parse({ ...emptyPage(), leagues: [logo] }).leagues, [logo]);
  for (const leagues of [[league, league], [{ ...league, providerCredentials: 'private' }], [{ ...league, id: '../x' }],
    [{ ...league, logoUrl: 'http://media.example.test/a.png' }], [{ ...league, fixtures: -1 }],
    Array.from({ length: maximumCompetitionScope + 1 }, (_, index) => ({ ...league, id: `league-${index}` }))]) {
    assert.equal(storedMatchFeedResponseSchema.safeParse({ ...emptyPage(), leagues }).success, false);
  }
});
