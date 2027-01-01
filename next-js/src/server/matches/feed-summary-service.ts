import "server-only";

import { z } from "zod";
import { getReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type Clock } from "../../domain/calendar.ts";
import { getDayBoundsInTimeZone } from "../../domain/device-calendar.ts";
import { feedPerformanceReplySchema, performanceFeedQuery } from "../../domain/feed-performance-summary.ts";
import { activeFeedFilterCount, feedQueryRules, getFeedToday, maximumCompetitionScope, selectsIndependentFeedOutcome, type FeedParameters } from "../../domain/feed-query.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { officialFeedPickFilter, officialFixtureFeedQuery } from "../../domain/official-feed-filters.ts";
import { publicCacheDescriptor, publicCacheRules, type CacheDescriptor, type PublicResponseCache } from "../cache/public-cache.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { prepareDemoRange } from "../demo/read-seed.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { MatchFeedError } from "./feed-error.ts";
import { feedPerformanceCacheKey, readFeedPerformance, restrictFeedResultSql } from "./feed-performance.ts";
import { feedSql, historicalFeedCutoff, resolveMatchFeedCohort } from "./feed-read.ts";
import { summarizeOfficialFeedMembership } from "./official-performance.ts";
import { storedFeedSearch } from "./feed-search.ts";
import { parseMatchFeedQuery, storedFeedVersions, type MatchFeedReadContext } from "./feed-service.ts";
import { forecastEmbargoRunIds, forecastVisibilityPhase } from "./forecast-embargo.ts";
import { createMysqlPublicSearchLimiter } from "./search-limit.ts";
import { readFeedAutomaticPicks, type FeedAutomaticPick } from "./feed-automatic-picks.ts";
import { readFeedManualExactQuotes, requestedFeedManualQuotes } from "./feed-manual-quotes.ts";
import { isDefaultFeaturedScope } from "./default-featured-scope.ts";
import { readFeedPricedFallbackCount } from "./feed-fallback-coverage.ts";
import { readFeedResultOverrides, readOfficialFeedMembership, readPricedDisplayMembership } from "./feed-result-filter.ts";
import { readMatchesForecastAudit } from "./feed-forecast-results.ts";
import { readMatchesBaselineChoices } from "./matches-baseline.ts";
import { restrictFeedPricedFixtures } from "./feed-priced-fixtures.ts";

