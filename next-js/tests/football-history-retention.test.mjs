import assert from "node:assert/strict";
import test from "node:test";
import { footballHistoryCutoffAt, footballHistoryCutoffDate, retainedApiFootballFixture, retainedFootballKickoff,
  createFootballFixtureAuditRetention } from "../src/server/football/history-retention.ts";
import { createFootballHistorySource } from "../src/server/football/history-source.ts";
import { readFootballSourcePagePayload } from "../src/server/football/source-page-payload.ts";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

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

test("expired audit cleanup is bounded, guarded, resumable, and runs once per Kampala day", async () => {
  const queries = [];
  const statements = [];
  const batches = [{ deleted: 2, more: true }, { deleted: 1, more: false }, { deleted: 0, more: false }];
  const transaction = {
    async $executeRaw(query) { statements.push(query); return batches[queries.length]?.deleted ?? 0; },
    async $queryRaw(query) { queries.push(query); return batches[queries.length - 1]?.more ? [{ id: "remaining" }] : []; },
  };
  const database = { async transaction(operation, options) {
    assert.equal(options.isolationLevel, "ReadCommitted");
    return operation(transaction);
  } };
  const reconcile = createFootballFixtureAuditRetention(database, 2);

  assert.deepEqual(await reconcile(NOW), { deleted: 2, complete: false });
  assert.deepEqual(await reconcile(NOW + 1), { deleted: 1, complete: true });
  assert.deepEqual(await reconcile(NOW + 2), { deleted: 0, complete: true });
  assert.deepEqual(await reconcile(NOW + DAY), { deleted: 0, complete: true });
  assert.equal(queries.length, 3, "a completed Kampala day does not rescan until the next day");
  assert.equal(statements.length, 3);
  assert.match(statements[0].sql, /DELETE FROM FootballFixtureAudit/u);
  assert.match(statements[0].sql, /fixture\.kickoff < \?/u);
  assert.match(statements[0].sql, /prediction\.publishedAt IS NOT NULL/u);
  assert.match(statements[0].sql, /PublishedSlipLeg/u);
  assert.match(statements[0].sql, /LIMIT \?/u);
  assert.ok(statements[0].values.some((value) => value instanceof Date && value.getTime() === footballHistoryCutoffAt(NOW)));
  assert.match(queries[0].sql, /LIMIT 1/u);
  assert.match(queries[0].sql, /PublishedSlipLeg/u);
});

test("audit cleanup rechecks after an interrupted transaction instead of marking the day complete", async () => {
  let attempts = 0;
  const database = { async transaction(operation) {
    attempts++;
    if (attempts === 1) throw new Error("temporary database failure");
    return operation({
      async $executeRaw() { return 0; },
      async $queryRaw() { return []; },
    });
  } };
  const reconcile = createFootballFixtureAuditRetention(database);
  await assert.rejects(reconcile(NOW), /temporary database failure/u);
  assert.deepEqual(await reconcile(NOW), { deleted: 0, complete: true });
  assert.equal(attempts, 2);
});
