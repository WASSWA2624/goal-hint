import assert from "node:assert/strict";
import test from "node:test";
import { getNotificationUnread, refreshNotificationUnread, subscribeNotificationPage, subscribeNotificationUnread } from "../src/components/members/notification-state.ts";
import { refreshMemberSession } from "../src/components/members/member-session.ts";

test("an open inbox shares one cursor-scoped refresh with the badge and rejects stale reads", async t => {
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const navigator = { onLine: true };
  const requests = [];
  let phone = "256700000001";
  const fetch = (path, options) => {
    if (path === "/api/account/session") return Promise.resolve(Response.json({ phone }));
    return new Promise(resolve => requests.push({ path, signal: options.signal, resolve }));
  };
  for (const [name, value] of Object.entries({ window: browser, document, navigator, fetch })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const before = "2026-11-23T12:00:00.000Z_00000000-0000-0000-0000-000000000001";
  const next = { unread: 2, items: [{ id: "notice" }], next: null };
  const pages = [], counts = [];
  const unsubscribe = subscribeNotificationUnread(() => counts.push(getNotificationUnread()));
  const close = subscribeNotificationPage({ before, accept: page => pages.push(page) });
  try {
    await refreshMemberSession();
    browser.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    const original = refreshNotificationUnread();
    assert.equal(refreshNotificationUnread(), original);
    await Promise.resolve();
    assert.deepEqual(requests.map(request => request.path), [`/api/account/notifications?${new URLSearchParams({ before })}`]);

    const fresh = refreshNotificationUnread({ afterMutation: true });
    await Promise.resolve();
    assert.equal(requests[0].signal.aborted, true);
    assert.equal(requests[1].path, requests[0].path);
    requests[1].resolve(Response.json(next));
    await fresh;
    requests[0].resolve(Response.json({ unread: 5, items: [], next: null }));
    await original;
    assert.deepEqual(pages, [next]);
    assert.deepEqual(counts, [2]);

    navigator.onLine = false;
    browser.dispatchEvent(new Event("offline"));
    await refreshNotificationUnread();
    assert.equal(requests.length, 2);
    navigator.onLine = true;
    browser.dispatchEvent(new Event("online"));
    const restored = refreshNotificationUnread();
    await Promise.resolve();
    requests[2].resolve(new Response(null, { status: 403 }));
    await restored;
    assert.deepEqual(pages, [next, null]);
    assert.deepEqual(counts, [2, null]);

    close();
    const badge = refreshNotificationUnread();
    await Promise.resolve();
    assert.equal(requests[3].path, "/api/account/notifications?summary=1");
    requests[3].resolve(Response.json({ unread: 1, items: [], next: null }));
    await badge;
    assert.deepEqual(counts, [2, null, 1]);
    phone = null;
    await refreshMemberSession();
    assert.equal(getNotificationUnread(), null);
  } finally {
    close();
    unsubscribe();
  }
});
