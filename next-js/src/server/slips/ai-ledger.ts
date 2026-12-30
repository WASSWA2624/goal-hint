import "server-only";
import { billingPeriod, defaultSlipAi, effectiveAi, maxCharge, nanoCost, slipAiSchema,
  type SlipAiSettings, type TokenUsage } from "../../domain/slip-ai.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { lockWorkerSettings } from "./worker-settings.ts";

type Tx = Prisma.TransactionClient;
type Revision = { revision: number; settings: SlipAiSettings };
const decode = (data: unknown) => typeof data === "string" ? JSON.parse(data) : data;

export async function aiRevision(tx: Tx, before = 4294967296): Promise<Revision> {
  const [row] = await tx.$queryRaw<{ revision: number; settings: unknown }[]>`
    SELECT revision,settings FROM SlipAiRevision WHERE revision < ${before} ORDER BY revision DESC LIMIT 1`;
  return row ? { revision: Number(row.revision), settings: slipAiSchema.parse(decode(row.settings)) } :
    { revision: 0, settings: defaultSlipAi };
}

type Spend = { daily: number; monthly: number; held: number };
export function budgetAllows(settings: Pick<SlipAiSettings,"daily"|"monthly">, usage: Spend, estimate: number) {
  return [usage.daily, usage.monthly, usage.held, estimate].every(n => Number.isSafeInteger(n) && n >= 0) &&
    (settings.daily == null || usage.daily + usage.held + estimate <= settings.daily * 1e7) &&
    (settings.monthly == null || usage.monthly + usage.held + estimate <= settings.monthly * 1e7);
}

export async function aiUsage(tx: Tx, zone: string, at = Date.now()) {
  const window = billingPeriod(at, zone);
  const rows = await tx.$queryRaw<{ country: string; model: string; stage: string; state: string;
    daily: bigint; monthly: bigint; held: bigint; requests: bigint; input: bigint; output: bigint;
    cached: bigint; reasoning: bigint; writes: bigint; estimated: bigint }[]>`
    SELECT country,model,stage,state,COUNT(*) requests,
      SUM(IF(createdAt>=${new Date(window.fromDay)},COALESCE(charged,0),0)) daily,
      SUM(COALESCE(charged,0)) monthly, SUM(IF(charged IS NULL,reserved,0)) held, SUM(reserved) estimated,
      SUM(COALESCE(JSON_EXTRACT(tokenUsage,'$.input'),0)) input,
      SUM(COALESCE(JSON_EXTRACT(tokenUsage,'$.output'),0)) output,
      SUM(COALESCE(JSON_EXTRACT(tokenUsage,'$.cached'),0)) cached,
      SUM(COALESCE(JSON_EXTRACT(tokenUsage,'$.write'),0)) writes,
      SUM(COALESCE(JSON_EXTRACT(tokenUsage,'$.reasoning'),0)) reasoning
    FROM SlipAiRequest WHERE createdAt>=${new Date(window.fromMonth)} OR charged IS NULL
    GROUP BY country,model,stage,state`;
  const groups = rows.map(r => ({ country: r.country, model: r.model, stage: r.stage, state: r.state,
    daily: Number(r.daily), monthly: Number(r.monthly), held: Number(r.held), requests: Number(r.requests),
    input: Number(r.input), output: Number(r.output), cached: Number(r.cached), reasoning: Number(r.reasoning),
    writes: Number(r.writes), estimated: Number(r.estimated) }));
  const total = (country?: string) => groups.reduce((s, g) => {
    if (!country || g.country === country) {
      s.daily += g.daily; s.monthly += g.monthly; s.held += g.held;
      if (g.state === "pending") s.inFlight += g.requests;
    }
    return s;
  }, { daily: 0, monthly: 0, held: 0, inFlight: 0 });
  return { window, groups, ...total(), total };
}

export async function reserveReview(db: DatabaseRuntime, request: {
  id: string; snapshot: string; country: string; revision: number; stage: string; deadline: number;
}) {
  const { id, snapshot, country, revision, stage, deadline } = request;
  return db.transaction(async tx => {
    await lockWorkerSettings(tx);
    const active = await aiRevision(tx);
    const settings = effectiveAi(active.settings, country);
    if (active.revision !== revision || !settings.enabled || !(settings.review || settings.propose) ||
      settings.processing !== "grouped" || Date.now() >= deadline) return { kind: "disabled" } as const;
    const [prior] = await tx.$queryRaw<{ state: string; resultJson: unknown }[]>`
      SELECT state,resultJson FROM SlipAiRequest WHERE id=${id}`;
    if (prior) return prior.state === "accepted" ? { kind: "cached", result: decode(prior.resultJson) } as const :
      { kind: "duplicate" } as const;
    // A crashed dispatcher cannot release money without billing evidence.
    // Retire only its concurrency slot once the maximum request time has passed.
    await tx.$executeRaw`UPDATE SlipAiRequest SET state='unavailable',finishedAt=UTC_TIMESTAMP(3)
      WHERE state='pending' AND createdAt < DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE)`;
    const usage = await aiUsage(tx, settings.timezone);
    const maximum = maxCharge(settings), limit = settings.countries[country];
    if (usage.inFlight >= settings.concurrency) return { kind: "busy" } as const;
    if (!budgetAllows(settings, usage, maximum) || limit && !budgetAllows({
      daily: limit.daily ?? null, monthly: limit.monthly ?? null }, usage.total(country), maximum)) return { kind: "budget" } as const;
    await tx.$executeRaw`INSERT INTO SlipAiRequest (id,snapshot,revision,country,model,stage,state,reserved)
      VALUES (${id},${snapshot},${revision},${country},${settings.model},${stage},'pending',${maximum})`;
    return { kind: "reserved", settings } as const;
  }, { isolationLevel: "ReadCommitted" });
}

// Unknown billing retains the full reservation across calendar boundaries.
export async function settleReview(db: DatabaseRuntime, id: string, settings: SlipAiSettings,
  state: "accepted"|"invalid"|"late"|"unavailable"|"cancelled"|"rejected"|"transient",
  usage?: TokenUsage, result?: unknown) {
  const charged = usage ? nanoCost(settings.model, usage) : state === "cancelled" || state === "rejected" ? 0 : null;
  await db.query(tx => tx.$executeRaw`UPDATE SlipAiRequest SET state=${state},charged=${charged},
    tokenUsage=${usage ? JSON.stringify(usage) : null},resultJson=${result ? JSON.stringify(result) : null},
    finishedAt=UTC_TIMESTAMP(3) WHERE id=${id} AND state='pending'`);
}
