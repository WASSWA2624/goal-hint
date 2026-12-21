import "server-only";

import type { DatabaseRuntime } from "../database/client.ts";
import { inspectionEngine, withInspectionLimit } from "../database/inspection.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { historyHash, historyId } from "../predictions/history-input.ts";
import { FOOTBALL_HISTORY_RETENTION_DAYS, footballHistoryCutoffAt } from "./history-retention.ts";

export const retentionInspectionVersion = "730-inspection-v2";
const pageSize = 25;
const schemas = { production: "ghprod_prod", staging: "ghprod_test", isolated: "goal_hint_test" };
type Scope = keyof typeof schemas;
type Cursor = { at: Date; id: string };
type Inspection = {
  mode: "preflight" | "preview"; target: Scope; schedule: "minute" | "daily";
  afterFixture?: Cursor; afterJob?: Cursor;
};

export function parseRetentionInspection(args: string[]): Inspection {
  const [mode, target, schedule, ...rest] = args;
  if ((mode !== "--preflight" && mode !== "--preview") ||
      (target !== "production" && target !== "staging" && target !== "isolated") ||
      (schedule !== "minute" && schedule !== "daily") || (mode === "--preflight" && rest.length)) {
    throw new Error("Expected --preflight or --preview, target and schedule.");
  }
  const options: Inspection = { mode: mode === "--preview" ? "preview" : "preflight", target, schedule };
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i], match = /^(\d{1,13})\.(.+)$/u.exec(rest[i + 1] ?? "");
    if (!match) throw new Error("Invalid inspection cursor.");
    const at = new Date(Number(match[1]));
    if (key === "--after-fixture" && !options.afterFixture) options.afterFixture = { at, id: historyId.parse(match[2]) };
    else if (key === "--after-job" && schedule === "daily" && !options.afterJob) options.afterJob = { at, id: historyHash.parse(match[2]) };
    else throw new Error("Unknown or duplicate inspection option.");
  }
  return options;
}

type Key = { id: string; at: Date };
type Finding = { id: string; reason: string; payloadBytes?: bigint | number | null };
const finalStatuses = ["finished-regulation", "finished-extra-time", "finished-penalties"];