const storedSummarySchema = feedPerformanceReplySchema.omit({ access: true }).extend({
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).refine((value) => value.performance.total === value.total);

/** Aggregate reads share the feed's scope, ranking, audit and invalidation rules, without hydrating a discarded page. */
export function createMatchFeedSummaryService(options: Readonly<{ database: DatabaseRuntime; competitionIds: readonly number[];
  clock?: Clock; cache?: PublicResponseCache; providerOdds?: boolean; scheduleCacheFill?: CacheDescriptor<unknown>["scheduleFill"] }>) {
  const configured = z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(maximumCompetitionScope).safeParse(options.competitionIds);
  if (!configured.success || new Set(configured.data).size !== configured.data.length) throw new MatchFeedError("unavailable");
  const { cache, database } = options, competitionIds = Object.freeze(configured.data);
  const clock = options.clock ?? { now: () => utcInstantFromEpochMilliseconds(Date.now()) };
  const providerOdds = options.providerOdds ?? publicPolicy.features.providerOdds;
  return Object.freeze({ async query(input: FeedParameters, context: MatchFeedReadContext = {}) {
    const publishedOnly = context.publishedOnly === true;
    const publishedForecasts = context.publishedForecasts ?? publishedOnly;
    const asOf = clock.now(), reportingToday = getReportingDate(asOf);
    const forecastVisibility = forecastVisibilityPhase(asOf);
    const inputQuery = performanceFeedQuery(parseMatchFeedQuery(input, reportingToday, { ...context, providerOdds, asOf }), context.browseFixtures);
    const query = inputQuery.availability || providerOdds && process.env.GOAL_HINT_FIXTURE_UNION === "true" ? { ...inputQuery, viewerCountry: context.viewerCountry ?? null } : inputQuery;
    const browseFixtures = context.browseFixtures === true && publishedForecasts && !publishedOnly && query.picks === "all";
    const exactForecast = (context.browseFixtures === true || !!query.availability) && publishedForecasts && selectsIndependentFeedOutcome(query);
    const exactBest = exactForecast && query.picks === "best";
    const officialOnly = query.picks === "best" && !exactBest;
    const coversFallbacks = publishedForecasts && !officialOnly && isDefaultFeaturedScope(query);
    const pricedOnly = coversFallbacks && query.picks === "only";
    const cohortQuery = officialOnly ? officialFixtureFeedQuery(query) : pricedOnly ? { ...query, picks: "all" as const } : query;
    const today = getFeedToday(query, asOf), { range } = resolveMatchFeedCohort(query, today, asOf);
    const requestedManual = requestedFeedManualQuotes(officialOnly ? cohortQuery : query, providerOdds,
      !context.completedOnly && range.window.endExclusive > asOf, exactForecast);
    const cohortCache = query.viewerCountry || query.availability || requestedManual.length || range.overnight ? undefined : cache;
    const historyBefore = publishedOnly ? historicalFeedCutoff(query, range, today) : null;
    const sourceRange = validateReportingDateRange(getReportingDate(range.window.startInclusive),
      getReportingDate(utcInstantFromEpochMilliseconds(range.window.endExclusive - 1)), feedQueryRules.maximumDays + 2);
    try {
      await prepareDemoRange(database, sourceRange, asOf);
      if (query.search) await createMysqlPublicSearchLimiter(database).consume();
      const read = () => timedRequestPhase("summary-transaction", () => database.transaction(async (tx) => {
        const [search, embargoRunIds] = await Promise.all([storedFeedSearch(tx, query.search, range, competitionIds, query.locale, context.completedOnly, officialOnly || exactBest, query.viewerCountry),
          forecastEmbargoRunIds(tx, asOf)]);
        const officialQuery = exactBest ? officialFixtureFeedQuery(query) : officialOnly ? cohortQuery : null;
        const officialScope = officialQuery ? { query: officialQuery, range, competitionIds, search, completedOnly: context.completedOnly, embargoRunIds } : undefined;
        const cohort = feedSql(cohortQuery, range, competitionIds, providerOdds, search, context.completedOnly,
          publishedOnly && !pricedOnly, historyBefore, publishedForecasts, [], [], embargoRunIds, asOf, { independent: exactForecast });
        const [automatic, manual, exactBaselines] = await Promise.all([
          exactForecast ? new Map<string, FeedAutomaticPick>() : readFeedAutomaticPicks(tx, officialOnly ? cohortQuery : query, cohort, asOf, providerOdds),
          readFeedManualExactQuotes(tx, requestedManual, cohort, asOf),
          exactForecast && query.picks === "all" && !publishedOnly ? readMatchesBaselineChoices(tx, query, cohort, providerOdds, asOf) : [],
        ]);
        const { performanceVersion: paginationVersion, performanceScope } = await timedRequestPhase("summary-generation",
          () => storedFeedVersions(tx, query, today, sourceRange, competitionIds, context.completedOnly,
            publishedOnly, historyBefore, providerOdds, publishedForecasts, false, requestedManual.length || exactBaselines.length ? evidenceFingerprint({ manual, exactBaselines }) : undefined,
            forecastVisibility, false, !!range.overnight, exactForecast, browseFixtures, asOf));
        const selected = automatic.size || manual.length || exactBaselines.length ? feedSql(query, range, competitionIds, providerOdds, search, context.completedOnly,
          publishedOnly, historyBefore, publishedForecasts, [...automatic.values()], manual, embargoRunIds, asOf, { independent: exactForecast, baselinePicks: exactBaselines }) : cohort;
        const priced = await timedRequestPhase("summary-price-membership", () => restrictFeedPricedFixtures(tx, selected, query, asOf, providerOdds));
        if (browseFixtures) {
          const { performance } = await timedRequestPhase("summary-forecast-results",
            () => readMatchesForecastAudit(tx, priced, { query, asOf, providerOdds, window: range.window, embargoRunIds }));
          return freezeEvidence(storedSummarySchema.parse({ performance, total: performance.total, paginationVersion, performanceScope, asOf }));
        }
        const pricedDisplay = pricedOnly ? await timedRequestPhase("summary-membership",
          () => readPricedDisplayMembership(tx, priced, asOf, providerOdds, query.locale)) : null;
        const selectedSql = pricedDisplay ? restrictFeedResultSql(priced, [...pricedDisplay.keys()], true) : priced;
        const officialSql = exactBest ? feedSql(officialQuery!, range, competitionIds, providerOdds, search, context.completedOnly,
          publishedOnly, historyBefore, publishedForecasts, [], [], embargoRunIds, asOf) : selectedSql;
        const officialChoices = exactBest || !exactForecast && (publishedForecasts || officialOnly) ? await timedRequestPhase("summary-official-membership",
          () => readOfficialFeedMembership(tx, officialSql, asOf, providerOdds, query.locale, !exactBest, officialScope)) : null;
        const sql = exactBest ? restrictFeedResultSql(selectedSql,
          [...officialChoices ?? []].filter(([, pick]) => !pick.rescheduled).map(([id]) => id), true) : selectedSql;
        const pickMatchesFilters = officialOnly ? officialFeedPickFilter(query) : null;
        const official = exactForecast ? null : officialChoices && pickMatchesFilters
          ? new Map([...officialChoices].filter(([, choice]) => pickMatchesFilters(choice.pick))) : officialChoices;
        const [matching] = officialOnly ? [] : await timedRequestPhase("summary-count", () => tx.$queryRaw<{
          total: bigint; available?: bigint | Prisma.Decimal | null; void?: bigint | Prisma.Decimal | null; cancelled?: bigint | Prisma.Decimal | null;
        }[]>(Prisma.sql`
          SELECT STRAIGHT_JOIN COUNT(*) AS total${official ? Prisma.empty : Prisma.sql`, SUM(CASE WHEN ${sql.pickAvailable} THEN 1 ELSE 0 END) AS available,
            SUM(CASE WHEN ${sql.pickAvailable} AND c.state='void' AND f.status<>'canceled' THEN 1 ELSE 0 END) AS void,
            SUM(CASE WHEN ${sql.pickAvailable} AND c.state='void' AND f.status='canceled' THEN 1 ELSE 0 END) AS cancelled`}
          ${sql.countJoins} ${sql.searchJoin} WHERE ${sql.where}`));
        const total = matching ? Number(matching.total) : officialOnly ? official?.size : undefined;
        if (total === undefined) throw new MatchFeedError("unavailable");
        const exactGrades = exactForecast ? await readFeedResultOverrides(tx, sql, { publishedForecasts, useDefaultFeatured: false }) : undefined;
        const performance = official ? summarizeOfficialFeedMembership(total, official.values()) : await timedRequestPhase("summary-settlements", () => readFeedPerformance(tx, sql,
          { total, available: Number(matching?.available ?? 0), void: Number(matching?.void ?? 0), cancelled: Number(matching?.cancelled ?? 0) },
          cohortCache ? { key: feedPerformanceCacheKey(sql, query.locale, providerOdds), nowMs: asOf } : undefined, undefined, exactGrades));
        const coverage = coversFallbacks ? {
          pricedFallbacks: pricedDisplay ? [...pricedDisplay.values()].filter((pick) => pick.pricedFallback).length
            : providerOdds && performance.unavailable > 0
            ? await timedRequestPhase("summary-priced-fallbacks", () => readFeedPricedFallbackCount(tx, sql, asOf)) : 0,
        } : {};
        return freezeEvidence(storedSummarySchema.parse({ performance: { ...performance, ...coverage }, total, paginationVersion, performanceScope, asOf }));
      }, { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 90_000 }));
      if (!cohortCache || pricedOnly) return await read();
      const descriptor = publicCacheDescriptor({ kind: "feed", locale: query.locale, now: asOf, range: sourceRange,
        deadlineAt: getDayBoundsInTimeZone(today, query.zone ?? query.time?.zone ?? publicPolicy.reportingTimeZone).endExclusive,
        query: { ...query, projection: "feed-summary-v27", forecastVisibility, providerOdds, completedOnly: context.completedOnly === true,
          publishedOnly, publishedForecasts, exactForecast, browseFixtures, today, dates: { from: range.startDate, to: range.endDate } },
        scope: [...competitionIds].sort((a, b) => a - b), parse: (value) => storedSummarySchema.parse(value) });
      // The public Today audit is shared by the busiest entry point. Keep its
      // original clock, generation checks, and reporting-day cutoff.
      const publicToday = publishedForecasts && !publishedOnly && !context.completedOnly && !query.zone && !query.summary &&
        range.dayCount === 1 && range.startDate === reportingToday && activeFeedFilterCount(query) === 0;
      // Counts depend on the same catalog and source dates as storedFeedVersions.
      return await timedRequestPhase("summary-cache", () => cohortCache.read({ ...descriptor,
        tags: descriptor.tags.filter((tag) => tag !== "global:progress"),
        ...(options.scheduleCacheFill ? { scheduleFill: options.scheduleCacheFill } : {}),
        lifetimeMs: publicToday ? publicCacheRules.todayFeedSummaryMs : descriptor.lifetimeMs }, read));
    } catch (error) {
      if (error instanceof MatchFeedError) throw error;
      throw new MatchFeedError("unavailable");
    }
  } });
}
