import "server-only";

import { searchesPredictionOutcomes, type FeedQuery } from "../../domain/feed-query.ts";
import { localFeaturedBookmakerBetIds } from "../../domain/local-featured-decision.ts";
import { playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { defaultOfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { preMatchReferenceOddsFreshMs } from "../../domain/reference-odds.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storedClosingBookmakerQuoteCohort, storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { hasVerifiedPreMatchQuote } from "../odds/pre-match-quote-readiness.ts";
import { restrictFeedResultSql } from "./feed-performance.ts";
import type { feedSql } from "./feed-read.ts";
import { readOfficialFeedMembership } from "./feed-result-filter.ts";

/** Any-market browsing can use verified fixture odds without a published forecast. */
export async function restrictFeedPricedFixtures(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  query: FeedQuery, asOf: number, providerOdds: boolean, officialFixtureIds?: Iterable<string>): Promise<ReturnType<typeof feedSql>> {
  if (!providerOdds && (query.pricedFixturesOnly || query.picks === "best")) return restrictFeedResultSql(sql, [], true);
  if (!query.pricedFixturesOnly) return sql;
  if (query.picks === "best" || searchesPredictionOutcomes(query)) return sql;

  type Fixture = { id: string; kickoff: Date; actualStartedAt: Date | null };
  // A sealed official quote still proves the occurrence after private snapshots age out.
  const ids = new Set(officialFixtureIds ?? (await readOfficialFeedMembership(tx, sql, asOf, providerOdds, query.locale, false)).keys());
  const now = new Date(asOf), fresh = preMatchReferenceOddsFreshMs * 1000, batchSize = 100;
  let after: Pick<Fixture, "id" | "kickoff"> | undefined;
  for (;;) {
    const fixtures: Fixture[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,life.actualStartedAt
      ${sql.cohortJoins}
      JOIN FixtureOddsState receipt ON receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
      ${sql.searchJoin} WHERE ${sql.cohortWhere} AND f.kickoff IS NOT NULL
        AND receipt.lastRetrievedAt BETWEEN DATE_SUB(LEAST(f.kickoff,${now}),INTERVAL ${fresh} MICROSECOND) AND ${now}
        AND (f.kickoff>${now} AND f.status='scheduled' AND life.actualStartedAt IS NULL
          OR f.kickoff<=${now} AND f.status IN (${Prisma.join(["live", "abandoned", ...playedFinalFixtureStatuses])}))
      ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!fixtures.length) break;
    const current = [], closing = [];
    for (const { id, kickoff, actualStartedAt } of fixtures) {
      if (ids.has(id)) continue;
      const kickoffAt = kickoff.getTime(), fixtureId = id;
      if (kickoffAt > asOf) current.push({ fixtureId, kickoffAt });
      else closing.push({ fixtureId, kickoffAt, decisionAt: Math.min(kickoffAt, actualStartedAt?.getTime() ?? kickoffAt) - 1 });
    }
    const [currentQuotes, closingQuotes] = await Promise.all([
      storedCurrentBookmakerQuotes(tx, current, asOf, localFeaturedBookmakerBetIds),
      storedClosingBookmakerQuoteCohort(tx, closing, asOf, localFeaturedBookmakerBetIds),
    ]);
    for (const { fixtureId, kickoffAt } of current) {
      const quotes = currentQuotes.get(fixtureId);
      if (hasVerifiedPreMatchQuote({ fixtureId, kickoffAt, decisionAt: asOf, quotes, quotesPermitted: true }, defaultOfficialBestPickPolicy))
        ids.add(fixtureId);
    }
    for (const { fixtureId, kickoffAt, decisionAt } of closing) {
      const quotes = closingQuotes.get(fixtureId);
      if (hasVerifiedPreMatchQuote({ fixtureId, kickoffAt, decisionAt, quotes, quotesPermitted: true }, defaultOfficialBestPickPolicy))
        ids.add(fixtureId);
    }
    if (fixtures.length < batchSize) break;
    after = fixtures.at(-1)!;
  }
  return restrictFeedResultSql(sql, [...ids], true);
}
