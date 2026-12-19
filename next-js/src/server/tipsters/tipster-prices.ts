import "server-only";

import { exactPredictionPrice } from "../../domain/bookmaker-odds.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { tipsterMarketCatalogue } from "../../domain/tipster-market-catalogue.ts";
import { totalTipsterOdds } from "../../domain/tipster-slips.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { projectBookmakerOdds } from "../odds/bookmaker-odds-read.ts";
import { displayQuote } from "../odds/display-quote.ts";
import { storedClosingBookmakerQuoteCohort, storedCurrentBookmakerQuotes, storedRecoveredBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { storedUpcomingOddsRows } from "../odds/odds-read.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";

type Tx = Prisma.TransactionClient;
type Leg = { fixtureId: string; kickoffAt: Date; marketFamily: string; outcome: string; oddsDecimal: { toString(): string } | null };

const tipsterBetIds = [...new Set(tipsterMarketCatalogue.flatMap(({ binding }) => binding ? [binding.betId] : []))];

/** Picker, draft and publication all resolve the same occurrence and exact price before calculating totals. */
export async function tipsterQuotes(tx: Tx, fixtures: readonly { fixtureId: string; kickoffAt: number | null }[], at: number) {
  const result = new Map<string, Map<string, string>>();
  if (!fixtures.length || !publicOddsEnabled()) return result;
  const [quotes, projected] = await Promise.all([
    storedCurrentBookmakerQuotes(tx, fixtures, at, tipsterBetIds),
    storedUpcomingOddsRows(tx, fixtures.map(({ fixtureId }) => fixtureId), at),
  ]);
  for (const { fixtureId, kickoffAt } of fixtures) {
    const current = quotes.get(fixtureId);
    const prices = new Map<string, string>();
    for (const row of projected.get(fixtureId) ?? []) {
      if (row.kickoff.getTime() !== kickoffAt || row.basis !== "bookmaker") continue;
      const price = parseDecimalOdds(row.priceDecimal);
      if (price) prices.set(row.marketKey + ":" + row.selection, displayMarketOddsPrice(price.text));
    }
    if (current && current.kickoffAt === kickoffAt) for (const { marketFamily, outcome, binding } of tipsterMarketCatalogue) {
      const best = binding && displayQuote(current, binding, at);
      if (best) prices.set(marketFamily + ":" + outcome, displayMarketOddsPrice(best.price.text));
    }
    result.set(fixtureId, prices);
  }
  return result;
}

/** Complete missing leg prices for authorized readers only. Never rewrite a publication or borrow a rescheduled fixture's odds. */
export async function resolvedTipsterOdds(tx: Tx, legs: readonly Leg[], at: number) {
  const missing = legs.filter(leg => leg.oddsDecimal === null);
  const occurrences = new Map(missing.map(({ fixtureId, kickoffAt }) => [fixtureId, { fixtureId, kickoffAt: kickoffAt.getTime() }]));
  const fixtures = [...occurrences.values()];
  const past = fixtures.filter(({ kickoffAt }) => kickoffAt <= at);
  const readPast = past.length > 0 && publicOddsEnabled();
  const [current, closing, recovered] = await Promise.all([
    tipsterQuotes(tx, fixtures.filter(({ kickoffAt }) => kickoffAt > at), at),
    readPast ? storedClosingBookmakerQuoteCohort(tx, past, at, tipsterBetIds) : null,
    readPast ? storedRecoveredBookmakerQuotes(tx, past, at, tipsterBetIds) : null,
  ]);
  const fallback = new Map<Leg, string>();
  for (const leg of missing) {
    const { fixtureId, kickoffAt, marketFamily, outcome } = leg;
    if (occurrences.get(fixtureId)?.kickoffAt !== kickoffAt.getTime()) continue;
    let value = current.get(fixtureId)?.get(marketFamily + ":" + outcome);
    if (kickoffAt.getTime() <= at) {
      const pick = tipsterMarketCatalogue.find(entry => entry.marketFamily === marketFamily && entry.outcome === outcome);
      if (!pick) continue;
      for (const stored of [closing?.get(fixtureId), recovered?.get(fixtureId)]) {
        if (stored?.kickoffAt !== kickoffAt.getTime()) continue;
        const panel = projectBookmakerOdds(stored, stored.provenance === "historical-pre-match" ? "historical-pre-match" : "closing");
        const quote = exactPredictionPrice(panel, pick.marketKey, pick.pickKey);
        if (quote) { value = displayMarketOddsPrice(quote); break; }
      }
    }
    if (value) fallback.set(leg, value);
  }
  const price = (leg: Leg) => leg.oddsDecimal === null ? fallback.get(leg) ?? null : displayMarketOddsPrice(leg.oddsDecimal.toString());
  function total(saved: { toString(): string } | null, selections: readonly Leg[], count: number) {
    if (saved !== null) return Number(saved);
    const combined = selections.length === count ? totalTipsterOdds(selections.map(price)) : null;
    return combined === null ? null : Number(combined);
  }
  return { price, total };
}
