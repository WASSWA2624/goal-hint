import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { normalizePhone } from "@/domain/phone";
import type { Country } from "@/domain/payment-markets";
import { codeStatus } from "@/domain/subscription-period";
import { defaultSubscriptionSettings } from "@/domain/subscription-settings";
import type { OwnerAccount, OwnerCode } from "@/domain/owner-members";
import type { AnalyticsServices } from "@/server/analytics/analytics-http";
import type { MemberPasswordResetRequest } from "@/server/generated/prisma/client";
import { memberTokenHash } from "@/server/members/member-sessions";
import { fixturePaymentProof } from "./payment-proof";
import { fixtureUserAccessGroups, fixtureUserDirectory, fixtureUserDirectoryCount, fixtureUserExport,
  type UserAccessFixtureGroup, type UserDirectoryFixtureQuery } from "./user-directory-query";

export const fixtureAdminToken = "z".repeat(43), fixtureAdminPassword = "Synthetic owner fixture password", fixtureAdminPhone = "256700000991";
const fixtureKey = (purpose: string, value: string) => createHmac("sha256", "synthetic-owner-fixture-key").update(`${purpose}\0${value}`).digest("hex");

export const planId = "00000000-0000-4000-8000-000000000001";
export const accountId = "00000000-0000-4000-8000-000000000100";
export const paymentId = "00000000-0000-4000-8000-000000000200";
export const passwordRequestId = "00000000-0000-4000-8000-000000000601";
export const fixtureAuditSessionHash = "f".repeat(64);
const at = new Date("2026-10-19T09:00:00Z"), end = new Date("2026-10-26T09:00:00Z");
export const fixturePlan = { id: planId, country: "UG" as Country, currency: "UGX", name: "Weekly", durationDays: 7, priceUgx: 5000, active: true, sortOrder: 0, createdAt: at, updatedAt: at };
export const fixturePaymentPlans = [fixturePlan,
  { ...fixturePlan, id: "00000000-0000-4000-8000-000000000002", name: "Daily", durationDays: 1, priceUgx: 1000, sortOrder: 1 },
  { ...fixturePlan, id: "00000000-0000-4000-8000-000000000003", name: "Monthly", durationDays: 30, priceUgx: 15000, sortOrder: 2 }];
type FixturePlan = typeof fixturePlan;
export type FixtureAccount = { id: string; phone: string | null; blockedAt: Date | null; blockedReason: string | null;
  ownerNote: string | null; erasedAt: Date | null; lastSignInAt: Date; trialRequestedAt: Date | null;
  trialDismissedAt: Date | null; autoRenewPlanId?: string | null; paidAccessOverride?: boolean };
export type FixtureCode = { id: string; accountId: string; reference: string; planName: string; durationDays: number;
  extensionDays: number; startsAt: Date; endsAt: Date; revokedAt: Date | null; source: string; createdAt: Date; paymentSubmissionId?: string; planId?: string | null };
type FixtureDevice = { tokenHash: string; accountId: string; createdAt: Date; lastSeenAt: Date; expiresAt: Date; unlocked: boolean };
type FixtureReceiptClaim = { amountUgx: number; payerPhone: string; paidAt: Date; original: null;
  receipt: { amountUgx: number | null; senderPhone: string | null; receivedAt: Date | null; verifiedAt: Date | null; allocatedSubmissionId: string | null } };
type FixturePayment = { id: string; reference: string; accountId: string; payerPhone: string | null; claimedNetwork: string;
  claimedTxnRef: string | null; claimedTxnKey: string | null; claimedAmountUgx: number; amountReceivedUgx: number | null; planId: string;
  planName: string; durationDays: number; priceUgx: number; submittedAt: Date; status: string; imageSha256: string | null;
  screenshot: { submissionId: string } | null; transactionRef: string | null; approvedTxnKey?: string | null; network?: string | null;
  rejectReason?: string | null; rejectText?: string | null; workflowVersion?: number; receiptClaims?: FixtureReceiptClaim[] };
type FixtureAudit = { id: bigint; at: Date; actor: string; action: string; accountId: string | null;
  targetType: string; targetId: string; details: Record<string, unknown> };
/** An account-update SMS outbox row: delivery state only, never the number or the message text. */
type FixtureNotice = { id: string; accountId: string; targetType: string; decision: string; targetId: string; status: string; attemptId: string | null;
  createdAt: Date; startedAt: Date | null; finishedAt: Date | null };
export type FixtureState = { accounts: FixtureAccount[]; codes: FixtureCode[]; devices: FixtureDevice[];
  plans: FixturePlan[]; payments: FixturePayment[]; audits: FixtureAudit[]; counter: number; paymentsExpanded?: boolean; paymentsQueueExpanded?: boolean;
  passwordRequests: MemberPasswordResetRequest[]; movedAccountIds?: string[]; notices?: FixtureNotice[];
  userFailure?: "list" | "detail" | null };
const fixtureGlobal = globalThis as typeof globalThis & { goalHintOwnerFixture?: FixtureState; goalHintAnalytics?: Promise<AnalyticsServices>;
  goalHintOwnerServices?: Map<boolean, AnalyticsServices> };

