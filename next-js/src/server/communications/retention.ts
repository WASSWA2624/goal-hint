import "server-only";

import { communicationLimits } from "../../domain/communications.ts";
import type { DatabaseRuntime } from "../database/client.ts";

const batchSize = 1000;
const orphanAgeMs = 30 * 86_400_000;
async function drain(remove: () => Promise<number>) {
  for (let batch = 0; batch < 100; batch++) if (await remove() < batchSize) break;
}

/** Guest receipts have already been rolled into aggregate totals. Their opaque tokens have no visit or account identity. */
export async function pruneCommunicationReceipts(database: DatabaseRuntime, at: Date) {
  const receiptCutoff = new Date(+at - communicationLimits.eventReceiptMs);
  await drain(() => database.query(tx => tx.$executeRaw`DELETE FROM CommunicationDelivery
    WHERE leaseUntil < ${at} AND impressionAt IS NULL LIMIT ${batchSize}`));
  await drain(() => database.query(tx => tx.$executeRaw`DELETE FROM CommunicationDelivery
    WHERE accountId IS NULL AND leaseUntil < ${receiptCutoff} LIMIT ${batchSize}`));
  const imageCutoff = new Date(+at - orphanAgeMs);
  await drain(() => database.query(tx => tx.$executeRaw`DELETE FROM CommunicationImage
    WHERE createdAt < ${imageCutoff} AND NOT EXISTS (SELECT 1 FROM Communication WHERE imageId = CommunicationImage.id)
    LIMIT ${batchSize}`));
}
