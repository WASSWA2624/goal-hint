import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { utcInstantFromEpochMilliseconds, type Clock, type UtcInstant } from "../../domain/calendar.ts";
import { assertOperationAllowed, type EvidenceVerifier, type RuntimePolicy } from "../config/runtime-policy.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { apiFootballEnvelopeMayBeArchived, apiFootballRetryAfterMs, readApiFootballResponseBody, validateApiFootballEnvelope } from "../football/api-football-adapter.ts";
import { API_FOOTBALL_ORIGIN } from "../football/api-football-contract.ts";
import { providerResetGraceMs, unknownProviderRequestsPerMinute,
  type QuotaAdmission, type QuotaDecision, type QuotaDenialReason, type QuotaFeedback, type QuotaPeriodEvidence,
  type QuotaPermit, type QuotaRequest, type QuotaStore } from "../football/quota-contract.ts";
import type { GatewayQuotaLimiter } from "../football/quota-gateway.ts";
import { createQuotaLimiter, type QuotaLimiter, type QuotaShortWindowCaps } from "../football/quota-limiter.ts";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** No new provider day opens until rolling minute windows from the old day have elapsed. */
export const PROVIDER_DAY_SETTLE_MS = Math.max(60_000, providerResetGraceMs);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export class LiveAccountError extends Error {
  readonly reason: "credential-failure" | "subscription-expired" | "subscription-inactive" | "prepaid-subscription-unverified" |
    "unavailable" | "settling" | "rate-limited" | "reset-unconfirmed";
  readonly retryAfterMs: number | undefined;
  constructor(reason: LiveAccountError["reason"], retryAfterMs?: number) {
    super(`API-Football account check failed (${reason}); private provider diagnostics are withheld.`);
    this.name = "LiveAccountError"; this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}
const statusSchema = z.object({
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]),
  response: z.union([z.array(z.unknown()), z.object({
    account: z.object({ email: z.string().trim().min(3).max(320) }).loose(),
    subscription: z.object({ plan: z.string().trim().min(1).max(64), end: z.string().nullable().optional(), active: z.boolean() }).loose(),
    requests: z.object({ current: z.number().int().nonnegative(), limit_day: z.number().int().positive() }).loose(),
  }).loose()]),
}).loose();
export type AccountStatus = Readonly<{
  accountKey: string; plan: string; active: boolean; expiresAt: UtcInstant | null;
  dailyLimit: number; usedToday: number; minuteLimit: number; secondLimit: number; retrievedAt: UtcInstant;
  shortWindowKnown?: boolean | undefined;
}>;
const paidPlanMinuteLimits = new Map([["pro", 300], ["ultra", 450], ["mega", 900]]);
const knownPlanMinuteLimit = (plan: string) => plan === "free" ? 10 : paidPlanMinuteLimits.get(plan);
/** Published API-Football plan limits and conservative unknown-plan fallback. */
export function planMinuteLimit(plan: string): number {
  return knownPlanMinuteLimit(plan.trim().toLowerCase()) ?? unknownProviderRequestsPerMinute;
}
export function parseAccountStatus(body: unknown, retrievedAt: UtcInstant, headerMinuteLimit?: number,
  dailyHeaders?: Readonly<{ limit: number | undefined; remaining: number | undefined }>): AccountStatus {
  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) throw new LiveAccountError("unavailable");
  const errors = parsed.data.errors;
  if (!Array.isArray(errors) && Object.keys(errors).some((key) => /ratelimit|requests|quota/iu.test(key)))
    throw new LiveAccountError("rate-limited");
  if (Array.isArray(errors) ? errors.length > 0 : Object.keys(errors).length > 0) throw new LiveAccountError("credential-failure");
  const response = parsed.data.response;
  if (Array.isArray(response)) throw new LiveAccountError("unavailable");
  const end = response.subscription.end ? Date.parse(response.subscription.end) : NaN;
  const publishedLimit = knownPlanMinuteLimit(response.subscription.plan.trim().toLowerCase());
  const observedLimit = headerMinuteLimit !== undefined && Number.isSafeInteger(headerMinuteLimit) && headerMinuteLimit > 0
    ? headerMinuteLimit : undefined;
  const minuteLimit = Math.min(publishedLimit ?? observedLimit ?? unknownProviderRequestsPerMinute, observedLimit ?? Infinity);
  const dailyLimit = Math.min(response.requests.limit_day, dailyHeaders?.limit ?? Infinity);
  const usedToday = Math.min(dailyLimit, Math.max(response.requests.current,
    dailyHeaders?.remaining === undefined ? 0 : (dailyHeaders.limit ?? dailyLimit) - dailyHeaders.remaining));
  return Object.freeze({
    // A stable account identity, never derived from the rotating credential.
    accountKey: hash(`api-football-account:v1:${response.account.email.toLowerCase()}`),
    plan: response.subscription.plan, active: response.subscription.active,
    expiresAt: Number.isFinite(end) ? utcInstantFromEpochMilliseconds(end) : null,
    dailyLimit, usedToday,
    minuteLimit, secondLimit: Math.max(1, Math.floor(minuteLimit / 60)),
    ...((publishedLimit !== undefined || observedLimit !== undefined) ? {} : { shortWindowKnown: false }),
    retrievedAt,
  });
}
/** The documented account endpoint does not consume daily quota, so it can seed the limiter. */
export function createAccountStatusReader(options: Readonly<{ policy: RuntimePolicy; verifyEvidence: EvidenceVerifier;
  fetcher?: typeof fetch; clock?: Clock; timeoutMs?: number;
  observeStatus?: (status: AccountStatus, body: Uint8Array) => Promise<void> }>) {
  const fetcher = options.fetcher ?? fetch, clock = options.clock ?? { now: () => utcInstantFromEpochMilliseconds(Date.now()) };
  function headerCount(headers: Headers, name: string, minimum: number) {
    const value = headers.get(name);
    return value && /^\d{1,9}$/u.test(value) && Number(value) >= minimum ? Number(value) : undefined;
  }
  return async function readAccountStatus(): Promise<AccountStatus> {
    assertOperationAllowed(options.policy, "football", options.verifyEvidence);
    const credential = options.policy.secrets.footballKey?.read();
    if (!credential) throw new LiveAccountError("credential-failure");
    let body: unknown, original: Uint8Array | null = null, headers: Headers;
    try {
      const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
      const response = await fetcher(new URL("/status", API_FOOTBALL_ORIGIN), { headers: { "x-apisports-key": credential },
        redirect: "error", signal });
      if (response.status === 401 || response.status === 403) throw new LiveAccountError("credential-failure");
      if (response.status === 429) throw new LiveAccountError("rate-limited", apiFootballRetryAfterMs(response.headers, clock.now()));
      if (!response.ok) throw new LiveAccountError("unavailable");
      headers = response.headers;
      const parsed = await readApiFootballResponseBody(response, 64 * 1024, signal);
      body = parsed.body;
      if (options.observeStatus) original = parsed.bytes;
    } catch (error) { throw error instanceof LiveAccountError ? error : new LiveAccountError("unavailable"); }
    let status: AccountStatus;
    const now = clock.now();
    try { status = parseAccountStatus(body, now, headerCount(headers, "x-ratelimit-limit", 1), {
      limit: headerCount(headers, "x-ratelimit-requests-limit", 1), remaining: headerCount(headers, "x-ratelimit-requests-remaining", 0),
    }); }
    catch (error) {
      if (error instanceof LiveAccountError && error.reason === "rate-limited")
        throw new LiveAccountError(error.reason, apiFootballRetryAfterMs(headers, now));
      throw error;
    }
    if (options.policy.choices.football.existingPrepaid &&
      (!status.active || status.expiresAt === null || status.expiresAt <= status.retrievedAt || !paidPlanMinuteLimits.has(status.plan.toLowerCase()))) {
      throw new LiveAccountError("prepaid-subscription-unverified");
    }
    if (original && options.observeStatus) {
      if ("reason" in validateApiFootballEnvelope("accountStatus", {}, body) || !apiFootballEnvelopeMayBeArchived(body, credential))
        throw new LiveAccountError("unavailable");
      try { await options.observeStatus(status, original); }
      catch { throw new LiveAccountError("unavailable"); }
    }
    return status;
  };
}

