import "server-only";

import { localFeaturedBookmakerBetIds } from "../../domain/local-featured-decision.ts";
import type { OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { hasLocalGoalSamples, weightLocalGoalHistory } from "../intelligence/local-goals-fit.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { hasVerifiedPreMatchQuote } from "../odds/pre-match-quote-readiness.ts";
import { storedPublicationBarrier } from "../predictions/publication-read.ts";
import { refreshFail, type RefreshInputReadiness, type RefreshMember } from "../refresh/refresh-contract.ts";

type InputIssue = "insufficient-local-history" | "no-verified-pre-match-odds";

/** Reject a proven start first, then measure both input gaps against the preparation clock. */
export function readPreMatchForecastReadiness(database: Pick<DatabaseRuntime, "transaction">, member: RefreshMember,
  selection: Readonly<{ policy: OfficialBestPickPolicy; oddsPermitted(): boolean }>): Promise<RefreshInputReadiness> {
  const { fixtureId, externalFixtureId, home, away, kickoffAt, cutoffAt } = member.context;
  return database.transaction(async (tx) => {
    const barrier = await storedPublicationBarrier(tx, member.cycle.id);
    if (barrier) {
      if (barrier.fixtureId !== fixtureId) return refreshFail("unavailable");
      return { eligibilityIssue: "early-play", inputIssues: [] };
    }
    const history = await readLiveLocalGoalHistory(tx, null, cutoffAt, {
      fixtureId, externalFixtureId, homeTeamId: home.teamId, awayTeamId: away.teamId, kickoffAt,
    });
    const { effectiveMatches, teamEffectiveMatches } = weightLocalGoalHistory(history, cutoffAt);
    const inputIssues: InputIssue[] = [];
    if (!hasLocalGoalSamples(effectiveMatches, teamEffectiveMatches.get(home.teamId) ?? 0, teamEffectiveMatches.get(away.teamId) ?? 0)) {
      inputIssues.push("insufficient-local-history");
    }
    const quotesPermitted = selection.oddsPermitted();
    const quotes = quotesPermitted
      ? (await storedCurrentBookmakerQuotes(tx, [{ fixtureId, kickoffAt }], cutoffAt, localFeaturedBookmakerBetIds)).get(fixtureId)
      : undefined;
    if (!hasVerifiedPreMatchQuote({ fixtureId, kickoffAt, decisionAt: cutoffAt, quotes, quotesPermitted }, selection.policy)) {
      inputIssues.push("no-verified-pre-match-odds");
    }
    return { eligibilityIssue: null, inputIssues };
  }, { isolationLevel: "RepeatableRead", maxWait: 2000, timeout: 5000 });
}
