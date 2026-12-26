import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { scheduledBestSlipBands, type BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipGenerationOpen, bestSlipGenerationWindow, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import type { buildHourlyBestSlips } from "../../domain/best-slips.ts";
import { getReportingDayBounds, type ReportingDate } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { SlipOddsRefreshStatus } from "../odds/slip-odds-refresh-slot.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { publishStoredSlot } from "./automatic-publication.ts";
import { recordScheduledBandRun } from "./scheduled-band-run.ts";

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

export function createDailySlipPublisher({ database, competitionIds, verifyPublicOdds }: Readonly<{
  database: DatabaseRuntime; competitionIds: readonly number[]; verifyPublicOdds: () => boolean;
}>) {
  return Object.freeze({
    publish(requestedHour?: number): Promise<DailySlipPublicationResult> {
      return publishStoredSlot({ database, competitionIds, verifyPublicOdds: () => provenTrue(verifyPublicOdds) }, requestedHour);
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
