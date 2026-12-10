import "server-only";

import type { DatabaseRuntime } from "../database/client.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { hasLocalGoalSamples, weightLocalGoalHistory } from "../intelligence/local-goals-fit.ts";
import { storedPublicationBarrier } from "../predictions/publication-read.ts";
import { refreshFail, type RefreshInputReadiness, type RefreshMember } from "../refresh/refresh-contract.ts";

/** Check football evidence before analysis. Exact odds qualify the official pick at publication. */
export function readPreMatchForecastReadiness(database: Pick<DatabaseRuntime, "transaction">,
  member: RefreshMember, assessLegacyHistory = true): Promise<RefreshInputReadiness> {
  const { fixtureId, externalFixtureId, home, away, kickoffAt, cutoffAt } = member.context;
  return database.transaction(async (tx) => {
    const barrier = await storedPublicationBarrier(tx, member.cycle.id);
    if (barrier) {
      if (barrier.fixtureId !== fixtureId) return refreshFail("unavailable");
      return { eligibilityIssue: "early-play", inputIssues: [] };
    }
    if (!assessLegacyHistory) return { eligibilityIssue: null, inputIssues: [] };
    const history = await readLiveLocalGoalHistory(tx, null, cutoffAt, {
      fixtureId, externalFixtureId, homeTeamId: home.teamId, awayTeamId: away.teamId, kickoffAt,
    });
    const { effectiveMatches, teamEffectiveMatches } = weightLocalGoalHistory(history, cutoffAt);
    const hasHistory = hasLocalGoalSamples(effectiveMatches, teamEffectiveMatches.get(home.teamId) ?? 0,
      teamEffectiveMatches.get(away.teamId) ?? 0);
    return { eligibilityIssue: null, inputIssues: hasHistory ? [] : ["insufficient-local-history"] };
  }, { isolationLevel: "RepeatableRead", maxWait: 2000, timeout: 5000 });
}
