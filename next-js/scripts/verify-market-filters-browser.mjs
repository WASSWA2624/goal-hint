/** Browser acceptance for the shared Matches and Builder Filters and Markets dialogs. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const titles = ["Match result", "Double chance", "Match goals", "Both teams to score", "Team goals"];
const cases = [
  ["match-result", "Home Win"], ["double-chance", "Draw Or Away"], ["total-goals", "Over 1.5"],
  ["both-teams-to-score", "Yes"], ["team-goals", "Over 1.5"],
];
const goalLines = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
const fixturePicks = ["match-result:home-win", "match-result:draw", "match-result:away-win", "double-chance:home-or-draw",
  "double-chance:away-or-draw", "double-chance:home-or-away", "total-goals:over-1.5", "total-goals:under-2.5",
  "both-teams-to-score:yes", "both-teams-to-score:no", "goal:full-time:totals:home:1.5:binary~over",
  "goal:full-time:totals:away:1.5:binary~under", "goal:full-time:totals:total:3.25:asian~over"];
const screens = {
  matches: { path: "/en/matches?when=yesterday&status=finished", filters: "[data-search-filters]" },
  builder: { path: "/en/builder", filters: '[data-criteria-trigger="advanced"]' },
};
const legacyBuilderPath = "/en/builder?markets=team-goals&picks.team-goals=home-under-2.5&auto.team-goals=away";
const trigger = (page) => page.locator("dialog:modal [data-market-trigger]");
const automatic = (category) => category.locator("input[data-market-automatic]");
const all = (category) => category.locator("input[data-market-all]");
const manualChoices = (category) => category.locator('input[type="checkbox"]:not([data-market-all]):not([data-market-automatic])');
const choice = (category, label) => category.getByRole("checkbox", {
  name: new RegExp(`${label.replaceAll(".", "\\.")}$`, "u"),
});

async function openFilters(page, screen) {
  await page.locator('dialog[data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: "attached", timeout: 30_000 });
  await page.locator(screens[screen].filters).click();
  const dialog = page.locator('dialog[data-criteria-dialog]:modal').filter({ has: page.locator("[data-market-trigger]") });
  await dialog.waitFor();
  return dialog;
}

async function openMarkets(page) {
  const button = trigger(page);
  await button.click();
  const dialog = page.locator('dialog[data-slip-criteria-group="markets"]:modal');
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("heading", { name: "Markets", exact: true }).count(), 1);
  return dialog;
}

async function assertDialogSize(dialog, maximized, context) {
  assert.ok(await dialog.evaluate((element, full) => {
    const { top, right, bottom, left } = element.getBoundingClientRect();
    const fits = left >= -1 && top >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
    const fills = Math.abs(left) <= 1 && Math.abs(top) <= 1
      && Math.abs(innerWidth - right) <= 1 && Math.abs(innerHeight - bottom) <= 1;
    return fits && fills === full;
  }, maximized), `${context} ${maximized ? "fills" : "fits inside"} the viewport`);
}

async function checkDialogWindow(dialog, layout, closeLabel, context, checkDraft) {
  const header = dialog.locator(":scope > header");
  const resize = header.locator("[data-dialog-resize]");
  const close = header.getByRole("button", { name: closeLabel, exact: true });
  assert.ok(await close.isVisible(), `${context} Close is visible`);
  await assertDialogSize(dialog, layout === "mobile", context);
  if (layout === "mobile") {
    assert.equal(await resize.isVisible(), false, `${context} hides the desktop resize control`);
    assert.ok(await dialog.evaluate(element => {
      const header = element.querySelector(":scope > header");
      const footer = element.querySelector(":scope > footer");
      const padding = () => [parseFloat(getComputedStyle(header).paddingTop), parseFloat(getComputedStyle(footer).paddingBottom)];
      const [top, bottom] = padding();
      element.style.setProperty("--criteria-dialog-safe-area-top", "11px");
      element.style.setProperty("--criteria-dialog-safe-area-bottom", "13px");
      const [insetTop, insetBottom] = padding();
      element.style.removeProperty("--criteria-dialog-safe-area-top");
      element.style.removeProperty("--criteria-dialog-safe-area-bottom");
      return insetTop - top === 11 && insetBottom - bottom === 13;
    }), `${context} reserves space for the mobile safe areas`);
    return;
  }

  const maximize = header.getByRole("button", { name: "Maximize dialog", exact: true });
  const restore = header.getByRole("button", { name: "Restore dialog", exact: true });
  await maximize.waitFor();
  assert.equal(await restore.isVisible(), false, context);
  const [resizeBox, closeBox, dialogBox] = await Promise.all([resize.boundingBox(), close.boundingBox(), dialog.boundingBox()]);
  assert.ok(resizeBox && closeBox && dialogBox && Math.abs(resizeBox.y - closeBox.y) <= 1
    && resizeBox.x + resizeBox.width <= closeBox.x && dialogBox.x + dialogBox.width - closeBox.x - closeBox.width <= 40,
  `${context} resize control sits beside Close at the top right`);

  await maximize.focus();
  await maximize.press("Enter");
  await restore.waitFor();
  assert.equal(await maximize.isVisible(), false, context);
  assert.ok(await restore.evaluate(button => button === document.activeElement), `${context} maximizing keeps keyboard focus`);
  await assertDialogSize(dialog, true, context);
  await checkDraft();

  await restore.press("Enter");
  await maximize.waitFor();
  assert.ok(await maximize.evaluate(button => button === document.activeElement), `${context} restoring keeps keyboard focus`);
  await assertDialogSize(dialog, false, context);
  await checkDraft();
}

async function checkFilterWindow(dialog, layout, screen, context) {
  if (screen === "matches") {
    const group = dialog.locator("[data-feed-group-by]");
    const selected = () => group.locator("[data-current]").innerText();
    const original = await selected();
    const edited = original === "League" ? "Kickoff" : "League";
    const choose = async value => {
      await group.click();
      await dialog.getByRole("option", { name: value, exact: true }).click();
    };
    await choose(edited);
    await checkDialogWindow(dialog, layout, "Close filters", `${context} Filters`, async () => {
      assert.equal(await selected(), edited, `${context} resizing preserves the Filters draft`);
    });
    await choose(original);
    return;
  }

  const field = dialog.locator('input[data-slip-numeric-field="slips"]');
  const original = await field.inputValue();
  const edited = original === "2" ? "3" : "2";
  await field.fill(edited);
  await checkDialogWindow(dialog, layout, "Close filters", `${context} Filters`, async () => {
    assert.equal(await field.inputValue(), edited, `${context} resizing preserves the Filters draft`);
  });
  await field.fill(original);
}

async function checkMarketWindow(dialog, layout, context) {
  const search = dialog.getByRole("searchbox", { name: "Search markets" });
  const goals = dialog.locator('[data-market-family="total-goals"]');
  const mode = automatic(goals);
  await mode.uncheck();
  await search.fill("Over 1.5");
  await checkDialogWindow(dialog, layout, "Close Markets", `${context} Markets`, async () => {
    assert.equal(await search.inputValue(), "Over 1.5", `${context} resizing preserves market search`);
    assert.equal(await mode.isChecked(), false, `${context} resizing preserves the Markets draft`);
  });
  await search.fill("");
  await mode.check();
}

async function verifyPresentation(dialog, screen, context) {
  const categories = dialog.locator("[data-market-family]");
  assert.deepEqual(await categories.locator("h3").allTextContents(), titles, context);
  assert.equal(await automatic(dialog).count(), 6, context);
  assert.equal(await all(dialog).count(), 6, context);
  assert.equal(await automatic(dialog.locator('[data-market-family="team-goals"]')).count(), 2, context);
  assert.ok(await dialog.locator("[data-market-modes]").evaluateAll(elements => elements.every(element => {
    const labels = [...element.querySelectorAll("label")];
    return labels.map(label => label.textContent.trim()).join(",") === "All,Automatic"
      && labels.every(label => label.control instanceof HTMLInputElement && label.control.type === "checkbox");
  })), `${context} each market has separate All and Automatic checkboxes`);
  assert.ok(await automatic(dialog).evaluateAll((inputs, initial) => inputs.every(input => input.checked === initial && !input.indeterminate),
    screen === "builder"), context);
  assert.ok(await all(dialog).evaluateAll(inputs => inputs.every(input => !input.checked && !input.indeterminate)), context);
  assert.ok(await dialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
  }), `${context} market dialog must fit the viewport`);
}

async function selectManual(dialog, family, label) {
  const category = dialog.locator(`[data-market-family="${family}"]`);
  const section = family === "team-goals" ? category.getByRole("group", { name: "Home team goals" }) : category;
  const mode = automatic(section);
  if (!await mode.isChecked()) await mode.click();
  assert.equal(await mode.isChecked(), true, `${family} Automatic can be enabled`);
  const manual = choice(section, label);
  await manual.check();
  assert.equal(await mode.isChecked(), false, `${family} manual choice turns off Automatic`);
  assert.equal(await manual.isChecked(), true, `${family} marks only the requested manual choice`);
  return { manual, mode };
}

async function checkGoalLines(dialog, screen, context) {
  const match = dialog.locator('[data-market-family="total-goals"]');
  const team = dialog.locator('[data-market-family="team-goals"]');
  const home = team.getByRole("group", { name: "Home team goals" });
  const away = team.getByRole("group", { name: "Away team goals" });
  for (const [label, group] of [["Match", match], ["Home", home], ["Away", away]]) {
    const columns = group.locator("[data-market-goal-direction]");
    assert.deepEqual(await columns.evaluateAll(nodes => nodes.map(node => node.dataset.marketGoalDirection)), ["under", "over"], context);
    for (const direction of ["Under", "Over"]) {
      const column = group.locator(`[data-market-goal-direction="${direction.toLowerCase()}"]`);
      assert.deepEqual(await manualChoices(column).evaluateAll(inputs => inputs.map(input => input.labels[0].textContent.trim())),
        goalLines.map(line => `${direction} ${line}`), `${context} ${label} goals shows ascending ${direction} picks`);
    }
  }

  const search = dialog.getByRole("searchbox", { name: "Search markets" });
  await search.fill("6.5");
  assert.equal(await dialog.locator("[data-market-outcome]").count(), 6, `${context} uses the shared full-time catalogue`);
  assert.equal(await dialog.locator('[data-market-outcome*="half-time"]').count(), 0, context);

  await search.fill("3.25");
  assert.ok(await dialog.getByText("No matching markets", { exact: true }).isVisible(), `${context} Asian goal totals are hidden`);
  await search.fill("2.5");
  const combinations = dialog.locator("[data-market-combination-options]");
  assert.equal(await combinations.count(), 2, context);
  for (const name of ["Double chance and total goals 2.5", "Match result and total goals 2.5"]) {
    const group = dialog.getByRole("group", { name, exact: true });
    const picks = manualChoices(group.locator("[data-market-combination-options]"));
    assert.equal(await picks.count(), 6, context);
    for (const input of await picks.all()) assert.equal(await input.isDisabled(), screen === "builder", context);
    assert.equal(await all(group).isDisabled(), screen === "builder", context);
    assert.equal(await automatic(group).isDisabled(), screen === "builder", context);
  }
  assert.equal(await dialog.getByText("Builder needs verified prices and supported settlement for these combinations.").isVisible(), screen === "builder", context);
  await search.fill("");
  await dialog.locator('[data-market-outcome="goal:full-time:totals:home:6.5:binary~over"]').waitFor();
  const disclosure = dialog.getByText("More markets", { exact: true });
  if (!await combinations.count()) await disclosure.click();
  await combinations.first().waitFor();
  const outcomes = dialog.locator("[data-market-outcome]");
  assert.equal(await outcomes.count(), 62, `${context} exposes the same 62 canonical choices`);
  assert.equal(await outcomes.locator("input:enabled").count(), screen === "builder" ? 50 : 62, context);
  assert.ok(await dialog.evaluate(element => {
    const search = element.querySelector(":scope > [data-market-search-header]");
    const body = element.querySelector(":scope > [data-criteria-dialog-body]");
    if (!search || !body) return false;
    body.scrollTop = 0;
    const before = search.getBoundingClientRect().top;
    body.scrollTop = body.scrollHeight;
    const pinned = body.scrollTop > 0 && Math.abs(search.getBoundingClientRect().top - before) < 1;
    body.scrollTop = 0;
    return pinned;
  }), `${context} keeps search above the scrolling catalogue`);
  await disclosure.click();
}

async function checkBulkSelection(dialog, context) {
  const category = dialog.locator('[data-market-family="total-goals"]');
  const mode = automatic(category), bulk = all(category);
  const manual = manualChoices(category);
  await bulk.check();
  assert.equal(await mode.isChecked(), false, context);
  assert.equal(await manual.count(), 14, context);
  assert.ok(await manual.evaluateAll(inputs => inputs.every(input => input.checked)), context);
  await choice(category, "Under 2.5").uncheck();
  assert.equal(await bulk.evaluate(input => input.indeterminate), true, context);
  const search = dialog.getByRole("searchbox", { name: "Search markets" });
  await search.fill("Over 1.5");
  assert.equal(await choice(category, "Under 2.5").isVisible(), false, context);
  await bulk.check();
  await search.fill("");
  assert.equal(await bulk.isChecked(), true, context);
  assert.ok(await manual.evaluateAll(inputs => inputs.every(input => input.checked)), `${context} All includes choices hidden by search`);
  await mode.check();
  assert.equal(await bulk.isChecked(), false, context);
  assert.ok(await manual.evaluateAll(inputs => inputs.every(input => !input.checked)), context);
  await mode.uncheck();
  assert.equal(await bulk.isChecked(), true, context);
  await bulk.uncheck();
  assert.ok(await manual.evaluateAll(inputs => inputs.every(input => !input.checked)), context);
  await mode.check();

  await dialog.getByRole("button", { name: "Reset", exact: true }).click();
  await search.fill("");
}

async function checkDialog(page, origin, screen, fixture, layout, mode) {
  const context = `${layout}/${mode}/${screen}`;
  const { path } = screens[screen];
  const url = new URL(fixture && screen === "matches" ? "/en/matches" : path, origin);
  assert.equal((await page.goto(url.href, { waitUntil: "domcontentloaded" }))?.status(), 200, context);
  await page.waitForFunction(theme => document.querySelector('meta[name="color-scheme"]')?.content === theme, mode, { timeout: 30_000 });
  const filters = await openFilters(page, screen);
  await checkFilterWindow(filters, layout, screen, context);
  let dialog = await openMarkets(page);
  await verifyPresentation(dialog, screen, context);
  await checkMarketWindow(dialog, layout, context);

  if (fixture || screen === "builder") {
    const originalUrl = page.url();
    for (const [family, options] of [["match-result", ["Home Win", "Draw", "Away Win"]],
      ["double-chance", ["Home Or Draw", "Draw Or Away", "Home Or Away"]], ["both-teams-to-score", ["Yes", "No"]]]) {
      const category = dialog.locator(`[data-market-family="${family}"]`);
      for (const label of options) await choice(category, label).waitFor();
    }
    await checkGoalLines(dialog, screen, context);
    await checkBulkSelection(dialog, context);
    const chosen = [];
    for (const [family, label] of cases) chosen.push(await selectManual(dialog, family, label));
    const team = dialog.locator('[data-market-family="team-goals"]');
    const awayGroup = team.getByRole("group", { name: "Away team goals" });
    const away = choice(awayGroup, "Under 1.5");
    await away.check();
    assert.ok(await chosen.at(-1).manual.isChecked(), `${context} independent team choices`);
    await dialog.getByText("6 outcomes selected", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Show selected", exact: true }).click();
    assert.equal(await dialog.locator("[data-market-outcome]").count(), 6, `${context} Show selected is shared`);
    await dialog.getByRole("button", { name: "Show all", exact: true }).click();
    for (const { manual, mode } of chosen) {
      assert.equal(await manual.isChecked(), true, `${context} other categories retain their choices`);
      await mode.click();
      assert.equal(await mode.isChecked(), true, `${context} Automatic mode toggled back on`);
      await mode.click();
      assert.equal(await manual.isChecked(), true, `${context} Automatic preserves an inactive choice`);
    }
    assert.equal(await away.isChecked(), true, `${context} changing Home preserves Away mode`);
    assert.equal(await automatic(awayGroup).isChecked(), false, context);

    const search = dialog.getByRole("searchbox", { name: "Search markets" });
    await search.fill("Over 1.5");
    assert.equal(await chosen[0].manual.isVisible(), false, `${context} search hides unrelated picks`);
    await search.fill("");
    assert.equal(await chosen[0].manual.isChecked(), true, `${context} clearing search preserves selections`);
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(page.url(), originalUrl, `${context} child Apply stages changes without navigating`);

    dialog = await openMarkets(page);
    assert.equal(await away.isChecked(), true, `${context} reopening preserves the parent draft`);
    await dialog.getByRole("button", { name: "Reset", exact: true }).click();
    assert.equal(await away.isChecked(), false, `${context} Reset updates only the open draft`);
    assert.equal(await automatic(awayGroup).isChecked(), screen === "builder", context);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger(page).evaluate(button => document.activeElement === button), true, `${context} Escape restores trigger focus`);
    dialog = await openMarkets(page);
    assert.equal(await away.isChecked(), true, `${context} Escape discards unapplied Reset`);
  }
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await assertDialogSize(filters, layout === "mobile", `${context} Filters after Markets closes`);
}

async function checkCatalogueFailure(page, origin) {
  assert.equal((await page.goto(new URL("/en/matches", origin).href, { waitUntil: "domcontentloaded" }))?.status(), 200);
  await openFilters(page, "matches");
  const dialog = await openMarkets(page);
  await dialog.getByText("Published outcomes are temporarily unavailable.").waitFor();
  const category = dialog.locator('[data-market-family="match-result"]');
  assert.ok(await all(category).isDisabled());
  const mode = automatic(category);
  assert.equal(await mode.isChecked(), false);
  await mode.check();
  assert.equal(await mode.isChecked(), true);
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await trigger(page).isVisible(), true, "a catalogue failure leaves automatic categories usable in the outer draft");
}

async function checkLegacyBuilder(page, origin) {
  const url = new URL(legacyBuilderPath, origin);
  assert.equal((await page.goto(url.href, { waitUntil: "domcontentloaded" }))?.status(), 200);
  await openFilters(page, "builder");
  let dialog = await openMarkets(page);
  const team = dialog.locator('[data-market-family="team-goals"]');
  const home = team.getByRole("group", { name: "Home team goals" });
  const away = team.getByRole("group", { name: "Away team goals" });
  assert.equal(await automatic(home).isChecked(), false);
  assert.equal(await automatic(away).isChecked(), true, "legacy mixed mode renders an independent Automatic side");
  assert.equal(await choice(home, "Under 2.5").isChecked(), true);
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  dialog = await openMarkets(page);
  assert.equal(await automatic(home).isChecked(), false);
  assert.equal(await automatic(away).isChecked(), true, "opening and applying without edits preserves both old modes");
}

async function checkNativeBuilder(browser, origin) {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    assert.equal((await page.goto(new URL(legacyBuilderPath, origin).href))?.status(), 200);
    const team = page.locator('[data-market-family="team-goals"]');
    assert.equal(await team.locator('input[name="markets"][value="team-goals"]').isChecked(), true);
    assert.equal(await team.locator('input[name="picks.team-goals"][value="home-under-2.5"]').isChecked(), true);
    assert.equal(await team.locator('input[name="auto.team-goals"]').getAttribute("value"), "away");
    assert.equal(await automatic(team).count(), 0, "native GET keeps existing successful input names");
    const invalid = new URL(legacyBuilderPath, origin);
    invalid.searchParams.set("picks.team-goals", "unsupported");
    assert.equal((await page.goto(invalid.href))?.status(), 200);
    assert.ok(await team.locator('input[name="markets"][value="team-goals"]').evaluate(input =>
      !input.disabled && input.form?.method === "get" && input.closest("dialog").dataset.enhanced === "false"),
    "a server-rendered market error retains the native GET field");
  } finally {
    await context.close();
  }
}

const { values } = parseArgs({ options: {
  origin: { type: "string" }, "playwright-module": { type: "string" }, fixture: { type: "boolean" },
} });
assert.ok(values.origin && values["playwright-module"], "Provide --origin and --playwright-module.");
const origin = new URL(values.origin);
const local = origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
assert.ok(values.fixture ? local : local || ["https://test.goalhint.com", "https://goalhint.com"].includes(origin.origin),
  "Use a loopback fixture or the approved Goal Hint hosts.");
const { chromium, devices } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [layout, device] of [["desktop", { viewport: { width: 1366, height: 768 } }],
    ["mobile", { ...devices["Pixel 5"], viewport: { width: 360, height: 680 } }]]) {
    for (const mode of ["light", "dark"]) {
      const context = await browser.newContext({ ...device, colorScheme: mode, serviceWorkers: "block" });
      try {
        await context.addInitScript(theme => localStorage.setItem("goal-hint-theme", theme), mode);
        let catalogueUnavailable = false;
        if (values.fixture) await context.route(url => url.origin === origin.origin && url.pathname === "/api/matches/markets",
          route => route.fulfill(catalogueUnavailable ? { status: 503 } : { json: { marketPicks: fixturePicks } }));
        const page = await context.newPage();
        await page.addLocatorHandler(page.locator("dialog[data-community-invitation][open]"), async dialog => {
          await dialog.getByRole("button", { name: "Close", exact: true }).click({ timeout: 5000 });
        }, { times: 1 });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.setDefaultTimeout(15_000);
        page.setDefaultNavigationTimeout(45_000);
        for (const screen of Object.keys(screens)) await checkDialog(page, origin, screen, values.fixture, layout, mode);
        if (values.fixture) {
          await checkLegacyBuilder(page, origin);
          catalogueUnavailable = true;
          await checkCatalogueFailure(page, origin);
        }
        assert.deepEqual(errors, [], `${layout}/${mode} page errors`);
        console.log(`PASS ${layout}/${mode}: Matches and Builder Filters and Markets dialogs`);
      } finally {
        await context.close();
      }
    }
  }
  if (values.fixture) await checkNativeBuilder(browser, origin);
} finally {
  await browser.close();
}
