import type { Messages } from "../i18n/messages.ts";
import { exactPredictionPrice } from "./bookmaker-odds.ts";
import { fullDetailSnapshot } from "./detail-snapshot.ts";
import type { FeaturedPrediction } from "./extended-markets.ts";
import { matchesMarketChooserGroupLabel, matchesMarketChooserGroups, matchesMarketPicksForGroup } from "./feed-market-chooser.ts";
import { feedMarketPickIdentity, type FeedMarketGroupId } from "./feed-market-picks.ts";
import { displayMarketOddsPrice, marketOddsPrice } from "./in-play-odds.ts";
import { legacyForecastOutcome } from "./legacy-goal-market-identities.ts";
import type { MatchDetailResponse } from "./match-detail.ts";
import { hasMatchPredictionAccess } from "./match-detail-tabs.ts";
import type { PredictionPriceKind } from "./match-predictions.ts";
import { isMarketFamily, type MarketFamily } from "./markets.ts";
import { groupPredictionMarketOptions, predictionMarketFilterOptions } from "./prediction-market-filter-options.ts";

type MarketPrice = Readonly<{ odds: string | null; oddsKind: PredictionPriceKind | null }>;
type ForecastMarketOutcome = Readonly<{
  id: string; name: string; probability: number; confidence: number | null;
}> & MarketPrice;
type ForecastMarketLine = Readonly<{
  id: string; sourceLabel: string; total: number | null; outcomes: readonly ForecastMarketOutcome[];
}>;
export type ForecastMarketTable = Readonly<{
  id: FeedMarketGroupId; label: string; lines: readonly ForecastMarketLine[];
}>;

const missingOdds: MarketPrice = { odds: null, oddsKind: null };
const price = (odds: string, oddsKind: PredictionPriceKind): MarketPrice => ({ odds: displayMarketOddsPrice(odds), oddsKind });
const outcomeKey = (marketKey: string, pickKey: string) => `${marketKey}~${pickKey}`;

function displayPickIdentity(pick: Pick<FeaturedPrediction, "key" | "selection">) {
  return feedMarketPickIdentity(isMarketFamily(pick.key) ? `${pick.key}:${pick.selection}` : outcomeKey(pick.key, pick.selection));
}

function publishedPrice(data: MatchDetailResponse, marketKey: string, pickKey: string): MarketPrice {
  const { fixture, snapshot, extendedOdds } = data;
  // The unbound current price groups must never decorate an archived forecast revision.
  if (data.selection !== "applicable" || (snapshot?.applicability !== "current" && snapshot?.applicability !== "locked")) return missingOdds;
  const legacy = legacyForecastOutcome(marketKey, pickKey);
  const live = legacy && marketOddsPrice(data.inPlayOdds, legacy.family, legacy.selection);
  if (live) return price(live, "in-play");
  const extended = extendedOdds?.marketKey === marketKey && extendedOdds.selections.find(offer => offer.selection === pickKey);
  if (extended) return price(extended.price, extendedOdds.kind);
  const quoted = exactPredictionPrice(data.bookmakerOdds, marketKey, pickKey);
  if (quoted && data.bookmakerOdds) return price(quoted, data.bookmakerOdds.kind);
  if (legacy && fixture.status === "scheduled") {
    const observed = marketOddsPrice(fixture.marketOdds?.kind === "pre-match" ? fixture.marketOdds : null, legacy.family, legacy.selection);
    const group = data.odds?.find(item => item.family === legacy.family);
    const saved = fixture.prices.find(item => item.family === legacy.family && item.selection === legacy.selection && !item.recovery)?.price;
    const preMatch = observed ?? saved ?? group?.selections.find(offer => offer.selection === legacy.selection)?.price;
    if (preMatch) return price(preMatch, "pre-match");
  }
  const recovered = exactPredictionPrice(data.recoveredBookmakerOdds, marketKey, pickKey);
  if (recovered) return price(recovered, "historical-pre-match");
  const savedRecovery = legacy && fixture.prices.find(item => item.family === legacy.family && item.selection === legacy.selection &&
    item.recovery?.kickoffAt === fixture.kickoffAt);
  return savedRecovery ? price(savedRecovery.price, "historical-pre-match") : missingOdds;
}

