import "server-only";
import { availabilityRevision } from "../slips/availability-store.ts";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getDayBoundsInTimeZone } from "../../domain/device-calendar.ts";
import { feedContinuationEvidence, supportsFeedContinuation, type FeedContinuationPrefix, type FeedContinuationResult } from "../../domain/feed-continuation.ts";
import { isLocalFootballDevelopment } from "../../domain/development-demo.ts";
import { addReportingDays, getReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type Clock, type ReportingDate, type ReportingDateRange } from "../../domain/calendar.ts";
import { activeFeedFilterCount, feedQueryKey, getFeedToday, isRollingMatchDay, matchesBrowseFeedQuery, parseFeedQuery, resolveFeedDates, selectsIndependentFeedOutcome, serializeFeedQuery, feedQueryRules, maximumCompetitionScope, type FeedParameters, type FeedQuery } from "../../domain/feed-query.ts";
import { matchFeedRules, storedMatchFeedResponseSchema, type StoredMatchFeedResponse } from "../../domain/match-feed.ts";
import { maximumFeedWindowRecords } from "../../domain/match-feed-rules.ts";
import { createMessages, type TextKey } from "../../i18n/messages.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { isSafeRemoteImageUrl } from "../../domain/remote-image.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { MatchFeedError } from "./feed-error.ts";
import { createMysqlPublicSearchLimiter } from "./search-limit.ts";
import { feedFixtureOrder, feedFixtureRelations, feedSql, historicalFeedCutoff, resolveMatchFeedCohort, officialOccurrenceFilters, readSupplementalForecastPicks,
  readSupplementalForecastScope, storedFeedCoverage, storedFeedRunContext, type SupplementalForecastPick } from "./feed-read.ts";
import { forecastEmbargoRunIds, forecastVisibilityPhase } from "./forecast-embargo.ts";
import { storedFeedSearch } from "./feed-search.ts";
import { storedFeedFixtures } from "./fixture-read.ts";
import { feedFixtureMembership, feedPerformanceCacheKey, readFeedPerformance, restrictFeedPredictionSql, restrictFeedResultSql } from "./feed-performance.ts";
import { adjustPerformanceAvailability, filterFeedResult, readFeedResultOverrides, readOfficialFeedMembership, readPricedDisplayMembership, resultOverridesFor } from "./feed-result-filter.ts";
import { withFeedOdds, withUpcomingFeaturedOutcomes } from "./feed-odds.ts";
import { performanceFeedQuery } from "../../domain/feed-performance-summary.ts";
import { publicCacheDescriptor, publicCacheRules, type PublicResponseCache } from "../cache/public-cache.ts";
import { readPublicCacheGenerations } from "../cache/mysql-public-cache.ts";
import { prepareDemoRange } from "../demo/read-seed.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { isPlayedFinalStatus, playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { matchesPredictionResult } from "../../domain/performance-summary.ts";
import { officialFeedPickFilter, officialFixtureFeedQuery } from "../../domain/official-feed-filters.ts";
import { readNovemberReplayProjections } from "../intelligence/november-replay-store.ts";
import { displayFeedSelectedPick, projectRetrospectiveForecast } from "./retrospective-picks.ts";
import { selectedFeedPickColumns, type FeedSelectedPick } from "./feed-selected-picks.ts";
import { isDefaultFeaturedScope } from "./default-featured-scope.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { readFeaturedSettlements, type FeaturedSettlementPick } from "./featured-settlement.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { summarizeOfficialFeedMembership } from "./official-performance.ts";
import { readFeedAutomaticPicks, type FeedAutomaticPick } from "./feed-automatic-picks.ts";
import { readFeedManualExactQuotes, requestedFeedManualQuotes } from "./feed-manual-quotes.ts";
import { restrictFeedPricedFixtures } from "./feed-priced-fixtures.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";
import { readMatchesBaselineChoices, withMatchesPickPrices } from "./matches-baseline.ts";
import { gradeMatchesForecastCards, projectMatchesForecasts, readMatchesForecastAudit } from "./feed-forecast-results.ts";

const storedFeedWindowSchema = z.array(storedMatchFeedResponseSchema).min(1).max(maximumFeedWindowRecords);

export function parseMatchFeedQuery(input: FeedParameters, today: ReportingDate,
  context: Readonly<{ locale?: string; routeDate?: string; providerOdds?: boolean; asOf?: number }> = {}) {
  try {
    if (input instanceof URLSearchParams && Buffer.byteLength(input.toString(), "utf8") > matchFeedRules.maximumQueryBytes) throw new Error();
    const query = parseFeedQuery(input, { ...context, providerOdds: context.providerOdds ?? publicOddsEnabled(), today });
    const range = resolveFeedDates(query, today, context.asOf);
    if (new Date(range.window.startInclusive).getUTCFullYear() < 1000) throw new Error();
    return query;
  } catch { throw new MatchFeedError("invalid-query"); }
}
function pageLink(query: FeedQuery, today: ReportingDate, number: number | null): string | null {
  if (number === null) return null;
  if (isRollingMatchDay(query)) return `/api/matches?${serializeFeedQuery({ ...query, page: number }, today)}`;
  const dates = resolveFeedDates(query, today);
  // Pin relative dates so next/previous links keep their range across midnight.
  return `/api/matches?${serializeFeedQuery({ ...query, page: number, dates: dates.dayCount === 1
    ? { kind: "date", date: dates.startDate } : { kind: "range", from: dates.startDate, to: dates.endDate } }, today)}`;
}

