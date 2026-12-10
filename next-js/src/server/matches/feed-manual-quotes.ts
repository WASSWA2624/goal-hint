import "server-only";

import { inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { FeedQuery } from "../../domain/feed-query.ts";
import { playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { oddsDisplayHundredths } from "../../domain/odds.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storedClosingBookmakerQuoteCohort, storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import type { feedSql } from "./feed-read.ts";
import { exactFeedPicks } from "./feed-selected-picks.ts";

type Binding = NonNullable<ReturnType<typeof verifiedLocalFeaturedBinding>>;
type RequestedManualQuote = Readonly<{ marketKey: string; selection: string; binding: Binding; includeClosing?: true }>;
export type FeedManualQuote = Readonly<{
  fixtureId: string; marketKey: string; selection: string; bookmakerId: number; priceHundredths: number; priceDecimal: string;
}>;

/** Supplement projections with the exact reviewed offers needed by priced outcome filters. */
export function requestedFeedManualQuotes(query: FeedQuery, providerOdds: boolean, includeUpcoming = true, independent = false): RequestedManualQuote[] {
  const includeClosing = independent || query.pricedFixturesOnly === true;
  if (!providerOdds || !includeClosing && (!includeUpcoming || query.status !== "all" && query.status !== "scheduled")) return [];
  return exactFeedPicks(query, independent).flatMap(({ marketKey, selection, definition, legacy }) => {
    const binding = includeClosing || !legacy && definition.period === "full-time"
      ? verifiedLocalFeaturedBinding(marketKey, selection) : null;
    return binding ? [{ marketKey, selection, binding, ...(includeClosing ? { includeClosing: true as const } : {}) }] : [];
  });
}

function displayQuote(stored: StoredCurrentBookmakerQuotes, binding: Binding, asOf: number) {
  const quotes = stored.bookmakers.flatMap((book) => {
    const inspected = inspectExactLocalFeaturedQuote(book, binding, asOf);
    return inspected && "quote" in inspected ? [inspected] : [];
  });
  return quotes.find(({ quote }) => quote.bookmakerId === stored.primaryBookmakerId) ??
    quotes.sort((left, right) => left.price.scaled === right.price.scaled ? left.quote.bookmakerId - right.quote.bookmakerId
      : left.price.scaled > right.price.scaled ? -1 : 1)[0];
}

/** Supplement manual picks in the same snapshot used for feed membership and pagination. */
export async function readFeedManualExactQuotes(tx: Prisma.TransactionClient, requested: readonly RequestedManualQuote[],
  sql: ReturnType<typeof feedSql>, asOf: number): Promise<FeedManualQuote[]> {
  if (!requested.length) return [];
  const betIds = [...new Set(requested.map(({ binding }) => binding.betId))];
  const includeClosing = requested.some(({ includeClosing }) => includeClosing);
  const available: FeedManualQuote[] = [];
  const now = new Date(asOf);
  const batchSize = 100;
  let after: { id: string; kickoff: Date } | undefined;
  for (;;) {
    const fixtures: { id: string; kickoff: Date; actualStartedAt: Date | null }[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,life.actualStartedAt
      ${sql.cohortJoins} JOIN FixtureOddsState receipt ON receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
      ${sql.searchJoin} WHERE ${sql.cohortWhere} AND ${sql.displayedSet} IS NOT NULL AND (
        f.status='scheduled' AND f.kickoff>${now} AND (life.actualStartedAt IS NULL OR life.actualStartedAt>${now})
        ${includeClosing ? Prisma.sql`OR f.kickoff<=${now} AND f.status IN (${Prisma.join(["live", "abandoned", ...playedFinalFixtureStatuses])})` : Prisma.empty})
      ${after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR f.id>${after.id})` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!fixtures.length) break;
    const candidates = fixtures.map(({ id, kickoff }) => ({ fixtureId: id, kickoffAt: kickoff.getTime() }));
    const [current, closing] = await Promise.all([
      storedCurrentBookmakerQuotes(tx, candidates.filter(({ kickoffAt }) => kickoffAt > asOf), asOf, betIds),
      includeClosing ? storedClosingBookmakerQuoteCohort(tx, candidates.filter(({ kickoffAt }) => kickoffAt <= asOf), asOf, betIds) : null,
    ]);
    for (const { id: fixtureId, kickoff, actualStartedAt } of fixtures) {
      const upcoming = kickoff.getTime() > asOf;
      const quotes = upcoming ? current.get(fixtureId) : closing?.get(fixtureId);
      if (!quotes) continue;
      const decisionAt = upcoming ? asOf : Math.min(kickoff.getTime(), actualStartedAt?.getTime() ?? Infinity) - 1;
      for (const { marketKey, selection, binding, includeClosing } of requested) {
        if (!upcoming && !includeClosing) continue;
        const approved = displayQuote(quotes, binding, decisionAt);
        if (approved) available.push({ fixtureId, marketKey, selection, bookmakerId: approved.quote.bookmakerId,
          priceHundredths: oddsDisplayHundredths(approved.price), priceDecimal: approved.price.text });
      }
    }
    if (fixtures.length < batchSize) break;
    after = fixtures.at(-1);
  }
  return available;
}
