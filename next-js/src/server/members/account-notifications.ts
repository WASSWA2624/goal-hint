import "server-only";
import { randomUUID } from "node:crypto";
import { accountNotificationKinds, accountNotificationRules, checkoutNoticeKind, notificationCursor, notificationId, subscriptionReminder,
  type AccountNotificationKind, type AccountNotificationPage } from "../../domain/account-notifications.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { accessCodeTransaction, lockMemberAccount } from "./access-codes.ts";
import { isMemberAdminPhone } from "./member-admin.ts";
import { hasMemberAdmission, memberAdmissionWhere } from "./member-admission.ts";
import type { MemberIdentity } from "./member-sessions.ts";
import { purgeReferralReviewEvidence } from "./referral-reviews.ts";
import { referralReviewReasons, type ReferralReviewReason } from "../../domain/referral-reviews.ts";
import { formatPaymentReference } from "../../domain/payment.ts";

async function authorized(tx: Prisma.TransactionClient, member: MemberIdentity, at: Date) {
  if (member.blocked || member.administrator) return false;
  const account = await lockMemberAccount(tx, member.accountId);
  const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
  return !!account?.phone && account.phone === member.phone && !!account.passwordHash && hasMemberAdmission(account)
    && !account.blockedAt && !account.erasedAt && !isMemberAdminPhone(account.phone) && session?.accountId === account.id
    && !!session.authenticatedAt && !session.passwordResetAt && session.expiresAt > at;
}

/** Caller holds the account lock. Ledger facts remain authoritative; read/dismiss state is never reset. */
async function synchronize(tx: Prisma.TransactionClient, accountId: string, at: Date) {
  const since = new Date(+at - accountNotificationRules.retentionMs);
  const [payments, periods, rewards] = await Promise.all([
    tx.paymentSubmission.findMany({ where: { accountId, decidedAt: { gte: since, lte: at }, status: { in: ["approved", "rejected", "reversed"] } },
      select: { id: true, status: true, decidedAt: true } }),
    tx.accessCode.findMany({ where: { accountId, OR: [{ endsAt: { gte: since } }, { startsAt: { gte: since, lte: at } }] },
      select: { id: true, startsAt: true, endsAt: true, revokedAt: true } }),
    tx.memberReferral.findMany({ where: { inviterId: accountId, status: "rewarded", rewardedAt: { gte: since, lte: at } },
      select: { id: true, rewardedAt: true } }),
  ]);
  const candidates: Prisma.MemberNotificationCreateManyInput[] = [];
  function put(kind: AccountNotificationKind, eventKey: string, occurredAt: Date, expiresAt: Date | null = null) {
    candidates.push({ id: randomUUID(), accountId, eventKey, kind, occurredAt, createdAt: at, expiresAt });
  }
  for (const payment of payments) if (payment.decidedAt) {
    const kind = payment.status === "rejected" ? "payment-rejected" : "payment-approved";
    put(kind, `${kind}:${payment.id}`, payment.decidedAt);
  }
  for (const period of periods) if (period.startsAt >= since && period.startsAt <= at && (!period.revokedAt || period.revokedAt > period.startsAt)) {
    put("access-activated", `access-activated:${period.id}`, period.startsAt);
  }
  for (const reward of rewards) if (reward.rewardedAt) put("referral-earned", `referral-earned:${reward.id}`, reward.rewardedAt);
  const reminder = subscriptionReminder(periods, at);
  const key = reminder ? `${reminder.kind}:${+reminder.end}` : null;
  await tx.memberNotification.updateMany({ where: { accountId, kind: { in: ["access-expiring", "access-expired"] }, withdrawnAt: null, occurredAt: { lte: at },
    ...(key ? { eventKey: { not: key } } : {}) }, data: { withdrawnAt: at } });
  if (reminder) {
    put(reminder.kind, key!, reminder.occurredAt, reminder.end);
    await tx.memberNotification.updateMany({ where: { accountId, eventKey: key!, withdrawnAt: { not: null } }, data: { withdrawnAt: null } });
  }
  for (let offset = 0; offset < candidates.length; offset += 250) {
    await tx.memberNotification.createMany({ data: candidates.slice(offset, offset + 250), skipDuplicates: true });
  }
  await tx.memberNotification.deleteMany({ where: { accountId, occurredAt: { lt: since } } });
}

