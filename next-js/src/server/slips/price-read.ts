import "server-only";

import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { FixturePrice } from "../../domain/fixture-snapshot.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { MarketFamily } from "../../domain/markets.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { recommendationMarket } from "../../domain/recommendation-view.ts";
import { binaryGoalTotalOddsMapping, launchOddsMapping } from "../../domain/odds-markets.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { SlipSelectionPrice } from "../../domain/slip-builder.ts";
import { slipQuoteOddsSchema } from "../../domain/slip-quote.ts";
import { slipCombinationMarket, slipGoalExtension,
  type SlipGoalExtensionKey, type SlipAdditionalGoalForecast, type SlipTotal15Forecast } from "../../domain/slip-markets.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { completePriceGroups, storedUpcomingOddsRows } from "../odds/odds-read.ts";
import { displayQuote } from "../odds/display-quote.ts";
import { slipOutcomeCatalogue } from "../../domain/slip-outcome-catalogue.ts";
import { historyTime } from "../predictions/history-read.ts";

const totalsBet = binaryGoalTotalOddsMapping["full-time"];

/** The reviewed joint and automated pipelines retain their existing primary-bookmaker pricing inputs. */
async function storedPrimarySlipPrices(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], asOf: number):
Promise<Readonly<Record<string, readonly FixturePrice[]>>> {
  const scheduled = records.filter(({ status, forecast }) => status === "scheduled" && forecast?.markets.length);
  const rows = await storedUpcomingOddsRows(tx, scheduled.map(({ fixtureId }) => fixtureId), asOf);
  return Object.fromEntries(records.map(({ fixtureId, forecast, kickoffAt }) => {
    const offers = rows.get(fixtureId);
    if (!forecast || !offers || offers[0]?.kickoff.getTime() !== kickoffAt) return [fixtureId, []];
    const picks = new Map(forecast.markets.map(({ market }) => [market.family, recommendationMarket(market, forecast.recommendation).selection]));
    const groups = new Set(completePriceGroups(offers).map(({ family }) => family));
    const prices = offers.flatMap<FixturePrice>(({ marketKey, selection, basis, priceDecimal, checkedAt, providerUpdatedAt }) => {
      const family = marketKey as MarketFamily;
      const pick = picks.get(family);
      const price = parseDecimalOdds(priceDecimal);
      return price && basis === "bookmaker" && pick && (selection === pick || groups.has(family))
        ? [{ family, selection, basis, price: displayMarketOddsPrice(price.text), retrievedAt: historyTime(checkedAt),
          providerUpdatedAt: providerUpdatedAt === null ? null : historyTime(providerUpdatedAt) }] : [];
    });
    return [fixtureId, prices];
  }));
}

/** Read exact prices for individual published outcomes, including incomplete bookmaker groups. */
export function slipPricesFromBookmakers(record: StoredMatchFeedRecord, current: StoredCurrentBookmakerQuotes,
  families: readonly MarketFamily[] = publicPolicy.markets, total15?: SlipTotal15Forecast,
  additionalGoals?: SlipAdditionalGoalForecast, asOf: number = current.checkedAt): SlipSelectionPrice[] {
  if (current.fixtureId !== record.fixtureId || current.kickoffAt !== record.kickoffAt || record.status !== "scheduled" || !record.forecast) return [];
  if (current.checkedAt > asOf || asOf >= current.kickoffAt || current.provenance) return [];
  const core = new Set(record.forecast.markets.map(({ market }) => market.family).filter(family => families.includes(family)));
  const extensions = new Set<string>(additionalGoals?.markets.map(({ key }) => key));
  // Older stored groups share the receipt clock. Selection-level observations always take precedence.
  const observed = { ...current, bookmakers: current.bookmakers.map(book => ({ ...book, offers: book.offers.map(offer =>
    offer.observedAt === undefined && offer.checkedAt === undefined
      ? { ...offer, observedAt: current.checkedAt, checkedAt: current.checkedAt } : offer) })) };
  return slipOutcomeCatalogue.flatMap(({ marketFamily: family, outcome: selection, marketKey, binding, legacy, line }): SlipSelectionPrice[] => {
    if (!binding || !(legacy ? core.has(legacy.family) : family === "total-goals" && line === 1.5 ? total15 : extensions.has(marketKey))) return [];
    const best = displayQuote(observed, binding, asOf);
    if (!best) return [];
    const { quote } = best;
    if (slipCombinationMarket(family) && (!quote.snapshotId || !quote.receiptId)) return [];
    const price = slipQuoteOddsSchema.safeParse(displayMarketOddsPrice(quote.decimal));
    return price.success ? [{ family, selection, price: price.data, basis: "bookmaker",
      retrievedAt: utcInstantFromEpochMilliseconds(quote.checkedAt), providerUpdatedAt: quote.providerUpdatedAt === null
        ? null : utcInstantFromEpochMilliseconds(quote.providerUpdatedAt),
      bookmaker: { id: quote.bookmakerId, name: quote.bookmakerName } }] : [];
  });
}

type SlipPriceOptions = Readonly<{ enabled?: boolean; primaryBookmakerOnly?: boolean; families?: readonly MarketFamily[];
    total15Forecasts?: Readonly<Record<string, SlipTotal15Forecast>>;
    additionalGoalKeys?: readonly SlipGoalExtensionKey[];
    additionalGoalForecasts?: Readonly<Record<string, SlipAdditionalGoalForecast>>;
}>;

/** Price the published outcomes from exact current bookmaker snapshots. */
export async function storedSlipPricePools(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], asOf: number,
  options: SlipPriceOptions = {}) {
  if (!(options.enabled ?? publicOddsEnabled())) return Object.fromEntries(records.map(({ fixtureId }) => [fixtureId, []]));
  if (options.primaryBookmakerOnly) return storedPrimarySlipPrices(tx, records, asOf);
  const families = options.families ?? publicPolicy.markets;
  const scheduled = records.filter(({ fixtureId, forecast, status }) => status === "scheduled"
    && (options.total15Forecasts?.[fixtureId] || options.additionalGoalForecasts?.[fixtureId] ||
      forecast?.markets.some(({ market }) => families.includes(market.family))));
  const betIds = new Set(launchOddsMapping.filter(({ family }) => families.includes(family)).map(({ betId }) => betId));
  for (const key of options.additionalGoalKeys ?? []) {
    const market = slipGoalExtension(key);
    for (const pick of market?.picks ?? []) {
      const binding = verifiedLocalFeaturedBinding(key, pick);
      if (binding) betIds.add(binding.betId);
    }
  }
  if (options.total15Forecasts) betIds.add(totalsBet.betId);
  const quotes = await storedCurrentBookmakerQuotes(tx, scheduled, asOf, [...betIds]);
  return Object.fromEntries(records.map((record) => {
    const current = quotes.get(record.fixtureId);
    return [record.fixtureId, current ? slipPricesFromBookmakers(record, current, families, options.total15Forecasts?.[record.fixtureId],
      options.additionalGoalForecasts?.[record.fixtureId], asOf) : []];
  }));
}
