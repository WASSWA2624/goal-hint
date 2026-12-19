import "server-only";

import type { FeaturedPrediction } from "../../domain/extended-markets.ts";
import { binaryFeaturedSettlement, inspectExactLocalFeaturedQuote, modeledFeaturedReturn } from "../../domain/local-featured-decision.ts";
import { exactOddsBinding } from "../../domain/odds-markets.ts";
import { compareDisplayOdds } from "../../domain/reference-odds.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "./odds-mysql-store.ts";

type Binding = NonNullable<ReturnType<typeof exactOddsBinding>>;
type ExactQuote = Extract<ReturnType<typeof inspectExactLocalFeaturedQuote>, { price: unknown }>;

// Sealed groups are immutable and can be consulted for many outcomes on one fixture.
const uniqueBooks = new WeakMap<StoredCurrentBookmakerQuotes, StoredCurrentBookmakerQuotes["bookmakers"]>();
function unambiguousBooks(stored: StoredCurrentBookmakerQuotes) {
  const cached = uniqueBooks.get(stored);
  if (cached) return cached;
  const seen = new Set<number>(), duplicates = new Set<number>();
  for (const { bookmakerId } of stored.bookmakers) {
    if (seen.has(bookmakerId)) duplicates.add(bookmakerId);
    seen.add(bookmakerId);
  }
  const books = duplicates.size ? stored.bookmakers.filter(book => !duplicates.has(book.bookmakerId)) : stored.bookmakers;
  uniqueBooks.set(stored, books);
  return books;
}

/** Use the Match Details choice before applying any user bounds. Never shop for a lower passing price. */
export function displayQuote(stored: StoredCurrentBookmakerQuotes, binding: Binding, asOf: number) {
  let best: ExactQuote | undefined;
  for (const book of unambiguousBooks(stored)) {
    const inspected = inspectExactLocalFeaturedQuote(book, binding, asOf);
    if (!inspected || !("price" in inspected)) continue;
    if (!best || compareDisplayOdds(inspected.price.scaled, best.price.scaled, inspected.quote.bookmakerId, best.quote.bookmakerId) < 0)
      best = inspected;
  }
  return best;
}

/** Keep the official outcome and forecast fixed. A new pre-match quote must carry its own attribution and value. */
export function currentFeaturedPrice(pick: FeaturedPrediction, quotes: StoredCurrentBookmakerQuotes | undefined, asOf: number): FeaturedPrediction {
  if (!quotes || !pick.featuredQuote || pick.confidence === undefined || pick.pricedFallback || pick.tier) return pick;
  const binding = exactOddsBinding(pick.key, pick.selection);
  if (!binding) return pick;
  const best = displayQuote(quotes, binding, asOf);
  if (!best) return pick;
  const value = modeledFeaturedReturn(binaryFeaturedSettlement(pick.probability), best.price, binding.terms);
  if (value === null) return pick;
  const { snapshotId: _snapshotId, receiptId: _receiptId, ...featuredQuote } = best.quote;
  void _snapshotId; void _receiptId;
  return { ...pick, odds: best.price.text, featuredQuote, featuredExpectedNetReturn: value };
}

export async function currentFeaturedQuotes(tx: Prisma.TransactionClient,
  fixtures: readonly { fixtureId: string; kickoffAt: number; pick: FeaturedPrediction }[], asOf: number) {
  const betIds = new Set<number>();
  for (const { pick } of fixtures) {
    const binding = exactOddsBinding(pick.key, pick.selection);
    if (binding) betIds.add(binding.betId);
  }
  return betIds.size ? storedCurrentBookmakerQuotes(tx, fixtures, asOf, [...betIds]) : new Map<string, StoredCurrentBookmakerQuotes>();
}
