import assert from "node:assert/strict";
import test from "node:test";
import { doubleChanceTotal25MarketKey, resultTotal25MarketKey } from "../src/domain/goal-market-definitions.ts";
import { verifiedLocalFeaturedBinding } from "../src/domain/local-featured-decision.ts";
import { parseFeedQuery, resolveFeedDates } from "../src/domain/feed-query.ts";
import { snapshotCardPrediction } from "../src/domain/match-card.ts";
import { buildSlips, parseSlipCriteria, serializeSlipCriteria } from "../src/domain/slip-builder.ts";
import { slipSelectionCard } from "../src/domain/slip-card.ts";
import { canonicalSlipConfigurationParameters, slipConfigurationCriteria } from "../src/domain/slip-configurations.ts";
import { additionalSlipGoalMarket, additionalSlipGoalMarkets, allowedSlipMarketOutcomes, slipMarketSelections, slipTeamGoalMode } from "../src/domain/slip-markets.ts";
import { slipMatchWatch, slipMatchWatchSchema } from "../src/domain/slip-match-refresh.ts";
import { slipResultView, slipSnapshotSchema } from "../src/domain/slip-snapshot.ts";
import { slipRevisionMatches } from "../src/server/slips/slip-forecast.ts";
import { slipPricesFromBookmakers } from "../src/server/slips/price-read.ts";
import { projectSlipAdditionalGoalForecast } from "../src/server/slips/slip-goal-forecast.ts";
import { createSlipBuildService } from "../src/server/slips/slip-service.ts";
import { pricedEditorialSelection } from "./helpers/best-slip-publication-fixtures.mjs";
import { additionalGoalFixture, now, today } from "./helpers/slip-additional-goal-fixture.mjs";

test("all team-total outcomes round-trip in saved criteria without changing the legacy match-total order", () => {
  const query = new URLSearchParams({
    markets: "team-goals,total-goals", "picks.total-goals": "over-1.5,under-2.5",
    "picks.team-goals": [...slipMarketSelections["team-goals"]].reverse().join(","),
  });
  const stored = canonicalSlipConfigurationParameters(query.toString(), today);
  const restored = slipConfigurationCriteria(stored, today);
  assert.deepEqual(restored.outcomes["team-goals"], [...slipMarketSelections["team-goals"]]);
  assert.equal(serializeSlipCriteria(restored).get("picks.total-goals"), "under-2.5,over-1.5");
  assert.throws(() => parseSlipCriteria({ markets: "team-goals", "picks.team-goals": "under-3.5" }, today));
});

test("manual goal lines use the requested inclusive probability and require their own quote", () => {
  const { record, reference } = additionalGoalFixture();
  const market = additionalSlipGoalMarket("goal:full-time:totals:home:0.5:binary");
  const input = {
    ...record, selectionPrices: [],
    additionalGoalForecast: { reference, markets: [{ key: market.key, source: "local-poisson", probabilities: { under: 0.6, over: 0.4 } }] },
  };
  const criteria = parseSlipCriteria({
    markets: "team-goals", "picks.team-goals": market.under, probMin: "60", totalMin: "1.01", teamsMax: "1",
  }, today);
  const build = (record, criteria) => buildSlips(criteria, [record], now, undefined, { allowPublishedFallback: true });
  const otherPickPrice = {
    family: "team-goals", selection: market.over, basis: "bookmaker", price: "2.50", retrievedAt: now - 1,
    providerUpdatedAt: null, bookmaker: { id: 8, name: "Bookmaker 8" },
  };
  const unpriced = build({ ...input, selectionPrices: [otherPickPrice] }, criteria);
  assert.equal(unpriced.slips.length, 0);
  assert.equal(unpriced.excludedMissingOdds, 1);
  const priced = { ...input, selectionPrices: [{ ...otherPickPrice, selection: market.under, price: "1.75" }] };
  const [leg] = build(priced, criteria).slips[0].selections;
  assert.equal(leg.selection, market.under);
  assert.equal(leg.probability, 0.6);
  assert.equal(leg.odds, "1.75");
  assert.equal(build(priced, { ...criteria, probMin: 70 }).slips.length, 0);
});