function initialAudits(codeId: string): FixtureAudit[] {
  const administrator = "member-admin:00000000-0000-4000-8000-000000000991", other = "00000000-0000-4000-8000-000000000102";
  const event = (id: number, instant: string, action: string, actor: string, account: string | null, targetType: string, targetId: string): FixtureAudit =>
    ({ id: BigInt(id), at: new Date(instant), actor, action, accountId: account, targetType, targetId, details: {} });
  return [
    event(1, "2026-10-19T09:00:00Z", "code_created", administrator, accountId, "access-code", codeId),
    event(2, "2026-10-23T09:30:00Z", "payment_approved", administrator, other, "payment", "00000000-0000-4000-8000-000000000201"),
    event(3, "2026-10-22T19:00:00Z", "member_blocked", "owner", "00000000-0000-4000-8000-000000000103", "member", "00000000-0000-4000-8000-000000000103"),
    event(4, "2026-10-23T07:00:00Z", "member_unblocked", administrator, accountId, "member", accountId),
    event(5, "2026-10-23T08:00:00Z", "settings_changed", administrator, null, "settings", "1"),
    event(6, "2026-10-22T11:00:00Z", "paywall_mode_changed", administrator, null, "settings", "1"),
    event(7, "2026-10-23T09:42:00Z", "owner_signed_in", administrator, null, "owner-session", "admin"),
    event(8, "2026-10-23T10:05:00Z", "owner_sign_in_refused", "unverified", null, "owner-session", "analytics"),
    event(9, "2026-10-22T22:30:00Z", "member_signed_out_all", administrator, accountId, "member", accountId),
    event(10, "2026-10-22T09:10:00Z", "password_reset", administrator, accountId, "member", accountId),
    event(11, "2026-10-21T12:00:00Z", "device_unlocked", "member", accountId, "member-session", fixtureAuditSessionHash),
    event(12, "2026-10-20T00:00:00Z", "members_purged", "system:members-purge", null, "settings", "1"),
    event(13, "2026-10-23T06:00:00Z", "future_feature_event", "system:maintenance", null, "future-record", "00000000-0000-4000-8000-000000000888"),
    event(14, "2026-10-21T19:00:00Z", "payment_rejected", administrator, other, "payment", "00000000-0000-4000-8000-000000000202"),
    event(15, "2026-10-20T15:00:00Z", "number_changed", "deleted-admin", other, "member", other),
    event(16, "2026-10-22T07:00:00Z", "plan_updated", administrator, null, "plan", planId),
    event(17, "2026-09-30T21:30:00Z", "trial_requested", "member", accountId, "member", accountId),
  ];
}

function initialState(): FixtureState {
  const primary: FixtureAccount = { id: accountId, phone: "256700000101", blockedAt: null, blockedReason: null,
    ownerNote: "Synthetic owner note", erasedAt: null, lastSignInAt: new Date("2026-10-23T09:42:00Z"),
    trialRequestedAt: null, trialDismissedAt: null };
  const other = { ...primary, ownerNote: null };
  const codes: FixtureCode[] = [{ id: "00000000-0000-4000-8000-000000000300", accountId, reference: "CODE",
    planId, planName: "Weekly", durationDays: 7, extensionDays: 0, startsAt: at, endsAt: end, revokedAt: null, source: "payment", createdAt: at }];
  return structuredClone({ accounts: [primary,
    { ...other, id: "00000000-0000-4000-8000-000000000102", phone: "256700000118", lastSignInAt: new Date("2026-10-23T07:15:00Z") },
    { ...other, id: "00000000-0000-4000-8000-000000000103", phone: "256700000204", lastSignInAt: new Date("2026-10-22T18:32:00Z"), blockedAt: new Date("2026-10-22T19:00:00Z"), blockedReason: "Synthetic account review" },
    { ...other, id: "00000000-0000-4000-8000-000000000104", phone: null, lastSignInAt: new Date("2026-10-20T14:05:00Z"), erasedAt: new Date("2026-10-21T08:00:00Z") },
    { ...other, id: "00000000-0000-4000-8000-000000000105", phone: "447700900123", lastSignInAt: new Date("2026-10-18T11:20:00Z") },
    { ...other, id: "00000000-0000-4000-8000-000000000106", phone: "254700000105", lastSignInAt: new Date("2026-10-16T06:10:00Z") },
  ], codes, devices: [0, 1].map(index => ({ tokenHash: memberTokenHash(`synthetic-owner-device-${index}`), accountId, createdAt: at, lastSeenAt: new Date(+at + index * 3600000),
    expiresAt: new Date(Date.now() + 90 * 86400000), unlocked: true })),
  payments: [{ id: paymentId, reference: "TEST", accountId, payerPhone: "256700000102", claimedNetwork: "mtn",
    claimedTxnRef: "TEST1234", claimedTxnKey: "TEST1234", claimedAmountUgx: 5000, amountReceivedUgx: null,
    planId, planName: "Weekly", durationDays: 7, priceUgx: 5000, submittedAt: at, status: "pending", imageSha256: null, screenshot: null, transactionRef: null }],
  passwordRequests: [{ id: passwordRequestId, accountId, phone: "256700000101", status: "pending", requestedAt: at,
    ownershipVerifiedAt: null, ownershipVerifiedBy: null, ownershipMethod: null, generatedAt: null, generatedBy: null, expiresAt: null,
    generation: 0, tokenHash: null, tokenCiphertext: null, markedSentAt: null, markedSentBy: null, markedSentChannel: null, completedAt: null, cancelledAt: null }],
  plans: [fixturePlan], audits: initialAudits(codes[0]!.id), counter: 400 });
}

