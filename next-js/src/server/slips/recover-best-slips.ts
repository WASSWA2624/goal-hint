import "server-only";

import { automaticBestSlipOddsBands } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipPublicationHour, rollingStagedSlipPlanVersion } from "../../domain/best-slip-publication-hour.ts";
import { utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { buildStagedBestSlips } from "../../domain/staged-best-slips.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { readPublicationCohort } from "./daily-slip-publication.ts";
import { createPublishedSlips, SlipPublicationError } from "./published-slips.ts";
import { createStoredSlipCohort } from "./slip-cohort.ts";
import { readCompletedBestSlipPlan } from "./staged-best-slip-plan.ts";

type RecoveryDependencies = Readonly<{
  database: DatabaseRuntime;
  competitionIds: readonly number[];
  verifyPublicOdds(): boolean;
  store?: Pick<ReturnType<typeof createPublishedSlips>, "hourlyState" | "append">;
  readCompletedPlan?: typeof readCompletedBestSlipPlan;
  readCohort?: typeof readPublicationCohort;
  now?: () => number;
}>;

/** Rebuild the remaining slip bands from the same accepted run after an overnight publication outage. */
export async function recoverBestSlips({ database, competitionIds, verifyPublicOdds, store = createPublishedSlips(database),
  readCompletedPlan = readCompletedBestSlipPlan, readCohort = readPublicationCohort, now = Date.now }: RecoveryDependencies,
window: PreMatchBatchWindow, signal: AbortSignal, approvedPlanHash?: string) {
  const { date: day } = window;
  if (window.mode !== "daily" || signal.aborted) throw new SlipPublicationError("invalid-input");
  if (!provenTrue(verifyPublicOdds)) throw new SlipPublicationError("unauthorized");
  const [clock] = await database.query(db => db.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  if (!clock || !Number.isSafeInteger(clock.at.getTime())) throw new SlipPublicationError("unavailable");
  const asOf = utcInstantFromEpochMilliseconds(clock.at.getTime());
  const slot = bestSlipPublicationHour(asOf);
  if (slot.day !== day || asOf < window.deadlineAt) throw new SlipPublicationError("invalid-input");
  const hasTime = () => !signal.aborted && now() < slot.nextAt;

  const completed = await readCompletedPlan(database, window);
  if (!completed) throw new SlipPublicationError("unavailable");
  const rolling = completed.version === rollingStagedSlipPlanVersion;
  const planHash = evidenceFingerprint(completed);
  if (approvedPlanHash !== undefined && approvedPlanHash !== planHash) throw new SlipPublicationError("invalid-input");

  const stored = await store.hourlyState(day);
  const alreadyPublished = (id: typeof automaticBestSlipOddsBands[number]["id"]) => stored.closed.has(id) || (stored.counts.get(id) ?? 0) > 0;
  const oddsBands = automaticBestSlipOddsBands.map(({ id }) => id).filter(id => !alreadyPublished(id));
  const read = createStoredSlipCohort({ database: () => database, competitionIds: () => competitionIds, providerOdds: true });
  const cohort = oddsBands.length
    ? await readCohort(read, day, day, asOf, { window, runId: completed.runId, hasTime })
    : { selections: [], partialCoverage: false, searchLimited: false };
  const selection = buildStagedBestSlips({ window, asOf, selections: cohort.selections, oddsBands,
    priorFixtures: stored.bandFixtures, priorCombinations: stored.bandCombinations, hasTime,
    ...(!rolling && { legacyRules: true }) });
  if (!hasTime() || selection.timedOut) throw new SlipPublicationError("unavailable");

  const bands = [];
  for (const { id } of automaticBestSlipOddsBands) {
    const batch = selection.batches.find(({ oddsBand }) => oddsBand === id);
    const generated = batch?.slips.length ?? 0, existing = stored.counts.get(id) ?? 0;
    const summary = { oddsBand: id, generated, existing, published: 0 };
    if (alreadyPublished(id)) {
      bands.push({ ...summary, status: "already-published" });
    } else if (!batch) {
      const limited = selection.bandSearchResults.find(({ oddsBand }) => oddsBand === id)?.searchLimited;
      bands.push({ ...summary, status: limited || cohort.searchLimited ? "search-limited" : "no-qualifying" });
    } else if (approvedPlanHash === undefined) {
      bands.push({ ...summary, status: "preview" });
    } else if (!hasTime()) {
      bands.push({ ...summary, status: "slot-expired" });
    } else {
      try {
        const result = await store.append({ ...batch, day, hourAt: slot.hourAt, partialCoverage: cohort.partialCoverage,
          verifyPublicOdds, staged: true, independentBands: true, runId: completed.runId, commitBefore: slot.nextAt,
          ...(rolling && { stagedVersion: rollingStagedSlipPlanVersion }) });
        const status = result.status === "published" && result.appended < generated ? "partially-published" : result.status;
        bands.push({ ...summary, published: result.appended, status });
      } catch {
        bands.push({ ...summary, status: "unavailable" });
      }
    }
  }
  return { day, mode: approvedPlanHash === undefined ? "preview" : "apply", planHash,
    slot: new Date(slot.hourAt).toISOString(), expiresAt: new Date(slot.nextAt).toISOString(),
    eligibleSelections: cohort.selections.length, partialCoverage: cohort.partialCoverage, bands };
}
