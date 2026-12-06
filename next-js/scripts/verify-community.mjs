import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const types = ["whatsapp-group", "whatsapp-channel", "telegram-channel", "tiktok", "x", "instagram"];
const externalHosts = new Set(["whatsapp.com", "www.whatsapp.com", "chat.whatsapp.com", "telegram.org", "t.me", "www.tiktok.com", "tiktok.com", "x.com", "www.instagram.com", "instagram.com"]);

async function scenario(page, origin, values) {
  const response = await page.request.post(`${origin}/api/fixture?${new URLSearchParams(values)}`);
  assert.equal(response.ok(), true, "fixture state update");
}

async function openCommunity(page, width) {
  const navigation = page.locator(`[data-responsive-navigation="${width < 1024 ? "mobile" : "desktop"}"]`).first();
  const community = navigation.locator("[data-community-entry]");
  await community.waitFor({ state: "attached" });
  if (!await community.isVisible()) await navigation.locator("[data-nav-more] summary").click();
  await community.click();
  const dialog = page.getByRole("dialog", { name: "Join our community" });
  await dialog.waitFor({ state: "visible" });
  assert.equal(await dialog.getByRole("heading", { name: "Join our community" }).locator("svg").count(), 1, "community heading includes its icon");
  return dialog;
}

async function theme(page, mode) {
  await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
  await page.evaluate(mode => {
    localStorage.setItem("goal-hint-theme", mode);
    dispatchEvent(new StorageEvent("storage", { key: "goal-hint-theme" }));
  }, mode);
  await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") === mode, mode);
}

async function save(page) {
  const result = page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/settings" && response.request().method() === "POST");
  await page.locator("[data-settings-save]").click();
  const response = await result;
  assert.equal(response.ok(), true, `save settings: ${await response.text()}`);
  await page.waitForFunction(() => document.querySelector("[data-settings-editor]")?.getAttribute("aria-busy") === "false");
  await page.waitForFunction(() => document.querySelector("[data-settings-save]")?.disabled === true);
}

async function openSettings(page, origin) {
  await scenario(page, origin, { role: "admin" });
  await page.goto(`${origin}/admin/settings`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector('meta[name="color-scheme"]'));
  await page.locator("#settings-tab-community").click();
  await page.locator("[data-community-settings]").waitFor({ state: "visible" });
}

async function publicConfiguration(page, origin) {
  const response = await page.request.get(`${origin}/api/community`);
  assert.equal(response.ok(), true);
  return response.json();
}

async function noOverflow(page, scope = "body") {
  const failures = await page.locator(scope).evaluate(root => {
    const elements = [root, ...root.querySelectorAll("input, a, button, label")];
    return elements.flatMap(element => {
      if (!element.checkVisibility({ visibilityProperty: true })) return [];
      const bounds = element.getBoundingClientRect();
      return bounds.width > 0 && (bounds.left < -1 || bounds.right > innerWidth + 1)
        ? [{ element: element.tagName, text: element.textContent?.trim(), left: bounds.left, right: bounds.right }] : [];
    });
  });
  assert.deepEqual(failures, [], "controls must fit the viewport");
}

const invitationSelector = "dialog[data-community-invitation]";
const confirmationSelector = "dialog[data-community-confirmation]";
const standardInterval = 12 * 3_600_000;
const weeklyInterval = 7 * 86_400_000;
const fixtureTime = Date.parse("2026-11-26T09:00:00Z");

async function noAutomaticDialog(page) {
  await assert.rejects(page.locator(`${invitationSelector}, ${confirmationSelector}`).waitFor({ state: "visible", timeout: 600 }),
    { name: "TimeoutError" }, "the page should stay free of automatic Community dialogs");
}

