import assert from "node:assert/strict";
import test from "node:test";
import { scorePricedMarkets } from "../scripts/lib/dixon-coles-prices.mjs";
import { binaryFeaturedSettlement, verifiedLocalFeaturedBinding } from "../src/domain/local-featured-decision.ts";
import { decideOfficialBestPick, v9OfficialBestPickPolicy } from "../src/domain/official-best-pick.ts";
import { fittedGoalMarketProbabilities } from "../src/server/intelligence/fitted-goals-model.ts";
import { predictionEvidenceConfidence } from "../src/server/predictions/fixture-pick-store.ts";

const home = 1.3, away = 1.32, rho = -0.1;
const scored = {
  status: "scored", expectedGoals: { home, away }, rho, probabilities: fittedGoalMarketProbabilities(home, away, rho),
  evidence: { homeEffectiveMatches: 20, awayEffectiveMatches: 24, usesSparsePrior: false, connectedTeamHistory: true },
};
const goals = "goal:full-time:totals:total:0.5:binary";
const homeGoals = "goal:full-time:totals:home:0.5:binary";
const awayGoals = "goal:full-time:totals:away:0.5:binary";
const highLine = "goal:full-time:totals:total:6.5:binary";
const btts = "goal:full-time:btts";
const result = { home: 2, away: 0 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} differs from ${expected}`);

test("a fitted low-score correction changes match totals but historical replay keeps independent extensions", () => {
  const delta = Math.exp(-home - away) * home * away * rho;
  const independent = { independentExtensions: true };
  for (const [key, baseline, adjustment] of [
    [goals, 1 - Math.exp(-home - away), delta],
    ["goal:full-time:totals:total:1.5:binary", 1 - Math.exp(-home - away) * (1 + home + away), -delta],
    [homeGoals, 1 - Math.exp(-home), 0],
  ]) {
    const offer = [[key, "over", "1.17", 1]];
    const current = scorePricedMarkets(scored, offer, result).highest;
    const historical = scorePricedMarkets(scored, offer, result, independent).highest;
    close(current.probability, baseline + adjustment);
    close(historical.probability, baseline);
    assert.equal(current.won, true);
    assert.equal(scorePricedMarkets(scored, offer, { home: 0, away: 0 }).highest.won, false);
  }
  const core = [[btts, "yes", "1.95", 2]];
  const decision = scorePricedMarkets(scored, core, result);
  assert.deepEqual(decision, scorePricedMarkets(scored, core, result, independent));
  assert.equal(decision.official.probability, scored.probabilities["both-teams-to-score"].yes);
  assert.equal(decision.official.won, false);
});

// Exercise the real decision function on synthetic, attributable quotes before
// comparing it with the offline choice from the same aggregated offers.
function referenceDecision(offers) {
  const decisionAt = 1_800_000_000_000, kickoffAt = decisionAt + 3_600_000, fixtureId = "pricing-test";
  const probabilities = {
    [goals]: 1 - Math.exp(-home - away) * (1 - home * away * rho),
    [homeGoals]: 1 - Math.exp(-home), [awayGoals]: 1 - Math.exp(-away),
    [btts]: scored.probabilities["both-teams-to-score"].yes,
  };
  const bookmakers = [];
  const outcomes = offers.map(([marketKey, selection, odd, books]) => {
    const { betId, betName, label } = verifiedLocalFeaturedBinding(marketKey, selection);
    for (let i = 0; i < books; i++) {
      bookmakers.push({ bookmakerId: bookmakers.length + 1, bookmakerName: "Test book", offers: [{ betId, betName,
        values: [{ label, odd }], observedAt: decisionAt - 2_000, checkedAt: decisionAt - 1_000, providerUpdatedAt: null,
        snapshotId: "a".repeat(64), receiptId: "b".repeat(64) }] });
    }
    return { marketKey, selection, modelVersion: "test", calibrationVersion: null,
      confidence: predictionEvidenceConfidence(scored.evidence), settlementProbabilities: binaryFeaturedSettlement(probabilities[marketKey]) };
  });
  return decideOfficialBestPick({ fixtureId, kickoffAt, decisionAt, outcomes, quotesPermitted: true,
    quotes: { fixtureId, kickoffAt, checkedAt: decisionAt, provenance: "historical-pre-match", bookmakers } },
    v9OfficialBestPickPolicy, "local-featured-pre-match-v9");
}

test("offline official selection reproduces v9's 1.10 tier, probability band, quote support and fallback", () => {
  const short = [goals, "over", "1.04", 4], homePrice = [homeGoals, "over", "1.31", 1];
  const awayPrice = [awayGoals, "over", "1.28", 3];
  for (const [offers, expected] of [
    [[short, [btts, "yes", "1.10", 1]], btts],
    [[short, [btts, "yes", "2.20", 5], homePrice, awayPrice], homeGoals],
    [[[homeGoals, "over", "1.28", 4], awayPrice], homeGoals],
    [[[homeGoals, "over", "1.28", 3], awayPrice], awayGoals],
    [[short, [homeGoals, "over", "1.09", 1]], goals],
  ]) {
    const reference = referenceDecision(offers);
    const { official } = scorePricedMarkets(scored, offers, result);
    assert.equal(reference.version, "local-featured-pre-match-v9");
    assert.equal(reference.marketKey, expected);
    assert.equal(official.market, `${reference.marketKey}~${reference.selection}`);
    assert.equal(official.odds, reference.quote.decimal);
    close(official.probability, reference.probability);
  }
});

test("probability and shortest-price controls are deterministic and independent of the final score", () => {
  const offers = [[homeGoals, "over", "1.31", 1], [awayGoals, "over", "1.28", 3],
    [goals, "over", "1.04", 2], [highLine, "under", "1.06", 1]];
  const selected = scorePricedMarkets(scored, offers, result);
  assert.equal(selected.highest.market, `${highLine}~under`);
  assert.equal(selected.shortest.market, `${goals}~over`);
  assert.equal(selected.official.market, `${homeGoals}~over`);
  assert.deepEqual(scorePricedMarkets(scored, [...offers].reverse(), result), selected);
  const other = scorePricedMarkets(scored, offers, { home: 0, away: 7 });
  assert.deepEqual(other.highest, { ...selected.highest, won: false });
  assert.deepEqual(other.official, { ...selected.official, won: false });
  assert.deepEqual(other.shortest, selected.shortest);
});

test("weak evidence, invalid fits and missing qualified prices abstain, malformed inputs fail closed", () => {
  const offer = [goals, "over", "1.10", 1];
  for (const override of [{ usesSparsePrior: true }, { connectedTeamHistory: false }, { homeEffectiveMatches: 1 }]) {
    const score = { ...scored, evidence: { ...scored.evidence, ...override } };
    assert.equal(scorePricedMarkets(score, [offer], result), null);
  }
  for (const score of [{ status: "withheld" }, { ...scored, rho: undefined }, { ...scored, rho: 1 },
    { ...scored, expectedGoals: { home: 0, away } }, { ...scored, probabilities: {} }])
    assert.equal(scorePricedMarkets(score, [offer], result), null);
  assert.equal(scorePricedMarkets(scored, [], result), null);
  assert.equal(scorePricedMarkets(scored, [[goals, "under", "12", 5], ["unknown", "over", "2", 2]], result), null);
  for (const offers of [null, [offer, offer], [[goals, "over", "1.11"]], [[goals, "over", "1", 1]], [[goals, "over", "1.10", 0]]])
    assert.throws(() => scorePricedMarkets(scored, offers, result), /offer/u);
  assert.throws(() => scorePricedMarkets(scored, [offer], { home: 0.5, away: 0 }), /regulation score/u);
  assert.throws(() => scorePricedMarkets(scored, [offer], result, { independentExtensions: "false" }), /projection option/u);
});
