import "server-only";
import { kickoffTimeWindows } from "../../domain/kickoff-time.ts";
import { kickoffPriority } from "../../domain/kickoff-priority.ts";
import { completedFixtureStatuses, playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";

import { addReportingDays, createPredictionWindow, kickoffReportingRange, validateReportingDateRange, type PredictionWindow, type ReportingDateRange, type ReportingDate, type UtcInstant } from "../../domain/calendar.ts";
import { getDayBoundsInTimeZone } from "../../domain/device-calendar.ts";
import { filtersPublishedFeedOutcomes, isAnyMarkets, isAnyProbability, probabilityFraction, isRollingMatchDay, resolveFeedDates, type FeedQuery } from "../../domain/feed-query.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { StoredMatchFeedResponse } from "../../domain/match-feed.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { catalogScopeKey, parseCatalogImportRequest } from "../football/catalog-input.ts";
import { minimumFixturePrice } from "../odds/odds-read.ts";
import { selectionRunWindow, storedSelectionManifest } from "../selection/selection-read.ts";
import { MatchFeedError } from "./feed-error.ts";
import { feedFixtureMembership } from "./feed-performance.ts";
import type { FeedSearch } from "./feed-search.ts";
import { feedSelectedPickJoin, selectedFeedPickColumns, verifiedProjectedOdds, type FeedSelectedPick } from "./feed-selected-picks.ts";
import type { FeedAutomaticPick } from "./feed-automatic-picks.ts";
import type { FeedManualQuote } from "./feed-manual-quotes.ts";
import { searchesPredictionOutcomes } from "./default-featured-scope.ts";
import { forecastRunVisible, visibleForecastSetSql } from "./forecast-embargo.ts";
export { exactLegacyFeedPickSource, exactExtendedFeedPickSource } from "./feed-selected-picks.ts";

type Tx = Prisma.TransactionClient;
type SupplementalForecast = Readonly<{ id: string; kickoff: Date; activeCycleId: string; externalId: bigint; revisionId: string;
  indexed: number | bigint | boolean }>;
type SupplementalForecastScope = Readonly<{ officialIds: readonly string[]; fixtures: readonly SupplementalForecast[] | null }>;
export type SupplementalForecastPick = FeedSelectedPick & Readonly<{ id: string }>;
const maximumInlineForecastFixtures = 8_000;

/** Pin visible revisions in one indexed read before expanding their exact forecast outcomes. */
export async function readSupplementalForecastScope(tx: Tx, sql: ReturnType<typeof feedSql>,
  officialIds: readonly string[]): Promise<SupplementalForecastScope> {
  const fixtures = await tx.$queryRaw<SupplementalForecast[]>(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff,f.activeCycleId,f.externalId,
    ${sql.displayedSet} AS revisionId,EXISTS (SELECT 1 FROM FixturePickPrediction existing FORCE INDEX (FixturePickPrediction_revision_key)
      WHERE existing.revisionId=${sql.displayedSet}) AS indexed ${sql.cohortJoins} ${sql.searchJoin}
    WHERE ${sql.cohortWhere} AND ${sql.displayedSet} IS NOT NULL
      ${officialIds.length ? Prisma.sql`AND ${feedFixtureMembership(officialIds, false)}` : Prisma.empty}
    LIMIT ${maximumInlineForecastFixtures + 1}`);
  return { officialIds, fixtures: fixtures.length > maximumInlineForecastFixtures ? null : fixtures };
}

/** Resolve one matching Local Engine outcome for each pinned supplemental fixture. */
export async function readSupplementalForecastPicks(tx: Tx, query: FeedQuery, fixtures: readonly SupplementalForecast[],
  providerOdds: boolean, automatic: readonly FeedAutomaticPick[], manual: readonly FeedManualQuote[], asOf: number) {
  const selected: SupplementalForecastPick[] = [];
  const partitions = { indexed: fixtures.filter(({ indexed }) => Boolean(indexed)), legacy: fixtures.filter(({ indexed }) => !indexed) };
  for (const source of ["indexed", "legacy"] as const) {
    const partition = partitions[source], batchSize = source === "indexed" ? 160 : 40;
    for (let offset = 0; offset < partition.length; offset += batchSize) {
      const batch = partition.slice(offset, offset + batchSize), ids = new Set(batch.map(({ id }) => id));
      const cohort = inlineForecastCohort(batch);
      const projection = feedSelectedPickJoin(query, Prisma.sql`f.revisionId`, false, providerOdds, true,
        automatic.filter(({ fixtureId }) => ids.has(fixtureId)), manual.filter(({ fixtureId }) => ids.has(fixtureId)),
        providerOdds ? asOf : undefined, source);
      selected.push(...await tx.$queryRaw<SupplementalForecastPick[]>(Prisma.sql`SELECT STRAIGHT_JOIN f.id,${selectedFeedPickColumns}
        ${cohort} ${projection.join(cohort, Prisma.sql`TRUE`)} WHERE feedPick.marketKey IS NOT NULL AND feedPick.selection IS NOT NULL`));
    }
  }
  return selected;
}

function inlineForecastCohort(fixtures: readonly SupplementalForecast[]) {
  return Prisma.sql`FROM JSON_TABLE(${JSON.stringify(fixtures.map(({ id, kickoff, activeCycleId, externalId, revisionId }) =>
    [id, kickoff.toISOString().slice(0, -1).replace("T", " "), activeCycleId, String(externalId), revisionId]))},'$[*]' COLUMNS (
      id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[0]', kickoff DATETIME(3) PATH '$[1]',
      activeCycleId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[2]', externalId BIGINT UNSIGNED PATH '$[3]',
      revisionId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[4]')) f`;
}

/** Shared indexed fixture cohort; aliases f/l/c denote fixture, competition and applicable cycle. */
export function publicFixtureScope(competitionIds: readonly number[], completedOnly = false, embargoRunIds: readonly string[] = []) {
  const configuredCompetition = competitionIds.length ? Prisma.sql`EXISTS (SELECT 1 FROM FootballCompetitionProvider cp
    WHERE cp.competitionId=l.id AND cp.provider='api-football' AND cp.externalId IN (${Prisma.join(competitionIds)}))` : Prisma.sql`FALSE`;
  return Prisma.sql`f.provider='api-football' AND (${configuredCompetition}
      OR (c.state IN ('closed','void') AND (${visibleForecastSetSql(Prisma.sql`c.lockedSetId`, embargoRunIds)} IS NOT NULL
        OR ${visibleForecastSetSql(Prisma.sql`c.currentSetId`, embargoRunIds)} IS NOT NULL))
      OR (c.state='void' AND EXISTS (SELECT 1 FROM PredictionSet p WHERE p.cycleId=c.id
        AND ${forecastRunVisible(Prisma.sql`p.runId`, embargoRunIds)})))
      ${completedOnly ? Prisma.sql`AND f.status IN (${Prisma.join(completedFixtureStatuses)})` : Prisma.empty}`;
}
type MatchFeedRange = ReportingDateRange & Readonly<{ overnight?: { cutoff: Date; observedAt: Date } }>;

export function resolveMatchFeedCohort(query: FeedQuery, today: ReportingDate, asOf: UtcInstant) {
  const nominal: MatchFeedRange = resolveFeedDates(query, today);
  if (!isRollingMatchDay(query) || asOf >= nominal.window.startInclusive) return { nominal, range: nominal };
  const previous = kickoffReportingRange(validateReportingDateRange(addReportingDays(today, -1), addReportingDays(today, -1), 1));
  const range: MatchFeedRange = { ...nominal, window: { ...nominal.window, startInclusive: previous.window.startInclusive },
    overnight: { cutoff: new Date(nominal.window.startInclusive), observedAt: new Date(asOf) } };
  return { nominal, range };
}

export function publicFixtureCohortScope(range: ReportingDateRange, competitionIds: readonly number[], completedOnly = false,
  embargoRunIds: readonly string[] = []) {
  return Prisma.sql`${publicFixtureScope(competitionIds, completedOnly, embargoRunIds)} AND f.kickoff>=${new Date(range.window.startInclusive)} AND f.kickoff<${new Date(range.window.endExclusive)}`;
}

/** Apply the same fixture filters to either the current kickoff or a stored occurrence. */
function feedFixtureFilters(query: FeedQuery, range: MatchFeedRange, competitionIds: readonly number[], completedOnly: boolean,
  embargoRunIds: readonly string[], kickoff: Prisma.Sql, status: Prisma.Sql) {
  const timeWindows = query.time ? kickoffTimeWindows(range, query.time) : null;
  const days = query.time ? kickoffTimeWindows(range, { ...query.time, from: "00:00", to: "23:59" }) : null;
  const inWindows = (windows: readonly { start: number; end: number }[]) => windows.length
    ? Prisma.sql`(${Prisma.join(windows.map((window) => Prisma.sql`(${kickoff}>=${new Date(window.start)} AND ${kickoff}<${new Date(window.end)})`), " OR ")})`
    : Prisma.sql`FALSE`;
  const dateWindow = days ? inWindows(days) : inWindows([{ start: range.window.startInclusive, end: range.window.endExclusive }]);
  const scope = Prisma.sql`${publicFixtureScope(competitionIds, false, embargoRunIds)} AND ${dateWindow}
    ${range.overnight ? Prisma.sql`AND (${kickoff}>=${range.overnight.cutoff} OR ${status}='live'
      OR (${status}='scheduled' AND ${kickoff}>${range.overnight.observedAt}))` : Prisma.empty}
    ${completedOnly ? Prisma.sql`AND ${status} IN (${Prisma.join(completedFixtureStatuses)})` : Prisma.empty}`;
  const filters = [scope];
  if (timeWindows) filters.push(inWindows(timeWindows));
  if (query.leagues.length > 0) filters.push(Prisma.sql`l.id IN (${Prisma.join(query.leagues)})`);
  if (query.countries.length > 0) filters.push(Prisma.sql`l.country IN (${Prisma.join(query.countries)})`);
  if (query.status !== "all") filters.push(query.status === "finished"
    ? Prisma.sql`${status} IN (${Prisma.join(playedFinalFixtureStatuses)})` : Prisma.sql`${status}=${query.status}`);
  return { scope, filters };
}
/** Fixture f is supplied by the caller; these aliases are shared by feed and market inventory. */
export const feedFixtureRelations = Prisma.sql`JOIN FootballSeason s ON s.id=f.seasonId JOIN FootballCompetition l ON l.id=s.competitionId
  LEFT JOIN PredictionCycle c ON c.id=f.activeCycleId AND c.fixtureId=f.id`;
/** Displayed revision for the applicable cycle: current while open, locked when closed, latest retained when void. */
export const displayedSet = Prisma.sql`CASE
      WHEN c.state='open' THEN c.currentSetId WHEN c.state='closed' THEN c.lockedSetId
      WHEN c.state='void' THEN COALESCE(c.lockedSetId,c.currentSetId,
        (SELECT p.id FROM PredictionSet p WHERE p.cycleId=c.id ORDER BY p.cycleRevision DESC LIMIT 1)) END`;

const archivedFixtureStatuses = [...completedFixtureStatuses, "postponed"] as const;
export function historicalFeedCutoff(query: FeedQuery, range: ReportingDateRange, today: ReportingDate): UtcInstant | null {
  if (range.startDate >= today || query.picks === "only" || searchesPredictionOutcomes(query)) return null;
  return getDayBoundsInTimeZone(today, query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone).startInclusive;
}

/** Use observed football progress before kickoff or ID tie-breaks, never the wall clock. */
function liveProgressOrder(status: Prisma.Sql): Prisma.Sql {
  const elapsed = Prisma.sql`CASE WHEN f.elapsedMinutes BETWEEN 0 AND 200 THEN f.elapsedMinutes END`;
  const phase = Prisma.sql`CASE f.providerStatus
    WHEN 'P' THEN 7 WHEN 'ET' THEN 6 WHEN 'BT' THEN 5 WHEN '2H' THEN 4
    WHEN 'HT' THEN 3 WHEN '1H' THEN 2 WHEN 'INT' THEN 0 WHEN 'SUSP' THEN 0
    ELSE CASE WHEN ${elapsed}>45 THEN 4 WHEN ${elapsed}>=0 THEN 2 ELSE 1 END END`;
  const running = Prisma.sql`${status}='live' AND COALESCE(f.providerStatus,'LIVE') NOT IN ('P','BT','HT','INT','SUSP')`;
  // Stoppage is stored in the current result body. Ignore an older result if
  // the catalog has already advanced to a different minute or provider phase.
  const stoppage = Prisma.sql`(SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.stoppageMinutes')) AS SIGNED)
    FROM FixtureResultState rs JOIN FixtureResult r ON r.id=rs.resultId AND r.fixtureId=rs.fixtureId
    WHERE rs.fixtureId=f.id AND r.status='live' AND JSON_EXTRACT(r.body,'$.elapsedMinutes')=f.elapsedMinutes
      AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.body,'$.providerStatus')),'null'),'LIVE')=COALESCE(f.providerStatus,'LIVE'))`;
  return Prisma.sql`CASE WHEN ${status}='live' THEN ${phase} END DESC,
    CASE WHEN ${running} THEN ${elapsed} END DESC,
    CASE WHEN ${running} AND ${elapsed} IS NOT NULL THEN COALESCE(${stoppage},0) END DESC`;
}

type FeedSearchTerms = readonly [exact: Prisma.Sql, coveredWords: Prisma.Sql, relevance: Prisma.Sql];

export function feedFixtureOrder(query: FeedQuery, kickoff: Prisma.Sql, status: Prisma.Sql, probability: Prisma.Sql,
  asOf: number, search: FeedSearchTerms | null, kickoffInMilliseconds = false, won?: Prisma.Sql) {
  const priority = won ? Prisma.sql`${won} DESC,` : Prisma.empty;
  const descending = query.sort.direction === "desc";
  if (query.sort.by !== "live-first") {
    const direction = descending ? Prisma.sql`DESC` : Prisma.sql`ASC`;
    const order = query.sort.by === "probability"
      ? Prisma.sql`${probability} IS NULL ASC, ${probability} ${direction}, ${kickoff} ASC, f.id ASC`
      : Prisma.sql`${kickoff} ${direction}, f.id ${direction}`;
    const exact = search ? Prisma.sql`${search[0]} DESC,` : Prisma.empty;
    const relevance = search ? Prisma.sql`${search[1]} DESC,${search[2]} DESC,` : Prisma.empty;
    return { columns: Prisma.empty, joins: Prisma.empty, order: Prisma.sql`${exact} ${priority} ${relevance} ${order}` };
  }

  const now = new Date(asOf);
  const overdue = Prisma.sql`${kickoff}<=${kickoffInMilliseconds ? asOf : now}`;
  const awaiting = Prisma.sql`COALESCE(f.kickoff<=${now},FALSE) OR (${status}='scheduled' AND f.providerStatus='TBD')
    OR EXISTS (SELECT 1 FROM FixtureLifecycleState lifecycle WHERE lifecycle.fixtureId=f.id AND lifecycle.issue IS NOT NULL)
    OR COALESCE(feedResultState.delayReason<>'',FALSE)`;
  const paused = Prisma.sql`f.providerStatus IN ('INT','SUSP')`;
  const scheduled = Prisma.sql`${status} IN ('scheduled','unknown')`;
  const playedFinal = Prisma.sql`${status} IN (${Prisma.join(playedFinalFixtureStatuses)})`;
  const finishedAt = Prisma.sql`CASE WHEN ${playedFinal} THEN feedResultState.firstFinalAt END`;
  // Rank the eligible rows of a kickoff together before LIMIT/OFFSET. The two
  // ranks at the end keep completed groups ahead of exception-only groups.
  const exact = search?.[0];
  const group = Prisma.sql`OVER (PARTITION BY ${kickoff}${won ? Prisma.sql`,${won}` : Prisma.empty}${exact ? Prisma.sql`,${exact}` : Prisma.empty})`;
  const groupCategory = Prisma.sql`MIN(CASE
    WHEN ${status}='live' THEN ${kickoffPriority.live}
    WHEN ${scheduled} AND ${overdue} THEN ${kickoffPriority.delayed}
    WHEN ${status}='scheduled' OR (${scheduled} AND (${awaiting})) THEN ${kickoffPriority.upcoming}
    WHEN ${playedFinal} THEN ${kickoffPriority.finished} ELSE ${kickoffPriority.other} END) ${group}`;
  const rowCategory = Prisma.sql`CASE
    WHEN ${status}='live' THEN CASE WHEN ${paused} THEN 1 ELSE 0 END
    WHEN ${scheduled} AND ${overdue} THEN 2
    WHEN ${status}='scheduled' AND NOT (${awaiting}) THEN 3
    WHEN ${scheduled} AND (${awaiting}) THEN 4
    WHEN ${playedFinal} THEN 5 ELSE 6 END`;
  // Search keeps its exact/similar sections. Within either section the best
  // coverage and relevance of a group's rows determine its search rank.
  const exactOrder = exact ? Prisma.sql`${exact} DESC,` : Prisma.empty;
  const relevance = search ? Prisma.sql`MAX((${search[1]} << 16) | ${search[2]}) ${group} DESC,` : Prisma.empty;
  return {
    columns: Prisma.sql`,${groupCategory} AS feedGroupCategory, MAX(${finishedAt}) ${group} AS feedGroupFinishedAt`,
    joins: Prisma.sql`LEFT JOIN FixtureResultState feedResultState ON feedResultState.fixtureId=f.id`,
    order: Prisma.sql`${exactOrder} ${priority} ${relevance} feedGroupCategory ASC,
      CASE WHEN feedGroupCategory=${kickoffPriority.finished} THEN feedGroupFinishedAt END DESC,
      CASE WHEN feedGroupCategory=${kickoffPriority.finished} THEN ${kickoff} END DESC, ${kickoff} IS NULL ASC, ${kickoff} ASC,
      ${rowCategory}, ${liveProgressOrder(status)}, ${finishedAt} DESC, f.id ASC`,
  };
}

/** The effective display permission keeps the SQL join and filter in sync with the record prices. */
export function feedSql(query: FeedQuery, range: ReportingDateRange, competitionIds: readonly number[],
  providerOdds: boolean = publicPolicy.features.providerOdds, search: FeedSearch | null = null, completedOnly = false, publishedOnly = false,
  historyBefore: UtcInstant | null = null, publishedForecasts = publishedOnly, automaticPicks: readonly FeedAutomaticPick[] = [],
  manualQuotes: readonly FeedManualQuote[] = [], embargoRunIds: readonly string[] = [], quoteAsOf?: number,
  supplementalScope?: SupplementalForecastScope) {
  const visibleSet = visibleForecastSetSql(displayedSet, embargoRunIds);
  const hasStoredForecastAttempt = Prisma.sql`(rp.id IS NOT NULL OR EXISTS (
    SELECT 1 FROM PredictionRefreshResult attempt WHERE attempt.fixtureId=f.id AND attempt.cycleId=c.id
      AND attempt.outcome='unavailable' AND ${forecastRunVisible(Prisma.sql`attempt.runId`, embargoRunIds)} AND EXISTS (
        SELECT 1 FROM FixturePickPrediction pick WHERE pick.refreshResultId=attempt.id)))`;
  const markets = Prisma.join(query.markets);
  const hasDecision = Prisma.sql`rp.feedRecommendation IS NOT NULL`;
  const recommendedFamily = Prisma.sql`NULLIF(JSON_UNQUOTE(JSON_EXTRACT(rp.feedRecommendation,'$.family')),'null')`;
  const preferRecommendation = !publishedForecasts;
  const useRecommendation = Prisma.sql`${recommendedFamily} IN (${markets})`;
  const chosen = Prisma.sql`(${hasDecision} AND m.family=${recommendedFamily})`;
  // An explicit recommendation abstention can still have a published market prediction.
  const pickAvailable = Prisma.sql`m.available=TRUE`;
  const pickProbability = preferRecommendation ? Prisma.sql`CASE WHEN ${chosen} THEN (JSON_UNQUOTE(JSON_EXTRACT(rp.feedRecommendation,
    '$.probability'))+0e0) ELSE m.selectedProbability END` : Prisma.sql`m.selectedProbability`;
  const pickSelection = preferRecommendation ? Prisma.sql`CASE WHEN ${chosen} THEN JSON_UNQUOTE(JSON_EXTRACT(rp.feedRecommendation,
    '$.selection')) ELSE m.selection END` : Prisma.sql`m.selection`;
  const localForecast = query.picks === "forecast";
  const exactOutcome = localForecast || filtersPublishedFeedOutcomes(query) || publishedForecasts && searchesPredictionOutcomes(query);
  const requireExactPrice = query.pricedFixturesOnly === true && searchesPredictionOutcomes(query);
  // Official rows already carry their verified quote. Supplemental forecasts use odds verification only for a price filter.
  const readSelectedPrice = providerOdds && (!localForecast || query.odds !== null || query.oddsRequired === true || query.pricedFixturesOnly === true);
  const replayScope = !localForecast && publishedForecasts && (exactOutcome || !isAnyMarkets(query.markets) ||
    !isAnyProbability(query.probability) || Boolean(query.odds) || query.picks === "only" || publishedOnly || query.sort.by === "probability");
  const projected = exactOutcome || replayScope ? feedSelectedPickJoin(query, visibleSet, replayScope, readSelectedPrice, exactOutcome, automaticPicks, manualQuotes,
    readSelectedPrice && (requireExactPrice || localForecast) ? quoteAsOf : undefined) : null;
  const displayUsesProjection = exactOutcome ? Prisma.sql`TRUE` : projected?.replayActive ?? Prisma.sql`FALSE`;
  const projectedOr = (value: Prisma.Sql, original: Prisma.Sql) => exactOutcome ? value
    : projected ? Prisma.sql`CASE WHEN ${displayUsesProjection} THEN ${value} ELSE ${original} END` : original;
  const displayAvailable = projectedOr(exactOutcome ? Prisma.sql`feedPick.marketKey IS NOT NULL AND feedPick.selection IS NOT NULL`
    : Prisma.sql`feedPick.marketKey IS NOT NULL`, pickAvailable);
  const displayProbability = projectedOr(Prisma.sql`feedPick.probability`, pickProbability);
  const displayPrice = projectedOr(Prisma.sql`feedPick.priceHundredths`, Prisma.sql`op.displayHundredths`);
  const candidateMarket = Prisma.sql`b.family IN (${markets}) AND b.available=TRUE`;
  const rankedCandidateMarket = preferRecommendation
    ? Prisma.sql`CASE WHEN ${useRecommendation} THEN b.family=${recommendedFamily} ELSE ${candidateMarket} END`
    : candidateMarket;
  // Honor a frozen recommendation first. Otherwise rank by probability, support, the exact fresh quote, and stable identity.
  const candidatePriceJoin = providerOdds ? Prisma.sql`LEFT JOIN FixtureOddsPrice bp ON bp.fixtureId=f.id
      AND bp.marketKey=b.family AND bp.selection=b.selection AND bp.stale=FALSE AND bp.priceDecimal>=${minimumFixturePrice}` : Prisma.empty;
  const candidatePriceOrder = providerOdds ? Prisma.sql`bp.displayHundredths DESC,` : Prisma.empty;
  // The cohort joins alone serve the known count and league options: each shown-pick join below matches a full primary
  // key, (setId, family) and (fixtureId, marketKey, selection), so it never adds or removes a cohort row.
  // The provider equality is low-selectivity across a season archive. Keep this
  // date-bounded read on the kickoff index instead of scanning every provider row.
  const cohortJoins = Prisma.sql`FROM FootballFixture f FORCE INDEX (FootballFixture_kickoff_idx) ${feedFixtureRelations}`;
  const { scope, filters } = feedFixtureFilters(query, range, competitionIds, completedOnly, embargoRunIds, Prisma.sql`f.kickoff`, Prisma.sql`f.status`);
  const cohortFilters = [...filters];
  // Keep official rows out of the exact-outcome projection before it expands and ranks their markets.
  if (localForecast && supplementalScope?.officialIds.length) cohortFilters.push(feedFixtureMembership(supplementalScope.officialIds, false));
  if (exactOutcome) filters.push(displayAvailable);
  if (requireExactPrice) filters.push(providerOdds ? Prisma.sql`${displayPrice} IS NOT NULL` : Prisma.sql`FALSE`);
  const currentBookmakerPrice = verifiedProjectedOdds(Prisma.sql`op`, Prisma.sql`f`, requireExactPrice ? quoteAsOf : undefined);
  // Rank a date-bounded set in one pass instead of running a sorting subquery
  // for every fixture in a large historical range. LIMIT/page never enters it.
  const joinsForFixtures = (ids?: readonly string[]) => {
    const fixtures = ids ? Prisma.sql`AND f.id IN (${Prisma.join(ids)})` : Prisma.empty;
    const source = ids ? Prisma.sql`FROM FootballFixture f FORCE INDEX (PRIMARY) ${feedFixtureRelations}` : cohortJoins;
    const ranked = Prisma.sql`SELECT STRAIGHT_JOIN f.id AS fixtureId,b.setId,b.family,
    ROW_NUMBER() OVER (PARTITION BY f.id ORDER BY b.selectedProbability DESC, CASE b.source WHEN 'local-engine' THEN 1 ELSE 0 END DESC,
      ${candidatePriceOrder} b.family ASC, b.selection ASC) AS pickRank
    ${source} LEFT JOIN PredictionSet rp ON rp.id=${visibleSet}
    JOIN MarketPrediction b FORCE INDEX (MarketPrediction_feed_choice_idx) ON b.setId=rp.id AND ${rankedCandidateMarket}
    ${candidatePriceJoin} ${searchJoin} WHERE ${Prisma.join(cohortFilters, " AND ")} ${fixtures}`;
    return Prisma.sql`${source}
    LEFT JOIN PredictionSet rp ON rp.id=${visibleSet}
    LEFT JOIN (${ranked}) picked ON picked.fixtureId=f.id AND picked.pickRank=1
    LEFT JOIN MarketPrediction m USE INDEX (MarketPrediction_feed_choice_idx) ON m.setId=picked.setId AND m.family=picked.family
    ${providerOdds ? Prisma.sql`LEFT JOIN FixtureOddsPrice op ON op.fixtureId=f.id AND op.marketKey=m.family
      AND op.selection=${pickSelection} AND op.stale=FALSE AND op.priceDecimal>=${minimumFixturePrice} ${currentBookmakerPrice}` : Prisma.empty}
    ${projected?.join(Prisma.sql`${source} ${searchJoin}`, Prisma.sql`${Prisma.join(cohortFilters, " AND ")} ${fixtures}`) ?? Prisma.empty}`;
  };
  if (query.picks === "only" && !exactOutcome) filters.push(displayAvailable);
  else if (publishedOnly) {
    // Older canonical scores and fixture statuses remain browsable even if no forecast was published.
    filters.push(historyBefore === null ? displayAvailable : Prisma.sql`(${displayAvailable}
      OR (f.kickoff<${new Date(historyBefore)} AND f.status IN (${Prisma.join(archivedFixtureStatuses)})))`);
  }
  if (!isAnyProbability(query.probability)) {
    const minimum = query.probability.minExclusive ? Prisma.sql`>` : Prisma.sql`>=`;
    // Decimal-text scaling avoids introducing an arithmetic rounding error at equality.
    filters.push(Prisma.sql`${displayAvailable} AND ${displayProbability}${minimum}${probabilityFraction(query.probability.min)}
      AND ${displayProbability}<=${probabilityFraction(query.probability.max)}`);
  }
  // Inclusive bounds on the shown pick's own stored two-place price. A fixture without a fresh price for exactly
  // that family and selection drops out through NULL semantics; another family's price never qualifies it.
  // Odds stay unread while provider odds are not public, so the feed never depends on the odds tables then
  // (parseFeedQuery already rejects `odds` in that case; this guard keeps a hand-built query from joining).
  if (query.odds && providerOdds) filters.push(Prisma.sql`${displayAvailable} AND ${displayPrice} BETWEEN ${query.odds.min} AND ${query.odds.max}`);
  let searchJoin = Prisma.empty, exact: Prisma.Sql | null = null, searchTerms: FeedSearchTerms | null = null;
  if (query.search) {
    if (!search || search.query !== query.search) throw new MatchFeedError("unavailable");
    // No matching identity is an ordinary empty result; masks need 1–16 words.
    if (search.teams.length + search.competitions.length === 0) { filters.push(Prisma.sql`FALSE`); cohortFilters.push(Prisma.sql`FALSE`); }
    else if (!Number.isInteger(search.words) || search.words < 1 || search.words > feedSearchWords) throw new MatchFeedError("unavailable");
    else {
      const matched = searchMatches(search, range);
      searchJoin = matched.join;
      filters.push(matched.stands);
      cohortFilters.push(matched.stands);
      exact = matched.exact;
      searchTerms = matched.terms;
    }
  }
  // `searchJoin` belongs to the filtered reads only: known counts and league options keep the whole date cohort.
  // Availability counts and kickoff/live-first pagination need only the existence of an
  // eligible pick. They do not need probability/price ranking across the cohort.
  const joins = joinsForFixtures();
  const availableFamily = Prisma.sql`(SELECT b.family FROM MarketPrediction b FORCE INDEX (MarketPrediction_feed_choice_idx)
    WHERE b.setId=rp.id AND ${candidateMarket} LIMIT 1)`;
  const countFamily = preferRecommendation
    ? Prisma.sql`CASE WHEN ${useRecommendation} THEN ${recommendedFamily} ELSE ${availableFamily} END`
    : availableFamily;
  const countJoins = exactOutcome || isAnyProbability(query.probability) && !query.odds && !requireExactPrice ? Prisma.sql`${cohortJoins}
    LEFT JOIN PredictionSet rp ON rp.id=${visibleSet}
    LEFT JOIN MarketPrediction m USE INDEX (MarketPrediction_feed_choice_idx) ON m.setId=rp.id AND m.family=${countFamily}
    ${projected?.join(Prisma.sql`${cohortJoins} ${searchJoin}`, Prisma.join(cohortFilters, " AND ")) ?? Prisma.empty}` : joins;
  const pageJoins = query.sort.by === "probability" ? joins
    : projected || publishedOnly || query.picks === "only" || !isAnyProbability(query.probability) || requireExactPrice || (query.odds && providerOdds) ? countJoins : cohortJoins;
  return { joins, countJoins, pageJoins, joinsForFixtures, cohortJoins, cohortWhere: Prisma.join(cohortFilters, " AND "), searchJoin, scope, where: Prisma.join(filters, " AND "), searchTerms,
    exact, exactOutcome, pickProbability, pickSelection, pickAvailable, displayAvailable, projectPick: projected !== null, displayUsesProjection,
    displayProbability, displayedSet: visibleSet, hasStoredForecastAttempt };
}

const feedSearchWords = 16;
/** Per-fixture search coverage. Each identity packs its relevance and word masks into one integer (bits 0–15 words its
 * names cover, 16–31 words they match directly, 32–47 words covered by a name rather than a country, 48+ relevance), so
 * one derived row per candidate fixture carries its home, away and competition values and the outer query ORs them:
 * - a fixture qualifies when its names together cover every word, or cover a distinctive word through a team or
 *   competition name ("Leeds" for "Leeds United", either team of "Barcelona vs Real Madrid"); a country alone never does;
 * - it is exact when every word is matched directly, otherwise a similar result;
 * - rank by exactness, words covered and best single relevance before applying the selected sort. */
function searchMatches(search: FeedSearch, range: ReportingDateRange, directFixture = false) {
  const grouped = (identities: FeedSearch["teams"]) => {
    // Broad country/name matches share values. Grouped IN predicates avoid one CASE branch per club.
    const groups = new Map<bigint, string[]>();
    for (const { id, score, covered, direct, anchor } of identities) {
      const value = BigInt(score) << 48n | BigInt(anchor) << 32n | BigInt(direct) << 16n | BigInt(covered);
      const ids = groups.get(value);
      if (ids) ids.push(id); else groups.set(value, [id]);
    }
    return [...groups].sort(([left], [right]) => left > right ? -1 : left < right ? 1 : 0);
  };
  const packed = (field: Prisma.Sql, groups: ReturnType<typeof grouped>) => groups.length > 0
    ? Prisma.sql`CASE ${Prisma.join(groups.map(([value, ids]) => Prisma.sql`WHEN ${field} IN (${Prisma.join(ids)}) THEN ${value}`), " ")} ELSE 0 END`
    : Prisma.sql`0`;
  const teams = grouped(search.teams), competitions = grouped(search.competitions);
  const candidates: Prisma.Sql[] = [];
  if (search.teams.length > 0) {
    const ids = Prisma.join(search.teams.map((item) => item.id));
    candidates.push(Prisma.sql`sf.homeTeamId IN (${ids})`, Prisma.sql`sf.awayTeamId IN (${ids})`);
  }
  if (search.competitions.length > 0) candidates.push(Prisma.sql`ss.competitionId IN (${Prisma.join(search.competitions.map((item) => item.id))})`);
  const join = directFixture ? Prisma.empty : Prisma.sql`JOIN (SELECT sf.id AS fixtureId, ${packed(Prisma.sql`sf.homeTeamId`, teams)} AS home,
      ${packed(Prisma.sql`sf.awayTeamId`, teams)} AS away, ${packed(Prisma.sql`ss.competitionId`, competitions)} AS competition
    FROM FootballFixture sf JOIN FootballSeason ss ON ss.id=sf.seasonId
    WHERE sf.kickoff>=${new Date(range.window.startInclusive)} AND sf.kickoff<${new Date(range.window.endExclusive)}
      AND (${Prisma.join(candidates, " OR ")})) sm ON sm.fixtureId=f.id`;
  const [home, away, competition] = directFixture ? [packed(Prisma.sql`f.homeTeamId`, teams), packed(Prisma.sql`f.awayTeamId`, teams),
    packed(Prisma.sql`l.id`, competitions)] : [Prisma.sql`sm.home`, Prisma.sql`sm.away`, Prisma.sql`sm.competition`];
  const all = 2 ** search.words - 1, mask = Prisma.sql`(${home} | ${away} | ${competition})`;
  const covered = Prisma.sql`(${mask} & ${all})`, direct = Prisma.sql`((${mask} >> 16) & ${all})`;
  const stands = search.distinctive === 0 ? Prisma.sql`${covered}=${all}`
    : Prisma.sql`(${covered}=${all} OR ((${mask} >> 32) & ${search.distinctive})<>0)`;
  const exact = Prisma.sql`${direct}=${all}`;
  const terms: FeedSearchTerms = [exact, Prisma.sql`BIT_COUNT(${covered})`, Prisma.sql`GREATEST(${home} >> 48, ${away} >> 48, ${competition} >> 48)`];
  return { join, stands, exact, terms };
}

export type OfficialFixtureScope = Readonly<{ query: FeedQuery; range: ReportingDateRange; competitionIds: readonly number[];
  search: FeedSearch | null; completedOnly?: boolean | undefined; embargoRunIds: readonly string[] }>;

export function officialOccurrenceFilters({ query, range, competitionIds, search, completedOnly, embargoRunIds }: OfficialFixtureScope,
  kickoff: Prisma.Sql, status: Prisma.Sql) {
  const { filters } = feedFixtureFilters(query, range, competitionIds, completedOnly ?? false, embargoRunIds, kickoff, status);
  let matches: ReturnType<typeof searchMatches> | null = null;
  if (search) {
    if (search.words < 1 || search.words > feedSearchWords || !search.teams.length && !search.competitions.length) filters.push(Prisma.sql`FALSE`);
    else {
      matches = searchMatches(search, range, true);
      filters.push(matches.stands);
    }
  }
  return { where: Prisma.join(filters, " AND "), exact: matches?.exact ?? null, searchTerms: matches?.terms ?? null };
}

/** Three batched reads cover the whole range (latest receipt per day, latest run attempt per day, and which of those
 * attempts stored a receipt), so long ranges cost the same number of round trips as one day. */
export async function storedFeedCoverage(tx: Tx, range: ReportingDateRange): Promise<StoredMatchFeedResponse["coverage"]["dates"]> {
  const days = Array.from({ length: range.dayCount }, (_, offset) => addReportingDays(range.startDate, offset));
  const scopeKeys = days.map((date) => catalogScopeKey({ kind: "fixtures", query: { date } }));
  // Rows arrive newest first, so the first row per day is that day's latest receipt or attempt.
  const receiptRows = await tx.footballImport.findMany({ where: { scopeKey: { in: scopeKeys } },
    select: { id: true, scopeKey: true, status: true, observedAt: true }, orderBy: [{ observedAt: "desc" }, { sequence: "desc" }] });
  const receipts = new Map<string, (typeof receiptRows)[number]>();
  for (const row of receiptRows) if (!receipts.has(row.scopeKey)) receipts.set(row.scopeKey, row);
  const attemptRows = await tx.dailyRunImport.findMany({ where: { eatDate: { in: days.map((date) => new Date(`${date}T00:00:00Z`)) } },
    orderBy: [{ run: { eatDate: "desc" } }, { run: { slotHour: "desc" } }, { attempt: "desc" }] });
  const attempts = new Map<string, (typeof attemptRows)[number]>();
  for (const row of attemptRows) {
    const date = row.eatDate.toISOString().slice(0, 10);
    if (!attempts.has(date)) attempts.set(date, row);
  }
  const unmatched = days.flatMap((date, index) => {
    const attempt = attempts.get(date);
    return attempt && attempt.id !== receipts.get(scopeKeys[index]!)?.id ? [attempt.id] : [];
  });
  const stored = new Set(unmatched.length ? (await tx.footballImport.findMany({ where: { id: { in: unmatched } }, select: { id: true } }))
    .map((row) => row.id) : []);
  const dates: StoredMatchFeedResponse["coverage"]["dates"] = [];
  for (const [index, date] of days.entries()) {
    const receipt = receipts.get(scopeKeys[index]!), attempt = attempts.get(date);
    let status = receipt?.status ?? "unknown", observedAt = receipt?.observedAt.getTime() ?? null;
    if (attempt && attempt.id !== receipt?.id && !stored.has(attempt.id)) {
      const request = parseCatalogImportRequest(attempt.requestJson);
      if (attempt.finishedAt === null && (observedAt === null || observedAt < request.bounds.deadlineAt)) status = "pending";
      else if (attempt.failure !== null && attempt.finishedAt !== null && (observedAt === null || attempt.finishedAt.getTime() >= observedAt)) {
        status = "failed"; observedAt = attempt.finishedAt.getTime();
      }
    }
    if (!["complete", "partial", "degraded", "failed", "unknown", "pending"].includes(status)) throw new MatchFeedError("unavailable");
    dates.push({ date, status: status as typeof dates[number]["status"], observedAt, authoritative: status === "complete" });
  }
  return dates;
}

/** The frozen current run authorizes its projection horizon; a deployment cannot extend an old seven-day run. */
export async function storedFeedRunContext(tx: Tx, today: ReportingDate, range: ReportingDateRange, embargoRunIds: readonly string[] = []): Promise<Readonly<{
  window: PredictionWindow; run: StoredMatchFeedResponse["run"];
}>> {
  const stored = await tx.dailyRun.findUnique({ where: { eatDate_slotHour: { eatDate: new Date(`${today}T00:00:00Z`), slotHour: 0 } } });
  const row = stored && !embargoRunIds.includes(stored.id) ? stored : null;
  const window = row ? selectionRunWindow(row) : createPredictionWindow(today);
  const result = (run: StoredMatchFeedResponse["run"]) => ({ window, run });
  if (range.window.endExclusive <= window.startInclusive || range.window.startInclusive >= window.endExclusive) return result(null);
  if (!row) return result({ id: null, sequence: null, date: today, phase: "not-started", total: null, completed: 0, terminal: 0, failed: 0, published: 0, partialCoverage: false, message: null });
  const manifest = await storedSelectionManifest(tx, row);
  if (!manifest) return result({ id: row.id, sequence: String(row.sequence), date: today, phase: "selecting", total: null, completed: 0, terminal: 0, failed: 0, published: 0, partialCoverage: false, message: null });
  // The composite job relation can expand thousands of lookup predicates in Prisma.
  // Read the same exact relation with one indexed join and retain the manifest check.
  const entries = await tx.$queryRaw<{ fixtureId: string; cycleId: string; jobState: string | null }[]>(Prisma.sql`
    SELECT rf.fixtureId,rf.cycleId,j.state AS jobState FROM RunFixture rf
    LEFT JOIN DurableJob j ON j.id=rf.jobId AND j.refreshRunId=rf.runId
      AND j.refreshFixtureId=rf.fixtureId AND j.refreshCycleId=rf.cycleId
    WHERE rf.runId=${row.id}`);
  const membership = new Set(manifest.entries.map((item) => `${item.fixtureId}:${item.cycleId}`));
  if (entries.length !== manifest.entries.length || new Set(entries.map((item) => `${item.fixtureId}:${item.cycleId}`)).size !== entries.length ||
    entries.some((item) => !membership.has(`${item.fixtureId}:${item.cycleId}`))) throw new MatchFeedError("unavailable");
  const completed = entries.filter((item) => item.jobState === "succeeded").length;
  const failed = entries.filter((item) => item.jobState === "failed" || item.jobState === "expired").length;
  const terminal = completed + failed;
  const published = await tx.predictionRefreshResult.count({ where: { runId: row.id, outcome: "published" } });
  return result({ id: row.id, sequence: String(row.sequence), date: today, phase: terminal < entries.length ? "updating" : manifest.partial || failed > 0 ? "partial" : "complete",
    total: entries.length, completed, terminal, failed, published, partialCoverage: manifest.partial, message: null });
}

export async function storedFeedRun(tx: Tx, today: ReportingDate, range: ReportingDateRange): Promise<StoredMatchFeedResponse["run"]> {
  return (await storedFeedRunContext(tx, today, range)).run;
}
