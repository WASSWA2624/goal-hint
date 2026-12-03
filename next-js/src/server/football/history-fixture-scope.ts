import "server-only";

import { createHash } from "node:crypto";
import { calendarRules, type UtcInstant } from "../../domain/calendar.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readLiveLocalGoalHistory } from "../intelligence/live-local-history.ts";
import { hasLocalGoalSamples, weightLocalGoalHistory } from "../intelligence/local-goals-fit.ts";
import { catalogScopeKey } from "./catalog-input.ts";

const dayMs = 24 * 60 * 60_000;
export const footballHistoryCatalogMaxAgeMs = dayMs;
export type FootballHistorySeasonScope = Readonly<{ competitionId: number; season: number }>;

export function footballHistoryFixtureScopeFingerprint(scopes: Iterable<FootballHistorySeasonScope>) {
  const keys = Array.from(scopes, (query) => catalogScopeKey({ kind: "fixtures", query })).sort();
  return createHash("sha256").update(JSON.stringify(keys)).digest("hex");
}

export async function readUpcomingFootballHistorySeasons(database: DatabaseRuntime, at: UtcInstant) {
  const rows = await database.query((client) => client.$queryRaw<{ id: bigint; year: number; upcoming: bigint }[]>`
    SELECT mapping.externalId AS id, season.year, COUNT(*) AS upcoming
    FROM FootballFixture AS fixture
    JOIN FootballSeason AS season ON season.id=fixture.seasonId
    JOIN FootballCompetitionProvider AS mapping ON mapping.competitionId=season.competitionId AND mapping.provider=fixture.provider
    WHERE fixture.provider='api-football' AND fixture.status='scheduled'
      AND fixture.kickoff>${new Date(at)} AND fixture.kickoff<${new Date(at + 7 * dayMs)}
    GROUP BY mapping.externalId, season.year`);
  return rows.map(({ id, year, upcoming }) => ({ competitionId: Number(id), season: year, fixtures: Number(upcoming) }));
}

const maximumEvidenceCompetitions = 4;
const maximumEvidenceFixtures = 96;

/** Pick one unresolved history scope for the earliest sampled fixture with a verified support gap. */
export async function readUpcomingFootballHistoryPriority(database: Pick<DatabaseRuntime, "query">, scopes: readonly FootballHistorySeasonScope[],
  at: UtcInstant, signal?: AbortSignal): Promise<FootballHistorySeasonScope | null> {
  const seasonsByLeague = new Map<number, FootballHistorySeasonScope[]>();
  for (const scope of [...scopes].sort((left, right) => right.season - left.season)) {
    const existing = seasonsByLeague.get(scope.competitionId);
    if (existing) existing.push(scope);
    else seasonsByLeague.set(scope.competitionId, [scope]);
  }
  if (!seasonsByLeague.size || signal?.aborted) return null;
  const targets = await database.query((client) => client.$queryRaw<{
    leagueId: bigint; competitionId: string; year: number; homeTeamId: string; awayTeamId: string;
  }[]>(Prisma.sql`
    SELECT /*+ MAX_EXECUTION_TIME(2500) */ mapping.externalId AS leagueId, season.competitionId, season.year, fixture.homeTeamId, fixture.awayTeamId
    FROM FootballFixture AS fixture
    JOIN FootballSeason AS season ON season.id=fixture.seasonId
    JOIN FootballCompetitionProvider AS mapping ON mapping.competitionId=season.competitionId AND mapping.provider=fixture.provider
    LEFT JOIN FixtureLifecycleState AS lifecycle ON lifecycle.fixtureId=fixture.id
    LEFT JOIN PredictionCycle AS cycle ON cycle.id=fixture.activeCycleId AND cycle.fixtureId=fixture.id
    LEFT JOIN PredictionPublicationBarrier AS barrier ON barrier.cycleId=cycle.id AND barrier.fixtureId=fixture.id
    WHERE fixture.provider='api-football' AND fixture.status='scheduled' AND lifecycle.issue IS NULL AND lifecycle.actualStartedAt IS NULL
      AND (fixture.activeCycleId IS NULL OR (cycle.state='open' AND cycle.kickoffAt=fixture.kickoff AND cycle.cutoffAt>${new Date(at)}))
      AND barrier.cycleId IS NULL
      AND fixture.kickoff>${new Date(at + calendarRules.cutoffSecondsBeforeKickoff * 1_000)}
      AND fixture.kickoff<${new Date(at + publicPolicy.predictionWindowDays * dayMs)}
      AND mapping.externalId IN (${Prisma.join([...seasonsByLeague.keys()])})
    ORDER BY fixture.kickoff, fixture.id LIMIT ${maximumEvidenceFixtures}`));
  type Support = Pick<ReturnType<typeof weightLocalGoalHistory>, "effectiveMatches" | "teamEffectiveMatches">;
  const supportByCompetition = new Map<string, Support | null>();
  for (const target of targets) {
    if (signal?.aborted) return null;
    const scope = seasonsByLeague.get(Number(target.leagueId))?.find(({ season }) => season <= target.year && season >= target.year - 2);
    if (!scope) continue;
    if (!supportByCompetition.has(target.competitionId)) {
      if (supportByCompetition.size >= maximumEvidenceCompetitions) continue;
      const history = await database.query((client) => readLiveLocalGoalHistory(client, target.competitionId, at)).catch(() => null);
      if (history === null) supportByCompetition.set(target.competitionId, null);
      else {
        const { effectiveMatches, teamEffectiveMatches } = weightLocalGoalHistory(history, at);
        supportByCompetition.set(target.competitionId, { effectiveMatches, teamEffectiveMatches });
      }
    }
    const support = supportByCompetition.get(target.competitionId);
    if (support && !hasLocalGoalSamples(support.effectiveMatches,
      support.teamEffectiveMatches.get(target.homeTeamId) ?? 0, support.teamEffectiveMatches.get(target.awayTeamId) ?? 0)) return scope;
  }
  return null;
}
