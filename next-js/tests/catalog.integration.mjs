import assert from "node:assert/strict";
import { execFile } from "./helpers/command-runtime.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { getPublicationDeadline, getReportingDate } from "../src/domain/calendar.ts";
import { getDayBoundsInTimeZone } from "../src/domain/device-calendar.ts";
import { parseRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { createDatabase, DatabaseOperationError } from "../src/server/database/client.ts";
import { catalogPersistenceUnavailable, createFootballCatalogStore, lockCatalog } from "../src/server/football/catalog-mysql-store.ts";
import { createFootballCatalogImporter } from "../src/server/football/catalog-service.ts";
import { validateCatalogBatch } from "../src/server/football/catalog-input.ts";
import { createFootballHistoryDetails } from "../src/server/football/history-details.ts";
import { createFootballHistoryDateRepair } from "../src/server/football/history-date-repair.ts";
import { createFootballHistoryFixtureReplay } from "../src/server/football/history-fixture-replay.ts";
import { createFootballFixtureAuditRetention } from "../src/server/football/history-retention.ts";
import { createFootballHistorySource } from "../src/server/football/history-source.ts";
import { createLiveLocalEngine } from "../src/server/intelligence/live-local-engine.ts";
import { NOVEMBER_REPLAY_WINDOW, loadNovemberReplayEvidence, loadNovemberReplayEvidenceInTransaction, readNovemberReplayPage,
  readNovemberReplayTrainingMembership } from "../src/server/intelligence/november-replay-evidence.ts";
import { storedFixtureResult } from "../src/server/results/result-read.ts";
import { fixtureResultValue, insertFixtureResult } from "../src/server/results/result-write.ts";
import { evidenceFingerprint } from "../src/server/evidence/evidence-input.ts";
import { createMysqlResultSyncStore } from "../src/server/results/result-sync-mysql-store.ts";
import { MysqlServerUnavailableError, startIsolatedMysql } from "./helpers/mysql-instance.mjs";
import { resultProvider } from "./helpers/result-sync-fixtures.mjs";
import { CATALOG_NOW, catalogBounds, catalogFixture, catalogTeam, catalogCompetition, catalogRequest, catalogHash,
  catalogResponse, createSyntheticCatalogAdapter } from "./helpers/catalog-fixtures.mjs";

const execFileAsync = promisify(execFile);
const workspace = fileURLToPath(new URL("../", import.meta.url));
const databaseScript = fileURLToPath(new URL("../scripts/database.py", import.meta.url));
// Import receipts and audits are append-only, matching the application role.
const catalogAppendOnly = ['FootballFixtureAudit', 'FootballImport'];
const catalogTables = ["FootballCatalogLock", "FootballTeam", "FootballTeamProvider", "FootballTeamAlias",
  "FootballCompetition", "FootballCompetitionProvider", "FootballCompetitionAlias", "FootballSeason",
  "FootballFixture", "FootballIdentityReview", ...catalogAppendOnly];

function isolatedEnvironment(applicationUrl, migrationUrl) {
  const env = { ...process.env };
  const credentials = new Set(["DATABASE_URL", "TEST_DATABASE_URL", "MIGRATION_DATABASE_URL", "API_FOOTBALL_KEY", "AI_API_KEY", "RESEARCH_API_KEY"]);
  for (const key of Object.keys(env)) {
    if (key.startsWith("GOAL_HINT_") || key.startsWith("NEXT_PUBLIC_") || credentials.has(key)) delete env[key];
  }
  return { ...env, NODE_ENV: "test", DEBUG: "", GOAL_HINT_OPERATION_SCOPE: "disabled", GOAL_HINT_DATABASE_ENABLED: "true",
    TEST_DATABASE_URL: applicationUrl, MIGRATION_DATABASE_URL: migrationUrl,
    GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_POOL_LIMIT: "4",
    GOAL_HINT_DATABASE_TLS_MODE: "disabled", GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS: "1000",
    GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS: "10000" };
}

function syntheticAuthority(overrides = {}) {
  return { authorize() {}, authorizeMapping() {}, verifyRetention: () => true, verifyObservation: () => true,
    verifyLogo: () => true, verifyRegulationScore: () => true, verifyMapping: () => false,
    regulationEvidenceRef: () => "synthetic-verified-regulation-source", verifyKnownSubset: () => true, ...overrides };
}

function fixtureSelection(id) { return { kind: "fixtures", query: { fixtureId: id } }; }

test("canonical football catalog invariants on isolated genuine MySQL", { timeout: 600000 }, async (t) => {
  let instance;
  try { instance = await startIsolatedMysql(); }
  catch (error) {
    if (!(error instanceof MysqlServerUnavailableError)) throw error;
    t.skip(`${error.message} Database-backed catalog acceptance remains pending.`);
    return;
  }
  t.diagnostic(`Owned throwaway server: ${instance.version}. Provider bodies, clocks and permissions are synthetic; no provider or media request is made.`);
  t.beforeEach(() => instance.assertOwnership());
  const migrationPassword = randomBytes(24).toString("hex");
  const applicationPassword = randomBytes(24).toString("hex");
  const retentionPassword = randomBytes(24).toString("hex");
  const migrationUrl = `mysql://catalog_migration:${migrationPassword}@127.0.0.1:${instance.port}/goal_hint_test`;
  const applicationUrl = `mysql://catalog_application:${applicationPassword}@127.0.0.1:${instance.port}/goal_hint_test`;
  const retentionUrl = `mysql://catalog_retention:${retentionPassword}@127.0.0.1:${instance.port}/goal_hint_test`;
  const env = isolatedEnvironment(applicationUrl, migrationUrl);
  const retentionEnv = isolatedEnvironment(retentionUrl, migrationUrl);
  const databases = [];
  function replica() {
    const database = createDatabase(parseRuntimePolicy(env));
    databases.push(database);
    return database;
  }
  try {
    await instance.executeAdmin(`
      CREATE USER 'catalog_migration'@'127.0.0.1' IDENTIFIED BY '${migrationPassword}';
      CREATE USER 'catalog_application'@'127.0.0.1' IDENTIFIED BY '${applicationPassword}';
      CREATE USER 'catalog_retention'@'127.0.0.1' IDENTIFIED BY '${retentionPassword}';
      GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES, TRIGGER
        ON goal_hint_test.* TO 'catalog_migration'@'127.0.0.1';
    `);
    await execFileAsync(process.execPath, ["--conditions=react-server", databaseScript, "deploy"],
      { cwd: workspace, env, windowsHide: true, timeout: 240000, maxBuffer: 1024 * 1024 });
    await instance.executeAdmin(catalogTables.map((table) =>
      `GRANT ${catalogAppendOnly.includes(table) ? 'SELECT, INSERT' : 'SELECT, INSERT, UPDATE, DELETE'} ON goal_hint_test.${table} TO 'catalog_application'@'127.0.0.1';`).join("\n"));
    await instance.executeAdmin(`
      GRANT SELECT, INSERT ON goal_hint_test.FixtureResult TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT, INSERT, UPDATE ON goal_hint_test.FixtureResultState TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT, INSERT, UPDATE ON goal_hint_test.FixtureFacts TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT, INSERT, UPDATE ON goal_hint_test.FootballHistoryDetailState TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.FixtureLifecycleState TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.PredictionCycle TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.PredictionSchedule TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT, INSERT ON goal_hint_test.PredictionChangeEvent TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.FixtureLifecycleObservation TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.IntelligenceShadowRevision TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT, INSERT ON goal_hint_test.FootballHistorySourcePage TO 'catalog_application'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.FootballFixture TO 'catalog_retention'@'127.0.0.1';
      GRANT SELECT, DELETE ON goal_hint_test.FootballFixtureAudit TO 'catalog_retention'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.PredictionSet TO 'catalog_retention'@'127.0.0.1';
      GRANT SELECT ON goal_hint_test.PublishedSlipLeg TO 'catalog_retention'@'127.0.0.1';
    `);
    const firstDatabase = replica(), secondDatabase = replica();
    const retentionDatabase = createDatabase(parseRuntimePolicy(retentionEnv));
    databases.push(retentionDatabase);
    const clock = { now: () => CATALOG_NOW + 60_000 };
    const firstStore = createFootballCatalogStore(firstDatabase, { clock });
    const secondStore = createFootballCatalogStore(secondDatabase, { clock });

    function operation(rows, { store = firstStore, authority = syntheticAuthority(), now = CATALOG_NOW,
      importerOptions = {}, ...adapterOptions } = {}) {
      const state = createSyntheticCatalogAdapter({ rows, ...adapterOptions });
      state.clock.value = now;
      const importer = createFootballCatalogImporter({ adapter: state.adapter, store, authority,
        clock: { now: () => state.clock.value }, ...importerOptions });
      return { ...state, importer, authority,
        async run(selection, overrides = {}) { return importer.import(catalogRequest(selection, state.clock.value, overrides)); } };
    }
    const fixture = (id) => firstDatabase.query((client) => client.footballFixture.findUnique({
      where: { provider_externalId: { provider: "api-football", externalId: BigInt(id) } },
      include: { homeTeam: true, awayTeam: true, season: { include: { competition: true } } } }));

    await t.test("migration and application credentials keep schema administration outside catalog imports", async () => {
      assert.equal(await firstDatabase.readiness(), "ready");
      await assert.rejects(firstDatabase.query((client) => client.$executeRaw`
        CREATE TABLE forbidden_catalog_ddl (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB
      `), (error) => error.name === "DatabaseOperationError");
      await assert.rejects(firstDatabase.query((client) => client.$queryRaw`SELECT migration_name FROM _prisma_migrations`),
        (error) => error.name === "DatabaseOperationError");
      await execFileAsync(process.execPath, ["--conditions=react-server", databaseScript, "verify"],
        { cwd: workspace, env, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
      const columns = await firstDatabase.query((client) => client.$queryRaw`
        SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE ${"Football%"}
      `);
      assert.ok(columns.some((column) => column.COLUMN_NAME === "logoUrl" && column.DATA_TYPE === "varchar"));
      const binaryColumns = columns.filter((column) => /blob|binary/iu.test(column.DATA_TYPE));
      assert.deepEqual(binaryColumns.map(({ TABLE_NAME, COLUMN_NAME, DATA_TYPE }) =>
        [TABLE_NAME.toLowerCase(), COLUMN_NAME, DATA_TYPE]), [["footballhistorysourcepage", "compressedRows", "longblob"]]);
    });

    await t.test("concurrent repeated identities across competitions and seasons reuse canonical teams", async () => {
      const states = Array.from({ length: 8 }, (_, index) => operation([catalogFixture(2000 + index,
        { competitionId: 210 + index % 2, season: 2026 + index % 2, homeId: 2100, awayId: 2101 })],
      { store: index % 2 ? secondStore : firstStore }));
      const requests = states.map((_, index) => catalogRequest(fixtureSelection(2000 + index)));
      const results = await Promise.all(states.map((state, index) => state.importer.import(requests[index])));
      assert.ok(results.every((result) => result.status === "complete"));
      const rows = await Promise.all(states.map((_, index) => fixture(2000 + index)));
      assert.equal(new Set(rows.map((row) => row.homeTeamId)).size, 1);
      assert.equal(new Set(rows.map((row) => row.awayTeamId)).size, 1);
      const mappings = await firstDatabase.query((client) => client.footballTeamProvider.findMany({
        where: { provider: "api-football", externalId: { in: [2100n, 2101n] } } }));
      assert.equal(mappings.length, 2);
      assert.equal(new Set(rows.map((row) => row.seasonId)).size, 2);
      const repeated = await states[0].importer.import(requests[0]);
      assert.equal(repeated.id, results[0].id);
      assert.equal(states[0].network.length, 1, "a completed durable import ID must not repeat provider I/O");
      assert.equal((await fixture(2000)).dataVersion, rows[0].dataVersion);
      const aliases = await firstDatabase.query((client) => client.footballTeamAlias.count({ where: { teamId: rows[0].homeTeamId } }));
      assert.equal(aliases, 1);
    });

    await t.test("interrupted date imports resume the same observation and only seal verified coverage once", async () => {
      const selection = { kind: "fixtures", query: { date: "2026-10-10" } };
      const rows = Array.from({ length: 42 }, (_, index) => catalogFixture(3000 + index, {
        competitionId: 300, homeId: 3010, awayId: 3011,
      }));
      const { adapter, network, authority, clock: providerClock } = operation(rows);
      const request = catalogRequest(selection);
      const observed = await adapter.evidence.fixtures(selection.query, request.bounds);
      const batch = validateCatalogBatch(request, observed, authority, providerClock);
      assert.equal(batch.status, "complete");
      let checks = 0;
      const interrupted = new Error("interrupted after first committed slice");
      await assert.rejects(firstStore.importBatch(batch, authority, () => { if (++checks === 2) throw interrupted; }),
        (error) => error === interrupted);
      assert.equal(await firstStore.findImport(request.id), null);
      assert.equal((await firstStore.dateCoverage(selection)).state, "unknown");
      assert.ok(await fixture(3039));
      assert.equal(await fixture(3040), null);

      const completed = await secondStore.importBatch(batch, authority);
      assert.equal(completed.id, request.id);
      assert.equal(completed.status, "complete");
      assert.equal(completed.requestsDispatched, 1);
      assert.equal(completed.receivedCount, 42);
      assert.equal(completed.importedCount, 42);
      assert.equal(new Set(completed.fixtureIds).size, 42);
      const scope = { kind: "fixture-date-checkpoint", observedAt: new Date(batch.observedAt) };
      const counts = await firstDatabase.query(async (client) => ({
        checkpoints: await client.footballImport.findMany({ where: scope, select: { receivedCount: true, requestsDispatched: true, status: true },
          orderBy: { sequence: "asc" } }),
        audits: await client.footballFixtureAudit.count({ where: { fixtureId: { in: [...completed.fixtureIds] } } }),
      }));
      assert.deepEqual(counts.checkpoints, [{ receivedCount: 40, requestsDispatched: 0, status: "partial" },
        { receivedCount: 2, requestsDispatched: 0, status: "partial" }]);
      assert.equal(counts.audits, 42);
      assert.deepEqual(await firstStore.importBatch(batch, authority), completed);
      assert.equal(network.length, 1);
      assert.equal((await firstStore.dateCoverage(selection)).lastCompleteImportId, request.id);

      const incompleteRequest = catalogRequest(selection);
      const incomplete = validateCatalogBatch(incompleteRequest, { ...observed, data: [...observed.data, observed.data[0]] }, authority, providerClock);
      assert.equal(incomplete.status, "partial");
      const partialReceipt = await firstStore.importBatch(incomplete, authority);
      assert.equal(partialReceipt.status, "partial");
      assert.equal(partialReceipt.importedCount, 42);
      assert.equal(partialReceipt.rejectedCount, 1);
      assert.equal((await firstStore.dateCoverage(selection)).lastCompleteImportId, request.id);
    });

    await t.test("past-date repair retains its original observation through a committed slice and an unavailable checkpoint read", async () => {
      const date = "2026-10-08";
      const rows = Array.from({ length: 42 }, (_, index) => catalogFixture(13200 + index, {
        kickoff: `${date}T16:00:00Z`, competitionId: 1320, homeId: 13210, awayId: 13211,
      }));
      const { adapter, authority, clock: providerClock, network } = operation(rows);
      const selection = { kind: "fixtures", query: { date } };
      const run = (database, deadlineAfterFirstSlice = false) => {
        const bounds = catalogBounds(providerClock.value);
        const store = createFootballCatalogStore(deadlineAfterFirstSlice ? {
          query: database.query.bind(database),
          async transaction(operation, options) {
            const receipt = await database.transaction(operation, options);
            providerClock.value = bounds.deadlineAt;
            return receipt;
          },
        } : database, { clock: providerClock });
        const importer = createFootballCatalogImporter({ adapter, store, authority, clock: providerClock });
        const repair = createFootballHistoryDateRepair({ source: createFootballHistorySource(firstDatabase), importer,
          competitionIds: [1320], retentionEvidenceRef: "synthetic-catalog-retention", fetch: adapter.evidence.fixturesByDate,
          now: () => providerClock.value, readComplete: async () => null, hasKnownFixtures: async () => false });
        return repair(date, 1, bounds, { signal: new AbortController().signal, deadlineAt: bounds.deadlineAt,
          check() { if (providerClock.value >= bounds.deadlineAt) throw new Error("synthetic date repair deadline elapsed"); } });
      };

      const deferred = { status: "deferred", reason: catalogPersistenceUnavailable, requests: 1, fixtures: 0, changed: 0, resumeObservation: true };
      assert.deepEqual(await run(firstDatabase, true), deferred);
      const firstFixture = await fixture(13200);
      assert.equal(firstFixture.retrievedAt.getTime(), CATALOG_NOW);
      assert.equal(await fixture(13240), null);
      assert.equal((await firstStore.dateCoverage(selection)).state, "unknown");

      const unavailable = { async query() { throw new DatabaseOperationError("unavailable"); } };
      assert.deepEqual(await run(unavailable), { ...deferred, requests: 0 });
      providerClock.value += 30 * 60_000;
      const expected = { status: "complete", reason: null, requests: 0, fixtures: 42, changed: 42 };
      assert.deepEqual(await run(secondDatabase), expected);
      assert.deepEqual(await run(firstDatabase), expected);
      const coverage = await firstStore.dateCoverage(selection);
      const receipt = await firstStore.findImport(coverage.lastCompleteImportId);
      assert.equal(receipt.observedAt, CATALOG_NOW);
      assert.equal(receipt.recordedAt, providerClock.value);
      assert.equal(receipt.requestsDispatched, 1);
      assert.equal((await fixture(13200)).dataVersion, firstFixture.dataVersion);
      assert.equal((await fixture(13241)).retrievedAt.getTime(), CATALOG_NOW);
      assert.equal(network.length, 1);
    });

    await t.test("a transient catalog-coordinator lock failure retries the prepared observation without provider I/O", async () => {
      const selection = { kind: "fixtures", query: { competitionId: 390, season: 2026, status: "TBD-NS-PST" } };
      const { adapter, network, authority, clock: providerClock } = operation([catalogFixture(3909, { competitionId: 390 })]);
      let coordinated = 0;
      const store = createFootballCatalogStore(firstDatabase, { clock: providerClock, async coordinateFixtureMutation({ apply }) {
        if (++coordinated === 1) throw new DatabaseOperationError("lock-timeout");
        await apply();
      } });
      const importer = createFootballCatalogImporter({ adapter, store, authority, clock: providerClock });
      const receipt = await importer.import(catalogRequest(selection));
      assert.equal(receipt.status, "complete");
      assert.equal(receipt.changedFixtureIds.length, 1);
      assert.equal(coordinated, 2);
      assert.equal(network.length, 1);
      assert.deepEqual((await store.dateCoverage(selection)).knownFixtureIds, receipt.fixtureIds);
      const later = operation([catalogFixture(3909, { competitionId: 390 })]);
      later.clock.value += 1000;
      const next = createFootballCatalogImporter({ ...later, store });
      const retained = await next.import(catalogRequest(selection, later.clock.value));
      assert.equal(retained.status, "complete");
      assert.deepEqual(retained.fixtureIds, receipt.fixtureIds);
      assert.deepEqual(retained.changedFixtureIds, []);
      assert.equal(coordinated, 2, "unchanged signed season scope should not rewrite a fixture");
    });

    await t.test("historical imports seal verified results without changing canonical history or polling old finals", async () => {
      const store = createFootballCatalogStore(firstDatabase, { clock, historicalResults: true });
      const scope = { kind: "fixtures", query: { competitionId: 810, season: 2025 } };
      const final = (id, home = 2, overrides = {}) => catalogFixture(id, { competitionId: 810, season: 2025,
        kickoff: "2025-10-09T06:00:00.000Z", status: "FT", homeId: 8110, awayId: 8111,
        goals: { home, away: 1 }, score: { fulltime: { home, away: 1 }, extratime: null, penalty: null }, ...overrides });
      const recent = final(8102, 2, { kickoff: "2026-10-09T06:00:00.000Z" });
      const existing = final(8103);
      await operation([existing]).run(fixtureSelection(8103));
      const first = operation([final(8101), recent, existing,
        catalogFixture(8104, { competitionId: 810, season: 2025, status: "NS" })], { store, now: CATALOG_NOW + 1000 });
      const request = catalogRequest(scope, CATALOG_NOW + 1000);
      const receipt = await first.importer.import(request);
      assert.equal(receipt.status, "complete");
      assert.equal(receipt.receivedCount, 4);
      assert.equal(receipt.importedCount, 3);
      assert.equal(receipt.changedFixtureIds.length, 2);
      assert.equal(await fixture(8104), null);
      assert.equal((await first.importer.import(request)).id, receipt.id);
      assert.equal(first.network.length, 1);

      const archived = await fixture(8101);
      const matched = await fixture(8103);
      for (const row of [archived, matched]) {
        const sealed = await firstDatabase.transaction(async (tx) => {
          const state = await tx.fixtureResultState.findUniqueOrThrow({ where: { fixtureId: row.id } });
          return storedFixtureResult(tx, row.id, state.resultId);
        });
        assert.equal(sealed.observedAt, CATALOG_NOW + 1000);
        assert.equal(sealed.regulation.verified, true);
        assert.equal(sealed.regulation.home, 2);
        assert.equal(sealed.fixtureVersion, row.dataVersion);
      }
      assert.equal(matched.retrievedAt.getTime(), CATALOG_NOW, "seeding a missing result does not rewrite the canonical fixture");
      await operation([final(8101, 5, { teams: { home: catalogTeam(8110, { name: "Historical alias" }), away: catalogTeam(8111) } })],
        { store, now: CATALOG_NOW + 2000 }).run(scope);
      assert.equal((await fixture(8101)).regulationHome, 2);
      assert.equal((await fixture(8101)).homeTeam.name, archived.homeTeam.name);
      assert.equal(await firstDatabase.query((client) => client.fixtureResult.count({ where: { fixtureId: archived.id } })), 1);

      const resultStore = createMysqlResultSyncStore({ database: firstDatabase, accountId: catalogHash("historical-polling"), lifecycle: {} });
      const tracked = await resultStore.tracked({ coverage: [{ competitionId: 810, season: 2025 }], approachMs: 900_000,
        activeWindowMs: 10_800_000, unresolved: [{ untilAgeMs: 7 * 86_400_000 }], corrections: [{ untilAgeMs: 3 * 86_400_000 }] }, CATALOG_NOW + 2000);
      assert.deepEqual(tracked.map((row) => row.externalId), [8102], "an old final with a fresh capture stays out of hosted polling");
    });

    await t.test("bounded live team history supplies sealed results to the local engine without AI", async () => {
      const store = createFootballCatalogStore(firstDatabase, { clock, sealTeamHistory: true });
      const competitionId = 890, homeId = 8910, awayId = 8911, day = 86_400_000;
      const scope = { kind: "fixtures", query: { teamId: homeId, from: "2026-08-01", to: "2026-10-09" } };
      const finals = Array.from({ length: 50 }, (_, index) => catalogFixture(8900 + index, {
        competitionId, homeId, awayId: index % 2 ? awayId : 8912,
        kickoff: new Date(CATALOG_NOW - (index + 2) * day).toISOString(), status: "FT",
        goals: { home: 2, away: 1 }, score: { fulltime: { home: 2, away: 1 } },
      }));
      await operation([finals[0]]).run(fixtureSelection(8900));
      const existingId = (await fixture(8900)).id;
      assert.equal(await firstDatabase.query((tx) => tx.fixtureResultState.findUnique({ where: { fixtureId: existingId } })), null);
      const imported = await operation(finals, { store, now: CATALOG_NOW + 1000 }).run(scope);
      assert.equal(imported.status, "complete");
      const unrelated = catalogFixture(8998, { competitionId, homeId, awayId, status: "FT",
        kickoff: new Date(CATALOG_NOW - day).toISOString(), goals: { home: 2, away: 1 } });
      await operation([unrelated], { store, now: CATALOG_NOW + 2000 }).run(scope);
      await operation(finals, { store, now: CATALOG_NOW + 3000 }).run(scope);
      const targetId = 8999;
      await operation([catalogFixture(targetId, { competitionId, homeId, awayId })], { store, now: CATALOG_NOW + 4000 }).run(fixtureSelection(targetId));
      const target = await fixture(targetId), cutoffAt = CATALOG_NOW + 60_001;
      const context = { fixtureId: target.id, fixtureVersion: target.dataVersion, externalFixtureId: targetId,
        home: { teamId: target.homeTeamId }, away: { teamId: target.awayTeamId },
        cutoffAt, analysisAt: cutoffAt, kickoffAt: target.kickoff.getTime() };
      const existing = await fixture(8900);
      const result = await firstDatabase.transaction(async (tx) => {
        const state = await tx.fixtureResultState.findUniqueOrThrow({ where: { fixtureId: existing.id } });
        return storedFixtureResult(tx, existing.id, state.resultId);
      });
      assert.equal(result.observedAt, CATALOG_NOW + 1000);
      assert.equal(existing.regulationVerifiedAt.getTime(), CATALOG_NOW);
      const unrelatedId = (await fixture(8998)).id;
      assert.equal(await firstDatabase.query((tx) => tx.fixtureResult.count({
        where: { fixtureId: { in: [...imported.fixtureIds, unrelatedId, target.id] } },
      })), 50);
      const ai = { aiStatus: "denied", aiReason: "unconfigured" };
      const engine = createLiveLocalEngine(firstDatabase);
      const expected = { context, evidenceHash: catalogHash("live-team-history"), pin: null, jobId: catalogHash("live-team-history-job") };
      assert.equal(await engine({ ...expected, context: { ...context, cutoffAt: CATALOG_NOW } }, ai, () => cutoffAt, () => {}), null);
      assert.equal(await engine({ ...expected, context: { ...context, cutoffAt: CATALOG_NOW + 5000 } }, ai, () => cutoffAt, () => {}), null,
        "results retrieved before the cutoff but recorded later do not enter the fit");
      const candidate = await engine(expected, ai, () => cutoffAt, () => {});
      assert.equal(candidate.audit.providerStatus, "not-requested");
      assert.equal(candidate.audit.aiReason, "unconfigured");
      assert.deepEqual(Object.values(candidate.markets).map((entry) => entry.market.source), Array(4).fill("local-engine"));
      assert.equal(candidate.markets["match-result"].provenance.sample.matches, 49,
        "a legacy backfilled already-known fixture lacks an attributable commit receipt");
    });

    await t.test("November replay pages include displaced occurrences and freeze the eligible result revisions at lock", async () => {
      const start = NOVEMBER_REPLAY_WINDOW.startInclusive, end = NOVEMBER_REPLAY_WINDOW.endExclusive;
      assert.equal(new Date(start).toISOString(), "2026-10-31T21:00:00.000Z");
      assert.equal(new Date(end).toISOString(), "2026-11-30T21:00:00.000Z");
      assert.equal(start, getDayBoundsInTimeZone("2026-11-01", "Africa/Kampala").startInclusive);
      assert.equal(end, getDayBoundsInTimeZone("2026-11-30", "Africa/Kampala").endExclusive);
      const hour = 3_600_000, day = 24 * hour, competitionId = 940, target = 9400, displaced = 9401,
        stale = 9402, outside = 9403, future = 9404;
      const playedAt = start + 2 * hour, cutoffAt = getPublicationDeadline(playedAt), auditedAt = Date.parse("2026-11-30T00:00:00Z");
      const providerFixture = (id, kickoff, status = "NS", changes = {}) => catalogFixture(id,
        { competitionId, kickoff: new Date(kickoff).toISOString(), status,
          ...(status === "FT" ? { goals: { home: 2, away: 1 }, score: { fulltime: { home: 2, away: 1 } } } : {}), ...changes });
      const ingest = async (id, kickoff, observedAt, status = "NS", changes = {}) => {
        const store = createFootballCatalogStore(firstDatabase, { clock: { now: () => observedAt + 250 } });
        await operation([providerFixture(id, kickoff, status, changes)], { store, now: observedAt }).run(fixtureSelection(id));
      };
      const historyObservation = start - day;
      const historyStore = createFootballCatalogStore(firstDatabase, { clock: { now: () => historyObservation + 250 }, sealTeamHistory: true });
      const past = Array.from({ length: 50 }, (_, index) => providerFixture(9450 + index, start - 70 * day + index * 6 * hour, "FT",
        { homeId: index % 2 ? 10 : 20, awayId: index % 2 ? 20 : 10 }));
      const history = await operation(past, { store: historyStore, now: historyObservation }).run({ kind: "fixtures",
        query: { teamId: 10, from: "2026-08-01", to: "2026-10-31" } });
      assert.equal(history.fixtureIds.length, 50);
      await ingest(target, playedAt, cutoffAt - hour);
      await ingest(displaced, start, start - hour);
      await ingest(displaced, start - day, start + day);
      await ingest(stale, playedAt, cutoffAt - 3 * hour);
      await ingest(outside, end, start);
      await ingest(future, end - hour, start);
      await ingest(target, playedAt, playedAt + 2 * hour, "FT");
      await ingest(stale, playedAt, playedAt + 2 * hour, "FT");
      // The catalog uses database-default creation clocks. Keep the synthetic
      // cohort at the recorded November audit clock when this suite runs later.
      await firstDatabase.query((tx) => tx.footballFixture.updateMany({ where: { provider: "api-football",
        externalId: { in: [target, displaced, stale, outside, future].map((id) => BigInt(id)) } },
      data: { createdAt: new Date(start - day) } }));

      const byScope = async (scope) => {
        const observed = [];
        for (let after; ; ) {
          const page = await readNovemberReplayPage(firstDatabase, { scope, after, limit: 2, auditedAt });
          if (page.length === 0) return observed.filter((row) => row.externalId >= 9400n && row.externalId <= 9404n);
          assert.ok(!after || page[0].kickoffAt > after.kickoffAt ||
            page[0].kickoffAt === after.kickoffAt && page[0].fixtureId > after.fixtureId,
          `${scope} advances past its exact kickoff and fixture cursor`);
          observed.push(...page);
          after = page.at(-1);
        }
      };
      const [canonical, moved, all] = await Promise.all([byScope("canonical"), byScope("displaced"), byScope("all")]);
      assert.deepEqual(canonical.map((row) => row.externalId).sort(), [9400n, 9402n, 9404n]);
      assert.deepEqual(moved.map((row) => [row.externalId, row.kickoffAt, row.applicable]), [[9401n, start, false]]);
      assert.equal(all.length, canonical.length + moved.length);
      assert.equal((await loadNovemberReplayEvidence(firstDatabase, moved[0], auditedAt)).reason, "displaced-occurrence");
      assert.equal((await loadNovemberReplayEvidence(firstDatabase, canonical.find((row) => row.externalId === 9402n), auditedAt)).reason,
        "schedule-stale-at-cutoff");
      assert.equal((await loadNovemberReplayEvidence(firstDatabase, canonical.find((row) => row.externalId === 9404n), auditedAt)).status, "prospective");
      const occurrence = canonical.find((row) => row.externalId === BigInt(target));
      const before = await loadNovemberReplayEvidence(firstDatabase, occurrence, auditedAt);
      assert.equal(before.status, "qualified", before.reason);
      assert.equal(before.cutoffAt, cutoffAt);
      assert.equal(before.forecast.forecastAt, cutoffAt - 1);
      assert.equal(before.historyMatches, 50);
      const earlierMembership = await readNovemberReplayTrainingMembership(firstDatabase, auditedAt);

      // This correction has a pre-lock provider observation, but its result revision was only committed after lock.
      const row = await fixture(9450);
      const original = await firstDatabase.query((tx) => tx.fixtureResultState.findUniqueOrThrow({ where: { fixtureId: row.id } }));
      assert.ok(before.evidenceReceiptIds.includes(original.resultId));
      await firstDatabase.transaction(async (tx) => {
        const version = row.dataVersion + 1n, observedAt = cutoffAt - 1000;
        await tx.footballFixture.update({ where: { id: row.id }, data: { regulationHome: 4, dataVersion: version } });
        const value = fixtureResultValue({ ...row, regulationHome: 4 }, { externalFixtureId: Number(row.externalId),
          reportedGoals: { home: 4, away: 1 }, extraTimeScore: { home: null, away: null }, penaltyScore: { home: null, away: null } });
        const id = await insertFixtureResult(tx, { fixtureId: row.id, fixtureVersion: version, previousId: original.resultId,
          observationId: catalogHash("post-cutoff-repair"), observedAt, providerUpdatedAt: null,
          regulationVerifiedAt: row.regulationVerifiedAt, value, contentHash: evidenceFingerprint(value) });
        await tx.predictionChangeEvent.create({ data: { fixtureId: row.id, version, fixtureResultId: id, kind: "fixture-result", at: new Date(cutoffAt + 1) } });
      });
      await ingest(9450, start + 10 * day, start + 5 * day, "NS", { competitionId: 941, homeId: 20, awayId: 30 });
      const after = await loadNovemberReplayEvidence(firstDatabase, occurrence, auditedAt);
      assert.deepEqual(after, before);
      const membership = await readNovemberReplayTrainingMembership(firstDatabase, auditedAt);
      const ids = membership.byCompetition.get(occurrence.competitionId);
      assert.ok(ids.includes(row.id), "membership retains a label after the fixture moves competitions");
      const evidenceUnderLock = (training) => firstDatabase.transaction((tx) =>
        loadNovemberReplayEvidenceInTransaction(tx, occurrence, auditedAt, training));
      const verified = await evidenceUnderLock();
      assert.deepEqual(verified, before);
      assert.deepEqual(await evidenceUnderLock(earlierMembership), verified, "a later catalog correction cannot remove a known candidate");
      assert.deepEqual(await evidenceUnderLock(membership), verified, "the same receipts, artifact and evidence hashes survive bounded membership");
      const absentIds = Array.from({ length: 8_001 }, (_, index) => `edfe0d10-0000-4000-8000-${String(index).padStart(12, "0")}`);
      const splitMembership = { ...membership, byCompetition: new Map([[occurrence.competitionId,
        [...ids.slice(0, 25), ...absentIds, ...ids.slice(25)]]]) };
      assert.deepEqual(await evidenceUnderLock(splitMembership), verified, "over 8,000 candidates retain the global label order and exact proof");
    });

    await t.test("historical partial receipts bypass the catalog lock and preserve duplicate and conflicting IDs", async () => {
      const scope = { kind: "fixtures", query: { competitionId: 812, season: 2025 } };
      const request = catalogRequest(scope), authority = syntheticAuthority();
      const final = (id, displayedHome = 2) => catalogFixture(id, { competitionId: 812, season: 2025,
        kickoff: "2025-10-09T06:00:00.000Z", status: "FT", goals: { home: displayedHome, away: 1 },
        score: { fulltime: { home: 2, away: 1 } } });
      const prepare = async (rows) => {
        const { adapter } = createSyntheticCatalogAdapter({ rows });
        return validateCatalogBatch(request, await adapter.evidence.fixtures(scope.query, request.bounds), authority, clock);
      };
      const batch = await prepare([final(8120), final(8121, 3)]);
      const conflicting = await prepare([final(8122), final(8123, 3)]);
      assert.equal(batch.status, "partial");
      const stores = [firstDatabase, secondDatabase].map((database) => createFootballCatalogStore(database, { clock, historicalResults: true }));
      const held = Promise.withResolvers(), release = Promise.withResolvers();
      const holder = firstDatabase.transaction(async (transaction) => {
        await lockCatalog(transaction);
        held.resolve();
        await release.promise;
      }, { timeout: 15_000 });
      try {
        await Promise.race([held.promise, holder]);
        const duplicateWrites = Promise.all(stores.map((store) => store.importBatch(batch, authority)));
        const receipts = await Promise.race([duplicateWrites, delay(4000, null, { ref: false })]);
        assert.ok(receipts, "receipt-only writes complete while the live catalog lock is held");
        assert.deepEqual(receipts[0], receipts[1]);
        assert.equal(receipts[0].fingerprint, batch.fingerprint);
        assert.equal(receipts[0].status, "partial");
        assert.equal(receipts[0].receivedCount, 2);
        assert.equal(receipts[0].importedCount, 0);
        assert.equal(receipts[0].rejectedCount, 1);
        assert.deepEqual(receipts[0].fixtureIds, []);
        assert.deepEqual(receipts[0].changedFixtureIds, []);
        assert.ok(receipts[0].reasons.includes("schema-error"));
        assert.equal(await fixture(8120), null);
        assert.equal(await fixture(8121), null);
        await assert.rejects(stores[0].importBatch(conflicting, authority), (error) => error.reason === "conflicting-import");
        assert.equal(await firstDatabase.query((client) => client.footballImport.count({ where: { id: request.id } })), 1);
      } finally {
        release.resolve();
        await holder;
      }
    });

    await t.test("concurrent repeated fixture imports keep one identity and one version per material change", async () => {
      const states = Array.from({ length: 6 }, (_, index) => operation([catalogFixture(3600,
        { homeId: 3601, awayId: 3602, competitionId: 360 })], { store: index % 2 ? firstStore : secondStore }));
      const results = await Promise.all(states.map((state) => state.run(fixtureSelection(3600))));
      const row = await fixture(3600);
      assert.equal(await firstDatabase.query((client) => client.footballFixture.count({ where: {
        provider: "api-football", externalId: 3600n } })), 1);
      assert.equal(row.dataVersion, 1n);
      assert.equal(await firstDatabase.query((client) => client.footballFixtureAudit.count({ where: { fixtureId: row.id } })), 1);
      assert.equal(new Set(results.flatMap((result) => result.fixtureIds)).size, 1);
      const older = operation([catalogFixture(3600, { homeId: 3601, awayId: 3602, competitionId: 360, status: "PST" })],
        { store: firstStore, now: CATALOG_NOW + 1000 });
      const newer = operation([catalogFixture(3600, { homeId: 3601, awayId: 3602, competitionId: 360, status: "NS",
        kickoff: "2026-10-10T12:00:00.000Z" })], { store: secondStore, now: CATALOG_NOW + 2000 });
      await Promise.all([older.run(fixtureSelection(3600)), newer.run(fixtureSelection(3600))]);
      const latest = await fixture(3600);
      assert.equal(latest.status, "scheduled");
      assert.equal(latest.kickoff.toISOString(), "2026-10-10T12:00:00.000Z");
      assert.ok(latest.dataVersion > row.dataVersion);
      const audits = await firstDatabase.query((client) => client.footballFixtureAudit.findMany({
        where: { fixtureId: row.id }, orderBy: { dataVersion: "asc" } }));
      assert.equal(new Set(audits.map((audit) => audit.dataVersion)).size, audits.length);
      assert.equal(audits.at(-1).dataVersion, latest.dataVersion);
    });

    await t.test("checksummed historical replay resumes by chunk without provider calls", async () => {
      const authority = syntheticAuthority(), source = createFootballHistorySource(firstDatabase);
      const store = createFootballCatalogStore(firstDatabase, { clock, historicalResults: true });
      const scores = { home: 1, away: 0 };
      const rows = Array.from({ length: 41 }, (_, index) => catalogFixture(12_000 + index, {
        competitionId: 1200, season: 2025, homeId: 1201, awayId: 1202,
        status: "FT", kickoff: "2025-10-01T21:30:00.000Z", goals: scores, score: { fulltime: scores, extratime: null, penalty: null },
      }));
      const state = createSyntheticCatalogAdapter({ rows });
      const selection = { kind: "fixtures", query: { competitionId: 1200, season: 2025, round: "Synthetic round 1" } };
      const request = catalogRequest(selection);
      const observation = await state.adapter.evidence.fixtures(selection.query, request.bounds);
      const [page] = observation.provenance;
      assert.equal(observation.status, "complete");
      await source.savePage({ endpoint: "fixtures", parameters: page.requestParameters, rows, retrievedAt: page.retrievedAt });
      const deferred = await store.deferImport(validateCatalogBatch(request, observation, authority, clock), authority);
      assert.equal(deferred.status, "partial");
      assert.equal(deferred.requestsDispatched, 1);
      const run = createFootballHistoryFixtureReplay(firstDatabase, authority, request.retentionEvidenceRef, clock);
      assert.deepEqual(await run(undefined, 1), { status: "partial", requests: 0, written: 1, imported: 40,
        completed: 0, pending: 1, unverified: 0, stopped: "chunk-budget" });
      assert.equal(await store.hasReplayedImport(request.id), false);
      assert.equal(await fixture(12_040), null);
      const committed = await fixture(12_000);
      assert.equal(committed.regulationHome, 1);
      assert.equal(committed.regulationVerifiedAt.getTime(), page.retrievedAt);

      const restarted = createFootballHistoryFixtureReplay(secondDatabase, authority, request.retentionEvidenceRef, clock);
      assert.deepEqual(await restarted(undefined, 1), { status: "complete", requests: 0, written: 1, imported: 1,
        completed: 1, pending: 0, unverified: 0, stopped: null });
      assert.equal(await store.hasReplayedImport(request.id), true);
      assert.deepEqual(await run(), { status: "complete", requests: 0, written: 0, imported: 0,
        completed: 0, pending: 0, unverified: 0, stopped: null });
      assert.equal(state.network.length, 1);
      assert.equal((await fixture(12_000)).dataVersion, committed.dataVersion);
      assert.equal((await store.findImport(request.id)).status, "partial");
      const receipts = await firstDatabase.query((client) => client.footballImport.findMany({
        where: { kind: "history-fixture-replay" }, orderBy: { sequence: "asc" },
      }));
      assert.deepEqual(receipts.map((row) => [row.status, row.receivedCount, row.importedCount, row.requestsDispatched]),
        [["partial", 40, 40, 0], ["partial", 1, 1, 0], ["complete", 41, 41, 0]]);
      assert.ok(receipts.every((row) => row.observedAt.getTime() === page.retrievedAt && row.provenance[0].fromCache));
    });

    await t.test("historical replay seeds the latest deferred score before earlier observations", async () => {
      const authority = syntheticAuthority(), source = createFootballHistorySource(firstDatabase);
      const store = createFootballCatalogStore(firstDatabase, { clock, historicalResults: true });
      const selection = { kind: "fixtures", query: { competitionId: 1220, season: 2025 } };
      for (const [observedAt, home] of [[CATALOG_NOW, 1], [CATALOG_NOW + 1000, 2]]) {
        const scores = { home, away: 0 };
        const row = catalogFixture(12_200, { competitionId: 1220, season: 2025, homeId: 1221, awayId: 1222,
          status: "FT", kickoff: "2025-10-01T21:30:00.000Z", goals: scores,
          score: { fulltime: scores, extratime: null, penalty: null } });
        const state = createSyntheticCatalogAdapter({ rows: [row] });
        state.clock.value = observedAt;
        const request = catalogRequest(selection, observedAt);
        const observation = await state.adapter.evidence.fixtures(selection.query, request.bounds);
        const [page] = observation.provenance;
        assert.equal(observation.status, "complete");
        await source.savePage({ endpoint: "fixtures", parameters: page.requestParameters, rows: [row], retrievedAt: page.retrievedAt });
        await store.deferImport(validateCatalogBatch(request, observation, authority, clock), authority);
      }
      const run = createFootballHistoryFixtureReplay(firstDatabase, authority, "synthetic-catalog-retention", clock);
      assert.equal((await run(undefined, 1)).pending, 1);
      assert.equal((await fixture(12_200)).regulationHome, 2);
      assert.equal((await fixture(12_200)).regulationVerifiedAt.getTime(), CATALOG_NOW + 1000);
      assert.equal((await run()).status, "complete");
      assert.equal((await fixture(12_200)).regulationHome, 2);
    });

    await t.test("historical replay withholds a deferred scope when its archived observation is ambiguous", async () => {
      const authority = syntheticAuthority(), source = createFootballHistorySource(firstDatabase);
      const store = createFootballCatalogStore(firstDatabase, { clock, historicalResults: true });
      const scores = { home: 1, away: 0 };
      const row = catalogFixture(12_100, { competitionId: 1210, season: 2025, homeId: 1211, awayId: 1212,
        status: "FT", kickoff: "2025-10-01T21:30:00.000Z", goals: scores, score: { fulltime: scores, extratime: null, penalty: null } });
      const state = createSyntheticCatalogAdapter({ rows: [row] });
      const selection = { kind: "fixtures", query: { competitionId: 1210, season: 2025 } };
      const request = catalogRequest(selection);
      const observation = await state.adapter.evidence.fixtures(selection.query, request.bounds);
      const [page] = observation.provenance;
      await store.deferImport(validateCatalogBatch(request, observation, authority, clock), authority);
      for (const archivedRow of [row, { ...row, league: { ...row.league, name: "Different synthetic name" } }]) {
        await source.savePage({ endpoint: "fixtures", parameters: page.requestParameters, rows: [archivedRow], retrievedAt: page.retrievedAt });
      }
      const run = createFootballHistoryFixtureReplay(firstDatabase, authority, request.retentionEvidenceRef, clock);
      assert.deepEqual(await run(), { status: "partial", requests: 0, written: 0, imported: 0,
        completed: 0, pending: 1, unverified: 1, stopped: null });
      assert.equal(await fixture(12_100), null);
      assert.equal(await store.hasReplayedImport(request.id), false);
    });

    await t.test("same names remain separate identities and historical aliases support case-insensitive search", async () => {
      const first = operation([{ team: catalogTeam(2200, { name: "Synthetic Shared Name" }) }]);
      const second = operation([{ team: catalogTeam(2201, { name: "Synthetic Shared Name" }) }]);
      await first.run({ kind: "teams", query: { teamId: 2200 } });
      await second.run({ kind: "teams", query: { teamId: 2201 } });
      const mappings = await firstDatabase.query((client) => client.footballTeamProvider.findMany({ where: { externalId: { in: [2200n, 2201n] } } }));
      assert.equal(new Set(mappings.map((mapping) => mapping.teamId)).size, 2);
      const renamed = operation([{ team: catalogTeam(2200, { name: "Synthetic Renamed Club" }) }], { now: CATALOG_NOW + 1000 });
      await renamed.run({ kind: "teams", query: { teamId: 2200 } });
      const historical = await firstStore.searchTeams("sYnThEtIc ShArEd NaMe", { limit: 10 });
      assert.equal(historical.length, 2);
      const current = await firstStore.searchTeams("SYNTHETIC RENAMED", { limit: 10 });
      assert.equal(current.length, 1);
      assert.equal(current[0].id, mappings.find((mapping) => mapping.externalId === 2200n).teamId);
    });

    await t.test("provider mapping uniqueness and fixture foreign keys hold at the database boundary", async () => {
      const known = await fixture(2000);
      await assert.rejects(firstDatabase.query((client) => client.footballTeamProvider.create({ data: {
        provider: "api-football", externalId: 2100n, teamId: known.homeTeamId, mappedAt: new Date(CATALOG_NOW) } })),
      (error) => error.name === "DatabaseOperationError" && error.code === "constraint");
      await assert.rejects(firstDatabase.query((client) => client.footballFixture.create({ data: {
        id: randomUUID(), provider: "api-football", externalId: 2999n, homeTeamId: randomUUID(),
        awayTeamId: known.awayTeamId, seasonId: known.seasonId, retrievedAt: new Date(CATALOG_NOW) } })),
      (error) => error.name === "DatabaseOperationError" && error.code === "constraint");
      await assert.rejects(firstDatabase.query((client) => client.footballFixture.update({ where: { id: known.id },
        data: { awayTeamId: known.homeTeamId } })), (error) => error.name === "DatabaseOperationError");
      await assert.rejects(firstDatabase.query((client) => client.footballFixture.update({ where: { id: known.id },
        data: { regulationHome: 1 } })), (error) => error.name === "DatabaseOperationError");
      assert.equal((await fixture(2000)).awayTeamId, known.awayTeamId);
    });

    await t.test("alternate team IDs need attributable proof and conflicting canonical mappings remain unresolved", async () => {
      const proposed = { externalId: 2210, candidateExternalId: 2200, evidenceRef: null,
        sourceRef: "synthetic-identity-observation", observedAt: CATALOG_NOW + 1000 };
      const pending = await firstStore.registerTeamMapping(proposed, syntheticAuthority(), "synthetic-catalog-retention");
      assert.equal(pending.status, "unresolved");
      assert.equal(await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2210n } } })), null);
      const authority = syntheticAuthority({ verifyMapping: (mapping) => mapping.evidenceRef === "synthetic-verified-alternate-id" });
      const resolved = await secondStore.registerTeamMapping({ ...proposed,
        evidenceRef: "synthetic-verified-alternate-id" }, authority, "synthetic-catalog-retention");
      assert.equal(resolved.status, "resolved");
      const target = await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2200n } } }));
      const linked = await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2210n } } }));
      assert.equal(linked.teamId, target.teamId);
      assert.equal(linked.evidenceRef, "synthetic-verified-alternate-id");
      await firstStore.registerTeamMapping({ ...proposed, observedAt: CATALOG_NOW + 2000 },
        syntheticAuthority(), "synthetic-catalog-retention");
      await secondStore.registerTeamMapping({ ...proposed, observedAt: CATALOG_NOW,
        evidenceRef: "synthetic-older-mapping-proof" }, syntheticAuthority({ verifyMapping: () => true }), "synthetic-catalog-retention");
      const retainedReview = await firstDatabase.query((client) => client.footballIdentityReview.findUnique({ where: {
        provider_externalId_candidateExternalId: { provider: "api-football", externalId: 2210n, candidateExternalId: 2200n } } }));
      assert.equal(retainedReview.status, "resolved");
      assert.equal(retainedReview.evidenceRef, "synthetic-verified-alternate-id");
      assert.equal(retainedReview.observedAt.getTime(), CATALOG_NOW + 1000);
      await assert.rejects(firstStore.registerTeamMapping({ ...proposed, observedAt: clock.now() + 1,
        evidenceRef: "synthetic-verified-alternate-id" }, authority, "synthetic-catalog-retention"));
      const retainedMapping = await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2210n } } }));
      assert.equal(retainedMapping.teamId, target.teamId);
      assert.equal(retainedMapping.evidenceRef, "synthetic-verified-alternate-id");
      const separate = await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2201n } } }));
      const conflict = await firstStore.registerTeamMapping({ ...proposed, externalId: 2201,
        evidenceRef: "synthetic-verified-alternate-id" }, authority, "synthetic-catalog-retention");
      assert.equal(conflict.status, "unresolved");
      const preserved = await firstDatabase.query((client) => client.footballTeamProvider.findUnique({ where: {
        provider_externalId: { provider: "api-football", externalId: 2201n } } }));
      assert.equal(preserved.teamId, separate.teamId);
      const reviews = await firstDatabase.query((client) => client.footballIdentityReview.findMany({ where: {
        externalId: { in: [2210n, 2201n] } } }));
      assert.equal(reviews.length, 2);
      assert.equal(reviews.find((review) => review.externalId === 2201n).status, "pending");
    });

    await t.test("mapping operation and retention revocation leave no alternate identity or private review writes", async () => {
      const mapping = { externalId: 3800, candidateExternalId: 2200, evidenceRef: "synthetic-verified-alternate-id",
        sourceRef: "synthetic-identity-observation", observedAt: CATALOG_NOW + 1000 };
      await assert.rejects(firstStore.registerTeamMapping(mapping, syntheticAuthority({ authorizeMapping() {
        throw Error("synthetic private mapping authorization refusal");
      } }), "synthetic-catalog-retention"));
      for (const [index, revokedGate] of ["operation", "retention"].entries()) {
        let allowed = true, retained = true;
        const externalId = 3801 + index;
        const authority = syntheticAuthority({
          authorizeMapping() { if (!allowed) throw Error("synthetic revoked mapping approval"); },
          verifyRetention: () => retained,
          verifyMapping() { if (revokedGate === "operation") allowed = false; else retained = false; return true; },
        });
        await assert.rejects(secondStore.registerTeamMapping({ ...mapping, externalId }, authority, "synthetic-catalog-retention"));
        assert.equal(await firstDatabase.query((client) => client.footballTeamProvider.count({ where: { externalId: BigInt(externalId) } })), 0);
        assert.equal(await firstDatabase.query((client) => client.footballIdentityReview.count({ where: { externalId: BigInt(externalId) } })), 0);
      }
      assert.equal(await firstDatabase.query((client) => client.footballIdentityReview.count({ where: { externalId: 3800n } })), 0);
    });

    await t.test("partial and failed responses preserve known fixtures and record bounded import evidence", async () => {
      const initial = operation([catalogFixture(2300, { homeId: 2301, awayId: 2302, status: "LIVE" })]);
      await initial.run(fixtureSelection(2300));
      const previous = await fixture(2300);
      const incomplete = catalogFixture(2300, { homeId: 2301, awayId: 2302,
        fixture: { id: 2300, date: null, timestamp: null, timezone: "UTC", status: null },
        teams: { home: catalogTeam(2301, { name: null, code: null, country: null, national: null, logo: null }),
          away: catalogTeam(2302, { name: null, code: null, country: null, national: null, logo: null }) } });
      const partial = operation([incomplete], { now: CATALOG_NOW + 1000,
        respond: (url) => catalogResponse(url, [incomplete, { fixture: { id: "malformed" } }]) });
      const partialResult = await partial.run(fixtureSelection(2300));
      assert.equal(partialResult.status, "partial");
      const retained = await fixture(2300);
      assert.equal(retained.kickoff.toISOString(), previous.kickoff.toISOString());
      assert.equal(retained.status, "live");
      assert.equal(retained.homeTeam.name, previous.homeTeam.name);
      assert.equal(retained.homeTeam.logoUrl, previous.homeTeam.logoUrl);
      const failed = operation([], { now: CATALOG_NOW + 2000,
        respond: () => new Response("synthetic outage", { status: 503 }) });
      const failedResult = await failed.run(fixtureSelection(2300));
      assert.equal(failedResult.status, "failed");
      const afterOutage = await fixture(2300);
      assert.equal(afterOutage.status, "live");
      assert.equal(afterOutage.dataVersion, retained.dataVersion);
      const imports = await firstDatabase.query((client) => client.footballImport.findMany({ where: {
        id: { in: [partialResult.id, failedResult.id] } } }));
      assert.equal(imports.length, 2);
      const serialized = JSON.stringify(imports, (_key, value) => typeof value === "bigint" ? value.toString() : value);
      assert.ok(!serialized.includes("synthetic-catalog-private-key"));
      assert.ok(!serialized.includes("synthetic outage"));
      assert.ok(imports.every((row) => !JSON.stringify(row.provenance).includes("dailyRemaining")));
    });

    await t.test("older observations cannot roll back reliable fixture or shared team data", async () => {
      const newer = operation([catalogFixture(2400, { homeId: 2401, awayId: 2402, status: "PST",
        teams: { home: catalogTeam(2401, { name: "Synthetic New Name" }), away: catalogTeam(2402) } })],
      { now: CATALOG_NOW + 3000 });
      await newer.run(fixtureSelection(2400));
      const current = await fixture(2400);
      const older = operation([catalogFixture(2400, { homeId: 2401, awayId: 2402, status: "NS" })], { now: CATALOG_NOW + 2000 });
      await older.run(fixtureSelection(2400));
      const after = await fixture(2400);
      assert.equal(after.status, "postponed");
      assert.equal(after.homeTeam.name, "Synthetic New Name");
      // A previously unseen, attributable historical alias may expand search
      // coverage even though stale observations cannot replace current values.
      assert.ok(after.dataVersion >= current.dataVersion);
    });

    await t.test("missing provider update times retain a known watermark that rejects later stale updates", async () => {
      const authority = syntheticAuthority();
      async function observation(retrievedAt, providerUpdatedAt, name, status) {
        const state = createSyntheticCatalogAdapter({ rows: [catalogFixture(3900, { homeId: 3901, awayId: 3902,
          status, teams: { home: catalogTeam(3901, { name }), away: catalogTeam(3902) } })] });
        state.clock.value = retrievedAt;
        const request = catalogRequest(fixtureSelection(3900), retrievedAt);
        // These timestamp fields are explicitly synthetic future contract
        // evidence. The current direct-v3 adapter truthfully reports them null.
        const result = structuredClone(await state.adapter.evidence.fixtures(request.selection.query, request.bounds));
        result.provenance[0].providerUpdatedAt = providerUpdatedAt;
        for (const row of result.data) {
          for (const source of [row.source, row.homeTeam.source, row.awayTeam.source, row.competition.source]) source.providerUpdatedAt = providerUpdatedAt;
        }
        return firstStore.importBatch(validateCatalogBatch(request, result, authority, { now: () => retrievedAt }), authority);
      }
      const knownUpdate = CATALOG_NOW - 1000;
      await observation(CATALOG_NOW, knownUpdate, "Synthetic Current Watermark Name", "PST");
      await observation(CATALOG_NOW + 1000, null, "Synthetic Current Watermark Name", "PST");
      const current = await fixture(3900);
      assert.equal(current.providerUpdatedAt.getTime(), knownUpdate);
      assert.equal(current.homeTeam.providerUpdatedAt.getTime(), knownUpdate);
      await observation(CATALOG_NOW + 2000, knownUpdate - 1000, "Synthetic Stale Provider Name", "NS");
      const retained = await fixture(3900);
      assert.equal(retained.status, "postponed");
      assert.equal(retained.homeTeam.name, "Synthetic Current Watermark Name");
      assert.equal(retained.providerUpdatedAt.getTime(), knownUpdate);
      assert.equal(retained.homeTeam.providerUpdatedAt.getTime(), knownUpdate);
    });

    await t.test("only complete trusted responses establish empty dates in their exact EAT query scope", async () => {
      const selected = { kind: "fixtures", query: { date: "2026-10-12", competitionId: 300, season: 2026 } };
      const wholeDate = { kind: "fixtures", query: { date: "2026-10-12" } };
      assert.equal((await firstStore.dateCoverage(selected)).state, "unknown");
      await operation([]).run(selected);
      const scoped = await firstStore.dateCoverage(selected);
      assert.equal(scoped.state, "complete-empty");
      assert.equal(scoped.providerReturnedEmpty, true);
      assert.equal(scoped.knownFixtureIds.length, 0);
      assert.equal((await firstStore.dateCoverage(wholeDate)).state, "unknown");
      await operation([]).run(wholeDate);
      assert.equal((await firstStore.dateCoverage(wholeDate)).state, "complete-empty");
      const partialDate = { kind: "fixtures", query: { date: "2026-10-13" } };
      await operation([], { respond: (url) => catalogResponse(url, [], { paging: { current: 1, total: 2 } }) }).run(partialDate);
      assert.ok(["partial", "failed"].includes((await firstStore.dateCoverage(partialDate)).state));
      const failedDate = { kind: "fixtures", query: { date: "2026-10-14" } };
      await operation([], { respond: () => new Response("synthetic outage", { status: 503 }) }).run(failedDate);
      assert.equal((await firstStore.dateCoverage(failedDate)).state, "failed");
    });

    await t.test("durable import sequence resolves equal observation and receipt times without ordering opaque IDs", async () => {
      const selected = { kind: "fixtures", query: { date: "2026-10-18" } };
      const completed = await operation([]).run(selected);
      const failed = await operation([], { respond: () => new Response("synthetic outage", { status: 503 }) }).run(selected);
      assert.equal(completed.observedAt, failed.observedAt);
      assert.equal(completed.recordedAt, failed.recordedAt);
      const coverage = await firstStore.dateCoverage(selected);
      assert.equal(coverage.state, "failed");
      assert.equal(coverage.importId, failed.id);
      assert.equal(coverage.lastCompleteImportId, completed.id);
    });

    await t.test("provider disappearance preserves stored schedules and reports a complete response without an empty catalog", async () => {
      const selected = { kind: "fixtures", query: { date: "2026-10-15", competitionId: 310, season: 2026 } };
      await operation([catalogFixture(3100, { homeId: 3101, awayId: 3102, competitionId: 310,
        kickoff: "2026-10-15T10:00:00.000Z", status: "LIVE" })]).run(selected);
      const known = await fixture(3100);
      await operation([], { now: CATALOG_NOW + 1000 }).run(selected);
      const retained = await fixture(3100);
      assert.equal(retained.status, "live");
      assert.equal(retained.dataVersion, known.dataVersion);
      const coverage = await firstStore.dateCoverage(selected);
      assert.equal(coverage.state, "complete");
      assert.equal(coverage.providerReturnedEmpty, true);
      assert.deepEqual(coverage.knownFixtureIds, [known.id]);
    });

    await t.test("round-filtered date coverage retains the exact scope of stored fixture membership", async () => {
      const broad = { kind: "fixtures", query: { date: "2026-10-17", competitionId: 370, season: 2026 } };
      const roundOne = { kind: "fixtures", query: { ...broad.query, round: "Synthetic round 1" } };
      const roundTwo = { kind: "fixtures", query: { ...broad.query, round: "Synthetic round 2" } };
      await operation([catalogFixture(3700, { homeId: 3701, awayId: 3702, competitionId: 370,
        kickoff: "2026-10-17T10:00:00.000Z" })]).run(broad);
      assert.equal((await firstStore.dateCoverage(roundOne)).state, "unknown");
      await operation([]).run(roundTwo);
      const empty = await firstStore.dateCoverage(roundTwo);
      assert.equal(empty.state, "complete-empty");
      assert.equal(empty.knownFixtureIds.length, 0);
      assert.equal((await firstStore.dateCoverage(broad)).knownFixtureIds.length, 1);
      const stored = await fixture(3700);
      assert.equal(stored.round, "Synthetic round 1");
    });

    await t.test("explicit verified known subsets remain degraded and retain their import proof", async () => {
      const selected = { kind: "fixtures", query: { date: "2026-10-16", competitionId: 320, season: 2026 } };
      const raw = catalogFixture(3200, { homeId: 3201, awayId: 3202, competitionId: 320,
        kickoff: "2026-10-16T10:00:00.000Z" });
      const state = operation([raw], { respond: (url) => catalogResponse(url, [raw, { fixture: { id: "malformed" } }]) });
      const result = await state.run(selected, { knownSubset: { fixtureIds: [3200], evidenceRef: "synthetic-known-subset" } });
      assert.equal(result.status, "degraded");
      const coverage = await firstStore.dateCoverage(selected);
      assert.equal(coverage.state, "degraded");
      assert.equal(coverage.providerReturnedEmpty, false);
      assert.ok(coverage.knownFixtureIds.includes((await fixture(3200)).id));
      const audit = await firstDatabase.query((client) => client.footballImport.findUnique({ where: { id: result.id } }));
      assert.equal(audit.subsetEvidenceRef, "synthetic-known-subset");
      assert.ok(audit.rejectedCount > 0);
    });

    await t.test("shared team name and approved remote logo updates advance referencing fixture versions once", async () => {
      const initial = operation([catalogFixture(2500, { homeId: 2501, awayId: 2502 })]);
      const other = operation([catalogFixture(2503, { homeId: 2502, awayId: 2501, competitionId: 250 })]);
      await initial.run(fixtureSelection(2500));
      await other.run(fixtureSelection(2503));
      const before = await Promise.all([fixture(2500), fixture(2503)]);
      const url = "https://media.api-sports.io/football/teams/synthetic-new.png";
      const canonicalTeamId = before[0].homeTeamId;
      let coordinations = 0;
      const coordinated = createFootballCatalogStore(firstDatabase, { clock,
        async coordinateFixtureMutation({ before: snapshot, apply }) {
          const previous = before.find((row) => row.id === snapshot.id);
          const previousTeam = snapshot.homeTeam.id === canonicalTeamId ? snapshot.homeTeam : snapshot.awayTeam;
          assert.equal(snapshot.dataVersion, previous.dataVersion);
          assert.equal(previousTeam.name, "Synthetic club 2501");
          assert.equal(previousTeam.logoUrl, "https://media.api-sports.io/football/teams/2501.png");
          const updated = await apply();
          const updatedTeam = updated.homeTeam.id === canonicalTeamId ? updated.homeTeam : updated.awayTeam;
          assert.equal(updatedTeam.name, "Synthetic Updated Team");
          assert.equal(updatedTeam.logoUrl, url);
          coordinations++;
        } });
      const update = operation([{ team: catalogTeam(2501, { name: "Synthetic Updated Team", logo: url }) }],
        { now: CATALOG_NOW + 1000, store: coordinated });
      const result = await update.run({ kind: "teams", query: { teamId: 2501 } });
      const after = await Promise.all([fixture(2500), fixture(2503)]);
      assert.equal(after[0].homeTeam.id, after[1].awayTeam.id);
      assert.equal(after[0].homeTeam.logoUrl, url);
      assert.equal(after[1].awayTeam.name, "Synthetic Updated Team");
      after.forEach((row, index) => assert.equal(row.dataVersion, before[index].dataVersion + 1n));
      assert.equal(update.network.length, 1);
      assert.equal(update.network[0].url.pathname, "/teams");
      const audits = await firstDatabase.query((client) => client.footballFixtureAudit.findMany({ where: { importId: result.id } }));
      assert.equal(audits.length, 2);
      assert.ok(audits.every((audit) => audit.dataVersion === after.find((row) => row.id === audit.fixtureId).dataVersion));
      assert.equal(coordinations, 2);
      for (const audit of audits) {
        const changes = audit.changes.sharedIdentity.teams.find((team) => team.id === canonicalTeamId);
        assert.deepEqual(changes.fields.name, { before: "Synthetic club 2501", after: "Synthetic Updated Team" });
        assert.deepEqual(changes.fields.logoUrl, {
          before: "https://media.api-sports.io/football/teams/2501.png", after: url });
        assert.ok(changes.aliasesAdded.some((alias) => alias.name === "Synthetic Updated Team" &&
          alias.normalizedSearch === "synthetic updated team" && alias.observedAt === CATALOG_NOW + 1000));
      }
      update.clock.value += 1000;
      const unchanged = await update.run({ kind: "teams", query: { teamId: 2501 } });
      assert.equal((await fixture(2500)).dataVersion, after[0].dataVersion);
      assert.equal(await firstDatabase.query((client) => client.footballFixtureAudit.count({ where: { importId: unchanged.id } })), 0);
      assert.equal(coordinations, 2);
    });

    await t.test("competition metadata and seasons remain reusable canonical records", async () => {
      const state = operation([catalogCompetition(260, 2026)]);
      await state.run({ kind: "competitions", query: { competitionId: 260, season: 2026 } });
      const next = operation([catalogCompetition(260, 2027)], { now: CATALOG_NOW + 1000 });
      await next.run({ kind: "competitions", query: { competitionId: 260, season: 2027 } });
      const mapping = await firstDatabase.query((client) => client.footballCompetitionProvider.findUnique({
        where: { provider_externalId: { provider: "api-football", externalId: 260n } },
        include: { competition: { include: { seasons: true } } } }));
      assert.deepEqual(mapping.competition.seasons.map((season) => season.year).sort(), [2026, 2027]);
      assert.equal(mapping.competition.logoUrl, "https://media.api-sports.io/football/leagues/260.png");
    });

    await t.test("country flags come from date syncs and the competitions catalog; null keeps them and a flag alone versions no fixture", async () => {
      const columns = await firstDatabase.query((client) => client.$queryRaw`SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH AS width, IS_NULLABLE
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'FootballCompetition' AND COLUMN_NAME = 'countryFlagUrl'`);
      assert.deepEqual(columns.map((column) => [column.DATA_TYPE, Number(column.width), column.IS_NULLABLE]), [["varchar", 2048, "YES"]]);
      const flag = "https://media.api-sports.io/flags/gb-eng.svg", other = "https://media.api-sports.io/flags/gb.svg";
      const raw = (id, league = {}) => catalogFixture(id, { competitionId: 290, homeId: 6900 + id % 10 * 2, awayId: 6901 + id % 10 * 2,
        league: { id: 290, name: "Synthetic competition 290", country: "Synthetic country", season: 2026, round: "Synthetic round 1", ...league } });
      const stored = async () => (await firstDatabase.query((client) => client.footballCompetitionProvider.findUnique({
        where: { provider_externalId: { provider: "api-football", externalId: 290n } }, include: { competition: true } }))).competition.countryFlagUrl;
      let now = CATALOG_NOW + 10_000;
      const sync = async (row, authority) => operation([row], { now: now += 1000, ...(authority ? { authority } : {}) }).run(fixtureSelection(row.fixture.id));
      await sync(raw(6911));
      assert.equal(await stored(), null, "a row without the key stores no flag");
      const versions = async () => (await Promise.all([fixture(6911), fixture(6912)])).map((row) => row?.dataVersion ?? null);
      await sync(raw(6912, { flag: null }));
      const before = await versions();
      const flagged = await sync(raw(6912, { flag }));
      assert.equal(await stored(), flag);
      assert.deepEqual(await versions(), before, "the flag alone bumps neither the synced fixture nor its sibling");
      assert.equal(await firstDatabase.query((client) => client.footballFixtureAudit.count({ where: { importId: flagged.id } })), 0);
      assert.equal((await firstStore.fixtureByProviderId(6911)).season.competition.countryFlagUrl, flag, "the catalog snapshot carries it");
      for (const value of [null, undefined, 7]) {
        await sync(raw(6911, { flag: value }));
        assert.equal(await stored(), flag, `a later ${String(value)} keeps the stored flag`);
      }
      // The competitions catalog (/leagues country.flag) updates it the same way.
      await operation([catalogCompetition(290, 2026, { country: { name: "Synthetic country", code: "GB", flag: other } })], { now: now += 1000 })
        .run({ kind: "competitions", query: { competitionId: 290, season: 2026 } });
      assert.equal(await stored(), other);
      // Beside a versioned change (the name) the flag change is audited with it.
      const beforeRename = await versions();
      const renamed = await sync(raw(6911, { flag, name: "Synthetic renamed competition 290" }));
      assert.deepEqual((await versions()).map((version, index) => version - beforeRename[index]), [1n, 1n]);
      const audits = await firstDatabase.query((client) => client.footballFixtureAudit.findMany({ where: { importId: renamed.id } }));
      assert.equal(audits.length, 2);
      for (const audit of audits) {
        const changes = audit.changes.sharedIdentity.competitions[0].fields;
        assert.deepEqual([changes.name.after, changes.countryFlagUrl], ["Synthetic renamed competition 290", { before: other, after: flag }]);
      }
      // Like a logo, a stored flag the rights verifier no longer approves is removed on the next fresh update.
      await sync(raw(6911, { flag }), syntheticAuthority({ verifyLogo: (url) => !url.includes("/flags/") }));
      assert.equal(await stored(), null);
      // The flag belongs to the country: a country change keeps no old flag, only one the same row brings.
      await sync(raw(6911, { flag }));
      assert.equal(await stored(), flag);
      await sync(raw(6911, { flag: null, country: "World" }));
      assert.equal(await stored(), null, "a new country without a flag shows none, never the previous country's flag");
      await sync(raw(6911, { flag: other, country: "Synthetic country" }));
      assert.equal(await stored(), other, "a country change with its own flag stores that flag");
      await sync(raw(6911, { flag: null }));
      assert.equal(await stored(), other, "an unchanged country still keeps its flag through a null");
    });

    await t.test("UTC instants and EAT dates agree across midnight and opaque fixture IDs remain unchanged", async () => {
      const state = operation([catalogFixture(2700, { homeId: 2701, awayId: 2702,
        kickoff: "2026-10-09T21:30:00.000Z" })]);
      await state.run(fixtureSelection(2700));
      const row = await fixture(2700);
      assert.equal(row.kickoff.toISOString(), "2026-10-09T21:30:00.000Z");
      assert.equal(row.eatDate.toISOString().slice(0, 10), "2026-10-10");
      const snapshot = await firstStore.fixtureByProviderId(2700);
      assert.equal(snapshot.id, row.id);
      assert.equal(snapshot.dataVersion, row.dataVersion);
    });

    await t.test("synthetic historical normalized instants reuse Kampala calendar offsets instead of today's three-hour offset", async () => {
      const kickoff = "1930-01-04T21:15:00.000Z";
      const state = createSyntheticCatalogAdapter({ rows: [catalogFixture(2703, { homeId: 2704, awayId: 2705 })] });
      const request = catalogRequest(fixtureSelection(2703));
      const result = structuredClone(await state.adapter.evidence.fixtures(request.selection.query, request.bounds));
      // The current direct-v3 adapter supports nonnegative epochs. This labeled
      // future contract observation tests only catalog/calendar compatibility.
      result.data[0].kickoff = Date.parse(kickoff);
      const authority = syntheticAuthority();
      await firstStore.importBatch(validateCatalogBatch(request, result, authority, { now: () => CATALOG_NOW }), authority);
      const row = await fixture(2703);
      assert.equal(row.kickoff.toISOString(), kickoff);
      assert.equal(row.eatDate.toISOString().slice(0, 10), getReportingDate(Date.parse(kickoff)));
      assert.equal(row.eatDate.toISOString().slice(0, 10), "1930-01-04");
    });

    await t.test("verified regulation scores remain distinct from extra-time and shootout totals", async () => {
      const raw = catalogFixture(3300, { homeId: 3301, awayId: 3302, status: "PEN",
        goals: { home: 7, away: 6 }, score: { fulltime: { home: 2, away: 1 },
          extratime: { home: 4, away: 4 }, penalty: { home: 7, away: 6 } } });
      await operation([raw]).run(fixtureSelection(3300));
      const verified = await fixture(3300);
      assert.equal(verified.status, "finished-penalties");
      assert.equal(verified.regulationHome, 2);
      assert.equal(verified.regulationAway, 1);
      assert.ok(verified.regulationEvidenceRef);
      assert.ok(verified.regulationVerifiedAt instanceof Date);
      raw.score.fulltime = null;
      await operation([raw], { now: CATALOG_NOW + 1000 }).run(fixtureSelection(3300));
      const retained = await fixture(3300);
      assert.equal(retained.regulationHome, 2);
      assert.equal(retained.regulationAway, 1);
      assert.equal(retained.dataVersion, verified.dataVersion);
      const unverified = operation([catalogFixture(3304, { homeId: 3301, awayId: 3302, status: "AET",
        goals: { home: 4, away: 3 }, score: { fulltime: { home: 1, away: 1 },
          extratime: { home: 4, away: 3 }, penalty: null } })], { verifyRegulationScore: () => false });
      await unverified.run(fixtureSelection(3304));
      const unknown = await fixture(3304);
      assert.equal(unknown.regulationHome, null);
      assert.equal(unknown.regulationAway, null);
    });

    await t.test("coordinated material changes share one transaction and coordinator failure rolls back catalog and audit writes", async () => {
      const initial = operation([catalogFixture(3400, { homeId: 3401, awayId: 3402 })]);
      await initial.run(fixtureSelection(3400));
      const before = await fixture(3400);
      let entered = 0;
      const coordinated = createFootballCatalogStore(firstDatabase, { clock,
        async coordinateFixtureMutation({ transaction, before: snapshot, apply }) {
          entered++;
          assert.equal(snapshot.id, before.id);
          assert.equal(snapshot.dataVersion, before.dataVersion);
          assert.ok(transaction.footballFixture);
          await apply();
          throw Error("synthetic coordinator rollback");
        } });
      const attempt = operation([catalogFixture(3400, { homeId: 3401, awayId: 3402, status: "PST" })],
        { store: coordinated, now: CATALOG_NOW + 1000 });
      const id = randomUUID();
      await assert.rejects(attempt.run(fixtureSelection(3400), { id }));
      assert.equal(entered, 1);
      const after = await fixture(3400);
      assert.equal(after.status, before.status);
      assert.equal(after.dataVersion, before.dataVersion);
      assert.equal(await firstDatabase.query((client) => client.footballImport.count({ where: { id } })), 0);
      assert.equal(await firstDatabase.query((client) => client.footballFixtureAudit.count({ where: { importId: id } })), 0);
      let committed = 0;
      const working = createFootballCatalogStore(secondDatabase, { clock,
        async coordinateFixtureMutation({ transaction, before: snapshot, apply }) {
          assert.equal(snapshot.id, before.id);
          const updated = await apply();
          const durable = await transaction.footballFixture.findUnique({ where: { id: before.id } });
          assert.equal(durable.dataVersion, updated.dataVersion);
          assert.equal(durable.status, "postponed");
          committed++;
        } });
      await operation([catalogFixture(3400, { homeId: 3401, awayId: 3402, status: "PST" })],
        { store: working, now: CATALOG_NOW + 1000 }).run(fixtureSelection(3400));
      assert.equal(committed, 1);
      assert.equal((await fixture(3400)).dataVersion, before.dataVersion + 1n);
    });

    await t.test("fixture transaction boundaries serialize later services and versions remain exact beyond JavaScript safe integers", async () => {
      await operation([catalogFixture(3500, { homeId: 3501, awayId: 3502 })]).run(fixtureSelection(3500));
      const before = await fixture(3500);
      const large = 9_007_199_254_740_993n;
      await firstDatabase.query((client) => client.footballFixture.update({ where: { id: before.id }, data: { dataVersion: large } }));
      let releaseFirst, firstEntered;
      const firstReady = new Promise((resolve) => { firstEntered = resolve; });
      const firstRelease = new Promise((resolve) => { releaseFirst = resolve; });
      const order = [];
      const first = firstStore.withFixtureTransaction(before.id, async (transaction, snapshot) => {
        assert.equal(snapshot.dataVersion, large);
        order.push("first-enter"); firstEntered();
        await firstRelease;
        await transaction.footballFixture.update({ where: { id: before.id }, data: { elapsedMinutes: 1 } });
        order.push("first-exit");
      });
      await firstReady;
      const second = secondStore.withFixtureTransaction(before.id, async (_transaction, snapshot) => {
        order.push("second-enter");
        assert.equal(snapshot.elapsedMinutes, 1);
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.deepEqual(order, ["first-enter"]);
      releaseFirst();
      await Promise.all([first, second]);
      assert.deepEqual(order, ["first-enter", "first-exit", "second-enter"]);
      await operation([catalogFixture(3500, { homeId: 3501, awayId: 3502, status: "PST" })],
        { now: CATALOG_NOW + 1000 }).run(fixtureSelection(3500));
      assert.equal((await fixture(3500)).dataVersion, large + 1n);
      assert.equal((await firstStore.fixtureByProviderId(3500)).dataVersion, large + 1n);
    });

    await t.test("unawaited, repeated and omitted coordinated mutations roll back durable imports", async () => {
      const before = await fixture(3400);
      const coordinators = [
        async ({ apply }) => { void apply(); throw Error("synthetic unawaited coordinator failure"); },
        async ({ apply }) => { await apply(); await apply(); },
        async () => {},
      ];
      for (const coordinateFixtureMutation of coordinators) {
        const store = createFootballCatalogStore(firstDatabase, { clock, coordinateFixtureMutation });
        const state = operation([catalogFixture(3400, { homeId: 3401, awayId: 3402, status: "LIVE" })],
          { store, now: CATALOG_NOW + 2000 });
        const id = randomUUID();
        await assert.rejects(state.run(fixtureSelection(3400), { id }));
        const after = await fixture(3400);
        assert.equal(after.status, before.status);
        assert.equal(after.dataVersion, before.dataVersion);
        assert.equal(await firstDatabase.query((client) => client.footballImport.count({ where: { id } })), 0);
        assert.equal(await firstDatabase.query((client) => client.footballFixtureAudit.count({ where: { importId: id } })), 0);
      }
    });

    await t.test("safe provider identities beyond 32 bits persist exactly through the existing adapter contract", async () => {
      const externalId = 9_007_199_254_740_991;
      const homeId = 4_294_967_300, awayId = 4_294_967_301, competitionId = 4_294_967_302;
      await operation([catalogFixture(externalId, { homeId, awayId, competitionId })]).run(fixtureSelection(externalId));
      const stored = await fixture(externalId);
      assert.equal(stored.externalId, BigInt(externalId));
      const snapshot = await firstStore.fixtureByProviderId(externalId);
      assert.equal(snapshot.externalId, externalId);
      assert.equal(await firstDatabase.query((client) => client.footballTeamProvider.count({ where: {
        externalId: { in: [BigInt(homeId), BigInt(awayId)] } } })), 2);
    });

    await t.test("an import ID cannot be reused for a different provider selection", async () => {
      const state = operation([catalogFixture(2800, { homeId: 2801, awayId: 2802 })]);
      const id = randomUUID();
      await state.run(fixtureSelection(2800), { id });
      await assert.rejects(state.run(fixtureSelection(2803), { id }));
      assert.equal(state.network.length, 1);
      assert.equal(await firstDatabase.query((client) => client.footballImport.count({ where: { id } })), 1);
    });

    await t.test("the store accepts only frozen batches produced by the validated provider boundary", async () => {
      const state = createSyntheticCatalogAdapter({ rows: [catalogFixture(4000, { homeId: 4001, awayId: 4002 })] });
      const request = catalogRequest(fixtureSelection(4000));
      const result = await state.adapter.evidence.fixtures(request.selection.query, request.bounds);
      const authority = syntheticAuthority();
      const batch = validateCatalogBatch(request, result, authority, { now: () => CATALOG_NOW });
      assert.ok(Object.isFrozen(batch));
      assert.ok(Object.isFrozen(batch.rows.fixtures[0]));
      await assert.rejects(firstStore.importBatch(structuredClone(batch), authority));
      await assert.rejects(firstStore.importBatch(batch, syntheticAuthority({ verifyObservation: () => false })),
        (error) => error.name === "CatalogInputError" && error.reason === "invalid-result");
      assert.equal(await fixture(4000), null);
      assert.equal(await firstStore.findImport(request.id), null);
      await firstStore.importBatch(batch, authority);
      assert.ok(await fixture(4000));
    });

    await t.test("retention and observation authority are checked before provider I/O and before durable writes", async () => {
      const denied = operation([catalogFixture(2900, { homeId: 2901, awayId: 2902 })],
        { authority: syntheticAuthority({ verifyRetention: () => false }) });
      await assert.rejects(denied.run(fixtureSelection(2900)));
      assert.equal(denied.network.length, 0);
      assert.equal(await fixture(2900), null);
      let retained = true;
      const revoked = operation([catalogFixture(2910, { homeId: 2911, awayId: 2912 })], {
        authority: syntheticAuthority({ verifyRetention: () => retained }),
        respond(url) { retained = false; return catalogResponse(url, [catalogFixture(2910, { homeId: 2911, awayId: 2912 })]); } });
      await assert.rejects(revoked.run(fixtureSelection(2910)));
      assert.equal(revoked.network.length, 1);
      assert.equal(await fixture(2910), null);
      const untrusted = operation([catalogFixture(2920, { homeId: 2921, awayId: 2922 })],
        { authority: syntheticAuthority({ verifyObservation: () => false }) });
      await assert.rejects(untrusted.run(fixtureSelection(2920)),
        (error) => error.name === "CatalogInputError" && error.reason === "unverified-observation");
      assert.equal(await fixture(2920), null);
    });

    await t.test("historical details start on the Kampala date, cross older dates and resume durable gaps without requesting resolved fixtures", async () => {
      const competitionId = 68_300, homeId = 68_301, awayId = 68_302;
      const match = (id, kickoff) => {
        const row = catalogFixture(id, { kickoff, competitionId, homeId, awayId, status: "FT", goals: { home: 1, away: 0 },
          score: { fulltime: { home: 1, away: 0 }, extratime: null, penalty: null },
          events: [{ time: { elapsed: 18, extra: null }, team: { id: homeId }, player: { name: "Synthetic scorer" },
            type: "Goal", detail: "Normal Goal" }],
          statistics: [homeId, awayId].map((id) => ({ team: { id }, statistics: [{ type: "Corner Kicks", value: 1 }] })),
          lineups: [homeId, awayId].map((id) => ({ team: { id }, formation: "4-4-2",
            startXI: [{ player: { id, name: `Synthetic player ${id}`, number: 1, pos: "G", grid: "1:1" } }] })),
          players: [homeId, awayId].map((id) => ({ team: { id },
            players: [{ player: { id }, statistics: [{ games: { minutes: 90 } }] }] })),
        });
        row.fixture.referee = "Synthetic referee";
        return row;
      };
      const today = match(68_314, "2026-10-09T02:00:00Z");
      const gap = match(68_313, "2026-10-08T21:00:00Z");
      const yesterday = match(68_312, "2026-10-08T20:59:59Z");
      const older = match(68_311, "2026-10-07T02:00:00Z");
      const retainedCard = { time: { elapsed: 12, extra: null }, team: { id: homeId }, type: "Card", detail: "Yellow Card" };
      older.events.unshift(retainedCard);
      for (const row of [older, yesterday, gap, today]) {
        const receipt = await operation([row]).run(fixtureSelection(row.fixture.id));
        assert.equal(receipt.status, "complete");
        const canonical = await fixture(row.fixture.id);
        assert.equal(canonical.status, "finished-regulation");
        assert.ok(canonical.regulationVerifiedAt, "detail candidates require verified regulation proof");
      }
      const { id: olderId } = await fixture(older.fixture.id);
      const observedAt = new Date(CATALOG_NOW - 60_000);
      await firstDatabase.transaction(async (tx) => {
        await tx.fixtureFacts.create({ data: { fixtureId: olderId, providerFixtureId: BigInt(older.fixture.id),
          referee: older.fixture.referee, statistics: older.statistics, lineups: older.lineups, playerStatistics: older.players,
          events: [retainedCard], eventsHash: evidenceFingerprint([retainedCard]), eventsRetrievedAt: observedAt,
          infoRetrievedAt: observedAt, statisticsRetrievedAt: observedAt, detailsRetrievedAt: observedAt, updatedAt: observedAt } });
        await tx.footballHistoryDetailState.create({ data: { fixtureId: olderId, checkedAt: observedAt, nextCheckAt: null,
          state: { version: 1, attempts: 1, observations: 1, reservation: null,
            sections: { info: "available", events: "available", statistics: "available", lineups: "available", players: "available" } } } });
      });

      let now = CATALOG_NOW;
      const provider = resultProvider({ now: () => now }, { rows: [older, yesterday, today] });
      const start = () => createFootballHistoryDetails({ database: firstDatabase, adapter: provider.adapter.evidence,
        competitionIds: [competitionId], batchSize: 2, now: () => now, providerDayEndsAt: () => CATALOG_NOW + 60 * 60_000 });
      const windows = [];
      const report = ({ newestDate, oldestDate }) => windows.push([newestDate, oldestDate]);
      const requested = () => provider.network.map(({ url }) => url.searchParams.get("ids") ?? url.searchParams.get("id"));
      const first = await start()({ maxRequests: 2 }, report);
      assert.deepEqual(requested(), ["68313-68314", "68311-68312"], JSON.stringify(first));
      assert.deepEqual(windows, [["2026-10-09", "2026-10-09"], ["2026-10-08", "2026-10-07"]]);
      assert.equal(first.completed, 3);
      assert.equal(first.coverage.temporarilyFailed, 1);
      assert.equal(first.coverage.nextCheckAt, new Date(CATALOG_NOW + 15 * 60_000).toISOString());
      const repaired = await firstDatabase.query((tx) => tx.footballHistoryDetailState.findUniqueOrThrow({ where: { fixtureId: olderId } }));
      assert.equal(repaired.state.sections.events, "available");
      assert.equal(repaired.state.attempts, 2);
      const repairedFacts = await firstDatabase.query((tx) => tx.fixtureFacts.findUniqueOrThrow({ where: { fixtureId: olderId } }));
      assert.deepEqual(repairedFacts.events, older.events);
      assert.equal(repairedFacts.eventsRetrievedAt.getTime(), CATALOG_NOW);
      assert.equal(repairedFacts.statisticsRetrievedAt.getTime(), observedAt.getTime());

      provider.state.rows.push(gap);
      now += 14 * 60_000;
      assert.equal((await start()({ maxRequests: 1 })).requests, 0);
      now += 60_000;
      const recovered = await start()({ maxRequests: 2 }, report);
      assert.deepEqual(requested(), ["68313-68314", "68311-68312", "68313"]);
      assert.deepEqual(windows.at(-1), ["2026-10-09", "2026-10-09"]);
      assert.equal(recovered.fullyCovered, true);
      assert.equal(recovered.coverage.storedComplete, 4);
      assert.equal((await start()({ maxRequests: 1 })).requests, 0);
    });

    await t.test("bounded audit retention runs with table-scoped reads and delete access", async () => {
      const fixtureId = 148_001;
      const importNow = Date.parse("2024-01-15T08:00:00.000Z");
      const oldStore = createFootballCatalogStore(firstDatabase, { clock: { now: () => importNow }, historicalResults: true });
      await operation([catalogFixture(fixtureId, {
        competitionId: 14_800, season: 2023, homeId: 148_010, awayId: 148_011,
        kickoff: "2023-12-15T12:00:00.000Z", status: "FT", goals: { home: 1, away: 0 },
        score: { fulltime: { home: 1, away: 0 }, extratime: null, penalty: null },
      })], { store: oldStore, now: importNow }).run({ kind: "fixtures",
        query: { competitionId: 14_800, season: 2023 } });
      const stored = await fixture(fixtureId);
      assert.ok(stored);
      const before = await retentionDatabase.query((tx) => tx.footballFixtureAudit.count({ where: { fixtureId: stored.id } }));
      assert.equal(before, 1);

      const reconcile = createFootballFixtureAuditRetention(retentionDatabase, 10);
      let cleanup = { deleted: 0, complete: false }, totalDeleted = 0, attempts = 0;
      while (!cleanup.complete && attempts < 10) {
        cleanup = await reconcile(CATALOG_NOW + 60_000);
        totalDeleted += cleanup.deleted;
        attempts++;
      }
      assert.equal(cleanup.complete, true);
      assert.ok(totalDeleted >= before);
      assert.equal(await firstDatabase.query((tx) => tx.footballFixtureAudit.count({ where: { fixtureId: stored.id } })), 0);
    });
  } finally {
    try { await Promise.all(databases.map((database) => database.disconnect())); }
    finally { await instance.stop(); }
  }
});
