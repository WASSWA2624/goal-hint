import assert from "node:assert/strict";
import test from "node:test";
import { footballHistoryCutoffAt, footballHistoryCutoffDate, retainedApiFootballFixture, retainedFootballKickoff,
  createFootballFixtureDataRetention, createHistoricalPayloadRetention, createPredictionRefreshOperationalRetention }
  from "../src/server/football/history-retention.ts";
import { createFootballHistorySource } from "../src/server/football/history-source.ts";
import { readFootballSourcePagePayload } from "../src/server/football/source-page-payload.ts";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");

test("the 730-day event cutoff is exact and raw fixtures without a valid in-window kickoff are excluded", () => {
  const cutoff = footballHistoryCutoffAt(NOW);
  assert.equal(footballHistoryCutoffDate(NOW), "2024-12-14");
  assert.equal(retainedFootballKickoff(cutoff, NOW), true);
  assert.equal(retainedFootballKickoff(cutoff - 1, NOW), false);
  assert.equal(retainedFootballKickoff(null, NOW), false);
  assert.equal(retainedApiFootballFixture({ fixture: { date: new Date(cutoff).toISOString() } }, NOW), true);
  assert.equal(retainedApiFootballFixture({ fixture: { date: new Date(cutoff - 1).toISOString() } }, NOW), false);
  assert.equal(retainedApiFootballFixture({ fixture: { date: null } }, NOW), false);
});

test("new historical fixture source pages omit rows older than the rolling cutoff", async () => {
  const saved = [];
  const source = createFootballHistorySource({ query: operation => operation({ footballHistorySourcePage: {
    async createMany({ data }) { saved.push(...(Array.isArray(data) ? data : [data])); return { count: 1 }; },
  } }) }, () => NOW);
  const rows = [
    { fixture: { id: 1, date: new Date(footballHistoryCutoffAt(NOW) - 1).toISOString() } },
    { fixture: { id: 2, date: new Date(footballHistoryCutoffAt(NOW)).toISOString() } },
  ];

  await source.savePage({ endpoint: "fixtures", parameters: { date: "2026-12-14", timezone: "Africa/Kampala" },
    rows, retrievedAt: NOW });
  assert.equal(saved[0].rowCount, 1);
  const archived = JSON.parse((await readFootballSourcePagePayload(saved[0])).toString("utf8"));
  assert.deepEqual(archived.map(({ fixture }) => fixture.id), [2]);
});

test("expired fixture cleanup is bounded, dependency ordered, and preserves prediction or settlement references", async () => {
  const statements = [];
  const fixtureIds = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
  ];
  const database = { async transaction(operation, options) {
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
    return operation({
      async $queryRaw(query) {
        statements.push(query);
        return fixtureIds.map((id) => ({ id }));
      },
      async $executeRaw(query) {
        statements.push(query);
        const table = query.sql.match(/(?:DELETE FROM|UPDATE)\s+([A-Za-z0-9_]+)/u)?.[1];
        if (table === "FootballFixture") return 2;
        if (table === "SettlementEventReceipt") return 1;
        if (table === "PredictionChangeEvent") return 2;
        if (table === "ProviderOddsSnapshot") return 0;
        return table?.startsWith("UPDATE ") ? 0 : 1;
      },
    });
  } };
  const reconcile = createFootballFixtureDataRetention(database, 2);

  const result = await reconcile(NOW);
  assert.equal(result.deletedFixtures, 2);
  assert.equal(result.complete, false);
  assert.equal(result.deletedByTable.SettlementEventReceipt, 1);
  assert.equal(result.deletedByTable.PredictionChangeEvent, 2);
  assert.equal(result.deletedByTable.ProviderOddsSnapshot, 0);
  assert.equal(result.deletedRows, Object.values(result.deletedByTable).reduce((sum, count) => sum + count, 0) + 2);

  const candidate = statements[0];
  assert.match(candidate.sql, /fixture\.kickoff < \?/u);
  assert.match(candidate.sql, /PredictionCycle/u);
  assert.match(candidate.sql, /PredictionSet/u);
  assert.match(candidate.sql, /PublishedSlipLeg/u);
  assert.match(candidate.sql, /SettlementBatch/u);
  assert.match(candidate.sql, /MarketSettlementRevision/u);
  assert.match(candidate.sql, /ExtendedMarketSettlementRevision/u);
  assert.match(candidate.sql, /LIMIT \?/u);
  assert.doesNotMatch(candidate.sql, /ORDER BY/u);
  assert.ok(candidate.values.some((value) => value instanceof Date && value.getTime() === footballHistoryCutoffAt(NOW)));

  const deletedTables = statements.map(({ sql }) => sql.match(/DELETE FROM\s+([A-Za-z0-9_]+)/u)?.[1]).filter(Boolean);
  assert.ok(deletedTables.indexOf("SettlementEventReceipt") < deletedTables.indexOf("PredictionChangeEvent"));
  assert.ok(deletedTables.indexOf("ResultProviderObservation") < deletedTables.indexOf("FixtureLifecycleObservation"));
  assert.ok(deletedTables.indexOf("FixtureResultState") < deletedTables.indexOf("FixtureResult"));
  assert.ok(deletedTables.indexOf("FixtureEvidenceSnapshotSource") < deletedTables.indexOf("EvidenceSourceVersion"));
  assert.ok(deletedTables.indexOf("NovemberReplayAction") < deletedTables.indexOf("NovemberReplayRevision"));
  assert.ok(deletedTables.indexOf("ProviderOddsSnapshot") < deletedTables.indexOf("FootballFixture"));
  assert.ok(!statements.some(({ sql }) => /FOREIGN_KEY_CHECKS/u.test(sql)));
});

