/** Browser acceptance for the shared Matches and Builder Markets dialog. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const titles = ["Match result", "Double chance", "Match goals", "Both teams to score", "Team goals"];
const cases = [
  ["match-result", "Home Win"], ["double-chance", "Draw Or Away"], ["total-goals", "Over 1.5"],
  ["both-teams-to-score", "Yes"], ["team-goals", "Over 1.5"],
];
const fixturePicks = ["match-result:home-win", "match-result:draw", "match-result:away-win", "double-chance:home-or-draw",
  "double-chance:away-or-draw", "double-chance:home-or-away", "total-goals:over-1.5", "total-goals:under-2.5",
  "both-teams-to-score:yes", "both-teams-to-score:no", "goal:full-time:totals:home:1.5:binary~over",
  "goal:full-time:totals:away:1.5:binary~under"];
const screens = {
  matches: { path: "/en/matches?when=yesterday&status=finished", filters: "[data-search-filters]" },
  builder: { path: "/en/builder", filters: '[data-criteria-trigger="advanced"]' },
};
const legacyBuilderPath = "/en/builder?markets=team-goals&picks.team-goals=home-under-2.5&auto.team-goals=away";
const trigger = (page) => page.locator("dialog:modal [data-market-trigger]");
const automatic = (category) => category.locator("input[data-market-automatic]");
const choice = (category, label) => category.getByRole("checkbox", {
  name: new RegExp(`${label.replaceAll(".", "\\.")}$`, "u"),
});

async function openFilters(page, screen) {
  await page.locator('dialog[data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: "attached", timeout: 30_000 });
  await page.locator(screens[screen].filters).click();
}

async function openMarkets(page) {
  const button = trigger(page);
  await button.click();
  const dialog = page.locator('dialog[data-slip-criteria-group="markets"]:modal');
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("heading", { name: "Markets", exact: true }).count(), 1);
  return dialog;
}

async function verifyPresentation(dialog, context) {
  const categories = dialog.locator("[data-market-family]");
  assert.deepEqual(await categories.locator("h3").allTextContents(), titles, context);
  assert.equal(await dialog.locator("input[data-market-automatic]").count(), 5, context);
  assert.equal(await dialog.locator('[data-market-family="team-goals"] input[data-market-automatic]').count(), 1, context);
  assert.ok(await categories.evaluateAll(elements => elements.every(element => {
    const heading = element.querySelector("h3");
    const label = heading?.nextElementSibling;
    return label instanceof HTMLLabelElement && label.control instanceof HTMLInputElement
      && label.control.type === "checkbox" && label.textContent.trim() === "Automatic";
  })), `${context} Automatic must be an interactive checkbox directly below the heading`);
  assert.ok(await dialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
  }), `${context} market dialog must fit the viewport`);
}

async function selectManual(dialog, family, label) {
  const category = dialog.locator(`[data-market-family="${family}"]`);
  const enabled = category.locator("h3 input[type=checkbox]");
  if (await enabled.count() && !await enabled.isChecked()) await enabled.click();
  const mode = automatic(category);
  if (!await mode.isChecked()) await mode.click();
  assert.equal(await mode.isChecked(), true, `${family} Automatic can be enabled`);
  const section = family === "team-goals" ? category.getByRole("group", { name: "Home team goals" }) : category;
  const manual = choice(section, label);
  await manual.check();
  assert.equal(await mode.isChecked(), false, `${family} manual choice turns off Automatic`);
  assert.equal(await manual.isChecked(), true, `${family} marks only the requested manual choice`);
  return { manual, mode };
}

async function checkDialog(page, origin, screen, fixture, mode, context) {
  const { path } = screens[screen];
  const url = new URL(fixture && screen === "matches" ? "/en/matches" : path, origin);
  assert.equal((await page.goto(url.href, { waitUntil: "domcontentloaded" }))?.status(), 200, context);
  await page.waitForFunction(theme => document.querySelector('meta[name="color-scheme"]')?.content === theme, mode, { timeout: 30_000 });
  await openFilters(page, screen);
  let dialog = await openMarkets(page);
  await verifyPresentation(dialog, context);

  if (fixture || screen === "builder") {
    const originalUrl = page.url();
    for (const [family, options] of [["match-result", ["Home Win", "Draw", "Away Win"]],
      ["double-chance", ["Home Or Draw", "Draw Or Away", "Home Or Away"]], ["both-teams-to-score", ["Yes", "No"]]]) {
      const category = dialog.locator(`[data-market-family="${family}"]`);
      for (const label of options) await choice(category, label).waitFor();
    }
    const chosen = [];
    for (const [family, label] of cases) chosen.push(await selectManual(dialog, family, label));
    const team = dialog.locator('[data-market-family="team-goals"]');
    const away = choice(team.getByRole("group", { name: "Away team goals" }), "Under 1.5");
    await away.check();
    assert.ok(await chosen.at(-1).manual.isChecked(), `${context} independent team choices`);
    await dialog.getByText("6 outcomes selected", { exact: true }).waitFor();
    for (const { manual, mode } of chosen) {
      assert.equal(await manual.isChecked(), true, `${context} other categories retain their choices`);
      await mode.click();
      assert.equal(await mode.isChecked(), true, `${context} Automatic mode toggled back on`);
      await mode.click();
      assert.equal(await manual.isChecked(), true, `${context} Automatic preserves an inactive choice`);
    }
    assert.equal(await away.isChecked(), true, `${context} both sides survive a shared mode toggle`);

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
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger(page).evaluate(button => document.activeElement === button), true, `${context} Escape restores trigger focus`);
    dialog = await openMarkets(page);
    assert.equal(await away.isChecked(), true, `${context} Escape discards unapplied Reset`);
  }
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
}

async function checkCatalogueFailure(page, origin) {
  assert.equal((await page.goto(new URL("/en/matches", origin).href, { waitUntil: "domcontentloaded" }))?.status(), 200);
  await openFilters(page, "matches");
  const dialog = await openMarkets(page);
  await dialog.getByText("Published outcomes are temporarily unavailable.").waitFor();
  const category = dialog.locator('[data-market-family="match-result"]');
  const enabled = category.locator("h3 input[type=checkbox]");
  if (!await enabled.isChecked()) await enabled.click();
  const mode = automatic(category);
  if (!await mode.isChecked()) await mode.click();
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
  const mode = automatic(team);
  const mixed = () => mode.evaluate(input => input.indeterminate);
  assert.equal(await mixed(), true, "legacy mixed mode is rendered by the single Team goals Automatic control");
  assert.equal(await choice(team.getByRole("group", { name: "Home team goals" }), "Under 2.5").isChecked(), true);
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  dialog = await openMarkets(page);
  assert.equal(await mixed(), true, "opening and applying without edits preserves both old modes");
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
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.setDefaultTimeout(15_000);
        page.setDefaultNavigationTimeout(45_000);
        for (const screen of Object.keys(screens)) await checkDialog(page, origin, screen, values.fixture, mode, `${layout}/${mode}/${screen}`);
        if (values.fixture) {
          await checkLegacyBuilder(page, origin);
          catalogueUnavailable = true;
          await checkCatalogueFailure(page, origin);
        }
        assert.deepEqual(errors, [], `${layout}/${mode} page errors`);
        console.log(`PASS ${layout}/${mode}: Matches and Builder Markets dialog`);
      } finally {
        await context.close();
      }
    }
  }
  if (values.fixture) await checkNativeBuilder(browser, origin);
} finally {
  await browser.close();
}
