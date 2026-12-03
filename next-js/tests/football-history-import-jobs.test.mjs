import assert from "node:assert/strict";
import test from "node:test";
import { createHistoryImportJob, currentFixtureWorkDue, historyImportEnvelopes, latestHistoryImportSlot } from "../src/server/football/history-import-jobs.ts";

test("archive batches use bounded, stable envelopes and the lowest enrichment priority", () => {
  const slot = latestHistoryImportSlot(Date.parse("2026-11-13T10:38:00Z"));
  const batch = historyImportEnvelopes(slot);
  assert.deepEqual(batch, historyImportEnvelopes(slot));
  assert.equal(new Set(batch.map(({ idempotencyKey }) => idempotencyKey)).size, batch.length);
  assert.ok(batch.every(({ priority, notBefore, expiresAt, timeoutMs }) => priority === 0 && notBefore === slot && expiresAt - slot > timeoutMs));
  assert.ok(!batch.some(({ payload }) => payload.phase === "reference"));
  const coordinated = historyImportEnvelopes(slot, { includeReference: true });
  assert.deepEqual(coordinated.slice(0, -1), batch);
  assert.equal(coordinated.at(-1).payload.phase, "reference");
});

test("archive progress uses the owned job lease and keeps quota, retry and provider coverage distinct", async () => {
  const rows = new Map();
  const tx = { footballHistoryImportStatus: { findUnique: async ({ where: { phase } }) => rows.get(phase) ?? null,
    upsert: async ({ where: { phase }, update, create }) => {
    rows.set(phase, rows.has(phase) ? { ...rows.get(phase), ...update } : create);
  } } };
  const database = { query: async (operation) => operation(tx), transaction: async (operation) => operation(tx) };
  const slot = latestHistoryImportSlot(Date.parse("2026-11-13T10:38:00Z"));
  const signal = new AbortController().signal, lease = { jobId: "fixture-lease" };
  let owned = true, at = slot;
  const queue = { assertOwned: async (transaction, provided) => {
    assert.equal(transaction, tx);
    assert.equal(provided, lease);
    if (!owned) throw new Error("lost lease");
    return at;
  } };
  const context = { checkpoint: async () => {}, lease, signal };
  const coverage = { imported: 2, remaining: 1, unavailable: 3 };
  let currentDue = false;
  const steps = {
    fixtures: async () => ({ complete: false, stopped: "quota-denied", coverage }),
    details: async () => currentDue ? ({ complete: false, stopped: "current-fixture-work-due" })
      : ({ complete: true, stopped: null, coverage: { ...coverage, remaining: 0 } }),
    replay: async () => { throw new Error("synthetic storage failure"); },
  };
  const job = createHistoryImportJob({ database, queue, steps, enabled: true });
  const run = (phase, occurrence = at) => job.handle({ phase, slot: occurrence }, context);
  assert.deepEqual(await run("fixtures"), { status: "succeeded" });
  assert.deepEqual(rows.get("fixtures"), { phase: "fixtures", status: "waiting-quota", coverage, updatedAt: new Date(slot) });
  assert.deepEqual(await run("details"), { status: "succeeded" });
  assert.equal(rows.get("details").status, "caught-up");
  assert.equal(rows.get("details").coverage.unavailable, 3);
  at += 30 * 60_000;
  const currentSlot = at;
  currentDue = true;
  assert.deepEqual(await run("details"), { status: "failed", reason: "handler-failed", retryable: true });
  assert.equal(rows.get("details").status, "pending", "same-day slots recheck for new work and can yield to selection");
  assert.equal(rows.get("details").coverage.remaining, 0, "yielding preserves the last measured checkpoint");
  at += 60_000;
  currentDue = false;
  assert.deepEqual(await run("details", currentSlot), { status: "succeeded" });
  assert.equal(rows.get("details").status, "caught-up");
  assert.equal(rows.get("details").updatedAt.getTime(), at, "detail work can resume within the same archive slot");
  assert.deepEqual(await run("replay"), { status: "failed", reason: "handler-failed", retryable: true });
  assert.equal(rows.get("replay").status, "retrying");
  assert.deepEqual(await run("odds-mapping"), { status: "succeeded" });
  assert.equal(rows.get("odds-mapping").status, "unavailable");

  owned = false;
  await assert.rejects(run("fixtures"), /lost lease/u);
  assert.equal(rows.get("fixtures").status, "waiting-quota");
});

test("archive protects only due daily and hourly fixture selection work", async () => {
  const now = new Date("2026-11-13T11:00Z");
  let row = { id: "upcoming-selection" };
  const database = { query: (operation) => operation({ durableJob: { findFirst({ where, select }) {
    assert.deepEqual(where, { type: { in: ["daily.selection", "hourly.selection"] }, handlerVersion: 1, expiresAt: { gt: now },
      OR: [{ state: "pending", availableAt: { lte: now } }, { state: "running", leaseExpiresAt: { gt: now }, attemptDeadlineAt: { gt: now } }] });
    assert.deepEqual(select, { id: true });
    return row;
  } } }) };
  assert.equal(await currentFixtureWorkDue(database, now.getTime()), true);
  row = null;
  assert.equal(await currentFixtureWorkDue(database, now.getTime()), false);
});

test("a caught-up fixture archive wakes when a Kampala date closes before the provider resets", async () => {
  let at = Date.parse("2026-11-13T20:00Z"), row = null, visits = 0;
  const tx = { footballHistoryImportStatus: { findUnique: async () => row, async upsert({ create }) { row = create; } } };
  const database = { query: (operation) => operation(tx), transaction: (operation) => operation(tx) };
  const context = { checkpoint: async () => {}, lease: {}, signal: new AbortController().signal };
  const job = createHistoryImportJob({ database, queue: { assertOwned: async () => at }, enabled: true,
    steps: { async fixtures() { visits++; return { complete: true, stopped: null }; } } });
  for (const elapsedMinutes of [0, 30, 30]) {
    at += elapsedMinutes * 60_000;
    assert.deepEqual(await job.handle({ phase: "fixtures", slot: at }, context), { status: "succeeded" });
    assert.equal(visits, at < Date.parse("2026-11-13T21:00Z") ? 1 : 2);
  }
});
