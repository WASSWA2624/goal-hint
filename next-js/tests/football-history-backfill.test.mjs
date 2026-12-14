import assert from "node:assert/strict";
import test from "node:test";
import { utcInstantFromEpochMilliseconds } from "../src/domain/calendar.ts";
import { evidenceFingerprint, evidenceSerialize } from "../src/server/evidence/evidence-input.ts";
import { API_FOOTBALL_CONTRACT_VERSION, apiFootballFixtureRoundParameters } from "../src/server/football/api-football-contract.ts";
import { normalizeFixture } from "../src/server/football/api-football-normalize.ts";
import { catalogPersistenceUnavailable, CatalogStoreError } from "../src/server/football/catalog-mysql-store.ts";
import { createFootballCatalogImporter } from "../src/server/football/catalog-service.ts";
import { createFootballHistoryBackfill, normalizeHistoryCompetition } from "../src/server/football/history-backfill.ts";
import { createFootballHistoryDateRepair } from "../src/server/football/history-date-repair.ts";
import { createFixtureBackfillManifestStore } from "../src/server/football/history-fixture-manifest.ts";
import { readUpcomingFootballHistoryPriority } from "../src/server/football/history-fixture-scope.ts";
import { CATALOG_NOW, catalogBounds, catalogFixture, catalogRequest, catalogResponse, createSyntheticCatalogAdapter } from "./helpers/catalog-fixtures.mjs";

test("duplicate league season records share one fixture selector and retain reported coverage", () => {
  const context = { endpoint: "/leagues", retrievedAt: Date.parse("2026-11-12T02:00:00Z") };
  const competition = normalizeHistoryCompetition({ league: { id: 276, name: "League" }, seasons: [
    { year: 2025, coverage: { injuries: false, fixtures: { events: true } } },
    { year: 2025, coverage: { injuries: true, fixtures: { events: false } } },
    { year: 2026 },
  ] }, context);
  assert.deepEqual(competition.seasons.map(({ year }) => year), [2025, 2026]);
  assert.equal(competition.seasons[0].coverage.injuries, true);
  assert.equal(competition.seasons[0].coverage["fixtures.events"], true);
  assert.equal(competition.seasons[0].coverage.odds, null);
});

test("the requested oldest season is clamped to the rolling 730-day cutoff year", async () => {
  const h = harness();
  await h.run({ maxRequests: 6, oldestSeason: 2020 });
  assert.ok(h.imported.every(({ selection }) => selection.query.season >= 2024));
});

test("date repair declines dates before the rolling retention window without source reads or provider calls", async () => {
  let sourceReads = 0;
  const repair = createFootballHistoryDateRepair({
    competitionIds: [11], retentionEvidenceRef: "verified-history-retention",
    source: { async latestPage() { sourceReads++; return null; }, async savePage() { sourceReads++; } },
    async fetch() { assert.fail("out-of-window dates must not reach the provider"); },
    importer: { async importObservation() { assert.fail("out-of-window dates must not reach persistence"); } },
    async readComplete() { sourceReads++; return null; },
    async hasKnownFixtures() { sourceReads++; return false; },
    now: () => utcInstantFromEpochMilliseconds(Date.parse("2026-11-12T02:00:00.000Z")),
  });
  assert.deepEqual(await repair("2024-11-11", 1, catalogBounds(), {}), {
    status: "unavailable", reason: "outside-retention-window", requests: 0, fixtures: 0, changed: 0,
  });
  assert.equal(sourceReads, 0);
});

function harness(failures = [], upcomingSeasons, progress = {}) {
  const receipts = new Map(), requests = [], imported = [];
  const reads = [];
  const instant = Date.parse("2026-11-12T02:00:00Z");
  let now = instant;
  const run = createFootballHistoryBackfill({
    competitionIds: [11, 7], retentionEvidenceRef: "verified-history-retention",
    upcomingSeasons,
    providerDayEndsAt: () => instant + 24 * 3_600_000,
    ...progress,
    now: () => now,
    async competitions(query, bounds) {
      requests.push({ query, bounds });
      const data = [{ id: 11, seasons: [2025, 2027, 2026] }, { id: 7, seasons: [2024, 2026] }, { id: 21, seasons: [2026] }]
        .filter(({ id }) => query.competitionId === undefined || query.competitionId === id)
        .map(({ id, seasons }) => ({ id, seasons: seasons.map(year => ({ year })) }));
      return { status: "complete", requestsDispatched: 1, data };
    },
    store: { findImport: async id => { reads.push(id); return receipts.get(id) ?? null; } },
    importer: { async import(request) {
      assert.equal(request.bounds.maxRequests, 1);
      assert.equal(request.bounds.priority, "historical-backfill");
      assert.equal(request.retentionEvidenceRef, "verified-history-retention");
      assert.equal(request.selection.kind, "fixtures");
      assert.match(request.id, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u);
      imported.push(request);
      const failure = failures.shift();
      const dispatched = !failure || ["transport-error", "deadline-exceeded", "pagination-incomplete", "response-too-large"].includes(failure);
      const receipt = { id: request.id, status: failure ? "failed" : "complete", reasons: failure ? [failure] : [],
        recordedAt: now, requestsDispatched: dispatched ? 1 : 0, importedCount: failure ? 0 : 12,
        receivedCount: failure === "pagination-incomplete" ? 5_000 : failure ? 0 : 16 };
      receipts.set(request.id, receipt);
      return receipt;
    } },
  });
  return { run, imported, requests, reads, advance: (ms) => { now += ms; } };
}

