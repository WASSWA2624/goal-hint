import assert from "node:assert/strict";
import test from "node:test";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "../src/domain/calendar.ts";
import { applyFeedPageDefaults, parseFeedQuery, resolveFeedDates } from "../src/domain/feed-query.ts";
import { startLiveRefresh } from "../src/domain/live-refresh.ts";
import { defaultSlipCriteria, generatedSlipCriteria } from "../src/domain/slip-builder.ts";
import { earliestSlipKickoff, firstKickoffInWindow } from "../src/domain/slip-kickoff-order.ts";

import { defaultRiskPolicy, riskPolicySchema } from "../src/domain/risk-policy.ts";
import { defaultSlipKickoffInterval, slipKickoffIntervalRange, slipToday } from "../src/domain/slip-filter-window.ts";

test("risk and Auto Build accept 50–100 percent, defaulting to 80", () => {
  assert.equal(defaultRiskPolicy.minimumProbability, 80);
  for (const minimumProbability of [50, 50.125, 79, 80, 95.5, 100]) {
    assert.equal(riskPolicySchema.parse({ ...defaultRiskPolicy, minimumProbability }).minimumProbability, minimumProbability);
    assert.equal(generatedSlipCriteria({ ...defaultSlipCriteria("2026-12-28"), probMin: minimumProbability }).probMin, minimumProbability);
  }
  for (const minimumProbability of [49.999, 100.001, NaN, Infinity])
    assert.equal(riskPolicySchema.safeParse({ ...defaultRiskPolicy, minimumProbability }).success, false);
  assert.equal(generatedSlipCriteria({ ...defaultSlipCriteria("2026-12-28"), probMin: 10 }).probMin, 50);
  const defaults = defaultSlipCriteria("2026-12-28");
  assert.equal(generatedSlipCriteria(defaults).probMin, 80);
  assert.throws(() => generatedSlipCriteria({ ...defaults, probMax: 79.999 }), { field: "probMax" });
  assert.equal(generatedSlipCriteria({ ...defaults, probMax: 80 }).probMax, 80);
  assert.equal(generatedSlipCriteria({ ...defaults, probMin: 93 }).probMin, 93);
  assert.equal(generatedSlipCriteria({ ...defaults, probMax: 82 }).probMax, 82);
});

test("Kampala slip days meet exactly at 03:00 even at the year boundary", () => {
  const midnight = Date.parse("2027-01-01T00:00:00+03:00");
  const end = midnight + 3 * 3600000;
  const prior = slipToday(midnight);
  for (const at of [midnight - 60000, midnight, midnight + 5400000, end - 1]) {
    assert.deepEqual(slipToday(at), prior);
    assert.equal(prior.day, "2026-12-31");
  }
  const next = slipToday(end);
  assert.equal(next.day, "2027-01-01");
  assert.equal(next.startInclusive, end);
  assert.equal(prior.endExclusive, end);
  for (const window of [prior, next]) {
    const range = slipKickoffIntervalRange(defaultSlipKickoffInterval(window.day)).window;
    assert.equal(range.startInclusive, window.startInclusive);
    assert.equal(range.endExclusive, window.endExclusive);
    for (const delta of [-1, 0, 1]) {
      const at = window.startInclusive + delta;
      assert.equal(firstKickoffInWindow(at, window), delta >= 0);
      assert.equal(firstKickoffInWindow(at, slipToday(window.startInclusive - 1)), delta < 0);
    }
  }
});

test("the earliest kickoff ignores row order, absent dates and invalid timestamps", () => {
  const first = "2026-12-28T21:00:00.000Z";
  assert.equal(earliestSlipKickoff([new Date("2026-12-29T02:00:00Z"), null, first, "invalid"]), Date.parse(first));
  assert.equal(earliestSlipKickoff([null, NaN, Infinity]), null);
});

test("first kickoff windows include their start and exclude their end, independent of leg order", () => {
  const start = Date.parse("2026-12-29T00:00:00Z"), end = Date.parse("2026-12-30T00:00:00Z");
  const window = { startInclusive: start, endExclusive: end };
  assert.equal(firstKickoffInWindow(earliestSlipKickoff([start + 60_000, start - 1]), window), false);
  assert.equal(firstKickoffInWindow(earliestSlipKickoff([end - 1, start]), window), true);
  assert.equal(firstKickoffInWindow(end - 1, window), true);
  assert.equal(firstKickoffInWindow(end, window), false);
  assert.equal(firstKickoffInWindow(null, window), false);
});

test("a relative upcoming feed advances at Kampala civil midnight", () => {
  const midnight = Date.parse("2026-12-28T21:00:00.000Z");
  let now = midnight - 1000, next;
  const today = getReportingDate(utcInstantFromEpochMilliseconds(now));
  const params = new URLSearchParams({ when: "today", futureOnly: "1", status: "scheduled", picks: "all" });
  const query = { ...applyFeedPageDefaults(parseFeedQuery(params, { today }), params, today), matchWindow: undefined };
  const dates = [];
  const stop = startLiveRefresh({ today, interval: () => Infinity, refresh: async () => assert.fail("unexpected poll"),
    rollover: day => dates.push(resolveFeedDates(query, day)) }, {
    now: () => now, available: () => true,
    schedule: (callback, delay) => { next = { callback, delay }; return next; },
    cancel: () => {}, listen: () => () => {},
  });
  try {
    assert.equal(query.futureOnly, true);
    assert.equal(resolveFeedDates(query, today).window.endExclusive, midnight);
    assert.equal(next.delay, 1000);
    now = midnight;
    next.callback();
    assert.equal(dates[0].window.startInclusive, midnight);
    assert.equal(dates[0].window.endExclusive, midnight + 86_400_000);
  } finally { stop(); }
});