test("expired fixture cleanup returns complete when no eligible row remains", async () => {
  let queries = 0, writes = 0;
  const database = { async transaction(operation) {
    return operation({
      async $queryRaw() { queries++; return []; },
      async $executeRaw() { writes++; return 0; },
    });
  } };
  const reconcile = createFootballFixtureDataRetention(database);
  assert.deepEqual(await reconcile(NOW), { deletedFixtures: 0, deletedRows: 0, deletedByTable: {}, complete: true });
  assert.deepEqual([queries, writes], [1, 0]);
});

test("expired fixture cleanup retries after an interrupted transaction", async () => {
  let attempts = 0;
  const database = { async transaction(operation) {
    attempts++;
    if (attempts === 1) throw new Error("temporary database failure");
    return operation({ async $queryRaw() { return []; } });
  } };
  const reconcile = createFootballFixtureDataRetention(database);
  await assert.rejects(reconcile(NOW), /temporary database failure/u);
  assert.deepEqual(await reconcile(NOW), { deletedFixtures: 0, deletedRows: 0, deletedByTable: {}, complete: true });
  assert.equal(attempts, 2);
});

test("football raw payload cleanup stays separate from temporary refresh retention", async () => {
  const statements = [];
  const pageId = "a".repeat(64);
  const batchId = "b".repeat(64);
  const candidateReturns = {
    FootballHistorySourcePage: [{ id: pageId }],
    ResultSyncBatch: [{ id: batchId }],
  };
  let candidate = "";
  const database = { async transaction(operation, options) {
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
    return operation({
      async $queryRaw(query) {
        statements.push(query);
        const sql = query.sql;
        if (sql.includes("FROM FootballHistorySourcePage")) candidate = "FootballHistorySourcePage";
        else if (sql.includes("FROM ResultSyncBatch AS batch")) candidate = "ResultSyncBatch";
        return candidateReturns[candidate] ?? [];
      },
      async $executeRaw(query) {
        statements.push(query);
        const table = query.sql.match(/(?:DELETE FROM|UPDATE)\s+(?:[A-Za-z0-9_]+\.)?([A-Za-z0-9_]+)/u)?.[1];
        if (table === "FootballHistorySourcePage") return 1;
        if (table === "ResultProviderObservation") return 1;
        if (table === "ResultSyncBatch") return 1;
        return 0;
      },
    });
  } };

  const reconcile = createHistoricalPayloadRetention(database, 100);
  const result = await reconcile();
  assert.equal(result.deletedByTable.FootballHistorySourcePage, 1);
  assert.equal(result.deletedByTable.ResultProviderObservation, 1);
  assert.equal(result.deletedByTable.ResultSyncBatch, 1);
  assert.equal(result.complete, true);

  const sourcePages = statements.find(({ sql }) => sql.includes("FROM FootballHistorySourcePage"));
  assert.match(sourcePages.sql, /ORDER BY retrievedAt, id/u);
  assert.match(sourcePages.sql, /LIMIT \?/u);
  assert.doesNotMatch(sourcePages.sql, /retrievedAt\s*</u);

  const resultBatches = statements.find(({ sql }) => sql.includes("FROM ResultSyncBatch AS batch"));
  assert.match(resultBatches.sql, /batch\.completedAt IS NOT NULL/u);
  assert.match(resultBatches.sql, /NOT EXISTS \(SELECT 1 FROM ResultProviderObservation AS observation WHERE observation\.batchId = batch\.id\)/u);
  assert.match(resultBatches.sql, /LIMIT \?/u);
  assert.doesNotMatch(resultBatches.sql, /completedAt\s*</u);
  assert.ok(!statements.some(({ sql }) => /PredictionRefresh(?:Intent|Stage|Outcome)/u.test(sql)));
});

