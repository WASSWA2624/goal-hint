import "server-only";

import { type SettlementStatus } from "../../domain/market-settlement.ts";
import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { FeaturedPrediction } from "../../domain/extended-markets.ts";
import { isOfficialBestPickDecision, officialBestPickDecisionVersions } from "../../domain/official-best-pick.ts";
import { matchesPredictionResult, type PredictionResult, type PredictionResultFilter } from "../../domain/performance-summary.ts";
import type { GoalSettlement } from "../../domain/score-distribution-markets.ts";
import { publicCacheRules } from "../cache/public-cache.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { readFeaturedSettlements, type FeaturedSettlementPick } from "./featured-settlement.ts";
import { MatchFeedError } from "./feed-error.ts";
import { feedPerformanceCacheKey, readFeedPerformance, restrictFeedResultSql, type FeedResultOverrides } from "./feed-performance.ts";
import type { feedSql } from "./feed-read.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";
import { readUpcomingFeaturedOutcomes } from "./upcoming-featured-pick.ts";

export { adjustPerformanceAvailability } from "./feed-performance.ts";

type Result = PredictionResult | "unavailable";
type OutcomeRow = { id: string; kickoff: Date; cycleState: string | null; fixtureStatus: SettlementStatus; legacyAvailable: unknown; visibleRevision: string | null;
  marketKey: string | null; selection: string | null };
type MembershipOptions = Readonly<{ publishedForecasts: boolean; useDefaultFeatured: boolean; includeSettlements?: boolean }>;
type MembershipSnapshot = Readonly<{ database: DatabaseRuntime; version: string; locale: string; providerOdds: boolean }>;
type CompletedMembership = Readonly<{ overrides: FeedResultOverrides; expiresAt: number }>;
const maximumMembershipCohorts = 16, maximumMembershipOverrides = 2_000;
const processState = globalThis as typeof globalThis & { goalHintFeedMembership?: WeakMap<DatabaseRuntime, Map<string, CompletedMembership>> };

export function displayedFeedResult(settlement: GoalSettlement | undefined, canceled: boolean): Result {
  switch (settlement?.status) {
    case "correct":
    case "half-win": return "won";
    case "incorrect":
    case "half-loss": return "lost";
    case "push": return "void";
    case "void": return canceled ? "cancelled" : "void";
    case "pending": return "pending";
    default: return "unavailable";
  }
}

function initialFeedOutcome(cycleState: string | null, status: string): PredictionResult {
  return cycleState === "void" ? status === "canceled" ? "cancelled" : "void" : "pending";
}

/** The version comes from the caller's open read snapshot. Reuse only completed
 * audits for that exact source and effective SQL cohort. */
export async function readFeedResultOverrides(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  options: MembershipOptions, snapshot?: MembershipSnapshot): Promise<FeedResultOverrides> {
  if (!snapshot || !options.publishedForecasts || !options.useDefaultFeatured || options.includeSettlements === false) {
    return readFeedMembership(tx, sql, options);
  }
  const runtimes = processState.goalHintFeedMembership ??= new WeakMap();
  let cohorts = runtimes.get(snapshot.database);
  if (!cohorts) runtimes.set(snapshot.database, cohorts = new Map());
  const key = evidenceFingerprint({ version: snapshot.version, cohort: feedPerformanceCacheKey(sql, snapshot.locale, snapshot.providerOdds) });
  const expiresAt = performance.now() + publicCacheRules.todayFeedSummaryMs;
  const accepted = cohorts.get(key);
  if (accepted && performance.now() < accepted.expiresAt) return accepted.overrides;
  const overrides = await readFeedMembership(tx, sql, options);
  if (overrides.size <= maximumMembershipOverrides && performance.now() < expiresAt) {
    if (!cohorts.has(key) && cohorts.size >= maximumMembershipCohorts) cohorts.delete(cohorts.keys().next().value!);
    cohorts.set(key, { overrides, expiresAt });
  }
  return overrides;
}

