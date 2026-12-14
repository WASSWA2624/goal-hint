import test from 'node:test';
import assert from 'node:assert/strict';
import { withPredictionPipeline } from './prediction-pipeline.mjs';
import { refreshHarness } from './helpers/refresh-fixtures.mjs';
import { createPredictionRefreshService } from '../src/server/refresh/refresh-service.ts';
import { createJobWorker } from '../src/server/jobs/job-worker.ts';
import { createJobRegistry } from '../src/server/jobs/job-registry.ts';
import { evidenceHash } from './helpers/evidence-fixtures.mjs';
import { evidenceFingerprint, evidenceSerialize } from '../src/server/evidence/evidence-input.ts';
import { refreshPin } from '../src/server/refresh/refresh-input.ts';
import { parseForecastSourceReceipts } from '../src/server/fallback/source-receipts.ts';
import { readSourceReceipts } from '../src/server/comparison/source-receipts-read.ts';

test('one manifest-owned prediction refresh through real MySQL services', { timeout: 300000 }, async (t) => {
  await withPredictionPipeline(t, async (db) => {
    const scenarios = [{}, { ai: 'invalid' }, { ai: 'outage' }, { ai: 'timeout' }, { missing: true }, { ai: 'budget' },
      { ai: 'partial' }, { ai: 'invalid', fallback: 'none' }, { ai: 'partial', fallback: 'timeout' }, { research: true },
      { ai: 'invalid', fallback: 'outage' }, { observation: 'outage' }, { observation: 'live' }, {}, {}, {}, {}];
    const h = await refreshHarness(db, scenarios);
    async function storedIntent(jobId) {
      const [row] = await db.a.query((tx) => tx.$queryRaw`SELECT CAST(body AS CHAR) AS body,
        integrity = SHA2(CAST(body AS CHAR), 256) AS sealed FROM PredictionRefreshIntent WHERE jobId = ${jobId}`);
      assert.equal(Number(row.sealed), 1);
      return JSON.parse(row.body);
    }
    async function execute(index) {
      h.source.clock.value = db.now(); assert.equal(await h.worker.runOnce(), true);
      const outcome = await h.outcome(index);
      if (!outcome) t.diagnostic(JSON.stringify({ index, job: await h.job(index), events: h.events.slice(-4) }));
      assert.ok(outcome); return outcome;
    }
    await t.test('valid AI publishes all groups without provider leakage or fallback calls', async () => {
      const outcome = await execute(0); assert.equal(outcome.outcome, 'published'); assert.equal(h.calls.fallback.length, 0);
      assert.equal(h.calls.ai.length, 1); assert.equal(outcome.costs.ai.requests, 1n);
      assert.equal(outcome.costs.research.reason, 'unknown-job');
      const prompt = JSON.stringify(h.calls.ai[0].prompt);
      assert.equal(prompt.includes('API-Football fallback'), false); assert.equal(prompt.includes('away-win":0.5'), false);
      const revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
      const intent = await h.store.intent(outcome.jobId), stored = await storedIntent(outcome.jobId);
      assert.equal(revision.candidate.context.pin.id, intent.pin.id);
      assert.equal(stored.storageVersion, 2);
      assert.equal(Object.hasOwn(stored.member, 'manifest'), false);
      assert.equal(stored.manifestHash, evidenceFingerprint(h.selected.manifest));
      assert.deepEqual(intent.member.manifest, h.selected.manifest);
    });
    for (const [index, reason] of [[1,'invalid-output'],[2,'uncertain-usage'],[3,'timeout'],[4,'insufficient-evidence'],[5,'job-budget-exhausted']]) {
      await t.test(`AI ${reason} uses bounded provider fallback`, async () => {
        const before = h.calls.fallback.length, outcome = await execute(index);
        assert.equal(outcome.outcome, 'published'); assert.equal(h.calls.fallback.length, before + 1);
        assert.equal(outcome.phases.ai, reason);
        const revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
        assert.equal(revision.candidate.markets['match-result'].market.source, 'api-football');
      });
    }
    await t.test('partial fallback preserves valid AI and match-result/double-chance ownership', async () => {
      const outcome = await execute(6), revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
      const markets = revision.candidate.markets;
      assert.equal(markets['match-result'].market.source, 'api-football'); assert.equal(markets['double-chance'].market.source, 'api-football');
      assert.equal(markets['total-goals'].market.source, 'ai');
    });
    await t.test('no usable source records unavailable', async () => {
      assert.equal((await execute(7)).outcome, 'unavailable');
    });
    await t.test('fallback timeout preserves valid AI groups', async () => {
      const outcome = await execute(8); assert.equal(outcome.outcome, 'published');
      const revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
      assert.equal(revision.candidate.markets['total-goals'].market.source, 'ai');
      assert.equal(revision.candidate.markets['match-result'].available, false);
    });
    await t.test('limited news does not force fallback; research and AI costs remain separate', async () => {
      const before = h.calls.fallback.length, outcome = await execute(9);
      assert.equal(outcome.outcome, 'published'); assert.equal(h.calls.fallback.length, before);
      assert.equal(h.calls.research.length, 1); assert.equal(outcome.costs.ai.requests, 1n); assert.equal(outcome.costs.research.requests, 1n);
      const revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
      assert.equal(revision.candidate.markets['match-result'].provenance.evidence.coverage.limitedNews, true);
    });
    await t.test('provider outage produces an auditable unavailable outcome', async () => { assert.equal((await execute(10)).outcome, 'unavailable'); });
    await t.test('missing fresh status fails without publishing', async () => { assert.equal((await execute(11)).reason, 'observation-unavailable'); });
    await t.test('fresh early play closes lifecycle before publication', async () => {
      const outcome = await execute(12); assert.equal(outcome.outcome, 'skipped');
      const display = await db.publisher.displayForFixture(outcome.fixtureId); assert.equal(display.cycle.state, 'closed'); assert.equal(display.revision, null);
    });
    await t.test('worker death after AI dispatch recovers pinned identity and never redispatches AI', async () => {
      const lease = await db.queue.claim(evidenceHash('dead-refresh-worker'), h.jobs.types);
      const member = await h.store.loadMember(lease), plan = h.configure(member);
      await h.store.saveIntent(lease, { member, plan, pin: refreshPin(member, plan) });
      const stored = await storedIntent(lease.jobId), first = await storedIntent(await h.jobIdAt(0));
      assert.equal(stored.storageVersion, 2);
      assert.equal(Object.hasOwn(stored.member, 'manifest'), false);
      assert.equal(stored.manifestHash, first.manifestHash, 'each fixture references the same run manifest');
      assert.notEqual(stored.member.jobId, first.member.jobId);
      // Persist real evidence before dying at the next outbound boundary.
      await h.store.start(lease, 'evidence');
      const evidence = await h.serviceOptions.evidence.collect(plan.evidence);
      assert.equal(evidence.status, 'collected'); await h.store.complete(lease, 'evidence', evidence);
      await h.store.start(lease, 'ai');
      await assert.rejects(h.store.complete(lease, 'ai', { status: 'denied' }, [{ provider: 'ai', requestReference: evidenceHash('invalid-usage'),
        costReference: null, phase: 'completed', requests: -1, durationMs: null }]));
      assert.equal(await h.store.stage(lease.jobId, 'ai', 'completed'), null, 'usage failure rolls the completed stage back');
      await db.queue.retry(lease, 'lease-expired', true); db.setTime(db.now() + 101);
      const before = h.calls.ai.length, outcome = await execute(13);
      assert.equal(outcome.outcome, 'published'); assert.equal(h.calls.ai.length, before); assert.equal(outcome.phases.ai, 'uncertain-usage');
      assert.equal(evidenceFingerprint((await h.store.intent(lease.jobId)).plan), evidenceFingerprint(plan));
    });
    await t.test('published replay returns the original revision after an ambiguous response', async () => {
      let first = true;
      const service = createPredictionRefreshService({ ...h.serviceOptions, publisher: { async publish(input, lease) {
        const result = await db.publisher.publish(input, lease);
        if (first) { first = false; throw new Error('synthetic lost commit response'); } return result;
      } } });
      const worker = createJobWorker({ queue: db.queue, registry: createJobRegistry([service.definition]), ownerId: evidenceHash('ambiguous-worker') });
      const before = h.calls.ai.length; await worker.runOnce(); db.setTime(db.now() + 101);
      const accepted = await h.store.publication(await h.jobIdAt(14)); assert.ok(accepted);
      await worker.runOnce(); const outcome = await h.outcome(14);
      assert.equal(outcome.revisionId, accepted.revision.id); assert.equal(h.calls.ai.length, before + 1);
      assert.equal((await db.queue.usage(outcome.jobId)).filter((usage) => usage.provider === 'ai').reduce((sum, usage) => sum + usage.requests, 0), 1);
    });
    await t.test('a saved legacy intent still resumes beside compact intents in the same run', async () => {
      const lease = await db.queue.claim(evidenceHash('legacy-refresh-worker'), h.jobs.types);
      const member = await h.store.loadMember(lease), plan = h.configure(member), pin = refreshPin(member, plan);
      const encoded = evidenceSerialize({ member, plan, pin });
      await db.a.query((tx) => tx.$executeRaw`INSERT INTO PredictionRefreshIntent (jobId, integrity, body)
        VALUES (${lease.jobId}, SHA2(CAST(JSON_EXTRACT(${encoded}, '$') AS CHAR), 256), JSON_EXTRACT(${encoded}, '$'))`);
      const restored = await h.store.intent(lease.jobId);
      assert.deepEqual(restored.member.manifest, h.selected.manifest);
      assert.equal(evidenceFingerprint(restored.plan), evidenceFingerprint(plan));
      assert.deepEqual(restored.pin, pin);
      await db.queue.retry(lease, 'lease-expired', true);
      db.setTime(db.now() + 101);
      const outcome = await execute(15);
      assert.equal(outcome.outcome, 'published');
      assert.equal(outcome.jobId, lease.jobId);
      const stored = await storedIntent(outcome.jobId);
      assert.equal(Object.hasOwn(stored, 'storageVersion'), false);
      assert.equal(stored.member.manifest.runId, h.selected.manifest.runId);
    });
    await t.test('two workers claim once and aggregate progress counts terminal outcomes honestly', async () => {
      const other = createJobWorker({ queue: db.otherQueue, registry: h.jobs, ownerId: evidenceHash('second-worker') });
      await Promise.all([h.worker.runOnce(), other.runOnce()]);
      assert.equal((await h.outcome(16)).outcome, 'published');
      const progress = await h.service.reconcileRun(h.selected.selected.runId);
      assert.equal(progress.total, scenarios.length); assert.equal(progress.terminal, scenarios.length); assert.equal(progress.finished, true);
      assert.equal(progress.completed, scenarios.length - 1); // Status outage is a failed terminal job.
      assert.equal(await h.worker.runOnce(), false);
    });
    await t.test('orchestration records are append-only for the worker role', async () => {
      const jobId = await h.jobIdAt(0);
      for (const table of ['PredictionRefreshIntent','PredictionRefreshStage','PredictionRefreshOutcome']) {
        await assert.rejects(db.a.query((tx) => tx.$executeRawUnsafe(`UPDATE ${table} SET integrity = ? WHERE jobId = ?`, evidenceHash('tamper'), jobId)));
      }
    });
    await t.test('unapproved allocations cannot consume fallback/status capacity or cross cost identities', async () => {
      const { parseRefreshPlan } = await import('../src/server/refresh/refresh-input.ts');
      const intent = await h.store.intent(await h.jobIdAt(0));
      for (const alter of [
        (plan) => { plan.footballRequestLimit = 1; },
        (plan) => { plan.fallback.maxElapsedMs = 20000; },
        (plan) => { plan.ai.job.costCapUsdPicos = -1n; },
        (plan) => { plan.ai.request.attemptId = evidenceHash('another-paid-attempt'); },
        (plan) => { plan.ai.request.maximum.inputTokens = plan.ai.job.inputTokenLimit + 1; },
        // Pacing retries are allowed only while a single dispatch remains the whole allowance.
        (plan) => { plan.observation.bounds.retry.maxAttempts = 2; plan.observation.bounds.maxRequests = 2; },
        (plan) => { plan.fallback.bounds.retry.maxAttempts = 2; plan.fallback.bounds.maxRequests = 2; },
      ]) {
        const changed = structuredClone(intent.plan); alter(changed);
        assert.throws(() => parseRefreshPlan(changed, intent.member), (error) => error.reason === 'policy-required');
      }
    });
    await t.test('a valid compact row seal cannot substitute another manifest hash', async () => {
      const jobId = await h.jobIdAt(0), wrongHash = evidenceHash('unrelated-manifest');
      await db.instance.executeAdmin(`UPDATE PredictionRefreshIntent SET
        integrity = SHA2(CAST(JSON_SET(body, '$.manifestHash', '${wrongHash}') AS CHAR), 256),
        body = JSON_SET(body, '$.manifestHash', '${wrongHash}') WHERE jobId = '${jobId}'`);
      assert.equal((await storedIntent(jobId)).manifestHash, wrongHash);
      await assert.rejects(h.store.intent(jobId), (error) => error.reason === 'unavailable');
    });
  });
});

