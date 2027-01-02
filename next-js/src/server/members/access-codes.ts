import "server-only";
import { memberCountry } from "./payment-markets.ts";
import { trialEndTime } from "../../domain/user-access.ts";

import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { accessCodeAlphabet, normalizeCode } from "../../domain/access-code.ts";
import { formatPaymentReference, normalizeTransactionId, transactionKey } from "../../domain/payment.ts";
import { normalizePhone } from "../../domain/phone.ts";
import { validMobilePhone } from "../../domain/phone-mobile.ts";
import type { PaymentNotificationStatus } from "../../domain/payment-notification.ts";
import { paymentReversalReasons, type PaymentReversalDetails, type PaymentReversalReason } from "../../domain/payment-reversal.ts";
import { chainPeriods, extendPeriods, remainingDays, subscriptionDayMs } from "../../domain/subscription-period.ts";
import { activeSubscriptionUntil, offeredTrialDays, type SubscriptionStatus, type TrialStatus } from "../../domain/subscription-summary.ts";
import { effectiveSubscriptionSettings } from "../../domain/subscription-settings.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import { renewalDue, walletRules } from "../../domain/wallet.ts";
import { auditTextErrors, writeOwnerAudit, type OwnerAuditAction } from "../admin/audit.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import { DatabaseOperationError, type DatabaseRuntime } from "../database/client.ts";
import type { AccessCode, MemberAccount, Prisma } from "../generated/prisma/client.ts";
import { activeHostedCheckoutWhere } from "./hosted-checkout.ts";
import { activeMemberSessionsWhere, type MemberIdentity } from "./member-sessions.ts";
import { subscriptionCheckoutPublished } from "./sales-readiness.ts";
import { decide, lockSettings } from "./settings.ts";
import { disabledMemberPaymentNotifications, type PaymentNotifications } from "./payment-notifications.ts";
import { acceptedTerms } from "./member-terms.ts";
import { appendWalletEntry, creditPath, InsufficientCredit, lastEntryNumber, lockedCredit, reservedWalletCredit, spendableCredit } from "./wallet.ts";
import { rechainRewardPeriods } from "./referral-periods.ts";
import { transferReferralReviewClaims } from "./referral-review-transfer.ts";
import { checkoutOpenStatuses } from "../../domain/checkout.ts";
import { invalidatePasswordResetRequests } from "./password-reset-state.ts";
import { isMemberAdminPhone } from "./member-admin.ts";

export const generateCode = () => Array.from({ length: 12 }, () => accessCodeAlphabet[randomInt(32)]).join("");
export const newSalt = () => randomBytes(16);
export function hashCode(salt: Uint8Array, code: string): string {
  const normalized = normalizeCode(code);
  if (salt.length !== 16 || !normalized) throw new RangeError("A salt and valid code are required.");
  return createHash("sha256").update("goal-hint-access-code:v1:").update(salt).update(normalized).digest("hex");
}
export const newReference = () => `C-${Array.from({ length: 4 }, () => accessCodeAlphabet[randomInt(32)]).join("")}`;
export { transactionKey } from "../../domain/payment.ts";
const options = { isolationLevel: "ReadCommitted", timeout: 15_000 } as const;
const validDays = (days: number, maximum = 366) => Number.isInteger(days) && days >= 1 && days <= maximum;
const validAmount = (amount: number) => Number.isInteger(amount) && amount >= 0 && amount <= 4_294_967_295;
const invalid = (message = "Check the values and try again."): CodeFailure => ({ status: "invalid", message });
const newNumberInvalid = "Enter a mobile number that is valid for its country.";
const refused = (): CodeFailure => ({ status: "refused", message: "We couldn't complete this. Please contact us." });
const insufficient = (message = "Your credit doesn't cover this plan."): CodeFailure => ({ status: "insufficient", message });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/**
 * A ledger note: a short reason without long numbers, even ones split by spaces, dots, dashes, brackets or plus signs (the
 * database refuses the same shapes). Ledger rows cannot be erased, so a note must never hold a phone number.
 */
const validNote = (note: string) => note.length > 0 && note.length <= 200 && note === note.trim() && !/\d(?:[\s().+-]*\d){8,}/u.test(note) && !auditTextErrors({ note });

/** A new access period and the account's signed-in devices it unlocked; `payment` is its formatted payment reference, if any. */
/** A change to an account's credit: what this decision added (negative when spent) and the balance after it. */
export type CreditChange = Readonly<{ addedUgx: number; balanceUgx: number }>;
export type AccessGrant = Readonly<{ id: string; accountId: string; reference: string; planName: string; startsAt: Date; endsAt: Date;
  source: string; devicesUnlocked: number; payment?: string; paymentSubmissionId?: string; credit?: CreditChange }>;
export type CodeFailure = Readonly<{ status: "invalid" | "refused" | "duplicate" | "not-found" | "insufficient"; message: string; submissionId?: string }>;
export type CodeOutcome = Readonly<{ status: "created"; grant: AccessGrant; notification?: PaymentNotificationStatus }>
  | Readonly<{ status: "credited"; accountId: string; credit: CreditChange; payment: string; paymentSubmissionId: string; notification?: PaymentNotificationStatus }>
  | Readonly<{ status: "saved"; notification?: PaymentNotificationStatus; balanceUgx?: number }> | CodeFailure;
/** planId names the plan of a plan payment; a top-up report's approval takes none, since the report decides its purpose. */
export type PaymentApproval = Readonly<{ network: "mtn" | "airtel"; transactionRef: string; amountReceivedUgx: number; planId?: string }>;
export type ManualGrant = Readonly<{ planId?: string; durationDays?: number; amountReceivedUgx: number; note: string;
  network?: "mtn" | "airtel"; transactionRef?: string }>;
type ManualGrantTarget = Readonly<{ phone: string }> | Readonly<{ accountId: string; requestId?: string; freeGrant?: { after: string | null } }>;
type Snapshot = Readonly<{ country?: string; currency?: string; planId?: string | null; planName: string; durationDays: number; priceUgx: number; extensionDays?: number }>;
type Creation = Snapshot & Readonly<{ source: string; paymentSubmissionId?: string; amountReceivedUgx?: number; note?: string; termsVersion?: string | null }>;
type AccessAccount = Pick<MemberAccount, "id" | "phone" | "createdAt" | "trialEligibleAt" | "trialForfeitedAt">;
type TrialPeriod = Pick<AccessCode, "startsAt" | "endsAt" | "revokedAt">;
type TrialActivation = Extract<TrialStatus, { state: "active" }> | Readonly<{ state: "disabled" | "unavailable" | "forbidden" }>;
const paidSources = ["payment", "credit", "renewal"];
export const paidSubscriptionOrigins = { OR: [{ source: { in: paidSources }, priceUgx: { gt: 0 } },
  { source: "manual", amountReceivedUgx: { gt: 0 } }] } satisfies Prisma.AccessCodeWhereInput;

