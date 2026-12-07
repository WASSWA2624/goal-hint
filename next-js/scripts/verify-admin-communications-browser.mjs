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

const alignmentNames = ["Align left", "Center", "Align right", "Justify"];
const firstParagraph = "First paragraph for alignment.";
const secondParagraph = "Second paragraph with enough words to check that the intended alignment remains visible in the preview.";
const presetName = "Fixture preset with a long descriptive label for editor sizing";

async function checkMenuFits(page, trigger) {
  await trigger.click();
  const popup = page.getByRole("listbox").filter({ visible: true }).last();
  await popup.waitFor();
  const bounds = await popup.boundingBox();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  assert.ok(bounds && bounds.x >= -1 && bounds.x + bounds.width <= width + 1, "The options should fit within the viewport.");
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
}

async function selectBody(editor, from, to = null) {
  await editor.evaluate((element, { from, to }) => {
    element.focus();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const start = nodes.find(node => node.data.includes(from));
    const end = to && nodes.find(node => node.data.includes(to));
    if (!start || (to && !end)) throw new Error("Missing editor selection text.");
    const range = document.createRange();
    range.setStart(start, start.data.indexOf(from));
    if (end) range.setEnd(end, end.data.indexOf(to) + to.length);
    else range.collapse(true);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, { from, to });
}

async function activeAlignment(page, name) {
  const group = page.getByRole("group", { name: "Alignment", exact: true });
  await group.evaluate((element, expected) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 2000;
    const check = () => {
      const current = [...element.querySelectorAll('button[aria-pressed="true"]')].map(button => button.getAttribute("aria-label"));
      if (current.length === (expected ? 1 : 0) && (!expected || current[0] === expected)) resolve(undefined);
      else if (performance.now() > deadline) reject(new Error("Unexpected active alignment: " + current.join(", ")));
      else requestAnimationFrame(check);
    };
    check();
  }), name);
}

