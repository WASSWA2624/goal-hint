import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { parseUtcInstant } from "../src/domain/calendar.ts";
import { createApiFootballAdapter } from "../src/server/football/api-football-adapter.ts";
import { API_FOOTBALL_ORIGIN } from "../src/server/football/api-football-contract.ts";
import { createQuotaGateway } from "../src/server/football/quota-gateway.ts";
import { oddsFixtureBounds } from "../src/server/live/live-plan.ts";

// Every response/account/permission in this file is a labeled synthetic fixture.
// The fetch dependency is replaced; no credential or live provider call is used.
const NOW = parseUtcInstant("2026-10-08T12:00:00.000Z");
const KEY = "synthetic-private-provider-key";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const bounds = (overrides = {}) => ({
  priority: "daily-inputs", deadlineAt: NOW + 60_000, timeoutMs: 1000,
  maxRequests: 10, maxPages: 5, maxRows: 100, maxResponseBytes: 100_000,
  retry: { maxAttempts: 1, baseDelayMs: 10, maxDelayMs: 100 }, cacheMaxAgeMs: 0,
  ...overrides,
});

function fixture(id = 1, providerStatus = "FT") {
  return {
    fixture: { id, date: "2026-10-08T18:00:00+03:00", timezone: "Africa/Kampala",
      timestamp: Date.parse("2026-10-08T15:00:00.000Z") / 1000,
      status: { short: providerStatus, elapsed: 90 } },
    league: { id: 39, name: "Synthetic league", country: "Synthetic country", season: 2026, round: "Round 1" },
    teams: { home: { id: 10, name: "Synthetic home", logo: "https://media.api-sports.io/football/teams/10.png" },
      away: { id: 20, name: "Synthetic away", logo: "https://media.api-sports.io/football/teams/20.png" } },
    goals: { home: 2, away: 1 }, score: { fulltime: { home: 2, away: 1 }, extratime: null, penalty: null },
  };
}
function player(id) {
  return { player: { id, name: `Synthetic player ${id}` }, statistics: [{
    team: { id: 10, name: "Synthetic home" },
    league: { id: 39, name: "Synthetic league", season: 2026 },
    games: { appearences: 5, minutes: 400 }, goals: { total: 2, assists: 1 },
  }] };
}
function envelope(url, rows = [], paging = { current: 1, total: 1 }, errors = []) {
  return { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams),
    errors, results: rows.length, paging, response: rows };
}
function jsonResponse(url, rows = [], options = {}) {
  return new Response(JSON.stringify(envelope(url, rows, options.paging, options.errors)), {
    status: options.status ?? 200, headers: { "content-type": "application/json", ...options.headers },
  });
}
function setup({ respond = (url) => jsonResponse(url), decision, completionDecision, authorize, options = {} } = {}) {
  let now = NOW;
  let cacheAllowed = true;
  const events = [], network = [], reservations = [], completions = [], sleeps = [];
  const limiter = {
    async reserve(request) {
      events.push("reserve"); reservations.push(request);
      return (typeof decision === "function" ? decision(reservations.length) : decision) ?? { status: "reserved", permit: {
        requestId: request.requestId, periodId: hash("synthetic-period"), ownerToken: hash(request.requestId),
        dispatchedAt: now, launchBefore: now + 1000,
      } };
    },
    async claimLaunch() { events.push("claim"); return { status: "claimed", timeoutMs: 1000 }; },
    async complete(permit, feedback) {
      events.push("complete"); completions.push({ permit, feedback });
      return completionDecision ?? { status: "recorded" };
    },
  };
  const checkAuthorization = authorize ?? (() => {});
  const gateway = createQuotaGateway({ limiter, authorize: checkAuthorization });
  const adapter = createApiFootballAdapter({
    accountId: hash("synthetic-account"), credential: { read: () => KEY }, gateway,
    authorize: checkAuthorization, clock: { now: () => now }, random: () => 0.5,
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    verifyCacheUse: () => cacheAllowed,
    fetcher: async (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      events.push("fetch"); network.push({ url, init }); return respond(url, init, network.length);
    },
    ...options,
  });
  return { adapter, network, reservations, completions, sleeps, events,
    setNow(value) { now = value; }, setCacheAllowed(value) { cacheAllowed = value; } };
}

test("fixture transport requires a counted launch, keeps credentials private and forces Kampala dates", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]) });
  const result = await state.adapter.evidence.fixturesByDate("2026-10-08", bounds());
  assert.equal(result.status, "complete");
  assert.equal(result.data[0].id, 1);
  assert.equal(result.data[0].kickoff, Date.parse("2026-10-08T15:00:00Z"));
  assert.equal(result.data[0].source.retrievedAt, NOW);
  assert.equal(result.data[0].source.providerUpdatedAt, null);
  assert.ok(result.completeness.missingCoverage.includes("provider-update-time"));
  assert.deepEqual(state.events, ["reserve", "claim", "fetch", "complete"]);
  const { url, init } = state.network[0];
  assert.equal(url.origin, API_FOOTBALL_ORIGIN);
  assert.equal(url.pathname, "/fixtures");
  assert.equal(url.searchParams.get("date"), "2026-10-08");
  assert.equal(url.searchParams.get("timezone"), "Africa/Kampala");
  assert.equal(url.searchParams.has("page"), false);
  assert.equal(url.toString().includes(KEY), false);
  assert.equal(new Headers(init.headers).get("x-apisports-key"), KEY);
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.ok(init.signal instanceof AbortSignal);
  assert.match(state.reservations[0].requestId, /^[a-f0-9]{64}$/u);
  assert.match(state.reservations[0].workKey, /^[a-f0-9]{64}$/u);
  assert.equal(JSON.stringify(result).includes(KEY), false);
});

test("durable fixture ingestion saves exact validated bytes before normalizing and coalesces distinct projections", async () => {
  let exact, captured, normalized = 0;
  const enriched = { ...fixture(), events: [], lineups: [], statistics: [], players: [], future: { empty: null } };
  const state = setup({
    respond(url) {
      exact = ` \n${JSON.stringify(envelope(url, [enriched]), null, 2)}\n`;
      return new Response(exact, { headers: { "content-type": "application/json" } });
    },
    options: {
      responseArchive: { async save(page) { assert.equal(normalized, 0); captured = page; } },
      verifyRegulationScore: () => { normalized++; assert.ok(captured); return true; },
    },
  });
  const [schedule, details] = await Promise.all([
    state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds()),
    state.adapter.evidence.matchDetails([1], bounds()),
  ]);
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.equal(captured.requestKey, state.reservations[0].workKey);
  assert.equal(new TextDecoder().decode(captured.body), exact);
  assert.equal(captured.rowCount, 1);
  assert.deepEqual(captured.provenance.requestParameters, { id: "1", timezone: "Africa/Kampala" });
  assert.equal(captured.provenance.retrievedAt, NOW);
  assert.equal(schedule.data[0].facts, undefined);
  assert.deepEqual(details.data[0].facts.players, []);
  assert.equal(normalized, 2);
});

test("historical fixture responses containing out-of-window rows are not copied to the raw archive", async () => {
  let archived = 0;
  const state = setup({ respond: url => jsonResponse(url, [fixture(31)]), options: {
    responseArchive: { async save() { archived++; } },
  } });
  const oldNow = NOW + 800 * 86_400_000;
  state.setNow(oldNow);
  const result = await state.adapter.evidence.fixturesByDate("2026-10-08",
    bounds({ priority: "historical-backfill", deadlineAt: oldNow + 60_000 }));
  assert.equal(result.status, "complete");
  assert.deepEqual(result.data.map(({ id }) => id), [31], "the catalog boundary performs the authoritative row filter");
  assert.equal(archived, 0);
});

test("an opt-in fresh private replay keeps original provenance and consumes zero dispatches", async () => {
  const saved = new Map(), replayRequests = [];
  const responseArchive = {
    async save(page) { saved.set(page.requestKey, { body: page.body, retrievedAt: page.provenance.retrievedAt }); },
    async replay(query) { replayRequests.push(query); return saved.get(query.requestKey) ?? null; },
  };
  const first = setup({ respond: url => jsonResponse(url, [fixture()]), options: { responseArchive } });
  await first.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(replayRequests.length, 0);
  const second = setup({ options: { responseArchive } });
  second.setNow(NOW + 1000);
  const replayed = await second.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ replayMaxAgeMs: 5000 }));
  assert.equal(replayed.status, "complete");
  assert.equal(replayed.requestsDispatched, 0);
  assert.equal(replayed.data[0].source.retrievedAt, NOW);
  assert.equal(replayed.provenance[0].fromCache, true);
  assert.equal(replayRequests[0].notBefore, NOW - 4000);
  assert.deepEqual(replayRequests[0].requestParameters, { id: "1", timezone: "Africa/Kampala" });
  assert.equal(second.reservations.length, 0);
  second.setNow(NOW + 5001);
  await second.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ replayMaxAgeMs: 5000 }));
  assert.equal(second.network.length, 1, "stale capture never substitutes for a fresh check");
});

test("capture withholds credentials, invalid provider pages and data that failed durable storage", async () => {
  let writes = 0;
  const options = { responseArchive: { async save() { writes++; throw new Error("private test storage failure"); } } };
  const leaked = setup({ options, respond: url => jsonResponse(url, [{ ...fixture(), extra: { nested: [KEY] } }]) });
  const leak = await leaked.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(leak.error.reason, "schema-error");
  assert.equal(JSON.stringify(leak).includes(KEY), false);
  const malformed = setup({ options, respond: url => jsonResponse(url, [fixture()], { paging: { current: 2, total: 2 } }) });
  assert.equal((await malformed.adapter.evidence.fixtures({ fixtureId: 1 }, bounds())).error.reason, "pagination-incomplete");
  assert.equal(writes, 0);
  const failed = setup({ options, respond: url => jsonResponse(url, [fixture()]) });
  const result = await failed.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 } }));
  assert.equal(result.error.reason, "archive-unavailable");
  assert.deepEqual(result.data, []);
  assert.equal(failed.network.length, 1, "a storage failure does not spend another provider request");
  assert.equal(writes, 1);
});

