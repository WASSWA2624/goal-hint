import assert from "node:assert/strict";
import test from "node:test";
import { matchesBaselineCutoff, matchesBaselineForecast, matchesBaselinePick } from "../src/server/matches/matches-baseline.ts";
import { defaultMarkets } from "../src/domain/feed-query.ts";

const cutoff = Date.parse("2026-12-10T00:00:00Z");
const kickoffAt = Date.parse("2026-12-10T15:00:00Z");
const target = { fixtureId: "target", competitionId: "league", kickoffAt, homeTeamId: "home", awayTeamId: "away" };
const result = { fixtureId: "prior", kickoffAt: cutoff - 86_400_000, availableAt: cutoff - 3_600_000,
  homeTeamId: "home", awayTeamId: "away", homeGoals: 4, awayGoals: 0 };

test("the baseline uses prior verified competition results and ignores the target score and late observations", () => {
  const prior = matchesBaselineForecast(target, cutoff, []);
  assert.equal(prior.basis, "historical-prior");
  const trained = matchesBaselineForecast(target, cutoff, [result]);
  assert.equal(trained.basis, "competition-history");
  assert.ok(trained.probabilities["match-result"]["home-win"] > prior.probabilities["match-result"]["home-win"]);
  assert.deepEqual(matchesBaselineForecast(target, cutoff, [result,
    { ...result, fixtureId: "late", availableAt: kickoffAt + 1, awayGoals: 12 },
    { ...result, fixtureId: "target", awayGoals: 12 },
    { ...result, fixtureId: "post-cutoff", kickoffAt: cutoff, availableAt: cutoff, awayGoals: 12 }]), trained);
  const pick = matchesBaselinePick(trained, "en", defaultMarkets);
  assert.equal(pick.pick.source, "local-engine");
  assert.equal(pick.pick.odds, null);
  assert.ok(pick.pick.probability > 0 && pick.pick.probability < 1);
  assert.equal(pick.pick.settlementStatus, undefined);
});

test("historical replay retains the pre-match cutoff and honors an observed early start", () => {
  assert.equal(matchesBaselineCutoff(kickoffAt, cutoff + 3_600_000), cutoff);
  assert.equal(matchesBaselineCutoff(kickoffAt, kickoffAt + 7 * 86_400_000), cutoff);
  assert.equal(matchesBaselineCutoff(kickoffAt, kickoffAt + 7 * 86_400_000, cutoff + 60_000), cutoff - 86_400_000);
});
