import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { subscriptionDayMs } from "../src/domain/subscription-period.ts";
import { handleUserAccessAction, handleUserAccessHistory, readUserAccessSummary, userAccessAccountSelect } from "../src/server/admin/user-access.ts";
import { createUserHandlers } from "../src/server/admin/users-http.ts";
import { createAccessCodes, generateCode, hashCode, newReference, newSalt } from "../src/server/members/access-codes.ts";
import { memberCookieName, memberTokenHash } from "../src/server/members/member-sessions.ts";
import { createViewerAccess } from "../src/server/members/viewer-access.ts";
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
  const token = "a".repeat(43), tokenHash = memberTokenHash(token), phone = "256700000100";
  const at = new Date(), createdAt = new Date(+at - 8 * subscriptionDayMs);
  const day = offset => new Date(+createdAt + offset * subscriptionDayMs);
  const services = { database, config };
  const context = path => ({ services, owner, request: new Request(`https://example.test/api/admin/users/${accountId}${path ?? ""}`) });
  const act = (action, fields, target = accountId) => handleUserAccessAction(context(), target, { action, ...fields });
  const summary = (id = accountId) => database.query(async tx => readUserAccessSummary(tx,
    await tx.memberAccount.findUniqueOrThrow({ where: { id }, select: userAccessAccountSelect }), new Date()));
  const trialInput = (operation, days, version) => ({ operation, days, version, requestId: randomUUID(),
    reason: "Correct the trial allowance", confirmed: true });
  const viewer = when => createViewerAccess({ now: () => +when, failOnUnavailable: true,
    services: async () => ({ config: { ...config, production: false, cookies: { session: "owner-session" } }, database }) })(
    name => name === memberCookieName(false) ? token : undefined);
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
    await tx.memberSession.create({ data: { tokenHash, accountId, createdAt, lastSeenAt: at, authenticatedAt: createdAt, expiresAt: day(30) } });
    await tx.subscriptionSettings.create({ data: { id: 1, paywallMode: "on", trialDays: 4, updatedAt: createdAt, updatedBy: "owner" } });
    await tx.subscriptionPlan.create({ data: { id: planId, name: "Weekly", durationDays: 7, priceUgx: 5_000, active: true,
      sortOrder: 0, createdAt, updatedAt: createdAt } });
  });
  const trial = await createPeriod("trial", 0, 7);
  const paid = await createPeriod("manual", 20, 24, 5000);
  const ambiguous = await createPeriod("manual", 24, 25);
  const transfer = await createPeriod("number-change", 25, 26);
  const referral = await createPeriod("referral", 26, 27);
  const otherPeriod = await createPeriod("manual", 0, 2, 0, otherId);

  await t.test("an owner can require Paid Access for one user and restore the global mode", async () => {
    const updateGlobal = paywallMode => database.query(tx => tx.subscriptionSettings.update({ where: { id: 1 }, data: { paywallMode } }));
    const users = createUserHandlers();
    const override = (enabled, target = accountId, extra = {}) => users.POST({ services, owner, request: new Request(
      `https://example.test/api/admin/users/${target}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set-paid-access-override", enabled, ...extra }) }) });

    await updateGlobal("off");
    try {
      assert.equal((await summary()).paidAccessOverride, false);
      assert.equal((await viewer(new Date())).tier, "full");
      assert.equal((await override("true")).status, 400);
      assert.equal((await override(true, accountId, { accountId: otherId })).status, 400);

      const responses = await Promise.all([override(true), override(true)]);
      for (const response of responses) {
        assert.equal(response.status, 200);
        const { status, access } = await response.json();
        assert.equal(status, "saved");
        assert.deepEqual([access.paidAccess, access.globalPaidAccess, access.paidAccessOverride, access.canManagePaidAccessOverride],
          ["on", "off", true, true]);
        assert.equal(access.trial.canRestart, true);
      }
      assert.equal((await summary(otherId)).paidAccess, "off");
      assert.equal((await viewer(new Date())).tier, "free");
      assert.equal((await persisted(paid.id)).endsAt.toISOString(), paid.endsAt.toISOString());

      await database.query(tx => tx.memberAccount.update({ where: { id: otherId }, data: { blockedAt: at } }));
      assert.equal((await override(true, otherId)).status, 409);
      assert.equal((await summary(otherId)).canManagePaidAccessOverride, false);

      await updateGlobal("on");
      const reset = await override(false);
      assert.equal(reset.status, 200);
      const { access } = await reset.json();
      assert.deepEqual([access.paidAccess, access.globalPaidAccess, access.paidAccessOverride], ["on", "on", false]);
      await updateGlobal("off");
      assert.equal((await viewer(new Date())).tier, "full");

      const events = await database.query(tx => tx.ownerAuditEvent.findMany({ where: { action: "paid_access_override_changed" },
        select: { accountId: true, details: true }, orderBy: { id: "asc" } }));
      assert.deepEqual(events, [{ accountId, details: { from: false, to: true } }, { accountId, details: { from: true, to: false } }]);
      const history = await handleUserAccessHistory(context("?section=access-history"), accountId);
      assert.equal((await history.json()).rows.filter(row => row.action === "paid_access_override_changed").length, 2);
    } finally {
      await updateGlobal("on");
      await database.query(tx => tx.memberAccount.update({ where: { id: otherId }, data: { blockedAt: null } }));
    }
  });

  await t.test("grant duration is editable, free, idempotent and bound to the scheduled frontier", async () => {
    const before = await summary();
    const input = { confirmed: true, days: 2, planId, after: before.grantAfter, requestId: randomUUID() };
    assert.equal((await act("grant-access", { ...input, after: null })).status, 409);
    const first = await act("grant-access", input);
    assert.equal(first.status, 201);
    assert.equal((await act("grant-access", { ...input, reason: "  " })).status, 200);
    assert.equal((await act("grant-access", { ...input, days: 3 })).status, 409);
    const stored = await database.query(tx => tx.accessCode.findMany({ where: { accountId, planId } }));
    assert.equal(stored.length, 1);
    assert.deepEqual([stored[0].source, stored[0].amountReceivedUgx, stored[0].durationDays, stored[0].paymentSubmissionId], ["manual", 0, 2, null]);
    assert.equal(stored[0].startsAt.toISOString(), before.grantAfter);
    assert.equal(stored[0].note, null);
    assert.equal((await act("extend-access-period", { id: otherPeriod.id, days: 1 })).status, 409);
    assert.equal((await act("revoke-access-period", { id: otherPeriod.id, reason: "Synthetic test" })).status, 409);
  });

  await t.test("adjustment uses the original start, reactivates an expired trial and preserves its past expiry on shortening", async () => {
    const before = await summary();
    assert.equal(before.trial.state, "expired");
    assert.equal((await viewer(new Date())).tier, "free");
    assert.equal((await act("manage-trial", trialInput("adjust", 21, before.trial.version))).status, 409);
    const adjust = trialInput("adjust", 14, before.trial.version);
    assert.equal((await act("manage-trial", adjust)).status, 200);
    assert.equal((await act("manage-trial", adjust)).status, 200);
    assert.equal((await act("manage-trial", { ...adjust, days: 5 })).status, 409);
    assert.equal((await act("manage-trial", trialInput("adjust", 7, before.trial.version))).status, 409);
    const extended = await summary();
    assert.equal(extended.trial.state, "active");
    assert.equal(extended.trial.startsAt, createdAt.toISOString());
    assert.equal(extended.trial.endsAt, day(14).toISOString());
    assert.equal((await viewer(new Date())).tier, "full");
    assert.equal((await act("manage-trial", trialInput("adjust", 7, extended.trial.version))).status, 200);
    assert.equal(+((await persisted(trial.id)).endsAt), +day(7));
    assert.equal((await summary()).trial.state, "expired");
    assert.equal((await viewer(new Date())).tier, "free");
  });

  await t.test("restart replaces only the trial and zero disables it even after a global change", async () => {
    const before = await summary();
    assert.equal((await act("manage-trial", trialInput("restart", 50, before.trial.version))).status, 409);
    const restart = trialInput("restart", 1, before.trial.version);
    const confirmationStarted = Date.now();
    const results = await Promise.all([act("manage-trial", restart), act("manage-trial", restart)]);
    assert.ok(results.every(response => response.status === 200));
    const started = await summary();
    assert.equal(started.trial.state, "active");
    assert.ok(Date.parse(started.trial.startsAt) >= confirmationStarted && Date.parse(started.trial.startsAt) <= Date.now());
    assert.equal(Date.parse(started.trial.endsAt) - Date.parse(started.trial.startsAt), subscriptionDayMs);
    assert.equal((await viewer(new Date())).tier, "full");
    assert.equal(await database.query(tx => tx.accessCode.count({ where: { accountId, source: "trial" } })), 2);

    const restartActive = trialInput("restart", 2, started.trial.version);
    assert.equal((await act("manage-trial", restartActive)).status, 200);
    const replaced = await summary();
    assert.equal(Date.parse(replaced.trial.endsAt) - Date.parse(replaced.trial.startsAt), 2 * subscriptionDayMs);
    assert.equal(await database.query(tx => tx.accessCode.count({ where: { accountId, source: "trial", revokedAt: { not: null } } })), 1);
    assert.equal((await act("manage-trial", trialInput("adjust", 0, replaced.trial.version))).status, 200);
    await database.query(tx => tx.subscriptionSettings.update({ where: { id: 1 }, data: { trialDays: 11 } }));
    const disabled = await summary();
    assert.equal(disabled.trial.overrideDays, 0);
    assert.equal(disabled.trial.state, "disabled");
    assert.equal((await viewer(new Date())).tier, "free");
    assert.equal((await viewer(day(21))).tier, "full");

    assert.equal((await act("manage-trial", trialInput("restart", 1, disabled.trial.version))).status, 200);
    const reissued = await summary();
    assert.equal(reissued.trial.state, "active");
    assert.equal((await act("manage-trial", trialInput("end", 0, reissued.trial.version))).status, 200);
    assert.equal((await summary()).trial.state, "disabled");
    const grants = await database.query(tx => tx.accessCode.findMany({ where: { accountId, planId } }));
    for (const retained of [paid, ambiguous, transfer, referral, otherPeriod, ...grants]) {
      const row = await persisted(retained.id);
      assert.equal(row.revokedAt, null);
      assert.equal(+row.startsAt, +retained.startsAt);
      assert.equal(+row.endsAt, +retained.endsAt);
    }
    assert.equal((await createAccessCodes({ database, config }).activateTrial({ accountId, phone, tokenHash, blocked: false, administrator: false })).state, "unavailable");
  });

  await t.test("trial duration follows storage limits and an omitted credit reason remains idempotent", async () => {
    const { trial: prior } = await summary(otherId);
    for (const days of [-1, 0.5, 32_768]) assert.equal((await act("manage-trial", trialInput("restart", days, prior.version), otherId)).status, 400);
    assert.equal((await act("manage-trial", trialInput("restart", 500, prior.version), otherId)).status, 200);
    const { trial: updated } = await summary(otherId);
    assert.equal(updated.overrideDays, 500);
    assert.equal(Date.parse(updated.endsAt) - Date.parse(updated.startsAt), 500 * subscriptionDayMs);

    const codes = createAccessCodes({ database, config }), details = { requestId: randomUUID(), expectedBalanceUgx: 0 };
    assert.deepEqual(await codes.adjustCredit(otherId, 5000, undefined, "owner", details), { status: "saved", balanceUgx: 5000 });
    assert.deepEqual(await codes.adjustCredit(otherId, 5000, "   ", "owner", details), { status: "saved", balanceUgx: 5000 });
    assert.equal((await codes.adjustCredit(otherId, 5000, "Different reason", "owner", details)).status, "refused");
    const entries = await database.query(tx => tx.walletEntry.findMany({ where: { accountId: otherId, kind: "adjustment" } }));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].note, "Administrator credit correction");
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