test('provider-fallback-only plans publish without a model pin or AI dispatch', { timeout: 300000 }, async (t) => {
  await withPredictionPipeline(t, async (db) => {
    const scenarios = [{ aiPlan: 'none' }, { aiPlan: 'none', fallback: 'none' }, { aiPlan: 'none' }];
    const h = await refreshHarness(db, scenarios);
    async function execute(index) {
      h.source.clock.value = db.now(); assert.equal(await h.worker.runOnce(), true);
      const outcome = await h.outcome(index);
      if (!outcome) t.diagnostic(JSON.stringify({ index, job: await h.job(index), events: h.events.slice(-4) }));
      assert.ok(outcome); return outcome;
    }
    await t.test('fallback publishes match result and double chance with no pin', async () => {
      const outcome = await execute(0);
      assert.equal(outcome.outcome, 'published'); assert.equal(outcome.phases.ai, 'unconfigured');
      assert.equal(h.calls.ai.length, 0); assert.equal(h.calls.fallback.length, 1);
      const intent = await h.store.intent(outcome.jobId); assert.equal(intent.pin, null); assert.equal(intent.plan.ai, null);
      const revision = (await db.publisher.displayForFixture(outcome.fixtureId)).revision;
      assert.equal(revision.candidate.context.pin, null);
      assert.equal(revision.candidate.markets['match-result'].market.source, 'api-football');
      assert.equal(revision.candidate.markets['double-chance'].market.source, 'api-football');
      assert.equal(revision.candidate.markets['total-goals'].available, false);
      assert.equal((await db.queue.usage(outcome.jobId)).filter((usage) => usage.provider === 'ai').length, 0);
    });
    await t.test('no provider forecast records unavailable without AI', async () => {
      assert.equal((await execute(1)).outcome, 'unavailable'); assert.equal(h.calls.ai.length, 0);
    });
    await t.test('a model without an AI allocation, or the reverse, is refused', async () => {
      const { parseRefreshPlan } = await import('../src/server/refresh/refresh-input.ts');
      const intent = await h.store.intent(await h.jobIdAt(0));
      const withModel = structuredClone(intent.plan); withModel.modelVersionId = h.model.id;
      assert.throws(() => parseRefreshPlan(withModel, intent.member), (error) => error.reason === 'policy-required');
      delete scenarios[0].aiPlan; const full = h.configure(intent.member); scenarios[0].aiPlan = 'none';
      assert.ok(full.ai);
      const withAi = { ...structuredClone(intent.plan), ai: full.ai };
      assert.throws(() => parseRefreshPlan(withAi, intent.member), (error) => error.reason === 'policy-required');
    });
  });
});