test("a valid empty provider page is archived with its reported paging and keeps coverage unestablished", async () => {
  let receipt;
  const state = setup({ respond: url => jsonResponse(url, [], { paging: { current: 1, total: 0 } }),
    options: { responseArchive: { async save(page) { receipt = page; } } } });
  const result = await state.adapter.evidence.fixturesByDate("2026-10-08", bounds());
  assert.equal(receipt.rowCount, 0);
  assert.equal(receipt.provenance.totalPages, 0);
  assert.equal(result.status, "complete", "the request itself succeeded");
  assert.ok(result.completeness.missingCoverage.includes("fixtures-coverage-not-established"));
});

test("head-to-head preserves the exact paired-team and historical scope", async () => {
  const otherTeam = { ...fixture(2), teams: { ...fixture().teams, away: { id: 30 } } };
  const state = setup({ respond: url => jsonResponse(url, [fixture(), otherTeam]) });
  const result = await state.adapter.evidence.headToHead({ teamIds: [20, 10], competitionId: 39, season: 2026, from: "2026-10-01", to: "2026-10-10" }, bounds());
  assert.equal(state.network[0].url.pathname, "/fixtures/headtohead");
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), {
    from: "2026-10-01", h2h: "10-20", league: "39", season: "2026", timezone: "Africa/Kampala", to: "2026-10-10",
  });
  assert.deepEqual(result.data.map(row => row.id), [1]);
  assert.equal(result.error.reason, "schema-error");
});

test("the dedicated fixture-player fallback retains full raw player fields and rejects foreign teams", async () => {
  const group = id => ({ team: { id }, players: [{ player: { id: 10 + id }, statistics: [{ futureMetric: null }] }] });
  const selector = { fixtureId: 42, homeTeamId: 10, awayTeamId: 20 };
  const state = setup({ respond: url => jsonResponse(url, [group(10), group(20)]) });
  const result = await state.adapter.evidence.fixturePlayers(selector, bounds());
  assert.equal(state.network[0].url.pathname, "/fixtures/players");
  assert.equal(state.network[0].url.searchParams.toString(), "fixture=42");
  assert.deepEqual(result.data.map(row => row.raw), [group(10), group(20)]);
  const wrong = setup({ respond: url => jsonResponse(url, [group(10), group(30)]) });
  const invalid = await wrong.adapter.evidence.fixturePlayers(selector, bounds());
  assert.equal(invalid.error.reason, "schema-error");
  assert.deepEqual(invalid.completeness.missingIds, [20]);
});

test("injuries divide 21 fixtures into a documented batch and tail, retaining one player's reports across matches", async () => {
  const state = setup({ respond(url) {
    const ids = (url.searchParams.get("ids") ?? url.searchParams.get("fixture")).split("-").map(Number);
    return jsonResponse(url, ids.map(id => ({ fixture: { id }, team: { id: 10 }, player: { id: 1, type: "Questionable" } })));
  } });
  const result = await state.adapter.evidence.injuriesByFixtures(Array.from({ length: 21 }, (_, index) => 21 - index), bounds());
  assert.equal(result.status, "complete");
  assert.equal(state.network.length, 2);
  assert.equal(state.network[0].url.searchParams.get("ids").split("-").length, 20);
  assert.equal(state.network[1].url.searchParams.get("fixture"), "21");
  assert.deepEqual(result.data.map(row => row.fixtureId), Array.from({ length: 21 }, (_, index) => index + 1));
  const invalid = await state.adapter.evidence.injuriesByFixtures([1, "2-3", -1], bounds());
  assert.equal(invalid.error.reason, "invalid-request");
  assert.equal(state.network.length, 2, "unsanitized ID selectors never reach the provider");
});

test("a dated team-statistics request is one exact scope and keeps the whole aggregate", async () => {
  const aggregate = { league: { id: 39, season: 2026 }, team: { id: 10 }, fixtures: {}, goals: {}, forwardField: null };
  const state = setup({ respond(url) {
    return Response.json({ ...envelope(url), results: Object.keys(aggregate).length, response: aggregate });
  } });
  const selector = { endpoint: "teamStatistics", competitionId: 39, season: 2026, teamId: 10, asOfDate: "2026-10-07" };
  const result = await state.adapter.reference.page(selector, bounds());
  assert.equal(result.status, "complete");
  assert.equal(state.network[0].url.pathname, "/teams/statistics");
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { date: "2026-10-07", league: "39", season: "2026", team: "10" });
  assert.deepEqual(result.data[0].raw, aggregate);
  const invalid = await state.adapter.reference.page({ ...selector, asOfDate: "2026-02-30" }, bounds());
  assert.equal(invalid.error.reason, "invalid-request");
  assert.equal(state.network.length, 1);
});

test("a known player profile is read with its documented identity selector", async () => {
  const raw = { player: { id: 23, name: "Synthetic player", forwardField: null } };
  const state = setup({ respond: url => jsonResponse(url, [raw]) });
  const result = await state.adapter.reference.playerProfile(23, bounds());
  assert.equal(result.status, "complete");
  assert.equal(state.network[0].url.pathname, "/players/profiles");
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { page: "1", player: "23" });
  assert.deepEqual(result.data[0].raw, raw);
});

test("temporary provider failures use 5s, 30s, and 120s plus positive jitter before the one-hour retry", async () => {
  const state = setup({ respond: url => jsonResponse(url, [], { status: 503 }) });
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ deadlineAt: NOW + 200_000,
    retry: { maxAttempts: 6, baseDelayMs: 5000, maxDelayMs: 132_000 } }));
  assert.equal(state.network.length, 4);
  assert.deepEqual(state.sleeps, [5250, 31500, 126000]);
  assert.equal(result.error.retryAfterMs, 3_600_000);
});

test("HTTP selector and access failures are permanent and preserve no private diagnostics", async () => {
  for (const [status, reason] of [[400, "invalid-request"], [403, "operation-not-authorized"]]) {
    const state = setup({ respond: url => jsonResponse(url, [], { status, errors: { message: KEY } }) });
    const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ retry: { maxAttempts: 4, baseDelayMs: 5000, maxDelayMs: 132_000 } }));
    assert.deepEqual(result.error, { reason, retryable: false, httpStatus: status });
    assert.equal(state.network.length, 1);
    assert.equal(JSON.stringify(result).includes(KEY), false);
  }
});

test("one schedule catalog ID batch uses the approved, canonical fixtures selector", async () => {
  const options = { batchEvidence: { maximumIds: 20, evidenceRef: "synthetic-provider-documentation" },
    verifyBatchEvidence: () => true };
  const state = setup({ options, respond: (url) => jsonResponse(url, [fixture(2, "PST")]) });
  const response = await state.adapter.evidence.fixtures({ fixtureIds: [4, 2] }, bounds({ maxRequests: 1 }));
  assert.equal(state.network.length, 1);
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { ids: "2-4", timezone: "Africa/Kampala" });
  assert.deepEqual(response.data.map(({ id }) => id), [2]);
  assert.deepEqual(response.completeness.missingIds, [4]);

  const unverified = setup();
  await unverified.adapter.evidence.fixtures({ fixtureIds: [4, 2] }, bounds());
  assert.equal(unverified.network.length, 0);
});

test("a counted historical round list requires the league, season and date selectors", async () => {
  const scope = { competitionId: 39, season: 2025 };
  const row = { round: "Play-offs - 1", dates: ["2026-02-06", "2026-02-08"] };
  const state = setup({ respond: (url) => jsonResponse(url, [row]) });
  const result = await state.adapter.evidence.fixtureRounds(scope, bounds({ maxRequests: 1, maxPages: 1 }));
  assert.equal(result.status, "complete");
  assert.deepEqual(result.data, [row]);
  assert.equal(result.requestsDispatched, 1);
  assert.equal(state.network[0].url.pathname, "/fixtures/rounds");
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { league: "39", season: "2025", dates: "true", timezone: "Africa/Kampala" });
  const invalid = await state.adapter.evidence.fixtureRounds({ ...scope, season: 0 }, bounds());
  assert.equal(invalid.error.reason, "invalid-request");
  assert.equal(state.network.length, 1);

  const badRows = setup({ respond: (url) => jsonResponse(url, [{ ...row, dates: ["2026-02-30"] }]) });
  const rejected = await badRows.adapter.evidence.fixtureRounds(scope, bounds());
  assert.equal(rejected.error.reason, "schema-error");
  assert.deepEqual(rejected.data, []);
});

test("all evidence and fallback outbound operations use the same protected origin and gateway", async () => {
  const state = setup({ respond: (url) => jsonResponse(url,
    url.pathname === "/fixtures" && url.searchParams.has("id") ? [fixture(1)] : []) });
  const calls = [
    () => state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds()),
    () => state.adapter.evidence.liveFixtures(bounds()),
    () => state.adapter.evidence.teams({ teamId: 10 }, bounds()),
    () => state.adapter.evidence.competitions({ competitionId: 39, season: 2026 }, bounds()),
    () => state.adapter.evidence.statistics(1, bounds()),
    () => state.adapter.evidence.availability(1, "lineups", bounds()),
    () => state.adapter.evidence.availability(1, "injuries", bounds()),
    () => state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026 }, bounds()),
    () => state.adapter.fallback.predictions(1, bounds({ cacheScope: "synthetic-fallback-job" })),
    () => state.adapter.odds.prices({ fixtureId: 1, bookmakerId: 8 }, bounds({ priority: "enrichment" })),
    () => state.adapter.odds.bets(bounds({ priority: "enrichment" })),
    () => state.adapter.odds.bookmakers(bounds({ priority: "enrichment" })),
  ];
  for (const operation of calls) assert.equal((await operation()).status, "complete");
  assert.deepEqual(state.network.map(({ url }) => url.pathname), [
    "/fixtures", "/fixtures", "/teams", "/leagues", "/fixtures/statistics", "/fixtures/lineups",
    "/injuries", "/players", "/predictions", "/odds", "/odds/bets", "/odds/bookmakers",
  ]);
  assert.equal(state.network[1].url.searchParams.get("live"), "all");
  assert.equal(state.reservations.length, calls.length);
  assert.equal(state.completions.length, calls.length);
  assert.equal(new Set(state.reservations.map(({ requestId }) => requestId)).size, calls.length);
  for (const { url } of state.network) assert.equal(url.origin, API_FOOTBALL_ORIGIN);
  assert.equal(Object.hasOwn(state.adapter.evidence, "predictions"), false);
  assert.equal(Object.hasOwn(state.adapter.evidence, "odds"), false);
});

