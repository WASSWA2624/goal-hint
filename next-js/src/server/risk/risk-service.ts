import "server-only";
import { slipLineOrder } from "../../domain/goal-market-lines.ts";
import type { MatchContext } from "../../domain/match-context.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { contextMode } from "./rollout.ts";
import { defaultRiskPolicy, riskPicks, riskPolicySchema, type RiskPolicy } from "../../domain/risk-policy.ts";
import { assessPick, assessSlip, type Assessment } from "../../domain/selection-risk.ts";
import type { BuiltSlip, SlipSelection } from "../../domain/slip-builder.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";

type Tx = Prisma.TransactionClient;
export async function readRiskPolicy(tx: Tx) {
  const row = await tx.riskPolicyRevision.findFirst({ orderBy: { revision: "desc" }, select: { revision: true, policy: true } });
  return row ? { revision: row.revision, policy: riskPolicySchema.parse(row.policy) } : { revision: 0, policy: defaultRiskPolicy };
}
export async function auditRisk(tx: Tx, kind: string, referenceId: string, policyRevision: number, at: number, details: unknown) {
  await tx.selectionRiskAudit.createMany({ data: [{ kind, referenceId, policyRevision, assessedAt: new Date(at),
    details: JSON.parse(JSON.stringify({ version: "regulation-risk-v1", details })) }] });
}

export async function riskContexts(tx: Tx, ids: readonly string[]) {
  const contexts = new Map<string, MatchContext>();
  if (contextMode() === "off") return contexts;
  for (const [id, revision] of await storedRevisions(tx, ids)) {
    const result = revision.candidate.markets["match-result"];
    if (result.available && result.provenance.kind === "local-engine" && result.provenance.matchContext)
      contexts.set(id, result.provenance.matchContext);
  }
  return contexts;
}

export async function scheduledRisk(tx: Tx, policy: RiskPolicy, at: number, picks: readonly SlipSelection[]) {
  const ids = [...new Set(picks.flatMap(p => p.forecast ? [p.forecast.revisionId] : []))];
  return slipRiskContext(policy, at, undefined, await riskContexts(tx, ids));
}

const catalogue = new Map(riskPicks.map(item => [item.marketKey + "/" + item.pickKey, item]));
export const riskKey = (market: string, pick: string) => market + "/" + pick;
type Row = { marketKey: string; pickKey: string; probability: number | null; confidence: number | null; source: string | null };
export function assessForecast(rows: readonly Row[], competitionId: string, kickoffAt: number, publishedAt: number,
  policy: RiskPolicy, at: number, context?: MatchContext) {
  const mode = contextMode();
  const source = new Map(rows.map(row => [riskKey(row.marketKey, row.pickKey), row]));
  const result = new Map<string, Assessment>();
  for (const [key, item] of catalogue) {
    const row = source.get(key);
    result.set(key, assessPick({ family: item.marketFamily, selection: item.outcome, kickoffAt, publishedAt,
      competition: { id: competitionId }, probability: row?.source === "local-engine" ? row.probability ?? NaN : NaN,
      confidence: row?.confidence ?? 0, ...(mode !== "off" && { context: context ?? null, enforceContext: mode === "enforce" }) }, policy, at));
  }
  return result;
}

export function slipRiskContext(policy: RiskPolicy, at: number, support?: ReadonlyMap<string, Row>,
  contexts?: ReadonlyMap<string, MatchContext>) {
  const mode = contextMode();
  const cache = new WeakMap<SlipSelection, Assessment>();
  const reasons = new Map<string, number>();
  function record(reason: string | null) {
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  function assess(pick: SlipSelection) {
    const saved = cache.get(pick);
    if (saved) return saved;
    const row = support?.get(pick.forecast?.revisionId + "/" + pick.selection);
    const confidence = support ? row?.source === "local-engine" && row.probability !== null &&
      Math.abs(row.probability - pick.probability) < 1e-10 ? row.confidence ?? 0 : 0 : pick.confidence ?? 0;
    const context = contexts?.get(pick.forecast?.revisionId ?? "") ?? null;
    const risk = assessPick({ ...pick, confidence, ...(mode !== "off" && { context, enforceContext: mode === "enforce" }) }, policy, at);
    if (mode === "shadow" && risk.eligible && risk.contextReason) record("shadow-" + risk.contextReason);
    cache.set(pick, risk);
    record(risk.reason);
    return risk;
  }
  const estimates = new WeakMap<BuiltSlip, ReturnType<typeof assessSlip>>();
  function evaluate(slip: BuiltSlip) {
    const cached = estimates.get(slip);
    if (cached) return cached;
    const result = assessSlip(slip.selections, policy, assess);
    record(result.reason);
    estimates.set(slip, result);
    return result;
  }
  function compare(a: BuiltSlip, b: BuiltSlip) {
    const left = evaluate(a), right = evaluate(b);
    return right.probability - left.probability || right.confidence - left.confidence || a.selections.length - b.selections.length || right.preferred - left.preferred ||
      slipLineOrder(a.selections) - slipLineOrder(b.selections);
  }
  return { policy, assess, evaluate, compare, report: (slips: readonly BuiltSlip[]) => ({
    rejected: Object.fromEntries(reasons), selected: slips.map(slip => ({ id: evidenceFingerprint(slip.id), ...evaluate(slip),
      picks: slip.selections.map(p => ({ revisionId: p.forecast?.revisionId, pick: p.selection, ...assess(p) })) })),
  }) };
}
export type SlipRisk = ReturnType<typeof slipRiskContext>;

export async function builderRisk(tx: Tx, ids: string[], at: number) {
  const { policy, revision } = await readRiskPolicy(tx);
  const support = new Map<string, Row>();
  for (let start = 0; start < ids.length; start += 100) {
    const rows = await tx.fixturePickPrediction.findMany({ where: { revisionId: { in: ids.slice(start,start+100) },
      status: "estimated", source: "local-engine", probability: { gte: policy.minimumProbability / 100 },
      marketKey: { in: [...new Set(riskPicks.map(p => p.marketKey))] } },
      select: { revisionId: true, marketKey: true, pickKey: true, probability: true, confidence: true, source: true } });
    for (const row of rows) {
      const item = catalogue.get(riskKey(row.marketKey, row.pickKey));
      if (item) support.set(row.revisionId + "/" + item.outcome, row);
    }
  }
  return { revision, risk: slipRiskContext(policy, at, support, await riskContexts(tx, ids)) };
}