test('provider baseline publication retains matched AI shadow output in immutable MySQL stages', { timeout: 400000 }, async (t) => {
  await withPredictionPipeline(t, async (db) => {
    const h = await refreshHarness(db, [{}, { fallback: 'none' }, { fallback: 'outage' }], {
      fallbackSelectionPolicy: 'provider-baseline',
    });
    for (let index = 0; index < 3; index++) {
      h.source.clock.value = db.now();
      assert.equal(await h.worker.runOnce(), true);
      const outcome = await h.outcome(index);
      assert.ok(outcome);
      const primary = (await h.store.stage(outcome.jobId, 'ai', 'completed')).value;
      const baseline = (await h.store.stage(outcome.jobId, 'fallback', 'completed')).value;
      assert.equal(primary.status, 'candidate');
      assert.equal(primary.output.markets.markets['match-result'].market.source, 'ai');
      assert.equal(evidenceFingerprint(primary.output.context), evidenceFingerprint(baseline.candidate.context.context));
      assert.equal(primary.pin.id, baseline.candidate.context.pin.id);
      assert.equal(primary.output.evidenceHash, baseline.candidate.context.evidenceHash);
      const display = await db.publisher.displayForFixture(outcome.fixtureId);
      if (index === 0) {
        assert.equal(outcome.outcome, 'published');
        const selected = display.revision.candidate.markets;
        assert.equal(selected['match-result'].market.source, 'api-football');
        assert.equal(selected['double-chance'].market.source, 'api-football');
        assert.equal(selected['match-result'].fallback.reason, 'provider-baseline');
        assert.equal(selected['total-goals'].available, false);
        assert.notEqual(primary.output.markets.markets['match-result'].market.selectedProbability, selected['match-result'].market.selectedProbability);
        assert.deepEqual(selected['match-result'].timestamps, baseline.candidate.markets['match-result'].timestamps);
        assert.equal(display.revision.evidenceCutoffAt, primary.output.context.cutoffAt);
      } else {
        assert.equal(outcome.outcome, 'unavailable');
        assert.equal(display.revision, null, 'a provider failure cannot promote the retained shadow candidate');
      }
      await assert.rejects(db.a.query((tx) => tx.$executeRawUnsafe(
        'UPDATE PredictionRefreshStage SET integrity = ? WHERE jobId = ?', evidenceHash('shadow-tamper'), outcome.jobId)));
    }
    assert.equal(h.calls.ai.length, 3);
    assert.equal(h.calls.fallback.length, 3);
  }, { migrationTimeoutMs: 180000 });
});

