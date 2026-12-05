import "server-only";

import { z } from "zod";
import { localFeaturedDecisionVersion } from "../../domain/local-featured-decision.ts";
import { featuredPickDecisionSchema, isOfficialBestPickDecision, type FeaturedPickDecision } from "../../domain/official-best-pick.ts";
import { isPlayedFinalStatus, type SettlementStatus } from "../../domain/market-settlement.ts";
import { freezeEvidence } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { historyFail } from "../predictions/history-contract.ts";
import { historyHash, historyId, historyInstant } from "../predictions/history-input.ts";
import { assertHistorySeal, historyJson } from "../predictions/history-read.ts";

export const frozenLocalFeaturedPickSchema = z.strictObject({
  fixtureId: historyId, cycleId: historyId, revisionId: historyId,
  homeTeamId: historyId, awayTeamId: historyId,
  kickoffAt: historyInstant, decisionAt: historyInstant, decision: featuredPickDecisionSchema,
  batch: z.strictObject({ runId: historyId, publicationReceiptId: historyHash }).optional(),
}).refine(({ homeTeamId, awayTeamId, kickoffAt, decisionAt, decision, batch }) => homeTeamId !== awayTeamId &&
  (!batch || isOfficialBestPickDecision(decision)) &&
  decisionAt < kickoffAt && (!isOfficialBestPickDecision(decision) || decision.selectedAt === decisionAt) && (decision.status !== "priced" ||
    decision.quote.checkedAt <= decisionAt && Boolean(decision.quote.snapshotId && decision.quote.receiptId)));

export type FrozenLocalFeaturedPick = Readonly<z.infer<typeof frozenLocalFeaturedPickSchema>>;
const sameOccurrenceVoidStatuses = ["canceled", "abandoned", "awarded"] as const;

export function frozenFeaturedDecisionMatchesClose(pick: FrozenLocalFeaturedPick, effectiveCloseAt: number) {
  return Number.isSafeInteger(effectiveCloseAt) && (pick.batch ? pick.decisionAt < effectiveCloseAt : pick.decisionAt + 1 === effectiveCloseAt);
}

export function eligibleFrozenFeaturedStatus(status: SettlementStatus, cycleState: string | undefined): boolean {
  return cycleState === "closed" && (status === "scheduled" || status === "live" || isPlayedFinalStatus(status)) ||
    cycleState === "void" && sameOccurrenceVoidStatuses.some((voidStatus) => voidStatus === status);
}

/** Read the active, locked occurrence in bulk, including an attributable void of that same occurrence. */
export async function readFrozenLocalFeaturedPicks(tx: Prisma.TransactionClient, fixtureIds: readonly string[]):
  Promise<ReadonlyMap<string, FeaturedPickDecision>> {
  const picks = new Map<string, FeaturedPickDecision>();
  for (let offset = 0; offset < fixtureIds.length; offset += 500) {
    const batch = fixtureIds.slice(offset, offset + 500);
    const rows = await tx.$queryRaw<{
      fixtureId: string; cycleId: string; revisionId: string; kickoffAt: Date; homeTeamId: string; awayTeamId: string;
      featuredDecisionJson: unknown; validDecision: unknown; validOperation: unknown; effectiveCloseAt: string; actualStartedAt: Date | null;
    }[]>(Prisma.sql`
      SELECT f.id AS fixtureId, c.id AS cycleId, o.revisionId, f.kickoff AS kickoffAt, f.homeTeamId, f.awayTeamId,
        o.featuredDecisionJson, life.actualStartedAt,
        o.featuredDecisionIntegrity = SHA2(CAST(o.featuredDecisionJson AS CHAR CHARACTER SET utf8mb4), 256) AS validDecision,
        o.integrity = SHA2(CAST(o.operationJson AS CHAR), 256) AS validOperation,
        JSON_UNQUOTE(JSON_EXTRACT(o.operationJson, '$.effectiveCloseAt')) AS effectiveCloseAt
      FROM FootballFixture f
      JOIN PredictionCycle c ON c.id = f.activeCycleId AND c.fixtureId = f.id
      JOIN PredictionCycleOperation o ON o.cycleId = c.id AND o.fixtureId = f.id
        AND o.kind = 'close' AND o.revisionId = c.lockedSetId
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId = f.id
      WHERE f.id IN (${Prisma.join(batch)}) AND o.featuredDecisionJson IS NOT NULL AND f.kickoff IS NOT NULL
        AND (c.state = 'closed' OR (c.state = 'void' AND f.status IN (${Prisma.join(sameOccurrenceVoidStatuses)})
          AND c.voidReason = CONCAT('fixture-', f.status)))
    `);
    for (const row of rows) {
      assertHistorySeal(row.validDecision);
      assertHistorySeal(row.validOperation);
      const pick = frozenLocalFeaturedPickSchema.parse(historyJson(row.featuredDecisionJson));
      if (pick.fixtureId !== row.fixtureId || pick.cycleId !== row.cycleId || pick.revisionId !== row.revisionId ||
        !frozenFeaturedDecisionMatchesClose(pick, Number(row.effectiveCloseAt))) return historyFail("invalid-state");
      if (pick.kickoffAt !== row.kickoffAt.getTime() || pick.homeTeamId !== row.homeTeamId || pick.awayTeamId !== row.awayTeamId) continue;
      // Corrected earlier play invalidates the display decision even when
      // the original forecast was published early enough to stay locked.
      const decision: FeaturedPickDecision = row.actualStartedAt && row.actualStartedAt.getTime() <= pick.decisionAt
        ? isOfficialBestPickDecision(pick.decision) ? { version: pick.decision.version, selectedAt: pick.decision.selectedAt,
          policy: pick.decision.policy, status: "abstained", code: "NO_ELIGIBLE_BEST_PICK", reason: "invalid-decision-time" }
          : { version: localFeaturedDecisionVersion, status: "abstained", reason: "invalid-decision-time" }
        : pick.decision;
      picks.set(row.fixtureId, freezeEvidence(decision));
    }
  }
  return picks;
}
