import type { InsightResult } from "./match-insights.ts";
import type { MarketCategory } from "./match-view.ts";
import type { MatchDetailResponse } from "./match-detail.ts";
import { getPublicationDeadline } from "./calendar.ts";
import { fullDetailSnapshot } from "./detail-snapshot.ts";
import { marketSelections, type MarketFamily, type MarketSelection } from "./markets.ts";
import { publicPolicy } from "./public-policy.ts";
import { bestPublishedFamily, rankFixtureOutcomes } from "./market-ranking.ts";
import { selectedCardPrice } from "./match-card.ts";
import { selectionOccurred } from "./market-settlement.ts";
import { displayMarketOddsPrice, marketOddsPrice } from "./in-play-odds.ts";
import { bookmakerMarketPrice } from "./bookmaker-odds.ts";
import { forecastExpectedReturn } from "./forecast-value.ts";
import { resultFor } from "./match-insight-presentation.ts";
import { recommendationFamily } from "./recommendation-view.ts";
import { isFeaturedPickSuppressed } from "./fixture-snapshot.ts";
import { preMatchReferenceOddsFreshMs } from "./reference-odds.ts";

/**
 * Pure presentation rules for the match-details screen. Every value is read from the stored
 * applicable revision or stored results; nothing is estimated here.
 */

/** Categories each supported market belongs to; "popular" lists every published family. */
export const marketCategoryMembers: Readonly<Record<MarketCategory, readonly MarketFamily[]>> = Object.freeze({
  popular: publicPolicy.markets,
  results: ["match-result"],
  goals: ["total-goals", "both-teams-to-score"],
  btts: ["both-teams-to-score"],
  "double-chance": ["double-chance"],
  "draw-no-bet": [],
  handicaps: [],
  corners: [],
  cards: [],
  halves: [],
  "correct-score": [],
  "clean-sheets": [],
  specials: [],
});

/** The market row for one family in the applicable revision, or why it is missing. */
export function marketRow(data: MatchDetailResponse, family: MarketFamily) {
  const snapshot = fullDetailSnapshot(data);
  const item = snapshot?.markets.find((entry) => entry.market.family === family) ?? null;
  const reason = (snapshot?.unavailableMarkets ?? data.fixture.unavailableMarkets ?? []).find((entry) => entry.family === family)?.reason ?? "not-published";
  const outcome = item && snapshot ? snapshot.outcomes.find((entry) => entry.family === family && entry.selection === item.market.selection &&
    entry.revisionId === snapshot.revisionId && entry.cycleId === snapshot.cycleId) ?? null : null;
  return { family, item, outcome, reason };
}

export function detailMarketValue(data: MatchDetailResponse, family: MarketFamily): number | null {
  const { fixture } = data, snapshot = fullDetailSnapshot(data);
  if (fixture.status !== "scheduled" || snapshot?.applicability !== "current"
    || fixture.forecast?.revisionId !== snapshot.revisionId || fixture.cycleId !== snapshot.cycleId) return null;
  const market = snapshot.markets.find((entry) => entry.market.family === family)?.market;
  return market ? forecastExpectedReturn(market.selectedProbability,
    marketOddsPrice(fixture.marketOdds?.kind === "pre-match" ? fixture.marketOdds : null, family, market.selection) ??
    bookmakerMarketPrice(data.bookmakerOdds?.kind === "pre-match" ? data.bookmakerOdds : null, family, market.selection)) : null;
}

/** Current public odds for the exact displayed pick; historical publications never inherit live prices. */
export function selectedDetailPrice(data: MatchDetailResponse, family: MarketFamily): string | null {
  const fixture = data.fixture, snapshot = fullDetailSnapshot(data);
  if (!snapshot || (snapshot.applicability !== "current" && snapshot.applicability !== "locked") ||
    fixture.forecast?.revisionId !== snapshot.revisionId || fixture.cycleId !== snapshot.cycleId) return null;
  const item = marketRow(data, family).item;
  if (!item) return null;
  if (fixture.status === "live") return marketOddsPrice(data.inPlayOdds, family, item.market.selection);
  const bookmaker = bookmakerMarketPrice(data.bookmakerOdds, family, item.market.selection);
  const saved = marketOddsPrice(fixture.marketOdds?.kind === "pre-match" ? fixture.marketOdds : null, family, item.market.selection) ??
    (bookmaker ? displayMarketOddsPrice(bookmaker) : null) ?? selectedCardPrice(fixture, family, false)?.price ??
    data.odds?.find((group) => group.family === family)?.selections.find((price) => price.selection === item.market.selection)?.price;
  if (saved) return saved;
  const recovered = bookmakerMarketPrice(data.recoveredBookmakerOdds, family, item.market.selection);
  return recovered ? displayMarketOddsPrice(recovered) : null;
}

