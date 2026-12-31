import "server-only";
import { defaultWorkerSettings, workerSettingsSchema, inWorkerBand, remainingCapacity, workerBandFor, sharedFixtures,
  type WorkerSettings } from "../../domain/worker-settings.ts";
import { bestSlipExactTotal } from "../../domain/best-slips.ts";
import type { BuiltSlip } from "../../domain/slip-builder.ts";
import type { BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import { workerSettingsEnabled } from "../risk/rollout.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { automaticStorageBands } from "./automatic-band-capacity.ts";

type Tx = Prisma.TransactionClient;
export type SettingsRevision = { revision: number; settings: WorkerSettings };
export async function readWorkerSettings(tx: Tx): Promise<SettingsRevision> {
  const [row] = await tx.$queryRaw<{ revision: number; settings: unknown }[]>`
    SELECT revision, settings FROM WorkerSettingsRevision ORDER BY revision DESC LIMIT 1`;
  return row ? { revision: Number(row.revision),
    settings: workerSettingsSchema.parse(typeof row.settings === "string" ? JSON.parse(row.settings) : row.settings) } :
    { revision: 0, settings: defaultWorkerSettings };
}
export async function activeWorkerSettings(tx: Tx) {
  return workerSettingsEnabled() ? readWorkerSettings(tx) : undefined;
}

export async function lockWorkerSettings(tx: Tx) {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM WorkerSettingsLock WHERE id=1 FOR UPDATE`;
  if (rows.length !== 1) throw new Error("Missing settings lock.");
}

export async function lockAllocation(tx: Tx) {
  if (workerSettingsEnabled()) await lockWorkerSettings(tx);
  await lockBudgetRow(tx, "claims");
}

// On MariaDB a duplicate-key upsert requires UPDATE on the inserted key.
// Take the exclusive lock directly on warm paths, before any shared insert lock.
export async function lockBudgetRow(tx: Tx, key: "claims" | "leases") {
  const lock = () => tx.$queryRaw<{ month: string }[]>`SELECT month FROM AutomaticBudget WHERE month=${key} FOR UPDATE`;
  if ((await lock()).length) return;
  await tx.$executeRaw`INSERT IGNORE INTO AutomaticBudget (month) VALUES (${key})`;
  if (!(await lock()).length) throw new Error("Missing coordination row.");
}

export async function dayClaims(tx: Tx, date: Date) {
  const rows = await tx.automaticPickClaim.findMany({ where: { footballDay: date }, select: { bookingId: true, fixtureId: true } });
  const groups = new Map<string, string[]>();
  for (const { bookingId, fixtureId } of rows) {
    const ids = groups.get(bookingId) ?? [];
    ids.push(fixtureId);
    groups.set(bookingId, ids);
  }
  return groups;
}

// The booking row survives the transition to published. Count it once and
// add older archive rows that predate bookings. Never count private drafts.
export async function capacityLedger(tx: Tx, date: Date) {
  const entries = await tx.automaticBooking.findMany({ where: { footballDay: date,
    state: { in: ["reserved","pending","verified","published"] } },
    select: { id: true, country: true, oddsBand: true, runId: true, state: true } });
  const legacy = await tx.$queryRaw<{ id: string; oddsBand: string }[]>`SELECT s.id,p.oddsBand
    FROM PublishedSlip s JOIN DailySlipPublication p ON p.id=s.publicationId
    LEFT JOIN AutomaticBooking a ON a.slipId=s.id WHERE p.eatDate=${date} AND a.id IS NULL`;
  return [...entries, ...legacy.map(row => ({ ...row, country: "*", runId: "", state: "published" }))];
}
export type Ledger = Awaited<ReturnType<typeof capacityLedger>>;
export function capacityFor(settings: WorkerSettings, ledger: Ledger, band: BestSlipOddsBand, country: string, runId: string) {
  const bands: string[] = automaticStorageBands(band);
  return remainingCapacity(settings, workerBandFor(settings, band)!, country, {
    daily: ledger.length, band: ledger.filter(entry => bands.includes(entry.oddsBand)).length,
    country: ledger.filter(entry => entry.country === country).length,
    run: ledger.filter(entry => entry.runId === runId).length,
  });
}

export async function allocationAllowed(tx: Tx, date: Date, band: BestSlipOddsBand, country: string, runId: string,
  id: string, slip: BuiltSlip, revision?: number) {
  const active = await activeWorkerSettings(tx);
  if (!active) return revision === undefined;
  const { settings } = active;
  const rule = workerBandFor(settings, band);
  const { product, denominator } = bestSlipExactTotal(slip.selections);
  if (!rule || !inWorkerBand(rule, product, denominator)) return false;
  const ledger = (await capacityLedger(tx, date)).filter(entry => entry.id !== id);
  if (!capacityFor(settings, ledger, band, country, runId).remaining) return false;
  const ids = slip.selections.map(pick => pick.fixtureId);
  if (settings.overlap !== null) for (const [other, prior] of await dayClaims(tx, date)) {
    if (other !== id && sharedFixtures(ids, prior) > settings.overlap) return false;
  }
  return true;
}
