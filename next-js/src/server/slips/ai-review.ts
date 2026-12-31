import "server-only";
import { z } from "zod";
import { riskPicks } from "../../domain/risk-policy.ts";
import { effectiveAi, reviewReasons, reviewInstructions, usageSchema, type SlipAiSettings, type TokenUsage } from "../../domain/slip-ai.ts";
import { bestSlipExactTotal, automaticSelectionPrice } from "../../domain/best-slips.ts";
import { bestSlipFixtureWindow, bestSlipPublicationOpen } from "../../domain/best-slip-publication-hour.ts";
import { inWorkerBand, type WorkerBand } from "../../domain/worker-settings.ts";
import { slipCombinationIdentity, slipSelectionIdentity, type SlipSelection } from "../../domain/slip-builder.ts";
import { conflictsWithSelection } from "../../domain/slip-risk-search.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { openAiTransportRules, readJson } from "../predictor/openai-transport.ts";
import { readRiskPolicy, type SlipRisk } from "../risk/risk-service.ts";
import { aiRevision, reserveReview, settleReview } from "./ai-ledger.ts";
import { confirmAvailability } from "./availability-store.ts";
import { activeWorkerSettings } from "./worker-settings.ts";
import type { AutomaticContext, TargetPool } from "./automatic-cohort.ts";

export const instructions = reviewInstructions;
const positive = z.int().positive();
const proposalSchema = z.strictObject({ reasons: z.array(z.enum(reviewReasons)).max(4096).optional(), rank: z.array(positive).max(4096),
  slips: z.array(z.array(positive).min(1).max(50)).max(100) });
const ids = { type: "array", items: { type: "integer" } };
const outputSchema = { type: "object", additionalProperties: false, required: ["rank","slips","reasons"],
  properties: { rank: ids, reasons: { type: "array", items: { type: "string", enum: reviewReasons } }, slips: { type: "array", items: ids } } };
const count = z.int().nonnegative();
const responseSchema = z.object({ model: z.string(), service_tier: z.literal("default"), status: z.string(),
  usage: z.object({ input_tokens: count, output_tokens: count, total_tokens: count,
    input_tokens_details: z.object({ cached_tokens: count, cache_write_tokens: count.optional() }),
    output_tokens_details: z.object({ reasoning_tokens: count }) }),
  output: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })) });
// Compact only the review copy. Local thresholds, prices and ranking use the original evidence.
export const reviewColumns = ["id","fid","market","p","q","risk","odds","validated","effective","homeRate","awayRate","h2hRate"];
export const reviewNumber = (value?: number | null) => value == null ? null : Number(value.toFixed(6));
const codes = new Map<string, number>(riskPicks.map((p,i) => [p.outcome,i]));
type Scope = { country: string; book: string; start: number; rule: WorkerBand; legLimit: number;
  risk: SlipRisk; picks: SlipSelection[]; settings: SlipAiSettings };
export function reviewBody({ country, book, start, rule, legLimit, risk, picks, settings }: Scope) {
  const fixtures = new Map<string, number>();
  const f: number[][] = [];
  const markets = new Map<number,string>();
  const p = picks.map((pick,i) => {
    if (!fixtures.has(pick.fixtureId)) {
      fixtures.set(pick.fixtureId, fixtures.size + 1);
      f.push([fixtures.size, (pick.kickoffAt - start) / 60000]);
    }
    const assessment = risk.assess(pick);
    const code = codes.get(pick.selection);
    if (code === undefined || !assessment.eligible || pick.bookingQuote?.version !== 3 ||
      pick.bookingQuote.price !== pick.odds) throw new Error("Unverified pick");
    markets.set(code, pick.selection);
    const context = assessment.context;
    return [i+1, fixtures.get(pick.fixtureId), code, reviewNumber(pick.probability), reviewNumber(assessment.conservative),
      reviewNumber(1-assessment.conservative), pick.odds, assessment.historicalSample, reviewNumber(assessment.sample),
      reviewNumber(context?.home.frequency), reviewNumber(context?.away.frequency), reviewNumber(context?.direct.frequency)];
  });
  const input = JSON.stringify({ v: 2, country, book, t0: start, review: settings.review, propose: settings.propose,
    maxLegs: Math.min(legLimit,risk.policy.maximumLegs), maxSlipRiskPercent: risk.policy.maximumSlipRisk,
    bandHundredths: [rule.lower,rule.includeLower,rule.upper,rule.includeUpper], markets: Object.fromEntries(markets),
    fc: ["fid","kickoffMinutes"], f,
    pc: reviewColumns, p });
  return JSON.stringify({ model: settings.model, instructions: instructions + "\n" + settings.prompt, input,
    tools: [], tool_choice: "none", store: false, stream: false, background: false, service_tier: "default",
    ...(settings.effort !== "default" && { reasoning: { effort: settings.effort } }),
    max_output_tokens: settings.maxOutput, truncation: "disabled",
    text: { format: { type: "json_schema", name: "football_review_v2", strict: true, schema: outputSchema } } });
}