test("invalid queries, incomplete date/season pairs and missing explicit budgets fail before reservation", async () => {
  const state = setup();
  const operations = [
    () => state.adapter.evidence.fixtures({}, bounds()),
    () => state.adapter.evidence.fixtures({ fixtureId: -1 }, bounds()),
    () => state.adapter.evidence.fixtures({ competitionId: 39 }, bounds()),
    () => state.adapter.evidence.fixtures({ from: "2026-10-08" }, bounds()),
    () => state.adapter.evidence.fixtures({ from: "2026-10-09", to: "2026-10-08" }, bounds()),
    () => state.adapter.evidence.fixtures({ fixtureId: 1, page: 2 }, bounds()),
    () => state.adapter.evidence.fixturesByDate("2026-02-30", bounds()),
    () => state.adapter.evidence.statistics(1, bounds({ maxRequests: 0 })),
    () => state.adapter.evidence.statistics(1, bounds({ timeoutMs: 0 })),
    () => state.adapter.evidence.statistics(1, bounds({ maxResponseBytes: Infinity })),
    () => state.adapter.evidence.statistics(1, bounds({ retry: { maxAttempts: 0, baseDelayMs: 10, maxDelayMs: 100 } })),
    () => state.adapter.fallback.predictions(1, bounds()),
  ];
  for (const operation of operations) {
    const result = await operation();
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, "invalid-request");
  }
  assert.equal(state.network.length, 0);
  assert.equal(state.reservations.length, 0);
});

test("missing, malformed or unreadable credentials remain private and cannot reserve", async () => {
  for (const read of [() => "", () => "synthetic\nsecret", () => { throw new Error(KEY); }]) {
    const state = setup({ options: { credential: { read } } });
    const result = await state.adapter.evidence.liveFixtures(bounds());
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, "invalid-credential");
    assert.equal(state.reservations.length, 0);
    assert.equal(state.network.length, 0);
    assert.equal(JSON.stringify(result).includes(KEY), false);
  }
});

test("credential rotation changes only the private header and retains the account work identity", async () => {
  let key = KEY;
  const state = setup({ options: { credential: { read: () => key } } });
  await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  key = "synthetic-rotated-private-key";
  await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(new Headers(state.network[0].init.headers).get("x-apisports-key"), KEY);
  assert.equal(new Headers(state.network[1].init.headers).get("x-apisports-key"), key);
  assert.equal(state.reservations[0].workKey, state.reservations[1].workKey);
  assert.notEqual(state.reservations[0].requestId, state.reservations[1].requestId);
});

test("authorization, unavailable quota state and joined shared work never reach fetch", async () => {
  const unauthorized = setup({ authorize: () => { throw new Error(KEY); } });
  const denied = await unauthorized.adapter.evidence.liveFixtures(bounds());
  assert.equal(denied.error.reason, "operation-not-authorized");
  assert.equal(unauthorized.network.length, 0);
  assert.equal(JSON.stringify(denied).includes(KEY), false);
  for (const decision of [
    { status: "denied", reason: "storage-unavailable" },
    { status: "denied", reason: "essential-reserve", retryAt: NOW + 1000 },
    { status: "joined", requestId: hash("synthetic-original-attempt"), leaseUntil: NOW + 1000 },
  ]) {
    const state = setup({ decision });
    const result = await state.adapter.evidence.liveFixtures(bounds());
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, decision.status === "joined" ? "shared-work-pending" : "quota-denied");
    if (decision.status === "denied") assert.equal(result.error.quotaReason, decision.reason);
    assert.equal(state.network.length, 0);
    assert.equal(state.completions.length, 0);
  }
});

test("failed durable completion withholds the fetched value and prevents it from entering the cache", async () => {
  let observedPages = 0;
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]),
    options: { observeFixturePage: () => { observedPages++; } },
    completionDecision: { status: "denied", reason: "storage-unavailable" } });
  const input = bounds({ cacheMaxAgeMs: 10_000 });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, "quota-denied");
    assert.equal(observedPages, 0);
    assert.equal(result.error.quotaReason, "storage-unavailable");
    assert.equal(result.data.length, 0);
  }
  assert.equal(state.network.length, 2);
  assert.equal(state.reservations.length, 2);
  assert.equal(state.completions.length, 2);
});

test("the private history capture retains provider rows rejected by the canonical fixture projection", async () => {
  const rows = [fixture(1), fixture(0)];
  for (const retainPartiallyNormalizedFixturePages of [undefined, true]) {
    const observed = [];
    const state = setup({ respond: (url) => jsonResponse(url, rows), options: {
      retainPartiallyNormalizedFixturePages,
      async observeFixturePage(page) { observed.push(...page); },
    } });
    const result = await state.adapter.evidence.fixtures({ competitionId: 39, season: 2026 }, bounds());
    assert.equal(result.status, "partial");
    assert.equal(result.error.reason, "schema-error");
    assert.deepEqual(result.data.map(({ id }) => id), [1]);
    assert.deepEqual(observed, retainPartiallyNormalizedFixturePages ? rows : []);
  }
});

test("daily/minute headers and Retry-After seconds are observed on counted rate-limit failures", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [], {
    status: 429, headers: {
      "x-ratelimit-requests-limit": "150000", "x-ratelimit-requests-remaining": "149999",
      "x-ratelimit-limit": "900", "x-ratelimit-remaining": "899", "retry-after": "2",
    },
  }) });
  const result = await state.adapter.evidence.liveFixtures(bounds());
  assert.equal(result.error.reason, "rate-limited");
  assert.equal(result.error.retryAfterMs, 2000);
  assert.deepEqual(state.completions[0].feedback, {
    kind: "rate-limited", dailyLimit: 150000, dailyRemaining: 149999,
    minuteLimit: 900, minuteRemaining: 899, retryAfterMs: 2000,
  });
  assert.equal(state.network.length, 1);
});

test("Retry-After HTTP dates use the observed retrieval clock and malformed quotas stay unknown", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [], { status: 429, headers: {
    "retry-after": new Date(NOW + 3000).toUTCString(), "x-ratelimit-requests-limit": "Infinity",
    "x-ratelimit-requests-remaining": "-1", "x-ratelimit-limit": "1.5", "x-ratelimit-remaining": "unknown",
  } }) });
  const result = await state.adapter.evidence.liveFixtures(bounds());
  assert.equal(result.error.retryAfterMs, 3000);
  const feedback = state.completions[0].feedback;
  assert.equal(feedback.retryAfterMs, 3000);
  for (const field of ["dailyLimit", "dailyRemaining", "minuteLimit", "minuteRemaining"]) {
    assert.equal(feedback[field], undefined);
  }
});

test("body-level authentication, subscription, quota and generic errors expose no provider diagnostics", async () => {
  for (const [errors, reason, kind] of [
    [{ token: "Error/Missing application key. synthetic-private-provider-key" }, "authentication-error", "credential-failure"],
    [{ subscription: "Your subscription has expired. synthetic-private-provider-key" }, "subscription-expired", "subscription-expired"],
    [{ requests: "You have reached the request limit for the minute." }, "rate-limited", "rate-limited"],
    [{ coverage: "Synthetic endpoint is unavailable on this plan." }, "coverage-error", "provider-error"],
    [{ fixture: "Synthetic diagnostic synthetic-private-provider-key" }, "response-body-error", "provider-error"],
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, [], { errors }) });
    const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({
      retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 },
    }));
    assert.equal(result.error.reason, reason);
    assert.equal(state.completions[0].feedback.kind, kind);
    assert.equal(JSON.stringify(result).includes(KEY), false);
    if (reason !== "rate-limited") assert.equal(state.network.length, 1);
  }
});

test("bounded retries acquire fresh attempts, retain canonical work identity and honor provider delay", async () => {
  const state = setup({ respond: (url, _init, count) => count === 1
    ? jsonResponse(url, [], { status: 429, headers: { "retry-after": "1" } })
    : jsonResponse(url, [fixture()]) });
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({
    retry: { maxAttempts: 2, baseDelayMs: 50, maxDelayMs: 100 },
  }));
  assert.equal(result.status, "complete");
  assert.equal(result.requestsDispatched, 2);
  assert.deepEqual(state.sleeps, [1000]);
  assert.equal(state.reservations.length, 2);
  assert.notEqual(state.reservations[0].requestId, state.reservations[1].requestId);
  assert.equal(state.reservations[0].workKey, state.reservations[1].workKey);
  assert.deepEqual(state.reservations.map(({ endpoint, retry }) => ({ endpoint, retry })), [
    { endpoint: "/fixtures", retry: false }, { endpoint: "/fixtures", retry: true },
  ]);
  assert.deepEqual(state.completions.map(({ feedback }) => feedback.kind), ["rate-limited", "success"]);
});

