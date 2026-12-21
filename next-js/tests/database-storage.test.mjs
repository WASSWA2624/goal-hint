import assert from "node:assert/strict";
import test from "node:test";
import { measureDatabaseStorage, databaseStorageReport, storageHealthFromReport, StorageMeasurementError } from "../src/server/database/storage.ts";
import { storageMeasurementSchema } from "../src/server/database/storage-contract.ts";
import { approvedStorageHealth } from "../src/server/monitoring/monitoring-storage.ts";
import { evaluateMonitoring } from "../src/server/monitoring/monitoring-rules.ts";
import { monitoringPolicy, monitoringSnapshot, MONITOR_NOW, memoryMonitoring } from "./helpers/monitoring-fixtures.mjs";

const databaseKey = "a".repeat(64);
function fixture({ rows, sample, maria = false, metadataError = false, sampleError = false } = {}) {
  const queries = [], executions = [];
  const database = { async transaction(run, options) {
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 1000, timeout: 30_000 });
    return run({ async $queryRaw(query) {
      const sql = query.sql ?? query.join("?"); queries.push({ sql, values: query.values ?? [] });
      if (sql.includes("UTC_TIMESTAMP")) return [{ at: new Date(MONITOR_NOW), version: maria ? "11.4.4-MariaDB" : "8.4.1" }];
      if (sql.includes("databaseKey")) return [maria ? { databaseKey } : { databaseKey, cacheSeconds: 86400n }];
      if (sql.includes("@@SESSION.max_statement_time")) return [{ value: 1.25 }];
      if (sql.includes("information_schema.TABLES")) {
        if (metadataError) throw new Error("private mysql://credential diagnostic");
        return (rows ?? [{ tableName: "PredictionSet", engine: "InnoDB", dataBytes: 16_384n, indexBytes: 32_768n, estimatedRows: 99n, estimatedAverageRowBytes: 180n },
          { tableName: "MemberAccount", engine: "InnoDB", dataBytes: 16_384n, indexBytes: 16_384n, estimatedRows: 4n, estimatedAverageRowBytes: 400n }]).map(row => ({ internalFreeBytes: 1024n, ...row }));
      }
      if (sampleError) throw new Error("private JSON body and SQL diagnostic");
      return sample ?? [{ rowCount: 2n, jsonBytes: 150n, maximumJsonBytes: 100n }];
    }, async $executeRaw(query, ...values) { executions.push({ sql: query.join("?"), values }); return 0; } });
  } };
  return { database, queries, executions };
}

test("storage inspection reads current-schema allocation and bounded aggregate payload sizes without returning records", async () => {
  const f = fixture(), result = await measureDatabaseStorage(f.database, 25);
  assert.equal(result.allocatedBytes, 81_920); assert.equal(result.dataBytes, 32_768); assert.equal(result.indexBytes, 49_152);
  const prediction = result.tables[0];
  assert.equal(prediction.estimatedRows, 99); assert.equal(prediction.estimatedAverageRowBytes, 180);
  assert.deepEqual(prediction.sample, { state: "measured", rows: 2, jsonBytes: 150, maximumJsonBytes: 100, averageJsonBytes: 75 });
  assert.equal(result.tables[1].sample, null, "member rows are never sampled");
  assert.equal(result.statsCacheSeconds, 0); assert.equal(result.databaseKey, databaseKey);
  assert.ok(f.queries[2].sql.includes("TABLE_SCHEMA = DATABASE()"));
  assert.ok(f.queries[2].sql.includes("TABLE_TYPE = 'BASE TABLE'"));
  assert.match(f.queries[2].sql, /LIMIT 513/u);
  assert.match(f.queries[3].sql, /JSON_STORAGE_SIZE\(`candidateJson`\).*FROM `PredictionSet`/su);
  assert.deepEqual(f.queries[3].values, [25]);
  assert.equal(f.queries.length, 4); assert.equal(f.executions.length, 2);
  assert.match(f.executions[0].sql, /SET SESSION information_schema_stats_expiry = 0/u);
  assert.deepEqual(f.executions[1].values, [86400]);
  assert.ok(!JSON.stringify(result).includes("credential"));
});

test("MariaDB defaults to metadata, keeps free bytes separate and bounds serialized byte sampling", async () => {
  const f = fixture({ maria: true });
  const base = await measureDatabaseStorage(f.database);
  assert.equal(base.engine, "mariadb");
  assert.equal(base.sampleRows, 0);
  assert.equal(base.statsCacheSeconds, null);
  assert.equal(base.tables[0].sample, null);
  assert.equal(base.tables[0].internalFreeBytes, 1024);
  assert.equal(base.allocatedBytes, 81920);
  assert.ok(!f.queries.some(({ sql }) => /OCTET_LENGTH|JSON_STORAGE_SIZE/u.test(sql)));
  const sampled = await measureDatabaseStorage(f.database, 2);
  assert.equal(sampled.sampleMethod, "serialized-octets");
  assert.equal(sampled.tables[0].sample.jsonBytes, 150);
  assert.match(f.queries.at(-1).sql, /OCTET_LENGTH\(.candidateJson.\)/u);
  assert.ok(f.queries.every(({ sql }) => !/server_uuid|information_schema_stats_expiry|JSON_STORAGE_SIZE/u.test(sql)));
  assert.deepEqual(f.executions.map(({ values }) => values), [[5], [1.25], [5], [1.25]]);
  assert.equal(storageMeasurementSchema.safeParse({ ...base, sampleMethod: "binary-json-storage" }).success, false);
  const broken = fixture({ maria: true, metadataError: true });
  await assert.rejects(measureDatabaseStorage(broken.database), StorageMeasurementError);
  assert.deepEqual(broken.executions.at(-1).values, [1.25]);
});

