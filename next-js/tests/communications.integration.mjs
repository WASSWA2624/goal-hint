import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { communicationDefaults, defaultCommunicationSettings } from "../src/domain/communications.ts";
import { communicationManagementFor } from "../src/server/communications/admin.ts";
import { communicationDeliveryFor } from "../src/server/communications/delivery.ts";
import { pruneCommunicationReceipts } from "../src/server/communications/retention.ts";
import { paidDatabase } from "./helpers/paid-database.mjs";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";

const guest = { member: null, categories: ["guest"], page: "matches", country: null };
const configFor = (type, title) => {
  const config = communicationDefaults(type);
  return { ...config, content: { ...config.content, title } };
};

test("communication management, conflict review, delivery leases and analytics share isolated MySQL", { timeout: 180_000 }, async t => {
  let fixture;
  try { fixture = await paidDatabase(); }
  catch (error) {
    if (!(error instanceof MysqlServerUnavailableError)) throw error;
    t.skip(error.message);
    return;
  }
  t.after(() => fixture.close());
  const { database } = fixture, actor = "test-owner";
  let time = Date.parse("2026-12-07T10:00:00Z");
  const readTime = () => time;
  const admin = communicationManagementFor(database, readTime), delivery = communicationDeliveryFor(database, readTime);
  const now = () => new Date(time);

  async function confirmPublication(command) {
    const review = await admin.change(actor, command);
    return "conflicts" in review
      ? admin.change(actor, { ...command, conflictConfirmation: review.conflictConfirmation }) : review;
  }

  assert.deepEqual((await admin.options()).settings, defaultCommunicationSettings);
  const announcementConfig = configFor("announcement", "Fixture notes");
  const body = [{ kind: "paragraph", align: "justify", lines: [[{ text: "Justified example text." }]] },
    { kind: "paragraph", align: "left", lines: [[{ text: "Previously supported left alignment." }]] }];
  announcementConfig.content.body = body;
  const draft = await admin.change(actor, { action: "save", config: announcementConfig });
  assert.equal(draft.item.status, "draft");
  assert.deepEqual((await admin.detail(draft.item.id)).item.config.content.body, body);
  assert.deepEqual((await delivery.list(guest)).candidates, []);
  const draftPreset = await admin.savePreset(actor, { name: "Match notes", config: announcementConfig });
  assert.deepEqual((await admin.options()).presets[0].config.content.body, body);
  await admin.savePreset(actor, { id: draftPreset.preset.id, name: "Evening match notes", config: configFor("announcement", "Different default") });
  assert.equal((await admin.detail(draft.item.id)).item.config.content.title, "Fixture notes");
  assert.equal((await admin.options()).presets[0].name, "Evening match notes");
  const first = await admin.change(actor, { action: "publish", id: draft.item.id, version: draft.item.version, config: announcementConfig });
  assert.equal(first.item.status, "published");

  const urgentConfig = configFor("urgent", "Rain delay");
  urgentConfig.content.body = body;
  const review = await admin.change(actor, { action: "publish", config: urgentConfig });
  assert.equal(review.conflicts[0].id, first.item.id);
  assert.equal(review.conflicts[0].precedence, "current");
  time += 30_000;
  const urgency = await admin.change(actor, { action: "publish", config: urgentConfig, conflictConfirmation: review.conflictConfirmation });
  assert.equal(urgency.item.status, "published");
  const available = (await delivery.list(guest)).candidates;
  assert.deepEqual(available.map(candidate => candidate.id), [urgency.item.id, first.item.id]);
  const summary = await admin.list({ q: "fixture", sort: "priority", status: "published" });
  assert.equal(summary.items[0].id, first.item.id);
  assert.equal(summary.items[0].title, "Fixture notes");
  assert.equal(summary.items[0].config, undefined);

  const abandoned = await delivery.claim(guest, available[0]);
  assert.ok(abandoned?.token);
  assert.equal(await delivery.event(guest, { token: abandoned.token, kind: "release" }), true);
  assert.equal(await delivery.event(guest, { token: abandoned.token, kind: "impression" }), false);
  const accepted = await delivery.claim(guest, available[0]);
  assert.deepEqual(accepted.candidate.content.body, body);
  assert.equal(await delivery.visible(null, accepted.token), true);
  assert.equal(await delivery.event(guest, { token: accepted.token, kind: "dismiss" }), false);
  assert.deepEqual(await Promise.all([1, 2].map(() => delivery.event(guest, { token: accepted.token, kind: "impression" }))), [true, true]);
  assert.equal(await delivery.event(guest, { token: accepted.token, kind: "dismiss" }), true);
  assert.equal(await delivery.event(guest, { token: accepted.token, kind: "dismiss" }), true);
  assert.deepEqual((await admin.detail(urgency.item.id)).stats, {
    impressions: 1, identifiedReach: 0, guestImpressions: 1, dismissals: 1, acknowledgments: 0, clicks: 0, clickThroughRate: 0,
  });
  await pruneCommunicationReceipts(database, new Date(time + 8 * 86_400_000));
  assert.equal(await delivery.visible(null, accepted.token), false);
  assert.equal((await admin.detail(urgency.item.id)).stats.guestImpressions, 1);

  const suspended = await admin.change(actor, { action: "suspend", id: urgency.item.id, version: urgency.item.version });
  assert.equal(suspended.item.status, "suspended");
  const accountId = randomUUID(), tokenHash = "a".repeat(64), secondTokenHash = "b".repeat(64);
  const phone = "256700000009", expiresAt = new Date(time + 30 * 86_400_000);
  await database.query(tx => tx.memberAccount.create({ data: { id: accountId, phone, passwordHash: "synthetic", memberAdmittedAt: now(),
    createdAt: now(), lastSignInAt: now() } }));
  await database.query(tx => tx.memberSession.createMany({ data: [tokenHash, secondTokenHash].map(tokenHash => ({
    tokenHash, accountId, createdAt: now(), lastSeenAt: now(), authenticatedAt: now(), expiresAt,
  })) }));
  const viewer = { member: { accountId, tokenHash, phone, blocked: false, expiresAt }, categories: ["registered"], page: "matches", country: "UG" };
  const secondDevice = { ...viewer, member: { ...viewer.member, tokenHash: secondTokenHash } };
  const candidate = (await delivery.list(viewer)).candidates[0];
  const claims = await Promise.all([delivery.claim(viewer, candidate), delivery.claim(secondDevice, candidate)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const claimToken = claims.find(Boolean).token;
  assert.equal(await delivery.event(viewer, { token: claimToken, kind: "impression" }), true);
  assert.equal(await delivery.event(guest, { token: claimToken, kind: "click" }), false);
  assert.deepEqual((await delivery.list(secondDevice)).candidates, []);
  assert.equal((await admin.detail(first.item.id)).stats.identifiedReach, 1);

  const edited = await admin.change(actor, { action: "save", id: first.item.id, version: first.item.version,
    config: { ...first.item.config, content: { ...first.item.config.content, title: "Updated fixture notes" } } });
  assert.deepEqual((await delivery.list(viewer)).candidates, []);
  assert.equal(await delivery.visible(viewer.member, claimToken), true);
  const rerelease = await admin.change(actor, { action: "save", id: first.item.id, version: edited.item.version, config: edited.item.config, redisplay: true });
  time += 60_000;
  const revised = (await delivery.list(viewer)).candidates[0];
  assert.notEqual(revised.slot, candidate.slot);
  assert.equal(await delivery.visible(viewer.member, claimToken), false);
  assert.equal((await admin.detail(rerelease.item.id)).stats.impressions, 1);
  await assert.rejects(admin.change(actor, { action: "save", id: first.item.id, version: edited.item.version, config: edited.item.config }),
    { status: 409 });

  const adConfig = configFor("advertisement", "Club promotion");
  const adOne = await confirmPublication({ action: "publish", config: adConfig });
  const adTwo = await confirmPublication({ action: "publish", config: configFor("advertisement", "Match promotion") });
  assert.equal(adOne.item.status, "published");
  const pausedAnnounce = await admin.change(actor, { action: "suspend", id: first.item.id, version: rerelease.item.version });
  assert.equal(pausedAnnounce.item.status, "suspended");
  const firstAd = (await delivery.list(viewer)).candidates[0];
  const adClaim = await delivery.claim(viewer, firstAd);
  assert.equal(await delivery.event(secondDevice, { token: adClaim.token, kind: "impression" }), true);
  time += 60_000;
  assert.equal((await delivery.list(viewer)).candidates.some(item => item.id === adTwo.item.id || item.id === adOne.item.id), false);
  await admin.settings(actor, { ...defaultCommunicationSettings, enabled: false });
  assert.equal(await delivery.visible(viewer.member, adClaim.token), false);
  assert.deepEqual((await delivery.list(guest)).candidates, []);
  await database.query(tx => tx.memberAccount.delete({ where: { id: accountId } }));
  assert.equal((await admin.detail(first.item.id)).stats.identifiedReach, 0);
});