/** Match the default frozen selection or the exact search pick before pagination. */
async function readFeedMembership(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  options: MembershipOptions): Promise<FeedResultOverrides> {
  const overrides = new Map<string, { baseline: Result; result: Result; hasPrediction: boolean }>();
  const defaults = options.publishedForecasts && options.useDefaultFeatured;
  if (!defaults && (!sql.projectPick || options.useDefaultFeatured)) return overrides;
  const eligible = defaults ? sql.hasStoredForecastAttempt : sql.displayUsesProjection;
  let after: Pick<OutcomeRow, "id" | "kickoff"> | null = null;
  for (;;) {
    const rows: OutcomeRow[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,c.state AS cycleState,f.status AS fixtureStatus,
      IF(${sql.pickAvailable},TRUE,FALSE) AS legacyAvailable, ${sql.displayedSet} AS visibleRevision,
      ${defaults ? Prisma.sql`NULL AS marketKey,NULL AS selection` : Prisma.sql`feedPick.marketKey,feedPick.selection`}
      ${sql.countJoins} ${sql.searchJoin} WHERE ${sql.where} AND f.kickoff IS NOT NULL AND ${eligible}
      ${after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR f.id>${after.id})` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT 500`);
    if (!rows.length) break;
    const frozen = defaults ? await readFrozenLocalFeaturedPicks(tx, rows.filter(({ cycleState, visibleRevision }) => cycleState !== "open" && visibleRevision !== null)
      .map(({ id }) => id)) : null;
    const picks = new Map<string, FeaturedSettlementPick>();
    for (const row of rows) {
      if (!(row.kickoff instanceof Date) || overrides.has(row.id)) throw new MatchFeedError("unavailable");
      const frozenPick = frozen?.get(row.id);
      const shown = defaults ? frozenPick?.status === "priced" ? frozenPick : null
        : row.marketKey !== null && row.selection !== null ? { marketKey: row.marketKey, selection: row.selection } : null;
      if (shown) picks.set(row.id, { key: shown.marketKey, selection: shown.selection });
    }
    const settlements = options.includeSettlements === false ? null : await readFeaturedSettlements(tx, picks);
    for (const row of rows) {
      const hasPrediction = picks.has(row.id);
      const initial = initialFeedOutcome(row.cycleState, row.fixtureStatus);
      const awaitingOfficial = defaults && !hasPrediction && (row.fixtureStatus === "scheduled" || row.fixtureStatus === "live");
      const result = awaitingOfficial ? "pending" : settlements ? displayedFeedResult(settlements.get(row.id), row.fixtureStatus === "canceled")
        : hasPrediction ? initial : "unavailable";
      overrides.set(row.id, { baseline: row.legacyAvailable ? initial : "unavailable", result, hasPrediction });
    }
    if (rows.length < 500) break;
    after = rows.at(-1)!;
  }
  return overrides;
}

export function resultOverridesFor(overrides: FeedResultOverrides, result: PredictionResultFilter | null | undefined): FeedResultOverrides {
  return result ? new Map([...overrides].filter(([, outcome]) => matchesPredictionResult(outcome.result, result))) : overrides;
}

type FeaturedMembership = Readonly<{ pick: FeaturedPrediction; frozen: boolean; status: SettlementStatus }>;
type OfficialFeedSelection = Readonly<{ pick: FeaturedPrediction; frozen: boolean; result: Result }>;