test("refresh retention waits for terminal outcomes and preserves compact fallback source receipts", async () => {
  const statements = [];
  const jobId = "c".repeat(64);
  const sources = { order: ["api-football"], "api-football": { requests: 1, exact: { $evidenceInteger: "9007199254740993" } } };
  const stage = { jobId, phase: "fallback", kind: "completed", attemptId: "d".repeat(64), at: NOW,
    value: { candidate: { large: "discarded after terminal outcome", exact: { $evidenceInteger: "9007199254740993" } }, sources, status: "completed" } };
  const database = { async transaction(operation, options) {
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
    return operation({
      async $queryRaw(query) {
        statements.push(query);
        if (query.sql.includes("FROM PredictionRefreshIntent AS intent")) return [{ jobId }];
        if (query.sql.includes("FROM PredictionRefreshStage")) return [{ jobId, integrity: "e".repeat(64), sealed: 1, body: JSON.stringify(stage) }];
        return [];
      },
      async $executeRaw(query) {
        statements.push(query);
        if (query.sql.includes("UPDATE PredictionRefreshStage")) return 1;
        if (query.sql.includes("DELETE FROM PredictionRefreshStage")) return 2;
        if (query.sql.includes("DELETE FROM PredictionRefreshIntent")) return 1;
        return 0;
      },
    });
  } };

  const reconcile = createPredictionRefreshOperationalRetention(database, 2);
  const result = await reconcile();
  assert.deepEqual(result, { deletedIntents: 1, deletedStages: 2, compactedFallbackStages: 1, complete: true });

  const candidates = statements.find(({ sql }) => sql.includes("FROM PredictionRefreshIntent AS intent"));
  assert.match(candidates.sql, /JOIN PredictionRefreshOutcome AS outcome/u);
  assert.match(candidates.sql, /job\.state IN \('succeeded','failed','expired','cancelled','dead'\)/u);
  assert.match(candidates.sql, /job\.finishedAt IS NOT NULL/u);
  assert.doesNotMatch(candidates.sql, /730|kickoff|PredictionSet|PublishedSlipLeg|Settlement/u);

  const compact = statements.find(({ sql }) => sql.includes("UPDATE PredictionRefreshStage"));
  const compactBody = JSON.parse(compact.values[0]);
  assert.deepEqual(compactBody.value, { sources });
  assert.equal(compactBody.jobId, jobId);

  const deletedStages = statements.find(({ sql }) => sql.includes("DELETE FROM PredictionRefreshStage"));
  assert.match(deletedStages.sql, /NOT \(phase = 'fallback' AND kind = 'completed'\)/u);
  assert.ok(!statements.some(({ sql }) => /DELETE FROM PredictionRefreshOutcome/u.test(sql)));
});

test("refresh retention resumes safely when a fallback receipt is already compact", async () => {
  const statements = [];
  const jobId = "f".repeat(64);
  const stage = { jobId, phase: "fallback", kind: "completed", attemptId: "e".repeat(64), at: NOW, value: { sources: { requests: 1 } } };
  const database = { async transaction(operation) {
    return operation({
      async $queryRaw(query) {
        statements.push(query);
        if (query.sql.includes("FROM PredictionRefreshIntent AS intent")) return [{ jobId }];
        if (query.sql.includes("FROM PredictionRefreshStage")) return [{ jobId, integrity: "e".repeat(64), sealed: true, body: JSON.stringify(stage) }];
        return [];
      },
      async $executeRaw(query) {
        statements.push(query);
        if (query.sql.includes("DELETE FROM PredictionRefreshIntent")) return 1;
        return 0;
      },
    });
  } };

  const result = await createPredictionRefreshOperationalRetention(database, 2)();
  assert.deepEqual(result, { deletedIntents: 1, deletedStages: 0, compactedFallbackStages: 1, complete: true });
  assert.ok(!statements.some(({ sql }) => sql.includes("UPDATE PredictionRefreshStage")));
});