export function checkedAdvice(raw: unknown, { picks, settings, risk, rule, legLimit }: Scope) {
  const data = proposalSchema.safeParse(raw).data;
  if (!data || !settings.review && data.rank.length || !settings.propose && data.slips.length) return null;
  const seen = new Set<string>();
  const valid = (group: number[]) => new Set(group).size === group.length && group.every(i => i <= picks.length);
  if (!valid(data.rank) || data.reasons && data.reasons.length !== data.rank.length) return null;
  const slips: number[][] = [];
  for (const group of data.slips) {
    if (!valid(group)) return null;
    const selections = group.map(i => picks[i-1]!);
    const id = slipCombinationIdentity(selections);
    if (seen.has(id)) return null;
    seen.add(id);
    if (group.length > legLimit || selections.some((p,i) => selections.slice(0,i).some(q => conflictsWithSelection(p,q))) ||
      new Set(selections.map(p => p.bookingQuote?.eventKey)).size !== group.length) continue;
    const { product, denominator } = bestSlipExactTotal(selections);
    if (!inWorkerBand(rule, product, denominator)) continue;
    if (!risk.evaluate({ selections, id, oddsBasis: "bookmaker", totalOdds: (Number(product)/Number(denominator)).toFixed(2),
      averageProbability: selections.reduce((n,p) => n+p.probability,0)/group.length }).eligible) continue;
    slips.push(group);
  }
  return { rank: data.rank, slips, ...(data.reasons && { reasons: data.reasons }) };
}

export function parseReview(raw: unknown, scope: Scope) {
  const response = responseSchema.parse(raw);
  const u = response.usage;
  if (response.model !== scope.settings.model || u.total_tokens !== u.input_tokens + u.output_tokens)
    throw new Error("Unverified response");
  const usage: TokenUsage | undefined = u.input_tokens_details.cache_write_tokens === undefined ? undefined : usageSchema.parse({ input: u.input_tokens, output: u.output_tokens, cached: u.input_tokens_details.cached_tokens,
    write: u.input_tokens_details.cache_write_tokens, reasoning: u.output_tokens_details.reasoning_tokens });
  const messages = response.output.filter(item => item.type !== "reasoning");
  const [entry] = messages[0]?.content ?? [];
  let result = null, rejected = 0;
  if (response.status === "completed" && messages.length === 1 && messages[0]?.type === "message" &&
    messages[0].content?.length === 1 && entry?.type === "output_text" && entry.text) {
    try {
      const raw = JSON.parse(entry.text);
      result = checkedAdvice(raw, scope);
      if (Array.isArray(raw?.slips)) rejected = raw.slips.length - (result?.slips.length ?? 0);
    } catch { /* Account for unusable output. */ }
  }
  return { usage, result, rejected };
}

export type Advice = { rank: Map<string,number>; proposals: string[][] };
export type ReviewTrace = {
  snapshot: string; id: string; elapsedMs: number; outcome: string; fixtures: number; picks: number;
  inputBytes: number; used?: TokenUsage; rejected?: number;
};
type RequestContext = { trace?: ReviewTrace[]; context: AutomaticContext; pool: TargetPool; configRevision: number;
  policyRevision: number; workerRevision: number; until: number };
export async function currentReview(info: RequestContext) {
  const { context, pool, configRevision, policyRevision, workerRevision, until } = info;
  if (context.signal?.aborted || context.now() >= until || !context.verifyPublicOdds() ||
    !bestSlipPublicationOpen(context.day, context.now())) return false;
  return context.database.query(async tx => {
    const active = await aiRevision(tx);
    return active.revision === configRevision && effectiveAi(active.settings, pool.target.country).enabled &&
      (await readRiskPolicy(tx)).revision === policyRevision && (await activeWorkerSettings(tx))?.revision === workerRevision;
  });
}

type ReviewRuntime = {
  current(info: RequestContext): Promise<boolean>;
  verify(info: RequestContext, scope: Scope): Promise<boolean>;
  reserve: typeof reserveReview;
  settle: typeof settleReview;
  send: typeof fetch;
};
const runtime: ReviewRuntime = {
  current: currentReview, reserve: reserveReview, settle: settleReview,
  send: (...args) => fetch(...args),
  verify: ({ context, pool }, scope) => context.database.query(tx =>
    confirmAvailability(tx, pool.target, scope.picks, context.now())),
};