test("v1 MySQL baselines remain readable and cannot be compared to MariaDB", async () => {
  const previous = await measureDatabaseStorage(fixture().database);
  previous.version = 1;
  delete previous.engine;
  delete previous.sampleMethod;
  previous.measuredAt--;
  for (const table of previous.tables) delete table.internalFreeBytes;
  for (const maria of [false, true]) {
    const next = await measureDatabaseStorage(fixture({ maria }).database);
    assert.equal(databaseStorageReport(next, previous).comparison.state, maria ? "not-comparable" : "compared");
  }
});

test("empty JSON samples, unavailable sampling and unknown allocation remain distinct", async () => {
  const empty = await measureDatabaseStorage(fixture({ sample: [{ rowCount: 0n, jsonBytes: 0n, maximumJsonBytes: 0n }] }).database, 100);
  assert.deepEqual(empty.tables[0].sample, { state: "measured", rows: 0, jsonBytes: 0, maximumJsonBytes: 0, averageJsonBytes: null });
  const unavailable = await measureDatabaseStorage(fixture({ sampleError: true }).database, 100);
  assert.deepEqual(unavailable.tables[0].sample, { state: "unavailable", rows: null, jsonBytes: null, maximumJsonBytes: null, averageJsonBytes: null });
  const unknown = await measureDatabaseStorage(fixture({ rows: [{ tableName: "FixtureResult", engine: "InnoDB", dataBytes: null, indexBytes: 16_384n,
    estimatedRows: null, estimatedAverageRowBytes: null }] }).database, 0);
  assert.equal(unknown.allocatedBytes, null); assert.equal(unknown.indexBytes, 16_384); assert.equal(unknown.tables[0].sample, null);
});

test("Windows lowercase metadata names still receive fixed-column JSON size sampling", async () => {
  const result = await measureDatabaseStorage(fixture({ rows: [{ tableName: "predictionset", engine: "InnoDB", dataBytes: 16_384n,
    indexBytes: 0n, estimatedRows: 2n, estimatedAverageRowBytes: 8192n }] }).database, 2);
  assert.equal(result.tables[0].table, "predictionset", "preserve actual engine metadata spelling");
  assert.equal(result.tables[0].sample.state, "measured"); assert.equal(result.tables[0].sample.rows, 2);
});

test("collector restores the metadata cache setting after failure and rejects unsafe/oversized metadata without diagnostics", async () => {
  for (const options of [{ metadataError: true }, { rows: [] }, { rows: Array(513).fill({}) },
    { rows: [{ tableName: "Injected`Secret", dataBytes: 0n, indexBytes: 0n }] },
    { rows: [{ tableName: "FixtureResult", engine: "InnoDB", dataBytes: BigInt(Number.MAX_SAFE_INTEGER) + 1n, indexBytes: 0n }] }]) {
    const f = fixture(options);
    await assert.rejects(measureDatabaseStorage(f.database), (error) => error instanceof StorageMeasurementError && !/credential|Injected|Secret/u.test(error.message));
    assert.equal(f.executions.length, 2); assert.deepEqual(f.executions[1].values, [86400]);
  }
  let called = false;
  for (const value of [-1, 1001, 1.5, Infinity, "100"])
    await assert.rejects(measureDatabaseStorage({ async transaction() { called = true; } }, value), StorageMeasurementError);
  assert.equal(called, false);
});

test("storage measurements reject inconsistent totals, duplicates and unsupported sampling claims", async () => {
  const measured = await measureDatabaseStorage(fixture().database);
  for (const changed of [{ ...measured, allocatedBytes: 1 }, { ...measured, statsCacheSeconds: 86400 },
    { ...measured, tables: [...measured.tables, measured.tables[0]] },
    { ...measured, tables: [{ ...measured.tables[0], sample: { state: "measured", rows: null, jsonBytes: null, maximumJsonBytes: null, averageJsonBytes: null } }, measured.tables[1]] }])
    assert.equal(storageMeasurementSchema.safeParse(changed).success, false);
});

