import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getReportingDate, parseReportingDate } from "../src/domain/calendar.ts";
import {
  preMatchBatchAllowsWork, preMatchBatchForecastDeadline, preMatchBatchIncludesKickoff, preMatchBatchMayRelease, preMatchBatchWindow,
  preMatchBatchWorkDeadline,
} from "../src/domain/pre-match-batch.ts";
import {
  createPreMatchBatchStageJob, hasSuccessfulPreMatchPreparation, preMatchBatchStageEnvelope, reconcilePreMatchBatchStages,
} from "../src/server/football/pre-match-batch-job.ts";
import { durableJobId } from "../src/server/jobs/job-input.ts";
import { createJobRegistry } from "../src/server/jobs/job-registry.ts";
import { collectPreMatchBatchDateOdds, createPreMatchBatchWork, inspectPreMatchForecastJobs } from "../src/server/live/pre-match-batch-runtime.ts";
import { readPreMatchForecastReadiness } from "../src/server/live/pre-match-forecast-readiness.ts";
import { schedulePreMatchBatches } from "../src/server/live/live-runner.ts";
import { evidenceFingerprint } from "../src/server/evidence/evidence-input.ts";
import { oddsPolicyHash, oddsScopeKey } from "../src/server/odds/odds-input.ts";
import { parseSelectionPolicy } from "../src/server/selection/selection-input.ts";
import { createMysqlDailySelectionStore } from "../src/server/selection/selection-mysql-store.ts";
import { createDailySelectionService } from "../src/server/selection/selection-service.ts";
import { oddsHash, oddsPolicy } from "./helpers/odds-fixtures.mjs";
import { selectionAuthority, selectionHash, selectionPolicy } from "./helpers/selection-fixtures.mjs";

const day = parseReportingDate("2026-12-05");
const tomorrow = parseReportingDate("2026-12-06");
const at = (date, time) => Date.parse(`${date}T${time}:00+03:00`);

test("batch date odds start one fresh walk after the restarted checkpoint stalls", async () => {
  const window = preMatchBatchWindow(day), policy = oddsPolicy(), sealed = new Map(), requests = [], usageRecords = [];
  const providerDay = { accountId: oddsHash("batch-odds-account"), endsAt: window.prepareDeadlineAt + 60_000 };
  const first = (date) => evidenceFingerprint({ purpose: "pre-match-batch-odds", date, slot: window.startAt });
  const repair = (date) => evidenceFingerprint({ purpose: "pre-match-batch-odds-stale-repair", originalRequestId: first(date) });
  const database = { query: (read) => read({ async $queryRaw(sql, original, repaired, scope, hash, account, from, to, date, slot, ...roots) {
    assert.deepEqual(roots, [first(date), repair(date)]);
    assert.equal(original, first(date));
    assert.equal(repaired, repair(date));
    assert.equal(scope, oddsScopeKey({ kind: "prices", date, policy }));
    assert.equal(hash, oddsPolicyHash(policy));
    assert.equal(account, providerDay.accountId);
    assert.equal(from.getTime(), window.startAt);
    assert.equal(to.getTime(), current);
    assert.equal(slot, window.startAt);
    const query = sql.join("?");
    assert.match(query, /integrity = SHA2\(CAST\(body AS CHAR\), 256\)/u);
    assert.match(query, /JSON_CONTAINS_PATH\(body, 'one', '\$\.checkpoint', '\$\.recovery'\) = 0/u);
    assert.match(query, /pagination-restarted[\s\S]*stale-page-checkpoint/u);
    return [sealed.get(date) ?? {}];
  } }) };
  const signal = new AbortController().signal;
  const context = { deadlineAt: window.prepareDeadlineAt, signal, async checkpoint() {},
    async recordUsage(record) { usageRecords.push(record); } };
  let current = window.startAt + 60_000, allow = true;
  const collect = () => collectPreMatchBatchDateOdds(window, context, { database, providerDay, policy,
    service: { async importDate(request, requestSignal, checkpoint) {
      assert.equal(requestSignal, signal);
      await checkpoint();
      requests.push(request);
      return { status: "complete", batchId: oddsHash(`receipt-${requests.length}`), requestsDispatched: 1 };
    } }, usage: async () => ({ remaining: allow ? 100 : 5, used: 0, oddsUsed: 0 }),
    allowance: { floor: 10, spare: 20, reserve: 0 }, now: () => current });

  await collect();
  sealed.set(day, { firstStalled: 1n });
  sealed.set(tomorrow, { complete: 1n });
  current += 10 * 60_000;
  await collect();
  current += 10 * 60_000;
  await collect();
  sealed.set(day, { firstStalled: 1n, repairStalled: 1n });
  await collect();
  sealed.clear();
  allow = false;
  await collect();
  allow = true;
  current = window.prepareDeadlineAt - 1_000;
  await collect();

  assert.deepEqual(requests.map(({ date, id }) => [date, id]),
    [[day, first(day)], [tomorrow, first(tomorrow)], [day, repair(day)], [day, repair(day)]]);
  assert.ok(requests.every(({ slot, kind }) => slot === window.startAt && kind === "prices"));
  assert.equal(usageRecords.length, 4);
  assert.equal(new Set(usageRecords.map(({ requestReference }) => requestReference)).size, usageRecords.length);
});

