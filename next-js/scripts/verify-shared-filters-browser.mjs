import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Supply the isolated Manual Builder fixture and Playwright module.");
assert.equal(new URL(values.origin).protocol, "http:");
const { chromium } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });

const leagues = [
  { id: "synthetic-league", name: "Synthetic League", country: "Synthetic Country", logoUrl: null, fixtures: 6 },
  { id: "second-league", name: "Second Division", country: "Other Country", logoUrl: null, fixtures: 1 },
];
const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
const openFilters = async page => {
  await button(page, /^(Advanced )?Filters\b/iu).first().click();
  const dialog = page.getByRole("dialog").first();
  await dialog.waitFor();
  return dialog;
};

async function checkLocations(page, route) {
  const tipster = route === "/tipster-feed";
  if (tipster) {
    const card = page.locator("[data-slip-list]");
    await card.getByText("2.8903", { exact: true }).first().waitFor();
    await card.locator("[data-slip-card-actions] button[aria-expanded]").first().click();
    await card.locator("[data-slip-selection]").nth(1).waitFor();
    assert.equal(await card.getByText("1.7001", { exact: true }).count(), 2);
  }
  if (route === "/manual-builder") await page.locator("[data-manual-builder-card]").first().waitFor();
  const dialog = await openFilters(page);
  if (tipster) await dialog.getByText("Match and bookmaker information").click();
  const controls = dialog.locator("[data-location-fields]");
  const popup = controls.locator("[data-select-popup]");
  async function choose(field, term) {
    await button(controls, field).click();
    await popup.getByRole("combobox").fill(term);
    await popup.getByRole("option", { name: new RegExp(term, "iu") }).click();
    if (tipster) await page.keyboard.press("Escape");
    else await button(popup, /^Apply/iu).click();
    await popup.waitFor({ state: "hidden" });
  }
  await choose(/^Leagues:/u, "Second Division");
  await choose(/^Countries:/u, "Synthetic Country");
  await button(controls, "Leagues: All leagues").click();
  const options = await popup.getByRole("option").allInnerTexts();
  assert.ok(options.some(text => text.includes("Synthetic League")), route + " compatible league");
  assert.ok(!options.some(text => text.includes("Second Division")), route + " incompatible league");
  await page.keyboard.press("Escape");
  if (tipster) {
    await dialog.getByLabel("Minimum combined odds").fill("2.3456");
    const response = page.waitForRequest(request => request.url().includes("/api/tipster-slips?"));
    await button(dialog, "Apply Filters").click();
    const query = new URL((await response).url()).searchParams;
    assert.deepEqual(JSON.parse(query.get("filters")), { countries: ["Synthetic Country"], oddsMin: 2.3456 });
  } else await button(dialog, "Apply Filters").click();
  await dialog.waitFor({ state: "hidden" });
}

async function checkMarkets(page, route) {
  if (route === "/manual-builder") await button(page, /Add Synthetic Home 1 versus/u).first().click();
  else await (await openFilters(page)).locator("[data-market-trigger]").click();
  const dialog = page.locator('dialog[data-slip-criteria-group="markets"]:modal');
  const search = dialog.getByRole("searchbox", { name: "Search markets" });
  await search.fill("1.5");
  const matches = dialog.locator("[data-market-outcome]:visible");
  await matches.first().waitFor();
  assert.ok((await matches.count()) < 62);
  await search.fill("");
  if (route === "/manual-builder") {
    assert.equal(await matches.count(), 62);
    await matches.first().getByText("1.7001").waitFor();
    await matches.first().getByRole("radio").check();
    await button(dialog, "Apply").click();
    await button(page, /Add Synthetic Home 2 versus/u).first().click();
    await matches.first().getByText("1.7001").waitFor();
    await matches.first().getByRole("radio").check();
    await button(dialog, "Apply").click();
    const slip = page.locator("[data-manual-current-slip]");
    await slip.getByText("2.8903", { exact: true }).first().waitFor();
    await slip.getByText(/Total odds 2\.8903/u).first().waitFor({ state: "attached" });
  } else await button(dialog, /Cancel/u).click();
}

try {
  for (const [colorScheme, width] of [["light", 1280], ["dark", 360]]) {
    for (const route of ["/manual-builder", "/en/matches", "/tipster-feed", "/best-slips/browse", "/en/builder"]) {
      const page = await browser.newPage({ colorScheme, viewport: { width, height: 890 } });
      page.setDefaultTimeout(25000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const slip = { code: "TS0001", tipsterNickname: "Creator", tipsterCode: "AA0001", priceUgx: 0, locked: false,
        publishedAt: "2026-10-13T08:30:00Z", joinedAt: "2026-10-12T08:00:00Z", selectionCount: 2, totalOdds: 2.8903, status: "pending",
        averageProbability: 0.7, performance: { published: 1, won: 0, settledCount: 0, winRate: null, rating: null } };
      await page.route("**/api/tipster-slips/TS0001", request => request.fulfill({ json: { ...slip, codes: [],
        selections: [1, 2].map(id => ({ fixtureId: `00000000-0000-4000-8000-00000000000${id}`, homeTeam: "Home " + id,
          awayTeam: "Away " + id, competition: "Synthetic League", marketFamily: "match-result", outcome: "home-win",
          oddsDecimal: "1.7001", probability: 0.7, fixtureStatus: "scheduled", selectionResult: "pending",
          kickoffAt: "2026-10-13T13:00:00Z", score: null })) } }));
      await page.route("**/api/tipster-slips?*", request => request.fulfill({ json: { leagues, slips: [slip], nextCursor: null,
        statistics: { total: 0, pending: 0, won: 0, lost: 0, void: 0, cancelled: 0 }, signedIn: true } }));
      try {
        const refreshed = route === "/en/matches" ? page.waitForRequest("**/api/matches?*") : null;
        await page.goto(values.origin + route);
        if (refreshed) await refreshed;
        if (["/manual-builder", "/en/matches", "/tipster-feed"].includes(route)) await checkLocations(page, route);
        if (["/manual-builder", "/en/builder"].includes(route)) await checkMarkets(page, route);
        if (route === "/best-slips/browse") {
          const dialog = await openFilters(page);
          await dialog.locator('input[name="matchesMin"]').fill("3");
          await dialog.locator('input[name="matchesMax"]').fill("2");
          assert.ok(await button(dialog, "Apply Filters").isDisabled());
          await button(dialog, "Reset Filters").click();
          assert.equal(await dialog.locator('input[name="matchesMin"]').inputValue(), "");
          await button(dialog, "Apply Filters").click();
        }
        assert.deepEqual(errors, []);
        console.log(`${route} ${colorScheme} passed`);
      } catch (error) {
        console.error(route, colorScheme, error.message.slice(0, 390));
        process.exitCode = 1;
      } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
