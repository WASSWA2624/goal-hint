import assert from 'node:assert/strict';
import test from 'node:test';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { recoverBestSlips } from '../src/server/slips/recover-best-slips.ts';

const day = '2026-12-07';
const window = preMatchBatchWindow(day);
const at = window.startAt + 30 * 60_000;
const plan = { day, runId: '4a67bb42-813a-4015-af2a-cf35fe6a52e5', version: 5, preparedAt: at, batches: [], chunks: [] };
function harness({ databaseAt = at, completed = plan, verifyPublicOdds = () => true } = {}) {
  return {
    database: { query: run => run({ $queryRaw: async () => [{ at: new Date(databaseAt) }],
      riskPolicyRevision: { findFirst: async () => null }, automaticPickClaim: { findMany: async () => [] },
      publishedSlip: { count: async () => 0 } }) },
    competitionIds: [],
    verifyPublicOdds,
    readCompletedPlan: async () => completed,
    now: () => databaseAt,
  };
}

test('recovery previews its read-only sealed plan and returns the approval hash', async () => {
  const result = await recoverBestSlips(harness(), window, new AbortController().signal);
  assert.equal(result.mode, 'preview');
  assert.equal(result.planHash, evidenceFingerprint(plan));
  assert.equal(result.eligibleSelections, 0);
  assert.equal(result.bands.length, 5);
  assert.ok(result.bands.every(row => row.status === 'preview' && row.generated === 0 && row.published === 0));
});

test('recovery requires an open window, rights and the verified plan identity', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(recoverBestSlips(harness({ databaseAt: window.deadlineAt }), window, signal), /invalid-input/);
  await assert.rejects(recoverBestSlips(harness({ verifyPublicOdds: () => false }), window, signal), /unauthorized/);
  await assert.rejects(recoverBestSlips(harness(), window, signal, 'a'.repeat(64)), /invalid-input/);
  await assert.rejects(recoverBestSlips(harness({ completed: null }), window, signal), /unavailable/);
  const old = { ...plan, version: 4 };
  await assert.rejects(recoverBestSlips(harness({ completed: old }), window, signal, evidenceFingerprint(old)), /invalid-input/);
});
