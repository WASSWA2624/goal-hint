import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import mariadb from "mariadb";
import { inspectPreMatchForecastJobs } from "../src/server/live/pre-match-batch-runtime.ts";
import { completedBatchFixtureFilter } from "../src/server/slips/slip-cohort.ts";
import { MysqlServerUnavailableError, startIsolatedMysql } from "./helpers/mysql-instance.mjs";

test("daily readiness requires prices while discovery includes linked unpriced forecasts on MySQL", { timeout: 180_000 }, async t => {
  let instance, connection, publisher;
  try { instance = await startIsolatedMysql(); }
  catch (error) { if (!(error instanceof MysqlServerUnavailableError)) throw error; t.skip(error.message); return; }
  try {
    connection = await mariadb.createConnection({ host: "127.0.0.1", port: instance.port, user: "root", database: instance.databaseName,
      multipleStatements: true });
    await connection.query(`
      CREATE TABLE RunFixture (runId VARCHAR(36), fixtureId VARCHAR(36), cycleId VARCHAR(36), jobId VARCHAR(36));
      CREATE TABLE DurableJob (id VARCHAR(36), refreshRunId VARCHAR(36), refreshFixtureId VARCHAR(36), refreshCycleId VARCHAR(36), state VARCHAR(16), finishedAt DATETIME(3));
      CREATE TABLE FootballFixture (id VARCHAR(36), activeCycleId VARCHAR(36), kickoff DATETIME(3));
      CREATE TABLE PredictionCycle (id VARCHAR(36), fixtureId VARCHAR(36), currentSetId VARCHAR(36));
      CREATE TABLE PredictionSet (id VARCHAR(36), runId VARCHAR(36), jobId VARCHAR(36));
      CREATE TABLE FixtureOddsState (fixtureId VARCHAR(36), withdrawnAt DATETIME(3));
      CREATE TABLE ProviderOddsSnapshot (fixtureId VARCHAR(36), retrievedAt DATETIME(3), retainUntil DATETIME(3));
      INSERT INTO RunFixture VALUES ('run','f1','c1','j1'),('run','f2','c2','j2');
      INSERT INTO DurableJob VALUES ('j1','run','f1','c1','succeeded',NULL),('j2','run','f2','c2','failed',NULL);
      INSERT INTO FootballFixture VALUES ('f1','c1',UTC_TIMESTAMP()+INTERVAL 1 DAY),('f2','c2',UTC_TIMESTAMP()+INTERVAL 1 DAY);
      INSERT INTO PredictionCycle VALUES ('c1','f1','p1'),('c2','f2','p2');
      INSERT INTO PredictionSet VALUES ('p1','run','j1'),('p2','run','j2');
      INSERT INTO FixtureOddsState VALUES ('f1',NULL),('f2',NULL);
      INSERT INTO ProviderOddsSnapshot VALUES ('f1',UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL 2 DAY),('f2',UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL 2 DAY);`);
    await connection.query("CREATE USER 'staged_reader'@'127.0.0.1'");
    const grants = await readFile(new URL("../docs/deployment/staged-best-slip-grants.sql", import.meta.url), "utf8");
    for (const table of ["DurableJob", "RunFixture"]) {
      const grant = grants.split(/\r?\n/u).find(line => line.startsWith("GRANT SELECT (") && line.includes(".`" + table + "`"));
      assert.ok(grant);
      await connection.query(grant.replace("goal_hint_db", instance.databaseName).replace("'goal_hint_slips'@'worker-host'", "'staged_reader'@'127.0.0.1'"));
    }
    for (const table of ["FootballFixture", "PredictionCycle", "PredictionSet", "FixtureOddsState", "ProviderOddsSnapshot"])
      await connection.query(`GRANT SELECT ON \`${instance.databaseName}\`.\`${table}\` TO 'staged_reader'@'127.0.0.1'`);
    publisher = await mariadb.createConnection({ host: "127.0.0.1", port: instance.port, user: "staged_reader", database: instance.databaseName });
    const database = { query: operation => operation({ $queryRaw: (parts, ...values) => publisher.query(parts.join("?"), values) }) };
    const inspect = () => inspectPreMatchForecastJobs(database, "run", 2);
    const discover = async (catalogue = false) => {
      const filter = completedBatchFixtureFilter("run", catalogue);
      const rows = await publisher.query(`SELECT f.id FROM FootballFixture f JOIN PredictionCycle c ON c.id=f.activeCycleId
        JOIN PredictionSet rp ON rp.id=c.currentSetId WHERE rp.runId=? ${filter.sql} ORDER BY f.id`, ["run", ...filter.values]);
      return rows.map(row => row.id);
    };
    assert.deepEqual(await inspect(), { runId: "run", total: 2, terminal: 2, ready: 1 });
    assert.deepEqual(await inspectPreMatchForecastJobs(database, "run"), await inspect());
    assert.deepEqual(await discover(), ["f1"]);
    await connection.query("UPDATE DurableJob SET state='succeeded' WHERE id='j2'");
    await connection.query("UPDATE FixtureOddsState SET withdrawnAt=UTC_TIMESTAMP(3) WHERE fixtureId='f2'");
    assert.equal((await inspect()).ready, 1);
    await connection.query("UPDATE FixtureOddsState SET withdrawnAt=NULL WHERE fixtureId='f2'");
    await connection.query("DELETE FROM ProviderOddsSnapshot WHERE fixtureId='f2'");
    assert.equal((await inspect()).ready, 1);
    assert.deepEqual(await discover(), ["f1"]);
    assert.deepEqual(await discover(true), ["f1", "f2"]);
    await connection.query("INSERT INTO ProviderOddsSnapshot VALUES ('f2',UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL 2 DAY)");
    assert.equal((await inspect()).ready, 2);
    assert.deepEqual(await discover(), ["f1", "f2"]);
    await connection.query("UPDATE PredictionSet SET jobId='j1' WHERE id='p2'");
    assert.equal((await inspect()).ready, 1);
    assert.deepEqual(await discover(), ["f1"]);
    await connection.query("UPDATE PredictionSet SET jobId='j2' WHERE id='p2'");
    await connection.query("UPDATE PredictionSet SET runId='other' WHERE id='p2'");
    assert.equal((await inspect()).ready, 1);
    assert.deepEqual(await discover(), ["f1"]);
  } finally { await publisher?.end(); await connection?.end(); await instance.stop(); }
});
