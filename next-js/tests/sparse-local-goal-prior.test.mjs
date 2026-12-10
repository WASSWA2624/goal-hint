import assert from 'node:assert/strict';
import test from 'node:test';
import { marketRules } from '../src/domain/markets.ts';
import { estimateSparseLocalGoalPrior, sparseLocalGoalQualificationRef, verifiesSparseLocalGoalPrior } from '../src/server/intelligence/sparse-local-goal-prior.ts';

const day = 86_400_000, forecastAt = Date.UTC(2026, 11, 10);
const fixture = { fixtureId: 'next', competitionId: 'primary', homeTeamId: 'unknown-home', awayTeamId: 'unknown-away',
  forecastAt, kickoffAt: forecastAt + day };
const verifiedRows = (competitionId, size, scores = [2, 1]) => Array.from({ length: size }, (_, index) => ({
  fixtureId: competitionId + index, competitionId, homeTeamId: 'known-home', awayTeamId: 'known-away',
  kickoffAt: forecastAt - (index + 1) * day, availableAt: forecastAt - (index + 1) * day + 1000,
  homeGoals: scores[0], awayGoals: scores[1], period: marketRules.period, observationHash: 'a'.repeat(64), evidenceRef: 'verified-result',
}));
const fit = (history, comparableCompetitionIds) => estimateSparseLocalGoalPrior({ fixture, history, primaryCompetitionId: fixture.competitionId,
  comparableCompetitionIds, qualificationRef: sparseLocalGoalQualificationRef('fixture-review') });

test('a sparse competition prior can estimate two unseen teams from pre-cutoff regulation evidence', () => {
  const rows = verifiedRows('primary', 55);
  const prior = fit([...rows, { ...rows[0], fixtureId: 'future', availableAt: forecastAt + 1, homeGoals: 99 }]);
  assert.deepEqual(prior, fit(rows));
  assert.equal(prior.proof.method, 'competition');
  assert.ok(Math.abs(prior.rates.home - 2) < 1e-12);
  assert.ok(Math.abs(prior.rates.away - 1) < 1e-12);
  assert.deepEqual(prior.sample, { matches: 55, homeEffectiveMatches: 0, awayEffectiveMatches: 0 });
  assert.equal(verifiesSparseLocalGoalPrior(prior.proof, prior.sample.matches), true);
  assert.equal(fit([...rows, rows[0]]), null);
  assert.equal(fit(rows.slice(0, 20)), null);
});

test('comparable competitions must meet both total and per-competition floors', () => {
  const sparse = verifiedRows('primary', 10);
  const peers = [...verifiedRows('peer-a', 70), ...verifiedRows('peer-b', 70)];
  assert.equal(fit([...sparse, ...peers]), null);
  assert.equal(fit([...sparse, ...verifiedRows('peer-a', 130)], ['primary', 'peer-a']), null);
  const fitted = fit([...sparse, ...peers], ['primary', 'peer-a', 'peer-b']);
  assert.equal(fitted.proof.method, 'comparable-competitions');
  assert.equal(fitted.proof.competitions, 2);
  assert.ok(Math.abs(fitted.rates.home - 2) < 1e-12);
  assert.equal(sparseLocalGoalQualificationRef('proof', [1, 2, 3]), sparseLocalGoalQualificationRef('proof', [3, 2, 1]));
  assert.notEqual(sparseLocalGoalQualificationRef('proof', [1, 2, 3]), sparseLocalGoalQualificationRef('proof', [1, 2, 4]));
});

test('the model withholds when the observed regulation score law cannot support valid rates', () => {
  assert.equal(fit(verifiedRows('primary', 60, [0, 0])), null);
  assert.equal(fit(verifiedRows('primary', 60, [8, 1])), null);
});
