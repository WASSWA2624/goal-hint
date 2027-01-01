import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import type { BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipGenerationOpen, bestSlipGenerationWindow, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import type { buildHourlyBestSlips } from "../../domain/best-slips.ts";
import { getReportingDayBounds, type ReportingDate } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { publicationAuthorized, rollingCadence } from "./publication-window.ts";
import { publishStoredSlot } from "./automatic-publication.ts";

type BandSearch = ReturnType<typeof buildHourlyBestSlips>;
type BandPublicationResult = Readonly<{
  day: ReportingDate; band: BestSlipOddsBand; eligibleFixtures: number; exactOffers: number;
  fixturesWithoutForecast: number; forecastFixturesWithoutQualifiedOffer: number; priorFixtureConflicts: number;
  feasibleBeforeAllocation: number; selected: number; published: number; fixtureConflicts: number;
  searchLimited: boolean; search?: BandSearch["searchDiagnostics"]; failedAt?: "state" | "cohort" | "search" | "append" | "record";
  reason: "published" | "partially-published" | "already-published" | "no-eligible-fixtures" | "no-eligible-prices" |
    "no-eligible-slip" | "search-limited" | "fixture-conflict" | "eligibility-recheck" |
    "outside-window" | "unavailable";
}>;

export type DailySlipPublicationResult = Readonly<{ day: string; status:
  "published" | "already-published" | "odds-unavailable" | "no-qualifying" | "unavailable";
  eligibleSelections?: number; newBands?: number; newSlips?: number; dayComplete?: boolean; searchLimited?: boolean;
  needsDiscovery?: boolean;
  bandResults?: readonly BandPublicationResult[];
  stagedBandResults?: readonly StagedBandPublicationResult[];
  unavailableReason?: "no-delta" | "outside-window" | "process-incomplete" | "plan-missing" | "append-unavailable" | "deadline" | "activation-failed" | "no-verified-default" | "search-limited" | "partial-coverage" | "process-expired" | "process-failed" | "cancelled";
}>;

export type StagedBandPublicationResult = Readonly<{
  band: BestSlipOddsBand; planned: number; published: number; searchLimited?: boolean;
  reason: "published" | "partially-published" | "already-published" | "no-planned-slip" | "search-limited" | "partial-coverage" | "eligibility-recheck" | "unavailable";
}>;

export function createDailySlipPublisher({ database, competitionIds, verifyPublicOdds, signal }: Readonly<{
  database: DatabaseRuntime; competitionIds: readonly number[]; signal?: AbortSignal; verifyPublicOdds: () => boolean;
}>) {
  return Object.freeze({
    publish(requestedHour?: number): Promise<DailySlipPublicationResult> {
      return publishStoredSlot({ database, signal, competitionIds, verifyPublicOdds: () => provenTrue(verifyPublicOdds) }, requestedHour);
    },
  });
}

type PublisherTiming = Readonly<{
  now?: () => number;
  wait?: (delay: number, signal: AbortSignal) => Promise<unknown>;
}>;

/** Rolling slots require explicit runtime authorization. A restart may retry the current slot, guarded by its durable identity. */
export async function runDailySlipPublisher(publisher: Pick<ReturnType<typeof createDailySlipPublisher>, "publish">,
  signal: AbortSignal, onResult: (result: DailySlipPublicationResult) => void, once = false,
  { now = Date.now, wait = (delay, stop) => sleep(delay, undefined, { signal: stop }) }: PublisherTiming = {}) {
  const nextDue = (at: number) => {
    const { day, hourAt } = bestSlipPublicationHour(at);
    if (hourAt < bestSlipGenerationWindow(day).endExclusive) return hourAt;
    const cadence = rollingCadence() * 3_600_000;
    return cadence ? Math.ceil(hourAt / cadence) * cadence : getReportingDayBounds(day).endExclusive;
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
    if (!bestSlipGenerationOpen(slot.day, slot.hourAt) && !publicationAuthorized(slot.day, slot.hourAt, slot.hourAt)) {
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