/** State belongs only to this isolated Next process. It never connects to business storage or a messaging provider. */
export function fixtureState(): FixtureState { return fixtureGlobal.goalHintOwnerFixture ??= initialState(); }
export function resetFixture() { fixtureGlobal.goalHintOwnerFixture = initialState(); }
/** One refused account-update SMS for the pending report: the Overview counts it only with this opt-in data. */
export function loadNoticesFixture() {
  const state = fixtureState(), attempted = new Date("2026-10-23T09:35:00Z");
  state.notices = [{ id: "00000000-0000-4000-8000-000000000500", accountId, targetType: "payment", decision: "rejected", targetId: paymentId, status: "failed",
    attemptId: "00000000-0000-4000-8000-000000000501", createdAt: new Date("2026-10-23T09:00:00Z"), startedAt: attempted, finishedAt: attempted }];
}
/** Opt-in review data leaves the original user/audit acceptance baseline unchanged. */
export function loadPaymentsFixture() {
  const state = fixtureState();
  if (state.paymentsExpanded) return;
  state.paymentsExpanded = true;
  state.plans.push(...structuredClone(fixturePaymentPlans.filter(plan => !state.plans.some(existing => existing.id === plan.id))));
  const original = state.payments[0]!;
  // Keep a visible sender warning in the first review and duplicate evidence on the attached report.
  original.payerPhone = "256700000118";
  original.claimedAmountUgx = 4500;
  const payment = (suffix: string, values: Partial<FixturePayment>): FixturePayment => ({ ...original,
    id: `00000000-0000-4000-8000-0000000002${suffix}`, reference: `DEMO${suffix}`, accountId: "00000000-0000-4000-8000-000000000102",
    payerPhone: "256700000118", submittedAt: new Date(`2026-10-23T0${Number(suffix)}:00:00Z`), ...values });
  const monthly = fixturePaymentPlans[2]!, daily = fixturePaymentPlans[1]!;
  state.payments.push(
    payment("01", { planId: monthly.id, planName: monthly.name, durationDays: monthly.durationDays, priceUgx: monthly.priceUgx,
      claimedAmountUgx: 15000, claimedNetwork: "airtel", claimedTxnRef: "AIR2026102301", claimedTxnKey: "AIR2026102301",
      screenshot: { submissionId: "00000000-0000-4000-8000-000000000201" }, imageSha256: "a".repeat(64) }),
    payment("02", { accountId: "00000000-0000-4000-8000-000000000105", payerPhone: null,
      planId: daily.id, planName: daily.name, durationDays: daily.durationDays, priceUgx: daily.priceUgx,
      claimedAmountUgx: 1000, claimedTxnRef: null, claimedTxnKey: null }),
    payment("03", { status: "approved", claimedTxnRef: "MTN2026102203", claimedTxnKey: "MTN2026102203",
      amountReceivedUgx: 5000, network: "mtn", transactionRef: "MTN2026102203", approvedTxnKey: "mtn:MTN2026102203" }),
    payment("04", { status: "rejected", claimedTxnRef: "MTN2026102204", claimedTxnKey: "MTN2026102204",
      rejectReason: "not-received", rejectText: "Synthetic wallet check found no matching receipt." }),
    payment("05", { status: "superseded", accountId, claimedTxnRef: "AIR2026102301", claimedTxnKey: "AIR2026102301", imageSha256: "a".repeat(64) }),
    payment("06", { status: "reversed", claimedTxnRef: "MTN2026102206", claimedTxnKey: "MTN2026102206",
      amountReceivedUgx: 5000, network: "mtn", transactionRef: "MTN2026102206", approvedTxnKey: "mtn:MTN2026102206" }),
  );
}
/** A genuine thirty-report queue for independent-pane browser checks; the review baseline remains unchanged. */
export function loadPaymentsQueueFixture() {
  loadPaymentsFixture();
  const state = fixtureState();
  if (state.paymentsQueueExpanded) return;
  state.paymentsQueueExpanded = true;
  const original = state.payments[0]!;
  state.payments.push(...Array.from({ length: 27 }, (_, index): FixturePayment => {
    const plan = fixturePaymentPlans[index % fixturePaymentPlans.length]!, network = index % 2 ? "airtel" : "mtn";
    const transaction = `QUEUE20261029${String(index + 1).padStart(3, "0")}`;
    return { ...original, id: `00000000-0000-4000-8000-${String(700 + index).padStart(12, "0")}`,
      reference: `QUEUE${String(index + 1).padStart(3, "0")}`, accountId: "00000000-0000-4000-8000-000000000102",
      payerPhone: "256700000118", claimedNetwork: network, claimedTxnRef: transaction, claimedTxnKey: transaction,
      claimedAmountUgx: plan.priceUgx, planId: plan.id, planName: plan.name, durationDays: plan.durationDays,
      priceUgx: plan.priceUgx, submittedAt: new Date(+original.submittedAt + (index + 1) * 60000),
      screenshot: null, imageSha256: null };
  }));
}
export function loadPaymentFiltersFixture() {
  loadPaymentsQueueFixture();
  const state = fixtureState(), original = state.payments[0]!;
  const paidAt = new Date("2026-10-20T08:27:00Z");
  state.payments.push(...Array.from({ length: 5 }, (_, index): FixturePayment => ({
    ...original, id: `00000000-0000-4000-8000-00000000080${index}`, reference: `FILTER${index}`,
    status: index === 0 ? "remaining" : index === 1 ? "disputed" : index === 2 ? "correction" : "pending",
    claimedNetwork: "airtel", submittedAt: new Date("2026-10-31T12:00:00Z"),
    ...(index === 1 ? { workflowVersion: 2, receiptClaims: [] } : {}),
    ...(index === 0 ? { workflowVersion: 2, receiptClaims: [{
      amountUgx: 2200, payerPhone: "256700000800", paidAt, original: null,
      receipt: { amountUgx: 2000, senderPhone: "256700000800", receivedAt: paidAt, verifiedAt: at, allocatedSubmissionId: null },
    }] } : {}),
  })));
}
export function fixtureAccountForPhone(phone: string): FixtureAccount {
  const state = fixtureState(), existing = state.accounts.find(row => row.phone === phone);
  if (existing) return existing;
  const account: FixtureAccount = { id: randomUUID(), phone, blockedAt: null, blockedReason: null, ownerNote: null,
    erasedAt: null, lastSignInAt: new Date(), trialRequestedAt: null, trialDismissedAt: null };
  state.accounts.push(account);return account;
}
export function grantFixtureAccess(account: FixtureAccount, days: number, source = "manual", planName = "Weekly", paymentSubmissionId?: string) {
  const state = fixtureState(), at = new Date(), latest = Math.max(+at, ...state.codes.filter(row => row.accountId === account.id && !row.revokedAt).map(row => +row.endsAt));
  const code: FixtureCode = { id: randomUUID(), accountId: account.id, reference: `F${String(++state.counter % 1000).padStart(3, "0")}`,
    planName, planId: state.plans.find(plan => plan.name === planName)?.id ?? null,
    durationDays: days, extensionDays: 0, startsAt: new Date(latest), endsAt: new Date(latest + days * 86400000), revokedAt: null, source, createdAt: at,
    ...(paymentSubmissionId ? { paymentSubmissionId } : {}) };
  state.codes.push(code);
  const devices = state.devices.filter(row => row.accountId === account.id && row.expiresAt > at);
  for (const device of devices) device.unlocked = true;
  recordFixtureAudit("access_granted", account.id, "access-code", code.id);
  return { status: "granted", endsAt: code.endsAt.toISOString(), devicesUnlocked: devices.length };
}
export function recordFixtureAudit(action: string, id: string, targetType = "member", targetId = id) {
  const state = fixtureState();state.audits.push({ id: BigInt(++state.counter), at: new Date(), actor: "synthetic-owner",
    action, accountId: id, targetType, targetId, details: {} });
}
export function searchUsers(value: string): readonly OwnerAccount[] {
  const phone = normalizePhone(value);
  return fixtureState().accounts.filter(row => !value || phone !== null && row.phone === phone)
    .sort((a, b) => +b.lastSignInAt - +a.lastSignInAt).map(row => ({ id: row.id, phone: row.phone,
      status: row.erasedAt ? "erased" : row.blockedAt ? "blocked" : "open", lastSignInAt: row.lastSignInAt.toISOString() }));
}
export function fixtureCodes(search = "", status = "all"): readonly OwnerCode[] {
  const state = fixtureState(), now = Date.now(), phone = normalizePhone(search), reference = search.trim().toUpperCase().replace(/^[PC]-/u, "");
  return state.codes.map(row => ({ id: row.id, accountId: row.accountId, reference: `C-${row.reference}`,
    phone: state.accounts.find(account => account.id === row.accountId)?.phone ?? null, planName: row.planName,
    source: row.source, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), status: codeStatus(row, new Date(now)),
    daysLeft: Math.max(0, Math.ceil((+row.endsAt - Math.max(now, +row.startsAt)) / 86400000)) }))
    .filter(row => (status === "all" || row.status === status) && (!search || row.phone === phone || row.reference === `C-${reference}`));
}
/** Redacted fixture diagnostics for harness assertions: no tokens, password hashes or temporary passwords exist here. */
export function fixtureSnapshot() {
  const state = fixtureState();
  return { accounts: state.accounts.map(row => ({ ...searchUsers("").find(account => account.id === row.id)!,
    ownerNote: row.ownerNote, blockedReason: row.blockedReason,
    devices: state.devices.filter(device => device.accountId === row.id && device.unlocked).length })),
    codes: fixtureCodes(), payments: state.payments.map(row => ({ id: row.id, accountId: row.accountId, payerPhone: row.payerPhone, status: row.status })),
    audits: state.audits.map(row => ({ accountId: row.accountId, action: row.action })), plans: state.plans.map(plan => plan.id) };
}