// Select keys first. Never join the settlement revision tables by an unindexed fixtureId.
// A negative probe is deliberately inconclusive until replay, indirect and external holds are proven.
async function fixtures(tx: Prisma.TransactionClient, cutoff: Date, after?: Cursor) {
  const resume = after ? Prisma.sql`AND (kickoff > ${after.at} OR (kickoff = ${after.at} AND id > ${after.id}))` : Prisma.empty;
  const keys = await tx.$queryRaw<Key[]>(Prisma.sql`
    SELECT id, kickoff AS at FROM FootballFixture FORCE INDEX (FootballFixture_kickoff_idx)
    WHERE kickoff IS NOT NULL AND kickoff < ${cutoff} ${resume}
    ORDER BY kickoff, id LIMIT ${pageSize + 1}`);
  // The hosted football role has no Tipster access. Never assume that a hidden relationship is empty.
  // A missing index has the same consequence. An actual read error still aborts the inspection.
  const indexes = await tx.$queryRaw<{ visible: number }[]>`
    SELECT 1 AS visible FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'TipsterSlipSelection'
      AND INDEX_NAME = 'TipsterSlipSelection_fixtureId_idx' AND COLUMN_NAME = 'fixtureId' AND SEQ_IN_INDEX = 1
    LIMIT 1`;
  const tipsterVisible = indexes.length === 1;
  const tipster = tipsterVisible ? Prisma.sql`
      WHEN EXISTS (SELECT 1 FROM TipsterSlipSelection FORCE INDEX (TipsterSlipSelection_fixtureId_idx)
        WHERE fixtureId = f.id) THEN 'retain:tipster'` : Prisma.empty;
  const fallback = tipsterVisible ? "defer:dependency-review" : "defer:tipster-unverified";
  const page = await summarize(keys, after, cutoff, "fixture", (ids) => tx.$queryRaw<Finding[]>(Prisma.sql`
    SELECT f.id, CASE
      WHEN f.kickoff IS NULL OR f.kickoff >= ${cutoff} THEN 'retain:in-window-or-unknown'
      WHEN f.status IS NULL OR f.status NOT IN (${Prisma.join(finalStatuses)}) THEN 'retain:unresolved'
      WHEN life.issue IS NOT NULL THEN 'retain:dispute'
      WHEN state.resultId IS NULL OR state.nextCheckAt IS NOT NULL THEN 'retain:unverified-or-polling'
      ${tipster}
      WHEN EXISTS (SELECT 1 FROM PublishedSlipLeg FORCE INDEX (PublishedSlipLeg_fixtureId_idx)
        WHERE fixtureId = f.id) THEN 'retain:published-slip'
      WHEN EXISTS (SELECT 1 FROM PredictionCycle FORCE INDEX (PredictionCycle_fixtureId_creationKey_key)
        WHERE fixtureId = f.id) OR EXISTS (SELECT 1 FROM PredictionSet FORCE INDEX (PredictionSet_fixtureId_fixtureRevision_key)
        WHERE fixtureId = f.id) THEN 'retain:prediction'
      WHEN EXISTS (SELECT 1 FROM ImpliedMarketResultEvidence FORCE INDEX (ImpliedMarketResultEvidence_result_idx)
        WHERE fixtureId = f.id) THEN 'retain:implied-evidence'
      WHEN EXISTS (SELECT 1 FROM IntelligenceShadowState WHERE fixtureId = f.id)
        OR EXISTS (SELECT 1 FROM NovemberReplayProjection WHERE fixtureId = f.id) THEN 'retain:historical-evidence'
      ELSE ${fallback} END AS reason
    FROM FootballFixture f FORCE INDEX (PRIMARY)
    LEFT JOIN FixtureLifecycleState life ON life.fixtureId = f.id
    LEFT JOIN FixtureResultState state ON state.fixtureId = f.id
    WHERE f.id IN (${Prisma.join(ids)})`));
  return { ...page, missingChecks: tipsterVisible ? [] : ["tipster-selections"] };
}

// Page all finished jobs in index order, including jobs with no remaining refresh intent.
// Filtering the outer index range by intent existence could walk millions of unrelated entries.
async function jobs(tx: Prisma.TransactionClient, at: Date, after?: Cursor) {
  const resume = after ? Prisma.sql`AND (finishedAt > ${after.at} OR (finishedAt = ${after.at} AND id > ${after.id}))` : Prisma.empty;
  const keys = await tx.$queryRaw<Key[]>(Prisma.sql`
    SELECT id, finishedAt AS at FROM DurableJob FORCE INDEX (DurableJob_finishedAt_idx)
    WHERE finishedAt IS NOT NULL AND finishedAt < ${at} ${resume}
    ORDER BY finishedAt, id LIMIT ${pageSize + 1}`);
  return summarize(keys, after, at, "job", (ids) => tx.$queryRaw<Finding[]>(Prisma.sql`
    SELECT j.id, OCTET_LENGTH(i.body) AS payloadBytes, CASE
      WHEN i.jobId IS NULL THEN 'retain:no-intent'
      WHEN j.state IS NULL OR j.state NOT IN ('succeeded','failed','expired','cancelled','dead')
        OR j.finishedAt IS NULL OR j.finishedAt >= ${at} OR j.ownerId IS NOT NULL
        OR j.leaseExpiresAt IS NOT NULL OR j.attemptDeadlineAt IS NOT NULL THEN 'retain:active-or-uncertain'
      WHEN o.jobId IS NULL THEN 'retain:missing-outcome'
      ELSE 'defer:seal-and-recovery-review' END AS reason
    FROM DurableJob j FORCE INDEX (PRIMARY)
    LEFT JOIN PredictionRefreshIntent i ON i.jobId = j.id
    LEFT JOIN PredictionRefreshOutcome o ON o.jobId = j.id
    WHERE j.id IN (${Prisma.join(ids)})`));
}

