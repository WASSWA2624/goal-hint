import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseFeedQuery, resolveFeedDates } from "../src/domain/feed-query.ts";
import { marketRules, validateMarketSnapshot } from "../src/domain/markets.ts";
import { parseSlipCriteria } from "../src/domain/slip-builder.ts";
import { slipMarketSelections } from "../src/domain/slip-markets.ts";
import { slipPricesFromBookmakers } from "../src/server/slips/price-read.ts";
import { createSlipBuildService } from "../src/server/slips/slip-service.ts";
import { liveRecord } from "./helpers/live-refresh-fixtures.mjs";
import { additionalGoalFixture, now, today } from "./helpers/slip-additional-goal-fixture.mjs";

const at = { now: () => now };
const resultFamily = "match-result";
const teamFamily = "team-goals";
const criteriaFor = (markets, overrides = {}) => parseSlipCriteria({ markets, probMin: "0", totalMin: "1.01",
  teamsMax: "1", slips: "1", ...overrides }, today);

function matchResult(probabilities) {
  const record = liveRecord({ fixtureId: randomUUID(), cycleId: randomUUID(), kickoffAt: now + 3_600_000 });
  const snapshot = validateMarketSnapshot({ [resultFamily]: { source: "local-engine", period: marketRules.period, probabilities } });
  return { ...record, prices: [], forecast: { ...record.forecast, revisionId: randomUUID(), provisional: false,
    markets: Object.values(snapshot.markets).filter(({ available }) => available).map(({ market }) => ({ market, reasons: [], uncertainty: null })) } };
}

function bookmaker(bookmakerId, values) {
  return { bookmakerId, bookmakerName: `Book ${bookmakerId}`, offers: [{ betId: 1, betName: "Match Winner",
    providerUpdatedAt: now - 7_000, values: values.map(([label, odd]) => ({ label, odd })) }] };
}

function storedBuild(entries) {
  const records = entries.map(([record]) => record);
  const selectionPrices = Object.fromEntries(entries.map(([record, bookmakers]) => [record.fixtureId,
    slipPricesFromBookmakers(record, { fixtureId: record.fixtureId, kickoffAt: record.kickoffAt, checkedAt: now - 5_000, bookmakers })]));
  return createSlipBuildService({ clock: at, providerOdds: true, consume: async () => {},
    officialBestPick: () => assert.fail("The official-pick policy does not govern Builder"),
    readCohort: async (parameters) => {
      const range = resolveFeedDates(parseFeedQuery(parameters, { today }), today);
      return { records, selectionPrices, asOf: now, today, range: { from: range.startDate, to: range.endDate, ...range.window },
        partialCoverage: false, searchLimited: false };
    } });
}

test("Builder Automatic never substitutes a lower price to satisfy combined bounds", async () => {
  const first = matchResult({ "home-win": 0.65, draw: 0.25, "away-win": 0.1 });
  const second = matchResult({ "home-win": 0.77, draw: 0.13, "away-win": 0.1 });
  const service = storedBuild([
    [first, [bookmaker(1, [["Home", "1.06"], ["Draw", "2.50"]]), bookmaker(2, [["Draw", "2.00"]])]],
    [second, [bookmaker(1, [["Home", "2.00"]])]],
  ]);
  const criteria = criteriaFor(resultFamily, { probMin: "20", totalMin: "4.00", totalMax: "4.00", teamsMin: "2", teamsMax: "2" });
  assert.equal((await service.query(criteria)).state, "no-combinations");
  const result = await service.query({ ...criteria, totalMin: 500, totalMax: 500 });
  assert.equal(result.state, "generated");
  assert.equal(result.data.qualifyingMatches, 2);
  assert.equal(result.data.slips[0].totalOdds, "5.00");
  assert.deepEqual(result.data.slips[0].selections.map(({ fixtureId, selection, odds, bookmaker, probability }) =>
    [fixtureId, selection, odds, bookmaker.id, probability]).sort(), [
    [first.fixtureId, "draw", "2.50", 1, 0.25], [second.fixtureId, "home-win", "2.00", 1, 0.77],
  ].sort());
  const manual = await service.query({ ...criteria, outcomes: { [resultFamily]: ["home-win"] } });
  assert.equal(manual.state, "no-combinations");
  assert.equal(manual.data.qualifyingMatches, 2);
});

