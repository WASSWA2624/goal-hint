import "server-only";

import { type ReportingDate } from "../../domain/calendar.ts";
import { officialBestPickDecisionSchema, type OfficialBestPickDecision } from "../../domain/official-best-pick.ts";
import { preMatchBatchWorkDeadline } from "../../domain/pre-match-batch.ts";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { durableJobId } from "../jobs/job-input.ts";
import { historyFail } from "../predictions/history-contract.ts";
import { assertHistorySeal, historyJson, historyTime } from "../predictions/history-read.ts";
import type { SelectionManifest } from "../selection/selection-contract.ts";
import { storedSelectionManifest } from "../selection/selection-read.ts";

type Tx = Prisma.TransactionClient;
export type OfficialDecisionAuditRow = Readonly<{
  id: string; revisionId: string; fixtureId: string; cycleId: string; decidedAt: Date; decisionVersion: string;
  status: string; marketKey: string | null; pickKey: string | null; triggerKey: string; decisionJson: unknown; valid: unknown;
}>;

export function parseOfficialDecisionAudit(row: OfficialDecisionAuditRow) {
  assertHistorySeal(row.valid);
  const decision = officialBestPickDecisionSchema.parse(historyJson(row.decisionJson));
  const decidedAt = historyTime(row.decidedAt);
  if (row.id !== evidenceFingerprint({ revisionId: row.revisionId, triggerKey: row.triggerKey, decisionVersion: row.decisionVersion }) ||
    decision.version !== row.decisionVersion || decision.selectedAt !== decidedAt || decision.status !== row.status ||
    (decision.status === "priced" ? decision.marketKey !== row.marketKey || decision.selection !== row.pickKey : row.marketKey !== null || row.pickKey !== null))
    return historyFail("invalid-state");
  return freezeEvidence({ id: row.id, revisionId: row.revisionId, cycleId: row.cycleId, fixtureId: row.fixtureId,
    triggerKey: row.triggerKey, decidedAt, decision });
}

export type AcceptedBatchOfficialPick = Readonly<{
  runId: string; reportingDate: ReportingDate; fixtureId: string; cycleId: string; revisionId: string;
  kickoffAt: number; publishedAt: number; publicationReceiptId: string; decision: OfficialBestPickDecision | null;
}>;

type AcceptedRow = Readonly<{
  runId: string; fixtureId: string; cycleId: string; revisionId: string; kickoffAt: Date | null; scheduledKickoffAt: Date;
  publishedAt: Date; jobId: string; rank: number | bigint | null; receiptId: string | null; validReceipt: unknown;
}>;

// Feed, summary and cutoff reads can revisit the same run in one consistent transaction.
const readManifests = new WeakMap<Tx, Map<string, Promise<SelectionManifest>>>();
function readBatchManifest(tx: Tx, runId: string) {
  let manifests = readManifests.get(tx);
  if (!manifests) readManifests.set(tx, manifests = new Map());
  let pending = manifests.get(runId);
  if (!pending) {
    pending = (async () => {
      const run = await tx.dailyRun.findUnique({ where: { id: runId } });
      const manifest = run ? await storedSelectionManifest(tx, run) : null;
      return manifest?.preMatchBatch ? manifest : historyFail("invalid-state");
    })();
    manifests.set(runId, pending);
  }
  return pending;
}

