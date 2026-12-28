import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduledBestSlipBands } from '../src/domain/best-slip-odds-bands.ts';
import { bestSlipPublicationIntervalMs, rollingStagedSlipPlanVersion } from '../src/domain/best-slip-publication-hour.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { buildStagedBestSlips } from '../src/domain/staged-best-slips.ts';
import { preMatchBatchStageEnvelope } from '../src/server/football/pre-match-batch-job.ts';
import { durableJobId } from '../src/server/jobs/job-input.ts';
import { activateBestSlipPlan, fitStagedSlipPlan, runPreMatchSlipPublisher } from '../src/server/slips/staged-best-slip-plan.ts';
import { editorialFixtureId, pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const window = preMatchBatchWindow('2026-12-25');
const preparedAt = window.deadlineAt - 120_000;
const processJobId = durableJobId(preMatchBatchStageEnvelope(window, 'process'));
const runId = editorialFixtureId(90);
const bands = scheduledBestSlipBands.map(({ storageId }) => storageId);

function dailyPlan() {
  const { date, startAt, deadlineAt, releaseAt, firstKickoffAt, endKickoffExclusive } = window;
  // Each successive power of 2.50 falls in the next band. The best picks kick off last.
  const selections = [47, 47, 24, 0, 0].map((slot, index) => pricedEditorialSelection(index + 1, {
    odds: '2.50', probability: 0.99 - index * 0.02, bookmakerId: index + 1, at: preparedAt,
    kickoffAt: firstKickoffAt + slot * bestSlipPublicationIntervalMs,
  }));
  const { batches } = buildStagedBestSlips({ window, asOf: preparedAt, selections });
  return { version: rollingStagedSlipPlanVersion, day: date, processJobId, runId, preparedAt,
    startAt, deadlineAt, releaseAt, firstKickoffAt, endKickoffExclusive,
    batches: batches.map(batch => ({ ...batch, partialCoverage: false })) };
}

function activate(plan, append, valid = 1) {
  const database = { query: run => run({
    durableJob: { findUnique: async ({ where }) => {
      assert.equal(where.id, processJobId);
      return { state: 'succeeded', finishedAt: new Date(preparedAt + 1_000) };
    } },
    $queryRaw: async query => query?.join?.("").includes("UTC_TIMESTAMP") ? [{ at: new Date(preparedAt + 2000) }] : [{ processJobId, preparedAt: new Date(preparedAt), deadlineAt: new Date(window.deadlineAt),
      releaseAt: new Date(window.releaseAt), planText: JSON.stringify(plan), valid }],
  }) };
  return activateBestSlipPlan({ database, verifyPublicOdds: () => true, now: () => preparedAt + 2_000,
    store: { append } }, window);
}

test('previous sealed plans remain auditable but cannot activate new slips', async () => {
  const plan = dailyPlan();
  assert.deepEqual(plan.batches.map(({ oddsBand }) => oddsBand), bands);
  assert.deepEqual(plan.batches.map(({ slips }) => slips.length), [5, 2, 1, 1, 1]);
  const result = await activate(plan, () => assert.fail("A legacy plan cannot append."));
  assert.equal(result.unavailableReason, 'plan-missing');
});

test('shared anchors do not permit duplicate fixtures, unordered legs or corrupt plan evidence', async () => {
  let writes = 0;
  const append = async () => { writes++; return { status: 'published', appended: 1 }; };
  await assert.rejects(activate(dailyPlan(), append, 0));
  for (const tamper of [
    batches => { batches[0].slips[1] = batches[0].slips[0]; },
    batches => { batches.at(-1).slips[0].selections.reverse(); },
    batches => { batches.at(-1).slips[0].totalOdds = '49.99'; },
    batches => { batches.at(-1).slips[0].selections.at(-1).offer.decimal = '2.51'; },
  ]) {
    const plan = dailyPlan();
    tamper(plan.batches);
    await assert.rejects(activate(plan, append));
  }
  assert.equal(writes, 0);
});

test('a tight plan byte budget retains the highest-ranked slip from each band before second choices', async () => {
  const plan = dailyPlan();
  plan.batches[0].slips[0].selections[0].homeTeam.name = 'São José';
  const expected = { ...plan, batches: plan.batches.map(batch => ({
    ...batch, slips: batch.slips.slice(0, 1), searchLimited: batch.slips.length > 1,
  })) };
  const capacity = Buffer.byteLength(JSON.stringify(expected));
  const full = fitStagedSlipPlan(plan);
  assert.ok(Buffer.byteLength(full) > capacity);
  const text = fitStagedSlipPlan(plan, capacity);
  assert.equal(Buffer.byteLength(text), capacity);
  assert.deepEqual(JSON.parse(text), expected);
  assert.equal(fitStagedSlipPlan(plan), full);
  assert.throws(() => fitStagedSlipPlan(plan, 1), /storage limit/u);

  const result = await activate(JSON.parse(text), async () => ({ status: 'published', appended: 1 }));
  assert.equal(result.unavailableReason, "plan-missing");
});

test('the batch publisher retries an incomplete all-band pass and stops after one completed pass', async () => {
  let now = Date.parse(`${window.date}T01:45:00+03:00`), attempts = 0;
  const controller = new AbortController(), reports = [];
  await runPreMatchSlipPublisher({
    windowForDate: date => preMatchBatchWindow(date),
    async activate(activeWindow) {
      assert.equal(activeWindow.date, window.date);
      attempts++;
      return attempts === 1 ? { day: window.date, status: 'unavailable' }
        : { day: window.date, status: 'published', newSlips: 4 };
    },
    signal: controller.signal, once: false,
    onResult(result) { reports.push(result); if (result.status === 'published') controller.abort(); },
    now: () => now,
    async wait(milliseconds, signal) {
      assert.equal(signal, controller.signal);
      assert.equal(milliseconds, 5_000);
      now += milliseconds;
    },
  });
  assert.equal(attempts, 2);
  assert.deepEqual(reports.map(({ status }) => status), ['unavailable', 'published']);
});

test('a partially published day retries discovery and search until its outstanding bands are processed', async () => {
  let now = window.deadlineAt - 40_000;
  const controller = new AbortController(), calls = [];
  await runPreMatchSlipPublisher({
    windowForDate: date => preMatchBatchWindow(date), signal: controller.signal, once: false, now: () => now,
    async activate({ date }, retry) {
      calls.push(retry);
      if (calls.length === 1) return { day: date, status: 'published', newSlips: 1,
        stagedBandResults: [], needsDiscovery: true, searchLimited: true };
      return { day: date, status: 'published', newSlips: 2, stagedBandResults: [] };
    },
    onResult(result) { if (result.newSlips === 2) controller.abort(); },
    async wait(delay) { now += delay; assert.ok(now < window.deadlineAt); },
  });
  assert.deepEqual(calls, [{ refresh: false, retrySearch: false }, { refresh: true, retrySearch: true }]);
});
