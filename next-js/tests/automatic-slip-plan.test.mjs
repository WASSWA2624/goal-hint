import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduledBestSlipBands } from '../src/domain/best-slip-odds-bands.ts';
import { bestSlipPublicationIntervalMs, rollingStagedSlipPlanVersion } from '../src/domain/best-slip-publication-hour.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { buildStagedBestSlips } from '../src/domain/staged-best-slips.ts';
import { preMatchBatchStageEnvelope } from '../src/server/football/pre-match-batch-job.ts';
import { durableJobId } from '../src/server/jobs/job-input.ts';
import { activateBestSlipPlan, fitStagedSlipPlan } from '../src/server/slips/staged-best-slip-plan.ts';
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
    $queryRaw: async () => [{ processJobId, preparedAt: new Date(preparedAt), deadlineAt: new Date(window.deadlineAt),
      releaseAt: new Date(window.releaseAt), planText: JSON.stringify(plan), valid }],
  }) };
  return activateBestSlipPlan({ database, verifyPublicOdds: () => true, now: () => preparedAt + 2_000,
    store: { append } }, window);
}

test('sealed daily plans preserve quality order with repeated and descending kickoff windows', async () => {
  const plan = dailyPlan(), writes = [];
  const result = await activate(plan, async input => {
    writes.push(input);
    return { status: 'published', appended: input.slips.length };
  });
  assert.equal(result.status, 'published');
  assert.deepEqual(writes.map(({ oddsBand }) => oddsBand), bands);
  assert.deepEqual(writes.map(({ slips }) => slips.length), [5, 2, 1, 1, 1]);
  assert.deepEqual(writes[0].slips.map(({ selections }) =>
    (selections[0].kickoffAt - window.firstKickoffAt) / bestSlipPublicationIntervalMs), [47, 47, 24, 0, 0]);
  for (const write of writes) {
    assert.equal(write.runId, runId);
    assert.equal(write.stagedVersion, plan.version);
    assert.equal(write.independentBands, true);
    assert.equal(write.commitBefore, window.deadlineAt);
    assert.deepEqual(write.slips, plan.batches.find(batch => batch.oddsBand === write.oddsBand).slips);
  }
});

test('a failed middle band leaves later bands available and retries the original sealed slips', async () => {
  const plan = dailyPlan(), committed = new Map(), attempts = [];
  let failOnce = true;
  const append = async ({ oddsBand, slips }) => {
    attempts.push(oddsBand);
    if (oddsBand === '10-20' && failOnce) {
      failOnce = false;
      throw new Error('Temporary publication failure');
    }
    if (committed.has(oddsBand)) return { status: 'already-published', appended: 0 };
    committed.set(oddsBand, slips);
    return { status: 'published', appended: slips.length };
  };
  const partial = await activate(plan, append);
  assert.equal(partial.status, 'unavailable');
  assert.deepEqual(attempts, bands);
  assert.deepEqual(partial.stagedBandResults.map(({ published }) => published), [5, 2, 0, 1, 1]);
  assert.equal(partial.stagedBandResults[2].reason, 'unavailable');
  const retry = await activate(plan, append);
  assert.deepEqual(retry.stagedBandResults.map(({ published }) => published), [0, 0, 1, 0, 0]);
  assert.equal((await activate(plan, append)).newSlips, 0);
  for (const { oddsBand, slips } of plan.batches) assert.deepEqual(committed.get(oddsBand), slips);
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
  assert.equal(result.newBands, bands.length);
  assert.equal(result.searchLimited, true);
});
