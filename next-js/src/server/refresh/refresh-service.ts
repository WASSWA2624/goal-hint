import "server-only";

import { utcInstantFromEpochMilliseconds, type Clock } from "../../domain/calendar.ts";
import type { EvidenceWorkflow } from "../evidence/evidence-contract.ts";
import type { createCostService } from "../cost-control/cost-service.ts";
import type { createEvidenceService, EvidenceServiceResult } from "../evidence/evidence-service.ts";
import { freezeEvidence, evidenceFingerprint } from "../evidence/evidence-input.ts";
import type { createFallbackService, FallbackRefreshRequest, FallbackRefreshResult } from "../fallback/fallback-service.ts";
import { goalProfileForLocalFirstCascade, isLocalFirstForecastCascade } from "../fallback/fallback-contract.ts";
import { parseFallbackAiResult, parseResolvedForecastCandidate } from "../fallback/fallback-input.ts";
import { defineJob, type JobHandlerContext, type JobOutcome } from "../jobs/job-registry.ts";
import type { JobUsage } from "../jobs/job-contract.ts";
import { ModelRegistryError, type ModelRegistry } from "../predictor/predictor-registry.ts";
import type { createPredictorService, PredictorResult } from "../predictor/predictor-service.ts";
import { predictorRetryRequest } from "../predictor/predictor-resilience.ts";
import type { createScheduleLifecycleService } from "../predictions/lifecycle-service.ts";
import type { createRevisionPublicationService } from "../predictions/publication-service.ts";
import type { PublicationResult } from "../predictions/publication-contract.ts";
import { RevisionPublicationError } from "../predictions/publication-contract.ts";
import { parseGoalMarketExtensionInput } from "../predictions/goal-market-store.ts";
import type { DailySelectionStore } from "../selection/selection-mysql-store.ts";
import { PredictionRefreshError, refreshFail, type RefreshAuthority, type RefreshIntent, type RefreshMember,
  type RefreshInputReadiness, type RefreshOutcome, type RefreshPhase, type RefreshPlan } from "./refresh-contract.ts";
import { parseRefreshPlan, refreshPayload, refreshPin, refreshReference } from "./refresh-input.ts";
import type { RefreshStore } from "./refresh-mysql-store.ts";
import { isUndispatchedObservation, type createRefreshObservationCollector } from "./refresh-observation.ts";
import type { EvidenceContext } from "../evidence/evidence-contract.ts";
import { assessBaselineEvidence } from "../evidence/baseline-evidence.ts";
import type { RecommendationQuote } from "../../domain/recommendation.ts";
import { selectRecommendation } from "./recommendation-selection.ts";
import type { ForecastLifecyclePolicy } from "./forecast-orchestration.ts";

class PhaseTimeout extends Error {}
type CostReader = Pick<ReturnType<typeof createCostService>, "jobSummary">;
type Observation = Awaited<ReturnType<ReturnType<typeof createRefreshObservationCollector>["collect"]>>;
function checked(value: unknown, expected: unknown) {
  if (value !== expected) { void Promise.resolve(value).catch(() => {}); return refreshFail("unauthorized"); }
}
/** One immutable daily manifest member. All forecast acceptance remains in the
 * existing predictor, fallback resolver and atomic publication service. */
