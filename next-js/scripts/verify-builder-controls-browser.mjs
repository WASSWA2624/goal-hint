/** Exercise real Builder controls against the isolated slips fixture. No account writes. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { canonicalAvailabilityKey } from "../src/domain/bookmaker-availability.ts";

const [origin, modulePath] = process.argv.slice(2);
assert.equal(new URL(origin).hostname, "127.0.0.1");
const { chromium } = await import(pathToFileURL(modulePath).href);
const browser = await chromium.launch({ channel: "chrome" });
const output = "output/playwright";
await mkdir(output, { recursive: true });
const button = (root, name) => root.getByRole("button", { name, exact: typeof name === "string" });
const configuration = { id: "00000000-0000-4000-8000-000000000014", revision: 1, name: "Overnight", isDefault: false,
  parameters: new URLSearchParams({ slips: "4", start: "2026-10-13T22:30", end: "2026-10-14T03:45",
    tz: "Africa/Kampala", oddsMin: "1.25", reuse: "1", availability: "unsupported" }).toString(),
  createdAt: "2026-10-13T12:00:00.000Z", updatedAt: "2026-10-13T12:00:00.000Z" };

async function auto(page, shot) {
  await page.route("**/api/account/slip-configurations", route => route.fulfill({ json: { configurations: [configuration] } }));
  await page.goto(origin + "/member");
  const card = field => page.locator('[data-settings-field="' + field + '"]');
  const modal = page.locator('dialog[data-slip-criteria-group="advanced"]:modal');
  const open = async field => {
    await card(field).getByRole("button").click();
    await modal.waitFor();
  };
  const apply = () => button(modal, "Apply Filters").click();
  const cancel = () => page.keyboard.press("Escape");
  await page.locator('[data-settings-field="individual-odds"] button:enabled').waitFor();
  await shot("settings");
  for (const [field, selector] of Object.entries({ slips: "[name=slips]", "total-odds": "[name=totalMin]", matches: "[name=teamsMin]",
    probability: "[name=probMin]", reuse: "[name=reuse]", kickoff: "[data-date-part]", markets: "[data-market-trigger]" })) {
    await open(field);
    await page.waitForFunction(css => document.activeElement.matches(css), selector);
    await cancel();
    await modal.waitFor({ state: "hidden" });
  }
  await open("individual-odds");
  const min = modal.locator("[name=oddsMin]");
  assert.ok(await min.evaluate(e => e === document.activeElement));
  const previous = await min.inputValue();
  const tops = await modal.locator("input:is([name=slips],[name=oddsMin],[name=oddsMax])").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
  assert.equal(new Set(tops).size, 1, "three inputs stay aligned");
  await shot("filters");
  await min.fill("1.23");
  await cancel();
  await open("individual-odds");
  assert.equal(await min.inputValue(), previous);
  await min.fill("1.23");
  await apply();
  assert.match(await card("individual-odds").innerText(), /1\.23/u);
  await open("reuse");
  const trigger = modal.locator("[data-availability] [data-select-trigger]");
  const popup = modal.locator("[data-select-popup]");
  const option = state => popup.locator('[data-select-option="' + state + '"]');
  await trigger.click();
  await popup.getByRole("combobox").fill("unsupported");
  await option("unsupported").click();
  await button(popup, "Cancel").click();
  assert.match(await trigger.innerText(), /All/u);
  await trigger.click();
  await option("supported").click();
  await button(popup, "Reset").click();
  assert.equal(await option("all").getAttribute("aria-selected"), "true");
  await option("supported").click();
  await shot("bookmaker");
  const viewport = page.viewportSize();
  if (viewport.width <= 400) {
    await page.setViewportSize({ ...viewport, height: 360 });
    await page.waitForFunction(() => [...document.querySelectorAll("[data-select-popup] button")].every(button =>
      button.getBoundingClientRect().top >= 0 && button.getBoundingClientRect().bottom <= innerHeight));
    await shot("keyboard");
    await page.setViewportSize(viewport);
  }
  await button(popup, "Apply").click();
  assert.match(await trigger.innerText(), /Supported/u);
  await cancel();
  await open("markets");
  assert.match(await trigger.innerText(), /All/u);
  await modal.locator("[data-market-trigger]").click();
  const markets = page.locator('dialog[data-slip-criteria-group="markets"]:modal');
  const heading = markets.getByRole("heading", { name: "More markets", exact: true });
  await heading.scrollIntoViewIfNeeded();
  assert.equal(await markets.locator("summary").count(), 0);
  const blocked = markets.locator("[data-unpriced-pick] input");
  assert.ok(await blocked.count() > 0);
  assert.ok(await blocked.first().isDisabled());
  await shot("markets");
  const search = markets.getByRole("searchbox");
  await search.fill("2.5");
  await heading.waitFor();
  await search.fill("");
  assert.ok(await blocked.first().isDisabled());
  await button(markets, "Cancel").click();
  await button(modal, "Reset Filters").click();
  await apply();
  assert.doesNotMatch(await card("individual-odds").innerText(), /1\.23/u);
  await open("slips");
  await modal.locator("[data-saved-filters-row] [data-select-trigger]").click();
  await modal.getByRole("option", { name: "Overnight" }).click();
  assert.equal(await min.inputValue(), "1.25");
  assert.ok(await modal.locator('input[type="checkbox"][name=reuse]').isChecked());
  await apply();
  await open("availability");
  await page.waitForFunction(() => document.activeElement.closest("[data-availability]"));
  await cancel();
  await button(page, /Build slips/iu).click();
  await page.waitForURL(url => url.searchParams.get("build") === "1");
  const params = new URL(page.url()).searchParams;
  for (const [key, value] of new URLSearchParams(configuration.parameters)) assert.equal(params.get(key), value, key);
  assert.equal(params.get("configuration"), configuration.id);
}

