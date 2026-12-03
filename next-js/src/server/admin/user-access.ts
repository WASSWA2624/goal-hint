import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { codeStatus, subscriptionDayMs } from "../../domain/subscription-period.ts";
import { effectivePaywallMode } from "../../domain/subscription-settings.ts";
import { offeredTrialDays } from "../../domain/subscription-summary.ts";
import { maximumStoredTrialDays, trialEndTime, trialOperations, type UserAccessHistory, type UserAccessHistoryRow,
  type UserAccessPeriod, type UserAccessSummary, type UserTrialAccess } from "../../domain/user-access.ts";
import type { MemberAccount, Prisma } from "../generated/prisma/client.ts";
import { json } from "../http/private-http.ts";
import { accessCodeTransaction, createAccessCodes, createAccessPeriod, latestTrialOrder, lockMemberAccount,
  nextManualAccessAfter, revokeAccessPeriod, trialDurationFields } from "../members/access-codes.ts";
import { isMemberAdminPhone } from "../members/member-admin.ts";
import type { AdminContext } from "./admin-http.ts";
import { auditTextErrors, writeOwnerAudit } from "./audit.ts";
import { codeAnswer, invalidAction, storageUnavailable } from "./codes-http.ts";

const queueLimit = 5;
const historyPageSize = 15;
const maximumDays = 366;
const accessEventActions = ["code_revoked", "code_extended", "code_reissued", "trial_sent", "trial_dismissed", "trial_activated",
  "trial_forfeited", "trial_converted", "trial_override_changed", "paid_access_override_changed", "user_access_reset"];
const periodSelect = {
  id: true, accountId: true, reference: true, planName: true, source: true, durationDays: true, extensionDays: true,
  startsAt: true, endsAt: true, createdAt: true, revokedAt: true, amountReceivedUgx: true, paymentSubmissionId: true,
} satisfies Prisma.AccessCodeSelect;
export const userAccessAccountSelect = {
  id: true, phone: true, blockedAt: true, erasedAt: true, createdAt: true, phoneVerifiedAt: true, memberAdmittedAt: true,
  passwordHash: true, trialEligibleAt: true, trialForfeitedAt: true, trialOverrideDays: true, paidAccessOverride: true,
} satisfies Prisma.MemberAccountSelect;
type Period = Prisma.AccessCodeGetPayload<{ select: typeof periodSelect }>;
type TrialAccount = Prisma.MemberAccountGetPayload<{ select: typeof userAccessAccountSelect }>;
type AccessPolicy = Readonly<{ paywallMode: string; trialDays: number }> | null;
const policy = (tx: Prisma.TransactionClient) => tx.subscriptionSettings.findUnique({ where: { id: 1 }, select: { paywallMode: true, trialDays: true } });
const readTrial = (tx: Prisma.TransactionClient, accountId: string) => tx.accessCode.findFirst({ where: { accountId, source: "trial" },
  orderBy: [...latestTrialOrder], select: periodSelect });
const active = (accountId: string, at: Date) => ({ accountId, revokedAt: null, endsAt: { gt: at } });
const fingerprint = (...facts: unknown[]) => createHash("sha256").update(JSON.stringify(facts)).digest("hex");

export function periodSourceLabel(row: Pick<Period, "source" | "amountReceivedUgx" | "paymentSubmissionId">): string {
  switch (row.source) {
    case "trial": return "Free trial";
    case "referral": return "Referral time";
    case "manual": return row.amountReceivedUgx === 0 && !row.paymentSubmissionId ? "Administrator grant"
      : row.amountReceivedUgx || row.paymentSubmissionId ? "Paid subscription" : "Manual access";
    case "payment": case "credit": case "renewal": case "checkout": return "Paid subscription";
    case "number-change": return "Transferred access";
    default: return "Issued access";
  }
}

