import "server-only";

import { probabilityFraction } from "../../domain/feed-query.ts";
import { inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding, type LocalFeaturedQuote } from "../../domain/local-featured-decision.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { decideOfficialBestPick, officialBestPickQuoteIsEligible, type OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import type { AutomaticSlipPick, SlipCriteria, SlipSelectionPrice } from "../../domain/slip-builder.ts";
import { allowedSlipMarketOutcomes, automaticSlipGroup, canonicalSlipOutcome } from "../../domain/slip-markets.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { officialPickOutcomes } from "../matches/official-best-pick-store.ts";
import type { StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { readFixturePickPredictions } from "../predictions/fixture-pick-store.ts";

export type AutomaticSlipCriteria = Readonly<{ criteria: SlipCriteria; policy: OfficialBestPickPolicy }>;
const pickKey = (market: string, pick: string) => `${market}\0${pick}`;
const priceKey = (family: string, selection: string, bookmakerId: number | undefined) => `${pickKey(family, selection)}\0${bookmakerId}`;

function requestedAutomaticPicks(criteria: SlipCriteria) {
  return criteria.markets.flatMap((family) => allowedSlipMarketOutcomes(family, criteria).flatMap((selection) => {
    const group = automaticSlipGroup(family, selection, criteria), outcome = canonicalSlipOutcome(family, selection);
    return group && outcome ? [{ family, selection, group, ...outcome }] : [];
  }));
}

export function hasAutomaticSlipPicks(criteria: SlipCriteria) {
  return requestedAutomaticPicks(criteria).length > 0;
}

/** Use the official decision on each requested group after applying Builder's individual bounds. */
export async function readAutomaticSlipPicks(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], asOf: number,
  quotes: ReadonlyMap<string, StoredCurrentBookmakerQuotes>, prices: Readonly<Record<string, readonly SlipSelectionPrice[]>>,
  { criteria, policy }: AutomaticSlipCriteria): Promise<Record<string, AutomaticSlipPick[]>> {
  const requested = requestedAutomaticPicks(criteria);
  const identities = new Map(requested.map((pick) => [pickKey(pick.marketKey, pick.pickKey), pick]));
  const marketKeys = [...new Set(requested.map(({ marketKey }) => marketKey))];
  const revisionIds = records.flatMap(({ fixtureId, forecast }) => forecast && prices[fixtureId]?.length ? [forecast.revisionId] : []);
  const predictions = await readFixturePickPredictions(tx, revisionIds, marketKeys);
  const minimumProbability = probabilityFraction(criteria.probMin), maximumProbability = probabilityFraction(criteria.probMax);
  const minimumOdds = BigInt(criteria.oddsMin) * 100n;
  const maximum = Math.min(criteria.oddsMax ?? Infinity, criteria.totalMax ?? Infinity);
  const maximumOdds = Number.isFinite(maximum) ? BigInt(maximum) * 100n : null;
  const selected: Record<string, AutomaticSlipPick[]> = {};
  for (const { fixtureId, cycleId, kickoffAt, forecast } of records) {
    const current = quotes.get(fixtureId), candidates = forecast && predictions.get(forecast.revisionId);
    if (!cycleId || kickoffAt === null || !current || !candidates || !prices[fixtureId]?.length) continue;
    const outcomes = officialPickOutcomes(candidates, { fixtureId, cycleId }).filter(({ settlementProbabilities: { win } }) =>
      win >= minimumProbability && win <= maximumProbability);
    const groups = new Map<string, typeof outcomes>();
    const displayed = new Map(prices[fixtureId]!.map((price) => [priceKey(price.family, price.selection, price.bookmaker?.id), price]));
    function eligiblePrice(marketKey: string, pick: string, quote: LocalFeaturedQuote) {
      const choice = identities.get(pickKey(marketKey, pick));
      const projected = choice && displayed.get(priceKey(choice.family, choice.selection, quote.bookmakerId));
      const odds = projected && parseDecimalOdds(projected.price);
      return odds && odds.scaled === parseDecimalOdds(quote.decimal)?.scaled && odds.scaled >= minimumOdds &&
        (maximumOdds === null || odds.scaled <= maximumOdds) ? projected : undefined;
    }
    for (const outcome of outcomes) {
      const choice = identities.get(pickKey(outcome.marketKey, outcome.selection));
      if (!choice) continue;
      const group = groups.get(choice.group);
      if (group) group.push(outcome);
      else groups.set(choice.group, [outcome]);
    }
    const picks = [...groups.values()].flatMap((group) => {
      const decision = decideOfficialBestPick({ fixtureId, kickoffAt, decisionAt: asOf, quotesPermitted: true,
        quotes: { ...current, provenance: "pre-match" }, outcomes: group,
        acceptQuote: ({ marketKey, selection }, quote) => Boolean(eligiblePrice(marketKey, selection, quote)) }, policy);
      if (decision.status !== "priced") return [];
      const { marketKey, selection, probability } = decision, choice = identities.get(pickKey(marketKey, selection))!;
      const binding = verifiedLocalFeaturedBinding(marketKey, selection)!;
      const approved = current.bookmakers.flatMap((book) => {
        const verified = inspectExactLocalFeaturedQuote(book, binding, asOf);
        const price = verified && "quote" in verified && officialBestPickQuoteIsEligible(verified.quote, asOf, policy)
          ? eligiblePrice(marketKey, selection, verified.quote) : undefined;
        return price ? [price] : [];
      });
      return [{ family: choice.family, selection: choice.selection, probability, prices: approved }];
    });
    if (picks.length) selected[fixtureId] = picks;
  }
  return selected;
}
