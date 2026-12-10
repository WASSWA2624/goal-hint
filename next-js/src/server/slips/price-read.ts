import "server-only";

import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { FixturePrice } from "../../domain/fixture-snapshot.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { MarketFamily } from "../../domain/markets.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { recommendationMarket } from "../../domain/recommendation-view.ts";
import { binaryGoalTotalOddsMapping, launchOddsMapping, launchOddsQuotes } from "../../domain/odds-markets.ts";
import { formatOddsHundredths, parseDecimalOdds } from "../../domain/odds.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { SlipSelectionPrice } from "../../domain/slip-builder.ts";
import { slipBookmakerSchema, slipQuoteOddsSchema } from "../../domain/slip-quote.ts";
import { canonicalSlipOutcome, slipCombinationMarket, slipGoalExtension, total15SlipSelections,
  type SlipGoalExtensionKey, type SlipMarketSelection, type SlipAdditionalGoalForecast, type SlipTotal15Forecast } from "../../domain/slip-markets.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { completePriceGroups, storedUpcomingOddsRows } from "../odds/odds-read.ts";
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
    const prices = offers.flatMap<FixturePrice>(({ marketKey, selection, basis, displayHundredths, checkedAt, providerUpdatedAt }) => {
      const family = marketKey as MarketFamily;
      const pick = picks.get(family);
      return basis === "bookmaker" && pick && (selection === pick || groups.has(family))
        ? [{ family, selection, basis, price: formatOddsHundredths(Number(displayHundredths)), retrievedAt: historyTime(checkedAt),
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
  const forecastMarkets = new Set(record.forecast.markets.map(({ market }) => market.family));
  const mappings = launchOddsMapping.filter(({ family }) => forecastMarkets.has(family) && families.includes(family));
  return current.bookmakers.flatMap((book) => {
    const bookmaker = slipBookmakerSchema.safeParse({ id: book.bookmakerId, name: book.bookmakerName });
    if (!bookmaker.success) return [];
    const identity = bookmaker.data;
    const prices: SlipSelectionPrice[] = mappings.flatMap((mapping) => {
      const bet = book.offers.find(({ betId }) => betId === mapping.betId);
      return launchOddsQuotes(mapping, bet, bet?.betName).flatMap(({ selection, price }) => {
        const decimal = slipQuoteOddsSchema.safeParse(displayMarketOddsPrice(price.text));
        return decimal.success && bet ? [{ family: mapping.family, selection, price: decimal.data, basis: "bookmaker" as const,
          retrievedAt: current.checkedAt, providerUpdatedAt: bet.providerUpdatedAt, bookmaker: identity }] : [];
      });
    });
    function appendGoalPrice(family: SlipSelectionPrice["family"], selection: SlipMarketSelection) {
      const exact = canonicalSlipOutcome(family, selection);
      const binding = exact && verifiedLocalFeaturedBinding(exact.marketKey, exact.pickKey);
      if (!binding) return;
      if (slipCombinationMarket(family)) {
        const inspected = inspectExactLocalFeaturedQuote(book, binding, asOf);
        if (inspected && "quote" in inspected && inspected.quote.checkedAt < current.kickoffAt &&
          inspected.quote.snapshotId && inspected.quote.receiptId) {
          prices.push({ family, selection, price: displayMarketOddsPrice(inspected.price.text), basis: "bookmaker",
            retrievedAt: utcInstantFromEpochMilliseconds(inspected.quote.checkedAt), providerUpdatedAt: inspected.quote.providerUpdatedAt === null
              ? null : utcInstantFromEpochMilliseconds(inspected.quote.providerUpdatedAt), bookmaker: identity });
        }
        return;
      }
      const bets = book.offers.filter(({ betId, betName }) => betId === binding.betId && betName === binding.betName);
      const bet = bets.length === 1 ? bets[0] : undefined;
      const matches = bet?.values.filter(({ label }) => label === binding.label);
      const odds = matches?.length === 1 ? parseDecimalOdds(matches[0]!.odd) : null;
      if (odds && bet) prices.push({ family, selection, price: displayMarketOddsPrice(odds.text), basis: "bookmaker",
        retrievedAt: current.checkedAt, providerUpdatedAt: bet.providerUpdatedAt, bookmaker: identity });
    }
    for (const selection of total15 && families.includes("total-goals") ? total15SlipSelections : []) {
      appendGoalPrice("total-goals", selection);
    }
    for (const { key } of additionalGoals?.markets ?? []) {
      const market = slipGoalExtension(key);
      if (!market) continue;
      for (const selection of market.selections) appendGoalPrice(market.family, selection);
    }
    return prices;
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
  if (!(options.enabled ?? publicPolicy.features.providerOdds)) return Object.fromEntries(records.map(({ fixtureId }) => [fixtureId, []]));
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