export async function lockMemberAccount(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${id} FOR UPDATE`;
  return tx.memberAccount.findUnique({ where: { id } });
}

/** The account lock serializes confirmation and renewal. */
export async function activate(tx: Prisma.TransactionClient, accountId: string, code: Snapshot & { source?: string }, now: Date, termsVersion: string | null,
  appendAfterCurrent = false, prioritizePaid = false) {
  const latest = await tx.accessCode.findFirst({ where: { accountId, revokedAt: null,
    ...(code.source !== "referral" && !appendAfterCurrent ? { source: { not: "referral" } } : {}),
    ...(prioritizePaid ? { NOT: { source: "payment", priceUgx: 0 } } : {}),
  }, orderBy: { endsAt: "desc" }, select: { endsAt: true } });
  const startsAt = new Date(Math.max(now.getTime(), latest?.endsAt.getTime() ?? 0));
  return { activatedAt: now, startsAt, endsAt: new Date(startsAt.getTime() + (code.durationDays + (code.extensionDays ?? 0)) * subscriptionDayMs), termsVersion };
}

/** Retries only database-only, rolled-back work (a random reference collision or a concurrent row lock). */
async function codeTransaction<T>(database: DatabaseRuntime, run: (tx: Prisma.TransactionClient, rollback: (outcome: T) => never) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await decide(database, run); }
    catch (error) {
      if (attempt >= 3 || !(error instanceof DatabaseOperationError) || !["constraint", "conflict"].includes(error.code)) throw error;
    }
  }
}

/** The shared transaction retries only rolled-back database work. */
export { codeTransaction as accessCodeTransaction };

const audit = (tx: Prisma.TransactionClient, accountId: string, id: string, action: OwnerAuditAction, actor: string, at: Date,
  details: Record<string, unknown> = {}, targetType: "access-code" | "member" | "payment" | "member-session" = "access-code") =>
  writeOwnerAudit(tx, { at, actor, action, accountId, targetType, targetId: id, details });

/** End a period while retaining its original record. Callers hold the account lock. */
export async function revokeAccessPeriod(tx: Prisma.TransactionClient, code: Pick<AccessCode, "id" | "accountId">, reason: string,
  actor: string, at: Date, replacement?: string, details: Record<string, unknown> = {}) {
  await tx.accessCode.update({ where: { id: code.id }, data: { revokedAt: at, revokedReason: reason, ...(replacement ? { replacedById: replacement } : {}) } });
  await audit(tx, code.accountId, code.id, "code_revoked", actor, at, { reason, ...details });
}

export async function nextManualAccessAfter(tx: Prisma.TransactionClient, accountId: string, at: Date): Promise<string | null> {
  const latest = await tx.accessCode.findFirst({ where: { accountId, revokedAt: null, endsAt: { gt: at } },
    orderBy: { endsAt: "desc" }, select: { endsAt: true } });
  return latest?.endsAt.toISOString() ?? null;
}

function trialStatus(account: Pick<AccessAccount, "trialEligibleAt" | "trialForfeitedAt">, trial: TrialPeriod | null | undefined, at: Date): TrialStatus | undefined {
  if (trial) return { state: !trial.revokedAt && trial.startsAt <= at && trial.endsAt > at ? "active" : "expired",
    startsAt: trial.startsAt.toISOString(), endsAt: trial.endsAt.toISOString() };
  if (account.trialForfeitedAt) return { state: "forfeited" };
  if (account.trialEligibleAt) return { state: "available" };
}

export const latestTrialOrder = [{ startsAt: "desc" }, { createdAt: "desc" }, { revokedAt: "asc" }, { id: "desc" }] as const;
const readTrial = (tx: Prisma.TransactionClient, accountId: string) => tx.accessCode.findFirst({ where: { accountId, source: "trial" },
  orderBy: [...latestTrialOrder], select: { startsAt: true, endsAt: true, revokedAt: true } });

const trialPeriod = (startsAt: Date, days: number) => ({ startsAt, endsAt: new Date(startsAt.getTime() + days * subscriptionDayMs) });

type AccessPeriodOptions = { appendAfterCurrent?: boolean; exactRewardMs?: number; managedTrialStart?: Date };

async function recordAccessPeriod(tx: Prisma.TransactionClient, account: AccessAccount, fields: Creation, actor: string, at: Date,
  { appendAfterCurrent: append = false, exactRewardMs, managedTrialStart }: AccessPeriodOptions = {}): Promise<{ code: AccessCode; grant: AccessGrant }> {
  if (!account.phone) throw new Error("An erased account cannot receive access.");
  if (managedTrialStart && fields.source !== "trial") throw new Error("Only a trial can use a managed start.");
  if (exactRewardMs !== undefined && (fields.source !== "referral" || !Number.isSafeInteger(exactRewardMs) || exactRewardMs <= 0 || exactRewardMs > subscriptionDayMs))
    throw new RangeError("An exact restoration must be a bounded unused earned day.");
  const paid = fields.priceUgx > 0 && paidSources.includes(fields.source)
    || fields.source === "manual" && (fields.amountReceivedUgx ?? 0) > 0;
  const trial = paid && !account.trialForfeitedAt ? trialStatus(account, await readTrial(tx, account.id), at) : undefined;
  const firstAfterTrial = (trial?.state === "active" || trial?.state === "expired") && !await tx.accessCode.findFirst({
    where: { accountId: account.id, ...paidSubscriptionOrigins }, select: { id: true } });
  // During a trial, keep earned days after paid access so the paid plan follows the trial.
  const prioritizePaid = trial?.state === "active", appendAfterCurrent = append && !prioritizePaid;
  // The code columns stay NOT NULL, so each period keeps a random code's salted hash; the plain code is never kept or shown.
  const salt = newSalt(), reference = newReference();
  const termsVersion = fields.termsVersion ?? null;
  const period = fields.source === "trial" ? { ...trialPeriod(managedTrialStart ?? account.createdAt, fields.durationDays + (fields.extensionDays ?? 0)), activatedAt: at, termsVersion }
    : await activate(tx, account.id, fields, at, termsVersion, appendAfterCurrent, prioritizePaid);
  if (exactRewardMs !== undefined) period.endsAt = new Date(+period.startsAt + exactRewardMs);
  const code = await tx.accessCode.create({ data: { ...fields, ...period, id: randomUUID(), accountId: account.id,
    codeSalt: salt, codeHash: hashCode(salt, generateCode()), reference: reference.slice(2), createdAt: at, createdBy: actor } });
  if (fields.source !== "referral" && !appendAfterCurrent && !managedTrialStart) await rechainRewardPeriods(tx, account.id, at, prioritizePaid || fields.source === "trial");
  if (trial?.state === "available") {
    await tx.memberAccount.update({ where: { id: account.id }, data: { trialForfeitedAt: at } });
    await audit(tx, account.id, code.id, "trial_forfeited", actor, at, { source: fields.source });
  } else if (firstAfterTrial) await audit(tx, account.id, code.id, "trial_converted", actor, at, { startsAt: code.startsAt });
  await audit(tx, account.id, code.id, "code_created", actor, at, { source: fields.source, reference, durationDays: code.durationDays,
    extensionDays: code.extensionDays, startsAt: code.startsAt, endsAt: code.endsAt });
  const devicesUnlocked = code.startsAt <= at
    ? (await tx.memberSession.findMany({ where: activeMemberSessionsWhere(account.id, at), select: { tokenHash: true } })).length
    : 0;
  await audit(tx, account.id, code.id, "access_granted", actor, at, { source: fields.source, devicesUnlocked });
  return { code, grant: { id: code.id, accountId: account.id, reference, planName: code.planName, startsAt: code.startsAt, endsAt: code.endsAt,
    source: fields.source, devicesUnlocked, ...(fields.paymentSubmissionId ? { paymentSubmissionId: fields.paymentSubmissionId } : {}) } };
}

export async function createAccessPeriod(tx: Prisma.TransactionClient, account: AccessAccount, fields: Creation, actor: string, at: Date,
  options?: AccessPeriodOptions): Promise<AccessGrant> {
  return (await recordAccessPeriod(tx, account, fields, actor, at, options)).grant;
}

export function trialDurationFields(days: number) {
  // The ledger's base duration has a 366-day constraint. Its existing extension column holds the remainder.
  const durationDays = Math.min(days, 366);
  return { durationDays, extensionDays: days - durationDays };
}

async function grantTrial(tx: Prisma.TransactionClient, account: AccessAccount, days: number, at: Date): Promise<AccessCode> {
  const { code } = await recordAccessPeriod(tx, account, { source: "trial", planName: "Free trial", ...trialDurationFields(days),
    priceUgx: 0, amountReceivedUgx: 0 }, "member", at);
  await audit(tx, account.id, code.id, "trial_activated", "member", at, { startsAt: code.startsAt, endsAt: code.endsAt });
  return code;
}

/** Called inside the registration transaction, which holds the newly created account row. */
export async function startRegistrationTrial(tx: Prisma.TransactionClient, account: MemberAccount, at: Date): Promise<AccessCode | null> {
  if (account.memberAdmittedAt?.getTime() !== +at || !account.phone || !account.passwordHash || account.blockedAt || account.erasedAt
    || trialStatus(account, await readTrial(tx, account.id), at)) return null;
  const days = offeredTrialDays(await lockSettings(tx, "member", at), account.trialOverrideDays, account.paidAccessOverride);
  return trialEndTime(+account.createdAt, days) !== null ? grantTrial(tx, account, days, at) : null;
}

/** Access periods without codes to send (068): every new period unlocks the account's signed-in devices directly. */
export function createAccessCodes({ database, now = Date.now, config, notifications = disabledMemberPaymentNotifications }: {
  database: DatabaseRuntime; now?: () => number; notifications?: PaymentNotifications;
  config?: Partial<Pick<AnalyticsConfig, "key" | "production">>;
}) {
  const create = createAccessPeriod;
  const revoke = revokeAccessPeriod;

  async function rechain(tx: Prisma.TransactionClient, accountId: string, at: Date) {
    const codes = await tx.accessCode.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: at }, source: { not: "referral" } } });
    for (const code of chainPeriods(codes, at, code => code.source === "trial" ? +code.endsAt - +code.startsAt
      : (code.durationDays + code.extensionDays) * subscriptionDayMs)) {
      const old = codes.find((row) => row.id === code.id)!;
      if (+old.startsAt !== +code.startsAt || +old.endsAt !== +code.endsAt) {
        await tx.accessCode.update({ where: { id: code.id }, data: { startsAt: code.startsAt, endsAt: code.endsAt } });
      }
    }
    await rechainRewardPeriods(tx, accountId, at);
  }

  async function accountForPhone(tx: Prisma.TransactionClient, phone: string, at: Date) {
    await tx.$executeRaw`INSERT INTO MemberAccount (id, phone, createdAt, lastSignInAt) VALUES (${randomUUID()}, ${phone}, ${at}, ${at})
      ON DUPLICATE KEY UPDATE id = id`;
    return tx.memberAccount.findUniqueOrThrow({ where: { phone } });
  }

  async function approval(tx: Prisma.TransactionClient, account: AccessAccount, fields: PaymentApproval,
    actor: string, at: Date, submissionId?: string, note?: string): Promise<CodeOutcome> {
    const transactionRef = normalizeTransactionId(fields.transactionRef), key = transactionKey(transactionRef);
    if (!key || transactionRef.length > 40 || !["mtn", "airtel"].includes(fields.network) || !validAmount(fields.amountReceivedUgx)) return invalid();
    // The existing singleton lock serializes owner confirmations across accounts and networks, independently of key rotation.
    const settings = await lockSettings(tx, actor, at);
    const receipt = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: { provider: fields.network, transactionKey: key } } });
    const duplicate = await tx.paymentSubmission.findFirst({ where: { approvedTxnKey: `${fields.network}:${key}` }, select: { id: true } });
    if (duplicate) return { status: "duplicate", message: "This transaction ID was already approved.", submissionId: duplicate.id };
    if (receipt) return { status: "duplicate", message: "This receipt is linked to a checkout. Use its receipt verification and ownership controls." };
    const existing = submissionId ? await tx.paymentSubmission.findUnique({ where: { id: submissionId } }) : null;
    if (submissionId && (!existing || existing.accountId !== account.id || !["pending", "superseded"].includes(existing.status))) return refused();
    const decision = { status: "approved", network: fields.network, transactionRef, amountReceivedUgx: fields.amountReceivedUgx,
      approvedTxnKey: `${fields.network}:${key}`, decidedAt: at, decidedBy: actor };
    // A top-up's purpose comes from the report, never the request: the money actually received becomes credit.
    if (existing?.purpose === "topup") {
      if (fields.amountReceivedUgx < walletRules.topUpMinUgx || fields.amountReceivedUgx > walletRules.topUpMaxUgx) {
        return invalid(`A top-up must be UGX ${walletRules.topUpMinUgx.toLocaleString("en-UG")} to ${walletRules.topUpMaxUgx.toLocaleString("en-UG")} received.`);
      }
      const submission = await tx.paymentSubmission.update({ where: { id: existing.id }, data: decision });
      await tx.paymentReceipt.create({ data: { id: randomUUID(), provider: fields.network, transactionKey: key, transactionId: transactionRef,
        verifiedAt: at, verifiedBy: actor, amountUgx: fields.amountReceivedUgx, recipient: settings[fields.network === "mtn" ? "mtnNumber" : "airtelNumber"] ?? "historical",
        receivedAt: at, intendedSubmissionId: submission.id, allocatedSubmissionId: submission.id, allocatedAt: at } });
      const entry = await appendWalletEntry(tx, account.id, { kind: "topup", amountUgx: fields.amountReceivedUgx, actor: "admin", at, paymentSubmissionId: submission.id });
      await audit(tx, account.id, submission.id, "payment_approved", actor, at, { purpose: "topup", amountReceivedUgx: fields.amountReceivedUgx,
        creditAddedUgx: fields.amountReceivedUgx, balanceUgx: entry.balanceAfter }, "payment");
      return { status: "credited", accountId: account.id, credit: { addedUgx: fields.amountReceivedUgx, balanceUgx: entry.balanceAfter },
        payment: formatPaymentReference(submission.reference), paymentSubmissionId: submission.id };
    }
    // Without an explicit choice, a report is approved for the plan it names.
    const planId = fields.planId ?? existing?.planId;
    const plan = planId ? await tx.subscriptionPlan.findUnique({ where: { id: planId } }) : null;
    if (!plan || plan.country !== "UG") return invalid("Choose a UGX plan.");
    // Keep the offer the member actually paid for. An administrator may explicitly choose another package, but editing
    // a package's price or duration while a report waits cannot silently change the pending purchase.
    const offer = existing?.planId === plan.id ? existing : plan;
    const final = { planId: plan.id, planName: "planName" in offer ? offer.planName : offer.name, durationDays: offer.durationDays ?? plan.durationDays,
      priceUgx: offer.priceUgx, ...decision };
    // What was received above the price actually charged becomes credit; a larger excess is more likely a typing slip.
    const excess = fields.amountReceivedUgx - final.priceUgx;
    if (excess < 0) return invalid(`UGX ${(-excess).toLocaleString("en-UG")} remains. Request the remaining payment before approval.`);
    const submission = existing ? await tx.paymentSubmission.update({ where: { id: existing.id }, data: final })
      : await tx.paymentSubmission.create({ data: { ...final, id: randomUUID(), accountId: account.id, reference: newReference().slice(2), source: "owner",
        submittedAt: at, claimedNetwork: fields.network, claimedTxnRef: final.transactionRef, claimedTxnKey: key, claimedAmountUgx: fields.amountReceivedUgx } });
    await tx.paymentReceipt.create({ data: { id: randomUUID(), provider: fields.network, transactionKey: key, transactionId: transactionRef,
      verifiedAt: at, verifiedBy: actor, amountUgx: fields.amountReceivedUgx, recipient: settings[fields.network === "mtn" ? "mtnNumber" : "airtelNumber"] ?? "historical",
      receivedAt: at, intendedSubmissionId: submission.id, allocatedSubmissionId: submission.id, allocatedAt: at } });
    const grant = await create(tx, account, { source: "payment", paymentSubmissionId: submission.id, planId: plan.id, planName: final.planName,
      durationDays: final.durationDays, priceUgx: final.priceUgx, termsVersion: existing?.termsVersion ?? null, ...(note ? { note } : {}) }, actor, at);
    const credit = excess > 0 ? await appendWalletEntry(tx, account.id, { kind: "overpayment", amountUgx: excess, actor: "admin", at,
      paymentSubmissionId: submission.id }) : null;
    await audit(tx, account.id, submission.id, "payment_approved", actor, at, { codeId: grant.id, amountReceivedUgx: fields.amountReceivedUgx,
      ...(credit ? { creditAddedUgx: excess, balanceUgx: credit.balanceAfter } : {}) }, "payment");
    return { status: "created", grant: { ...grant, payment: formatPaymentReference(submission.reference),
      ...(credit ? { credit: { addedUgx: excess, balanceUgx: credit.balanceAfter } } : {}) } };
  }

  /** A session that may act for its account now: authenticated, not mid-reset, unexpired, on an open account with a number. */
  async function currentMember(tx: Prisma.TransactionClient, member: MemberIdentity, at: Date) {
    const account = await lockMemberAccount(tx, member.accountId);
    const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
    return account && !account.blockedAt && !account.erasedAt && account.phone && session?.accountId === account.id
      && session.authenticatedAt && !session.passwordResetAt && session.expiresAt > at ? account : null;
  }
  const readAccessPolicy = (tx: Prisma.TransactionClient) => tx.subscriptionSettings.findUnique({ where: { id: 1 },
    select: { paywallMode: true, trialDays: true } });
  const salesOpen = async (tx: Prisma.TransactionClient, paidAccessOverride: boolean) =>
    paidAccessOverride || (await readAccessPolicy(tx))?.paywallMode === "on";
  const grantOf = (code: AccessCode): AccessGrant => ({ id: code.id, accountId: code.accountId, reference: `C-${code.reference}`, planName: code.planName,
    startsAt: code.startsAt, endsAt: code.endsAt, source: code.source, devicesUnlocked: 0 });

  async function notifyApproval(outcome: CodeOutcome, phone: string | null): Promise<CodeOutcome> {
    if (outcome.status === "credited") {
      let notification: PaymentNotificationStatus;
      try { notification = await notifications.credited({ paymentId: outcome.paymentSubmissionId, accountId: outcome.accountId, phone,
        reference: outcome.payment, addedUgx: outcome.credit.addedUgx, balanceUgx: outcome.credit.balanceUgx }); }
      catch { notification = "failed"; }
      return { ...outcome, notification };
    }
    if (outcome.status !== "created") return outcome;
    const { grant } = outcome;
    const { payment, paymentSubmissionId } = grant;
    if (!payment || !paymentSubmissionId) return outcome;
    let notification: PaymentNotificationStatus;
    try { notification = await notifications.approved({ paymentId: paymentSubmissionId, accountId: grant.accountId, phone,
      reference: payment, planName: grant.planName, expiresAt: grant.endsAt, ...(grant.credit ? { creditAddedUgx: grant.credit.addedUgx } : {}) }); }
    catch { notification = "failed"; }
    return { ...outcome, notification };
  }

  return Object.freeze({
    /** Legacy verified members can claim an unused offer. The same account lock covers the first paid grant. */
    async activateTrial(member: MemberIdentity): Promise<TrialActivation> {
      if (member.blocked || member.administrator) return { state: "forbidden" };
      return codeTransaction<TrialActivation>(database, async (tx, rollback) => {
        const account = await lockMemberAccount(tx, member.accountId);
        const at = new Date(now());
        const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
        if (!account?.phone || account.phone !== member.phone || !account.passwordHash || !account.phoneVerifiedAt || account.memberAdmittedAt
          || account.blockedAt || account.erasedAt
          || session?.accountId !== account.id || !session.authenticatedAt || session.passwordResetAt || session.expiresAt <= at)
          return rollback({ state: "forbidden" });
        const status = trialStatus(account, await readTrial(tx, account.id), at);
        if (status?.state === "active") return status;
        if (status?.state !== "available") return rollback({ state: "unavailable" });
        const settings = await lockSettings(tx, "member", at);
        const days = offeredTrialDays(settings, account.trialOverrideDays, account.paidAccessOverride);
        const endsAt = trialEndTime(+account.createdAt, days);
        if (endsAt === null) return rollback({ state: "disabled" });
        if (at < account.createdAt || +at >= endsAt) return rollback({ state: "unavailable" });
        const trial = await grantTrial(tx, account, days, at);
        return { state: "active", startsAt: trial.startsAt.toISOString(), endsAt: trial.endsAt.toISOString() };
      });
    },

    async manual(input: ManualGrant & ManualGrantTarget, actor: string): Promise<CodeOutcome> {
      const note = input.note.trim();
      const phone = "phone" in input ? normalizePhone(input.phone) : null;
      const freeGrant = "accountId" in input ? input.freeGrant : undefined;
      if ("phone" in input && !phone || !freeGrant && !note || note.length > 200 || !validAmount(input.amountReceivedUgx)
        || (!!input.network !== !!input.transactionRef) || input.transactionRef && !input.planId) return invalid();
      const batch = "accountId" in input && input.requestId ? { accountId: input.accountId, requestId: input.requestId } : null;
      // Bind a retry without copying the private note into the audit.
      // Keep the original namespace so in-flight retries still match stored grant fingerprints.
      const fingerprint = batch ? config?.key?.("subscriber-bulk-grant",
        JSON.stringify([batch.accountId, batch.requestId, input.planId ?? null, input.durationDays ?? null, note])) : null;
      if (batch && (!fingerprint || input.amountReceivedUgx !== 0 || input.network || input.transactionRef) || freeGrant && !batch) return invalid();
      let recipient: string | null = null;
      const outcome = await codeTransaction<CodeOutcome>(database, async (tx, rollback) => {
        if (phone && !validMobilePhone(phone) && !await tx.memberAccount.findUnique({ where: { phone } })) return rollback(invalid(newNumberInvalid));
        const account = "accountId" in input ? await lockMemberAccount(tx, input.accountId)
          : phone ? await accountForPhone(tx, phone, new Date(now())) : null;
        const at = new Date(now());
        if (!account?.phone || account.blockedAt || account.erasedAt) return rollback(refused());
        recipient = account.phone;
        if (batch) {
          const prior = await tx.ownerAuditEvent.findFirst({ where: { accountId: account.id, actor, action: "member_bulk_grant", targetId: batch.requestId },
            select: { details: true } });
          if (prior) return prior.details && typeof prior.details === "object" && "fingerprint" in prior.details && prior.details.fingerprint === fingerprint
            ? { status: "saved" } : rollback({ status: "refused", message: "This request ID was already used for a different grant." });
        }
        if (input.network && input.transactionRef && input.planId) {
          const outcome = await approval(tx, account, { network: input.network, transactionRef: input.transactionRef,
            planId: input.planId, amountReceivedUgx: input.amountReceivedUgx }, actor, at, undefined, note);
          return outcome.status === "created" || outcome.status === "credited" ? outcome : rollback(outcome);
        }
        const plan = input.planId ? await tx.subscriptionPlan.findUnique({ where: { id: input.planId } }) : null;
        if (freeGrant && await nextManualAccessAfter(tx, account.id, at) !== freeGrant.after) {
          return rollback({ status: "refused", message: "The access schedule changed. Refresh the account before reviewing this grant again." });
        }
        const days = (freeGrant ? input.durationDays ?? plan?.durationDays : plan?.durationDays ?? input.durationDays) ?? 0;
        if (!validDays(days) || input.planId && plan?.country !== "UG") return rollback(invalid());
        const grant = await create(tx, account, { source: "manual", planId: plan?.id ?? null,
          planName: plan?.name ?? "Manual", durationDays: days, priceUgx: plan?.priceUgx ?? 0, amountReceivedUgx: input.amountReceivedUgx,
          ...(note ? { note } : {}) },
        actor, at, { appendAfterCurrent: freeGrant !== undefined });
        if (batch) await writeOwnerAudit(tx, { at, actor, action: "member_bulk_grant", accountId: account.id,
          targetType: "member", targetId: batch.requestId, details: { fingerprint } });
        return { status: "created", grant };
      });
      return notifyApproval(outcome, recipient);
    },

    async approvePayment(id: string, fields: PaymentApproval, actor: string): Promise<CodeOutcome> {
      let phone: string | null = null;
      const outcome = await codeTransaction<CodeOutcome>(database, async (tx, rollback) => {
        phone = null;
        const submission = await tx.paymentSubmission.findUnique({ where: { id } });
        if (!submission) return rollback(refused());
        if (submission.workflowVersion === 2) return rollback(invalid("Use the receipt verification controls for this checkout."));
        if (["approved", "reversed"].includes(submission.status)) return rollback({ status: "duplicate", message: "This request was already approved.", submissionId: submission.id });
        const account = await lockMemberAccount(tx, submission.accountId);
        if (!account || account.blockedAt || account.erasedAt) return rollback(refused());
        phone = account.phone;
        const outcome = await approval(tx, account, fields, actor, new Date(now()), id);
        return outcome.status === "created" || outcome.status === "credited" ? outcome : rollback(outcome);
      });
      return notifyApproval(outcome, phone);
    },

    async revoke(id: string, reason: string, actor: string, accountId?: string): Promise<CodeOutcome> {
      if (!reason.trim() || reason.length > 32 || auditTextErrors({ reason })) return invalid();
      return codeTransaction(database, async (tx, rollback) => {
        const initial = await tx.accessCode.findUnique({ where: { id } });
        if (!initial || accountId && initial.accountId !== accountId) return rollback(refused());
        await lockMemberAccount(tx, initial.accountId);
        const code = await tx.accessCode.findUniqueOrThrow({ where: { id } });
        if (code.revokedAt || accountId && code.accountId !== accountId) return rollback(refused());
        const at = new Date(now());
        await revoke(tx, code, reason.trim(), actor, at); await rechain(tx, code.accountId, at);
        return { status: "saved" };
      });
    },

    async extend(id: string, days: number, actor: string, accountId?: string): Promise<CodeOutcome> {
      if (!validDays(days, 60)) return invalid();
      return codeTransaction(database, async (tx, rollback) => {
        const initial = await tx.accessCode.findUnique({ where: { id } });
        if (!initial || accountId && initial.accountId !== accountId) return rollback(refused());
        const account = await lockMemberAccount(tx, initial.accountId);
        const code = await tx.accessCode.findUniqueOrThrow({ where: { id } });
        if (code.revokedAt || accountId && code.accountId !== accountId || code.source === "referral" || code.extensionDays + days > 65_535
          || code.source === "trial" && account?.trialOverrideDays != null && account.trialOverrideDays <= 0) return rollback(refused());
        const at = new Date(now());
        const periods = await tx.accessCode.findMany({ where: { accountId: code.accountId, revokedAt: null, source: { not: "referral" } } });
        for (const period of extendPeriods(periods, id, days)) {
          if (period.id !== id && period.startsAt < code.endsAt) continue;
          await tx.accessCode.update({ where: { id: period.id }, data: { extensionDays: period.extensionDays, startsAt: period.startsAt, endsAt: period.endsAt } });
        }
        await rechainRewardPeriods(tx, code.accountId, at);
        await audit(tx, code.accountId, id, "code_extended", actor, at, { days });
        return { status: "saved" };
      });
    },

    async changeNumber(accountId: string, input: { newPhone: string; verifiedBy: "old-number" | "payment-details";
      loginChange?: { requestId: string; expectedPhone: string } }, actor: string): Promise<CodeOutcome & { destinationAccountId?: string }> {
      const phone = normalizePhone(input.newPhone);
      if (!phone || !["old-number", "payment-details"].includes(input.verifiedBy)) return invalid();
      const loginChange = input.loginChange;
      if (loginChange && (!validMobilePhone(phone) || isMemberAdminPhone(phone) || !uuid.test(loginChange.requestId))) {
        return invalid("Enter a valid mobile number outside the administrator allowlist.");
      }
      return codeTransaction(database, async (tx, rollback) => {
        const at = new Date(now());
        let destination = await tx.memberAccount.findUnique({ where: { phone } });
        if (!destination) {
          if (!validMobilePhone(phone)) return rollback(invalid(newNumberInvalid));
          destination = await tx.memberAccount.create({ data: { id: randomUUID(), phone, createdAt: at, lastSignInAt: at } });
        }
        if (destination.id === accountId) return rollback(invalid());
        const accountIds = [accountId, destination.id].sort();
        for (const id of accountIds) await lockMemberAccount(tx, id);
        const old = await tx.memberAccount.findUnique({ where: { id: accountId } });
        destination = await tx.memberAccount.findUniqueOrThrow({ where: { id: destination.id } });
        if (!old || old.blockedAt || old.erasedAt || destination.blockedAt || destination.erasedAt) return rollback(refused());
        if (loginChange) {
          if (old.phone !== loginChange.expectedPhone || isMemberAdminPhone(old.phone) || destination.phone !== phone) {
            return rollback({ status: "refused", message: "An account number changed. Reload the account and review the operation again." });
          }
          const prior = await tx.ownerAuditEvent.findFirst({ where: { accountId: destination.id, actor, action: "number_changed", AND: [
            { details: { path: "$.requestId", equals: loginChange.requestId } }, { details: { path: "$.previousAccountId", equals: accountId } },
          ] }, select: { id: true } });
          if (prior) return { status: "saved", destinationAccountId: destination.id };
        }
        if (await tx.paymentSubmission.count({ where: { accountId: { in: accountIds }, workflowVersion: 2, OR: [
          { status: { in: [...checkoutOpenStatuses] } }, { receiptClaims: { some: { receipt: { verifiedAt: { not: null }, allocatedSubmissionId: null } } } },
          ...accountIds.map(id => activeHostedCheckoutWhere(id, at)),
        ] } })) return rollback(invalid("Resolve open payment requests and unapplied receipts before changing the account number."));
        if (await tx.tipsterSlipPurchase.count({ where: { accountId: { in: accountIds }, status: "pending" } }))
          return rollback(invalid("Resolve pending slip payments before changing the account number."));
        const codes = await tx.accessCode.findMany({ where: { accountId, revokedAt: null, endsAt: { gt: at } } });
        const rewards = codes.filter(code => code.source === "referral");
        const days = remainingDays(codes.filter(code => code.source !== "referral"), at), credit = await lockedCredit(tx, accountId) ?? 0;
        const foreign = await tx.walletEntry.groupBy({ by: ["currency"], where: { accountId, currency: { not: "UGX" } },
          _sum: { amountUgx: true } });
        if (foreign.some(row => row._sum.amountUgx) || credit && memberCountry(destination.phone) !== "UG")
          return rollback(invalid("Wallet balances cannot move between currencies. Resolve the balance before changing the number."));
        // Reports never change account, so a waiting top-up would be credited to the old number: decide it first.
        if (await tx.paymentSubmission.count({ where: { accountId, purpose: "topup", status: { in: ["pending", "superseded"] } } })) {
          return rollback(invalid("Approve or reject the waiting credit top-up first, so its credit moves too."));
        }
        const referralBalance = (await tx.referralCredit.aggregate({ where: { accountId }, _sum: { days: true } }))._sum.days ?? 0;
        if (days === 0 && credit === 0 && !rewards.length && referralBalance === 0) return rollback(invalid("There is no remaining access or credit to move."));
        if (days !== 0 && !validDays(days)) return rollback(invalid("Remaining access must be between 1 and 366 days."));
        const grant = days ? await create(tx, destination, { source: "number-change", planName: "Transferred access", durationDays: days, priceUgx: 0 }, actor, at) : null;
        for (const code of codes.filter(code => code.source !== "referral")) await revoke(tx, code, "number-change", actor, at, grant?.id, { verifiedBy: input.verifiedBy });
        // Move earned periods intact: do not round a partial day up or turn it into paid access.
        if (rewards.length) {
          await tx.memberSession.updateMany({ where: { accountId, accessCodeId: { in: rewards.map(code => code.id) } }, data: { codeEnteredAt: null, accessCodeId: null } });
          for (const code of rewards) await tx.accessCode.update({ where: { id: code.id }, data: { accountId: destination.id } });
          await rechainRewardPeriods(tx, destination.id, at);
        }
        // The move is recorded before its own ledger rows: credit at or before the old account's newest entry moved with the
        // person, which is how a later reversal finds who holds it.
        await tx.accountMove.create({ data: { fromAccountId: accountId, toAccountId: destination.id, fromEntryNumber: await lastEntryNumber(tx, accountId),
          movedAt: new Date(now()) } });
        await invalidatePasswordResetRequests(tx, accountId, at);
        await invalidatePasswordResetRequests(tx, destination.id, at);
        await transferReferralReviewClaims(tx, accountId, destination.id);
        if (referralBalance > 0) {
          const moveKey = randomUUID();
          await tx.referralCredit.createMany({ data: [
            { id: randomUUID(), accountId, days: -referralBalance, kind: "transfer", requestKey: `move-out:${moveKey}`, createdAt: at },
            { id: randomUUID(), accountId: destination.id, days: referralBalance, kind: "transfer", requestKey: `move-in:${moveKey}`, createdAt: at },
          ] });
        }
        // Credit follows the person, a debt included; both accounts are already locked in sorted order.
        if (credit) {
          await appendWalletEntry(tx, accountId, { kind: "transfer", amountUgx: -credit, actor: "admin", at, note: "Moved to the account's new number", allowNegative: true });
          await appendWalletEntry(tx, destination.id, { kind: "transfer", amountUgx: credit, actor: "admin", at, note: "Moved from the account's old number", allowNegative: true });
        }
        if (old.autoRenew) {
          await tx.memberAccount.update({ where: { id: accountId }, data: { autoRenew: false } });
          await tx.memberAccount.update({ where: { id: destination.id }, data: { autoRenew: true, autoRenewPlanId: old.autoRenewPlanId,
            autoRenewTermsVersion: old.autoRenewTermsVersion } });
        }
        await audit(tx, destination.id, grant?.id ?? destination.id, "number_changed", actor, at, { previousAccountId: accountId, verifiedBy: input.verifiedBy, days,
          creditMovedUgx: credit, ...(loginChange ? { requestId: loginChange.requestId } : {}) }, grant ? "access-code" : "member");
        const confirmed = loginChange ? { destinationAccountId: destination.id } : {};
        return grant ? { status: "created", grant, ...confirmed } : { status: "saved", ...confirmed };
      });
    },

    async reversePayment(id: string, reason: PaymentReversalReason, actor: string, details?: PaymentReversalDetails): Promise<CodeOutcome & { carriedOtherDays?: boolean }> {
      if (!paymentReversalReasons.includes(reason)) return invalid();
      // Discover account locks first, then re-read the chain while holding all of them. A concurrent transfer retries discovery.
      for (let attempt = 0; attempt < 4; attempt++) {
        const chain = await database.query(async (tx) => {
          const rows: AccessCode[] = [];
          let code = await tx.accessCode.findUnique({ where: { paymentSubmissionId: id } });
          while (code && !rows.some((row) => row.id === code!.id)) { rows.push(code); code = code.replacedById ? await tx.accessCode.findUnique({ where: { id: code.replacedById } }) : null; }
          return rows;
        });
        const owner = await database.query((tx) => tx.paymentSubmission.findUnique({ where: { id }, select: { accountId: true } }));
        // Number changes moved the person: the debt for credit they took along follows them to the account holding it now.
        const moves = owner ? await database.query(async (tx) => {
          const given = await tx.walletEntry.findFirst({ where: { paymentSubmissionId: id, accountId: owner.accountId, kind: { in: ["topup", "overpayment"] } },
            select: { entryNumber: true } });
          return given ? creditPath(tx, owner.accountId, given.entryNumber) : [];
        }) : [];
        const locked = [...new Set([...chain.map((row) => row.accountId), ...owner ? [owner.accountId] : [], ...moves])].sort();
        const outcome = await codeTransaction<CodeOutcome | { status: "retry"; }>(database, async (tx, rollback) => {
          for (const accountId of locked) await lockMemberAccount(tx, accountId);
          const submission = await tx.paymentSubmission.findUnique({ where: { id } });
          if (!submission || submission.status !== "approved" || !locked.includes(submission.accountId)) return rollback(refused());
          if (submission.workflowVersion === 2) return rollback(invalid("Use checkout reconciliation and ownership resolution for these allocated receipts."));
          const topup = submission.purpose === "topup";
          if (!topup && !chain.length) return rollback(refused());
          let live = topup ? null : await tx.accessCode.findUniqueOrThrow({ where: { paymentSubmissionId: id } });
          const visited = new Set<string>();
          while (live?.replacedById) {
            if (visited.has(live.id)) return rollback(refused());
            visited.add(live.id); live = await tx.accessCode.findUniqueOrThrow({ where: { id: live.replacedById } });
            if (!locked.includes(live.accountId)) return rollback({ status: "retry" });
          }
          const given = await tx.walletEntry.findFirst({ where: { paymentSubmissionId: id, accountId: submission.accountId, kind: { in: ["topup", "overpayment"] } } });
          // The debt goes where the credit went: along each number change made after it was given, to the account holding it
          // now. Credit an old account got after its move stayed there, and so does its debt.
          const path = given ? await creditPath(tx, submission.accountId, given.entryNumber) : [submission.accountId];
          if (path.some((accountId) => !locked.includes(accountId))) return rollback({ status: "retry" });
          const holderId = path.at(-1)!;
          const holder = await tx.memberAccount.findUnique({ where: { id: holderId }, select: { erasedAt: true } });
          const at = new Date(now());
          await tx.paymentSubmission.update({ where: { id }, data: { status: "reversed", reversedAt: at, reverseReason: reason } });
          if (live && !live.revokedAt) { await revoke(tx, live, reason, actor, at); await rechain(tx, live.accountId, at); }
          // The credit this payment gave is taken back even if spent: only here (and with a moved debt) may a balance go negative.
          // Erasure already forfeited it and nobody can spend on an erased account, so no debt is recorded there.
          const debit = given && holder && !holder.erasedAt ? await appendWalletEntry(tx, submission.accountId, { kind: "reversal", amountUgx: -given.amountUgx,
            actor: "admin", at, paymentSubmissionId: id, allowNegative: true,
            note: reason === "network-reversal" ? "Payment reversed by the network" : "Payment approved on the wrong account" }) : null;
          // The reversal row must name its payment's own account (composite key); the debt then moves like a number change's.
          const moved = debit && holderId !== submission.accountId ? await (async () => {
            await appendWalletEntry(tx, submission.accountId, { kind: "transfer", amountUgx: given!.amountUgx, actor: "admin", at, allowNegative: true,
              note: "Reversed payment debt moved to the new number" });
            return appendWalletEntry(tx, holderId, { kind: "transfer", amountUgx: -given!.amountUgx, actor: "admin", at, allowNegative: true,
              note: "Reversed payment debt moved from the old number" });
          })() : null;
          await audit(tx, submission.accountId, id, "payment_reversed", actor, at, { reason, ...(live ? { liveCodeId: live.id } : {}),
            ...(details ? { reasons: details.reasons, ...(details.note ? { note: details.note } : {}) } : {}),
            ...(debit ? { creditDebitedUgx: given!.amountUgx, balanceUgx: (moved ?? debit).balanceAfter, ...(moved ? { debtAccountId: holderId } : {}) } : {}) }, "payment");
          return { status: "saved", carriedOtherDays: live?.source === "number-change" };
        });
        if (outcome.status !== "retry") return outcome;
      }
      return refused();
    },

    /**
     * Buys a plan with credit at once, without approval. requestKey (a client UUID) makes a repeated submit return the first
     * purchase instead of buying twice. The period starts at the end of the account's chain, or now after a lapse.
     */
    async purchaseWithCredit(member: MemberIdentity, input: { planId: string; requestKey: string; accepted: boolean }): Promise<CodeOutcome> {
      if (typeof input.planId !== "string" || !uuid.test(input.planId) || typeof input.requestKey !== "string" || !uuid.test(input.requestKey)) return invalid();
      return codeTransaction<CodeOutcome>(database, async (tx, rollback) => {
        const at = new Date(now()), account = await currentMember(tx, member, at);
        if (!account || member.administrator) return rollback(refused());
        const requestKey = `buy:${account.id}:${input.requestKey}`; // 77 characters, within the 80-character column
        const replay = await tx.walletEntry.findUnique({ where: { requestKey }, include: { accessCode: true } });
        if (replay?.accessCode && replay.accessCode.planId !== input.planId) {
          return rollback(invalid(`Your earlier purchase of ${replay.accessCode.planName} from credit went through. Refresh to see it.`));
        }
        if (replay?.accessCode) return { status: "created", grant: { ...grantOf(replay.accessCode), credit: { addedUgx: replay.amountUgx, balanceUgx: replay.balanceAfter } } };
        const settings = effectiveSubscriptionSettings(await lockSettings(tx, "member", at), account.paidAccessOverride);
        if (!subscriptionCheckoutPublished(settings, config?.production === true, "UG")) return rollback(refused());
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: input.planId } });
        if (!plan?.active || plan.country !== "UG" || memberCountry(account.phone) !== "UG") return rollback(invalid("Choose a matching UGX plan."));
        if (!input.accepted && !await acceptedTerms(tx, member, at)) return rollback(invalid("Accept the terms to continue."));
        const balance = await spendableCredit(tx, account.id);
        if (balance === null || balance < plan.priceUgx) return rollback(insufficient());
        const grant = await create(tx, account, { source: "credit", planId: plan.id, planName: plan.name, durationDays: plan.durationDays, priceUgx: plan.priceUgx,
          termsVersion: termsNotice.reviewedOn }, "member", at);
        const entry = await appendWalletEntry(tx, account.id, { kind: "purchase", amountUgx: -plan.priceUgx, actor: "member", at, accessCodeId: grant.id, requestKey });
        await audit(tx, account.id, grant.id, "credit_spent", "member", at, { priceUgx: plan.priceUgx, balanceUgx: entry.balanceAfter });
        return { status: "created", grant: { ...grant, credit: { addedUgx: -plan.priceUgx, balanceUgx: entry.balanceAfter } } };
      });
    },

    /**
     * Renews one account from credit when its chain ends within the lead and the credit covers the auto-renew plan. The due
     * check runs again under the account lock and the request key names the chain end it renews, so the background job and a
     * member's request can race safely: the second finds nothing due. maxLapseMs bounds how long ago the chain may have
     * ended (the job's limit); a member's own request has none, and the new period then starts now, never backdated.
     */
    async renewDue(accountId: string, { maxLapseMs }: { maxLapseMs?: number } = {}): Promise<"renewed" | "skipped"> {
      let renewed: { phone: string | null; grant: AccessGrant; balanceUgx: number } | null = null;
      // A cheap look outside the transaction (whose snapshot must start after the lock): most callers have nothing due.
      const due = await database.query(async (tx) => {
        const peek = await tx.memberAccount.findUnique({ where: { id: accountId }, select: { autoRenew: true, autoRenewPlanId: true } });
        if (!peek?.autoRenew || !peek.autoRenewPlanId) return false;
        const end = await tx.accessCode.findFirst({ where: { accountId, revokedAt: null }, orderBy: { endsAt: "desc" }, select: { endsAt: true, source: true } });
        const at = new Date(now());
        return !!end && end.source !== "trial" && !(end.source === "referral" && end.endsAt > at) && renewalDue(end.endsAt, at, walletRules.renewLeadMs, maxLapseMs)
          && !await tx.walletEntry.findUnique({ where: { requestKey: `renewal:${accountId}:${+end.endsAt}` }, select: { id: true } });
      });
      if (!due) return "skipped";
      const outcome = await codeTransaction<"renewed" | "skipped">(database, async (tx) => {
        renewed = null;
        const account = await lockMemberAccount(tx, accountId);
        if (!account || account.blockedAt || account.erasedAt || !account.phone || !account.autoRenew || !account.autoRenewPlanId) return "skipped";
        const at = new Date(now());
        const latest = await tx.accessCode.findFirst({ where: { accountId, revokedAt: null }, orderBy: { endsAt: "desc" }, select: { endsAt: true, source: true } });
        if (!latest || latest.source === "trial" || latest.source === "referral" && latest.endsAt > at
          || !renewalDue(latest.endsAt, at, walletRules.renewLeadMs, maxLapseMs) || !await salesOpen(tx, account.paidAccessOverride)) return "skipped";
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: account.autoRenewPlanId } });
        const balance = await spendableCredit(tx, accountId);
        if (!plan?.active || plan.country !== "UG" || memberCountry(account.phone) !== "UG" || balance === null || balance < plan.priceUgx) return "skipped";
        // One renewal per period end. If the owner revoked it, the same end is not bought again; the member buys by hand.
        const requestKey = `renewal:${accountId}:${+latest.endsAt}`;
        if (await tx.walletEntry.findUnique({ where: { requestKey }, select: { id: true } })) return "skipped";
        const grant = await create(tx, account, { source: "renewal", planId: plan.id, planName: plan.name, durationDays: plan.durationDays, priceUgx: plan.priceUgx,
          termsVersion: account.autoRenewTermsVersion }, "system:auto-renew", at);
        const entry = await appendWalletEntry(tx, accountId, { kind: "renewal", amountUgx: -plan.priceUgx, actor: "system", at, accessCodeId: grant.id, requestKey });
        await audit(tx, accountId, grant.id, "credit_renewed", "system:auto-renew", at, { priceUgx: plan.priceUgx, balanceUgx: entry.balanceAfter });
        renewed = { phone: account.phone, grant, balanceUgx: entry.balanceAfter };
        return "renewed";
      });
      const done = renewed as { phone: string | null; grant: AccessGrant; balanceUgx: number } | null;
      if (outcome === "renewed" && done) {
        try { await notifications.renewed({ accessCodeId: done.grant.id, accountId, phone: done.phone, planName: done.grant.planName,
          expiresAt: done.grant.endsAt, balanceUgx: done.balanceUgx }); }
        catch { /* A renewal stands whether or not its SMS is delivered. */ }
      }
      return outcome;
    },

    /**
     * Turns auto-renewal on for an active plan, or off. New enrollment requires spendable wallet credit. Opting in or
     * changing the plan records acceptance of the current terms. Turning it off works even while sales are closed.
     */
    async setAutoRenew(member: MemberIdentity, input: { on: boolean; planId?: string; accepted?: boolean }): Promise<CodeOutcome> {
      if (typeof input.on !== "boolean" || input.on && (typeof input.planId !== "string" || !uuid.test(input.planId))) return invalid();
      return codeTransaction<CodeOutcome>(database, async (tx, rollback) => {
        const at = new Date(now()), account = await currentMember(tx, member, at);
        if (!account || member.administrator) return rollback(refused());
        if (input.on) {
          const settings = effectiveSubscriptionSettings(await lockSettings(tx, "member", at), account.paidAccessOverride);
          const plan = await tx.subscriptionPlan.findUnique({ where: { id: input.planId! } });
          if (!plan?.active || plan.country !== "UG" || memberCountry(account.phone) !== "UG" || !subscriptionCheckoutPublished(settings, config?.production === true, "UG")) return rollback(invalid("Choose a plan to renew."));
          if (!account.autoRenew && (await spendableCredit(tx, account.id) ?? 0) <= 0) {
            return rollback(insufficient("Add wallet credit to turn on auto-renewal."));
          }
          if (!input.accepted && !await acceptedTerms(tx, member, at)) return rollback(invalid("Accept the terms to continue."));
          await tx.memberAccount.update({ where: { id: account.id }, data: { autoRenew: true, autoRenewPlanId: plan.id, autoRenewTermsVersion: termsNotice.reviewedOn } });
        } else await tx.memberAccount.update({ where: { id: account.id }, data: { autoRenew: false } });
        await audit(tx, account.id, account.id, "auto_renew_changed", "member", at, { on: input.on, ...(input.on ? { planId: input.planId } : {}) }, "member");
        return { status: "saved" };
      });
    },

    /** Owner correction of an account's credit. It may lift a negative balance but never make one. */
    async adjustCredit(accountId: string, amountUgx: number, note: string | undefined, actor: string,
      { requestId, expectedBalanceUgx }: Readonly<{ requestId?: string; expectedBalanceUgx?: number }> = {}): Promise<CodeOutcome> {
      const reason = note?.trim() || "Administrator credit correction";
      if (!Number.isSafeInteger(amountUgx) || amountUgx === 0 || Math.abs(amountUgx) > walletRules.adjustmentMaxUgx || !validNote(reason)) {
        return invalid(`Enter a whole amount up to UGX ${walletRules.adjustmentMaxUgx.toLocaleString("en-UG")}. Keep any reason short and omit long numbers.`);
      }
      if (requestId !== undefined && !uuid.test(requestId) || expectedBalanceUgx !== undefined && !Number.isSafeInteger(expectedBalanceUgx)) return invalid();
      const requestKey = requestId ? `ca:${accountId}:${requestId}` : undefined;
      return codeTransaction<CodeOutcome>(database, async (tx, rollback) => {
        const account = await lockMemberAccount(tx, accountId);
        if (!account || account.erasedAt) return rollback(refused());
        const previous = requestKey ? await tx.walletEntry.findUnique({ where: { requestKey },
          select: { accountId: true, amountUgx: true, balanceAfter: true, note: true, kind: true } }) : null;
        if (previous) return previous.accountId === accountId && previous.kind === "adjustment" && previous.amountUgx === amountUgx && previous.note === reason
          ? { status: "saved", balanceUgx: previous.balanceAfter }
          : rollback({ status: "refused", message: "This correction request was already used. Review the balance before submitting again." });
        if (expectedBalanceUgx !== undefined && expectedBalanceUgx !== account.creditUgx) {
          return rollback({ status: "refused", message: "The credit balance changed. Reload the account and review the correction again." });
        }
        if (amountUgx < 0 && account.creditUgx + amountUgx < await reservedWalletCredit(tx, accountId)) {
          return rollback(insufficient("This correction exceeds the unreserved balance."));
        }
        const at = new Date(now());
        try {
          const entry = await appendWalletEntry(tx, accountId, { kind: "adjustment", amountUgx, actor: "admin", at, note: reason, ...(requestKey ? { requestKey } : {}) });
          await audit(tx, accountId, accountId, "credit_adjusted", actor, at, { amountUgx, balanceUgx: entry.balanceAfter, walletEntryId: entry.id }, "member");
          return { status: "saved", balanceUgx: entry.balanceAfter };
        } catch (error) {
          if (error instanceof InsufficientCredit) return rollback(insufficient("This adjustment would leave a negative balance."));
          throw error;
        }
      });
    },

    /** A lightweight account summary for private navigation. */
    async subscriptionStatus(member: MemberIdentity): Promise<SubscriptionStatus | null> {
      if (member.blocked) return null;
      return database.query(async (tx) => {
        const at = new Date(now());
        const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash }, select: {
          accountId: true, authenticatedAt: true, passwordResetAt: true, expiresAt: true,
          account: { select: { blockedAt: true, erasedAt: true, createdAt: true, creditUgx: true, autoRenew: true, trialEligibleAt: true,
            trialForfeitedAt: true, trialOverrideDays: true, paidAccessOverride: true,
            autoRenewPlan: { select: { country: true, priceUgx: true, active: true } },
            codes: { where: { OR: [{ revokedAt: null, endsAt: { gt: at } }, { source: "trial" }] }, orderBy: [...latestTrialOrder],
              select: { startsAt: true, endsAt: true, revokedAt: true, source: true } },
            _count: { select: { codes: { where: { revokedAt: null, startsAt: { lte: at }, endsAt: { lte: at }, source: { not: "referral" } } } } },
            submissions: { orderBy: [{ submittedAt: "desc" }, { id: "desc" }], take: 1, select: { status: true } },
          } },
        } });
        if (!session || session.accountId !== member.accountId || !session.authenticatedAt || session.passwordResetAt
          || session.expiresAt <= at || session.account.blockedAt || session.account.erasedAt) return null;
        const { creditUgx, autoRenew, autoRenewPlan, codes, paidAccessOverride } = session.account;
        const live = codes.filter(code => !code.revokedAt && code.endsAt > at);
        // Renewal also needs open sales and a period end not yet renewed (a renewal the owner revoked is not bought again);
        // those are read only when the rest would renew.
        const end = live.reduce<(typeof live)[number] | null>((latest, code) => !latest || code.endsAt > latest.endsAt ? code : latest, null);
        const covered = autoRenew && !!autoRenewPlan?.active && autoRenewPlan.country === "UG" && memberCountry(member.phone) === "UG"
          && creditUgx >= autoRenewPlan.priceUgx && !!end && end.source !== "trial"
          && !live.some(code => code.source === "referral");
        const renewsFromCredit = covered && !await tx.walletEntry.findUnique({ where: { requestKey: `renewal:${session.accountId}:${+end.endsAt}` }, select: { id: true } })
          && await salesOpen(tx, paidAccessOverride) && creditUgx - await reservedWalletCredit(tx, session.accountId) >= autoRenewPlan.priceUgx;
        // The newest report decides, unless an older report of the other purpose still waits (a plan and a top-up may both).
        const paymentPending = ["pending", "superseded"].includes(session.account.submissions[0]?.status ?? "")
          || !!session.account.submissions[0] && await tx.paymentSubmission.count({ where: { accountId: session.accountId, status: "pending" } }) > 0;
        const activeUntil = activeSubscriptionUntil(live.filter(code => code.source !== "referral"), at);
        let trial = session.account.trialOverrideDays != null && session.account.trialOverrideDays <= 0
          ? undefined : trialStatus(session.account, codes.find(code => code.source === "trial"), at);
        if (trial?.state === "available") {
          const days = offeredTrialDays(await readAccessPolicy(tx), session.account.trialOverrideDays, paidAccessOverride);
          const end = trialEndTime(+session.account.createdAt, days);
          if (end !== null) {
            const startsAt = session.account.createdAt, endsAt = new Date(end);
            if (at >= endsAt) trial = { state: "expired", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
            else if (session.account.trialOverrideDays != null) trial = { state: "available", days };
          }
        }
        return { activeUntil, paymentPending, creditUgx, autoRenew, renewsFromCredit,
          ...(trial ? { trial } : {}),
          ...(!activeUntil && session.account._count.codes > 0 ? { expired: true } : {}) };
      });
    },

    async accountView(member: MemberIdentity) {
      if (member.blocked) return null;
      return database.transaction(async (tx) => {
        const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash }, include: { account: true } });
        const at = new Date(now());
        if (!session || session.accountId !== member.accountId || !session.authenticatedAt || session.passwordResetAt
          || session.expiresAt <= at || session.account.blockedAt || session.account.erasedAt) return null;
        const codes = await tx.accessCode.findMany({ where: { accountId: member.accountId, revokedAt: null }, orderBy: { startsAt: "asc" },
          select: { id: true, startsAt: true, endsAt: true, durationDays: true, extensionDays: true, revokedAt: true, planName: true } });
        const devices = await tx.memberSession.findMany({ where: activeMemberSessionsWhere(member.accountId, at),
          orderBy: { lastSeenAt: "desc" }, select: { tokenHash: true, lastSeenAt: true } });
        return { codes, devices };
      }, options);
    },
  });
}
export type AccessCodes = ReturnType<typeof createAccessCodes>;