test("the daily batch processes from midnight to 02:30 Kampala and covers the existing operational day", () => {
  const window = preMatchBatchWindow(day);
  assert.deepEqual(window, { date: day, mode: "daily", startAt: at(day, "00:00"), prepareDeadlineAt: at(day, "01:45"),
    deadlineAt: at(day, "02:30"), processReserveMinutes: 45,
    releaseAt: at(day, "02:30"), firstKickoffAt: at(day, "03:00"), endKickoffExclusive: at(tomorrow, "03:00") });
  assert.equal(preMatchBatchAllowsWork(window, window.startAt - 1), false);
  assert.equal(preMatchBatchAllowsWork(window, window.startAt), true);
  assert.equal(preMatchBatchAllowsWork(window, window.deadlineAt - 1), true);
  assert.equal(preMatchBatchAllowsWork(window, window.deadlineAt), false);
  assert.equal(preMatchBatchMayRelease(window, window.releaseAt - 1), false);
  assert.equal(preMatchBatchMayRelease(window, window.releaseAt), true);
  assert.equal(preMatchBatchMayRelease(window, window.endKickoffExclusive), false);
  assert.equal(preMatchBatchIncludesKickoff(window, window.firstKickoffAt - 1), false);
  assert.equal(preMatchBatchIncludesKickoff(window, window.firstKickoffAt), true);
  assert.equal(preMatchBatchIncludesKickoff(window, window.endKickoffExclusive - 1), true);
  assert.equal(preMatchBatchIncludesKickoff(window, window.endKickoffExclusive), false);
  assert.equal(preMatchBatchForecastDeadline(window), at(day, "02:25"));
  assert.equal(preMatchBatchWorkDeadline(window, window.firstKickoffAt), at(day, "02:25"));
});

test("the dated exception processes 04:00–06:30 and keeps output gated until 07:00 Kampala", () => {
  const window = preMatchBatchWindow(day, day);
  assert.deepEqual(window, { date: day, mode: "exception", startAt: at(day, "04:00"), prepareDeadlineAt: at(day, "05:45"),
    deadlineAt: at(day, "06:30"), processReserveMinutes: 45,
    releaseAt: at(day, "07:00"), firstKickoffAt: at(day, "07:30"), endKickoffExclusive: at(tomorrow, "03:00") });
  assert.equal(getReportingDate(window.startAt), day);
  assert.equal(preMatchBatchAllowsWork(window, at(day, "00:00")), false);
  assert.equal(preMatchBatchAllowsWork(window, window.startAt), true);
  assert.equal(preMatchBatchAllowsWork(window, window.deadlineAt), false);
  assert.equal(preMatchBatchMayRelease(window, window.deadlineAt), false);
  assert.equal(preMatchBatchMayRelease(window, window.releaseAt), true);
  assert.equal(preMatchBatchIncludesKickoff(window, window.firstKickoffAt - 1), false);
  assert.equal(preMatchBatchWorkDeadline(window, window.firstKickoffAt - 1), null);
  assert.equal(preMatchBatchForecastDeadline(window), at(day, "06:25"));
  assert.equal(preMatchBatchWorkDeadline(window, window.firstKickoffAt), at(day, "06:25"));
  assert.deepEqual(preMatchBatchWindow(tomorrow, day), preMatchBatchWindow(tomorrow));
});

