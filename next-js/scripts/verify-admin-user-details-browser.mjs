/** Verify the individual Users layout against the isolated owner-payments fixture. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const primary = "00000000-0000-4000-8000-000000000100";
const blocked = "00000000-0000-4000-8000-000000000103";
const withoutPayments = "00000000-0000-4000-8000-000000000106";
const panels = [
  { name: "Overview", label: "Phone number", actions: 2 },
  { name: "Access", label: "Paid Access", actions: 2 },
  { name: "Payments", checkbox: true, actions: 0 },
  { name: "Credit", label: "Spendable credit", actions: 1 },
  { name: "Devices", status: true, actions: 1 },
];
const tolerance = 2;

async function openAccount(page, origin, id) {
  const response = await page.goto(`${origin}/admin/users?accountId=${id}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  assert.equal(response?.status(), 200, "The synthetic user detail route must load.");
  const detail = page.locator('[data-user-presentation="workspace"]');
  await detail.waitFor();
  return detail;
}

async function checkOverview(panel, profile) {
  const facts = panel.locator("[data-user-summary]");
  const fields = await facts.locator(":scope > div").evaluateAll(items => items.map(item => ({
    label: item.querySelector("dt").getBoundingClientRect().toJSON(),
    value: item.querySelector("dd").getBoundingClientRect().toJSON(),
  })));
  assert.equal(fields.length, 7, `${profile.label} Overview fields`);
  for (const { label, value } of fields) {
    if (profile.mobile) {
      assert.ok(value.left > label.left + tolerance, `${profile.label} value must stay beside its label.`);
    } else {
      assert.ok(Math.abs(value.left - label.left) <= tolerance && Math.abs(value.top - label.bottom - 4) <= tolerance,
        `${profile.label} value must start beneath its label with a 4px gap.`);
    }
  }
  if (!profile.mobile) {
    const [first, second, third] = fields.map(({ label }) => label);
    assert.ok(second.left > first.left + tolerance && Math.abs(first.top - second.top) <= tolerance &&
      Math.abs(third.left - first.left) <= tolerance && third.top > first.top,
    `${profile.label} Overview must retain two field columns.`);
  }
  const copy = facts.getByRole("button", { name: "Copy phone number", exact: true });
  const copyLabel = copy.getByRole("status");
  assert.equal(await copyLabel.textContent(), "Copy", `${profile.label} copy action label`);
  const labelBox = await copyLabel.boundingBox();
  assert.ok(labelBox && (profile.mobile ? labelBox.width <= tolerance : labelBox.width > 12),
    `${profile.label} Copy label must be ${profile.mobile ? "visually hidden" : "visible"}.`);
  const copyBox = await copy.boundingBox();
  assert.ok(copyBox && copyBox.x >= fields[0].value.left - tolerance && copyBox.x + copyBox.width <= fields[0].value.right + tolerance,
    `${profile.label} copy action belongs in the phone number value.`);
  await copy.click();
  await copyLabel.filter({ hasText: /^Copied$/ }).waitFor();
}

async function checkTab(detail, profile, { name, label, checkbox, status, actions }) {
  const description = `${profile.label} ${name}`;
  const tabs = detail.getByRole("tablist", { name: "User details" });
  const button = tabs.getByRole("tab", { name, exact: true });
  await button.click();
  const panel = detail.getByRole("tabpanel", { name, exact: true });
  const content = checkbox ? panel.getByRole("checkbox", { name: "Select all", exact: true })
    : status ? panel.getByRole("status") : panel.getByText(label, { exact: true });
  await content.waitFor();
  if (name === "Overview") await checkOverview(panel, profile);
  assert.equal(await button.getAttribute("aria-selected"), "true", description);
  const [tabBox, tabsBox, firstBox] = await Promise.all([button.boundingBox(), tabs.boundingBox(), content.boundingBox()]);
  assert.ok(tabBox && tabsBox && firstBox, `${description} needs a visible tab and visible content.`);
  // The tablist's box can stretch while the visible button stays fixed at the top.
  const gap = firstBox.y - tabBox.y - tabBox.height;
  assert.ok(gap >= -tolerance && gap <= 32, `${description} visible tab-to-content gap was ${gap.toFixed(1)}px (expected at most 32px).`);
  assert.ok(tabsBox.y + tabsBox.height - tabBox.y - tabBox.height <= tolerance, `${description} tablist stretched below its visible buttons.`);

  const footer = detail.locator("[data-user-actions]");
  assert.equal(await footer.getByRole("button").count(), actions, `${description} footer actions`);
  if (!actions) {
    assert.equal(await footer.count(), 0, `${description} must have no footer.`);
    return gap;
  }
  const geometry = await footer.evaluate(element => {
    const box = element.getBoundingClientRect();
    const nav = document.querySelector('[data-responsive-navigation="mobile"]');
    return { left: box.left, right: box.right, bottom: box.bottom, width: box.width,
      navTop: nav?.getClientRects().length ? nav.getBoundingClientRect().top : null,
      buttons: [...element.querySelectorAll("button")].map(button => button.getBoundingClientRect().toJSON()) };
  });
  const { buttons, navTop } = geometry;
  if (actions === 2) {
    assert.ok(Math.abs(buttons[0].top - buttons[1].top) <= tolerance, `${description} buttons must share one row.`);
    assert.ok(Math.abs(buttons[1].left - buttons[0].right - 16) <= tolerance, `${description} buttons must have a 16px gap.`);
  }
  if (profile.mobile) {
    assert.ok(navTop !== null && Math.abs(navTop - geometry.bottom) <= tolerance, `${description} footer must meet the bottom navigation.`);
    if (actions === 1) assert.ok(buttons[0].width / geometry.width > 0.85, `${description} action must fill the mobile row.`);
    else assert.ok(Math.abs(buttons[0].width - buttons[1].width) <= tolerance, `${description} buttons must have equal widths.`);
  } else {
    assert.equal(navTop, null, `${description} desktop must hide mobile navigation.`);
    assert.ok(buttons[0].left - geometry.left > 24 && Math.abs(geometry.right - buttons.at(-1).right - 16) <= tolerance,
      `${description} desktop actions must align to the trailing edge.`);
  }
  return gap;
}

async function checkScrollingFooter(page, origin, profile) {
  const historyUrl = `${origin}/api/admin/users/${primary}?section=access-history`;
  const rows = Array.from({ length: 15 }, (_, index) => ({ kind: "event", id: String(index + 1),
    at: "2026-10-23T09:00:00.000Z", actor: "Fixture", action: "trial_override_changed", trialOperation: "adjust",
    reason: "Synthetic history entry to exercise the scroll region." }));
  await page.route(historyUrl, route => route.fulfill({ json: { rows, next: null } }));
  const detail = await openAccount(page, origin, primary);
  await detail.getByRole("tab", { name: "Access", exact: true }).click();
  await detail.getByText("Free trial adjusted", { exact: true }).first().waitFor();
  const footer = detail.locator("[data-user-actions]");
  const before = await footer.boundingBox();
  const offset = await detail.locator("[data-record-detail-scroll]").evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  const after = await footer.boundingBox();
  assert.ok(offset > 40, `${profile.label} fixture Access History must scroll.`);
  assert.ok(before && after && Math.abs(before.y - after.y) <= tolerance, `${profile.label} footer moved when Access History scrolled.`);
}

async function checkPaidAccessOverride(page, origin, detail, profile) {
  async function openAccess(account) {
    await account.getByRole("tab", { name: "Access", exact: true }).click();
    const setting = account.getByRole("tabpanel", { name: "Access", exact: true }).locator("[data-user-paid-access]");
    await setting.waitFor();
    return setting;
  }
  async function submit(dialog, button, enabled) {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url() === `${origin}/api/admin/users/${primary}` && response.request().method() === "POST"),
      dialog.getByRole("button", { name: button, exact: true }).click(),
    ]);
    assert.deepEqual(response.request().postDataJSON(), { action: "set-paid-access-override", enabled });
    assert.equal(response.status(), 200, `${profile.label} saves the selected user's setting.`);
    const { access } = await response.json();
    assert.equal(access.paidAccessOverride, enabled);
    assert.equal(access.paidAccess, enabled ? "on" : "off");
    assert.equal(access.globalPaidAccess, "off");
    await dialog.waitFor({ state: "hidden" });
  }

  let setting = await openAccess(detail);
  const enable = setting.getByRole("button", { name: "Turn on for this user", exact: true });
  await setting.getByText("Follows global setting (Off)", { exact: true }).waitFor();
  await enable.click();
  const confirmation = page.getByRole("dialog", { name: "Turn on Paid Access for this user?" });
  await confirmation.getByText("Any enabled wallet auto-renewal can resume for this user.", { exact: true }).waitFor();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await enable.evaluate(button => document.activeElement === button), true);
  await setting.getByText("Off", { exact: true }).waitFor();
  await enable.click();
  await submit(confirmation, "Turn on Paid Access", true);
  await setting.getByText("User override · Global setting Off", { exact: true }).waitFor();

  const blockedSetting = await openAccess(await openAccount(page, origin, blocked));
  assert.equal(await blockedSetting.getByRole("button", { name: "Turn on for this user", exact: true }).isDisabled(), true);
  await blockedSetting.getByText("Off", { exact: true }).waitFor();
  setting = await openAccess(await openAccount(page, origin, primary));
  await setting.getByText("On", { exact: true }).waitFor();
  await setting.getByRole("button", { name: "Follow global setting", exact: true }).click();
  const revert = page.getByRole("dialog", { name: "Follow the global Paid Access setting?" });
  await revert.getByText("Wallet auto-renewal pauses for this user while Paid Access is off.", { exact: true }).waitFor();
  await submit(revert, "Use global setting", false);
  await setting.getByText("Follows global setting (Off)", { exact: true }).waitFor();
}

const { values } = parseArgs({ options: {
  origin: { type: "string" },
  "playwright-module": { type: "string" },
} });
assert.ok(values.origin && values["playwright-module"], "Provide --origin and --playwright-module for the local owner rendering fixture.");
const fixture = new URL(values.origin);
assert.ok(fixture.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(fixture.hostname),
  "Use a loopback owner rendering fixture.");
const { chromium, devices } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const profiles = [
    { label: "Mobile light", mobile: true, colorScheme: "light" },
    { label: "Mobile dark", mobile: true, colorScheme: "dark" },
    { label: "Desktop light", mobile: false, colorScheme: "light" },
    { label: "Desktop dark", mobile: false, colorScheme: "dark" },
  ];
  for (const profile of profiles) {
    const device = profile.mobile ? devices["Pixel 5"] : { viewport: { width: 1280, height: 820 } };
    const context = await browser.newContext({ ...device, colorScheme: profile.colorScheme,
      permissions: ["clipboard-write"], serviceWorkers: "block" });
    try {
      await context.addCookies([{ name: "goal-hint-member", value: "z".repeat(43), url: fixture.origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const detail = await openAccount(page, fixture.origin, primary);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, profile.colorScheme);
      const gaps = [];
      for (const panel of panels) gaps.push(await checkTab(detail, profile, panel));
      await checkPaidAccessOverride(page, fixture.origin, detail, profile);
      const empty = await openAccount(page, fixture.origin, withoutPayments);
      gaps.push(await checkTab(empty, profile, { name: "Payments", label: "No payment records.", actions: 0 }));
      if (profile.mobile) await checkScrollingFooter(page, fixture.origin, profile);
      console.log(`PASS ${profile.label}: Overview fields and Copy, all five tabs, per-user Paid Access, empty payments, and action footer placement (visible gaps ${Math.min(...gaps).toFixed(1)}–${Math.max(...gaps).toFixed(1)}px)`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
