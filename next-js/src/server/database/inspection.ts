import "server-only";

import type { Prisma } from "../generated/prisma/client.ts";

export type InspectionEngine = "mysql" | "mariadb";
const STATEMENT_LIMIT_MS = 5000;

export function inspectionEngine(version: unknown): InspectionEngine {
  if (typeof version !== "string" || !/^\d+\.\d+\./u.test(version)) throw new Error("Missing database version.");
  return /mariadb/iu.test(version) ? "mariadb" : "mysql";
}

/** Each transaction may run on a different pooled connection, so each one sets and restores its own statement limit.
 * MariaDB's max_statement_time is a DOUBLE in seconds; it is restored exactly, not through the integer helper. */
export async function withInspectionLimit<T>(tx: Prisma.TransactionClient, engine: InspectionEngine, run: () => Promise<T>): Promise<T> {
  if (engine === "mysql") {
    const value = (await tx.$queryRaw<{ value: unknown }[]>`SELECT @@SESSION.max_execution_time AS value`)[0]?.value;
    const original = typeof value === "bigint" ? Number(value) : value;
    if (typeof original !== "number" || !Number.isSafeInteger(original) || original < 0) throw new Error("Invalid session timeout.");
    await tx.$executeRaw`SET SESSION max_execution_time = ${STATEMENT_LIMIT_MS}`;
    try { return await run(); } finally { await tx.$executeRaw`SET SESSION max_execution_time = ${original}`; }
  }
  const original = (await tx.$queryRaw<{ value: unknown }[]>`SELECT @@SESSION.max_statement_time AS value`)[0]?.value;
  if (typeof original !== "number" || !Number.isFinite(original) || original < 0) throw new Error("Invalid session timeout.");
  await tx.$executeRaw`SET SESSION max_statement_time = ${STATEMENT_LIMIT_MS / 1000}`;
  try { return await run(); } finally { await tx.$executeRaw`SET SESSION max_statement_time = ${original}`; }
}
