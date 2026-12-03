import "server-only";

import { inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { FeedQuery } from "../../domain/feed-query.ts";
import { oddsDisplayHundredths } from "../../domain/odds.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { displayedSet, type feedSql } from "./feed-read.ts";
import { exactFeedPicks } from "./feed-selected-picks.ts";

type Binding = NonNullable<ReturnType<typeof verifiedLocalFeaturedBinding>>;
type RequestedManualQuote = Readonly<{ marketKey: string; selection: string; binding: Binding }>;
export type FeedManualQuote = Readonly<{
  fixtureId: string; marketKey: string; selection: string; bookmakerId: number; priceHundredths: number; priceDecimal: string;
}>;

/** Core outcomes already have a price-table mapping. Only exact full-time outcomes outside that projection need this read. */
export function requestedFeedManualQuotes(query: FeedQuery, providerOdds: boolean): RequestedManualQuote[] {
  if (!providerOdds || query.status !== "all" && query.status !== "scheduled") return [];
  return exactFeedPicks(query).flatMap(({ marketKey, selection, definition, legacy }) => {
    const binding = !legacy && definition.period === "full-time" ? verifiedLocalFeaturedBinding(marketKey, selection) : null;
    return binding ? [{ marketKey, selection, binding }] : [];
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
  const available: FeedManualQuote[] = [];
  const now = new Date(asOf);
  const batchSize = 100;
  let after: { id: string; kickoff: Date } | undefined;
  for (;;) {
    const fixtures: { id: string; kickoff: Date }[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff
      ${sql.cohortJoins} JOIN FixtureOddsState receipt ON receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL
      ${sql.searchJoin} WHERE ${sql.cohortWhere} AND f.status='scheduled' AND f.kickoff>${now} AND ${displayedSet} IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM FixtureLifecycleState life WHERE life.fixtureId=f.id AND life.actualStartedAt<=${now})
      ${after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR f.id>${after.id})` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!fixtures.length) break;
    const quotes = await storedCurrentBookmakerQuotes(tx, fixtures.map(({ id, kickoff }) => ({ fixtureId: id, kickoffAt: kickoff.getTime() })), asOf, betIds);
    for (const { id: fixtureId } of fixtures) {
      const current = quotes.get(fixtureId);
      if (!current) continue;
      for (const { marketKey, selection, binding } of requested) {
        const approved = displayQuote(current, binding, asOf);
        if (approved) available.push({ fixtureId, marketKey, selection, bookmakerId: approved.quote.bookmakerId,
          priceHundredths: oddsDisplayHundredths(approved.price), priceDecimal: approved.price.text });
      }
    }
    if (fixtures.length < batchSize) break;
    after = fixtures.at(-1);
  }
  return available;
}