test("Builder one-match filters use the exact displayed price of a non-featured selection", async () => {
  const record = matchResult({ "home-win": 0.65, draw: 0.25, "away-win": 0.1 });
  const service = storedBuild([[record, [
    bookmaker(1, [["Home", "1.06"], ["Draw", "2.50"]]), bookmaker(2, [["Draw", "2.00"]]),
  ]]]);
  const criteria = criteriaFor(resultFamily, { probMin: "20", probMax: "30", oddsMin: "1.90", oddsMax: "2.50",
    totalMin: "2.00", totalMax: "2.00", teamsMin: "1", teamsMax: "1" });
  assert.equal((await service.query(criteria)).state, "no-qualifying");
  const result = await service.query({ ...criteria, totalMin: 250, totalMax: 250 });
  assert.equal(result.state, "generated");
  assert.equal(result.data.slips[0].totalOdds, "2.50");
  assert.deepEqual(result.data.slips[0].selections.map(({ selection, odds, bookmaker, probability }) =>
    [selection, odds, bookmaker.id, probability]), [["draw", "2.50", 1, 0.25]]);
  assert.equal((await service.query({ ...criteria, outcomes: { [resultFamily]: ["home-win"] } })).state, "no-qualifying");
  assert.equal((await service.query({ ...criteria, probMin: 26 })).state, "no-qualifying");
});

test("Builder Automatic accepts an exact bookmaker offer below the official pick minimum when Builder permits it", async () => {
  const record = matchResult({ "home-win": 0.8, draw: 0.1, "away-win": 0.1 });
  const service = storedBuild([[record, [bookmaker(1, [["Home", "1.06"]])]]]);
  const criteria = criteriaFor(resultFamily, { probMin: "75", oddsMin: "1.06", totalMin: "1.06", totalMax: "1.06" });
  const result = await service.query(criteria);
  assert.equal(result.state, "generated");
  assert.equal(result.data.slips[0].selections[0].odds, "1.06");
  assert.equal((await service.query({ ...criteria, oddsMin: 107 })).state, "no-qualifying");
});

test("Builder Automatic and All admit the same team-goal choices and preserve independent manual side filters", async () => {
  const fixture = additionalGoalFixture();
  const service = createSlipBuildService({ clock: at, providerOdds: true, consume: async () => {}, readCohort: fixture.readCohort });
  const criteria = criteriaFor(teamFamily, { slips: "10", reuse: "1" });
  const all = criteriaFor(teamFamily, { slips: "10", reuse: "1", "picks.team-goals": slipMarketSelections[teamFamily].join(",") });
  const mixed = criteriaFor(teamFamily, { slips: "10", reuse: "1", "picks.team-goals": "home-under-2.5", "auto.team-goals": "away" });
  const chosen = result => result.data.slips.map(({ selections }) => selections[0].selection).sort();
  const allEligible = ["away-under-2.5", "home-under-2.5", "home-under-3.5"];
  assert.deepEqual(chosen(await service.query(criteria)), allEligible);
  assert.deepEqual(chosen(await service.query(all)), allEligible);
  for (const [totalMin, totalMax, outcome] of [[124, 125, "home-under-2.5"], [151, 151, "away-under-2.5"], [850, 850, "home-under-3.5"]]) {
    assert.deepEqual(chosen(await service.query({ ...criteria, totalMin, totalMax })), [outcome]);
  }
  assert.deepEqual(chosen(await service.query(mixed)), ["away-under-2.5", "home-under-2.5"]);
});