test("the preparation cutoff preserves the configured processing time without moving release", () => {
  const window = preMatchBatchWindow(day, day, 60);
  assert.equal(window.prepareDeadlineAt, at(day, "05:30"));
  assert.equal(window.releaseAt, at(day, "07:00"));
  assert.throws(() => preMatchBatchWindow(day, day, 149), RangeError);
});

const stageQueue = () => {
  const jobs = new Map(), writes = [];
  return {
    writes,
    async inspect(id) { return jobs.get(id) ?? null; },
    async enqueue(envelope) {
      const id = durableJobId(envelope);
      const job = jobs.get(id) ?? { id, envelope, state: "pending" };
      jobs.set(id, job);
      writes.push(envelope.payload.stage);
      return job;
    },
    finish(job, state) { jobs.set(job.id, { ...job, state }); },
  };
};

test("the durable stage scheduler opens preparation once and starts process from the sealed successful receipt", async () => {
  const window = preMatchBatchWindow(day, day);
  const queue = stageQueue();
  assert.deepEqual(await reconcilePreMatchBatchStages(queue, window, window.startAt - 1), { prepare: null, process: null, policyMatches: true });
  const initial = await reconcilePreMatchBatchStages(queue, window, window.startAt);
  assert.equal(initial.prepare.envelope.notBefore, at(day, "05:00"));
  assert.equal(initial.prepare.envelope.expiresAt, window.prepareDeadlineAt);
  assert.equal(initial.process, null);
  assert.equal((await reconcilePreMatchBatchStages(queue, window, window.startAt + 1)).process, null);
  const early = await queue.inspect(durableJobId(preMatchBatchStageEnvelope(window, "prepare-early")));
  queue.finish(early, "succeeded");
  assert.equal((await reconcilePreMatchBatchStages(queue, window, at(day, "05:00"))).process, null);
  queue.finish(initial.prepare, "succeeded");
  const changedReserve = preMatchBatchWindow(day, day, 60);
  const ready = await reconcilePreMatchBatchStages(queue, changedReserve, window.prepareDeadlineAt);
  assert.equal(ready.policyMatches, true);
  assert.equal(ready.process.envelope.expiresAt, window.deadlineAt);
  assert.equal(ready.process.envelope.payload.processReserveMinutes, 45);
  assert.deepEqual(queue.writes, ["prepare", "prepare-early", "process"]);
  assert.equal((await reconcilePreMatchBatchStages(queue, preMatchBatchWindow(day), window.startAt)).policyMatches, false);
  assert.equal((await reconcilePreMatchBatchStages(queue, window, window.deadlineAt)).process.id, ready.process.id);
  assert.deepEqual(queue.writes, ["prepare", "prepare-early", "process"]);
});

test("the longest preparation resumes in bounded segments without treating a segment boundary as a failure", async () => {
  const window = preMatchBatchWindow(day, undefined, 15);
  const stages = ["prepare-early", "prepare-middle", "prepare"].map(stage => preMatchBatchStageEnvelope(window, stage));
  assert.deepEqual(stages.map(({ notBefore, expiresAt }) => [notBefore, expiresAt]),
    [[at(day, "00:00"), at(day, "01:00")], [at(day, "01:00"), at(day, "02:00")], [at(day, "02:00"), at(day, "02:15")]]);
  let now = window.startAt, fixturePreparations = 0;
  const work = createPreMatchBatchWork({ now: () => now, async pause(ms) { now += ms; },
    async prepareFixtures() { fixturePreparations++; return true; }, async collectOdds() {}, async collectHistory() {} });
  const queue = stageQueue();
  const definition = createPreMatchBatchStageJob({ queue, windowForDate: () => window, now: () => now, ...work });
  for (const stage of stages) {
    now = stage.notBefore;
    const job = await queue.enqueue(stage);
    const context = { lease: { job }, deadlineAt: stage.expiresAt, signal: new AbortController().signal,
      async checkpoint() { assert.ok(now < stage.expiresAt); } };
    assert.deepEqual(await definition.handle(stage.payload, context), { status: "succeeded" });
    queue.finish(job, "succeeded");
    assert.equal(now, stage.expiresAt - 60_000);
  }
  assert.equal(fixturePreparations, 1);
});