async function manual(page, shot) {
  const book = { key: "betpawa", countries: ["UG"], name: "BetPawa", id: configuration.id, global: false, logoUrl: null };
  const saved = [];
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async text => { window.copied = text; } } }));
  await page.route("**/api/account/session", route => route.fulfill({ json: { phone: "+256700000123", administrator: true, subscription: null } }));
  await page.route("**/api/account/tipster?scope=builder*", route => route.fulfill({ json: { role: "private", profile: null } }));
  await page.route("**/api/account/private-slips", route => {
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: configuration.id, updatedAt: new Date().toISOString() } });
  });
  await page.route("**/api/bookmakers/options?purpose=slip-copy*", route => route.fulfill({ json: { items: [book] } }));
  await page.route("**/bookmaker-logos/betpawa.png", route => route.fulfill({ path: "public/bookmaker-logos/betpawa.png" }));
  await page.route("**/bookmaker-logos/betway.png", route => route.fulfill({ path: "public/bookmaker-logos/betway.png" }));
  await page.route("**/api/bookmakers/availability?*", route => {
    const params = new URL(route.request().url()).searchParams;
    const switched = params.get("bookmakers") === book.id && params.get("bookmakerCountry") === "UG";
    const prices = Object.fromEntries(["home-win", "draw", "away-win"].map((pick, index) => [
      canonicalAvailabilityKey("match-result", pick), { status: ["supported", "unverified", "unsupported"][index], price: "3.99",
        bookmaker: switched ? "Betway" : book.name,
        logoUrl: switched ? "/bookmaker-logos/betway.png" : "/bookmaker-logos/betpawa.png", checkedAt: Date.now() },
    ]));
    return route.fulfill({ json: Object.fromEntries(params.getAll("id").map(id => [id, {
      kickoffAt: Date.parse("2026-10-13T08:00:00Z") + Number(id.slice(-4)) * 3600000, prices,
    }])) });
  });
  await page.goto(origin + "/manual-builder");
  const fixture = page.locator("[data-manual-builder-card]").first(), draft = page.locator("[data-manual-current-slip]");
  const modal = page.locator('dialog[data-slip-criteria-group="markets"]:modal');
  const rows = modal.locator("[data-market-outcome]");
  const picks = modal.getByRole("radio");
  const apply = () => button(modal, "Apply").click();
  const add = fixture.locator("[data-manual-add]");
  await add.waitFor();
  await shot("fixtures");
  await fixture.locator("[data-team-copy]").first().click();
  await page.waitForFunction(() => window.copied?.includes("Synthetic Home"));
  assert.equal(await modal.count(), 0);
  await page.evaluate(() => { window.copied = null; });
  await add.click();
  await rows.first().getByRole("img", { name: book.name }).waitFor();
  assert.equal(await rows.locator("img").count(), 1);
  assert.equal(await rows.first().locator("strong").innerText(), "1.7001");
  assert.doesNotMatch(await rows.first().innerText(), /Supported|3.99|BetPawa/u);
  assert.deepEqual(await rows.evaluateAll(labels => labels.filter(l => l.scrollWidth > l.clientWidth + 1).map(l => l.innerText)), []);
  assert.ok(await rows.first().locator("img").evaluate(image => {
    const text = document.createRange();
    text.selectNodeContents(image.parentElement.firstChild);
    const last = [...text.getClientRects()].at(-1), logo = image.getBoundingClientRect();
    return logo.left >= last.right && logo.top < last.bottom && last.top < logo.bottom;
  }), "the verified logo follows the label on the same line");
  await shot("picks");
  await rows.first().locator("img").click();
  await apply();
  const header = draft.locator("[data-slip-summary]");
  const before = await header.innerText();
  await page.evaluate(() => scrollTo(0, 0));
  await shot("draft");
  await button(draft, "Collapse slip").click();
  assert.equal(await header.innerText(), before);
  assert.equal(await draft.locator("[data-slip-content]").isVisible(), false);
  await shot("collapsed");
  await button(draft, "Expand slip").click();
  await button(fixture, /^Change/iu).click();
  await picks.nth(1).check();
  await apply();
  assert.equal(await draft.locator("[data-slip-selection]").count(), 1);
  await button(draft, /^Change/iu).click();
  await picks.first().check();
  await button(modal, "Cancel").click();
  assert.match(await draft.innerText(), /Draw/iu);
  await button(draft, /^Change/iu).click();
  await picks.first().check();
  await apply();
  assert.equal(await header.innerText(), before);
  await button(draft, "Copy Slip").click();
  await button(page.getByRole("dialog", { name: "Copy slip for AI Editor" }), "Copy Slip").click();
  await page.waitForFunction(() => window.copied?.includes("Synthetic Home"));
  await button(draft, "Save privately").click();
  await draft.locator("[data-slip-status]").getByText("Saved", { exact: true }).waitFor();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].selections.length, 1);
  await button(draft, /^Remove/iu).click();
  await add.waitFor();
  assert.equal(await draft.count(), 0);
  // Restore a named bookmaker through the saved feed path and check the ordinary quote again.
  await page.evaluate(id => {
    const saved = history.state.goalHintManualFeed;
    const parameters = new URLSearchParams(saved.parameters);
    parameters.set("availability", "supported");
    parameters.set("bookmakers", id);
    parameters.set("bookmakerCountry", "UG");
    history.replaceState({ ...history.state, goalHintManualFeed: { ...saved, parameters: parameters.toString() } }, "");
  }, book.id);
  await page.reload();
  await add.click();
  await rows.first().getByRole("img", { name: "Betway" }).waitFor();
  assert.equal(await rows.locator("img").count(), 1);
  assert.equal(await rows.first().locator("strong").innerText(), "1.7001");
  await button(modal, "Cancel").click();
}

try {
  for (const width of [390, 320, 1280]) for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, colorScheme, hasTouch: width < 600, serviceWorkers: "block" });
    page.setDefaultTimeout(18000);
    await page.clock.setFixedTime(new Date("2026-10-13T08:00:00Z"));
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const shot = async state => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), state);
      await page.screenshot({ path: output + "/builder-" + state + "-" + width + "-" + colorScheme + ".png", animations: "disabled" });
    };
    try {
      await auto(page, shot);
      console.log("Auto Build", width, colorScheme);
      await manual(page, shot);
      console.log("Manual Build", width, colorScheme);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.log(await page.evaluate(() => [document.activeElement.outerHTML.slice(0, 200), document.body.innerText.slice(0, 700)]));
      await shot("failure");
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