test("the persisted scan anchors current-day discovery and resumes the exact unscanned season after midnight", async () => {
  let manifest = null;
  const days = [], h = harness([], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    async initializeDate(date) {
      days.push(date);
      return { status: "scanned", reason: null, requests: 0 };
    },
  });
  const first = await h.run({ maxRequests: 3 });
  assert.equal(first.dateScanned, true);
  assert.equal(first.scannedSeasons, 2);
  assert.deepEqual(first.nextScope, { competitionId: 11, season: 2025 });
  h.advance(20 * 3_600_000);
  const next = await h.run({ maxRequests: 2 });
  assert.equal(next.status, "complete");
  assert.equal(next.scannedSeasons, 4);
  assert.equal(next.partialSeasons, 0);
  assert.equal(h.requests.length, 1, "the fixed manifest does not re-read the league catalog after a restart");
  assert.deepEqual(days, ["2026-11-12"], "a verified discovery receipt is not checked again as the cursor advances");
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), [
    { competitionId: 7, season: 2026 }, { competitionId: 11, season: 2026 },
    { competitionId: 11, season: 2025 }, { competitionId: 7, season: 2024 },
  ]);
  const reads = h.reads.length;
  assert.equal((await h.run({ maxRequests: 2 })).requests, 0);
  assert.equal(h.reads.length, reads, "a completed prefix is not scanned again to locate the next scope");
});

test("archive manifest keys canonical approval scope and rejects invalid cursor progress", async () => {
  let stored;
  const source = { async savePage(page) { stored = structuredClone(page); }, async latestPage(selector) {
    return stored?.parameters.scope === selector.parameters.scope ? stored : null;
  } };
  const store = createFixtureBackfillManifestStore(source);
  const manifest = { version: 1, anchorDate: "2026-11-12", catalogAt: CATALOG_NOW, dateScanned: true,
    seasons: [{ scope: { competitionId: 11, season: 2026 }, coverage: {} }], unlistedCompetitions: [],
    cursor: { next: 1, completed: 1, empty: 0, deferred: [] } };
  await store.save([11, 7], 2020, manifest, CATALOG_NOW);
  assert.deepEqual(await store.read([7, 11], 2020), manifest);
  assert.equal(await store.read([11, 7], 2021), null);
  stored.rows[0].cursor.deferred.push(0);
  await assert.rejects(store.read([11, 7], 2020), /approved scope/u);
});

test("recurring current and upcoming discovery yields at an archive boundary and resumes its cursor", async () => {
  let manifest = null, currentDue = true;
  const dates = [];
  const h = harness([], undefined, {
    currentFixtureWorkDue: async () => currentDue,
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    async repairDate(date) {
      dates.push(date);
      currentDue = dates.length === 1;
      return { status: "complete", reason: null, requests: 1, fixtures: 1, changed: 1 };
    },
  });
  const held = await h.run({ maxRequests: 3 });
  assert.equal(held.reason, "current-fixture-work-due");
  assert.equal(held.requests, 0);
  currentDue = false;
  const preempted = await h.run({ maxRequests: 3 });
  assert.equal(preempted.stopped, "current-fixture-work-due");
  assert.equal(preempted.requests, 2, "the catalog and the first closed date already finished");
  assert.equal(h.imported.length, 0, "no archive season starts while selection work is due");
  assert.equal(manifest.dateRepair.nextOlder, "2026-11-10");
  const stillHeld = await h.run({ maxRequests: 3 });
  assert.equal(stillHeld.stopped, "current-fixture-work-due");
  assert.equal(stillHeld.requests, 0);
  currentDue = false;
  const resumed = await h.run({ maxRequests: 3 });
  assert.equal(resumed.dateRepair.completed, 2);
  assert.equal(resumed.dateRepair.nextOlder, "2026-11-09");
  assert.deepEqual(dates, ["2026-11-11", "2026-11-10"]);
});

test("a deferred season remains visible while the fixed scan advances to other history", async () => {
  let manifest = null;
  const h = harness(["transport-error"], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
  });
  const first = await h.run({ maxRequests: 3 });
  assert.equal(first.scannedSeasons, 2);
  assert.equal(first.completed, 1);
  assert.equal(first.partialSeasons, 1);
  const next = await h.run({ maxRequests: 2 });
  assert.equal(next.scannedSeasons, 4);
  assert.equal(next.partialSeasons, 1);
  assert.equal(next.status, "partial");
  h.advance(16 * 60_000);
  assert.equal((await h.run({ maxRequests: 2 })).status, "complete");
  assert.deepEqual(h.imported.at(-1).selection.query, { competitionId: 7, season: 2026 });
});

test("a confirmed gap moves one unresolved season ahead without disturbing the sealed archive cursor", async () => {
  let manifest = null, hasGap = false;
  const priority = { competitionId: 7, season: 2024 };
  const h = harness([], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    prioritizeFixtureScope: async (scopes) => hasGap
      ? scopes.find((scope) => scope.competitionId === 7 && scope.season === 2024) ?? null : null,
  });
  assert.equal((await h.run({ maxRequests: 2 })).scannedSeasons, 1);
  hasGap = true;
  assert.equal((await h.run({ maxRequests: 2 })).scannedSeasons, 3);
  assert.deepEqual(manifest.seasons.map(({ scope }) => scope), [
    { competitionId: 7, season: 2026 }, priority, { competitionId: 11, season: 2026 }, { competitionId: 11, season: 2025 },
  ]);
  assert.equal((await h.run({ maxRequests: 2 })).status, "complete");
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), manifest.seasons.map(({ scope }) => scope));
  assert.equal(h.requests.length, 1);
});

test("a previously deferred evidence scope resumes through the same cooldown and receipt path", async () => {
  let manifest = null;
  const focused = { competitionId: 7, season: 2026 };
  const h = harness(["transport-error"], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    prioritizeFixtureScope: async () => focused,
  });
  assert.equal((await h.run({ maxRequests: 2 })).partialSeasons, 1);
  h.advance(16 * 60_000);
  const resumed = await h.run({ maxRequests: 2 });
  assert.equal(resumed.partialSeasons, 0);
  assert.equal(resumed.scannedSeasons, 2);
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), [focused, focused, { competitionId: 11, season: 2026 }]);
});

test("an oversized priority scope leaves a provider request for normal archive work", async () => {
  const focused = { competitionId: 11, season: 2025 };
  const h = harness(["response-too-large"], undefined, {
    prioritizeFixtureScope: async () => focused,
    hasFixtureSource: async () => true,
    rounds: { read: async () => [{ round: "Regular Season - 1", dates: ["2025-11-12"] }],
      fetch: async () => assert.fail("the cached round plan must be reused") },
  });
  const result = await h.run({ maxRequests: 3 });
  assert.equal(result.requests, 3);
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), [focused, { competitionId: 7, season: 2026 }]);
});