test("an already queued legacy preparation remains eligible without adding overlapping segments", async () => {
  const window = preMatchBatchWindow(day), queue = stageQueue();
  const legacy = await queue.enqueue({ ...preMatchBatchStageEnvelope(window, "prepare"), notBefore: window.startAt });
  assert.equal((await reconcilePreMatchBatchStages(queue, window, window.startAt)).policyMatches, true);
  assert.deepEqual(queue.writes, ["prepare"]);
  queue.finish(legacy, "succeeded");
  assert.equal(hasSuccessfulPreMatchPreparation(await queue.inspect(legacy.id), window), true);
  assert.equal((await reconcilePreMatchBatchStages(queue, window, window.prepareDeadlineAt)).process.state, "pending");
  assert.deepEqual(queue.writes, ["prepare", "process"]);
});

test("the independent scheduler wakes at the exact batch start and hands off once after preparation succeeds", async () => {
  const window = preMatchBatchWindow(day, day, 90), queue = stageQueue(), controller = new AbortController();
  const logs = [], wakes = [];
  const prepareId = durableJobId(preMatchBatchStageEnvelope(window, "prepare"));
  let now = window.startAt - 5_000;
  await schedulePreMatchBatches({ queue, preMatchBatch: { windowForDate: date => { assert.equal(date, day); return window; } } },
    controller.signal, event => logs.push(event), { now: () => now, async wait(ms, signal) {
      assert.equal(signal, controller.signal);
      wakes.push(now + ms);
      if (wakes.length === 1) assert.deepEqual(queue.writes, []);
      if (wakes.length === 2) {
        assert.equal(now, window.startAt);
        assert.deepEqual(queue.writes, ["prepare"]);
        queue.finish(await queue.inspect(prepareId), "succeeded");
      }
      if (wakes.length === 4) controller.abort();
      now += ms;
    } });
  assert.deepEqual(wakes, [window.startAt, window.startAt + 30_000, window.startAt + 60_000, window.startAt + 90_000]);
  assert.deepEqual(queue.writes, ["prepare", "process"]);
  assert.deepEqual(logs.map(({ prepare, process }) => [prepare, process]), [["waiting", "waiting"], ["pending", "waiting"], ["succeeded", "pending"]]);
});

test("the independent scheduler retries a transient database failure without repeating identical logs", async () => {
  const window = preMatchBatchWindow(day, day, 90), queue = stageQueue(), controller = new AbortController();
  const logs = [];
  let now = window.startAt, attempts = 0, waits = 0;
  const inspect = queue.inspect;
  queue.inspect = async id => {
    if (++attempts <= 2) throw new Error("Synthetic storage outage");
    return inspect(id);
  };
  await schedulePreMatchBatches({ queue, preMatchBatch: { windowForDate: () => window } }, controller.signal,
    event => logs.push(event.event), { now: () => now, async wait(ms) {
      if (++waits === 3) controller.abort();
      now += ms;
    } });
  assert.deepEqual(logs, ["pre-match-batch-schedule-failed", "pre-match-batch"]);
  assert.deepEqual(queue.writes, ["prepare"]);
});

test("expired, failed and never recorded preparation cannot enqueue processing", async () => {
  const window = preMatchBatchWindow(day, day), queue = stageQueue();
  assert.equal((await reconcilePreMatchBatchStages(queue, window, window.prepareDeadlineAt)).prepare, null);
  const { prepare } = await reconcilePreMatchBatchStages(queue, window, window.startAt);
  for (const state of ["failed", "expired"]) {
    queue.finish(prepare, state);
    const progress = await reconcilePreMatchBatchStages(queue, window, window.prepareDeadlineAt);
    assert.equal(progress.prepare.state, state);
    assert.equal(progress.process, null);
  }
  assert.deepEqual(queue.writes, ["prepare", "prepare-early"]);
});