test('retention, overlapping runs, freshness and paid-dispatch death recovery', { timeout: 300000 }, async (t) => {
  await withPredictionPipeline(t, async (db) => {
    const scenarios = [{}, {}, {}, {}, {}], h = await refreshHarness(db, scenarios);
    await h.worker.runOnce(); const original = await h.outcome(0), prior = (await db.publisher.displayForFixture(original.fixtureId)).revision;
    const old = await db.queue.claim(evidenceHash('old-daily-run-worker'), h.jobs.types);
    for (let index = 2; index < scenarios.length; index++) {
      const unused = await db.queue.claim(evidenceHash(`old-terminal-${index}`), h.jobs.types);
      await db.queue.retry(unused, 'non-retryable', false);
    }
    const dayTwo = db.now() + 86_400_000;
    const envelope = h.selected.manifest.entries[0].envelope;
    const { type, handlerVersion, payload, maxAttempts, timeoutMs, leaseMs, fallbackReserveMs, backoff } = envelope;
    const newer = await db.cohort('2026-10-10', db.first, { claim: false, rows: h.rows,
      refresh: { type, handlerVersion, payload: payload.input, maxAttempts, timeoutMs, leaseMs, fallbackReserveMs, backoff },
      selectionAt: dayTwo, afterSelectionAt: dayTwo });
    // Selection accepts a refresh template, rather than envelope-owned identity fields.
    assert.ok(newer.manifest.entries.length);
    scenarios[0].ai = 'invalid'; scenarios[0].fallback = 'none';
    h.source.clock.value = db.now(); await h.worker.runOnce();
    const { durableJobId } = await import('../src/server/jobs/job-input.ts');
    const retained = await h.service.outcome(durableJobId(newer.manifest.entries[0].envelope));
    await t.test('zero valid families retain the previous complete set with its original age', async () => {
      assert.equal(retained.outcome, 'retained-previous'); assert.equal(retained.revisionId, prior.id);
      const display = await db.publisher.displayForFixture(original.fixtureId);
      assert.equal(display.updateDelayed, true); assert.equal(display.revision.generationCompletedAt, prior.generationCompletedAt);
      assert.equal(display.revision.evidenceCutoffAt, prior.evidenceCutoffAt); assert.equal(display.revision.publishedAt, prior.publishedAt);
    });
    await t.test('newer run publishes while an older manifest member remains leased', async () => {
      h.source.clock.value = db.now(); await h.worker.runOnce();
      const accepted = await h.service.outcome(durableJobId(newer.manifest.entries[1].envelope));
      assert.equal(accepted.outcome, 'published');
      assert.equal(old.job.envelope.refresh.fixtureId, accepted.fixtureId);
      // Simulate expired old attempt using its owning queue; it cannot regain
      // prediction authority after a newer revision, even with approved settings.
      const member = await h.store.loadMember(old).catch((error) => error);
      assert.equal(member.reason, 'ineligible'); assert.equal(member.detail, 'older-run');
      await db.queue.retry(old, 'lease-expired', true).catch(() => {});
    });
    await t.test('worker death after a real paid dispatch keeps liability and cannot dispatch AI twice', async () => {
      // Old pending jobs expire on the next claim; current priority chooses the new member.
      let entered; const started = new Promise((resolve) => { entered = resolve; }); let release;
      scenarios[2].generate = async () => { entered(); return new Promise((resolve) => { release = resolve; }); };
      const controller = new AbortController(), before = h.calls.ai.length;
      h.source.clock.value = db.now(); const running = h.worker.runOnce(controller.signal);
      await Promise.race([started, new Promise((_resolve, reject) => setTimeout(() => reject(new Error('paid dispatch did not start')), 10000))]);
      controller.abort(); await running;
      const jobId = durableJobId(newer.manifest.entries[2].envelope);
      const liability = await h.costs.ai.jobSummary(jobId); assert.equal(liability.requests, 1n); assert.ok(liability.liabilityUsdPicos > 0n);
      delete scenarios[2].generate; db.setTime(db.now() + 101); h.source.clock.value = db.now();
      for (let attempt = 0; attempt < 3 && !await h.service.outcome(jobId); attempt++) await h.worker.runOnce();
      const recovered = await h.service.outcome(jobId);
      assert.equal(recovered.outcome, 'published'); assert.equal(recovered.phases.ai, 'uncertain-usage');
      assert.equal(h.calls.ai.length, before + 1); release({});
      assert.equal((await h.costs.ai.jobSummary(jobId)).requests, 1n);
    });
    await t.test('original stale status cannot publish or be refreshed by reading its receipt', async () => {
      const stale = createPredictionRefreshService({ ...h.serviceOptions, observation: { async collect(member) {
        const { lifecycleInput } = await import('./helpers/lifecycle-fixtures.mjs');
        return { input: lifecycleInput({ fixture: { id: member.context.fixtureId, externalId: member.context.externalFixtureId }, cycle: member.cycle },
          db.now() - 20000), requestsDispatched: 0, requestCountUnknown: false };
      } } });
      const worker = createJobWorker({ queue: db.queue, registry: createJobRegistry([stale.definition]), ownerId: evidenceHash('stale-status-worker') });
      await worker.runOnce(); const outcome = await stale.outcome(durableJobId(newer.manifest.entries[3].envelope));
      assert.equal(outcome.outcome, 'skipped'); assert.equal(outcome.reason, 'stale-observation');
    });
    await t.test('fresh earlier kickoff correction closes the cycle at its corrected cutoff', async () => {
      const corrected = createPredictionRefreshService({ ...h.serviceOptions, observation: { async collect(member) {
        const { lifecycleInput } = await import('./helpers/lifecycle-fixtures.mjs');
        return { input: lifecycleInput({ fixture: { id: member.context.fixtureId, externalId: member.context.externalFixtureId }, cycle: member.cycle },
          db.now(), { kickoffAt: db.now() + 300000 }), requestsDispatched: 1, requestCountUnknown: false };
      } } });
      const worker = createJobWorker({ queue: db.queue, registry: createJobRegistry([corrected.definition]), ownerId: evidenceHash('corrected-cutoff-worker') });
      await worker.runOnce(); const outcome = await corrected.outcome(durableJobId(newer.manifest.entries[4].envelope));
      assert.equal(outcome.outcome, 'skipped'); assert.equal((await db.publisher.displayForFixture(outcome.fixtureId)).cycle.state, 'closed');
    });
    await t.test('cutoff expiry is terminal and progress repair includes never-claimed jobs', async () => {
      db.setTime(Date.parse('2026-10-13T12:00:00Z'));
      await h.worker.runOnce();
      const oldProgress = await h.service.reconcileRun(h.selected.selected.runId);
      const newProgress = await h.service.reconcileRun(newer.selected.runId);
      assert.equal(oldProgress.finished, true); assert.equal(newProgress.finished, true);
    });
  });
});

