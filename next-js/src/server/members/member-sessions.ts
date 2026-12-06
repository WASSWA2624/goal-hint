import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { communityActivityDay } from "../../domain/community.ts";
import { isCanonicalPhone } from "../../domain/phone.ts";
import { validReferralCode } from "../../domain/referrals.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { createMemberRateLimit, memberRateRules, takeMemberLimit } from "./rate-limit.ts";
import { decide } from "./settings.ts";
import { isMemberAdminPhone, memberAdminCredential } from "./member-admin.ts";
import { hasMemberAdmission } from "./member-admission.ts";
import { developmentMemberToken } from "../demo/member.ts";

export const memberSessionRules = Object.freeze({ expiryMs: 90 * 86_400_000, touchAfterMs: 86_400_000,
  // Restricted verification/recovery flows have a separate storage cap.
  cookieSeconds: 400 * 86_400, maximumActiveSessions: 2, maximumSessions: 10 });
export const memberTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export const validMemberToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/u.test(token);
export const memberCookieName = (production: boolean) => `${production ? "__Host-" : ""}goal-hint-member`;

export type MemberIdentity = Readonly<{ tokenHash: string; accountId: string; phone: string; blocked: boolean;
  expiresAt: Date; administrator?: boolean; phoneVerified?: boolean; whatsappNotificationsAt?: Date | null; referralCode?: string;
  paidAccessOverride?: boolean; communityActivityRecorded?: boolean }>;
export type SessionVerificationOptions = Readonly<{ touch?: boolean }>;
export type MemberSignIn = Readonly<{ status: "signed-in"; token: string }> | Readonly<{ status: "busy" }>;

export const activeMemberSessionFilter = (at: Date) => ({
  authenticatedAt: { not: null }, passwordResetAt: null, expiresAt: { gt: at },
});
export const activeMemberSessionsWhere = (accountId: string, at: Date) => ({ accountId, ...activeMemberSessionFilter(at) });

/** Caller holds the account lock. A full login rotates its browser token and evicts the oldest excess active logins atomically. */
export async function issueMemberSession(tx: Prisma.TransactionClient, accountId: string, at: Date, previous?: string, authenticated = false) {
  const previousHash = validMemberToken(previous) ? memberTokenHash(previous) : null;
  let otherDeviceSignedOut = false;
  if (authenticated) {
    if (previousHash) await tx.memberSession.deleteMany({ where: { tokenHash: previousHash } });
    await tx.memberSession.deleteMany({ where: { accountId, OR: [{ expiresAt: { lte: at } },
      { authenticatedAt: null }, { passwordResetAt: { not: null } }] } });
    const active = await tx.memberSession.findMany({ where: activeMemberSessionsWhere(accountId, at), orderBy: [{ authenticatedAt: "asc" }, { createdAt: "asc" }, { tokenHash: "asc" }], select: { tokenHash: true } });
    const evict = active.slice(0, Math.max(0, active.length - memberSessionRules.maximumActiveSessions + 1));
    if (evict.length) otherDeviceSignedOut = (await tx.memberSession.deleteMany({ where: { accountId,
      tokenHash: { in: evict.map(row => row.tokenHash) } } })).count > 0;
  } else {
    if (previousHash) await tx.memberSession.deleteMany({ where: { tokenHash: previousHash } });
    await tx.memberSession.deleteMany({ where: { accountId, expiresAt: { lte: at } } });
    const sessions = await tx.memberSession.findMany({ where: { accountId }, orderBy: [{ createdAt: "asc" }, { tokenHash: "asc" }],
      select: { tokenHash: true, authenticatedAt: true } });
    const reports = await tx.paymentSubmission.findMany({ where: { accountId, status: { in: ["pending", "superseded"] },
      submittedSessionHash: { not: null } }, select: { submittedSessionHash: true } });
    const protectedHashes = new Set(reports.map((row) => row.submittedSessionHash));
    // Starting verification or recovery must not evict the account's authenticated device.
    const candidates = sessions.filter((row) => row.authenticatedAt === null);
    candidates.sort((a, b) => Number(protectedHashes.has(a.tokenHash)) - Number(protectedHashes.has(b.tokenHash)));
    const evict = candidates.slice(0, Math.max(0, sessions.length - memberSessionRules.maximumSessions + 1));
    if (sessions.length - evict.length >= memberSessionRules.maximumSessions) throw new Error("Session capacity is unavailable.");
    if (evict.length) await tx.memberSession.deleteMany({ where: { tokenHash: { in: evict.map((row) => row.tokenHash) } } });
  }
  const token = randomBytes(32).toString("base64url");
  const session = await tx.memberSession.create({ data: { tokenHash: memberTokenHash(token), accountId,
    createdAt: at, lastSeenAt: at, authenticatedAt: authenticated ? at : null, expiresAt: new Date(at.getTime() + memberSessionRules.expiryMs) } });
  return { session, token, otherDeviceSignedOut };
}

