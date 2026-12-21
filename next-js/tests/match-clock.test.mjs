import assert from "node:assert/strict";
import test from "node:test";
import { liveClockLabel } from "../src/domain/match-clock.ts";
import { createMessages } from "../src/i18n/messages.ts";

const messages = createMessages("en");

test("slip badges use reported minutes only, normalize added time and respect interruptions", () => {
  const label = (phase, minute, stoppageMinutes = null) =>
    liveClockLabel({ phase, minute, stoppageMinutes, observedAt: 0 }, messages, 180000, true).slipMinute();
  assert.equal(label("second-half", 63), "Live · 63 min");
  assert.equal(label("first-half", 47), "Live · 45+2 min");
  assert.equal(label("second-half", 90, 4), "Live · 90+4 min");
  assert.equal(label("in-play", null), "Live");
  for (const phase of ["half-time", "break", "interrupted", "suspended", "penalties"]) {
    assert.equal(label(phase, 63), messages.text("match.clock." + phase));
  }
});

test("football clocks retain minute zero, both stoppage periods and extra time", () => {
  for (const [phase, minute, stoppageMinutes, badge] of [
    ["first-half", 0, null, "00:00"], ["first-half", 45, 2, "47:00"],
    ["second-half", 67, null, "67:00"], ["second-half", 90, 4, "94:00"],
    ["extra-time", 104, null, "104:00"], ["extra-time", 120, 1, "121:00"],
  ]) {
    const label = liveClockLabel({ phase, minute, stoppageMinutes }, messages);
    assert.equal(label.visible, badge);
    assert.match(label.spoken, new RegExp(`${minute} minutes played`));
    if (stoppageMinutes) assert.match(label.spoken, new RegExp(`${stoppageMinutes} minutes of stoppage time played`));
  }
});

test("the browser clock advances through a delayed minute and then holds the estimate", () => {
  const clock = { phase: "first-half", minute: 6, observedAt: 100_000 };
  assert.equal(liveClockLabel(clock, messages, 99_000).visible, "06:00");
  assert.equal(liveClockLabel(clock, messages, 101_000).visible, "06:01");
  assert.equal(liveClockLabel(clock, messages, 106_900).visible, "06:06");
  assert.equal(liveClockLabel(clock, messages, 159_999).visible, "06:59");
  assert.equal(liveClockLabel(clock, messages, 160_000).visible, "07:00");
  assert.equal(liveClockLabel(clock, messages, 181_000).visible, "07:21");
  assert.equal(liveClockLabel(clock, messages, 600_000).visible, "07:59");
  assert.equal(liveClockLabel({ ...clock, phase: "half-time" }, messages, 181_000).visible, "HT");
});

test("running clocks wait for a stored observation before showing stoppage or the next period", () => {
  for (const [phase, minute, stoppageMinutes, expected] of [
    ["first-half", 44, null, "45:59"], ["first-half", 45, null, "45:59"],
    ["first-half", 45, 2, "47:59"], ["second-half", 90, 4, "94:59"],
    ["extra-time", 105, null, "105:59"], ["extra-time", 106, null, "107:59"],
    ["extra-time", 120, null, "120:59"], ["in-play", 67, null, "68:59"],
  ]) {
    assert.equal(liveClockLabel({ phase, minute, stoppageMinutes, observedAt: 100_000 }, messages, 600_000).visible, expected);
  }
});

test("paused phases override stale minutes and missing clocks invent no time", () => {
  for (const [phase, badge] of [["half-time", "HT"], ["break", "Break"], ["penalties", "Penalties"], ["suspended", "Suspended"], ["interrupted", "Interrupted"]]) {
    const label = liveClockLabel({ phase, minute: 90, stoppageMinutes: 4 }, messages);
    assert.equal(label.visible, badge);
    assert.equal(label.minute, null);
    assert.doesNotMatch(label.spoken, /minutes played|minutes added/);
  }
  assert.equal(liveClockLabel(null, messages).visible, "In play");
  assert.equal(liveClockLabel({ phase: "extra-time", minute: null }, messages).visible, "Extra time");
});

test("desktop badges center running time, explicit added minutes and named phases without inferring added time", () => {
  for (const [clock, badge, badgeTicks] of [
    [{ phase: "first-half", minute: 44, observedAt: 100_000 }, "45:59", true],
    [{ phase: "first-half", minute: 45, stoppageMinutes: 2 }, "45+02", false],
    [{ phase: "second-half", minute: 90, stoppageMinutes: 4 }, "90+04", false],
    [{ phase: "half-time", minute: 45, stoppageMinutes: 2 }, "HT", false],
    [{ phase: "extra-time", minute: 104, observedAt: 100_000 }, "ET 105:59", true],
    [{ phase: "extra-time", minute: 120, stoppageMinutes: 1 }, "ET 120+01", false],
    [{ phase: "break", minute: 105, stoppageMinutes: 1 }, "Break", false],
    [{ phase: "extra-time", minute: null }, "ET", false],
    [{ phase: "first-half", minute: null }, "Live", false],
    [null, "Live", false],
  ]) {
    const label = liveClockLabel(clock, messages, 600_000);
    assert.equal(label.badge, badge);
    assert.equal(label.badgeTicks, badgeTicks);
  }
});

test("Matches clocks show the phase boundary and tick during observed stoppage time", () => {
  for (const [phase, minute, stoppageMinutes, expected] of [
    ["first-half", 45, 2, "45+02:56"],
    ["first-half", 47, null, "45+02:56"],
    ["second-half", 46, null, "46:56"],
    ["second-half", 90, 3, "90+03:56"],
    ["second-half", 93, 3, "90+03:56"],
    ["second-half", 90, null, "90:56"],
    ["extra-time", 105, 2, "ET 105+02:56"],
    ["extra-time", 106, null, "ET 106:56"],
    ["extra-time", 120, 1, "ET 120+01:56"],
  ]) {
    const label = liveClockLabel({ phase, minute, stoppageMinutes, observedAt: 100_000 }, messages, 156_000, true);
    assert.equal(label.badge, expected);
    assert.equal(label.badgeTicks, true);
  }
  const clock = { phase: "second-half", minute: 90, stoppageMinutes: 3, observedAt: 100_000 };
  assert.equal(liveClockLabel(clock, messages, undefined, true).badge, "90+03:00");
  assert.equal(liveClockLabel(clock, messages, 200_000, true).badge, "90+03:59");
});
