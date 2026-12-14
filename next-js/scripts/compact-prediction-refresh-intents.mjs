import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import mariadb from "mariadb";
import { evidenceFingerprint, evidenceSerialize } from "../src/server/evidence/evidence-input.ts";
import { refreshArchiveJson } from "../src/server/refresh/refresh-archive.ts";
import { compactRefreshIntent, hydrateRefreshIntent, refreshIntentManifestReference } from "../src/server/refresh/refresh-intent-archive.ts";

const activeTable = "PredictionRefreshIntent";
const compactTable = "PredictionRefreshIntentCompact";
const legacyTable = "PredictionRefreshIntentLegacy";
const tableNames = new Set([activeTable, compactTable, legacyTable]);
const digest = /^[a-f0-9]{64}$/u;

class RehearsalError extends Error {}
const require = (condition, message) => { if (!condition) throw new RehearsalError(message); };
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function intentTable(name) {
  require(tableNames.has(name), "Unrecognized intent table.");
  return name;
}

export function rehearsalOptions(args) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    database: { type: "string" }, datadir: { type: "string" }, port: { type: "string" },
    user: { type: "string", default: "root" }, "password-file": { type: "string" },
    "batch-size": { type: "string", default: "12" },
  } });
  const [action] = positionals;
  require(positionals.length === 1 && ["copy", "verify", "cutover"].includes(action), "Choose copy, verify, or cutover.");
  require(/^[a-z][a-z0-9_]{0,63}$/u.test(values.database ?? "") && !/^ghprod_/u.test(values.database),
    "Select an isolated restore database by name.");
  require(Boolean(values.datadir), "Specify the owned MariaDB datadir.");
  require(/^[0-9]{1,5}$/u.test(values.port ?? "") && Number(values.port) >= 1024 && Number(values.port) <= 65535,
    "Specify the TCP port of the isolated loopback server.");
  require(/^[0-9]{1,2}$/u.test(values["batch-size"]) && Number(values["batch-size"]) >= 1 && Number(values["batch-size"]) <= 32,
    "Batch size must be in 1–32.");
  return { action, database: values.database, datadir: values.datadir, port: Number(values.port), user: values.user,
    passwordFile: values["password-file"], batchSize: Number(values["batch-size"]) };
}

function safeSize(value) {
  const result = Number(value);
  require(Number.isSafeInteger(result) && result >= 0, "MariaDB did not report a valid count or allocation.");
  return result;
}

async function checkRestore(connection, options) {
  const [server] = await connection.query(`SELECT DATABASE() AS schemaName, @@datadir AS datadir,
    @@port AS port, VERSION() AS version, @@innodb_file_per_table AS filePerTable,
    @@foreign_key_checks AS foreignKeys, @@check_constraint_checks AS checkConstraints`);
  require(server?.schemaName === options.database && Number(server.port) === options.port && /MariaDB/u.test(server.version) &&
    Number(server.filePerTable) === 1 && Number(server.foreignKeys) === 1 && Number(server.checkConstraints) === 1 &&
    await realpath(server.datadir) === await realpath(options.datadir), "The server did not match the isolated restore configuration.");
  await connection.query("SET SESSION lock_wait_timeout = 5");
  return server.version;
}

async function layout(connection) {
  const tables = new Set((await connection.query(`SELECT TABLE_NAME AS tableName FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND LOWER(TABLE_NAME) IN (?, ?, ?)`, [...tableNames].map((name) => name.toLowerCase())))
    .map(({ tableName }) => tableName.toLowerCase()));
  const hasCompact = tables.has(compactTable.toLowerCase()), swapped = tables.has(legacyTable.toLowerCase());
  require(tables.has(activeTable.toLowerCase()) && !(hasCompact && swapped), "Unexpected intent-table layout.");
  return { hasCompact, swapped };
}

