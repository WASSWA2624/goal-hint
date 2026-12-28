import assert from "node:assert/strict";
import test from "node:test";
import { parseFeedQuery } from "../src/domain/feed-query.ts";
import { manualMarketFilter } from "../src/domain/manual-market-filter.ts";
import { tipsterMarketCatalogue } from "../src/domain/tipster-market-catalogue.ts";

const filter = params => manualMarketFilter(parseFeedQuery(new URLSearchParams(params),
  { today: "2026-12-29", providerOdds: true }));
const pick = { probability: 0.8, odds: "1.7001", confidence: 81 };
const home = "match-result:home-win";
const supported = { status: "supported", bookmaker: "Example", price: "1.55", checkedAt: 1 };

test("manual choices enforce the selected market, outcome and all numeric bounds without an availability filter", () => {
  const accept = filter({ marketPick: home, prob: "80-82", confidence: "81", odds: "1.70-1.71" });
  assert.deepEqual(accept(home, pick), pick);
  assert.equal(accept("match-result:away-win", pick), undefined);
  for (const patch of [{ probability: 0.799999 }, { probability: 0.820001 }, { probability: null },
    { confidence: 80 }, { confidence: null }, { odds: "1.6999" }, { odds: "1.7101" }, { odds: null }])
    assert.equal(accept(home, { ...pick, ...patch }), undefined);
  assert.equal(filter({ oddsRequired: "1" })(home, { ...pick, odds: null }), undefined);
  assert.equal(filter({ marketAuto: "all", marketOff: "match-result" })(home, pick), undefined);
  assert.equal(filter({ market: "double-chance" })(home, pick), undefined);
  assert.ok(filter({ marketAll: "match-result" })(home, pick));
});

test("unfiltered manual choices allow missing estimates and prices", () => {
  const accept = filter({});
  assert.equal(tipsterMarketCatalogue.filter(({ id }) => accept(id, { odds: null, probability: null })).length, 62);
});

test("named bookmaker support and default pricing use the feed's separate rules", () => {
  const named = filter({ bookmakers: "00000000-0000-4000-8000-000000000001", bookmakerCountry: "UG",
    availability: "supported", odds: "1.70-1.71" });
  assert.equal(named(home, pick), undefined);
  assert.equal(named(home, pick, supported).odds, pick.odds);
  assert.equal(filter({ availability: "supported", odds: "1.55-1.55" })(home, pick, supported).odds, "1.55");
  assert.equal(filter({ availability: "unverified" })(home, pick, supported), undefined);
  assert.ok(filter({ availability: "unverified" })(home, pick));
});
