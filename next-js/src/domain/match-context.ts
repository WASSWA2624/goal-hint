import { z } from "zod";
import { settleSlipSelection } from "./slip-settlement.ts";
import type { riskPicks } from "./risk-policy.ts";

// Scores are always oriented to today's home and away sides. Each result
// belongs to one group, even when both participants played in it.
const scores = z.array(z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.number().positive().max(1500)])).max(1500);
export const matchContextSchema = z.strictObject({
  version: z.literal(1), prior: z.number().positive().max(1500), cutoffAt: z.int().positive(), homeWin: z.number().min(0).max(1),
  awayWin: z.number().min(0).max(1), home: scores, away: scores, direct: scores,
}).refine(data => data.homeWin + data.awayWin <= 1 + Number.EPSILON);
export type MatchContext = z.infer<typeof matchContextSchema>;
type Item = typeof riskPicks[number];
const outcomes = new Map<string, boolean>();
function won(item: Item, home: number, away: number) {
  const key = item.outcome + "/" + home + "/" + away;
  const cached = outcomes.get(key);
  if (cached !== undefined) return cached;
  const result = settleSlipSelection(item.marketFamily, item.outcome, {
    status: "finished-regulation", cycleEligibility: { eligible: true },
    regulationScore: { verified: true, period: "regulation-including-stoppage-time", home, away },
  }).status === "correct";
  if (outcomes.size < 10_000) outcomes.set(key, result);
  return result;
}

/** A downside sensitivity check, never a replacement for the calibrated model.
 * Opponent results test the other side of the same line (e.g. goals conceded).
 * Shrink small samples towards the model, especially rare direct meetings. */
export function contextualScore(item: Item, data: MatchContext, calibrated: number) {
  const prior = data.prior;
  const measure = (rows: MatchContext["home"]) => {
    let wins = 0, weight = 0;
    for (const [home, away, w] of rows) {
      weight += w;
      if (won(item, home, away)) wins += w;
    }
    return { weight, frequency: weight ? wins / weight : null, score: (wins + calibrated * prior) / (weight + prior) };
  };
  const home = measure(data.home), away = measure(data.away), direct = measure(data.direct);
  if (!(home.weight + direct.weight) || !(away.weight + direct.weight)) return null;
  // More of a favourite's own attacking form informs its scoring lines.
  const advantage = data.homeWin - data.awayWin;
  const homeShare = item.market === "home-goals" ? (1 + Math.max(0, advantage)) / 2 :
    item.market === "away-goals" ? (1 + Math.min(0, advantage)) / 2 : 0.5;
  const form = homeShare * home.score + (1 - homeShare) * away.score;
  const score = Math.min(calibrated, form, direct.score);
  return { score, form, home, away, direct, homeShare, binding: direct.score < form ? "head-to-head" : "form" };
}
