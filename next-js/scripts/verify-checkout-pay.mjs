import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inspectAppLayout } from "./verify-layout-bounds.mjs";
import { verifyAccountPaymentManagement } from "./verify-account-payment-management.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function assertProgress(page, expected, current) {
  const progress = page.locator("[data-payment-progress]");
  const active = await progress.locator('[aria-current="step"] > span:last-child').textContent();
  const labels = await progress.locator("li > span:last-child").allTextContents();
  assert(labels.join(", ") === expected.join(", ") && active === current,
    "Expected progress " + expected.join(", ") + " at " + current + ". Saw " + labels.join(", ") + " at " + active + ".");
}

const endpoint = /\/api\/account\/checkout(?:\?.*)?$/u;
const widths = [320, 390, 768, 1024, 1440];
const themes = ["light", "dark"];
const providerNames = { mtn: "MTN Mobile Money", airtel: "Airtel Money" };
const registeredSteps = ["Package", "Pay"];
const manualSteps = [...registeredSteps, "Payment Details", "Review"];
const registeredLabel = "Goal Hint registered number";
const manualLabel = "Another number";
const fixtureOrigin = value => {
  const { hostname, origin } = new URL(value);
  assert(["127.0.0.1", "localhost", "[::1]"].includes(hostname), "Use a local checkout fixture.");
  return origin;
};

function checkoutPayload(request) {
  return JSON.parse(/\r?\n\r?\n(\{[^\r\n]+\})\r?\n/u.exec(request.postData() ?? "")?.[1] ?? "null");
}

async function checkoutPage(page, origin, values) {
  const { width = 390, mode = "light", ...params } = values;
  const query = new URLSearchParams({ packages: "standard", ...params });
  await page.setViewportSize({ width, height: 1100 });
  await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
  await page.goto(origin + "/en/subscribe?" + query, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, mode);
}

async function inspectCheckout(page, scope, label) {
  await page.evaluate(() => document.fonts.ready);
  const layout = await inspectAppLayout(page, scope);
  assert(layout.failures.length === 0, label + ": " + JSON.stringify(layout.failures));
  const controls = await page.locator(scope).locator("button").evaluateAll(elements =>
    elements.filter(element => element.checkVisibility() && element.getBoundingClientRect().width > 1).map(element => ({
      name: element.textContent.trim() || element.getAttribute("name"),
      height: element.getBoundingClientRect().height,
      expected: parseFloat(getComputedStyle(element).getPropertyValue("--form-control-height")),
    })));
  assert(controls.every(control => Math.abs(control.height - control.expected) <= 1),
    label + ": nonstandard controls " + JSON.stringify(controls));
  assert(!await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
    label + ": horizontal page overflow");
}

async function inspectRegisteredControls(shell, width) {
  const layout = await shell.evaluate((element, desktop) => {
    const choices = selector => [...element.querySelectorAll(selector)].map(choice => choice.getBoundingClientRect().toJSON());
    const number = element.querySelector("[data-pay-registered-phone]");
    const amount = element.querySelector('[data-pay-package-part="amount"]');
    const change = element.querySelector('[data-pay-package-part="change"]');
    const pay = element.querySelector('form button[type="submit"]').getBoundingClientRect();
    const providers = [...element.querySelectorAll("[data-pay-provider]")];
    return {
      methods: choices("[data-pay-method]"),
      networks: choices("[data-pay-provider]"),
      logos: providers.map(provider => {
        const mark = provider.querySelector("[data-payment-logo]").getBoundingClientRect();
        const label = provider.querySelector(desktop ? "[data-pay-provider-full]" : "[data-pay-provider-short]");
        return { text: label.textContent, beforeLabel: mark.width > 0 && mark.right <= label.getBoundingClientRect().left };
      }),
      fullWidthContinue: Math.abs(pay.left - providers[0].getBoundingClientRect().left) <= 1
        && Math.abs(pay.right - providers[1].getBoundingClientRect().right) <= 1,
      smallerNumber: parseFloat(getComputedStyle(number).fontSize)
        < parseFloat(getComputedStyle(number.parentElement.querySelector("strong")).fontSize),
      smallerCurrency: parseFloat(getComputedStyle(amount.firstElementChild).fontSize) < parseFloat(getComputedStyle(amount).fontSize),
      underlinedChange: getComputedStyle(change).textDecorationLine.includes("underline"),
    };
  }, width >= 1024);
  const sideBySide = ([first, second]) => Math.abs(first.width - second.width) <= 1 && Math.abs(first.top - second.top) <= 1;
  assert(sideBySide(layout.networks) && layout.fullWidthContinue, "Network pairs and Continue share the same inner width.");
  assert(layout.smallerNumber, "Use smaller text for the registered number.");
  if (width >= 1024) {
    assert(sideBySide(layout.methods), "Desktop payment-method radios have equal widths on one row.");
    assert(layout.logos.map(logo => logo.text).join(", ") === "MTN Mobile Money, Airtel Money", "Desktop providers use full labels.");
  } else {
    assert(layout.methods[0].bottom <= layout.methods[1].top && layout.smallerCurrency && layout.underlinedChange,
      "Mobile payment options stack, the UGX unit is smaller, and Change package has a visible affordance.");
    assert(layout.logos.map(logo => logo.text).join(", ") === "MTN, Airtel", "Mobile providers use short labels.");
  }
  assert(layout.logos.every(logo => logo.beforeLabel), "The MTN and Airtel marks appear before their visible labels.");
}