test("team goals can keep either side Automatic while the other uses exact saved outcomes", async () => {
  const { readCohort } = additionalGoalFixture();
  const base = { markets: "team-goals", "picks.team-goals": "home-under-2.5", totalMin: "1.01", teamsMax: "1" };
  const legacy = parseSlipCriteria(base, today);
  assert.deepEqual(allowedSlipMarketOutcomes("team-goals", legacy), ["home-under-2.5"]);
  assert.equal(slipTeamGoalMode(legacy.outcomes["team-goals"], legacy.automaticTeamGoals, "away"), "excluded");

  const mixed = parseSlipCriteria({ ...base, "auto.team-goals": ["home", "away"] }, today);
  assert.equal(slipTeamGoalMode(mixed.outcomes["team-goals"], mixed.automaticTeamGoals, "home"), "manual");
  assert.equal(slipTeamGoalMode(mixed.outcomes["team-goals"], mixed.automaticTeamGoals, "away"), "automatic");
  const stored = canonicalSlipConfigurationParameters(serializeSlipCriteria(mixed).toString(), today);
  assert.deepEqual(slipConfigurationCriteria(stored, today).automaticTeamGoals, ["away"]);
  assert.equal(serializeSlipCriteria(mixed).get("auto.team-goals"), "away");
  assert.equal(serializeSlipCriteria(parseSlipCriteria({ markets: "team-goals", "auto.team-goals": "away,home" }, today)).has("auto.team-goals"), false);
  assert.throws(() => parseSlipCriteria({ ...base, "auto.team-goals": "away,away" }, today), { code: "invalid-pick" });

  const result = await createSlipBuildService({ consume: async () => {}, providerOdds: true, clock: { now: () => now },
    readCohort: (parameters, context, clock) => {
      assert.deepEqual(context.additionalGoals, { only: true, keys: additionalSlipGoalMarkets
        .filter(({ metric, line }) => metric === "away" || metric === "home" && line === 2.5).map(({ key }) => key) });
      return readCohort(parameters, context, clock);
    },
  }).query({ ...mixed, oddsMin: 140 });
  assert.equal(result.state, "generated");
  assert.equal(result.data.slips[0].selections[0].selection, "away-under-2.5");
});

