import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

export async function verifyAccountPaymentManagement(page, origin) {
  const legacy = "404fd35c-82bf-43b5-adaa-2d19d94d9245";
  const provider = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";
  const authorization = "https://checkout-v2.dev-flutterwave.com/captcha/verify/synthetic";
  for (const colorScheme of ["light", "dark"]) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(`${origin}/en/subscribe?receipt=${legacy}&checkoutStep=details`);
      await page.waitForURL(`**/account?section=payments&payment=${legacy}`);
      await page.getByText(/SYNTHETICRECEIPT/u).waitFor();
      assert.equal(await page.locator("input[type=file]").count(), 0);
      assert.equal(await page.getByRole("button", { name: /withdraw|resubmit|correct|attach/iu }).count(), 0);
      await page.goto(`${origin}/en/subscribe?payment=${provider}`);
      await page.waitForURL(`**/account?section=payments&payment=${provider}`);
      const check = page.getByRole("button", { name: /Check payment status/iu });
      const resume = page.getByRole("button", { name: /Continue payment/iu });
      await check.waitFor();
      await resume.waitFor();
      const support = page.locator("[data-account-payment-support]");
      await support.getByRole("heading", { name: "Need help with your payment?" }).waitFor();
      const whatsapp = support.getByRole("link", { name: "WhatsApp admin" });
      await whatsapp.waitFor();
      let draft = new URL(await whatsapp.getAttribute("href"));
      assert.equal(draft.origin, "https://wa.me");
      assert.equal(draft.searchParams.get("text"), "Hello, I need help with payment request PMAN3 (Basic package, UGX 2,200). My payment is pending.");
      assert.equal(await support.getByRole("link").count(), 1);
      await page.route(authorization, route => route.fulfill({ status: 200, body: "Synthetic existing authorization" }));
      await Promise.all([page.waitForURL(authorization), resume.click()]);
      await page.unroute(authorization);
      await page.goBack();
      await check.waitFor();
      const checkoutEndpoint = "**/api/account/checkout";
      await page.route(checkoutEndpoint, route => {
        assert.deepEqual(route.request().postDataJSON(), { action: "check-flutterwave", id: provider });
        return route.fulfill({ json: { id: provider, method: "flw", purpose: "plan", status: "cancelled", reference: "PMAN3",
          planName: "Basic", priceUgx: 2200, amountToSend: 2200, revision: 1 } });
      });
      await check.click();
      await page.locator('[data-checkout-status="cancelled"]').waitFor();
      assert.equal(await resume.count(), 0);
      assert.equal(await support.count(), 0);
      await page.unroute(checkoutEndpoint);
      const detail = `${origin}/en/account?section=payments&payment=${provider}`;
      await page.goto(`${detail}&support=fresh`);
      await page.locator('[data-checkout-status="provider-pending"]').waitFor();
      assert.equal(await support.count(), 0);
      await page.goto(`${detail}&support=complete`);
      await page.locator('[data-checkout-status="approved"]').waitFor();
      assert.equal(await support.count(), 0);
      await page.goto(`${detail}&support=missing`);
      await whatsapp.waitFor();
      draft = new URL(await whatsapp.getAttribute("href"));
      assert.equal(draft.searchParams.get("text"), "Hello, I need help with payment request PMAN3 (Basic package, UGX 2,200). My payment was approved.");
    }
  }
}

if (import.meta.main) {
  const [origin, playwrightModule] = process.argv.slice(2);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname), "Use a local checkout fixture.");
  const { chromium } = await import(pathToFileURL(playwrightModule).href);
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    await verifyAccountPaymentManagement(page, origin);
    process.stdout.write("PASS historical receipts and provider controls\n");
  } finally { await browser.close(); }
}
