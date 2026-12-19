import assert from "node:assert/strict";
import test from "node:test";
import { exactPredictionPrice } from "../src/domain/bookmaker-odds.ts";
import { compatibleLeagueIds, countryOptions, leagueOptions } from "../src/domain/feed-presentation.ts";
import { withinAverageProbability } from "../src/domain/filter-bounds.ts";
import { parseDecimalOdds, withinOddsRange } from "../src/domain/odds.ts";
import { fixturePriceSchema } from "../src/domain/fixture-snapshot.ts";
import { fixturePricesFromRows, storedFixtureOddsGroups } from "../src/server/odds/odds-read.ts";
import { slipOutcomeCatalogue } from "../src/domain/slip-outcome-catalogue.ts";
import { tipsterFiltersSchema } from "../src/domain/tipster-feed.ts";
import { projectBookmakerOdds } from "../src/server/odds/bookmaker-odds-read.ts";
import { currentFeaturedPrice, displayQuote } from "../src/server/odds/display-quote.ts";
import { resolvedTipsterOdds } from "../src/server/tipsters/tipster-prices.ts";
import { slipPricesFromBookmakers } from "../src/server/slips/price-read.ts";

const now = Date.parse("2026-12-19T08:00:00Z");
const fixtureId = "fc892676-f5a7-4d8f-b358-21a442db3039";
const kickoffAt = now + 3_600_000;
const leagues = [
  { id: "eng1", name: "Premier", country: "England", fixtures: 3 },
  { id: "eng2", name: "Second", country: "England", fixtures: 1 },
  { id: "es1", name: "Premier", country: "Spain", fixtures: 2 },
  { id: "cup", name: "Cup", country: null, fixtures: 2 },
];

test("country changes preserve compatible league identities including duplicate league names", () => {
  assert.deepEqual(countryOptions(leagues).map(({ value, fixtures }) => [value, fixtures]), [["England", 4], ["Spain", 2]]);
  assert.deepEqual(leagueOptions(leagues, "Unknown", ["England"]).map(({ value }) => value), ["eng1", "eng2"]);
  const ids = ["es1", "eng1", "cup"];
  assert.deepEqual(compatibleLeagueIds(leagues, [], ids), ids);
  assert.deepEqual(compatibleLeagueIds(leagues, ["Spain", "England"], ids), ["es1", "eng1"]);
  assert.deepEqual(compatibleLeagueIds(leagues, ["Spain"], ids), ["es1"]);
  assert.deepEqual(compatibleLeagueIds(leagues, ["Uganda"], ids), []);
  assert.ok(tipsterFiltersSchema.safeParse({ countries: ["England"], leagues: ["eng1"], team: "City" }).success);
  assert.equal(tipsterFiltersSchema.safeParse({ leagues: ["invalid id"] }).success, false);
});

test("use inclusive bounds at provider precision and reject missing probabilities under limits", () => {
  for (const [price, passes] of [["1.7999", false], ["1.8", true], ["2.00", true], ["2.0001", false]]) {
    assert.equal(withinOddsRange(parseDecimalOdds(price), { min: 180, max: 200 }), passes);
  }
  assert.ok(withinAverageProbability((0.1 + 0.2) / 2, 15, 15));
  assert.ok(withinAverageProbability(0, 0, 0));
  assert.equal(withinAverageProbability(null, 0, 100), false);
});

function book(bookmakerId, price) {
  const offers = new Map();
  for (const { binding } of slipOutcomeCatalogue) {
    if (!binding) continue;
    const { betId, betName, label } = binding;
    if (!offers.has(betId)) offers.set(betId, { betId, betName, checkedAt: now, observedAt: now - 1000,
      providerUpdatedAt: null, receiptId: "a".repeat(64), snapshotId: "b".repeat(64), values: [] });
    offers.get(betId).values.push({ label, odd: price });
  }
  return { bookmakerId, bookmakerName: "Book " + bookmakerId, offers: [...offers.values()] };
}
const quotes = { fixtureId, kickoffAt, checkedAt: now, primaryBookmakerId: 1,
  bookmakers: [book(1, "1.79"), book(8, "1.9001"), book(2, "1.9001")] };

test("Match Details, manual and generated picks use the same best verified quote and deterministic tie break", () => {
  const details = projectBookmakerOdds(quotes, "pre-match", Infinity, []);
  for (const { marketKey, pickKey, binding, marketFamily } of slipOutcomeCatalogue) {
    const price = exactPredictionPrice(details, marketKey, pickKey);
    if (!binding) {
      assert.equal(marketFamily, "double-chance-total-2.5");
      assert.equal(price, null);
      continue;
    }
    const selected = displayQuote(quotes, binding, now);
    assert.equal(price, "1.9001", marketKey + " " + pickKey);
    assert.equal(selected.price.text, price);
    assert.equal(selected.quote.bookmakerId, 2);
  }
  const prices = slipPricesFromBookmakers({ fixtureId, kickoffAt, status: "scheduled",
    forecast: { markets: [{ market: { family: "match-result" } }] } }, quotes);
  assert.equal(prices.length, 3);
  assert.ok(prices.every(({ price, bookmaker }) => price === "1.9001" && bookmaker.id === 2));
  const pick = { key: "match-result", selection: "home-win", confidence: 85, probability: 0.69, odds: "1.79",
    featuredQuote: { bookmakerId: 1, decimal: "1.79" } };
  const projected = currentFeaturedPrice(pick, quotes, now);
  assert.equal(projected.odds, "1.9001");
  assert.equal(projected.featuredQuote.bookmakerId, 2);
  assert.equal(projected.featuredQuote.snapshotId, undefined);
  assert.equal(projected.featuredQuote.receiptId, undefined);
  assert.equal(pick.odds, "1.79");
});

test("tipster totals retain all four places, only multiply complete selections and preserve published values", async () => {
  const legs = ["1.7001", "1.7001"].map(oddsDecimal => ({ fixtureId, kickoffAt: new Date(kickoffAt), oddsDecimal }));
  const odds = await resolvedTipsterOdds({}, legs, now);
  assert.equal(odds.total(null, legs, 2), 2.8903);
  assert.equal(odds.total(null, legs, 3), null);
  assert.equal(odds.total(null, [], 2), null);
  assert.equal(odds.total("2.80", legs, 2), 2.8);
  assert.equal(odds.price(legs[0]), "1.7001");
});

test("fixture cards and detail projections preserve the same provider decimals", async () => {
  const rows = ["yes", "no"].map((selection, index) => ({ marketKey: "both-teams-to-score", selection,
    priceDecimal: index ? "1.8000" : "1.9201", basis: "bookmaker", retrievedAt: new Date(now), providerUpdatedAt: null }));
  const [pick] = fixturePricesFromRows(rows, [{ family: "both-teams-to-score", selection: "yes" }]);
  assert.equal(fixturePriceSchema.parse(pick).price, "1.9201");
  const [group] = await storedFixtureOddsGroups({ $queryRaw: async () => rows }, fixtureId, true);
  assert.deepEqual(group.selections.map(({ price }) => price), ["1.9201", "1.80"]);
});