test("failed HTTP provenance keeps observed times, while a successful retry cache preserves only its successful page", async () => {
  const denied = setup({ respond: (url) => jsonResponse(url, [], { status: 401,
    headers: { "x-ratelimit-requests-remaining": "400" } }) });
  const failure = await denied.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(failure.status, "failed");
  assert.deepEqual(failure.data, []);
  assert.equal(failure.provenance.length, 1);
  assert.equal(failure.provenance[0].retrievedAt, NOW);
  assert.equal(failure.provenance[0].providerUpdatedAt, null);
  assert.equal(failure.provenance[0].currentPage, null);
  assert.equal(failure.provenance[0].totalPages, null);
  assert.equal(failure.provenance[0].quota.kind, "credential-failure");
  assert.equal(failure.provenance[0].quota.dailyRemaining, 400);
  assert.deepEqual(failure.provenance[0].requestParameters, { timezone: "Africa/Kampala", id: "1" });

  const state = setup({ respond: (url, _init, count) => count === 1
    ? jsonResponse(url, [], { status: 429, headers: { "retry-after": "1", "x-ratelimit-requests-remaining": "400" } })
    : jsonResponse(url, [fixture()], { headers: { "x-ratelimit-requests-remaining": "399" } }) });
  const input = bounds({ maxPages: 1, cacheMaxAgeMs: 10_000,
    retry: { maxAttempts: 2, baseDelayMs: 50, maxDelayMs: 100 },
  });
  const complete = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(complete.status, "complete");
  assert.equal(complete.requestsDispatched, 2);
  assert.deepEqual(complete.provenance.map(({ retrievedAt }) => retrievedAt), [NOW, NOW + 1000]);
  assert.deepEqual(complete.provenance.map(({ currentPage }) => currentPage), [null, 1]);
  assert.deepEqual(complete.provenance.map(({ quota }) => quota.kind), ["rate-limited", "success"]);
  assert.ok(complete.provenance.every(({ providerUpdatedAt, fromCache }) => providerUpdatedAt === null && !fromCache));
  assert.equal(complete.data[0].source.retrievedAt, NOW + 1000);

  state.setNow(NOW + 2000);
  const cached = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(cached.status, "complete");
  assert.equal(cached.requestsDispatched, 0);
  assert.equal(cached.provenance.length, 1);
  assert.equal(cached.provenance[0].fromCache, true);
  assert.equal(cached.provenance[0].retrievedAt, NOW + 1000);
  assert.equal(cached.provenance[0].quota.kind, "success");
  assert.equal(cached.data[0].source.retrievedAt, NOW + 1000);
  assert.equal(cached.data[0].source.providerUpdatedAt, null);
  assert.equal(state.network.length, 2);
});

test("network failures are counted, redacted and bounded by retry and total request budgets", async () => {
  const state = setup({ respond: () => { throw new Error(`Synthetic transport ${KEY}`); } });
  const result = await state.adapter.evidence.liveFixtures(bounds({ maxRequests: 2,
    retry: { maxAttempts: 5, baseDelayMs: 10, maxDelayMs: 20 },
  }));
  assert.equal(result.status, "failed");
  assert.equal(result.requestsDispatched, 2);
  assert.equal(state.network.length, 2);
  assert.equal(state.reservations.length, 2);
  assert.ok(state.completions.every(({ feedback }) => feedback.kind === "uncertain"));
  assert.equal(JSON.stringify(result).includes(KEY), false);
  assert.ok(state.sleeps.every((ms) => ms > 0 && ms <= 20));
});

test("server failures can retry, while authentication failure is terminal", async () => {
  for (const [status, expectedCalls] of [[500, 2], [401, 1]]) {
    const state = setup({ respond: (url, _init, count) => count === 1
      ? jsonResponse(url, [], { status }) : jsonResponse(url) });
    const result = await state.adapter.evidence.liveFixtures(bounds({
      retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 20 },
    }));
    assert.equal(state.network.length, expectedCalls);
    assert.equal(result.status, status === 500 ? "complete" : "failed");
    if (status === 401) assert.equal(result.error.reason, "authentication-error");
  }
});

test("provider HTTP 499 remains a counted retryable transport failure", async () => {
  const state = setup({ respond: (url, _init, count) => jsonResponse(url, [], { status: count === 1 ? 499 : 200 }) });
  const result = await state.adapter.evidence.liveFixtures(bounds({
    retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 20 },
  }));
  assert.equal(result.status, "complete");
  assert.equal(result.requestsDispatched, 2);
  assert.equal(state.reservations.length, 2);
  assert.notEqual(state.reservations[0].requestId, state.reservations[1].requestId);
  assert.deepEqual(state.completions.map(({ feedback }) => feedback.kind), ["provider-error", "success"]);
});

test("nonempty error arrays are terminal response-body errors rather than malformed successful evidence", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()], { errors: [`Synthetic diagnostic ${KEY}`] }) });
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({
    retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
  }));
  assert.equal(result.status, "failed");
  assert.equal(result.error.reason, "response-body-error");
  assert.deepEqual(result.data, []);
  assert.equal(state.completions[0].feedback.kind, "provider-error");
  assert.equal(state.reservations.length, 1);
  assert.equal(state.network.length, 1);
  assert.equal(JSON.stringify(result).includes(KEY), false);
});

test("provider delay that exceeds the caller deadline prevents another reservation", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [], { status: 429, headers: { "retry-after": "10" } }) });
  const result = await state.adapter.evidence.liveFixtures(bounds({ deadlineAt: NOW + 2000,
    retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
  }));
  assert.equal(result.status, "failed");
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.equal(state.sleeps.length, 0);
});

test("unpaginated fixture endpoints flag unexpected additional pages without inventing page requests", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()], { paging: { current: 1, total: 2 } }) });
  const result = await state.adapter.evidence.fixturesByDate("2026-10-08", bounds());
  assert.equal(result.status, "partial");
  assert.equal(result.error.reason, "pagination-incomplete");
  assert.equal(result.completeness.complete, false);
  assert.equal(state.network.length, 1);
  assert.equal(state.network[0].url.searchParams.has("page"), false);
});

test("player pagination dispatches each documented page through its own reservation", async () => {
  const state = setup({ respond: (url) => {
    const current = Number(url.searchParams.get("page"));
    return jsonResponse(url, current === 1 ? Array.from({ length: 20 }, (_, index) => player(index + 1)) : [player(21)],
      { paging: { current, total: 2 } });
  } });
  const result = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026 }, bounds());
  assert.equal(result.status, "complete");
  assert.equal(result.data.length, 21);
  assert.deepEqual(state.network.map(({ url }) => url.searchParams.get("page")), ["1", "2"]);
  assert.equal(state.reservations.length, 2);
  assert.notEqual(state.reservations[0].workKey, state.reservations[1].workKey);
  assert.deepEqual(result.provenance.map(({ currentPage }) => currentPage), [1, 2]);
});

test("player statistics optionally scopes the existing endpoint to a verified team without accepting another team's row", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [player(1)]) });
  const result = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026, teamId: 10 }, bounds());
  assert.equal(result.status, "complete"); assert.equal(result.data.length, 1);
  assert.equal(state.network[0].url.searchParams.get("team"), "10");
  const wrong = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026, teamId: 20 }, bounds());
  assert.equal(wrong.data.length, 0); assert.equal(wrong.status, "partial");
  const invalid = setup();
  await invalid.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026, teamId: -1 }, bounds());
  assert.equal(invalid.network.length, 0);
});

test("pagination drift and duplicate player identities stop retrieval with explicit incompleteness", async () => {
  for (const problem of ["total-drift", "duplicate-player"]) {
    const state = setup({ respond: (url) => {
      const current = Number(url.searchParams.get("page"));
      const rows = current === 1 ? Array.from({ length: 20 }, (_, index) => player(index + 1))
        : [player(problem === "duplicate-player" ? 20 : 21)];
      return jsonResponse(url, rows, { paging: { current, total: current === 2 && problem === "total-drift" ? 3 : 2 } });
    } });
    const result = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026 }, bounds());
    assert.equal(result.status, "partial");
    assert.equal(result.error.reason, problem === "total-drift" ? "pagination-incomplete" : "schema-error");
    assert.equal(result.completeness.complete, false);
    assert.equal(state.network.length, 2);
    assert.equal(new Set(result.data.map(({ player }) => player.id)).size, result.data.length);
  }
});

test("caller page, request and row caps return partial pagination without more provider calls", async () => {
  for (const cap of [{ maxPages: 1 }, { maxRequests: 1 }, { maxRows: 20 }]) {
    const state = setup({ respond: (url) => jsonResponse(url,
      Array.from({ length: 20 }, (_, index) => player(index + 1)), { paging: { current: 1, total: 3 } }) });
    const result = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026 }, bounds(cap));
    assert.equal(result.status, "partial");
    assert.equal(result.completeness.complete, false);
    assert.equal(state.network.length, 1);
    assert.equal(state.reservations.length, 1);
    assert.ok(result.data.length <= 20);
  }
});

test("a short non-final player page is incomplete under the documented 20-row pagination contract", async () => {
  const state = setup({ respond: (url) => jsonResponse(url,
    Array.from({ length: 19 }, (_, index) => player(index + 1)), { paging: { current: 1, total: 2 } }) });
  const result = await state.adapter.evidence.playerStatistics({ competitionId: 39, season: 2026 }, bounds());
  assert.equal(result.status, "partial");
  assert.equal(result.error.reason, "pagination-incomplete");
  assert.equal(result.completeness.complete, false);
  assert.equal(result.data.length, 19);
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
});

test("malformed envelopes and invalid rows remain counted but cannot become complete evidence", async () => {
  for (const mutate of [
    (body) => ({ ...body, results: 99 }),
    (body) => ({ ...body, get: "predictions" }),
    (body) => ({ ...body, paging: { current: 0, total: 1 } }),
    (body) => ({ ...body, response: "invalid" }),
    (body) => ({ ...body, response: [fixture(), { ...fixture(2), fixture: { id: "bad" } }], results: 2 }),
  ]) {
    const state = setup({ respond: (url) => new Response(JSON.stringify(mutate(envelope(url, [fixture()]))),
      { headers: { "content-type": "application/json" } }) });
    const result = await state.adapter.evidence.fixturesByDate("2026-10-08", bounds());
    assert.notEqual(result.status, "complete");
    assert.equal(result.completeness.complete, false);
    assert.equal(state.network.length, 1);
    assert.equal(state.completions.length, 1);
  }
});

test("missing or mismatched selector echoes cannot establish the requested evidence scope", async () => {
  for (const [parameters, expectedReason] of [
    [{ timezone: "Africa/Kampala" }, "coverage-error"],
    [[], "coverage-error"],
    [{ id: "2", timezone: "Africa/Kampala" }, "schema-error"],
    [{ id: "1", timezone: "UTC" }, "schema-error"],
  ]) {
    const state = setup({ respond: (url) => new Response(JSON.stringify({ ...envelope(url, [fixture()]), parameters }),
      { headers: { "content-type": "application/json" } }) });
    const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ cacheMaxAgeMs: 10_000 }));
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, expectedReason);
    assert.deepEqual(result.data, []);
    assert.equal(state.completions[0].feedback.kind, "provider-error");
    assert.equal(state.reservations.length, 1);
  }
});