test("handlers verify policy, preserve the cutoff and require the preparation receipt before processing", async () => {
  const window = preMatchBatchWindow(day, day, 90), queue = stageQueue(), calls = [];
  let now = window.startAt, enabled = true;
  const definition = createPreMatchBatchStageJob({
    queue, windowForDate: date => enabled ? preMatchBatchWindow(date, day, 60) : null, now: () => now,
    prepare: async timing => { calls.push(["prepare", timing.prepareDeadlineAt]); return { status: "succeeded" }; },
    process: async timing => { calls.push(["process", timing.deadlineAt]); return { status: "succeeded" }; },
  });
  const registry = createJobRegistry([definition]);
  const signal = new AbortController().signal;
  const prepare = await queue.enqueue(registry.validate(preMatchBatchStageEnvelope(window, "prepare")));
  const process = await queue.enqueue(registry.validate(preMatchBatchStageEnvelope(window, "process")));
  const context = (job) => ({ lease: { job }, checkpoint: async () => {} });

  assert.deepEqual(await definition.handle(process.envelope.payload, context(process)),
    { status: "failed", reason: "non-retryable", retryable: false });
  assert.equal(await definition.eligible(prepare.envelope.payload, signal), true);
  assert.deepEqual(await definition.handle(prepare.envelope.payload, context(prepare)), { status: "succeeded" });
  queue.finish(prepare, "succeeded");
  now = window.prepareDeadlineAt;
  assert.equal(await definition.eligible(prepare.envelope.payload, signal), false);
  assert.equal(await definition.eligible(process.envelope.payload, signal), true);
  assert.deepEqual(await definition.handle(process.envelope.payload, context(process)), { status: "succeeded" });
  enabled = false;
  assert.equal(await definition.eligible(process.envelope.payload, signal), false);
  enabled = true;
  now = window.deadlineAt;
  assert.equal(await definition.eligible(process.envelope.payload, signal), false);
  assert.deepEqual(calls, [["prepare", window.prepareDeadlineAt], ["process", window.deadlineAt]]);
});

test("scoped selection calls only its two date imports and skips the legacy sweeps", async () => {
  const window = preMatchBatchWindow(day, day), processNotBefore = window.prepareDeadlineAt;
  const policy = selectionPolicy({ preMatchBatch: { window, processNotBefore } });
  const lease = { runId: "batch-run" }, imports = [];
  const unexpectedSweep = async () => assert.fail("a scoped run cannot call an ordinary sweep");
  const store = {
    async acquire(date, parsed, _owner, slotHour) {
      assert.equal(date, day);
      assert.equal(slotHour, 4);
      assert.deepEqual(parsed.preMatchBatch, policy.preMatchBatch);
      return lease;
    },
    async renew() {}, async release() {}, async inspect() { return null; },
    async beginImport(_lease, date) { return { id: date, request: { date, bounds: { deadlineAt: window.deadlineAt } } }; },
    async finishImport(_lease, _id, failed) { assert.equal(failed, false); },
    async commit(_lease, parsed, action, confirmed, recover) {
      assert.deepEqual(parsed.preMatchBatch, policy.preMatchBatch);
      assert.equal(action, null);
      assert.deepEqual(confirmed, []);
      assert.equal(recover, false);
    },
    async reconcile() { return { total: 0, completed: 0, terminal: 0 }; },
  };
  const service = createDailySelectionService({ policy, authority: selectionAuthority(), now: () => window.startAt,
    store, importer: { async import({ date }) { imports.push(date); } }, cutoff: { scheduleRun: unexpectedSweep },
    reconcileHourly: unexpectedSweep, sweepUpcoming: unexpectedSweep, sweepOddsHorizon: unexpectedSweep });
  await assert.rejects(service.runHourly(window.startAt + 3_600_000), { reason: "invalid-request" });
  assert.equal((await service.runHourly(window.startAt)).runId, lease.runId);
  assert.deepEqual(imports, [day, tomorrow]);
});

