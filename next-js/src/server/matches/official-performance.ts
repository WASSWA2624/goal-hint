import "server-only";

import type { PredictionResult } from "../../domain/performance-summary.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { readFeaturedSettlements } from "./featured-settlement.ts";
import { displayedFeedResult } from "./feed-result-filter.ts";
import { readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";

type Counts = { total: number; won: number; lost: number; pending: number; void: number; cancelled: number; unavailable: number };
type FrozenChoice = Awaited<ReturnType<typeof readFrozenLocalFeaturedPicks>> extends ReadonlyMap<string, infer Choice> ? Choice : never;
type PricedChoice = Extract<FrozenChoice, { status: "priced" }>;

export function newOfficialPerformance(total = 0): Counts {
  return { total, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0, unavailable: total };
}

/** The provisional line overlaps the unavailable count, while each headline requires a frozen official result. */
export function summarizeOfficialFeedMembership(total: number,
  membership: Iterable<Readonly<{ frozen: boolean; result: PredictionResult | "unavailable" }>>) {
  const summary = { ...newOfficialPerformance(total), provisional: 0 };
  for (const { frozen, result } of membership) {
    if (!frozen) summary.provisional++;
    else if (result !== "unavailable") {
      summary.unavailable--;
      summary[result]++;
    }
  }
  return summary;
}

export async function countOfficialFixtureResults(tx: Prisma.TransactionClient, summary: Counts,
  fixtures: readonly { id: string; status: string }[], accepts?: (choice: PricedChoice) => boolean) {
  const choices = await readFrozenLocalFeaturedPicks(tx, fixtures.map(({ id }) => id));
  const paid = new Map([...choices].flatMap(([id, choice]) => choice.status === "priced" && (!accepts || accepts(choice))
    ? [[id, { key: choice.marketKey, selection: choice.selection }]] : []));
  const grades = await readFeaturedSettlements(tx, paid);
  for (const { id, status } of fixtures) {
    if (!paid.has(id)) continue;
    const result = displayedFeedResult(grades.get(id), status === "canceled");
    if (result === "unavailable") continue;
    summary.unavailable--;
    summary[result]++;
  }
}
