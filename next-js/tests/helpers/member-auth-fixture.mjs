import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { defaultSubscriptionSettings } from "../../src/domain/subscription-settings.ts";
import { hashPassword } from "../../src/server/analytics/analytics-password.ts";
import { memberAdminCredential } from "../../src/server/members/member-admin.ts";
import { createMemberAuth } from "../../src/server/members/member-auth.ts";
import { createMemberSessions } from "../../src/server/members/member-sessions.ts";
import { createPasswordRecovery } from "../../src/server/members/password-recovery.ts";

const phone = "256700000001", password = "correct horse 47";
const key = (purpose, value) => createHmac("sha256", "synthetic-test-secret").update(`${purpose}\0${value}`).digest("hex");

/** Small transactional store: assertions exercise the production auth service, not a second implementation of it. */
export function createMemberAuthFixture({ admins = [], adminPassword, trialDays = 2 } = {}) {
  let time = Date.parse("2026-10-20T18:00:00Z"), queue = Promise.resolve();
  const accounts = new Map(), sessions = new Map(), challenges = new Map(), buckets = new Map(), accessCodes = new Map(), referrals = new Map(), notifications = new Map(), payments = new Map(), sent = [], messages = [];
  const reviewCases = new Map(), reviewEvidence = new Map(), reviewEvents = new Map(), reversals = new Map();
  const paymentEvents = new Map();
  const referralCredits = new Map();
  const passwordRequests = new Map();
  function matches(row, where = {}) {
    return Object.entries(where).every(([name, value]) => {
      if (name === "OR") return value.some((part) => matches(row, part));
      if (name === "AND") return [].concat(value).every((part) => matches(row, part));
      if (name === "NOT") return !matches(row, value);
      if (name === "evidence") return matches(reviewEvidence.get(row.id) ?? {}, value);
      const actual = row[name];
      if (value && typeof value === "object" && !(value instanceof Date)) return Object.entries(value).every(([operator, target]) =>
        operator === "gt" ? actual > target : operator === "gte" ? actual >= target : operator === "lt" ? actual < target : operator === "lte" ? actual <= target : operator === "not" ? actual !== target
          : operator === "in" ? target.includes(actual) : operator === "notIn" ? !target.includes(actual) : false);
      return actual instanceof Date && value instanceof Date ? +actual === +value : actual === value;
    });
  }
  function table(rows, id, defaults = {}) {
    return {
      async findUnique({ where, include }) { const row = [...rows.values()].find((row) => matches(row, where)); return row ? { ...row, ...(include?.account ? { account: accounts.get(row.accountId) } : {}) } : null; },
      async upsert({ where, create, update }) { return await this.findUnique({ where }) ? this.update({ where, data: update }) : this.create({ data: create }); },
      async findUniqueOrThrow(query) { const row = await this.findUnique(query); assert.ok(row); return row; },
      async findMany({ where, orderBy, take } = {}) {
        let values = [...rows.values()].filter((row) => matches(row, where));
        if (orderBy) values.sort((a, b) => { for (const part of [].concat(orderBy)) for (const [field, direction] of Object.entries(part)) {
          const comparison = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0; if (comparison) return direction === "desc" ? -comparison : comparison;
        } return 0; });
        if (take) values = values.slice(0, take);
        return values.map((row) => ({ ...row }));
      },
      async findFirst(query) { return (await this.findMany(query))[0] ?? null; },
      async count({ where } = {}) { return [...rows.values()].filter((row) => matches(row, where)).length; },
      async aggregate({ where, _sum }) { return { _sum: Object.fromEntries(Object.keys(_sum).map(key => [key,
        [...rows.values()].filter(row => matches(row, where)).reduce((sum, row) => sum + (row[key] ?? 0), 0)])) }; },
      async create({ data }) { const row = { ...defaults, ...data }; assert.ok(!rows.has(row[id])); rows.set(row[id], row); return { ...row }; },
      async createMany({ data, skipDuplicates }) { let count = 0; for (const row of data) {
        if (rows.has(row[id]) || row.eventKey !== undefined && [...rows.values()].some(existing => existing.accountId === row.accountId && existing.eventKey === row.eventKey)) {
          assert.ok(skipDuplicates); continue;
        }
        await this.create({ data: row }); count++;
      } return { count }; },
      async update({ where, data }) { const row = [...rows.values()].find((row) => matches(row, where)); assert.ok(row); for (const [name, value] of Object.entries(data)) row[name] = value && typeof value === "object" && "increment" in value ? row[name] + value.increment : value; return { ...row }; },
      async updateMany({ where, data }) { let count = 0; for (const row of rows.values()) if (matches(row, where)) { Object.assign(row, data); count++; } return { count }; },
      async deleteMany({ where }) { let count = 0; for (const [identifier, row] of rows) if (matches(row, where)) { rows.delete(identifier); count++; } return { count }; },
    };
  }
  const settings = { ...defaultSubscriptionSettings, paywallMode: "on", trialDays, updatedAt: new Date(time), updatedBy: "synthetic-owner" };
  const tx = { memberAccount: table(accounts, "id", { passwordHash: null, phoneVerifiedAt: null, memberAdmittedAt: null, trialEligibleAt: null, passwordChangedAt: null, blockedAt: null, erasedAt: null, referralCode: null }),
    memberSession: table(sessions, "tokenHash", { codeEnteredAt: null, accessCodeId: null, authenticatedAt: null, passwordResetAt: null }),
    memberReferral: table(referrals, "id", { rewardedAt: null, accessCodeId: null, inviterId: null, accountId: null, status: "pending" }),
    referralCredit: table(referralCredits, "id"),
    memberNotification: table(notifications, "id", { expiresAt: null, readAt: null, dismissedAt: null, withdrawnAt: null }),
    referralReviewCase: table(reviewCases, "id", { revision: 1, closedAt: null }),
    referralReviewEvidence: table(reviewEvidence, "caseId", { summary: null, evidenceRef: null, appealStatement: null, purgedAt: null }),
    referralReviewEvent: table(reviewEvents, "id", { beforeMs: null, afterMs: null }),
    referralGrantReversal: table(reversals, "grantId", { restoredGrantId: null, restoredAt: null }),
    memberVerification: table(challenges, "id", { sentAt: null, confirmedAt: null, consumedAt: null, proofHash: null, attempts: 0 }),
    memberPasswordResetRequest: table(passwordRequests, "id", { generation: 0, ownershipVerifiedAt: null, ownershipVerifiedBy: null, ownershipMethod: null,
      generatedAt: null, generatedBy: null, expiresAt: null, tokenHash: null, tokenCiphertext: null, markedSentAt: null,
      markedSentBy: null, markedSentChannel: null, completedAt: null, cancelledAt: null }),
    paymentSubmission: table(payments, "id", { decidedAt: null }),
    paymentEvent: table(paymentEvents, "id"),
    accessCode: table(accessCodes, "id", { revokedAt: null, extensionDays: 0 }),
    subscriptionSettings: { async findUnique() { return settings; }, async findUniqueOrThrow() { return settings; } },
    ownerAuditEvent: { async create({ data }) { sent.push(data); return data; } },
    rateLimitBucket: { async findUniqueOrThrow({ where }) { return buckets.get(where.key); } },
    async $queryRaw() { return []; },
    async $executeRaw(strings, ...values) {
      if (strings.join("").includes("RateLimitBucket")) {
        const [bucketKey, started] = values, existing = buckets.get(bucketKey);
        buckets.set(bucketKey, { count: existing?.started.getTime() === started.getTime() ? existing.count + 1 : 1, started });
      } else if (!strings.join("").includes("SubscriptionSettings")) throw new Error("Unexpected SQL in auth fixture");
      return 1;
    },
  };
  const database = { async query(run) { return run(tx); }, transaction(run) {
    const result = queue.then(async () => {
      const stores = [accounts, sessions, challenges, buckets, accessCodes, referrals, referralCredits, notifications, reviewCases, reviewEvidence, reviewEvents, reversals, passwordRequests, paymentEvents];
      const snapshots = stores.map((rows) => structuredClone(rows));
      const auditCount = sent.length;
      try { return await run(tx); } catch (error) { sent.length = auditCount; stores.forEach((rows, i) => { rows.clear(); for (const entry of snapshots[i]) rows.set(...entry); }); throw error; }
    });
    queue = result.catch(() => {}); return result;
  } };
  const adminPhones = new Set(admins), adminPhone = (phone) => adminPhones.has(phone);
  const adminPasswordHash = () => memberAdminCredential({ GOAL_HINT_ADMIN_PASSWORD: adminPassword });
  const restart = () => createMemberAuth({ database, config: { key }, now: () => time, adminPhone, adminPasswordHash });
  const service = restart();
  const sessionService = createMemberSessions({ database, config: { key }, now: () => time, adminPhone, adminPasswordHash });
  async function account(fields = {}) {
    return tx.memberAccount.create({ data: { id: randomUUID(), phone, passwordHash: await hashPassword(password), phoneVerifiedAt: new Date(time), createdAt: new Date(time), lastSignInAt: new Date(time), ...fields } });
  }
  async function authenticate() {
    await account();
    const logged = await service.login(phone, password, "198.51.100.1"); assert.equal(logged.status, "authenticated");
    const member = await sessionService.verify(logged.token); assert.ok(member);
    return { member, token: logged.token };
  }
  const restartRecovery = () => createPasswordRecovery({ database, config: { key }, now: () => time, adminPhone });
  async function legacyCode(accountId, code = "123456", channel = "sms", purpose = "account") {
    const owner = accounts.get(accountId), at = new Date(time);
    await tx.memberVerification.updateMany({ where: { accountId, purpose, consumedAt: null }, data: { consumedAt: at } });
    await tx.memberVerification.create({ data: { id: randomUUID(), accountId, phone: owner.phone, purpose, channel,
      bindingHash: key("member-verification-binding", accountId),
      codeHash: key("member-verification-code", `${accountId}:${owner.phone}:${purpose}:${code}`),
      createdAt: at, sentAt: at, expiresAt: new Date(time + 86_400_000) } });
    return code;
  }
  return { service, database, tx, settings, accounts, sessions, challenges, buckets, accessCodes, sent, messages, referrals, notifications, payments, sessionService, account, authenticate, legacyCode, adminPhones, restart,
    reviewCases, reviewEvidence, reviewEvents, reversals, referralCredits, config: { key }, passwordRequests, paymentEvents,
    recovery: restartRecovery(), restartRecovery,
    legacyResetCode: (accountId, code, channel) => legacyCode(accountId, code, channel, "reset"),
    now: () => time, advance: (ms) => { time += ms; } };
}
