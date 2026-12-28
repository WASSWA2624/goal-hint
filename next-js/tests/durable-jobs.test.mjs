import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { JobQueueError } from '../src/server/jobs/job-contract.ts';
import { durableJobId, parseJobEnvelope, retryDelay } from '../src/server/jobs/job-input.ts';
import { createJobRegistry, defineJob } from '../src/server/jobs/job-registry.ts';
import { createBearerJobIdentity, createJobTrigger } from '../src/server/jobs/job-trigger.ts';
import { createJobWorker } from '../src/server/jobs/job-worker.ts';
import { jobEnvelope, jobTestHash, jobTestRegistry } from './helpers/job-fixtures.mjs';

test('typed registry rejects unknown versions, invalid payloads, transforms, secrets and unbounded execution contracts', () => {
  const registry = jobTestRegistry(), envelope = jobEnvelope();
  assert.deepEqual(registry.validate(envelope), envelope);
  assert.ok(Object.isFrozen(registry.validate(envelope).payload));
  for (const overrides of [{ payload: { value: 0 } }, { payload: { value: 1, token: 'private' } }, { handlerVersion: 2 },
    { type: 'unknown' }, { maxAttempts: 17 }, { timeoutMs: Infinity }, { timeoutMs: 100, fallbackReserveMs: 100 },
    { leaseMs: 0 }, { expiresAt: envelope.notBefore }, { refresh: { runId: 'bad' } }, { extra: true },
    { payload: { value: BigInt(1) } }, { payload: 'x'.repeat(70_000) }]) assert.throws(() => registry.validate({ ...envelope, ...overrides }), JobQueueError);
  const transformed = defineJob({ type: 'test.noop', handlerVersion: 1, payload: z.number().transform((v) => v + 1), handle: async () => ({ status: 'succeeded' }) });
  assert.throws(() => createJobRegistry([transformed]).validate({ ...envelope, payload: 1 }), JobQueueError);
  assert.throws(() => createJobRegistry([transformed, transformed]), JobQueueError);
});
test('job identity ignores delivery attempts while distinguishing the durable request key and handler version', () => {
  const envelope = jobEnvelope();
  assert.equal(durableJobId(envelope), durableJobId({ ...envelope, payload: { value: 9 }, notBefore: envelope.notBefore + 1 }));
  assert.notEqual(durableJobId(envelope), durableJobId({ ...envelope, handlerVersion: 2 }));
  assert.notEqual(durableJobId(envelope), durableJobId({ ...envelope, idempotencyKey: jobTestHash('other') }));
  assert.throws(() => parseJobEnvelope({ ...envelope, payload: undefined }), JobQueueError);
});
test('exponential equal jitter is deterministic under a sample, capped and never zero', () => {
  const envelope = jobEnvelope();
  assert.equal(retryDelay(envelope, 1, 0), 50); assert.equal(retryDelay(envelope, 2, 0.5), 150);
  assert.equal(retryDelay(envelope, 16, 0), 500); assert.ok(retryDelay(envelope, 16, 0.999) < 1000);
  for (const sample of [-1, 1, NaN]) assert.throws(() => retryDelay(envelope, 1, sample), JobQueueError);
});
test('private trigger authenticates before reading, never executes handlers and returns only durable acknowledgement', async () => {
  let enqueues = 0, handlers = 0, secret = 's'.repeat(48);
  const registry = jobTestRegistry(async () => { handlers++; return { status: 'succeeded' }; });
  const queue = { async enqueue(envelope) { enqueues++; return { id: durableJobId(envelope), state: 'pending' }; } };
  const trigger = createJobTrigger({ queue, registry, identity: createBearerJobIdentity(() => secret) });
  const request = (authorization, data = jobEnvelope()) => new Request('https://internal.example/jobs', { method: 'POST',
    headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: JSON.stringify(data) });
  assert.equal((await trigger(request(null))).status, 401);
  assert.equal((await trigger(request(`Bearer ${'x'.repeat(48)}`))).status, 401); assert.equal(enqueues, 0);
  const accepted = await trigger(request(`Bearer ${secret}`)); assert.equal(accepted.status, 202);
  assert.deepEqual(Object.keys(await accepted.json()).sort(), ['jobId','state']); assert.equal(enqueues, 1); assert.equal(handlers, 0);
  assert.equal((await trigger(request(`Bearer ${secret}`, { ...jobEnvelope(), payload: { value: 0 } }))).status, 400);
  assert.equal((await trigger(request(`Bearer ${secret}`, { ...jobEnvelope(), payload: 'x'.repeat(70_000) }))).status, 400);
  const old = secret; secret = 'r'.repeat(48); assert.equal((await trigger(request(`Bearer ${old}`))).status, 401);
  assert.equal((await createJobTrigger({ queue, registry, identity: { authorize() { throw new Error('credential'); } } })(request(null))).status, 401);
});
test('worker does not claim after shutdown or when its registry is unconfigured', async () => {
  let claims = 0; const queue = { async claim() { claims++; return null; } };
  const signal = AbortSignal.abort();
  await createJobWorker({ queue, registry: jobTestRegistry(), ownerId: jobTestHash('worker') }).run(signal);
  assert.equal(await createJobWorker({ queue, registry: createJobRegistry([]), ownerId: jobTestHash('empty') }).runOnce(), false);
  assert.equal(claims, 0);
});

