import "server-only";
import { readLimitedBody } from "../http/private-http.ts";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { BookingTarget } from "../../domain/bookmaker-availability.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { DatabaseBusinessError, type DatabaseRuntime } from "../database/client.ts";
import { apiOrigin } from "./manage-bet-codes.ts";
import { currentTarget, verifiedRegionalTargets } from "./bookmaker-targets.ts";

export class ProviderStop extends DatabaseBusinessError {
  readonly reason: "budget" | "disabled" | "configuration" | "quota" | "rate-limit" | "timeout" | "inconclusive"
    | "odds_changed" | "games_not_bookable" | "book_failed" | "page_expired" | "deadline";

  constructor(reason: ProviderStop["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

type Action = "discovery" | "markets" | "resolve" | "book" | "readback" | "history";
export type ProviderCall = (action: Action, path: string, units: number, body?: unknown, key?: string, authorize?: () => Promise<boolean>) => Promise<unknown>;
const metadata = z.object({
  billing: z.object({ price: z.number().nonnegative().optional(), units: z.number().int().nonnegative().optional() }).optional(),
  error: z.object({ code: z.string() }).optional(),
});
const usage = z.object({
  api_credits: z.object({ total_remaining: z.number().nonnegative() }),
  data_metering: z.object({ search_units_used: z.number(), search_daily_limit: z.number(), units_per_credit: z.literal(50) }),
  rate_limits: z.object({ minute: z.object({ limit: z.number().positive() }) }),
});

/** Market rows are counted independently of the number of mapped Goal Hint outcomes. */
export function meteredUnits(units: number, result: unknown) {
  if (!units || !result || typeof result !== "object") return units;
  const rows = (event: { markets?: unknown }) => Array.isArray(event?.markets) ? event.markets.length : 0;
  const data = result as { events?: { markets?: unknown }[]; results?: { events?: { markets?: unknown }[] }[]; markets?: unknown };
  if (Array.isArray(data.events)) return Math.max(units, Math.ceil(data.events.reduce((sum, e) => sum + rows(e), 0) / 200));
  if (!Array.isArray(data.results)) return Math.max(units, Math.ceil(rows(data) / 200));
  return Math.max(units, data.results.reduce((sum, page) => sum + Math.max(1, Math.ceil(
    (Array.isArray(page?.events) ? page.events.reduce((count, event) => count + rows(event), 0) : 0) / 200)), 0));
}

export function retryDelay(headers: Headers, at: number, retry: number) {
  const value = headers.get("retry-after");
  const wait = value ? (/^\d+$/u.test(value) ? Number(value) * 1000 : Date.parse(value) - at) : 0;
  return Math.max(Number.isFinite(wait) ? wait : 0, 500 * 2 ** retry) + Math.floor(Math.random() * 400);
}

/** Serialize admission, never network I/O. Count in fiftieths of a credit. A
 * timeout retains its reservation until there is affirmative billing evidence. */
export function automaticProvider(database: DatabaseRuntime, day: string, runId: string, deadline: number,
  { policy = getRuntimePolicy(), request = fetch, now = Date.now, signal, admin = false }: {
    admin?: boolean; policy?: ReturnType<typeof getRuntimePolicy>; request?: typeof fetch; now?: () => number; signal?: AbortSignal | undefined;
  } = {}) {
  const apiKey = policy.secrets.manageBetCodesApiKey?.read();
  const budget = policy.choices.bookingBudget, month = day.slice(0, 7), footballDay = new Date(day);
  let account: z.infer<typeof usage> | undefined, nextAt = 0;
  const totals = { units: 0, credits: 0 };
  const remaining = (through: number) => signal?.aborted ? 0 : through - now();
  async function wait(ms: number, through: number) {
    if (ms >= remaining(through)) throw new ProviderStop("deadline");
    if (ms > 0) await sleep(ms, undefined, { signal }).catch(() => { throw new ProviderStop("deadline"); });
  }
  async function send(through: number, path: string, body?: unknown, key?: string, authorize?: () => Promise<boolean>) {
    if (!apiKey) throw new ProviderStop("configuration");
    await wait(Math.max(0, nextAt - now()), through);
    if (authorize && !await authorize()) throw new ProviderStop("disabled");
    const timeLeft = remaining(through);
    if (timeLeft <= 0) throw new ProviderStop("deadline");
    try {
      const timeout = AbortSignal.timeout(Math.min(25_000, timeLeft));
      const response = await request(apiOrigin + path, { cache: "no-store", redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { "X-API-Key": apiKey, "content-type": "application/json", ...(key && { "Idempotency-Key": key }) },
        ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }) });
      const limit = Number(response.headers.get("x-ratelimit-limit")) || account?.rate_limits.minute.limit || 10;
      nextAt = now() + Math.ceil(60_000 / limit);
      if (response.headers.get("x-ratelimit-remaining") === "0")
        nextAt = Math.max(nextAt, Number(response.headers.get("x-ratelimit-reset")) * 1000 || 0);
      const bytes = await readLimitedBody(response, 8 * 1024 * 1024);
      if (!bytes?.length) throw new ProviderStop("inconclusive");
      return { response, result: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown };
    } catch (error) {
      if (error instanceof ProviderStop) throw error;
      throw new ProviderStop(signal?.aborted || error instanceof SyntaxError ? "inconclusive" : "timeout");
    }
  }
  const forTarget = (target: BookingTarget, through = deadline): ProviderCall => async (action, path, units, body, key, authorize) => {
    if (!budget.daily || !budget.monthly) throw new ProviderStop("budget");
    if (!account) {
      const { response, result } = await send(through, "/usage");
      const parsed = usage.safeParse(result);
      if (!response.ok || !parsed.success) throw new ProviderStop(response.status === 429 ? "rate-limit" : "configuration");
      account = parsed.data;
    }
    const cost = action === "book" ? 100 : action === "readback" ? 50 : units;
    const reserve = units ? budget.reserve * 50 : 0;
    for (let attempt = 0; ; attempt++) {
      await wait(Math.max(0, nextAt - now()), through);
      if (cost > 0 && account.api_credits.total_remaining * 50 < cost + reserve ||
        units && account.data_metering.search_units_used + units > account.data_metering.search_daily_limit)
        throw new ProviderStop("quota");
      const id = randomUUID();
      await database.transaction(async tx => {
        const enabled = admin ? (await verifiedRegionalTargets(tx, target.country)).some(t => t.id === target.id &&
          t.providerKey === target.providerKey && t.selectedAt === target.selectedAt && t.evidence === target.evidence && t.legLimit === target.legLimit)
          : await currentTarget(tx, target);
        if (!enabled) throw new ProviderStop("disabled");
        await tx.$executeRaw`INSERT IGNORE INTO AutomaticBudget (month) VALUES (${month})`;
        const [gate] = await tx.$queryRaw<{ pauseUntil: Date | null }[]>`SELECT pauseUntil FROM AutomaticBudget WHERE month=${month} FOR UPDATE`;
        if (gate?.pauseUntil && +gate.pauseUntil > now()) throw new ProviderStop("rate-limit");
        const [used] = await tx.$queryRaw<{ daily: number; monthly: number }[]>`
          SELECT SUM(IF(footballDay=${footballDay},cost,0)) AS daily,SUM(cost) AS monthly
          FROM AutomaticUsage WHERE footballDay BETWEEN ${new Date(month + "-01")} AND ${footballDay}`;
        if (cost > 0 && (Number(used?.daily ?? 0) + cost + reserve > budget.daily * 50 ||
          Number(used?.monthly ?? 0) + cost + reserve > budget.monthly * 50)) throw new ProviderStop("budget");
        await tx.automaticUsage.create({ data: { id, runId, footballDay, targetId: target.id,
          category: action, units, cost, reconciled: false } });
      }, { isolationLevel: "ReadCommitted" });
      let reply;
      try { reply = await send(through, path, body, key, authorize); }
      catch (error) {
        if (action === "book" || signal?.aborted || attempt >= 2) throw error;
        await wait(retryDelay(new Headers(), now(), attempt), through);
        continue;
      }
      const { response, result } = reply;
      const { billing, error } = metadata.safeParse(result).data ?? {};
      const actualUnits = billing?.units ?? (response.ok ? meteredUnits(units, result) : 0);
      const actual = billing?.price !== undefined ? Math.max(actualUnits, Math.ceil(50 * billing.price))
        : response.ok ? units ? actualUnits : cost : response.status >= 500 ? cost : 0;
      totals.units += actualUnits;
      totals.credits += actual / 50;
      account.api_credits.total_remaining = Math.max(0, account.api_credits.total_remaining - actual / 50);
      account.data_metering.search_units_used += actualUnits;
      const quota = /quota|exhausted|plan_required/u.test(error?.code ?? "");
      if (response.status === 429) nextAt = Math.max(nextAt, now() + retryDelay(response.headers, now(), attempt));
      await database.query(async tx => {
        await tx.automaticUsage.update({ where: { id }, data: { cost: actual, units: actualUnits, reconciled: billing !== undefined } });
        if (response.status === 429) await tx.automaticBudget.updateMany({
          where: { month, OR: [{ pauseUntil: null }, { pauseUntil: { lt: new Date(nextAt) } }] }, data: { pauseUntil: new Date(nextAt) },
        });
      });
      if (response.ok) return result;
      if (response.status === 409 && error?.code === "page_expired") throw new ProviderStop("page_expired");
      if (action === "book" && response.status >= 500) throw new ProviderStop("inconclusive");
      if (quota) throw new ProviderStop("quota");
      if (error?.code === "odds_changed" || error?.code === "games_not_bookable" || error?.code === "book_failed")
        throw new ProviderStop(error.code);
      if (response.status === 401 || response.status === 403 || error?.code === "book_unsupported") throw new ProviderStop("configuration");
      if (attempt >= 2 || action === "book" || response.status < 500 && response.status !== 429)
        throw new ProviderStop(response.status === 429 ? "rate-limit" : "inconclusive");
      await wait(retryDelay(response.headers, now(), attempt), through);
    }
  };
  return { forTarget, totals };
}
