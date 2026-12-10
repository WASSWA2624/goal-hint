import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inspectAppLayout } from "./verify-layout-bounds.mjs";
import { verifyAccountPaymentManagement } from "./verify-account-payment-management.mjs";

const endpoint = /\/api\/account\/checkout(?:\?.*)?$/u;
const hostedUrl = "https://checkout-v2.dev-flutterwave.com/captcha/verify/synthetic";
const checkout = "[data-checkout-pay]";
const alternate = { name: "Pay with another number" };
const registered = { name: "Goal Hint registered number" };
const terms = { name: /I confirm this amount/iu };
const noManualControls = /Payment Details|Review payment|Copy receiving number|Add or correct payment|Withdraw proof/iu;
const plans = [["Starter", "1,100", "1,200"], ["Basic", "2,200", "2,300"], ["Pro", "5,500", "5,600"]];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function localOrigin(value) {
  const { hostname, origin } = new URL(value);
  assert(["127.0.0.1", "localhost", "[::1]"].includes(hostname), "Use a local checkout fixture.");
  return origin;
}
async function inspect(page, mode, width, outputDirectory, state) {
  const scope = page.locator(checkout);
  await page.evaluate(() => document.fonts.ready);
  const layout = await inspectAppLayout(page, checkout);
  assert(layout.failures.length === 0, JSON.stringify(layout.failures));
  assert(!await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
    `${mode} ${width}px ${state} page overflows`);
  const controlSizes = await scope.locator("button, input[data-phone-input], input[name=checkout-code]").evaluateAll(elements =>
    elements.filter(element => element.checkVisibility()).map(element => ({
      height: element.getBoundingClientRect().height,
      expected: parseFloat(getComputedStyle(element).getPropertyValue("--form-control-height")),
      label: element.getAttribute("name") ?? element.textContent,
    })));
  assert(controlSizes.every(control => Math.abs(control.height - control.expected) <= 1),
    `${mode} ${width}px ${state} nonstandard control heights ${JSON.stringify(controlSizes)}`);
  if (!outputDirectory) return;
  await mkdir(outputDirectory, { recursive: true });
  await scope.screenshot({ path: join(outputDirectory, `${state}-${mode}-${width}.png`) });
}