function leaseQueue(renew, leaseMs = 900) {
  const envelope = jobEnvelope({ leaseMs }), serverNow = Date.now(), id = durableJobId(envelope);
  const job = { id, envelope };
  const lease = { job, jobId: id, attemptId: jobTestHash('renewal-attempt'), ownerId: jobTestHash('worker'),
    fence: 1, deadlineAt: serverNow + envelope.timeoutMs, serverNow, leaseExpiresAt: serverNow + leaseMs };
  const outcome = { renewals: 0, acknowledged: 0, retries: [] };
  return { outcome, queue: {
    async claim() { return lease; },
    async renew(current) {
      assert.equal(current.fence, lease.fence);
      assert.equal(current.attemptId, lease.attemptId);
      await renew(++outcome.renewals);
      const serverNow = Date.now();
      return { ...current, serverNow, leaseExpiresAt: Math.min(serverNow + leaseMs, current.deadlineAt) };
    },
    async acknowledge() { outcome.acknowledged++; return job; },
    async retry(_lease, reason) { outcome.retries.push(reason); return job; },
  } };
}

test('a transient heartbeat failure retries the same fence without replaying the running handler', { timeout: 5000 }, async () => {
  let release, calls = 0;
  const complete = new Promise((resolve) => { release = resolve; });
  const { queue, outcome } = leaseQueue((attempt) => {
    if (attempt === 2) throw new JobQueueError('unavailable');
    if (attempt === 3) release();
  });
  const registry = jobTestRegistry(async (_payload, context) => {
    calls++;
    await complete;
    assert.equal(context.signal.aborted, false);
    return { status: 'succeeded' };
  });
  assert.equal(await createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce(), true);
  assert.deepEqual(outcome, { renewals: 4, acknowledged: 1, retries: [] });
  assert.equal(calls, 1);
});

test('a fenced heartbeat never retries renewal or acknowledges the old attempt', { timeout: 5000 }, async () => {
  let calls = 0;
  const { queue, outcome } = leaseQueue((attempt) => {
    if (attempt === 2) throw new JobQueueError('lost-lease');
  });
  const registry = jobTestRegistry(async (_payload, context) => {
    calls++;
    await new Promise((resolve) => context.signal.addEventListener('abort', resolve, { once: true }));
    return { status: 'succeeded' };
  });
  assert.equal(await createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce(), true);
  assert.deepEqual(outcome, { renewals: 2, acknowledged: 0, retries: ['lease-expired'] });
  assert.equal(calls, 1);
});

test('shutdown cannot reschedule an in-flight heartbeat', { timeout: 5000 }, async () => {
  const original = globalThis.setTimeout;
  let scheduled = 0, releaseRenewal, startedRenewal;
  const started = new Promise(resolve => { startedRenewal = resolve; });
  const blocked = new Promise(resolve => { releaseRenewal = resolve; });
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 100) scheduled++;
    return original(callback, delay, ...args);
  };
  try {
    const controller = new AbortController();
    const { queue, outcome } = leaseQueue(async attempt => {
      if (attempt === 2) { startedRenewal(); await blocked; }
    }, 300);
    const registry = jobTestRegistry(async (_payload, context) => {
      await new Promise(resolve => context.signal.addEventListener('abort', resolve, { once: true }));
      return { status: 'succeeded' };
    });
    const work = createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce(controller.signal);
    await started;
    controller.abort();
    releaseRenewal();
    assert.equal(await work, true);
    assert.deepEqual(outcome.retries, ['worker-stopping']);
    assert.equal(scheduled, 1);
  } finally { globalThis.setTimeout = original; }
});

test('renewal does not start a transient retry when its delay would exceed the confirmed lease', async () => {
  let calls = 0;
  const { queue, outcome } = leaseQueue(() => { throw new JobQueueError('unavailable'); }, 150);
  const registry = jobTestRegistry(async () => { calls++; return { status: 'succeeded' }; });
  assert.equal(await createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce(), true);
  assert.deepEqual(outcome, { renewals: 1, acknowledged: 0, retries: ['handler-failed'] });
  assert.equal(calls, 0);
});

test('a transient renewal retry is attempted only once', async () => {
  const { queue, outcome } = leaseQueue(() => { throw new JobQueueError('unavailable'); });
  const registry = jobTestRegistry(async () => assert.fail('handler must wait for a confirmed renewal'));
  assert.equal(await createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce(), true);
  assert.deepEqual(outcome, { renewals: 2, acknowledged: 0, retries: ['handler-failed'] });
});

test('a hung renewal cannot hold work open past the last confirmed lease', { timeout: 3000 }, async () => {
  const { queue, outcome } = leaseQueue(() => new Promise(() => {}), 300);
  const registry = jobTestRegistry(async () => assert.fail('unconfirmed lease'));
  await createJobWorker({ queue, registry, ownerId: jobTestHash('worker') }).runOnce();
  assert.deepEqual(outcome, { renewals: 1, acknowledged: 0, retries: ['lease-expired'] });
});
