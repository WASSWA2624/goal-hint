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
const registeredAssent = "Continue to confirm total & accept Terms.";
const verificationAssent = "Pay to confirm total & accept Terms.";
const paymentCodeLifetimeMs = 24 * 60 * 60 * 1000;
const noManualControls = /Payment Details|Review payment|Copy receiving number|Add or correct payment|Withdraw proof/iu;
const historyAndPhoneActions = 'a[href^="tel:"], a[href^="sms:"], [data-account-payment-support], [data-checkout-support], [data-checkout-status], [data-purchase-blocker]';
const blockedPayment = "60c76c13-e2c5-4082-a98b-0ccb0d67eecc";
const plans = [["Starter", "1,100", "1,200"], ["Basic", "2,200", "2,300"], ["Pro", "5,500", "5,600"]];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function localOrigin(value) {
  const { hostname, origin } = new URL(value);
  assert(["127.0.0.1", "localhost", "[::1]"].includes(hostname), "Use a local checkout fixture.");
  return origin;
}
async function assertActions(scope, primary) {
  const back = await scope.getByRole("button", { name: "Back", exact: true }).boundingBox();
  const action = await primary.boundingBox();
  assert(back && action && Math.abs(back.y - action.y) <= 1 && back.x + back.width < action.x
    && Math.abs(back.height - action.height) <= 1, "Back and the primary action share a row.");
}
async function assertAssent(scope, action, text) {
  const assent = scope.getByText(text, { exact: true });
  const box = await assent.boundingBox();
  const button = await action.boundingBox();
  assert(box && button && box.y >= button.y + button.height, "Consent appears below its payment action.");
  assert(await assent.getByRole("link", { name: "Terms", exact: true }).getAttribute("href"), "Consent links to Terms.");
  const lines = await assent.evaluate(async element => {
    await document.fonts.ready;
    const range = document.createRange();
    range.selectNodeContents(element);
    const starts = [];
    for (const rect of range.getClientRects()) {
      if (rect.width && !starts.some(value => Math.abs(value - rect.y) < 4)) starts.push(rect.y);
    }
    return starts.length;
  });
  assert(lines === 1, "Consent fits on one line at the normal text size.");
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
  await page.mouse.move(0, 0);
  const capture = state === "pay-using-pro" ? page.locator('[data-payment-step="2"]') : scope;
  await capture.screenshot({ path: join(outputDirectory, `${state}-${mode}-${width}.png`) });
}