type Denied = Extract<QuotaDecision, { status: "denied" }>;
const deny = (reason: QuotaDenialReason): Denied => Object.freeze({ status: "denied", reason });
export type QuotaDay = Readonly<{ accountId: string; periodId: string; startsAt: UtcInstant; endsAt: UtcInstant; status: AccountStatus }>;
/** A provider account shares one limiter for the UTC day, including across plan changes.
 * Old days keep their counters and in-flight permits finish on their issuing limiter. */
export function createQuotaRouter(options: Readonly<{ store: QuotaStore; readStatus: () => Promise<AccountStatus>;
  clock?: Clock; admit?: QuotaAdmission; shortWindowCaps?: QuotaShortWindowCaps; reserveAsHistory?: boolean }>) {
  const clock = options.clock ?? { now: () => utcInstantFromEpochMilliseconds(Date.now()) };
  const observed = new Set<string>(), limiters = new Map<string, QuotaLimiter>();
  let active: Readonly<QuotaDay & { limiter: QuotaLimiter }> | null = null;
  let throttledUntil: UtcInstant | null = null;
  let unsettledDay: Readonly<{ startsAt: UtcInstant; priorUsage: number }> | null = null;
  function evidenceFor(status: AccountStatus, startsAt: UtcInstant): QuotaPeriodEvidence {
    // Keep the deployed Mega ledger identifier while removing the mutable plan from the key.
    const accountId = hash(`${status.accountKey}:mega:${startsAt}`);
    const endsAt = utcInstantFromEpochMilliseconds(startsAt + DAY_MS);
    return Object.freeze({ accountId, periodId: hash(`${accountId}:period`), startsAt, endsAt,
      subscriptionExpiresAt: utcInstantFromEpochMilliseconds(Math.min(status.expiresAt ?? endsAt, 253_402_300_799_000)),
      providerDailyLimit: status.dailyLimit, dailyRemaining: Math.max(0, status.dailyLimit - status.usedToday),
      secondLimit: status.secondLimit, minuteLimit: status.minuteLimit,
      ...(status.shortWindowKnown === false && { shortWindowKnown: false }),
      evidenceRef: `api-football-status:${status.retrievedAt}`,
      observedAt: status.retrievedAt });
  }
  const routed: GatewayQuotaLimiter = Object.freeze({
    reserve: async (request: QuotaRequest) => {
      const day = active;
      if (throttledUntil !== null && clock.now() < throttledUntil)
        return { status: "denied" as const, reason: "retry-delay" as const, retryAt: throttledUntil };
      return day && clock.now() < day.endsAt ? day.limiter.reserve(options.reserveAsHistory ? { ...request, priority: "historical-backfill" } : request)
        : deny("reset-unconfirmed");
    },
    claimLaunch: async (permit: QuotaPermit) => throttledUntil !== null && clock.now() < throttledUntil ? deny("retry-delay")
      : (active ? limiters.get(permit.periodId) : undefined)?.claimLaunch(permit) ?? deny("dispatch-expired"),
    complete: async (permit: QuotaPermit, feedback: QuotaFeedback) => limiters.get(permit.periodId)?.complete(permit, feedback) ?? deny("dispatch-expired"),
    // Only the provider-day limiter that queued the request knows it; the others report unchanged.
    abandon: async (requestId: string) => {
      for (const limiter of limiters.values()) if ((await limiter.abandon(requestId)).status === "abandoned") return { status: "abandoned" as const };
      return { status: "unchanged" as const };
    },
  });
  return Object.freeze({
    /** Re-reads the account and initializes or tightens today's limiter. */
    async refresh(): Promise<QuotaDay> {
      const beforeStatus = clock.now();
      if (throttledUntil !== null && beforeStatus < throttledUntil) throw new LiveAccountError("rate-limited", throttledUntil - beforeStatus);
      if (beforeStatus - Math.floor(beforeStatus / DAY_MS) * DAY_MS < PROVIDER_DAY_SETTLE_MS) throw new LiveAccountError("settling");
      let status: AccountStatus;
      try { status = await options.readStatus(); }
      catch (error) {
        if (error instanceof LiveAccountError && ["prepaid-subscription-unverified", "credential-failure"].includes(error.reason)) active = null;
        if (error instanceof LiveAccountError && error.reason === "rate-limited") {
          const delay = Math.max(1000, error.retryAfterMs ?? 60_000);
          throttledUntil = utcInstantFromEpochMilliseconds(Math.min(253_402_300_799_000, clock.now() + delay));
          const day = active;
          if (day && clock.now() < day.endsAt) {
            await options.store.transaction(day.accountId, async (tx) => {
              const account = await tx.account();
              if (!account) return;
              const retryAt = Math.min(253_402_300_799_000, await tx.now() + delay);
              await tx.saveAccount({ ...account, cooldownUntil: utcInstantFromEpochMilliseconds(Math.max(account.cooldownUntil, retryAt)) });
            }).catch(() => { /* Keep this process paused when the durable account is unavailable. */ });
          }
        }
        throw error;
      }
      const now = clock.now();
      if (!status.active) { active = null; throw new LiveAccountError("subscription-inactive"); }
      if (status.expiresAt !== null && status.expiresAt <= now) { active = null; throw new LiveAccountError("subscription-expired"); }
      const startsAt = utcInstantFromEpochMilliseconds(Math.floor(now / DAY_MS) * DAY_MS);
      if (now < startsAt + PROVIDER_DAY_SETTLE_MS) throw new LiveAccountError("settling");
      if (status.retrievedAt < startsAt || status.retrievedAt > now) throw new LiveAccountError("reset-unconfirmed");
      // The provider can return the previous day's usage after midnight. Even with
      // one extra minute for window alignment, the observed new day cannot have
      // accumulated more traffic than its documented short-window limit allows.
      const observedWindows = Math.ceil((status.retrievedAt - startsAt) / MINUTE_MS) + 1;
      if (active?.startsAt !== startsAt && status.shortWindowKnown !== false && status.usedToday > observedWindows * status.minuteLimit) {
        if (unsettledDay?.startsAt !== startsAt) unsettledDay = { startsAt, priorUsage: status.usedToday };
        throw new LiveAccountError("reset-unconfirmed");
      }
      if (unsettledDay?.startsAt === startsAt && status.usedToday + status.minuteLimit > unsettledDay.priorUsage) {
        throw new LiveAccountError("reset-unconfirmed");
      }
      unsettledDay = null;
      const evidence = evidenceFor(status, startsAt);
      observed.add(evidenceFingerprint(evidence));
      let limiter = limiters.get(evidence.periodId);
      if (!limiter) {
        limiter = createQuotaLimiter({ accountId: evidence.accountId, store: options.store,
          ...(options.admit ? { admit: options.admit } : {}),
          ...(options.shortWindowCaps ? { shortWindowCaps: options.shortWindowCaps } : {}),
          verifyEvidence: (candidate, purpose) => purpose === "initial-period" && observed.has(evidenceFingerprint(candidate)) });
        limiters.set(evidence.periodId, limiter);
      }
      const result = await limiter.initialize(evidence);
      if (result.status !== "initialized") throw new LiveAccountError(result.reason === "subscription-expired" ? "subscription-expired"
        : result.reason === "credential-failure" ? "credential-failure" : "unavailable");
      active = Object.freeze({ accountId: evidence.accountId, periodId: evidence.periodId, startsAt, endsAt: evidence.endsAt, status, limiter });
      return active;
    },
    current(): QuotaDay | null { return active && clock.now() < active.endsAt ? active : null; },
    /** Durable remaining allowance for the active provider day; zero when no day is open. */
    async remaining(): Promise<number> {
      const day = active;
      if (!day || clock.now() >= day.endsAt) return 0;
      return options.store.transaction(day.accountId, async (tx) => (await tx.period(day.periodId))?.dayRemaining ?? 0);
    },
    /** Durable remaining allowance and total use of the active provider day, or null when no day is open. */
    async counters() {
      const day = active;
      if (!day || clock.now() >= day.endsAt) return null;
      const period = await options.store.transaction(day.accountId, (tx) => tx.period(day.periodId));
      return period ? Object.freeze({ day: day as QuotaDay, remaining: period.dayRemaining, used: period.used,
        secondLimit: period.secondLimit, minuteLimit: period.minuteLimit, singleConcurrent: period.singleConcurrent === true,
        enrichmentUsed: period.priorityUsed === undefined ? null :
          (period.priorityUsed.enrichment ?? 0) + (period.priorityUsed["historical-backfill"] ?? 0) }) : null;
    },
    limiter: routed,
  });
}