const visible = (accountId: string, at: Date) => ({ accountId, dismissedAt: null, withdrawnAt: null,
  occurredAt: { gte: new Date(+at - accountNotificationRules.retentionMs), lte: at } });

async function paymentNoticeRecords(tx: Prisma.TransactionClient, accountId: string, rows: ReadonlyArray<{ eventKey: string }>) {
  const eventIds = rows.flatMap(({ eventKey }) => eventKey.startsWith("payment-event:") ? [eventKey.slice("payment-event:".length)] : []).filter(notificationId);
  const events = eventIds.length ? await tx.paymentEvent.findMany({ where: { id: { in: eventIds } },
    select: { id: true, submissionId: true, action: true, actor: true, reason: true } }) : [];
  const decisionIds = rows.flatMap(({ eventKey }) => /^payment-(approved|rejected):/u.test(eventKey) ? [eventKey.split(":")[1]] : []).filter(notificationId);
  const paymentIds = [...new Set([...decisionIds, ...events.map(event => event.submissionId)])];
  const payments = paymentIds.length ? await tx.paymentSubmission.findMany({ where: { accountId, id: { in: paymentIds } },
    select: { id: true, reference: true, method: true, decidedBy: true } }) : [];
  return { events: new Map(events.map(event => [event.id, event])), payments: new Map(payments.map(payment => [payment.id, payment])) };
}

