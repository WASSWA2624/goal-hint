import "server-only";

import { communityActivityDay, communityInvitationRetryAt, recentCommunityActivityDays, type CommunityReminderSettings } from "../../domain/community.ts";
import { lockCommunicationSettings, readCommunicationSettings } from "../communications/settings.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import type { MemberIdentity } from "./member-sessions.ts";

type CommunityAction = Readonly<{ action: "status" }>
  | Readonly<{ action: "claim" | "attempt" | "yes" | "no"; attemptId: string }>;

type CommunityOutcome = Readonly<{ status: "ok"; joined: boolean; invited?: boolean; retryAt?: string }>
  | Readonly<{ status: "refused" | "stale" }>;

function currentAccount(tx: Pick<Prisma.TransactionClient, "memberSession">, member: MemberIdentity, at: Date) {
  return tx.memberSession.findFirst({ where: { tokenHash: member.tokenHash, accountId: member.accountId,
    authenticatedAt: { not: null }, passwordResetAt: null, expiresAt: { gt: at },
    account: { phone: member.phone, blockedAt: null, erasedAt: null } },
    select: { account: { select: { communityJoinedAt: true, communityInvitedAt: true, communityPreviousInvitedAt: true,
      communityActivityDays: true, communityInvitationId: true, communityAttemptId: true } } } });
}

export function createMemberCommunity({ database, now = Date.now }: { database: DatabaseRuntime; now?: () => number }) {
  return Object.freeze({
    /** The existing foreground session request records a day only when this account has not recorded it already. */
    async recordActivity(member: MemberIdentity) {
      if (member.blocked || member.communityActivityRecorded) return;
      await database.transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${member.accountId} FOR UPDATE`;
        const at = new Date(now());
        const current = await currentAccount(tx, member, at);
        if (!current) return;
        const today = communityActivityDay(+at);
        const days = recentCommunityActivityDays(current.account.communityActivityDays, today);
        if (days.includes(today)) return;
        await tx.memberAccount.update({ where: { id: member.accountId }, data: { communityActivityDays: [...days, today] } });
      }, { isolationLevel: "ReadCommitted" });
    },

    async apply(member: MemberIdentity, action: CommunityAction, reminders: CommunityReminderSettings | null): Promise<CommunityOutcome> {
      if (member.blocked) return { status: "refused" };
      if (action.action === "status" || action.action === "claim" && reminders === null) {
        const at = new Date(now());
        const current = await database.query(tx => currentAccount(tx, member, at));
        if (!current) return { status: "refused" };
        const retryAt = reminders && communityInvitationRetryAt(+at, current.account, reminders);
        return { status: "ok", joined: current.account.communityJoinedAt !== null,
          ...(action.action === "claim" ? { invited: false } : {}),
          ...(retryAt !== null && retryAt > +at ? { retryAt: new Date(retryAt).toISOString() } : {}) };
      }

      return database.transaction(async tx => {
        if (action.action === "claim") await lockCommunicationSettings(tx, "read");
        await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${member.accountId} FOR UPDATE`;
        const at = new Date(now());
        const current = await currentAccount(tx, member, at);
        if (!current) return { status: "refused" };
        const { account } = current, where = { id: member.accountId };
        const joined = account.communityJoinedAt !== null;

        if (action.action === "claim") {
          if (!reminders || !(await readCommunicationSettings(tx)).enabled) return { status: "ok", joined, invited: false };
          const retryAt = communityInvitationRetryAt(+at, account, reminders);
          if (retryAt !== null && retryAt > +at) {
            return { status: "ok", joined, invited: false, retryAt: new Date(retryAt).toISOString() };
          }
          if (account.communityInvitationId === action.attemptId) return { status: "stale" };
          await tx.memberAccount.update({ where, data: { communityInvitedAt: at, communityPreviousInvitedAt: account.communityInvitedAt,
            communityInvitationId: action.attemptId } });
          const nextRetryAt = communityInvitationRetryAt(+at, { ...account, communityInvitedAt: at,
            communityPreviousInvitedAt: account.communityInvitedAt }, reminders);
          return { status: "ok", joined, invited: true, ...(nextRetryAt === null ? {} : { retryAt: new Date(nextRetryAt).toISOString() }) };
        }

        if (action.action === "attempt") {
          if (account.communityAttemptId !== action.attemptId) {
            if (account.communityInvitationId !== action.attemptId) return { status: "stale" };
            await tx.memberAccount.update({ where, data: { communityAttemptId: action.attemptId } });
          }
          return { status: "ok", joined };
        }

        if (account.communityAttemptId !== action.attemptId) return { status: "stale" };
        await tx.memberAccount.update({ where, data: {
          ...(action.action === "yes" && !joined ? { communityJoinedAt: at } : {}),
          communityAttemptId: null,
          ...(account.communityInvitationId === action.attemptId ? { communityInvitationId: null } : {}),
        } });
        return { status: "ok", joined: joined || action.action === "yes" };
      }, { isolationLevel: "ReadCommitted" });
    },
  });
}

export type MemberCommunity = ReturnType<typeof createMemberCommunity>;
