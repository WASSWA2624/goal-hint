import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Provide the local owner fixture origin and Playwright module.");
const fixture = new URL(values.origin);
assert.ok(fixture.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(fixture.hostname));
const { chromium, devices } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const receipt = "business-receipts@example.test";
const replacement = "new-receipts@example.test";
const managedReceipt = "managed-receipts@example.test";
const savedFallback = "saved-fallback@example.test";
const scenarios = ["writable", "managed-receipt", "invalid-managed-receipt"];

try {
  const profiles = [["desktop", { viewport: { width: 1280, height: 800 } }], ["compact", devices["Pixel 5"]]];
  for (const [layout, device] of profiles) for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ ...device, colorScheme, serviceWorkers: "block" });
    try {
      await context.addCookies([{ name: "goal-hint-member", value: "z".repeat(43), url: fixture.origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const reset = scenario => page.request.post(`${fixture.origin}/api/fixture/settings`, {
        headers: { "Sec-Fetch-Site": "same-origin", "X-Settings-Fixture-Scenario": scenario }, data: {},
      });
      for (const scenario of scenarios) assert.equal((await reset(scenario)).status(), 200);
      try {
        async function visit(scenario) {
          await page.goto(`${fixture.origin}/admin/settings?fixture=${scenario}`);
          await page.waitForFunction(({ mode, caseCookie }) => document.querySelector('meta[name="color-scheme"]')?.content === mode
            && document.cookie.split("; ").includes(caseCookie), { mode: colorScheme, caseCookie: `owner-settings-scenario=${scenario}` });
        }
        const field = page.getByRole("textbox", { name: "Business receipt email" });
        const managed = page.locator("[data-settings-managed]").filter({ hasText: "Business receipt email" });
        async function openPayments(target) {
          if (layout === "compact") await page.getByRole("button", { name: "Payments", exact: true }).click();
          await target.waitFor();
          await target.scrollIntoViewIfNeeded();
          const bounds = await target.boundingBox();
          assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1);
        }
        async function submit(status) {
          const reply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/settings"
            && response.request().method() === "POST");
          await page.locator("[data-settings-save]").click();
          const response = await reply;
          assert.equal(response.status(), status);
          return response;
        }
        async function save(email, status) {
          await field.fill(email);
          return (await submit(status)).json();
        }
        await visit("writable");
        await openPayments(field);
        await page.getByText(/Add a business email to enable registered-number payments/u).waitFor();
        assert.equal(await field.inputValue(), "");
        assert.ok((await save("invalid", 400)).errors.businessReceiptEmail);
        await page.getByText("Enter a valid business receipt email address.", { exact: true }).waitFor();
        const saved = await save(receipt, 200);
        assert.equal(saved.businessReceiptEmailConfigured, true);
        assert.equal(saved.businessReceiptEmail, receipt);
        assert.equal(JSON.stringify(saved.settings).includes(receipt), false);
        const configured = page.getByText(/Enter a new address to replace it/u);
        await configured.waitFor();
        assert.equal(await field.inputValue(), receipt);
        assert.equal(await page.locator("[data-settings-save]").isDisabled(), true);
        const reloaded = await page.reload();
        assert.ok((await reloaded.headers())["cache-control"]?.includes("no-store"));
        await openPayments(field);
        await configured.waitFor();
        assert.equal(await field.inputValue(), receipt);
        assert.equal((await save(replacement, 200)).businessReceiptEmail, replacement);
        await page.reload();
        await openPayments(field);
        assert.equal(await field.inputValue(), replacement);

        const guest = await browser.newContext();
        try {
          const unauthorized = await guest.request.get(`${fixture.origin}/api/admin/settings`);
          assert.equal(unauthorized.status(), 401);
          assert.equal((await unauthorized.text()).includes(replacement), false);
          const publicSnapshot = await page.request.get(`${fixture.origin}/api/fixture/settings`);
          assert.equal((await publicSnapshot.text()).includes(replacement), false);
          const managedHeaders = { "X-Settings-Fixture-Scenario": "managed-receipt" };
          const unauthorizedManaged = await guest.request.get(`${fixture.origin}/api/admin/settings`, { headers: managedHeaders });
          assert.equal(unauthorizedManaged.status(), 401);
          assert.ok(!(await unauthorizedManaged.text()).includes(managedReceipt));
          const managedSnapshot = await page.request.get(`${fixture.origin}/api/fixture/settings`, { headers: managedHeaders });
          const snapshotBody = await managedSnapshot.text();
          assert.equal(managedSnapshot.status(), 200);
          assert.ok(!snapshotBody.includes(managedReceipt) && !snapshotBody.includes(savedFallback));
        } finally {
          await guest.close();
        }
        await visit("managed-receipt");
        await openPayments(managed);
        assert.equal(await field.count(), 0);
        await managed.getByText(managedReceipt, { exact: true }).waitFor();
        assert.equal(await managed.getByText("Managed", { exact: true }).getAttribute("title"), "Managed outside this page");
        await page.getByText(/Change it in the server environment/u).waitFor();
        assert.equal(await page.getByText(savedFallback, { exact: true }).count(), 0);
        assert.equal(await page.locator("[data-settings-save]").isDisabled(), true);

        await page.getByRole("combobox", { name: "Accept MTN MoMo payments", exact: true }).selectOption("false");
        const unrelated = await submit(200);
        assert.deepEqual(unrelated.request().postDataJSON().changes, { mtnEnabled: false });
        const managedReply = await unrelated.json();
        assert.equal(managedReply.businessReceiptEmail, managedReceipt);
        assert.equal(managedReply.businessReceiptEmailConfigured, true);
        assert.ok(managedReply.environmentFields.includes("businessReceiptEmail"));
        assert.ok(!JSON.stringify(managedReply.settings).includes(managedReceipt));
        await page.reload();
        await openPayments(managed);
        await managed.getByText(managedReceipt, { exact: true }).waitFor();

        await visit("invalid-managed-receipt");
        await openPayments(managed);
        assert.equal(await field.count(), 0);
        await managed.getByText("Not configured", { exact: true }).waitFor();
        await page.getByText(/Set a valid business receipt email in the server environment/u).waitFor();
        assert.equal(await page.getByText(savedFallback, { exact: true }).count(), 0);
        console.log(`PASS ${layout} ${colorScheme}: saved and managed receipt email, privacy, reload and unrelated settings saves`);
      } finally {
        for (const scenario of scenarios) await reset(scenario);
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