async function tableGuards(connection, table) {
  const foreignKeys = await connection.query(`SELECT k.COLUMN_NAME AS columnName, k.REFERENCED_TABLE_SCHEMA AS parentSchema,
    k.REFERENCED_TABLE_NAME AS parentTable, k.REFERENCED_COLUMN_NAME AS parentColumn, r.UPDATE_RULE AS updateRule,
    r.DELETE_RULE AS deleteRule
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
    WHERE k.TABLE_SCHEMA=DATABASE() AND LOWER(k.TABLE_NAME)=LOWER(?) AND k.REFERENCED_TABLE_NAME IS NOT NULL`, [table]);
  const [counts] = await connection.query(`SELECT (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
      WHERE REFERENCED_TABLE_SCHEMA=DATABASE() AND LOWER(REFERENCED_TABLE_NAME)=LOWER(?)) AS dependentKeys,
    (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA=DATABASE() AND LOWER(EVENT_OBJECT_TABLE)=LOWER(?)) AS triggers`, [table, table]);
  require(safeSize(counts.dependentKeys) === 0 && safeSize(counts.triggers) === 0, "Unexpected dependencies or triggers on an intent table.");
  const checks = await connection.query(`SELECT CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND LOWER(TABLE_NAME)=LOWER(?) ORDER BY CHECK_CLAUSE`, [table]);
  require(checks.some(({ clause }) => clause.includes("$.member.jobId")), "The intent shape check is missing.");
  return { foreignKeys, checks: checks.map(({ clause }) => clause) };
}

function assertJobForeignKey(foreignKeys, database) {
  const [key] = foreignKeys;
  require(foreignKeys.length === 1 && key.columnName === "jobId" && key.parentSchema === database &&
    key.parentTable.toLowerCase() === "durablejob" && key.parentColumn === "id" && key.updateRule === "RESTRICT" && key.deleteRule === "RESTRICT",
  "The intent table must restrict changes to its owning job.");
}

async function ensureCompactTable(connection, database, hasCompact) {
  const source = await tableGuards(connection, activeTable);
  assertJobForeignKey(source.foreignKeys, database);
  if (!hasCompact) await connection.query("CREATE TABLE PredictionRefreshIntentCompact LIKE PredictionRefreshIntent");
  const target = await tableGuards(connection, compactTable);
  require(evidenceSerialize(source.checks) === evidenceSerialize(target.checks), "The compact table does not preserve the source checks.");
  if (target.foreignKeys.length === 0) {
    const [{ rows }] = await connection.query("SELECT COUNT(*) AS 'rows' FROM PredictionRefreshIntentCompact");
    require(safeSize(rows) === 0, "The compact table is populated without its job foreign key.");
    await connection.query(`ALTER TABLE PredictionRefreshIntentCompact ADD CONSTRAINT PredictionRefreshIntentCompact_job_fkey
      FOREIGN KEY (jobId) REFERENCES DurableJob (id) ON DELETE RESTRICT ON UPDATE RESTRICT`);
  }
  assertJobForeignKey((await tableGuards(connection, compactTable)).foreignKeys, database);
}

async function compareGuards(connection, database, source, target) {
  const original = await tableGuards(connection, source);
  const replacement = await tableGuards(connection, target);
  assertJobForeignKey(original.foreignKeys, database);
  assertJobForeignKey(replacement.foreignKeys, database);
  require(evidenceSerialize(original.checks) === evidenceSerialize(replacement.checks), "The replacement does not preserve the intent checks.");
}

function archivedBody(row) {
  require(digest.test(row.jobId) && digest.test(row.integrity) && typeof row.body === "string" && sha256(row.body) === row.integrity,
    "An intent failed its original database seal.");
  return refreshArchiveJson(row.body);
}

function manifestReader(connection) {
  const verifiedHashes = new Map();
  const recentManifests = new Map();
  return async function loadManifest(runId, inline) {
    if (recentManifests.has(runId)) return recentManifests.get(runId);
    if (inline !== undefined && verifiedHashes.has(runId))
      return { runId, manifestHash: verifiedHashes.get(runId), manifestJson: evidenceSerialize(inline) };
    const [record] = await connection.query(`SELECT runId, manifestHash, CAST(manifestJson AS CHAR CHARACTER SET utf8mb4) AS manifestBody
      FROM DailyRunManifest WHERE runId=?`, [runId]);
    require(record?.runId === runId && digest.test(record.manifestHash), "An intent has no corresponding sealed run manifest.");
    const manifestJson = refreshArchiveJson(record.manifestBody);
    require(evidenceFingerprint(manifestJson) === record.manifestHash, "A shared run manifest failed its canonical seal.");
    const manifest = { runId, manifestHash: record.manifestHash, manifestJson: record.manifestBody };
    verifiedHashes.set(runId, record.manifestHash);
    if (recentManifests.size >= 4) recentManifests.delete(recentManifests.keys().next().value);
    recentManifests.set(runId, manifest);
    return manifest;
  };
}