// A synchronous response has no remote job to cancel. Disconnect the request
// when the operator disables a stage and always recheck before accepting it.
async function receiveReview(scope: Scope, info: RequestContext, deps: ReviewRuntime, key: string, id: string, body: string) {
  const remaining = info.until - info.context.now();
  const controller = new AbortController();
  const timer = AbortSignal.timeout(Math.max(1,Math.floor(Math.min(scope.settings.timeout * 1000, remaining))));
  const signal = AbortSignal.any([timer,controller.signal,...(info.context.signal ? [info.context.signal] : [])]);
  let probing = false;
  const watch = setInterval(() => {
    if (probing || signal.aborted) return;
    probing = true;
    void deps.current(info).then(ok => { if (!ok) controller.abort(); }).catch(() => controller.abort())
      .finally(() => { probing = false; });
  }, 1000);
  try {
    const response = await deps.send(openAiTransportRules.endpoint, { method: "POST", body, signal, redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key, "X-Client-Request-Id": id } });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const status = response.status;
      const state = status === 429 ? "rate-limit" : status >= 500 || status === 408 ? "transient" :
        status === 401 || status === 403 ? "authentication" : status === 404 ? "unsupported" : "rejected";
      const retry = response.headers.get("retry-after");
      const delay = retry && /^\d+$/.test(retry) ? Number(retry)*1000 : retry ? Date.parse(retry)-Date.now() : 0;
      return { state, delay: Number.isFinite(delay) ? delay : 0 } as const;
    }
    const { result, usage, rejected } = parseReview(await readJson(response, 524288, signal),scope);
    const current = !signal.aborted && await deps.current(info) && await deps.verify(info,scope);
    return { state: !current ? "late" : result ? "accepted" : "invalid", usage, rejected, result: current ? result : null } as const;
  } catch (error) {
    const state = controller.signal.aborted || info.context.signal?.aborted ? "late" :
      timer.aborted ? "timeout" : error instanceof TypeError ? "unavailable" : "invalid";
    return { state } as const;
  } finally { clearInterval(watch); }
}

export async function requestGroup(scope: Scope, info: RequestContext, key: string, deps = runtime) {
  const { context, pool, configRevision, policyRevision, workerRevision, until } = info;
  const { database: db, day } = context;
  const { startInclusive, endExclusive } = bestSlipFixtureWindow(day);
  if (scope.settings.processing !== "grouped" || !scope.settings.enabled || !scope.rule.enabled || !(scope.settings.review || scope.settings.propose) ||
    scope.country !== pool.target.country || scope.book !== pool.target.providerKey || scope.start !== startInclusive ||
    !scope.picks.length || scope.picks.some(p => p.bookingQuote?.targetId !== pool.target.id || p.bookmaker?.name !== pool.target.name ||
      automaticSelectionPrice(p,context.now(),startInclusive,endExclusive) === null)) return null;
  const body = reviewBody(scope), settings = scope.settings;
  const inputBytes = Buffer.byteLength(body);
  const snapshot = evidenceFingerprint({ body, target: pool.target, day, configRevision, policyRevision, workerRevision,
    evidence: scope.picks.map(p => [slipSelectionIdentity(p), p.forecast?.revisionId, p.bookingQuote]) });
  const stage = settings.review && settings.propose ? "both" : settings.propose ? "slips" : "review";
  for (let attempt = 0; attempt <= settings.retries; attempt++) {
    const id = evidenceFingerprint({ snapshot, attempt });
    const started = performance.now();
    const trace: ReviewTrace = { id, snapshot, inputBytes, fixtures: new Set(scope.picks.map(p => p.fixtureId)).size,
      picks: scope.picks.length, elapsedMs: 0, outcome: "unavailable" };
    info.trace?.push(trace);
    try {
      if (inputBytes + openAiTransportRules.inputFramingTokens > settings.maxInput) { trace.outcome = "oversize"; return null; }
      if (!await deps.current(info) || !await deps.verify(info,scope)) { trace.outcome = "stale"; return null; }
      const slot = await deps.reserve(db, { id, snapshot, country: scope.country, revision: configRevision, stage, deadline: until });
      trace.outcome = slot.kind;
      if (slot.kind === "cached") {
        const cached = checkedAdvice(slot.result,scope);
        if (!cached) trace.outcome = "invalid-cache";
        return cached;
      }
      if (slot.kind === "retry") continue;
      if (slot.kind !== "reserved") return null;
      if (!await deps.current(info).catch(() => false) || context.now() >= until) {
        trace.outcome = "cancelled";
        await deps.settle(db,id,settings,"cancelled");
        return null;
      }
      const response = await receiveReview(scope,info,deps,key,id,body);
      const { state } = response;
      const result = "result" in response ? response.result : null;
      const usage = "usage" in response ? response.usage : undefined;
      trace.outcome = state;
      if (usage) trace.used = usage;
      if ("rejected" in response && response.rejected) trace.rejected = response.rejected;
      if (result && !result.rank.length && !result.slips.length) trace.outcome = trace.rejected ? "constraints" : "abstained";
      if (await deps.settle(db,id,settings,state,usage,result) !== 1) { trace.outcome = "superseded"; return null; }
      if (state === "accepted") return result;
      const wait = Math.max(500 * 2 ** attempt, "delay" in response ? response.delay : 0);
      if (!["rate-limit","transient","unavailable","timeout"].includes(state) ||
        attempt >= settings.retries || context.now()+wait+500 >= until) return null;
      await new Promise(resolve => setTimeout(resolve,wait));
    } finally { trace.elapsedMs = Math.round(performance.now()-started); }
  }
  return null;
}

