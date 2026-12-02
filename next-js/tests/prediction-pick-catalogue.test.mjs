import assert from "node:assert/strict";
import test from "node:test";
import { feedMarketPickId, feedMarketPickIdentity, predictionCatalogueFeedPicks } from "../src/domain/feed-market-picks.ts";
import { registeredForecastGoalMarkets } from "../src/domain/goal-market-definitions.ts";
import { predictionCatalogueModelGaps, predictionPickCatalogue, predictionPickDefinition, regulationBinaryGoalLines } from "../src/domain/prediction-pick-catalogue.ts";
import { additionalSlipGoalMarket, slipMarketSelections } from "../src/domain/slip-markets.ts";

test("the canonical catalogue preserves every reviewed goal selection and URL identity", () => {
  const expected = registeredForecastGoalMarkets(true).flatMap(({ definition }) =>
    definition.selections.map(({ key }) => `${definition.key}~${key}`));
  assert.deepEqual(predictionPickCatalogue.map(({ marketKey, pickKey }) => `${marketKey}~${pickKey}`), expected);
  assert.equal(new Set(predictionCatalogueFeedPicks).size, expected.length);
  for (const pick of predictionPickCatalogue) {
    const identity = feedMarketPickIdentity(feedMarketPickId(pick.marketKey, pick.pickKey));
    assert.equal(identity.marketKey, pick.marketKey);
    assert.equal(identity.selection, pick.pickKey);
    assert.equal(predictionPickDefinition(pick.marketKey, pick.pickKey), pick);
  }
  assert.equal(predictionPickDefinition("goal:full-time:totals:total:6.5:binary", "yes"), null);
  assert.ok(predictionCatalogueModelGaps.some(({ family, reason }) => family === "player-totals" && reason === "no-qualified-player-model"));
});

test("match and team totals share all regulation half-goal lines without collapsing sides", () => {
  assert.deepEqual(regulationBinaryGoalLines, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5]);
  for (const line of regulationBinaryGoalLines) {
    for (const scope of ["total", "home", "away"]) {
      const marketKey = `goal:full-time:totals:${scope}:${line}:binary`;
      for (const direction of ["over", "under"]) {
        const pick = predictionPickDefinition(marketKey, direction);
        assert.equal(pick.line, line);
        assert.equal(pick.side, scope === "total" ? null : scope);
        assert.equal(pick.period, "full-time");
        const family = scope === "total" ? "total-goals" : "team-goals";
        const selection = `${scope === "total" ? "" : `${scope}-`}${direction}-${line}`;
        assert.ok(slipMarketSelections[family].includes(selection), selection);
        if (scope !== "total" || line !== 1.5 && line !== 2.5) assert.equal(additionalSlipGoalMarket(marketKey)[direction], selection);
      }
    }
  }
});