test("explicit match and team totals build from their sealed event and exact bookmaker quote and settle from regulation scores", async () => {
  const { record, reference, extension, readCohort } = additionalGoalFixture();
  const cases = [
    ["total-goals", "under-3.5", "total:3.5", "1.321", "lost"],
    ["team-goals", "home-under-2.5", "home:2.5", "1.2451", "won"],
    ["team-goals", "away-under-2.5", "away:2.5", "1.51", "lost"],
  ];
  for (const [family, selection, event, expectedOdds, expectedOutcome] of cases) {
    const marketKey = `goal:full-time:totals:${event}:binary`;
    const query = new URLSearchParams({
      build: "1", markets: family, [`picks.${family}`]: selection, totalMin: "1.01", totalMax: "", teamsMax: "1",
    });
    const criteria = parseSlipCriteria(query, today);
    const result = await createSlipBuildService({
      consume: async () => {}, providerOdds: true, clock: { now: () => now },
      readCohort: async (parameters, context, clock) => {
        assert.deepEqual(context.additionalGoals, { keys: [marketKey], only: true });
        const cohort = await readCohort(parameters, context, clock);
        assert.ok(cohort.additionalGoalForecasts[record.fixtureId]);
        const prices = cohort.selectionPrices[record.fixtureId];
        assert.deepEqual(prices.map(({ selection, price, bookmaker }) => [selection, price, bookmaker.id]), [[selection, expectedOdds, 8]]);
        return cohort;
      },
    }).query(criteria);
    assert.equal(result.state, "generated");
    const [slip] = result.data.slips, [leg] = slip.selections;
    assert.equal(leg.family, family);
    assert.equal(leg.selection, selection);
    assert.equal(leg.odds, expectedOdds);
    assert.equal(leg.bookmaker.id, 8);
    assert.deepEqual(slipSnapshotSchema.parse(slip), slip);
    assert.equal(snapshotCardPrediction(slipSelectionCard(leg).snapshotPick).item.market.selection, selection);
    const watch = slipMatchWatchSchema.parse(slipMatchWatch(leg));
    const revision = { ...reference, id: reference.revisionId, fixtureId: leg.fixtureId };
    assert.equal(slipRevisionMatches(watch, revision, extension, now), true);
    assert.equal(slipRevisionMatches({ ...watch, source: "local-engine" }, revision, extension, now), true);
    assert.equal(slipRevisionMatches({ ...watch, source: "ai" }, revision, extension, now), false);
    assert.equal(slipRevisionMatches({ ...watch, probability: 0.999 }, revision, extension, now), false);
    assert.equal(slipRevisionMatches(watch, revision, { ...extension, recordedAt: now + 1 }, now), false);
    const final = { fixtureId: leg.fixtureId, family, selection, forecast: reference, completed: true,
      status: "finished-extra-time", regulationVerified: true, regulationHome: 2, regulationAway: 3 };
    assert.equal(slipResultView("sealed", "", slip, [final]).outcome, expectedOutcome);
    assert.equal(slipResultView("sealed", "", slip, [{ ...final, regulationVerified: false }]).outcome, "pending");
  }
});

test("editorial combination search excludes manual goal records and keeps all legs at one bookmaker", async () => {
  const { record, readCohort } = additionalGoalFixture();
  const cohort = await readCohort(new URLSearchParams({ date: today }), {
    additionalGoals: { keys: ["goal:full-time:totals:home:2.5:binary"], only: true },
  }, { now: () => now });
  const records = [{ ...record, selectionPrices: cohort.selectionPrices[record.fixtureId],
    additionalGoalForecast: cohort.additionalGoalForecasts[record.fixtureId] }];
  const criteria = parseSlipCriteria({
    markets: "match-result,team-goals", "picks.team-goals": "home-under-2.5",
    totalMin: "1.01", totalMax: "5.00", teamsMin: "2", teamsMax: "2",
  }, today);
  const reviewed = [pricedEditorialSelection(1, { odds: "2.00", probability: 0.81 }),
    pricedEditorialSelection(2, { odds: "2.00", probability: 0.82 }),
    pricedEditorialSelection(3, { odds: "2.00", probability: 0.99, bookmakerId: 9 })];
  const editorial = buildSlips(criteria, records, now, undefined, {
    allowPublishedFallback: true, editorial: { selections: reviewed, exclusiveMaximum: true },
  });
  assert.equal(editorial.qualifyingMatches, reviewed.length);
  assert.equal(editorial.slips.length, 1);
  assert.deepEqual(editorial.slips[0].selections.map(({ fixtureId }) => fixtureId).sort(),
    reviewed.slice(0, 2).map(({ fixtureId }) => fixtureId));
  assert.ok(editorial.slips[0].selections.every((leg) => leg.offer?.bookmakerId === 8));

  const custom = buildSlips({ ...criteria, teamsMin: 1, teamsMax: 1 }, records, now, undefined, { allowPublishedFallback: true });
  assert.equal(custom.slips.length, 1);
  const [pick] = custom.slips[0].selections;
  assert.equal(pick.selection, "home-under-2.5");
  assert.equal(pick.odds, "1.2451");
  assert.equal(pick.offer, undefined);
});

