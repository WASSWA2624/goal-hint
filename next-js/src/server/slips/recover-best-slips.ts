import "server-only";

import { bestSlipGenerationOpen, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { SlipPublicationError } from "./published-slips.ts";
import { publishVerified, readPools } from "./automatic-publication.ts";
import { readCompletedBestSlipPlan } from "./staged-best-slip-plan.ts";

type RecoveryDependencies = Readonly<{
  database: DatabaseRuntime;
  competitionIds: readonly number[];
  verifyPublicOdds(): boolean;
  readCompletedPlan?: typeof readCompletedBestSlipPlan;
  now?: () => number;
}>;

/** Rebuild the remaining slip bands from the same accepted run while its publication window is still open. */
export async function recoverBestSlips({ database, competitionIds, verifyPublicOdds,
  readCompletedPlan = readCompletedBestSlipPlan, now: providedClock }: RecoveryDependencies,
window: PreMatchBatchWindow, signal: AbortSignal, approvedPlanHash?: string) {
  const { date: day } = window;
  if (window.mode !== "daily" || signal.aborted) throw new SlipPublicationError("invalid-input");
  if (!provenTrue(verifyPublicOdds)) throw new SlipPublicationError("unauthorized");
  const [clock] = await database.query(db => db.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  if (!clock || !Number.isSafeInteger(clock.at.getTime())) throw new SlipPublicationError("unavailable");
  const asOf = utcInstantFromEpochMilliseconds(clock.at.getTime());
  const started = performance.now();
  const now = providedClock ?? (() => asOf + Math.floor(performance.now() - started));
  const slot = bestSlipPublicationHour(asOf);
  if (!bestSlipGenerationOpen(day, asOf)) throw new SlipPublicationError("invalid-input");
  const expiresAt = Math.min(slot.nextAt, window.deadlineAt);
  const hasTime = () => {
    const at = now();
    return !signal.aborted && at >= slot.hourAt && at < expiresAt;
  };
  if (!hasTime()) throw new SlipPublicationError("unavailable");

  const completed = await readCompletedPlan(database, window);
  if (!completed) throw new SlipPublicationError("unavailable");
  const planHash = evidenceFingerprint(completed);
  if (approvedPlanHash !== undefined && approvedPlanHash !== planHash) throw new SlipPublicationError("invalid-input");

  if (completed.version === 5) {
    const pools = await readPools(database, completed);
    const report = await publishVerified({ database, competitionIds, day, runId: completed.runId, staged: true,
      signal, verifyPublicOdds: () => !signal.aborted && verifyPublicOdds(), now, deadline: expiresAt }, pools,
    { preview: approvedPlanHash === undefined, reconcileFailed: true });
    return { day, mode: approvedPlanHash === undefined ? "preview" : "apply", planHash, slot: new Date(slot.hourAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(), eligibleSelections: report.eligibleSelections,
      partialCoverage: pools.some(pool => pool.partialCoverage), searches: report.stagedBandResults,
      bands: (report.stagedBandResults ?? []).map(row => ({ oddsBand: row.band, generated: row.planned,
        published: row.published, status: approvedPlanHash === undefined ? "preview" : row.reason })) };
  }
  throw new SlipPublicationError("invalid-input");
}
