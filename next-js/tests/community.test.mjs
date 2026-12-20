import assert from "node:assert/strict";
import test from "node:test";
import { communityActivityDay, communityInvitationRetryAt, defaultCommunityReminders, recentCommunityActivityDays, communityLinksSchema, communityLinksWithDefaults, defaultCommunityLinks, publicCommunityLinks, validCommunityUrl } from "../src/domain/community.ts";
import { defaultSubscriptionSettings, parseSettingsChanges } from "../src/domain/subscription-settings.ts";
import { createCommunityHandler } from "../src/server/members/community-http.ts";

test("new and legacy community settings show all six platforms while preserving explicit hidden links", () => {
  assert.equal(defaultSubscriptionSettings.communityVisible, true);
  assert.equal(defaultCommunityLinks.length, 8);
  for (const value of [undefined, null, []]) assert.deepEqual(publicCommunityLinks(value), defaultCommunityLinks.filter(link => link.enabled));
  const legacy = [{ type: "whatsapp-group", url: "https://chat.whatsapp.com/TestInvite", enabled: false },
    { type: "telegram-channel", url: "https://t.me/test_channel", enabled: true }];
  const complete = communityLinksWithDefaults(legacy);
  assert.equal(complete.length, 8);
  assert.deepEqual(complete[0], legacy[0]);
  assert.deepEqual(complete[2], legacy[1]);
  assert.equal(publicCommunityLinks(legacy).some(link => link.type === "whatsapp-group"), false);
  assert.deepEqual(publicCommunityLinks(defaultCommunityLinks.map(link => ({ ...link, enabled: false }))), []);
  for (const value of [false, {}, [{ type: "other", url: "", enabled: true }], [{ type: "x", url: "https://evil.test/test", enabled: true }]]) {
    assert.deepEqual(publicCommunityLinks(value), []);
  }
  assert.equal(communityLinksSchema.safeParse(defaultCommunityLinks).success, true);
});

test("platform fields accept copied invitation/profile links and refuse other platforms, redirects and unsafe paths", () => {
  const accepted = [
    ["facebook", "https://www.facebook.com/groups/support"],
    ["youtube", "https://www.youtube.com/@example"],
    ["whatsapp-group", "https://chat.whatsapp.com/TestInvite?mode=ac_t"],
    ["whatsapp-channel", "https://www.whatsapp.com/channel/TestChannel"],
    ["telegram-channel", "https://t.me/test_channel"],
    ["telegram-channel", "https://t.me/+TestInvite_123"],
    ["telegram-channel", "https://t.me/joinchat/TestInvite_123"],
    ["tiktok", "https://www.tiktok.com/@test.profile?_t=ZM-test&_r=1"],
    ["tiktok", "https://vm.tiktok.com/ZTest123/"],
    ["x", "https://x.com/test_profile?s=21&t=TestShare"],
    ["x", "https://twitter.com/test_profile"],
    ["instagram", "https://www.instagram.com/test.profile/?igsh=TestShare%3D%3D&utm_source=qr"],
  ];
  for (const [type, url] of accepted) assert.equal(validCommunityUrl(type, url), true, url);
  for (const [type, url] of [
    ["x", "https://x.com/intent?url=https%3A%2F%2Fevil.test"], ["x", "https://x.com/test?redirect=evil"],
    ["x", "https://x.com/test/status/123"], ["x", "https://x.com/test#fragment"],
    ["x", "http://x.com/test"], ["x", "https://x.com.evil.test/test"], ["x", "https://user@x.com/test"],
    ["x", "https://x.com:444/test"], ["instagram", "https://www.instagram.com/p/Test123"],
    ["tiktok", "https://www.tiktok.com/@test/video/123"], ["telegram-channel", "https://t.me/share"],
    ["whatsapp-group", "https://www.whatsapp.com/channel/TestChannel"], ["instagram", "https://x.com/test"],
    ["instagram", "https://www.instagram.com/test/?igsh=https%3A%2F%2Fevil.test"],
  ]) assert.equal(validCommunityUrl(type, url), false, url);
  assert.equal(parseSettingsChanges({ communityVisible: false, communityLinks: defaultCommunityLinks }).ok, true);
  for (const value of [null, "true", 1]) assert.equal(parseSettingsChanges({ communityVisible: value }).ok, false);
});

test("the public community endpoint serves defaults without authentication and never exposes hidden destinations", async () => {
  const state = { source: "defaults", settings: { ...defaultSubscriptionSettings } };
  const GET = createCommunityHandler(async () => state);
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { visible: true, links: defaultCommunityLinks.filter(link => link.enabled), reminderVersion: "12:7:3" });
  state.settings.communityLinks = communityLinksWithDefaults([{ type: "x", url: "https://x.com/test_profile", enabled: false }]);
  const visible = await (await GET()).json();
  assert.equal(visible.links.length, 5);
  assert.equal(JSON.stringify(visible).includes("test_profile"), false);
  state.settings.communityVisible = false;
  assert.deepEqual(await (await GET()).json(), { visible: false, links: [], reminderVersion: "" });
});

test("unavailable or stale settings return retryable failure instead of reopening default public links", async () => {
  for (const state of [null, { source: "unavailable", settings: null }, { source: "last-good", settings: defaultSubscriptionSettings }]) {
    const response = await createCommunityHandler(async () => state)();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(Object.hasOwn(await response.json(), "links"), false);
  }
  assert.equal((await createCommunityHandler(async () => { throw new Error("storage failure"); })()).status, 503);
});

test("Community settings validate independently and preserve the default reminder cadence", () => {
  for (const [key, value] of Object.entries(defaultCommunityReminders)) {
    assert.equal(defaultSubscriptionSettings[key], value);
    assert.deepEqual(parseSettingsChanges({ [key]: value }), { ok: true, changes: { [key]: value } });
    for (const invalid of [null, "1", 0, 1.5, 1_000]) assert.equal(parseSettingsChanges({ [key]: invalid }).ok, false);
  }
});

test("registered reminders use rolling account claim times, with weekly precedence and legacy join support", () => {
  const now = Date.parse("2026-12-06T16:30:00Z"), hour = 3_600_000, day = 24 * hour;
  const history = { communityInvitedAt: new Date(now - 2 * hour), communityPreviousInvitedAt: new Date(now - 12 * hour),
    communityJoinedAt: null, communityActivityDays: [] };
  const next = (override = {}, settings = defaultCommunityReminders) => communityInvitationRetryAt(now, { ...history, ...override }, settings);
  assert.equal(next(), now + 12 * hour, "the rolling two-per-day cap can outlast the interval");
  assert.equal(next({ communityPreviousInvitedAt: null }), now + 10 * hour);
  assert.equal(next({ communityPreviousInvitedAt: null }, { ...defaultCommunityReminders, communityStandardReminderHours: 1 }), now - hour);
  assert.equal(next({}, { ...defaultCommunityReminders, communityStandardReminderHours: 1 }), now + 12 * hour);
  const today = communityActivityDay(now);
  assert.equal(next({ communityActivityDays: [today - 1, today - 6] }), now - 2 * hour + 7 * day);
  assert.equal(next({ communityActivityDays: [today - 1, today - 1, today - 7, today + 1] }), now + 12 * hour);
  assert.equal(next({ communityJoinedAt: new Date(now) }), now - 2 * hour + 7 * day);
  assert.equal(next({ communityInvitedAt: null, communityJoinedAt: new Date(now - 4 * day) }), now + 3 * day);
  assert.deepEqual(recentCommunityActivityDays([today, today, today - 1, today - 7, null, "bad"], today), [today, today - 1]);
});