function periodView(row: Period, phone: string | null, at: Date): UserAccessPeriod {
  const { id, accountId, planName, source, startsAt, endsAt, createdAt } = row;
  return { id, accountId, reference: `C-${row.reference}`, phone, planName, source, sourceLabel: periodSourceLabel(row),
    durationDays: Math.ceil((+endsAt - +startsAt) / subscriptionDayMs), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
    createdAt: createdAt.toISOString(), status: codeStatus(row, at), daysLeft: Math.max(0, Math.ceil((+endsAt - Math.max(+at, +startsAt)) / subscriptionDayMs)) };
}

function canManage(account: Pick<MemberAccount, "phone" | "blockedAt" | "erasedAt">) {
  return !!account.phone && !account.blockedAt && !account.erasedAt;
}

function canManageMemberAccess(account: Pick<MemberAccount, "phone" | "blockedAt" | "erasedAt">) {
  return canManage(account) && !isMemberAdminPhone(account.phone);
}

function trialView(account: TrialAccount, trial: Period | null, settings: AccessPolicy, at: Date): UserTrialAccess {
  const overrideDays = account.trialOverrideDays ?? null;
  const mode = effectivePaywallMode(settings?.paywallMode, account.paidAccessOverride);
  const days = offeredTrialDays(settings, overrideDays, account.paidAccessOverride);
  const startsAt = trial?.startsAt ?? account.createdAt;
  const end = trialEndTime(+startsAt, days);
  const endsAt = trial?.endsAt ?? (end === null ? null : new Date(end));
  const eligible = !!account.trialEligibleAt && !account.trialForfeitedAt && !!account.phoneVerifiedAt && !!account.passwordHash
    && !account.memberAdmittedAt;
  const activeTrial = !!trial && !trial.revokedAt && trial.startsAt <= at && trial.endsAt > at;
  const allowed = canManageMemberAccess(account);
  const canAdjust = allowed && (trial ? !trial.revokedAt : eligible);
  const canRestart = allowed && mode === "on" && (!!trial || !!account.memberAdmittedAt || eligible);
  const canEnd = allowed && (!!trial || !!account.memberAdmittedAt || eligible);
  let state: UserTrialAccess["state"] = "ineligible";
  if (activeTrial) state = "active";
  else if (overrideDays !== null && overrideDays <= 0) state = "disabled";
  else if (trial) state = "expired";
  else if (account.trialForfeitedAt) state = "forfeited";
  else if (eligible) state = days === 0 ? "disabled" : endsAt && endsAt <= at ? "expired" : "available";
  return { state, canAdjust, canRestart, canEnd, startsAt: startsAt.toISOString(), endsAt: endsAt?.toISOString() ?? null,
    days: state === "disabled" ? 0 : trial ? Math.ceil((+trial.endsAt - +startsAt) / subscriptionDayMs) : eligible ? days : 0, overrideDays,
    version: fingerprint(account.id, overrideDays, account.trialEligibleAt, account.trialForfeitedAt, trial?.id, trial?.startsAt,
      trial?.endsAt, trial?.revokedAt, trial?.extensionDays, account.phoneVerifiedAt, account.memberAdmittedAt, !!account.passwordHash,
      mode, overrideDays === null ? days : null) };
}

export async function readUserAccessSummary(tx: Prisma.TransactionClient, account: TrialAccount, at: Date): Promise<UserAccessSummary> {
  const accountId = account.id;
  const [current, queued, grantAfter, trial, settings] = await Promise.all([
    tx.accessCode.findFirst({ where: { ...active(accountId, at), startsAt: { lte: at } },
      orderBy: [{ endsAt: "desc" }, { id: "desc" }], select: periodSelect }),
    tx.accessCode.findMany({ where: { ...active(accountId, at), startsAt: { gt: at } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }], take: queueLimit + 1, select: periodSelect }),
    nextManualAccessAfter(tx, accountId, at), readTrial(tx, accountId), policy(tx),
  ]);
  const globalPaidAccess = settings?.paywallMode === "on" ? "on" : "off";
  return { asOf: at.toISOString(), paidAccess: effectivePaywallMode(globalPaidAccess, account.paidAccessOverride), globalPaidAccess,
    paidAccessOverride: account.paidAccessOverride, canManagePaidAccessOverride: canManageMemberAccess(account),
    ...(current ? { current: periodView(current, account.phone, at) } : {}),
    queued: queued.slice(0, queueLimit).map(row => periodView(row, account.phone, at)), queuedMore: queued.length > queueLimit,
    grantAfter, canManage: canManage(account), trial: trialView(account, trial, settings, at) };
}