test("growth compares only matching database identity and increasing clocks, includes shrinkage and threshold equality", async () => {
  const previous = await measureDatabaseStorage(fixture().database);
  const current = structuredClone(previous); current.measuredAt += 86_400_000;
  current.tables[0].dataBytes += 16_384; current.tables[0].allocatedBytes += 16_384;
  current.dataBytes += 16_384; current.allocatedBytes += 16_384;
  const report = databaseStorageReport(current, previous, { maximumAllocatedBytes: current.allocatedBytes, maximumGrowthBytesPerDay: 16_384 });
  assert.equal(report.comparison.allocatedDeltaBytes, 16_384); assert.equal(report.comparison.growthBytesPerDay, 16_384);
  assert.deepEqual(report.alerts, { allocation: true, growth: true });
  assert.equal(report.comparison.tableChanges[0].allocatedDeltaBytes, 16_384);
  for (const prior of [null, { ...previous, databaseKey: "b".repeat(64) }, { ...previous, measuredAt: current.measuredAt }, { ...previous, measuredAt: current.measuredAt + 1 }]) {
    const missing = databaseStorageReport(current, prior, report.limits);
    assert.equal(missing.comparison.growthBytesPerDay, null); assert.equal(missing.alerts.growth, null);
  }
  const smaller = structuredClone(previous); smaller.measuredAt = current.measuredAt + 86_400_000;
  assert.equal(databaseStorageReport(smaller, current, report.limits).comparison.growthBytesPerDay, -16_384);
  assert.equal(databaseStorageReport(smaller, current, report.limits).alerts.growth, false);
});

test("storage monitoring requires current verified evidence and never clears incidents from missing/stale/unapproved data", async () => {
  const measured = await measureDatabaseStorage(fixture().database);
  const report = databaseStorageReport(measured, null, { maximumAllocatedBytes: 10_000, maximumGrowthBytesPerDay: 10_000 });
  const evidence = storageHealthFromReport(report, "synthetic-storage-policy");
  assert.deepEqual(approvedStorageHealth(evidence, MONITOR_NOW, 60_000, () => true), evidence);
  for (const input of [undefined, { ...evidence, measuredAt: MONITOR_NOW + 1 }, { ...evidence, measuredAt: MONITOR_NOW - 60_001 }, { ...evidence, raw: "secret" }])
    assert.equal(approvedStorageHealth(input, MONITOR_NOW, 60_000, () => true), null);
  for (const verify of [undefined, () => false, async () => true, async () => { throw new Error("private"); }, () => { throw new Error("private"); }])
    assert.equal(approvedStorageHealth(evidence, MONITOR_NOW, 60_000, verify), null);
  await new Promise((done) => setImmediate(done));
  for (const age of [0, -1, NaN, Infinity]) assert.equal(approvedStorageHealth(evidence, MONITOR_NOW, age, () => true), null);
  const policy = monitoringPolicy(), snapshot = monitoringSnapshot(); snapshot.storage = evidence;
  const cap = evaluateMonitoring(snapshot, policy).find((condition) => condition.rule === "storage-cap");
  assert.equal(cap.active, true); assert.equal(cap.scope, "database");
  assert.equal(evaluateMonitoring(snapshot, policy).find((condition) => condition.rule === "storage-growth").active, null, "no baseline is not zero growth");
  const monitor = memoryMonitoring(() => MONITOR_NOW);
  await monitor.monitor.observe(snapshot); await monitor.monitor.deliver();
  assert.ok(monitor.sink.read().some((message) => message.rule === "storage-cap"));
  snapshot.storage = null;
  await monitor.monitor.observe(snapshot);
  assert.equal(monitor.state().slots.find((slot) => slot.message.rule === "storage-cap").message.status, "firing");
  snapshot.storage = { ...evidence, growthBytesPerDay: 20_000 };
  await monitor.monitor.observe(snapshot);
  assert.equal(monitor.state().slots.find((slot) => slot.message.rule === "storage-growth").message.status, "firing");
  snapshot.storage = { ...evidence, growthBytesPerDay: -1000 };
  await monitor.monitor.observe(snapshot);
  const resolved = monitor.state().slots.find((slot) => slot.message.rule === "storage-growth").message;
  assert.equal(resolved.status, "resolved"); assert.equal(resolved.value, 0, "nonnegative alert values preserve existing outbox contract");
});

test("storage trends require complete 1, 7 and 30 day windows with comparable table visibility", async () => {
  const now = await measureDatabaseStorage(fixture({ maria: true }).database);
  const prior = days => ({ ...now, measuredAt: now.measuredAt - days * 86_400_000 });
  const wrongScope = { ...prior(7), tables: [now.tables[0]], allocatedBytes: now.tables[0].allocatedBytes,
    dataBytes: now.tables[0].dataBytes, indexBytes: now.tables[0].indexBytes };
  const history = [prior(30.25), prior(7.26), wrongScope, { ...prior(7), databaseKey: "b".repeat(64) }, prior(0.99)];
  const report = databaseStorageReport(now, prior(1), undefined, history);
  assert.deepEqual(report.windows.map(x => x.growthBytesPerDay), [0, null, 0]);
  assert.equal(report.windows[2].elapsedMs, 30.25 * 86_400_000);
  assert.ok(databaseStorageReport(now, prior(0.99)).windows.every(x => x.growthBytesPerDay === null));
});
