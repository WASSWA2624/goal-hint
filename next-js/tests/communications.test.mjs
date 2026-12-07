import assert from "node:assert/strict";
import test from "node:test";
import { communicationConfigSchema, communicationDefaults, communicationPrecedence, communicationTargetMatches, communicationTargetsOverlap,
  safeCommunicationUrl } from "../src/domain/communications.ts";
import { communicationConflict, communicationInstant, communicationLocalTime, communicationStatus, currentCommunicationCandidate,
  nextCommunicationTime, prepareCommunicationPublication } from "../src/domain/communications-schedule.ts";

const at = Date.parse;
const defaults = (type = "announcement") => {
  const config = communicationDefaults(type);
  return { ...config, content: { ...config.content, title: "New announcement" } };
};
const delivery = (config, at) => ({ id: "campaign", config: prepareCommunicationPublication(config, at), publishAt: at, revision: 1 });

test("defaults and strictly validated content keep presets safe", () => {
  assert.equal(defaults().priority, "normal");
  assert.equal(defaults("urgent").priority, "urgent");
  assert.deepEqual(defaults("meeting").schedule.offsetsMinutes, [-1440, -60, -10, 0]);
  assert.deepEqual(defaults("maintenance").schedule.offsetsMinutes, [-30]);
  assert.equal(defaults("advertisement").frequency.maxImpressions, 7);
  const ad = defaults("advertisement"), now = at("2026-12-07T10:00:00Z");
  assert.equal(prepareCommunicationPublication(ad, now).schedule.expiresAt, "2026-12-14T10:00:00.000Z");
  assert.throws(() => prepareCommunicationPublication(communicationDefaults(), now), /title or message/);
  assert.equal(communicationConfigSchema.safeParse(communicationDefaults("meeting")).success, true);
  assert.throws(() => prepareCommunicationPublication(defaults("meeting"), now), /event start and end/);
  const formatted = { ...defaults(), content: { title: "", action: null, image: null, body: [{ kind: "numbers", align: "center",
    lines: [[{ text: "Read this", bold: true, italic: true, underline: true, href: "https://example.org/details" }]] }] } };
  assert.equal(communicationConfigSchema.safeParse(formatted).success, true);
  const roundTrip = structuredClone(formatted);
  roundTrip.content.body[0].align = "justify";
  assert.deepEqual(communicationConfigSchema.parse(JSON.parse(JSON.stringify(roundTrip))).content.body, roundTrip.content.body);
  for (const alignment of ["left", "center", "right"]) {
    roundTrip.content.body[0].align = alignment;
    assert.equal(communicationConfigSchema.parse(roundTrip).content.body[0].align, alignment);
  }
  roundTrip.content.body[0].align = "justify; display:none";
  assert.equal(communicationConfigSchema.safeParse(roundTrip).success, false);
  assert.equal(communicationConfigSchema.safeParse({ ...formatted, content: { ...formatted.content, html: "<script></script>" } }).success, false);
  formatted.content.body[0].lines[0][0].href = "javascript:alert(1)";
  assert.equal(communicationConfigSchema.safeParse(formatted).success, false);
  for (const value of ["http://example.org/", "//example.org/", "https://user@example.org/", "https://example.org:0/", "https:///example.org/",
    "https://example.org: ", "https://example.org\\/other", "https://example.org/\t"]) assert.equal(safeCommunicationUrl(value), false, value);
  const fakeImage = { url: "https://example.org/marketing.webp", alt: "Advertisement" };
  assert.equal(communicationConfigSchema.safeParse({ ...ad, content: { ...ad.content, image: fakeImage } }).success, false);
});

test("targeting requires all dimensions and handles unknown country, broad groups and excluded pages", () => {
  const config = defaults(), targeted = { ...config.targeting,
    audiences: ["active-subscriber", "expired-subscriber"], countries: { mode: "include", values: ["UG", "KE"], unknown: "default" },
    pages: { mode: "exclude", values: ["login"] } };
  const member = { categories: ["registered", "active-subscriber"], country: "UG", page: "matches" };
  assert.equal(communicationTargetMatches(targeted, member), true);
  assert.equal(communicationTargetMatches(targeted, { ...member, categories: ["registered", "without-paid-access", "expired-subscriber"] }), true);
  assert.equal(communicationTargetMatches(targeted, { ...member, categories: ["registered", "without-paid-access"] }), false);
  assert.equal(communicationTargetMatches(targeted, { ...member, page: "login" }), false);
  assert.equal(communicationTargetMatches(targeted, { ...member, country: null }), false);
  assert.equal(communicationTargetMatches({ ...targeted, countries: { ...targeted.countries, unknown: "include" } }, { ...member, country: null }), true);
  assert.equal(communicationTargetMatches(defaults().targeting, { categories: ["guest"], country: null, page: null }), true);
  assert.equal(communicationTargetsOverlap(targeted, { ...config.targeting, audiences: ["without-paid-access"] }), true);
  assert.equal(communicationTargetsOverlap(targeted, { ...config.targeting, audiences: ["guest"] }), false);
  assert.equal(communicationTargetsOverlap(targeted, { ...config.targeting, countries: { mode: "exclude", values: ["KE", "UG"], unknown: "exclude" } }), false);
});

