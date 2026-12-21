import assert from "node:assert/strict";
import test from "node:test";
import { feedDisplaySections, defaultFeedSectionSort, feedSectionSortOptions, groupFeedMatches, groupFeedMatchesByPhase } from "../src/domain/feed-grouping.ts";
import { resolveMatchCardPrediction } from "../src/domain/match-card.ts";
import { cardFixture } from "./helpers/match-card-fixtures.mjs";

const early = Date.parse("2026-12-03T18:30:00Z");
test("exact and similar groups preserve the ordered winning prefix across search buckets", () => {
  const rows = ["B", "D", "A", "C", "E"].map((id, i) => ({ id, wonPriority: i < 2, similarMatch: i === 1 || i >= 3 }));
  const sections = feedDisplaySections(rows, 2);
  assert.deepEqual(sections.map(section => section.rows.map(row => row.id).join("")), ["B", "D", "A", "CE"]);
  assert.deepEqual(feedDisplaySections([], 0), []);
});

const late = Date.parse("2026-12-04T18:30:00Z");
const england = { id: "england-premier", country: "ENG", name: "Premier League" };
const germany = { id: "germany-bundesliga", country: "Germany", name: "Bundesliga" };
const scotland = { id: "scotland-premier", country: "Scotland", name: "Premier League" };
const group = (records, options = {}) => groupFeedMatches(records, {
  groupBy: "kickoff", locale: "en", markets: ["match-result", "total-goals"], signedIn: true, ...options,
});
const ids = (groups) => groups.map(({ records }) => records.map(({ fixtureId }) => fixtureId));
const match = (fixtureId, kickoffAt, competition, overrides = {}) => cardFixture({ fixtureId, kickoffAt, competition, ...overrides });

test("kickoff grouping uses the exact instant, sorts groups earliest first, and keeps unknown kickoff last", () => {
  const fixtures = Object.freeze([
    match("england-late", late, england), match("unknown", null, scotland),
    match("england-early", early, england), match("germany-early", early, germany),
    match("scotland-early", early, scotland), match("germany-next-millisecond", early + 1, germany),
  ]);
  const result = group(fixtures, { sortBy: "league" });
  assert.deepEqual(result.map(({ kickoffAt }) => kickoffAt), [early, early + 1, late, null]);
  assert.deepEqual(ids(result), [
    ["germany-early", "england-early", "scotland-early"], ["germany-next-millisecond"], ["england-late"], ["unknown"],
  ]);
  assert.deepEqual(ids(group(fixtures, { sortBy: "country" }))[0], ["england-early", "germany-early", "scotland-early"]);
  assert.equal(result[0].records[1], fixtures[2]);
  assert.equal(fixtures[0].fixtureId, "england-late");
});

test("default kickoff sections preserve the accepted order across statuses, progress and repeated kickoffs", () => {
  const fixtures = [
    { ...match("live-near-finish", late, england), status: "live" },
    { ...match("live-earlier-phase", early, germany), status: "live" },
    { ...match("upcoming", late, england), status: "scheduled" },
    { ...match("delayed", early, england), status: "scheduled" },
    match("finished", early, scotland),
    { ...match("cancelled", late, germany), status: "canceled" },
  ];
  const sections = group(fixtures);
  assert.deepEqual(ids(sections), [["live-near-finish"], ["live-earlier-phase"], ["upcoming"], ["delayed", "finished"], ["cancelled"]]);
  assert.equal(new Set(sections.map(({ key }) => key)).size, sections.length);
  assert.deepEqual(sections.flatMap(({ records }) => records), fixtures);
});

test("live-first groups only canonical Live fixtures, even if all fixtures share a kickoff", () => {
  const fixtures = [
    { ...match("second-half", early, england), status: "live" },
    { ...match("scheduled", early, england), status: "scheduled" },
    match("finished", early, england),
    { ...match("cancelled", early, england), status: "canceled" },
    { ...match("postponed", early, england), status: "postponed" },
  ];
  for (const groupBy of ["kickoff", "league"]) {
    const sections = groupFeedMatchesByPhase(fixtures, { groupBy, locale: "en", markets: ["match-result"] });
    assert.deepEqual(sections.map(({ phase, showPhase }) => [phase, showPhase]), [
      ["live", true], ["upcoming", true], ["results", true],
    ]);
    assert.deepEqual(ids(sections.map(({ group }) => group)), [
      ["second-half"], ["scheduled"], ["finished", "cancelled", "postponed"],
    ]);
  }
});