const uuid = z.uuid().transform(value => value.toLowerCase());
const shortReason = z.string().trim().max(200).refine(value => !auditTextErrors({ reason: value }));
const reason = shortReason.refine(value => value.length > 0);
const version = z.string().regex(/^[0-9a-f]{64}$/u);
const instant = z.string().length(24).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
const historyCursor = z.discriminatedUnion("kind", [z.object({ kind: z.literal("period"), at: instant, id: uuid }),
  z.object({ kind: z.literal("event"), at: instant, id: z.string().refine(value => /^[1-9]\d{0,19}$/u.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n) })]);
const grantInput = z.strictObject({ action: z.literal("grant-access"), reason: shortReason.optional(), days: z.int().min(1).max(maximumDays),
  confirmed: z.literal(true), planId: uuid.optional(), requestId: uuid, after: instant.nullable() });
const trialInput = z.strictObject({ action: z.literal("manage-trial"), operation: z.enum(trialOperations), reason,
  days: z.int().min(0).max(maximumStoredTrialDays), confirmed: z.literal(true), version, requestId: uuid })
  .refine(input => input.operation !== "end" || input.days === 0);
const extendInput = z.strictObject({ action: z.literal("extend-access-period"), id: uuid, days: z.int().min(1).max(60) });
const revokeInput = z.strictObject({ action: z.literal("revoke-access-period"), id: uuid, reason: reason.pipe(z.string().max(32)) });
const paidAccessInput = z.strictObject({ action: z.literal("set-paid-access-override"), enabled: z.boolean() });
const decision = z.discriminatedUnion("action", [grantInput, trialInput, extendInput, revokeInput, paidAccessInput]);

function historyOrder(a: UserAccessHistoryRow, b: UserAccessHistoryRow): number {
  if (a.at !== b.at) return b.at.localeCompare(a.at);
  if (a.kind !== b.kind) return a.kind === "event" ? -1 : 1;
  if (a.kind === "event" && a.id.length !== b.id.length) return b.id.length - a.id.length;
  return b.id.localeCompare(a.id);
}