test("scheduling selects only the latest reminder, deduplicates times, and makes ended meetings non-joinable", () => {
  const starts = "2026-12-08T15:00:00Z", ends = "2026-12-08T16:00:00Z";
  const meeting = defaults("meeting"), publish = at("2026-12-08T13:00:00Z");
  const row = delivery({ ...meeting, content: { ...meeting.content, action: { label: "Join meeting", url: "https://example.org/" } },
    schedule: { ...meeting.schedule, eventStartAt: starts, eventEndAt: ends,
      reminderTimes: ["2026-12-08T14:00:00Z", "2026-12-08T17:00:00Z"], expiresAt: "2026-12-08T19:00:00Z" } }, publish);
  assert.equal(currentCommunicationCandidate(row, publish - 1), null);
  assert.equal(currentCommunicationCandidate(row, publish).slot, "1:publication");
  assert.equal(nextCommunicationTime(row, publish), at("2026-12-08T14:00:00Z"));
  assert.equal(currentCommunicationCandidate(row, at("2026-12-08T14:01:00Z")).slot, "1:offset:-60");
  const openBeforeNextReminder = currentCommunicationCandidate(row, at("2026-12-08T14:49:55Z"));
  assert.equal(openBeforeNextReminder.slot, "1:offset:-60");
  assert.equal(openBeforeNextReminder.expiresAt, at("2026-12-08T14:50:00Z"));
  assert.equal(openBeforeNextReminder.visibleUntil, at(ends));
  assert.equal(currentCommunicationCandidate(row, at("2026-12-08T14:58:00Z")).slot, "1:offset:-10");
  assert.equal(currentCommunicationCandidate(row, at(starts)).content.action.label, "Join meeting");
  assert.equal(currentCommunicationCandidate(row, at(ends)), null);
  const followUp = currentCommunicationCandidate(row, at("2026-12-08T17:05:00Z"));
  assert.equal(followUp.content.action, null);
  assert.equal(followUp.visibleUntil, at("2026-12-08T19:00:00Z"));
  assert.equal(currentCommunicationCandidate(row, at("2026-12-08T19:00:00Z")), null);
  assert.equal(communicationStatus("active", publish, at(ends), at(ends)), "expired");
  assert.equal(communicationStatus("active", publish, at(ends), publish - 1), "scheduled");
  assert.equal(communicationStatus("suspended", publish, at(ends), publish), "suspended");
});

test("recurrence uses civil time across daylight-saving gaps, folds, and midnight", () => {
  const zone = "America/New_York";
  assert.equal(communicationInstant("2027-03-14T02:30", zone), null);
  assert.equal(communicationInstant("2026-11-01T01:30", zone), "2026-11-01T05:30:00.000Z");
  assert.equal(communicationLocalTime("2026-11-01T06:30:00Z", zone), "2026-11-01T01:30");
  const config = defaults(), start = at("2026-10-30T10:00:00Z");
  const recurring = delivery({ ...config, frequency: { ...config.frequency, once: false },
    schedule: { ...config.schedule, onPublication: false, timeZone: zone, recurrence: { weekdays: [0], startMinute: 90, endMinute: 105 } } }, start);
  const first = currentCommunicationCandidate(recurring, at("2026-11-01T05:36:00Z"));
  const second = currentCommunicationCandidate(recurring, at("2026-11-01T06:36:00Z"));
  assert.equal(first.slot, "1:window:2026-11-01");
  assert.equal(first.slot, second.slot);
  assert.equal(currentCommunicationCandidate(recurring, at("2026-11-01T05:58:00Z")), null);
  const night = delivery({ ...config, schedule: { ...config.schedule, timeZone: zone, onPublication: false,
    recurrence: { weekdays: [6], startMinute: 22 * 60, endMinute: 120 } } }, start);
  assert.equal(currentCommunicationCandidate(night, at("2026-11-01T06:36:00Z")).slot, "1:window:2026-10-31");
});

test("conflict warning uses actual simultaneous windows and the runtime precedence", () => {
  const start = at("2026-12-07T10:00:00Z"), otherStart = start + 60_000;
  const first = { ...delivery(defaults(), start), id: "z" };
  const second = { ...delivery(defaults("urgent"), otherStart), id: "y" };
  const overlapping = communicationConflict(first, second, start);
  assert.equal(overlapping.priority, "urgent");
  assert.equal(overlapping.precedence, "existing");
  assert.equal(overlapping.startsAt, "2026-12-07T10:01:00.000Z");
  const config = defaults(), outside = delivery({ ...config, schedule: { ...config.schedule, windowMinutes: 1 } }, start);
  assert.equal(communicationConflict(outside, second, start), null);
  assert.equal(communicationPrecedence({ id: "y", priority: "high", deadline: 60 }, { id: "z", priority: "high", deadline: 60 }), -1);
  assert.equal(communicationPrecedence({ id: "z", priority: "high", deadline: 60 }, { id: "y", priority: "high", deadline: 100 }), -40);
});
