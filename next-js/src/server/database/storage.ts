import "server-only";

import type { z } from "zod";
import { inspectionEngine, withInspectionLimit } from "./inspection.ts";
import type { DatabaseRuntime } from "./client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storageMeasurementSchema, storageLimitsSchema, storageHealthSchema, storageTableName, storageSampleSchema, type StorageMeasurement } from "./storage-contract.ts";

export { storageMeasurementSchema, storageLimitsSchema } from "./storage-contract.ts";

export class StorageMeasurementError extends Error {
  constructor() { super("Storage measurement unavailable; private database diagnostics are withheld."); this.name = "StorageMeasurementError"; }
}

const sampleColumns = Object.freeze({ PredictionSet: { column: "candidateJson", key: "id" },
  FixtureResult: { column: "body", key: "id" }, ResultSyncBatch: { column: "body", key: "id" },
  ResultProviderObservation: { column: "body", key: "id" }, FixtureLifecycleObservation: { column: "receiptJson", key: "id" },
  FixtureEvidenceSnapshot: { column: "snapshotJson", key: "requestId" }, EvidenceSourceVersion: { column: "metadataJson", key: "id" },
  ProviderOddsSnapshot: { column: "body", key: "id" }, RecoveredPreMatchOddsSnapshot: { column: "body", key: "id" },
  DailySlipPublication: { column: "bodyJson", key: "id" },
  PublishedSlip: { column: "snapshotJson", key: "id" }, LiveMatchSnapshot: { column: "bodyJson", key: "id" } });
// Windows MySQL normally stores metadata table names in lowercase (lower_case_table_names=1).
const sampleSources = new Map(Object.entries(sampleColumns).map(([name, source]) => [name.toLowerCase(), source]));
const identifier = (value: string) => Prisma.raw(`\`${value}\``);
function numeric(value: unknown): number | null {
  if (value === null) return null;
  const result = typeof value === "bigint" ? Number(value) : value;
  if (typeof result !== "number" || !Number.isSafeInteger(result) || result < 0) throw new StorageMeasurementError();
  return result;
}
const sum = (values: readonly (number | null)[]) => values.some((value) => value === null) ? null : numeric(values.reduce<number>((total, value) => total + value!, 0));

/** Private operator inspection. Only sizes/metadata leave the server; no JSON body or member record is selected.
 * The caller owns this runtime and must close it after inspection, including on failed session restoration. */