/** Use the official audit written in the same transaction as the accepted forecast. */
export async function readAcceptedBatchOfficialPicks(tx: Tx, revisionIds: readonly string[], asOf: number):
  Promise<ReadonlyMap<string, AcceptedBatchOfficialPick>> {
  const picks = new Map<string, AcceptedBatchOfficialPick>();
  const ids = [...new Set(revisionIds)];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const rows = await tx.$queryRaw<AcceptedRow[]>(Prisma.sql`SELECT p.runId, p.fixtureId, p.cycleId, p.id AS revisionId,
      rf.kickoffAt, scheduled.kickoffAt AS scheduledKickoffAt, p.publishedAt, p.jobId, rf.rank, receipt.id AS receiptId,
      receipt.integrity = SHA2(CAST(receipt.resultJson AS CHAR), 256) AS validReceipt
      FROM PredictionSet p
      JOIN DailyRun r ON r.id = p.runId AND r.sequence = p.runSequence
      LEFT JOIN RunFixture rf ON rf.runId = p.runId AND rf.fixtureId = p.fixtureId AND rf.cycleId = p.cycleId AND rf.jobId = p.jobId
      JOIN PredictionSchedule scheduled ON scheduled.cycleId = p.cycleId AND scheduled.version = p.scheduleVersion
      LEFT JOIN PredictionRefreshResult receipt ON receipt.runId = p.runId AND receipt.runSequence = p.runSequence
        AND receipt.fixtureId = p.fixtureId AND receipt.cycleId = p.cycleId AND receipt.jobId = p.jobId
        AND receipt.revisionId = p.id AND receipt.at = p.publishedAt AND receipt.outcome = 'published' AND receipt.reason = 'accepted'
      WHERE p.id IN (${Prisma.join(ids.slice(offset, offset + 400))}) AND p.publishedAt <= ${new Date(asOf)}
        AND (JSON_CONTAINS_PATH(r.selectionJson, 'one', '$.preMatchBatch')
          OR JSON_CONTAINS_PATH(rf.envelopeJson, 'one', '$.payload.preMatchBatch'))`);
    if (!rows.length) continue;
    const receiptIds = rows.map(({ receiptId }) => receiptId ?? historyFail("invalid-state"));
    const audits = await tx.$queryRaw<OfficialDecisionAuditRow[]>(Prisma.sql`SELECT *,
      integrity = SHA2(CAST(decisionJson AS CHAR CHARACTER SET utf8mb4), 256) AS valid
      FROM OfficialBestPickRevision WHERE revisionId IN (${Prisma.join(rows.map(({ revisionId }) => revisionId))})
        AND triggerKey IN (${Prisma.join(receiptIds)})`);
    const auditByReceipt = new Map(audits.map(row => [row.triggerKey, parseOfficialDecisionAudit(row)]));
    if (auditByReceipt.size !== audits.length) return historyFail("invalid-state");
    const manifests = new Map(await Promise.all([...new Set(rows.map(({ runId }) => runId))]
      .map(async runId => [runId, await readBatchManifest(tx, runId)] as const)));
    for (const row of rows) {
      assertHistorySeal(row.validReceipt);
      const { runId, fixtureId, cycleId, revisionId, jobId, receiptId } = row;
      const manifest = manifests.get(runId)!;
      const rank = row.rank === null ? -1 : Number(row.rank);
      const batch = manifest.preMatchBatch!, entry = manifest.entries[rank];
      const kickoffAt = historyTime(row.kickoffAt), publishedAt = historyTime(row.publishedAt);
      const deadline = preMatchBatchWorkDeadline(batch.window, kickoffAt);
      if (!receiptId || picks.has(revisionId) || !entry || entry.fixtureId !== fixtureId || entry.cycleId !== cycleId ||
        entry.rank !== rank || entry.kickoffAt !== kickoffAt || historyTime(row.scheduledKickoffAt) !== kickoffAt ||
        entry.envelope.refresh?.runId !== runId || entry.envelope.refresh.fixtureId !== fixtureId || entry.envelope.refresh.cycleId !== cycleId ||
        deadline === null || deadline !== entry.envelope.expiresAt || publishedAt < entry.envelope.notBefore ||
        publishedAt < manifest.committedAt || publishedAt >= deadline || durableJobId(entry.envelope) !== jobId) return historyFail("invalid-state");
      const audit = auditByReceipt.get(receiptId);
      if (audit && (audit.revisionId !== revisionId || audit.fixtureId !== fixtureId || audit.cycleId !== cycleId ||
        audit.decidedAt !== publishedAt)) return historyFail("invalid-state");
      picks.set(revisionId, freezeEvidence({ runId, reportingDate: batch.window.date, fixtureId, cycleId, revisionId,
        kickoffAt, publishedAt, publicationReceiptId: receiptId, decision: audit?.decision ?? null }));
    }
  }
  return picks;
}