/** Derive list and aggregate revisions from one source snapshot and identify the aggregate cohort across revisions. */
export async function storedFeedVersions(tx: Prisma.TransactionClient, query: FeedQuery, today: ReportingDate,
  sourceRange: ReportingDateRange, competitionIds: readonly number[], completedOnly = false, publishedOnly = false,
  historyBefore: number | null = null, providerOdds = publicPolicy.features.providerOdds, publishedForecasts = publishedOnly,
  predictedMatchesOnly = false, manualQuoteRevision?: string, visibility = "released", wonFirst = false, overnight = false, independentOutcomes = false, browseFixtures = false, asOf = Date.now()) {
  const tags = ["global:catalog", ...Array.from({ length: sourceRange.dayCount }, (_, day) => `date:${addReportingDays(sourceRange.startDate, day)}`)];
  const generations = await readPublicCacheGenerations(tx, tags);
  const availability = query.availability ? await availabilityRevision(tx, query.bookmakerCountry ?? query.viewerCountry,
    new Date(addReportingDays(sourceRange.startDate, -1)), new Date(sourceRange.endDate), new Date(asOf), query.bookmakers) : null;
  const projection = { ...(query.viewerCountry && { viewerCountry: query.viewerCountry }), ...(availability && { availability }), ...(overnight && { overnight }), ...(independentOutcomes && { independentOutcomes }),
    completedOnly, publishedOnly, historyBefore, providerOdds, publishedForecasts, visibility,
    scope: [...competitionIds].sort((a, b) => a - b) };
  const performance = { ...projection, query: feedQueryKey(performanceFeedQuery(query, browseFixtures), today), ...(browseFixtures && { displayedForecasts: true }) };
  const manualQuotes = manualQuoteRevision === undefined ? {} : { manualQuoteRevision };
  return {
    paginationVersion: evidenceFingerprint({ contract: "feed-pagination-v25",
      ...projection, query: feedQueryKey(query, today), ...(wonFirst && { wonFirst }),
      ...(predictedMatchesOnly ? { predictedOnly: true } : {}), ...manualQuotes, generations }),
    performanceVersion: evidenceFingerprint({ contract: "feed-pagination-v20", ...performance,
      ...(query.picks === "forecast" ? {} : manualQuotes), generations }),
    performanceScope: evidenceFingerprint({ contract: "feed-performance-scope-v7", ...performance }),
  };
}

export type MatchFeedReadContext = Readonly<{ viewerCountry?: string | null; locale?: string; routeDate?: string; completedOnly?: boolean; wonFirst?: boolean;
  publishedOnly?: boolean; publishedForecasts?: boolean; predictedMatchesOnly?: boolean; browseFixtures?: boolean; continuation?: FeedContinuationPrefix }>;

/** Merge the disjoint fixture sets without changing the official choice that supplied a priced row. */
function withLocalForecastRows(official: Prisma.Sql, supplemental: Prisma.Sql, search: readonly Prisma.Sql[] | null) {
  const searchColumns = search ? Prisma.sql`,${search[0]} AS exactName,${search[1]} AS coveredWords,${search[2]} AS relevance` : Prisma.empty;
  return Prisma.sql`FROM (
    SELECT f.id,officialRow.kickoffAt,officialRow.status,officialRow.probability AS rankingProbability,
      0 AS projected,NULL AS marketKey,NULL AS selection,NULL AS probability,NULL AS source,
      NULL AS priceHundredths,NULL AS confidence,NULL AS exactPrice${searchColumns}
    ${official}
    UNION ALL
    SELECT f.id,TIMESTAMPDIFF(MICROSECOND,'1970-01-01',f.kickoff) DIV 1000,f.status,feedPick.probability,
      TRUE,${selectedFeedPickColumns}${searchColumns}
    ${supplemental}
  ) AS widenedRow JOIN FootballFixture f ON f.id=widenedRow.id`;
}

function materializedForecastPickRows(rows: readonly SupplementalForecastPick[]) {
  return Prisma.sql`FROM JSON_TABLE(${JSON.stringify(rows.map(({ id, marketKey, selection, probability, source, priceHundredths, confidence, exactPrice }) =>
      [id, marketKey, selection, Number(probability), source, priceHundredths === null ? null : Number(priceHundredths),
        confidence == null ? null : Number(confidence), exactPrice ?? null]))}, '$[*]' COLUMNS (
      fixtureId CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$[0]', marketKey VARCHAR(128) PATH '$[1]',
      selection VARCHAR(64) PATH '$[2]', probability DOUBLE PATH '$[3]', source VARCHAR(32) PATH '$[4]',
      priceHundredths INTEGER PATH '$[5]', confidence INTEGER PATH '$[6]', exactPrice VARCHAR(16) PATH '$[7]')) AS feedPick
    JOIN FootballFixture f ON f.id=feedPick.fixtureId ${feedFixtureRelations}`;
}

