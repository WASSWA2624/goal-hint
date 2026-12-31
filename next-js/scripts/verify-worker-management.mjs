import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { bestSlipsBrowseBands } from "../src/domain/best-slip-odds-bands.ts";
import { defaultSlipAi } from "../src/domain/slip-ai.ts";
import { defaultWorkerSettings } from "../src/domain/worker-settings.ts";
import { defaultRiskPolicy } from "../src/domain/risk-policy.ts";

const { chromium } = createRequire(import.meta.url)("playwright");
const [origin, phase = "after"] = process.argv.slice(2);
assert.equal(new URL(origin).hostname, "127.0.0.1");
const directory = "output/playwright/worker-management";
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ colorScheme });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => route.fulfill({ json: route.request().url().includes("/admin/slip-ai") ?
      { revision: 0, settings: defaultSlipAi, countries: ["UG"], groups: [], daily: 0, monthly: 0, held: 0,
        summary: { reviews: 4, fallback: 2, assisted: 0, shadow: 2 },
        pending: [{ id: "a".repeat(64), country: "UG", model: "gpt-6-luna", state: "timeout", createdAt: 1798750800000, reserved: 200000 }],
        credential: false, ready: true, window: { nextDay: 1798750800000, nextMonth: 1798750800000 } } :
      route.request().url().includes("/admin/risk")
      ? { revision: 0, policy: defaultRiskPolicy, competitions: [], mode: "shadow" } : route.request().url().includes("/admin/workers") ?
        route.request().method() === "POST" && route.request().postDataJSON().preview ?
          { day: "2026-12-30", open: false, picks: 4, slips: 2, counts: { "2-5": 2 }, distinct: 4, longestMinutes: 45,
            overlap: 0, estimatedCredits: 6, reasons: ["safety-margin × 3"] } :
        { settings: defaultWorkerSettings, revision: 0, previous: null, counts: {}, active: true,
          targets: [{ country: "UG", name: "BetPawa", legLimit: 10 }] } : { items: [], bands: bestSlipsBrowseBands } }));
    await page.goto(origin);
    for (const width of [320, 360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const capture = async view => {
        await page.waitForTimeout(250);
        await page.screenshot({ path: directory + "/" + [phase, view, colorScheme, width].join("-") + ".png" });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        console.log(phase, view, colorScheme, width, overflow);
        if (phase === "after") assert.ok(overflow <= 1);
      };
      const open = page.getByRole("button", { name: "Slips filters" });
      await open.click();
      const reset = page.locator("[data-dialog-reset]");
      await reset.waitFor();
      await capture("filters");
      if (phase === "after") {
        await page.locator("summary").filter({ hasText: "Odds" }).first().click();
        await reset.click();
        const apply = page.getByRole("button", { name: "Apply", exact: true });
        const footer = await apply.boundingBox();
        assert.ok(footer && footer.y >= 0 && footer.y + footer.height <= 851);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      } else await page.keyboard.press("Escape");
      await reset.waitFor({ state: "hidden" });
      if (phase === "after") {
        await open.click();
        await page.getByRole("button", { name: "Apply", exact: true }).click();
        await reset.waitFor({ state: "hidden" });
      }
      await capture("risk");
      if (phase === "after") {
        const workers = page.getByRole("button", { name: "Workers", exact: true });
        await workers.click();
        await page.locator("[data-worker-settings]").waitFor();
        await capture("workers");
        await page.locator("[data-worker-settings] summary").first().click();
        await capture("bands");
        await page.getByRole("button", { name: "Preview stored picks" }).click();
        await page.getByText(/2 projected slips/u).waitFor();
        await capture("preview");
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await workers.click();
        const ai = page.getByRole("button", { name: "AI settings", exact: true });
        await ai.click();
        await page.locator("[data-ai-settings]").waitFor();
        await capture("ai");
        await page.getByText("Processing and prompt", { exact:true }).click();
        await page.getByText("Processing and prompt", { exact:true }).evaluate(el => el.scrollIntoView({block:"start"}));
        await capture("ai-prompt");
        const billing = page.getByText("Reconcile provider usage", { exact: true });
        await billing.click();
        await page.getByLabel("Outstanding request", { exact: true }).selectOption("a".repeat(64));
        await billing.evaluate(el => el.scrollIntoView({block:"start"}));
        await capture("ai-billing");
        assert.equal(await page.getByRole("button", { name: "Reconcile usage" }).isDisabled(), true);
        const region = page.locator("[data-ai-settings] select").first();
        await region.selectOption("UG");
        await page.locator("[data-ai-settings] select").nth(1).selectOption("gpt-6-sol");
        await page.getByRole("button", { name: "Reset to shared" }).click();
        assert.equal(await page.locator("[data-ai-settings] select").nth(1).inputValue(), "gpt-6-luna");
        await ai.click();
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
