import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { automaticBestSlipOddsBands, scheduledBestSlipBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipActivePublicationDays, bestSlipAppendBatchSize, bestSlipFixtureInterval, bestSlipFixtureWindow,
  bestSlipKickoffBufferMs, bestSlipPublicationHour,
  bestSlipPublicationIntervalMs, goalHintBusinessDay, scheduledBestSlipDays } from "../../domain/best-slip-publication-hour.ts";
import { automaticBestSlipPriority, bestSlipCombinationIdentity, buildHourlyBestSlips, buildUpcomingBestSlipProofs,
  compareAutomaticBestSlipPriority, compareAutomaticBestSlipTiming } from "../../domain/best-slips.ts";
import { utcInstantFromEpochMilliseconds, type ReportingDate, type UtcInstant } from "../../domain/calendar.ts";
import { localDateTimeValue } from "../../domain/date-time.ts";
import { feedQueryRules } from "../../domain/feed-query.ts";
import { preMatchBatchSlipPlanDeadline, type PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import { compareKickoffWindows, slipKickoffWindow, type SlipKickoffWindow } from "../../domain/slip-kickoff-flow.ts";
import { buildStagedBestSlips } from "../../domain/staged-best-slips.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { SlipOddsRefreshStatus } from "../odds/slip-odds-refresh-slot.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { createPublishedSlips, scheduledBandReservations } from "./published-slips.ts";
import { recordScheduledBandRun } from "./scheduled-band-run.ts";
import { createStoredSlipCohort, type FeaturedSlipCursor, type SlipCohortReader } from "./slip-cohort.ts";

type BandSearch = ReturnType<typeof buildHourlyBestSlips>;
type UpcomingProofs = ReturnType<typeof buildUpcomingBestSlipProofs>;
type BandPublicationResult = Readonly<{
  day: ReportingDate; band: BestSlipOddsBand; eligibleFixtures: number; exactOffers: number;
  fixturesWithoutForecast: number; forecastFixturesWithoutQualifiedOffer: number; priorFixtureConflicts: number;
  feasibleBeforeAllocation: number; selected: number; published: number; fixtureConflicts: number;
  deferredForUpcoming: number; searchLimited: boolean; upcomingSearchLimited?: boolean; search?: BandSearch["searchDiagnostics"];
  reason: "published" | "partially-published" | "already-published" | "no-eligible-fixtures" | "no-eligible-prices" | "odds-refresh-unavailable" |
    "no-eligible-slip" | "search-limited" | "fixture-conflict" | "eligibility-recheck" |
    "deferred-for-closer-upcoming-slip" | "unavailable";
}>;

export type DailySlipPublicationResult = Readonly<{ day: string; status:
  "published" | "already-published" | "odds-unavailable" | "no-qualifying" | "unavailable";
  eligibleSelections?: number; newBands?: number; newSlips?: number; dayComplete?: boolean; searchLimited?: boolean;
  bandResults?: readonly BandPublicationResult[];
  stagedBandResults?: readonly StagedBandPublicationResult[];
  unavailableReason?: "outside-window" | "process-incomplete" | "plan-missing" | "append-unavailable" | "deadline" | "activation-failed";
  oddsRefresh?: Readonly<{ publicationSlot: string; status: SlipOddsRefreshStatus }>;
}>;

export type StagedBandPublicationResult = Readonly<{
  band: BestSlipOddsBand; planned: number; published: number; searchLimited?: boolean;
  reason: "published" | "partially-published" | "already-published" | "no-planned-slip" | "eligibility-recheck" | "unavailable";
}>;

const automaticCohortPagesPerSlot = 4;

function bandRun(day: ReportingDate, band: BestSlipOddsBand, reason: BandPublicationResult["reason"]): BandPublicationResult {
  return { day, band, reason, eligibleFixtures: 0, exactOffers: 0, fixturesWithoutForecast: 0, forecastFixturesWithoutQualifiedOffer: 0,
    priorFixtureConflicts: 0, feasibleBeforeAllocation: 0, selected: 0, published: 0, fixtureConflicts: 0,
    deferredForUpcoming: 0, searchLimited: false };
}

export async function recordBlockedScheduledSlipSlot(database: DatabaseRuntime, slotAt: number) {
  const bandResults = scheduledBestSlipDays(slotAt).flatMap(day => scheduledBestSlipBands.map(({ storageId }) =>
    bandRun(day, storageId, "odds-refresh-unavailable")));
  await Promise.allSettled(bandResults.map(outcome => recordScheduledBandRun(database, slotAt, outcome)));
  return bandResults;
}

type BandPlan = Readonly<{ band: BestSlipOddsBand; search: BandSearch; candidates: readonly BuiltSlip[] }>;
export type StagedBestSlipBatch = Readonly<{ oddsBand: BestSlipOddsBand; slips: readonly BuiltSlip[];
  searchLimited: boolean; partialCoverage: boolean }>;
type BatchScope = Readonly<{ window: PreMatchBatchWindow; runId: string; hasTime(): boolean }>;

function usesFixtures(slip: BuiltSlip, fixtures: ReadonlySet<string>) {
  return slip.selections.some(({ fixtureId }) => fixtures.has(fixtureId));
}

function mergeKickoffWindows(windows: readonly SlipKickoffWindow[]) {
  const union: SlipKickoffWindow[] = [];
  for (const interval of [...windows].sort(compareKickoffWindows)) {
    if (interval.start === interval.end) continue;
    const previous = union.at(-1);
    if (previous && interval.start <= previous.end) {
      union[union.length - 1] = { start: previous.start, end: Math.max(interval.end, previous.end) };
    } else union.push(interval);
  }
  return union;
}

/** Allocate the strongest offers first, using the batch's intervals to resolve equal-quality choices. */
function allocateBandSlips(plans: readonly BandPlan[], hourAt: number, releaseCutoff: number,
  priorWindows: ReadonlyMap<BestSlipOddsBand, readonly SlipKickoffWindow[]>,
  priorFixtures: ReadonlyMap<BestSlipOddsBand, ReadonlySet<string>>,
  buildUpcoming: (band: BestSlipOddsBand) => UpcomingProofs) {
  const rotation = Math.floor(hourAt / bestSlipPublicationIntervalMs) % automaticBestSlipOddsBands.length;
  const bandOrder = (band: BestSlipOddsBand) => (automaticBestSlipOddsBands.findIndex(({ id }) => id === band)
    + automaticBestSlipOddsBands.length - rotation) % automaticBestSlipOddsBands.length;
  const ranked = plans.flatMap(({ band, candidates }) => {
    const order = bandOrder(band);
    return candidates.map(slip => ({ band, order, slip, priority: automaticBestSlipPriority(slip) }));
  }).sort((a, b) => compareAutomaticBestSlipPriority(a.priority, b.priority) || a.order - b.order);
  const selected = new Map(plans.map(({ band }) => [band, new Set<BuiltSlip>()]));
  const fixtures = new Map(plans.map(({ band }) => [band, new Set(priorFixtures.get(band))]));
  const futureByBand = new Map<BestSlipOddsBand, UpcomingProofs>();
  const coveredWindows = new Map(plans.map(({ band }) => [band, mergeKickoffWindows(priorWindows.get(band) ?? [])]));
  type RankedSlip = typeof ranked[number];
  const canSelect = ({ band, slip }: RankedSlip) => selected.get(band)!.size < bestSlipAppendBatchSize
    && !usesFixtures(slip, fixtures.get(band)!);
  const select = ({ band, slip, priority: { window } }: RankedSlip) => {
    selected.get(band)!.add(slip);
    for (const { fixtureId } of slip.selections) fixtures.get(band)!.add(fixtureId);
    coveredWindows.set(band, mergeKickoffWindows([...coveredWindows.get(band)!, window]));
  };
  function protectsUpcoming({ band, slip, priority }: RankedSlip) {
    if (priority.window.end <= releaseCutoff) return false;
    const lastReleased = slip.selections.reduce((latest, { kickoffAt }) =>
      kickoffAt <= releaseCutoff ? Math.max(latest, kickoffAt) : latest, priority.window.start);
    const upcoming = futureByBand.get(band) ?? buildUpcoming(band);
    futureByBand.set(band, upcoming);
    return slip.selections.some(({ fixtureId, kickoffAt }) => kickoffAt > releaseCutoff
      && upcoming.byFixture.get(fixtureId)?.some(({ slip: later, priority: laterPriority }) => {
        const quality = compareAutomaticBestSlipPriority(laterPriority, priority);
        return (quality < 0 || quality === 0 && laterPriority.span < priority.span)
          && laterPriority.window.start - lastReleased > laterPriority.span && !usesFixtures(later, fixtures.get(band)!);
      }));
  }
  function pickComparable(candidates: readonly RankedSlip[], onHeld: (candidate: RankedSlip) => void) {
    for (let start = 0; start < candidates.length;) {
      let end = start + 1;
      while (end < candidates.length && compareAutomaticBestSlipPriority(candidates[start]!.priority, candidates[end]!.priority) === 0) end++;
      const comparable = candidates.slice(start, end).filter(candidate => {
        if (!canSelect(candidate)) return false;
        if (!protectsUpcoming(candidate)) return true;
        onHeld(candidate);
        return false;
      });
      while (comparable.length) {
        let bestIndex = -1, bestOverlap = Infinity;
        for (const [index, candidate] of comparable.entries()) {
          if (!canSelect(candidate)) continue;
          const { start, end } = candidate.priority.window;
          const overlap = coveredWindows.get(candidate.band)!.reduce((sum, window) =>
            sum + Math.max(0, Math.min(end, window.end) - Math.max(start, window.start)), 0);
          if (overlap < bestOverlap || overlap === bestOverlap &&
            compareAutomaticBestSlipTiming(candidate.priority, comparable[bestIndex]!.priority) < 0) {
            bestIndex = index;
            bestOverlap = overlap;
          }
        }
        if (bestIndex < 0) break;
        select(comparable[bestIndex]!);
        comparable.splice(bestIndex, 1);
      }
      start = end;
    }
  }
  const held: RankedSlip[] = [];
  pickComparable(ranked, candidate => held.push(candidate));
  // A later allocation can invalidate the evidence behind an earlier deferral.
  const deferred = new Map<BestSlipOddsBand, number>();
  pickComparable(held, ({ band }) => deferred.set(band, (deferred.get(band) ?? 0) + 1));
  return { selected, fixtures, deferred, futureByBand };
}

export async function readPublicationCohort(read: SlipCohortReader, day: ReportingDate, calendarDay: ReportingDate, asOf: UtcInstant,
  batch?: BatchScope, independentBands = false) {
  const window = batch ? { startInclusive: batch.window.firstKickoffAt, endExclusive: batch.window.endKickoffExclusive } : bestSlipFixtureWindow(day);
  const interval = batch ? { from: localDateTimeValue(window.startInclusive, publicPolicy.reportingTimeZone),
    to: localDateTimeValue(window.endExclusive - 1, publicPolicy.reportingTimeZone) } : bestSlipFixtureInterval(day);
  const parameters = new URLSearchParams({ start: interval.from, end: interval.to, status: "scheduled",
    market: publicPolicy.markets.join(","), sort: "kickoff", dir: "asc", pageSize: String(feedQueryRules.maximumPageSize) });
  const selections: SlipSelection[] = [], seen = new Set<string>();
  let after: FeaturedSlipCursor | undefined, forecastFixtures = 0, partialCoverage = false, searchLimited = false;
  for (let page = 0; batch ? batch.hasTime() : page < automaticCohortPagesPerSlot; page++) {
    const cohort = await read(parameters, { featured: true, includeAdditionalFeaturedGoals: true,
      minimumKickoffLeadMs: bestSlipKickoffBufferMs, automaticPage: { day, ...(after ? { after } : {}) },
      ...(independentBands && { independentBands }),
      ...(batch ? { currentForecastsOnly: true, officialFeaturedOnly: true, forecastRunId: batch.runId, acceptedBatchOnly: true } : {}) }, { now: () => asOf });
    if (cohort.asOf !== asOf || cohort.today !== calendarDay || cohort.range.startInclusive !== window.startInclusive
      || cohort.range.endExclusive !== window.endExclusive || !cohort.featuredSelections) throw new Error("Invalid automatic slip cohort.");
    const stagedFixtures = batch ? new Set(cohort.records.filter(({ forecast }) => forecast?.runId === batch.runId
      && forecast.publishedAt >= batch.window.startAt && forecast.publishedAt < batch.window.deadlineAt).map(({ fixtureId }) => fixtureId)) : null;
    selections.push(...cohort.featuredSelections.filter(({ fixtureId, kickoffAt, forecast }) => !seen.has(fixtureId)
      && kickoffAt >= window.startInclusive && kickoffAt < window.endExclusive
      && (!stagedFixtures || forecast !== undefined && stagedFixtures.has(fixtureId))));
    for (const { fixtureId, forecast } of cohort.records) {
      if (seen.has(fixtureId)) continue;
      seen.add(fixtureId);
      if (forecast !== null && (!stagedFixtures || stagedFixtures.has(fixtureId))) forecastFixtures++;
    }
    partialCoverage ||= cohort.partialCoverage;
    searchLimited = cohort.searchLimited;
    if (!searchLimited) break;
    const tail = cohort.records.at(-1);
    if (!tail || tail.kickoffAt === null || after && (tail.kickoffAt < after.kickoffAt
      || tail.kickoffAt === after.kickoffAt && tail.fixtureId <= after.fixtureId)) throw new Error("Invalid automatic slip cohort cursor.");
    after = { kickoffAt: tail.kickoffAt, fixtureId: tail.fixtureId };
  }
  return { selections, fixtures: seen.size, forecastFixtures, partialCoverage, searchLimited };
}

/** Check the current set and the closing set during the midnight handoff. */
export function createDailySlipPublisher({ database, competitionIds, verifyPublicOdds, providerOdds = true, now = Date.now, read,
  store = createPublishedSlips(database), scheduled = false, record = recordScheduledBandRun }: Readonly<{
  database: DatabaseRuntime; competitionIds: readonly number[]; verifyPublicOdds: () => boolean;
  providerOdds?: boolean; now?: () => number; read?: SlipCohortReader;
  store?: Pick<ReturnType<typeof createPublishedSlips>, "hourlyState" | "append">;
  scheduled?: boolean;
  record?: typeof recordScheduledBandRun;
}>) {
  const oddsEnabled = () => providerOdds && provenTrue(verifyPublicOdds);
  const storedRead = read ?? createStoredSlipCohort({ database: () => database, competitionIds: () => competitionIds, providerOdds });

  async function publishScheduledDay(day: ReportingDate, asOf: UtcInstant, slot: ReturnType<typeof bestSlipPublicationHour>) {
    const results: BandPublicationResult[] = [];
    const [state, source] = await Promise.allSettled([
      store.hourlyState(day), readPublicationCohort(storedRead, day, slot.day, asOf, undefined, true),
    ]);
    for (const { storageId: band } of scheduledBestSlipBands) {
      let result = bandRun(day, band, "unavailable");
      try {
        if (state.status === "fulfilled" && source.status === "fulfilled") {
          const stored = state.value, cohort = source.value, checkedAt = now();
          const fixtures = scheduledBandReservations(stored.bandFixtures, band);
          const eligible = cohort.selections.filter(({ fixtureId, kickoffAt }) => !fixtures.has(fixtureId)
            && kickoffAt - checkedAt >= bestSlipKickoffBufferMs);
          const sourceFixtures = new Set(cohort.selections.map(({ fixtureId }) => fixtureId));
          result = { ...result, eligibleFixtures: new Set(eligible.map(({ fixtureId }) => fixtureId)).size, exactOffers: eligible.length,
            fixturesWithoutForecast: cohort.fixtures - cohort.forecastFixtures,
            forecastFixturesWithoutQualifiedOffer: Math.max(0, cohort.forecastFixtures - sourceFixtures.size),
            priorFixtureConflicts: [...sourceFixtures].filter(id => fixtures.has(id)).length, searchLimited: cohort.searchLimited };
          if (stored.closed.has(band) || stored.publishedHours.get(band)?.has(slot.hourAt)) result = { ...result, reason: "already-published" };
          else if (bestSlipPublicationHour(checkedAt).hourAt === slot.hourAt && oddsEnabled()) {
            const found = buildHourlyBestSlips(day, band, bestSlipAppendBatchSize, checkedAt, {
              selections: eligible,
              shouldContinue: () => bestSlipPublicationHour(now()).hourAt === slot.hourAt,
            }, scheduledBandReservations(stored.bandCombinations, band), undefined, { scheduled: true });
            result = { ...result, searchLimited: cohort.searchLimited || found.searchLimited, feasibleBeforeAllocation: found.slips.length,
              selected: found.slips.length, search: found.searchDiagnostics };
            if (found.slips.length) {
              const append = await store.append({ day, oddsBand: band, hourAt: slot.hourAt, slips: found.slips, scheduled: true,
                verifyPublicOdds, searchLimited: result.searchLimited, partialCoverage: cohort.partialCoverage });
              result = { ...result, published: append.appended, reason: append.status === "published"
                ? append.appended === found.slips.length ? "published" : "partially-published"
                : append.status === "full" || append.status === "already-published" ? "already-published"
                  : append.status === "stale" ? "unavailable" : "eligibility-recheck" };
            } else {
              result = { ...result, reason: result.searchLimited ? "search-limited" : eligible.length ? "no-eligible-slip"
                : cohort.forecastFixtures && !sourceFixtures.size ? "no-eligible-prices" : "no-eligible-fixtures" };
            }
          }
        }
      } catch {
        result = { ...result, reason: "unavailable" };
      }
      try { await record(database, slot.hourAt, result); }
      catch {
        try { await record(database, slot.hourAt, result); }
        catch { result = { ...result, reason: result.published ? result.reason : "unavailable" }; }
      }
      results.push(result);
    }
    return results;
  }

  async function publishDay(day: ReportingDate, asOf: UtcInstant, slot: ReturnType<typeof bestSlipPublicationHour>): Promise<DailySlipPublicationResult> {
    const bandResults = new Map<BestSlipOddsBand, BandPublicationResult>();
    const empty = { eligibleFixtures: 0, exactOffers: 0, fixturesWithoutForecast: 0, forecastFixturesWithoutQualifiedOffer: 0,
      priorFixtureConflicts: 0, feasibleBeforeAllocation: 0, selected: 0, published: 0,
      fixtureConflicts: 0, deferredForUpcoming: 0, searchLimited: false };
    const report = (band: BestSlipOddsBand, reason: BandPublicationResult["reason"], values: Partial<BandPublicationResult> = {}) =>
      bandResults.set(band, { ...empty, ...values, day, band, reason });
    const summarize = () => automaticBestSlipOddsBands.map(({ id }) => bandResults.get(id)!);
    const canProcessAt = (at: number) => oddsEnabled() && bestSlipPublicationHour(at).hourAt === slot.hourAt;
    if (asOf + bestSlipKickoffBufferMs >= bestSlipFixtureWindow(day).endExclusive) {
      for (const { id } of automaticBestSlipOddsBands) report(id, "no-eligible-fixtures");
      return { day, status: "no-qualifying", bandResults: summarize() };
    }
    let stored = await store.hourlyState(day);
    let bandFixtures = new Map(stored.bandFixtures ?? []), bandCombinations = new Map(stored.bandCombinations ?? []);
    const reload = async () => {
      stored = await store.hourlyState(day);
      bandFixtures = new Map(stored.bandFixtures ?? []);
      bandCombinations = new Map(stored.bandCombinations ?? []);
    };
    const canAppend = (id: BestSlipOddsBand) => !stored.closed.has(id) && !stored.publishedHours.get(id)?.has(slot.hourAt);
    const openBands = automaticBestSlipOddsBands.filter(({ id }) => canAppend(id));
    for (const { id } of automaticBestSlipOddsBands) if (!canAppend(id)) report(id, "already-published");
    if (!openBands.length) return { day, status: "already-published", bandResults: summarize() };

    const cohort = await readPublicationCohort(storedRead, day, slot.day, asOf);
    const evaluatedAt = now();
    const selections = cohort.selections.filter(({ kickoffAt }) => kickoffAt - evaluatedAt >= bestSlipKickoffBufferMs);
    const selectionsByBand = new Map(openBands.map(({ id: band }) => [band, selections.filter(({ fixtureId }) =>
      !scheduledBandReservations(bandFixtures, band).has(fixtureId))]));
    const eligibleSelections = new Set([...selectionsByBand.values()].flat().map(({ fixtureId }) => fixtureId)).size;
    const pricedFixtures = new Set(cohort.selections.map(({ fixtureId }) => fixtureId));
    const observedForBand = (band: BestSlipOddsBand) => {
      const eligible = selectionsByBand.get(band) ?? [];
      const reserved = scheduledBandReservations(bandFixtures, band);
      return { eligibleFixtures: new Set(eligible.map(({ fixtureId }) => fixtureId)).size, exactOffers: eligible.length,
        fixturesWithoutForecast: cohort.fixtures - cohort.forecastFixtures,
        forecastFixturesWithoutQualifiedOffer: Math.max(0, cohort.forecastFixtures - pricedFixtures.size),
        priorFixtureConflicts: [...pricedFixtures].filter(id => reserved.has(id)).length, searchLimited: cohort.searchLimited };
    };
    const earlyReason = !canProcessAt(evaluatedAt) ? "unavailable"
      : !eligibleSelections ? cohort.forecastFixtures && !pricedFixtures.size ? "no-eligible-prices" : "no-eligible-fixtures"
      : null;
    if (earlyReason) {
      for (const { id } of openBands) report(id, earlyReason, observedForBand(id));
      const status = earlyReason === "unavailable" ? "unavailable" : earlyReason === "no-eligible-prices" ? "odds-unavailable" : "no-qualifying";
      return { day, status, eligibleSelections, searchLimited: cohort.searchLimited, bandResults: summarize() };
    }

    const releaseCutoff = bestSlipFixtureWindow(day).endExclusive;
    const releaseLookaheadMs = Math.max(0, releaseCutoff - evaluatedAt);
    // Evaluate every open band at the same clock against the same unallocated pool.
    const plans = openBands.map(({ id: band }): BandPlan => {
      const search = buildHourlyBestSlips(day, band, bestSlipAppendBatchSize, evaluatedAt, {
        selections: selectionsByBand.get(band) ?? [], priorFixtures: scheduledBandReservations(bandFixtures, band),
      }, scheduledBandReservations(bandCombinations, band), releaseLookaheadMs, { includeAlternatives: true, scheduledBand: true });
      return { band, search, candidates: search.alternatives ?? search.slips };
    });
    const windowsByBand = new Map(openBands.map(({ id }) => [id, stored.bandKickoffWindows?.get(id) ?? []]));
    const priorFixturesByBand = new Map(openBands.map(({ id }) => [id, scheduledBandReservations(bandFixtures, id)]));
    const allocation = allocateBandSlips(plans, slot.hourAt, releaseCutoff, windowsByBand, priorFixturesByBand,
      band => buildUpcomingBestSlipProofs(day, band, evaluatedAt, selectionsByBand.get(band) ?? [],
        scheduledBandReservations(bandCombinations, band), releaseLookaheadMs));
    let searchLimited = cohort.searchLimited;

    let newBands = 0, newSlips = 0, alreadyPublished = false, unavailable = false;
    for (const { band, search, candidates } of plans) {
      const picks = allocation.selected.get(band);
      const chosen = candidates.filter(slip => picks?.has(slip)).sort((left, right) =>
        compareKickoffWindows(slipKickoffWindow(left), slipKickoffWindow(right)));
      const limited = search.searchLimited || search.slips.length === bestSlipAppendBatchSize;
      const upcoming = allocation.futureByBand.get(band);
      searchLimited ||= limited;
      const details = { ...observedForBand(band), feasibleBeforeAllocation: candidates.length, selected: chosen.length,
        fixtureConflicts: candidates.filter(slip => !picks?.has(slip) && usesFixtures(slip, allocation.fixtures.get(band)!)).length,
        deferredForUpcoming: allocation.deferred.get(band) ?? 0, ...(upcoming ? { upcomingSearchLimited: upcoming.searchLimited } : {}),
        searchLimited: cohort.searchLimited || limited, search: search.searchDiagnostics };
      if (!chosen.length) {
        report(band, details.deferredForUpcoming ? "deferred-for-closer-upcoming-slip"
          : candidates.length ? "fixture-conflict" : details.searchLimited ? "search-limited" : "no-eligible-slip", details);
        continue;
      }
      const current = now();
      if (!canProcessAt(current)) {
        unavailable = true;
        report(band, "unavailable", details);
        continue;
      }
      if (!canAppend(band)) { alreadyPublished = true; report(band, "already-published", details); continue; }
      const bandUsedFixtures = scheduledBandReservations(bandFixtures, band);
      const bandUsedCombinations = scheduledBandReservations(bandCombinations, band);
      const slips = chosen.filter(slip => !usesFixtures(slip, bandUsedFixtures) && !bandUsedCombinations.has(bestSlipCombinationIdentity(slip.selections))
        && slip.selections.every(({ kickoffAt }) => kickoffAt - current >= bestSlipKickoffBufferMs));
      if (!slips.length) { report(band, "eligibility-recheck", details); continue; }
      try {
        const appended = await store.append({ day, oddsBand: band, hourAt: slot.hourAt, slips, verifyPublicOdds, scheduled: true,
          searchLimited: details.searchLimited, partialCoverage: cohort.partialCoverage });
        if (appended.status === "published") {
          newBands++;
          newSlips += appended.appended;
          report(band, appended.appended === chosen.length ? "published" : "partially-published", { ...details, published: appended.appended });
          if (appended.appended !== slips.length) await reload();
          else {
            for (const slip of slips) {
              bandUsedCombinations.add(bestSlipCombinationIdentity(slip.selections));
              for (const { fixtureId } of slip.selections) bandUsedFixtures.add(fixtureId);
            }
          }
        } else if (appended.status !== "no-qualifying") {
          alreadyPublished ||= appended.status === "already-published" || appended.status === "full";
          unavailable ||= appended.status === "stale";
          report(band, appended.status === "stale" ? "unavailable" : "already-published", details);
          await reload();
        } else report(band, "eligibility-recheck", details);
      } catch {
        // Drift or a concurrent append in this band need not block another band.
        unavailable = true;
        if (!bandResults.has(band)) report(band, "unavailable", details);
      }
    }
    return { day, status: newBands ? "published" : unavailable ? "unavailable" : alreadyPublished ? "already-published" : "no-qualifying",
      newBands, newSlips, eligibleSelections, searchLimited, bandResults: summarize() };
  }

  return Object.freeze({
    async prepareBatch(window: PreMatchBatchWindow, runId: string): Promise<readonly StagedBestSlipBatch[] | null> {
      const asOf = utcInstantFromEpochMilliseconds(now()), planDeadline = preMatchBatchSlipPlanDeadline(window);
      const canPlanAt = (at: number) => at >= window.startAt && at < planDeadline;
      const hasTime = () => canPlanAt(now());
      if (!canPlanAt(asOf) || !oddsEnabled()) return null;
      const stored = await store.hourlyState(window.date);
      const cohort = await readPublicationCohort(storedRead, window.date, window.date, asOf, { window, runId, hasTime });
      if (!hasTime() || !oddsEnabled()) return null;
      const evaluatedAt = window.mode === "exception" ? window.releaseAt : now();
      const slot = bestSlipPublicationHour(evaluatedAt);
      const oddsBands = automaticBestSlipOddsBands.filter(({ id }) => !stored.closed.has(id) && !stored.publishedHours.get(id)?.has(slot.hourAt))
        .map(({ id }) => id);
      const result = buildStagedBestSlips({ window, asOf: utcInstantFromEpochMilliseconds(evaluatedAt), selections: cohort.selections, oddsBands,
        priorFixtures: stored.bandFixtures, priorCombinations: stored.bandCombinations, hasTime,
        ...(window.mode === "exception" && { legacyRules: true }) });
      return !hasTime() || result.timedOut ? null : result.batches.map(batch => ({ ...batch, partialCoverage: cohort.partialCoverage }));
    },
    async publish(requestedHour?: number): Promise<DailySlipPublicationResult> {
      const asOf = utcInstantFromEpochMilliseconds(now()), slot = bestSlipPublicationHour(asOf);
      if (requestedHour !== undefined && requestedHour !== slot.hourAt) return { day: slot.day, status: "unavailable" };
      if (!oddsEnabled()) return { day: slot.day, status: "odds-unavailable" };

      if (scheduled) {
        const bandResults: BandPublicationResult[] = [];
        for (const day of scheduledBestSlipDays(asOf)) bandResults.push(...await publishScheduledDay(day, asOf, slot));
        const newSlips = bandResults.reduce((sum, { published }) => sum + published, 0);
        const status = newSlips ? "published" : bandResults.some(({ reason }) => reason === "unavailable") ? "unavailable"
          : bandResults.some(({ reason }) => reason === "already-published") ? "already-published" : "no-qualifying";
        return { day: goalHintBusinessDay(asOf), status, newSlips, newBands: bandResults.filter(({ published }) => published > 0).length,
          searchLimited: bandResults.some(({ searchLimited }) => searchLimited), bandResults };
      }

      const results: DailySlipPublicationResult[] = [];
      for (const day of bestSlipActivePublicationDays(asOf)) {
        try { results.push(await publishDay(day, asOf, slot)); }
        catch { results.push({ day, status: "unavailable" }); }
      }
      const statusOrder = ["published", "unavailable", "already-published", "odds-unavailable", "no-qualifying"] as const;
      const status = statusOrder.find(value => results.some(result => result.status === value)) ?? "no-qualifying";
      return { day: slot.day, status, newBands: results.reduce((sum, result) => sum + (result.newBands ?? 0), 0),
        newSlips: results.reduce((sum, result) => sum + (result.newSlips ?? 0), 0),
        eligibleSelections: results.reduce((sum, result) => sum + (result.eligibleSelections ?? 0), 0),
        searchLimited: results.some(result => result.searchLimited), dayComplete: false,
        bandResults: results.flatMap(result => result.bandResults ?? []) };
    },
  });
}

type PublisherTiming = Readonly<{
  now?: () => number;
  wait?: (delay: number, signal: AbortSignal) => Promise<unknown>;
}>;

/** A supervised loop waits for Kampala half-hour boundaries. The one-shot command services the current slot. */
export async function runDailySlipPublisher(publisher: Pick<ReturnType<typeof createDailySlipPublisher>, "publish">,
  signal: AbortSignal, onResult: (result: DailySlipPublicationResult) => void, once = false,
  { now = Date.now, wait = (delay, stop) => sleep(delay, undefined, { signal: stop }) }: PublisherTiming = {}) {
  const startedAt = now(), first = bestSlipPublicationHour(startedAt);
  let dueAt = once || startedAt === first.hourAt ? first.hourAt : first.nextAt;
  while (!signal.aborted) {
    const delay = dueAt - now();
    if (!once && delay > 0) {
      try { await wait(delay, signal); }
      catch (error) { if (signal.aborted) return; throw error; }
      if (signal.aborted) return;
    }
    const slot = bestSlipPublicationHour(now());
    if (!once && slot.hourAt < dueAt) continue;
    if (!once && slot.hourAt > dueAt) { dueAt = slot.nextAt; continue; }

    let result: DailySlipPublicationResult;
    try { result = await publisher.publish(slot.hourAt); }
    catch { result = { day: slot.day, status: "unavailable" }; }
    onResult(result);
    if (once) return;
    dueAt = slot.nextAt;
  }
}