test("a committed legacy 04:00 run is never reused or modified as the scoped exception", async () => {
  const window = preMatchBatchWindow(day, day), now = window.startAt + 60_000;
  const scope = { window, processNotBefore: window.prepareDeadlineAt };
  const legacy = parseSelectionPolicy(selectionPolicy());
  const batch = parseSelectionPolicy(selectionPolicy({ preMatchBatch: scope }));
  const row = { id: "00000000-0000-4000-8000-000000000001", slotHour: 4, sequence: 2026120504n, eatDate: new Date(`${day}T00:00:00Z`),
    createdAt: new Date(window.startAt), selectionJson: legacy, selectionHash: evidenceFingerprint(legacy), committedAt: new Date(now - 1) };
  const tx = { $queryRaw: async () => [{ at: new Date(now) }], dailyRun: {
    findUnique: async () => row, findUniqueOrThrow: async () => row,
    create: async () => assert.fail("the slot exists"), update: async () => assert.fail("the committed run is immutable"),
  } };
  const database = { query: operation => operation(tx), transaction: operation => operation(tx) };
  const store = createMysqlDailySelectionStore(database, {}, { hourly: { localEvidence: false } });
  await assert.rejects(store.acquire(day, batch, selectionHash("batch-owner"), 4), { reason: "conflicting-request" });
  await assert.rejects(store.inspectPreMatchBatch(scope), { reason: "conflicting-request" });
});

test("preparation retries missing prices without blocking history collection", async () => {
  const window = preMatchBatchWindow(day, day);
  let now = window.prepareDeadlineAt - 6 * 60_000;
  const calls = [];
  const context = { deadlineAt: window.prepareDeadlineAt, signal: new AbortController().signal,
    async checkpoint() { assert.ok(now < window.prepareDeadlineAt); } };
  const work = createPreMatchBatchWork({ now: () => now, async pause(ms) { now += ms; },
    async prepareFixtures() { calls.push("fixtures"); return true; },
    async collectOdds() { calls.push("odds"); throw new Error("transient provider response"); },
    async collectHistory() { calls.push("history"); },
    reportCollectionFailure(phase) { calls.push(`${phase}-failed`); } });
  assert.deepEqual(await work.prepare(window, context), { status: "succeeded" });
  assert.deepEqual(calls, ["fixtures", "odds", "odds-failed", "history"]);
  assert.equal(now, window.prepareDeadlineAt - 60_000);
});

test("forecast readiness short-circuits proven play and reports insufficient history", async () => {
  const window = preMatchBatchWindow(day), home = { teamId: randomUUID() }, away = { teamId: randomUUID() };
  const fixtureId = randomUUID(), cycleId = randomUUID(), kickoffAt = window.firstKickoffAt;
  const member = { cycle: { id: cycleId }, context: { fixtureId, externalFixtureId: 10, home, away, kickoffAt, cutoffAt: window.prepareDeadlineAt } };
  const observation = { provider: "api-football", fixtureId, cycleId, externalFixtureId: 10, kickoffAt, status: "live",
    retrievedAt: window.prepareDeadlineAt, providerUpdatedAt: null, actualStartedAt: null, evidenceRef: "verified-play" };
  const calls = [];
  let earlyPlay = true;
  const database = { transaction: (read) => read({ async $queryRaw(query) {
    const statement = Array.isArray(query) ? query.join("?") : query.sql;
    if (statement.includes("FROM PredictionPublicationBarrier")) {
      calls.push("barrier");
      return earlyPlay ? [{ fixtureId, closedAt: new Date(observation.retrievedAt), recordedAt: new Date(observation.retrievedAt),
        observationJson: JSON.stringify(observation), validIntegrity: true }] : [];
    }
    if (statement.includes("FROM FootballSeason")) calls.push("history");
    else assert.fail("unexpected SQL query");
    return [];
  } }) };
  assert.deepEqual(await readPreMatchForecastReadiness(database, member), { eligibilityIssue: "early-play", inputIssues: [] });
  assert.deepEqual(calls, ["barrier"]);
  earlyPlay = false;
  calls.length = 0;
  assert.deepEqual(await readPreMatchForecastReadiness(database, member),
    { eligibilityIssue: null, inputIssues: ["insufficient-local-history"] });
  assert.deepEqual(calls, ["barrier", "history"]);
});

