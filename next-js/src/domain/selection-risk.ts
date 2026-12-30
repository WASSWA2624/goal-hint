import { contextualScore, type MatchContext } from "./match-context.ts";
import { riskHistory } from "./risk-history.ts";
import { riskClass, riskPicks, type RiskPolicy } from "./risk-policy.ts";
import { wilsonInterval } from "./selective-prediction.ts";
import type { SlipSelection } from "./slip-builder.ts";

const picks = new Map<string, typeof riskPicks[number]>(riskPicks.map(item => [item.outcome, item]));
export const bucket = (pick: string, probability: number) => pick + "/" + Math.min(19, Math.floor(probability * 20));
type Estimate = Pick<SlipSelection, "family" | "selection" | "probability" | "kickoffAt" | "confidence" | "forecast">
  & { competition: { id: string }; publishedAt?: number; sample?: number; context?: MatchContext | null | undefined; enforceContext?: boolean };
export type Assessment = ReturnType<typeof assessPick>;

export function assessPick(pick: Estimate, policy: RiskPolicy, at: number, history = riskHistory) {
  const item = picks.get(pick.selection), p = pick.probability;
  const confidence = pick.confidence ?? 0, published = pick.forecast?.publishedAt ?? pick.publishedAt;
  // Invert the rounded evidence score using its lower rounding boundary on legacy rows.
  const sample = pick.sample ?? Math.max(0, 6 * (confidence - 0.5) / (100.5 - confidence));
  const valid = Number.isFinite(p) && p >= 0 && p <= 1;
  const validation = history[bucket(pick.selection, p)];
  const cell = validation && Number.isSafeInteger(validation[0]) && Number.isSafeInteger(validation[1]) &&
    validation[1] >= 30 && validation[0] >= 0 && validation[0] <= validation[1] ? validation : undefined;
  const calibrated = valid ? cell ? Math.min(p, cell[0] / cell[1]) : p : 0;
  const baseline = valid && cell ? Math.min(p, wilsonInterval(cell[0], cell[1], 1.96).lower) : 0;
  const context = pick.context && item && published && pick.context.cutoffAt <= published && valid && cell
    ? contextualScore(item, pick.context, calibrated) : null;
  const adjusted = context ? Math.min(baseline, context.score) : 0;
  // Use the smaller sample so a large historical bin cannot hide thin team
  // evidence. This is a sensitivity test, not a second confidence interval.
  const marginSample = cell && Number.isFinite(sample) ? Math.min(cell[1], Math.max(1, sample)) : 1;
  const margin = Math.sqrt(adjusted * (1 - adjusted) / marginSample);
  const floor = Math.max(policy.minimumProbability / 100, policy.minimumVote / 10,
    (item && policy.marketVotes[item.market] || 0) / 10, 1 - policy.maximumFailure / 100);
  const contextReason = !context ? "missing-context" : adjusted < floor ? context.binding :
    adjusted - margin <= floor ? "safety-margin" : null;
  const conservative = pick.enforceContext ? adjusted : baseline;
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
    : baseline * 10 < Math.max(policy.minimumVote, policy.marketVotes[item.market] ?? 0) ? "vote"
    : baseline < 1 - policy.maximumFailure / 100 ? "failure" : pick.enforceContext ? contextReason : null;
  return { probability: valid ? p : null, calibrated, failure: 1 - calibrated, confidence, sample,
    dataQuality: cell && valid ? "supported" : "insufficient", historicalSample: cell?.[1] ?? 0,
    volatility: valid ? Math.sqrt(p * (1 - p)) : null, initialVote: calibrated * 10,
    conservative, vote, classification: riskClass(vote), preferred: vote >= policy.preferredVote,
    ...(pick.context !== undefined && { context, baseline, adjusted, margin, marginSample, contextReason }),
    stressed: pick.enforceContext ? Math.max(0, adjusted - margin) : conservative,
    eligible: reason === null, reason };
}

export function assessSlip(selections: readonly SlipSelection[], policy: RiskPolicy, assess: (pick: SlipSelection) => Assessment) {
  const fixtures = new Set<string>(), teams = new Set<string>(), competitions = new Set<string>();
  let probability = 1, stressed = 1, confidence = 0, preferred = 0;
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
    stressed *= risk.stressed ?? risk.conservative;
    confidence += risk.confidence;
    if (risk.preferred) preferred++;
  }
  const floor = 1 - policy.maximumSlipRisk / 100;
  const eligible = probability >= floor && stressed >= floor;
  return { eligible, probability, stressed, preferred, failure: 1 - probability, confidence: confidence / selections.length, reason: eligible ? null : probability < floor ? "cumulative" : "slip-safety-margin" };
}