/** Public readers supply their verified odds permission. */
export function createMatchFeedService(options: Readonly<{ database: DatabaseRuntime; competitionIds: readonly number[]; clock?: Clock; cache?: PublicResponseCache;
  providerOdds?: boolean; includePerformance?: boolean; allowInPlayOdds?: boolean }>) {
  const parsedIds = z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(maximumCompetitionScope).safeParse(options.competitionIds);
  if (!parsedIds.success || new Set(parsedIds.data).size !== parsedIds.data.length) throw new MatchFeedError("unavailable");
  const { cache, database } = options, competitionIds = Object.freeze(parsedIds.data), limiter = createMysqlPublicSearchLimiter(database);
  const clock = options.clock ?? { now: () => utcInstantFromEpochMilliseconds(Date.now()) };
  const providerOdds = options.providerOdds ?? publicPolicy.features.providerOdds;
  const allowInPlayOdds = options.allowInPlayOdds ?? isLocalFootballDevelopment();
  async function readPages(input: FeedParameters, context: MatchFeedReadContext, through?: number, rebaseOnDrift = false): Promise<StoredMatchFeedResponse[]> {
    const publishedOnly = context.publishedOnly === true;
    const publishedForecasts = context.publishedForecasts ?? publishedOnly;
    const asOf = clock.now(), reportingToday = getReportingDate(asOf);
    const forecastVisibility = forecastVisibilityPhase(asOf);
    const inputQuery = parseMatchFeedQuery(input, reportingToday, { ...context, providerOdds, asOf });
    const parsed = inputQuery.availability || providerOdds && process.env.GOAL_HINT_FIXTURE_UNION === "true" ? { ...inputQuery, viewerCountry: context.viewerCountry ?? null } : inputQuery;
    const browseQuery = context.browseFixtures ? matchesBrowseFeedQuery(parsed) : parsed;
    const query = !context.browseFixtures && parsed.includeScheduled && parsed.result
      ? { ...browseQuery, picks: "best" as const, includeScheduled: undefined, pricedFixturesOnly: true as const } : browseQuery;
    const today = getFeedToday(query, asOf);
    const useDefaultFeatured = isDefaultFeaturedScope(query);
    const pricedAnyFixtures = query.pricedFixturesOnly && query.picks === "all" && useDefaultFeatured;
    const browseFixtures = publishedForecasts && !publishedOnly && context.browseFixtures === true && query.picks === "all";
    const predictedMatchesOnly = context.predictedMatchesOnly === true && !pricedAnyFixtures && !query.includeScheduled;
    const exactForecast = (context.browseFixtures === true || !!query.availability) && publishedForecasts && selectsIndependentFeedOutcome(query);
    const exactBest = exactForecast && query.picks === "best";
    const widerForecasts = query.picks === "forecast" && !query.result;
    const priceAfterPaging = widerForecasts && !query.odds && !query.oddsRequired && !query.pricedFixturesOnly;
    const officialOnly = query.picks === "best" && !exactBest || query.picks === "forecast" && !!query.result;
    const officialResult = publishedForecasts && Boolean(query.result) && !exactForecast && !browseFixtures;
    const pricedOnly = publishedForecasts && useDefaultFeatured && query.picks === "only";
    const officialQuery = officialOnly || widerForecasts ? officialFixtureFeedQuery(query) : null;
    const officialLookup = exactBest ? officialFixtureFeedQuery(query) : officialQuery;
    const listQuery = officialOnly ? officialQuery! : pricedOnly ? { ...query, picks: "all" as const } : query;
    const recordLimit = ((through ?? query.page) - query.page + 1) * query.pageSize;
    if (through !== undefined && (!Number.isSafeInteger(through) || through <= query.page || through > feedQueryRules.maximumPage ||
      recordLimit > maximumFeedWindowRecords)) throw new MatchFeedError("invalid-query");
    const offset = (query.page - 1) * query.pageSize;
    const continuation = context.continuation;
    if (continuation && (through !== undefined || !/^[a-f0-9]{64}$/u.test(continuation.hash)
      || !supportsFeedContinuation(continuation.firstPage, query.page, query.pageSize))) throw new MatchFeedError("invalid-query");
    const firstOffset = continuation ? (continuation.firstPage - 1) * query.pageSize : offset;
    const prefixLength = offset - firstOffset;
    const { nominal, range } = resolveMatchFeedCohort(query, today, asOf);
    const requestedManual = requestedFeedManualQuotes(listQuery, providerOdds && !priceAfterPaging, !context.completedOnly && range.window.endExclusive > asOf, exactForecast);
    // Snapshot-only exact prices can change without a legacy public-price generation change.
    const cohortCache = query.viewerCountry || query.availability || requestedManual.length || range.overnight ? undefined : cache;
    const historyBefore = publishedOnly ? historicalFeedCutoff(query, range, today) : null;
    const messages = createMessages(query.locale);
    // Provider receipts and invalidations are keyed by EAT dates, which can straddle local dates.
    const sourceRange = validateReportingDateRange(getReportingDate(range.window.startInclusive),
      getReportingDate(utcInstantFromEpochMilliseconds(range.window.endExclusive - 1)), feedQueryRules.maximumDays + 2);
    try {
      await prepareDemoRange(database, sourceRange, asOf);
      if (query.search) await limiter.consume();
      const readStoredPages = () => timedRequestPhase("list-transaction", () => database.transaction(async (tx) => {
        const [search, embargoRunIds] = await Promise.all([storedFeedSearch(tx, query.search, range, competitionIds, query.locale, context.completedOnly, !!officialLookup, query.viewerCountry),
          forecastEmbargoRunIds(tx, asOf)]);
        const officialScope = officialLookup ? { query: officialLookup, range, competitionIds, search, completedOnly: context.completedOnly, embargoRunIds, asOf } : undefined;
        const cohort = feedSql(listQuery, range, competitionIds, providerOdds, search, context.completedOnly, publishedOnly && !pricedOnly,
          historyBefore, publishedForecasts, [], [], embargoRunIds, asOf, { independent: exactForecast });
        const [automatic, manual, exactBaselines] = await Promise.all([
          exactForecast ? new Map<string, FeedAutomaticPick>()
            : readFeedAutomaticPicks(tx, officialOnly ? listQuery : query, cohort, asOf, providerOdds),
          readFeedManualExactQuotes(tx, requestedManual, cohort, asOf),
          browseFixtures && exactForecast ? readMatchesBaselineChoices(tx, query, cohort, providerOdds, asOf) : [],
        ]);
        // Source writes (including live clock updates) and the generations commit atomically.
        const versions = await timedRequestPhase("list-generation", () => storedFeedVersions(tx, query, today, sourceRange,
          competitionIds, context.completedOnly, publishedOnly, historyBefore, providerOdds, publishedForecasts, predictedMatchesOnly,
          requestedManual.length || exactBaselines.length ? evidenceFingerprint({ manual, exactBaselines }) : undefined, forecastVisibility, context.wonFirst, !!range.overnight, exactForecast, browseFixtures, asOf));
        const projectedSql = automatic.size || manual.length || exactBaselines.length ? feedSql(query, range, competitionIds, providerOdds, search, context.completedOnly, publishedOnly,
          historyBefore, publishedForecasts, [...automatic.values()], manual, embargoRunIds, asOf, { independent: exactForecast, baselinePicks: exactBaselines }) : cohort;
        const wonFirst = context.wonFirst === true && !query.result && !query.includeScheduled && query.status !== "scheduled" && query.status !== "live";
        const includeSettlements = Boolean(query.result || options.includePerformance !== false);
        const needsOfficialAudit = officialOnly || exactBest || widerForecasts || officialResult ||
          !browseFixtures && !exactForecast && !query.includeScheduled && publishedForecasts && options.includePerformance !== false;
        const auditOfficial = (sql: typeof projectedSql) => timedRequestPhase("list-official-membership",
          () => readOfficialFeedMembership(tx, sql, asOf, providerOdds, query.locale, includeSettlements || wonFirst, officialScope));
        const officialBeforeOdds = providerOdds && needsOfficialAudit && query.pricedFixturesOnly && !officialOnly && !widerForecasts && useDefaultFeatured
          ? await auditOfficial(projectedSql) : null;
        const baseSql = await timedRequestPhase("list-priced-fixtures", () =>
          restrictFeedPricedFixtures(tx, projectedSql, query, asOf, providerOdds, officialBeforeOdds?.keys()));
        const defaultMembership = publishedForecasts && useDefaultFeatured && query.picks !== "only";
        // The exact SQL already requires a selected identity. Repeating membership solely to check it adds a full cohort rank.
        const exactMembership = predictedMatchesOnly && baseSql.exactOutcome && !includeSettlements;
        const pricedDisplay = pricedOnly ? await timedRequestPhase("list-membership",
          () => readPricedDisplayMembership(tx, baseSql, asOf, providerOdds, query.locale)) : null;
        const pricedSql = pricedDisplay ? restrictFeedResultSql(baseSql, [...pricedDisplay.keys()], true) : baseSql;
        const resultFilter = query.result;
        const officialSql = officialLookup && !officialOnly ? feedSql(officialLookup, range, competitionIds, providerOdds, search, context.completedOnly,
          publishedOnly, historyBefore, publishedForecasts, [], [], embargoRunIds, asOf) : pricedSql;
        const official = officialBeforeOdds && pricedDisplay ? new Map([...officialBeforeOdds].filter(([id]) => pricedDisplay.has(id)))
          : officialBeforeOdds ?? (needsOfficialAudit ? await auditOfficial(officialSql) : null);
        const pickMatchesFilters = officialQuery ? officialFeedPickFilter(query) : null;
        const matchesOfficial = official && (pickMatchesFilters || resultFilter && officialResult)
          ? new Map([...official].filter(([, choice]) => (!pickMatchesFilters || pickMatchesFilters(choice.pick)) &&
            (!resultFilter || matchesPredictionResult(choice.result, resultFilter)))) : official;
        const displaySql = exactBest ? restrictFeedResultSql(pricedSql, [...official ?? []].filter(([, pick]) => !pick.rescheduled).map(([id]) => id), true) : pricedSql;
        const overrides = !browseFixtures && !officialOnly && !widerForecasts && !officialResult && (query.result || exactForecast && includeSettlements ||
          predictedMatchesOnly && !defaultMembership && !exactMembership && !pricedOnly || includeSettlements && !publishedForecasts) ? await timedRequestPhase("list-membership",
          () => readFeedResultOverrides(tx, displaySql, { publishedForecasts, useDefaultFeatured, includeSettlements },
            cohortCache ? { database, version: versions.performanceVersion, locale: query.locale, providerOdds } : undefined)) : new Map();
        const predictionSql = officialOnly || widerForecasts ? displaySql
          : matchesOfficial && officialResult ? restrictFeedResultSql(displaySql, [...matchesOfficial.keys()], true)
          : pricedDisplay ? displaySql
          : !predictedMatchesOnly || exactMembership ? displaySql : defaultMembership ? { ...baseSql,
          where: Prisma.sql`${baseSql.where} AND ${baseSql.hasStoredForecastAttempt}`,
          pageJoins: baseSql.pageJoins === baseSql.cohortJoins ? baseSql.countJoins : baseSql.pageJoins,
        } : restrictFeedPredictionSql(baseSql, overrides);
        const resultOverrides = predictedMatchesOnly && !defaultMembership
          ? new Map([...overrides].filter(([, value]) => value.hasPrediction)) : overrides;
        const matchesAudit = browseFixtures && (wonFirst || resultFilter || options.includePerformance !== false)
          ? await timedRequestPhase("list-forecast-results", () => readMatchesForecastAudit(tx, predictionSql, {
            query, asOf, providerOdds, window: range.window, embargoRunIds, result: resultFilter,
            winnersOnly: wonFirst && options.includePerformance === false,
          })) : null;
        const filteredSql = resultFilter && matchesAudit ? restrictFeedResultSql(predictionSql, matchesAudit.matching, true)
          : resultFilter && !officialOnly && !officialResult ? await timedRequestPhase("list-outcome-filter",
            () => filterFeedResult(tx, predictionSql, resultFilter, undefined, resultOverrides)) : predictionSql;
        const matched = matchesAudit?.matching;
        // Small exact drill-downs rank only their matched fixtures on the count and page reads.
        const resultJoins = resultFilter && filteredSql.exactOutcome && matched?.length && matched.length <= feedQueryRules.maximumPageSize
          ? filteredSql.joinsForFixtures(matched) : null;
        const sql = resultJoins ? { ...filteredSql, countJoins: resultJoins, pageJoins: resultJoins } : filteredSql;
        const originalOrder = officialQuery && officialScope ? officialOccurrenceFilters(officialScope, Prisma.sql`f.kickoff`, Prisma.sql`f.status`) : null;
        const strictJoins = officialQuery ? Prisma.sql`FROM JSON_TABLE(${JSON.stringify([...matchesOfficial ?? []].map(
          ([id, { pick, kickoffAt, status }]) => [id, kickoffAt, status, pick.probability]))}, '$[*]' COLUMNS (
            id VARCHAR(36) PATH '$[0]', kickoffAt BIGINT PATH '$[1]', status VARCHAR(24) PATH '$[2]',
            probability DOUBLE PATH '$[3]')) AS officialRow JOIN FootballFixture f
          ON f.id=CONVERT(officialRow.id USING utf8mb4) COLLATE utf8mb4_bin ${feedFixtureRelations}` : null;
        const supplementalScope = widerForecasts ? await timedRequestPhase("list-forecast-scope",
          () => readSupplementalForecastScope(tx, sql, [...matchesOfficial?.keys() ?? []])) : null;
        const supplementalPicks = supplementalScope?.fixtures ? await timedRequestPhase("list-forecast-picks", () =>
          readSupplementalForecastPicks(tx, query, supplementalScope.fixtures!, providerOdds && !priceAfterPaging,
            [...automatic.values()], manual, asOf)) : null;
        let widenedRows: Prisma.Sql | null = null;
        if (strictJoins && supplementalScope && supplementalPicks?.length !== 0) {
          let rows: Prisma.Sql;
          if (supplementalPicks) rows = materializedForecastPickRows(supplementalPicks);
          else {
            const unpriced = restrictFeedResultSql(sql, supplementalScope.officialIds, false);
            const { pageJoins } = feedSql(query, range, competitionIds, providerOdds, search, context.completedOnly,
              publishedOnly, historyBefore, publishedForecasts, [...automatic.values()], manual, embargoRunIds, asOf, { supplementalScope });
            rows = Prisma.sql`${pageJoins} ${unpriced.searchJoin} WHERE ${unpriced.where}`;
          }
          widenedRows = withLocalForecastRows(strictJoins, rows, originalOrder?.searchTerms ?? null);
        }
        const onlyOfficialRows = !!strictJoins && !widenedRows;
        const searchExact = widenedRows && originalOrder?.exact ? Prisma.sql`widenedRow.exactName` : originalOrder ? originalOrder.exact : sql.exact;
        const selectionWhere = officialQuery ? Prisma.sql`TRUE` : sql.where;
        const searchJoins = officialQuery ? Prisma.empty : sql.searchJoin;
        // Start with the indexed date cohort. Choosing the competition/season
        // join first scans its entire archive before applying the date window.
        // Options cover the entire date cohort, independently of applied filters/page.
        // The window total is evaluated before LIMIT, so it also gives the exact
        // known count without reading the whole cohort a second time.
        type LeagueRow = { id: string; name: string | null; country: string | null; logoUrl: string | null; fixtures: bigint };
        const leagueRows = await tx.$queryRaw<(LeagueRow & { knownFixtures: bigint | Prisma.Decimal })[]>(Prisma.sql`
          SELECT STRAIGHT_JOIN l.id, l.name, l.country, l.logoUrl, COUNT(*) AS fixtures,SUM(COUNT(*)) OVER () AS knownFixtures ${sql.cohortJoins} WHERE ${sql.scope}
          GROUP BY l.id, l.name, l.country, l.logoUrl ORDER BY l.name, l.country, l.id LIMIT 1001`);
        const archivedIds = officialQuery && official ? [...official].filter(([, choice]) => choice.rescheduled || choice.correctedKickoff).map(([id]) => id) : [];
        const archivedLeagues = archivedIds.length ? await tx.$queryRaw<LeagueRow[]>(Prisma.sql`
          SELECT l.id, l.name, l.country, l.logoUrl, COUNT(*) AS fixtures FROM FootballFixture f ${feedFixtureRelations}
          WHERE f.id IN (${Prisma.join(archivedIds)}) AND NOT COALESCE((${sql.scope}), FALSE)
          GROUP BY l.id,l.name,l.country,l.logoUrl`) : [];
        const leagueOptions = new Map<string, StoredMatchFeedResponse["leagues"][number]>();
        for (const { id, name, country, logoUrl, fixtures } of [...leagueRows, ...archivedLeagues]) {
          leagueOptions.set(id, { id, name, country, logoUrl: isSafeRemoteImageUrl(logoUrl) ? logoUrl : null,
            fixtures: (leagueOptions.get(id)?.fixtures ?? 0) + Number(fixtures) });
        }
        const knownFixtures = Number(leagueRows[0]?.knownFixtures ?? 0) + archivedLeagues.reduce((sum, row) => sum + Number(row.fixtures), 0);
        const leagues = [...leagueOptions.values()];
        const [matching] = (onlyOfficialRows || supplementalPicks !== null) && !searchExact
          ? [{ total: (matchesOfficial?.size ?? 0) + (supplementalPicks?.length ?? 0), available: null, performanceAvailable: null,
          void: null, exact: null }] : await timedRequestPhase("list-count", () => tx.$queryRaw<{ total: bigint; available: bigint | Prisma.Decimal | null; performanceAvailable: bigint | Prisma.Decimal | null;
          void: bigint | Prisma.Decimal | null; exact: bigint | Prisma.Decimal | null }[]>(Prisma.sql`
          SELECT STRAIGHT_JOIN COUNT(*) AS total, ${officialQuery ? Prisma.sql`NULL AS available,NULL AS performanceAvailable,NULL AS void` : Prisma.sql`
            SUM(CASE WHEN ${sql.displayAvailable} THEN 1 ELSE 0 END) AS available,
            SUM(CASE WHEN ${sql.pickAvailable} THEN 1 ELSE 0 END) AS performanceAvailable,
            SUM(CASE WHEN ${sql.pickAvailable} AND c.state='void' THEN 1 ELSE 0 END) AS void`},
            ${searchExact ? Prisma.sql`SUM(CASE WHEN ${searchExact} THEN 1 ELSE 0 END)` : Prisma.sql`NULL`} AS exact
          ${widenedRows ?? strictJoins ?? sql.countJoins} ${searchJoins} WHERE ${selectionWhere}`));
        if (!matching) throw new MatchFeedError("unavailable");
        const total = Number(matching.total);
        const fillsDefaultForecast = browseFixtures && useDefaultFeatured;
        const matchingWithMarket = fillsDefaultForecast || predictedMatchesOnly || pricedOnly || officialQuery || officialResult || pricedAnyFixtures
          ? total : Number(matching.available ?? 0);
        const legacyPerformanceAvailable = Number(matching.performanceAvailable ?? 0);
        const visibleOverrides = resultOverridesFor(resultOverrides, query.result);
        const matchingWithPerformancePick = matchesAudit && (!wonFirst || options.includePerformance !== false) ? matchesAudit.performance.total - matchesAudit.performance.unavailable
          : officialOnly || officialResult ? total : widerForecasts ? matchesOfficial?.size ?? 0
          : pricedDisplay ? [...pricedDisplay.values()].filter(({ pricedFallback }) => !pricedFallback).length
          : exactMembership ? total : adjustPerformanceAvailability(legacyPerformanceAvailable, visibleOverrides);
        const includePerformanceCoverage = !query.includeScheduled && (!browseFixtures || options.includePerformance !== false || officialResult);
        const performance = query.includeScheduled || widerForecasts || options.includePerformance === false ? null
          : matchesAudit ? matchesAudit.performance
          : matchesOfficial && !exactForecast ? summarizeOfficialFeedMembership(total, matchesOfficial.values())
          : await readFeedPerformance(tx, sql, { total, available: legacyPerformanceAvailable, void: Number(matching.void ?? 0) }, cohortCache ? {
            key: feedPerformanceCacheKey(sql, query.locale, providerOdds), nowMs: asOf } : undefined, undefined, visibleOverrides);
        // When wins lead, exact and similar matches can recur in both partitions.
        const exactMatches = searchExact ? Number(matching.exact ?? 0) : null;
        type SelectedRow = { id: string; exactName?: number | bigint | boolean; projected?: number | bigint | boolean; source?: FeedSelectedPick["source"] | "local-baseline" | null } &
          Partial<{ [Field in Exclude<keyof FeedSelectedPick, "source">]: FeedSelectedPick[Field] | null }>;
        const winners = new Set(wonFirst ? matchesAudit?.winners : undefined);
        if (wonFirst && !matchesAudit) {
          if (officialQuery) for (const [id, choice] of matchesOfficial ?? []) if (choice.result === "won") winners.add(id);
          const displays = new Map<string, FeaturedSettlementPick>();
          if (widenedRows) {
            const supplemental = await tx.$queryRaw<{ id: string; marketKey: string; selection: string }[]>(Prisma.sql`
              SELECT f.id,widenedRow.marketKey,widenedRow.selection ${widenedRows}
              WHERE widenedRow.projected AND f.status IN (${Prisma.join(playedFinalFixtureStatuses)})`);
            for (const row of supplemental) displays.set(row.id, { key: row.marketKey, selection: row.selection });
          } else if (!officialQuery && useDefaultFeatured) {
            const featured = pricedDisplay ?? await readPricedDisplayMembership(tx, baseSql, asOf, providerOdds, query.locale);
            for (const [id, choice] of featured) displays.set(id, choice);
          } else if (!officialQuery) {
            const audit = await readFeedResultOverrides(tx, baseSql, { publishedForecasts, useDefaultFeatured, includeSettlements: true });
            for (const [id, choice] of audit) if (choice.result === "won") winners.add(id);
          }
          const displayed = [...displays];
          for (let index = 0; index < displayed.length; index += 500) {
            const settlements = await readFeaturedSettlements(tx, new Map(displayed.slice(index, index + 500)));
            for (const [id, result] of settlements) if (result.status === "correct" || result.status === "half-win") winners.add(id);
          }
        }
        const won = winners.size ? feedFixtureMembership([...winners], true) : undefined;
        const ordering = widenedRows
          ? feedFixtureOrder(query, Prisma.sql`widenedRow.kickoffAt`, Prisma.sql`widenedRow.status`, Prisma.sql`widenedRow.rankingProbability`,
            searchExact ? [Prisma.sql`widenedRow.exactName`, Prisma.sql`widenedRow.coveredWords`, Prisma.sql`widenedRow.relevance`] : null, true, won)
          : onlyOfficialRows
            ? feedFixtureOrder(query, Prisma.sql`officialRow.kickoffAt`, Prisma.sql`officialRow.status`, Prisma.sql`officialRow.probability`,
              originalOrder?.searchTerms ?? null, true, won)
            : feedFixtureOrder(query, Prisma.sql`f.kickoff`, Prisma.sql`f.status`, sql.displayProbability, sql.searchTerms, false, won);
        const selected = await timedRequestPhase(continuation ? "list-continuation-order" : "list-order",
          () => tx.$queryRaw<SelectedRow[]>(Prisma.sql`SELECT STRAIGHT_JOIN f.id
          ${widenedRows ? Prisma.sql`,widenedRow.projected,widenedRow.marketKey,widenedRow.selection,widenedRow.probability,widenedRow.source,
            widenedRow.priceHundredths,widenedRow.confidence,widenedRow.exactPrice`
            : !onlyOfficialRows && sql.projectPick ? Prisma.sql`,(${sql.displayUsesProjection}) AS projected,${selectedFeedPickColumns}` : Prisma.empty}
          ${wonFirst && searchExact ? Prisma.sql`,(${searchExact}) AS exactName` : Prisma.empty}
          ${ordering.columns}
          ${widenedRows ?? strictJoins ?? sql.pageJoins} ${searchJoins} ${ordering.joins} WHERE ${selectionWhere}
          ORDER BY ${ordering.order} LIMIT ${prefixLength + recordLimit} OFFSET ${firstOffset}`));
        let firstPage = query.page;
        if (continuation) {
          const prefix = selected.slice(0, prefixLength).map(({ id }) => id);
          const actual = createHash("sha256").update(feedContinuationEvidence(continuation.firstPage, prefix)).digest("hex");
          if (prefix.length !== prefixLength || actual !== continuation.hash) {
            if (!rebaseOnDrift || prefixLength + recordLimit > maximumFeedWindowRecords) return null;
            firstPage = continuation.firstPage;
          }
        }
        const rebased = firstPage !== query.page;
        const rows = continuation && !rebased ? selected.slice(prefixLength) : selected;
        const effectiveOffset = rebased ? firstOffset : offset, effectiveLimit = rebased ? prefixLength + recordLimit : recordLimit;
        if (rows.length !== Math.min(effectiveLimit, Math.max(0, total - effectiveOffset)) || new Set(rows.map(({ id }) => id)).size !== rows.length)
          throw new MatchFeedError("unavailable");
        const dates = await storedFeedCoverage(tx, sourceRange), partial = dates.some((date) => !date.authoritative);
        const { run, window } = await storedFeedRunContext(tx, reportingToday, range, embargoRunIds);
        if (run?.phase === "updating") run.message = messages.text("feed.updating");
        const records = await timedRequestPhase("list-hydration", async () => {
          const hydrated: Awaited<ReturnType<typeof storedFeedFixtures>> = [];
          for (let index = 0; index < rows.length; index += feedQueryRules.maximumPageSize) {
            const ids = rows.slice(index, index + feedQueryRules.maximumPageSize).map(({ id }) => id);
            const originalOccurrences = new Map(ids.flatMap(id => {
              const member = officialQuery ? matchesOfficial?.get(id) : null;
              return member?.original ? [[id, { ...member.original, status: member.status, rescheduled: member.rescheduled === true }]] as const : [];
            }));
            hydrated.push(...await storedFeedFixtures(tx, ids, false, window, query.locale,
              { prices: providerOdds && !officialQuery, preferRecommendation: !publishedForecasts, asOf, embargoRunIds, originalOccurrences }));
          }
          const exact = wonFirst && searchExact ? new Set(rows.filter(row => row.exactName).map(row => row.id)) : null;
          return hydrated.map(record => {
            if (exact) record.similarMatch = !exact.has(record.fixtureId);
            if (winners.has(record.fixtureId)) record.wonPriority = true;
            return record;
          });
        });
        const showOfficial = officialOnly || officialResult;
        const replayIds = publishedForecasts && !useDefaultFeatured && !showOfficial && !widerForecasts ? records.filter(({ kickoffAt, status, forecast, cycle }) =>
          kickoffAt !== null && (status === "live" || isPlayedFinalStatus(status)) && (!forecast || cycle?.state === "closed"))
          .map(({ fixtureId }) => fixtureId) : [];
        const replays = await readNovemberReplayProjections(tx, replayIds);
        const frozen = !fillsDefaultForecast && publishedForecasts && useDefaultFeatured && !showOfficial && !widerForecasts
          ? await readFrozenLocalFeaturedPicks(tx, records.filter(({ status, forecast, cycle }) =>
            forecast && eligibleFrozenFeaturedStatus(status, cycle?.state)).map(({ fixtureId }) => fixtureId))
          : null;
        const fallbackIds = !pricedDisplay && frozen && providerOdds ? records.filter(({ fixtureId, status, forecast, cycle }) =>
          forecast && eligibleFrozenFeaturedStatus(status, cycle?.state) && frozen.get(fixtureId)?.status !== "priced").map(({ fixtureId }) => fixtureId) : [];
        const fallbacks = fallbackIds.length ? await readPricedForecastFallbacks(tx, fallbackIds, asOf, providerOdds, query.locale) : null;
        const pageRows = new Map(rows.map((row) => [row.id, row]));
        const exactBaselineByFixture = new Map(exactBaselines.map(({ fixtureId, projection }) => [fixtureId, projection]));
        for (const record of records) {
          const officialChoice = officialQuery || officialResult ? matchesOfficial?.get(record.fixtureId) : undefined;
          if (officialChoice?.correctedKickoff && officialChoice.original) record.kickoffAt = utcInstantFromEpochMilliseconds(officialChoice.original.kickoffAt);
          const date = record.kickoffAt === null ? null : getReportingDate(record.kickoffAt);
          record.partialCoverage = dates.find((entry) => entry.date === date)?.authoritative !== true;
          if (fillsDefaultForecast) continue;
          const { projected, marketKey, selection, probability, source, priceHundredths, confidence, exactPrice } = pageRows.get(record.fixtureId)!;
          if (source === "local-baseline") {
            record.baselinePrediction = exactBaselineByFixture.get(record.fixtureId)!;
            continue;
          }
          const ranked = automatic.get(record.fixtureId);
          const automaticPick = ranked && ranked.marketKey === marketKey && ranked.selection === selection ? ranked : undefined;
          const shown = marketKey != null && selection != null && probability != null && source != null
            ? { marketKey, selection, probability: automaticPick?.probability ?? probability, source, priceHundredths: priceHundredths ?? null,
              confidence: confidence ?? null, exactPrice: automaticPick?.priceDecimal ?? exactPrice ?? undefined } : null;
          const replay = replays.get(record.fixtureId);
          const frozenPick = frozen?.get(record.fixtureId);
          const fallback = fallbacks?.get(record.fixtureId);
          if (showOfficial || widerForecasts && officialChoice) {
            const chosen = officialChoice;
            if (!chosen) throw new MatchFeedError("unavailable");
            if (chosen.frozen) record.featuredDecisionFrozen = true;
            if (chosen.rescheduled && chosen.original) record.originalOccurrenceRevision = chosen.original.revisionId;
            record.featuredPrediction = providerOdds ? { ...chosen.pick,
              ...(chosen.result === "void" || chosen.result === "cancelled" ? { settlementStatus: "void" as const } : {}) } : null;
          } else if (pricedDisplay) {
            if (frozenPick) record.featuredDecisionFrozen = true;
            record.featuredPrediction = pricedDisplay.get(record.fixtureId) ?? null;
          } else if (replay && shown && confidence == null) {
            const display = projectRetrospectiveForecast(record, replay, query.locale, shown, providerOdds);
            if (!display) throw new MatchFeedError("unavailable");
            if (display.card) record.retrospective = display.card;
            else record.retrospectiveSuppression = display.metadata;
          } else if (frozenPick || fallback) {
            if (!browseFixtures || frozenPick?.version === "local-featured-pre-match-v11" || providerOdds && frozenPick?.status === "priced" || fallback) {
              if (frozenPick) record.featuredDecisionFrozen = true;
              record.featuredPrediction = providerOdds && frozenPick?.status === "priced" ? toFeaturedLocalDecision(frozenPick, query.locale) : fallback ?? null;
            }
          } else if (!browseFixtures && !widerForecasts && publishedForecasts && useDefaultFeatured && (record.status !== "scheduled" || record.cycle?.state !== "open")) {
            record.featuredPrediction = null;
          } else if (projected) {
            const display = shown ? displayFeedSelectedPick(shown, query.locale) : null;
            if (shown && !display) throw new MatchFeedError("unavailable");
            record.filteredPrediction = display;
          }
        }
        if (priceAfterPaging && providerOdds) {
          const picks = new Map(records.flatMap(record => record.filteredPrediction
            ? [[record.fixtureId, { pick: record.filteredPrediction }] as const] : []));
          const priced = await withMatchesPickPrices(tx, picks, asOf);
          for (const record of records) {
            const item = priced.get(record.fixtureId);
            if (item) record.filteredPrediction = item.pick;
          }
        }
        if (fillsDefaultForecast) await timedRequestPhase("list-forecast-display",
          () => projectMatchesForecasts(tx, records, { query, asOf, providerOdds }, true));
        if (browseFixtures) await gradeMatchesForecastCards(tx, records, { query, asOf, providerOdds });
        const finalPicks = new Map<string, FeaturedSettlementPick>();
        for (const record of records) {
          const pick = record.retrospective?.pick ?? record.filteredPrediction ?? record.featuredPrediction;
          if (pick && !matchesOfficial?.get(record.fixtureId)?.rescheduled && (isPlayedFinalStatus(record.status) ||
            (record.filteredPrediction || record.featuredDecisionFrozen || record.featuredPrediction?.pricedFallback) && record.cycle?.state === "void"))
            finalPicks.set(record.fixtureId, pick);
        }
        const exactSettlements = await readFeaturedSettlements(tx, finalPicks);
        for (const record of records) {
          const settlementStatus = exactSettlements.get(record.fixtureId)?.status;
          if (!settlementStatus) continue;
          if (record.retrospective) record.retrospective = { ...record.retrospective, pick: { ...record.retrospective.pick, settlementStatus } };
          else if (record.filteredPrediction) record.filteredPrediction = { ...record.filteredPrediction, settlementStatus };
          else if (record.featuredPrediction) record.featuredPrediction = { ...record.featuredPrediction, settlementStatus };
        }
        const totalPages = Math.ceil(total / query.pageSize), lastPage = Math.max(firstPage, Math.min(through ?? query.page, totalPages));
        const snapshotAt = Math.max(asOf, ...records.map((record) => (record.retrospective ?? record.retrospectiveSuppression)?.activatedAt ?? asOf));
        const keys: Partial<Record<StoredMatchFeedResponse["state"], TextKey>> = { "data-unavailable": "feed.dataUnavailable", "no-fixtures": "feed.noFixtures",
          "no-filter-matches": "feed.noFilterMatches", "page-out-of-range": "feed.pageOutOfRange", "insufficient-data": "feed.insufficientData" };
        return Array.from({ length: lastPage - firstPage + 1 }, (_, index) => {
          const page = firstPage + index, start = index * query.pageSize, pageRecords = records.slice(start, start + query.pageSize);
          const nextPage = page < totalPages && page < feedQueryRules.maximumPage ? page + 1 : null;
          const previousPage = page > 1 ? Math.max(1, Math.min(page - 1, totalPages)) : null;
          const state = knownFixtures === 0 ? partial ? "data-unavailable" : "no-fixtures"
            : total === 0 ? "no-filter-matches" : pageRecords.length === 0 ? "page-out-of-range"
            : !browseFixtures && !query.includeScheduled && matchingWithMarket === 0 ? "insufficient-data" : "ready";
          return { performance, ...versions, ...(wonFirst && { wonFirst: true as const }), leagues, records: pageRecords, page, nextPage, previousPage, pageSize: query.pageSize, total, totalPages,
            links: { next: pageLink(query, today, nextPage), previous: pageLink(query, today, previousPage) }, asOf: snapshotAt, today,
            range: { from: nominal.startDate, to: nominal.endDate, ...nominal.window }, state, message: keys[state] ? messages.text(keys[state]!) : null,
            coverage: { partial, knownFixtures, matchingWithMarket, ...(includePerformanceCoverage && { matchingWithPerformancePick }), dates }, run,
            search: query.search ? { exact: exactMatches ?? 0, similar: total - (exactMatches ?? 0) } : null };
        });
      }, { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30_000 }));
      const read = async () => {
        const pages = await readStoredPages();
        // The database boundary wraps thrown transaction errors as unavailable.
        if (pages === null) throw new MatchFeedError("changed");
        // The snapshot is complete. Release the connection before response-only validation and serialization.
        return timedRequestPhase("list-response", async () => pages.map((page) => {
          const response = storedMatchFeedResponseSchema.parse(page);
          if (Buffer.byteLength(JSON.stringify(response), "utf8") > matchFeedRules.maximumResponseBytes) throw new MatchFeedError("unavailable");
          return freezeEvidence(response);
        }));
      };
      const useCompleteForecast = publishedForecasts && useDefaultFeatured && !pricedOnly && !officialQuery && !officialResult;
      const decorate = async (response: StoredMatchFeedResponse) => {
        const current = providerOdds && !officialQuery ? await timedRequestPhase("list-odds",
          () => withFeedOdds(database, response, asOf, allowInPlayOdds, !publishedForecasts)) : response;
        return useCompleteForecast ? timedRequestPhase("list-featured",
          () => withUpcomingFeaturedOutcomes(database, current, asOf, providerOdds, query.locale, browseFixtures || query.includeScheduled, query.viewerCountry)) : current;
      };
      const todayList = (browseFixtures || predictedMatchesOnly) && publishedForecasts && !publishedOnly && !context.completedOnly
        && options.includePerformance === false && !query.zone && query.pageSize === feedQueryRules.pageSize
        && range.dayCount === 1 && range.startDate === reportingToday
        && (query.result === undefined || query.result === "pending")
        && activeFeedFilterCount(query) === Number(query.result === "pending");
      const readCached = <T>(load: () => Promise<T>, parse: (value: unknown) => T) => cohortCache && !continuation && !pricedOnly ? timedRequestPhase("list-cache", () => {
        const descriptor = publicCacheDescriptor({ kind: "feed", locale: query.locale, now: asOf, range: sourceRange,
          deadlineAt: getDayBoundsInTimeZone(today, query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone).endExclusive,
          query: { ...query, ...(through === undefined ? {} : { through }),
            projection: "match-feed-list-v52", forecastVisibility, wonFirst: context.wonFirst === true,
            providerOdds, completedOnly: context.completedOnly === true,
            publishedOnly, publishedForecasts, predictedMatchesOnly, browseFixtures, exactForecast, includePerformance: options.includePerformance !== false, today, dates: { from: range.startDate, to: range.endDate } },
          scope: [...competitionIds].sort((a, b) => a - b), parse });
        // Keep a normal live-refresh window for busy Today pages. The same
        // date, catalog and progress generations still invalidate immediately.
        return cohortCache.read(todayList ? { ...descriptor, lifetimeMs: publicCacheRules.todayFeedListMs } : descriptor, load);
      }) : load();
      if (through !== undefined || rebaseOnDrift) {
        const pages = through === undefined ? await read() : await readCached(read, (value) => {
          const window = storedFeedWindowSchema.parse(value), first = window[0]!;
          if (!first.paginationVersion || window.length !== Math.max(1, Math.min(through, first.totalPages) - query.page + 1)
            || window.some((page, index) => page.page !== query.page + index || page.pageSize !== query.pageSize
              || page.paginationVersion !== first.paginationVersion || page.performanceVersion !== first.performanceVersion
              || page.asOf !== first.asOf || page.total !== first.total)
            || new Set(window.flatMap((page) => page.records.map((record) => record.fixtureId))).size
              !== window.reduce((total, page) => total + page.records.length, 0)) throw new MatchFeedError("unavailable");
          return window;
        });
        // Display overlays use their independent clocks and preserve the audited order and membership.
        const decorated = await decorate({ ...pages[0]!, records: pages.flatMap((page) => page.records) });
        return freezeEvidence(pages.map((page, index) => ({ ...page, asOf: decorated.asOf,
          records: decorated.records.slice(index * query.pageSize, (index + 1) * query.pageSize) })));
      }
      const readPage = async () => (await read())[0]!;
      return [await decorate(await readCached(readPage, (value) => storedMatchFeedResponseSchema.parse(value)))];
    } catch (error) {
      if (error instanceof MatchFeedError) throw error;
      throw new MatchFeedError("unavailable");
    }
  }
  return Object.freeze({
    async query(input: FeedParameters, context: MatchFeedReadContext = {}) { return (await readPages(input, context))[0]!; },
    queryWindow(input: FeedParameters, through: number, context: MatchFeedReadContext = {}) { return readPages(input, context, through); },
    async queryContinuation(input: FeedParameters, prefix: FeedContinuationPrefix, context: MatchFeedReadContext = {}):
      Promise<FeedContinuationResult<StoredMatchFeedResponse>> {
      const pages = await readPages(input, { ...context, continuation: prefix }, undefined, true);
      return pages[0]!.page === prefix.firstPage ? { pages } : { page: pages[0]! };
    },
  });
}
