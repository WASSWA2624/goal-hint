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
await mkdir(output, { recursive: true });

try {
  for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
    const layout = width >= 1024 ? "desktop" : `mobile-${width}`;
    const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 1000 } });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(new URL("/manual-builder", values.origin).href, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Builder · Manual Build" }).waitFor();
    await page.getByText("Tipster ID AA0001", { exact: true }).waitFor();
    await page.getByLabel("Search teams or competition").fill("Synthetic");
    const add = page.getByRole("button", { name: /Add Synthetic Home 1 versus Synthetic Away 1 to slip/u });
    await add.waitFor({ timeout: 5000 });
    await add.click();

    const marketDialog = page.getByRole("dialog");
    await marketDialog.waitFor();
    const choices = marketDialog.getByRole("radio");
    assert.ok(await choices.count() > 0, "Manual markets offer explicit single-choice radio controls.");
    await choices.first().check();
    await marketDialog.getByRole("button", { name: "Apply", exact: true }).click();

    const currentSlip = page.locator("[data-manual-current-slip]");
    const disclosure = currentSlip.locator("[data-slip-disclosure]");
    await disclosure.waitFor();
    const openDisclosure = async () => {
      if (!await disclosure.evaluate((node) => node.open)) await disclosure.locator("summary").click();
      await page.waitForFunction(() => document.querySelector("[data-manual-current-slip] [data-slip-disclosure]")?.open);
    };
    await openDisclosure();
    const row = currentSlip.locator("[data-slip-selection='synthetic-slip-1']");
    await row.waitFor();
    assert.ok(await row.getByRole("button", { name: "Change", exact: true }).isVisible(), `${width}px shared row is visible`);
    assert.ok(await row.getByRole("button", { name: /Remove/u }).isVisible(), `${width}px Remove control is visible`);
    assert.match(await row.innerText(), /1\.7001/u, "four decimal places are preserved in the selected shared slip row");
    assert.equal(await page.locator("[data-manual-fixture-browser] button[aria-label*='Copy']").count(), 0,
      "Manual fixture cards hide Matches copy controls.");
    assert.equal(await currentSlip.getByRole("button", { name: "Copy selection", exact: true }).count(), 0,
      "Draft rows keep their existing team copy controls without adding a selection-copy action.");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${width}px Manual Build has no horizontal page overflow (got ${overflow}px).`);
    if (width >= 1024) {
      const overlap = await page.locator("[data-manual-current-slip] [data-slip-summary]").evaluate((summary) => {
        const names = ["identity", "odds", "average", "count", "status"];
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

    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => { localStorage.setItem("goal-hint-theme", value); document.documentElement.setAttribute("data-goal-hint-theme", value); }, theme);
      await openDisclosure();
      await row.waitFor({ state: "visible" });
      assert.ok(await row.getByRole("button", { name: "Change", exact: true }).isVisible(), `${width}px expanded row remains visible in ${theme} theme`);
      if (width === 390 || width === 1440) {
        const screenshotLayout = width === 390 ? "mobile" : "desktop";
        await page.screenshot({ path: resolve(output, `tipster-manual-builder-${screenshotLayout}-${theme}.png`), fullPage: true, animations: "disabled" });
      }
    }
    assert.deepEqual(pageErrors, [], `${layout} manual builder has no uncaught browser errors.`);
    console.log(`${layout}: exact price, compact shared numbered draft row, Change/Remove controls, hidden fixture copy controls, no horizontal overflow.`);
    await page.close();
  }
} finally {
  await browser.close();
}
