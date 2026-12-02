import assert from "node:assert/strict";
import test from "node:test";
import { verifiedLocalFeaturedBinding } from "../src/domain/local-featured-decision.ts";
import { defaultOfficialBestPickPolicy } from "../src/domain/official-best-pick.ts";
import { predictionPickDefinition } from "../src/domain/prediction-pick-catalogue.ts";
import { buildSlips, parseSlipCriteria } from "../src/domain/slip-builder.ts";
import { canonicalSlipOutcome, slipMarketSelections } from "../src/domain/slip-markets.ts";
import { hasAutomaticSlipPicks, readAutomaticSlipPicks } from "../src/server/slips/slip-automatic.ts";
import { additionalGoalFixture, now, today } from "./helpers/slip-additional-goal-fixture.mjs";

const total = "total-goals", team = "team-goals";
const quoteClocks = { observedAt: now - 5_000, checkedAt: now - 2_000, providerUpdatedAt: now - 6_000,
  snapshotId: "a".repeat(64), receiptId: "b".repeat(64) };
const criteriaFor = (markets, overrides = {}) => parseSlipCriteria({ markets, probMin: "0", totalMin: "1.01",
  teamsMax: "1", slips: "1", ...overrides }, today);

function storedPick(record, family, selection, probability, confidence = 75, overrides = {}) {
  const { marketKey, pickKey } = canonicalSlipOutcome(family, selection);
  const scope = predictionPickDefinition(marketKey, pickKey);
  return { fixtureId: record.fixtureId, cycleId: record.cycleId, revisionId: record.forecast.revisionId,
    marketKey, pickKey, family: scope.family, period: scope.period, side: scope.side, line: scope.line,
    status: "estimated", source: "local-engine", modelVersion: "poisson-test", calibrationVersion: null, confidence,
    probability, lossProbability: 1 - probability, pushProbability: 0, halfWinProbability: 0, halfLossProbability: 0, ...overrides };
}

function bookmaker(id, entries, clocks = {}) {
  const offers = new Map();
  for (const [family, selection, odd] of entries) {
    const { marketKey, pickKey } = canonicalSlipOutcome(family, selection);
    const { betId, betName, label } = verifiedLocalFeaturedBinding(marketKey, pickKey);
    const offer = offers.get(betId) ?? { betId, betName, values: [], ...quoteClocks, ...clocks };
    offer.values.push({ label, odd });
    offers.set(betId, offer);
  }
  return { bookmakerId: id, bookmakerName: `Book ${id}`, offers: [...offers.values()] };
}

function price(family, selection, decimal, id = 1) {
  return { family, selection, basis: "bookmaker", price: decimal, retrievedAt: quoteClocks.observedAt,
    providerUpdatedAt: quoteClocks.providerUpdatedAt, bookmaker: { id, name: `Book ${id}` } };
}

function automaticFixture(record, rows, books, displayedPrices) {
  const selectorReads = [];
  const tx = { fixturePickPrediction: { findMany: async ({ where }) => {
    selectorReads.push(where);
    return rows.filter(({ revisionId, marketKey }) => where.revisionId.in.includes(revisionId) && where.marketKey.in.includes(marketKey));
  } } };
  const quotes = new Map([[record.fixtureId, { fixtureId: record.fixtureId, kickoffAt: record.kickoffAt,
    checkedAt: quoteClocks.checkedAt, primaryBookmakerId: 1, bookmakers: books }]]);
  const prices = { [record.fixtureId]: displayedPrices };
  return { selectorReads, select: async (criteria, policy = defaultOfficialBestPickPolicy, at = now) =>
    (await readAutomaticSlipPicks(tx, [record], at, quotes, prices, { criteria, policy }))[record.fixtureId] ?? [] };
}

test("Builder Automatic uses exact stored probabilities and breaks close estimates by evidence before price", async () => {
  const { record } = additionalGoalFixture();
  const estimates = [
    ["over-1.5", 0.80, 72, "2.45"],
    ["under-3.5", 0.795, 89, "1.70"],
    ["under-4.5", 0.70, 99, "5.00"],
  ];
  const rows = estimates.map(([selection, probability, confidence]) => storedPick(record, total, selection, probability, confidence));
  const quotes = estimates.map(([selection, , , odd]) => [total, selection, odd]);
  const prices = quotes.map(([family, selection, odd]) => price(family, selection, odd));
  const { select, selectorReads } = automaticFixture(record, rows, [bookmaker(1, quotes)], prices);
  const criteria = criteriaFor(total);
  assert.equal(hasAutomaticSlipPicks(criteria), true);
  assert.deepEqual(await select(criteria), [{ family: total, selection: "under-3.5", probability: 0.795, prices: [prices[1]] }]);
  assert.equal((await select(criteria, { ...defaultOfficialBestPickPolicy, minimumConfidence: 90 }))[0].selection, "under-4.5");
  assert.equal((await select(criteria, { ...defaultOfficialBestPickPolicy, probabilityTieTolerance: 0 }))[0].selection, "over-1.5");
  assert.deepEqual(selectorReads[0].revisionId.in, [record.forecast.revisionId]);
  assert.ok(selectorReads[0].marketKey.in.every((key) => key.startsWith("goal:full-time:totals:total:")));
});