test("fixture rows must match the requested Kampala date, range, team, competition, season and round", async () => {
  for (const query of [
    { date: "2026-10-09" },
    { from: "2026-10-09", to: "2026-10-10" },
    { teamId: 99 },
    { competitionId: 38, season: 2026 },
    { competitionId: 39, season: 2025 },
    { competitionId: 39, season: 2026, round: "Round 2" },
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, [fixture()]) });
    const result = await state.adapter.evidence.fixtures(query, bounds());
    assert.equal(result.status, "partial");
    assert.equal(result.error.reason, "schema-error");
    assert.deepEqual(result.data, []);
    assert.equal(result.completeness.invalidRows, 1);
    assert.equal(state.network.length, 1);
  }
});

test("date scope uses the Kampala reporting day across the UTC midnight boundary", async () => {
  const row = fixture();
  row.fixture.date = "2026-10-09T01:00:00+03:00";
  row.fixture.timestamp = Date.parse("2026-10-08T22:00:00Z") / 1000;
  const state = setup({ respond: (url) => jsonResponse(url, [row]) });
  const accepted = await state.adapter.evidence.fixturesByDate("2026-10-09", bounds());
  const rejected = await state.adapter.evidence.fixturesByDate("2026-10-08", bounds());
  assert.equal(accepted.status, "complete");
  assert.equal(accepted.data[0].kickoff, Date.parse("2026-10-08T22:00:00Z"));
  assert.equal(rejected.status, "partial");
  assert.equal(rejected.error.reason, "schema-error");
  assert.deepEqual(rejected.data, []);
  assert.equal(state.reservations.length, 2);
});

test("team, competition, player-statistics and injury rows must match their requested identities", async () => {
  for (const [rows, operation] of [
    [[{ team: { id: 20, name: "Synthetic wrong team" } }], (adapter) => adapter.evidence.teams({ teamId: 10 }, bounds())],
    [[{ league: { id: 38, name: "Synthetic wrong league" }, seasons: [{ year: 2026 }] }],
      (adapter) => adapter.evidence.competitions({ competitionId: 39 }, bounds())],
    [[{ league: { id: 39, name: "Synthetic league" }, seasons: [{ year: 2025 }] }],
      (adapter) => adapter.evidence.competitions({ competitionId: 39, season: 2026 }, bounds())],
    [[player(1)], (adapter) => adapter.evidence.playerStatistics({ competitionId: 38, season: 2026 }, bounds())],
    [[{ team: { id: 10 }, player: { id: 100, name: "Synthetic injured player" }, fixture: { id: 2 } }],
      (adapter) => adapter.evidence.availability(1, "injuries", bounds())],
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, rows) });
    const result = await operation(state.adapter);
    assert.equal(result.status, "partial");
    assert.equal(result.error.reason, "schema-error");
    assert.deepEqual(result.data, []);
    assert.equal(result.completeness.invalidRows, 1);
    assert.equal(state.network.length, 1);
  }
});

test("duplicate team statistics, lineups and injury observations are excluded from complete evidence", async () => {
  const team = { id: 10, name: "Synthetic home" };
  for (const [row, operation] of [
    [{ team, statistics: [{ type: "Shots on Goal", value: 3 }] },
      (adapter) => adapter.evidence.statistics(1, bounds())],
    [{ team, formation: "4-4-2", startXI: [], substitutes: [] },
      (adapter) => adapter.evidence.availability(1, "lineups", bounds())],
    [{ team, player: { id: 100, name: "Synthetic player", type: "Missing Fixture", reason: "Synthetic injury" }, fixture: { id: 1 } },
      (adapter) => adapter.evidence.availability(1, "injuries", bounds())],
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, [row, row]) });
    const result = await operation(state.adapter);
    assert.equal(result.status, "partial");
    assert.equal(result.error.reason, "schema-error");
    assert.equal(result.data.length, 1);
    assert.equal(result.completeness.invalidRows, 1);
    assert.equal(state.network.length, 1);
  }
});

test("different injured players on one team remain distinct observations with unknown fitness", async () => {
  const rows = [100, 101].map((id) => ({ team: { id: 10, name: "Synthetic home" },
    player: { id, name: `Synthetic player ${id}`, type: "Missing Fixture", reason: "Synthetic injury" }, fixture: { id: 1 } }));
  const state = setup({ respond: (url) => jsonResponse(url, rows) });
  const result = await state.adapter.evidence.availability(1, "injuries", bounds());
  assert.equal(result.status, "complete");
  assert.deepEqual(result.data.map(({ reportedInjury }) => reportedInjury.playerId), [100, 101]);
  assert.ok(result.data.every(({ fitnessConclusion }) => fitnessConclusion === "unknown"));
  assert.equal(result.completeness.invalidRows, 0);
});

test("invalid JSON and response bodies beyond the byte bound do not retry or expose raw content", async () => {
  for (const response of [
    () => new Response(`{malformed ${KEY}`, { headers: { "content-type": "application/json" } }),
    () => new Response(`{"secret":"${KEY}${"x".repeat(1000)}"}`, { headers: { "content-type": "application/json" } }),
  ]) {
    const state = setup({ respond: response });
    const result = await state.adapter.evidence.liveFixtures(bounds({ maxResponseBytes: 128,
      retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
    }));
    assert.equal(result.status, "failed");
    assert.equal(state.network.length, 1);
    assert.equal(JSON.stringify(result).includes(KEY), false);
  }
});

test("bounded streaming reads cancel excess bodies even without a Content-Length header", async () => {
  let cancelled = false;
  const state = setup({ respond: () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(" ".repeat(80)));
      controller.enqueue(new TextEncoder().encode(" ".repeat(80)));
    },
    cancel() { cancelled = true; },
  }), { headers: { "content-type": "application/json" } }) });
  const result = await state.adapter.evidence.liveFixtures(bounds({ maxResponseBytes: 128 }));
  assert.equal(result.status, "failed");
  assert.equal(result.error.reason, "response-too-large");
  assert.equal(cancelled, true);
  assert.equal(state.completions.length, 1);
});

test("the gateway timeout aborts and cancels a blocked response stream without another attempt", async () => {
  let cancelled = false;
  const state = setup({ respond: () => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { headers: { "content-type": "application/json" } }) });
  const result = await state.adapter.evidence.liveFixtures(bounds({ timeoutMs: 30 }));
  assert.equal(result.status, "failed");
  assert.equal(state.network.length, 1);
  assert.equal(state.network[0].init.signal.aborted, true);
  assert.equal(cancelled, true);
  assert.equal(state.completions.length, 1);
  assert.equal(state.completions[0].feedback.kind, "uncertain");
});

test("stalled response bodies preserve early quota exhaustion and rate-limit header observations", async () => {
  for (const status of [200, 429]) {
    let cancelled = false;
    const state = setup({ respond: () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      status, headers: { "content-type": "application/json", "x-ratelimit-requests-limit": "150000",
        "x-ratelimit-requests-remaining": "0", "x-ratelimit-limit": "900", "x-ratelimit-remaining": "0",
        ...(status === 429 ? { "retry-after": "2" } : {}),
      },
    }) });
    const result = await state.adapter.evidence.liveFixtures(bounds({ timeoutMs: 40 }));
    assert.equal(result.status, "failed");
    assert.equal(cancelled, true);
    assert.equal(state.network.length, 1);
    assert.equal(state.completions.length, 1);
    assert.deepEqual(state.completions[0].feedback, {
      kind: status === 429 ? "rate-limited" : "uncertain", dailyLimit: 150000, dailyRemaining: 0,
      minuteLimit: 900, minuteRemaining: 0, ...(status === 429 ? { retryAfterMs: 2000 } : {}),
    });
    if (status === 429) {
      assert.equal(result.error.reason, "rate-limited");
      assert.equal(result.error.retryAfterMs, 2000);
    }
  }
});

test("verified unresolved-ID batch limits produce bounded groups and missing-ID metadata", async () => {
  const state = setup({ options: {
    batchEvidence: { maximumIds: 2, evidenceRef: "synthetic-batch-observation" },
    verifyBatchEvidence: (evidence) => evidence.evidenceRef === "synthetic-batch-observation",
  }, respond: (url) => jsonResponse(url, url.searchParams.get("ids") === "1-2" ? [fixture(1)] : [fixture(3)]) });
  const result = await state.adapter.evidence.unresolvedFixtures([3, 2, 1, 1], bounds());
  assert.deepEqual(state.network.map(({ url }) => url.searchParams.get("ids")), ["1-2", "3"]);
  assert.deepEqual(result.data.map(({ id }) => id), [1, 3]);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.completeness.missingIds, [2]);
  assert.equal(state.reservations.length, 2);
});

test("unverified batch support uses individually reserved fixture-ID queries", async () => {
  const state = setup({ options: { batchEvidence: { maximumIds: 20, evidenceRef: "reference-alone" } },
    respond: (url) => jsonResponse(url, [fixture(Number(url.searchParams.get("id")))]) });
  const result = await state.adapter.evidence.unresolvedFixtures([2, 1], bounds());
  assert.equal(result.status, "complete");
  assert.deepEqual(state.network.map(({ url }) => url.searchParams.get("id")), ["1", "2"]);
  assert.ok(state.network.every(({ url }) => !url.searchParams.has("ids")));
  assert.equal(state.reservations.length, 2);
});

test("unexpected requested fixture identities are excluded and reported as missing coverage", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture(2)]) });
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(result.status, "partial");
  assert.equal(result.error.reason, "schema-error");
  assert.deepEqual(result.data, []);
  assert.deepEqual(result.completeness.missingIds, [1]);
  assert.equal(result.completeness.invalidRows, 1);
  assert.equal(state.network.length, 1);
});