test("history priority uses verified weighted support for both target teams at the analysis clock", async () => {
  const at = utcInstantFromEpochMilliseconds(CATALOG_NOW), day = 86_400_000;
  const target = { leagueId: 7n, competitionId: "league-7", year: 2026, homeTeamId: "home", awayTeamId: "away" };
  const targets = [target, { ...target, homeTeamId: "unseen-team" },
    { ...target, leagueId: 11n, competitionId: "league-11" }];
  const queries = [];
  const rows = (age, future = false) => Array.from({ length: 36 }, (_, index) => {
    const fixtureId = `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    const kickoff = at - (age + index) * day, observedAt = kickoff + 2 * 3_600_000;
    const score = { home: 2, away: 1 };
    const content = { status: "finished-regulation", providerStatus: "FT", elapsedMinutes: 90,
      reportedGoals: score, extraTimeScore: { home: null, away: null }, penaltyScore: { home: null, away: null },
      regulation: { verified: true, ...score, evidenceRef: "verified-result" } };
    const result = { id: evidenceFingerprint(fixtureId), fixtureId, fixtureVersion: 1n, previousId: null, observationId: "a".repeat(64),
      observedAt, providerUpdatedAt: null, regulationVerifiedAt: observedAt, ...content };
    return { id: result.id, fixtureId, fixtureVersion: 1n, observedAt: new Date(observedAt), competitionId: "league-7",
      kickoff: new Date(kickoff), availableAt: new Date(future ? at + day : observedAt), catalogImportId: null, status: content.status,
      regulationVerified: true, regulationHome: 2, regulationAway: 1, contentHash: evidenceFingerprint(content),
      body: evidenceSerialize(result), validIntegrity: 1, homeTeamId: "home", awayTeamId: "away" };
  });
  let history = rows(1);
  const db = { query: (operation) => operation({ async $queryRaw(sql, competitionId) {
    if (!Array.isArray(sql)) {
      assert.match(sql.sql, /lifecycle\.actualStartedAt IS NULL/u);
      assert.match(sql.sql, /cycle\.cutoffAt>\?/u);
      assert.match(sql.sql, /barrier\.cycleId IS NULL/u);
      return targets;
    }
    const league = competitionId?.values?.[0] ?? competitionId;
    queries.push(league);
    return league === "league-7" ? history : [];
  } }) };
  const scope7 = { competitionId: 7, season: 2026 }, scope11 = { competitionId: 11, season: 2026 };
  assert.deepEqual(await readUpcomingFootballHistoryPriority(db, [scope11, scope7], at), scope7);
  assert.deepEqual(queries, ["league-7"], "targets in the same league share the sealed sample");
  targets.splice(1, 1);
  assert.deepEqual(await readUpcomingFootballHistoryPriority(db, [scope11, scope7], at), scope11);
  history = rows(250);
  assert.deepEqual(await readUpcomingFootballHistoryPriority(db, [scope11, scope7], at), scope7);
  history = rows(1, true);
  assert.deepEqual(await readUpcomingFootballHistoryPriority(db, [scope11, scope7], at), scope7, "post-analysis observations cannot fill a gap");
});

test("the backward date checkpoint continues across midnight, revisits gaps, and never repeats completed dates", async () => {
  let manifest = null;
  const observations = [];
  const h = harness([], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    async repairDate(date, attempt, bounds, workflow) {
      workflow.beforeDispatch();
      assert.equal(bounds.priority, "historical-backfill");
      observations.push([date, attempt]);
      return date === "2026-11-11" && attempt === 1 ? { status: "partial", reason: "schema-error", requests: 1, fixtures: 9, changed: 3 }
        : date === "2026-11-10" ? { status: "unavailable", reason: "no-covered-fixtures", requests: 1, fixtures: 0, changed: 0 }
        : { status: "complete", reason: null, requests: 1, fixtures: 10, changed: 1 };
    },
  });
  const first = await h.run({ maxRequests: 2 });
  assert.equal(first.stopped, "request-budget");
  assert.equal(first.dateRepair.partial, 1);
  assert.equal(first.dateRepair.nextOlder, "2026-11-10");
  h.advance(20 * 3_600_000);
  const next = await h.run({ maxRequests: 2 });
  assert.equal(next.dateRepair.partial, 0);
  assert.equal(next.dateRepair.completed, 1);
  const recent = await h.run({ maxRequests: 2 });
  assert.equal(recent.dateRepair.nextRecent, "2026-11-13");
  const older = await h.run({ maxRequests: 2 });
  assert.equal(older.dateRepair.unavailable, 1);
  assert.equal(older.dateRepair.nextOlder, "2026-11-09");
  assert.equal(older.dateRepair.fixtures, 29);
  assert.equal(older.dateRepair.changed, 5);
  assert.equal(older.dateComplete, false);
  assert.deepEqual(observations, [["2026-11-11", 1], ["2026-11-11", 2], ["2026-11-12", 1], ["2026-11-10", 1]]);
});

test("after several missed days the date checkpoint scans newest first and resumes a retained write without using a request", async () => {
  let stored = null;
  const manifest = createFixtureBackfillManifestStore({
    async latestPage() { return structuredClone(stored); },
    async savePage(page) { stored = structuredClone(page); },
  });
  const observations = [];
  let persistenceUnavailable = true;
  const start = () => harness([], undefined, {
    manifest,
    providerDayEndsAt: () => Date.parse("2026-11-17T00:00:00Z"),
    async repairDate(date, attempt) {
      observations.push([date, attempt]);
      if (date === "2026-11-15" && persistenceUnavailable) {
        persistenceUnavailable = false;
        return { status: "deferred", reason: "catalog-persistence-unavailable", requests: 1, fixtures: 0, changed: 0, resumeObservation: true };
      }
      return { status: "complete", reason: null, requests: date === "2026-11-15" ? 0 : 1, fixtures: 5, changed: 2 };
    },
  });
  const input = { maxRequests: 2 };
  const first = start();
  assert.equal((await first.run(input)).dateRepair.nextOlder, "2026-11-10");
  const fourDays = 4 * 24 * 3_600_000;
  first.advance(fourDays);
  const missed = await first.run(input);
  assert.equal(missed.dateRepair.nextRecent, "2026-11-14");
  assert.equal(missed.dateRepair.deferred, 1);
  const checkpoint = await manifest.read([11, 7], 1000);
  assert.deepEqual(checkpoint.dateRepair.pending.slice(0, 3), ["2026-11-14", "2026-11-13", "2026-11-12"].map((date) => ({
    date, status: "deferred", reason: "missed-date-awaiting-scan", attempt: 1, retryAt: 0,
  })));

  const restarted = start();
  restarted.advance(fourDays);
  await restarted.run(input);
  restarted.advance(16 * 60_000);
  const recovered = await restarted.run(input);
  assert.equal(recovered.dateRepair.deferred, 0);
  assert.equal(recovered.requests, 2);
  assert.equal(recovered.completed, 4, "saved date repair leaves both requests for the fixture season scan");
  await restarted.run(input);
  assert.equal((await restarted.run(input)).dateRepair.nextRecent, "2026-11-16");
  assert.deepEqual(stored.rows[0].dateRepair.pending, []);
  assert.equal((await restarted.run(input)).dateRepair.nextOlder, "2026-11-09");
  assert.deepEqual(observations, ["2026-11-11", "2026-11-15", "2026-11-14", "2026-11-15", "2026-11-13", "2026-11-12", "2026-11-10"]
    .map((date) => [date, 1]));
});

test("the date scan stops at the retention boundary without certifying unlisted competitions", async () => {
  let manifest = { version: 1, anchorDate: "2026-11-12", dateScanned: true, catalogAt: Date.parse("2026-11-12T02:00:00Z"),
    seasons: [{ scope: { competitionId: 11, season: 2025 }, coverage: {} }], unlistedCompetitions: [7],
    cursor: { next: 1, completed: 1, empty: 0, deferred: [] },
    dateRepair: { nextOlder: "2024-11-12", nextRecent: "2026-11-12", completed: 0, unavailable: 0, fixtures: 0,
      changed: 0, pending: [], retryTurn: false, last: null } };
  const observations = [];
  const h = harness([], undefined, {
    manifest: { read: async () => structuredClone(manifest), save: async (_ids, _oldest, value) => { manifest = structuredClone(value); } },
    async repairDate(date) {
      observations.push(date);
      return { status: "unavailable", reason: "no-covered-fixtures", requests: 1, fixtures: 0, changed: 0 };
    },
  });
  const input = { maxRequests: 2 };
  const result = await h.run(input);
  assert.equal(result.dateComplete, true);
  assert.equal(result.dateRepair.nextOlder, "2024-11-11");
  assert.equal(result.status, "partial");
  assert.deepEqual(result.unlistedCompetitions, [7]);
  assert.equal(result.fixtureScopeFingerprint, undefined);
  assert.equal((await h.run(input)).requests, 0);
  assert.deepEqual(observations, ["2024-11-12"]);
});

test("date repair replays its saved observation after catalog coordination failure without a second provider request", async () => {
  const date = "2026-10-08";
  const completed = catalogFixture(818, { kickoff: `${date}T15:00:00Z`, status: "PEN", goals: { home: 2, away: 2 },
    score: { fulltime: { home: 1, away: 1 }, extratime: { home: 2, away: 2 }, penalty: { home: 4, away: 3 } } });
  const outOfScope = catalogFixture(819, { kickoff: `${date}T16:00:00Z`, competitionId: 999 });
  const { adapter, network, clock } = createSyntheticCatalogAdapter({ rows: [completed, outOfScope] });
  const pages = new Map(), writes = [];
  const key = ({ endpoint, parameters }) => JSON.stringify([endpoint, parameters]);
  const repair = createFootballHistoryDateRepair({ competitionIds: [39], retentionEvidenceRef: "verified-history-retention",
    fetch: adapter.evidence.fixturesByDate, now: () => clock.value, readComplete: async () => null, hasKnownFixtures: async () => false,
    source: { async latestPage(input) { return pages.get(key(input)) ?? null; }, async savePage(input) {
      pages.set(key(input), { rows: structuredClone(input.rows), retrievedAt: new Date(input.retrievedAt), contract: API_FOOTBALL_CONTRACT_VERSION });
    } },
    importer: { async importObservation(request, response, check) {
      check();
      writes.push({ request, response });
      assert.equal(pages.size, 1, "the evidence must be durable before any canonical write");
      if (writes.length === 1) throw new CatalogStoreError("unavailable");
      return { status: "partial", reasons: ["retrieval-incomplete"], receivedCount: 1, importedCount: 1, rejectedCount: 0,
        changedFixtureIds: ["fixture-818"] };
    } },
  });
  const signal = new AbortController().signal;
  const run = () => {
    const bounds = catalogBounds(clock.value);
    return repair(date, 1, bounds, { signal, deadlineAt: bounds.deadlineAt, check() {} });
  };
  const first = await run();
  assert.deepEqual(first, { status: "deferred", reason: catalogPersistenceUnavailable, requests: 1, fixtures: 0, changed: 0, resumeObservation: true });
  clock.value += 30 * 60_000;
  const resumed = await run();
  assert.deepEqual(resumed, { status: "complete", reason: null, requests: 0, fixtures: 1, changed: 1 });
  assert.equal(network.length, 1);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(writes[1].response.data.length, 1);
  assert.deepEqual(writes[1].response.data[0].extraTimeScore, { home: 2, away: 2 });
  assert.deepEqual(writes[1].response.data[0].penaltyScore, { home: 4, away: 3 });
});

test("historical empties require clean provider proof and no known fixture on the date", async () => {
  const { adapter, clock, network } = createSyntheticCatalogAdapter({ respond(url) {
    const date = url.searchParams.get("date");
    if (date === "2026-10-06") return catalogResponse(url, [], { status: 401 });
    const total = date === "2026-10-05" ? 2 : 0;
    return catalogResponse(url, [], { paging: { current: 1, total } });
  } });
  const sealed = [], writes = [];
  const importer = createFootballCatalogImporter({ adapter, clock, authority: {
    authorize() {}, verifyRetention: () => true, verifyObservation: () => true,
  }, store: { async importBatch(batch) {
    writes.push(batch);
    return { status: batch.status, reasons: batch.reasons, rejectedCount: batch.invalidRows,
      importedCount: batch.rows.fixtures.length, changedFixtureIds: [] };
  } } });
  const repair = createFootballHistoryDateRepair({ competitionIds: [39], retentionEvidenceRef: "verified-history-retention",
    fetch: adapter.evidence.fixturesByDate, now: () => clock.value,
    readComplete: async (date) => date === "2026-10-04" ? { receivedCount: 0, changedFixtureIds: [] } : null,
    hasKnownFixtures: async (date) => date === "2026-10-04",
    source: { latestPage: async () => null, async savePage(input) { sealed.push(input.parameters.date); } }, importer,
  });
  const signal = new AbortController().signal;
  const run = (date) => {
    const bounds = catalogBounds(clock.value);
    return repair(date, 1, bounds, { signal, deadlineAt: bounds.deadlineAt, check() {} });
  };
  const empty = await run("2026-10-07");
  assert.equal(empty.status, "unavailable");
  assert.equal(empty.reason, "no-provider-fixtures");
  assert.equal(writes[0].completeEmpty, true);
  assert.equal(writes[0].provenance[0].totalPages, 0);
  const blocked = await run("2026-10-06");
  assert.equal(blocked.status, "deferred");
  assert.equal(blocked.reason, "authentication-error");
  const paginated = await run("2026-10-05");
  assert.equal(paginated.status, "partial");
  assert.equal(paginated.reason, "pagination-incomplete");
  const suspicious = await run("2026-10-04");
  assert.equal(suspicious.status, "partial");
  assert.equal(suspicious.reason, "empty-date-with-known-fixtures");
  assert.equal(suspicious.requests, 1, "a prior empty receipt cannot close a date with known fixtures");
  const today = await run("2026-10-09");
  assert.equal(today.reason, "current-date-awaiting-close");
  assert.equal(today.requests, 0);
  assert.equal(network.length, 4);
  assert.deepEqual(sealed, ["2026-10-07", "2026-10-05", "2026-10-04"]);
  assert.equal(writes.length, 1, "only the verified noncontradictory empty reaches the catalog");
});

test("historical batches share a bounded budget, proceed newest first and resume from completed receipts", async () => {
  const h = harness();
  const first = await h.run({ maxRequests: 3 });
  assert.equal(first.status, "partial");
  assert.equal(first.stopped, "request-budget");
  assert.equal(first.requests, 3);
  assert.equal(first.completed, 2);
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), [
    { competitionId: 7, season: 2026 }, { competitionId: 11, season: 2026 },
  ]);
  const second = await h.run({ maxRequests: 3 });
  assert.equal(second.status, "complete");
  assert.equal(second.completed, 4);
  assert.equal(second.imported, 24);
  assert.deepEqual(h.imported.slice(2).map(({ selection }) => selection.query), [
    { competitionId: 11, season: 2025 }, { competitionId: 7, season: 2024 },
  ]);
  const repeat = await h.run({ maxRequests: 3 });
  assert.equal(repeat.requests, 1);
  assert.equal(repeat.processed, 0);
  assert.equal(h.requests[0].bounds.maxRequests, 1);
});

test("upcoming fixtures prioritize their league and include active seasons labelled for a future year", async () => {
  const h = harness([], async () => [{ competitionId: 11, season: 2027, fixtures: 3 }, { competitionId: 7, season: 2026, fixtures: 1 }]);
  await h.run({ maxRequests: 6 });
  assert.deepEqual(h.imported.map(({ selection }) => selection.query), [
    { competitionId: 11, season: 2027 },
    { competitionId: 11, season: 2026 }, { competitionId: 7, season: 2026 },
    { competitionId: 11, season: 2025 }, { competitionId: 7, season: 2024 },
  ]);
});

test("a whole season stopped at the old row cap gets a durable retry with the current limit", async () => {
  const h = harness(["pagination-incomplete"]);
  const options = { maxRequests: 2, competitionId: 7, oldestSeason: 2026 };
  assert.equal((await h.run(options)).completed, 0);
  assert.equal((await h.run(options)).completed, 1);
  assert.notEqual(h.imported[0].id, h.imported[1].id);
  assert.equal(h.imported[1].bounds.maxRows, 10_000);
  assert.equal((await h.run(options)).processed, 0);
  assert.equal(h.imported.length, 2);
});

test("quota refusal pauses the batch, and an incomplete receipt can be retried without rewriting it", async () => {
  const h = harness(["quota-denied"]);
  const blocked = await h.run({ maxRequests: 3, competitionId: 7 });
  assert.equal(blocked.stopped, "quota-denied");
  assert.equal(blocked.requests, 1);
  const beforeRetry = await h.run({ maxRequests: 3, competitionId: 7 });
  assert.equal(beforeRetry.deferred, 1);
  assert.deepEqual(h.imported[1].selection.query, { competitionId: 7, season: 2024 });
  h.advance(15 * 60_000);
  const retried = await h.run({ maxRequests: 3, competitionId: 7 });
  assert.equal(retried.completed, 2);
  assert.deepEqual(h.imported[2].selection.query, h.imported[0].selection.query);
  assert.notEqual(h.imported[2].id, h.imported[0].id);
  await assert.rejects(h.run({ maxRequests: 3, competitionId: 21 }), /approved competition/);
});

test("three dispatched transport failures stop a fixture batch and leave durable cooldown receipts", async () => {
  const h = harness(["transport-error", "deadline-exceeded", "transport-error"]);
  const batch = await h.run({ maxRequests: 6 });
  assert.equal(batch.stopped, "provider-transport-unavailable");
  assert.equal(batch.consecutiveTransportErrors, 3);
  assert.equal(batch.requests, 4);
  assert.equal(batch.processed, 3);
  assert.equal(batch.deferred, 3);
  assert.equal(h.imported.length, 3);
  const resumed = await h.run({ maxRequests: 6 });
  assert.equal(resumed.requests, 2);
  assert.equal(resumed.completed, 1);
  assert.equal(resumed.deferred, 3);
  assert.equal(resumed.consecutiveTransportErrors, 0);
  assert.equal(h.imported.length, 4);
});

test("a retrieved fixture scope resets the consecutive transport count", async () => {
  const h = harness(["transport-error", "deadline-exceeded", null, "transport-error"]);
  const batch = await h.run({ maxRequests: 6 });
  assert.equal(batch.stopped, null);
  assert.equal(batch.requests, 5);
  assert.equal(batch.processed, 4);
  assert.equal(batch.completed, 1);
  assert.equal(batch.consecutiveTransportErrors, 1);
});

function roundHarness({ reason = "response-too-large", responseParameters, exactProof = () => true, plannedRounds, roundFailures = [] } = {}) {
  const scope = { competitionId: 39, season: 2025 };
  const now = Date.parse("2026-11-12T02:00:00Z"), receipts = new Map(), imports = [], observations = [];
  const roundRows = plannedRounds ?? [{ round: "Opening Round", dates: ["2025-08-16"] }, { round: "Play-off", dates: ["2026-05-01"] },
    { round: "Opening Round", dates: ["2025-08-17"] }];
  let archivedRounds = null, roundReads = 0;
  const run = createFootballHistoryBackfill({
    competitionIds: [scope.competitionId], retentionEvidenceRef: "verified-history-retention",
    now: () => now, providerDayEndsAt: () => now + 24 * 3_600_000,
    async competitions() { return { status: "complete", requestsDispatched: 1, data: [{ id: scope.competitionId, seasons: [{ year: scope.season }] }] }; },
    store: { findImport: async (id) => receipts.get(id) ?? null },
    importer: { async import(request) {
      const query = request.selection.query;
      imports.push({ id: request.id, query });
      assert.equal(request.bounds.maxRows, 10_000);
      assert.equal(request.bounds.maxRequests, 1);
      const oversized = query.round === undefined;
      const failure = oversized ? reason : roundFailures.shift();
      const receipt = { status: oversized ? "partial" : failure ? "failed" : "complete", reasons: failure ? [failure] : [],
        recordedAt: now, observedAt: now - 100, requestsDispatched: 1,
        importedCount: failure ? 0 : 2, receivedCount: failure ? 0 : 3 };
      receipts.set(request.id, receipt);
      return receipt;
    } },
    async hasFixtureSource(parameters, observation) {
      assert.deepEqual(parameters, { league: "39", season: "2025", timezone: "Africa/Kampala", round: parameters.round });
      assert.deepEqual(observation, { retrievedAt: now - 100, rowCount: 3 });
      observations.push({ parameters, observation });
      return exactProof(observations.length);
    },
    rounds: {
      async read() { return archivedRounds; },
      async fetch(query, bounds, workflow) {
        workflow.beforeDispatch();
        roundReads++;
        assert.deepEqual(query, scope);
        assert.equal(bounds.maxRequests, 1);
        return { status: "complete", data: roundRows, error: null, requestsDispatched: 1,
          completeness: { complete: true, invalidRows: 0 }, provenance: [{ provider: "api-football", endpoint: "fixtureRounds",
            requestParameters: responseParameters ?? apiFootballFixtureRoundParameters(query), contractVersion: API_FOOTBALL_CONTRACT_VERSION,
            retrievedAt: now, fromCache: false, currentPage: 1, totalPages: 1, quota: { kind: "success" } }] };
      },
      async save(query, rows, retrievedAt) {
        assert.deepEqual(query, scope);
        assert.equal(retrievedAt, now);
        archivedRounds = rows;
      },
    },
  });
  return { run, imports, observations, roundReads: () => roundReads, archived: () => archivedRounds };
}

test("oversized seasons resume from the same archived round plan without claiming whole-season completeness", async () => {
  const h = roundHarness();
  const first = await h.run({ maxRequests: 3 });
  assert.equal(first.requests, 3);
  assert.equal(first.stopped, "request-budget");
  assert.equal(first.roundsPlanned, 2);
  assert.equal(first.roundsCompleted, 0);
  assert.ok(h.archived());
  const second = await h.run({ maxRequests: 2 });
  assert.equal(second.requests, 2);
  assert.equal(second.roundsCompleted, 1);
  assert.equal(second.partitioned, 0);
  const third = await h.run({ maxRequests: 2 });
  assert.equal(third.requests, 2);
  assert.equal(third.roundsCompleted, 2);
  assert.equal(third.partitioned, 1);
  assert.equal(third.completed, 0);
  assert.equal(third.deferred, 1);
  assert.equal(third.status, "partial");
  assert.deepEqual(h.imports.map(({ query }) => query.round), [undefined, "Play-off", "Opening Round"]);
  assert.equal(new Set(h.imports.map(({ id }) => id)).size, 3);
  const repeat = await h.run({ maxRequests: 2 });
  assert.equal(repeat.requests, 1);
  assert.equal(repeat.roundsCompleted, 2);
  assert.equal(h.roundReads(), 1);
});

test("a successful round import without matching archive proof remains pending", async () => {
  const h = roundHarness({ reason: "pagination-incomplete", exactProof: (attempt) => attempt > 2 });
  const first = await h.run({ maxRequests: 4 });
  assert.equal(first.roundsCompleted, 0);
  const second = await h.run({ maxRequests: 2 });
  assert.equal(second.roundsCompleted, 1);
  assert.equal(second.partitioned, 0);
  assert.deepEqual(h.imports.map(({ query }) => query.round), [undefined, "Play-off", "Play-off"]);
  assert.notEqual(h.imports[1].id, h.imports[2].id);
});

test("incorrect round-plan selector provenance never archives or drives fixture requests", async () => {
  const h = roundHarness({ responseParameters: { league: "39", season: "2024", dates: "true", timezone: "Africa/Kampala" } });
  const result = await h.run({ maxRequests: 6 });
  assert.equal(result.requests, 3);
  assert.equal(result.roundsPlanned, 0);
  assert.equal(result.deferred, 1);
  assert.equal(h.archived(), null);
  assert.equal(h.imports.length, 1);
});

test("the transport stop bounds fixture requests within an oversized season's round plan", async () => {
  const h = roundHarness({ roundFailures: ["deadline-exceeded", "transport-error", "transport-error"],
    plannedRounds: Array.from({ length: 4 }, (_, index) => ({ round: `Round ${index + 1}`, dates: [] })) });
  const batch = await h.run({ maxRequests: 10 });
  assert.equal(batch.stopped, "provider-transport-unavailable");
  assert.equal(batch.consecutiveTransportErrors, 3);
  assert.equal(batch.requests, 6);
  assert.equal(batch.roundsPlanned, 4);
  assert.equal(batch.roundsCompleted, 0);
  assert.deepEqual(h.imports.map(({ query }) => query.round), [undefined, "Round 1", "Round 2", "Round 3"]);
});

test("counted round-catalog transport failures participate in the fixture outage limit", async () => {
  const now = Date.parse("2026-11-12T02:00:00Z"), imports = [], roundRequests = [];
  const run = createFootballHistoryBackfill({ competitionIds: [1, 2, 3, 4], retentionEvidenceRef: "verified-history-retention",
    now: () => now, providerDayEndsAt: () => now + 3_600_000,
    async competitions() { return { status: "complete", requestsDispatched: 1,
      data: [1, 2, 3, 4].map(id => ({ id, seasons: [{ year: 2025 }] })) }; },
    store: { findImport: async () => null }, hasFixtureSource: async () => false,
    importer: { async import(request) {
      imports.push(request.selection.query.competitionId);
      return { status: "failed", reasons: ["response-too-large"], recordedAt: now,
        observedAt: now, requestsDispatched: 1, importedCount: 0, receivedCount: 0 };
    } },
    rounds: { async read() { return null; }, async fetch(scope) {
      roundRequests.push(scope.competitionId);
      return { status: "failed", requestsDispatched: 1, error: { reason: "transport-error", retryable: true },
        data: [], completeness: { complete: false, invalidRows: 0 }, provenance: [] };
    }, async save() { throw new Error("No round page was retrieved."); } },
  });
  const batch = await run({ maxRequests: 10 });
  assert.equal(batch.stopped, "provider-transport-unavailable");
  assert.equal(batch.requests, 7);
  assert.equal(batch.consecutiveTransportErrors, 3);
  assert.deepEqual(imports, [1, 2, 3]);
  assert.deepEqual(roundRequests, [1, 2, 3]);
});

test("a complete raw season with conflicting rows is retained without repeated provider calls", async () => {
  const now = Date.parse("2026-11-12T02:00:00Z"), scope = { competitionId: 915, season: 2025 };
  const receipts = new Map();
  let fetched = 0;
  const run = createFootballHistoryBackfill({
    competitionIds: [scope.competitionId], retentionEvidenceRef: "verified-history-retention",
    now: () => now, providerDayEndsAt: () => now + 24 * 3_600_000,
    async competitions() { return { status: "complete", requestsDispatched: 0, data: [{ id: scope.competitionId, seasons: [{ year: scope.season }] }] }; },
    store: { findImport: async (id) => receipts.get(id) ?? null },
    importer: { async import(request) {
      fetched++;
      const receipt = { status: "partial", reasons: ["invalid-rows", "retrieval-incomplete", "schema-error"], observedAt: now - 100,
        recordedAt: now, receivedCount: 134, requestsDispatched: 1, importedCount: 0 };
      receipts.set(request.id, receipt);
      return receipt;
    } },
    async hasExactFixtureScope(parameters, observation) {
      assert.deepEqual(parameters, { league: "915", season: "2025", timezone: "Africa/Kampala" });
      assert.deepEqual(observation, { retrievedAt: now - 100, rowCount: 134 });
      return true;
    },
  });
  const first = await run({ maxRequests: 2 });
  assert.equal(first.archivedOnly, 1);
  assert.equal(first.completed, 0);
  assert.equal(first.deferred, 1);
  const resumed = await run({ maxRequests: 2 });
  assert.equal(resumed.archivedOnly, 1);
  assert.equal(resumed.requests, 0);
  assert.equal(fetched, 1);
});

function persistenceHarness({ archiveProof = true, durableDeferral = true, loseCommitResponse = false, deferFixtureWritesAbove } = {}) {
  const receipts = new Map(), proofCalls = [], deferredWrites = [], normalWrites = [], network = [];
  const round = "Club Friendlies 3";
  const authority = { authorize() {}, verifyRetention: () => true, verifyObservation: () => true,
    verifyLogo: () => true, verifyRegulationScore: () => true };
  const adapter = { evidence: { async fixtures(query) {
    const { competitionId, season } = query;
    network.push(query);
    const oversized = competitionId === 667 && query.round === undefined;
    const raw = catalogFixture(competitionId, { competitionId, season });
    if (query.round !== undefined) raw.league.round = query.round;
    const row = normalizeFixture(raw, { endpoint: "/fixtures", retrievedAt: CATALOG_NOW });
    assert.equal(row.valid, true);
    const reasons = oversized ? ["pagination-incomplete"] : [];
    return { status: oversized ? "failed" : "complete", data: oversized ? [] : [row.data], requestsDispatched: 1,
      completeness: { complete: !oversized, reasons, missingIds: [], missingCoverage: [], invalidRows: 0 },
      error: oversized ? { reason: "pagination-incomplete", retryable: false } : null,
      provenance: [{ provider: "api-football", endpoint: "fixtures", contractVersion: API_FOOTBALL_CONTRACT_VERSION,
        requestParameters: { league: String(competitionId), season: String(season), timezone: "Africa/Kampala",
          ...(query.round === undefined ? {} : { round: query.round }) }, retrievedAt: CATALOG_NOW, providerUpdatedAt: null,
        fromCache: false, currentPage: 1, totalPages: oversized ? 2 : 1, quota: { kind: "success" } }] };
  } } };
  function save(batch, deferred = false) {
    const receipt = { id: batch.request.id, fingerprint: batch.fingerprint, requestFingerprint: batch.requestFingerprint,
      status: deferred ? "partial" : batch.status, observedAt: batch.observedAt, recordedAt: CATALOG_NOW,
      receivedCount: batch.rows.fixtures.length + batch.invalidRows, importedCount: deferred ? 0 : batch.rows.fixtures.length,
      requestsDispatched: batch.requestsDispatched, reasons: deferred ? [...batch.reasons, catalogPersistenceUnavailable] : batch.reasons };
    receipts.set(batch.request.id, receipt);
    return receipt;
  }
  const store = {
    async findImport(id) { return receipts.get(id) ?? null; },
    async importBatch(batch) {
      normalWrites.push(batch);
      if (batch.selection.query.round !== round) return save(batch);
      assert.equal(batch.status, "complete");
      if (loseCommitResponse) save(batch);
      throw new CatalogStoreError("unavailable");
    },
    async deferImport(batch) {
      deferredWrites.push(batch);
      if (!durableDeferral) throw new CatalogStoreError("unavailable");
      return save(batch, true);
    },
  };
  const now = () => CATALOG_NOW;
  const importer = createFootballCatalogImporter({ adapter, store, authority, clock: { now }, deferFixtureWritesAbove });
  const run = createFootballHistoryBackfill({
    competitionIds: [667, 999], retentionEvidenceRef: "verified-history-retention", now,
    providerDayEndsAt: () => CATALOG_NOW + 24 * 3_600_000,
    async competitions() { return { status: "complete", requestsDispatched: 1,
      data: [{ id: 667, seasons: [{ year: 2026 }] }, { id: 999, seasons: [{ year: 2025 }] }] }; },
    store, importer, hasFixtureSource: async () => true,
    async hasExactFixtureScope(parameters, observation) {
      proofCalls.push({ parameters, observation });
      return archiveProof;
    },
    rounds: { async read() { return [{ round, dates: ["2026-04-18"] }]; },
      async fetch() { throw new Error("The round catalog is already archived."); },
      async save() { throw new Error("The round catalog is already archived."); } },
  });
  return { run, importer, network, deferredWrites, normalWrites, proofCalls, receipts, round };
}

test("a saved oversized round with unavailable canonical storage is deferred and later seasons continue", async () => {
  const h = persistenceHarness(), events = [];
  const first = await h.run({ maxRequests: 4 }, event => events.push(event));
  assert.equal(first.requests, 4, JSON.stringify({ batch: first, events }));
  assert.equal(first.processed, 3);
  assert.equal(first.completed, 1);
  assert.equal(first.roundsCompleted, 0);
  assert.equal(first.roundsArchivedOnly, 1);
  assert.equal(first.roundsPersistenceDeferred, 1);
  assert.equal(first.partitioned, 0);
  assert.deepEqual(events[1], { competitionId: 667, season: 2026, round: h.round, status: "deferred", received: 1,
    imported: 0, requests: 1, reasons: [catalogPersistenceUnavailable] });
  assert.equal(events[2].competitionId, 999);
  assert.equal(h.deferredWrites.length, 1);
  const [batch] = h.deferredWrites, receipt = h.receipts.get(batch.request.id);
  assert.equal(receipt.fingerprint, batch.fingerprint);
  assert.equal(receipt.requestFingerprint, batch.requestFingerprint);
  assert.equal(receipt.observedAt, CATALOG_NOW);
  assert.deepEqual(h.proofCalls[0], { parameters: { league: "667", season: "2026", timezone: "Africa/Kampala", round: h.round },
    observation: { retrievedAt: CATALOG_NOW, rowCount: 1 } });
  const resumed = await h.run({ maxRequests: 4 });
  assert.equal(resumed.requests, 1);
  assert.equal(resumed.completed, 1);
  assert.equal(resumed.roundsArchivedOnly, 1);
  assert.equal(resumed.roundsPersistenceDeferred, 1);
  assert.equal(h.network.length, 3);
});

test("an ambiguous canonical commit is recovered without a deferred receipt or second provider dispatch", async () => {
  const h = persistenceHarness({ loseCommitResponse: true });
  const request = catalogRequest({ kind: "fixtures", query: { competitionId: 667, season: 2026, round: h.round } });
  const receipt = await h.importer.import(request, async () => { throw new Error("Existing commit must be read first."); });
  assert.equal(receipt.status, "complete");
  assert.equal(receipt.requestsDispatched, 1);
  assert.equal(receipt.importedCount, 1);
  assert.equal(h.deferredWrites.length, 0);
  assert.equal(h.network.length, 1);
});

test("a large complete fixture page with exact saved evidence goes straight to bounded replay", async () => {
  const h = persistenceHarness({ deferFixtureWritesAbove: 0 });
  const request = catalogRequest({ kind: "fixtures", query: { competitionId: 999, season: 2025 } });
  const receipt = await h.importer.import(request, async (observation) => observation.rowCount === 1);
  assert.deepEqual(receipt.reasons, [catalogPersistenceUnavailable]);
  assert.equal(h.normalWrites.length, 0);
  assert.equal(h.deferredWrites.length, 1);
  assert.equal(h.network.length, 1);
});

test("unproven raw coverage and unavailable deferral storage leave honest scope outcomes", async () => {
  for (const archiveProof of [false, true]) {
    const h = persistenceHarness({ archiveProof, durableDeferral: false });
    const result = await h.run({ maxRequests: 4 });
    assert.equal(result.requests, 4);
    assert.equal(result.completed, 1);
    assert.equal(result.roundsCompleted, 0);
    assert.equal(result.roundsArchivedOnly, archiveProof ? 1 : 0);
    assert.equal(result.roundsPersistenceDeferred, 1);
    assert.equal(h.deferredWrites.length, archiveProof ? 1 : 0);
    assert.equal(h.receipts.size, 2);
  }
});
