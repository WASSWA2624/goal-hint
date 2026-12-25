import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Supply the isolated Manual Builder fixture and Playwright module.");
assert.equal(new URL(values.origin).protocol, "http:");
const { chromium } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const output = resolve("output/playwright");
const fixtureId = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
await mkdir(output, { recursive: true });

async function checkDraftFooter(footer, width) {
  await footer.waitFor({ state: "visible" });
  const identity = footer.getByText("Tipster ID AA0001", { exact: true });
  const published = footer.getByText("Published today: 0 of 3", { exact: true });
  const price = footer.getByLabel("Price (UGX)");
  const codes = footer.getByRole("button", { name: "Booking codes", exact: true });
  const save = footer.getByRole("button", { name: "Save", exact: true });
  const publish = footer.getByRole("button", { name: "Publish", exact: true });
  const controls = footer.locator("[data-tipster-footer-controls]");
  assert.equal(await footer.getByRole("button", { name: /Manage booking codes|Manage betting company codes/u }).count(), 0);
  assert.equal(await footer.getByText(/^\d+ selections? · Total odds/u).count(), 0);
  assert.equal(await footer.getByText("Price is in UGX; enter 0 for free.", { exact: true }).count(), 0);
  assert.equal(await identity.count(), 1);
  assert.equal(await published.count(), 1);
  const padding = await footer.evaluate(node => {
    const style = getComputedStyle(node);
    return [Number.parseFloat(style.paddingTop), Number.parseFloat(style.paddingInlineStart)];
  });
  assert.ok(padding.every(value => value <= 6.1), `${width}px footer uses reduced padding: ${padding}`);
  if (width >= 1024) {
    const [idBox, publishedBox, ...boxes] = await Promise.all([identity, published, price, codes, save, publish].map(element => element.boundingBox()));
    assert.ok(Math.abs(idBox.y - publishedBox.y) < 3, `${width}px footer account details share one row`);
    assert.ok(boxes.every(box => box && box.width > 0 && box.height > 0), `${width}px footer controls remain visible`);
    assert.ok(boxes.every((box, index) => boxes.slice(index + 1).every(next =>
      box.x + box.width <= next.x + 1 || next.x + next.width <= box.x + 1 ||
      box.y + box.height <= next.y + 1 || next.y + next.height <= box.y + 1)), `${width}px footer controls do not overlap`);
    await publish.scrollIntoViewIfNeeded();
    assert.ok(await publish.isVisible());
    const layout = await controls.evaluate(node => ({ fits: node.scrollWidth <= node.clientWidth + 1,
      scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }));
    assert.ok(layout.fits, `${width}px footer controls fit without horizontal scrolling: ${JSON.stringify(layout)}`);
  } else {
    assert.ok(await codes.isVisible());
    assert.ok(await save.isVisible());
    assert.ok(await publish.isVisible());
  }
}

