import assert from "node:assert/strict";
import test from "node:test";
import { listenForMobilePull } from "../src/components/navigation/mobile-pull-gesture.ts";

class Surface {
  scrollTop = 0;
  scrollHeight = 600;
  clientHeight = 300;
  isConnected = true;
  overflowY = "visible";
  control = false;
  isPane = false;

  closest() { return this.control ? this : null; }
  matches(selector) { return this.isPane && selector.includes("[data-record-list-scroll]"); }
}

function setup(t) {
  const listeners = new Map();
  const root = new Surface(), pane = new Surface(), target = new Surface();
  pane.overflowY = "auto";
  let enabled = true, blocked = false, refreshed = 0;
  const doc = {
    documentElement: root, scrollingElement: root, activeElement: null,
    querySelector: () => blocked ? {} : null,
    addEventListener: (type, listener) => { listeners.set(type, listener); },
    removeEventListener: (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); },
  };
  const location = { href: "https://example.test/en/matches?league=1" };
  const globals = { Element: Surface, getComputedStyle: surface => ({ overflowY: surface.overflowY }), document: doc, location };
  Object.assign(globalThis, globals);

  const cleanup = listenForMobilePull(() => { refreshed++; }, () => enabled);
  t.after(() => {
    cleanup();
    for (const key of Object.keys(globals)) delete globalThis[key];
  });
  const event = (type, x, y, { nested = false, identifier = 1, multi = false } = {}) => {
    const contact = { clientX: x, clientY: y, identifier };
    let prevented = false;
    listeners.get(type)?.({ target, touches: type === "touchend" ? [] : multi ? [contact, { ...contact, identifier: 2 }] : [contact],
      changedTouches: [contact], composedPath: () => nested ? [target, pane, root] : [target, root],
      cancelable: true, preventDefault() { prevented = true; } });
    return prevented;
  };
  const pull = (options, distance = 140) => {
    event("touchstart", 20, 30, options);
    event("touchmove", 22, 100, options);
    event("touchend", 22, 30 + distance, options);
  };
  return { event, pull, root, pane, target, doc, location, cleanup, listeners, count: () => refreshed,
    block() { blocked = true; }, disable() { enabled = false; } };
}

test("refreshes only on release and only from the active pane's top", t => {
  const s = setup(t);
  s.event("touchstart", 20, 30);
  assert.equal(s.event("touchmove", 22, 160), true);
  assert.equal(s.count(), 0);
  s.event("touchend", 22, 160);
  assert.equal(s.count(), 1);
  assert.equal(s.listeners.has("touchmove"), false);

  s.root.scrollTop = 120;
  s.pull();
  s.pull({ nested: true });
  assert.equal(s.count(), 2);
  s.pane.scrollTop = 20;
  s.event("touchstart", 20, 30, { nested: true });
  s.pane.scrollTop = 0;
  s.event("touchend", 20, 160);
  assert.equal(s.count(), 2);

  s.pane.isPane = true;
  s.pane.scrollHeight = s.pane.clientHeight;
  s.pull({ nested: true });
  assert.equal(s.count(), 3);
});

test("rejects changes in page, scroll, direction, fingers, interactions, and readiness", t => {
  const s = setup(t);
  s.pull({}, 60);
  s.event("touchstart", 20, 30);
  assert.equal(s.event("touchmove", 100, 40), false);
  s.event("touchend", 22, 160);
  s.event("touchstart", 20, 30);
  s.event("touchstart", 20, 30, { multi: true });
  s.event("touchend", 22, 160);
  s.event("touchstart", 20, 30);
  s.event("touchcancel", 20, 145);
  s.event("touchend", 22, 160);
  s.event("touchstart", 20, 30);
  s.location.href += "&days=2";
  s.event("touchend", 22, 160);
  s.event("touchstart", 20, 30);
  s.root.scrollTop = 30;
  s.event("touchend", 22, 160);
  s.root.scrollTop = 0;
  s.target.control = true;
  s.pull();
  s.target.control = false;
  s.event("touchstart", 20, 30);
  s.disable();
  s.event("touchend", 22, 160);
  assert.equal(s.count(), 0);
  s.cleanup();
  assert.equal(s.listeners.size, 0);
});

test("a draft or dialog that opens during the gesture protects the screen", t => {
  const s = setup(t);
  s.event("touchstart", 20, 30);
  s.block();
  s.event("touchend", 22, 160);
  assert.equal(s.count(), 0);
});