type AccountQuery = { where?: { phone?: string | { in?: string[] }; autoRenewPlanId?: string } };
type OwnedQuery = { where?: { accountId?: string; codeEnteredAt?: unknown; planId?: string } };
type TextFilter = string | null | { in?: string[]; notIn?: string[]; contains?: string; not?: null; lt?: string; gt?: string };
type PaymentWhere = { id?: TextFilter; planId?: string; submittedAt?: Date | { lt?: Date; gt?: Date }; accountId?: string; status?: TextFilter; reference?: TextFilter; payerPhone?: TextFilter;
  claimedTxnKey?: TextFilter; approvedTxnKey?: TextFilter; imageSha256?: TextFilter; network?: TextFilter; claimedNetwork?: TextFilter;
  transactionRef?: TextFilter; receiptClaims?: { some: { receipt?: { verifiedAt: { not: null }; allocatedSubmissionId: null } } };
  OR?: PaymentWhere[]; AND?: PaymentWhere[] };
type PaymentOrder = { submittedAt?: "asc" | "desc"; id?: "asc" | "desc" };
type PaymentQuery = { where?: PaymentWhere; orderBy?: PaymentOrder | PaymentOrder[]; take?: number; skip?: number };
function matchesText(value: string | null | undefined, filter: TextFilter | undefined) {
  if (filter === undefined) return true;
  if (filter === null || typeof filter === "string") return (value ?? null) === filter;
  return value != null && (!filter.in || filter.in.includes(value)) && !filter.notIn?.includes(value)
    && (filter.lt === undefined || value < filter.lt) && (filter.gt === undefined || value > filter.gt)
    && (filter.contains === undefined || value.includes(filter.contains));
}
function paymentRows(rows: FixturePayment[], query: PaymentQuery = {}) {
  const matches = (row: FixturePayment, where: PaymentWhere): boolean => (!where.accountId || row.accountId === where.accountId)
    && (!where.planId || row.planId === where.planId)
    && (!where.submittedAt || (where.submittedAt instanceof Date ? +row.submittedAt === +where.submittedAt
      : (!where.submittedAt.lt || row.submittedAt < where.submittedAt.lt) && (!where.submittedAt.gt || row.submittedAt > where.submittedAt.gt)))
    && (["id", "status", "reference", "payerPhone", "claimedTxnKey", "approvedTxnKey", "imageSha256", "network", "claimedNetwork", "transactionRef"] as const)
      .every(field => matchesText(row[field], where[field]))
    && (!where.receiptClaims || (!!where.receiptClaims.some.receipt && !!row.receiptClaims?.some(claim => claim.receipt.verifiedAt && !claim.receipt.allocatedSubmissionId)))
    && (!where.OR || where.OR.some(condition => matches(row, condition)))
    && (!where.AND || where.AND.every(condition => matches(row, condition)));
  const matching = rows.filter(row => matches(row, query.where ?? {}));
  const orders = Array.isArray(query.orderBy) ? query.orderBy : query.orderBy ? [query.orderBy] : [];
  if (query.orderBy) matching.sort((a, b) => {
    for (const order of orders) {
      const difference = order.submittedAt ? (+a.submittedAt - +b.submittedAt) * (order.submittedAt === "asc" ? 1 : -1)
        : a.id.localeCompare(b.id) * (order.id === "asc" ? 1 : -1);
      if (difference) return difference;
    }
    return 0;
  });
  return query.take === undefined ? matching : matching.slice(query.skip ?? 0, (query.skip ?? 0) + query.take);
}
type AuditQuery = { where?: { action?: string; accountId?: string | { in: string[] }; at?: { gte?: Date; lte?: Date }; id?: { in: bigint[] } };
  take?: number; select?: Partial<Record<keyof FixtureAudit, boolean>> };
