import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { predictorHarness } from './helpers/predictor-service-fixtures.mjs';
import { fallbackServiceSetup } from './helpers/fallback-service-fixtures.mjs';
import { jobEnvelope } from './helpers/job-fixtures.mjs';
import { evidenceFingerprint, evidenceSerialize } from '../src/server/evidence/evidence-input.ts';
import { createEvidenceService } from '../src/server/evidence/evidence-service.ts';
import { durableJobId } from '../src/server/jobs/job-input.ts';
import { refreshArchiveJson } from '../src/server/refresh/refresh-archive.ts';
import { compactRefreshIntent, hydrateRefreshIntent, refreshIntentManifestReference } from '../src/server/refresh/refresh-intent-archive.ts';
import { createPredictionRefreshService } from '../src/server/refresh/refresh-service.ts';
import { evidenceAuthority, evidenceContext, evidenceHash, evidencePolicy, evidenceSource } from './helpers/evidence-fixtures.mjs';

test('compact intent storage shares the sealed manifest and restores the original refresh member', () => {
  const runId = randomUUID(), now = Date.parse('2026-10-09T15:00:00Z'), kickoffAt = now + 60_000;
  const entries = [0, 1].map((rank) => {
    const fixtureId = randomUUID(), cycleId = randomUUID();
    const envelope = jobEnvelope({ refresh: { runId, fixtureId, cycleId } });
    return { fixtureId, cycleId, kickoffAt, rank, envelope };
  });
  const manifest = { version: 1, runId, entries };
  const member = (entry) => ({ jobId: durableJobId(entry.envelope), manifest, entry, now,
    cycle: { id: entry.cycleId, fixtureId: entry.fixtureId, cutoffAt: kickoffAt - 30_000 },
    context: evidenceContext(undefined, { runId, fixtureId: entry.fixtureId, cycleId: entry.cycleId, analysisAt: now, cutoffAt: now, kickoffAt }) });
  const plan = { ai: { job: { costCapUsdPicos: 10n ** 38n - 1n } } };
  const intents = entries.map((entry) => ({ member: member(entry), plan, pin: null }));
  const sealed = { runId, manifestHash: evidenceFingerprint(manifest), manifestJson: evidenceSerialize(manifest) };
  for (const original of intents) {
    const legacyIntegrity = evidenceHash(original.member.jobId);
    const compact = compactRefreshIntent(original, legacyIntegrity);
    const compactBody = evidenceSerialize(compact);
    assert.equal(refreshIntentManifestReference(original), null);
    assert.deepEqual(hydrateRefreshIntent(original), original);
    assert.equal(compact.legacyIntegrity, legacyIntegrity);
    assert.equal(Object.hasOwn(compact.member, 'manifest'), false);
    assert.ok(Buffer.byteLength(compactBody) < Buffer.byteLength(evidenceSerialize(original)),
      'each compact intent should omit more shared-manifest bytes than its reference metadata adds');
    assert.deepEqual(refreshIntentManifestReference(compact), { runId, manifestHash: sealed.manifestHash });
    const decoded = refreshArchiveJson(compactBody);
    assert.deepEqual(hydrateRefreshIntent(decoded, sealed), original);
    assert.throws(() => hydrateRefreshIntent(decoded), { reason: 'unavailable' });
    assert.throws(() => hydrateRefreshIntent(decoded, { ...sealed, manifestJson: { ...manifest, entries: [] } }), { reason: 'unavailable' });
    const unrelated = entries[(original.member.entry.rank + 1) % entries.length];
    assert.throws(() => hydrateRefreshIntent({ ...decoded, member: { ...decoded.member, entry: unrelated } }, sealed), { reason: 'unavailable' });
    assert.throws(() => hydrateRefreshIntent({ ...decoded, member: { ...decoded.member, jobId: durableJobId(unrelated.envelope) } }, sealed),
      { reason: 'unavailable' });
  }
});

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

test('scoped forecast intake records history gaps and refuses proven early play before analysis', async () => {
  const refresh = { runId: randomUUID(), fixtureId: randomUUID(), cycleId: randomUUID() };
  const payload = { ...refresh, input: {}, runDate: '2026-12-05', rank: 0 };
  const context = { lease: { jobId: 'synthetic-job', job: { envelope: { payload, refresh } } },
    signal: new AbortController().signal, async checkpoint() {} };
  const outcomes = [];
  const inputIssues = ['insufficient-local-history'];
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
