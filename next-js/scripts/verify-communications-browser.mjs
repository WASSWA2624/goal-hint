import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { origin: { type: "string" }, "playwright-module": { type: "string" } } });
assert.ok(values.origin && values["playwright-module"], "Supply --origin and --playwright-module.");
assert.ok(["127.0.0.1", "localhost"].includes(new URL(values.origin).hostname), "Use the synthetic rendering fixture.");
const { chromium } = await import(pathToFileURL(resolve(values["playwright-module"])).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });

function item(type, priority, title, options = {}) {
  const now = Date.now(), id = randomUUID();
  return { id, type, priority, title, slot: "1:publication", deadline: now + 30_000, expiresAt: now + 120_000,
    frequency: { once: true, acknowledge: false, maxImpressions: null, minIntervalMinutes: null }, ...options };
}

try {
  for (const width of [390, 1440]) for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ colorScheme, viewport: { width, height: 840 }, serviceWorkers: "block" });
    await context.addInitScript(mode => localStorage.setItem("goal-hint-theme", mode), colorScheme);
    await context.route("https://example.test/**", route => route.fulfill({ body: "External action destination" }));
    const page = await context.newPage();
    const errors = [], events = [], claims = [];
    page.on("pageerror", error => errors.push(error.message));
    let list = [], enabled = true;
    await page.route("**/api/communications", async route => {
      const input = route.request().postDataJSON();
      if (input.action === "list") {
        await route.fulfill({ json: { registered: false, nextCheckAt: null, ...(input.visibleToken ? { visible: enabled } : {}),
          settings: { enabled, gapSeconds: 1, registeredAdIntervalHours: 24, guestAdLimitPerVisit: 1 },
          candidates: enabled ? list.map(({ id, slot, type, priority, deadline, expiresAt, frequency }) =>
            ({ id, slot, type, priority, deadline, expiresAt, frequency })) : [] } });
      } else if (input.action === "claim") {
        const candidate = list.find(row => row.id === input.id);
        if (!enabled || !candidate) return route.fulfill({ status: 409 });
        claims.push(candidate.title);
        await route.fulfill({ json: { token: candidate.id, leaseUntil: Date.now() + 10_000, candidate: { ...candidate,
          acknowledge: candidate.type === "urgent",
          content: { title: candidate.title, body: [{ kind: "paragraph", align: "left", lines: [[{ text: "Campaign body", bold: true }]] }],
            action: candidate.action ?? null, image: null } } } });
      } else {
        events.push([input.token, input.kind]);
        await route.fulfill({ status: 204 });
      }
    });
    const update = async () => {
      const updated = page.waitForResponse(response => response.url().endsWith("/api/communications")
        && response.request().postDataJSON().action === "list");
      await page.evaluate(() => window.dispatchEvent(new Event("goal-hint-communications")));
      await updated;
    };
    const popup = page.locator("[data-communication-dialog][open]");
    await page.goto(new URL("/campaigns", values.origin).href);
    const draft = page.getByRole("textbox", { name: "Draft slip name" });
    await draft.fill("Continue tomorrow");
    await page.getByRole("button", { name: "Start protected operation" }).click();
    await page.getByRole("button", { name: "Open filters" }).click();
    const urgent = item("urgent", "urgent", "Verify this alert");
    const ordinary = item("announcement", "normal", "News item");
    const ad = item("advertisement", "low", "Supporter message", { action: { label: "Open sponsor", url: "https://example.test/sponsor" } });
    const secondAd = item("advertisement", "low", "Second sponsor", { deadline: Date.now() + 40_000 });
    list = [secondAd, ordinary, ad, urgent, item("urgent", "urgent", "Obsolete", { expiresAt: Date.now() - 1 })];
    await update();
    assert.equal(await popup.count(), 0);
    await page.getByRole("button", { name: "Close filters", exact: true }).click();
    assert.equal(await popup.count(), 0);
    await page.getByRole("button", { name: "End protected operation" }).click();
    await popup.getByRole("heading", { name: urgent.title }).waitFor();
    assert.equal(await popup.count(), 1);
    assert.equal(await popup.locator("strong").textContent(), "Campaign body");
    await popup.getByRole("button", { name: "Acknowledge" }).click();
    await popup.getByRole("heading", { name: ordinary.title }).waitFor();
    await page.keyboard.press("Escape");
    await popup.getByRole("heading", { name: /Supporter message/ }).waitFor();
    assert.equal(await popup.locator("small").textContent(), "Advertisement");
    const windowOpened = context.waitForEvent("page");
    await popup.getByRole("link", { name: "Open sponsor" }).click();
    const external = await windowOpened;
    await external.waitForURL("https://example.test/sponsor");
    await external.close();
    assert.equal(await draft.inputValue(), "Continue tomorrow");
    assert.match(page.url(), /\/campaigns$/u);
    await update();
    assert.deepEqual(claims, [urgent.title, ordinary.title, ad.title]);
    for (const [campaign, kind] of [[urgent, "acknowledge"], [ordinary, "dismiss"], [ad, "click"]]) {
      assert.equal(events.filter(([token, event]) => token === campaign.id && event === "impression").length, 1);
      assert.equal(events.filter(([token, event]) => token === campaign.id && event === kind).length, 1);
    }
    enabled = false;
    list = [item("urgent", "urgent", "Globally disabled")];
    await update();
    assert.equal(await popup.count(), 0);
    assert.deepEqual(errors, []);
    console.log("Communications verified at " + width + "px in " + colorScheme);
    await context.close();
  }
} finally { await browser.close(); }
