import "server-only";

import { isCountry, markets, type Country } from "../../domain/payment-markets.ts";
import { randomUUID } from "node:crypto";
import { parsePlanFields, type PlanFields, type PlanUsage, type SubscriptionPlanView } from "../../domain/subscription-plans.ts";
import { auditTextErrors, writeOwnerAudit } from "../admin/audit.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma, SubscriptionPlan as PlanRow } from "../generated/prisma/client.ts";
import { decide, lockSettings } from "./settings.ts";

/**
 * Subscription plans: create, edit, deactivate, reactivate, reorder and permanently delete unused plans. Submissions,
 * access codes and automatic-renewal selections prevent deletion. Every change commits with its audit row.
 */
const transactionOptions = { isolationLevel: "ReadCommitted", timeout: 10_000 } as const;
type PlanErrors = Readonly<Partial<Record<string, string>>>;

export type PlanOutcome =
  | Readonly<{ status: "saved"; plans: readonly SubscriptionPlanView[] }>
  | Readonly<{ status: "invalid"; errors: PlanErrors }>
  | Readonly<{ status: "not-found" }>
  | Readonly<{ status: "in-use"; usage: PlanUsage }>;

export type PlanUsageOutcome = Readonly<{ status: "usage"; usage: PlanUsage }> | Readonly<{ status: "not-found" }>;