test("league grouping keeps one section per competition ID and uses earliest kickoff by default", () => {
  const fixtures = [
    match("england-late", late, england), match("germany-early", early, germany),
    match("scotland-early", early, scotland), match("england-early", early, england), match("england-unknown", null, england),
  ];
  const leagues = group(fixtures, { groupBy: "league", sortBy: "country" });
  assert.deepEqual(leagues.map(({ country, league, competition }) => [country, league, competition.id]), [
    ["Germany", "Bundesliga", germany.id], ["England", "Premier League", england.id], ["Scotland", "Premier League", scotland.id],
  ]);
  assert.deepEqual(ids(leagues), [["germany-early"], ["england-early", "england-late", "england-unknown"], ["scotland-early"]]);
  assert.deepEqual(defaultFeedSectionSort, { kickoff: "feed-order", league: "kickoff" });
  assert.deepEqual(feedSectionSortOptions.kickoff, ["feed-order", "league", "country", "probability-desc", "probability-asc", "odds-desc", "odds-asc", "market"]);
  assert.deepEqual(feedSectionSortOptions.league, ["kickoff", "probability-desc", "probability-asc", "odds-desc", "odds-asc", "market"]);
});

function pick(probability, odds, family = "match-result") {
  return { key: family, family, selection: family === "match-result" ? "home-win" : "under-2.5", source: "local-engine", probability, odds };
}

test("numeric sorts use the exact selected forecast and price inside each section", () => {
  const earlyLow = { ...match("early-low", early, england), filteredPrediction: pick(0.655, "2.2001") };
  const earlyHigher = { ...match("early-higher", early, england), filteredPrediction: pick(0.656, "2.2003", "total-goals") };
  const earlyNoOdds = { ...match("early-no-odds", early, england), filteredPrediction: pick(0.66, null) };
  const earlySuppressed = { ...match("early-suppressed", early, england), filteredPrediction: null };
  const lateHighest = { ...match("late-highest", late, england), filteredPrediction: pick(0.9, "12.10") };
  const records = [earlyLow, earlyHigher, earlySuppressed, lateHighest, earlyNoOdds];
  assert.deepEqual(ids(group(records, { sortBy: "probability-desc" })), [
    ["early-no-odds", "early-higher", "early-low", "early-suppressed"], ["late-highest"],
  ]);
  assert.deepEqual(ids(group(records, { sortBy: "probability-asc" }))[0],
    ["early-low", "early-higher", "early-no-odds", "early-suppressed"]);
  assert.deepEqual(ids(group(records, { sortBy: "odds-asc" }))[0],
    ["early-low", "early-higher", "early-suppressed", "early-no-odds"]);
  assert.deepEqual(ids(group(records, { groupBy: "league", sortBy: "odds-desc" }))[0],
    ["late-highest", "early-higher", "early-low", "early-suppressed", "early-no-odds"]);
  assert.deepEqual(ids(group(records, { sortBy: "market" }))[0],
    ["early-higher", "early-low", "early-no-odds", "early-suppressed"]);
});

test("prediction sorts keep hidden and unavailable metrics last, even when a fixture carries an unredacted value", () => {
  const hiddenHigh = { ...match("hidden-high", early, england), status: "scheduled", score: null, filteredPrediction: pick(0.95, "10.20") };
  const hiddenLow = { ...hiddenHigh, fixtureId: "hidden-low", filteredPrediction: pick(0.51, "1.16") };
  const visible = { ...match("visible", early, england), filteredPrediction: pick(0.61, "1.83") };
  for (const access of [{ gated: true }, { signedIn: false }]) {
    for (const sortBy of ["probability-desc", "probability-asc", "odds-desc", "odds-asc", "market"]) {
      assert.deepEqual(ids(group([hiddenHigh, hiddenLow, visible], { ...access, sortBy }))[0],
        ["visible", "hidden-high", "hidden-low"]);
    }
  }
  assert.deepEqual(ids(group([hiddenHigh, hiddenLow, visible], { sortBy: "odds-asc" }))[0], ["hidden-low", "visible", "hidden-high"]);
});

test("shared card projection uses the exact odds of the historical or verified live selection", () => {
  const finished = match("replay", early, england);
  const replay = { ...finished, retrospective: { pick: { ...pick(0.81, "2.0123"), historicalOdds: { bookmakerId: 8 } } } };
  const scheduled = { ...finished, fixtureId: "scheduled", status: "scheduled", score: null, featuredPrediction: pick(0.62, "1.80") };
  const live = { ...finished, fixtureId: "live", status: "live", marketOdds: { kind: "in-play", prices: { state: "available", markets: [
    { family: "match-result", selections: [{ selection: "home-win", price: "2.04" }] },
  ] } } };
  const view = (fixture) => resolveMatchCardPrediction(fixture, { markets: ["match-result"], publishedMarket: true, phoneFeed: true, signedIn: true });
  assert.equal(view(replay).oddsKind, "historical-pre-match");
  assert.equal(view(replay).price.price, "2.0123");
  assert.equal(view(scheduled).price.price, "1.80");
  assert.equal(view(live).oddsKind, "in-play");
  assert.equal(view(live).price.price, "2.04");
  assert.deepEqual(ids(group([live, replay, scheduled], { markets: ["match-result"], sortBy: "odds-asc" }))[0], ["scheduled", "replay", "live"]);
});