async function readHistory(tx: Prisma.TransactionClient, account: { id: string; phone: string | null }, at: Date,
  cursor: z.infer<typeof historyCursor> | null): Promise<UserAccessHistory> {
  const date = cursor ? new Date(cursor.at) : null;
  const periodsBefore: Prisma.AccessCodeWhereInput = cursor?.kind === "period" && date
    ? { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: cursor.id } }] } : date ? { createdAt: { lte: date } } : {};
  const eventsBefore: Prisma.OwnerAuditEventWhereInput = cursor?.kind === "event" && date
    ? { OR: [{ at: { lt: date } }, { at: date, id: { lt: BigInt(cursor.id) } }] } : date ? { at: { lt: date } } : {};
  const [periods, events] = await Promise.all([
    tx.accessCode.findMany({ where: { accountId: account.id, ...periodsBefore }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: historyPageSize + 1, select: { ...periodSelect, createdBy: true, note: true } }),
    tx.ownerAuditEvent.findMany({ where: { accountId: account.id, action: { in: accessEventActions }, ...eventsBefore },
      orderBy: [{ at: "desc" }, { id: "desc" }], take: historyPageSize + 1,
      select: { id: true, at: true, actor: true, action: true, details: true } }),
  ]);
  const rows = [
    ...periods.map(row => ({ kind: "period" as const, id: row.id, at: row.createdAt.toISOString(), period: periodView(row, account.phone, at),
      actor: row.createdBy, reason: row.note })),
    ...events.map<UserAccessHistoryRow>(row => {
      const details = row.details && typeof row.details === "object" && !Array.isArray(row.details) ? row.details : {};
      return { kind: "event" as const, id: String(row.id), at: row.at.toISOString(), action: row.action, actor: row.actor,
        reason: typeof details.reason === "string" ? details.reason : null,
        ...(typeof details.startsAt === "string" && instant.safeParse(details.startsAt).success ? { startsAt: details.startsAt } : {}),
        ...(typeof details.endsAt === "string" && instant.safeParse(details.endsAt).success ? { endsAt: details.endsAt } : {}),
        ...(typeof details.days === "number" ? { days: details.days } : {}),
        ...(details.operation === "adjust" || details.operation === "restart" || details.operation === "end"
          ? { trialOperation: details.operation } : {}) };
    }),
  ].sort(historyOrder);
  const page = rows.slice(0, historyPageSize);
  const last = rows.length > historyPageSize ? page.at(-1) : null;
  return { rows: page, next: last ? { kind: last.kind, id: last.id, at: last.at } : null };
}

export async function handleUserAccessHistory({ request, services }: AdminContext, accountId: string): Promise<Response> {
  if (!services.database) return storageUnavailable();
  const query = new URL(request.url).searchParams;
  const hasCursor = query.has("kind") || query.has("at") || query.has("id");
  const parsed = hasCursor ? historyCursor.safeParse({ kind: query.get("kind"), at: query.get("at"), id: query.get("id") }) : null;
  if (parsed && !parsed.success || query.has("view")) return invalidAction();
  try {
    return await services.database.query(async tx => {
      const account = await tx.memberAccount.findUnique({ where: { id: accountId }, select: userAccessAccountSelect });
      if (!account) return json({ message: "This user could not be found." }, 404);
      const at = new Date();
      return json(await readHistory(tx, account, at, parsed?.data ?? null));
    });
  } catch { return storageUnavailable(); }
}