export async function verifyCheckoutPay(page, { origin, outputDirectory, widths = [320, 390, 1440] } = {}) {
  origin = localOrigin(origin);
  const checks = [], posts = [];
  let sequence = 0, challengeSequence = 0, current = {}, liveChallenge;
  const scope = page.locator(checkout);
  const sendCode = scope.getByRole("button", { name: "Send SMS code", exact: true });
  const continuePayment = scope.getByRole("button", { name: "Continue", exact: true });
  const verifyCode = scope.getByRole("button", { name: "Verify and pay", exact: true });
  const quoteAmount = async amount => {
    await page.locator("[data-pay-amount]").filter({ hasText: "UGX " + amount }).first().waitFor();
  };
  const totalAbove = async locator => {
    const total = await scope.locator("[data-checkout-total]").boundingBox();
    const content = await locator.boundingBox();
    assert(total && content && total.y + total.height <= content.y, "The live total stays above the payment fields.");
  };
  const open = async (mode, width, options = {}) => {
    await page.setViewportSize({ width, height: 1080 });
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    const scenario = "payment-" + ++sequence;
    current = { ...options, serverClockBehind: mode === "light" && width === 320 };
    await page.goto(origin + "/en/subscribe?" + new URLSearchParams({ ...options, scenario }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, mode);
  };
  const checkFreshCheckout = async () => {
    assert(!await page.locator(historyAndPhoneActions).count(), "Checkout omits payment history and Call/Text actions.");
    assert(!await page.getByRole("link", { name: "WhatsApp admin", exact: true }).count()
      && !await page.getByText("Need help with your payment?", { exact: true }).count(), "Checkout omits payment support before submission.");
    assert(!await page.locator('a[href*="section=payments"]').count()
      && !await page.getByText("Manage", { exact: true }).count(), "Checkout omits prior-payment shortcuts.");
  };
  const payStep = async plan => {
    if (plan) await page.getByRole("radio", { name: new RegExp(plan, "iu") }).check();
    await page.getByRole("button", { name: "Continue to Pay" }).click();
    await page.locator("[data-payment-selection]").waitFor();
    await page.waitForURL(url => url.searchParams.get("checkoutStep") === "pay");
  };
  const choosePayer = async options => {
    await scope.getByRole("radio", options).check();
    assert(new URL(page.url()).searchParams.get("checkoutStep") === "pay", "Changing the payer leaves Pay Using in place.");
    assert(!await scope.getByRole("radio", { name: /^(MTN Mobile Money|Airtel Money)$/u }).count()
      && !await scope.getByText("Mobile Money network", { exact: true }).count(), "The subscription checkout has no network selector.");
  };
  const backToPicker = async () => {
    await scope.getByRole("button", { name: "Back", exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("checkoutStep") === "pay");
  };
  const backToPackages = async () => {
    if (new URL(page.url()).searchParams.get("checkoutStep") === "provider") await backToPicker();
    await scope.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("heading", { name: "Choose your package" }).waitFor();
    assert(await page.locator("[data-payment-progress] li").count() === 2, "Package selection retains its existing progress.");
    for (const [plan] of plans) await page.getByRole("radio", { name: new RegExp(plan, "iu") }).waitFor();
  };
  const payer = page.locator("input[data-phone-input]");
  const code = page.getByRole("textbox", { name: "SMS code" });
  await page.route(hostedUrl, route => route.fulfill({ status: 200, body: "Synthetic Mobile Money authorization" }));
  await page.route(endpoint, async route => {
    if (route.request().method() === "GET") {
      const saved = await route.fetch();
      const body = await saved.json();
      return route.fulfill({ json: { ...body, availableWalletUgx: Number(current.wallet ?? 0), availableReferralDays: Number(current.earnedDays ?? 0),
        currency: current.country === "KE" ? "KES" : "UGX", cardAvailable: current.card === "yes",
        registeredPayerAvailable: current.registered !== "off", alternatePayerAvailable: current.alternate !== "off",
        blockingHostedRequestId: current.blocked === "yes" ? blockedPayment : null } });
    }
    const body = route.request().postDataJSON();
    posts.push(body);
    if (body.action === "quote") return route.continue();
    if (body.action === "flutterwave-change-number") {
      if (liveChallenge?.requestKey === body.requestKey) liveChallenge = undefined;
      return route.fulfill({ json: { ok: true } });
    }
    if (body.action === "flutterwave-send-code") {
      assert(!Object.hasOwn(body, "confirmed"), "Sending a code does not confirm the payment.");
      assert(body.selection.purpose !== "plan" || !Object.hasOwn(body, "network"), "Sending a subscription SMS code does not require a network.");
      const challengeId = "fixture-challenge-" + ++challengeSequence;
      liveChallenge = { challengeId, requestKey: body.requestKey };
      const issuedAt = Date.now() - (current.serverClockBehind ? paymentCodeLifetimeMs + 60_000 : 0);
      return route.fulfill({ json: { challengeId, maskedPhone: "+256 ••• ••• " + body.phone.slice(-3),
        issuedAt: new Date(issuedAt).toISOString(), expiresAt: new Date(issuedAt + paymentCodeLifetimeMs).toISOString(),
        resendAt: new Date(issuedAt).toISOString() } });
    }
    if (body.action === "flutterwave-verify-code") {
      assert(body.confirmed === true, "Verify and pay confirms the payment.");
      if (!liveChallenge || body.code !== "123456" || liveChallenge.challengeId !== body.challengeId || liveChallenge.requestKey !== body.requestKey)
        return route.fulfill({ status: 409, json: { code: "invalid-code" } });
      liveChallenge = undefined;
    }
    if (["flutterwave-verify-code", "start-flutterwave"].includes(body.action)) {
      assert(body.confirmed === true, "Starting authorization confirms the payment.");
      assert(body.selection.purpose !== "plan" || !Object.hasOwn(body, "network"), "Subscription authorization does not require a network.");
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
      for (const width of widths) {
        for (const country of ["UG", "KE"]) {
          await open(mode, width, { country, card: "yes", alternate: country === "KE" ? "off" : "on" });
          await payStep("Basic");
          await choosePayer({ name: "Visa Card", exact: true });
          await scope.locator("[data-pay-package]").getByText(country === "KE" ? "KES 22.00" : "UGX 2,200", { exact: true }).waitFor();
          assert(await scope.getByRole("radio", alternate).count() === (country === "KE" ? 0 : 1), "Only Uganda shows another number.");
          assert(await scope.getByRole("radio", registered).isEnabled(), "Registered payer remains selectable.");
          await inspect(page, mode, width, outputDirectory, "card-" + country);
          checks.push(mode + " " + width + "px " + country + " card and local catalogue");
        }
        await open(mode, width, { blocked: "yes", wallet: "3000" });
        const packages = page.getByRole("group", { name: "Packages", exact: true });
        const starter = packages.getByRole("radio", { name: /Starter.*24 hours.*UGX.*1,100/iu });
        const basic = packages.getByRole("radio", { name: /Basic.*7 days.*UGX.*2,200/iu });
        await starter.waitFor();
        await checkFreshCheckout();
        assert(await page.locator("[data-purchase-blocker]").count() === 0, "Old authorization does not take over packages.");
        await page.getByRole("heading", { name: "Choose your package" }).focus();
        await page.keyboard.press("Tab");
        assert(await starter.evaluate(element => document.activeElement === element && getComputedStyle(element.parentElement).outlineStyle === "solid"),
          "Package keyboard focus uses the visible themed outline.");
        await page.keyboard.press("ArrowDown");
        assert(await basic.isChecked() && await basic.locator("..").getAttribute("data-selected") === "true", "Package keyboard selection is visible.");
        assert(await packages.locator("label").evaluateAll(rows => rows.every(row =>
          row.getBoundingClientRect().height >= parseFloat(getComputedStyle(row).getPropertyValue("--form-control-height"))
          && row.scrollWidth <= row.clientWidth + 1)), "Package targets use the shared minimum control height without clipping.");
        if (outputDirectory) {
          await mkdir(outputDirectory, { recursive: true });
          await page.locator("[data-package-selection]").screenshot({ path: join(outputDirectory, `packages-${mode}-${width}.png`) });
        }
        await payStep("Basic");
        await checkFreshCheckout();
        assert(await scope.getByRole("radio", registered).isEnabled() && await scope.getByRole("radio", alternate).isEnabled(),
          "An old pending authorization leaves both eligible methods available.");

        await open(mode, width, { direct: "yes" });
        const directPlan = page.getByRole("button", { name: /Basic.*7 days.*UGX.*2,200/iu });
        await directPlan.click();
        await scope.locator("[data-pay-package]").getByText("UGX 2,200", { exact: true }).waitFor();
        await scope.getByRole("button", { name: "Back", exact: true }).click();
        await directPlan.waitFor();
        assert(await directPlan.getAttribute("aria-current") === "true", "Returning from Pay shows the selected direct package.");

        for (const [plan, price, total] of plans) {
          await open(mode, width, { blocked: "yes", wallet: "3000", earnedDays: "2" });
          await payStep(plan);
          await checkFreshCheckout();
          const summary = scope.locator("[data-pay-package]");
          await summary.getByText(plan, { exact: true }).waitFor();
          await summary.getByText("UGX " + price, { exact: true }).waitFor();
          assert(await page.locator("[data-payment-progress] li").count() === 2, "The Pay picker keeps the two-step wizard progress.");
          const registeredRow = scope.locator('[data-pay-method="registered"]');
          const otherRow = scope.locator('[data-pay-method="alternate"]');
          assert(await registeredRow.innerText() === registered.name, "The registered choice displays only its label.");
          assert(await scope.getByRole("radio", registered).isEnabled() && await scope.getByRole("radio", alternate).isEnabled(),
            "Both eligible methods remain available with a pending payment.");
          assert(!await scope.locator("[data-pay-wallet], [data-pay-earned-days], input[data-phone-input]").count()
            && !await scope.getByText(/Use wallet balance|Redeem earned days/iu).count(),
            "Pay Using omits the wallet, earned days and phone-entry controls despite positive balances.");
          const packageParts = await summary.locator("[data-pay-package-part]").evaluateAll(parts =>
            parts.map(part => part.getBoundingClientRect().y + part.getBoundingClientRect().height / 2));
          assert(packageParts.length === 3 && Math.max(...packageParts) - Math.min(...packageParts) <= 1,
            "Package name, duration and price share a horizontal row.");
          await assertActions(scope, continuePayment);
          if (plan === "Pro") await inspect(page, mode, width, outputDirectory, "pay-using-pro");
          if (plan === "Starter") {
            await choosePayer(registered);
            await continuePayment.and(page.locator(":enabled")).waitFor();
            await quoteAmount(price);
            assert(!await payer.count() && !await sendCode.count(), "The registered payer uses Continue and no editable phone.");
            await assertActions(scope, continuePayment);
            await assertAssent(scope, continuePayment, registeredAssent);
            await inspect(page, mode, width, outputDirectory, "registered");
            if (width === 390) {
              await Promise.all([page.waitForURL(hostedUrl), continuePayment.click()]);
              const started = posts.at(-1);
              assert(started.action === "start-flutterwave" && started.requestKey !== blockedPayment
                && started.selection.payerRoute === "registered" && started.confirmed, "Registered checkout starts a distinct authorization.");
              await open(mode, width, { blocked: "yes" });
              await payStep(plan);
            }
          }
          await otherRow.getByText(alternate.name, { exact: true }).click();
          await choosePayer(alternate);
          const payerFills = await scope.locator("[data-pay-method]").evaluateAll(rows => rows.map(row => getComputedStyle(row).backgroundColor));
          assert(payerFills[0] !== payerFills[1], "The chosen payer row has a distinct background.");
          await quoteAmount(total);
          assert(await payer.evaluate(field => field.closest("[data-phone-field]")?.previousElementSibling?.matches('[data-pay-method="alternate"]')),
            "The country code and phone input sit immediately below the alternate choice.");
          await scope.locator("[data-phone-country-trigger]").waitFor();
          assert(await sendCode.isDisabled() && !await continuePayment.count(), "Send SMS code replaces Continue and waits for a valid payer number.");
          assert(await scope.getByRole("link", { name: "Terms", exact: true }).count() === 0, "SMS delivery has no payment assent.");
          assert(await page.getByText(noManualControls).count() === 0, "Retired transfer actions are absent.");
          if (plan === "Starter") {
            await assertActions(scope, sendCode);
            await inspect(page, mode, width, outputDirectory, "sms-disabled");
            const fill = () => sendCode.evaluate(async button => {
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return getComputedStyle(button).backgroundColor;
            });
            const disabledFill = await fill();
            await payer.fill("77200");
            assert(await sendCode.isDisabled(), "An incomplete number cannot send a code.");
            await payer.fill("772000001");
            await sendCode.and(page.locator(":enabled")).waitFor();
            const activeFill = await fill();
            assert(activeFill !== disabledFill && ![activeFill, disabledFill].includes("rgba(0, 0, 0, 0)"),
              "Send SMS code has distinct visible backgrounds.");
            await inspect(page, mode, width, outputDirectory, "sms-ready");
            await choosePayer(registered);
            await continuePayment.and(page.locator(":enabled")).waitFor();
            assert(!await payer.count() && !await sendCode.count(), "Switching back to registered hides the phone and Send SMS code.");
            await choosePayer(alternate);
            assert(await payer.inputValue() === "772000001", "Toggling the payer preserves the entered number.");
            await backToPackages();
          }
        }
        checks.push(`${mode}, ${width}px: payer choice and Continue, three catalogue prices, registered and alternate paths without network or pre-payment support`);
        await open(mode, width, { blocked: "yes", wallet: "400" });
        await payStep("Starter");
        await choosePayer(alternate);
        await page.getByRole("checkbox", { name: /Use wallet balance/iu }).check();
        await page.getByText(/Cash due UGX 800/u).waitFor();
        await payer.fill("772000001");
        await sendCode.click();
        await code.waitFor();
        await scope.getByRole("heading", { name: "Enter SMS code" }).waitFor();
        await scope.getByText("Use this code once within 24 hours.", { exact: true }).waitFor();
        await checkFreshCheckout();
        if (current.serverClockBehind) {
          const renderedAt = await page.evaluate(() => performance.now());
          await page.waitForFunction(rendered => performance.now() >= rendered + 1100, renderedAt);
          assert(await code.isEnabled(), "The browser clock being one day ahead does not expire a freshly issued code.");
        }
        await totalAbove(code);
        assert(await verifyCode.isDisabled(), "Verify and pay starts disabled.");
        await assertActions(scope, verifyCode);
        await assertAssent(scope, verifyCode, verificationAssent);
        assert(await code.getAttribute("autocomplete") === "one-time-code", "Use the platform one-time-code autofill.");
        assert(!await payer.count() && !await scope.locator("[data-pay-methods]").count(),
          "The SMS entry presents the challenge recipient without editable payer fields.");
        const challengePhone = scope.locator("[data-pay-challenge-phone]");
        assert((await challengePhone.innerText()).replace(/\D/gu, "") === "256772000001",
          "The SMS challenge shows the full submitted number.");
        await inspect(page, mode, width, outputDirectory, "code");
        await code.fill("00000");
        assert(await verifyCode.isDisabled(), "A five-digit code does not enable verification.");
        await code.fill("000000");
        await verifyCode.click();
        await page.getByRole("alert").filter({ hasText: "incorrect or expired" }).waitFor();
        assert(page.url().startsWith(origin), "A wrong code leaves authorization unstarted.");
        const [resent] = await Promise.all([page.waitForResponse(response => endpoint.test(response.url())
          && response.request().method() === "POST" && response.request().postDataJSON().action === "flutterwave-send-code"),
        page.getByRole("button", { name: "Resend code" }).click()]);
        assert(resent.ok() && resent.request().postDataJSON().phone === "256772000001",
          "Resend targets the same phone without starting authorization.");
        const changes = posts.filter(post => post.action === "flutterwave-change-number").length;
        await Promise.all([page.waitForResponse(response => endpoint.test(response.url())
          && response.request().method() === "POST" && response.request().postDataJSON().action === "flutterwave-change-number"),
          page.getByRole("button", { name: "Change number" }).click()]);
        await payer.waitFor();
        assert(posts.filter(post => post.action === "flutterwave-change-number").length === changes + 1,
          "Changing number invalidates the prior challenge.");
        await payer.fill("752000001");
        await sendCode.click();
        await code.waitFor();
        assert((await challengePhone.innerText()).replace(/\D/gu, "") === "256752000001",
          "Changing the number updates the full challenge recipient.");
        await backToPackages();
        assert(posts.filter(post => post.action === "flutterwave-change-number").length === changes + 2,
          "Back also invalidates the active challenge.");
        await payStep("Starter");
        await choosePayer(alternate);
        const wallet = scope.getByRole("checkbox", { name: /Use wallet balance/iu });
        if (!await wallet.isChecked()) await wallet.check();
        await payer.fill("752000001");
        await sendCode.click();
        await code.waitFor();
        await code.fill(" 123456 ");
        await Promise.all([page.waitForURL(hostedUrl), verifyCode.click()]);
        const verified = posts.at(-1);
        assert(verified.action === "flutterwave-verify-code" && verified.code === "123456" && verified.requestKey !== blockedPayment
          && verified.selection.walletUgx === 400 && verified.selection.payerRoute === "alternate", "Confirm the split quote and authorize a distinct SMS-verified payment.");
        checks.push(`${mode}, ${width}px: split totals, full challenge recipient, one-line payment assent, reject mismatch, resend/change, immediate networkless authorization`);
      }
    }
    await open("light", 390, { support: "call-only" });
    await payStep("Starter");
    await checkFreshCheckout();

    for (const [mode, availability] of [["light", "on"], ["dark", "off"]]) {
      await open(mode, 390, { wallet: "3000", registered: availability, alternate: "off" });
      await payStep("Starter");
      assert(await scope.getByRole("radio", registered).isEnabled() === (availability === "on")
        && !await scope.getByRole("radio", alternate).count(), "Wallet fallback preserves the registered method's eligibility.");
      await choosePayer({ name: "Pay from wallet", exact: true });
      await quoteAmount("1,100");
      await scope.getByRole("link", { name: "Terms", exact: true }).waitFor();
      assert(await scope.getByRole("checkbox", { name: /I confirm/iu }).count() === 0, "Wallet payment follows action-based assent.");
      await scope.getByRole("button", { name: "Pay from wallet" }).click();
      await page.getByRole("status").filter({ hasText: "Payment successful" }).waitFor();
      assert(posts.at(-1)?.selection.method === "wallet", "Wallet-only purchases settle immediately.");
    }

    await open("light", 390, { earnedDays: "2", redeem: "days" });
    await page.getByRole("textbox", { name: "Earned days to redeem" }).or(page.getByRole("spinbutton", { name: "Earned days to redeem" })).waitFor();
    await page.getByRole("checkbox", { name: /I confirm/iu }).check();
    await page.getByRole("button", { name: "Redeem earned days" }).click();
    await page.getByRole("status").filter({ hasText: "Payment successful" }).waitFor();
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
    await Promise.all([page.waitForURL(hostedUrl), page.getByRole("button", { name: "Continue", exact: true }).click()]);
    const topUp = posts.at(-1);
    assert(topUp.action === "start-flutterwave" && topUp.selection.topUpUgx === 3000 && topUp.selection.purpose === "topup"
      && posts.filter(post => post.action === "flutterwave-send-code").length === sendCount, "Registered top-up goes directly to authorization.");
    checks.push("immediate wallet-only and referral, unchanged top-up pricing and direct registered authorization");
    await page.route("**/api/account/tipster?scope=payment-options", route => route.fulfill({ json: {
      registeredPayerAvailable: true, alternatePayerAvailable: true, cardAvailable: true,
    } }));
    for (const mode of ["light", "dark"]) for (const width of [390, 1440]) {
      await open(mode, width, { country: "KE", card: "yes", alternate: "off", add: "credit" });
      await page.getByRole("textbox", { name: "Amount (KES)" }).fill("40.25");
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await choosePayer({ name: "Visa Card", exact: true });
      await page.waitForFunction(() => document.querySelector('[data-pay-method="card"] input')?.checked);
      await page.locator('[data-checkout-pay][aria-busy="false"]').waitFor();
      assert(posts.some(post => post.action === "quote" && post.selection.topUpUgx === 4025), "Decimal top-up uses minor units.");
      await page.goto(origin + "/en/markets");
      await page.getByRole("button", { name: /Unlock Slip/ }).click();
      await page.getByRole("radio", { name: "Visa Card" }).check();
      await page.getByRole("radio", { name: "Another number" }).check();
      await page.getByRole("textbox", { name: "Mobile Money phone" }).waitFor();
      await page.getByRole("button", { name: "Close payment" }).click();
      const methods = page.locator("#setting-paymentRoutes");
      const country = methods.locator("#payment-country");
      const search = page.getByRole("combobox", { name: "Find country or currency" });
      async function pick(trigger, name, iso) {
        await trigger.click();
        await search.fill(iso);
        const option = page.getByRole("option", { name });
        await option.click();
        assert(await trigger.locator("[data-current] img").getAttribute("src") === "/flags/" + iso + ".svg", "Flag matches selection.");
      }
      await country.click();
      const flags = page.getByRole("listbox").locator("img");
      assert(await flags.count() === 12, "All payment markets have flags.");
      await flags.evaluateAll(images => Promise.all(images.map(image => image.decode())));
      await search.fill("unknown");
      await page.getByText("No matching countries", { exact: true }).waitFor();
      await search.press("Enter");
      await search.fill("  soUth af ");
      assert(await page.getByRole("option").count() === 1, "Country names filter without case or surrounding spaces.");
      await search.press("Escape");
      assert(await country.locator("[data-current] img").getAttribute("src") === "/flags/ug.svg", "Escape keeps the current country.");
      if (outputDirectory) await methods.screenshot({ path: join(outputDirectory, `methods-${mode}-${width}.png`) });
      assert(await methods.getByRole("checkbox", { name: /Another number/ }).isChecked(), "Uganda mobile defaults survive.");
      await methods.getByRole("checkbox", { name: /Visa Card/ }).check();
      await country.click();
      assert(await search.inputValue() === "", "Reopening starts with every country.");
      await search.fill("kes");
      await search.press("Enter");
      assert(await country.locator("[data-current] img").getAttribute("src") === "/flags/ke.svg", "Currency lookup selects Kenya.");
      assert(await methods.getByRole("checkbox").count() === 2 && !await methods.getByRole("checkbox", { name: /Visa Card/ }).isChecked(), "Kenya is separate.");
      await methods.getByRole("checkbox", { name: /Registered number/ }).check();
      await pick(country, /DR Congo.*CDF/, "cd");
      assert(await methods.getByRole("checkbox").count() === 0, "Unverified methods cannot be enabled.");
      await pick(country, /Uganda.*UGX/, "ug");
      assert(await methods.getByRole("checkbox", { name: /Visa Card/ }).isChecked(), "Country changes preserve unsaved choices.");
      await methods.getByRole("checkbox", { name: /Visa Card/ }).uncheck();
      const support = page.locator("#setting-supportContacts");
      await support.locator("select").last().selectOption("countries");
      const kenya = support.getByRole("checkbox", { name: "Kenya", exact: true });
      await kenya.check();
      await support.getByRole("checkbox", { name: "Visible to customers" }).uncheck();
      assert(await kenya.isChecked(), "Disabling preserves the audience.");
      const destination = page.locator('[data-community-type="whatsapp-group"]');
      await destination.locator("select").selectOption("regions");
      await destination.getByRole("checkbox", { name: "East Africa" }).check();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
        "Market editors fit the viewport.");
      await page.locator("#add-plan-open").click();
      await pick(page.locator("#new-country"), /Kenya.*KES/, "ke");
      await page.locator("#new-priceUgx").fill("120.25");
      await page.getByRole("textbox", { name: "Price (KES)", exact: true }).waitFor();
      await pick(page.locator("#new-country"), /Uganda.*UGX/, "ug");
      assert(await page.locator("#new-priceUgx").inputValue() === "", "A country change clears the local price.");
      checks.push(mode + " " + width + "px local top-up, slip payment options, admin audience controls and plan editor");
    }
    return checks;
  } finally {
    await page.unrouteAll({ behavior: "wait" });
  }
}

export async function verifyShulekeeperCheckout(page, { origin, outputDirectory, widths = [390, 1440] } = {}) {
  origin = localOrigin(origin);
  const paymentId = "60c76c13-e2c5-4082-a98b-0ccb0d67eecf";
  const pinText = "Enter your Mobile Money PIN on your phone to complete the payment. If the PIN prompt does not appear, dial *185# on Airtel or *165# on MTN to approve the transaction.";
  const confirmed = { status: "approved", subscriptionGranted: true, verifiedUgx: 2200,
    endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString() };
  const failed = { status: "rejected", reason: "The Mobile Money provider declined this payment." };
  const missingGrant = { status: "approved", subscriptionGranted: false, verifiedUgx: 2200 };
  const cases = [
    { name: "success and automatic Matches redirect", outcome: confirmed },
    { name: "failure and WhatsApp assistance", outcome: failed },
    { name: "confirmed payment without access and WhatsApp assistance", outcome: missingGrant },
    { name: "voluntary departure while confirmation is in flight", outcome: confirmed, leave: true },
  ];
  const checks = [], starts = [], statusChecks = [], automaticPaymentsRedirects = [];
  let sequence = 0, currentPayment = null, scenario, startedResponse, statusResponse;
  const scope = page.locator(checkout);
  const pay = scope.getByRole("button", { name: "Continue", exact: true });
  const approval = page.locator("[data-payment-approval]");
  const pin = approval.getByText(pinText, { exact: true });
  const support = approval.getByRole("link", { name: "WhatsApp admin", exact: true });
  const isApproval = url => url.origin === origin && url.pathname === "/en/subscribe" && url.searchParams.get("approval") === paymentId;
  const isMatches = url => url.origin === origin && url.pathname === "/en/matches";
  const onNavigation = frame => {
    if (frame !== page.mainFrame()) return;
    const url = new URL(frame.url());
    if (url.pathname === "/en/account" && url.searchParams.get("section") === "payments") automaticPaymentsRedirects.push(url.pathname);
  };
  page.on("framenavigated", onNavigation);
  function holdResponse() {
    let release, finish;
    const waiting = new Promise(resolve => { release = resolve; });
    const finished = new Promise(resolve => { finish = resolve; });
    return { waiting, release, finished, finish };
  }

  await page.route(endpoint, async route => {
    const request = route.request();
    if (request.method() === "GET") {
      const query = new URL(request.url()).searchParams;
      if (query.get("scope") === "shulekeeper-status") {
        assert(query.get("payment") === paymentId, "The status lookup is scoped to the saved payment.");
        statusChecks.push(query.get("payment"));
        const gate = statusResponse;
        await gate.waiting;
        currentPayment = { ...currentPayment, ...scenario.outcome, revision: 1 };
        try {
          await route.fulfill({ json: currentPayment });
        } catch (error) {
          if (!scenario.leave) throw error;
        } finally {
          gate.finish();
        }
        return;
      }
      const fixture = await (await route.fetch()).json();
      return route.fulfill({ json: { ...fixture, flutterwaveAvailable: false, shulekeeperAvailable: true,
        registeredPayerAvailable: true, alternatePayerAvailable: false } });
    }
    const body = request.postDataJSON();
    if (body.action === "quote") {
      const fixture = await (await route.fetch()).json();
      return route.fulfill({ json: { ...fixture, checkoutProvider: "shulekeeper" } });
    }
    if (body.action === "start-shulekeeper") {
      starts.push(body);
      currentPayment = { ...body.selection, id: paymentId, reference: "PTEST-SKP", checkoutProvider: "shulekeeper",
        status: "provider-pending", providerAccepted: true, submittedAt: new Date().toISOString(),
        planName: "Basic", durationDays: 7, priceUgx: 2200, amountToSend: 2200, reportedUgx: 0,
        verifiedUgx: 0, remainingUgx: 2200, excessUgx: 0, endsAt: null, reservationUntil: null, reason: null, revision: 0, receipts: [] };
      const gate = startedResponse;
      await gate.waiting;
      try {
        await route.fulfill({ json: { request: currentPayment } });
      } finally {
        gate.finish();
      }
      return;
    }
    return route.fulfill({ status: 400, json: { message: "Unexpected synthetic ShuleKeeper action" } });
  });

  async function start(mode, width) {
    await page.setViewportSize({ width, height: 1080 });
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    await page.goto(origin + "/en/subscribe?shulekeeper=yes&alternate=off&scenario=shulekeeper-" + ++sequence);
    await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, mode);
    await page.getByRole("radio", { name: /Basic/iu }).check();
    await page.getByRole("button", { name: "Continue to Pay" }).click();
    await scope.getByRole("radio", registered).check();
    assert(new URL(page.url()).searchParams.get("checkoutStep") === "pay"
      && !await scope.locator("[data-phone-field], [data-pay-provider]").count(),
      "ShuleKeeper uses the registered phone without collecting a network or payer details.");
    await pay.and(page.locator(":enabled")).waitFor();
    await assertActions(scope, pay);
    await assertAssent(scope, pay, registeredAssent);
    assert(await page.getByRole("link", { name: "WhatsApp admin", exact: true }).count() === 0,
      "The payment action has no support button before submission.");
    const startCount = starts.length;
    startedResponse = holdResponse();
    statusResponse = holdResponse();
    const started = page.waitForRequest(request => request.method() === "POST" && endpoint.test(request.url())
      && request.postDataJSON()?.action === "start-shulekeeper");
    const statusRead = page.waitForRequest(request => new URL(request.url()).searchParams.get("scope") === "shulekeeper-status");
    await pay.click();
    await started;
    await pin.waitFor();
    assert(!await support.count(), "Approval guidance is immediate and payment support is hidden while confirmation is recent.");
    startedResponse.release();
    await startedResponse.finished;
    await page.waitForURL(isApproval);
    await pin.waitFor();
    await statusRead;
    assert(await approval.getByRole("status").filter({ hasText: /waiting|pending|awaiting/iu }).count() > 0,
      "The approval step reports that the payment is awaiting confirmation.");
    assert(!await support.count(), "A recent pending payment does not show payment support.");
    assert(await page.locator("[data-app-loading]").count() === 0, "Passive status checks stay quiet.");
    const submission = starts.at(-1);
    assert(starts.length === startCount + 1 && submission.confirmed === true && !Object.hasOwn(submission, "network")
      && submission.selection.purpose === "plan" && submission.selection.payerRoute === "registered" && submission.selection.walletUgx === 0,
      "Checkout sends one confirmed registered-number payment with no network selection.");

    const layout = await inspectAppLayout(page, "[data-payment-approval]");
    assert(layout.failures.length === 0, JSON.stringify(layout.failures));
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
      "Payment approval fits " + mode + " at " + width + "px.");
    if (outputDirectory) {
      await mkdir(outputDirectory, { recursive: true });
      await approval.screenshot({ path: join(outputDirectory, "approval-" + mode + "-" + width + ".png") });
    }
  }

  try {
    let caseIndex = 0;
    for (const mode of ["light", "dark"]) for (const width of widths) {
      scenario = cases[caseIndex++ % cases.length];
      const count = statusChecks.length;
      await start(mode, width);
      if (scenario.leave) {
        await page.getByRole("link", { name: "Account", exact: true }).click();
        await page.waitForURL(url => url.origin === origin && url.pathname === "/en/account" && !url.search);
        statusResponse.release();
        await statusResponse.finished;
        assert(!await page.waitForURL(isMatches, { timeout: 1_000 }).then(() => true, () => false),
          "A delayed confirmation must not navigate away from the destination chosen by the member.");
      } else {
        statusResponse.release();
        if (scenario.outcome === confirmed) {
          await page.waitForURL(isMatches);
          await page.getByRole("heading", { name: "Matches preview", exact: true }).waitFor();
          assert(!await support.count(), "Activated access goes straight to Matches.");
        } else {
          await support.waitFor();
          assert(isApproval(new URL(page.url())), "An exception keeps the member on the approval screen.");
          await pin.waitFor({ state: "hidden" });
          if (scenario.outcome === failed) await approval.getByText(failed.reason, { exact: true }).waitFor();
          else await approval.getByText(/subscription.{0,30}(?:not|n.t).{0,30}activat/iu).waitFor();
        }
      }
      assert(statusChecks.length === count + 1, "The approval reads the saved payment without initiating another charge.");
      checks.push("ShuleKeeper approval " + scenario.name + " in " + mode + " at " + width + "px");
    }

    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
      scenario = { outcome: { status: "provider-pending", verifiedUgx: 0, subscriptionGranted: false, endsAt: null,
        submittedAt: new Date(Date.now() - 60 * 60_000).toISOString() } };
      statusResponse = holdResponse();
      statusResponse.release();
      const read = page.waitForRequest(request => new URL(request.url()).searchParams.get("scope") === "shulekeeper-status");
      await page.goto(origin + "/en/subscribe?approval=" + paymentId + "&approvalState=overdue");
      await read;
      await statusResponse.finished;
      await support.waitFor();
      assert(await approval.getByRole("status").filter({ hasText: /unconfirmed|pending|taking longer|confirm/iu }).count() > 0,
        "An overdue payment reports that confirmation is unresolved.");
      assert(isApproval(new URL(page.url())), "An overdue payment stays on the approval screen.");
      checks.push("ShuleKeeper overdue approval and WhatsApp assistance in " + mode);
    }
    assert(automaticPaymentsRedirects.length === 0, "No approval state automatically opens Account Payments.");
    return checks;
  } finally {
    startedResponse?.release();
    statusResponse?.release();
    page.off("framenavigated", onNavigation);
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
    const shulekeeperChecks = await verifyShulekeeperCheckout(page, { origin, outputDirectory });
    for (const check of shulekeeperChecks) process.stdout.write("PASS " + check + "\n");
    const checks = await verifyCheckoutPay(page, { origin, outputDirectory });
    for (const check of checks) process.stdout.write("PASS " + check + "\n");
    await verifyAccountPaymentManagement(page, origin);
    process.stdout.write("PASS historical receipt access and provider check/resume; retired actions absent\n");
    assert(errors.length === 0, "Browser errors: " + JSON.stringify(errors));
  } finally {
    await browser.close();
  }
}
