import "server-only";

import { marketRules } from "../../domain/markets.ts";
import type { LocalPoissonRates } from "../../domain/score-distribution-markets.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { localGoalDefaults, supportedGoalRate, weightLocalGoalHistory, type GoalTrainingRow } from "./local-goals-fit.ts";
import type { IntelligenceFixture } from "./intelligence-contract.ts";

export const SPARSE_LOCAL_GOAL_PRIOR_VERSION = "sparse-regulation-poisson-v1";
const comparableMinimumMatches = 90;
const comparableMinimumPerLeague = 20;
const teamPriorMatches = 12;
const preMatchLockMs = 5 * 60_000;

export type SparseLocalGoalPriorProof = Readonly<{
  method: "competition" | "comparable-competitions";
  qualificationRef: string;
  effectiveMatches: number;
  competitions: number;
}>;

export function sparseLocalGoalQualificationRef(base: string, providerIds?: readonly number[]): string {
  const version = base + "#" + SPARSE_LOCAL_GOAL_PRIOR_VERSION;
  return providerIds ? version + "-" + evidenceFingerprint([...providerIds].sort((a, b) => a - b)).slice(0, 16) : version;
}

export function verifiesSparseLocalGoalPrior(proof: SparseLocalGoalPriorProof, sampleMatches: number) {
  return proof.effectiveMatches <= sampleMatches && (proof.method === "competition"
    ? proof.competitions === 1 && proof.effectiveMatches >= localGoalDefaults.minimumMatches
    : proof.competitions >= 2 && proof.effectiveMatches >= comparableMinimumMatches);
}

export function estimateSparseLocalGoalPrior(input: Readonly<{
  fixture: IntelligenceFixture; history: readonly GoalTrainingRow[]; primaryCompetitionId: string;
  comparableCompetitionIds?: readonly string[]; qualificationRef: string;
}>): Readonly<{ rates: LocalPoissonRates; historyHash: string; proof: SparseLocalGoalPriorProof;
  sample: { matches: number; homeEffectiveMatches: number; awayEffectiveMatches: number } }> | null {
  const { fixture, primaryCompetitionId, comparableCompetitionIds, qualificationRef } = input;
  if (fixture.competitionId !== primaryCompetitionId || fixture.forecastAt >= fixture.kickoffAt - preMatchLockMs ||
    fixture.homeTeamId === fixture.awayTeamId) return null;
  const allowed = new Set(comparableCompetitionIds ?? [primaryCompetitionId]);
  const history = input.history.filter((row) => allowed.has(row.competitionId) && row.fixtureId !== fixture.fixtureId &&
    row.period === marketRules.period && row.availableAt >= row.kickoffAt && row.availableAt <= fixture.forecastAt &&
    row.kickoffAt < fixture.forecastAt && row.kickoffAt >= fixture.forecastAt - localGoalDefaults.lookbackMs &&
    row.homeTeamId !== row.awayTeamId && /^[a-f0-9]{64}$/u.test(row.observationHash) && row.evidenceRef.length > 0 &&
    [row.homeGoals, row.awayGoals].every((goals) => Number.isInteger(goals) && goals >= 0 && goals <= 100));
  if (new Set(history.map(({ fixtureId }) => fixtureId)).size !== history.length) return null;
  const sample = weightLocalGoalHistory(history, fixture.forecastAt);
  const counts = new Map<string, number>();
  for (const { row, weight } of sample.weighted) counts.set(row.competitionId, (counts.get(row.competitionId) ?? 0) + weight);
  const method = comparableCompetitionIds ? "comparable-competitions" as const : "competition" as const;
  const proof = { method, qualificationRef, effectiveMatches: sample.effectiveMatches,
    competitions: method === "competition" ? counts.size : [...counts.values()].filter((count) => count >= comparableMinimumPerLeague).length };
  if (!verifiesSparseLocalGoalPrior(proof, history.length)) return null;
  // The cohort supplies home and away scoring levels. In the comparable tier,
  // only direct competition results can change the target team's strength.
  const homeBaseline = sample.weighted.reduce((sum, { row, weight }) => sum + row.homeGoals * weight, 0) / sample.effectiveMatches;
  const awayBaseline = sample.weighted.reduce((sum, { row, weight }) => sum + row.awayGoals * weight, 0) / sample.effectiveMatches;
  if (![homeBaseline, awayBaseline].every(supportedGoalRate)) return null;
  const strength = (teamId: string) => {
    let attack = 0, defense = 0, matches = 0;
    for (const { row, weight } of sample.weighted) {
      if (row.competitionId !== primaryCompetitionId) continue;
      if (row.homeTeamId === teamId) {
        attack += row.homeGoals / homeBaseline * weight;
        defense += row.awayGoals / awayBaseline * weight;
      } else if (row.awayTeamId === teamId) {
        attack += row.awayGoals / awayBaseline * weight;
        defense += row.homeGoals / homeBaseline * weight;
      } else continue;
      matches += weight;
    }
    return { attack: (teamPriorMatches + attack) / (teamPriorMatches + matches),
      defense: (teamPriorMatches + defense) / (teamPriorMatches + matches), matches };
  };
  const home = strength(fixture.homeTeamId), away = strength(fixture.awayTeamId);
  const rates = { home: homeBaseline * home.attack * away.defense, away: awayBaseline * away.attack * home.defense };
  if (![rates.home, rates.away].every(supportedGoalRate)) return null;
  return { rates, historyHash: evidenceFingerprint(sample.ordered), proof, sample: { matches: history.length,
    homeEffectiveMatches: home.matches, awayEffectiveMatches: away.matches } };
}