function auditRows(rows: FixtureAudit[], query: AuditQuery = {}) {
  const where = query.where;
  const matching = rows.filter(row => (!where?.action || row.action === where.action)
    && (!where?.accountId || (typeof where.accountId === "string" ? row.accountId === where.accountId : row.accountId !== null && where.accountId.in.includes(row.accountId)))
    && (!where?.at?.gte || row.at >= where.at.gte) && (!where?.at?.lte || row.at <= where.at.lte)
    && (!where?.id?.in || where.id.in.includes(row.id)))
    .sort((a, b) => +b.at - +a.at || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0));
  return query.take === undefined ? matching : matching.slice(0, query.take);
}
const ownedRows = <T extends { accountId: string }>(rows: T[], query?: OwnedQuery) => query?.where?.accountId
  ? rows.filter(row => row.accountId === query.where!.accountId) : rows;
type PeriodQuery = OwnedQuery & { where?: {
  source?: TextFilter; revokedAt?: null; startsAt?: { gt?: Date; lte?: Date }; endsAt?: { gt: Date };
  createdAt?: Date | { lt?: Date; lte?: Date }; id?: TextFilter; OR?: NonNullable<PeriodQuery["where"]>[];
}; take?: number; orderBy?: { startsAt?: "asc" | "desc"; endsAt?: "asc" | "desc"; createdAt?: "asc" | "desc"; id?: "asc" | "desc" }[] };
function periodRows(rows: FixtureCode[], query: PeriodQuery = {}) {
  const match = (row: FixtureCode, where: NonNullable<PeriodQuery["where"]>): boolean => (
    (where.revokedAt === undefined || row.revokedAt === null) && matchesText(row.source, where.source) && matchesText(row.id, where.id)
    && (!where.startsAt?.gt || row.startsAt > where.startsAt.gt) && (!where.startsAt?.lte || row.startsAt <= where.startsAt.lte)
    && (!where.endsAt?.gt || row.endsAt > where.endsAt.gt)
    && (!where.createdAt || (where.createdAt instanceof Date ? +row.createdAt === +where.createdAt
      : (!where.createdAt.lt || row.createdAt < where.createdAt.lt) && (!where.createdAt.lte || row.createdAt <= where.createdAt.lte)))
    && (!where.OR || where.OR.some(filter => match(row, filter))));
  const matching = ownedRows(rows, query).filter(row => match(row, query.where ?? {}));
  if (Array.isArray(query.orderBy)) {
    matching.sort((a, b) => {
      for (const order of query.orderBy!) {
        const result = order.startsAt ? (+a.startsAt - +b.startsAt) * (order.startsAt === "asc" ? 1 : -1)
          : order.endsAt ? (+a.endsAt - +b.endsAt) * (order.endsAt === "asc" ? 1 : -1)
          : order.createdAt ? (+a.createdAt - +b.createdAt) * (order.createdAt === "asc" ? 1 : -1)
          : a.id.localeCompare(b.id) * (order.id === "asc" ? 1 : -1);
        if (result) return result;
      }
      return 0;
    });
  }
  return matching.slice(0, query.take);
}
type PlanQuery = { where?: { id?: string | { in?: string[]; not?: string }; active?: boolean; country?: string; currency?: string; name?: string } };
function planRows(rows: FixturePlan[], query: PlanQuery = {}) {
  const where = query.where;
  return rows.filter(row => (where?.active === undefined || row.active === where.active)
    && (!where?.country || row.country === where.country)
    && (!where?.currency || row.currency === where.currency)
    && (!where?.name || row.name === where.name)
    && (!where?.id || (typeof where.id === "string" ? row.id === where.id
      : (!where.id.in || where.id.in.includes(row.id)) && row.id !== where.id.not)))
    .sort((a, b) => a.sortOrder - b.sortOrder || +a.createdAt - +b.createdAt || a.id.localeCompare(b.id));
}
type ResetRequestFilter = {
  AND?: ResetRequestFilter[]; OR?: ResetRequestFilter[]; status?: string; accountId?: string;
  phone?: { contains: string }; id?: string | { lt: string };
  expiresAt?: null | { gt?: Date; lte?: Date }; requestedAt?: Date | { lt: Date };
};

