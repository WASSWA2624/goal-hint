import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getDayBoundsInTimeZone } from "../../domain/device-calendar.ts";
import { feedContinuationEvidence, supportsFeedContinuation, type FeedContinuationPrefix, type FeedContinuationResult } from "../../domain/feed-continuation.ts";
import { isLocalFootballDevelopment } from "../../domain/development-demo.ts";
import { addReportingDays, getReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type Clock, type ReportingDate, type ReportingDateRange } from "../../domain/calendar.ts";
import { activeFeedFilterCount, feedQueryKey, getFeedToday, parseFeedQuery, resolveFeedDates, serializeFeedQuery, feedQueryRules, maximumCompetitionScope, type FeedParameters, type FeedQuery } from "../../domain/feed-query.ts";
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
import { feedSql, historicalFeedCutoff, storedFeedCoverage, storedFeedRunContext } from "./feed-read.ts";
import { forecastEmbargoRunIds, forecastVisibilityPhase } from "./forecast-embargo.ts";
import { storedFeedSearch } from "./feed-search.ts";
import { storedFeedFixtures } from "./fixture-read.ts";
import { feedPerformanceCacheKey, readFeedPerformance, restrictFeedPredictionSql, restrictFeedResultSql } from "./feed-performance.ts";
import { adjustPerformanceAvailability, filterFeedResult, readFeedResultOverrides, readOfficialFeedMembership, readPricedDisplayMembership, resultOverridesFor } from "./feed-result-filter.ts";
import { withFeedOdds, withUpcomingFeaturedOutcomes } from "./feed-odds.ts";
import { performanceFeedQuery } from "../../domain/feed-performance-summary.ts";
import { publicCacheDescriptor, publicCacheRules, type PublicResponseCache } from "../cache/public-cache.ts";
import { readPublicCacheGenerations } from "../cache/mysql-public-cache.ts";
import { prepareDemoRange } from "../demo/read-seed.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { isPlayedFinalStatus } from "../../domain/market-settlement.ts";
import { matchesPredictionResult } from "../../domain/performance-summary.ts";
import { readNovemberReplayProjections } from "../intelligence/november-replay-store.ts";
import { displayFeedSelectedPick, projectRetrospectiveForecast } from "./retrospective-picks.ts";
import { selectedFeedPickColumns, type FeedSelectedPick } from "./feed-selected-picks.ts";
import { isDefaultFeaturedScope } from "./default-featured-scope.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { readFeaturedSettlements, type FeaturedSettlementPick } from "./featured-settlement.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { summarizeOfficialFeedMembership } from "./official-performance.ts";
import { readFeedAutomaticPicks } from "./feed-automatic-picks.ts";
import { readFeedManualExactQuotes, requestedFeedManualQuotes } from "./feed-manual-quotes.ts";
import { restrictFeedPricedFixtures } from "./feed-priced-fixtures.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";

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
  const dates = resolveFeedDates(query, today);
  // Pin relative dates so next/previous links keep their range across midnight.
  return `/api/matches?${serializeFeedQuery({ ...query, page: number, dates: dates.dayCount === 1
    ? { kind: "date", date: dates.startDate } : { kind: "range", from: dates.startDate, to: dates.endDate } }, today)}`;
}

