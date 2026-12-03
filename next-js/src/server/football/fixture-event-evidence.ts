import "server-only";

import { z } from "zod";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";

export type RegulationEventScope = Readonly<{
  providerStatus?: string | null;
  homeExternalId?: number;
  awayExternalId?: number;
  homeGoals?: number;
  awayGoals?: number;
}>;

export const scoredGoalDetails = ["normal goal", "penalty", "own goal"] as const;
const scoredGoalDetail = z.enum(scoredGoalDetails);
const event = z.object({ type: z.string(), detail: z.string().nullish(),
  team: z.object({ id: z.number().int().positive() }),
  time: z.object({ elapsed: z.number().int().nonnegative().nullable(), extra: z.number().int().nonnegative().nullish() }),
  player: z.object({ id: z.number().int().positive().nullish(), name: z.string().nullish() }).nullish() });

/** Corroborate regulation goals without assuming which side an own-goal row names. */
export function matchesRegulationTimeline(events: readonly unknown[], scope: RegulationEventScope): boolean {
  const { providerStatus, homeExternalId, awayExternalId, homeGoals, awayGoals } = scope;
  if (providerStatus !== "FT" || homeExternalId === undefined || awayExternalId === undefined ||
    homeExternalId === awayExternalId || homeGoals === undefined || awayGoals === undefined) return false;
  const goals = new Set<string>();
  let home = 0, away = 0;
  for (const raw of events) {
    const parsed = event.safeParse(raw);
    if (!parsed.success) return false;
    const row = parsed.data, { id } = row.team;
    if (id !== homeExternalId && id !== awayExternalId) return false;
    const detail = row.detail?.trim().toLowerCase();
    // A cancelled event cannot identify whether a separate scored row was overturned.
    if ((row.type === "Var" || row.type === "VAR") && detail === "goal cancelled") return false;
    if (row.type !== "Goal" || detail === "missed penalty") continue;
    if (!scoredGoalDetail.safeParse(detail).success || row.time.elapsed === null || row.time.elapsed > 90) return false;
    const goal = evidenceFingerprint([id, row.time.elapsed, row.time.extra ?? 0, detail,
      row.player?.id ?? row.player?.name?.trim() ?? ""]);
    if (goals.has(goal)) return false;
    goals.add(goal);
    if (detail !== "own goal") {
      if (id === homeExternalId) home++;
      else away++;
    }
  }
  return goals.size === homeGoals + awayGoals && home <= homeGoals && away <= awayGoals;
}

/** A richer, score-correlated observation must contain every saved raw event with its multiplicity. */
export function reconcilesRegulationTimeline(retained: readonly unknown[], incoming: readonly unknown[], scope: RegulationEventScope) {
  if (incoming.length <= retained.length || !matchesRegulationTimeline(incoming, scope) ||
    matchesRegulationTimeline(retained, scope)) return false;
  const counts = new Map<string, number>();
  for (const row of incoming) {
    const hash = evidenceFingerprint(row);
    counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  for (const row of retained) {
    const hash = evidenceFingerprint(row), count = counts.get(hash) ?? 0;
    if (!count) return false;
    counts.set(hash, count - 1);
  }
  return true;
}