try {
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/en/builder", values.origin).href);
    await page.getByRole("tab", { name: "Auto Build", selected: true }).waitFor();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.locator("input[name=slips]").fill("8");
    await page.getByRole("button", { name: "Apply Filters" }).click();
    await page.getByRole("tab", { name: "Manual Build" }).click();
    await page.waitForURL(/mode=manual/u);
    await page.getByRole("tab", { name: "Manual Build", selected: true }).waitFor();
    await page.getByLabel("Search matches").waitFor();
    await page.getByRole("tab", { name: "Auto Build" }).click();
    await page.waitForURL(/\/en\/builder$/u);
    await page.waitForFunction(() => document.querySelector("main")?.innerText.includes("Total slips\n8"));
    await page.goto(new URL("/manual-builder", values.origin).href);
    await page.goto(new URL("/en/builder", values.origin).href);
    await page.waitForFunction(() => document.querySelector("main")?.innerText.includes("Total slips\n8"));
    console.log("Auto Build criteria survive tab changes and page navigation.");
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let accessAvailable = false;
    await page.route("**/api/account/session", route => route.fulfill({ json: {
      phone: "256700000001", administrator: true, subscription: null,
    } }));
    await page.route("**/api/account/tipster?scope=builder*", route => accessAvailable
      ? route.fulfill({ json: { role: "publisher", profile: { id: "AA0001", publishingDisabled: false },
        allowance: { publishedToday: 0, dailyLimit: 3 },
        pricing: { minimumPriceUgx: 0, maximumPriceUgx: 100_000, priceIncrementUgx: 500 } } })
      : route.fulfill({ status: 503, json: { message: "Synthetic temporary failure." } }));
    await page.goto(new URL("/en/builder?mode=manual", values.origin).href, { waitUntil: "domcontentloaded" });
    await page.getByText("Private slip controls remain available", { exact: false }).waitFor();
    const search = page.getByLabel("Search matches");
    await search.waitFor();
    const first = page.locator(`[data-manual-builder-card] [data-fixture-id='${fixtureId(1)}']`).first();
    await first.waitFor();
    await first.getByRole("button", { name: /Add .* to slip/u }).click();
    const market = page.getByRole("dialog");
    await market.getByRole("radio").first().check();
    await market.getByRole("button", { name: "Apply", exact: true }).click();
    const slip = page.locator("[data-manual-current-slip]");
    await slip.getByRole("button", { name: "Booking codes", exact: true }).waitFor();
    await slip.getByRole("button", { name: "Copy Slip", exact: true }).waitFor();
    await slip.getByRole("button", { name: "Save privately", exact: true }).waitFor();
    assert.equal(await slip.getByRole("button", { name: "Publish", exact: true }).count(), 0,
      "An access outage grants an administrator only the safe private controls until server Tipster access is confirmed.");
    accessAvailable = true;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await slip.getByText("Tipster ID AA0001", { exact: true }).waitFor();
    await slip.getByRole("button", { name: "Publish", exact: true }).waitFor();
    console.log("Builder access outage keeps private slip controls available; server-confirmed administrator access restores Tipster publication controls.");
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(new URL("/copy-slip", values.origin).href);
    const button = page.getByRole("button", { name: "Copy Slip", exact: true });
    await button.waitFor();
    const mobile = await button.evaluate(node => ({ width: node.getBoundingClientRect().width,
      icon: getComputedStyle(node.querySelector("[data-copy-slip-icon]")).display,
      label: getComputedStyle(node.querySelector("[data-copy-slip-label]")).display }));
    assert.ok(mobile.width < 60 && mobile.icon !== "none" && mobile.label === "none",
      `Mobile Copy Slip is a compact copy icon: ${JSON.stringify(mobile)}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    const desktop = await button.evaluate(node => ({ width: node.getBoundingClientRect().width,
      icon: getComputedStyle(node.querySelector("[data-copy-slip-icon]")).display,
      label: getComputedStyle(node.querySelector("[data-copy-slip-label]")).display }));
    assert.ok(desktop.width > 60 && desktop.icon === "none" && desktop.label !== "none",
      `Desktop Copy Slip keeps its text label: ${JSON.stringify(desktop)}`);
    console.log("Slip Copy Slip switches from an accessible mobile icon to its desktop text label.");
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    let failedAppends = 2;
    await page.route("**/api/matches?**", async route => {
      const url = new URL(route.request().url());
      const number = Number(url.searchParams.get("page") ?? 1);
      requests.push({ page: number, search: url.searchParams.get("q") ?? "", at: Date.now() });
      if (number === 2 && failedAppends > 0) { failedAppends--; await route.abort("failed"); return; }
      await new Promise(resolve => setTimeout(resolve, !url.searchParams.has("q") || url.searchParams.get("q") === "Synthetic Home 7" ? 2000 : 500));
      try { await route.continue(); } catch { /* The newer search cancelled this request. */ }
    });
    await page.goto(new URL("/manual-builder", values.origin).href, { waitUntil: "domcontentloaded" });
    const search = page.getByLabel("Search matches");
    await search.waitFor();
    const network = await page.context().newCDPSession(page);
    await network.send("Network.enable");
    await network.send("Network.emulateNetworkConditions", { offline: false, latency: 400,
      downloadThroughput: 62500, uploadThroughput: 12500, connectionType: "cellular3g" });
    await search.fill("Synthetic Home 7");
    await page.waitForTimeout(700);
    const start = Date.now();
    await search.fill("");
    await search.pressSequentially("Synthetic Home 80", { delay: 20 });
    assert.equal(await search.inputValue(), "Synthetic Home 80");
    const typingMs = Date.now() - start;
    await page.locator(`[data-fixture-id='${fixtureId(80)}']`).waitFor({ timeout: 60000 });
    assert.ok(typingMs < 1800, `Typing remained responsive during the delayed read: ${typingMs}ms.`);
    assert.equal(await page.locator("[data-manual-builder-card]").count(), 1);
    await page.waitForTimeout(2500);
    assert.equal(await page.locator(`[data-fixture-id='${fixtureId(80)}']`).count(), 1, "A stale response cannot replace the latest search.");
    await network.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await search.fill("");
    try { await page.locator(`[data-fixture-id='${fixtureId(1)}']`).waitFor({ timeout: 15000 }); }
    catch (error) { console.error({ requests, errors, body: (await page.locator("body").innerText()).slice(0, 2500) }); throw error; }
    assert.equal(await page.locator("[data-manual-builder-card]").count(), 50);
    const more = page.getByRole("button", { name: /show more|load more/iu });
    await more.click();
    await page.getByRole("button", { name: /retry|try again/iu }).first().waitFor({ timeout: 15000 });
    assert.equal(await page.locator("[data-manual-builder-card]").count(), 50);
    await page.getByRole("button", { name: /retry|try again/iu }).first().click();
    await page.locator(`[data-fixture-id='${fixtureId(100)}']`).waitFor({ timeout: 15000 });
    const ids = await page.locator("[data-manual-builder-card] [data-fixture-id]").evaluateAll(nodes => nodes.map(node => node.dataset.fixtureId));
    assert.equal(ids.length, 100);
    assert.equal(new Set(ids).size, 100);
    console.log(`Delayed search: ${typingMs}ms typing; ${requests.length} requests, 50 + 50 unique fixtures, failed append recovered.`);
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let failInitial = true;
    let delayRetry = true;
    const actions = [];
    await page.route("**/api/matches?**", async route => {
      if (failInitial) { failInitial = false; await route.abort("failed"); return; }
      if (delayRetry) { delayRetry = false; await new Promise(resolve => setTimeout(resolve, 1500)); }
      await route.continue();
    });
    await page.route("**/api/account/tipster*", async route => {
      if (route.request().method() !== "POST") {
        if (new URL(route.request().url()).searchParams.get("scope") === "draft") {
          await route.fulfill({ json: { id: "test-draft", code: "TS0001", priceUgx: 0, updatedAt: "2026-12-18T10:00:00Z",
            selections: [{ fixtureId: fixtureId(1), kickoffAt: "2026-12-19T10:00:00Z", homeTeam: "Synthetic Home 1",
              awayTeam: "Synthetic Away 1", competition: "Synthetic League", marketFamily: "match-result", outcome: "home-win",
              line: null, oddsDecimal: "1.7001", probability: 0.7 }] } }); return;
        }
        await route.continue(); return;
      }
      const body = route.request().postDataJSON();
      actions.push(body.action);
      await route.fulfill({ json: body.action === "save-draft" ? { id: "test-draft", code: "TS0001",
        updatedAt: "2026-12-18T10:00:00Z", selections: body.draft.selections.map(selection => ({ ...selection,
          kickoffAt: "2026-12-19T10:00:00Z", homeTeam: "Synthetic Home 1", awayTeam: "Synthetic Away 1",
          competition: "Synthetic League", oddsDecimal: "1.7001" })) } : { code: "TS0001", publishedToday: 1 } });
    });
    await page.goto(new URL("/manual-builder", values.origin).href, { waitUntil: "domcontentloaded" });
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await retry.waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /Failed to fetch/u);
    await retry.click();
    await page.getByRole("button", { name: /filters/iu }).first().click();
    const loadingFilters = page.getByRole("dialog").last();
    await loadingFilters.getByRole("button", { name: /apply filters/iu }).waitFor();
    assert.equal(await loadingFilters.getByRole("button", { name: /apply filters/iu }).isEnabled(), true,
      "Filters remain usable while the first page is loading.");
    await page.keyboard.press("Escape");
    const first = page.locator(`[data-manual-fixture-browser] [data-fixture-id='${fixtureId(1)}']`);
    await first.waitFor();
    const search = page.getByLabel("Search matches");
    await page.setViewportSize({ width: 1440, height: 900 });
    await search.fill("Synthetic Home 80");
    await page.waitForFunction(() => new URLSearchParams(history.state?.goalHintManualFeed?.parameters).get("q") === "Synthetic Home 80");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const outerFilters = page.getByRole("dialog", { name: "Filters", exact: true });
    await outerFilters.getByRole("button", { name: /Open the calendar to choose/u }).click();
    const calendar = page.getByRole("dialog", { name: "Choose dates", exact: true });
    await calendar.waitFor();
    await calendar.locator('button[aria-current="date"]').click();
    await calendar.getByRole("button", { name: "Apply dates", exact: true }).click();
    await outerFilters.getByRole("button", { name: "Apply Filters", exact: true }).click();
    await page.waitForFunction(() => new URLSearchParams(history.state?.goalHintManualFeed?.parameters).get("q") === "Synthetic Home 80");
    await page.locator(`[data-manual-fixture-browser] [data-fixture-id='${fixtureId(80)}']`).waitFor();
    await search.fill("");
    await first.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /filters/iu }).first().click();
    let dialog = page.getByRole("dialog").last();
    await dialog.waitFor();
    assert.equal(await dialog.getByText("Best picks", { exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await first.getByRole("button", { name: /Add .* to slip/u }).click();
    dialog = page.getByRole("dialog").last();
    await dialog.getByRole("radio").first().check();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.ok(await first.getByRole("button", { name: /Add .* to slip/u }).isVisible());
    await first.getByRole("button", { name: /Add .* to slip/u }).click();
    await dialog.getByRole("radio").first().check();
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await page.getByLabel("Search matches").fill("Synthetic Home 1");
    await page.waitForFunction(() => new URLSearchParams(history.state?.goalHintManualFeed?.parameters).get("q") === "Synthetic Home 1");
    await first.waitFor();
    await first.locator("[data-match-open]").click({ position: { x: 8, y: 8 } });
    await page.waitForURL(/\/en\/matches\//u);
    await page.goBack();
    await first.getByRole("button", { name: /Change/u }).waitFor();
    assert.equal(await page.getByLabel("Search matches").inputValue(), "Synthetic Home 1");
    await page.reload();
    await first.getByRole("button", { name: /Change/u }).waitFor();
    const slip = page.locator("[data-manual-current-slip]");
    assert.equal(await slip.locator("[data-slip-disclosure]").count(), 0);
    const draftState = slip.locator("[data-slip-status]");
    const draftLabel = draftState.locator("[data-status-full]");
    assert.equal((await draftLabel.innerText()).trim(), "Unsaved");
    const unsavedColor = await draftState.evaluate(node => getComputedStyle(node).backgroundColor);
    await slip.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText(/Draft saved/u).waitFor();
    assert.equal((await draftLabel.innerText()).trim(), "Saved");
    assert.notEqual(await draftState.evaluate(node => getComputedStyle(node).backgroundColor), unsavedColor,
      "Saved and unsaved draft labels use distinct outcome colors.");
    await first.getByRole("button", { name: /^Change\b/u }).click();
    await dialog.getByRole("radio").nth(1).check();
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    assert.equal((await draftLabel.innerText()).trim(), "Unsaved", "Editing a saved draft marks it unsaved until the edit is saved.");
    await slip.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText(/Draft saved/u).waitFor();
    assert.equal((await draftLabel.innerText()).trim(), "Saved");
    await slip.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Confirm and publish", exact: true }).click();
    await page.getByText(/Slip published\./u).waitFor();
    assert.deepEqual(actions, ["save-draft", "save-draft", "save-draft", "publish"]);
    assert.equal(await slip.count(), 0);
    await page.goto(new URL("/manual-builder?draft=test-draft", values.origin).href);
    await slip.waitFor();
    assert.equal(await slip.locator("[data-slip-disclosure]").count(), 0);
    await page.waitForFunction(id => document.querySelector(`[data-manual-current-slip] [data-slip-selection='${id}']`)?.textContent?.includes("70%"), fixtureId(1));
    assert.match(await slip.locator(`[data-slip-selection='${fixtureId(1)}']`).innerText(), /70%/u);
    console.log("Initial retry, shared filters, cancel, back/reload persistence and mocked draft restore/publish flow passed.");
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/manual-builder", values.origin).href);
    await page.locator("[data-manual-builder-card]").first().waitFor();
    const search = page.getByLabel("Search matches");
    const filters = page.getByRole("button", { name: "Filters", exact: true });
    const [searchBox, filtersBox] = await Promise.all([search, filters].map(control => control.boundingBox()));
    assert.ok(searchBox && filtersBox, "Search and Filters are visible.");
    assert.ok(searchBox.x < filtersBox.x && Math.abs(searchBox.y - filtersBox.y) < 10,
      "Search and Filters share one row.");
    assert.equal(await page.getByRole("button", { name: /^Countries: All countries$/u }).count(), 0,
      "Country selection is not shown as a standalone control.");
    assert.equal(await page.getByRole("button", { name: /^League: All leagues$/u }).count(), 0,
      "League selection is not shown as a standalone control.");
    assert.equal(await page.locator("[data-date-strip-calendar]").count(), 0,
      "Date selection is not shown as a standalone control.");
    await filters.click();
    const dialog = page.getByRole("dialog").last();
    const locations = dialog.locator("[data-location-fields] [data-select-trigger]");
    const country = locations.nth(0);
    const league = locations.nth(1);
    assert.equal(await locations.count(), 2, "Country and league filters are available in Filters.");
    await country.waitFor({ state: "visible" });
    await league.waitFor({ state: "visible" });
    await dialog.locator("[data-date-strip-calendar]").waitFor({ state: "visible" });
    assert.ok(await country.isVisible() && await league.isVisible() && await dialog.locator("[data-date-strip-calendar]").isVisible(),
      "Country, league and date controls are available in Filters.");
    await country.click();
    const popup = page.locator("[data-select-popup]:visible");
    await popup.getByRole("combobox").fill("Synthetic Country");
    await popup.getByRole("option", { name: /Synthetic Country/u }).click();
    await popup.getByRole("button", { name: /^Apply/u }).click();
    await popup.waitFor({ state: "hidden" });
    await dialog.getByRole("button", { name: "Apply Filters", exact: true }).click();
    await page.waitForFunction(() => new URLSearchParams(history.state?.goalHintManualFeed?.parameters).get("country") === "Synthetic Country");
    await filters.click();
    const appliedDialog = page.getByRole("dialog").last();
    await appliedDialog.locator("[data-location-fields] [data-select-trigger]").nth(1).click();
    const options = await page.locator("[data-select-popup]:visible").getByRole("option").allInnerTexts();
    assert.ok(options.some(text => text.includes("Synthetic League")));
    assert.ok(!options.some(text => text.includes("Second Division")), "Country selection narrows the league options.");
    await page.close();
  }
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ colorScheme: theme, viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/auto-tipster-footer", values.origin).href);
    const footer = page.locator("[data-tipster-footer]");
    await checkDraftFooter(footer, 1440);
    await footer.getByRole("button", { name: "Booking codes", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.close();
  }
  for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
    const layout = width >= 1024 ? "desktop" : `mobile-${width}`;
    const page = await browser.newPage({ colorScheme: [320, 390, 1024].includes(width) ? "dark" : "light", viewport: { width, height: width < 500 ? 844 : 1000 } });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(new URL("/manual-builder", values.origin).href, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Builder · Manual Build" }).waitFor();
    assert.equal(await page.getByText("Tipster ID AA0001", { exact: true }).count(), 0);
    assert.equal(await page.locator("[data-date-strip-days]:visible").count(), 0, "Manual Build has no standalone date carousel.");
    await page.locator("[data-manual-fixture-browser]").waitFor();
    assert.equal(await page.locator("[data-manual-current-slip]").count(), 0,
      "An empty Current slip summary is hidden before the first pick.");
    const firstFixture = page.locator(`[data-manual-fixture-browser] [data-fixture-id='${fixtureId(1)}']`);
    await firstFixture.waitFor({ timeout: 5000 });
    assert.doesNotMatch(await firstFixture.innerText(), /Home win|Away win|\bDraw\b|\d+%/u,
      "Manual fixture cards hide app-suggested outcomes and probabilities.");
    assert.doesNotMatch(await firstFixture.innerText(), /Odds?:\s*—/u,
      "An unselected fixture omits unavailable odds.");
    await page.getByLabel("Search matches").fill("Synthetic");
    const add = page.getByRole("button", { name: /Add Synthetic Home 1 versus Synthetic Away 1 to slip/u });
    await add.waitFor({ timeout: 5000 });
    if (width >= 1024) assert.ok(await add.evaluate(button => button.scrollWidth <= button.clientWidth + 1),
      `${width}px Add to slip label fits its desktop action control.`);
    await add.click();

    const marketDialog = page.getByRole("dialog");
    await marketDialog.waitFor();
    const choices = marketDialog.getByRole("radio");
    await marketDialog.locator("[data-market-outcome]").first().waitFor();
    assert.equal(await choices.count(), 62, "Every supported outcome is selectable.");
    const rows = marketDialog.locator("[data-market-outcome]");
    await rows.first().getByText("1.7001", { exact: true }).waitFor();
    assert.match(await rows.first().innerText(), /70%[\s\S]*84/u);
    const rowOverflow = await rows.evaluateAll(labels => labels.filter(label => label.scrollWidth > label.clientWidth + 1)
      .map(label => label.innerText));
    assert.deepEqual(rowOverflow, [], `${width}px pick rows fit the dialog`);
    assert.equal(await marketDialog.getByRole("button", { name: "Apply", exact: true }).isDisabled(), true,
      "Apply stays disabled until one outcome is selected.");
    await choices.first().check();
    if (await choices.count() > 1) {
      await choices.nth(1).check();
      assert.equal(await choices.first().isChecked(), false, "Changing an outcome clears the previous radio choice.");
      await choices.first().check();
    }
    await marketDialog.getByRole("button", { name: "Apply", exact: true }).click();
    assert.doesNotMatch(await firstFixture.innerText(), /1\.7001|Home win|70%/u,
      "The fixture row stays focused on match details after a pick is selected.");
    const currentSlip = page.locator("[data-manual-current-slip]");
    assert.match(await currentSlip.locator(`[data-slip-selection='${fixtureId(1)}']`).innerText(), /1\.7001/u,
      "The right slip panel exposes the selected market and exact existing quote.");

    assert.equal((await currentSlip.locator("[data-slip-status] [data-status-full]").innerText()).trim(), "Unsaved");
    await firstFixture.getByRole("button", { name: /^Change\b/u }).click();
    await marketDialog.waitFor();
    await choices.nth(1).check();
    await marketDialog.getByRole("button", { name: "Apply", exact: true }).click();
    assert.equal(await currentSlip.locator(`[data-slip-selection='${fixtureId(1)}']`).count(), 1,
      "Changing an outcome replaces the existing pick instead of duplicating its fixture.");
    await firstFixture.getByRole("button", { name: /^Change\b/u }).click();
    await marketDialog.waitFor();
    await choices.first().check();
    await marketDialog.getByRole("button", { name: "Apply", exact: true }).click();
    assert.equal(await currentSlip.locator("[data-slip-disclosure]").count(), 0,
      "The manual slip stays expanded without a card disclosure control.");
    assert.equal(await currentSlip.getByRole("heading", { name: "Current slip", exact: true }).count(), 0,
      "The redundant Current slip title is removed.");
    await checkDraftFooter(currentSlip.locator("[data-tipster-footer]"), width);
    const row = currentSlip.locator(`[data-slip-selection='${fixtureId(1)}']`);
    await row.waitFor();
    assert.equal(await currentSlip.locator(`[data-slip-selection='${fixtureId(1)}']`).count(), 1,
      "One fixture produces one current-slip row.");
    assert.match(await row.innerText(), /70%/u, "The editable row shows the selected forecast probability.");
    assert.equal(await currentSlip.locator("[data-summary-average]").count(), 0, "The shared summary omits average probability.");
    assert.ok(await row.getByRole("button", { name: /^Change selection/u }).isVisible(), `${width}px edit icon is visible`);
    assert.ok(await row.getByRole("button", { name: /Remove/u }).isVisible(), `${width}px Remove control is visible`);
    assert.match(await row.innerText(), /1\.7001/u, "four decimal places are preserved in the selected shared slip row");
    if (width === 1440) {
      await page.setViewportSize({ width, height: 420 });
      const scrolling = await page.evaluate(() => {
        const left = document.querySelector("[data-manual-feed-pages]");
        const right = document.querySelector("[data-manual-current-slip]");
        const picks = document.querySelector("[data-manual-slip-scroll]");
        left.scrollTop = 0;
        right.scrollTop = 0;
        picks.scrollTop = 0;
        left.scrollTop = 100;
        const leftMoved = left.scrollTop > 0;
        const rightStayed = right.scrollTop === 0;
        const leftPosition = left.scrollTop;
        right.scrollTop = 100;
        picks.scrollTop = 100;
        return { leftMoved, rightStayed, rightMoved: right.scrollTop > 0, picksMoved: picks.scrollTop > 0,
          picksScrollable: picks.scrollHeight > picks.clientHeight, leftStayed: left.scrollTop === leftPosition };
      });
      assert.deepEqual(scrolling, { leftMoved: true, rightStayed: true, rightMoved: false, picksMoved: true,
        picksScrollable: true, leftStayed: true }, "Only the fixture list and slip selections scroll independently.");
      await page.setViewportSize({ width, height: 1000 });
    }
    assert.equal(await page.locator("[data-manual-fixture-browser] button[aria-label*='Copy']").count(), 0,
      "Manual fixture cards hide Matches copy controls.");
    assert.equal(await currentSlip.getByRole("button", { name: "Copy selection", exact: true }).count(), 0,
      "Draft rows keep their existing team copy controls without adding a selection-copy action.");
    assert.ok(await firstFixture.getByRole("button", { name: /^Change selection\b/u }).isVisible(),
      "The selected fixture replaces its status control with an edit icon.");
    assert.ok(await firstFixture.getByRole("button", { name: /Remove/u }).isVisible(),
      "The selected fixture offers remove beside edit.");
    if (width >= 1024) {
      const actions = firstFixture.locator("[data-row-status] [data-manual-pick-actions] button");
      const geometry = await actions.evaluateAll(buttons => buttons.map(button => {
        const { x, y, width: buttonWidth } = button.getBoundingClientRect();
        return { x, y, width: buttonWidth, scrollWidth: button.scrollWidth, clientWidth: button.clientWidth };
      }));
      assert.equal(geometry.length, 2, "Desktop edit and remove icon controls stay beside each other.");
      assert.ok(Math.abs(geometry[0].y - geometry[1].y) <= 1 && geometry.every(button => button.scrollWidth <= button.clientWidth + 1),
        `${width}px icon controls stay aligned and fit: ${JSON.stringify(geometry)}.`);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${width}px Manual Build has no horizontal page overflow (got ${overflow}px).`);
    if (width >= 1024) {
      const separation = await page.evaluate(() => {
        const left = document.querySelector("[data-manual-fixture-browser]");
        const right = document.querySelector("[data-manual-current-slip]");
        const leftStyle = getComputedStyle(left);
        return { divider: leftStyle.borderInlineEndWidth, leftBackground: leftStyle.backgroundColor,
          rightBackground: getComputedStyle(right).backgroundColor };
      });
      assert.notEqual(separation.divider, "0px", `${width}px desktop builder separates the fixture and slip sections with a divider.`);
      assert.notEqual(separation.rightBackground, separation.leftBackground,
        `${width}px desktop builder gives the slip editor a distinct theme surface.`);
      const overlap = await page.locator("[data-manual-current-slip] [data-slip-summary]").evaluate((summary) => {
        const names = ["identity", "odds", "count", "status"];
        const nodes = names.map(name => summary.querySelector(`[data-summary-${name}]`));
        const rects = nodes.map(node => node.getBoundingClientRect());
        const overlaps = rects.flatMap((left, index) => rects.slice(index + 1).flatMap((right, offset) =>
          Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top) > 1
          && Math.min(left.right, right.right) - Math.max(left.left, right.left) > 1 ? [`${names[index]} / ${names[index + offset + 1]}`] : []));
        const style = getComputedStyle(summary);
        return { overlaps, columns: style.gridTemplateColumns, areas: style.gridTemplateAreas,
          rects: Object.fromEntries(names.map((name, index) => [name, { x: rects[index].x, y: rects[index].y, width: rects[index].width, height: rects[index].height }])) };
      });
      assert.deepEqual(overlap.overlaps, [], `${width}px summary header fields do not overlap: ${JSON.stringify(overlap)}`);
    }
    let previousFixtureSurface = null;
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
      if (previousFixtureSurface !== null) await page.waitForFunction((previous) => {
        const fixture = document.querySelector("[data-manual-fixture-browser] [data-fixture-id='00000000-0000-4000-8000-000000000001']");
        return fixture !== null && getComputedStyle(fixture).backgroundColor !== previous;
      }, previousFixtureSurface);
      const fixtureSurface = await firstFixture.evaluate((node) => getComputedStyle(node).backgroundColor);
      if (previousFixtureSurface !== null) assert.notEqual(fixtureSurface, previousFixtureSurface,
        "Manual Build fixture surfaces update when the visible theme toggle changes light and dark modes.");
      previousFixtureSurface = fixtureSurface;
      await row.waitFor({ state: "visible" });
      assert.ok(await row.getByRole("button", { name: /^Change selection/u }).isVisible(), `${width}px expanded row remains visible in ${theme} theme`);
      if (width === 390 || width === 1440) {
        const screenshotLayout = width === 390 ? "mobile" : "desktop";
        await page.screenshot({ path: resolve(output, `tipster-manual-builder-${screenshotLayout}-${theme}.png`), fullPage: true, animations: "disabled" });
      }
    }
    await firstFixture.getByRole("button", { name: /Remove/u }).click();
    assert.equal(await page.locator("[data-manual-current-slip]").count(), 0,
      "Removing the last pick hides the Current slip summary.");
    assert.ok(await firstFixture.getByRole("button", { name: /Add .* to slip/u }).isVisible(),
      "A removed fixture returns to Add to slip.");
    assert.deepEqual(pageErrors, [], `${layout} manual builder has no uncaught browser errors.`);
    console.log(`${layout}: exact price, compact shared draft row, edit/remove icons, hidden fixture copy controls, no horizontal overflow.`);
    await page.close();
  }
} finally {
  await browser.close();
}
