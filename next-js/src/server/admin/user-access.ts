import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { codeStatus, subscriptionDayMs } from "../../domain/subscription-period.ts";
import { offeredTrialDays } from "../../domain/subscription-summary.ts";
import type { UserAccessHistory, UserAccessHistoryRow, UserAccessPeriod, UserAccessReset, UserAccessSummary, UserTrialAccess } from "../../domain/user-access.ts";
import type { MemberAccount, Prisma } from "../generated/prisma/client.ts";
import { json } from "../http/private-http.ts";
import { accessCodeTransaction, createAccessCodes, lockMemberAccount, nextManualAccessAfter, revokeAccessPeriod } from "../members/access-codes.ts";
import { isMemberAdminPhone } from "../members/member-admin.ts";
import type { AdminContext } from "./admin-http.ts";
import { auditTextErrors, writeOwnerAudit } from "./audit.ts";
import { codeAnswer, invalidAction, storageUnavailable } from "./codes-http.ts";

const previewLimit = 100;
const queueLimit = 5;
const historyPageSize = 15;
const maximumDays = 366;
const accessEventActions = ["code_revoked", "code_extended", "code_reissued", "trial_sent", "trial_dismissed", "trial_activated",
  "trial_forfeited", "trial_converted", "trial_override_changed", "user_access_reset"];
const periodSelect = {
  id: true, accountId: true, reference: true, planName: true, source: true, durationDays: true, extensionDays: true,
  startsAt: true, endsAt: true, createdAt: true, revokedAt: true, amountReceivedUgx: true, paymentSubmissionId: true,
} satisfies Prisma.AccessCodeSelect;
export const userAccessAccountSelect = {
  id: true, phone: true, blockedAt: true, erasedAt: true, createdAt: true, phoneVerifiedAt: true, memberAdmittedAt: true,
  passwordHash: true, trialEligibleAt: true, trialForfeitedAt: true, trialOverrideDays: true,
} satisfies Prisma.MemberAccountSelect;
type Period = Prisma.AccessCodeGetPayload<{ select: typeof periodSelect }>;
type TrialAccount = Prisma.MemberAccountGetPayload<{ select: typeof userAccessAccountSelect }>;
type AccessPolicy = Readonly<{ paywallMode: string; trialDays: number }> | null;
const policy = (tx: Prisma.TransactionClient) => tx.subscriptionSettings.findUnique({ where: { id: 1 }, select: { paywallMode: true, trialDays: true } });
const readTrial = (tx: Prisma.TransactionClient, accountId: string) => tx.accessCode.findFirst({ where: { accountId, source: "trial" },
  orderBy: [{ startsAt: "asc" }, { id: "asc" }], select: periodSelect });
const active = (accountId: string, at: Date) => ({ accountId, revokedAt: null, endsAt: { gt: at } });
const fingerprint = (...facts: unknown[]) => createHash("sha256").update(JSON.stringify(facts)).digest("hex");

function sourceLabel(row: Period): string {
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
  return { id, accountId, reference: `C-${row.reference}`, phone, planName, source, sourceLabel: sourceLabel(row),
    durationDays: Math.ceil((+endsAt - +startsAt) / subscriptionDayMs), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
    createdAt: createdAt.toISOString(), status: codeStatus(row, at), daysLeft: Math.max(0, Math.ceil((+endsAt - Math.max(+at, +startsAt)) / subscriptionDayMs)) };
}

function canManage(account: Pick<MemberAccount, "phone" | "blockedAt" | "erasedAt">) {
  return !!account.phone && !account.blockedAt && !account.erasedAt;
}

function trialView(account: TrialAccount, trial: Period | null, settings: AccessPolicy, at: Date): UserTrialAccess {
  const overrideDays = account.trialOverrideDays ?? null;
  const days = offeredTrialDays(settings, overrideDays);
  const startsAt = trial?.startsAt ?? account.createdAt;
  const endsAt = trial?.endsAt ?? (days > 0 ? new Date(+startsAt + days * subscriptionDayMs) : null);
  const eligible = !!account.trialEligibleAt && !account.trialForfeitedAt && !!account.phoneVerifiedAt && !!account.passwordHash
    && !account.memberAdmittedAt;
  const activeTrial = !!trial && !trial.revokedAt && trial.startsAt <= at && trial.endsAt > at;
  const canAdjust = canManage(account) && !isMemberAdminPhone(account.phone) && (trial ? activeTrial : eligible);
  let state: UserTrialAccess["state"] = "ineligible";
  if (trial) state = activeTrial ? "active" : overrideDays === -1 ? "disabled" : "expired";
  else if (account.trialForfeitedAt) state = "forfeited";
  else if (eligible) state = days === 0 ? "disabled" : endsAt && endsAt <= at ? "expired" : "available";
  return { state, canAdjust, startsAt: startsAt.toISOString(), endsAt: endsAt?.toISOString() ?? null,
    days: trial ? Math.ceil((+trial.endsAt - +startsAt) / subscriptionDayMs) : days, overrideDays,
    version: fingerprint(account.id, overrideDays, account.trialEligibleAt, account.trialForfeitedAt, trial?.id, trial?.startsAt,
      trial?.endsAt, trial?.revokedAt, trial?.extensionDays, settings?.paywallMode, settings?.trialDays) };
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
  return { asOf: at.toISOString(), paidAccess: settings?.paywallMode === "on" ? "on" : "off",
    ...(current ? { current: periodView(current, account.phone, at) } : {}),
    queued: queued.slice(0, queueLimit).map(row => periodView(row, account.phone, at)), queuedMore: queued.length > queueLimit,
    grantAfter, canManage: canManage(account), trial: trialView(account, trial, settings, at) };
}

