/** Verify live Password Requests search against the isolated owner fixture. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  origin: { type: "string" },
  "playwright-module": { type: "string" },
} });
assert.ok(values.origin && values["playwright-module"], "Provide --origin and --playwright-module for the owner rendering fixture.");
const { origin, hostname, protocol } = new URL(values.origin);
assert.ok(protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname), "Use a local fixture.");
const { chromium, devices } = await import(pathToFileURL(resolve(values["playwright-module"])).href);

const target = "256700000101";
const stale = "256700000001";
const endpoint = "/api/admin/password-requests";

async function verifySearch(page, mobile) {
  await page.goto(origin + "/api/fixture/session?page=password-requests", { waitUntil: "domcontentloaded" });
  const search = page.getByRole("searchbox", { name: "Search password requests" });
  const row = page.getByRole("button", { name: /^Open password request for /u });
  const empty = page.getByText("No password requests", { exact: true });
  await row.first().waitFor();

  const searches = [];
  const onSearch = request => {
    const url = new URL(request.url());
    const query = url.searchParams.get("q");
    if (url.pathname === endpoint && query && !request.headers()["x-goalhint-password-requests-passive"]) searches.push(query);
  };
  page.on("request", onSearch);
  const matcher = url => url.pathname === endpoint && url.searchParams.get("q") === stale;
  let releaseStale;
  const staleHeld = new Promise(resolve => { releaseStale = resolve; });
  let completeStale;
  const staleComplete = new Promise(resolve => { completeStale = resolve; });
  await page.route(matcher, async route => {
    await staleHeld;
    try {
      await route.fulfill({ json: { requests: [], next: null, pendingCount: 1 } });
    } catch { /* An aborted request may close its route before we release it. */ }
    finally { completeStale(); }
  });

  try {
    const first = page.waitForRequest(request => matcher(new URL(request.url())));
    await search.fill(stale);
    await first;
    const latest = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === endpoint && url.searchParams.get("q") === target;
    });
    await search.fill("");
    await search.pressSequentially(target);
    assert.equal((await latest).status(), 200);
    await row.waitFor();
    assert.deepEqual(searches, [stale, target], "typing sends one query after the pause");
    releaseStale();
    await staleComplete;
    assert.equal(await empty.isVisible(), false, "a late empty result must not replace the current match");

    await row.click();
    const detail = page.getByRole("region", { name: "Selected password request" });
    const phone = page.getByText("Registered phone", { exact: true });
    await phone.waitFor();
    if (mobile) {
      await page.getByRole("button", { name: "Back to requests" }).click();
      assert.equal(await search.inputValue(), target, "mobile detail returns to the original search");
      await row.waitFor();
    }

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const filter = page.getByRole("dialog", { name: "Password request filters" });
    await filter.getByRole("radio", { name: "Completed", exact: true }).check();
    await filter.getByRole("button", { name: "Apply filters", exact: true }).click();
    await empty.waitFor();
    assert.equal(await search.inputValue(), target, "applying a filter retains the live search");
    if (!mobile) {
      assert.equal(await detail.isVisible(), true);
      assert.equal(await phone.isVisible(), true, "search filtering preserves the selected record");
    }
    await search.fill("256700000000");
    const submitted = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === endpoint && url.searchParams.get("q") === "256700000000";
    });
    await search.press("Enter");
    const response = await submitted;
    assert.equal(new URL(response.url()).searchParams.get("status"), "completed", "manual search keeps the active filter");
    assert.equal(response.status(), 200);
  } finally {
    releaseStale();
    page.off("request", onSearch);
    await page.unroute(matcher);
  }
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const mobile of [true, false]) {
    for (const colorScheme of ["light", "dark"]) {
      const device = mobile ? devices["Pixel 5"] : { viewport: { width: 1280, height: 820 } };
      const context = await browser.newContext({ ...device, colorScheme, serviceWorkers: "block" });
      try {
        await verifySearch(await context.newPage(), mobile);
        console.log(`PASS Password Requests ${mobile ? "mobile" : "desktop"} ${colorScheme}: live search, stale result protection, filter and selection retention.`);
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
