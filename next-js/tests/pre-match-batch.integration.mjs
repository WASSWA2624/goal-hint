import assert from "node:assert/strict";
import test from "node:test";
import mariadb from "mariadb";
import { inspectPreMatchForecastJobs } from "../src/server/live/pre-match-batch-runtime.ts";
import { MysqlServerUnavailableError, startIsolatedMysql } from "./helpers/mysql-instance.mjs";

test("daily discovery waits for every saved forecast and attached price on MySQL", { timeout: 180_000 }, async t => {
  let instance, connection;
  try { instance = await startIsolatedMysql(); }
  catch (error) { if (!(error instanceof MysqlServerUnavailableError)) throw error; t.skip(error.message); return; }
  try {
    connection = await mariadb.createConnection({ host: "127.0.0.1", port: instance.port, user: "root", database: instance.databaseName,
      multipleStatements: true });
    await connection.query(`
      CREATE TABLE RunFixture (runId VARCHAR(36), fixtureId VARCHAR(36), cycleId VARCHAR(36), jobId VARCHAR(36));
      CREATE TABLE DurableJob (id VARCHAR(36), refreshRunId VARCHAR(36), refreshFixtureId VARCHAR(36), refreshCycleId VARCHAR(36), state VARCHAR(16));
      CREATE TABLE FootballFixture (id VARCHAR(36), activeCycleId VARCHAR(36));
      CREATE TABLE PredictionCycle (id VARCHAR(36), fixtureId VARCHAR(36), currentSetId VARCHAR(36));
      CREATE TABLE PredictionSet (id VARCHAR(36), runId VARCHAR(36));
      CREATE TABLE FixtureOddsState (fixtureId VARCHAR(36), withdrawnAt DATETIME(3));
      CREATE TABLE FixtureOddsPrice (fixtureId VARCHAR(36), snapshotId VARCHAR(36), priceDecimal DECIMAL(10,4));
      INSERT INTO RunFixture VALUES ('run','f1','c1','j1'),('run','f2','c2','j2');
      INSERT INTO DurableJob VALUES ('j1','run','f1','c1','succeeded'),('j2','run','f2','c2','failed');
      INSERT INTO FootballFixture VALUES ('f1','c1'),('f2','c2');
      INSERT INTO PredictionCycle VALUES ('c1','f1','p1'),('c2','f2','p2');
      INSERT INTO PredictionSet VALUES ('p1','run'),('p2','run');
      INSERT INTO FixtureOddsState VALUES ('f1',NULL),('f2',NULL);
      INSERT INTO FixtureOddsPrice VALUES ('f1','s1',2),('f2','s2',2);`);
    const database = { query: operation => operation({ $queryRaw: (parts, ...values) => connection.query(parts.join("?"), values) }) };
    const inspect = () => inspectPreMatchForecastJobs(database, "run", 2);
    assert.deepEqual(await inspect(), { runId: "run", total: 2, terminal: 2, ready: 1 });
    await connection.query("UPDATE DurableJob SET state='succeeded' WHERE id='j2'");
    await connection.query("UPDATE FixtureOddsState SET withdrawnAt=UTC_TIMESTAMP(3) WHERE fixtureId='f2'");
    assert.equal((await inspect()).ready, 1);
    await connection.query("UPDATE FixtureOddsState SET withdrawnAt=NULL WHERE fixtureId='f2'");
    await connection.query("DELETE FROM FixtureOddsPrice WHERE fixtureId='f2'");
    assert.equal((await inspect()).ready, 1);
    await connection.query("INSERT INTO FixtureOddsPrice VALUES ('f2','s2',2)");
    assert.equal((await inspect()).ready, 2);
    await connection.query("UPDATE PredictionSet SET runId='other' WHERE id='p2'");
    assert.equal((await inspect()).ready, 1);
  } finally { await connection?.end(); await instance.stop(); }
});
