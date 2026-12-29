import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { parseBestSlipsQuery, serializeBestSlipsQuery } from "../src/domain/best-slips-query.ts";
import { earliestSlipKickoff, firstKickoffInWindow } from "../src/domain/slip-kickoff-order.ts";
import { defaultSlipKickoffInterval, defaultTipsterJoinedSince, slipKickoffIntervalRange } from "../src/domain/slip-filter-window.ts";
import { tipsterFiltersSchema } from "../src/domain/tipster-feed.ts";

test("default Kampala kickoff window crosses calendar boundaries and includes the last minute", () => {
  const interval = defaultSlipKickoffInterval(parseReportingDate("2026-12-29"));
  assert.deepEqual(interval, { from: "2026-12-29T03:00", to: "2026-12-30T02:59" });
  assert.deepEqual(defaultSlipKickoffInterval(parseReportingDate("2026-12-31")), { from: "2026-12-31T03:00", to: "2027-01-01T02:59" });
  const { window } = slipKickoffIntervalRange(interval);
  const start = Date.parse("2026-12-29T00:00:00Z"), end = Date.parse("2026-12-30T00:00:00Z");
  assert.deepEqual([window.startInclusive, window.endExclusive], [start, end]);
  assert.deepEqual([start - 1, start, end - 1, end].map(at => firstKickoffInWindow(at, window)), [false, true, true, false]);
  assert.equal(firstKickoffInWindow(earliestSlipKickoff([start + 60_000, start - 1]), window), false);
});

test("slip intervals round trip and date-only links remain valid", () => {
  const today = parseReportingDate("2026-12-29"), interval = defaultSlipKickoffInterval(today);
  const query = parseBestSlipsQuery(new URLSearchParams({ period: "custom", from: "2026-12-29", to: "2026-12-30",
    start: interval.from, end: interval.to }), today);
  assert.deepEqual(query.interval, interval);
  assert.deepEqual(parseBestSlipsQuery(serializeBestSlipsQuery(query), today), query);
  assert.equal(parseBestSlipsQuery(new URLSearchParams({ period: "custom", from: "2026-12-29", to: "2026-12-30" }), today).interval, undefined);
  assert.throws(() => parseBestSlipsQuery(new URLSearchParams({ period: "custom", from: "2026-12-29", to: "2026-12-30",
    start: interval.to, end: interval.from }), today));
});

test("joined-since accepts the launch instant and existing date-only filters", () => {
  assert.equal(tipsterFiltersSchema.parse({ joinedSince: defaultTipsterJoinedSince }).joinedSince, "2026-11-01T00:00");
  assert.equal(tipsterFiltersSchema.parse({ joinedSince: "2026-11-01" }).joinedSince, "2026-11-01");
  assert.equal(tipsterFiltersSchema.safeParse({ joinedSince: "2026-11-01T24:00" }).success, false);
  assert.equal(slipKickoffIntervalRange({ from: defaultTipsterJoinedSince, to: defaultTipsterJoinedSince }).window.startInclusive,
    Date.parse("2026-10-31T21:00:00Z"));
});
