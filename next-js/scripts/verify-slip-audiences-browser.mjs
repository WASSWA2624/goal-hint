/** Verify audience-specific slip presentation against the isolated slips fixture. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const stats = { total: 2, won: 0, lost: 0, pending: 2, void: 0, cancelled: 0 };
const tipster = {
  source: "tipster", code: "TS123", tipsterNickname: "Sample Tipster", tipsterCode: "AB1234",
  joinedAt: "2026-10-13T08:00:00Z", publishedAt: "2026-10-13T08:00:00Z", priceUgx: 5000,
  totalOdds: 3.25, averageProbability: 0.82, selectionCount: 4, status: "pending",
  performance: { published: 10, won: 5, settledCount: 8, winRate: 62, rating: 7 },
  locked: true, purchaseRequired: true, paymentStatus: null, own: false, shareable: true, canManageCodes: false,
};

export async function verifySlipAudiences(browser, origin) {
  const scenarios = [
    { name: "guest", guest: true, compact: true },
    { name: "unsubscribed ordinary", activeUntil: null, status: "not_applied", profile: null, compact: true },
    { name: "subscriber", activeUntil: "2099-01-01T00:00:00.000Z", status: "not_applied", profile: null },
    { name: "tipster", activeUntil: null, status: "approved", profile: { id: "profile" } },
    { name: "administrator", activeUntil: null, status: "not_applied", profile: null, admin: true },
    { name: "profile with restricted status", activeUntil: null, status: "suspended", profile: { id: "profile" } },
    { name: "subscription unavailable", status: "not_applied", profile: null },
  ];
  for (const scenario of scenarios) {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await page.route("**/api/account/session", route => route.fulfill({ json: {
        phone: scenario.guest ? null : "+256700000123", administrator: scenario.admin === true,
        subscription: scenario.activeUntil === undefined ? null : { activeUntil: scenario.activeUntil, paymentPending: false, canSubscribe: true },
      } }));
      await page.route("**/api/account/tipster?scope=application", route => route.fulfill({ json: {
        application: { status: scenario.status }, profile: scenario.profile,
      } }));
      await page.route("**/api/tipster-slips?*", route => route.fulfill({ json: {
        today: "2026-10-13", leagues: [], slips: [tipster], statistics: stats, nextCursor: null, signedIn: !scenario.guest,
      } }));
      await page.route("**/api/best-slips?*", route => route.fulfill({ json: {
        day: "2026-10-13", slips: [{ id: "sample", rank: 1, totalOdds: "2.14", averageProbability: 0.85,
          matchCount: 5, outcome: "pending", bookingCountry: "UG", preview: [] }],
        statistics: stats, access: { signedIn: !scenario.guest }, entitled: false, browse: { hasMore: false, query: { page: 1 }, wonFirst: true },
      } }));
      const sessionReady = page.waitForResponse(response => new URL(response.url()).pathname === "/api/account/session" && response.ok());
      const roleReady = scenario.guest || scenario.admin ? Promise.resolve() : page.waitForResponse(response =>
        response.url().includes("/api/account/tipster?scope=application") && response.ok());
      await page.goto(`${origin}/tipster-feed`, { waitUntil: "domcontentloaded" });
      await Promise.all([sessionReady, roleReady]);
      await page.waitForSelector("[data-tipster-slip-header]");
      if (scenario.compact && !scenario.guest) await page.waitForSelector("[data-slip-primary]");
      else await page.waitForTimeout(500);
      for (const width of [390, 1440]) {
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
              overflow: document.documentElement.scrollWidth > innerWidth, headerOverflow: goal.scrollWidth > goal.clientWidth };
          });
          const label = `${scenario.name}, ${width}px, ${theme}`;
          assert.equal(state.compact, scenario.compact === true, label);
          assert.equal(state.overflow || state.headerOverflow, false, label);
          assert.equal(state.filterLabel === "none", width < 1024, label);
          if (scenario.compact) {
            assert.match(state.label, scenario.guest ? /Log in or register to unlock/u : /Subscribe to unlock all slips/u, label);
            assert.match(state.href, scenario.guest ? /^\/en\/account\?/u : /^\/en\/subscribe\?/u, label);
            if (width < 1024) {
              assert.equal(state.goalPerformance, false, label);
              assert.equal(state.authorPerformance, true, label);
              assert.equal(state.accessHeight, 40, label);
            } else assert.equal(state.accessHeight, state.shareHeight, label);
          } else if (width < 1024) assert.equal(state.goalPerformance, true, label);
        }
      }
      console.log(`Passed slip audience: ${scenario.name}`);
    } finally { await context.close(); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [origin, playwrightPath] = process.argv.slice(2);
  if (!origin || !playwrightPath) throw new Error("Supply the fixture origin and absolute Playwright module path.");
  const { chromium } = await import(pathToFileURL(playwrightPath).href);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try { await verifySlipAudiences(browser, origin); } finally { await browser.close(); }
}
