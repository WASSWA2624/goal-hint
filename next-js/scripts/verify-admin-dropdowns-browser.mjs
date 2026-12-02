/** Verify overflow, scrolling, and keyboard dismissal in native owner filter dialogs. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const screens = [
  { name: "Codes", path: "/admin/codes", field: "Status" },
  { name: "Plans", path: "/admin/plans", field: "Plan status" },
  { name: "Audit", path: "/admin/audit", field: "Event", scroll: true },
];

const combobox = (dialog, label) => dialog.getByRole("combobox", { name: new RegExp(`^${label}:`, "u") });
const options = (page, label) => page.getByRole("listbox", { name: label, exact: true, includeHidden: true });

async function openFilters(page) {
  await page.getByRole("button", { name: "Advanced filters", exact: true }).click();
  const dialog = page.locator("dialog[data-criteria-dialog]:modal");
  await dialog.waitFor();
  return dialog;
}

async function pointOutsideDialogBody(list, selector = '[role="option"][aria-selected="false"]:not([aria-disabled="true"])') {
  return list.evaluate((menu, optionSelector) => {
    const body = document.querySelector("dialog[data-criteria-dialog]:modal > div");
    if (!body) return null;
    const bodyBounds = body.getBoundingClientRect(), menuBounds = menu.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    for (const option of menu.querySelectorAll(optionSelector)) {
      const bounds = option.getBoundingClientRect();
      const left = Math.max(bounds.left, menuBounds.left, 0), right = Math.min(bounds.right, menuBounds.right, clientWidth);
      const top = Math.max(bounds.top, menuBounds.top, 0), bottom = Math.min(bounds.bottom, menuBounds.bottom, clientHeight);
      if (right - left < 4 || top >= bottom) continue;
      const x = (left + right) / 2;
      for (const [start, end] of [[top, Math.min(bottom, bodyBounds.top)], [Math.max(top, bodyBounds.bottom), bottom]]) {
        if (end - start < 4) continue;
        const y = (start + end) / 2;
        if (option.contains(document.elementFromPoint(x, y))) return { x, y };
      }
    }
    return null;
  }, selector);
}

async function activatePoint(page, profile, point) {
  if (profile.mobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

async function dismissMenuAndDialog(page, menu, dialog, description) {
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await dialog.isVisible(), true, `${description} the first Escape must leave the dialog open.`);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

async function checkDialogScroll(dialog, page, profile, description) {
  const period = combobox(dialog, "Date");
  await period.press("End");
  await options(page, "Date").waitFor({ state: "attached" });
  await period.press("Enter");
  const endDate = dialog.locator("#audit-end-date");
  await endDate.waitFor();
  const body = dialog.locator(":scope > div").first();
  const offset = await body.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  assert.ok(offset > 0, `${description} custom date fields should remain reachable in the scrollable dialog body.`);
  const point = await endDate.evaluate(input => {
    const bounds = input.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
    const target = document.elementFromPoint(x, y);
    // The empty date field's floating label covers the day segment and forwards activation.
    return input.contains(target) || target instanceof HTMLLabelElement && target.control === input ? { x, y } : null;
  });
  assert.ok(point, `${description} the dialog could scroll but left the last date field clipped.`);
  await activatePoint(page, profile, point);
  assert.ok(await endDate.evaluate(input => document.activeElement === input), `${description} the last date field did not receive focus.`);
}

async function checkDropdown(page, origin, profile, screen) {
  const description = `${profile.label} ${screen.name}`;
  const response = await page.goto(origin + screen.path, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200, `${description} fixture route must load.`);
  await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, profile.colorScheme);
  const dialog = await openFilters(page);
  const trigger = combobox(dialog, screen.field);
  const list = options(page, screen.field);
  const previous = await trigger.getAttribute("aria-label");
  await trigger.click();
  await list.waitFor({ state: "attached" });
  const point = await pointOutsideDialogBody(list);
  assert.ok(point, `${description} has no clickable option outside the modal scroll body.`);
  await activatePoint(page, profile, point);
  await list.waitFor({ state: "hidden" });
  assert.ok(await trigger.getAttribute("aria-label") !== previous, `${description} outside option did not change the selection.`);

  await trigger.press("ArrowDown");
  await list.waitFor({ state: "visible" });
  if (screen.scroll) {
    await trigger.press("End");
    const scroll = await list.evaluate(element => ({ distance: element.scrollTop, max: element.scrollHeight - element.clientHeight }));
    assert.ok(scroll.max > 0 && scroll.distance > 0, `${description} End should reveal later options in the scrollable menu.`);
  }
  await dismissMenuAndDialog(page, list, dialog, description);

  if (screen.scroll) {
    const reopened = await openFilters(page);
    await checkDialogScroll(reopened, page, profile, description);
    await page.keyboard.press("Escape");
    await reopened.waitFor({ state: "hidden" });
  }
}

async function checkCountryPicker(page, origin, profile) {
  const description = `${profile.label} Codes country picker`;
  await page.goto(`${origin}/admin/codes`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Grant access manually", exact: true }).click();
  const dialog = page.locator("dialog[data-criteria-dialog]:modal");
  const trigger = dialog.locator("[data-phone-country-trigger]");
  const picker = page.locator("[data-phone-country-picker]");
  const rows = picker.locator("[data-phone-country-option]");
  const previous = await trigger.getAttribute("aria-label");
  await trigger.click();
  await picker.waitFor({ state: "attached" });
  const available = await rows.count();
  const point = await pointOutsideDialogBody(picker, '[data-phone-country-option][aria-pressed="false"]:not(:disabled)');
  assert.ok(point, `${description} has no clickable country outside the modal scroll body.`);
  await activatePoint(page, profile, point);
  await picker.waitFor({ state: "hidden" });
  assert.ok(await trigger.getAttribute("aria-label") !== previous, `${description} outside country did not change the selection.`);

  await trigger.click();
  const search = picker.getByRole("searchbox", { name: "Search countries by name or code" });
  await search.fill("Ken");
  await rows.first().waitFor();
  const filtered = await rows.count();
  assert.ok(filtered > 0 && filtered < available, `${description} search must narrow the displayed choices.`);
  await dismissMenuAndDialog(page, picker, dialog, description);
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
  const desktop = { viewport: { width: 1280, height: 320 } };
  const phone = devices["Pixel 5"];
  const mobile = { ...phone, viewport: { width: phone.viewport.width, height: 340 } };
  for (const [deviceLabel, device] of [["Short desktop", desktop], ["Short mobile", mobile]]) {
    for (const colorScheme of ["light", "dark"]) {
      const label = `${deviceLabel} ${colorScheme}`;
      const context = await browser.newContext({ ...device, colorScheme, serviceWorkers: "block" });
      try {
        await context.addCookies([{ name: "goal-hint-member", value: "z".repeat(43), url: fixture.origin }]);
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const profile = { label, colorScheme, mobile: device.isMobile === true };
        for (const screen of screens) await checkDropdown(page, fixture.origin, profile, screen);
        await checkCountryPicker(page, fixture.origin, profile);
        console.log(`PASS ${label}: Codes, Plans, Audit, and country picker hit testing, scrolling, and Escape dismissal`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