export async function reviewQueue(info: RequestContext, risk: SlipRisk, rule: WorkerBand,
  settings: SlipAiSettings): Promise<Advice | undefined> {
  const { pool, context, until } = info;
  const { target } = pool;
  const key = getRuntimePolicy().secrets.slipAiKey;
  if (target.country === "*" || !key || !settings.enabled || !rule.enabled || settings.processing === "batch" || !(settings.review || settings.propose)) return;
  const { startInclusive: start, endExclusive: end } = bestSlipFixtureWindow(context.day);
  const groups = new Map<string, SlipSelection[]>();
  for (const p of pool.selections) {
    if (p.bookingQuote?.version !== 3 || p.bookingQuote.targetId !== target.id || p.bookmaker?.name !== target.name ||
      automaticSelectionPrice(p,context.now(),start,end) === null || !risk.assess(p).eligible) continue;
    const list = groups.get(p.fixtureId) ?? [];
    list.push(p);
    groups.set(p.fixtureId,list);
  }
  const fixtures = [...groups.values()].sort((a,b) => a[0]!.kickoffAt - b[0]!.kickoffAt ||
    a[0]!.fixtureId.localeCompare(b[0]!.fixtureId));
  const scopes: Scope[] = [];
  for (let i = 0; i < fixtures.length && context.now() < until;) {
    let size = Math.min(settings.fixtures, fixtures.length - i);
    const scope = { country: target.country, book: target.providerKey, start, rule, settings,
      picks: fixtures.slice(i,i+size).flat(), risk, legLimit: target.legLimit };
    // Never split a fixture. The dispatch guard records an oversized singleton.
    while (size > 1 && Buffer.byteLength(reviewBody(scope)) + openAiTransportRules.inputFramingTokens > settings.maxInput) {
      size = Math.ceil(size/2);
      scope.picks = fixtures.slice(i,i+size).flat();
    }
    scopes.push(scope);
    i += size;
  }
  return groupedAdvice(scopes, info, key.read());
}

export async function groupedAdvice(scopes: Scope[], info: RequestContext, key: string, deps = runtime) {
  const results: Awaited<ReturnType<typeof requestGroup>>[] = [];
  let cursor = 0, stopped = false;
  async function run() {
    while (!stopped && cursor < scopes.length && info.context.now() < info.until && !info.context.signal?.aborted) {
      const index = cursor++, trace: ReviewTrace[] = [];
      try {
        results[index] = await requestGroup(scopes[index]!, { ...info, trace }, key, deps);
        const outcome = trace.at(-1)?.outcome;
        if (!results[index] && !["oversize","duplicate","invalid"].includes(outcome ?? "")) stopped = true;
      } catch {
        stopped = true;
      } finally { info.trace?.push(...trace); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(scopes.length, scopes[0]?.settings.concurrency ?? 1) }, run));
  const advice: Advice = { rank: new Map(), proposals: [] };
  // Merge by input order, independent of response timing.
  results.forEach((result,i) => {
    if (!result) return;
    const pickId = (id: number) => slipSelectionIdentity(scopes[i]!.picks[id-1]!);
    result.rank.forEach((id,rank) => advice.rank.set(pickId(id),rank));
    for (const group of result.slips) advice.proposals.push(group.map(pickId));
  });
  return advice.rank.size || advice.proposals.length ? advice : undefined;
}
