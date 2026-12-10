import "server-only";
import { createHash } from "node:crypto";
import { auditDateBounds, type AuditFilters } from "../../domain/admin-audit.ts";
import { getReportingDate, getReportingDayBounds, addReportingDays, parseReportingDate, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import type { OwnerOverview, OwnerAccount, OwnerUser, OwnerAuditRow, OwnerPaymentSummary } from "../../domain/owner-members.ts";
import { normalizePhone } from "../../domain/phone.ts";
import { formatPaymentReference } from "../../domain/payment.ts";
import { authCopy } from "../../i18n/messages/auth.ts";
import { getAnalyticsConfig, type AnalyticsConfig } from "../analytics/analytics-config.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { lockMemberAccount, type CodeOutcome } from "../members/access-codes.ts";
import { activeHostedCheckoutWhere } from "../members/hosted-checkout.ts";
import { isMemberAdminPhone } from "../members/member-admin.ts";
import { activeMemberSessionsWhere, memberSessionRules } from "../members/member-sessions.ts";
import { invalidatePasswordResetRequests } from "../members/password-reset-state.ts";
import { decide } from "../members/settings.ts";
import { appendWalletEntry, lockedCredit, walletHistory } from "../members/wallet.ts";
import { createPaymentReview } from "./payment-review.ts";
import { readUserAccessSummary, userAccessAccountSelect } from "./user-access.ts";
import { auditTextErrors, ownerAuditActions, writeOwnerAudit } from "./audit.ts";
import { deleteUser } from "./delete-user.ts";
import { countedManualWhere, countedPaymentWhere } from "./revenue.ts";
import { rememberRegistrationPhone } from "../members/referrals.ts";
import { scrubReferralReviewEvidence } from "../members/referral-reviews.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { checkoutOpenStatuses } from "../../domain/checkout.ts";

export function revenueBounds(now: number) {
  const today = getReportingDate(utcInstantFromEpochMilliseconds(now));
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const week = addReportingDays(today, -(weekday + 6) % 7), month = parseReportingDate(today.slice(0, 7) + "-01");
  return {
    today: new Date(getReportingDayBounds(today).startInclusive),
    week: new Date(getReportingDayBounds(week).startInclusive),
    month: new Date(getReportingDayBounds(month).startInclusive),
  };
}
export function createUsers(database: DatabaseRuntime, now = Date.now, config?: Pick<AnalyticsConfig, "key">) {
  return {
    async pendingPayments(): Promise<readonly OwnerPaymentSummary[]> {
      return database.query(async tx => (await tx.paymentSubmission.findMany({ where: { status: { in: [...checkoutOpenStatuses] } },
        orderBy: [{ submittedAt: "asc" }, { id: "asc" }], take: 2,
        select: { id: true, reference: true, claimedNetwork: true, claimedAmountUgx: true, submittedAt: true } }))
        .map(row => ({ id: row.id, reference: formatPaymentReference(row.reference), network: row.claimedNetwork,
          amount: row.claimedAmountUgx, submittedAt: row.submittedAt.toISOString() })));
    },
    async overview(): Promise<OwnerOverview> {
      const at = new Date(now()), bounds = revenueBounds(+at);
      return database.query(async tx => {
        const revenueByStart = new Map<number, Promise<number>>();
        function revenue(since: Date) {
          const start = since.getTime();
          const existing = revenueByStart.get(start);
          if (existing) return existing;

          const range = { gte: since, lte: at };
          const total = Promise.all([
            tx.paymentSubmission.aggregate({ where: countedPaymentWhere(range), _sum: { amountReceivedUgx: true } }),
            tx.accessCode.aggregate({ where: countedManualWhere(range), _sum: { amountReceivedUgx: true } }),
          ]).then(([payments, manual]) => (payments._sum.amountReceivedUgx ?? 0) + (manual._sum.amountReceivedUgx ?? 0));
          revenueByStart.set(start, total);
          return total;
        }
        const [pending, active, todayRevenue, weekRevenue, monthRevenue, trials, busy, credit] = await Promise.all([
          tx.paymentSubmission.count({ where: { status: { in: [...checkoutOpenStatuses] } } }),
          // Trace payment ancestry only for currently active periods, using the replacement index for each preceding period.
          tx.$queryRaw<{ total: bigint }[]>`WITH RECURSIVE ActiveLineage AS (
            SELECT c.id, c.accountId FROM AccessCode c JOIN MemberAccount a ON a.id = c.accountId
            WHERE c.revokedAt IS NULL AND c.startsAt <= ${at} AND c.endsAt > ${at}
              AND a.blockedAt IS NULL AND a.erasedAt IS NULL
            UNION DISTINCT
            SELECT prior.id, l.accountId FROM AccessCode prior JOIN ActiveLineage l ON prior.replacedById = l.id
          ) SELECT COUNT(DISTINCT l.accountId) AS total FROM ActiveLineage l JOIN AccessCode c ON c.id = l.id
            LEFT JOIN PaymentSubmission p ON p.id = c.paymentSubmissionId
            WHERE (c.source = 'payment' AND p.status = 'approved' AND p.reversedAt IS NULL)
              OR (c.source = 'manual' AND c.amountReceivedUgx > 0)
              OR (c.source IN ('credit', 'renewal') AND c.priceUgx > 0)`,
          revenue(bounds.today), revenue(bounds.week), revenue(bounds.month),
          tx.accessCode.count({ where: { source: "trial", createdAt: { gte: bounds.week, lte: at } } }),
          tx.ownerAuditEvent.count({ where: { action: "uploads_busy", at: { gte: bounds.week, lte: at } } }),
          tx.$queryRaw<{ held: Prisma.Decimal | null; owed: Prisma.Decimal | null }[]>`
            SELECT SUM(CASE WHEN creditUgx > 0 THEN creditUgx ELSE 0 END) AS held,
              SUM(CASE WHEN creditUgx < 0 THEN -creditUgx ELSE 0 END) AS owed
            FROM MemberAccount WHERE erasedAt IS NULL AND creditUgx <> 0`,
        ]);
        return { pending, active: Number(active[0]?.total ?? 0), todayRevenue, weekRevenue, monthRevenue, trials, busy,
          creditHeld: Number(credit[0]?.held ?? 0), creditOwed: Number(credit[0]?.owed ?? 0) };
      });
    },
    async search(input = ""): Promise<readonly OwnerAccount[]> {
      const phone = input ? normalizePhone(input) : null;
      if (input && !phone) return [];
      return database.query(async tx => (await tx.memberAccount.findMany({ where: phone ? { phone } : {}, orderBy: { lastSignInAt: "desc" }, take: 100,
        select: { id: true, phone: true, blockedAt: true, erasedAt: true, lastSignInAt: true } })).map(r => ({ id: r.id, phone: r.phone, status: r.erasedAt ? "erased" : r.blockedAt ? "blocked" : "open", lastSignInAt: r.lastSignInAt.toISOString() })));
    },
    async detail(id: string, { workspace = false } = {}): Promise<OwnerUser | null> {
      return database.query(async tx => {
        const account = await tx.memberAccount.findUnique({ where: { id }, select: { ...userAccessAccountSelect, blockedReason: true,
          lastSignInAt: true, creditUgx: true, autoRenew: true, autoRenewPlan: { select: { name: true } } } });
        if (!account) return null;
        const at = new Date(now());
        const [access, codes, submissions, devices, wallet] = await Promise.all([
          workspace ? readUserAccessSummary(tx, account, at).catch(() => undefined) : undefined,
          workspace ? [] : createPaymentReview(database, now).codes("", "all", id),
          workspace ? [] : tx.paymentSubmission.findMany({ where: { accountId: id }, orderBy: { submittedAt: "desc" }, take: 100, select: { id: true, reference: true, status: true, purpose: true, planName: true, claimedAmountUgx: true, amountReceivedUgx: true, submittedAt: true } }),
          tx.memberSession.findMany({ where: activeMemberSessionsWhere(id, at),
            select: { tokenHash: true, createdAt: true, lastSeenAt: true, expiresAt: true }, orderBy: [{ lastSeenAt: "desc" }, { tokenHash: "asc" }] }),
          workspace ? [] : walletHistory(tx, id, 100),
        ]);
        return { id: account.id, phone: account.phone, blockedReason: account.blockedReason,
          creditUgx: account.creditUgx, autoRenew: account.autoRenew, autoRenewPlanName: account.autoRenewPlan?.name ?? null, wallet, ...(workspace ? {
          createdAt: account.createdAt.toISOString(), phoneVerifiedAt: account.phoneVerifiedAt?.toISOString() ?? null, ...(access ? { access } : {}),
        } : {}),
          blockedAt: account.blockedAt?.toISOString() ?? null, erasedAt: account.erasedAt?.toISOString() ?? null, lastSignInAt: account.lastSignInAt.toISOString(), codes,
          submissions: submissions.map(r => ({ ...r, purpose: r.purpose === "topup" ? "topup" as const : "plan" as const, reference: formatPaymentReference(r.reference), submittedAt: r.submittedAt.toISOString() })),
          devices: devices.map(r => ({ id: userDeviceId(r.tokenHash), createdAt: r.createdAt.toISOString(), lastSeenAt: r.lastSeenAt.toISOString(), expiresAt: r.expiresAt.toISOString() })) };
      });
    },
    async action(id: string, action: string, value: unknown, actor: string, administratorId?: string): Promise<CodeOutcome> {
      if (action === "delete") return deleteUser(database, id, config ?? await getAnalyticsConfig(), { actor, now, ...(administratorId ? { administratorId } : {}) });
      if (["block", "unblock"].includes(action) && (typeof value !== "string" || !value.trim() || value.length > 200)) return { status: "invalid", message: "Provide a reason (up to 200 characters)." };
      if (["block", "unblock"].includes(action) && auditTextErrors({ reason: value })) return { status: "invalid", message: "Use a reason without phone numbers or access codes." };
      return decide<CodeOutcome>(database, async (tx, rollback) => {
        const account = await lockMemberAccount(tx, id);
        if (!account || account.erasedAt) return rollback({ status: "refused", message: "This account is unavailable." });
        if (administratorId && (action === "block" || action === "erase")
          && (account.id === administratorId || isMemberAdminPhone(account.phone))) {
          return rollback({ status: "refused", message: "Administrator accounts cannot be changed by this bulk action." });
        }
        const at = new Date(now()); let deleted = 0;
        switch (action) {
          case "sign-out-selected": {
            if (!Array.isArray(value) || value.length < 1 || value.length > memberSessionRules.maximumSessions
              || !value.every((deviceId: unknown) => typeof deviceId === "string" && /^[0-9a-f]{64}$/u.test(deviceId))) {
              return rollback({ status: "invalid", message: authCopy.selectLoggedInDevices });
            }
            const selected = new Set<string>(value);
            const active = activeMemberSessionsWhere(id, at);
            const devices = await tx.memberSession.findMany({ where: active, select: { tokenHash: true } });
            const tokenHashes = devices.map(row => row.tokenHash).filter(hash => selected.has(userDeviceId(hash)));
            if (tokenHashes.length !== selected.size) return rollback({ status: "refused", message: authCopy.deviceSelectionChanged });
            deleted = (await tx.memberSession.deleteMany({ where: { ...active, tokenHash: { in: tokenHashes } } })).count;
            break;
          }
          case "sign-out-all": deleted = (await tx.memberSession.deleteMany({ where: { accountId: id } })).count; break;
          case "auto-renew-off":
            if (!account.autoRenew) return rollback({ status: "invalid", message: "Auto-renewal is already off." });
            await tx.memberAccount.update({ where: { id }, data: { autoRenew: false } });
            break;
          case "block": case "unblock":
            if (administratorId && (action === "block") === !!account.blockedAt) {
              return rollback({ status: "refused", message: action === "block" ? "This account is already blocked." : "This account is already open." });
            }
            await tx.memberAccount.update({ where: { id }, data: { blockedAt: action === "block" ? at : null, blockedReason: action === "block" ? (value as string).trim() : null } });
            if (action === "block") {
              deleted = (await tx.memberSession.deleteMany({ where: { accountId: id } })).count;
              await invalidatePasswordResetRequests(tx, id, at);
            }
            break;
          case "erase": {
            const pendingCheckout = await tx.paymentSubmission.findFirst({ where: activeHostedCheckoutWhere(id, at), select: { id: true } });
            if (pendingCheckout) return rollback({ status: "refused", message: "Resolve the pending provider payment before erasing this account." });
            await tx.paymentSubmission.updateMany({ where: { accountId: id, reservationActive: true }, data: { reservationActive: false, status: "cancelled" } });
            await tx.paymentReceiptEvidence.updateMany({ where: { claim: { submission: { accountId: id } } }, data: { image: null } });
            await tx.checkoutPayerChallenge.deleteMany({ where: { OR: [{ accountId: id }, ...(account.phone ? [{ phone: account.phone }] : [])] } });
            await tx.paymentReceiptClaim.updateMany({ where: { submission: { accountId: id } }, data: { payerPhone: null, image: null, imageSha256: null, original: Prisma.DbNull, corrections: Prisma.DbNull, purgedAt: at } });
            if (account.phone) await rememberRegistrationPhone(tx, config ?? await getAnalyticsConfig(), account.phone, at);
            await tx.memberReferral.updateMany({ where: { accountId: id, status: "pending" }, data: { status: "ineligible" } });
            await tx.slipConfiguration.deleteMany({ where: { accountId: id } });
            const rows = await tx.paymentSubmission.findMany({ where: { accountId: id }, select: { id: true } });
            await tx.paymentScreenshot.deleteMany({ where: { submissionId: { in: rows.map(r => r.id) } } });
            await tx.paymentSubmission.updateMany({ where: { accountId: id }, data: { payerPhone: null, submittedSessionHash: null, rejectText: null, imagePurgedAt: at } });
            if (account.phone) {
              await tx.paymentSubmission.updateMany({ where: { payerPhone: account.phone }, data: { payerPhone: null } });
              // Keep the payer channel on disputed or unallocated receipts while ownership is being resolved.
              await tx.paymentReceipt.updateMany({
                where: { senderPhone: account.phone, disputed: false, allocatedSubmissionId: { not: null },
                  claims: { some: { submission: { accountId: id } } } },
                data: { senderPhone: null },
              });
            }
            await tx.accessCode.updateMany({ where: { accountId: id }, data: { note: null } });
            deleted = (await tx.memberSession.deleteMany({ where: { accountId: id } })).count;
            // Credit is non-refundable and an erased account can never sign in to spend it, so a positive balance is forfeited;
            // the ledger keeps its amounts for accounting (it holds no personal data). A debt stays recorded.
            const credit = await lockedCredit(tx, id) ?? 0;
            if (credit > 0) {
              const entry = await appendWalletEntry(tx, id, { kind: "adjustment", amountUgx: -credit, actor: "admin", at, note: "Forfeited when the account was erased" });
              await writeOwnerAudit(tx, { at, actor, action: "credit_forfeited", accountId: id, targetType: "member", targetId: id, details: { amountUgx: credit, walletEntryId: entry.id } });
            }
            await tx.memberAccount.update({ where: { id }, data: { phone: null, passwordHash: null, phoneVerifiedAt: null, memberAdmittedAt: null, passwordChangedAt: null, whatsappNotificationsAt: null,
              communityJoinedAt: null, communityInvitedAt: null, communityPreviousInvitedAt: null, communityActivityDays: Prisma.DbNull,
              communityInvitationId: null, communityAttemptId: null,
              ownerNote: null, blockedReason: null, erasedAt: at, autoRenew: false, trialOverrideDays: null, paidAccessOverride: false,
              referralCode: null, legacyReferralCode: null } });
            await tx.memberVerification.deleteMany({ where: { accountId: id } });
            await tx.memberPasswordResetRequest.deleteMany({ where: { accountId: id } });
            // Outbox rows hold no number, but an erased account is never notified again and keeps no delivery history.
            await tx.paymentNotificationOutbox.deleteMany({ where: { accountId: id } });
            await tx.memberNotification.deleteMany({ where: { accountId: id } });
            await tx.communicationDelivery.deleteMany({ where: { accountId: id } });
            await scrubReferralReviewEvidence(tx, id);
            break;
          }
          default: return rollback({ status: "invalid", message: "Unknown user action." });
        }
        const auditAction = { "sign-out-selected": "member_signed_out_devices", "sign-out-all": "member_signed_out_all",
          block: "member_blocked", unblock: "member_unblocked", erase: "member_erased", "auto-renew-off": "auto_renew_changed" } as const;
        await writeOwnerAudit(tx, { at, actor, action: auditAction[action], accountId: id, targetType: "member", targetId: id, details: { sessionsDeleted: deleted, ...(["block", "unblock"].includes(action) ? { reason: value } : {}) } });
        return { status: "saved" };
      });
    },
    async audit(action = "", dates: Pick<AuditFilters, "period" | "startDate" | "endDate"> = {}): Promise<readonly OwnerAuditRow[]> {
      const bounds = auditDateBounds({ ...dates, now: now() });
      return database.query(async tx => (await tx.ownerAuditEvent.findMany({ where: {
        ...(ownerAuditActions.includes(action as typeof ownerAuditActions[number]) ? { action } : {}), ...(bounds ? { at: bounds } : {}),
      }, orderBy: [{ at: "desc" }, { id: "desc" }], take: 100,
        select: { id: true, at: true, actor: true, action: true, accountId: true, targetType: true, targetId: true } })).map(r => ({ ...r, id: String(r.id), at: r.at.toISOString() })));
    },
  };
}

/** A reference for the administrator device picker that never exposes the stored token hash. */
export function userDeviceId(tokenHash: string): string {
  // Keep session IDs stable for forms opened before a release.
  return createHash("sha256").update("subscriber-device:").update(tokenHash).digest("hex");
}