async function readFeaturedMembership(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  asOf: number, oddsPermitted: boolean, locale: string, officialOnly: boolean): Promise<ReadonlyMap<string, FeaturedMembership>> {
  const picks = new Map<string, FeaturedMembership>();
  if (!oddsPermitted && !officialOnly) return picks;
  type Row = { id: string; kickoff: Date; status: SettlementStatus; cycleId: string; state: string; revisionId: string; publishedAt: Date };
  const from = officialOnly ? sql.countJoins : Prisma.sql`${sql.cohortJoins} JOIN PredictionSet rp ON rp.id=${sql.displayedSet}`;
  const scope = officialOnly ? sql.where : sql.cohortWhere;
  const pricedOfficial = officialOnly ? Prisma.sql`AND rp.id IS NOT NULL AND (
    (c.state='open' AND f.status='scheduled' AND EXISTS (
      SELECT 1 FROM OfficialBestPickRevision official WHERE official.revisionId=rp.id AND official.status='priced'
        AND official.decidedAt<=${new Date(asOf)}))
    OR (c.state IN ('closed','void') AND EXISTS (
      SELECT 1 FROM PredictionCycleOperation decision WHERE decision.cycleId=c.id AND decision.fixtureId=f.id
        AND decision.kind='close' AND decision.revisionId=rp.id AND decision.revisionId=c.lockedSetId
        AND JSON_VALUE(decision.featuredDecisionJson,'$.decision.status')='priced'
        AND JSON_VALUE(decision.featuredDecisionJson,'$.decision.version') IN (${Prisma.join(officialBestPickDecisionVersions)}))))`
    : Prisma.sql`AND (c.state IN ('closed','void') OR c.state='open' AND f.status='scheduled')`;
  let after: Pick<Row, "id" | "kickoff"> | undefined;
  const batchSize = 100;
  for (;;) {
    const rows: Row[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,f.status,c.id AS cycleId,c.state,
      rp.id AS revisionId,rp.publishedAt
      ${from} ${sql.searchJoin} WHERE ${scope} ${pricedOfficial}
      ${after ? Prisma.sql`AND f.kickoff>=${after.kickoff} AND (f.kickoff>${after.kickoff} OR f.id>${after.id})` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (!rows.length) break;
    const open = rows.filter(({ state }) => state === "open");
    const archived = rows.filter(({ status, state }) => eligibleFrozenFeaturedStatus(status, state));
    const [current, frozen] = await Promise.all([
      readUpcomingFeaturedOutcomes(tx, open.map(({ id, kickoff, status, cycleId, state, revisionId, publishedAt }) => ({
        fixtureId: id, kickoffAt: utcInstantFromEpochMilliseconds(kickoff.getTime()), status, cycleId, cycle: { state },
        forecast: { revisionId, publishedAt: publishedAt.getTime() },
      })), asOf, oddsPermitted, locale, !officialOnly),
      readFrozenLocalFeaturedPicks(tx, archived.map(({ id }) => id)),
    ]);
    for (const [id, pick] of current) picks.set(id, { pick, frozen: false, status: "scheduled" });
    for (const { id, status } of archived) {
      const decision = frozen.get(id);
      const pick = decision?.status === "priced" && (!officialOnly || isOfficialBestPickDecision(decision))
        ? toFeaturedLocalDecision(decision, locale) : null;
      if (pick) picks.set(id, { pick, frozen: true, status });
    }
    if (!officialOnly) {
      const fallbacks = await readPricedForecastFallbacks(tx, archived.filter(({ id }) => !picks.has(id)).map(({ id }) => id),
        asOf, oddsPermitted, locale);
      for (const { id, status } of archived) {
        const pick = fallbacks.get(id);
        if (pick) picks.set(id, { pick, frozen: true, status });
      }
    }
    if (rows.length < batchSize) break;
    after = rows.at(-1)!;
  }
  return picks;
}

/** Predictions-only membership uses the exact display choice before count and pagination. */
export async function readPricedDisplayMembership(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  asOf: number, oddsPermitted: boolean, locale: string): Promise<ReadonlyMap<string, FeaturedPrediction>> {
  const choices = await readFeaturedMembership(tx, sql, asOf, oddsPermitted, locale, false);
  return new Map([...choices].map(([id, { pick }]) => [id, pick]));
}

/** Keep current official choices provisional and grade only the exact frozen official choice. */
export async function readOfficialFeedMembership(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>,
  asOf: number, oddsPermitted: boolean, locale: string, includeSettlements = true): Promise<ReadonlyMap<string, OfficialFeedSelection>> {
  const choices = await readFeaturedMembership(tx, sql, asOf, oddsPermitted, locale, true);
  const graded = new Map<string, Result>();
  const frozen = includeSettlements ? [...choices].filter(([, choice]) => choice.frozen) : [];
  for (let index = 0; index < frozen.length; index += 500) {
    const batch = frozen.slice(index, index + 500);
    const settlements = await readFeaturedSettlements(tx, new Map(batch.map(([id, { pick }]) => [id, pick])));
    for (const [id, { status }] of batch) graded.set(id, displayedFeedResult(settlements.get(id), status === "canceled"));
  }
  return new Map([...choices].map(([id, { pick, frozen }]) => [id, { pick, frozen, result: graded.get(id) ?? "pending" }]));
}

/** Resolve membership from the same selected-pick audit as the summary, before count and pagination.
 * Open or corrected settlements stay pending. Scores/status alone never manufacture a win or loss. */
export async function filterFeedResult(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>, result: PredictionResultFilter,
  audit = readFeedPerformance, overrides: FeedResultOverrides = new Map()) {
  const legacy = restrictFeedResultSql(sql, [...overrides.keys()], false);
  const outcomes = new Map<string, PredictionResult>();
  let after: { id: string; kickoff: Date } | null = null;
  for (;;) {
    const rows: { id: string; kickoff: Date; cycleState: string; fixtureStatus: string }[] = await tx.$queryRaw(Prisma.sql`
      SELECT STRAIGHT_JOIN f.id,f.kickoff,c.state AS cycleState,f.status AS fixtureStatus
      ${legacy.countJoins} ${legacy.searchJoin} WHERE ${legacy.where} AND ${legacy.pickAvailable}
      ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT 500`);
    for (const row of rows) {
      if (!(row.kickoff instanceof Date) || outcomes.has(row.id)) throw new MatchFeedError("unavailable");
      outcomes.set(row.id, initialFeedOutcome(row.cycleState, row.fixtureStatus));
    }
    if (rows.length < 500) break;
    after = rows.at(-1)!;
  }
  const counts = { total: outcomes.size, available: outcomes.size, void: 0, cancelled: 0 };
  for (const outcome of outcomes.values()) {
    if (outcome === "void" || outcome === "cancelled") counts[outcome]++;
  }
  await audit(tx, legacy, counts, undefined, (id, outcome) => {
    if (!outcomes.has(id)) throw new MatchFeedError("unavailable");
    outcomes.set(id, outcome);
  });
  const ids = [
    ...[...outcomes].flatMap(([id, outcome]) => matchesPredictionResult(outcome, result) ? [id] : []),
    ...[...overrides].flatMap(([id, outcome]) => matchesPredictionResult(outcome.result, result) ? [id] : []),
  ];
  return restrictFeedResultSql(sql, ids, true);
}
