import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const managedId = "404fd35c-82bf-43b5-adaa-2d19d94d9245";
const providerId = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";
const unknownId = "2909b8a2-78cb-4b83-8f32-322b41a6cabf";

export async function verifyAccountPaymentManagement(page, origin) {
  const account = id => new URL(`/en/account?section=payments&preview=management&payment=${id}`, origin);
  const detail = page.locator("[data-record-details]");
  for (const width of [320, 768, 1440]) {
    for (const colorScheme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(account(managedId).href);
      await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, colorScheme);
      await detail.getByRole("heading", { name: "PMAN2", exact: true }).waitFor();
      assert.equal(await detail.getByRole("heading", { name: "PMAN1", exact: true }).count(), 0);
      assert.equal(await detail.locator("[data-checkout-support]").count(), 1);
      const whatsapp = new URL(await detail.getByRole("link", { name: "WhatsApp admin" }).getAttribute("href"));
      assert.equal(whatsapp.hostname, "wa.me");
      assert.match(whatsapp.searchParams.get("text"), /PMAN2.*UGX 2,500/u);
      assert.equal(await detail.getByRole("link", { name: "Call admin" }).getAttribute("href"), "tel:+256700000903");
      assert.match(await detail.getByRole("link", { name: "Text admin" }).getAttribute("href"), /^sms:\+256700000903\?/u);
      const correct = new URL(await detail.getByRole("link", { name: "Add or correct payment" }).getAttribute("href"), origin);
      assert.equal(correct.pathname, "/en/subscribe");
      assert.equal(correct.searchParams.get("receipt"), managedId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    }
  }

  await page.goto(account(providerId).href);
  await detail.getByRole("heading", { name: "PMAN3", exact: true }).waitFor();
  await detail.getByRole("button", { name: "Continue payment", exact: true }).waitFor();
  await detail.getByRole("button", { name: "Check payment status", exact: true }).waitFor();
  assert.equal(await detail.getByText(/Flutterwave payment|Synthetic provider failure/u).count(), 0);

  await page.goto(account(unknownId).href);
  await page.getByText("This payment is unavailable.", { exact: true }).waitFor();
  assert.equal(await detail.count(), 0);

  await page.setViewportSize({ width: 390, height: 900 });
  const managed = account(managedId);
  managed.searchParams.set("from", "checkout");
  await page.goto(managed.href);
  await detail.getByRole("link", { name: "Add or correct payment" }).click();
  await page.waitForURL(url => url.pathname === "/en/subscribe" && url.searchParams.get("receipt") === managedId);
  await page.getByText("Proof of payment", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Choose your package" }).count(), 0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await detail.getByRole("heading", { name: "PMAN2", exact: true }).waitFor();
  await detail.getByRole("button", { name: "Withdraw proof", exact: true }).click();
  const confirmation = page.getByRole("dialog");
  await confirmation.getByRole("button", { name: "Withdraw proof", exact: true }).click();
  await detail.getByText("Payment proof withdrawn.", { exact: true }).waitFor();
  await detail.getByText(/Awaiting payment proof/u).waitFor();
  await detail.getByRole("link", { name: "Add payment", exact: true }).waitFor();
  assert.equal(await detail.getByRole("button", { name: "Withdraw proof", exact: true }).count(), 0);
  await detail.getByRole("link", { name: "Add payment", exact: true }).click();
  await page.getByRole("textbox", { name: "Transaction message" }).fill(
    "MTN Mobile Money payment successful. Paid UGX 4,500. Transaction ID: 777766665555. To: 0700000901.");
  const payer = page.getByRole("textbox", { name: "Number used to pay" });
  assert.equal(await payer.inputValue(), "");
  await payer.fill("0700000999");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("checkbox", { name: /I checked these details and confirm this purchase/u }).check();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/en/account" && url.searchParams.get("payment") === managedId);
  await detail.getByText(/777766665555.*Awaiting verification/u).waitFor();
  await detail.getByText(/SYNTHETICRECEIPT.*Withdrawn/u).waitFor();
  await detail.getByRole("button", { name: "Withdraw proof", exact: true }).click();
  await confirmation.getByRole("button", { name: "Withdraw proof", exact: true }).click();
  await detail.getByText(/777766665555.*Withdrawn/u).waitFor();
  await detail.getByRole("button", { name: "Cancel request", exact: true }).click();
  await confirmation.getByRole("button", { name: "Back", exact: true }).click();
  await detail.getByText(/Awaiting payment proof/u).waitFor();
  await detail.getByRole("button", { name: "Cancel request", exact: true }).click();
  await confirmation.getByRole("button", { name: "Cancel request", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/en/subscribe" && url.searchParams.get("cancelled") === managedId);
  await page.getByRole("heading", { name: "Choose your package" }).waitFor();
  await page.goto(account(managedId).href);
  await detail.getByText(/You cancelled this request/u).waitFor();
  await detail.getByRole("button", { name: "Resubmit", exact: true }).waitFor();
}

if (import.meta.main) {
  const [origin, playwrightModule] = process.argv.slice(2);
  const url = new URL(origin);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Use the synthetic checkout fixture on loopback.");
  const { chromium } = await import(pathToFileURL(playwrightModule).href);
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    await verifyAccountPaymentManagement(page, url.origin);
    process.stdout.write("PASS exact payment selection, support and request actions in Account Payments\n");
  } finally { await browser.close(); }
}