test("the dated forecast exception continues to wait for all jobs", async () => {
  const window = preMatchBatchWindow(day, day);
  let now = window.prepareDeadlineAt;
  const calls = [];
  const scopedRun = { runId: "scoped-run", total: 3, terminal: 0 };
  const database = { query: operation => operation({ async $queryRaw(parts, runId) {
    const sql = parts.join("?");
    assert.match(sql, /job\.state IN \('succeeded','failed','expired'\)/u);
    assert.match(sql, /job\.id = entry\.jobId AND job\.refreshRunId = entry\.runId\s+AND job\.refreshFixtureId = entry\.fixtureId AND job\.refreshCycleId = entry\.cycleId/u);
    assert.equal(runId, scopedRun.runId);
    calls.push("inspect");
    assert.match(sql, /prediction\.jobId = entry\.jobId AND fixture\.kickoff=entry\.kickoffAt/u);
    assert.doesNotMatch(sql, /ProviderOddsSnapshot|FixtureOddsState/u);
    const elapsed = now - window.prepareDeadlineAt;
    return [{ total: 3n, terminal: elapsed < 10_000 ? 2n : 3n, ready: 2n }];
  } }) };
  const context = { deadlineAt: window.deadlineAt, signal: new AbortController().signal, async checkpoint() {} };
  const work = createPreMatchBatchWork({ now: () => now, async pause(ms) { calls.push("wait"); now += ms; },
    inspectRun: () => inspectPreMatchForecastJobs(database, scopedRun.runId, scopedRun.total),
    async processSlips(scoped, input, runId, partialCoverage) {
      assert.equal(scoped, window);
      assert.equal(input, context);
      assert.equal(runId, "scoped-run");
      assert.equal(partialCoverage, true);
      calls.push("slips");
      return { status: "succeeded" };
    } });
  assert.deepEqual(await work.process(window, context), { status: "succeeded" });
  assert.deepEqual(calls, ["inspect", "wait", "inspect", "wait", "inspect", "slips"]);
  assert.equal(scopedRun.terminal, 0, "The cached run projection does not gate processing.");
});

test("an ordinary day starts slip preparation with accepted forecasts while other jobs are pending", async () => {
  const window = preMatchBatchWindow(day), now = window.prepareDeadlineAt;
  const calls = [];
  const work = createPreMatchBatchWork({ now: () => now, pause: () => assert.fail("A pending job cannot delay ready fixtures"),
    async inspectRun() { return { runId: "scope", total: 100, terminal: 99, ready: 99 }; },
    async processSlips(_window, _context, runId, partialCoverage) {
      calls.push({ runId, partialCoverage });
      return { status: "succeeded" };
    } });
  const context = { deadlineAt: window.deadlineAt, signal: new AbortController().signal, async checkpoint() {} };
  assert.deepEqual(await work.process(window, context), { status: "succeeded" });
  assert.deepEqual(calls, [{ runId: "scope", partialCoverage: true }]);
});

test("the processor marks a fully ready cohort complete", async () => {
  const window = preMatchBatchWindow(day);
  const context = { deadlineAt: window.deadlineAt, signal: new AbortController().signal, async checkpoint() {} };
  const work = createPreMatchBatchWork({ now: () => window.prepareDeadlineAt,
    async inspectRun() { return { runId: "complete", total: 2, terminal: 2, ready: 2 }; },
    async processSlips(_window, _context, runId, partialCoverage) {
      assert.equal(runId, "complete");
      assert.equal(partialCoverage, false);
      return { status: "succeeded" };
    } });
  assert.deepEqual(await work.process(window, context), { status: "succeeded" });
});