export async function measureDatabaseStorage(database: Pick<DatabaseRuntime, "transaction">, sampleRows = 0): Promise<StorageMeasurement> {
  if (!Number.isSafeInteger(sampleRows) || sampleRows < 0 || sampleRows > 1000) throw new StorageMeasurementError();
  try {
    return await database.transaction(async (tx) => {
      const clock = (await tx.$queryRaw<{ at: Date; version: string }[]>`SELECT UTC_TIMESTAMP(3) AS at, VERSION() AS version`)[0];
      if (!(clock?.at instanceof Date)) throw new StorageMeasurementError();
      const engine = inspectionEngine(clock.version);
      const maria = engine === "mariadb";
      // MariaDB does not expose MySQL's UUID or metadata cache. Scope its fingerprint to the reader as well.
      const context = maria
        ? (await tx.$queryRaw<{ databaseKey: string }[]>`SELECT SHA2(JSON_ARRAY('mariadb', @@hostname, @@port,
            @@server_id, DATABASE(), CURRENT_USER()), 256) AS databaseKey`)[0]
        : (await tx.$queryRaw<{ databaseKey: string; cacheSeconds: bigint }[]>`SELECT
            SHA2(CONCAT(@@server_uuid, ':', DATABASE()), 256) AS databaseKey, @@SESSION.information_schema_stats_expiry AS cacheSeconds`)[0];
      if (!context) throw new StorageMeasurementError();
      const cacheSeconds = "cacheSeconds" in context ? numeric(context.cacheSeconds) : null;
      if (!maria && cacheSeconds === null) throw new StorageMeasurementError();
      if (!maria) await tx.$executeRaw`SET SESSION information_schema_stats_expiry = 0`;
      const collect = async () => {
        const rows = await tx.$queryRaw<{ tableName: string; engine: string | null; dataBytes: bigint | null; indexBytes: bigint | null;
          internalFreeBytes: bigint | null; estimatedRows: bigint | null; estimatedAverageRowBytes: bigint | null }[]>`SELECT /*+ MAX_EXECUTION_TIME(5000) */
          TABLE_NAME AS tableName, ENGINE AS engine, DATA_LENGTH AS dataBytes, INDEX_LENGTH AS indexBytes,
          DATA_FREE AS internalFreeBytes, TABLE_ROWS AS estimatedRows, AVG_ROW_LENGTH AS estimatedAverageRowBytes
          FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
          ORDER BY TABLE_NAME LIMIT 513`;
        if (rows.length === 0 || rows.length > 512) throw new StorageMeasurementError();
        const tables: StorageMeasurement["tables"] = [];
        for (const row of rows) {
          const name = storageTableName.parse(row.tableName), dataBytes = numeric(row.dataBytes), indexBytes = numeric(row.indexBytes);
          let sample: z.infer<typeof storageSampleSchema> | null = null;
          const source = sampleSources.get(name.toLowerCase());
          if (sampleRows > 0 && source) {
            try {
              const column = identifier(source.column);
              const size = maria ? Prisma.sql`OCTET_LENGTH(${column})` : Prisma.sql`JSON_STORAGE_SIZE(${column})`;
              const record = (await tx.$queryRaw<{ rowCount: bigint; jsonBytes: bigint | null; maximumJsonBytes: bigint | null }[]>(Prisma.sql`
                SELECT /*+ MAX_EXECUTION_TIME(5000) */ COUNT(*) AS rowCount, CAST(COALESCE(SUM(sizeBytes), 0) AS UNSIGNED) AS jsonBytes,
                  COALESCE(MAX(sizeBytes), 0) AS maximumJsonBytes FROM (
                  SELECT ${size} AS sizeBytes FROM ${identifier(name)}
                  ORDER BY ${identifier(source.key)} LIMIT ${sampleRows}) AS sampled`))[0];
              if (!record) throw new StorageMeasurementError();
              const count = numeric(record.rowCount), total = numeric(record.jsonBytes), maximum = numeric(record.maximumJsonBytes);
              if (count === null || total === null || maximum === null || count > sampleRows) throw new StorageMeasurementError();
              sample = { state: "measured", rows: count, jsonBytes: total, maximumJsonBytes: maximum,
                averageJsonBytes: count ? total / count : null };
            } catch { sample = { state: "unavailable", rows: null, jsonBytes: null, maximumJsonBytes: null, averageJsonBytes: null }; }
          }
          tables.push({ table: name, engine: row.engine, dataBytes, indexBytes, allocatedBytes: sum([dataBytes, indexBytes]),
            internalFreeBytes: numeric(row.internalFreeBytes), estimatedRows: numeric(row.estimatedRows), estimatedAverageRowBytes: numeric(row.estimatedAverageRowBytes), sample });
        }
        return storageMeasurementSchema.parse({ version: 2, engine, measuredAt: clock.at.getTime(), databaseKey: context.databaseKey,
          sampleMethod: maria ? "serialized-octets" : "binary-json-storage",
          statsCacheSeconds: maria ? null : 0, sampleRows, tables, dataBytes: sum(tables.map((table) => table.dataBytes)),
          indexBytes: sum(tables.map((table) => table.indexBytes)), allocatedBytes: sum(tables.map((table) => table.allocatedBytes)) });
      };
      try { return maria ? await withInspectionLimit(tx, engine, collect) : await collect(); }
      finally { if (cacheSeconds !== null) await tx.$executeRaw`SET SESSION information_schema_stats_expiry = ${cacheSeconds}`; }
    }, { isolationLevel: "ReadCommitted", maxWait: 1000, timeout: 30_000 });
  } catch { throw new StorageMeasurementError(); }
}

const dayMs = 86_400_000;
const engineOf = (snapshot: StorageMeasurement) => snapshot.version === 1 ? "mysql" : snapshot.engine;
const sameTarget = (a: StorageMeasurement, b: StorageMeasurement) =>
  engineOf(a) === engineOf(b) && a.databaseKey === b.databaseKey;

