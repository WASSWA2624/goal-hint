import assert from "node:assert/strict";
import test from "node:test";
import { binaryFeaturedSettlement, verifiedLocalFeaturedBinding } from "../src/domain/local-featured-decision.ts";
import { decideOfficialBestPick, defaultOfficialBestPickPolicy, officialBestPickDecisionSchema,
  officialBestPickQuoteIsCurrent, v9OfficialBestPickPolicy } from "../src/domain/official-best-pick.ts";

const at = Date.parse("2026-12-02T15:00:00Z"), kickoffAt = at + 3_600_000;
const fixtureId = "fixture-a";
const goals = "goal:full-time:totals:total:1.5:binary";
const btts = "goal:full-time:btts";
const homeTotals = "goal:full-time:totals:home:2.5:binary";
const outcome = (marketKey, selection, probability, confidence = 75) => ({ marketKey, selection,
  confidence, modelVersion: "poisson-test", calibrationVersion: null, settlementProbabilities: binaryFeaturedSettlement(probability) });
const quote = (marketKey, selection, odd, extras = {}) => {
  const { betId, betName, label } = verifiedLocalFeaturedBinding(marketKey, selection);
  return { betId, betName, values: [{ label, odd }], observedAt: at - 5_000, checkedAt: at - 2_000,
    providerUpdatedAt: at - 6_000, snapshotId: "a".repeat(64), receiptId: "b".repeat(64), ...extras };
};
const book = (bookmakerId, offers) => ({ bookmakerId, bookmakerName: `Book ${bookmakerId}`, offers });
const quotes = (...bookmakers) => ({ fixtureId, kickoffAt, checkedAt: at - 2_000, provenance: "pre-match", bookmakers });
const decide = (outcomes, offers, policy, additional = {}, version) => decideOfficialBestPick({ fixtureId, kickoffAt, decisionAt: at,
  outcomes, quotes: offers, quotesPermitted: true, ...additional }, policy, version);

test("best pick considers only exact current prices and keeps materially higher probability ahead of higher odds", () => {
  const over = outcome(goals, "over", 0.78), yes = outcome(btts, "yes", 0.62), unpriced = outcome(homeTotals, "under", 0.9);
  const offers = quotes(book(4, [quote(goals, "over", "1.31"), quote(btts, "yes", "4.10")]),
    book(7, [quote(goals, "over", "1.31")]), book(2, [quote(goals, "over", "1.31")]));
  const result = decide([yes, unpriced, over], offers);
  assert.equal(result.status, "priced");
  assert.equal(result.marketKey, goals);
  assert.equal(result.probability, 0.78);
  assert.equal(result.quote.bookmakerId, 2);
  assert.equal(result.eligibleOutcomes, 2);
  assert.equal(result.supportingBookmakers, 3);
  const favorableOver = decide([over, yes], quotes(book(1, [quote(goals, "over", "1.44"), quote(btts, "yes", "1.40")])));
  assert.equal(favorableOver.marketKey, goals);
  assert.deepEqual(officialBestPickDecisionSchema.parse(JSON.parse(JSON.stringify(result))), result);
});

test("v10 selects the exact maximum across price tiers and preserves v9 replay", () => {
  const rows = [outcome(goals, "over", 0.98, 55), outcome(btts, "yes", 0.9799999999999999, 94)];
  const offers = quotes(book(1, [quote(goals, "over", "1.01"), quote(btts, "yes", "1.10")]));
  const chosen = decide(rows, offers, v9OfficialBestPickPolicy, {}, "local-featured-pre-match-v10");
  assert.deepEqual([chosen.version, chosen.marketKey, chosen.eligibleOutcomes, chosen.policy.probabilityTieTolerance],
    ["local-featured-pre-match-v10", goals, 2, 0]);
  assert.equal(decide([rows[0], outcome(btts, "yes", 0.98, 94)], offers).marketKey, btts);
  assert.equal(officialBestPickDecisionSchema.safeParse({ ...chosen, highestEligibleProbability: 0.99 }).success, false);
  assert.equal(officialBestPickDecisionSchema.safeParse({ ...chosen, version: "local-featured-pre-match-v9" }).success, false);
  assert.equal(decide(rows, offers, v9OfficialBestPickPolicy, {}, "local-featured-pre-match-v9").marketKey, btts);
});

