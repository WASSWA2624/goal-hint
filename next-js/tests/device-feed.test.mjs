import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { deviceFeedEntryHref, deviceFeedQuery } from "../src/domain/device-feed.ts";
import { feedQueryHref, parseFeedQuery } from "../src/domain/feed-query.ts";
import { resetFeedFilters } from "../src/domain/feed-controls.ts";

const today = parseReportingDate("2026-10-12"), zone = "America/Los_Angeles";
const query = (parameters = "") => parseFeedQuery(new URLSearchParams(parameters), { today });

test("initial relative entries adopt the device zone while retaining filters and resetting page", () => {
  for (const when of ["today", "tomorrow", "next-7-days"]) {
    const original = query(`when=${when}&q=Club&league=league-a&page=3`);
    const local = deviceFeedQuery(original, zone);
    assert.equal(local.zone, zone); assert.equal(local.page, 1);
    assert.deepEqual(local.dates, original.dates);
    assert.equal(local.search, "Club"); assert.deepEqual(local.leagues, ["league-a"]);
    assert.match(feedQueryHref(local, today), /tz=America%2FLos_Angeles/u);
  }
});

test("named historical dates, explicit ranges and applied zones are never rewritten", () => {
  for (const parameters of ["date=2020-02-29", "from=2020-02-29&to=2020-03-02", "tz=Asia%2FKathmandu",
    "when=today&matchWindow=1", "timeFrom=13:00&timeTo=14:00&tz=Africa%2FKampala"]) assert.equal(deviceFeedQuery(query(parameters), zone), null);
});

test("device navigation opens fixed Today and retains the browsing zone on legacy links", () => {
  assert.equal(deviceFeedEntryHref("today", today, zone), "/en/matches");
  assert.equal(deviceFeedEntryHref("live", today, zone), "/en/matches?when=today&tz=America%2FLos_Angeles&status=live");
  assert.equal(deviceFeedEntryHref("results", today, zone), "/en/matches?date=2026-10-11&tz=America%2FLos_Angeles&status=finished");
  assert.equal(deviceFeedEntryHref("results", parseReportingDate("2027-01-01"), "Asia/Kathmandu"),
    "/en/matches?date=2026-12-31&tz=Asia%2FKathmandu&status=finished");
});

test("Clear filters restores the fixed Today window and removes custom time bounds", () => {
  const original = query("date=2020-02-29&tz=America%2FLos_Angeles&timeFrom=12:00&timeTo=13:00&q=Club");
  const cleared = resetFeedFilters(original);
  assert.equal(cleared.zone, undefined); assert.equal(cleared.time, undefined); assert.equal(cleared.matchWindow, true);
  assert.deepEqual(cleared.dates, { kind: "today" });
  assert.deepEqual(cleared.sort, { by: "kickoff", direction: "asc" });
  assert.equal(cleared.summary, undefined);
  assert.equal(cleared.picks, "best");
  assert.equal(cleared.result, undefined);
  assert.equal(feedQueryHref(cleared, today), "/en/matches?when=today&matchWindow=1&priced=1&picks=best&dir=asc&sort=kickoff");
});