test("permitted fresh structured cache preserves original timestamps and avoids a new dispatch", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]) });
  const input = bounds({ cacheMaxAgeMs: 10_000 });
  const first = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  state.setNow(NOW + 1000);
  const cached = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.equal(cached.requestsDispatched, 0);
  assert.equal(cached.provenance[0].fromCache, true);
  assert.equal(cached.provenance[0].retrievedAt, first.provenance[0].retrievedAt);
  assert.equal(cached.data[0].source.retrievedAt, NOW);
  assert.equal(cached.data[0].source.providerUpdatedAt, null);
});

test("stale cache, revoked permissions and absent cache approval require a fresh counted request", async () => {
  for (const mode of ["stale", "future", "revoked", "unapproved"]) {
    const state = setup({ respond: (url) => jsonResponse(url, [fixture()]),
      options: mode === "unapproved" ? { verifyCacheUse: undefined } : {} });
    const input = bounds({ cacheMaxAgeMs: 1000 });
    await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
    if (mode === "stale") state.setNow(NOW + 1001);
    if (mode === "future") state.setNow(NOW - 1);
    if (mode === "revoked") state.setCacheAllowed(false);
    const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
    assert.equal(result.status, "complete");
    assert.equal(state.network.length, 2);
    assert.equal(state.reservations.length, 2);
  }
});

test("a revoked operation cannot return a previously permitted cached response", async () => {
  let authorized = true;
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]), authorize: () => {
    if (!authorized) throw new Error(`Synthetic revoked permission ${KEY}`);
  } });
  const input = bounds({ cacheMaxAgeMs: 10_000 });
  assert.equal((await state.adapter.evidence.fixtures({ fixtureId: 1 }, input)).status, "complete");
  authorized = false;
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(result.status, "failed");
  assert.equal(result.error.reason, "operation-not-authorized");
  assert.equal(result.data.length, 0);
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.equal(JSON.stringify(result).includes(KEY), false);
});

test("cache approval crossing the job deadline withholds evidence and cannot persist the expired result", async () => {
  let state;
  let expireDuringApproval = true;
  state = setup({ respond: (url) => jsonResponse(url, [fixture()]), options: {
    verifyCacheUse: () => {
      if (expireDuringApproval) state.setNow(NOW + 1000);
      return true;
    },
  } });
  const expired = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({
    deadlineAt: NOW + 1000, cacheMaxAgeMs: 10_000,
  }));
  assert.equal(expired.status, "failed");
  assert.equal(expired.error.reason, "deadline-exceeded");
  assert.deepEqual(expired.data, []);
  assert.equal(state.network.length, 1);

  expireDuringApproval = false;
  const fresh = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ cacheMaxAgeMs: 10_000 }));
  assert.equal(fresh.status, "complete");
  assert.equal(fresh.provenance[0].fromCache, false);
  assert.equal(state.network.length, 2);
  assert.equal(state.reservations.length, 2);
});

test("the explicit structured-cache capacity evicts old entries before they can grow without bound", async () => {
  const state = setup({ options: { cacheCapacity: 2 },
    respond: (url) => jsonResponse(url, [fixture(Number(url.searchParams.get("id")))]) });
  const input = bounds({ cacheMaxAgeMs: 10_000 });
  for (const fixtureId of [1, 2, 3, 1]) {
    assert.equal((await state.adapter.evidence.fixtures({ fixtureId }, input)).status, "complete");
  }
  assert.equal(state.network.length, 4);
  assert.equal(state.reservations.length, 4);
});

test("failed or incomplete responses cannot enter the structured cache", async () => {
  for (const incomplete of [false, true]) {
    const state = setup({ respond: (url, _init, count) => count === 1
      ? jsonResponse(url, [fixture()], incomplete ? { paging: { current: 1, total: 2 } }
        : { errors: { fixture: "Synthetic unsupported coverage" } })
      : jsonResponse(url, [fixture()]) });
    const input = bounds({ cacheMaxAgeMs: 10_000 });
    assert.notEqual((await state.adapter.evidence.fixtures({ fixtureId: 1 }, input)).status, "complete");
    assert.equal((await state.adapter.evidence.fixtures({ fixtureId: 1 }, input)).status, "complete");
    assert.equal(state.network.length, 2);
    assert.equal(state.reservations.length, 2);
  }
});

test("missing requested-ID coverage cannot be cached as a complete provider response", async () => {
  const state = setup({ respond: (url, _init, count) => jsonResponse(url, count === 1 ? [] : [fixture(1)]) });
  const input = bounds({ cacheMaxAgeMs: 10_000 });
  const missing = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(missing.status, "partial");
  assert.equal(missing.error.reason, "coverage-error");
  assert.deepEqual(missing.completeness.missingIds, [1]);
  const complete = await state.adapter.evidence.fixtures({ fixtureId: 1 }, input);
  assert.equal(complete.status, "complete");
  assert.equal(complete.data[0].id, 1);
  assert.equal(state.network.length, 2);
  assert.equal(state.reservations.length, 2);
});

test("local in-flight duplicates join one protected dispatch and retain original retrieval time", async () => {
  let release, began;
  const fetching = new Promise((resolve) => { began = resolve; });
  const state = setup({ respond: (url) => { began(); return new Promise((resolve) => {
    release = () => resolve(jsonResponse(url, [fixture()]));
  }); } });
  const first = state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  await fetching;
  const second = state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  release();
  const results = await Promise.all([first, second]);
  assert.ok(results.every((result) => result.status === "complete"));
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.ok(results.every((result) => result.data[0].source.retrievedAt === NOW));
});

test("an in-flight follower respects its own deadline without launching another request", async () => {
  let release, began;
  const fetching = new Promise((resolve) => { began = resolve; });
  const state = setup({ respond: (url) => { began(); return new Promise((resolve) => {
    release = () => resolve(jsonResponse(url, [fixture()]));
  }); } });
  const first = state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  await fetching;
  const follower = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds({ deadlineAt: NOW + 20 }));
  assert.equal(follower.status, "failed");
  assert.equal(follower.error.reason, "deadline-exceeded");
  assert.equal(follower.requestsDispatched, 0);
  release();
  assert.equal((await first).status, "complete");
  assert.equal(state.network.length, 1);
  assert.equal(state.reservations.length, 1);
});

test("a fixture disappearing from the shared live response never manufactures a full-time result", async () => {
  const state = setup({ respond: (url, _init, count) => jsonResponse(url, count === 1 ? [fixture(1, "LIVE")] : []) });
  const live = await state.adapter.evidence.liveFixtures(bounds());
  const disappeared = await state.adapter.evidence.liveFixtures(bounds());
  assert.equal(live.data[0].status, "live");
  assert.equal(live.data[0].regulationScore, null);
  assert.equal(disappeared.status, "complete");
  assert.deepEqual(disappeared.data, []);
  assert.equal(state.network.length, 2);
});

test("fallback cache is scoped to one job and remains separate from evidence consumers", async () => {
  const prediction = { teams: fixture().teams, predictions: { winner: { id: 10, name: "Synthetic home" },
    win_or_draw: true, under_over: null, goals: { home: "1.5", away: "0.5" }, advice: "Synthetic provider advice",
    percent: { home: "60%", draw: "25%", away: "15%" } } };
  const state = setup({ respond: (url) => jsonResponse(url, [prediction]) });
  const input = bounds({ cacheMaxAgeMs: 10_000, cacheScope: "synthetic-job-A" });
  const first = await state.adapter.fallback.predictions(1, input);
  const cached = await state.adapter.fallback.predictions(1, input);
  const otherJob = await state.adapter.fallback.predictions(1, bounds({ ...input, cacheScope: "synthetic-job-B" }));
  assert.equal(first.data[0].purpose, "fallback-only");
  assert.equal(cached.provenance[0].fromCache, true);
  assert.equal(otherJob.provenance[0].fromCache, false);
  assert.equal(state.network.length, 2);
});

test("approved third-party logos remain URL metadata and are never fetched by the adapter", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]), options: { verifyLogo: () => true } });
  const result = await state.adapter.evidence.fixtures({ fixtureId: 1 }, bounds());
  assert.equal(result.data[0].homeTeam.logo.url, "https://media.api-sports.io/football/teams/10.png");
  assert.equal(result.data[0].homeTeam.logo.rights, "approved");
  assert.equal(state.network.length, 1);
  assert.equal(state.network[0].url.pathname, "/fixtures");
});

test("async operation authorization fails closed without credential reads, reservations or unhandled rejection", async () => {
  for (const authorize of [async () => {}, async () => { throw new Error("Synthetic private async approval"); }]) {
    let credentialReads = 0;
    const state = setup({ authorize, options: { credential: { read() { credentialReads++; return KEY; } } } });
    const result = await state.adapter.evidence.liveFixtures(bounds());
    assert.equal(result.error.reason, "operation-not-authorized");
    assert.equal(state.network.length, 0);
    assert.equal(state.reservations.length, 0);
    assert.equal(credentialReads, 0);
  }
});

test("async structured-cache permission rejects reuse and drains rejected approval promises", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [fixture()]), options: {
    verifyCacheUse: async () => { throw new Error("Synthetic private async reuse approval"); },
  } });
  const request = bounds({ cacheMaxAgeMs: 10_000 });
  assert.equal((await state.adapter.evidence.fixtures({ fixtureId: 1 }, request)).status, "complete");
  assert.equal((await state.adapter.evidence.fixtures({ fixtureId: 1 }, request)).status, "complete");
  assert.equal(state.network.length, 2);
});

test("fallback workflow is checked again inside the protected HTTP callback after claiming quota", async () => {
  let allowed = true, dispatched = 0;
  const state = setup({ respond: (url) => jsonResponse(url, []), options: { gateway: {
    async execute(_request, transport) {
      allowed = false;
      try { await transport(new AbortController().signal, {}, () => {}); }
      catch { return { status: "failed", reason: "uncertain" }; }
      throw new Error("The revoked callback must not reach HTTP.");
    },
  } } });
  const workflow = { signal: new AbortController().signal, deadlineAt: NOW + 1000,
    check() { if (!allowed) throw new Error("Synthetic revoked canonical context"); }, beforeDispatch() { dispatched++; } };
  const result = await state.adapter.fallback.predictions(1, bounds({ cacheScope: "synthetic-private-job" }), workflow);
  assert.equal(result.status, "failed");
  assert.equal(state.network.length, 0);
  assert.equal(dispatched, 0);
});