test("v11 ranks only qualified priced outcomes by conservative probability", () => {
  const rows = [outcome(goals, "over", .97), outcome(btts, "yes", .93)];
  const offers = quotes(book(1, [quote(goals, "over", "1.10"), quote(btts, "yes", "1.20")]));
  const safety = new Map([[goals + "/over", .81], [btts + "/yes", .90]]);
  const result = decide(rows, offers, undefined, { safety });
  assert.equal(result.version, "local-featured-pre-match-v11");
  assert.equal(result.marketKey, btts);
  assert.equal(result.probability, .93);
  safety.clear();
  assert.equal(decide(rows, offers, undefined, { safety }).status, "abstained");
});

test("the v9 close-probability band is anchored to the maximum before confidence and price decide", () => {
  const offers = quotes(book(1, [quote(goals, "over", "1.30"), quote(btts, "yes", "1.14"), quote(homeTotals, "under", "3.00")]));
  const rows = [outcome(homeTotals, "under", 0.78, 99), outcome(btts, "yes", 0.79, 87), outcome(goals, "over", 0.8, 70)];
  const close = decide(rows, offers, v9OfficialBestPickPolicy, {}, "local-featured-pre-match-v9");
  assert.equal(close.marketKey, btts);
  assert.equal(close.highestEligibleProbability, 0.8);
  assert.equal(close.confidence, 87);
  assert.match(close.expectedNetReturn, /^-/u);
  assert.equal(decide(rows.map((pick) => ({ ...pick, confidence: 90 })), offers).marketKey, goals);
  assert.equal(decide(rows, offers, { ...defaultOfficialBestPickPolicy, minimumConfidence: 90 }).marketKey, homeTotals);
  assert.equal(decide(rows, offers, { ...defaultOfficialBestPickPolicy, probabilityTieTolerance: 0 }).marketKey, goals);
});

test("faulty odds produce an explicit abstention without changing the model inputs", () => {
  const rows = [outcome(goals, "over", 0.8)];
  assert.equal(decide(rows, undefined).code, "NO_ELIGIBLE_BEST_PICK");
  assert.equal(decide(rows, quotes(book(1, [quote(goals, "over", "0.01")]))).reason, "no-comparable-quote");
  assert.equal(decide(rows, quotes(book(1, [quote(goals, "over", "1.30", { receiptId: undefined })]))).reason, "no-comparable-quote");
  assert.equal(decide(rows, quotes(book(1, [quote(goals, "under", "1.30")]))).reason, "no-comparable-quote");
  assert.equal(decide(rows, { ...quotes(book(1, [quote(goals, "over", "1.30")])), provenance: "in-play" }).reason, "no-verified-odds");
  assert.equal(decide(rows, {}, undefined, { quotesPermitted: false }).reason, "odds-not-permitted");
  assert.equal(decide(rows, quotes(book(1, [quote(goals, "over", "1.30", { observedAt: at - 61_000 })])),
    { ...defaultOfficialBestPickPolicy, quoteFreshnessMs: 60_000 }).reason, "no-comparable-quote");
  const selected = decide(rows, quotes(book(1, [quote(goals, "over", "1.30")])));
  assert.equal(officialBestPickQuoteIsCurrent(selected.quote, kickoffAt, { ...selected.policy, quoteFreshnessMs: 60_000 }), false);
  assert.equal(rows[0].settlementProbabilities.win, 0.8);
});