export function createPredictionRefreshService(options: Readonly<{
  type: string; handlerVersion: number; store: RefreshStore; selection: Pick<DailySelectionStore, "progress" | "inspect">;
  authority: RefreshAuthority; configure(member: RefreshMember, planned?: ForecastLifecyclePolicy): RefreshPlan | Promise<RefreshPlan>;
  forecastLifecycle?: ForecastLifecyclePolicy;
  compatibleForecastLifecycles?: readonly ForecastLifecyclePolicy[];
  localOnly?: boolean;
  /** Optional bounded input imports before the immutable analysis cutoff is captured. */
  prepare?(member: RefreshMember, context: JobHandlerContext): Promise<void | Readonly<{ sources: readonly import("../evidence/evidence-contract.ts").EvidenceSource[]; research?: Readonly<{ status: "completed" | "denied"; reason: string | null }> }>>;
  inputReadiness?(member: RefreshMember, planned?: ForecastLifecyclePolicy): Promise<RefreshInputReadiness>;
  models: Pick<ModelRegistry, "resolve">; evidence: Pick<ReturnType<typeof createEvidenceService>, "collect">;
  predictor: Pick<ReturnType<typeof createPredictorService>, "predict">;
  fallback: Pick<ReturnType<typeof createFallbackService>, "resolve" | "resolveWithoutProvider">;
  observation: Pick<ReturnType<typeof createRefreshObservationCollector>, "collect">;
  lifecycle: Pick<ReturnType<typeof createScheduleLifecycleService>, "observe" | "refreshEligibility">;
  publisher: Pick<ReturnType<typeof createRevisionPublicationService>, "publish">;
  recommendations?: Readonly<{ quotes(context: EvidenceContext): Promise<readonly RecommendationQuote[]> }>;
  costs: Readonly<{ ai: CostReader | null; research: CostReader | null }>; clock?: Clock;
}>) {
  const now = () => utcInstantFromEpochMilliseconds(options.clock?.now() ?? Date.now());
  const forecastPolicies = new Set([options.forecastLifecycle, ...(options.compatibleForecastLifecycles ?? [])]
    .filter((policy): policy is ForecastLifecyclePolicy => policy !== undefined).map(evidenceFingerprint));
  async function costs(jobId: string): Promise<RefreshOutcome["costs"]> {
    const read = async (service: CostReader | null) => {
      if (!service) return null;
      try { return await service.jobSummary(jobId); } catch { return { status: "denied", reason: "service-unavailable" }; }
    };
    const [ai, research] = await Promise.all([read(options.costs.ai), read(options.costs.research)]);
    return freezeEvidence({ ai, research });
  }
  async function reconcileMissingOutcomes(runId: string) {
    const missing = await options.store.unrecordedTerminal(runId);
    if (missing.length === 0) return;
    const summaries = new Map<string, RefreshOutcome["costs"]>();
    for (const jobId of missing) summaries.set(jobId, await costs(jobId));
    await options.store.reconcileTerminal(runId, summaries);
  }
  async function reconcileRun(runId: string) {
    const selected = await options.selection.inspect(runId);
    if (!selected?.manifest) return refreshFail("invalid-request");
    await reconcileMissingOutcomes(runId);
    const progress = await options.selection.progress(runId);
    return freezeEvidence({ ...progress, finished: progress.terminal === progress.total });
  }
  async function handle(context: JobHandlerContext, planned?: ForecastLifecyclePolicy): Promise<JobOutcome> {
    const lease = context.lease;
    if (!lease.job.envelope.refresh) return { status: "failed", reason: "invalid-payload", retryable: false };
    const identity = lease.job.envelope.refresh;
    const phases: Partial<Record<RefreshPhase, string>> = {};
    async function finish(outcome: RefreshOutcome["outcome"], reason: string, published?: PublicationResult,
      inputIssues?: readonly string[]): Promise<JobOutcome> {
      await context.checkpoint();
      await options.store.finish(lease, { ...identity, jobId: lease.jobId, at: now(), outcome, reason,
        revisionId: published?.refresh.revisionId ?? null, publicationId: published?.refresh.id ?? null,
        ...(published?.refresh.forecastDecision === undefined ? {} : { forecastDecisionHash: published.refresh.forecastDecision.hash }),
        ...(inputIssues === undefined ? {} : { inputIssues }),
        costs: await costs(lease.jobId), phases });
      return outcome === "failed" ? { status: "failed", reason: "non-retryable", retryable: false } : { status: "succeeded" };
    }
    // Recover an ambiguous publication commit before checking current eligibility or live configuration.
    const published = await options.store.publication(lease.jobId);
    if (published) return finish(published.refresh.outcome, published.refresh.reason, published);
    const completed = await options.store.outcome(lease.jobId);
    if (completed) return completed.outcome === "failed" ? { status: "failed", reason: "non-retryable", retryable: false } : { status: "succeeded" };
    let member: RefreshMember;
    try { member = await options.store.loadMember(lease); }
    catch (error) {
      if (error instanceof PredictionRefreshError && error.reason === "ineligible") return finish("skipped", error.detail);
      throw error;
    }
    let intent = await options.store.intent(lease.jobId);
    if (!intent) {
      if (planned && !forecastPolicies.has(evidenceFingerprint(planned))) {
        return finish("skipped", "forecast-configuration-changed");
      }
      if (options.prepare) {
        const prepared = await options.store.stage(lease.jobId, "preparation", "completed");
        if (prepared) phases.preparation = "reused";
        else if (await options.store.start(lease, "preparation")) {
          await context.checkpoint();
          let result = "prepared", sources: readonly import("../evidence/evidence-contract.ts").EvidenceSource[] = [];
          let research: Readonly<{ status: "completed" | "denied"; reason: string | null }> | undefined;
          try { const prepared = await options.prepare(member, context); sources = prepared?.sources ?? []; research = prepared?.research; }
          catch (error) {
            if (context.signal.aborted || error instanceof PredictionRefreshError && error.reason === "unauthorized") throw error;
            result = "unavailable";
          }
          await context.checkpoint();
          await options.store.complete(lease, "preparation", { status: result, sources, ...(research === undefined ? {} : { research }) }); phases.preparation = result;
        } else phases.preparation = "interrupted";
        // Imports keep their original retrieval clocks. Analysis begins only after them.
        member = await options.store.loadMember(lease);
      }
      const readiness = await options.inputReadiness?.(member, planned);
      if (readiness?.eligibilityIssue) return finish("skipped", readiness.eligibilityIssue);
      if (readiness) {
        const [firstIssue] = readiness.inputIssues;
        if (firstIssue) return finish("unavailable", firstIssue, undefined, readiness.inputIssues);
      }
      let configured: RefreshPlan;
      try { configured = await options.configure(member, planned); }
      catch (error) {
        if (error instanceof PredictionRefreshError && error.reason === "ineligible") return finish("skipped", error.detail);
        throw error;
      }
      const plan = parseRefreshPlan(configured, member);
      intent = await options.store.saveIntent(lease, freezeEvidence({ member, plan, pin: refreshPin(member, plan) }));
    }
    const saved: RefreshIntent = intent, plan = saved.plan;
    function authorize() {
      checked(options.authority.authorize(saved.member), undefined);
      checked(options.authority.verifyPlan(plan, saved.member), true);
    }
    authorize();
    if (member.context.kickoffAt !== saved.member.context.kickoffAt || member.cycle.scheduleVersion !== saved.member.cycle.scheduleVersion)
      return finish("skipped", "schedule-changed");
    await context.checkpoint();
    let modelUnavailable = false;
    if (saved.pin !== null) {
      try {
        const resolved = await options.models.resolve(saved.pin);
        if (plan.ai === null || resolved.pin.id !== saved.pin.id || resolved.model.id !== plan.modelVersionId ||
          resolved.model.provider !== plan.ai.request.provider || resolved.model.model !== plan.ai.request.model) return refreshFail("unauthorized");
      } catch (error) {
        if (!(error instanceof ModelRegistryError) || !["unavailable", "unconfigured", "capacity-exhausted"].includes(error.reason)) throw error;
        modelUnavailable = true;
      }
    } else if (plan.ai !== null || plan.modelVersionId !== null) return refreshFail("unauthorized");
    async function checkpoint() {
      await context.checkpoint(); authorize();
      const current = await options.store.loadMember(lease);
      if (current.context.kickoffAt !== saved.member.context.kickoffAt || current.cycle.scheduleVersion !== saved.member.cycle.scheduleVersion)
        return refreshFail("ineligible");
    }
    async function phase<Value>(name: RefreshPhase, maximumMs: number, reserveMs: number,
      operation: (workflow: EvidenceWorkflow) => Promise<Value>, interrupted: () => Value): Promise<Value> {
      const usage = (value: Value): JobUsage[] => {
        const item = (provider: JobUsage["provider"], reference: string, requests: number, uncertain: boolean, costReference: string | null): JobUsage =>
          ({ provider, requestReference: refreshReference(lease.jobId, reference), costReference,
            phase: uncertain ? "uncertain" : "completed", requests, durationMs: null });
        if (name === "evidence" || name === "evidence-empty") {
          const result = value as EvidenceServiceResult;
          const primary = name === "evidence", researchReference = primary ? "research" : "research-empty";
          const researchCost = primary ? plan.evidence.researchPlan?.request.attemptId ?? null : null;
          return result.status === "denied" ? [item("football", name, 0, primary && plan.evidence.footballPlan !== null, null),
            item("research", researchReference, 0, primary && plan.evidence.researchPlan !== null, researchCost)] :
            [item("football", name, result.usage.football.requests, result.usage.football.uncertain, null),
              item("research", researchReference, result.usage.research.requests, result.usage.research.uncertain, researchCost)];
        }
        if (name === "ai" && plan.ai) {
          const { request } = plan.ai;
          const result = value as PredictorResult;
          if (result.attempts !== undefined) {
            const attemptIds = [request.attemptId, predictorRetryRequest(request).attemptId];
            if (!Array.isArray(result.attempts) || result.attempts.length === 0 || result.attempts.length > attemptIds.length ||
              result.attempts.some((attempt, index) => attempt.attemptId !== attemptIds[index] ||
                ![0, 1].includes(attempt.dispatched) || typeof attempt.requestCountUnknown !== "boolean") ||
              result.attempts.reduce((total, attempt) => total + attempt.dispatched, 0) !== result.requestsDispatched ||
              result.attempts.some(({ requestCountUnknown }) => requestCountUnknown) !== result.requestCountUnknown) return refreshFail("invalid-request");
            return result.attempts.map((attempt, index) => item("ai", index === 0 ? "ai" : "ai-retry",
              attempt.dispatched, attempt.requestCountUnknown, attempt.attemptId));
          }
        }
        const result = value as PredictorResult | FallbackRefreshResult | Observation | null;
        return [item(name === "ai" ? "ai" : "football", name, result?.requestsDispatched ?? 0,
          result?.requestCountUnknown ?? true, name === "ai" ? plan.ai?.request.attemptId ?? null : null)];
      };
      await checkpoint();
      const known = await options.store.stage(lease.jobId, name, "completed");
      if (known) { phases[name] = "reused"; return known.value as Value; }
      if (!await options.store.start(lease, name)) {
        const value = interrupted(); phases[name] = "interrupted";
        await options.store.complete(lease, name, value, usage(value)); return value;
      }
      const limit = Math.min(maximumMs, context.remainingMs() - reserveMs);
      if (limit <= 0) { const value = interrupted(); phases[name] = "time-budget-exhausted"; await options.store.complete(lease, name, value, usage(value)); return value; }
      const controller = new AbortController(), started = performance.now(), entered = now();
      const signal = AbortSignal.any([context.signal, controller.signal]);
      const deadlineAt = utcInstantFromEpochMilliseconds(Math.min(entered + limit, context.deadlineAt - reserveMs));
      let lastNow = entered;
      const check = () => {
        authorize(); const current = now();
        if (signal.aborted || context.remainingMs() <= reserveMs || current < lastNow || current >= deadlineAt || performance.now() - started >= limit)
          throw new PhaseTimeout();
        lastNow = current;
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stop: (() => void) | undefined;
      const expiration = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new PhaseTimeout()); }, limit);
        stop = () => reject(new PhaseTimeout()); signal.addEventListener("abort", stop, { once: true });
      });
      let value: Value;
      try {
        check(); value = await Promise.race([Promise.resolve().then(() => { check(); return operation({ signal, deadlineAt, check }); }), expiration]);
        check(); phases[name] = "completed";
      } catch (error) {
        if (context.signal.aborted) throw error;
        if (error instanceof PredictionRefreshError && error.reason === "unauthorized") throw error;
        value = interrupted(); phases[name] = error instanceof PhaseTimeout ? "timeout" : "unavailable";
      } finally { clearTimeout(timer); if (stop) signal.removeEventListener("abort", stop); controller.abort(); }
      await checkpoint(); await options.store.complete(lease, name, value, usage(value)); return value;
    }
    try {
      let evidence = await phase<EvidenceServiceResult>("evidence", plan.evidence.maxElapsedMs, lease.job.envelope.fallbackReserveMs,
        (workflow) => options.evidence.collect(plan.evidence, workflow), () => ({ status: "denied", reason: "unavailable" }));
      let evidenceSnapshotId = plan.evidence.requestId, primaryEvidenceUnavailable = false;
      if (evidence.status === "denied" && ["unavailable", "timeout", "snapshot-too-large"].includes(evidence.reason)) {
        primaryEvidenceUnavailable = true;
        evidenceSnapshotId = refreshReference(lease.jobId, "fallback-evidence");
        // A distinct stored request preserves the failed primary intent and explicitly records missing evidence.
        evidence = await phase<EvidenceServiceResult>("evidence-empty", 5000, lease.job.envelope.fallbackReserveMs,
          (workflow) => options.evidence.collect({ ...plan.evidence, requestId: evidenceSnapshotId,
            cachedSources: [], footballPlan: null, researchPlan: null, maxElapsedMs: 5000 }, workflow),
          () => ({ status: "denied", reason: "unavailable" }));
      }
      if (evidence.status === "denied") return finish("failed", `evidence:${evidence.reason}`);
      const aiPlan = plan.ai, pin = saved.pin;
      // A fallback-only plan never dispatches AI; its denial is explicit and costs nothing.
      const rawAi: PredictorResult = aiPlan === null || pin === null
        ? Object.freeze({ status: "denied", reason: "unconfigured", requestsDispatched: 0, requestCountUnknown: false })
        : modelUnavailable || primaryEvidenceUnavailable
        ? await phase<PredictorResult>("ai", aiPlan.maxElapsedMs, lease.job.envelope.fallbackReserveMs,
          async () => ({ status: "denied", reason: "unavailable", requestsDispatched: 0, requestCountUnknown: false }),
          () => ({ status: "denied", reason: "unavailable", requestsDispatched: 0, requestCountUnknown: false }))
        : await phase<PredictorResult>("ai", aiPlan.maxElapsedMs, lease.job.envelope.fallbackReserveMs,
          (workflow) => options.predictor.predict({ ...aiPlan, pin, snapshot: evidence.snapshot }, workflow),
          () => ({ status: "denied", reason: "uncertain-usage", requestsDispatched: 0, requestCountUnknown: true }));
      const ai = parseFallbackAiResult(rawAi);
      if (ai.status === "denied") phases.ai = ai.reason;
      const request: FallbackRefreshRequest = { requestId: refreshReference(lease.jobId, "fallback"),
        expected: { context: evidence.snapshot.context, jobId: lease.jobId, pin: saved.pin, evidenceHash: evidence.snapshot.hash },
        ai, bounds: plan.fallback.bounds, maxElapsedMs: plan.fallback.maxElapsedMs,
        ...(plan.sourceOrder === undefined ? {} : { order: plan.sourceOrder }),
        ...(plan.sourceCascade === undefined ? {} : { sourceCascade: plan.sourceCascade }),
        ...(plan.sourceCascade && plan.goalDefinitions?.length ? { includeGoalMarkets: true } : {}) };
      const snapshot = evidence.snapshot;
      function qualified(result: FallbackRefreshResult, quotes: readonly RecommendationQuote[]): FallbackRefreshResult {
        if (result.status === "denied" || plan.recommendationPolicy === undefined) return result;
        const selected = selectRecommendation({ candidate: result.candidate, ...(result.baseline === undefined ? {} : { baseline: result.baseline }),
          snapshot, quotes, decisionAt: now(), policy: plan.recommendationPolicy, evidenceSnapshotId }, assessBaselineEvidence);
        return freezeEvidence({ ...result, candidate: selected.candidate });
      }
      let fallback = await phase<FallbackRefreshResult>("fallback", plan.fallback.maxElapsedMs,
        plan.publicationReserveMs + plan.observation.bounds.timeoutMs * plan.observation.bounds.maxRequests,
        async (workflow) => {
          let result = await options.fallback.resolve(request, workflow);
          if (result.status === "denied" && plan.recommendationPolicy !== undefined) {
            // Seal recovery before publication. A later reconstruction would not match the owning immutable stage.
            const recovery = options.fallback.resolveWithoutProvider(request);
            if (recovery.status !== "denied") result = { ...recovery, requestsDispatched: result.requestsDispatched,
              requestCountUnknown: result.requestCountUnknown || recovery.requestCountUnknown };
          }
          workflow.check();
          const quotes = plan.recommendationPolicy === undefined ? [] : await options.recommendations?.quotes(snapshot.context).catch(() => []) ?? [];
          workflow.check();
          return qualified(result, quotes);
        }, () => qualified(options.fallback.resolveWithoutProvider(request), []));
      if (fallback.status === "denied") {
        phases.fallback = fallback.reason;
        fallback = qualified(options.fallback.resolveWithoutProvider(request), []);
      }
      if (fallback.status === "denied") return finish("failed", `fallback:${fallback.reason}`);
      if (options.localOnly && Object.values(fallback.candidate.markets).some(market => market.available && market.market.source !== "local-engine"))
        return finish("skipped", "local-only-forecast-policy");
      if (fallback.candidate.audit.providerReason !== null) phases.fallback = fallback.candidate.audit.providerReason;
      const candidate = parseResolvedForecastCandidate(fallback.candidate);
      let goalExtension;
      if (plan.goalDefinitions !== undefined) {
        const localMarket = Object.values(candidate.markets).find((market) => market.available && market.provenance.kind === "local-engine");
        const localPoisson = candidate.audit.localGoalRates ?? (localMarket?.available && localMarket.provenance.kind === "local-engine"
          ? localMarket.provenance.rates : undefined);
        const scoreDistribution = ai.status === "candidate" && ai.output.scoreDistribution?.unrepresentedProbability === 0 &&
          Object.values(candidate.markets).some((market) => market.available && market.market.source === "ai")
          ? ai.output.scoreDistribution : undefined;
        if (isLocalFirstForecastCascade(plan.sourceCascade)) {
          if (localPoisson) goalExtension = parseGoalMarketExtensionInput({ definitions: plan.goalDefinitions, localPoisson,
            evaluationProfile: goalProfileForLocalFirstCascade(plan.sourceCascade) });
        } else if (localPoisson || scoreDistribution) goalExtension = parseGoalMarketExtensionInput({ definitions: plan.goalDefinitions,
          ...(localPoisson ? { localPoisson } : {}), ...(scoreDistribution ? { scoreDistribution } : {}) });
      }
      const generationCompletedAt = utcInstantFromEpochMilliseconds((await options.store.stage(lease.jobId, "fallback", "completed"))!.at);
      const observe = (name: "observation" | "status-retry") => phase<Observation | null>(name,
        plan.observation.bounds.timeoutMs * plan.observation.bounds.maxRequests, plan.publicationReserveMs,
        (workflow) => options.observation.collect(saved.member, plan.observation.bounds, workflow), () => null);
      let observation = await observe("observation");
      if (isUndispatchedObservation(observation)) {
        const replay = phases.observation === "reused";
        phases.observation = observation.retryReason;
        // Retry in a new lease only when the first attempt proved no request
        // left the worker. The separate sealed stage bounds it to one retry.
        if (!replay) return { status: "failed", reason: observation.retryReason === "storage-unavailable" ? "handler-failed" : "rate-limited", retryable: true };
        observation = await observe("status-retry");
      }
      if (isUndispatchedObservation(observation)) phases["status-retry"] = observation.retryReason;
      if (!observation || isUndispatchedObservation(observation)) return finish("failed", "observation-unavailable");
      // Always let lifecycle process verified early play/corrections, including stale
      // safety evidence, before freshness decides whether publication is possible.
      const observed = await options.lifecycle.observe(observation.input);
      const original = observed.observation;
      if (original.retrievedAt > now() || now() - original.retrievedAt > plan.observation.maxAgeMs) return finish("skipped", "stale-observation");
      const eligibility = await options.lifecycle.refreshEligibility(identity.fixtureId);
      if (!eligibility.eligible) return finish("skipped", eligibility.reason ?? "ineligible");
      await checkpoint();
      if (original.kickoffAt === null || original.kickoffAt !== candidate.context.context.kickoffAt) return finish("skipped", "schedule-changed");
      const result = await options.publisher.publish({ candidate, evidenceSnapshotId,
        ...(goalExtension === undefined ? {} : { goalExtension }),
        ...(plan.impliedExtension === undefined ? {} : { impliedExtension: plan.impliedExtension }),
        attemptKey: refreshReference(lease.jobId, "publication"), scheduleVersion: saved.member.cycle.scheduleVersion, generationCompletedAt,
        observation: { provider: "api-football", fixtureId: identity.fixtureId, externalFixtureId: original.externalFixtureId,
          cycleId: identity.cycleId, kickoffAt: original.kickoffAt, status: original.status, retrievedAt: original.retrievedAt,
          providerUpdatedAt: original.providerUpdatedAt, actualStartedAt: original.actualStartedAt, evidenceRef: original.evidenceRef } }, lease);
      return finish(result.refresh.outcome, result.refresh.reason, result);
    } catch (error) {
      if (context.signal.aborted) throw error;
      if (error instanceof PredictionRefreshError && error.reason === "ineligible") return finish("skipped", error.detail);
      throw error;
    }
  }
  const definition = defineJob({ type: options.type, handlerVersion: options.handlerVersion, payload: refreshPayload,
    handle: async (payload, context) => {
      if (evidenceFingerprint(payload) !== evidenceFingerprint(context.lease.job.envelope.payload)) return refreshFail("invalid-request");
      try { return await handle(context, payload.forecastLifecycle); }
      catch (error) {
        const identity = context.lease.job.envelope.refresh;
        if (!identity || context.signal.aborted || error instanceof PredictionRefreshError && error.reason === "unavailable" ||
          error instanceof ModelRegistryError && error.reason === "unavailable" ||
          error instanceof RevisionPublicationError && ["unavailable", "lost-lease"].includes(error.reason)) throw error;
        const reason = error instanceof PredictionRefreshError ? error.detail : error instanceof ModelRegistryError ? `model:${error.reason}` :
          error instanceof RevisionPublicationError ? `publication:${error.reason}` : null;
        if (reason === null) throw error;
        await context.checkpoint();
        const skipped = error instanceof RevisionPublicationError && error.reason === "eligibility-expired";
        await options.store.finish(context.lease, { ...identity, jobId: context.lease.jobId, at: now(), outcome: skipped ? "skipped" : "failed",
          reason, revisionId: null, publicationId: null, costs: await costs(context.lease.jobId), phases: {} });
        return skipped ? { status: "succeeded" } : { status: "failed", reason: "non-retryable", retryable: false };
      }
    },
    settled: async (job) => {
      const { refresh } = job.envelope;
      if (refresh && (job.state === "succeeded" || job.state === "failed" || job.state === "expired")) {
        await reconcileMissingOutcomes(refresh.runId);
      }
    },
  });
  return Object.freeze({ definition, reconcileRun, outcome: options.store.outcome });
}
