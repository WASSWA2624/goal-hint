import "server-only";

import { localFeaturedBookmakerBetIds } from "../../domain/local-featured-decision.ts";
import type { OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { hasLocalGoalSamples, weightLocalGoalHistory } from "../intelligence/local-goals-fit.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { hasVerifiedPreMatchQuote } from "../odds/pre-match-quote-readiness.ts";
import type { RefreshMember } from "../refresh/refresh-contract.ts";

export type PreMatchForecastInputIssue = "insufficient-local-history" | "no-verified-pre-match-odds";

/** Use the model's as-of history and the official pick's pre-match quote checks. */
export function readPreMatchForecastInputIssue(database: Pick<DatabaseRuntime, "transaction">, member: RefreshMember,
  selection: Readonly<{ policy: OfficialBestPickPolicy; oddsPermitted(): boolean }>): Promise<PreMatchForecastInputIssue | null> {
  const { fixtureId, externalFixtureId, home, away, kickoffAt, cutoffAt } = member.context;
  return database.transaction(async (tx) => {
    const history = await readLiveLocalGoalHistory(tx, null, cutoffAt, {
      fixtureId, externalFixtureId, homeTeamId: home.teamId, awayTeamId: away.teamId, kickoffAt,
    });
    const { effectiveMatches, teamEffectiveMatches } = weightLocalGoalHistory(history, cutoffAt);
    if (!hasLocalGoalSamples(effectiveMatches, teamEffectiveMatches.get(home.teamId) ?? 0, teamEffectiveMatches.get(away.teamId) ?? 0)) {
      return "insufficient-local-history";
    }
    const quotesPermitted = selection.oddsPermitted();
    const quotes = quotesPermitted
      ? (await storedCurrentBookmakerQuotes(tx, [{ fixtureId, kickoffAt }], cutoffAt, localFeaturedBookmakerBetIds)).get(fixtureId)
      : undefined;
    return hasVerifiedPreMatchQuote({ fixtureId, kickoffAt, decisionAt: cutoffAt, quotes, quotesPermitted }, selection.policy)
      ? null : "no-verified-pre-match-odds";
  }, { isolationLevel: "RepeatableRead", maxWait: 2000, timeout: 5000 });
}
