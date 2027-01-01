import "server-only";

import { z } from "zod";
import { addReportingDays, calendarRules, getReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type Clock, type ReportingDate } from "../../domain/calendar.ts";
import { isDevelopmentDemo } from "../../domain/development-demo.ts";
import { total15MarketKey } from "../../domain/extended-markets.ts";
import { feedQueryRules, getFeedToday, maximumCompetitionScope, resolveFeedDates, type FeedParameters } from "../../domain/feed-query.ts";
import { storedMatchFeedRecordSchema, type StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { slipCohortRules, slipCohortSchema, type SlipCohort } from "../../domain/slip-cohort.ts";
import { countryPrice } from "../../domain/country-prices.ts";
import { outcomeByKey, canonicalAvailabilityKey, type Availability } from "../../domain/bookmaker-availability.ts";
import { countryPricingEnabled } from "../risk/rollout.ts";
import { readAvailability } from "./availability-store.ts";
import { qualifyingSlipFixtures, type SlipCriteria, type SlipSelectionPrice, type BuiltSlip, type SlipSelection } from "../../domain/slip-builder.ts";
import type { SlipGoalExtensionKey } from "../../domain/slip-markets.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { prepareDemoRange } from "../demo/read-seed.ts";
import { freezeEvidence } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { MatchFeedError } from "../matches/feed-error.ts";
import { feedFixtureOrder, feedSql, storedFeedCoverage, storedFeedRunContext } from "../matches/feed-read.ts";
import { storedFeedSearch } from "../matches/feed-search.ts";
import { parseMatchFeedQuery } from "../matches/feed-service.ts";
import { storedFeedFixtures } from "../matches/fixture-read.ts";
import { forecastEmbargoRunIds, visibleForecastSetSql } from "../matches/forecast-embargo.ts";
import { preMatchOddsFreshMs } from "../odds/odds-contract.ts";
import { readFeaturedSlipSelections } from "./best-slip-recommendations.ts";
import { storedSlipPricePools } from "./price-read.ts";
import { storedSlipGoalForecasts } from "./slip-goal-forecast.ts";

export type FeaturedSlipCursor = Readonly<{ kickoffAt: number; fixtureId: string }>;

export type SlipCohortReader = (parameters: FeedParameters,
  context: Readonly<{ criteria?: SlipCriteria; locale?: string; primaryBookmakerOnly?: boolean; featured?: boolean; catalogue?: boolean; total15?: "include" | "only";
    minimumKickoffLeadMs?: number; includeAdditionalFeaturedGoals?: boolean; officialFeaturedOnly?: true; independentBands?: boolean;
    currentForecastsOnly?: true; forecastRunId?: string; acceptedBatchOnly?: true;
    automaticPage?: Readonly<{ day: ReportingDate; after?: FeaturedSlipCursor }>;
    additionalGoals?: Readonly<{ keys: readonly SlipGoalExtensionKey[]; only: boolean }> }>, clock: Clock) => Promise<SlipCohort>;

function preMatchSlipEligibility(asOf: number, leadMs = 0) {
  const at = new Date(asOf);
  const minimumLeadMs = Math.max(leadMs, calendarRules.cutoffSecondsBeforeKickoff * 1000 + 1);
  return Prisma.sql`f.kickoff>=${new Date(asOf + minimumLeadMs)}
    AND f.status='scheduled' AND c.state='open' AND c.openedAt<=${at} AND c.cutoffAt>${at}
    AND NOT EXISTS (SELECT 1 FROM PredictionPublicationBarrier barrier WHERE barrier.cycleId=f.activeCycleId AND barrier.closedAt<=${at})
    AND NOT EXISTS (SELECT 1 FROM FixtureLifecycleState life WHERE life.fixtureId=f.id AND
      (life.issue IS NOT NULL OR (life.actualStartedAt<=${at} AND (c.ordinal=1 OR life.actualStartedAt>=c.openedAt))))`;
}

/** Verify the linked forecast. Catalogue discovery checks each sealed offer,
 * including markets outside the launch price projection. */
export function completedBatchFixtureFilter(runId: string, catalogue = false) {
  const linked = Prisma.sql`AND EXISTS (
    SELECT 1 FROM RunFixture entry JOIN DurableJob job ON job.id=entry.jobId AND job.refreshRunId=entry.runId
      AND job.refreshFixtureId=entry.fixtureId AND job.refreshCycleId=entry.cycleId
    WHERE entry.runId=${runId} AND entry.fixtureId=f.id AND entry.cycleId=c.id AND entry.jobId=rp.jobId
      AND job.state='succeeded')`;
  return catalogue ? linked : Prisma.sql`${linked} AND EXISTS (
    SELECT 1 FROM ProviderOddsSnapshot price JOIN FixtureOddsState state ON state.fixtureId=price.fixtureId
    WHERE price.fixtureId=f.id AND state.withdrawnAt IS NULL AND price.retrievedAt<f.kickoff
      AND price.retainUntil>=UTC_TIMESTAMP(3))`;
}

/** A fresh read of only the selected fixtures after Builder's repeatable-read snapshot and search. */
export async function currentSlipFixtures(database: Pick<DatabaseRuntime, "query">, slips: readonly BuiltSlip[], asOf: number,
  filter?: Readonly<{ state: Availability; country: string | null }>) {
  const selections = new Map<string, SlipSelection[]>();
  for (const slip of slips) for (const selection of slip.selections) {
    const picks = selections.get(selection.fixtureId) ?? [];
    picks.push(selection);
    selections.set(selection.fixtureId, picks);
  }
  if (!selections.size) return new Set<string>();
  return database.query(async db => {
    const embargoRunIds = await forecastEmbargoRunIds(db, asOf);
    const rows = await db.$queryRaw<{ id: string; kickoff: Date; cycleId: string; revisionId: string; homeTeamId: string; awayTeamId: string }[]>(Prisma.sql`
      SELECT f.id, f.kickoff, c.id AS cycleId, c.currentSetId AS revisionId, f.homeTeamId, f.awayTeamId
      FROM FootballFixture f JOIN PredictionCycle c ON c.id=f.activeCycleId AND c.fixtureId=f.id
      WHERE f.id IN (${Prisma.join([...selections.keys()])}) AND ${preMatchSlipEligibility(asOf)}
        AND ${visibleForecastSetSql(Prisma.sql`c.currentSetId`, embargoRunIds)} IS NOT NULL`);
    const availability = filter && await readAvailability(db,
      rows.map(row => ({ fixtureId: row.id, kickoffAt: +row.kickoff })), filter.country, asOf);
    return new Set(rows.filter(({ id, kickoff, cycleId, revisionId, homeTeamId, awayTeamId }) =>
      selections.get(id)!.every(selection => {
        if (selection.kickoffAt !== +kickoff || selection.forecast?.cycleId !== cycleId || selection.forecast.revisionId !== revisionId
          || selection.homeTeam.id !== homeTeamId || selection.awayTeam.id !== awayTeamId) return false;
        if (!filter) return true;
        const evidence = availability?.byFixture.get(id)?.[canonicalAvailabilityKey(selection.family, selection.selection)];
        return (evidence?.status ?? "unverified") === filter.state && (filter.state !== "supported" ||
          evidence?.price === selection.odds && selection.bookmaker?.id === availability?.target?.id);
      })).map(({ id }) => id));
  });
}

/** One repeatable-read snapshot covers the selected fixture scope, forecasts and verified prices.
 * Custom builds test forecast availability across the requested markets before hydrating a bounded cohort. */
export function createStoredSlipCohort(options: Readonly<{
  database(): DatabaseRuntime; competitionIds(): readonly number[]; viewerCountry?: string | null; providerOdds?: boolean;
}>): SlipCohortReader {
  return async (parameters, context, clock) => {
    const enabled = options.providerOdds ?? publicPolicy.features.providerOdds;
    if (!enabled) throw new MatchFeedError("unavailable");
    const configured = z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(maximumCompetitionScope).parse(options.competitionIds());
    if (new Set(configured).size !== configured.length) throw new MatchFeedError("unavailable");
    const asOf = clock.now(), reportingToday = getReportingDate(asOf);
    const parsed = parseMatchFeedQuery(parameters, reportingToday, { ...context, providerOdds: enabled, asOf });
    const query = options.viewerCountry && process.env.GOAL_HINT_FIXTURE_UNION === "true"
      ? { ...parsed, viewerCountry: options.viewerCountry } : parsed;
    const today = getFeedToday(query, asOf), range = resolveFeedDates(query, today);
    const sourceRange = validateReportingDateRange(getReportingDate(range.window.startInclusive),
      getReportingDate(utcInstantFromEpochMilliseconds(range.window.endExclusive - 1)), feedQueryRules.maximumDays + 2);
    const database = options.database();
    if (isDevelopmentDemo()) await prepareDemoRange(database, sourceRange, asOf);
    return database.transaction(async (tx) => {
      const search = await storedFeedSearch(tx, query.search, range, configured, query.locale, false, false, query.viewerCountry);
      const featured = context.featured === true;
      const batchRunId = context.acceptedBatchOnly ? context.forecastRunId : undefined;
      if (context.acceptedBatchOnly && (!featured || !batchRunId)) throw new MatchFeedError("unavailable");
      // The private slip planner and its targeted odds job can prepare against the staged cohort.
      const embargoRunIds = context.currentForecastsOnly ? [] : await forecastEmbargoRunIds(tx, asOf);
      const primaryOnly = !featured && context.primaryBookmakerOnly === true;
      const allBookmakerPrices = !featured && !primaryOnly;
      const sql = feedSql(query, range, configured, primaryOnly && enabled, search, false, !primaryOnly,
        null, !primaryOnly && !context.currentForecastsOnly, [], [], embargoRunIds);
      const total15 = allBookmakerPrices ? context.total15 : undefined;
      const additionalGoals = allBookmakerPrices ? context.additionalGoals : undefined;
      const extensionKeys = [...(total15 ? [total15MarketKey] : []), ...(additionalGoals?.keys ?? [])];
      const families = total15 === "only" || additionalGoals?.only ? [] : query.markets;
      // The displayed feed pick is not an eligibility rule for custom slips. Admit the visible
      // pre-match revision when at least one requested core family or exact goal line has a forecast.
      const coreForecast = families.length ? Prisma.sql`EXISTS (
        SELECT 1 FROM MarketPrediction market WHERE market.setId=rp.id AND market.available=TRUE
          AND market.family IN (${Prisma.join(families)}))` : Prisma.sql`FALSE`;
      const goalForecast = extensionKeys.length ? Prisma.sql`EXISTS (
        SELECT 1 FROM GoalMarketExtension goal
        JOIN JSON_TABLE(goal.body,'$.markets[*]' COLUMNS (
          marketKey VARCHAR(128) PATH '$.definition.key', available INT PATH '$.derivation.available'
        )) goalMarket ON goalMarket.marketKey IN (${Prisma.join(extensionKeys)}) AND goalMarket.available=1
        WHERE goal.revisionId=rp.id AND goal.fixtureId=f.id AND goal.cycleId=c.id
          AND goal.recordedAt BETWEEN rp.publishedAt AND ${new Date(asOf)} AND goal.recordedAt<c.cutoffAt)` : Prisma.sql`FALSE`;
      const where = allBookmakerPrices ? Prisma.sql`${sql.cohortWhere}
        AND rp.fixtureId=f.id AND rp.cycleId=c.id AND rp.publishedAt<=${new Date(asOf)} AND rp.publishedAt<c.cutoffAt
        AND (${coreForecast} OR ${goalForecast})` : sql.where;
      const joins = allBookmakerPrices && query.sort.by !== "probability"
        ? Prisma.sql`${sql.cohortJoins} JOIN PredictionSet rp ON rp.id=${sql.displayedSet}` : sql.joins;
      // Expired rows can still be scheduled in storage. Exclude them before counting toward the decision cohort.
      const eligibility = preMatchSlipEligibility(asOf, context.minimumKickoffLeadMs);
      const quoteFloor = new Date(asOf - preMatchOddsFreshMs);
      // Keep forecast-only fixtures from using the Builder read budget. Exact outcomes still require a sealed quote.
      const independent = countryPricingEnabled() && context.criteria?.availability === "supported";
      const currentOdds = allBookmakerPrices && !independent ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM FixtureOddsState odds WHERE odds.fixtureId=f.id AND odds.withdrawnAt IS NULL
          AND odds.lastRetrievedAt BETWEEN ${quoteFloor} AND ${new Date(asOf)}
          AND (odds.lastProviderUpdatedAt IS NULL OR odds.lastProviderUpdatedAt BETWEEN ${quoteFloor} AND odds.lastRetrievedAt))`
        : Prisma.empty;
      const requiredRun = context.forecastRunId ? Prisma.sql`AND rp.runId=${context.forecastRunId}` : Prisma.empty;
      // Discovery can check unpriced fixtures. Generating a leg still requires an exact, current source offer.
      const completedBatchFixture = batchRunId ? completedBatchFixtureFilter(batchRunId, context.catalogue) : Prisma.empty;
      // Prefilter the strict cohort before hydration. The reader still verifies the audited decision and exact quotes.
      const officialOnly = context.catalogue ? Prisma.empty : batchRunId ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM OfficialBestPickRevision decision WHERE decision.revisionId=rp.id AND decision.decidedAt=rp.publishedAt
          AND decision.status='priced')` : featured && context.officialFeaturedOnly ? Prisma.sql`AND (
        SELECT decision.status FROM OfficialBestPickRevision decision WHERE decision.revisionId=rp.id AND decision.decidedAt<=${new Date(asOf)}
        ORDER BY decision.decidedAt DESC, decision.sequence DESC LIMIT 1)='priced'` : Prisma.empty;
      const automatic = featured ? context.automaticPage : undefined;
      const after = automatic?.after;
      const cursor = after ? Prisma.sql`AND (f.kickoff > ${new Date(after.kickoffAt)}
        OR (f.kickoff = ${new Date(after.kickoffAt)} AND f.id > ${after.fixtureId}))` : Prisma.empty;
      // Skip allocated fixtures before the page limit. An adjacent cycle can retain a rescheduled fixture.
      const unused = automatic && !context.independentBands ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM PublishedSlipLeg leg JOIN PublishedSlip slip ON slip.id=leg.slipId
        JOIN DailySlipPublication publication ON publication.id=slip.publicationId
        WHERE leg.fixtureId=f.id AND publication.eatDate BETWEEN ${new Date(`${addReportingDays(automatic.day, -1)}T00:00:00Z`)}
          AND ${new Date(`${addReportingDays(automatic.day, 1)}T00:00:00Z`)})` : Prisma.empty;
      const ordering = automatic ? { columns: Prisma.empty, joins: Prisma.empty, order: Prisma.sql`f.kickoff ASC, f.id ASC` }
        : feedFixtureOrder(query, Prisma.sql`f.kickoff`, Prisma.sql`f.status`, sql.displayProbability, sql.searchTerms);
      const readPage = (offset: number) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT f.id ${ordering.columns} ${joins} ${sql.searchJoin} ${ordering.joins}
        WHERE (${where}) AND ${eligibility} ${currentOdds} ${requiredRun} ${completedBatchFixture} ${officialOnly} ${cursor} ${unused}
        ORDER BY ${ordering.order} LIMIT ${slipCohortRules.maximumRecords + 1} ${offset ? Prisma.sql`OFFSET ${offset}` : Prisma.empty}`);
      let rows = await readPage(0);
      if (rows.length > slipCohortRules.maximumRecords + 1 || new Set(rows.map((row) => row.id)).size !== rows.length) {
        throw new MatchFeedError("unavailable");
      }
      const dates = await storedFeedCoverage(tx, sourceRange), partialCoverage = dates.some((entry) => !entry.authoritative);
      // Public reads distinguish unknown coverage from an empty filter when no stored prices qualify.
      if (!rows.length && partialCoverage && !context.currentForecastsOnly) {
        const known = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT f.id ${sql.cohortJoins} WHERE ${sql.scope} LIMIT 1`);
        if (!known.length) throw new MatchFeedError("unavailable");
      }
      const { window } = await storedFeedRunContext(tx, reportingToday, range, embargoRunIds);
      const records: StoredMatchFeedRecord[] = [], selectionPrices: SlipCohort["selectionPrices"] = {};
      const featuredSelections: NonNullable<SlipCohort["featuredSelections"]> = [];
      const total15Forecasts: NonNullable<SlipCohort["total15Forecasts"]> = {};
      const additionalGoalForecasts: NonNullable<SlipCohort["additionalGoalForecasts"]> = {};
      const batchSize = primaryOnly ? slipCohortRules.hydrationBatchSize : feedQueryRules.maximumPageSize;
      const limit = slipCohortRules.maximumRecords;
      const criteria = allBookmakerPrices ? context.criteria : undefined;
      let searchLimited = false;
      pages: for (let page = 0; rows.length; page++) {
        const selected = rows.slice(0, limit);
        for (let offset = 0; offset < selected.length; offset += batchSize) {
          const ids = selected.slice(offset, offset + batchSize).map(({ id }) => id);
          const hydrated = await storedFeedFixtures(tx, ids, false, window, query.locale, { prices: false,
            preferRecommendation: primaryOnly, embargoRunIds });
          const batch = hydrated.map((record, index) => {
            if (record.fixtureId !== ids[index]) throw new MatchFeedError("unavailable");
            const date = record.kickoffAt === null ? null : getReportingDate(record.kickoffAt);
            record.partialCoverage = dates.find((entry) => entry.date === date)?.authoritative !== true;
            return storedMatchFeedRecordSchema.parse(record);
          });
          if (featured) {
            records.push(...batch);
            if (!context.catalogue) featuredSelections.push(...await readFeaturedSlipSelections(tx, batch, asOf, undefined,
              context.includeAdditionalFeaturedGoals, context.officialFeaturedOnly, batchRunId));
            for (const { fixtureId } of batch) selectionPrices[fixtureId] = [];
            continue;
          }
          if (allBookmakerPrices && !criteria) {
            records.push(...batch);
            continue;
          }
          const goals = extensionKeys.length ? await storedSlipGoalForecasts(tx, batch, asOf, !!total15, additionalGoals?.keys ?? []) : {};
          const storedPrices = independent ? {} : await storedSlipPricePools(tx, batch, asOf, primaryOnly ? { enabled, primaryBookmakerOnly: true }
            : { enabled, families, ...goals, ...(additionalGoals ? { additionalGoalKeys: additionalGoals.keys } : {}) });
          const prices: Record<string, readonly SlipSelectionPrice[]> = { ...storedPrices };
          if (criteria?.availability) {
            const { byFixture, target } = await readAvailability(tx, batch, options.viewerCountry, asOf);
            for (const { fixtureId } of batch) {
              const cached = byFixture.get(fixtureId), seen = new Set<string>();
              if (independent) {
                const record = batch.find(item => item.fixtureId === fixtureId)!;
                const core = new Set(record.forecast?.markets.map(item => item.market.family));
                const extensions = new Set<string>(goals.additionalGoalForecasts?.[fixtureId]?.markets.map(item => item.key));
                prices[fixtureId] = Object.entries(cached ?? {}).flatMap<SlipSelectionPrice>(([key, evidence]) => {
                  const pick = outcomeByKey.get(key);
                  const price = countryPrice(null, evidence).automatic;
                  if (!target || !pick || !price || !evidence.checkedAt) return [];
                  const available = pick.legacy ? core.has(pick.legacy.family) && families.includes(pick.legacy.family) :
                    pick.marketFamily === "total-goals" && pick.line === 1.5 ? goals.total15Forecasts?.[fixtureId] :
                      extensions.has(pick.marketKey);
                  return available ? [{ family: pick.marketFamily, selection: pick.outcome, basis: "bookmaker",
                    price, retrievedAt: utcInstantFromEpochMilliseconds(evidence.checkedAt),
                    providerUpdatedAt: null, bookmaker: { id: target.id, name: target.name } }] : [];
                });
                continue;
              }
              prices[fixtureId] = prices[fixtureId]!.flatMap(price => {
                const key = canonicalAvailabilityKey(price.family, price.selection);
                const evidence = cached?.[key];
                if ((evidence?.status ?? "unverified") !== criteria.availability) return [];
                if (criteria.availability !== "supported") return [price];
                if (!target || !evidence?.price || !evidence.checkedAt || seen.has(key)) return [];
                seen.add(key);
                return [{ ...price, basis: "bookmaker" as const, price: evidence.price, retrievedAt: utcInstantFromEpochMilliseconds(evidence.checkedAt),
                  providerUpdatedAt: null, bookmaker: { id: target.id, name: target.name } }];
              });
            }
          }
          const qualified = criteria ? qualifyingSlipFixtures(criteria, batch.map(record => {
            const id = record.fixtureId, extra = goals.additionalGoalForecasts?.[id], line = goals.total15Forecasts?.[id];
            return { ...record, selectionPrices: prices[id]!, ...(extra && { additionalGoalForecast: extra }), ...(line && { total15Forecast: line }) };
          }), asOf) : null;
          for (const record of batch) {
            const id = record.fixtureId;
            if (qualified && !qualified.has(id)) continue;
            if (records.length === limit) { searchLimited = true; break pages; }
            records.push(record);
            selectionPrices[id] = [...prices[id]!];
            if (goals.additionalGoalForecasts?.[id]) additionalGoalForecasts[id] = { ...goals.additionalGoalForecasts[id], markets: [...goals.additionalGoalForecasts[id].markets] };
            if (goals.total15Forecasts?.[id]) total15Forecasts[id] = goals.total15Forecasts[id];
          }
        }
        if (rows.length <= limit) break;
        if (!criteria) { searchLimited = true; break; }
        rows = await readPage((page + 1) * limit);
      }
      if (allBookmakerPrices && !criteria) {
        const goals = extensionKeys.length ? await storedSlipGoalForecasts(tx, records, asOf, !!total15, additionalGoals?.keys ?? []) : {};
        Object.assign(selectionPrices, await storedSlipPricePools(tx, records, asOf,
          { enabled, families, ...goals, ...(additionalGoals ? { additionalGoalKeys: additionalGoals.keys } : {}) }));
        Object.assign(total15Forecasts, goals.total15Forecasts);
        Object.assign(additionalGoalForecasts, goals.additionalGoalForecasts);
      }
      return freezeEvidence(slipCohortSchema.parse({ records, selectionPrices, asOf, today,
        ...(total15 && { total15Forecasts }), ...(additionalGoals && { additionalGoalForecasts }),
        ...(featured ? { featuredSelections } : {}),
        range: { from: range.startDate, to: range.endDate, ...range.window }, searchLimited, partialCoverage }));
    }, { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 60_000 });
  };
}