test("Builder uses only a fresh, sealed exact offer for Result and Total Goals while retaining both combination forecasts", async () => {
  const { record, reference, extension } = additionalGoalFixture();
  const family = "result-total-2.5", selection = "home-over";
  const forecast = projectSlipAdditionalGoalForecast(extension, record.fixtureId, record.kickoffAt, reference, now,
    [resultTotal25MarketKey, doubleChanceTotal25MarketKey]);
  assert.equal(forecast.markets.length, 2);
  assert.equal(verifiedLocalFeaturedBinding(doubleChanceTotal25MarketKey, "home-draw-over"), null);
  assert.deepEqual(verifiedLocalFeaturedBinding(resultTotal25MarketKey, selection), {
    betId: 25, betName: "Result/Total Goals", label: "Home/Over 2.5", terms: "binary",
  });

  const valid = { betId: 25, betName: "Result/Total Goals", observedAt: now - 1000, checkedAt: now - 900,
    providerUpdatedAt: now - 1000, snapshotId: "a".repeat(64), receiptId: "b".repeat(64),
    values: [{ label: "Home/Over 2.5", odd: "2.15" }] };
  const current = { fixtureId: record.fixtureId, kickoffAt: record.kickoffAt, checkedAt: now - 900, primaryBookmakerId: 8 };
  const prices = offers => slipPricesFromBookmakers(record, { ...current,
    bookmakers: [{ bookmakerId: 8, bookmakerName: "Bookmaker 8", offers }],
  }, [], undefined, forecast, now);
  const wrongLine = { ...valid, values: [{ label: "Home/Over 3.5", odd: "9.00" }] };
  const wrongBet = { ...valid, betName: "Double Chance/Total" };
  const stale = { ...valid, observedAt: now - 43_200_001, providerUpdatedAt: null };
  for (const bad of [wrongLine, wrongBet, stale, { ...valid, receiptId: undefined }]) assert.deepEqual(prices([bad]), []);
  assert.deepEqual(prices([valid, valid]), []);
  const criteria = parseSlipCriteria({ markets: family, "picks.result-total-2.5": selection, probMin: "0", totalMin: "1.01", teamsMax: "1" }, today);
  const records = selectionPrices => [{ ...record, selectionPrices, additionalGoalForecast: forecast }];
  const options = { allowPublishedFallback: true };
  assert.equal(buildSlips(criteria, records([]), now, undefined, options).slips.length, 0);
  const service = createSlipBuildService({ consume: async () => {}, providerOdds: true, clock: { now: () => now },
    readCohort: async (input, context) => {
      assert.deepEqual(context.additionalGoals, { keys: [resultTotal25MarketKey], only: true });
      const range = resolveFeedDates(parseFeedQuery(input, { today, asOf: now, providerOdds: true }), today);
      return { records: [record], selectionPrices: { [record.fixtureId]: prices([valid]) },
        additionalGoalForecasts: { [record.fixtureId]: { ...forecast, markets: [forecast.markets[0]] } },
        asOf: now, today, range: { from: range.startDate, to: range.endDate, ...range.window }, partialCoverage: false, searchLimited: false };
    },
  });
  const generated = await service.query(criteria);
  assert.equal(generated.state, "generated");
  const [slip] = generated.data.slips;
  const [pick] = slipSnapshotSchema.parse(slip).selections;
  assert.equal(pick.selection, selection);
  assert.equal(pick.odds, "2.15");
  assert.equal(pick.probability, forecast.markets[0].probabilities[selection]);
  assert.equal(slipRevisionMatches(slipMatchWatch(pick), { ...reference, id: reference.revisionId, fixtureId: record.fixtureId }, extension, now), true);

  const final = { fixtureId: pick.fixtureId, family, selection, forecast: reference, completed: true,
    status: "finished-extra-time", regulationVerified: true, regulationHome: 2, regulationAway: 1 };
  assert.equal(slipResultView("saved", "", slip, [final]).outcome, "won");
  assert.equal(slipResultView("saved", "", slip, [{ ...final, regulationHome: 1, regulationAway: 0 }]).outcome, "lost");
  assert.equal(slipResultView("saved", "", slip, [{ ...final, regulationVerified: false }]).outcome, "pending");
});
