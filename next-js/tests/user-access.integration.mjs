import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { subscriptionDayMs } from "../src/domain/subscription-period.ts";
import { handleUserAccessAction, handleUserAccessHistory, readUserAccessSummary, userAccessAccountSelect } from "../src/server/admin/user-access.ts";
import { createAccessCodes, generateCode, hashCode, newReference, newSalt } from "../src/server/members/access-codes.ts";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";
import { paidDatabase } from "./helpers/paid-database.mjs";

test("individual access administration preserves trial consumption and financial periods", { timeout: 120_000 }, async t => {
  let fixture;
  try { fixture = await paidDatabase(); }
  catch (error) {
    if (!(error instanceof MysqlServerUnavailableError)) throw error;
    t.skip(error.message);
    return;
  }
  t.after(() => fixture.close());
  const { database, config } = fixture;
  const accountId = randomUUID(), otherId = randomUUID(), planId = randomUUID(), owner = { username: "owner" };
  const tokenHash = "a".repeat(64), phone = "256700000100";
  const at = new Date(), createdAt = new Date(+at - 3_600_000);
  const day = offset => new Date(+createdAt + offset * subscriptionDayMs);
  const services = { database, config };
  const context = path => ({ services, owner, request: new Request(`https://example.test/api/admin/users/${accountId}${path ?? ""}`) });
  const act = (action, fields) => handleUserAccessAction(context(), accountId, { action, ...fields });
  const summary = () => database.query(async tx => readUserAccessSummary(tx,
    await tx.memberAccount.findUniqueOrThrow({ where: { id: accountId }, select: userAccessAccountSelect }), new Date()));
  const resetPreview = () => handleUserAccessHistory(context("?section=access-history&view=reset"), accountId).then(response => response.json());
  const createPeriod = (source, start, end, amountReceivedUgx = null, target = accountId) => database.query(tx => {
    const codeSalt = newSalt();
    return tx.accessCode.create({ data: { id: randomUUID(), accountId: target, codeSalt, codeHash: hashCode(codeSalt, generateCode()),
      reference: newReference().slice(2), source, planName: source, durationDays: end - start, priceUgx: amountReceivedUgx ?? 0,
      amountReceivedUgx, createdAt, createdBy: "owner", activatedAt: createdAt, startsAt: day(start), endsAt: day(end) } });
  });
  const persisted = id => database.query(tx => tx.accessCode.findUniqueOrThrow({ where: { id } }));
  await database.query(async tx => {
    await tx.memberAccount.createMany({ data: [accountId, otherId].map((id, index) => ({ id, phone: `25670000010${index}`, passwordHash: "test-hash",
      phoneVerifiedAt: createdAt, trialEligibleAt: index ? null : createdAt, memberAdmittedAt: index ? createdAt : null,
      createdAt, lastSignInAt: createdAt })) });
    await tx.memberSession.create({ data: { tokenHash, accountId, createdAt, lastSeenAt: createdAt, authenticatedAt: createdAt, expiresAt: day(1) } });
    await tx.subscriptionSettings.create({ data: { id: 1, paywallMode: "on", trialDays: 4, updatedAt: createdAt, updatedBy: "owner" } });
    await tx.subscriptionPlan.create({ data: { id: planId, name: "Weekly", durationDays: 7, priceUgx: 5_000, active: true,
      sortOrder: 0, createdAt, updatedAt: createdAt } });
  });
  const trial = await createPeriod("trial", 0, 4);
  const paid = await createPeriod("manual", 4, 8, 5000);
  const ambiguous = await createPeriod("manual", 8, 9);
  const transfer = await createPeriod("number-change", 9, 10);
  const referral = await createPeriod("referral", 10, 11);
  const otherPeriod = await createPeriod("manual", 0, 2, 0, otherId);

  await t.test("grant duration is editable, free, idempotent and bound to the scheduled frontier", async () => {
    const before = await summary();
    const input = { reason: "Complimentary access", confirmed: true, days: 2, planId, after: before.grantAfter, requestId: randomUUID() };
    assert.equal((await act("grant-access", { ...input, after: null })).status, 409);
    const first = await act("grant-access", input);
    assert.equal(first.status, 201);
    assert.equal((await act("grant-access", input)).status, 200);
    assert.equal((await act("grant-access", { ...input, days: 3 })).status, 409);
    const stored = await database.query(tx => tx.accessCode.findMany({ where: { accountId, planId } }));
    assert.equal(stored.length, 1);
    assert.deepEqual([stored[0].source, stored[0].amountReceivedUgx, stored[0].durationDays, stored[0].paymentSubmissionId], ["manual", 0, 2, null]);
    assert.equal(stored[0].startsAt.toISOString(), before.grantAfter);
    assert.equal((await act("extend-access-period", { id: otherPeriod.id, days: 1 })).status, 409);
    assert.equal((await act("revoke-access-period", { id: otherPeriod.id, reason: "Synthetic test" })).status, 409);
  });

  await t.test("trial changes reject overlap, retain the consumed trial and restore a live trial safely", async () => {
    const before = await summary();
    assert.equal(before.trial.state, "active");
    const input = { reason: "Correct the trial allowance", confirmed: true, version: before.trial.version };
    assert.equal((await act("adjust-trial", { ...input, days: 5 })).status, 409);
    assert.equal((await act("adjust-trial", { ...input, days: 2 })).status, 200);
    assert.equal((await persisted(trial.id)).endsAt.toISOString(), day(2).toISOString());
    assert.equal((await act("adjust-trial", { ...input, days: 3 })).status, 409);
    const { preview } = await resetPreview();
    assert.equal(preview.overrideDays, 2);
    assert.equal(preview.grants.length, 1);
    const laterGrant = await createPeriod("manual", 12, 13, 0);
    const reset = { reason: "Restore standard access settings", confirmed: true, version: preview.version };
    assert.equal((await act("reset-access", reset)).status, 409);
    const refreshed = (await resetPreview()).preview;
    assert.equal(refreshed.grants.length, 2);
    assert.equal((await act("reset-access", { ...reset, version: refreshed.version })).status, 200);
    assert.ok((await persisted(laterGrant.id)).revokedAt);
    for (const retained of [paid, ambiguous, transfer, referral, otherPeriod]) {
      const row = await persisted(retained.id);
      assert.equal(row.revokedAt, null);
      assert.equal(+row.startsAt, +retained.startsAt);
      assert.equal(+row.endsAt, +retained.endsAt);
    }
    const after = await summary();
    assert.equal(after.trial.overrideDays, null);
    assert.equal((await persisted(trial.id)).endsAt.toISOString(), day(4).toISOString());
    assert.equal((await act("adjust-trial", { ...input, version: after.trial.version, days: -1 })).status, 200);
    const disabled = (await resetPreview()).preview;
    assert.equal(disabled.trialEndAfterReset, null);
    assert.equal((await act("reset-access", { ...reset, version: disabled.version })).status, 200);
    assert.equal((await summary()).trial.state, "expired");
    assert.equal(await database.query(tx => tx.accessCode.count({ where: { accountId, source: "trial" } })), 1);
    assert.equal((await createAccessCodes({ database, config }).activateTrial({ accountId, phone, tokenHash, blocked: false, administrator: false })).state, "unavailable");
  });

  await t.test("history is bounded and preserves ordering at equal timestamps across cursor pages", async () => {
    await database.query(tx => tx.ownerAuditEvent.createMany({ data: Array.from({ length: 20 }, (_, index) => ({
      at: createdAt, actor: "owner", action: "code_extended", accountId, targetType: "access-code", targetId: paid.id, details: { days: index + 1 },
    })) }));
    const rows = [], read = (cursor) => handleUserAccessHistory(context(`?section=access-history${cursor ? `&${new URLSearchParams(cursor)}` : ""}`), accountId);
    let cursor = null;
    do {
      const response = await read(cursor);
      assert.equal(response.status, 200);
      const { rows: next, next: resume } = await response.json();
      assert.ok(next.length <= 15);
      rows.push(...next);
      cursor = resume;
    } while (cursor);
    assert.equal(new Set(rows.map(row => `${row.kind}:${row.id}`)).size, rows.length);
    assert.equal(rows.filter(row => row.action === "code_extended").length, 20);
    assert.ok(!rows.some(row => row.id === otherPeriod.id));
    assert.ok(rows.some(row => row.id === trial.id));
    assert.equal((await read({ kind: "event", at: createdAt.toISOString(), id: "NaN" })).status, 400);
  });
});