export function planView(row: PlanRow): SubscriptionPlanView {
  if (!isCountry(row.country) || markets[row.country].currency !== row.currency) throw new Error("Invalid plan currency");
  return Object.freeze({ id: row.id, country: row.country, currency: row.currency, name: row.name, durationDays: row.durationDays, priceUgx: row.priceUgx, active: row.active,
    sortOrder: row.sortOrder, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
}

/** The owner's order; equal positions (two plans added at once) fall back to creation time, then id. */
const listOrder = [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const satisfies Prisma.SubscriptionPlanOrderByWithRelationInput[];
const isPlanId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/u.test(value);

export function createPlansService(database: DatabaseRuntime, { now = Date.now }: { now?: () => number } = {}) {
  const duplicate = { status: "invalid", errors: { name: "This plan name already exists for the country." } } as const;
  const all = async (client: Pick<Prisma.TransactionClient, "subscriptionPlan">) =>
    (await client.subscriptionPlan.findMany({ orderBy: [...listOrder] })).map(planView);
  /** Locks one plan for the rest of the transaction; null when it does not exist. */
  const lockPlan = async (tx: Prisma.TransactionClient, id: string) => {
    const [found] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM SubscriptionPlan WHERE id = ${id} FOR UPDATE`;
    return found ? tx.subscriptionPlan.findUniqueOrThrow({ where: { id } }) : null;
  };
  const usageOf = async (client: Pick<Prisma.TransactionClient, "paymentSubmission" | "accessCode" | "memberAccount">, id: string): Promise<PlanUsage> => {
    const [payments, accessCodes, autoRenewals] = await Promise.all([
      client.paymentSubmission.count({ where: { planId: id } }),
      client.accessCode.count({ where: { planId: id } }),
      client.memberAccount.count({ where: { autoRenewPlanId: id } }),
    ]);
    return { payments, accessCodes, autoRenewals };
  };

  return Object.freeze({
    /** Every plan, active or not, in the owner's order. */
    list(): Promise<readonly SubscriptionPlanView[]> {
      return database.query(all);
    },

    async activeFor(country: Country): Promise<readonly SubscriptionPlanView[]> {
      return database.query(async tx => (await tx.subscriptionPlan.findMany({
        where: { active: true, country, currency: markets[country].currency }, orderBy: [...listOrder],
      })).map(planView));
    },

    /** Confirmation preview only; deletion rechecks these references under the plan's exclusive lock. */
    async usage(id: unknown): Promise<PlanUsageOutcome> {
      if (!isPlanId(id)) return { status: "not-found" };
      return database.query<PlanUsageOutcome>(async (client) => {
        if (!await client.subscriptionPlan.findUnique({ where: { id }, select: { id: true } })) return { status: "not-found" };
        return { status: "usage", usage: await usageOf(client, id) };
      });
    },

    /** Permanent deletion never cascades through a member's payment, access or renewal history. */
    async remove(actor: string, id: unknown, confirmed: unknown): Promise<PlanOutcome> {
      if (!isPlanId(id)) return { status: "not-found" };
      if (confirmed !== true) return { status: "invalid", errors: { confirmation: "Confirm permanently deleting this plan." } };
      const at = new Date(now());
      return decide<PlanOutcome>(database, async (tx, rollback) => {
        await lockSettings(tx, actor, at);
        // Foreign-key writers require a shared parent lock, so no new reference can arrive between the count and delete.
        const plan = await lockPlan(tx, id);
        if (!plan) return rollback({ status: "not-found" });
        const usage = await usageOf(tx, id);
        if (usage.payments || usage.accessCodes || usage.autoRenewals) return rollback({ status: "in-use", usage });
        await tx.subscriptionPlan.delete({ where: { id } });
        await writeOwnerAudit(tx, { at, actor, action: "plan_deleted", targetType: "plan", targetId: id,
          details: { country: plan.country, currency: plan.currency, name: plan.name, durationDays: plan.durationDays, priceUgx: plan.priceUgx, active: plan.active } });
        return { status: "saved", plans: await all(tx) };
      });
    },

    /** A new active plan at the end of the order. */
    async create(actor: string, input: unknown): Promise<PlanOutcome> {
      const parsed = parsePlanFields(input);
      if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
      const fields = parsed.fields as PlanFields;
      const unsafe = auditTextErrors(fields);
      if (unsafe) return { status: "invalid", errors: unsafe };
      const at = new Date(now());
      return database.transaction(async (tx): Promise<PlanOutcome> => {
        await lockSettings(tx, actor, at);
        if (await tx.subscriptionPlan.findFirst({ where: { country: fields.country ?? "UG", name: fields.name } })) return duplicate;
        const { _max } = await tx.subscriptionPlan.aggregate({ _max: { sortOrder: true } });
        const plan = await tx.subscriptionPlan.create({ data: { id: randomUUID(), ...fields, active: true,
          sortOrder: (_max.sortOrder ?? -1) + 1, createdAt: at, updatedAt: at } });
        await writeOwnerAudit(tx, { at, actor, action: "plan_created", targetType: "plan", targetId: plan.id,
          details: { country: plan.country, currency: plan.currency, name: plan.name, durationDays: plan.durationDays, priceUgx: plan.priceUgx } });
        return { status: "saved", plans: await all(tx) };
      }, transactionOptions);
    },

    /** Changes a plan's name, days or price. Codes and submissions keep the values they were created with. */
    async edit(actor: string, id: unknown, input: unknown): Promise<PlanOutcome> {
      if (!isPlanId(id)) return { status: "not-found" };
      const parsed = parsePlanFields(input, { partial: true });
      if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
      const unsafe = auditTextErrors(parsed.fields);
      if (unsafe) return { status: "invalid", errors: unsafe };
      const at = new Date(now());
      return database.transaction(async (tx): Promise<PlanOutcome> => {
        await lockSettings(tx, actor, at);
        const plan = await lockPlan(tx, id);
        if (!plan) return { status: "not-found" };
        const country = parsed.fields.country ?? plan.country, name = parsed.fields.name ?? plan.name;
        if (plan.country !== "UG" && parsed.fields.priceUgx !== undefined && !parsed.fields.country)
          return { status: "invalid", errors: { country: "Include the local currency and price." } };
        if (country !== plan.country) {
          const usage = await usageOf(tx, id);
          if (usage.payments || usage.accessCodes || usage.autoRenewals)
            return { status: "invalid", errors: { country: "Create a new plan for another country. This one has history." } };
        }
        if ((name !== plan.name || country !== plan.country) && await tx.subscriptionPlan.findFirst({ where: { country, name, id: { not: id } } }))
          return duplicate;
        const changed = (Object.keys(parsed.fields) as (keyof PlanFields)[]).filter((key) => parsed.fields[key] !== plan[key]);
        if (changed.length === 0) return { status: "saved", plans: await all(tx) };
        await tx.subscriptionPlan.update({ where: { id }, data: { ...parsed.fields, updatedAt: at } });
        await writeOwnerAudit(tx, { at, actor, action: "plan_updated", targetType: "plan", targetId: id,
          details: { changes: Object.fromEntries(changed.map((key) => [key, { from: plan[key], to: parsed.fields[key] }])) } });
        return { status: "saved", plans: await all(tx) };
      }, transactionOptions);
    },

    /** Deactivates a plan for future purchases or makes it available again. */
    async setActive(actor: string, id: unknown, active: boolean): Promise<PlanOutcome> {
      if (!isPlanId(id)) return { status: "not-found" };
      const at = new Date(now());
      return decide<PlanOutcome>(database, async (tx, rollback) => {
        // Serialize with checkout quotes and confirmations before changing plan availability.
        await lockSettings(tx, actor, at);
        const plan = await lockPlan(tx, id);
        if (!plan) return rollback({ status: "not-found" });
        if (plan.active === active) return rollback({ status: "saved", plans: await all(tx) });
        await tx.subscriptionPlan.update({ where: { id }, data: { active, updatedAt: at } });
        await writeOwnerAudit(tx, { at, actor, action: active ? "plan_activated" : "plan_deactivated", targetType: "plan", targetId: id,
          details: { name: plan.name } });
        return { status: "saved", plans: await all(tx) };
      });
    },

    /** Sets the order shown on Get access (the first active plan is preselected). `ids` must name every plan exactly once. */
    async reorder(actor: string, ids: unknown): Promise<PlanOutcome> {
      if (!Array.isArray(ids) || !ids.every(isPlanId) || new Set(ids).size !== ids.length) {
        return { status: "invalid", errors: { order: "Send every plan once, in the new order." } };
      }
      const at = new Date(now());
      return database.transaction(async (tx): Promise<PlanOutcome> => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM SubscriptionPlan ORDER BY id FOR UPDATE`;
        const known = new Set(locked.map(({ id }) => id));
        if (known.size !== ids.length || !ids.every((id) => known.has(id))) {
          return { status: "invalid", errors: { order: "The plans changed meanwhile. Reload the page and try again." } };
        }
        const before = (await all(tx)).map(({ id }) => id);
        if (before.every((id, index) => id === ids[index])) return { status: "saved", plans: await all(tx) };
        for (const [index, id] of ids.entries()) await tx.subscriptionPlan.update({ where: { id }, data: { sortOrder: index, updatedAt: at } });
        await writeOwnerAudit(tx, { at, actor, action: "plans_reordered", targetType: "plan", targetId: "order", details: { from: before, to: ids } });
        return { status: "saved", plans: await all(tx) };
      }, transactionOptions);
    },
  });
}
export type PlansService = ReturnType<typeof createPlansService>;

const processState = globalThis as typeof globalThis & { goalHintSubscriptionPlans?: WeakMap<DatabaseRuntime, PlansService> };

export function plansServiceFor(database: DatabaseRuntime): PlansService {
  const services = processState.goalHintSubscriptionPlans ??= new WeakMap();
  let service = services.get(database);
  if (!service) { service = createPlansService(database); services.set(database, service); }
  return service;
}