const uuid = z.uuid().transform(value => value.toLowerCase());
const reason = z.string().trim().min(1).max(200).refine(value => !auditTextErrors({ reason: value }));
const version = z.string().regex(/^[0-9a-f]{64}$/u);
const instant = z.string().length(24).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
const historyCursor = z.discriminatedUnion("kind", [z.object({ kind: z.literal("period"), at: instant, id: uuid }),
  z.object({ kind: z.literal("event"), at: instant, id: z.string().refine(value => /^[1-9]\d{0,19}$/u.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n) })]);
const grantInput = z.strictObject({ action: z.literal("grant-access"), reason, days: z.int().min(1).max(maximumDays),
  confirmed: z.literal(true), planId: uuid.optional(), requestId: uuid, after: instant.nullable() });
const trialInput = z.strictObject({ action: z.literal("adjust-trial"), reason, days: z.int().min(-1).max(maximumDays), confirmed: z.literal(true), version });
const resetInput = z.strictObject({ action: z.literal("reset-access"), reason, confirmed: z.literal(true), version });
const extendInput = z.strictObject({ action: z.literal("extend-access-period"), id: uuid, days: z.int().min(1).max(60) });
const revokeInput = z.strictObject({ action: z.literal("revoke-access-period"), id: uuid, reason: reason.pipe(z.string().max(32)) });
const decision = z.discriminatedUnion("action", [grantInput, trialInput, resetInput, extendInput, revokeInput]);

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
    ...events.map(row => {
      const details = row.details && typeof row.details === "object" && !Array.isArray(row.details) ? row.details : {};
      return { kind: "event" as const, id: String(row.id), at: row.at.toISOString(), action: row.action, actor: row.actor,
        reason: typeof details.reason === "string" ? details.reason : null,
        ...(typeof details.startsAt === "string" && instant.safeParse(details.startsAt).success ? { startsAt: details.startsAt } : {}),
        ...(typeof details.endsAt === "string" && instant.safeParse(details.endsAt).success ? { endsAt: details.endsAt } : {}),
        ...(typeof details.days === "number" ? { days: details.days } : {}) };
    }),
  ].sort(historyOrder);
  const page = rows.slice(0, historyPageSize);
  const last = rows.length > historyPageSize ? page.at(-1) : null;
  return { rows: page, next: last ? { kind: last.kind, id: last.id, at: last.at } : null };
}

async function cappedTrialEnd(tx: Prisma.TransactionClient, trial: Period, end: Date, at: Date, revoking: readonly string[] = []): Promise<Date> {
  if (end <= trial.endsAt) return end;
  const overlaps = await tx.accessCode.findFirst({ where: { ...active(trial.accountId, at), id: { notIn: [trial.id, ...revoking] },
    endsAt: { gt: trial.endsAt }, startsAt: { lt: end } }, orderBy: [{ startsAt: "asc" }, { id: "asc" }], select: { startsAt: true } });
  return overlaps ? new Date(Math.max(+trial.endsAt, +overlaps.startsAt)) : end;
}

async function readReset(tx: Prisma.TransactionClient, account: TrialAccount, at: Date) {
  const [grants, trial] = await Promise.all([
    tx.accessCode.findMany({ where: { ...active(account.id, at), source: "manual", amountReceivedUgx: 0, paymentSubmissionId: null },
      orderBy: [{ endsAt: "asc" }, { id: "asc" }], take: previewLimit + 1, select: periodSelect }),
    readTrial(tx, account.id),
  ]);
  const overrideDays = account.trialOverrideDays ?? null;
  const originalEnd = trial && overrideDays !== null && codeStatus(trial, at) === "active" ?
    new Date(Math.max(+at, +trial.startsAt + (trial.durationDays + trial.extensionDays) * subscriptionDayMs)) : null;
  const trialEnd = trial && originalEnd ? await cappedTrialEnd(tx, trial, originalEnd, at, grants.map(grant => grant.id)) : null;
  const tooMany = grants.length > previewLimit;
  const preview: UserAccessReset = { overrideDays, trialEndAfterReset: trialEnd?.toISOString() ?? null, tooMany,
    grants: grants.slice(0, previewLimit).map(row => periodView(row, account.phone, at)),
    version: fingerprint(account.id, overrideDays, trial?.endsAt, trial?.revokedAt, grants.map(row => [row.id, row.startsAt, row.endsAt]),
      tooMany, trialEnd && +trialEnd === +at ? "end-now" : trialEnd) };
  return { preview, grants, trial, trialEnd };
}

