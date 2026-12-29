import "server-only";
import { officialBestPickDecisionVersion } from "../../domain/official-best-pick.ts";

import type { InstantWindow, UtcInstant } from "../../domain/calendar.ts";
import type { FeedQuery } from "../../domain/feed-query.ts";
import { resolveMatchCardPrediction } from "../../domain/match-card.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { completedFixtureStatuses, isCompletedFixtureStatus, type SettlementStatus } from "../../domain/market-settlement.ts";
import { matchesPredictionResult, type PredictionResultFilter } from "../../domain/performance-summary.ts";
import { Prisma } from "../generated/prisma/client.ts";
import type { feedSql } from "./feed-read.ts";
import { displayedFeedResult } from "./feed-result-filter.ts";
import { readMatchesForecastSettlements, type FeaturedSettlementPick } from "./featured-settlement.ts";
import { storedFeedFixtures } from "./fixture-read.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { matchesBaselinePick, readMatchesBaselineForecasts, withMatchesPickPrices } from "./matches-baseline.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";

type DisplayOptions = Readonly<{ query: FeedQuery; asOf: UtcInstant; providerOdds: boolean }>;
type AuditOptions = DisplayOptions & Readonly<{ winnersOnly?: boolean; window: InstantWindow; embargoRunIds: readonly string[]; result?: PredictionResultFilter | undefined }>;
type BaselineTarget = Parameters<typeof readMatchesBaselineForecasts>[1][number];
const batchSize = 100;

async function defaultBaselinePicks(tx: Prisma.TransactionClient, targets: readonly BaselineTarget[], { asOf, query }: DisplayOptions,
  history?: Parameters<typeof readMatchesBaselineForecasts>[3]) {
  const estimates = await readMatchesBaselineForecasts(tx, targets, asOf, history);
  return new Map([...estimates].map(([id, forecast]) => [id, matchesBaselinePick(forecast, query.locale, query.markets)]));
}

/** The default card display and the result audit use the same frozen, published and baseline selection order. */
export async function projectMatchesForecasts(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], options: DisplayOptions,
  withPrices: boolean, history?: Parameters<typeof readMatchesBaselineForecasts>[3]) {
  const { query, asOf, providerOdds } = options;
  const frozenIds = providerOdds ? records.filter(({ status, forecast, cycle }) =>
    forecast && eligibleFrozenFeaturedStatus(status, cycle?.state)).map(({ fixtureId }) => fixtureId) : [];
  const frozen = await readFrozenLocalFeaturedPicks(tx, frozenIds);
  const fallbacks = frozenIds.length ? await readPricedForecastFallbacks(tx, frozenIds.filter((id) => frozen.get(id)?.status !== "priced"),
    asOf, providerOdds, query.locale) : null;
  for (const record of records) {
    const sealed = frozen.get(record.fixtureId);
    const archived = sealed?.status === "priced" ? toFeaturedLocalDecision(sealed, query.locale) : fallbacks?.get(record.fixtureId);
    if (sealed?.version === officialBestPickDecisionVersion && sealed.status === "abstained") record.featuredPrediction = null;
    if (archived) {
      record.featuredPrediction = archived;
      if (sealed) record.featuredDecisionFrozen = true;
    }
  }
  const missing = records.filter((record) => !record.filteredPrediction && !record.featuredPrediction &&
    !record.retrospective && !record.forecast?.markets.length);
  const targets = missing.map(({ fixtureId, competition, kickoffAt, homeTeam, awayTeam }) =>
    ({ fixtureId, competitionId: competition.id, kickoffAt, homeTeamId: homeTeam.id, awayTeamId: awayTeam.id }));
  const predictions = await defaultBaselinePicks(tx, targets, options, history);
  const displayed = withPrices && providerOdds ? await withMatchesPickPrices(tx, predictions, asOf) : predictions;
  for (const record of missing) record.baselinePrediction = displayed.get(record.fixtureId)!;
}

export function matchesCardSelection(record: StoredMatchFeedRecord, query: FeedQuery): FeaturedSettlementPick | null {
  const { featured, prediction, coreFamily, selection } = resolveMatchCardPrediction(record, { publishedMarket: true, markets: query.markets,
    signedIn: true });
  return featured ?? (prediction && selection ? { key: coreFamily, selection } : null);
}

type AuditFixture = BaselineTarget & Readonly<{ kickoffAt: number; kickoff: Date; status: SettlementStatus; hasRevision: boolean | number | bigint }>;
type AuditRow = Omit<AuditFixture, "kickoffAt">;