async function capturePay(page, outputDirectory, label) {
  if (!outputDirectory) return;
  await mkdir(outputDirectory, { recursive: true });
  await page.locator('[data-payment-step="2"]').screenshot({ path: join(outputDirectory, label + ".png") });
}

/** Run the manual transfer, wallet and earned-days journeys against the local fixture. */
export async function verifyCheckoutPay(page, { origin, outputDirectory } = {}) {
  origin = fixtureOrigin(origin);
  const checks = [];
  let sequence = 0, scenario = {}, holdQuote, releaseQuote, changedQuote = false, submissions = 0;
  const route = async intercepted => {
    const request = intercepted.request();
    if (request.method() === "GET") {
      const response = await intercepted.fetch(), fixture = await response.json();
      return intercepted.fulfill({ json: { ...fixture, availableWalletUgx: scenario.wallet ?? 0,
        availableReferralDays: scenario.earnedDays ?? 0, lastMethod: scenario.lastProvider ?? null } });
    }
    const body = checkoutPayload(request);
    if (body?.action === "confirm") submissions++;
    if (body?.action === "quote" && holdQuote) await holdQuote;
    if (body?.action === "quote" && changedQuote) {
      changedQuote = false;
      const response = await intercepted.fetch(), quote = await response.json();
      return intercepted.fulfill({ json: { ...quote, recipient: "256700000999", recipientName: "CHANGED SYNTHETIC PAYEE" } });
    }
    return intercepted.continue();
  };
  await page.route(endpoint, route);
  const pay = page.locator("[data-checkout-pay]");
  const manual = page.locator("[data-manual-provider-step]");
  const destination = manual.locator("[data-payment-destination]");
  const wallet = scope => scope.getByRole("checkbox", { name: /Use wallet balance/u });
  const step = number => page.locator('[data-payment-step="' + number + '"]');
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  const confirm = kind => page.getByRole("checkbox", { name: new RegExp("I checked these details and confirm this " + kind, "u") });
  const chooseProvider = method => manual.getByRole("radio", { name: providerNames[method], exact: true }).check();

  async function open(values = {}) {
    scenario = values;
    await checkoutPage(page, origin, {
      flutterwave: "0", wallet: "0", earnedDays: "0", ...values, scenario: "manual-" + Date.now() + "-" + ++sequence,
    });
    if (values.sales === "paused") return;
    await page.getByRole("radio", { name: /Weekly/u }).check();
    await page.getByRole("button", { name: "Continue to Pay", exact: true }).click();
    await pay.waitFor();
    assert(!await page.locator("[data-checkout-notice]").count(), "Trial notice belongs outside Pay.");
    assert(!await pay.getByText(/Choose how you’d like to pay|Your package/iu).count(), "Remove redundant Pay copy.");
    assert(!await pay.getByRole("radio", { name: registeredLabel, exact: true }).isEnabled(),
      "Flutterwave readiness is required for registered-number payment.");
  }

  async function openManual() {
    await pay.getByRole("radio", { name: manualLabel, exact: true }).check();
    await manual.waitFor();
    assert(new URL(page.url()).searchParams.get("checkoutStep") === "provider", "Manual provider selection has its own history step.");
  }

  async function recipient(suffix) {
    await destination.waitFor();
    await page.waitForFunction(() =>
      document.querySelector("[data-manual-provider-step] [data-payment-destination]")?.getAttribute("aria-busy") === "false");
    const value = await manual.locator("[data-pay-recipient]").textContent();
    assert(value.replace(/\D/gu, "").endsWith(suffix), "Wrong receiving number");
    assert(/^SYNTHETIC (MTN|AIRTEL) PAYEE$/u.test(await destination.locator("[data-pay-recipient-name]").textContent()), "Show the registered receiving name.");
    const copy = destination.getByRole("button", { name: "Copy receiving number", exact: true });
    assert(await copy.isVisible(), "Offer the full receiving-number copy action.");
  }

  try {
    for (const mode of themes) for (const width of [320, 390, 768, 1440]) {
      await open({ mode, width });
      assert(!await pay.locator("[data-pay-wallet], [data-pay-earned-days]").count(), "Hide zero balances.");
      await openManual();
      await assertProgress(page, manualSteps, "Pay");
      await chooseProvider("mtn");
      await recipient("901");
      assert(await manual.getByText("UGX 5,000", { exact: true }).count() === 1, "Show the amount to transfer once.");
      await inspectCheckout(page, "[data-manual-provider-step]", mode + " " + width + " manual layout");
      await capturePay(page, outputDirectory, "manual-" + width + "-" + mode);
      await chooseProvider("airtel");
      await recipient("902");
      checks.push("manual receiving details in " + mode + " at " + width + "px");
    }

    await open({ lastProvider: "mtn" });
    await openManual();
    await chooseProvider("mtn");
    await recipient("901");
    const panel = await destination.elementHandle();
    holdQuote = new Promise(resolve => { releaseQuote = resolve; });
    const requested = page.waitForRequest(request => endpoint.test(request.url()) && checkoutPayload(request)?.action === "quote");
    const switching = chooseProvider("airtel");
    await requested;
    assert(await panel.evaluate(element => element.isConnected), "Provider quote changes retain the receiving panel.");
    assert((await manual.locator("[data-pay-recipient]").textContent()).replace(/\D/gu, "").endsWith("902"),
      "Show the chosen provider's configured receiving number while the quote loads.");
    releaseQuote();
    holdQuote = releaseQuote = undefined;
    await switching;
    await recipient("902");
    await panel.dispose();
    changedQuote = true;
    await manual.locator("[data-pay-continue]").click();
    await page.getByRole("alert").filter({ hasText: /Transfer details changed/u }).waitFor();
    assert(!await step(3).count(), "Changed receiving details must stop progression.");
    await page.reload({ waitUntil: "domcontentloaded" });
    await manual.waitFor();
    await recipient("902");
    await page.goBack();
    await pay.waitFor();
    checks.push("manual quote safety, draft reload and browser Back");

    await open({ disabledProvider: "mtn" });
    await openManual();
    assert(!await manual.getByRole("radio", { name: providerNames.mtn, exact: true }).isEnabled({ timeout: 800 }).catch(() => false),
      "Unavailable MTN cannot be selected.");
    await chooseProvider("airtel");
    await recipient("902");
    assert(submissions === 0, "Opening manual details never submits a payment.");
    checks.push("manual availability independent of Flutterwave");

    for (const mode of themes) {
      await open({ mode, wallet: 3000, earnedDays: 3 });
      assert(!await wallet(pay).isChecked(), "Wallet funding requires a member choice.");
      assert(await pay.getByRole("button", { name: "Redeem earned days" }).isVisible(), "Keep the earned-days entry.");
      await wallet(pay).check();
      await manual.waitFor();
      await chooseProvider("airtel");
      await recipient("902");
      assert(await wallet(manual).isChecked(), "Provider changes retain the wallet contribution.");
      assert((await manual.locator("[data-pay-amount]").textContent()).includes("2,000"), "Partial wallet leaves UGX 2,000 to transfer.");
      checks.push("partial wallet with a manual provider in " + mode);
    }

    await open({ wallet: 10000 });
    await wallet(pay).check();
    await pay.getByRole("button", { name: "Review payment" }).click();
    await step(4).waitFor();
    assert(await submit.isDisabled(), "Wallet payment needs confirmation.");
    await confirm("purchase").check();
    assert(await submit.isEnabled(), "A confirmed wallet purchase is submittable.");
    checks.push("wallet-only review and confirmation");

    for (const mode of themes) {
      await open({ sales: "paused", mode, earnedDays: 3 });
      await page.getByRole("button", { name: "Redeem earned days" }).click();
      await page.getByRole("spinbutton", { name: "Earned days to redeem" }).fill("2");
      await page.getByRole("button", { name: "Review redemption" }).click();
      await step(4).waitFor();
      assert(await submit.isDisabled(), "Earned-day redemption needs confirmation.");
      await confirm("redemption").check();
      assert(await submit.isEnabled(), "Confirmed redemption is submittable.");
    }
    assert(submissions === 0, "Reviewing wallet funding or earned days never submits payment.");
    checks.push("earned days during paused sales in both themes");

    await open();
    await openManual();
    await chooseProvider("mtn");
    await recipient("901");
    await manual.locator("[data-pay-continue]").click();
    await step(3).waitFor();
    await assertProgress(page, manualSteps, "Payment Details");
    const message = step(3).getByRole("textbox", { name: "Transaction message" });
    const transaction = step(3).getByRole("textbox", { name: "Transaction ID" });
    const payer = step(3).getByRole("textbox", { name: "Number used to pay" });
    assert(await payer.inputValue() === "", "Manual payment never inherits the registered phone number.");
    await step(3).getByRole("button", { name: "Next", exact: true }).click();
    await step(3).getByText("Message or screenshot required.", { exact: true }).waitFor();
    assert(await step(3).getByRole("group", { name: "Proof of payment" }).getAttribute("aria-invalid") === "true"
      && !await message.getAttribute("aria-invalid"), "Mark the evidence group rather than separate proof sources.");
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")),
      read: () => Promise.reject(new DOMException("Denied", "NotAllowedError")),
    } }));
    await step(3).getByRole("button", { name: "Paste", exact: true }).click();
    await step(3).getByText("Paste into the message field.", { exact: true }).waitFor();
    assert(await message.evaluate(element => element === document.activeElement), "Clipboard fallback focuses native text input.");
    await step(3).getByRole("button", { name: "Paste photo", exact: true }).click();
    await step(3).getByText("Paste here or upload a photo.", { exact: true }).waitFor();
    assert(!await page.getByRole("dialog").count(), "Clipboard permission failures use inline fallback.");
    const photo = await page.request.get(origin + "/checkout-samples/not-payment.png");
    assert(photo.ok(), "The synthetic unrelated photo is available.");
    const file = { name: "not-payment.png", mimeType: "image/png", buffer: await photo.body() };
    const upload = page.waitForEvent("filechooser");
    await step(3).getByRole("button", { name: "Upload photo", exact: true }).click();
    await (await upload).setFiles(file);
    await step(3).getByText("Add a payment screenshot or message.", { exact: true }).waitFor({ timeout: 45_000 });
    assert(await transaction.inputValue() === "" && await message.inputValue() === "", "An unrelated photo never fills evidence fields.");
    await step(3).getByRole("button", { name: "Remove", exact: true }).click();
    await step(3).getByText("Message or screenshot required.", { exact: true }).waitFor();
    await page.evaluate(async () => {
      const screenshot = await (await fetch("/checkout-samples/another-payment.png")).blob();
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        read: async () => [{ types: ["image/png"], getType: async () => screenshot }],
      } });
    });
    await step(3).getByRole("button", { name: "Paste photo", exact: true }).click();
    await step(3).getByRole("button", { name: "Cancel reading", exact: true }).click();
    await step(3).getByText("Message or screenshot required.", { exact: true }).waitFor();
    assert(await transaction.inputValue() === "", "An aborted OCR read cannot fill evidence fields.");
    await step(3).getByRole("button", { name: "Paste photo", exact: true }).click();
    const photoPreview = step(3).getByRole("button", { name: "Preview payment screenshot" });
    await photoPreview.waitFor({ timeout: 45_000 });
    await photoPreview.click();
    const photoDialog = page.getByRole("dialog", { name: "Payment screenshot", exact: true });
    await photoDialog.getByRole("img", { name: "Payment screenshot", exact: true }).waitFor();
    await photoDialog.getByRole("button", { name: "Close preview", exact: true }).click();
    await page.evaluate(() => Object.defineProperty(navigator, "userAgent", { configurable: true, value: "GoalHintNative/android" }));
    const camera = page.waitForEvent("filechooser");
    await step(3).getByRole("button", { name: "Take photo", exact: true }).click();
    const capture = await camera;
    assert(await capture.element().getAttribute("capture") === "environment", "Mobile photo capture opens the camera input.");
    const replacement = await page.request.get(origin + "/checkout-samples/valid-payment.png");
    assert(replacement.ok(), "The synthetic replacement is available.");
    await capture.setFiles({ name: "valid-payment.png", mimeType: "image/png", buffer: await replacement.body() });
    await page.getByRole("dialog", { name: "Replace screenshot?", exact: true })
      .getByRole("button", { name: "Replace screenshot", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-payment-step="3"] [id$="-transactionId"]')?.value === "888877776666", null,
      { timeout: 45_000 });
    await step(3).getByRole("button", { name: "Remove", exact: true }).click();
    assert(await transaction.inputValue() === "", "Removing the screenshot clears its extracted ID.");
    checks.push("manual proof validation, clipboard fallback, photo paste, camera handoff, replacement and OCR cancellation");

    const messageFor = amount => `MTN Mobile Money payment successful. Paid UGX ${amount}. Transaction ID: 888877776666. To: 0700000901.`;
    await message.fill(messageFor("4,000"));
    await step(3).getByText("UGX 1,000 remaining", { exact: true }).waitFor();
    await message.fill(messageFor("5,000"));
    assert(!await step(3).getByText(/remaining|Wallet credit on approval/u).count(), "Exact payment needs no adjustment hint.");
    await message.fill(messageFor("6,000"));
    await step(3).getByText("Wallet credit on approval: UGX 1,000", { exact: true }).waitFor();
    assert(await transaction.inputValue() === "888877776666", "The transaction message populates the manual evidence fields.");
    await transaction.fill("888877776665");
    await step(3).getByRole("button", { name: "Clear transaction message" }).click();
    assert(await transaction.inputValue() === "888877776665", "Clearing proof preserves a manually corrected ID.");
    assert(await step(3).getByRole("textbox", { name: "Amount paid (UGX)" }).inputValue() === "", "Clearing proof invalidates the extracted amount.");
    await transaction.fill("888877776666");
    await message.fill(messageFor("6,000"));
    await payer.fill("0700000999");
    await step(3).getByRole("button", { name: "Next", exact: true }).click();
    await step(4).waitFor();
    await assertProgress(page, manualSteps, "Review");
    assert((await step(4).innerText()).includes("888877776666"), "Manual review shows the transfer evidence.");
    await step(4).getByText(/Wallet credit on approval/u).waitFor();
    assert(await step(4).locator("[data-checkout-support]").count() === 1 && !await step(4).getByText(/OCR|reading confidence/iu).count(),
      "Review shows one support section and keeps extraction diagnostics private.");
    for (const colorScheme of themes) for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, colorScheme);
      await inspectCheckout(page, '[data-payment-step="4"]', colorScheme + " " + width + " review layout");
    }
    await confirm("purchase").check();
    const response = page.waitForResponse(result => endpoint.test(result.url()) && checkoutPayload(result.request())?.action === "confirm");
    await submit.click();
    const saved = await response;
    assert(saved.ok() && (await saved.json()).status === "pending" && submissions === 1,
      "Manual receipt awaits administrator approval.");
    await page.getByRole("heading", { name: "Awaiting approval", exact: true }).waitFor();
    const manage = new URL(await page.getByRole("link", { name: "Manage", exact: true }).getAttribute("href"), origin);
    assert(manage.pathname === "/en/account" && manage.searchParams.get("payment") === (await saved.json()).id && !await page.getByRole("dialog").count(),
      "An overpayment submits directly and Manage links the exact existing request.");
    checks.push("manual underpayment, stale evidence, disclosed overpayment and exact Manage after submission");
    return checks;
  } finally {
    releaseQuote?.();
    await page.unrouteAll({ behavior: "wait" });
  }
}