export async function convertIntentRow(row, readManifest) {
  const body = archivedBody(row);
  const reference = refreshIntentManifestReference(body);
  require(body?.member?.jobId === row.jobId && body.member.context?.runId === row.runId &&
    body.member.context.fixtureId === row.fixtureId && body.member.context.cycleId === row.cycleId &&
    typeof row.runId === "string" && typeof row.fixtureId === "string" && typeof row.cycleId === "string",
  "An intent does not match its owning refresh job.");
  const manifest = await readManifest(row.runId, reference ? undefined : body.member.manifest);
  if (reference) {
    hydrateRefreshIntent(body, manifest);
    return evidenceSerialize(body);
  }
  const legacy = hydrateRefreshIntent(body);
  const compact = compactRefreshIntent(legacy, row.integrity);
  require(compact.manifestHash === manifest.manifestHash, "A legacy intent embeds a different run manifest.");
  require(evidenceSerialize(hydrateRefreshIntent(compact, manifest)) === evidenceSerialize(body),
    "The compact intent cannot reconstruct the original sealed content.");
  return evidenceSerialize(compact);
}

async function sourceRows(connection, source, cursor, limit) {
  return connection.query(`SELECT i.jobId, i.integrity, CAST(i.body AS CHAR CHARACTER SET utf8mb4) AS body,
    j.refreshRunId AS runId, j.refreshFixtureId AS fixtureId, j.refreshCycleId AS cycleId
    FROM ${intentTable(source)} i LEFT JOIN DurableJob j ON j.id=i.jobId WHERE i.jobId>?
    ORDER BY i.jobId LIMIT ?`, [cursor, limit]);
}

async function copyIntents(connection, batchSize) {
  const [{ lastJob }] = await connection.query("SELECT MAX(jobId) AS lastJob FROM PredictionRefreshIntentCompact");
  let cursor = lastJob ?? "";
  require(cursor === "" || digest.test(cursor), "The compact-table resume cursor is invalid.");
  const readManifest = manifestReader(connection);
  let copiedRows = 0;
  for (;;) {
    const rows = await sourceRows(connection, activeTable, cursor, batchSize);
    if (rows.length === 0) return copiedRows;
    const inserts = [];
    for (const row of rows) {
      const compact = await convertIntentRow(row, readManifest);
      inserts.push([row.jobId, sha256(compact), compact]);
    }
    await connection.beginTransaction();
    try {
      await connection.batch("INSERT INTO PredictionRefreshIntentCompact (jobId,integrity,body) VALUES (?,?,?)", inserts);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }
    cursor = rows.at(-1).jobId;
    copiedRows += rows.length;
  }
}

async function allocation(connection, table) {
  const [spaces] = await connection.query(`SELECT SPACE AS spaceId, ALLOCATED_SIZE AS allocatedBytes FROM information_schema.INNODB_SYS_TABLESPACES
    WHERE LOWER(NAME)=LOWER(CONCAT(DATABASE(),'/',?))`, [table]);
  require(spaces && safeSize(spaces.spaceId) > 0, "The table does not have an independent InnoDB tablespace.");
  return safeSize(spaces.allocatedBytes);
}