function growthWindows(measurement: StorageMeasurement, history: readonly StorageMeasurement[]) {
  const names = new Set(measurement.tables.map(row => row.table));
  const matching = history.filter(old => sameTarget(old, measurement) && old.allocatedBytes !== null &&
    old.tables.length === names.size && old.tables.every(row => names.has(row.table)));
  return [1, 7, 30].map(days => {
    const boundary = measurement.measuredAt - days * dayMs;
    // Allow six hours of scheduling drift after the full window, never extrapolate a shorter sample.
    const start = matching.filter(old => old.measuredAt <= boundary && old.measuredAt >= boundary - dayMs / 4)
      .sort((a, b) => b.measuredAt - a.measuredAt)[0];
    if (start?.allocatedBytes == null || measurement.allocatedBytes === null) {
      return { days, elapsedMs: null, allocatedDeltaBytes: null, growthBytesPerDay: null };
    }
    const elapsedMs = measurement.measuredAt - start.measuredAt;
    const allocatedDeltaBytes = measurement.allocatedBytes - start.allocatedBytes;
    return { days, elapsedMs, allocatedDeltaBytes, growthBytesPerDay: allocatedDeltaBytes * dayMs / elapsedMs };
  });
}

/** Only comparable, increasing-time snapshots establish growth; unavailable statistics never become zero. */
export function databaseStorageReport(input: unknown, prior: unknown = null, settings: unknown = { maximumAllocatedBytes: null, maximumGrowthBytesPerDay: null },
  older: readonly StorageMeasurement[] = []) {
  const measurement = storageMeasurementSchema.parse(input), previous = prior === null ? null : storageMeasurementSchema.parse(prior);
  const limits = storageLimitsSchema.parse(settings);
  const comparable = previous !== null && sameTarget(previous, measurement) && previous.measuredAt < measurement.measuredAt;
  const windows = growthWindows(measurement, previous ? [...older, previous] : older);
  const elapsedMs = comparable ? measurement.measuredAt - previous.measuredAt : null;
  const allocatedDeltaBytes = comparable && previous.allocatedBytes !== null && measurement.allocatedBytes !== null
    ? measurement.allocatedBytes - previous.allocatedBytes : null;
  const growthBytesPerDay = allocatedDeltaBytes === null ? null : allocatedDeltaBytes * (86_400_000 / elapsedMs!);
  const before = new Map(comparable ? previous.tables.map((table) => [table.table, table]) : []);
  const tableChanges = comparable ? measurement.tables.map((table) => ({ table: table.table, added: !before.has(table.table),
    allocatedDeltaBytes: table.allocatedBytes !== null && before.get(table.table)?.allocatedBytes !== null && before.has(table.table)
      ? table.allocatedBytes - before.get(table.table)!.allocatedBytes! : null })) : [];
  return { measurement, windows, comparison: { state: previous === null ? "baseline-missing" : !comparable ? "not-comparable" : "compared",
    previousAt: comparable ? previous.measuredAt : null, elapsedMs, allocatedDeltaBytes, growthBytesPerDay, tableChanges,
    removedTables: comparable ? previous.tables.filter((table) => !measurement.tables.some((current) => current.table === table.table)).map((table) => table.table) : [] }, limits,
    alerts: { allocation: limits.maximumAllocatedBytes === null || measurement.allocatedBytes === null ? null : measurement.allocatedBytes >= limits.maximumAllocatedBytes,
      growth: limits.maximumGrowthBytesPerDay === null || growthBytesPerDay === null ? null : growthBytesPerDay >= limits.maximumGrowthBytesPerDay } };
}

/** A trusted binding must verify the measurement target, provenance and these exact limits before monitoring use. */
export function storageHealthFromReport(report: ReturnType<typeof databaseStorageReport>, evidenceRef: string) {
  return storageHealthSchema.parse({ evidenceRef, measuredAt: report.measurement.measuredAt, allocatedBytes: report.measurement.allocatedBytes,
    growthBytesPerDay: report.comparison.growthBytesPerDay, limits: report.limits });
}