async function returnToApp(page) {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

async function openFromInvitation(page, type, { reload = false } = {}) {
  const invite = page.locator(invitationSelector);
  const confirmation = page.locator(confirmationSelector);
  const link = invite.locator(`a[data-community-type="${type}"]`);
  const href = await link.getAttribute("href");
  const popupPromise = page.waitForEvent("popup");
  await link.click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  assert.equal(popup.url(), href, `${type} opens the configured link`);
  await invite.waitFor({ state: "hidden" });
  assert.equal(await confirmation.isVisible(), false, "confirmation waits until returning to GoalHint");
  if (!reload) await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await popup.close();
  if (reload) await page.reload({ waitUntil: "domcontentloaded" });
  else await returnToApp(page);
  await confirmation.waitFor({ state: "visible" });
  assert.equal(await confirmation.getByRole("heading", { name: "Did you join our community?" }).count(), 1);
  await noOverflow(page, confirmationSelector);
  return confirmation;
}

async function accountAction(page, origin, action) {
  const response = await page.request.post(`${origin}/api/account/community`, { data: action });
  assert.equal(response.ok(), true, `synthetic account ${action.action} succeeds`);
  return response.json();
}

async function verifyInvitations(page, origin, intercept, { screenshotDirectory } = {}) {
  const browser = page.context().browser();
  assert.ok(browser, "a second browser context is needed to check cross-device behavior");
  const devices = await Promise.all([browser.newContext(), browser.newContext()]);
  await Promise.all(devices.map(device => device.route(url => url.protocol === "https:" && externalHosts.has(url.hostname), intercept)));
  const [guestDevice] = devices;
  const [primary, other] = await Promise.all(devices.map(device => device.newPage()));
  for (const devicePage of [primary, other]) devicePage.setDefaultTimeout(12_000);

  try {
    const guest = { invitationAccount: "guest" };
    await scenario(primary, origin, { ...guest, resetInvitations: "1", scenario: "configured", invitationTime: fixtureTime });
    await primary.setViewportSize({ width: 320, height: 780 });
    await primary.clock.setFixedTime(fixtureTime);
    await primary.goto(origin, { waitUntil: "domcontentloaded" });
    await theme(primary, "dark");
    const invite = primary.locator(invitationSelector);
    await invite.waitFor({ state: "visible" });
    assert.deepEqual(await invite.locator("a[data-community-type]").evaluateAll(links => links.map(link => link.dataset.communityType)),
      ["whatsapp-group", "whatsapp-channel"], "only the WhatsApp invitation destinations appear");
    await noOverflow(primary, invitationSelector);
    if (screenshotDirectory) await primary.screenshot({ path: resolve(screenshotDirectory, "community-invitation-dark-320.png") });
    await invite.getByRole("button", { name: "Close", exact: true }).click();
    await returnToApp(primary);
    await noAutomaticDialog(primary);
    await primary.evaluate(() => { window.__testCommunityVisit = true; });
    await primary.locator("[data-community-fixture-navigation]").click();
    await primary.waitForURL(/\/en\/matches$/u);
    assert.equal(await primary.evaluate(() => window.__testCommunityVisit), true);
    await noAutomaticDialog(primary);

    const secondTab = await guestDevice.newPage();
    await secondTab.clock.setFixedTime(fixtureTime);
    await secondTab.goto(origin, { waitUntil: "domcontentloaded" });
    await secondTab.locator(invitationSelector).waitFor({ state: "visible" });
    await secondTab.close();
    await primary.reload({ waitUntil: "domcontentloaded" });
    const declined = await openFromInvitation(primary, "whatsapp-group");
    await declined.getByRole("button", { name: "No", exact: true }).click();
    await noAutomaticDialog(primary);
    await primary.reload({ waitUntil: "domcontentloaded" });
    const accepted = await openFromInvitation(primary, "whatsapp-channel", { reload: true });
    if (screenshotDirectory) await primary.screenshot({ path: resolve(screenshotDirectory, "community-confirmation-dark-320.png") });
    await accepted.getByRole("button", { name: "Yes", exact: true }).click();
    await accepted.waitFor({ state: "hidden" });
    await noAutomaticDialog(primary);
    assert.equal(await primary.evaluate(() => localStorage.getItem("goal-hint-community-guest-v1")), null);
    await primary.reload({ waitUntil: "domcontentloaded" });
    await invite.getByRole("button", { name: "Close", exact: true }).click();

    await scenario(primary, origin, { invitationAccount: "member-201" });
    await primary.reload({ waitUntil: "domcontentloaded" });
    await invite.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal((await accountAction(primary, origin, { action: "status" })).joined, false, "guest responses do not identify members");

    await scenario(primary, origin, { invitationAccount: "member-202", invitationTime: fixtureTime });
    await primary.setViewportSize({ width: 1440, height: 980 });
    await primary.clock.setFixedTime(fixtureTime);
    await primary.reload({ waitUntil: "domcontentloaded" });
    await theme(primary, "light");
    await invite.waitFor({ state: "visible" });
    await noOverflow(primary, invitationSelector);
    if (screenshotDirectory) await primary.screenshot({ path: resolve(screenshotDirectory, "community-invitation-light-1440.png") });
    await scenario(other, origin, { invitationAccount: "member-202" });
    await other.clock.setFixedTime(fixtureTime);
    await other.goto(origin, { waitUntil: "domcontentloaded" });
    await noAutomaticDialog(other);
    const no = await openFromInvitation(primary, "whatsapp-channel");
    if (screenshotDirectory) await primary.screenshot({ path: resolve(screenshotDirectory, "community-confirmation-light-1440.png") });
    await no.getByRole("button", { name: "No", exact: true }).click();
    await no.waitFor({ state: "hidden" });
    await primary.reload({ waitUntil: "domcontentloaded" });
    await noAutomaticDialog(primary);
    await scenario(primary, origin, { invitationTime: fixtureTime + standardInterval - 1 });
    await primary.clock.setFixedTime(fixtureTime + standardInterval - 1);
    await primary.reload({ waitUntil: "domcontentloaded" });
    await noAutomaticDialog(primary);
    await primary.goto("about:blank");
    await scenario(primary, origin, { invitationTime: fixtureTime + standardInterval });
    await primary.clock.setFixedTime(fixtureTime + standardInterval);
    await primary.goto(origin, { waitUntil: "domcontentloaded" });
    const yes = await openFromInvitation(primary, "whatsapp-group", { reload: true });
    await other.reload({ waitUntil: "domcontentloaded" });
    await noAutomaticDialog(other);
    await yes.getByRole("button", { name: "Yes", exact: true }).click();
    await yes.waitFor({ state: "hidden" });
    const weekly = fixtureTime + standardInterval + weeklyInterval;
    await scenario(primary, origin, { invitationTime: weekly - 1 });
    await other.clock.setFixedTime(weekly - 1);
    await other.reload({ waitUntil: "domcontentloaded" });
    await noAutomaticDialog(other);
    assert.equal((await accountAction(other, origin, { action: "status" })).joined, true);
    await other.goto("about:blank");
    await scenario(primary, origin, { invitationTime: weekly });
    await other.clock.setFixedTime(weekly);
    await other.goto(origin, { waitUntil: "domcontentloaded" });
    await other.locator(invitationSelector).waitFor({ state: "visible" });
    return { guest: true, account: true, exactCooldown: true, returnAfterReload: true, crossDevice: true, guestPrivacy: true };
  } finally {
    await Promise.all(devices.map(device => device.close()));
  }
}

/** Run against verify-community-alerts-rendering.py --serve. External links are intercepted, never joined. */
export async function verifyCommunity(page, origin, { widths = [320, 390, 1440], screenshotDirectory } = {}) {
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname), "Use the local fixture.");
  page.setDefaultTimeout(15_000);
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  const checks = [];
  const externalRoute = url => url.protocol === "https:" && externalHosts.has(url.hostname);
  const intercepted = [];
  const intercept = async route => {
    intercepted.push(route.request().url());
    await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Fixture external destination</title><p>Synthetic platform destination.</p>" });
  };
  await page.context().route(externalRoute, intercept);
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1000 });
      for (const mode of ["light", "dark"]) {
        await scenario(page, origin, { reset: "1", role: "visitor", scenario: "unconfigured" });
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await theme(page, mode);
        assert.equal(await page.locator("[data-settings-editor]").count(), 0, "public screen must not expose settings");
        const session = await (await page.request.get(`${origin}/api/account/session`)).json();
        assert.equal(session.phone, null, "community works logged out");
        const dialog = await openCommunity(page, width);
        const rows = dialog.locator("[data-community-type]");
        const destinations = await rows.evaluateAll(elements => elements.map(element => ({
          type: element.dataset.communityType, tag: element.tagName, href: element.getAttribute("href"),
          tabindex: element.getAttribute("tabindex"), tabIndex: element.tabIndex,
          interactiveChildren: element.querySelectorAll('a, button, input, select, textarea, [tabindex], [data-community-action]').length,
          text: element.textContent, icon: Boolean(element.querySelector("svg")), height: element.getBoundingClientRect().height,
        })));
        assert.deepEqual(destinations.map(link => link.type).sort(), [...types].sort());
        for (const link of destinations) {
          assert.equal(link.tag, "DIV", `${link.type}: unconfigured channels are plain rows`);
          assert.equal(link.href, null);
          assert.equal(link.tabindex, null);
          assert.equal(link.tabIndex, -1, `${link.type}: coming-soon rows are not focus targets`);
          assert.equal(link.interactiveChildren, 0);
          assert.match(link.text, /Coming soon/u);
          assert.doesNotMatch(link.text, /Open website|Join|Follow|Link not added yet/iu);
          assert.equal(link.icon, true, `${link.type}: platform icon`);
          assert.ok(link.height >= 39, `${link.type}: full control height`);
        }
        assert.equal(await dialog.locator("a").count(), 0, "unconfigured channels have no external links");
        await noOverflow(page, "dialog[open]");
        if (screenshotDirectory) await page.screenshot({ path: resolve(screenshotDirectory, `community-${mode}-${width}.png`) });
        const beforeClick = { url: page.url(), pages: page.context().pages().length, requests: intercepted.length };
        await rows.first().click();
        assert.equal(page.url(), beforeClick.url, "coming-soon rows do not navigate");
        assert.equal(page.context().pages().length, beforeClick.pages, "coming-soon rows do not open a popup");
        assert.equal(intercepted.length, beforeClick.requests, "coming-soon rows do not request a platform");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });

        await openSettings(page, origin);
        await theme(page, mode);
        const editor = page.locator("[data-community-settings]");
        assert.equal(await editor.locator('input[type="url"]').count(), 6);
        assert.equal(await page.locator("#setting-communityVisible").isChecked(), true);
        assert.equal(await page.locator("[data-settings-save]").isDisabled(), true, "defaults are not unsaved changes");
        await noOverflow(page, "[data-community-settings]");
        if (screenshotDirectory) await page.screenshot({ path: resolve(screenshotDirectory, `community-settings-${mode}-${width}.png`) });
        const interval = page.getByLabel("Standard interval (hours)", { exact: true });
        assert.equal(await interval.inputValue(), "12");
        await interval.fill("6");
        await editor.locator('[data-community-type="x"] input[type="url"]').fill("https://x.com/gh_fixture");
        await editor.locator('[data-community-type="instagram"] input[type="checkbox"]').uncheck();
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        assert.equal(await interval.inputValue(), "12");
        assert.equal(await editor.locator('[data-community-type="x"] input[type="url"]').inputValue(), "");
        assert.equal(await editor.locator('[data-community-type="instagram"] input[type="checkbox"]').isChecked(), true);
        assert.equal(await page.locator("[data-settings-save]").isDisabled(), true, "undo restores the saved configuration");
        await editor.locator('[data-community-type="x"] input[type="url"]').fill("https://x.com/gh_fixture");
        await editor.locator('[data-community-type="instagram"] input[type="checkbox"]').uncheck();
        await interval.fill("6");
        await save(page);
        let configuration = await publicConfiguration(page, origin);
        assert.equal(configuration.visible, true);
        assert.equal(configuration.reminderVersion, "6:7:3");
        assert.equal(configuration.links.length, 5);
        assert.equal(configuration.links.find(link => link.type === "x").url, "https://x.com/gh_fixture");
        assert.equal(configuration.links.some(link => link.type === "instagram"), false, "hidden destination is omitted from the public API");
        const updatedDialog = await openCommunity(page, width);
        await page.waitForFunction(() => document.querySelectorAll("dialog[open] [data-community-type]").length === 5
          && document.querySelectorAll("dialog[open] a[data-community-type]").length === 1);
        assert.equal(await updatedDialog.locator("[data-community-type]").count(), 5, "save refreshes the public panel in the same page");
        assert.equal(await updatedDialog.locator("div[data-community-type]").count(), 4, "remaining blank channels stay non-interactive");
        const configuredLink = updatedDialog.locator('a[data-community-type="x"]');
        assert.equal(await configuredLink.getAttribute("href"), "https://x.com/gh_fixture");
        assert.equal(await configuredLink.getAttribute("target"), "_blank");
        assert.match(await configuredLink.getAttribute("rel"), /noopener/u);
        assert.match(await configuredLink.textContent(), /Follow/u);
        assert.doesNotMatch(await configuredLink.textContent(), /Coming soon/u);
        const popupPromise = page.waitForEvent("popup");
        await configuredLink.click();
        const popup = await popupPromise;
        await popup.waitForLoadState("domcontentloaded");
        assert.equal(popup.url(), "https://x.com/gh_fixture", "configured links open outside the app");
        await popup.close();
        await page.keyboard.press("Escape");
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelector('meta[name="color-scheme"]'));
        await page.locator("#settings-tab-community").click();
        assert.equal(await editor.locator('[data-community-type="x"] input[type="url"]').inputValue(), "https://x.com/gh_fixture");
        assert.equal(await editor.locator('[data-community-type="instagram"] input[type="checkbox"]').isChecked(), false);
        assert.equal(await interval.inputValue(), "6");
        await page.locator("#setting-communityVisible").uncheck();
        await save(page);
        configuration = await publicConfiguration(page, origin);
        assert.deepEqual(configuration, { visible: false, links: [], reminderVersion: "" }, "master visibility hides links from public responses");
        await scenario(page, origin, { role: "visitor" });
        const publicResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/community");
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await publicResponse;
        await page.waitForFunction(() => !document.querySelector("[data-community-entry]"));
        checks.push({ mode, width, channels: destinations.length, comingSoon: true, nonInteractive: true,
          publicAccess: true, saveAndReload: true, undo: true, immediateRefresh: true, visibility: true });
      }
    }

    await scenario(page, origin, { reset: "1", scenario: "configured", role: "active" });
    const defaultAccount = await accountAction(page, origin, { action: "status" });
    await accountAction(page, origin, { action: "claim", accountKey: defaultAccount.accountKey, attemptId: crypto.randomUUID() });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    const configuredDialog = await openCommunity(page, widths.at(-1));
    const configuredLinks = await configuredDialog.locator("a[data-community-type]").evaluateAll(elements => elements.map(element => ({ href: element.href, text: element.textContent })));
    assert.equal(configuredLinks.length, 6, "signed-in visitors see configured channels");
    assert.ok(configuredLinks.every(link => /TEST_ONLY_FIXTURE|gh_fixture/u.test(link.href) && !/Coming soon/iu.test(link.text)));
    await page.keyboard.press("Escape");

    await scenario(page, origin, { scenario: "all-hidden", role: "visitor" });
    assert.deepEqual(await publicConfiguration(page, origin), { visible: true, links: [], reminderVersion: "12:7:3" });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    const emptyDialog = await openCommunity(page, widths.at(-1));
    assert.equal(await emptyDialog.locator("[data-community-type]").count(), 0, "disabled channels never reappear as defaults");
    await page.keyboard.press("Escape");

    await scenario(page, origin, { scenario: "unconfigured", role: "visitor" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${origin}/navigation-fit`, { waitUntil: "domcontentloaded" });
    const shortNavigation = page.locator("[data-community-short-navigation]");
    const inlineCommunity = shortNavigation.locator("[data-community-entry]");
    await inlineCommunity.waitFor({ state: "visible" });
    assert.equal(await shortNavigation.locator("[data-nav-more]").count(), 0,
      "More is unnecessary when every destination, including Community, fits");
    assert.equal(await inlineCommunity.evaluate(element => element.tagName), "BUTTON");
    await inlineCommunity.click();
    assert.equal(await page.getByRole("dialog", { name: "Join our community" }).locator("div[data-community-type]").count(), 6,
      "Community remains available when every normal navigation item fits");
    assert.ok(intercepted.length >= widths.length * 2, "platform navigation was exercised");
    const invitations = await verifyInvitations(page, origin, intercept, { screenshotDirectory });
    return { passed: true, checks, configuredAccess: true, allHidden: true, noOverflowMenu: true, invitations, externalOpens: intercepted.length };
  } finally {
    await page.context().unroute(externalRoute, intercept);
  }
}