test("v9 requires at least 50% outright-win probability before preferring odds of 1.10 or higher", () => {
  const rows = [outcome(goals, "over", 0.98), outcome(btts, "yes", 0.5), outcome(homeTotals, "under", 0.49999999)];
  const offers = quotes(book(1, [quote(goals, "over", "1.0999"), quote(btts, "yes", "1.10"), quote(homeTotals, "under", "2.50")]));
  const decision = decide(rows, offers, v9OfficialBestPickPolicy, {}, "local-featured-pre-match-v9");
  assert.deepEqual([decision.version, decision.marketKey, decision.probability, decision.quote.decimal, decision.eligibleOutcomes],
    ["local-featured-pre-match-v9", btts, 0.5, "1.1", 1]);
  assert.deepEqual(officialBestPickDecisionSchema.parse(JSON.parse(JSON.stringify(decision))), decision);
  assert.equal(officialBestPickDecisionSchema.safeParse({ ...decision, probability: 0.49999999 }).success, false);
  assert.equal(officialBestPickDecisionSchema.safeParse({ ...decision, version: "local-featured-pre-match-v8" }).success, false);
  assert.equal(decide([rows[2]], offers).reason, "below-win-probability-floor");

  const fallback = decide([rows[0], rows[2]], quotes(book(1, [quote(goals, "over", "1.01"), quote(homeTotals, "under", "2.50")])));
  assert.deepEqual([fallback.marketKey, fallback.probability, fallback.quote.decimal], [goals, 0.98, "1.01"]);
  assert.equal(decide([rows[0]], quotes(book(1, [quote(goals, "over", "1.00")]))).reason, "no-comparable-quote");
});

test("historical v7 and v8 replay their sealed price floors, with v8 preferring prices strictly above 1.10", () => {
  const { minimumWinProbability: _minimumWinProbability, ...common } = defaultOfficialBestPickPolicy;
  void _minimumWinProbability;
  const v8Policy = { ...common, minimumOdds: "1.01" };
  const v7Policy = { ...common, minimumOdds: "1.1" };
  const rows = [outcome(goals, "over", 0.98), outcome(btts, "yes", 0.75)];
  const offers = quotes(book(1, [quote(goals, "over", "1.10"), quote(btts, "yes", "1.1001")]));
  const preferred = decide(rows, offers, v8Policy, {}, "local-featured-pre-match-v8");
  assert.deepEqual([preferred.version, preferred.marketKey, preferred.quote.decimal, preferred.highestEligibleProbability, preferred.eligibleOutcomes],
    ["local-featured-pre-match-v8", btts, "1.1001", 0.75, 1]);
  assert.deepEqual(officialBestPickDecisionSchema.parse(JSON.parse(JSON.stringify(preferred))), preferred);

  const fallback = decide(rows, quotes(book(1, [quote(goals, "over", "1.01"), quote(btts, "yes", "1.08")])), v8Policy, {}, "local-featured-pre-match-v8");
  assert.deepEqual([fallback.marketKey, fallback.quote.decimal, fallback.highestEligibleProbability, fallback.eligibleOutcomes], [goals, "1.01", 0.98, 2]);
  assert.equal(decide(rows, offers, undefined, { acceptQuote: (pick) => pick.marketKey === goals }).quote.decimal, "1.1");
  assert.equal(decide([outcome(goals, "over", 0.98, 49)], offers).reason, "below-evidence-floor");
  assert.equal(decide([rows[0]], quotes(book(1, [quote(goals, "over", "1.01", { receiptId: undefined })]))).reason, "no-comparable-quote");

  const historical = decide(rows, offers, v7Policy, {}, "local-featured-pre-match-v7");
  assert.deepEqual([historical.version, historical.marketKey, historical.quote.decimal, historical.eligibleOutcomes],
    ["local-featured-pre-match-v7", goals, "1.1", 2]);
  assert.deepEqual(officialBestPickDecisionSchema.parse(JSON.parse(JSON.stringify(historical))), historical);
  assert.equal(decide([rows[0]], quotes(book(1, [quote(goals, "over", "1.05")])), v7Policy, {}, "local-featured-pre-match-v7").reason, "below-minimum-odds");
  const underHalf = decide([outcome(goals, "over", 0.49)], offers, v8Policy, {}, "local-featured-pre-match-v8");
  assert.equal(underHalf.probability, 0.49);
});