test("fallback workflow rechecks a cached page after cache permission callbacks", async () => {
  let allowed = true, checks = 0;
  const prediction = { teams: fixture().teams, predictions: { percent: { home: "60%", draw: "25%", away: "15%" } } };
  const state = setup({ respond: (url) => jsonResponse(url, [prediction]), options: { verifyCacheUse() {
    if (++checks === 2) allowed = false;
    return true;
  } } });
  const request = bounds({ cacheMaxAgeMs: 10_000, cacheScope: "synthetic-private-job" });
  assert.equal((await state.adapter.fallback.predictions(1, request)).status, "complete");
  const workflow = { signal: new AbortController().signal, deadlineAt: NOW + 1000,
    check() { if (!allowed) throw new Error("Synthetic revoked source reuse"); } };
  const result = await state.adapter.fallback.predictions(1, request, workflow);
  assert.equal(result.error.reason, "operation-not-authorized");
  assert.equal(state.network.length, 1);
});

function queuedRetryAdapter(denials) {
  const reservations = [];
  let now = NOW;
  const limiter = {
    async reserve(request) { reservations.push(request); return denials[reservations.length - 1] ?? { status: "denied", reason: "daily-limit" }; },
    async claimLaunch() { assert.fail("a denied request never launches"); },
    async complete() { assert.fail("a denied request never completes"); },
    async abandon() { return { status: "abandoned" }; },
  };
  const adapter = createApiFootballAdapter({ accountId: hash("synthetic-account"), credential: { read: () => KEY },
    gateway: createQuotaGateway({ limiter, authorize() {} }), authorize() {}, clock: { now: () => now }, random: () => 0.5,
    sleep: async (ms) => { now += ms; }, fetcher: async () => assert.fail("no dispatch without a reservation") });
  return { adapter, reservations };
}

test("a queued attempt re-reserves with its original timeout after the workflow deadline shortens it", async () => {
  const { adapter, reservations } = queuedRetryAdapter([{ status: "denied", reason: "pacing", retryAt: NOW + 6000 }]);
  const workflow = { signal: new AbortController().signal, deadlineAt: NOW + 74_977, check() {} };
  const result = await adapter.evidence.fixtures({ fixtureId: 101 },
    bounds({ deadlineAt: NOW + 120_000, timeoutMs: 75_000, retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 } }), workflow);
  assert.equal(result.error.quotaReason, "daily-limit");
  assert.equal(reservations.length, 2);
  assert.equal(reservations[1].requestId, reservations[0].requestId);
  assert.equal(reservations[1].timeoutMs, reservations[0].timeoutMs, "the limiter rejects a changed timeout for the same queued attempt");
});

test("rolling second and minute windows that name their reopening are retried like pacing", async () => {
  for (const reason of ["second-limit", "minute-limit"]) {
    const { adapter, reservations } = queuedRetryAdapter([{ status: "denied", reason, retryAt: NOW + 1000 }]);
    const result = await adapter.evidence.fixtures({ fixtureId: 101 },
      bounds({ retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 } }));
    assert.equal(result.error.quotaReason, "daily-limit", reason);
    assert.equal(reservations.length, 2, `${reason} is transient`);
  }
  const { adapter, reservations } = queuedRetryAdapter([{ status: "denied", reason: "minute-limit" }]);
  await adapter.evidence.fixtures({ fixtureId: 101 }, bounds({ retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100 } }));
  assert.equal(reservations.length, 1, "a minute limit without a reopening time is not retried");
});

test("fixture odds wait for shared admission and spend at most one provider dispatch", async () => {
  const waits = [{ status: "denied", reason: "priority-wait" }, { status: "denied", reason: "pacing", retryAt: NOW + 300 }];
  const scope = { fixtureId: 7, allBookmakers: true };
  const limits = oddsFixtureBounds(NOW + 8_000, 8_000);
  const ready = setup({ decision: (attempt) => waits[attempt - 1], respond: (url) => jsonResponse(url, [], { paging: { current: 1, total: 0 } }) });
  const imported = await ready.adapter.odds.prices(scope, limits);
  assert.equal(imported.status, "complete");
  assert.equal(ready.reservations.length, 3);
  assert.equal(new Set(ready.reservations.map(({ requestId }) => requestId)).size, 1);
  assert.equal(ready.network.length, 1);

  const limited = setup({ respond: (url) => jsonResponse(url, [], { status: 429 }) });
  const rejected = await limited.adapter.odds.prices(scope, limits);
  assert.equal(rejected.error.reason, "rate-limited");
  assert.equal(limited.network.length, 1, "a provider reply already spends the fixture's only dispatch");

  const exhausted = setup({ decision: { status: "denied", reason: "daily-limit" } });
  const denied = await exhausted.adapter.odds.prices(scope, limits);
  assert.equal(denied.error.quotaReason, "daily-limit");
  assert.equal(exhausted.reservations.length, 1);
  assert.equal(exhausted.network.length, 0);
});

test("a caller that stops waiting releases its queued request, bounded by its workflow deadline", async () => {
  const reservations = [], abandoned = [];
  const limiter = {
    async reserve(request) { reservations.push(request); return { status: "denied", reason: "minute-limit", retryAt: NOW + 60_000 }; },
    async claimLaunch() { assert.fail("a denied request never launches"); },
    async complete() { assert.fail("a denied request never completes"); },
    async abandon(requestId) { abandoned.push(requestId); return { status: "abandoned" }; },
  };
  const adapter = createApiFootballAdapter({ accountId: hash("synthetic-account"), credential: { read: () => KEY },
    gateway: createQuotaGateway({ limiter, authorize() {} }), authorize() {}, clock: { now: () => NOW }, random: () => 0.5,
    sleep: async () => {}, fetcher: async () => assert.fail("no dispatch without a reservation") });
  const workflow = { signal: new AbortController().signal, deadlineAt: NOW + 500, check() {} };
  const result = await adapter.evidence.fixtures({ fixtureId: 101 }, bounds({ deadlineAt: NOW + 60_000 }), workflow);
  assert.equal(result.error.reason, "quota-denied");
  assert.equal(reservations[0].deadlineAt, NOW + 500, "the queue reservation never outlives the caller");
  assert.deepEqual(abandoned, [reservations[0].requestId]);
});

// Prompt 052: synthetic /odds, /odds/bets and /odds/bookmakers envelopes. Labelled fixtures, never recorded payloads.
function oddsRow(fixtureId = 1, { bookmakerId = 8, date = "2026-10-08T18:00:00+03:00", update = "2026-10-08T09:00:00+00:00" } = {}) {
  return {
    league: { id: 39, name: "Synthetic league", season: 2026 },
    fixture: { id: fixtureId, timezone: "Africa/Kampala", date, timestamp: Date.parse(date) / 1000 },
    update,
    bookmakers: [{ id: bookmakerId, name: "Synthetic bookmaker", bets: [
      { id: 1, name: "Match Winner", values: [{ value: "Home", odd: "1.85" }, { value: "Draw", odd: "3.40" }, { value: "Away", odd: "4.00" }] },
    ] }],
  };
}
const oddsPage = (start, length) => Array.from({ length }, (_, index) => oddsRow(start + index));

test("odds operations use their own namespace, one documented bookmaker, Kampala dates and counted pages", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, url.pathname === "/odds" ? [oddsRow(url.searchParams.has("fixture") ? 7 : 1)]
    : [{ id: 1, name: url.pathname === "/odds/bets" ? "Match Winner" : "Synthetic bookmaker" }]) });
  const calls = [
    () => state.adapter.odds.prices({ date: "2026-10-08", bookmakerId: 8 }, bounds({ priority: "enrichment" })),
    () => state.adapter.odds.prices({ fixtureId: 7, bookmakerId: 8 }, bounds({ priority: "enrichment" })),
    () => state.adapter.odds.bets(bounds({ priority: "enrichment" })),
    () => state.adapter.odds.bookmakers(bounds({ priority: "enrichment" })),
  ];
  const results = [];
  for (const operation of calls) results.push(await operation());
  assert.deepEqual(results.map((result) => result.status), ["complete", "complete", "complete", "complete"]);
  assert.deepEqual(state.network.map(({ url }) => url.pathname), ["/odds", "/odds", "/odds/bets", "/odds/bookmakers"]);
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { bookmaker: "8", date: "2026-10-08", page: "1", timezone: "Africa/Kampala" });
  assert.deepEqual(Object.fromEntries(state.network[1].url.searchParams), { bookmaker: "8", fixture: "7", page: "1", timezone: "Africa/Kampala" });
  assert.equal(state.network[2].url.search, "");
  assert.equal(state.reservations.length, calls.length);
  assert.ok(state.reservations.every((reservation) => reservation.priority === "enrichment"));
  // Odds rows carry their own update time; catalog rows do not.
  assert.equal(results[0].completeness.missingCoverage.includes("provider-update-time"), false);
  assert.equal(results[0].data[0].source.providerUpdatedAt, Date.parse("2026-10-08T09:00:00Z"));
  assert.ok(results[2].completeness.missingCoverage.includes("provider-update-time"));
  assert.equal(results[0].provenance[0].providerUpdatedAt, null);
  assert.equal(Object.hasOwn(state.adapter.evidence, "odds"), false);
  assert.equal(Object.hasOwn(state.adapter.fallback, "odds"), false);
});

test("invalid odds queries and missing bookmakers fail before any reservation", async () => {
  const state = setup();
  for (const query of [{}, { date: "2026-10-08" }, { date: "2026-10-08", bookmakerId: 0 }, { date: "08/10/2026", bookmakerId: 8 },
    { fixtureId: -1, bookmakerId: 8 }, { fixtureId: 7, date: "2026-10-08", bookmakerId: 8 }, { date: "2026-10-08", bookmakerId: 8, bet: 1 }, null]) {
    const result = await state.adapter.odds.prices(query, bounds());
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, "invalid-request");
  }
  assert.equal(state.reservations.length, 0);
  assert.equal(state.network.length, 0);
});