test('provider-first plans publish the provider baseline beside AI and seal both source receipts', { timeout: 300000 }, async (t) => {
  await withPredictionPipeline(t, async (db) => {
    const providerPercent = { home: '60%', draw: '25%', away: '16%' };
    const scenarios = [{ sourceOrder: 'provider-first' }, {}, { sourceOrder: 'provider-first', ai: 'invalid', providerPercent },
      { sourceOrder: 'provider-first' }];
    const h = await refreshHarness(db, scenarios);
    async function execute(index, worker = h.worker) {
      h.source.clock.value = db.now(); assert.equal(await worker.runOnce(), true);
      const outcome = await h.outcome(index);
      if (!outcome) t.diagnostic(JSON.stringify({ index, job: await h.job(index), events: h.events.slice(-4) }));
      assert.ok(outcome); return outcome;
    }
    await t.test('the provider is requested beside a complete AI candidate and its rows pass the publication checks', async () => {
      const outcome = await execute(0); assert.equal(outcome.outcome, 'published');
      assert.equal(h.calls.ai.length, 1); assert.equal(h.calls.fallback.length, 1);
      assert.deepEqual(h.calls.fallback[0].requestedGroups, ['match-result', 'total-goals', 'both-teams-to-score']);
      const prompt = JSON.stringify(h.calls.ai[0].prompt);
      assert.equal(prompt.includes('away-win":0.5'), false, 'the AI input never sees the provider forecast');
      const markets = (await db.publisher.displayForFixture(outcome.fixtureId)).revision.candidate.markets;
      for (const family of ['match-result', 'double-chance']) {
        assert.equal(markets[family].market.source, 'api-football'); assert.deepEqual(markets[family].fallback, { reason: 'provider-first', detail: 'ai-shadow' });
      }
      for (const family of ['total-goals', 'both-teams-to-score']) { assert.equal(markets[family].market.source, 'ai'); assert.equal(markets[family].fallback, null); }
      const stage = await h.store.stage(outcome.jobId, 'fallback', 'completed'), sources = parseForecastSourceReceipts(stage.value.sources);
      assert.equal(sources.order, 'provider-first'); assert.equal(sources.ai.status, 'candidate'); assert.equal(sources['api-football'].status, 'candidate');
      assert.equal(sources.ai.markets.markets['match-result'].market.source, 'ai');
      assert.deepEqual(sources['api-football'].markets.markets['match-result'].market.probabilities,
        markets['match-result'].market.probabilities);
      const row = await db.a.query((tx) => tx.$queryRawUnsafe(`SELECT integrity = SHA2(CAST(body AS CHAR), 256) AS sealed
        FROM PredictionRefreshStage WHERE jobId = ? AND phase = 'fallback' AND kind = 'completed'`, outcome.jobId));
      assert.ok([true, 1, 1n].includes(row[0].sealed));
    });
    await t.test('a plan without an order keeps the original AI-first path: no provider call and no receipts', async () => {
      const before = h.calls.fallback.length, outcome = await execute(1);
      assert.equal(outcome.outcome, 'published'); assert.equal(h.calls.fallback.length, before);
      assert.equal(Object.hasOwn((await h.store.stage(outcome.jobId, 'fallback', 'completed')).value, 'sources'), false);
      assert.equal((await db.publisher.displayForFixture(outcome.fixtureId)).revision.candidate.audit.sourceOrder, undefined);
    });
    await t.test('invalid AI output still publishes the provider match result and records an unavailable AI receipt', async () => {
      const outcome = await execute(2); assert.equal(outcome.outcome, 'published');
      const markets = (await db.publisher.displayForFixture(outcome.fixtureId)).revision.candidate.markets;
      assert.deepEqual(markets['match-result'].fallback, { reason: 'provider-first', detail: 'invalid-output' });
      assert.equal(markets['match-result'].market.probabilities['home-win'], 179 / 300);
      assert.deepEqual(markets['match-result'].provenance.source.percentageRounding.reported, providerPercent);
      assert.equal(markets['total-goals'].available, false);
      const sources = parseForecastSourceReceipts((await h.store.stage(outcome.jobId, 'fallback', 'completed')).value.sources);
      assert.deepEqual([sources.ai.status, sources.ai.reason], ['unavailable', 'invalid-output']);
      assert.deepEqual(sources['api-football'].percentageRounding, markets['match-result'].provenance.source.percentageRounding);
    });
    await t.test('a replay after an interrupted publication reuses the sealed stages without a second provider call', async () => {
      let interrupted = true;
      const service = createPredictionRefreshService({ ...h.serviceOptions, publisher: { async publish(input, lease) {
        if (interrupted) { interrupted = false; throw new Error('synthetic interrupted publication'); }
        return db.publisher.publish(input, lease);
      } } });
      const worker = createJobWorker({ queue: db.queue, registry: createJobRegistry([service.definition]), ownerId: evidenceHash('provider-first-replay-worker') });
      h.source.clock.value = db.now(); await worker.runOnce();
      const jobId = await h.jobIdAt(3), calls = h.calls.fallback.length, aiCalls = h.calls.ai.length;
      assert.ok(await h.store.stage(jobId, 'fallback', 'completed')); assert.equal(await service.outcome(jobId), null);
      db.setTime(db.now() + 101); h.source.clock.value = db.now(); await worker.runOnce();
      const outcome = await service.outcome(jobId);
      assert.equal(outcome.outcome, 'published'); assert.equal(outcome.phases.fallback, 'reused'); assert.equal(outcome.phases.ai, 'reused');
      assert.equal(h.calls.fallback.length, calls); assert.equal(h.calls.ai.length, aiCalls);
    });
    await t.test('the private comparison reads only sealed receipts and refuses a tampered stage body', async () => {
      const [first, legacy, rounded] = await Promise.all([0, 1, 2].map(async (index) =>
        (await db.publisher.displayForFixture((await h.outcome(index)).fixtureId)).revision));
      const read = () => db.a.transaction((tx) => readSourceReceipts(tx, [first, legacy, rounded]), { isolationLevel: 'RepeatableRead' });
      const receipts = await read();
      assert.equal(receipts.get(first.jobId).order, 'provider-first'); assert.equal(receipts.has(legacy.jobId), false, 'legacy revisions have no receipts');
      assert.deepEqual(receipts.get(rounded.jobId)['api-football'].percentageRounding.reported, providerPercent);
      await db.instance.executeAdmin(`UPDATE PredictionRefreshStage SET body = JSON_SET(body, '$.value.sources.ai.version', 'tampered')
        WHERE jobId = '${first.jobId}' AND phase = 'fallback' AND kind = 'completed'`);
      const refused = await db.a.transaction((tx) => readSourceReceipts(tx, [first]).then(() => null, (error) => error), { isolationLevel: 'RepeatableRead' });
      assert.equal(refused?.code, 'unavailable', 'an integrity mismatch is unavailable, never a partial comparison');
    });
  });
});
