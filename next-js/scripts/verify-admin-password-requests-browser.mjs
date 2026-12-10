/** Verify Password Requests search and phone ownership confirmation in the isolated owner fixture. */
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
const fixtureEntry = origin + "/api/fixture/session?page=password-requests";

async function verifySearch(page, mobile) {
  await page.goto(fixtureEntry, { waitUntil: "domcontentloaded" });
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

async function verifyOwnership(page) {
  await page.goto(fixtureEntry, { waitUntil: "domcontentloaded" });
  const detailResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === origin && url.pathname === endpoint && url.searchParams.has("id");
  });
  await page.getByRole("button", { name: /^Open password request for /u }).click();
  const { request } = await (await detailResponse).json();
  assert.equal(request.phone, target, "ownership uses the synthetic request");

  const title = "Confirm phone ownership";
  const trigger = page.getByRole("region", { name: "Selected password request" }).getByRole("button", { name: title, exact: true });
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  const methods = dialog.getByRole("group", { name: "How you verified ownership", exact: true });
  const phoneCall = methods.getByRole("radio", { name: "Phone call", exact: true });
  const sms = methods.getByRole("radio", { name: "SMS", exact: true });
  const whatsApp = methods.getByRole("radio", { name: "WhatsApp", exact: true });
  const agreement = dialog.getByRole("checkbox", { name: /I independently contacted the registered phone/u });
  const submit = dialog.getByRole("button", { name: title, exact: true });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const selectedMethod = () => methods.locator("input:checked").inputValue();

  await trigger.click();
  assert.equal(await methods.getByRole("radio").count(), 3);
  assert.equal(await selectedMethod(), "whatsapp", "WhatsApp is the initial method");
  assert.ok(await submit.isDisabled(), "the ownership declaration is required");
  await whatsApp.press("ArrowRight");
  assert.equal(await selectedMethod(), "call", "arrow keys can select Phone call");
  await phoneCall.press("ArrowRight");
  assert.equal(await selectedMethod(), "sms", "arrow keys can select SMS");
  await sms.press("ArrowRight");
  assert.equal(await selectedMethod(), "whatsapp", "arrow keys can select WhatsApp");
  await sms.check();
  await agreement.check();
  await cancel.click();
  await dialog.waitFor({ state: "hidden" });
  await trigger.click();
  assert.equal(await selectedMethod(), "whatsapp", "reopening restores the default method");
  assert.equal(await agreement.isChecked(), false, "reopening clears the declaration");

  const matcher = url => url.origin === origin && url.pathname === endpoint && !url.search;
  const { promise: pending, resolve: finish } = Promise.withResolvers();
  await page.route(matcher, async route => {
    if (route.request().method() !== "POST") return route.continue();
    await pending;
    await route.fulfill({ json: { request: { ...request, ownershipVerifiedAt: request.requestedAt, ownershipMethod: "sms" } } });
  });
  try {
    await sms.check();
    await agreement.check();
    const sent = page.waitForRequest(outgoing => matcher(new URL(outgoing.url())) && outgoing.method() === "POST");
    await submit.click();
    assert.deepEqual((await sent).postDataJSON(), { id: request.id, action: "verify-ownership", confirmed: true, method: "sms" });
    for (const radio of await methods.getByRole("radio").all()) assert.ok(await radio.isDisabled());
    assert.ok(await agreement.isDisabled());
    assert.ok(await submit.isDisabled());
    assert.ok(await cancel.isDisabled());
    finish();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Ownership verification recorded.", { exact: true }).waitFor();
  } finally {
    finish();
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
        const page = await context.newPage();
        await verifySearch(page, mobile);
        console.log(`PASS Password Requests ${mobile ? "mobile" : "desktop"} ${colorScheme}: live search, stale result protection, filter and selection retention.`);
        await verifyOwnership(page);
        console.log(`PASS Password Requests ${mobile ? "mobile" : "desktop"} ${colorScheme}: ownership method defaults, keyboard selection, confirmation and pending submission.`);
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