export async function handleUserAccessHistory({ request, services }: AdminContext, accountId: string): Promise<Response> {
  if (!services.database) return storageUnavailable();
  const query = new URL(request.url).searchParams;
  const hasCursor = query.has("kind") || query.has("at") || query.has("id");
  const parsed = hasCursor ? historyCursor.safeParse({ kind: query.get("kind"), at: query.get("at"), id: query.get("id") }) : null;
  if (parsed && !parsed.success || query.has("view") && query.get("view") !== "reset" || hasCursor && query.has("view")) return invalidAction();
  try {
    return await services.database.query(async tx => {
      const account = await tx.memberAccount.findUnique({ where: { id: accountId }, select: userAccessAccountSelect });
      if (!account) return json({ message: "This user could not be found." }, 404);
      const at = new Date();
      if (query.get("view") === "reset") {
        if (!canManage(account)) return json({ message: "This account cannot be changed." }, 409);
        return json({ preview: (await readReset(tx, account, at)).preview });
      }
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
  if (input.action === "grant-access") return codeAnswer(await codes.manual({ accountId, requestId: input.requestId, note: input.reason,
    amountReceivedUgx: 0, durationDays: input.days, ...(input.planId ? { planId: input.planId } : {}), freeGrant: { after: input.after } }, actor));
  if (input.action === "extend-access-period") return codeAnswer(await codes.extend(input.id, input.days, actor, accountId));
  if (input.action === "revoke-access-period") return codeAnswer(await codes.revoke(input.id, input.reason, actor, accountId));

  return await accessCodeTransaction(database, async (tx, rollback) => {
    const account = await lockMemberAccount(tx, accountId), at = new Date();
    if (!account || !canManage(account)) return rollback(json({ message: "This account cannot be changed." }, 409));
    if (input.action === "adjust-trial") {
      const [trial, settings] = await Promise.all([readTrial(tx, accountId), policy(tx)]);
      const prior = trialView(account, trial, settings, at);
      if (!prior.canAdjust || prior.version !== input.version) return rollback(json({ message: "Trial eligibility changed. Refresh the account before trying again." }, 409));
      if (input.days === prior.overrideDays) return rollback(json({ status: "saved" }));
      const endsAt = trial ? new Date(Math.max(+at, +trial.startsAt + Math.max(0, input.days) * subscriptionDayMs)) : null;
      if (trial && endsAt && +await cappedTrialEnd(tx, trial, endsAt, at) !== +endsAt) {
        return rollback(json({ message: "Choose an earlier trial end to preserve existing access periods." }, 409));
      }
      await tx.memberAccount.update({ where: { id: accountId }, data: { trialOverrideDays: input.days } });
      if (trial && endsAt) await tx.accessCode.update({ where: { id: trial.id }, data: { endsAt } });
      await writeOwnerAudit(tx, { at, actor, action: "trial_override_changed", accountId, targetType: trial ? "access-code" : "member",
        targetId: trial?.id ?? accountId, details: { reason: input.reason, previousDays: prior.overrideDays, days: input.days,
          ...(trial && endsAt ? { startsAt: trial.startsAt, previousEndsAt: trial.endsAt, endsAt } : {}) } });
    } else {
      const { preview, grants, trial, trialEnd } = await readReset(tx, account, at);
      if (preview.version !== input.version) return rollback(json({ message: "The settings changed. Reopen the preview before confirming." }, 409));
      if (preview.tooMany) return rollback(json({ message: "Review individual grants before resetting this account." }, 409));
      if (preview.overrideDays === null && !grants.length) return rollback(json({ status: "saved" }));
      for (const grant of grants) await revokeAccessPeriod(tx, grant, "access-settings-reset", actor, at);
      if (preview.overrideDays !== null) await tx.memberAccount.update({ where: { id: accountId }, data: { trialOverrideDays: null } });
      if (trial && trialEnd && +trialEnd !== +trial.endsAt) await tx.accessCode.update({ where: { id: trial.id }, data: { endsAt: trialEnd } });
      await writeOwnerAudit(tx, { at, actor, action: "user_access_reset", accountId, targetType: "member", targetId: accountId,
        details: { reason: input.reason, overrideDays: preview.overrideDays, grantsRevoked: grants.length,
          ...(trial && trialEnd ? { startsAt: trial.startsAt, previousEndsAt: trial.endsAt, endsAt: trialEnd } : {}) } });
    }
    return json({ status: "saved" });
  });
}
