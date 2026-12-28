import assert from "node:assert/strict";
import test from "node:test";
import { featuredPredictionSchema } from "../src/domain/extended-markets.ts";
import { binaryFeaturedSettlement, verifiedLocalFeaturedBinding } from "../src/domain/local-featured-decision.ts";
import { rankPricedForecastFallback } from "../src/domain/priced-forecast-fallback.ts";
import { readPricedForecastFallbacks } from "../src/server/matches/priced-forecast-fallback.ts";

const decisionAt = Date.parse("2026-12-02T15:00:00Z"), kickoffAt = decisionAt + 3_600_000;
const fixtureId = "fixture-a";
const goals = "goal:full-time:totals:total:1.5:binary";
const btts = "goal:full-time:btts";
const result = "goal:full-time:result";
const outcome = (marketKey, selection, probability, source = "local-engine", confidence) => ({
  marketKey, selection, source, confidence, settlementProbabilities: binaryFeaturedSettlement(probability),
});
const offer = (marketKey, selection, odd, extras = {}) => {
  const { betId, betName, label } = verifiedLocalFeaturedBinding(marketKey, selection);
  return { betId, betName, values: [{ label, odd }], checkedAt: decisionAt - 100, observedAt: decisionAt - 200,
    providerUpdatedAt: decisionAt - 300, snapshotId: "a".repeat(64), receiptId: "b".repeat(64), ...extras };
};
const book = (bookmakerId, offers) => ({ bookmakerId, bookmakerName: `Book ${bookmakerId}`, offers });
const quotes = (...bookmakers) => ({ fixtureId, kickoffAt, checkedAt: decisionAt - 100, provenance: "pre-match", bookmakers });
const rank = (outcomes, offers, extra = {}) => rankPricedForecastFallback({ fixtureId, kickoffAt, decisionAt,
  outcomes, quotes: offers, quotesPermitted: true, ...extra });

test("the most probable priced pick wins even at 1.01", () => {
  const local = outcome(goals, "over", 0.9), alternative = outcome(result, "away", 0.45);
  const preferred = rank([local, alternative], quotes(book(1, [offer(goals, "over", "1.10"), offer(result, "away", "1.1001")])));
  assert.equal(preferred.pick, local);
  assert.equal(preferred.quote.decimal, "1.1");
  const second = rank([local, alternative], quotes(book(1, [offer(goals, "over", "1.01"), offer(result, "away", "1.10")])));
  assert.equal(second.pick, local);
  assert.equal(second.quote.decimal, "1.01");
  assert.equal(rank([local], quotes(book(1, [offer(goals, "over", "1.0099")]))), null);
  const zero = outcome(goals, "over", 0);
  assert.equal(rank([zero], quotes(book(1, [offer(goals, "over", "1.09")]))).pick, zero);
});

test("only an exact probability tie compares evidence confidence", () => {
  const highest = outcome(goals, "over", 0.8, "local-engine", 60), supported = outcome(btts, "yes", 0.79, "local-engine", 88);
  const allQuotes = quotes(book(3, [offer(goals, "over", "2.10"), offer(btts, "yes", "1.55"), offer(result, "away", "3.20")]),
    book(1, [offer(result, "away", "3.20")]));
  assert.equal(rank([highest, supported, outcome(result, "away", 0.78)], allQuotes).pick, highest);
  assert.equal(rank([highest, { ...supported, settlementProbabilities: binaryFeaturedSettlement(0.8) }], allQuotes).pick.marketKey, btts);
  const unscoredLocal = outcome(result, "away", 0.801);
  const chosen = rank([highest, supported, unscoredLocal], allQuotes);
  assert.equal(chosen.pick, unscoredLocal);
  assert.equal(chosen.pick.confidence, undefined);
  assert.equal(chosen.quote.bookmakerId, 1);
});

test("priced fallback excludes API-Football and AI forecasts at current and historical quote clocks", () => {
  const chance = "goal:full-time:double-chance";
  const local = outcome(goals, "over", 0.7), provider = outcome(chance, "draw-away", 0.90, "api-football"), ai = outcome(btts, "yes", 0.95, "ai");
  const allQuotes = quotes(book(1, [offer(goals, "over", "1.05"), offer(chance, "draw-away", "14.00"), offer(btts, "yes", "3.00")]));
  for (const provenance of ["pre-match", "historical-pre-match"]) {
    const observed = { ...allQuotes, provenance };
    assert.equal(rank([provider, ai], observed), null);
    assert.equal(rank([local, provider, ai], observed).pick, local);
  }
});

test("fallback rejects unavailable rights, incompatible markets and unverified or post-cutoff offers", () => {
  const local = outcome(goals, "over", 0.85);
  const valid = offer(goals, "over", "1.09");
  assert.equal(rank([local], quotes(book(1, [valid])), { quotesPermitted: false }), null);
  assert.equal(rank([local], { ...quotes(book(1, [valid])), kickoffAt: kickoffAt + 1 }), null);
  const historical = { ...quotes(book(1, [valid])), provenance: "historical-pre-match" };
  assert.equal(rank([local], historical).pick, local);
  assert.equal(rank([local], { ...historical, provenance: "closing" }), null);
  assert.equal(rank([local], quotes(book(1, [valid]), book(1, [valid]))), null);
  assert.equal(rank([local], quotes(book(1, [{ ...valid, receiptId: undefined }]))), null);
  assert.equal(rank([local], quotes(book(1, [{ ...valid, checkedAt: decisionAt + 1 }]))), null);
  assert.equal(rank([local], quotes(book(1, [{ ...valid, providerUpdatedAt: decisionAt - 7 * 86_400_000 - 1 }]))), null);
  assert.equal(rank([{ ...local, unrepresentedProbability: 0.001 }], quotes(book(1, [valid]))), null);
  assert.equal(rank([local], quotes(book(1, [offer(goals, "under", "1.09")]))), null);
});

test("the public fallback projection withholds internal price receipt identities", () => {
  const priced = rank([outcome(result, "away", 0.5, "local-engine", 74)], quotes(book(1, [offer(result, "away", "1.10")])));
  const { snapshotId, receiptId, ...featuredQuote } = priced.quote;
  const view = { key: "match-result", family: "match-result", label: "Match result", code: null, selection: "away-win",
    selectionLabel: "Away Win", source: "local-engine", probability: 0.5, confidence: 74, odds: "1.1", featuredQuote, pricedFallback: true };
  assert.equal(featuredPredictionSchema.parse(view).pricedFallback, true);
  assert.equal(featuredPredictionSchema.safeParse({ ...view, featuredQuote: { ...featuredQuote, snapshotId, receiptId } }).success, false);
  assert.equal(featuredPredictionSchema.safeParse({ ...view, odds: null }).success, false);
});

test("read scope checks rights and expected cached occurrence before loading any quote", async () => {
  let queries = 0;
  const tx = { $queryRaw: async () => {
    assert.equal(++queries, 1);
    return [{ fixtureId, revisionId: "new-revision", cycleId: "new-cycle" }];
  } };
  assert.equal((await readPricedForecastFallbacks(tx, [fixtureId], decisionAt, false)).size, 0);
  assert.equal(queries, 0);
  const current = new Map([[fixtureId, { cycleId: "old-cycle", revisionId: "old-revision" }]]);
  assert.equal((await readPricedForecastFallbacks(tx, [fixtureId], decisionAt, true, "en", current)).size, 0);
  assert.equal(queries, 1);
});