export function createAccountNotifications({ database, now = Date.now }: { database: DatabaseRuntime; now?: () => number }) {
  async function updateWithUnread(member: MemberIdentity, action: "read" | "dismiss" | "read-all", id?: unknown) {
    if (member.blocked || member.administrator || !["read", "dismiss", "read-all"].includes(action) || action !== "read-all" && !notificationId(id)) return null;
    return accessCodeTransaction(database, async tx => {
      const at = new Date(now());
      if (!await authorized(tx, member, at)) return null;
      const where = visible(member.accountId, at);
      if (action === "read-all") {
        await tx.memberNotification.updateMany({ where: { ...where, readAt: null }, data: { readAt: at } });
        return { unread: 0 };
      }
      const owned = { accountId: member.accountId, id: id as string, occurredAt: where.occurredAt };
      const row = await tx.memberNotification.findFirst({ where: owned, select: { readAt: true, dismissedAt: true } });
      if (!row) return null;
      await tx.memberNotification.updateMany({ where: owned, data: {
        readAt: row.readAt ?? at, ...(action === "dismiss" ? { dismissedAt: row.dismissedAt ?? at } : {}),
      } });
      return { unread: await tx.memberNotification.count({ where: { ...where, readAt: null } }) };
    });
  }
  return Object.freeze({
    async read(member: MemberIdentity, before?: unknown, summary = false): Promise<AccountNotificationPage | null> {
      if (member.blocked || member.administrator) return null;
      const cursor = notificationCursor(before);
      return accessCodeTransaction(database, async tx => {
        const at = new Date(now());
        if (!await authorized(tx, member, at)) return null;
        await synchronize(tx, member.accountId, at);
        const where = visible(member.accountId, at);
        const unread = await tx.memberNotification.count({ where: { ...where, readAt: null } });
        const rows = summary ? [] : await tx.memberNotification.findMany({ where: { ...where,
          ...(cursor ? { OR: [{ occurredAt: { lt: cursor.at } }, { occurredAt: cursor.at, id: { lt: cursor.id } }] } : {}) },
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: accountNotificationRules.pageSize + 1,
          select: { id: true, kind: true, occurredAt: true, expiresAt: true, readAt: true, eventKey: true } });
        const page = rows.slice(0, accountNotificationRules.pageSize), last = page.at(-1);
        const reviewIds = page.filter(row => row.eventKey.startsWith("referral-review:")).map(row => row.eventKey.split(":")[1]).filter(notificationId);
        const [reviews, { events, payments }] = await Promise.all([
          reviewIds.length ? tx.referralReviewCase.findMany({ where: { id: { in: reviewIds } },
            select: { id: true, grantId: true, accountId: true, reason: true, reversal: { select: { holderAccountId: true } } } }) : [],
          paymentNoticeRecords(tx, member.accountId, page),
        ]);
        const grantOwners = reviews.length ? await tx.accessCode.findMany({ where: { id: { in: reviews.map(row => row.grantId) } }, select: { id: true, accountId: true } }) : [];
        const ownerByGrant = new Map(grantOwners.map(row => [row.id, row.accountId]));
        const ownedReviews = new Map(reviews.filter(row => (row.reversal?.holderAccountId ?? ownerByGrant.get(row.grantId) ?? row.accountId) === member.accountId)
          .map(row => [row.id, row]));
        return { unread, items: page.filter(row => accountNotificationKinds.includes(row.kind as AccountNotificationKind)).map(row => {
          const [source, sourceId = ""] = row.eventKey.split(":");
          const review = source === "referral-review" ? ownedReviews.get(sourceId) : undefined;
          const event = source === "payment-event" ? events.get(sourceId) : undefined;
          const payment = event ? payments.get(event.submissionId)
            : source === "payment-approved" || source === "payment-rejected" ? payments.get(sourceId) : undefined;
          const linkedKind = payment && event && row.kind === "payment-updated" ? checkoutNoticeKind(event.action, event.reason ?? undefined) : null;
          const kind = row.kind === "payment-rejected" && payment?.method === "flw" && payment.decidedBy === "flutterwave" ? "payment-failed" : linkedKind ?? row.kind as AccountNotificationKind;
          return {
            id: row.id, kind, occurredAt: row.occurredAt.toISOString(), expiresAt: row.expiresAt?.toISOString() ?? null, read: !!row.readAt,
            ...(review && referralReviewReasons.includes(review.reason as ReferralReviewReason) ? { relatedCaseId: review.id, reason: review.reason as ReferralReviewReason } : {}),
            ...(payment ? { relatedPaymentId: payment.id, ...(payment.reference ? { paymentReference: formatPaymentReference(payment.reference) } : {}),
              ...(kind === "payment-cancelled" && event?.actor === "member" ? { memberCancelled: true as const } : {}) } : {}),
          };
        }), next: rows.length > page.length && last ? `${last.occurredAt.toISOString()}_${last.id}` : null };
      });
    },
    async update(member: MemberIdentity, action: "read" | "dismiss" | "read-all", id?: unknown): Promise<boolean> {
      return await updateWithUnread(member, action, id) !== null;
    },
    updateWithUnread,
    async run() {
      const at = new Date(now()), result = { checked: 0, failed: 0 };
      await purgeReferralReviewEvidence(database, now);
      // Retention also applies to accounts that cannot currently open their inbox.
      await database.query(tx => tx.memberNotification.deleteMany({ where: { occurredAt: { lt: new Date(+at - accountNotificationRules.retentionMs) } } }));
      let cursor = "";
      while (true) {
        const accounts = await database.query(tx => tx.memberAccount.findMany({ where: { id: { gt: cursor }, phone: { not: null },
          passwordHash: { not: null }, ...memberAdmissionWhere, erasedAt: null, blockedAt: null }, orderBy: { id: "asc" }, take: 100,
          select: { id: true, phone: true } }));
        for (const row of accounts) {
          if (isMemberAdminPhone(row.phone)) continue;
          result.checked++;
          try { await accessCodeTransaction(database, async tx => {
            const account = await lockMemberAccount(tx, row.id);
            if (account?.phone && account.passwordHash && hasMemberAdmission(account) && !account.blockedAt && !account.erasedAt && !isMemberAdminPhone(account.phone)) await synchronize(tx, account.id, at);
          }); } catch { result.failed++; }
        }
        if (accounts.length < 100) break;
        cursor = accounts.at(-1)!.id;
      }
      return result;
    },
  });
}
export type AccountNotificationsService = ReturnType<typeof createAccountNotifications>;

const services = new WeakMap<DatabaseRuntime, { maybeSweep(): void }>();
export function accountNotificationsFor(database: DatabaseRuntime) {
  let service = services.get(database);
  if (!service) {
    const notifications = createAccountNotifications({ database });
    let pending = false, checkedAt = -Infinity;
    service = { maybeSweep() {
      if (pending || Date.now() - checkedAt < accountNotificationRules.sweepMs) return;
      pending = true; checkedAt = Date.now();
      void notifications.run().catch(() => {}).finally(() => { pending = false; });
    } };
    services.set(database, service);
  }
  return service;
}