function matchesResetRequest(row: MemberPasswordResetRequest, filter: ResetRequestFilter): boolean {
  const { AND, OR, status, accountId, phone, id, expiresAt, requestedAt } = filter;
  return (!AND || AND.every(clause => matchesResetRequest(row, clause))) && (!OR || OR.some(clause => matchesResetRequest(row, clause)))
    && (!status || row.status === status) && (!accountId || row.accountId === accountId)
    && (!phone || row.phone.includes(phone.contains)) && (!id || (typeof id === "string" ? row.id === id : row.id < id.lt))
    && (expiresAt === undefined || (expiresAt === null ? row.expiresAt === null : row.expiresAt !== null
      && (!expiresAt.gt || row.expiresAt > expiresAt.gt) && (!expiresAt.lte || row.expiresAt <= expiresAt.lte)))
    && (!requestedAt || (requestedAt instanceof Date ? +row.requestedAt === +requestedAt : row.requestedAt < requestedAt.lt));
}

function createClient(emptyUsers: boolean) {
  const state = fixtureState(), phoneFor = (id: string) => state.accounts.find(row => row.id === id)?.phone ?? null;
  const wallet = Array.from({ length: 12 }, (_, index) => ({
    id: `00000000-0000-4000-8000-0000000010${String(index).padStart(2, "0")}`, accountId, entryNumber: index + 1,
    kind: "topup", amountUgx: 1000, balanceAfter: (index + 1) * 1000, actor: "admin", note: "Synthetic top-up",
    createdAt: new Date(+at + index * 60_000), paymentSubmission: null, accessCode: null,
  }));
  const recoveryAccount = (id: string) => {
    const row = state.accounts.find(item => item.id === id);
    return row ? { ...row, createdAt: at, passwordHash: "synthetic fixture hash", phoneVerifiedAt: null, passwordChangedAt: null,
      paidAccessOverride: row.paidAccessOverride ?? false } : null;
  };
  const resetRequest = (id: string) => state.passwordRequests.find(item => item.id === id);
  const settings = { ...defaultSubscriptionSettings, id: 1, updatedAt: at, paymentNumbersChangedAt: at };
  return {
    $executeRaw: async () => 0,
    $queryRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const sql = parts.join("?");
      if (sql.includes("FROM SubscriptionPlan")) return state.plans.filter(plan => !values.length || plan.id === values[0]).map(({ id }) => ({ id }));
      if (sql.includes("FROM SubscriptionSettings")) return [{ id: 1 }];
      if (sql.includes("AS credited")) return [{ credited: values[0] === accountId ? 12000 : 0, used: 0, reversed: 0, corrected: 0, transferred: 0 }];
      if (sql.includes("AS held")) return [{ held: null, owed: null }];
      if (sql.includes("WITH SubscriptionActivity AS")) return [
        { period: "month", subscribers: 1_234n, revenue: "9876500" },
        { period: "today", subscribers: 0n, revenue: "5000" },
        { period: "week", subscribers: 12n, revenue: "28000" },
      ];
      return [{ total: 1n }];
    },
    memberSession: { findMany: async (query?: OwnedQuery) => ownedRows(state.devices, query).filter(row => !query?.where?.codeEnteredAt || row.unlocked),
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        if (where.tokenHash !== memberTokenHash(fixtureAdminToken)) return null;
        const now = new Date();
        return { tokenHash: where.tokenHash, accountId: "00000000-0000-4000-8000-000000000991", authenticatedAt: now, lastSeenAt: now,
          expiresAt: new Date(+now + 86_400_000), passwordResetAt: null, codeEnteredAt: null, accessCodeId: null,
          adminPasswordVersion: fixtureKey("admin-password-version", `plain:${fixtureAdminPassword}`),
          account: { phone: fixtureAdminPhone, passwordHash: null, phoneVerifiedAt: now, blockedAt: null, erasedAt: null } };
      }, updateMany: async () => ({ count: 0 }) },
    memberPasswordResetRequest: {
      findMany: async ({ where = {}, take }: { where?: ResetRequestFilter; take?: number } = {}) => state.passwordRequests
        .filter(row => matchesResetRequest(row, where)).sort((a, b) => +b.requestedAt - +a.requestedAt || b.id.localeCompare(a.id)).slice(0, take),
      count: async ({ where }: { where: { status: string } }) => state.passwordRequests.filter(row => row.status === where.status).length,
      findFirst: async ({ where }: { where: { accountId: string } }) => state.passwordRequests.find(row => row.accountId === where.accountId) ?? null,
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Pick<MemberPasswordResetRequest, "id" | "accountId" | "phone" | "status" | "requestedAt"> }) => {
        const row = { ...data, ownershipVerifiedAt: null, ownershipVerifiedBy: null, ownershipMethod: null, generatedAt: null, generatedBy: null,
          expiresAt: null, generation: 0, tokenHash: null, tokenCiphertext: null, markedSentAt: null, markedSentBy: null, markedSentChannel: null,
          completedAt: null, cancelledAt: null };
        state.passwordRequests.push(row);
        return row;
      },
      findUnique: async ({ where, include }: { where: { id: string }; include?: { account: true } }) => {
        const row = resetRequest(where.id);
        return row ? { ...row, ...(include ? { account: recoveryAccount(row.accountId) } : {}) } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MemberPasswordResetRequest> }) => {
        const row = resetRequest(where.id);
        if (!row) throw new Error("Synthetic reset request is missing.");
        return Object.assign(row, data);
      },
    },
    subscriptionPlan: { findMany: async (query?: PlanQuery) => planRows(state.plans, query),
      findFirst: async (query: PlanQuery) => planRows(state.plans, query)[0] ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => state.plans.find(plan => plan.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const row = state.plans.find(plan => plan.id === where.id);if (!row) throw new Error("Synthetic plan not found.");return row;
      }, count: async (query?: PlanQuery) => planRows(state.plans, query).length,
      aggregate: async () => ({ _max: { sortOrder: state.plans.length ? Math.max(...state.plans.map(plan => plan.sortOrder)) : null } }),
      create: async ({ data }: { data: FixturePlan }) => {
        const row = { ...data, country: data.country ?? "UG", currency: data.currency ?? "UGX" };
        state.plans.push(row);
        return row;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const index = state.plans.findIndex(plan => plan.id === where.id);if (index < 0) throw new Error("Synthetic plan not found.");
        return state.plans.splice(index, 1)[0]!;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<FixturePlan> }) => {
        const index = state.plans.findIndex(plan => plan.id === where.id);if (index < 0) throw new Error("Synthetic plan not found.");
        const row = { ...state.plans[index]!, ...data };state.plans[index] = row;return row;
      } },
    paymentSubmission: {
      findFirst: async (query?: PaymentQuery) => paymentRows(state.payments, { ...query, take: 1 })[0] ?? null,
      findUnique: async ({ where }: { where: { id?: string; id_accountId?: { id: string; accountId: string } } }) => {
        const row = state.payments.find(payment => where.id_accountId
          ? payment.id === where.id_accountId.id && payment.accountId === where.id_accountId.accountId : payment.id === where.id);
        return row ? { purpose: "plan", ...row, account: { phone: phoneFor(row.accountId), creditUgx: 0 } } : null;
      },
      findMany: async (query?: PaymentQuery) => paymentRows(state.payments, query).map(row => ({ purpose: "plan", ...row, account: { phone: phoneFor(row.accountId), creditUgx: 0 } })),
      count: async (query?: PaymentQuery) => paymentRows(state.payments, query).length, aggregate: async () => ({ _sum: { amountReceivedUgx: 5000 } }) },
    paymentScreenshot: { findUnique: async ({ where }: { where: { submissionId: string } }) => state.payments.some(row => row.id === where.submissionId && row.screenshot)
      ? { data: fixturePaymentProof } : null },
    paymentAlertEndpoint: { findMany: async () => [] },
    paymentReviewEvent: { findMany: async () => [] },
    // No fixture account holds credit; the wallet columns read as a new account's.
    memberAccount: { findUnique: async (query: { where: { id: string }; select?: { blockedReason?: boolean } }) => {
      if (state.userFailure === "detail" && query.select?.blockedReason) throw new Error("Synthetic user detail failure.");
      const row = recoveryAccount(query.where.id);
      return row ? { creditUgx: row.id === accountId ? 12000 : 0, autoRenew: false, autoRenewPlan: null, ...row } : null;
    },
      update: async ({ where, data }: { where: { id: string }; data: { paidAccessOverride: boolean } }) => {
        const row = state.accounts.find(item => item.id === where.id);
        if (!row || typeof data.paidAccessOverride !== "boolean") throw new Error("Invalid synthetic access override.");
        row.paidAccessOverride = data.paidAccessOverride;
        return recoveryAccount(row.id);
      },
      aggregate: async () => ({ _sum: { creditUgx: null } }),
      count: async (query: UserDirectoryFixtureQuery = {}) => {
        if (state.userFailure === "list") throw new Error("Synthetic user list failure.");
        return emptyUsers ? 0 : fixtureUserDirectoryCount(state, query.where);
      },
      findMany: async (query: AccountQuery | UserDirectoryFixtureQuery = {}) => {
        if ("select" in query && query.select && "_count" in query.select) return emptyUsers ? [] : fixtureUserExport(state, query);
        if ("skip" in query && typeof query.take === "number") return emptyUsers ? [] : fixtureUserDirectory(state, query);
        const where = query.where as AccountQuery["where"];
        const rows = emptyUsers ? [] : [...state.accounts].sort((a, b) => +b.lastSignInAt - +a.lastSignInAt);
        if (typeof where?.phone === "string") return rows.filter(row => row.phone === where.phone);
        const phones = where?.phone?.in;
        return phones ? rows.filter(row => row.phone !== null && phones.includes(row.phone)) : rows;
      } },
    ownerAuditEvent: { findMany: async (query: AuditQuery = {}) => {
      const rows = auditRows(state.audits, query);
      return query.select ? rows.map(row => Object.fromEntries(Object.entries(query.select!).filter(([, included]) => included).map(([key]) => [key, row[key as keyof FixtureAudit]]))) : rows;
    }, count: async (query?: AuditQuery) => auditRows(state.audits, query).length,
      create: async ({ data }: { data: Omit<FixtureAudit, "id"> }) => { const row = { ...data, id: BigInt(++state.counter) };state.audits.push(row);return row; } },
    rateLimitBucket: { findMany: async () => [] },
    walletEntry: { findMany: async (query?: { where: { accountId: string; entryNumber?: { lt: number } }; take?: number }) =>
      wallet.filter(row => row.accountId === query?.where.accountId && row.entryNumber < (query.where.entryNumber?.lt ?? Infinity))
        .sort((a, b) => b.entryNumber - a.entryNumber).slice(0, query?.take) },
    // Overview inspection reads stored notices only; it never dispatches a message.
    paymentNotificationOutbox: { findMany: async () => (state.notices ?? []).map(row => ({ ...row, account: { phone: phoneFor(row.accountId) } })),
      count: async () => state.notices?.length ?? 0 },
    accessCode: { findMany: async (query?: PeriodQuery) => periodRows(state.codes, query).map(row => ({
      createdBy: "owner", note: null, amountReceivedUgx: 0, ...row, account: { phone: phoneFor(row.accountId) } })),
      findFirst: async (query?: PeriodQuery) => periodRows(state.codes, { ...query, take: 1 })[0] ?? null,
      groupBy: async (query: UserAccessFixtureGroup) => fixtureUserAccessGroups(state.codes, query),
      aggregate: async () => ({ _sum: { amountReceivedUgx: 3000 } }),
      count: async (query?: OwnedQuery) => ownedRows(state.codes, query).filter(row => !query?.where?.planId || row.planId === query.where.planId).length },
    subscriptionSettings: { findUnique: async () => settings, findUniqueOrThrow: async () => settings },
  };
}
export function seed({ emptyUsers = false }: { emptyUsers?: boolean } = {}) {
  const registered = fixtureGlobal.goalHintOwnerServices ??= new Map();
  let services = registered.get(emptyUsers);
  if (!services) {
    let queue = Promise.resolve<unknown>(undefined);
    services = { config: { production: false, key: fixtureKey, cookies: { session: "synthetic-owner", exclude: "synthetic-owner-exclude", secure: false } },
      database: { query: async (run: (client: unknown) => unknown) => run(createClient(emptyUsers)),
        transaction(run: (client: unknown) => unknown) {
          const result = queue.then(async () => {
            const before = structuredClone(fixtureState());
            try { return await run(createClient(emptyUsers)); }
            catch (error) { fixtureGlobal.goalHintOwnerFixture = before;throw error; }
          });
          queue = result.catch(() => undefined);return result;
        } },
      auth: null } as unknown as AnalyticsServices;
    registered.set(emptyUsers, services);
  }
  fixtureGlobal.goalHintAnalytics = Promise.resolve(services);
  return services;
}
