/** Verify audience-specific slip presentation against the isolated slips fixture. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const stats = { total: 2, won: 0, lost: 0, pending: 2, void: 0, cancelled: 0 };
const tipster = {
  source: "tipster", code: "TS123", tipsterNickname: "Sample Tipster with a deliberately long nickname for mobile truncation", tipsterCode: "AB1234",
  joinedAt: "2026-10-13T08:00:00Z", publishedAt: "2026-10-13T08:00:00Z", kickoffAt: Date.parse("2026-10-13T12:00:00Z"), priceUgx: 5000,
  totalOdds: 3.25, averageProbability: 0.82, selectionCount: 4, status: "pending",
  performance: { published: 10, won: 5, settledCount: 8, winRate: 62, rating: 7 },
  locked: true, purchaseRequired: true, paymentStatus: null, own: false, shareable: true, canManageCodes: false,
};
const selection = { fixtureId: "fixture-1", kickoffAt: Date.parse("2026-10-13T12:00:00Z"),
  homeTeam: { id: "home", name: "Home" }, awayTeam: { id: "away", name: "Away" },
  competition: { id: "league", name: "League", country: "UG" }, family: "match-result", selection: "home-win", odds: "1.50", probability: 0.8 };
const bookmaker = { id: "book", name: "A Very Long Bookmaker Name That Must Be Truncated In The Dialog", shortName: "AB", logoUrl: null, code: "CODE123" };

export async function verifySlipAudiences(browser, origin, route = "/tipster-feed") {
  const scenarios = [
    { name: "guest", guest: true, compact: true },
    { name: "unsubscribed ordinary", activeUntil: null, status: "not_applied", profile: null, compact: true },
    { name: "subscriber", activeUntil: "2099-01-01T00:00:00.000Z", status: "not_applied", profile: null, compact: true, subscribed: true },
    { name: "tipster", activeUntil: null, status: "approved", profile: { id: "profile" }, compact: true, tipster: true },
    { name: "administrator", activeUntil: null, status: "not_applied", profile: null, admin: true, compact: true },
    { name: "profile with restricted status", activeUntil: null, status: "suspended", profile: { id: "profile" } },
    { name: "subscription unavailable", status: "not_applied", profile: null },
  ];
  for (const scenario of scenarios) {
    if (process.env.GOAL_HINT_AUDIENCE && process.env.GOAL_HINT_AUDIENCE !== scenario.name) continue;
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      // Exercise the browser fallback without opening a system share sheet.
      await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
      await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
        value: { writeText: async value => { window.__copiedBookingCode = value; } } }));
      await page.route("**/api/account/session", route => route.fulfill({ json: {
        phone: scenario.guest ? null : "+256700000123", administrator: scenario.admin === true,
        subscription: scenario.activeUntil === undefined ? null : { activeUntil: scenario.activeUntil, paymentPending: false, canSubscribe: true },
      } }));
      await page.route("**/api/account/tipster?scope=application", route => route.fulfill({ json: {
        application: { status: scenario.status }, profile: scenario.profile,
      } }));
      let copyOptionRequests = 0;
      let savedCodes = null;
      const viewerCanAccess = !!(scenario.subscribed || scenario.tipster || scenario.admin);
      const otherTipster = { ...tipster, locked: !viewerCanAccess, purchaseRequired: !viewerCanAccess,
        canManageCodes: !!scenario.admin, codeCount: viewerCanAccess ? 1 : null, codes: viewerCanAccess ? [bookmaker] : null };
      const ownTipster = { ...otherTipster, code: "OWN123", tipsterCode: "ME1234", tipsterNickname: "My Tipster with a deliberately long nickname for mobile truncation",
        own: true, canManageCodes: true,
        selections: [{ fixtureId: "fixture-1", homeTeam: "Home", awayTeam: "Away", competition: "League", competitionCountry: "UG",
          marketFamily: "match-result", outcome: "home-win", oddsDecimal: "1.50", kickoffAt: "2026-10-13T12:00:00.000Z", probability: 0.88 }] };
      await page.route("**/api/tipster-slips/TS123", route => route.fulfill({ json: { ...otherTipster, selections: ownTipster.selections } }));
      await page.route("**/api/tipster-slips/OWN123", route => route.fulfill({ json: ownTipster }));
      await page.route("**/api/account/tipster", route => {
        savedCodes = route.request().postDataJSON();
        return route.fulfill({ json: { codes: [] } });
      });
      await page.route("**/api/admin/bookmakers", route => {
        savedCodes = route.request().postDataJSON();
        return route.fulfill({ json: { codes: [] } });
      });
      await page.route("**/api/bookmakers/options?q=*", route => route.fulfill({ json: { items: [{ ...bookmaker, code: undefined }], generationEnabled: false } }));
      await page.route("**/api/bookmakers/options?purpose=slip-copy*", route => {
        copyOptionRequests++;
        const ownerCode = new URL(route.request().url()).searchParams.get("slip");
        return route.fulfill(scenario.admin || scenario.tipster && ownerCode === "OWN123" ? { json: { items: [{ ...bookmaker, key: "betpawa", countries: ["UG"], global: false }] } }
          : { status: 403, json: { message: "Administrator access is required." } });
      });
      await page.route("**/api/tipster-slips?*", route => route.fulfill({ json: {
        today: "2026-10-13", leagues: [], slips: [otherTipster, ...(scenario.tipster ? [ownTipster] : [])], statistics: stats, nextCursor: null, signedIn: !scenario.guest,
      } }));
      await page.route("**/api/best-slips/bookmaker-codes?*", route => route.fulfill({ json: route.request().url().includes("slip=")
        ? { codes: [bookmaker], verifiedSelections: true } : { counts: { sample: 1 }, admin: scenario.admin === true } }));
      await page.route("**/api/best-slips?*", route => route.fulfill({ json: {
        day: "2026-10-13", slips: [{ id: "sample", rank: 1, totalOdds: "2.14", averageProbability: 0.85,
          matchCount: 5, outcome: "pending", bookingCountry: "UG", preview: [],
          ...(viewerCanAccess && { slip: { id: "sample", totalOdds: "2.14", averageProbability: 0.85, selections: [selection] } }) }],
        statistics: stats, access: { signedIn: !scenario.guest }, entitled: viewerCanAccess, browse: { hasMore: false, query: { page: 1 }, wonFirst: true },
      } }));
      const sessionReady = page.waitForResponse(response => new URL(response.url()).pathname === "/api/account/session" && response.ok());
      const roleReady = scenario.guest || scenario.admin ? Promise.resolve() : page.waitForResponse(response =>
        response.url().includes("/api/account/tipster?scope=application") && response.ok());
      await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
      await Promise.all([sessionReady, roleReady]);
      await page.waitForSelector("[data-tipster-slip-header]");
      if (scenario.subscribed) await page.getByRole("button", { name: "Copy Booking Codes" }).first().waitFor();
      else if (scenario.tipster || scenario.admin) await page.getByRole("button", { name: "Manage Booking Codes" }).first().waitFor();
      else if (scenario.compact && !scenario.guest) await page.waitForSelector("[data-slip-primary]");
      else await page.waitForTimeout(500);
      for (const width of [320, 390, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        for (const theme of ["light", "dark"]) {
          const toggle = page.getByRole("button", { name: theme === "dark" ? "Switch to dark theme" : "Switch to light theme" }).locator("visible=true").first();
          if (await toggle.count()) await toggle.click();
          const state = await page.evaluate(() => {
            const headers = [...document.querySelectorAll("[data-tipster-slip-header]")];
            const goal = headers.find(header => header.querySelector("[data-slip-source-identity]")?.textContent?.includes("Goal Hint"));
            const author = headers.find(header => header !== goal);
            const access = goal?.closest("[data-compact-slip]")?.querySelector("[data-unlock-button]");
            const share = goal?.querySelector("[data-share-slip]");
            return { compact: goal?.hasAttribute("data-guest-header"), goalPerformance: !!goal?.querySelector("[data-tipster-performance]"),
              authorPerformance: !!author?.querySelector("[data-tipster-performance]"), label: access?.textContent,
              href: access?.getAttribute("href"), accessHeight: access?.getBoundingClientRect().height, shareHeight: share?.getBoundingClientRect().height,
              filterLabel: getComputedStyle(document.querySelector("[data-search-filters] span")).display,
              overflow: document.documentElement.scrollWidth > innerWidth, headerOverflow: goal.scrollWidth > goal.clientWidth,
              copySlip: document.querySelectorAll('[title="Copy this slip for the Manage Bet Codes AI Editor"]').length,
              tipsterNames: [...document.querySelectorAll('[data-tipster-code]')].map(id => ({ text: id.textContent,
                overflow: getComputedStyle(id).overflow, width: id.clientWidth, contentWidth: id.scrollWidth,
                nicknameOverflow: getComputedStyle(id.parentElement.querySelector('[data-tipster-nickname]')).textOverflow })),
              outlinedActions: [...document.querySelectorAll('[data-slip-ai-copy], button')].filter(button =>
                button.matches('[data-slip-ai-copy]') || button.textContent.trim() === 'Manage Booking Codes').map(button => {
                  const style = getComputedStyle(button); return [style.borderTopWidth, style.borderTopStyle];
                }) };
          });
          const label = `${scenario.name}, ${width}px, ${theme}`;
          assert.equal(state.compact, scenario.compact === true, label);
          assert.equal(state.overflow || state.headerOverflow, false, label);
          assert.equal(state.filterLabel === "none", width < 1024, label);
          assert.equal(state.copySlip > 0, !!(scenario.admin || scenario.tipster), label);
          for (const identity of state.tipsterNames) {
            assert.match(identity.text, /^(?:AB|ME)\d{4}$/u, label);
            assert.ok(identity.width >= identity.contentWidth, `${label}: complete Tipster ID remains visible`);
            assert.equal(identity.nicknameOverflow, "ellipsis", `${label}: nickname is the truncating identity field`);
          }
          if (scenario.admin || scenario.tipster) {
            assert.ok(state.outlinedActions.length > 0, `${label}: expected Copy Slip or Manage Booking Codes action`);
            assert.ok(state.outlinedActions.every(([width, style]) => width === "1px" && style === "solid"),
              `${label}: Copy Slip and Manage Booking Codes have visible borders ${JSON.stringify(state.outlinedActions)}`);
          }
          assert.equal(await page.locator('[data-slip-key="TS123"] [data-slip-kickoff-at]').getAttribute("datetime"), "2026-10-13T12:00:00.000Z", label);
          const card = page.locator('[data-slip-key="TS123"]');
          const share = card.locator("[data-share-slip]");
          const toggleSlip = card.locator("button[aria-expanded]:not([data-share-slip])");
          const frame = button => button.evaluate(element => {
            const style = getComputedStyle(element);
            return [style.width, style.height, style.borderTopWidth, style.borderTopStyle, style.borderRadius];
          });
          const shareFrame = await frame(share);
          assert.deepEqual(shareFrame.slice(2, 4), ["1px", "solid"], label);
          if (viewerCanAccess) {
            assert.deepEqual(await frame(toggleSlip), shareFrame, label);
            const initial = await toggleSlip.getAttribute("aria-expanded");
            await share.click();
            await page.locator("dialog:modal").waitFor();
            assert.equal(await toggleSlip.getAttribute("aria-expanded"), initial, label);
            await page.keyboard.press("Escape");
            await page.locator("dialog:modal").waitFor({ state: "hidden" });
            await page.waitForFunction(element => document.activeElement === element, await share.elementHandle());
            await toggleSlip.press("Enter");
            assert.notEqual(await toggleSlip.getAttribute("aria-expanded"), initial, label);
            assert.equal(await page.locator("dialog:modal").count(), 0, label);
            assert.deepEqual(await frame(toggleSlip), shareFrame, label);
            await card.locator("[data-slip-selection]").first().waitFor();
            await toggleSlip.press("Space");
            await card.locator(`button[aria-expanded="${initial}"]:not([data-share-slip])`).waitFor();
          } else assert.equal(await toggleSlip.count(), 0, label);
          if (scenario.tipster) {
            await page.locator('[data-slip-key="OWN123"]').getByRole("button", { name: /^(?:Copy Slip|Slip copied)$/u }).click();
            const ownerPicker = page.getByRole("dialog", { name: "Copy slip for AI Editor" });
            await ownerPicker.getByRole("button", { name: "Copy Slip", exact: true }).click();
            await ownerPicker.waitFor({ state: "hidden" });
            assert.match(await page.evaluate(() => window.__copiedBookingCode), /Home/u, label);
            assert.equal(await page.locator('[data-slip-key="TS123"]').getByRole("button", { name: "Copy Slip", exact: true }).count(), 0, label);
          }
          if (scenario.compact) {
            if (!viewerCanAccess) {
              assert.match(state.label, scenario.guest ? /Log in or register to unlock/u : /Subscribe to unlock all slips/u, label);
              assert.match(state.href, scenario.guest ? /^\/en\/account\?/u : /^\/en\/subscribe\?/u, label);
            }
            if (width < 1024) {
              assert.equal(state.goalPerformance, false, label);
              assert.equal(state.authorPerformance, true, label);
              if (!viewerCanAccess) assert.equal(state.accessHeight, 40, label);
            } else if (!viewerCanAccess) assert.equal(state.accessHeight, state.shareHeight, label);
          } else if (width < 1024) assert.equal(state.goalPerformance, true, label);
          if (scenario.subscribed) {
            const button = page.getByRole("button", { name: "Copy Booking Codes" }).first();
            if (width < 1024) {
              const bounds = await button.evaluate(element => { const parent = element.parentElement, style = getComputedStyle(parent);
                return { button: element.getBoundingClientRect().width, parent: parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) }; });
              assert.ok(Math.abs(bounds.button - bounds.parent) < 1, label);
            }
            await button.click();
            const dialog = page.getByRole("dialog", { name: "Booking Codes" });
            await dialog.waitFor();
            const details = await dialog.evaluate(element => {
              const body = element.querySelector("[data-criteria-dialog-body]"), header = element.querySelector("header"), footer = element.querySelector("footer"), name = element.querySelector("[data-booking-entry] strong");
              const copy = element.querySelector('[aria-label^="Copy "]'), logo = element.querySelector('li > span');
              return { text: element.querySelector("[data-booking-entry]")?.textContent, nowrap: getComputedStyle(body).whiteSpace,
                background: getComputedStyle(body).backgroundColor, headerBackground: getComputedStyle(header).backgroundColor,
                footerBackground: getComputedStyle(footer).backgroundColor, copyHeight: copy.getBoundingClientRect().height, logoHeight: logo.getBoundingClientRect().height,
                overflow: body.scrollWidth > body.clientWidth, ellipsis: getComputedStyle(name).textOverflow,
                truncated: name.scrollWidth > name.clientWidth, fullName: name.getAttribute("title") };
            });
            assert.match(details.text, /^CODE123 - A Very Long Bookmaker Name/u, label);
            assert.equal(details.nowrap, "normal", label);
            assert.notEqual(details.background, details.headerBackground, label);
            assert.equal(details.footerBackground, details.headerBackground, label);
            assert.equal(details.copyHeight, details.logoHeight, label);
            assert.equal(details.overflow, false, label);
            assert.equal(details.ellipsis, "ellipsis", label);
            assert.equal(details.truncated, true, label);
            assert.equal(details.fullName, bookmaker.name, label);
            await dialog.getByRole("button", { name: `Copy ${bookmaker.name} booking code` }).click();
            assert.equal(await page.evaluate(() => window.__copiedBookingCode), "CODE123", label);
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            await page.waitForFunction(element => document.activeElement === element, await button.elementHandle());
          }
          if (scenario.tipster || scenario.admin) {
            const otherCard = page.locator("[data-compact-slip]").filter({ has: page.locator("[data-slip-source-identity]").filter({ hasText: "Sample Tipster" }) });
            const ownCard = page.locator("[data-compact-slip]").filter({ has: page.locator("[data-slip-source-identity]").filter({ hasText: "My Tipster" }) });
            await otherCard.getByRole("button", { name: scenario.admin ? "Manage Booking Codes" : "Copy Booking Codes" }).waitFor();
            if (scenario.tipster) {
              assert.equal(await otherCard.getByRole("button", { name: "Manage Booking Codes" }).count(), 0, label);
              await ownCard.getByRole("button", { name: "Manage Booking Codes" }).waitFor();
            }
            const button = page.getByRole("button", { name: "Manage Booking Codes" }).first();
            if (width < 1024 && scenario.admin) {
              for (const action of await page.getByRole("button", { name: "Manage Booking Codes" }).all()) {
                const geometry = await action.evaluate(element => {
                  const container = element.closest("[data-wide-booking]"), copy = container.querySelector("[data-slip-ai-copy]");
                  const outer = container.getBoundingClientRect(), a = element.getBoundingClientRect(), b = copy.getBoundingClientRect();
                  const text = document.createRange(); text.selectNodeContents(element);
                  return { label: copy.textContent.trim(), start: Math.min(a.left, b.left) - outer.left,
                    end: outer.right - Math.max(a.right, b.right), booking: a.width, copy: b.width,
                    textLines: text.getClientRects().length };
                });
                assert.match(geometry.label, /Copy Slip/u, label);
                assert.ok(geometry.start < 1 && geometry.end < 1 && geometry.booking > geometry.copy, `${label}: ${JSON.stringify(geometry)}`);
                assert.equal(geometry.textLines, 1, `${label}: booking label should fit on one line`);
              }
            }
            await button.click();
            const dialog = page.locator("dialog[open]").last();
            await dialog.waitFor();
            assert.equal(await dialog.evaluate(element => {
              const body = element.querySelector("[data-criteria-dialog-body]");
              return body.scrollWidth > body.clientWidth;
            }), false, label);
            const codeCopy = dialog.getByRole("button", { name: `Copy ${bookmaker.name} booking code` });
            await codeCopy.focus();
            await page.keyboard.press("Enter");
            assert.equal(await page.evaluate(() => window.__copiedBookingCode), "CODE123", label);
            await dialog.getByRole("button", { name: "Edit", exact: true }).click();
            await dialog.getByLabel("Booking code").fill("UPDATED123");
            await dialog.getByRole("button", { name: "Update Booking Code" }).click();
            page.once("dialog", confirmation => confirmation.accept());
            await dialog.getByRole("button", { name: `Remove ${bookmaker.name} booking code` }).click();
            assert.equal(await dialog.locator("[data-booking-entry]").count(), 0, label);
            await dialog.getByRole("button", { name: "Add Booking Code", exact: true }).click();
            await dialog.getByRole("button", { name: "Select", exact: true }).click();
            await dialog.getByLabel("Booking code").fill("UPDATED123");
            await dialog.getByRole("button", { name: "Add Booking Code", exact: true }).click();
            await dialog.getByRole("button", { name: "Done" }).click();
            await dialog.waitFor({ state: "hidden" });
            assert.deepEqual(savedCodes.codes, [{ bookmakerId: bookmaker.id, code: "UPDATED123" }], label);
            assert.equal("selections" in savedCodes, false, label);
            assert.equal("slip" in savedCodes, false, label);
            try { await page.waitForFunction(element => document.activeElement === element, await button.elementHandle(), { timeout: 5000 }); }
            catch {
              throw new Error(`${label}: focus after save ${JSON.stringify(await page.evaluate(() => ({ tag: document.activeElement?.tagName,
                text: document.activeElement?.textContent?.trim(), html: document.activeElement?.outerHTML.slice(0, 400) })))}`);
            }
          }
        }
      }
      if (scenario.admin) {
        const systemCard = page.locator('[data-compact-slip]').filter({ has: page.locator('[data-slip-source-identity]').filter({ hasText: "Goal Hint" }) });
        await systemCard.getByRole("button", { name: "Expand slip" }).click();
        await systemCard.locator("[data-slip-selections]").waitFor();
        assert.equal(await systemCard.locator("[data-slip-selections]").getByRole("button", { name: /change|edit|remove/i }).count(), 0);
        await systemCard.getByRole("button", { name: "Manage Booking Codes" }).click();
        const codesDialog = page.locator("dialog[open]").last();
        await codesDialog.getByRole("button", { name: `Copy ${bookmaker.name} booking code` }).click();
        assert.equal(await page.evaluate(() => window.__copiedBookingCode), "CODE123");
        await codesDialog.getByRole("button", { name: "Edit", exact: true }).click();
        await codesDialog.getByLabel("Booking code").fill("SYSTEM123");
        await codesDialog.getByRole("button", { name: "Update Booking Code" }).click();
        await codesDialog.getByRole("button", { name: "Done" }).click();
        await codesDialog.waitFor({ state: "hidden" });
        assert.deepEqual(savedCodes, { action: "goal-hint-codes", slipId: "sample", codes: [{ bookmakerId: bookmaker.id, code: "SYSTEM123" }] });
        await systemCard.locator('[title="Copy this slip for the Manage Bet Codes AI Editor"]').click();
        const picker = page.getByRole("dialog", { name: "Copy slip for AI Editor" });
        await picker.getByRole("button", { name: "Copy Slip", exact: true }).click();
        await picker.waitFor({ state: "hidden" });
        assert.match(await page.evaluate(() => window.__copiedBookingCode), /Home/u, scenario.name);
        assert.ok(copyOptionRequests >= 2, "administrator permission is rechecked before copying");
      } else assert.equal(copyOptionRequests > 0, scenario.tipster === true, scenario.name);
      console.log(`Passed slip audience: ${scenario.name}`);
    } finally { await context.close(); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [origin, playwrightPath, route] = process.argv.slice(2);
  if (!origin || !playwrightPath) throw new Error("Supply the fixture origin and absolute Playwright module path.");
  const { chromium } = await import(pathToFileURL(playwrightPath).href);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await verifySlipAudiences(browser, origin, route); } finally { await browser.close(); }
}
