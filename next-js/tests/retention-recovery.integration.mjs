import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Writable } from "node:stream";
import test from "node:test";
import { sha256 } from "../src/server/backup/backup-contract.mjs";
import { backupText, decryptBackup, sealBackup, verifyBackup } from "../src/server/backup/backup-crypto.mjs";
import { createMysqlPublicCacheStore } from "../src/server/cache/mysql-public-cache.ts";
import { parseRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { createDatabase } from "../src/server/database/client.ts";
import { estimateLocalGoals } from "../src/server/intelligence/local-goals-model.ts";
import { intelligenceFixture, intelligenceHistory, INTELLIGENCE_DAY } from "./helpers/intelligence-fixtures.mjs";
import { withIsolatedMariaDb } from "./helpers/isolated-mariadb.mjs";
import { jobTestEnvironment } from "./helpers/job-fixtures.mjs";

async function seedCache(source) {
  const migration = await readFile(new URL("../prisma/migrations/20261009183000_public_response_cache/migration.sql", import.meta.url), "utf8");
  const tables = migration.match(/^CREATE TABLE Public\w+ \([\s\S]*?ENGINE=InnoDB;/gmu);
  assert.equal(tables?.length, 3);
  await source.executeAdmin(tables.join("\n").replaceAll("utf8mb4_0900_ai_ci", "utf8mb4_unicode_ci"));
  await source.executeAdmin(`
    INSERT INTO PublicCacheTag VALUES ('global:catalog', 1);
    INSERT INTO PublicCacheInvalidation (tag,generation,at) VALUES ('global:catalog', 1, UTC_TIMESTAMP(3));
    INSERT INTO PublicResponseCache VALUES
      (REPEAT('a',64),'{}','{"expired":1}',UTC_TIMESTAMP(3)-INTERVAL 2 DAY,UTC_TIMESTAMP(3)-INTERVAL 1 DAY),
      (REPEAT('b',64),'{}','{"expired":2}',UTC_TIMESTAMP(3)-INTERVAL 1 DAY,UTC_TIMESTAMP(3)),
      (REPEAT('c',64),'{}','{"live":true}',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3)+INTERVAL 1 DAY)
  `);
}

async function verifyCacheCleanup(target) {
  const password = randomBytes(24).toString("hex");
  await target.executeAdmin(`
    CREATE USER 'cache_test'@'127.0.0.1' IDENTIFIED BY '${password}';
    GRANT SELECT, DELETE ON goal_hint_test.PublicResponseCache TO 'cache_test'@'127.0.0.1';
    GRANT SELECT ON goal_hint_test.PublicCacheTag TO 'cache_test'@'127.0.0.1';
    GRANT SELECT, UPDATE (acknowledgedAt) ON goal_hint_test.PublicCacheInvalidation TO 'cache_test'@'127.0.0.1';
  `);
  const db = createDatabase(parseRuntimePolicy(jobTestEnvironment(
    `mysql://cache_test:${password}@127.0.0.1:${target.port}/goal_hint_test`)));
  try {
    const cache = createMysqlPublicCacheStore(db);
    const count = () => db.query(tx => tx.publicResponseCache.count());
    assert.equal(await count(), 3);
    // Simulate a process failure after both writes but before the transaction commits.
    let beforeRollback;
    const interrupted = createMysqlPublicCacheStore({
      transaction: (run, options) => db.transaction(async tx => {
        beforeRollback = await run(tx);
        throw new Error("simulated interruption");
      }, options),
    });
    await assert.rejects(interrupted.reconcile(1));
    assert.deepEqual(beforeRollback, { acknowledged: 1, removed: 1 });
    assert.equal(await count(), 3);
    assert.deepEqual(await cache.reconcile(1), { acknowledged: 1, removed: 1 });
    assert.deepEqual(await cache.reconcile(1), { acknowledged: 0, removed: 1 });
    assert.deepEqual(await cache.reconcile(1), { acknowledged: 0, removed: 0 });
    assert.equal(await count(), 1);
    assert.deepEqual((await cache.lookup("c".repeat(64), [])).value, { live: true });
    const [record] = await db.query(tx => tx.publicCacheInvalidation.findMany());
    assert.ok(record.acknowledgedAt && record.generation === 1n && record.tag === "global:catalog");
    assert.equal(await db.query(tx => tx.publicCacheInvalidation.count()), 1);
    assert.equal((await db.query(tx => tx.publicCacheTag.findUnique({ where: { tag: record.tag } }))).generation, 1n);
  } finally { await db.disconnect(); }
}

// Reproduce the currently effective simple guards. Later compound replacements must never be flattened.
async function tipsterGuards() {
  const guards = new Map();
  for (const migration of ["20261216150000_tipster_slips", "20261217120000_tipster_public_identity",
    "20261218190000_canonical_slip_controls"]) {
    const sql = await readFile(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), "utf8");
    const trigger = /^CREATE TRIGGER (\w+) BEFORE (UPDATE|DELETE) ON ((?:Retired)?Tipster\w+) FOR EACH ROW\s+([^\r\n]+)/gmu;
    for (const [statement, name, event, table, body] of sql.matchAll(trigger)) {
      guards.delete(name);
      if (/^SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '[A-Za-z -]+';$/u.test(body)) {
        guards.set(name, { statement, table, event });
      }
    }
  }
  assert.equal(guards.size, 13);
  return [...guards.values()];
}

// The rehearsal checks the recovery mechanism on synthetic rows. No hosted artifact or credential is accepted.
test("MariaDB encrypted recovery preserves old replay inputs, guards and newer corrections in isolation", { timeout: 120_000 }, async t => {
  const binary = process.env.MARIADB_TEST_SERVER_BINARY;
  if (!binary) return t.skip("Requires the portable Windows MariaDB 11.4 test distribution.");
  const fixture = intelligenceFixture(), history = intelligenceHistory(760);
  const replay = { ...fixture, kickoffAt: fixture.kickoffAt - 30 * INTELLIGENCE_DAY,
    forecastAt: fixture.forecastAt - 30 * INTELLIGENCE_DAY };
  const expected = [fixture, replay].map(f => estimateLocalGoals({ fixture: f, history }));
  assert.ok(expected.every(result => result.status === "estimated"));
  await withIsolatedMariaDb(binary, async source => {
    await source.executeAdmin(`
      CREATE TABLE Fixture (id VARCHAR(64) PRIMARY KEY, kickoff BIGINT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE Receipt (id VARCHAR(64) PRIMARY KEY, fixtureId VARCHAR(64) NOT NULL, body JSON NOT NULL,
        FOREIGN KEY (fixtureId) REFERENCES Fixture(id)) ENGINE=InnoDB;
      CREATE TRIGGER receipt_guard BEFORE UPDATE ON Receipt FOR EACH ROW
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='immutable receipt';
      CREATE TABLE MigrationLedger (versionNo INT PRIMARY KEY, digest CHAR(64) NOT NULL) ENGINE=InnoDB;
      INSERT INTO MigrationLedger VALUES (1, SHA2('synthetic-v1',256));
      INSERT INTO Fixture VALUES ${history.map(row => `('${row.fixtureId}',${row.kickoffAt})`).join(",")};
      INSERT INTO Receipt VALUES ${history.map(row =>
        `('${row.fixtureId}','${row.fixtureId}',0x${Buffer.from(JSON.stringify(row)).toString("hex")})`).join(",")};
    `);
    const guards = await tipsterGuards();
    for (const table of new Set(guards.map(guard => guard.table))) {
      await source.executeAdmin(`CREATE TABLE ${table} (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO ${table} VALUES (1)`);
    }
    // The MariaDB CLI terminates simple statements before sending them to the server.
    for (const { statement } of guards) await source.executeAdmin(statement.slice(0, -1));
    await seedCache(source);
    const bytes = await source.snapshot();
    const file = join(source.directory, "synthetic.ghb");
    const key = randomBytes(32), options = { key, keyRef: "synthetic-restore" };
    const metadata = { rows: history.length, digest: sha256(bytes) };
    await sealBackup(file, backupText(bytes), { ...options, metadata });
    assert.deepEqual(await verifyBackup(file, options), metadata);
    const chunks = [];
    await decryptBackup(file, options, new Writable({ write(chunk, _enc, done) { chunks.push(chunk); done(); } }));
    const sql = Buffer.concat(chunks);
    assert.equal(sha256(sql), metadata.digest);
    // A later committed receipt belongs only to the source. A restore must never rewind it.
    await source.executeAdmin("INSERT INTO Receipt VALUES ('later','synthetic-history-0',JSON_OBJECT('corrected',true))");
    await withIsolatedMariaDb(binary, async target => {
      assert.notEqual(target.port, source.port);
      await target.restoreFresh(sql);
      await assert.rejects(target.restoreFresh(sql), /Fresh target required/u);
      await verifyCacheCleanup(target);
      const rows = await target.executeAdmin("SELECT CAST(r.body AS CHAR) AS receipt FROM Receipt r JOIN Fixture f ON r.fixtureId=f.id ORDER BY f.kickoff, f.id");
      const restored = rows.map(row => JSON.parse(row.receipt));
      assert.deepEqual(restored, history);
      assert.deepEqual([fixture, replay].map(f => estimateLocalGoals({ fixture: f, history: restored })), expected);
      for (const { event, table } of guards) {
        const attempt = event === "UPDATE" ? `UPDATE ${table} SET id=2` : `DELETE FROM ${table}`;
        await assert.rejects(target.executeAdmin(attempt), error => error.sqlState === "45000");
      }
      const [ledger] = await target.executeAdmin("SELECT digest FROM MigrationLedger WHERE versionNo=1");
      assert.equal(ledger.digest, sha256("synthetic-v1"));
      await assert.rejects(target.executeAdmin("UPDATE Receipt SET body='{}' WHERE id='synthetic-history-0'"),
        error => error.sqlState === "45000");
      await assert.rejects(target.executeAdmin("INSERT INTO Receipt VALUES ('orphan','missing','{}')"),
        error => error.errno === 1452);
    });
    const [latest] = await source.executeAdmin("SELECT COUNT(*) AS n FROM Receipt WHERE id='later'");
    assert.equal(Number(latest.n), 1);
    const [cache] = await source.executeAdmin("SELECT COUNT(*) AS n FROM PublicResponseCache");
    assert.equal(Number(cache.n), 3);
  });
});