/** Derive list and aggregate revisions from one source snapshot and identify the aggregate cohort across revisions. */
export async function storedFeedVersions(tx: Prisma.TransactionClient, query: FeedQuery, today: ReportingDate,
  sourceRange: ReportingDateRange, competitionIds: readonly number[], completedOnly = false, publishedOnly = false,
  historyBefore: number | null = null, providerOdds = publicPolicy.features.providerOdds, publishedForecasts = publishedOnly,
  predictedMatchesOnly = false, manualQuoteRevision?: string, visibility = "released") {
  const tags = ["global:catalog", ...Array.from({ length: sourceRange.dayCount }, (_, day) => `date:${addReportingDays(sourceRange.startDate, day)}`)];
  const generations = await readPublicCacheGenerations(tx, tags);
  const projection = { completedOnly, publishedOnly, historyBefore, providerOdds, publishedForecasts, visibility,
    scope: [...competitionIds].sort((a, b) => a - b) };
  const performance = { ...projection, query: feedQueryKey(performanceFeedQuery(query), today) };
  const manualQuotes = manualQuoteRevision === undefined ? {} : { manualQuoteRevision };
  return {
    paginationVersion: evidenceFingerprint({ contract: "feed-pagination-v17", ...projection, query: feedQueryKey(query, today),
      ...(predictedMatchesOnly ? { predictedOnly: true } : {}), ...manualQuotes, generations }),
    performanceVersion: evidenceFingerprint({ contract: "feed-pagination-v17", ...performance, ...manualQuotes, generations }),
    performanceScope: evidenceFingerprint({ contract: "feed-performance-scope-v4", ...performance }),
  };
}

