import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { automaticBestSlipOddsBands, scheduledBandReservations, scheduledBestSlipBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipAppendBatchSize, bestSlipFixtureInterval, bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipGenerationWindow,
  bestSlipKickoffBufferMs, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import { automaticSelectionPrice, buildHourlyBestSlips } from "../../domain/best-slips.ts";
import { getReportingDayBounds, utcInstantFromEpochMilliseconds, type ReportingDate, type UtcInstant } from "../../domain/calendar.ts";
import { feedQueryRules } from "../../domain/feed-query.ts";
import { preMatchBatchSlipPlanDeadline, type PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import { compareKickoffWindows, slipKickoffWindow } from "../../domain/slip-kickoff-flow.ts";
import { buildStagedBestSlips } from "../../domain/staged-best-slips.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { SlipOddsRefreshStatus } from "../odds/slip-odds-refresh-slot.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { readAutomaticSlipWinRates } from "./best-slip-history.ts";
import { approvedSlipJointModel, boundJointSlipModel } from "./joint-model.ts";
import { createPublishedSlips } from "./published-slips.ts";
import { recordScheduledBandRun } from "./scheduled-band-run.ts";
import { createStoredSlipCohort, type FeaturedSlipCursor, type SlipCohortReader } from "./slip-cohort.ts";

type BandSearch = ReturnType<typeof buildHourlyBestSlips>;
type BandPublicationResult = Readonly<{
  day: ReportingDate; band: BestSlipOddsBand; eligibleFixtures: number; exactOffers: number;
  fixturesWithoutForecast: number; forecastFixturesWithoutQualifiedOffer: number; priorFixtureConflicts: number;
  feasibleBeforeAllocation: number; selected: number; published: number; fixtureConflicts: number;
  searchLimited: boolean; search?: BandSearch["searchDiagnostics"]; failedAt?: "state" | "cohort" | "search" | "append" | "record";
  reason: "published" | "partially-published" | "already-published" | "no-eligible-fixtures" | "no-eligible-prices" | "odds-refresh-unavailable" |
    "no-eligible-slip" | "search-limited" | "fixture-conflict" | "eligibility-recheck" |
    "outside-window" | "unavailable";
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

function bandRun(day: ReportingDate, band: BestSlipOddsBand, reason: BandPublicationResult["reason"]): BandPublicationResult {
  return { day, band, reason, eligibleFixtures: 0, exactOffers: 0, fixturesWithoutForecast: 0, forecastFixturesWithoutQualifiedOffer: 0,
    priorFixtureConflicts: 0, feasibleBeforeAllocation: 0, selected: 0, published: 0, fixtureConflicts: 0,
    searchLimited: false };
}

export async function recordBlockedScheduledSlipSlot(database: DatabaseRuntime, slotAt: number) {
  const { day } = bestSlipPublicationHour(slotAt);
  if (!bestSlipGenerationOpen(day, slotAt)) return [];
  const bandResults = scheduledBestSlipBands.map(({ storageId }) => bandRun(day, storageId, "odds-refresh-unavailable"));
  await Promise.allSettled(bandResults.map(outcome => recordScheduledBandRun(database, slotAt, outcome)));
  return bandResults;
}

export type StagedBestSlipBatch = Readonly<{ oddsBand: BestSlipOddsBand; slips: readonly BuiltSlip[];
  searchLimited: boolean; partialCoverage: boolean }>;
type BatchScope = Readonly<{ window: PreMatchBatchWindow; runId: string }>;

/** One point-in-time history read and the same approved model for all bands in this cohort. */
export async function publicationRanking(database: DatabaseRuntime, asOf: UtcInstant, competitionIds: readonly number[],
  selections: readonly SlipSelection[]) {
  const historicalWinRates = await readAutomaticSlipWinRates(database, asOf, competitionIds, selections);
  const binding = boundJointSlipModel();
  return { historicalWinRates, ...(binding && approvedSlipJointModel(binding, asOf) && { jointModel: binding.model }) };
}

export async function readPublicationCohort(read: SlipCohortReader, day: ReportingDate, asOf: UtcInstant,
  hasTime: () => boolean, batch?: BatchScope) {
  const window = bestSlipFixtureWindow(day), interval = bestSlipFixtureInterval(day);
  const parameters = new URLSearchParams({ start: interval.from, end: interval.to, status: "scheduled",
    market: publicPolicy.markets.join(","), sort: "kickoff", dir: "asc", pageSize: String(feedQueryRules.maximumPageSize) });
  const selections: SlipSelection[] = [], seen = new Set<string>();
  let after: FeaturedSlipCursor | undefined, forecastFixtures = 0, partialCoverage = false, searchLimited = false;
  while (hasTime()) {
    const cohort = await read(parameters, { featured: true, includeAdditionalFeaturedGoals: true,
      minimumKickoffLeadMs: bestSlipKickoffBufferMs, automaticPage: { day, ...(after ? { after } : {}) },
      independentBands: true,
      ...(batch ? { currentForecastsOnly: true, officialFeaturedOnly: true, forecastRunId: batch.runId, acceptedBatchOnly: true } : {}) }, { now: () => asOf });
    if (cohort.asOf !== asOf || cohort.today !== day || cohort.range.startInclusive !== window.startInclusive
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

/** Each band owns its own reservation set. Only the reporting date starting at midnight can publish. */
export function createDailySlipPublisher({ database, competitionIds, verifyPublicOdds, providerOdds = true, now = Date.now, read,
  store = createPublishedSlips(database), scheduled = false, record = scheduled ? recordScheduledBandRun : undefined }: Readonly<{
  database: DatabaseRuntime; competitionIds: readonly number[]; verifyPublicOdds: () => boolean;
  providerOdds?: boolean; now?: () => number; read?: SlipCohortReader;
  store?: Pick<ReturnType<typeof createPublishedSlips>, "hourlyState" | "append">;
  scheduled?: boolean;
  record?: typeof recordScheduledBandRun;
}>) {
  const oddsEnabled = () => providerOdds && provenTrue(verifyPublicOdds);
  const storedRead = read ?? createStoredSlipCohort({ database: () => database, competitionIds: () => competitionIds, providerOdds });

  async function publishDay(asOf: UtcInstant, slot: ReturnType<typeof bestSlipPublicationHour>): Promise<DailySlipPublicationResult> {
    const { day, hourAt, nextAt } = slot;
    const hasTime = () => {
      const at = now();
      return at >= hourAt && at < nextAt;
    };
    const results: BandPublicationResult[] = [];
    const isClosed = (band: BestSlipOddsBand) => stored?.closed.has(band) || stored?.publishedHours.get(band)?.has(hourAt);
    let stored: Awaited<ReturnType<typeof store.hourlyState>> | undefined;
    let cohort: Awaited<ReturnType<typeof readPublicationCohort>> | undefined;
    let qualified: SlipSelection[] = [];
    let ranking: Awaited<ReturnType<typeof publicationRanking>> | undefined;
    try {
      stored = await store.hourlyState(day);
      if (scheduledBestSlipBands.some(({ storageId }) => !isClosed(storageId)) && hasTime()) {
        cohort = await readPublicationCohort(storedRead, day, asOf, hasTime);
        const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
        qualified = cohort.selections.filter(pick => automaticSelectionPrice(pick, asOf, startInclusive, endExclusive) !== null);
        if (hasTime()) ranking = await publicationRanking(database, asOf, competitionIds, qualified);
      }
    } catch {
      // Each unprocessed band gets the failing stage, without leaking private database diagnostics.
    }
    const priced = new Set(qualified.map(({ fixtureId }) => fixtureId));
    for (const { storageId: band } of scheduledBestSlipBands) {
      let result = bandRun(day, band, "unavailable");
      try {
        if (isClosed(band)) result = { ...result, reason: "already-published" };
        else if (!hasTime()) result = { ...result, reason: "outside-window" };
        else if (!stored || !cohort || !ranking) result = { ...result, failedAt: stored ? "cohort" : "state" };
        else if (oddsEnabled()) {
          const checkedAt = now();
          const fixtures = scheduledBandReservations(stored.bandFixtures, band);
          const eligible = qualified.filter(({ fixtureId, kickoffAt }) => !fixtures.has(fixtureId)
            && kickoffAt - checkedAt >= bestSlipKickoffBufferMs);
          const found = buildHourlyBestSlips(day, band, bestSlipAppendBatchSize, checkedAt, {
            ...ranking, selections: eligible, shouldContinue: hasTime,
          }, scheduledBandReservations(stored.bandCombinations, band), undefined, { scheduled: true, includeAlternatives: true });
          const feasible = found.alternatives?.length ?? found.slips.length;
          result = { ...result, eligibleFixtures: new Set(eligible.map(({ fixtureId }) => fixtureId)).size, exactOffers: eligible.length,
            fixturesWithoutForecast: cohort.fixtures - cohort.forecastFixtures,
            forecastFixturesWithoutQualifiedOffer: Math.max(0, cohort.forecastFixtures - priced.size),
            priorFixtureConflicts: [...priced].filter(id => fixtures.has(id)).length,
            searchLimited: cohort.searchLimited || found.searchLimited, feasibleBeforeAllocation: feasible,
            selected: found.slips.length, fixtureConflicts: found.searchDiagnostics.fixtureConflicts,
            search: { ...found.searchDiagnostics, rejectedSelections: found.searchDiagnostics.rejectedSelections + (cohort.selections.length - qualified.length) } };
          if (!hasTime()) result = { ...result, reason: "outside-window" };
          else if (found.slips.length) {
            const slips = [...found.slips].sort((a, b) => compareKickoffWindows(slipKickoffWindow(a), slipKickoffWindow(b)));
            const append = await store.append({ day, oddsBand: band, hourAt, slips, scheduled: true,
              verifyPublicOdds, searchLimited: result.searchLimited, partialCoverage: cohort.partialCoverage });
            result = { ...result, published: append.appended, reason: append.status === "published"
              ? append.appended === found.slips.length ? "published" : "partially-published"
              : append.status === "full" || append.status === "already-published" ? "already-published"
                : append.status === "stale" ? "unavailable" : "eligibility-recheck" };
          } else {
            result = { ...result, reason: result.searchLimited ? "search-limited" : eligible.length ? "no-eligible-slip"
              : result.priorFixtureConflicts ? "fixture-conflict"
              : cohort.forecastFixtures && !priced.size ? "no-eligible-prices" : "no-eligible-fixtures" };
          }
        }
      } catch {
        result = { ...result, reason: "unavailable", failedAt: result.selected ? "append" : "search" };
      }
      if (record) {
        try { await record(database, hourAt, result); }
        catch {
          try { await record(database, hourAt, result); }
          catch { result = { ...result, failedAt: "record" }; }
        }
      }
      results.push(result);
    }
    const newSlips = results.reduce((sum, { published }) => sum + published, 0);
    const status = newSlips ? "published" : results.some(({ reason }) => reason === "unavailable" || reason === "outside-window")
      ? "unavailable" : results.some(({ reason }) => reason === "already-published") ? "already-published"
      : results.every(({ reason }) => reason === "no-eligible-prices") ? "odds-unavailable" : "no-qualifying";
    return { day, status, newSlips, eligibleSelections: priced.size, newBands: results.filter(({ published }) => published > 0).length,
      searchLimited: results.some(({ searchLimited }) => searchLimited), bandResults: results };
  }

  return Object.freeze({
    async prepareBatch(window: PreMatchBatchWindow, runId: string): Promise<readonly StagedBestSlipBatch[] | null> {
      if (window.mode !== "daily") return null;
      const asOf = utcInstantFromEpochMilliseconds(now()), planDeadline = preMatchBatchSlipPlanDeadline(window);
      const canPlanAt = (at: number) => at >= window.startAt && at < planDeadline;
      const hasTime = () => canPlanAt(now());
      if (!canPlanAt(asOf) || !bestSlipGenerationOpen(window.date, asOf) || !oddsEnabled()) return null;
      const stored = await store.hourlyState(window.date);
      const cohort = await readPublicationCohort(storedRead, window.date, asOf, hasTime, { window, runId });
      if (!hasTime()) return null;
      const ranking = await publicationRanking(database, asOf, competitionIds, cohort.selections);
      if (!hasTime() || !oddsEnabled()) return null;
      const evaluatedAt = now();
      const slot = bestSlipPublicationHour(evaluatedAt);
      const oddsBands = automaticBestSlipOddsBands.filter(({ id }) => !stored.closed.has(id) && !stored.publishedHours.get(id)?.has(slot.hourAt))
        .map(({ id }) => id);
      const result = buildStagedBestSlips({ window, asOf: utcInstantFromEpochMilliseconds(evaluatedAt), selections: cohort.selections, oddsBands,
        priorFixtures: stored.bandFixtures, priorCombinations: stored.bandCombinations, hasTime, ...ranking });
      console.info(JSON.stringify({ event: "best-slips-plan", day: window.date, bands: result.bandSearchResults,
        timedOut: result.timedOut, partialCoverage: cohort.partialCoverage }));
      return !hasTime() || result.timedOut ? null : result.batches.map(batch => ({ ...batch, partialCoverage: cohort.partialCoverage }));
    },
    async publish(requestedHour?: number): Promise<DailySlipPublicationResult> {
      const asOf = utcInstantFromEpochMilliseconds(now()), slot = bestSlipPublicationHour(asOf);
      if (!bestSlipGenerationOpen(slot.day, asOf) || requestedHour !== undefined && requestedHour !== slot.hourAt) {
        return { day: slot.day, status: "unavailable", unavailableReason: "outside-window" };
      }
      if (!oddsEnabled()) return { day: slot.day, status: "odds-unavailable" };
      return publishDay(asOf, slot);
    },
  });
}

type PublisherTiming = Readonly<{
  now?: () => number;
  wait?: (delay: number, signal: AbortSignal) => Promise<unknown>;
}>;

/** Wake only for overnight slots. A restart may retry the current slot, guarded by its durable identity. */
export async function runDailySlipPublisher(publisher: Pick<ReturnType<typeof createDailySlipPublisher>, "publish">,
  signal: AbortSignal, onResult: (result: DailySlipPublicationResult) => void, once = false,
  { now = Date.now, wait = (delay, stop) => sleep(delay, undefined, { signal: stop }) }: PublisherTiming = {}) {
  const nextDue = (at: number) => {
    const { day, hourAt } = bestSlipPublicationHour(at);
    return hourAt < bestSlipGenerationWindow(day).endExclusive ? hourAt : getReportingDayBounds(day).endExclusive;
  };
  let dueAt = nextDue(now());
  while (!signal.aborted) {
    const delay = dueAt - now();
    if (!once && delay > 0) {
      try { await wait(delay, signal); }
      catch (error) { if (signal.aborted) return; throw error; }
      if (signal.aborted) return;
    }
    const slot = bestSlipPublicationHour(now());
    if (!once && slot.hourAt < dueAt) continue;
    if (!bestSlipGenerationOpen(slot.day, slot.hourAt)) {
      if (once) { onResult({ day: slot.day, status: "unavailable", unavailableReason: "outside-window" }); return; }
      dueAt = nextDue(slot.hourAt);
      continue;
    }

    let result: DailySlipPublicationResult;
    try { result = await publisher.publish(slot.hourAt); }
    catch { result = { day: slot.day, status: "unavailable" }; }
    onResult(result);
    if (once) return;
    dueAt = nextDue(slot.nextAt);
  }
}