export async function verifyCheckoutPay(page, { origin, outputDirectory } = {}) {
  origin = localOrigin(origin);
  const checks = [], posts = [];
  let sequence = 0, current = {};
  const quoteAmount = async amount => {
    await page.locator("[data-pay-amount]").filter({ hasText: "UGX " + amount }).waitFor();
  };
  const open = async (mode, width, options = {}) => {
    await page.setViewportSize({ width, height: 1080 });
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    const scenario = "payment-" + ++sequence;
    current = options;
    await page.goto(origin + "/en/subscribe?" + new URLSearchParams({ ...options, scenario }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, mode);
  };
  const payStep = async plan => {
    if (plan) await page.getByRole("radio", { name: new RegExp(plan, "iu") }).check();
    await page.getByRole("button", { name: "Continue to Pay" }).click();
    await page.locator(checkout).waitFor();
  };
  const payer = page.locator("input[data-phone-input]");
  const code = page.getByRole("textbox", { name: "SMS code" });
  await page.route(hostedUrl, route => route.fulfill({ status: 200, body: "Synthetic Mobile Money authorization" }));
  await page.route(endpoint, async route => {
    if (route.request().method() === "GET") {
      const saved = await route.fetch();
      const body = await saved.json();
      return route.fulfill({ json: { ...body, availableWalletUgx: Number(current.wallet ?? 0), availableReferralDays: Number(current.earnedDays ?? 0) } });
    }
    const body = route.request().postDataJSON();
    posts.push(body);
    if (body.action === "quote") return route.continue();
    if (body.action === "flutterwave-change-number") return route.fulfill({ json: { ok: true } });
    if (body.action === "flutterwave-send-code") return route.fulfill({
      json: { challengeId: "fixture-challenge", maskedPhone: "+256 ••• ••• 001",
        expiresAt: new Date(Date.now() + 120_000).toISOString(), resendAt: new Date().toISOString() },
    });
    if (body.action === "flutterwave-verify-code" && body.code !== "123456")
      return route.fulfill({ status: 409, json: { code: "invalid-code" } });
    if (["flutterwave-verify-code", "start-flutterwave"].includes(body.action)) {
      return route.fulfill({ json: { checkoutUrl: hostedUrl, request: { id: body.requestKey, status: "provider-pending",
        method: "flw", reference: "PUI", purpose: body.selection.purpose } } });
    }
    if (body.action === "confirm") {
      return route.fulfill({ json: { id: body.requestKey, status: "approved", method: body.selection.method,
        reference: "PUI", purpose: body.selection.purpose } });
    }
    return route.fulfill({ status: 410, json: { code: "payment-retired" } });
  });
  try {
    for (const mode of ["light", "dark"]) {
      for (const width of [390, 1440]) {
        for (const [plan, price, total] of plans) {
          await open(mode, width);
          await payStep(plan);
          await quoteAmount(price);
          await page.getByRole("radio", alternate).check();
          await quoteAmount(total);
          assert(await page.getByRole("button", { name: "Send SMS code" }).isDisabled(), "SMS waits for payer, network and agreement.");
          assert((await page.locator("[data-payment-progress] li").count()) === 2, "Checkout shows Package and Pay.");
          assert(await page.getByText(noManualControls).count() === 0, "Retired transfer actions are absent.");
          assert(!await page.locator("[data-pay-registered-phone]").textContent().then(value => value.includes("700000101")),
            "The registered payer is masked.");
          if (plan === "Starter") await inspect(page, mode, width, outputDirectory, "alternate");
          await page.getByRole("radio", registered).check();
          await quoteAmount(price);
        }
        checks.push(`${mode}, ${width}px: three catalogue prices and alternate totals, registered reset, two steps, no proof controls`);
        await open(mode, width, { wallet: "400" });
        await payStep("Starter");
        await page.getByRole("checkbox", { name: /Use wallet balance/iu }).check();
        await page.getByText(/Cash due UGX 700/u).waitFor();
        await page.getByRole("radio", alternate).check();
        await page.getByText(/Cash due UGX 800/u).waitFor();
        await payer.fill("772000001");
        const mobileNetwork = width === 390 ? "MTN Mobile Money" : "Airtel Money";
        await page.getByRole("radio", { name: mobileNetwork }).check();
        await page.getByRole("checkbox", terms).check();
        await page.getByRole("button", { name: "Send SMS code" }).click();
        await code.waitFor();
        assert(await code.getAttribute("autocomplete") === "one-time-code", "Use the platform one-time-code autofill.");
        assert(!await payer.count(), "The challenge displays only the masked number.");
        await inspect(page, mode, width, outputDirectory, "code");
        await code.fill("000000");
        await page.getByRole("button", { name: "Verify and pay" }).click();
        await page.getByRole("alert").filter({ hasText: "incorrect or expired" }).waitFor();
        assert(page.url().startsWith(origin), "A wrong code leaves authorization unstarted.");
        await page.getByRole("button", { name: "Resend code" }).click();
        await page.getByRole("button", { name: "Resend code" }).waitFor();
        await page.getByRole("button", { name: "Change number" }).click();
        await payer.waitFor();
        assert(posts.some(post => post.action === "flutterwave-change-number"), "Changing number invalidates the prior challenge.");
        await payer.fill("752000001");
        await page.getByRole("checkbox", terms).check();
        await page.getByRole("button", { name: "Send SMS code" }).click();
        await code.waitFor();
        await code.fill(" 123456 ");
        await Promise.all([page.waitForURL(hostedUrl), page.getByRole("button", { name: "Verify and pay" }).click()]);
        const verified = posts.at(-1);
        assert(verified.action === "flutterwave-verify-code" && verified.code === "123456"
          && verified.selection.walletUgx === 400 && verified.selection.payerRoute === "alternate", "Confirm quote and send verified attempt immediately.");
        checks.push(`${mode}, ${width}px: split totals, masked SMS code, reject mismatch, resend/change, immediate ${mobileNetwork} authorization`);
      }
    }
    await open("light", 390, { wallet: "3000" });
    await payStep("Starter");
    await page.getByRole("checkbox", { name: /Use wallet balance/iu }).check();
    await quoteAmount("1,100");
    await page.getByRole("checkbox", { name: /I confirm/iu }).check();
    await page.getByRole("button", { name: "Pay from wallet" }).click();
    await page.getByRole("heading", { name: "Payment successful" }).waitFor();
    assert(posts.at(-1)?.selection.method === "wallet", "Wallet-only purchases settle immediately.");

    await open("light", 390, { earnedDays: "2" });
    await payStep("Starter");
    await page.getByRole("button", { name: "Redeem earned days" }).click();
    await page.getByRole("textbox", { name: "Earned days to redeem" }).or(page.getByRole("spinbutton", { name: "Earned days to redeem" })).waitFor();
    await page.getByRole("checkbox", { name: /I confirm/iu }).check();
    await page.getByRole("button", { name: "Redeem earned days" }).click();
    await page.getByRole("heading", { name: "Payment successful" }).waitFor();
    assert(posts.at(-1)?.selection.method === "referral", "Redeem directly.");

    await open("dark", 390, { add: "credit" });
    await page.getByRole("textbox", { name: "Amount" }).fill("3000");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await quoteAmount("3,000");
    await page.getByRole("radio", alternate).check();
    await quoteAmount("3,000");
    await page.getByRole("radio", registered).check();
    await quoteAmount("3,000");
    const sendCount = posts.filter(post => post.action === "flutterwave-send-code").length;
    await page.getByRole("radio", { name: "MTN Mobile Money" }).check();
    await page.getByRole("checkbox", terms).check();
    await Promise.all([page.waitForURL(hostedUrl), page.getByRole("button", { name: "Continue", exact: true }).click()]);
    const topUp = posts.at(-1);
    assert(topUp.action === "start-flutterwave" && topUp.selection.topUpUgx === 3000 && topUp.selection.purpose === "topup"
      && posts.filter(post => post.action === "flutterwave-send-code").length === sendCount, "Registered top-up goes directly to authorization.");
    checks.push("immediate wallet-only and referral, unchanged top-up pricing and direct registered authorization");
    return checks;
  } finally {
    await page.unrouteAll({ behavior: "wait" });
  }
}

if (import.meta.main) {
  const [origin, playwrightModule, outputDirectory] = process.argv.slice(2);
  const { chromium } = await import(pathToFileURL(playwrightModule).href);
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const checks = await verifyCheckoutPay(page, { origin, outputDirectory });
    for (const check of checks) process.stdout.write("PASS " + check + "\n");
    await verifyAccountPaymentManagement(page, origin);
    process.stdout.write("PASS historical receipt access and provider check/resume; retired actions absent\n");
    assert(errors.length === 0, "Browser errors: " + JSON.stringify(errors));
  } finally {
    await browser.close();
  }
}
