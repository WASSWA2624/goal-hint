import "server-only";

import type { z } from "zod";
import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { feedPerformanceSchema } from "../../domain/match-feed.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readFeaturedSettlements } from "./featured-settlement.ts";
import type { feedSql } from "./feed-read.ts";
import { displayedFeedResult } from "./feed-result-filter.ts";
import { readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { countUpcomingOfficialFeaturedPicks } from "./upcoming-featured-pick.ts";

type Counts = { total: number; won: number; lost: number; pending: number; void: number; cancelled: number; unavailable: number };
type FrozenChoice = Awaited<ReturnType<typeof readFrozenLocalFeaturedPicks>> extends ReadonlyMap<string, infer Choice> ? Choice : never;
type PricedChoice = Extract<FrozenChoice, { status: "priced" }>;

export function newOfficialPerformance(total = 0): Counts {
  return { total, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0, unavailable: total };
}

export async function countOfficialFixtureResults(tx: Prisma.TransactionClient, summary: Counts,
  fixtures: readonly { id: string; status: string }[], accepts?: (choice: PricedChoice) => boolean) {
  const choices = await readFrozenLocalFeaturedPicks(tx, fixtures.map(({ id }) => id));
  const paid = new Map([...choices].flatMap(([id, choice]) => choice.status === "priced" && (!accepts || accepts(choice))
    ? [[id, { key: choice.marketKey, selection: choice.selection }]] : []));
  const grades = await readFeaturedSettlements(tx, paid);
  for (const { id, status } of fixtures) {
    if (!paid.has(id)) continue;
    const result = displayedFeedResult(grades.get(id), status === "canceled");
    if (result === "unavailable") continue;
    summary.unavailable--;
    summary[result]++;
  }
}

/** Audit one priced close decision per fixture in the selected cohort. */
export async function readOfficialFeedPerformance(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  total: number): Promise<z.infer<typeof feedPerformanceSchema>> {
  const summary = newOfficialPerformance(total);
  let after: { id: string; kickoff: Date } | undefined;
  for (;;) {
    const fixtures: { id: string; kickoff: Date; status: string }[] = await tx.$queryRaw(Prisma.sql`
      SELECT STRAIGHT_JOIN f.id,f.kickoff,f.status
      ${sql.countJoins} ${sql.searchJoin}
      JOIN PredictionCycleOperation officialClose ON officialClose.cycleId=c.id AND officialClose.kind='close'
        AND officialClose.fixtureId=f.id AND officialClose.revisionId=${sql.displayedSet} AND officialClose.revisionId=c.lockedSetId
      WHERE ${sql.where} AND officialClose.featuredDecisionJson IS NOT NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(officialClose.featuredDecisionJson,'$.decision.status'))='priced'
        ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT 500`);
    if (!fixtures.length) break;
    await countOfficialFixtureResults(tx, summary, fixtures);
    if (fixtures.length < 500) break;
    after = fixtures.at(-1);
  }
  return summary;
}

/** Audit the current official choice across the same filtered period as the frozen choices. */
export async function readProvisionalFeedCount(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>, asOf: number) {
  type Upcoming = { fixtureId: string; cycleId: string; kickoff: Date; revisionId: string; publishedAt: Date };
  const observedAt = new Date(asOf), batchSize = 100;
  let after: Pick<Upcoming, "fixtureId" | "kickoff"> | undefined, count = 0;
  for (;;) {
    const rows: Upcoming[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN
      f.id AS fixtureId,c.id AS cycleId,f.kickoff,rp.id AS revisionId,rp.publishedAt
      ${sql.countJoins} ${sql.searchJoin}
      WHERE ${sql.where} AND f.status='scheduled' AND f.kickoff>${observedAt}
        AND c.state='open' AND c.cutoffAt>${observedAt}
        AND rp.fixtureId=f.id AND rp.cycleId=c.id AND rp.publishedAt<=${observedAt}
        AND EXISTS (SELECT 1 FROM OfficialBestPickRevision audit
          WHERE audit.revisionId=rp.id AND audit.decidedAt<=${observedAt} AND audit.status='priced')
        ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.fixtureId}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    const fixtures = rows.map(({ fixtureId, cycleId, kickoff, revisionId, publishedAt }) => ({
      fixtureId, cycleId, kickoffAt: utcInstantFromEpochMilliseconds(kickoff.getTime()),
      status: "scheduled" as const, cycle: { state: "open" }, forecast: { revisionId, publishedAt: publishedAt.getTime() },
    }));
    count += await countUpcomingOfficialFeaturedPicks(tx, fixtures, asOf);
    if (rows.length < batchSize) return count;
    after = rows.at(-1);
  }
}