export async function handleUserAccessAction({ services, owner }: AdminContext, accountId: string, body: Record<string, unknown>): Promise<Response> {
  if (!services.database) return storageUnavailable();
  const parsed = decision.safeParse(body);
  if (!parsed.success) return invalidAction();
  const input = parsed.data, actor = owner.username, database = services.database;
  const codes = createAccessCodes({ database, config: services.config });
  if (input.action === "grant-access") return codeAnswer(await codes.manual({ accountId, requestId: input.requestId, note: input.reason ?? "",
    amountReceivedUgx: 0, durationDays: input.days, ...(input.planId ? { planId: input.planId } : {}), freeGrant: { after: input.after } }, actor));
  if (input.action === "extend-access-period") return codeAnswer(await codes.extend(input.id, input.days, actor, accountId));
  if (input.action === "revoke-access-period") return codeAnswer(await codes.revoke(input.id, input.reason, actor, accountId));

  return await accessCodeTransaction(database, async (tx, rollback) => {
    const account = await lockMemberAccount(tx, accountId), at = new Date();
    if (!account || !canManage(account)) return rollback(json({ message: "This account cannot be changed." }, 409));
    if (input.action === "set-paid-access-override") {
      if (!canManageMemberAccess(account)) return rollback(json({ message: "Paid Access overrides apply to member accounts." }, 409));
      if (account.paidAccessOverride === input.enabled) return json({ status: "saved", access: await readUserAccessSummary(tx, account, at) });
      const updated = await tx.memberAccount.update({ where: { id: accountId }, data: { paidAccessOverride: input.enabled },
        select: userAccessAccountSelect });
      await writeOwnerAudit(tx, { at, actor, action: "paid_access_override_changed", accountId, targetType: "member", targetId: accountId,
        details: { from: account.paidAccessOverride, to: input.enabled } });
      return json({ status: "saved", access: await readUserAccessSummary(tx, updated, at) });
    }
    const requestFingerprint = fingerprint(input.version, input.operation, input.days, input.reason);
    const saved = await tx.ownerAuditEvent.findFirst({ where: { accountId, actor, action: "trial_override_changed", targetId: input.requestId },
      select: { details: true } });
    if (saved) return saved.details && typeof saved.details === "object" && "fingerprint" in saved.details
        && saved.details.fingerprint === requestFingerprint ? json({ status: "saved" })
      : rollback(json({ message: "This request was already used. Review the trial before submitting again." }, 409));

    const [trial, settings] = await Promise.all([readTrial(tx, accountId), policy(tx)]);
    const prior = trialView(account, trial, settings, at);
    const operation = input.days === 0 ? "end" : input.operation;
    const allowed = operation === "end" ? prior.canEnd : operation === "restart" ? prior.canRestart : prior.canAdjust;
    if (!allowed || prior.version !== input.version) return rollback(json({ message: "Trial eligibility changed. Refresh the account before trying again." }, 409));
    const startsAt = operation === "restart" ? at : trial?.startsAt ?? account.createdAt;
    const end = operation === "end" ? null : trialEndTime(+startsAt, input.days);
    if (end === null && operation !== "end") return rollback(json({ message: "Enter a supported whole trial duration." }, 400));
    const endsAt = end === null ? (trial ? new Date(Math.min(+trial.endsAt, +at)) : at) : new Date(end);
    const addedFrom = operation === "adjust" && trial ? trial.endsAt : startsAt;
    if (operation !== "end" && endsAt > addedFrom && await tx.accessCode.findFirst({ where: {
      accountId, revokedAt: null, source: { not: "trial" }, startsAt: { lt: endsAt }, endsAt: { gt: addedFrom },
    }, select: { id: true } })) {
      return rollback(json({ message: "Choose a trial end that does not overlap another access period." }, 409));
    }
    if (operation === "restart" && trial && at < trial.startsAt) {
      return rollback(json({ message: "The existing trial has a future start. Refresh the account before restarting." }, 409));
    }

    const liveTrial = trial && !trial.revokedAt && trial.endsAt > at;
    if (liveTrial && (operation === "restart" || operation === "end" && at <= trial.startsAt))
      await revokeAccessPeriod(tx, trial, operation === "restart" ? "trial-restarted" : "trial-ended", actor, at);
    if (liveTrial && operation === "end" && at > trial.startsAt)
      await tx.accessCode.update({ where: { id: trial.id }, data: { endsAt } });
    const duration = input.days > 0 ? trialDurationFields(input.days) : null;
    let trialId = trial?.id ?? null;
    if (operation === "adjust" && trial && duration) {
      await tx.accessCode.update({ where: { id: trial.id }, data: { durationDays: duration.durationDays, extensionDays: duration.extensionDays, endsAt } });
    } else if (operation === "restart" && duration) {
      trialId = (await createAccessPeriod(tx, account, { source: "trial", planName: "Free trial",
        ...duration, priceUgx: 0, amountReceivedUgx: 0 }, actor, at, { managedTrialStart: at })).id;
    }
    await tx.memberAccount.update({ where: { id: accountId }, data: { trialOverrideDays: input.days } });
    await writeOwnerAudit(tx, { at, actor, action: "trial_override_changed", accountId, targetType: "member",
      targetId: input.requestId, details: { reason: input.reason, fingerprint: requestFingerprint, operation, trialId,
        previousDays: prior.overrideDays, days: input.days, startsAt, previousEndsAt: trial?.endsAt ?? null, endsAt } });
    return json({ status: "saved" });
  });
}
