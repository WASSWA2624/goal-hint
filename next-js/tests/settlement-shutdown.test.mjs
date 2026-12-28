import assert from "node:assert/strict";
import test from "node:test";
import { createMarketSettlementService, settlePendingFixtures } from "../src/server/settlement/settlement-service.ts";
import { createInPlayOddsPoller } from "../src/server/odds/in-play-odds-service.ts";

test("settlement stops scanning between queries when shutdown is requested", async () => {
  const controller = new AbortController();
  let queries = 0, finishQuery, queryStarted;
  const started = new Promise(resolve => { queryStarted = resolve; });
  const blocked = new Promise(resolve => { finishQuery = resolve; });
  const database = { query: operation => operation({ async $queryRaw() {
    queries++;
    if (queries === 2) { queryStarted(); await blocked; }
    return [{ fixtureId: `fixture-${queries}` }];
  } }) };
  const service = createMarketSettlementService({ database, queue: {}, extendedMarketsEnabled: true });
  const pending = service.pending(100, controller.signal);
  await started;
  controller.abort();
  finishQuery();
  assert.deepEqual(await pending, []);
  assert.equal(queries, 2);
  assert.deepEqual(await service.pending(100, controller.signal), []);
  assert.equal(queries, 2);
});

test("shutdown finishes the current settlement and leaves later fixtures untouched", async () => {
  const controller = new AbortController(), calls = [];
  let finish, started;
  const ready = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { finish = resolve; });
  const work = settlePendingFixtures(["first", "second"], async id => {
    calls.push(id); started(); await blocked; return { id };
  }, controller.signal);
  await ready;
  controller.abort();
  finish();
  assert.deepEqual(await work, [{ id: "first" }]);
  assert.deepEqual(calls, ["first"]);
  assert.deepEqual(await settlePendingFixtures(["second"], async id => ({ id })), [{ id: "second" }]);
});

test("shutdown aborts an in-flight in-play request without starting another", async () => {
  const controller = new AbortController();
  let started, liveCalls = 0;
  const ready = new Promise(resolve => { started = resolve; });
  const database = {
    query: operation => operation({ $queryRaw: async () => [{ ready: 1 }] }),
    transaction: operation => operation({ $executeRaw: async () => 1, $queryRaw: async () =>
      [{ nextPollAt: new Date(0), catalogDueAt: new Date(0), catalogJson: {} }] }),
  };
  const poller = createInPlayOddsPoller({ database, now: () => 1_000_000, enabled: () => true, displayAllowed: () => true,
    adapter: { async inPlayBets(_bounds, workflow) {
      assert.equal(workflow.signal, controller.signal);
      started();
      await new Promise(resolve => workflow.signal.addEventListener("abort", resolve, { once: true }));
      return { requestsDispatched: 1 };
    }, async inPlay() { liveCalls++; throw new Error("Must not start"); } } });
  const work = poller.poll(controller.signal);
  await ready;
  controller.abort();
  assert.equal((await work).outcome, "stopped");
  assert.equal(liveCalls, 0);
});
