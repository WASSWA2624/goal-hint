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

try {
  const profiles = [["desktop", { viewport: { width: 1280, height: 800 } }], ["compact", devices["Pixel 5"]]];
  for (const [layout, device] of profiles) for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ ...device, colorScheme, serviceWorkers: "block" });
    try {
      await context.addCookies([{ name: "goal-hint-member", value: "z".repeat(43), url: fixture.origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const reset = () => page.request.post(`${fixture.origin}/api/fixture/settings`, {
        headers: { "Sec-Fetch-Site": "same-origin" }, data: {},
      });
      assert.equal((await reset()).status(), 200);
      try {
        await page.goto(`${fixture.origin}/admin/settings`);
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, colorScheme);
        const field = page.getByRole("textbox", { name: "Business receipt email" });
        async function openPayments() {
          if (layout === "compact") await page.getByRole("button", { name: "Payments", exact: true }).click();
          await field.waitFor();
          await field.scrollIntoViewIfNeeded();
          const bounds = await field.boundingBox();
          assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1);
        }
        async function save(email, status) {
          await field.fill(email);
          const reply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/settings"
            && response.request().method() === "POST");
          await page.locator("[data-settings-save]").click();
          const response = await reply;
          assert.equal(response.status(), status);
          return response.json();
        }
        await openPayments();
        await page.getByText("Not configured. Enter an address for future business receipts.", { exact: true }).waitFor();
        assert.equal(await field.inputValue(), "");
        assert.ok((await save("invalid", 400)).errors.businessReceiptEmail);
        await page.getByText("Enter a valid business receipt email address.", { exact: true }).waitFor();
        const saved = await save(receipt, 200);
        assert.equal(saved.businessReceiptEmailConfigured, true);
        assert.equal(JSON.stringify(saved).includes(receipt), false);
        const configured = page.getByText("Configured. Enter a new address to replace it.", { exact: true });
        await configured.waitFor();
        assert.equal(await field.inputValue(), "");
        const reloaded = await page.reload();
        assert.equal((await reloaded.text()).includes(receipt), false);
        await openPayments();
        await configured.waitFor();
        assert.equal(await field.inputValue(), "");
        console.log(`PASS ${layout} ${colorScheme}: private business receipt email validation, save and reload`);
      } finally {
        await reset();
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