async function verifyAlignment(page, requests, mobile) {
  const editor = page.getByRole("textbox", { name: "Body", exact: true });
  const toolbar = page.getByRole("group", { name: "Body formatting" });
  const style = toolbar.getByRole("combobox", { name: /Body block style/i });
  const group = toolbar.getByRole("group", { name: "Alignment", exact: true });
  assert.deepEqual(await group.getByRole("button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label"))), alignmentNames);
  const bounds = await toolbar.boundingBox(), styleBounds = await style.boundingBox(), alignBounds = await group.boundingBox();
  if (mobile) {
    assert.ok(styleBounds.width >= bounds.width - 3 && styleBounds.y < alignBounds.y, "Block Style needs its own full row on mobile.");
  }
  await style.click();
  await page.getByRole("option", { name: "Subheading", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await editor.fill(firstParagraph);
  await editor.press("End");
  await editor.press("Enter");
  await page.keyboard.insertText(secondParagraph);
  const calls = requests.length;
  const editorElement = await editor.elementHandle();
  await selectBody(editor, firstParagraph);
  await activeAlignment(page, "Align left");
  await group.getByRole("button", { name: "Align right", exact: true }).click();
  await activeAlignment(page, "Align right");
  await selectBody(editor, secondParagraph);
  await activeAlignment(page, "Align left");
  await group.getByRole("button", { name: "Center", exact: true }).focus();
  await page.keyboard.press("Enter");
  await activeAlignment(page, "Center");
  await selectBody(editor, firstParagraph, secondParagraph);
  await activeAlignment(page, null);
  await group.getByRole("button", { name: "Justify", exact: true }).click();
  await activeAlignment(page, "Justify");
  await page.keyboard.press("Control+z");
  await selectBody(editor, firstParagraph);
  await activeAlignment(page, "Align right");
  await page.keyboard.press("Control+y");
  await selectBody(editor, firstParagraph, secondParagraph);
  await activeAlignment(page, "Justify");
  assert.equal(await editorElement.evaluate(element => element.isConnected), true, "Formatting must keep the original editor mounted.");
  assert.equal(requests.length, calls, "Formatting must stay local until save.");
}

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

async function checkDialogHeading(dialog) {
  const heading = dialog.getByRole("heading", { level: 2 }).first();
  const icon = heading.locator("svg");
  await icon.waitFor();
  assert.equal(await icon.getAttribute("aria-hidden"), "true");
  const [iconBounds, headingBounds, closeBounds] = await Promise.all([
    icon.boundingBox(), heading.boundingBox(), dialog.getByRole("button", { name: /^Close/u }).first().boundingBox(),
  ]);
  assert.ok(iconBounds && headingBounds && closeBounds);
  assert.ok(iconBounds.x + iconBounds.width < headingBounds.x + headingBounds.width);
  assert.ok(headingBounds.x + headingBounds.width <= closeBounds.x);
  assert.ok(Math.abs(iconBounds.y + iconBounds.height / 2 - closeBounds.y - closeBounds.height / 2) <= 4,
    "Title icon and Close must occupy the same centered header row: " + JSON.stringify({ iconBounds, headingBounds, closeBounds }));
}

async function checkToolbarAndFilters(page) {
  const search = page.getByRole("searchbox", { name: "Search communications" });
  const toolbar = page.locator("[data-admin-toolbar]");
  assert.equal(await toolbar.locator("[data-feed-search] > label").textContent(), "Search");
  const [label, input, submit, filter, create, settings] = await Promise.all([
    toolbar.locator("[data-feed-search] > label").boundingBox(), search.boundingBox(),
    toolbar.getByRole("button", { name: "Search", exact: true }).boundingBox(),
    toolbar.getByRole("button", { name: "Filters", exact: true }).boundingBox(),
    toolbar.getByRole("button", { name: "Create", exact: true }).boundingBox(),
    toolbar.getByRole("button", { name: "Delivery settings", exact: true }).boundingBox(),
  ]);
  assert.ok(label && input && submit && filter && create && settings);
  assert.ok(label.x + label.width <= submit.x && input.x + input.width <= submit.x, "Search text must remain clear of the submit icon.");
  assert.ok(submit.x + submit.width < filter.x && filter.x + filter.width < create.x && create.x + create.width < settings.x);
  assert.ok(settings.x + settings.width <= await page.evaluate(() => document.documentElement.clientWidth), "Toolbar must fit the viewport.");

  const filterTrigger = toolbar.getByRole("button", { name: "Filters", exact: true });
  await filterTrigger.click();
  const dialog = page.getByRole("dialog", { name: "Communications filters" });
  await checkDialogHeading(dialog);
  const status = dialog.getByRole("combobox", { name: /^Status:/u });
  await status.click();
  await dialog.getByRole("option", { name: "Draft", exact: true }).click();
  await dialog.getByRole("button", { name: "Reset", exact: true }).click();
  assert.match(await status.getAttribute("aria-label"), /All statuses/u);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await filterTrigger.click();
  const filtered = page.waitForRequest(request => new URL(request.url()).pathname === "/api/admin/communications" && request.method() === "GET");
  await dialog.getByRole("button", { name: "Apply filters", exact: true }).click();
  await filtered;
  await dialog.waitFor({ state: "hidden" });
  await filterTrigger.click();
  await dialog.getByRole("button", { name: "Close filters", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
}

async function verifyCommunications(page, colorScheme, mobile) {
  const { requests, slowFinished } = await installDirectory(page);
  const response = await page.goto(`${origin.origin}/api/fixture/session?page=communications`, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200);
  await page.waitForFunction(theme => document.querySelector('meta[name="color-scheme"]')?.content === theme, colorScheme);
  const search = page.getByRole("searchbox", { name: "Search communications" });
  const row = page.getByRole("button", { name: /^Autumn update/u });
  await row.waitFor();
  await checkToolbarAndFilters(page);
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
  const settingsTrigger = page.getByRole("button", { name: "Delivery settings", exact: true });
  const gearPath = await settingsTrigger.locator("svg path").getAttribute("d");
  await settingsTrigger.click();
  const settings = page.getByRole("dialog", { name: "Delivery settings" });
  await checkDialogHeading(settings);
  assert.equal(await settings.getByRole("heading").locator("svg path").getAttribute("d"), gearPath);
  await settings.getByRole("button", { name: "Close delivery settings", exact: true }).click();
  await settings.waitFor({ state: "hidden" });
  await settingsTrigger.click();
  await settings.getByRole("switch", { name: "Automatic communications" }).click();
  await settings.getByRole("button", { name: "Save settings" }).click();
  await settings.waitFor({ state: "hidden" });
  assert.equal(requests.find(entry => entry?.action === "settings")?.settings.enabled, false);

  await page.getByRole("button", { name: "Create", exact: true }).click();
  const createHeading = page.getByRole("heading", { name: "Create communication" });
  await createHeading.waitFor();
  assert.equal(await page.locator("[data-communication-editor] header").getByRole("link", { name: "Communications", exact: true }).count(), 0);
  const typesHeading = page.getByRole("heading", { name: "Type and preset", exact: true });
  assert.ok(Math.abs((await createHeading.boundingBox()).x - (await typesHeading.boundingBox()).x) < 24,
    "The page and section headings should follow the same left edge.");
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
  await preset.getByRole("textbox", { name: "Preset name" }).fill(presetName);
  await preset.getByRole("button", { name: "Save preset" }).click();
  await preset.waitFor({ state: "hidden" });
  assert.ok(requests.some(entry => entry?.action === "save-preset" && entry.name === presetName));
  const presetTrigger = page.getByRole("combobox", { name: /^Preset:/u });
  const [presetBox, presetMenuBox] = await Promise.all([presetTrigger.boundingBox(), page.getByRole("button", { name: "Preset options" }).boundingBox()]);
  assert.ok(presetBox && presetMenuBox && presetBox.x + presetBox.width <= presetMenuBox.x + 1);
  for (const trigger of [presetTrigger, page.getByRole("combobox", { name: /^Country targeting:/u }),
    page.getByRole("combobox", { name: /^Time zone:/u })]) await checkMenuFits(page, trigger);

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
  await verifyAlignment(page, requests, mobile);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const alignedPreview = page.locator("dialog:modal");
  const justified = alignedPreview.locator('[data-align="justify"]').filter({ hasText: secondParagraph }).first();
  await justified.waitFor();
  assert.equal(await justified.evaluate(element => getComputedStyle(element).textAlign), "justify");
  await alignedPreview.getByRole("button", { name: "Close preview", exact: true }).first().click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.getByRole("heading", { name: "Draft example" }).waitFor();
  const draft = requests.find(entry => entry?.action === "save" && entry.config.content.title === "Draft example");
  assert.deepEqual(draft.config.content.body.map(block => block.align), ["justify", "justify"]);
  await page.goto(`${origin.origin}/admin/communications/edit?id=${fromEditor}`);
  const reopened = page.getByRole("textbox", { name: "Body", exact: true });
  await reopened.locator("p").filter({ hasText: secondParagraph }).waitFor();
  await selectBody(reopened, secondParagraph);
  await activeAlignment(page, "Justify");

  const adminSections = mobile ? page.locator("[data-admin-section-menu]") : page.locator("[data-admin-sidebar]");
  if (mobile) await adminSections.locator("summary").click();
  await adminSections.getByRole("link", { name: "Communications", exact: true }).click();
  await page.waitForURL(/\/admin\/communications$/u);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("heading", { name: "Create communication" }).waitFor();
  const accountMenu = page.locator("[data-account-menu]:visible").first();
  await accountMenu.locator("summary").click();
  await accountMenu.getByRole("link", { name: "Communications", exact: true }).click();
  await page.waitForURL(/\/admin\/communications$/u);
}

try {
  const phone = devices["Pixel 5"];
  for (const [label, profile] of [["desktop", { viewport: { width: 1280, height: 800 } }],
    ["mobile", { ...phone, viewport: { ...phone.viewport, width: 320 } }]]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ ...profile, colorScheme, serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        await verifyCommunications(page, colorScheme, label === "mobile");
        console.log(`PASS Communications ${label} ${colorScheme}: toolbar and dialogs, presets, selection and undo, justified preview, draft reload, and publication conflict review`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