test("the dated production workload can be replayed against the 40-minute forecast deadline", async (t) => {
  const window = preMatchBatchWindow(day), total = 1_011, forecastDeadline = preMatchBatchForecastDeadline(window);
  // Approximate the dated batch's successful-attempt mean 6.38 s, median 6.26 s and p95 7.61 s.
  // Every fixture is treated as ready, with a deterministic permutation of the latency distribution.
  const latency = [[25, 4_900], [50, 6_260], [86, 6_700], [95, 7_610], [99, 9_000], [100, 13_000]];
  async function replay(lanes, slowdown = 1) {
    const laneClocks = Array.from({ length: lanes }, () => window.prepareDeadlineAt), completions = [];
    for (let index = 0; index < total; index++) {
      const quantile = (index * 73 % total + 0.5) / total * 100;
      const duration = latency.find(([upper]) => quantile <= upper)[1];
      const lane = laneClocks.indexOf(Math.min(...laneClocks));
      laneClocks[lane] += Math.round(duration * slowdown);
      if (laneClocks[lane] < forecastDeadline) completions.push(laneClocks[lane]);
    }
    let now = window.prepareDeadlineAt, readyAt = 0;
    const work = createPreMatchBatchWork({ now: () => now, async pause(ms) { now += ms; },
      async inspectRun() {
        const terminal = now >= forecastDeadline ? total : completions.filter(at => at <= now).length;
        return { runId: "synthetic-run", total, terminal, ready: terminal };
      },
      async processSlips() { readyAt = now; return { status: "succeeded" }; } });
    const context = { deadlineAt: window.deadlineAt, signal: new AbortController().signal, async checkpoint() {} };
    assert.deepEqual(await work.process(window, context), { status: "succeeded" });
    const finishSeconds = Math.round((Math.max(...laneClocks) - window.prepareDeadlineAt) / 1_000);
    assert.ok(readyAt < window.deadlineAt);
    t.diagnostic(`${lanes} lanes at ${slowdown}x latency: ${completions.length}/${total} finished, ${finishSeconds}s for full modeled workload`);
    return completions.length;
  }
  assert.ok(await replay(2) < total);
  assert.equal(await replay(3), total);
  assert.equal(await replay(4), total);
  assert.ok(await replay(3, 1.2) < total);
  assert.equal(await replay(4, 1.2), total);
});

test("one failed date import does not suppress the next date or invent a receipt", async () => {
  const window = preMatchBatchWindow(day), attempts = [], records = [];
  await collectPreMatchBatchDateOdds(window, { deadlineAt: window.prepareDeadlineAt, signal: new AbortController().signal,
    async checkpoint() {}, async recordUsage(record) { records.push(record); } }, {
    database: { query: async () => [{}] }, policy: oddsPolicy(), now: () => window.startAt + 60000,
    providerDay: { accountId: oddsHash("batch"), endsAt: window.prepareDeadlineAt },
    usage: async () => ({ remaining: 100, used: 0, oddsUsed: 0 }), allowance: { floor: 10, spare: 20, reserve: 0 },
    service: { async importDate({ date }) {
      attempts.push(date);
      if (date === day) throw new Error("temporary outage");
      return { status: "complete", batchId: oddsHash("tomorrow"), requestsDispatched: 1 };
    } },
  });
  assert.deepEqual(attempts, [day, tomorrow]);
  assert.equal(records.length, 1);
});

test("ordinary preparation warms discovery before forecast jobs without blocking history on failure", async () => {
  const window = preMatchBatchWindow(day);
  let now = window.prepareDeadlineAt - 31 * 60_000;
  const calls = [];
  const work = createPreMatchBatchWork({ now: () => now, async pause(ms) { now += ms; },
    async prepareFixtures() { return true; }, async collectOdds() { calls.push("odds"); },
    async collectHistory() { calls.push("history"); },
    async collectDiscovery() {
      assert.ok(now >= window.prepareDeadlineAt - 30 * 60_000);
      throw new Error("provider unavailable");
    },
    reportCollectionFailure(phase) { calls.push(phase); } });
  const context = { deadlineAt: window.prepareDeadlineAt, signal: new AbortController().signal, async checkpoint() {} };
  assert.equal((await work.prepare(window, context)).status, "succeeded");
  assert.deepEqual(calls.slice(0, 5), ["odds", "history", "odds", "discovery", "history"]);
});