async function summarize(keys: Key[], after: Cursor | undefined, before: Date, kind: "fixture" | "job",
  inspect: (ids: string[]) => Promise<Finding[]>) {
  if (keys.length > pageSize + 1 || (after && after.at >= before)) throw new Error("Invalid inspection range.");
  let last = after;
  for (const key of keys) {
    (kind === "fixture" ? historyId : historyHash).parse(key.id);
    if (!(key.at instanceof Date) || !Number.isFinite(key.at.getTime()) || key.at >= before ||
        (last && (key.at < last.at || (+key.at === +last.at && key.id <= last.id)))) throw new Error("Unordered page.");
    last = key;
  }
  const page = keys.slice(0, pageSize), ids = page.map(({ id }) => id);
  const findings = ids.length ? await inspect(ids) : [];
  const missing = new Set(ids), reasons: Record<string, number> = {};
  let retained = 0, deferred = 0, intentBytes = 0;
  for (const row of findings) {
    if (!missing.delete(row.id) || !/^(retain|defer):[a-z-]+$/u.test(row.reason)) throw new Error("Invalid finding.");
    reasons[row.reason] = (reasons[row.reason] ?? 0) + 1;
    if (row.reason.startsWith("retain:")) retained++;
    else deferred++;
    if (kind === "job" && row.reason !== "retain:no-intent") {
      const size = Number(row.payloadBytes);
      if (row.payloadBytes == null || !Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(intentBytes + size)) {
        throw new Error("Invalid intent size.");
      }
      intentBytes += size;
    }
  }
  if (missing.size || findings.length !== page.length) throw new Error("Incomplete page.");
  const end = page.at(-1);
  return { inspected: page.length, retained, deferred, eligible: 0, reasons, resumed: Boolean(after),
    oldestInspectedAt: page[0]?.at.toISOString() ?? null,
    coverage: keys.length > pageSize ? "partial" : "range-end",
    next: end && keys.length > pageSize ? `${end.at.getTime()}.${end.id}` : null,
    ...(kind === "job" ? { serializedIntentBytes: intentBytes } : {}) };
}

export async function inspectRetention(database: Pick<DatabaseRuntime, "transaction">, options: Inspection,
  expectedAccount: string, now = Date.now) {
  return database.transaction(async (tx) => {
    const [clock] = await tx.$queryRaw<{ at: Date; version: string; db: string; account: string }[]>`
      SELECT UTC_TIMESTAMP(3) AS at, VERSION() AS version, DATABASE() AS db, CURRENT_USER() AS account`;
    const at = clock?.at;
    if (!clock || !(at instanceof Date) || !Number.isSafeInteger(at.getTime()) || Math.abs(now() - at.getTime()) > 60_000 ||
        clock.db !== schemas[options.target] || !expectedAccount || clock.account.split("@")[0] !== expectedAccount ||
        (options.target === "production" && expectedAccount !== "ghprod_live")) throw new Error("Unexpected retention target or clock.");
    const engine = inspectionEngine(clock.version);
    const [session] = engine === "mariadb"
      ? await tx.$queryRaw<{ ro: unknown }[]>`SELECT @@SESSION.tx_read_only AS ro`
      : await tx.$queryRaw<{ ro: unknown }[]>`SELECT @@SESSION.transaction_read_only AS ro`;
    if (![true, 1, 1n].includes(session?.ro as boolean | number | bigint)) throw new Error("Read-only session required.");
    const cutoff = new Date(footballHistoryCutoffAt(at.getTime()));
    const base = { policy: retentionInspectionVersion, target: options.target, schedule: options.schedule, mode: options.mode,
      engine, at: at.toISOString(), cutoff: cutoff.toISOString(), historyDays: FOOTBALL_HISTORY_RETENTION_DAYS, writesEnabled: false };
    if (options.mode === "preflight") return base;
    return withInspectionLimit(tx, engine, async () => ({
      ...base, pageSize, fixtures: await fixtures(tx, cutoff, options.afterFixture),
      ...(options.schedule === "daily" ? { jobs: await jobs(tx, at, options.afterJob),
        held: ["source-pages", "completed-batches", "cache-managed-separately"] } : {}),
    }));
  }, { isolationLevel: "RepeatableRead", maxWait: 1000, timeout: 15_000 });
}
