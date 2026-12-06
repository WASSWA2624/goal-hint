/** Exercises the production owner pages against a browser-isolated communication directory. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { communicationDefaults, defaultCommunicationSettings } from "../src/domain/communications.ts";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Provide --origin and --playwright-module for the local owner rendering fixture.");
const origin = new URL(values.origin);
assert.ok(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname), "Use a loopback owner fixture.");
const { chromium, devices } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const now = "2026-11-16T09:30:00.000Z";
const item = (id, title, status = "published") => {
  const config = communicationDefaults();
  config.content.title = title;
  config.schedule.publishAt = status === "published" ? now : null;
  return { id, status, version: 1, config, updatedAt: now, createdAt: now };
};
const fromFixture = "00000000-0000-4000-8000-000000000140";
const fromEditor = "00000000-0000-4000-8000-000000000141";
const stale = "00000000-0000-4000-8000-000000000142";
const presetId = "00000000-0000-4000-8000-000000000143";
const stats = { impressions: 4, identifiedReach: 2, guestImpressions: 1, dismissals: 2, acknowledgments: 1, clicks: 1, clickThroughRate: 25 };
const summary = ({ config, ...details }) => ({ ...details, title: config.content.title, type: config.type, priority: config.priority,
  publishAt: config.schedule.publishAt, expiresAt: config.schedule.expiresAt, timeZone: config.schedule.timeZone });

async function installDirectory(page) {
  const existing = item(fromFixture, "Autumn update");
  const records = new Map([[existing.id, existing]]);
  const requests = [];
  let finishSlow;
  const slowFinished = new Promise(resolve => { finishSlow = resolve; });
  let preset = null, settings = defaultCommunicationSettings;
  await page.route(url => url.pathname === "/api/admin/communications", async route => {
    const url = new URL(route.request().url());
    const { searchParams: params } = url;
    if (route.request().method() === "GET") {
      if (params.has("id")) return route.fulfill({ json: { item: records.get(params.get("id")), stats } });
      if (params.has("options")) return route.fulfill({ json: { presets: preset ? [preset] : [], settings } });
      const q = params.get("q")?.toLowerCase() ?? "";
      requests.push(q);
      if (q === "slow") {
        await new Promise(resolve => setTimeout(resolve, 650));
        await route.fulfill({ json: { items: [summary(item(stale, "Stale result"))], nextCursor: null, presets: [], settings } }).catch(() => undefined);
        finishSlow();
        return;
      }
      const items = [...records.values()].filter(record => record.config.content.title.toLowerCase().includes(q)).map(summary);
      return route.fulfill({ json: { items, nextCursor: null, presets: preset ? [preset] : [], settings } });
    }
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.action === "settings") {
      settings = body.settings;
      return route.fulfill({ json: { settings } });
    }
    if (body.action === "save-preset") {
      preset = { id: presetId, name: body.name, config: body.config };
      return route.fulfill({ json: { preset } });
    }
    if (body.action === "publish" && !body.conflictConfirmation) {
      const conflict = { id: existing.id, title: existing.config.content.title, type: "announcement", startsAt: now,
        endsAt: null, priority: "normal", precedence: "existing", targeting: existing.config.targeting };
      return route.fulfill({ status: 409, json: { error: "overlap", conflicts: [conflict], conflictConfirmation: "fixture-reviewed" } });
    }
    if (body.action === "publish" || body.action === "save") {
      const saved = { ...item(fromEditor, body.config.content.title, body.action === "publish" ? "published" : "draft"), config: body.config };
      records.set(saved.id, saved);
      return route.fulfill({ json: { item: saved } });
    }
    throw new Error(`Unexpected owner command: ${body.action}`);
  });
  return { requests, slowFinished };
}

async function verifyCommunications(page, colorScheme, mobile) {
  const { requests, slowFinished } = await installDirectory(page);
  const response = await page.goto(`${origin.origin}/api/fixture/session?page=communications`, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200);
  await page.waitForFunction(theme => document.querySelector('meta[name="color-scheme"]')?.content === theme, colorScheme);
  const search = page.getByRole("searchbox", { name: "Search communications" });
  const row = page.getByRole("button", { name: /^Autumn update/u });
  await row.waitFor();
  const started = page.waitForRequest(request => new URL(request.url()).searchParams.get("q") === "Slow");
  await search.fill("Slow");
  await started;
  const latest = page.waitForResponse(reply => new URL(reply.url()).searchParams.get("q") === "Autumn");
  // Deliver the rapid input burst in one browser task, independent of host scheduling.
  await search.evaluate(input => {
    const update = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const value of ["Aut", "Autu", "Autumn"]) {
      update.call(input, value);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    }
  });
  await latest;
  await slowFinished;
  await row.click();
  await page.getByRole("heading", { name: "Autumn update" }).waitFor();
  await page.getByText("Identified accounts reached", { exact: true }).waitFor();
  assert.ok(!requests.includes("aut") && !requests.includes("autu"), "Typing should coalesce intermediate searches.");
  assert.equal(await page.getByText("Stale result", { exact: true }).count(), 0);
  if (mobile) {
    await page.getByRole("button", { name: "Back to communications" }).click();
    await search.waitFor();
    assert.equal(await search.inputValue(), "Autumn");
  }
  await page.getByRole("button", { name: "Delivery settings" }).click();
  const settings = page.getByRole("dialog", { name: "Delivery settings" });
  await settings.getByRole("switch", { name: "Automatic communications" }).click();
  await settings.getByRole("button", { name: "Save settings" }).click();
  await settings.waitFor({ state: "hidden" });
  assert.equal(requests.find(entry => entry?.action === "settings")?.settings.enabled, false);

  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("heading", { name: "Create communication" }).waitFor();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("Fixture communication");
  await page.locator("[contenteditable=true]").fill("Preview confirmation body");
  const type = page.getByRole("combobox", { name: /^Communication type:/u });
  await type.click();
  await page.getByRole("option", { name: "Meeting", exact: true }).click();
  const replace = page.getByRole("dialog", { name: "Replace current settings?" });
  await replace.getByRole("button", { name: "Keep edits" }).click();
  assert.equal(await title.inputValue(), "Fixture communication");
  assert.match(await type.getAttribute("aria-label"), /Announcement/u);
  await page.getByRole("checkbox", { name: "Include an action button" }).check();
  await page.getByRole("textbox", { name: "Destination link" }).fill("https://example.org/schedule");

  await page.getByRole("button", { name: "Preset options" }).click();
  await page.getByRole("button", { name: "Save as preset", exact: true }).click();
  const preset = page.getByRole("dialog", { name: "Save as preset" });
  await preset.getByRole("textbox", { name: "Preset name" }).fill("Fixture preset");
  await preset.getByRole("button", { name: "Save preset" }).click();
  await preset.waitFor({ state: "hidden" });
  assert.ok(requests.some(entry => entry?.action === "save-preset" && entry.name === "Fixture preset"));

  const beforePreview = requests.length;
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.locator("dialog:modal");
  const mobilePreview = preview.locator("[data-communication-preview-viewport=mobile]");
  await mobilePreview.getByText("Preview confirmation body").waitFor();
  const lightSurface = await mobilePreview.locator("dialog").evaluate(element => getComputedStyle(element).backgroundColor);
  await preview.getByRole("group", { name: "Theme" }).getByText("Dark", { exact: true }).click();
  await preview.getByRole("group", { name: "Viewport" }).getByText("Desktop", { exact: true }).click();
  const desktopPreview = preview.locator("[data-communication-preview-viewport=desktop]");
  await desktopPreview.getByText("Preview confirmation body").waitFor();
  const darkSurface = await desktopPreview.locator("dialog").evaluate(element => getComputedStyle(element).backgroundColor);
  assert.notEqual(lightSurface, darkSurface, "The public dialog should inherit the selected preview theme.");
  assert.equal(await preview.locator('a[href="https://example.org/schedule"]').count(), 0);
  assert.equal(requests.length, beforePreview, "Preview must avoid writes and analytics.");
  await preview.getByRole("button", { name: "Close preview", exact: true }).first().click();
  assert.equal(await title.inputValue(), "Fixture communication");

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const overlap = page.getByRole("dialog", { name: "Overlapping communications" });
  await overlap.getByText("Autumn update", { exact: true }).first().waitFor();
  await overlap.getByRole("button", { name: "Adjust", exact: true }).click();
  assert.equal(await title.inputValue(), "Fixture communication");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await overlap.getByRole("button", { name: "Proceed", exact: true }).click();
  await page.getByRole("heading", { name: "Fixture communication" }).waitFor();
  const writes = requests.filter(entry => entry?.action === "publish");
  assert.equal(writes.length, 3);
  assert.equal(writes[2].conflictConfirmation, "fixture-reviewed");
  assert.ok(writes[0].requestId && writes.every(write => write.requestId === writes[0].requestId));
  assert.equal(writes[2].config.content.body[0].lines[0][0].text, "Preview confirmation body");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  if (mobile) await page.getByRole("button", { name: "Back to communications" }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("heading", { name: "Create communication" }).waitFor();
  await title.fill("Draft example");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.getByRole("heading", { name: "Draft example" }).waitFor();
  assert.ok(requests.some(entry => entry?.action === "save" && entry.config.content.title === "Draft example"));
}

try {
  for (const [label, profile] of [["desktop", { viewport: { width: 1280, height: 800 } }], ["mobile", devices["Pixel 5"]]]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ ...profile, colorScheme, serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        await verifyCommunications(page, colorScheme, label === "mobile");
        console.log(`PASS Communications ${label} ${colorScheme}: automatic search, settings, presets, inert themed previews, draft save, and publication conflict review`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
