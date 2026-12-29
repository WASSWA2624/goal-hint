import { riskHistory } from "./risk-history.ts";
import { riskClass, riskPicks, type RiskPolicy } from "./risk-policy.ts";
import { wilsonInterval } from "./selective-prediction.ts";
import type { SlipSelection } from "./slip-builder.ts";

const picks = new Map<string, typeof riskPicks[number]>(riskPicks.map(item => [item.outcome, item]));
export const bucket = (pick: string, probability: number) => pick + "/" + Math.min(19, Math.floor(probability * 20));
type Estimate = Pick<SlipSelection, "family" | "selection" | "probability" | "kickoffAt" | "confidence" | "forecast">
  & { competition: { id: string }; publishedAt?: number; sample?: number };
export type Assessment = ReturnType<typeof assessPick>;

export function assessPick(pick: Estimate, policy: RiskPolicy, at: number, history = riskHistory) {
  const item = picks.get(pick.selection), p = pick.probability;
  const confidence = pick.confidence ?? 0, published = pick.forecast?.publishedAt ?? pick.publishedAt;
  // Invert the rounded evidence score using its lower rounding boundary on legacy rows.
  const sample = pick.sample ?? Math.max(0, 6 * (confidence - 0.5) / (100.5 - confidence));
  const valid = Number.isFinite(p) && p >= 0 && p <= 1;
  const cell = history[bucket(pick.selection, p)];
  const calibrated = valid ? cell ? Math.min(p, cell[0] / cell[1]) : p : 0;
  const conservative = valid && cell ? Math.min(p, wilsonInterval(cell[0], cell[1], 1.96).lower) : 0;
  const vote = conservative * 10;
  const reason = !item || item.marketFamily !== pick.family || !valid || !pick.competition?.id ? "incomplete"
    : !Number.isFinite(at) || !Number.isFinite(pick.kickoffAt) || !published || published > at || at >= pick.kickoffAt ||
      at - published > policy.maximumAgeHours * 3600000 ? "stale"
    : policy.excludedCompetitions.includes(pick.competition.id) ? "competition"
    : policy.excludedMarkets.includes(item.market) || policy.excludedPicks.includes(item.outcome) ? "excluded"
    : !Number.isFinite(confidence) || confidence > 100 || confidence < policy.minimumConfidence ? "confidence"
    : !Number.isFinite(sample) || sample < policy.minimumSample ? "sample"
    : !cell ? "no-validation"
    : calibrated * 100 < policy.minimumProbability ? "probability"
    : vote < Math.max(policy.minimumVote, policy.marketVotes[item.market] ?? 0) ? "vote"
    : conservative < 1 - policy.maximumFailure / 100 ? "failure" : null;
  return { probability: valid ? p : null, calibrated, failure: 1 - calibrated, confidence, sample,
    dataQuality: cell && valid ? "supported" : "insufficient", historicalSample: cell?.[1] ?? 0,
    volatility: valid ? Math.sqrt(p * (1 - p)) : null, initialVote: calibrated * 10,
    conservative, vote, classification: riskClass(vote), preferred: vote >= policy.preferredVote,
    eligible: reason === null, reason };
}

export function assessSlip(selections: readonly SlipSelection[], policy: RiskPolicy, assess: (pick: SlipSelection) => Assessment) {
  const fixtures = new Set<string>(), teams = new Set<string>(), competitions = new Set<string>();
  let probability = 1, confidence = 0, preferred = 0;
  const rejected = (reason: string) => ({ eligible: false, probability: 0, failure: 1, confidence: 0, preferred: 0, reason });
  if (!selections.length || selections.length > policy.maximumLegs) return rejected("length");
  for (const pick of selections) {
    const risk = assess(pick);
    if (!risk.eligible) return rejected(risk.reason ?? "unqualified");
    if (fixtures.has(pick.fixtureId)) return rejected("duplicate");
    fixtures.add(pick.fixtureId);
    const home = pick.homeTeam.id, away = pick.awayTeam.id, league = pick.competition.id;
    if (!home || !away || home === away || !league || teams.has(home) || teams.has(away) || competitions.has(league))
      return rejected("dependence");
    teams.add(home); teams.add(away); competitions.add(league);
    probability *= risk.conservative;
    confidence += risk.confidence;
    if (risk.preferred) preferred++;
  }
  const eligible = probability >= 1 - policy.maximumSlipRisk / 100;
  return { eligible, probability, preferred, failure: 1 - probability, confidence: confidence / selections.length, reason: eligible ? null : "cumulative" };
}