export type MatchFeedReadContext = Readonly<{ locale?: string; routeDate?: string; completedOnly?: boolean;
  publishedOnly?: boolean; publishedForecasts?: boolean; predictedMatchesOnly?: boolean; continuation?: FeedContinuationPrefix }>;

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
    const query = parseMatchFeedQuery(input, reportingToday, { ...context, providerOdds, asOf });
    const useDefaultFeatured = isDefaultFeaturedScope(query);
    const pricedAnyFixtures = query.pricedFixturesOnly && query.picks === "all" && useDefaultFeatured;
    const predictedMatchesOnly = context.predictedMatchesOnly === true && !pricedAnyFixtures;
    const officialOnly = query.picks === "best";
    const officialResult = publishedForecasts && Boolean(query.result);
    const pricedOnly = publishedForecasts && useDefaultFeatured && query.picks === "only";
    const listQuery = pricedOnly ? { ...query, picks: "all" as const } : query;
    const recordLimit = ((through ?? query.page) - query.page + 1) * query.pageSize;
    if (through !== undefined && (!Number.isSafeInteger(through) || through <= query.page || through > feedQueryRules.maximumPage ||
      recordLimit > maximumFeedWindowRecords)) throw new MatchFeedError("invalid-query");
    const offset = (query.page - 1) * query.pageSize;
    const continuation = context.continuation;
    if (continuation && (through !== undefined || !/^[a-f0-9]{64}$/u.test(continuation.hash)
      || !supportsFeedContinuation(continuation.firstPage, query.page, query.pageSize))) throw new MatchFeedError("invalid-query");
    const firstOffset = continuation ? (continuation.firstPage - 1) * query.pageSize : offset;
    const prefixLength = offset - firstOffset;
    const today = getFeedToday(query, asOf), range = resolveFeedDates(query, today);
    const requestedManual = requestedFeedManualQuotes(query, providerOdds, !context.completedOnly && range.window.endExclusive > asOf);
    // Snapshot-only exact prices can change without a legacy public-price generation change.
    const cohortCache = requestedManual.length ? undefined : cache;
    const historyBefore = publishedOnly ? historicalFeedCutoff(query, range, today) : null;
    const messages = createMessages(query.locale);
    // Provider receipts and invalidations are keyed by EAT dates, which can straddle local dates.
    const sourceRange = validateReportingDateRange(getReportingDate(range.window.startInclusive),
      getReportingDate(utcInstantFromEpochMilliseconds(range.window.endExclusive - 1)), feedQueryRules.maximumDays + 2);
    try {
      await prepareDemoRange(database, sourceRange, asOf);
      if (query.search) await limiter.consume();
      const readStoredPages = () => timedRequestPhase("list-transaction", () => database.transaction(async (tx) => {
        const [search, embargoRunIds] = await Promise.all([storedFeedSearch(tx, query.search, range, competitionIds, query.locale, context.completedOnly),
          forecastEmbargoRunIds(tx, asOf)]);
        const cohort = feedSql(listQuery, range, competitionIds, providerOdds, search, context.completedOnly, publishedOnly && !pricedOnly,
          historyBefore, publishedForecasts, [], [], embargoRunIds, asOf);
        const [automatic, manual] = await Promise.all([
          readFeedAutomaticPicks(tx, query, cohort, asOf, providerOdds),
          readFeedManualExactQuotes(tx, requestedManual, cohort, asOf),
        ]);
        // Source writes (including live clock updates) and the generations commit atomically.
        const versions = await timedRequestPhase("list-generation", () => storedFeedVersions(tx, query, today, sourceRange,
          competitionIds, context.completedOnly, publishedOnly, historyBefore, providerOdds, publishedForecasts, predictedMatchesOnly,
          requestedManual.length ? evidenceFingerprint(manual) : undefined, forecastVisibility));
        const projectedSql = automatic.size || manual.length ? feedSql(query, range, competitionIds, providerOdds, search, context.completedOnly, publishedOnly,
          historyBefore, publishedForecasts, [...automatic.values()], manual, embargoRunIds, asOf) : cohort;
        const includeSettlements = Boolean(query.result || options.includePerformance !== false);
        const needsOfficialAudit = officialOnly || officialResult || publishedForecasts && options.includePerformance !== false;
        const auditOfficial = (sql: typeof projectedSql) => timedRequestPhase("list-official-membership",
          () => readOfficialFeedMembership(tx, sql, asOf, providerOdds, query.locale, includeSettlements));
        const officialBeforeOdds = providerOdds && needsOfficialAudit && query.pricedFixturesOnly && !officialOnly && useDefaultFeatured
          ? await auditOfficial(projectedSql) : null;
        const baseSql = await timedRequestPhase("list-priced-fixtures", () =>
          restrictFeedPricedFixtures(tx, projectedSql, query, asOf, providerOdds, officialBeforeOdds?.keys()));
        const defaultMembership = publishedForecasts && useDefaultFeatured && query.picks !== "only";
        // The exact SQL already requires a selected identity. Repeating membership solely to check it adds a full cohort rank.
        const exactMembership = predictedMatchesOnly && baseSql.exactOutcome && !includeSettlements;
        const pricedDisplay = pricedOnly ? await timedRequestPhase("list-membership",
          () => readPricedDisplayMembership(tx, baseSql, asOf, providerOdds, query.locale)) : null;
        const displaySql = pricedDisplay ? restrictFeedResultSql(baseSql, [...pricedDisplay.keys()], true) : baseSql;
        const resultFilter = query.result;
        const official = officialBeforeOdds && pricedDisplay ? new Map([...officialBeforeOdds].filter(([id]) => pricedDisplay.has(id)))
          : officialBeforeOdds ?? (needsOfficialAudit ? await auditOfficial(displaySql) : null);
        const matchesOfficial = official && resultFilter && (officialOnly || officialResult)
          ? new Map([...official].filter(([, choice]) => choice.frozen && matchesPredictionResult(choice.result, resultFilter))) : official;
        const overrides = !officialOnly && !officialResult && (query.result ||
          predictedMatchesOnly && !defaultMembership && !exactMembership && !pricedOnly || includeSettlements && !publishedForecasts) ? await timedRequestPhase("list-membership",
          () => readFeedResultOverrides(tx, baseSql, { publishedForecasts, useDefaultFeatured, includeSettlements },
            cohortCache ? { database, version: versions.performanceVersion, locale: query.locale, providerOdds } : undefined)) : new Map();
        const predictionSql = matchesOfficial && (officialOnly || officialResult) ? restrictFeedResultSql(displaySql, [...matchesOfficial.keys()], true)
          : pricedDisplay ? displaySql
          : !predictedMatchesOnly || exactMembership ? baseSql : defaultMembership ? { ...baseSql,
          where: Prisma.sql`${baseSql.where} AND ${baseSql.hasStoredForecastAttempt}`,
          pageJoins: baseSql.pageJoins === baseSql.cohortJoins ? baseSql.countJoins : baseSql.pageJoins,
        } : restrictFeedPredictionSql(baseSql, overrides);
        const resultOverrides = predictedMatchesOnly && !defaultMembership
          ? new Map([...overrides].filter(([, value]) => value.hasPrediction)) : overrides;
        const sql = resultFilter && !officialOnly && !officialResult ? await timedRequestPhase("list-outcome-filter",
          () => filterFeedResult(tx, predictionSql, resultFilter, undefined, resultOverrides)) : predictionSql;
        // Start with the indexed date cohort. Choosing the competition/season
        // join first scans its entire archive before applying the date window.
        // Options cover the entire date cohort, independently of applied filters/page.
        // The window total is evaluated before LIMIT, so it also gives the exact
        // known count without reading the whole cohort a second time.
        const leagueRows = await tx.$queryRaw<{ id: string; name: string | null; country: string | null; logoUrl: string | null; fixtures: bigint; knownFixtures: bigint | Prisma.Decimal }[]>(Prisma.sql`
          SELECT STRAIGHT_JOIN l.id, l.name, l.country, l.logoUrl, COUNT(*) AS fixtures,SUM(COUNT(*)) OVER () AS knownFixtures ${sql.cohortJoins} WHERE ${sql.scope}
          GROUP BY l.id, l.name, l.country, l.logoUrl ORDER BY l.name, l.country, l.id LIMIT 1001`);
        const leagues = leagueRows.map((row) => ({ id: row.id, name: row.name, country: row.country,
          logoUrl: isSafeRemoteImageUrl(row.logoUrl) ? row.logoUrl : null, fixtures: Number(row.fixtures) }));
        const [matching] = await timedRequestPhase("list-count", () => tx.$queryRaw<{ total: bigint; available: bigint | Prisma.Decimal | null; performanceAvailable: bigint | Prisma.Decimal | null;
          void: bigint | Prisma.Decimal | null; exact: bigint | Prisma.Decimal | null }[]>(Prisma.sql`
          SELECT STRAIGHT_JOIN COUNT(*) AS total, SUM(CASE WHEN ${sql.displayAvailable} THEN 1 ELSE 0 END) AS available,
            SUM(CASE WHEN ${sql.pickAvailable} THEN 1 ELSE 0 END) AS performanceAvailable,
            SUM(CASE WHEN ${sql.pickAvailable} AND c.state='void' THEN 1 ELSE 0 END) AS void,
            ${sql.exact ? Prisma.sql`SUM(CASE WHEN ${sql.exact} THEN 1 ELSE 0 END)` : Prisma.sql`NULL`} AS exact
          ${sql.countJoins} ${sql.searchJoin} WHERE ${sql.where}`));
        if (!matching) throw new MatchFeedError("unavailable");
        const total = Number(matching.total), knownFixtures = Number(leagueRows[0]?.knownFixtures ?? 0);
        const matchingWithMarket = predictedMatchesOnly || pricedOnly || officialOnly || officialResult || pricedAnyFixtures ? total : Number(matching.available ?? 0);
        const legacyPerformanceAvailable = Number(matching.performanceAvailable ?? 0);
        const visibleOverrides = resultOverridesFor(resultOverrides, query.result);
        const matchingWithPerformancePick = officialOnly || officialResult ? total
          : pricedDisplay ? [...pricedDisplay.values()].filter(({ pricedFallback }) => !pricedFallback).length
          : exactMembership ? total : adjustPerformanceAvailability(legacyPerformanceAvailable, visibleOverrides);
        const performance = options.includePerformance === false ? null
          : matchesOfficial ? summarizeOfficialFeedMembership(total, matchesOfficial.values())
          : await readFeedPerformance(tx, sql, { total, available: legacyPerformanceAvailable, void: Number(matching.void ?? 0) }, cohortCache ? {
            key: feedPerformanceCacheKey(sql, query.locale, providerOdds), nowMs: asOf } : undefined, undefined, visibleOverrides);
        // Exact matches precede similar results, so a record's position on its page tells which kind it is.
        const exactMatches = sql.exact ? Number(matching.exact ?? 0) : null;
        type SelectedRow = { id: string; projected?: number | bigint | boolean } &
          Partial<{ [Field in keyof FeedSelectedPick]: FeedSelectedPick[Field] | null }>;
        const selected = await timedRequestPhase(continuation ? "list-continuation-order" : "list-order",
          () => tx.$queryRaw<SelectedRow[]>(Prisma.sql`SELECT STRAIGHT_JOIN f.id
          ${sql.projectPick ? Prisma.sql`,(${sql.displayUsesProjection}) AS projected,${selectedFeedPickColumns}` : Prisma.empty}
          ${sql.pageJoins} ${sql.searchJoin} WHERE ${sql.where}
          ORDER BY ${sql.order} LIMIT ${prefixLength + recordLimit} OFFSET ${firstOffset}`));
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
            hydrated.push(...await storedFeedFixtures(tx, ids, false, window, query.locale,
              { prices: providerOdds, preferRecommendation: !publishedForecasts, asOf, embargoRunIds }));
          }
          return hydrated;
        });
        const replayIds = publishedForecasts && !useDefaultFeatured ? records.filter(({ kickoffAt, status, forecast, cycle }) =>
          kickoffAt !== null && (status === "live" || isPlayedFinalStatus(status)) && (!forecast || cycle?.state === "closed"))
          .map(({ fixtureId }) => fixtureId) : [];
        const replays = await readNovemberReplayProjections(tx, replayIds);
        const showOfficial = useDefaultFeatured && (officialOnly || officialResult);
        const frozen = publishedForecasts && useDefaultFeatured && !showOfficial
          ? await readFrozenLocalFeaturedPicks(tx, records.filter(({ status, forecast, cycle }) =>
            forecast && eligibleFrozenFeaturedStatus(status, cycle?.state)).map(({ fixtureId }) => fixtureId))
          : null;
        const fallbackIds = !pricedDisplay && frozen && providerOdds ? records.filter(({ fixtureId, status, forecast, cycle }) =>
          forecast && eligibleFrozenFeaturedStatus(status, cycle?.state) && frozen.get(fixtureId)?.status !== "priced").map(({ fixtureId }) => fixtureId) : [];
        const fallbacks = fallbackIds.length ? await readPricedForecastFallbacks(tx, fallbackIds, asOf, providerOdds, query.locale) : null;
        const pageRows = new Map(rows.map((row) => [row.id, row]));
        for (const record of records) {
          const date = record.kickoffAt === null ? null : getReportingDate(record.kickoffAt);
          record.partialCoverage = dates.find((entry) => entry.date === date)?.authoritative !== true;
          const { projected, marketKey, selection, probability, source, priceHundredths, confidence, exactPrice } = pageRows.get(record.fixtureId)!;
          const ranked = automatic.get(record.fixtureId);
          const automaticPick = ranked && ranked.marketKey === marketKey && ranked.selection === selection ? ranked : undefined;
          const shown = marketKey != null && selection != null && probability != null && source != null
            ? { marketKey, selection, probability: automaticPick?.probability ?? probability, source, priceHundredths: priceHundredths ?? null,
              confidence: confidence ?? null, exactPrice: automaticPick?.priceDecimal ?? exactPrice ?? undefined } : null;
          const replay = replays.get(record.fixtureId);
          const frozenPick = frozen?.get(record.fixtureId);
          const fallback = fallbacks?.get(record.fixtureId);
          if (showOfficial) {
            const chosen = matchesOfficial?.get(record.fixtureId);
            if (!chosen) throw new MatchFeedError("unavailable");
            if (chosen.frozen) record.featuredDecisionFrozen = true;
            record.featuredPrediction = providerOdds ? chosen.pick : null;
          } else if (pricedDisplay) {
            if (frozenPick) record.featuredDecisionFrozen = true;
            record.featuredPrediction = pricedDisplay.get(record.fixtureId) ?? null;
          } else if (replay && shown && confidence == null) {
            const display = projectRetrospectiveForecast(record, replay, query.locale, shown, providerOdds);
            if (!display) throw new MatchFeedError("unavailable");
            if (display.card) record.retrospective = display.card;
            else record.retrospectiveSuppression = display.metadata;
          } else if (frozenPick || fallback) {
            if (frozenPick) record.featuredDecisionFrozen = true;
            record.featuredPrediction = providerOdds && frozenPick?.status === "priced" ? toFeaturedLocalDecision(frozenPick, query.locale) : fallback ?? null;
          } else if (publishedForecasts && useDefaultFeatured && (record.status !== "scheduled" || record.cycle?.state !== "open")) {
            record.featuredPrediction = null;
          } else if (projected) {
            const display = shown ? displayFeedSelectedPick(shown, query.locale) : null;
            if (shown && !display) throw new MatchFeedError("unavailable");
            record.filteredPrediction = display;
          }
        }
        const finalPicks = new Map<string, FeaturedSettlementPick>();
        for (const record of records) {
          const pick = record.retrospective?.pick ?? record.filteredPrediction ?? record.featuredPrediction;
          if (pick && (isPlayedFinalStatus(record.status) || (record.featuredDecisionFrozen || record.featuredPrediction?.pricedFallback) && record.cycle?.state === "void"))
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
            : total === 0 ? "no-filter-matches" : pageRecords.length === 0 ? "page-out-of-range" : matchingWithMarket === 0 ? "insufficient-data" : "ready";
          return { performance, ...versions, leagues, records: pageRecords, page, nextPage, previousPage, pageSize: query.pageSize, total, totalPages,
            links: { next: pageLink(query, today, nextPage), previous: pageLink(query, today, previousPage) }, asOf: snapshotAt, today,
            range: { from: range.startDate, to: range.endDate, ...range.window }, state, message: keys[state] ? messages.text(keys[state]!) : null,
            coverage: { partial, knownFixtures, matchingWithMarket, matchingWithPerformancePick, dates }, run,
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
      const useCompleteForecast = publishedForecasts && useDefaultFeatured && !pricedOnly && !officialOnly && !officialResult;
      const decorate = async (response: StoredMatchFeedResponse) => {
        const current = providerOdds ? await timedRequestPhase("list-odds",
          () => withFeedOdds(database, response, asOf, allowInPlayOdds, !publishedForecasts)) : response;
        return useCompleteForecast ? timedRequestPhase("list-featured",
          () => withUpcomingFeaturedOutcomes(database, current, asOf, providerOdds, query.locale)) : current;
      };
      const todayList = predictedMatchesOnly && publishedForecasts && !publishedOnly && !context.completedOnly
        && options.includePerformance === false && !query.zone && query.pageSize === feedQueryRules.pageSize
        && range.dayCount === 1 && range.startDate === reportingToday
        && (query.result === undefined || query.result === "pending")
        && activeFeedFilterCount(query) === Number(query.result === "pending");
      const readCached = <T>(load: () => Promise<T>, parse: (value: unknown) => T) => cohortCache && !continuation && !pricedOnly ? timedRequestPhase("list-cache", () => {
        const descriptor = publicCacheDescriptor({ kind: "feed", locale: query.locale, now: asOf, range: sourceRange,
          deadlineAt: getDayBoundsInTimeZone(today, query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone).endExclusive,
          query: { ...query, ...(through === undefined ? {} : { through }), projection: 39, forecastVisibility, providerOdds, completedOnly: context.completedOnly === true,
            publishedOnly, publishedForecasts, predictedMatchesOnly, includePerformance: options.includePerformance !== false, today, dates: { from: range.startDate, to: range.endDate } },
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
