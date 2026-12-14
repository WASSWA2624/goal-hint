import "server-only";

import { z } from "zod";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { assertHistorySeal, historyJson, historyTime } from "./history-read.ts";
import { historyHash, historyId, historyInstant } from "./history-input.ts";
import { lifecycleFail, type LifecycleReceipt } from "./lifecycle-contract.ts";
import { lifecycleObservationSchema, parseLifecycle } from "./lifecycle-input.ts";

const receiptSchema = z.strictObject({ id: historyHash, fixtureId: historyId, cycleId: historyId.nullable(),
  fixtureVersion: z.bigint().positive().max(18_446_744_073_709_551_615n), at: historyInstant,
  outcome: z.enum(["accepted", "unchanged", "stale", "conflict"]), reason: z.string().min(1).max(128),
  policyHash: historyHash, observation: lifecycleObservationSchema });
const compactReceiptSchema = z.strictObject({ storageVersion: z.literal(2), id: historyHash, fixtureId: historyId,
  cycleId: historyId.nullable(), fixtureVersion: z.bigint().positive().max(18_446_744_073_709_551_615n),
  at: historyInstant, outcome: z.enum(["accepted", "unchanged", "stale", "conflict"]), reason: z.string().min(1).max(128),
  policyHash: historyHash, status: z.string().min(1).max(32),
  observationRef: z.strictObject({ batchId: historyHash, fixtureId: historyId }) });
const batchSourceSchema = z.object({ id: historyHash, observations: z.array(lifecycleObservationSchema) });

async function compactObservation(tx: Prisma.TransactionClient, reference: z.infer<typeof compactReceiptSchema>["observationRef"],
  receiptId: string): Promise<LifecycleReceipt["observation"]> {
  const rows = await tx.$queryRaw<{ body: unknown; validIntegrity: bigint }[]>`SELECT body,
      integrity = SHA2(CAST(body AS CHAR), 256) AS validIntegrity
    FROM ResultSyncBatch WHERE id = ${reference.batchId}`;
  const row = rows[0]; if (!row) return lifecycleFail("unavailable");
  assertHistorySeal(row.validIntegrity);
  const batch = batchSourceSchema.parse(historyJson(row.body));
  if (batch.id !== reference.batchId) return lifecycleFail("unavailable");
  const observation = batch.observations.find(value => value.fixtureId === reference.fixtureId &&
    evidenceFingerprint(value) === receiptId);
  if (!observation) return lifecycleFail("unavailable");
  return parseLifecycle(lifecycleObservationSchema, observation);
}

export async function storedLifecycleReceipt(tx: Prisma.TransactionClient, id: string): Promise<LifecycleReceipt | null> {
  const rows = await tx.$queryRaw<Record<string, unknown>[]>`SELECT *, integrity = SHA2(CAST(receiptJson AS CHAR), 256) AS validIntegrity
    FROM FixtureLifecycleObservation WHERE id = ${id}`;
  const row = rows[0]; if (!row) return null;
  try {
    assertHistorySeal(row.validIntegrity);
    const stored = historyJson(row.receiptJson);
    const compact = compactReceiptSchema.safeParse(stored);
    const observation = compact.success
      ? await compactObservation(tx, compact.data.observationRef, compact.data.id)
      : null;
    const value = compact.success
      ? parseLifecycle(receiptSchema, { id: compact.data.id, fixtureId: compact.data.fixtureId, cycleId: compact.data.cycleId,
        fixtureVersion: compact.data.fixtureVersion, at: compact.data.at, outcome: compact.data.outcome,
        reason: compact.data.reason, policyHash: compact.data.policyHash, observation })
      : parseLifecycle(receiptSchema, stored);
    for (const key of ["id", "fixtureId", "cycleId", "fixtureVersion", "outcome", "reason"] as const)
      if (row[key] !== value[key]) return lifecycleFail("unavailable");
    if (value.observation.fixtureId !== value.fixtureId || compact.success && compact.data.status !== value.observation.status ||
      historyTime(row.at) !== value.at ||
      historyTime(row.retrievedAt) !== value.observation.retrievedAt || value.at < value.observation.retrievedAt)
      return lifecycleFail("unavailable");
    return freezeEvidence(value);
  } catch { return lifecycleFail("unavailable"); }
}
