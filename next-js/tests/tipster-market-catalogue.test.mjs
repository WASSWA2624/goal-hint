import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { matchesMarketChooserPicks } from "../src/domain/feed-market-chooser.ts";
import { parseFeedQuery, resolveFeedDates, serializeFeedQuery, selectsIndependentFeedOutcome } from "../src/domain/feed-query.ts";
import { selectFeedDates } from "../src/domain/feed-controls.ts";
import { tipsterCatalogueByPick, tipsterMarketCatalogue } from "../src/domain/tipster-market-catalogue.ts";
import { tipsterDraftSchema } from "../src/domain/tipster-slips.ts";
import { feedSql } from "../src/server/matches/feed-read.ts";

const today = parseReportingDate("2026-12-18");
const fixtureId = "54141477-0d35-4ac1-9cd3-247a3d279858";

test("manual outcomes are unique, supported by the shared chooser and valid draft inputs", () => {
  assert.deepEqual(new Set(tipsterCatalogueByPick.keys()), new Set(matchesMarketChooserPicks));
  assert.equal(tipsterCatalogueByPick.size, tipsterMarketCatalogue.length);
  for (const { id, marketFamily, outcome, line } of tipsterMarketCatalogue) {
    assert.ok(matchesMarketChooserPicks.includes(id), id);
    assert.ok(tipsterDraftSchema.safeParse({ priceUgx: 0, selections: [{ fixtureId, marketFamily, outcome, line }] }).success, id);
  }
  for (const family of ["match-result", "double-chance", "total-goals", "both-teams-to-score", "team-goals",
    "result-total-2.5", "double-chance-total-2.5"]) {
    assert.ok(tipsterMarketCatalogue.some(entry => entry.marketFamily === family), family);
  }
  assert.ok(tipsterCatalogueByPick.has("total-goals:over-1.5"));
  const pick = { fixtureId, marketFamily: "total-goals", outcome: "over-1.5", line: 1.5 };
  assert.equal(tipsterDraftSchema.safeParse({ priceUgx: 0, selections: [pick, pick] }).success, false);
  assert.equal(tipsterDraftSchema.safeParse({ priceUgx: 0, selections: [{ ...pick, line: 2.5 }] }).success, false);
  assert.equal(tipsterDraftSchema.safeParse({ priceUgx: 0, selections: [{ ...pick, outcome: "over-99.5" }] }).success, false);
});

test("future-only browsing uses the shared all-outcome query and a read-time kickoff bound", () => {
  const input = new URLSearchParams({ date: today, status: "scheduled", picks: "all", futureOnly: "1",
    marketPick: "total-goals:over-1.5", prob: "60-90" });
  const query = parseFeedQuery(input, { today, providerOdds: true });
  assert.equal(query.picks, "all");
  assert.ok(selectsIndependentFeedOutcome(query));
  assert.equal(serializeFeedQuery(query, today).get("futureOnly"), "1");
  const past = selectFeedDates(query, { kind: "date", date: parseReportingDate("2026-12-17") }, today);
  assert.equal(past.dates.date, "2026-12-17");
  assert.equal(past.status, "scheduled");
  assert.equal(serializeFeedQuery(past, today).get("futureOnly"), "1");
  const at = Date.parse("2026-12-18T10:00:00Z");
  const sql = feedSql(query, resolveFeedDates(query, today), [39], true, null, false, false, null, true, [], [], [], at);
  assert.match(sql.where.sql, /f\.kickoff > /u);
  assert.ok(sql.where.values.some(value => value instanceof Date && value.getTime() === at));
  assert.doesNotMatch(sql.where.sql, /feedRecommendation=/u);
  input.set("status", "live");
  assert.throws(() => parseFeedQuery(input, { today }));
  input.set("status", "scheduled"); input.set("picks", "best");
  assert.throws(() => parseFeedQuery(input, { today }));
});

test("market, probability and odds constrain the same ranked forecast candidate", () => {
  const query = parseFeedQuery(new URLSearchParams({ date: today, status: "scheduled", picks: "all", futureOnly: "1",
    marketPick: "total-goals:over-1.5", prob: "60-90", odds: "1.10-2.00" }), { today, providerOdds: true });
  const sql = feedSql(query, resolveFeedDates(query, today), [39], true, null, false, false, null, true, [], [], [], Date.now());
  assert.equal(sql.exactOutcome, true);
  assert.match(sql.countJoins.sql, /pick\.probability\s*>=/u);
  assert.match(sql.countJoins.sql, /COALESCE\(pick\.replayPrice,/u);
  assert.match(sql.countJoins.sql, /BETWEEN/u);
  assert.match(sql.where.sql, /feedPick\.marketKey IS NOT NULL/u);
  assert.doesNotMatch(sql.countJoins.sql, /ORDER BY rp\.feedRecommendation/u);
});

test("one-date and one-league scopes remain bounded and missing prices cannot satisfy odds filters", () => {
  const query = parseFeedQuery(new URLSearchParams({ date: today, league: "39", status: "scheduled", picks: "all",
    futureOnly: "1", oddsRequired: "1" }), { today, providerOdds: true });
  const sql = feedSql(query, resolveFeedDates(query, today), [39], true, null, false, false, null, true, [], [], [], Date.now());
  assert.match(sql.where.sql, /l\.id IN/u);
  assert.match(sql.where.sql, /f\.kickoff/u);
  assert.match(sql.where.sql, /feedPick\.priceHundredths IS NOT NULL/u);
  assert.equal(resolveFeedDates(query, today).dayCount, 1);
});

test("scheduled queries omit replay joins that can only match live or completed fixtures", () => {
  const sqlFor = status => {
    const query = parseFeedQuery(new URLSearchParams({ date: today, status, picks: "all", marketPick: "total-goals:over-1.5" }), { today });
    return feedSql(query, resolveFeedDates(query, today), [39], false, null, false, false, null, true);
  };
  assert.doesNotMatch(sqlFor("scheduled").countJoins.sql, /NovemberReplayProjection/u);
  assert.match(sqlFor("live").countJoins.sql, /NovemberReplayProjection/u);
});