/** Exercise the two registered networks with a synthetic provider redirect. */
export async function verifyFlutterwaveCheckout(page, { origin, outputDirectory } = {}) {
  origin = fixtureOrigin(origin);
  const providerUrl = "https://checkout-v2.dev-flutterwave.com/captcha/verify/2363:synthetic-ref";
  const checks = [];
  let sequence = 0, payments = [], providerVisits = 0, statusChecks = 0, quoteRequests = 0, failQuote = false;
  const paymentSummary = { purpose: "plan", method: "flw", reference: "PTEST-FLW",
    planName: "Weekly", priceUgx: 5000, durationDays: 7, amountToSend: 5000,
    reportedUgx: 0, verifiedUgx: 0, remainingUgx: 5000, excessUgx: 0, endsAt: null, reservationUntil: null,
    reason: null, revision: 0, receipts: [] };
  let shownPayment = null, registeredReady = true;
  const route = async intercepted => {
    const request = intercepted.request();
    if (request.method() === "GET") return intercepted.fulfill({ json: { flutterwaveAvailable: registeredReady,
      availableWalletUgx: 0, availableReferralDays: 0, requests: shownPayment ? [shownPayment] : [] } });
    const body = checkoutPayload(request);
    if (body?.action === "quote") {
      quoteRequests++;
      if (failQuote) return intercepted.fulfill({ status: 409, json: { message: "Synthetic quote unavailable." } });
    }
    if (body?.action === "start-flutterwave") {
      payments.push(body);
      const payment = { ...body.selection, ...paymentSummary, id: body.requestKey, status: "provider-pending", checkoutUrl: providerUrl };
      shownPayment = payment;
      return intercepted.fulfill({ json: { checkoutUrl: providerUrl, request: payment } });
    }
    if (body?.action === "check-flutterwave") {
      statusChecks++;
      return intercepted.fulfill({ json: { status: "provider-pending" } });
    }
    return intercepted.continue();
  };
  const hosted = intercepted => {
    providerVisits++;
    return intercepted.fulfill({ contentType: "text/html", body: "<h1>Synthetic Flutterwave authorization</h1>" });
  };
  await page.route(endpoint, route);
  await page.route(providerUrl, hosted);
  const shell = page.locator("[data-checkout-pay]");
  const form = page.getByRole("form", { name: registeredLabel });
  const continueButton = form.getByRole("button", { name: "Continue", exact: true });
  const terms = form.getByRole("checkbox", { name: /I accept the Terms/iu });
  const method = shell.getByRole("radio", { name: registeredLabel, exact: true });
  const another = shell.getByRole("radio", { name: manualLabel, exact: true });

  async function open(mode, width, values = {}) {
    registeredReady = values.receipt !== "missing";
    shownPayment = values.providerStatus ? { ...paymentSummary, id: "a930e909-dea3-4248-b565-476e1a2c063d",
      reason: values.providerStatus === "rejected" ? "Synthetic provider failure detail" : null,
      status: values.providerStatus, checkoutUrl: values.providerStatus === "provider-pending" ? providerUrl : null } : null;
    await checkoutPage(page, origin, { mode, width, flutterwave: "1", direct: "1",
      scenario: "direct-" + Date.now() + "-" + ++sequence, ...values });
  }

  async function selectPackage(name = "Weekly") {
    await page.getByRole("button", { name: new RegExp(name, "u") }).click();
    await shell.waitFor();
  }

  async function acceptRegisteredPayment(network) {
    await form.getByRole("radio", { name: providerNames[network], exact: true }).check();
    await terms.check();
  }

  try {
    for (const mode of themes) for (const width of widths) {
      await open(mode, width);
      await assertProgress(page, registeredSteps, "Package");
      await selectPackage();
      await continueButton.waitFor();
      await assertProgress(page, registeredSteps, "Pay");
      assert(await method.isChecked() && !await shell.getByText("Recommended", { exact: true }).count(),
        "Default to the registered-number choice without a recommendation badge.");
      assert(await another.isEnabled(), "Manual payment remains available.");
      assert(await shell.getByRole("group", { name: "Pay Using", exact: true }).isVisible(), "Name the payment-method radio group.");
      assert(!await shell.getByText(/Choose how you’d like to pay|Your package/iu).count(), "Remove redundant payment copy.");
      const number = shell.locator("[data-pay-registered-phone]");
      assert(await number.textContent() === "+256 700 000 101" && await shell.getByText("+256 700 000 101", { exact: true }).count() === 1
        && !await form.getByRole("textbox", { name: /registered number/iu }).count(),
        "Show the full formatted signed-in account number once as text.");
      assert(!await shell.locator('input[type="email"], [name="receiptEmail"]').count() && await continueButton.isDisabled(),
        "There is no email entry and Continue starts disabled.");
      await form.and(page.locator('form[aria-busy="false"]')).waitFor();
      await terms.check();
      assert(await continueButton.isDisabled(), "Continue requires an explicit network selection.");
      const quoteCount = quoteRequests;
      await form.getByRole("radio", { name: providerNames[mode === "light" ? "mtn" : "airtel"], exact: true }).check();
      assert(!await terms.isChecked() && await continueButton.isDisabled(), "Continuing on the selected network requires fresh terms acceptance.");
      await terms.check();
      assert(quoteRequests === quoteCount, "Changing the network keeps the current package quote.");
      assert(await continueButton.isEnabled(), "The confirmed quote, network and terms enable Continue.");
      const summary = await shell.locator("[data-pay-package-part]").evaluateAll(parts => Object.fromEntries(parts.map(part =>
        [part.getAttribute("data-pay-package-part"), part.getBoundingClientRect().toJSON()])));
      assert(summary.name && summary.duration && summary.amount && summary.change
        && Math.abs(summary.name.top - summary.duration.top) < 5 && summary.amount.top >= summary.name.bottom - 1,
      "Package name and duration belong together above the quoted price.");
      assert((await shell.getByText("UGX 5,000", { exact: true }).count()) === 1 && !(await form.innerText()).includes("5,000"),
        "The quote appears only in the package summary.");
      await inspectCheckout(page, "[data-checkout-pay]", mode + " " + width + " registered layout");
      await inspectRegisteredControls(shell, width);
      if (width === 390 || width === 1440) await capturePay(page, outputDirectory, "registered-" + width + "-" + mode);
      checks.push("registered payment and eligibility in " + mode + " at " + width + "px");
    }

    await another.check();
    await page.locator("[data-manual-provider-step]").waitFor();
    await assertProgress(page, manualSteps, "Pay");
    assert(await another.isChecked() && !await form.count(), "Switch to manual transfer from the current Pay screen.");
    await method.check();
    await form.waitFor();
    await assertProgress(page, registeredSteps, "Pay");
    assert(await method.isChecked() && await continueButton.isDisabled(), "Switch back to registered Pay with fresh confirmation.");
    checks.push("route-specific progress updates on the same Pay screen");

    await shell.getByRole("button", { name: "Change package" }).click();
    await page.locator("[data-package-selection]").waitFor();
    await selectPackage("Daily");
    await shell.getByText("UGX 1,000", { exact: true }).waitFor();
    assert(await continueButton.isDisabled(), "Changing package takes a fresh confirmation.");
    checks.push("Change package and tap-to-Pay");

    failQuote = true;
    await open("light", 390);
    await selectPackage();
    await page.getByRole("alert").filter({ hasText: "Couldn’t open payment. Try again." }).waitFor();
    await acceptRegisteredPayment("mtn");
    assert(await continueButton.isDisabled(), "A failed quote blocks Continue.");
    failQuote = false;
    checks.push("failed quote blocks Continue");

    await open("light", 390, { receipt: "missing" });
    await selectPackage();
    assert(await method.isDisabled() && await another.isEnabled() && !await form.count(),
      "Missing private receipt email blocks registered checkout while retaining manual payment.");
    assert((await shell.locator("[data-pay-registered-unavailable]").innerText()).includes("Choose Another number to continue."),
      "Explain registered unavailability and point to the applicable manual route.");
    await another.check();
    await page.locator("[data-manual-provider-step]").waitFor();
    await assertProgress(page, manualSteps, "Pay");
    checks.push("missing receipt setting and manual fallback");

    for (const network of Object.keys(providerNames)) {
      await open("light", 390);
      await selectPackage();
      await acceptRegisteredPayment(network);
      await Promise.all([page.waitForURL(providerUrl), continueButton.click()]);
      await page.getByRole("heading", { name: "Synthetic Flutterwave authorization" }).waitFor();
      const sent = payments.at(-1);
      assert(sent.network === network && sent.confirmed && sent.return === "/en/builder"
        && sent.selection.method === "flw" && sent.selection.walletUgx === 0 && sent.selection.referralDays === 0
        && !["email", "phone", "amountUgx"].some(key => Object.hasOwn(sent, key)), "Send the network and server quote without client-supplied identity or amount.");
    }
    assert(providerVisits === 2 && payments.length === 2, "Each network follows a single provider redirect.");
    checks.push("MTN and Airtel authorization redirects and charge payloads");

    for (const [status, heading] of [["provider-pending", "Payment pending"], ["cancelled", "Payment cancelled"]]) {
      await open("dark", 390, { providerStatus: status, ...(status === "provider-pending" ? { closed: "1" } : {}) });
      await page.getByRole("heading", { name: heading }).waitFor();
      assert(!await page.locator("[data-package-selection]").count(), "Provider status takes precedence over the picker.");
      assert(!await page.getByRole("button", { name: "Add payment / correction" }).count(), "Automatic payment skips manual evidence.");
      if (status === "provider-pending") {
        await page.getByText(/Checkout was closed/u).waitFor();
        await page.getByRole("button", { name: "Continue payment" }).waitFor();
        await page.getByRole("button", { name: "Check payment status" }).click();
        await page.waitForFunction(() => document.querySelector('[data-checkout-status="provider-pending"]')?.getAttribute("aria-busy") === "false");
        assert(statusChecks === 1, "A pending attempt can be checked.");
      } else {
        await page.getByRole("button", { name: "New purchase" }).click();
        await page.locator("[data-package-selection]").waitFor();
      }
      checks.push(status + " recovery");
    }
    await open("dark", 390, { providerStatus: "provider-pending", receipt: "missing" });
    await page.getByRole("button", { name: "Continue payment" }).waitFor();
    assert(!await form.count(), "An existing pending session remains resumable without enabling new charges.");
    checks.push("pending continuation after receipt setting removal");
    for (const [mode, width, support] of [["light", 390, "both"], ["dark", 1440, "both"],
      ["light", 320, "email-fallback"], ["dark", 390, "whatsapp-only"], ["dark", 1024, "none"]]) {
      await open(mode, width, { providerStatus: "rejected", ...(support === "both" ? {} : { support }) });
      const failed = page.locator('[data-checkout-status="rejected"]');
      await failed.getByRole("heading", { name: "Payment failed" }).waitFor();
      assert(await failed.getByText("PTEST-FLW", { exact: true }).isVisible(), "Keep the failed payment reference.");
      assert(!await failed.getByText(/Synthetic provider failure detail|We could not verify a successful payment/iu).count()
        && !await failed.getByRole("button", { name: /Check payment status|Choose a payment method/u }).count(),
        "Omit failed-payment explanations and obsolete recovery actions.");
      const whatsapp = failed.getByRole("link", { name: "WhatsApp admin", exact: true });
      const call = failed.getByRole("link", { name: "Call admin", exact: true });
      const emailAdmin = failed.getByRole("link", { name: "Email admin", exact: true });
      if (support === "none") {
        assert(await failed.locator("[data-checkout-support]").count() === 0, "Show only configured support channels.");
      } else {
        const link = new URL(await whatsapp.getAttribute("href"));
        const message = link.searchParams.get("text");
        assert(link.hostname === "wa.me" && link.pathname === "/256700000904" && /payment was unsuccessful/iu.test(message)
          && /Weekly/u.test(message) && /UGX 5,000/u.test(message) && /PTEST-FLW/u.test(message) && !/Flutterwave|PIN|charged/iu.test(message),
        "Address the WhatsApp draft to configured support and include the payment context.");
      }
      assert(support === "both" ? await call.getAttribute("href") === "tel:+256700000903" : !await call.count(),
        "Only a configured call contact can appear as Call admin.");
      assert(support === "email-fallback" ? (await emailAdmin.getAttribute("href")).startsWith("mailto:support@example.test") : !await emailAdmin.count(),
        "Use the public email fallback when appropriate.");
      await inspectCheckout(page, '[data-checkout-status="rejected"]', mode + " " + width + " failed layout");
      if (outputDirectory && support === "both") {
        await failed.screenshot({ path: join(outputDirectory, "failed-" + width + "-" + mode + ".png") });
      }
      await failed.getByRole("button", { name: "New purchase", exact: true }).click();
      await selectPackage();
      await form.waitFor();
      await assertProgress(page, registeredSteps, "Pay");
      checks.push("failed payment help (" + support + ") and ordinary retry in " + mode + " at " + width + "px");
    }
    await open("light", 320, { ordinarySales: "paused" });
    await selectPackage();
    assert(await method.isChecked(), "Default to registered payment when it is the only eligible method.");
    assert(!await another.isEnabled(),
      "Paused manual sales stay unavailable.");
    checks.push("Flutterwave-only checkout");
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
    for (const verify of [verifyFlutterwaveCheckout, verifyCheckoutPay]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const checks = await verify(page, { origin, outputDirectory });
      assert(errors.length === 0, "Browser errors: " + JSON.stringify(errors));
      for (const check of checks) process.stdout.write("PASS " + check + "\n");
      await page.close();
    }
    const account = await browser.newPage();
    await verifyAccountPaymentManagement(account, origin);
    process.stdout.write("PASS exact account payment, support, provider recovery, withdrawal and cancellation\n");
    await account.close();
  } finally {
    await browser.close();
  }
}