export function createMemberSessions({ database, config, now = Date.now, adminPhone = isMemberAdminPhone, adminPasswordHash = memberAdminCredential }: {
  database: DatabaseRuntime; config: Pick<AnalyticsConfig, "key">; now?: () => number; adminPhone?: (phone: string) => boolean; adminPasswordHash?: () => string | null;
}) {
  const limit = createMemberRateLimit(database, config, now);
  return Object.freeze({
    async signIn(phone: string, address: string, previous?: string): Promise<MemberSignIn> {
      if (!isCanonicalPhone(phone)) throw new RangeError("A canonical phone is required.");
      if (!await limit({ purpose: "sign-ins", value: address, maximum: memberRateRules.signIns, windowMs: memberRateRules.hourMs })) return { status: "busy" };
      const at = new Date(now());
      return decide<MemberSignIn>(database, async (tx, rollback) => {
        // Upsert also handles two simultaneous first sign-ins. The row lock serializes the session cap.
        const newAccountId = randomUUID();
        await tx.$executeRaw`INSERT INTO MemberAccount (id, phone, createdAt, lastSignInAt)
          VALUES (${newAccountId}, ${phone}, ${at}, ${at}) ON DUPLICATE KEY UPDATE lastSignInAt = ${at}`;
        const account = await tx.memberAccount.findUniqueOrThrow({ where: { phone }, select: { id: true } });
        // Identity, rather than affected-row semantics, distinguishes an insert from a duplicate on both MySQL and MariaDB.
        if (account.id === newAccountId && !await takeMemberLimit(tx, config,
          { purpose: "new-accounts", value: address, maximum: memberRateRules.newAccounts, windowMs: memberRateRules.dayMs }, at)) return rollback({ status: "busy" });
        const { token } = await issueMemberSession(tx, account.id, at, previous);
        return { status: "signed-in", token };
      });
    },

    async verify(token?: string, { touch = true }: SessionVerificationOptions = {}): Promise<MemberIdentity | null> {
      token = developmentMemberToken(token);
      if (!validMemberToken(token)) return null;
      const at = new Date(now()), hash = memberTokenHash(token);
      const row = await timedRequestPhase("member-session-read", () =>
        database.query((tx) => tx.memberSession.findUnique({ where: { tokenHash: hash }, include: { account: true } })));
      if (!row || !row.authenticatedAt || row.passwordResetAt || row.expiresAt <= at || row.account.erasedAt || !row.account.phone
        || !row.account.passwordHash && !adminPhone(row.account.phone)) return null;
      const configured = adminPasswordHash();
      const administrator = !!configured && adminPhone(row.account.phone) && row.adminPasswordVersion === config.key("admin-password-version", configured);
      if (adminPhone(row.account.phone) && !administrator) return null;
      if (!administrator && !hasMemberAdmission(row.account)) return null;
      if (touch && at.getTime() - row.lastSeenAt.getTime() >= memberSessionRules.touchAfterMs) {
        await timedRequestPhase("member-session-touch", () => database.query((tx) => tx.memberSession.updateMany({ where: { tokenHash: hash, expiresAt: { gt: at },
          lastSeenAt: { lte: new Date(at.getTime() - memberSessionRules.touchAfterMs) } },
        data: { lastSeenAt: at, expiresAt: new Date(at.getTime() + memberSessionRules.expiryMs) } })));
      }
      const { blockedAt, phoneVerifiedAt, referralCode, paidAccessOverride } = row.account;
      const blocked = blockedAt !== null;
      return { tokenHash: hash, accountId: row.accountId, phone: row.account.phone, blocked,
        expiresAt: row.expiresAt, phoneVerified: !!phoneVerifiedAt,
        ...(Array.isArray(row.account.communityActivityDays) && row.account.communityActivityDays.includes(communityActivityDay(+at))
          ? { communityActivityRecorded: true } : {}),
        whatsappNotificationsAt: row.account.whatsappNotificationsAt ?? null, ...(administrator ? { administrator: true } : {}),
        ...(!blocked && !administrator && paidAccessOverride ? { paidAccessOverride: true } : {}),
        ...(!blocked && phoneVerifiedAt && validReferralCode(referralCode) ? { referralCode } : {}) };
    },

    async signOut(token?: string): Promise<void> {
      token = developmentMemberToken(token);
      if (validMemberToken(token)) await database.query((tx) => tx.memberSession.deleteMany({ where: { tokenHash: memberTokenHash(token) } }));
    },

    async signOutOthers(member: MemberIdentity): Promise<boolean> {
      const at = new Date(now());
      return database.transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${member.accountId} FOR UPDATE`;
        const current = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash }, include: { account: true } });
        if (!current || current.accountId !== member.accountId || !current.authenticatedAt || current.passwordResetAt
          || current.expiresAt <= at || current.account.blockedAt || current.account.erasedAt) return false;
        await tx.memberSession.deleteMany({ where: { accountId: current.accountId, tokenHash: { not: current.tokenHash } } });
        return true;
      }, { isolationLevel: "ReadCommitted" });
    },
  });
}
export type MemberSessions = ReturnType<typeof createMemberSessions>;
