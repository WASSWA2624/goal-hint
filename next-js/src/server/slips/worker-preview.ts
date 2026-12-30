import "server-only";

import { bestSlipGenerationOpen, bestSlipPublicationHour } from "../../domain/best-slip-publication-hour.ts";
import { type WorkerPreview, sharedFixtures, workerBandFor } from "../../domain/worker-settings.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { discoverPools } from "./automatic-cohort.ts";
import { publishVerified } from "./automatic-publication.ts";
import type { SettingsRevision } from "./worker-settings.ts";

/** Use the ordinary stored cohort and allocator. No provider client, booking,
 * audit write, reservation or recovery is created for this projection. */
export async function previewWorker(database: DatabaseRuntime, config: SettingsRevision, signal: AbortSignal): Promise<WorkerPreview> {
  const at = Date.now();
  const { day, hourAt } = bestSlipPublicationHour(at);
  const context = { day, database, now: Date.now, deadline: at + 10_000, signal, storedOnly: true,
    competitionIds: getRuntimePolicy().choices.competitionIds ?? [], verifyPublicOdds: publicOddsEnabled,
    runId: evidenceFingerprint({ kind: "automatic-slot", day, hour: hourAt }) };
  const excluded = new Map<string, number>();
  const pools = await discoverPools(context, excluded);
  const fixtures = new Set<string>(), groups: string[][] = [];
  const counts: Record<string, number> = {};
  let longestMinutes = 0, overlap = 0;
  const stops = new Set<string>();
  const result = await publishVerified(context, pools, { preview: true, draft: {
    config,
    record(slip, band) {
      const key = workerBandFor(config.settings, band)!.id;
      counts[key] = (counts[key] ?? 0) + 1;
      const ids = slip.selections.map(pick => pick.fixtureId);
      for (const group of groups) overlap = Math.max(overlap, sharedFixtures(group, ids));
      groups.push(ids);
      ids.forEach(id => fixtures.add(id));
      const times = slip.selections.map(pick => pick.kickoffAt);
      longestMinutes = Math.max(longestMinutes, Math.ceil((Math.max(...times) - Math.min(...times)) / 60_000));
    },
    report(reasons, queues) {
      for (const [reason, count] of Object.entries(reasons)) excluded.set(reason, (excluded.get(reason) ?? 0) + count);
      for (const row of queues) stops.add(row.country + " " + workerBandFor(config.settings, row.band)!.id + " " + row.reason);
    },
  } });
  return { day, open: bestSlipGenerationOpen(day, at), counts, picks: result.eligibleSelections ?? 0,
    slips: groups.length, distinct: fixtures.size, longestMinutes, overlap, estimatedCredits: groups.length * 3,
    partial: !!(result.needsDiscovery || result.searchLimited || result.unavailableReason),
    reasons: [...excluded].map(([reason, count]) => reason + " × " + count).concat([...stops]) };
}