/** Use the displayed revision's frozen recommendation or rank its published picks. */
export function featuredFamily(data: MatchDetailResponse): MarketFamily | null {
  if (data.selection === "applicable") {
    if (data.fixture.featuredPrediction !== undefined || data.fixture.status === "scheduled") return currentFeaturedOutcome(data)?.family ?? null;
    if (isFeaturedPickSuppressed(data.fixture)) return null;
    const featured = data.fixture.retrospective?.pick;
    if (featured) return featured.family;
  }
  const snapshot = fullDetailSnapshot(data);
  if (!snapshot) return null;
  const recommended = recommendationFamily(snapshot.recommendation, publicPolicy.markets);
  if (recommended !== undefined) return recommended;
  // The fixture carries applicable-pick prices; the complete detail envelope also covers historical selections.
  const prices = [...(data.fixture.prices ?? []), ...(data.odds ?? []).flatMap((group) => group.selections.map((price) => ({
    family: group.family, selection: price.selection, price: price.price,
  })))];
  return bestPublishedFamily(snapshot.markets, prices);
}

export function currentFeaturedOutcome(data: MatchDetailResponse) {
  const snapshot = fullDetailSnapshot(data);
  const { fixture, asOf, bookmakerOdds } = data;
  if (data.selection !== "applicable") return data.selectedFeaturedPrediction?.pick ?? null;
  if (fixture.featuredPrediction?.odds && (fixture.featuredDecisionFrozen || fixture.featuredPrediction.pricedFallback)) return fixture.featuredPrediction;
  if (isFeaturedPickSuppressed(fixture)) return null;
  if (fixture.retrospective) return fixture.retrospective.pick;
  if (fixture.featuredDecisionFrozen) return fixture.featuredPrediction ?? null;
  if (snapshot?.applicability !== "current" || fixture.status !== "scheduled" || fixture.kickoffAt === null) return null;
  if (fixture.featuredPrediction !== undefined) return fixture.featuredPrediction?.odds ? fixture.featuredPrediction : null;
  if (asOf >= getPublicationDeadline(fixture.kickoffAt)) return null;
  const fresh = ({ checkedAt }: { checkedAt: number }) => checkedAt <= asOf && asOf - checkedAt <= preMatchReferenceOddsFreshMs;
  const books = bookmakerOdds?.fixtureId === fixture.fixtureId && bookmakerOdds.kickoffAt === fixture.kickoffAt && fresh(bookmakerOdds)
    ? bookmakerOdds : null;
  const observation = fixture.marketOdds && fresh(fixture.marketOdds) ? fixture.marketOdds : null;
  return rankFixtureOutcomes(snapshot.markets, data.extendedMarkets?.markets ?? [], books, observation, snapshot.recommendation);
}

export type LiveStanding = "on-track" | "off-track";
/**
 * As it stands: whether a live fixture's current score satisfies the displayed pick. Only the current or locked
 * publication is tracked, never a historical one, and settlement still waits for the verified regulation result.
 */
export function liveStanding(data: MatchDetailResponse, family: MarketFamily): LiveStanding | null {
  const fixture = data.fixture, snapshot = fullDetailSnapshot(data);
  if (fixture.status !== "live" || !fixture.score || !snapshot || (snapshot.applicability !== "current" && snapshot.applicability !== "locked")) return null;
  const item = marketRow(data, family).item;
  if (!item) return null;
  return selectionOccurred(item.market.selection as MarketSelection, fixture.score.home, fixture.score.away) ? "on-track" : "off-track";
}

type ResultSelection = "home-win" | "draw" | "away-win";
/**
 * Match-result chances in home, draw, away order, with the likeliest and least likely outcome. A tie at whole
 * percentages names neither side of it; no published match-result group gives null.
 */
export function resultOutlook(data: MatchDetailResponse) {
  const item = fullDetailSnapshot(data)?.markets.find((entry) => entry.market.family === "match-result");
  if (!item) return null;
  const probabilities = item.market.probabilities as Readonly<Record<string, number>>;
  const chances = (["home-win", "draw", "away-win"] as const).map((selection) => ({ selection, probability: probabilities[selection] ?? 0 }));
  const sorted = [...chances].sort((a, b) => b.probability - a.probability), whole = (index: number) => Math.round(sorted[index]!.probability * 100);
  return {
    chances,
    likeliest: whole(0) > whole(1) ? sorted[0]!.selection as ResultSelection : null,
    least: whole(2) < whole(1) ? sorted[2]!.selection as ResultSelection : null,
  };
}

