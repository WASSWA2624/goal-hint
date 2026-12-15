import assert from "node:assert/strict";
import test from "node:test";
import { parseAdminOverviewSnapshot } from "../src/domain/admin-overview.ts";
import { startAdminOverviewPolling } from "../src/components/admin/admin-overview-polling.ts";

const snapshot = (active = 1) => ({
  overview: {
    pending: 2, active, trials: 3, busy: 4, creditHeld: 5000, creditOwed: 0,
    subscriptionSummary: {
      today: { subscribers: 1, revenue: 10000 },
      week: { subscribers: 2, revenue: 20000 },
      month: { subscribers: 3, revenue: 30000 },
    },
  },
  noticeCount: 5,
  uploadAlertsHref: "/admin/audit?action=uploads_busy",
  coverage: {
    archive: [],
    fixtures: { date: "2026-12-15", attemptFailed: false, stored: 1, publicScope: 1, published: 1 },
    odds: null,
  },
});

test("admin overview snapshots reject incomplete private responses", () => {
  assert.deepEqual(parseAdminOverviewSnapshot(snapshot()), snapshot());
  assert.equal(parseAdminOverviewSnapshot({ ...snapshot(), overview: { active: 1 } }), null);
  assert.equal(parseAdminOverviewSnapshot({ ...snapshot(), coverage: null }), null);
});

test("admin overview polling updates visible pages quietly and pauses while hidden", async (t) => {
  const original = {
    fetch: globalThis.fetch,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    window: globalThis.window,
    document: globalThis.document,
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  };
  const windowListeners = new Map();
  const documentListeners = new Map();
  let interval;
  let visibility = "visible";
  let response = snapshot();
  const requests = [];
  globalThis.window = {
    addEventListener(type, listener) { windowListeners.set(type, listener); },
    removeEventListener(type, listener) { if (windowListeners.get(type) === listener) windowListeners.delete(type); },
  };
  globalThis.document = {
    get visibilityState() { return visibility; },
    addEventListener(type, listener) { documentListeners.set(type, listener); },
    removeEventListener(type, listener) { if (documentListeners.get(type) === listener) documentListeners.delete(type); },
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  globalThis.setInterval = (callback) => { interval = callback; return 1; };
  globalThis.clearInterval = () => {};
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return Response.json(response);
  };
  t.after(() => {
    globalThis.fetch = original.fetch;
    globalThis.setInterval = original.setInterval;
    globalThis.clearInterval = original.clearInterval;
    globalThis.window = original.window;
    globalThis.document = original.document;
    if (original.navigator) Object.defineProperty(globalThis, "navigator", original.navigator);
    else delete globalThis.navigator;
  });

  const updates = [];
  const stop = startAdminOverviewPolling((next) => updates.push(next));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/admin/overview");
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].options.credentials, "same-origin");
  assert.equal(updates[0].overview.active, 1);

  visibility = "hidden";
  interval();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);

  visibility = "visible";
  response = snapshot(2);
  interval();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(updates.at(-1).overview.active, 2);

  stop();
  assert.equal(windowListeners.size, 0);
  assert.equal(documentListeners.size, 0);
});
