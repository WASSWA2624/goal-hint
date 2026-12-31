import { minimumConfigurablePickPercent, defaultPickPercent } from "./slip-probability.ts";
import { z } from "zod";
import { slipOutcomeCatalogue } from "./slip-outcome-catalogue.ts";

export const riskMarkets = ["match-result", "double-chance", "total-goals", "both-teams-to-score",
  "home-goals", "away-goals", "double-chance-total-2.5", "result-total-2.5"] as const;
export type RiskMarket = typeof riskMarkets[number];
export const riskPicks = slipOutcomeCatalogue.map(item => ({ ...item, market: item.marketFamily === "team-goals"
  ? item.outcome.startsWith("home-") ? "home-goals" as const : "away-goals" as const : item.marketFamily }));
const vote = z.number().min(0).max(10);
const percent = z.number().min(0).max(100);
const known = new Set<string>(riskPicks.map(pick => pick.outcome));
export const riskPolicySchema = z.strictObject({
  minimumProbability: percent.min(minimumConfigurablePickPercent), minimumVote: vote.min(8), preferredVote: vote.min(8),
  maximumFailure: percent.max(20), maximumSlipRisk: percent.max(99),
  minimumConfidence: percent.min(50), minimumSample: z.int().min(1).max(1500),
  maximumLegs: z.int().min(1).max(50), maximumRepetition: z.int().min(1).max(25),
  maximumAgeHours: z.number().min(1).max(48),
  excludedCompetitions: z.array(z.uuid()).max(500),
  excludedPicks: z.array(z.string().refine(value => known.has(value))).max(62),
  excludedMarkets: z.array(z.enum(riskMarkets)).max(8),
  marketVotes: z.partialRecord(z.enum(riskMarkets), vote.min(8)),
}).refine(policy => policy.preferredVote >= policy.minimumVote);
export type RiskPolicy = z.infer<typeof riskPolicySchema>;
export const defaultRiskPolicy: RiskPolicy = {
  minimumProbability: defaultPickPercent, minimumVote: 8, preferredVote: 9, maximumFailure: 20, maximumSlipRisk: 50,
  minimumConfidence: 50, minimumSample: 6, maximumLegs: 10, maximumRepetition: 3, maximumAgeHours: 36,
  excludedCompetitions: [], excludedPicks: [], excludedMarkets: [], marketVotes: {},
};

export function riskClass(vote: number) {
  return vote >= 9.5 ? "extremely low" : vote >= 9 ? "very low" : vote >= 8.5 ? "low" :
    vote >= 8 ? "relatively low" : vote >= 7.5 ? "moderate" : vote >= 7 ? "elevated" :
    vote >= 6 ? "high" : vote >= 5 ? "very high" : "extreme";
}

export function slipRiskLabel(odds: number) {
  return odds >= 50 ? "Speculative" : odds >= 20 ? "Higher risk" : null;
}