function keyset(after: AuditRow | undefined) {
  return after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR f.id>${after.fixtureId})` : Prisma.empty;
}

async function resolvedTerminalPicks(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>, rows: readonly AuditFixture[], options: AuditOptions,
  history: NonNullable<Parameters<typeof readMatchesBaselineForecasts>[3]>) {
  const ids = rows.map(({ fixtureId }) => fixtureId);
  if (sql.exactOutcome) {
    if (!ids.length) return new Map<string, FeaturedSettlementPick>();
    // Apply the exact SQL picker to this bounded batch, preserving scope, quote rules and choice order.
    const selected = await tx.$queryRaw<({ fixtureId: string } & FeaturedSettlementPick)[]>(Prisma.sql`
      SELECT STRAIGHT_JOIN f.id AS fixtureId,feedPick.marketKey AS \`key\`,feedPick.selection
      ${sql.joinsForFixtures(ids)} ${sql.searchJoin} WHERE f.id IN (${Prisma.join(ids)}) AND ${sql.where}`);
    return new Map(selected.map(({ fixtureId, key, selection }) => [fixtureId, { key, selection }]));
  }
  const storedIds = rows.filter(({ hasRevision }) => Boolean(hasRevision)).map(({ fixtureId }) => fixtureId);
  const missing = rows.filter(({ hasRevision }) => !hasRevision);
  const [stored, baseline] = await Promise.all([
    storedFeedFixtures(tx, storedIds, false, options.window, options.query.locale, { prices: options.providerOdds,
      preferRecommendation: false, asOf: options.asOf, embargoRunIds: options.embargoRunIds }),
    defaultBaselinePicks(tx, missing, options, history),
  ]);
  await projectMatchesForecasts(tx, stored, options, false, history);
  const picks = new Map<string, FeaturedSettlementPick>([...baseline].map(([id, prediction]) => [id, prediction.pick]));
  for (const record of stored) {
    const selection = matchesCardSelection(record, options.query);
    if (selection) picks.set(record.fixtureId, selection);
  }
  return picks;
}

/** One read-only result audit drives both the full-cohort counts and the result links. */
export async function readMatchesForecastAudit(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>, options: AuditOptions) {
  type History = NonNullable<Parameters<typeof readMatchesBaselineForecasts>[3]>;
  const history: History = new Map();
  const performance = { total: 0, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0, unavailable: 0 };
  const matching: string[] = [], winners: string[] = [];
  let after: AuditRow | undefined;
  for (;;) {
    // Read catalog identities cheaply, then rank selected odds/picks only for this page.
    const cohort: AuditRow[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id AS fixtureId,f.kickoff,f.status,
      s.competitionId,f.homeTeamId,f.awayTeamId,(${sql.displayedSet} IS NOT NULL) AS hasRevision
      ${sql.cohortJoins} ${sql.searchJoin} WHERE ${sql.exactOutcome ? sql.cohortWhere : sql.where}
      ${options.winnersOnly ? Prisma.sql`AND f.status IN (${Prisma.join(completedFixtureStatuses)})` : Prisma.empty}
      ${keyset(after)} ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!cohort.length) break;
    const terminal = cohort.filter(({ status }) => isCompletedFixtureStatus(status));
    const included = sql.exactOutcome ? cohort : terminal;
    const picks = await resolvedTerminalPicks(tx, sql, included.map((row) => ({ ...row, kickoffAt: row.kickoff.getTime() })), options, history);
    const finalPicks = new Map(terminal.flatMap(({ fixtureId }) => {
      const pick = picks.get(fixtureId);
      return pick ? [[fixtureId, pick] as const] : [];
    }));
    const grades = await readMatchesForecastSettlements(tx, finalPicks, options.asOf);
    for (const { fixtureId, status } of cohort) {
      if (sql.exactOutcome && !picks.has(fixtureId)) continue;
      const result = isCompletedFixtureStatus(status) ? displayedFeedResult(grades.get(fixtureId), status === "canceled") : "pending";
      if (options.result && !matchesPredictionResult(result, options.result)) continue;
      if (result === "won") winners.push(fixtureId);
      performance.total++;
      performance[result]++;
      if (options.result) matching.push(fixtureId);
    }
    if (cohort.length < batchSize) break;
    after = cohort.at(-1);
  }
  return { performance, matching, winners };
}

/** Add the same derived outcome to the loaded cards without changing their stored settlement. */
export async function gradeMatchesForecastCards(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], options: DisplayOptions) {
  const picks = new Map(records.flatMap((record) => {
    const pick = isCompletedFixtureStatus(record.status) ? matchesCardSelection(record, options.query) : null;
    return pick ? [[record.fixtureId, pick] as const] : [];
  }));
  const grades = await readMatchesForecastSettlements(tx, picks, options.asOf);
  for (const record of records) {
    const grade = grades.get(record.fixtureId);
    if (grade) record.matchesForecastSettlement = grade.status;
  }
}