/** Families visible for a category and search text; search spans every category. */
export function visibleMarkets(category: MarketCategory, search: string, label: (family: MarketFamily) => string): MarketFamily[] {
  const needle = search.normalize("NFC").trim().toLocaleLowerCase();
  if (!needle) return [...marketCategoryMembers[category]];
  return publicPolicy.markets.filter((family) => label(family).toLocaleLowerCase().includes(needle));
}

/** Every outcome of a family in its canonical order with its stored probability. */
export function marketOutcomes(probabilities: Readonly<Record<string, number>>, family: MarketFamily) {
  return (marketSelections[family] as readonly MarketSelection[]).map((selection) => ({ selection, probability: probabilities[selection] ?? null }));
}

/** Mutually exclusive families must sum to one within the market tolerance; double chance overlaps by definition. */
export function exclusiveFamily(family: MarketFamily): boolean {
  return family !== "double-chance";
}

export type FormLetter = "W" | "D" | "L";
/** Chronological (oldest first) W/D/L letters for a team, from newest-first records. */
export function formLetters(records: readonly InsightResult[], teamId: string, count: number): FormLetter[] {
  return records.slice(0, count).map((record) => resultFor(record, teamId)).reverse();
}

/** Goals scored and conceded over newest-first records, and the scored series oldest first for a sparkline. */
export function goalTotals(records: readonly InsightResult[], teamId: string) {
  let scored = 0, conceded = 0;
  const series: number[] = [];
  for (const record of records) {
    const home = record.home.id === teamId;
    const goals = home ? record.homeGoals : record.awayGoals;
    scored += goals; conceded += home ? record.awayGoals : record.homeGoals;
    series.unshift(goals);
  }
  return { scored, conceded, series };
}

/** Stable key for a player within this match: side plus provider player id. */
export function playerKey(team: "home" | "away", id: number): string {
  return `${team}-${id}`;
}
export function parsePlayerKey(value: string | null): { team: "home" | "away"; id: number } | null {
  const match = value?.match(/^(home|away)-([1-9]\d{0,9})$/u);
  return match ? { team: match[1] as "home" | "away", id: Number(match[2]) } : null;
}

/** Position groups for player filters, from provider position codes or names. */
export type PositionGroup = "G" | "D" | "M" | "F";
export function positionGroup(position: string | null): PositionGroup | null {
  const value = position?.trim().toUpperCase() ?? "";
  if (!value) return null;
  if (value === "G" || value.startsWith("GOAL")) return "G";
  if (value === "D" || value.startsWith("DEF")) return "D";
  if (value === "M" || value.startsWith("MID")) return "M";
  if (value === "F" || value.startsWith("ATT") || value.startsWith("FOR")) return "F";
  return null;
}

/** Players arranged by the provider formation grid "row:column"; rows run from goalkeeper forward. */
export function pitchRows<T extends { grid: string | null }>(players: readonly T[]): T[][] | null {
  const placed = players.map((player) => ({ player, cell: player.grid?.match(/^([1-9]\d?):([1-9]\d?)$/u) ?? null }));
  if (placed.length === 0 || placed.some((entry) => entry.cell === null) || new Set(players.map(player => player.grid)).size !== players.length) return null;
  const rows = new Map<number, { column: number; player: T }[]>();
  for (const { player, cell } of placed) {
    const row = Number(cell![1]), column = Number(cell![2]);
    rows.set(row, [...(rows.get(row) ?? []), { column, player }]);
  }
  return [...rows.entries()].sort(([a], [b]) => a - b).map(([, entries]) => entries.sort((a, b) => a.column - b.column).map((entry) => entry.player));
}

/** Rotate the provider's goalkeeper-first formation onto its own half of a horizontal pitch. */
export function horizontalPitchPositions<T extends { grid: string | null }>(players: readonly T[], side: "home" | "away", formation: string | null = null) {
  const rows = pitchRows(players);
  if (!rows || rows.length < 2 || rows[0]?.length !== 1) return null;
  if (formation) {
    if (!/^[1-9](?:\s*[-–−]\s*[1-9]){1,5}$/u.test(formation.trim())) return null;
    const shape = formation.trim().split(/\s*[-–−]\s*/u).map(Number);
    if (shape.length !== rows.length - 1 || shape.some((count, index) => count !== rows[index + 1]!.length)) return null;
  }
  return rows.flatMap((row, line) => row.map((player, column) => {
    const x = 7 + 35 * line / Math.max(1, rows.length - 1);
    const y = 100 * (column + .5) / row.length;
    return { player, x: side === "home" ? x : 100 - x, y: side === "home" ? y : 100 - y };
  }));
}
