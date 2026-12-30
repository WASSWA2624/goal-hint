import "server-only";
import { matchContextSchema, type MatchContext } from "../../domain/match-context.ts";
import { weightLocalGoalHistory, localGoalDefaults } from "../intelligence/local-goals-fit.ts";
import type { FixtureModelHistoryRow } from "../evidence/fixture-model-evidence.ts";
type Group = "home" | "away" | "direct";
type Target = { fixtureId: string; competitionId: string; homeTeamId: string; awayTeamId: string; forecastAt: number };
export function summarizeMatch(target: Target, rows: readonly FixtureModelHistoryRow[], homeWin: number, awayWin: number) {
  const { homeTeamId: home, awayTeamId: away, forecastAt: cutoffAt } = target;
  const groups = { home: new Map(), away: new Map(), direct: new Map() } as Record<Group, Map<string, MatchContext["home"][number]>>;
  const seen = new Set<string>();
  const relevant = rows.filter(r => r.competitionId === target.competitionId && r.fixtureId !== target.fixtureId &&
    r.kickoffAt < cutoffAt && r.availableAt <= cutoffAt && r.kickoffAt >= cutoffAt - localGoalDefaults.lookbackMs &&
    [r.homeTeamId, r.awayTeamId].some(id => id === home || id === away));
  for (const { row, weight } of weightLocalGoalHistory(relevant, cutoffAt).weighted) {
    if (seen.has(row.fixtureId)) continue;
    seen.add(row.fixtureId);
    const playsHome = row.homeTeamId === home || row.awayTeamId === home;
    const playsAway = row.homeTeamId === away || row.awayTeamId === away;
    const group = groups[playsHome && playsAway ? "direct" : playsHome ? "home" : "away"];
    const sameVenue = row.homeTeamId === home || row.awayTeamId === away;
    const [h, a] = sameVenue ? [row.homeGoals, row.awayGoals] : [row.awayGoals, row.homeGoals];
    const key = h + "/" + a;
    // Reverse-venue matches inform form but have less relevance to this venue.
    group.set(key, [h, a, (group.get(key)?.[2] ?? 0) + weight * (sameVenue ? 1 : 0.5)]);
  }
  return matchContextSchema.parse({ version: 1, prior: localGoalDefaults.minimumTeamMatches, cutoffAt, homeWin, awayWin,
    home: [...groups.home.values()], away: [...groups.away.values()], direct: [...groups.direct.values()] });
}
