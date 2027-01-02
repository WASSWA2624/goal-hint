import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Supply the isolated Manual Builder fixture and Playwright module.");
assert.equal(new URL(values.origin).protocol, "http:");

const { chromium } = await import(pathToFileURL(values["playwright-module"]).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.clock.setFixedTime(new Date("2026-10-13T08:00:00Z"));
  let requests = 0;
  await page.route("**/api/matches?**", async route => {
    requests++;
    if (requests === 1) { await route.abort("failed"); return; }
    await new Promise(resolve => setTimeout(resolve, 1200));
    await route.continue();
  });

  await page.goto(new URL("/manual-builder", values.origin).href, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Search matches").waitFor();
  await page.getByRole("alert").getByText("Couldn't load upcoming matches.", { exact: false }).waitFor({ timeout: 10_000 });
  await page.locator("[data-manual-fixture-browser] [data-fixture-id='00000000-0000-4000-8000-000000000001']")
    .waitFor({ timeout: 15_000 });

  assert.equal(requests, 2, `one failed initial request is retried once; observed ${requests} requests`);
  assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0,
    "recovered fixture data clears the transient error and its Retry control");
  console.log("Manual Builder recovered the first page after one transient failure; the stale error cleared.");
  await page.close();
} finally {
  await browser.close();
}
