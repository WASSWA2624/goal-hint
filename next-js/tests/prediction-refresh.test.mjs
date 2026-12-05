import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { predictorHarness } from './helpers/predictor-service-fixtures.mjs';
import { fallbackServiceSetup } from './helpers/fallback-service-fixtures.mjs';
import { createEvidenceService } from '../src/server/evidence/evidence-service.ts';
import { createPredictionRefreshService } from '../src/server/refresh/refresh-service.ts';
import { evidenceAuthority, evidenceContext, evidenceHash, evidencePolicy, evidenceSource } from './helpers/evidence-fixtures.mjs';

test('refresh cancellation stops primary AI before provider dispatch', async () => {
  const h = await predictorHarness(), controller = new AbortController(); controller.abort();
  const result = await h.predictor.predict(h.input, { signal: controller.signal, deadlineAt: h.clock.now() + 1000, check() {} });
  assert.equal(result.status, 'denied'); assert.equal(h.calls.length, 0);
});
test('refresh cancellation stops evidence before storage or research', async () => {
  const context = evidenceContext(), controller = new AbortController(); controller.abort(); let reads = 0;
  const service = createEvidenceService({ authority: evidenceAuthority(), clock: { now: () => context.analysisAt },
    store: { async find() { reads++; return null; }, async save() { throw new Error('unexpected save'); } },
    football: { async collect() { throw new Error('unexpected football call'); } }, research: null });
  const result = await service.collect({ requestId: evidenceHash('canceled-refresh-evidence'), context, policy: evidencePolicy(),
    footballPlan: null, researchPlan: null, cachedSources: [evidenceSource(context)], maxElapsedMs: 1000 },
  { signal: controller.signal, deadlineAt: context.analysisAt + 1000, check() {} });
  assert.equal(result.status, 'denied'); assert.equal(reads, 0);
});
test('refresh cancellation stops fallback without dispatching provider work', async () => {
  const h = fallbackServiceSetup({ reason: 'timeout' }), controller = new AbortController(); controller.abort();
  const result = await h.service.resolve(h.request(), { signal: controller.signal, deadlineAt: h.clock.now() + 1000, check() {} });
  assert.equal(result.status, 'denied'); assert.equal(h.collected.length, 0);
});
test('interrupted fallback composes valid AI through the shared resolver', () => {
  const h = fallbackServiceSetup({ output: { groups: { 'total-goals': { period: 'regulation-including-stoppage-time',
    line: 2.5, probabilities: { 'over-2.5': 0.6, 'under-2.5': 0.4 } } } } });
  const result = h.service.resolveWithoutProvider(h.request());
  assert.equal(result.status, 'candidate'); assert.equal(h.collected.length, 0);
  assert.equal(result.candidate.markets['total-goals'].market.source, 'ai');
  assert.equal(result.candidate.markets['match-result'].available, false);
  h.permissions.request = false;
  assert.equal(h.service.resolveWithoutProvider(h.request()).reason, 'not-authorized');
});

test('refresh settlement repairs only missing terminal outcomes and keeps progress reads explicit', async () => {
  const calls = [];
  let missing = [];
  const service = createPredictionRefreshService({ type: 'prediction.daily-refresh', handlerVersion: 1,
    costs: { ai: null, research: null },
    selection: {
      async inspect(runId) { calls.push(['inspect', runId]); return { manifest: {} }; },
      async progress(runId) { calls.push(['progress', runId]); return { total: 2, terminal: 2 }; },
    },
    store: {
      async unrecordedTerminal(runId) { calls.push(['missing', runId]); return missing; },
      async reconcileTerminal(runId, summaries) { calls.push(['repair', runId, [...summaries.keys()]]); },
    },
  });
  const runId = 'sealed-run';
  const envelope = { refresh: { runId } };
  await service.definition.settled({ state: 'pending', envelope });
  assert.deepEqual(calls, []);
  await service.definition.settled({ state: 'succeeded', envelope });
  assert.deepEqual(calls, [['missing', runId]]);

  missing = ['expired-job'];
  calls.length = 0;
  await service.definition.settled({ state: 'failed', envelope });
  assert.deepEqual(calls, [['missing', runId], ['repair', runId, missing]]);
  missing = [];
  calls.length = 0;
  assert.deepEqual(await service.reconcileRun(runId), { total: 2, terminal: 2, finished: true });
  assert.deepEqual(calls, [['inspect', runId], ['missing', runId], ['progress', runId]]);
});

test('scoped forecast intake preserves independent gaps and refuses proven early play before analysis', async () => {
  const refresh = { runId: randomUUID(), fixtureId: randomUUID(), cycleId: randomUUID() };
  const payload = { ...refresh, input: {}, runDate: '2026-12-05', rank: 0 };
  const context = { lease: { jobId: 'synthetic-job', job: { envelope: { payload, refresh } } },
    signal: new AbortController().signal, async checkpoint() {} };
  const outcomes = [];
  const inputIssues = ['insufficient-local-history', 'no-verified-pre-match-odds'];
  let readiness = { eligibilityIssue: null, inputIssues };
  const service = createPredictionRefreshService({ type: 'prediction.daily-refresh', handlerVersion: 1,
    costs: { ai: null, research: null }, clock: { now: () => Date.parse('2026-12-05T03:05:00Z') },
    inputReadiness: async () => readiness,
    configure: () => assert.fail('Incomplete inputs must never configure analysis'),
    store: { publication: async () => null, outcome: async () => null, loadMember: async () => ({}), intent: async () => null,
      async finish(_lease, outcome) { outcomes.push(outcome); } },
  });
  assert.deepEqual(await service.definition.handle(payload, context), { status: 'succeeded' });
  assert.equal(outcomes[0].outcome, 'unavailable');
  assert.equal(outcomes[0].reason, inputIssues[0]);
  assert.deepEqual(outcomes[0].inputIssues, inputIssues);
  readiness = { eligibilityIssue: 'early-play', inputIssues: [] };
  assert.deepEqual(await service.definition.handle(payload, context), { status: 'succeeded' });
  assert.equal(outcomes[1].outcome, 'skipped');
  assert.equal(outcomes[1].reason, 'early-play');
});