test("Builder Automatic rejects stale, future and mismatched quotes and applies inclusive user bounds before ranking", async () => {
  const { record } = additionalGoalFixture();
  const rows = [
    ["over-0.5", 0.75], ["under-6.5", 0.74], ["under-5.5", 0.73], ["under-4.5", 0.72],
    ["under-3.5", 0.76], ["over-2.5", 0.59], ["over-1.5", 0.6], ["over-6.5", 0.70],
  ].map(([selection, probability]) => storedPick(record, total, selection, probability));
  const books = [
    bookmaker(1, [[total, "over-0.5", "1.80"]], { observedAt: now - 61_000 }),
    bookmaker(2, [[total, "under-6.5", "1.80"]], { observedAt: now + 1, checkedAt: now + 2 }),
    bookmaker(3, [[total, "under-5.5", "1.80"]]),
    bookmaker(4, [[total, "under-4.5", "2.01"], [total, "under-3.5", "1.80"], [total, "over-2.5", "1.80"], [total, "over-1.5", "1.50"]]),
  ];
  const prices = [
    price(total, "over-0.5", "1.80"), price(total, "under-6.5", "1.80", 2),
    price(total, "under-5.5", "1.81", 3), price(total, "under-4.5", "2.01", 4), price(total, "under-3.5", "1.80", 4),
    price(total, "over-2.5", "1.80", 4), price(total, "over-6.5", "1.80", 4), price(total, "over-1.5", "1.50", 4),
  ];
  const { select } = automaticFixture(record, rows, books, prices);
  const policy = { ...defaultOfficialBestPickPolicy, quoteFreshnessMs: 60_000 };
  const criteria = criteriaFor(total, { probMin: "60", probMax: "75", oddsMin: "1.50", oddsMax: "2.00" });
  assert.deepEqual(await select(criteria, policy),
    [{ family: total, selection: "over-1.5", probability: 0.6, prices: [prices.at(-1)] }]);
  assert.deepEqual(await select({ ...criteria, oddsMax: undefined, totalMax: 200 }, policy), await select(criteria, policy));
  assert.deepEqual(await select({ ...criteria, oddsMin: 151 }, policy), []);
  assert.deepEqual(await select({ ...criteria, probMin: 60.01 }, policy), []);
  assert.deepEqual(await select(criteria, policy, record.kickoffAt), []);
});

test("Builder selects one Automatic outcome per team side while preserving an exact manual pick", async () => {
  const { record, reference } = additionalGoalFixture();
  const estimates = [
    ["home-under-2.5", 0.74, "1.80"], ["home-under-3.5", 0.86, "1.95"],
    ["away-under-2.5", 0.70, "1.60"], ["away-under-3.5", 0.67, "2.15"],
  ];
  const rows = estimates.map(([selection, probability]) => storedPick(record, team, selection, probability));
  const quotes = estimates.map(([selection, , odd]) => [team, selection, odd]);
  const prices = quotes.map(([family, selection, odd]) => price(family, selection, odd));
  const { select } = automaticFixture(record, rows, [bookmaker(1, quotes)], prices);
  const mixed = criteriaFor(team, { "picks.team-goals": "home-under-2.5", "auto.team-goals": "away" });
  assert.deepEqual((await select(criteriaFor(team))).map(({ selection }) => selection), ["home-under-3.5", "away-under-2.5"]);
  const automaticPicks = await select(mixed);
  assert.deepEqual(automaticPicks.map(({ selection }) => selection), ["away-under-2.5"]);
  const additionalGoalForecast = { reference, markets: rows.map(({ marketKey, probability }) =>
    ({ key: marketKey, source: "local-poisson", probabilities: { under: probability, over: 1 - probability } })) };
  const build = (selectedCriteria) => buildSlips(selectedCriteria, [{ ...record, selectionPrices: prices, automaticPicks, additionalGoalForecast }],
    now, undefined, { allowPublishedFallback: true });
  assert.equal(build(mixed).slips[0].selections[0].selection, "home-under-2.5");
  assert.equal(build(criteriaFor(team, { "auto.team-goals": "away" })).slips[0].selections[0].selection, "away-under-2.5");
  const manualAll = criteriaFor(team, { "picks.team-goals": slipMarketSelections[team].join(",") });
  assert.equal(hasAutomaticSlipPicks(manualAll), false);
  assert.deepEqual(await select(manualAll), []);
  assert.equal(build(manualAll).slips[0].selections[0].selection, "home-under-3.5");
});
