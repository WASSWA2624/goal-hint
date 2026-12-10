import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

export async function verifyAccountPaymentManagement(page, origin) {
  const legacy = "404fd35c-82bf-43b5-adaa-2d19d94d9245";
  const provider = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";
  for (const colorScheme of ["light", "dark"]) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1080 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(`${origin}/en/subscribe?receipt=${legacy}&checkoutStep=details`);
      await page.getByText(/SYNTHETICRECEIPT/u).waitFor();
      assert.equal(await page.locator("input[type=file]").count(), 0);
      assert.equal(await page.getByRole("button", { name: /withdraw|resubmit|correct|attach/iu }).count(), 0);
      await page.goto(`${origin}/en/account?section=payments&payment=${provider}`);
      await page.getByRole("button", { name: /Check payment status/iu }).waitFor();
      await page.getByRole("button", { name: /Continue payment/iu }).waitFor();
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