async function verifyContents(connection, source, target, batchSize) {
  let cursor = "", rowCount = 0, beforeBodyBytes = 0, afterBodyBytes = 0;
  const readManifest = manifestReader(connection);
  for (;;) {
    const rows = await sourceRows(connection, source, cursor, batchSize);
    if (rows.length === 0) break;
    const originals = rows.map(({ jobId }) => jobId);
    const copies = await connection.query(`SELECT jobId, integrity, CAST(body AS CHAR CHARACTER SET utf8mb4) AS body
      FROM ${intentTable(target)} WHERE jobId IN (${originals.map(() => "?").join(",")}) ORDER BY jobId`, originals);
    require(copies.length === rows.length, "The compact table is missing original intent rows.");
    for (let i = 0; i < rows.length; i++) {
      const original = rows[i], copied = copies[i];
      const expected = await convertIntentRow(original, readManifest);
      require(copied.jobId === original.jobId && evidenceSerialize(archivedBody(copied)) === expected,
        "The compact copy does not match its source intent.");
      beforeBodyBytes += Buffer.byteLength(original.body);
      afterBodyBytes += Buffer.byteLength(copied.body);
    }
    cursor = rows.at(-1).jobId;
    rowCount += rows.length;
  }
  const [{ targetRows }] = await connection.query(`SELECT COUNT(*) AS targetRows FROM ${intentTable(target)}`);
  require(safeSize(targetRows) === rowCount, "The compact table contains additional intent rows.");
  const beforeAllocatedBytes = await allocation(connection, source), afterAllocatedBytes = await allocation(connection, target);
  return { rowCount, beforeBodyBytes, afterBodyBytes, beforeAllocatedBytes, afterAllocatedBytes,
    reclaimableAllocatedBytes: beforeAllocatedBytes - afterAllocatedBytes };
}

async function swapTables(connection, verifiedRows) {
  // A read-only rehearsal can keep its original table as a rollback copy. Before
  // switching the name, pin both tables and recheck that the verified row set is complete.
  await connection.query("LOCK TABLES PredictionRefreshIntent WRITE, PredictionRefreshIntentCompact WRITE");
  try {
    const [{ rows, missing }] = await connection.query(`SELECT COUNT(*) AS 'rows',
      COALESCE(SUM(PredictionRefreshIntentCompact.jobId IS NULL),0) AS missing
      FROM PredictionRefreshIntent LEFT JOIN PredictionRefreshIntentCompact USING (jobId)`);
    const [{ targetRows }] = await connection.query("SELECT COUNT(*) AS targetRows FROM PredictionRefreshIntentCompact");
    require(safeSize(rows) === verifiedRows && safeSize(targetRows) === verifiedRows && safeSize(missing) === 0,
      "The source or replacement changed after verification.");
    await connection.query(`RENAME TABLE PredictionRefreshIntent TO PredictionRefreshIntentLegacy,
      PredictionRefreshIntentCompact TO PredictionRefreshIntent`);
  } finally {
    await connection.query("UNLOCK TABLES");
  }
}

export async function runIntentCompactionRehearsal(options) {
  const password = options.passwordFile ? await readFile(options.passwordFile, "utf8") : process.env.GOAL_HINT_INTENT_RESTORE_PASSWORD;
  const connection = await mariadb.createConnection({ host: "127.0.0.1", port: options.port, database: options.database,
    user: options.user, password, connectTimeout: 5000, queryTimeout: 60000 });
  try {
    const version = await checkRestore(connection, options);
    const lockName = sha256(`PredictionRefreshIntent:${options.database}`);
    const [{ held }] = await connection.query("SELECT GET_LOCK(?,0) AS held", [lockName]);
    require(Number(held) === 1, "Another intent rehearsal owns the restore lock.");
    const state = await layout(connection);
    const source = state.swapped ? legacyTable : activeTable, target = state.swapped ? activeTable : compactTable;
    let copiedRows = 0;
    if (options.action === "copy") {
      require(!state.swapped, "This restore has already switched to the compact table.");
      await ensureCompactTable(connection, options.database, state.hasCompact);
      copiedRows = await copyIntents(connection, options.batchSize);
    } else {
      require(state.hasCompact || state.swapped, "Copy the intent rows before verifying or switching.");
    }
    await compareGuards(connection, options.database, source, target);
    const verified = await verifyContents(connection, source, target, options.batchSize);
    if (options.action === "cutover" && !state.swapped) await swapTables(connection, verified.rowCount);
    return { version, action: options.action, copiedRows, ...verified,
      active: state.swapped || options.action === "cutover" ? "compact" : "legacy", originalRetained: true };
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${JSON.stringify(await runIntentCompactionRehearsal(rehearsalOptions(process.argv.slice(2))), null, 2)}\n`);
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]+$/u.test(error?.code ?? "") ? ` (${error.code})` : "";
    process.stderr.write(`${error instanceof RehearsalError ? error.message : `Intent rehearsal failed${code}.`}\n`);
    process.exitCode = 1;
  }
}
