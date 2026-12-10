import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { checkoutOpenStatuses } from "../src/domain/checkout.ts";
import { getRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { createReadOnlyDatabase } from "../src/server/database/client.ts";

const caseId = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{5,63}$/u);
const dispositionsSchema = z.array(z.discriminatedUnion("outcome", [
  z.object({ receiptId: z.uuid(), caseId, outcome: z.literal("refunded"), amountUgx: z.int().positive() }).strict(),
  z.object({ receiptId: z.uuid(), caseId, outcome: z.literal("no-provider-funds") }).strict(),
])).max(1_000);
const manual = { OR: [{ method: { in: ["mtn", "airtel"] } }, { method: null }] };
const open = { AND: [manual, { OR: [{ status: { in: [...checkoutOpenStatuses] } }, { reservationActive: true }] }] };
const unresolved = {
  provider: { in: ["mtn", "airtel"] },
  OR: [
    { disputed: true },
    { allocatedSubmissionId: null, verifiedAt: { not: null } },
    { allocatedSubmissionId: null, claims: { some: { withdrawn: false, submission: { status: { notIn: ["approved", "reversed", "rejected", "superseded"] } } } } },
  ],
};
const receiptSelect = { id: true, provider: true, amountUgx: true, verifiedAt: true, disputed: true, allocatedSubmissionId: true };
const reportLimit = 100;

async function readDispositions(file) {
  if (!file) return [];
  const data = await readFile(resolve(file), "utf8");
  const dispositions = dispositionsSchema.safeParse(JSON.parse(data));
  if (!dispositions.success) throw new Error("Invalid private disposition file.");
  const ids = new Set(dispositions.data.map(item => item.receiptId));
  if (ids.size !== dispositions.data.length) throw new Error("Each receipt may have only one disposition.");
  return dispositions.data;
}

async function inventory(tx, recorded) {
  const receipts = recorded.length ? await tx.paymentReceipt.findMany({
    where: { AND: [unresolved, { id: { in: recorded.map(row => row.receiptId) } }] }, select: receiptSelect,
  }) : [];
  const byId = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const accepted = recorded.filter(item => {
    const receipt = byId.get(item.receiptId);
    if (!receipt || receipt.allocatedSubmissionId) return false;
    if (item.outcome === "refunded") return receipt.amountUgx === null || item.amountUgx === receipt.amountUgx;
    return !receipt.verifiedAt;
  });
  const acceptedIds = new Set(accepted.map(item => item.receiptId));
  const pendingReceipts = { AND: [unresolved, ...(acceptedIds.size ? [{ id: { notIn: [...acceptedIds] } }] : [])] };
  const [openCount, receiptCount, requests, outstanding] = await Promise.all([
    tx.paymentSubmission.count({ where: open }),
    tx.paymentReceipt.count({ where: pendingReceipts }),
    tx.paymentSubmission.findMany({ where: open, select: { id: true, reference: true, status: true, method: true,
      reservationActive: true }, take: reportLimit, orderBy: [{ submittedAt: "asc" }, { id: "asc" }] }),
    tx.paymentReceipt.findMany({ where: pendingReceipts, select: receiptSelect, take: reportLimit, orderBy: { id: "asc" } }),
  ]);
  return {
    ready: openCount === 0 && receiptCount === 0 && accepted.length === recorded.length,
    openRequests: { count: openCount, records: requests },
    unresolvedReceipts: { count: receiptCount, records: outstanding },
    recordedDispositions: accepted,
    invalidDispositionReceipts: recorded.filter(item => !acceptedIds.has(item.receiptId)).map(item => item.receiptId),
  };
}

let database;
try {
  const { values } = parseArgs({ options: { dispositions: { type: "string" }, "expected-database": { type: "string" } } });
  const recorded = await readDispositions(values.dispositions);
  const expectedDatabase = values["expected-database"];
  database = createReadOnlyDatabase(getRuntimePolicy());
  const result = await database.transaction(async tx => {
    const [target] = await tx.$queryRaw`SELECT DATABASE() AS schemaName`;
    const schemaName = target?.schemaName;
    if (!schemaName || expectedDatabase !== undefined && schemaName !== expectedDatabase)
      return { ready: false, database: schemaName ?? null, error: "Database target did not match." };
    return { database: schemaName, ...await inventory(tx, recorded) };
  }, { isolationLevel: "RepeatableRead" });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ready) process.exitCode = 1;
} catch {
  process.stderr.write("Payment cutover inventory unavailable. Check the approved database configuration and disposition file. Private diagnostics are withheld.\n");
  process.exitCode = 1;
} finally {
  await database?.disconnect();
}
