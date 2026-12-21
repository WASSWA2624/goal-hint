import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { privateToolEnvironment } from "../src/server/backup/mysql-tools.mjs";
import { Prisma } from "../src/server/generated/prisma/client.ts";
import { parseRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { createReadOnlyDatabase } from "../src/server/database/client.ts";
import { measureDatabaseStorage } from "../src/server/database/storage.ts";
import { inspectRetention, parseRetentionInspection } from "../src/server/football/retention-inspection.ts";
import { withIsolatedMariaDb } from "./helpers/isolated-mariadb.mjs";
import { MysqlServerUnavailableError, startIsolatedMysql } from "./helpers/mysql-instance.mjs";

async function verify(instance, engine) {
  const password = randomBytes(24).toString("hex");
  const id = (n) => `abcabcab-fabc-4abc-8abc-${String(n).padStart(12, "0")}`;
  const job = "a".repeat(64);
  await instance.executeAdmin(`
    CREATE TABLE FootballFixture (id CHAR(36) PRIMARY KEY, kickoff DATETIME(3), status VARCHAR(32), INDEX FootballFixture_kickoff_idx(kickoff));
    CREATE TABLE FixtureLifecycleState (fixtureId CHAR(36) PRIMARY KEY, issue VARCHAR(128));
    CREATE TABLE FixtureResultState (fixtureId CHAR(36) PRIMARY KEY, resultId CHAR(64), nextCheckAt DATETIME(3));
    CREATE TABLE TipsterSlipSelection (fixtureId CHAR(36), INDEX TipsterSlipSelection_fixtureId_idx(fixtureId));
    CREATE TABLE PublishedSlipLeg (fixtureId CHAR(36), INDEX PublishedSlipLeg_fixtureId_idx(fixtureId));
    CREATE TABLE PredictionCycle (fixtureId CHAR(36), INDEX PredictionCycle_fixtureId_creationKey_key(fixtureId));
    CREATE TABLE PredictionSet (id CHAR(36) PRIMARY KEY, fixtureId CHAR(36), candidateJson JSON,
      INDEX PredictionSet_fixtureId_fixtureRevision_key(fixtureId));
    CREATE TABLE ImpliedMarketResultEvidence (fixtureId CHAR(36), INDEX ImpliedMarketResultEvidence_result_idx(fixtureId));
    CREATE TABLE IntelligenceShadowState (fixtureId CHAR(36) PRIMARY KEY);
    CREATE TABLE NovemberReplayProjection (fixtureId CHAR(36) PRIMARY KEY);
    CREATE TABLE DurableJob (id CHAR(64) PRIMARY KEY, finishedAt DATETIME(3), state VARCHAR(16), ownerId CHAR(64),
      leaseExpiresAt DATETIME(3), attemptDeadlineAt DATETIME(3), INDEX DurableJob_finishedAt_idx(finishedAt));
    CREATE TABLE PredictionRefreshIntent (jobId CHAR(64) PRIMARY KEY, body JSON);
    CREATE TABLE PredictionRefreshOutcome (jobId CHAR(64) PRIMARY KEY);
    INSERT INTO FootballFixture VALUES ${Array.from({ length: 27 }, (_, n) =>
      `('${id(n)}','2020-02-29 21:00:00.123','finished-regulation')`).join(",")},
      ('${id(27)}',NULL,'unknown'), ('${id(28)}',UTC_TIMESTAMP(3),'live');
    INSERT INTO FootballFixture VALUES ${Array.from({ length: 200 }, (_, n) =>
      `('${id(30 + n)}',${n % 2 ? "NULL" : "UTC_TIMESTAMP(3) + INTERVAL 1 DAY"},'scheduled')`).join(",")};
    INSERT INTO FixtureResultState SELECT id, REPEAT('d',64), NULL FROM FootballFixture;
    INSERT INTO TipsterSlipSelection VALUES ('${id(0)}');
    INSERT INTO PredictionSet VALUES ('${id(1)}','${id(1)}', JSON_OBJECT('secret','never-return'));
    INSERT INTO FixtureLifecycleState VALUES ('${id(2)}','disputed');
    INSERT INTO DurableJob VALUES ('${job}', UTC_TIMESTAMP(3) - INTERVAL 1 DAY,'succeeded',NULL,NULL,NULL);
    INSERT INTO DurableJob VALUES ${Array.from({ length: 80 }, (_, n) =>
      `('${"b" + String(n).padStart(63,"0")}',${n < 26 ? "UTC_TIMESTAMP(3) - INTERVAL 1 DAY" : "NULL"},'succeeded',NULL,NULL,NULL)`).join(",")};
    INSERT INTO PredictionRefreshIntent VALUES ('${job}',JSON_OBJECT('secret','never-return'));
    INSERT INTO PredictionRefreshOutcome VALUES ('${job}');
    CREATE USER 'inspection'@'127.0.0.1' IDENTIFIED BY '${password}';
    GRANT SELECT ON goal_hint_test.* TO 'inspection'@'127.0.0.1';
  `);
  const env = { NODE_ENV: "test", GOAL_HINT_OPERATION_SCOPE: "disabled",
    GOAL_HINT_DATABASE_ENABLED: "true", GOAL_HINT_HISTORY_IMPORT_ENABLED: "false",
    TEST_DATABASE_URL: `mysql://inspection:${password}@127.0.0.1:${instance.port}/goal_hint_test`,
    GOAL_HINT_DATABASE_CONNECTION_MODE: "direct", GOAL_HINT_DATABASE_TLS_MODE: "disabled", GOAL_HINT_DATABASE_POOL_LIMIT: "1",
    GOAL_HINT_DATABASE_CONNECT_TIMEOUT_MS: "1000", GOAL_HINT_DATABASE_ACQUIRE_TIMEOUT_MS: "2000" };
  const db = createReadOnlyDatabase(parseRuntimePolicy(env));
  try {
    const plans = [];
    const traced = { transaction: (run, options) => db.transaction(tx => run({
      $executeRaw: tx.$executeRaw.bind(tx),
      async $queryRaw(query, ...values) {
        if (query.sql?.includes("ORDER BY")) {
          const [plan] = await tx.$queryRaw(Prisma.sql`EXPLAIN ${query}`);
          plans.push({ key: plan.key, type: plan.type, extra: plan.Extra });
        }
        return tx.$queryRaw(query, ...values);
      },
    }), options) };
    const inspect = (...args) => inspectRetention(traced, parseRetentionInspection(args), "inspection");
    const settings = () => db.query(async tx => (engine === "mariadb"
      ? await tx.$queryRaw`SELECT @@SESSION.max_statement_time AS seconds, @@SESSION.tx_read_only AS ro`
      : await tx.$queryRaw`SELECT @@SESSION.max_execution_time AS ms, @@SESSION.transaction_read_only AS ro`)[0]);
    const before = await settings();
    assert.equal(Number(before.ro), 1);
    const storage = await measureDatabaseStorage(db, 1);
    assert.equal(storage.engine, engine);
    assert.equal(storage.tables.find(x => x.table.toLowerCase() === "predictionset").sample.rows, 1);
    const preflight = await inspect("--preflight", "isolated", "daily");
    assert.equal(preflight.writesEnabled, false);
    assert.equal(preflight.fixtures, undefined);
    const first = await inspect("--preview", "isolated", "daily");
    assert.equal(first.fixtures.coverage, "partial");
    assert.equal(first.fixtures.retained, 3);
    assert.deepEqual(first.fixtures.missingChecks, []);
    assert.equal(first.fixtures.reasons["retain:tipster"], 1);
    assert.equal(first.fixtures.reasons["retain:prediction"], 1);
    assert.equal(first.fixtures.reasons["retain:dispute"], 1);
    assert.equal(first.fixtures.deferred, 22);
    assert.equal(first.jobs.deferred, 1);
    assert.equal(first.jobs.retained, 24);
    assert.equal(first.jobs.coverage, "partial");
    const jobsTail = await inspect("--preview", "isolated", "daily", "--after-job", first.jobs.next);
    assert.equal(jobsTail.jobs.inspected, 2);
    assert.equal(jobsTail.jobs.next, null);
    assert.ok(first.jobs.serializedIntentBytes > 0);
    assert.equal(first.jobs.eligible + first.fixtures.eligible, 0);
    assert.ok(!JSON.stringify([first, storage]).includes("never-return"));
    assert.deepEqual((await inspect("--preview", "isolated", "minute")).fixtures, first.fixtures);
    const last = await inspect("--preview", "isolated", "minute", "--after-fixture", first.fixtures.next);
    assert.equal(last.jobs, undefined);
    assert.equal(last.fixtures.inspected, 2);
    assert.equal(last.fixtures.coverage, "range-end");
    assert.equal(last.fixtures.next, null);
    assert.deepEqual(await settings(), before);
    assert.deepEqual(plans.map(plan => plan.key), ["FootballFixture_kickoff_idx", "DurableJob_finishedAt_idx",
      "FootballFixture_kickoff_idx", "DurableJob_finishedAt_idx", "FootballFixture_kickoff_idx", "FootballFixture_kickoff_idx"]);
    for (const plan of plans) {
      assert.equal(plan.type, "range", JSON.stringify(plans));
      assert.doesNotMatch(plan.extra, /filesort|temporary/iu);
    }
    const stdout = execFileSync(process.execPath, ["--conditions=react-server", "src/workers/football-history-retention.ts",
      "--preview", "isolated", "daily"], { env: { ...privateToolEnvironment(), ...env }, windowsHide: true,
      encoding: "utf8", timeout: 30_000 });
    assert.deepEqual(JSON.parse(stdout).fixtures, first.fixtures);
    assert.ok(!stdout.includes(password) && !stdout.includes("never-return"));

    // Recreate the production visibility boundary on the disposable instance.
    const tables = ["FootballFixture", "FixtureLifecycleState", "FixtureResultState", "PredictionCycle", "PredictionSet",
      "PublishedSlipLeg", "ImpliedMarketResultEvidence", "NovemberReplayProjection", "IntelligenceShadowState",
      "DurableJob", "PredictionRefreshIntent", "PredictionRefreshOutcome"];
    await instance.executeAdmin(`
      CREATE USER 'limited_inspection'@'127.0.0.1' IDENTIFIED BY '${password}';
      ${tables.map(name => `GRANT SELECT ON goal_hint_test.${name} TO 'limited_inspection'@'127.0.0.1';`).join("\n")}
    `);
    const limited = createReadOnlyDatabase(parseRuntimePolicy({ ...env,
      TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace("mysql://inspection:", "mysql://limited_inspection:") }));
    try {
      const partial = await inspectRetention(limited, parseRetentionInspection(["--preview", "isolated", "daily"]), "limited_inspection");
      assert.deepEqual(partial.fixtures.missingChecks, ["tipster-selections"]);
      assert.equal(partial.fixtures.reasons["defer:tipster-unverified"], 23);
      assert.equal(partial.fixtures.eligible, 0);
      assert.equal(partial.fixtures.retained, 2);
      assert.deepEqual(partial.jobs, first.jobs);
    } finally { await limited.disconnect(); }
  } finally { await db.disconnect(); }
}

test("retention previews on isolated MariaDB 11.4 with SELECT-only grants", { timeout: 120_000 }, async (t) => {
  if (!process.env.MARIADB_TEST_SERVER_BINARY) return t.skip("Set MARIADB_TEST_SERVER_BINARY to portable Windows 11.4 mariadbd.exe.");
  await withIsolatedMariaDb(process.env.MARIADB_TEST_SERVER_BINARY, instance => verify(instance, "mariadb"));
});

test("retention previews on isolated MySQL with SELECT-only grants", { timeout: 120_000 }, async (t) => {
  let instance;
  try { instance = await startIsolatedMysql(); }
  catch (error) {
    if (error instanceof MysqlServerUnavailableError) return t.skip(error.message);
    throw error;
  }
  try { await verify(instance, "mysql"); }
  finally { await instance.stop(); }
});
