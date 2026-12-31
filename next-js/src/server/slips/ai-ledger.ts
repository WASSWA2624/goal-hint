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

// Persist the breaker in the request ledger so retries, concurrent countries and
// restarted publishers see the same failures. One accepted response clears a streak.
const cooldownMs = 5 * 60_000;
export function suspendedUntil(attempts: readonly { state: string; finishedAt: Date }[]) {
  const last = attempts[0];
  if (!last) return 0;
  if (["authentication","unsupported"].includes(last.state) || attempts.length >= 3 &&
      attempts.slice(0,3).every(a => ["timeout","unavailable","rate-limit","invalid","transient","rejected"].includes(a.state)))
    return +last.finishedAt + cooldownMs;
  return 0;
}

export async function breakerUntil(tx: Tx, model: string, at = Date.now()) {
  const attempts = await tx.$queryRaw<{ state: string; finishedAt: Date }[]>`
    SELECT state,finishedAt FROM SlipAiRequest WHERE model=${model} AND finishedAt>=${new Date(at - cooldownMs)}
      AND state NOT IN ('cancelled','late','reconciled') ORDER BY finishedAt DESC,id DESC LIMIT 3`;
  return suspendedUntil(attempts);
}

export async function canUseAdvice(tx: Tx, revision: number, country: string) {
  const active = await aiRevision(tx);
  if (active.revision !== revision) return false;
  const settings = effectiveAi(active.settings, country);
  if (!settings.enabled || settings.mode !== "assist" || !(settings.review || settings.propose)) return false;
  const usage = await aiUsage(tx, settings.timezone), limit = settings.countries[country];
  return budgetAllows(settings, usage, 0) && (!limit || budgetAllows({
    daily: limit.daily ?? null, monthly: limit.monthly ?? null }, usage.total(country), 0));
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
    if (prior) return (prior.state === "accepted" || prior.state === "reconciled" && prior.resultJson != null) ?
      { kind: "cached", result: decode(prior.resultJson) } as const :
      { kind: prior.state === "transient" || prior.state === "rate-limit" ? "retry" : "duplicate" } as const;
    if (await breakerUntil(tx, settings.model) > Date.now()) return { kind: "circuit" } as const;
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
  state: "accepted"|"invalid"|"late"|"unavailable"|"cancelled"|"rejected"|"transient"|"rate-limit"|"timeout"|"authentication"|"unsupported",
  usage?: TokenUsage, result?: unknown) {
  const charged = usage ? nanoCost(settings.model, usage) : ["cancelled","rejected","rate-limit","authentication","unsupported"].includes(state) ? 0 : null;
  return db.query(tx => tx.$executeRaw`UPDATE SlipAiRequest SET state=${state},charged=${charged},
    tokenUsage=${usage ? JSON.stringify(usage) : null},resultJson=${result ? JSON.stringify(result) : null},
    finishedAt=UTC_TIMESTAMP(3) WHERE id=${id} AND state='pending'`);
}

export async function pendingBilling(tx: Tx) {
  const rows = await tx.$queryRaw<{ id: string; country: string; model: string; state: string; createdAt: Date; reserved: bigint }[]>`
    SELECT id,country,model,state,createdAt,reserved FROM SlipAiRequest
    WHERE charged IS NULL AND (state<>'pending' OR createdAt<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE))
    ORDER BY createdAt,id LIMIT 30`;
  return rows.map(row => ({ ...row, createdAt: +row.createdAt, reserved: Number(row.reserved) }));
}

// Use the provider statement and our client request ID, never guessed usage.
// The update and owner audit commit together. No request can be reconciled twice.
export async function reconcileBilling(tx: Tx, actor: string, item: {
  id: string; usage: TokenUsage; reference: string;
}) {
  await lockWorkerSettings(tx);
  const [row] = await tx.$queryRaw<{ model: SlipAiSettings["model"]; reserved: bigint; state: string }[]>`
    SELECT model,reserved,state FROM SlipAiRequest WHERE id=${item.id} AND charged IS NULL
      AND (state<>'pending' OR createdAt<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE)) FOR UPDATE`;
  if (!row) return false;
  const charged = nanoCost(row.model,item.usage);
  const changed = await tx.$executeRaw`UPDATE SlipAiRequest SET charged=${charged},state='reconciled',
    tokenUsage=${JSON.stringify(item.usage)},finishedAt=COALESCE(finishedAt,UTC_TIMESTAMP(3))
    WHERE id=${item.id} AND charged IS NULL`;
  if (changed !== 1) return false;
  await tx.ownerAuditEvent.create({ data: { actor, action: "slip-ai-reconciled", at: new Date(), targetType: "slip-ai",
    targetId: item.id, details: { reference: item.reference, prior: row.state, reserved: Number(row.reserved),
      usage: item.usage, charged } } });
  return true;
}