/** Use the Matches filter's full-time catalogue and read values from the authorized detail response. */
export function forecastMarketTables(data: MatchDetailResponse, messages: Messages): readonly ForecastMarketTable[] {
  if ("gated" in data.history || !hasMatchPredictionAccess(data)) return [];

  const snapshot = fullDetailSnapshot(data);
  const exact = new Map(data.exactPicks?.map(pick => [outcomeKey(pick.marketKey, pick.pickKey), pick]));
  const legacy = new Map(snapshot?.markets.map(({ market }) => [market.family, market.probabilities as Readonly<Record<string, number>>]));
  const extended = new Map(data.extendedMarkets?.markets.filter(market => market.source !== "market-implied").map(market => [market.key, market]));
  // A replay without an underlying publication can supply its own recorded selections. Do not mix the two forecasts.
  const replay = data.selection === "applicable" && !snapshot ? data.retrospectiveMarkets : null;
  const replayPicks = new Map(replay?.flatMap(pick => {
    const identity = displayPickIdentity(pick);
    return identity ? [[identity.id, pick] as const] : [];
  }));
  const featured = data.selection === "applicable" ? data.fixture.featuredPrediction : data.selectedFeaturedPrediction?.pick;
  const featuredIdentity = featured?.featuredQuote ? displayPickIdentity(featured) : null;
  const tables = matchesMarketChooserGroups.map(group => {
    const options = predictionMarketFilterOptions(messages, matchesMarketPicksForGroup(group));
    const lines = groupPredictionMarketOptions(options).flatMap((line): ForecastMarketLine[] => {
      const { marketKey, definition, line: threshold } = line[0]!;
      const market = extended.get(marketKey);
      const total = definition.selections[0]?.rule.kind === "total" ? threshold : null;
      const orderedChoices = total === null ? line : [...line].sort((a, b) => Number(a.direction === "over") - Number(b.direction === "over"));
      const exactForLine = (selectionOrder: number) => exact.get(outcomeKey(marketKey, definition.selections[selectionOrder]!.key));
      const hasExactEstimate = line.some(({ selectionOrder }) => exactForLine(selectionOrder)?.status === "estimated");
      const outcomes = orderedChoices.flatMap(({ id, selectionOrder, label: name }): ForecastMarketOutcome[] => {
        const { key: pickKey } = definition.selections[selectionOrder]!;
        if (replay) {
          const pick = replayPicks.get(id);
          if (!pick) return [];
          return [{ id, name, probability: pick.probability, confidence: pick.confidence ?? null,
            ...(pick.historicalOdds && pick.odds ? price(pick.odds, "historical-pre-match") : missingOdds) }];
        }
        const choice = exactForLine(selectionOrder);
        // Keep a market line on one forecast source, even when an older response has only some exact choices.
        if (choice?.status === "unavailable" || (!choice && hasExactEstimate)) return [];
        const alias = legacyForecastOutcome(marketKey, pickKey);
        const probability = choice?.probability ?? (alias ? legacy.get(alias.family)?.[alias.selection] : undefined)
          ?? market?.selections.find(selection => selection.key === pickKey)?.probability;
        if (probability === undefined) return [];

        const featuredChoice = id === featuredIdentity?.id ? featured : null;
        const odds = featuredChoice?.odds ? price(featuredChoice.odds, "pre-match") : publishedPrice(data, marketKey, pickKey);
        return [{ id, name, probability, confidence: choice?.confidence ?? null, ...odds }];
      });
      return outcomes.length ? [{ id: marketKey, sourceLabel: definition.label, total, outcomes }] : [];
    });
    return { id: group, label: matchesMarketChooserGroupLabel(messages, group), lines };
  });
  return tables.some(({ lines }) => lines.length) ? tables : [];
}

/** Older detail links selected a legacy market or searched for the exact saved display name. */
export function forecastMarketTarget(tables: readonly ForecastMarketTable[], market: MarketFamily | null, query: string): FeedMarketGroupId | null {
  if (market) return tables.find(table => table.id === market)?.id ?? null;
  const normalize = (label: string) => label.normalize("NFC").trim().toLowerCase();
  const target = normalize(query);
  return target ? tables.find(table => [table.id, table.label].some(label => normalize(label) === target) ||
    table.lines.some(line => [line.id, line.sourceLabel].some(label => normalize(label) === target)))?.id ?? null : null;
}