test("an explicit all-bookmaker date sweep retains both bookmakers on the same counted page", async () => {
  const fixture = oddsRow();
  fixture.bookmakers.push(oddsRow(1, { bookmakerId: 6 }).bookmakers[0]);
  const state = setup({ respond: (url) => jsonResponse(url, [fixture]) });
  const result = await state.adapter.odds.prices({ date: "2026-10-08", allBookmakers: true }, bounds({ priority: "enrichment" }));
  assert.equal(result.status, "complete");
  assert.deepEqual(result.data[0].bookmakers.map(({ id }) => id), [6, 8]);
  assert.equal(result.requestsDispatched, 1);
  assert.deepEqual(Object.fromEntries(state.network[0].url.searchParams), { date: "2026-10-08", page: "1", timezone: "Africa/Kampala" });
});

test("all-bookmaker odds also support exact fixture and league-season scopes without a bet or bookmaker filter", async () => {
  const row = oddsRow(7);
  const state = setup({ respond: url => jsonResponse(url, [row]) });
  assert.equal((await state.adapter.odds.prices({ fixtureId: 7, allBookmakers: true }, bounds())).status, "complete");
  assert.equal((await state.adapter.odds.prices({ competitionId: 39, season: 2026, allBookmakers: true }, bounds())).status, "complete");
  assert.deepEqual(state.network.map(({ url }) => Object.fromEntries(url.searchParams)), [
    { fixture: "7", page: "1", timezone: "Africa/Kampala" },
    { league: "39", page: "1", season: "2026", timezone: "Africa/Kampala" },
  ]);
  assert.equal((await state.adapter.odds.prices({ competitionId: 40, season: 2026, allBookmakers: true }, bounds())).error.reason, "schema-error");
});

test("odds pagination follows the documented 10-row page, reserving every page", async () => {
  const state = setup({ respond: (url) => {
    const current = Number(url.searchParams.get("page"));
    return jsonResponse(url, current === 1 ? oddsPage(1, 10) : oddsPage(11, 3), { paging: { current, total: 2 } });
  } });
  const result = await state.adapter.odds.prices({ date: "2026-10-08", bookmakerId: 8 }, bounds());
  assert.equal(result.status, "complete");
  assert.equal(result.data.length, 13);
  assert.deepEqual(state.network.map(({ url }) => url.searchParams.get("page")), ["1", "2"]);
  assert.equal(state.reservations.length, 2);
  assert.equal(result.requestsDispatched, 2);
});

test("odds pagination drift, short non-final pages and fixtures repeated across pages stay incomplete", async () => {
  for (const [problem, reason] of [["total-drift", "pagination-incomplete"], ["short-page", "pagination-incomplete"],
    ["duplicate-fixture", "schema-error"], ["overlong-page", "pagination-incomplete"], ["removed-page", "pagination-incomplete"]]) {
    const state = setup({ respond: (url) => {
      const current = Number(url.searchParams.get("page"));
      const rows = current === 1 ? oddsPage(1, problem === "short-page" ? 9 : problem === "overlong-page" ? 11 : 10)
        : problem === "duplicate-fixture" ? [oddsRow(10)] : problem === "removed-page" ? [] : [oddsRow(12)];
      const total = current === 2 ? ({ "total-drift": 3, "removed-page": 1 }[problem] ?? 2) : 2;
      return jsonResponse(url, rows, { paging: { current, total } });
    } });
    const result = await state.adapter.odds.prices({ date: "2026-10-08", bookmakerId: 8 }, bounds({ maxRows: 100 }));
    assert.notEqual(result.status, "complete", problem);
    assert.equal(result.error.reason, reason, problem);
    assert.equal(new Set(result.data.map((row) => row.fixtureId)).size, result.data.length);
  }
});

const without = (parameters, key) => Object.fromEntries(Object.entries(parameters).filter(([name]) => name !== key));

test("odds selector echoes (bookmaker, date, page) must be present and equal", async () => {
  for (const [mutate, reason] of [
    [(parameters) => without(parameters, "bookmaker"), "coverage-error"],
    [(parameters) => without(parameters, "page"), "coverage-error"],
    [(parameters) => without(parameters, "date"), "coverage-error"],
    [(parameters) => ({ ...parameters, bookmaker: "6" }), "schema-error"],
    [(parameters) => ({ ...parameters, date: "2026-10-09" }), "schema-error"],
    [(parameters) => ({ ...parameters, page: "2" }), "schema-error"],
    [(parameters) => ({ ...parameters, timezone: "UTC" }), "schema-error"],
  ]) {
    const state = setup({ respond: (url) => new Response(JSON.stringify({ ...envelope(url, [oddsRow()]), parameters: mutate(Object.fromEntries(url.searchParams)) }),
      { headers: { "content-type": "application/json" } }) });
    const result = await state.adapter.odds.prices({ date: "2026-10-08", bookmakerId: 8 }, bounds());
    assert.equal(result.status, "failed");
    assert.equal(result.error.reason, reason);
  }
});

test("odds rows for another bookmaker, Kampala date or fixture never enter the requested scope", async () => {
  for (const [query, row] of [
    [{ date: "2026-10-08", bookmakerId: 8 }, oddsRow(1, { bookmakerId: 6 })],
    // 00:30 Kampala on 9 October belongs to the next reporting date even though it is 21:30 UTC on 8 October.
    [{ date: "2026-10-08", bookmakerId: 8 }, oddsRow(1, { date: "2026-10-09T00:30:00+03:00" })],
    [{ fixtureId: 7, bookmakerId: 8 }, oddsRow(8)],
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, [row]) });
    const result = await state.adapter.odds.prices(query, bounds());
    assert.notEqual(result.status, "complete");
    assert.equal(result.error.reason, "schema-error");
    assert.deepEqual(result.data, []);
  }
  const late = setup({ respond: (url) => jsonResponse(url, [oddsRow(1, { date: "2026-10-08T23:30:00+03:00" })]) });
  assert.equal((await late.adapter.odds.prices({ date: "2026-10-08", bookmakerId: 8 }, bounds())).status, "complete");
});

test("odds catalogs are single unpaginated pages of unique, named entries", async () => {
  for (const [rows, paging, reason] of [
    [[{ id: 1, name: "Match Winner" }, { id: 1, name: "Match Winner" }], undefined, "schema-error"],
    [[{ id: 1, name: "Match Winner" }, { id: 5 }], undefined, "schema-error"],
    [[{ id: 1, name: "Match Winner" }], { current: 1, total: 2 }, "pagination-incomplete"],
  ]) {
    const state = setup({ respond: (url) => jsonResponse(url, rows, paging ? { paging } : {}) });
    const result = await state.adapter.odds.bets(bounds({ priority: "enrichment" }));
    assert.notEqual(result.status, "complete");
    assert.equal(result.error.reason, reason);
    assert.equal(state.network[0].url.searchParams.has("page"), false);
  }
  const wrongEndpoint = setup({ respond: (url) => new Response(JSON.stringify({ ...envelope(url, [{ id: 8, name: "Synthetic bookmaker" }]), get: "odds/bets" }),
    { headers: { "content-type": "application/json" } }) });
  assert.equal((await wrongEndpoint.adapter.odds.bookmakers(bounds())).error.reason, "schema-error");
});

test("explicitly unnamed pre-match catalog placeholders cannot hide a conflicting ID", async () => {
  for (const method of ["bets", "bookmakers"]) {
    const named = { id: 1, name: "Reviewed name" };
    const state = setup({ respond: (url) => jsonResponse(url, [named, { id: 2, name: null }]) });
    const result = await state.adapter.odds[method](bounds());
    assert.equal(result.status, "complete");
    assert.deepEqual(result.data.map(({ id, name }) => ({ id, name })), [named]);
    assert.ok(result.completeness.missingCoverage.includes("odds-catalog-name:2"));
    const ambiguous = setup({ respond: (url) => jsonResponse(url, [{ id: 1, name: null }, named]) });
    assert.equal((await ambiguous.adapter.odds[method](bounds())).error.reason, "schema-error");
  }
});

test("odds are never served from the structured cache, even when a verifier would allow it", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, [oddsRow(7)]) });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await state.adapter.odds.prices({ fixtureId: 7, bookmakerId: 8 }, bounds({ cacheMaxAgeMs: 0 }));
    assert.equal(result.status, "complete");
    assert.equal(result.provenance[0].fromCache, false);
  }
  assert.equal(state.network.length, 2);
});

test("an empty odds page means no price coverage, never zero or inherited prices", async () => {
  const state = setup({ respond: (url) => jsonResponse(url, []) });
  const result = await state.adapter.odds.prices({ fixtureId: 7, bookmakerId: 8 }, bounds());
  assert.equal(result.status, "complete");
  assert.deepEqual(result.data, []);
  assert.ok(result.completeness.missingCoverage.includes("odds-coverage-not-established"));
});

test("one shared live odds envelope uses a counted request and distinct live catalog", async () => {
  const row = { fixture: { id: 1 }, league: { id: 39, season: 2026 }, teams: { home: { id: 10 }, away: { id: 20 } },
    status: { stopped: false, blocked: false, finished: false }, update: new Date(NOW - 1000).toISOString(),
    odds: [{ id: 59, name: "Fulltime Result", values: [{ value: "Home", odd: "1.975", suspended: false }] }] };
  const state = setup({ respond: (url) => jsonResponse(url, url.pathname.endsWith("/bets") ? [{ id: 59, name: "Fulltime Result" }] : [row]) });
  const result = await state.adapter.odds.inPlay(bounds());
  const liveCatalog = await state.adapter.odds.inPlayBets(bounds());
  assert.equal(result.status, "complete");
  assert.equal(result.data[0].bets[0].values[0].odd, "1.975");
  assert.equal(result.data[0].source.providerUpdatedAt, NOW - 1000);
  assert.equal(liveCatalog.data[0].id, 59);
  assert.deepEqual(state.network.map(({ url }) => url.pathname + url.search), ["/odds/live", "/odds/live/bets"]);
  assert.equal(state.reservations.length, 2);
});
