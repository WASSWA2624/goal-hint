import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [, , origin, modulePath] = process.argv;
const fixture = new URL("/feed", origin);
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(fixture.hostname));
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const browser = await chromium.launch({ channel: "chrome", headless: true });

function pickFacts(row) {
  const market = row.querySelector("[data-market-label]");
  const pick = row.querySelector("[data-pick-selection]");
  const probability = row.querySelector("[data-pick-probability]");
  const confidence = row.querySelector("[data-pick-confidence]");
  const odds = row.querySelector("[data-match-pick-odd]");
  const textBounds = (element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Array.from(range.getClientRects(), ({ top, right, bottom }) => ({ top, right, bottom }));
  };
  return {
    market: market.textContent, marketTitle: market.title, marketHidden: market.getAttribute("aria-hidden"),
    marketClipped: market.scrollWidth > market.clientWidth,
    marketEllipsis: getComputedStyle(market).textOverflow === "ellipsis",
    pick: pick.textContent, pickLines: textBounds(pick), pickOverflow: getComputedStyle(pick).overflowX,
    probability: probability.firstChild.textContent, probabilityLine: textBounds(probability)[0],
    confidence: confidence?.textContent, confidenceLabel: confidence?.getAttribute("aria-label"),
    odds: odds.textContent, oddsLine: textBounds(odds)[0], oddsRight: odds.getBoundingClientRect().right,
    rowRight: row.getBoundingClientRect().right,
  };
}

try {
  for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ colorScheme, serviceWorkers: "block" });
    try {
      for (const width of [320, 360, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(fixture.href);
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, colorScheme);
        await page.evaluate(() => document.fonts.ready);
        const example = id => page.locator(`[data-fixture-id="phone-${id}"]`);
        if (width === 1440) {
          await example("team-total").locator("[data-match-pick-odd]").waitFor();
          assert.notEqual(await example("team-total").getAttribute("data-desktop-row"), null);
          continue;
        }
        for (const [id, expected] of [
          ["team-total", ["Away team goals", "Under 2.5", "(93%)", "52", "Odd: 1.13"]],
          ["provider-double-chance", ["Double chance", "Draw Or Away", "(55%)", undefined, "Odd: 9.10"]],
        ]) {
          const facts = await example(id).locator("[data-phone-facts-aligned]").evaluate(pickFacts);
          const profile = `${colorScheme}/${width}/${id}`;
          assert.deepEqual([facts.market, facts.pick, facts.probability, facts.confidence, facts.odds], expected, profile);
          assert.equal(facts.marketTitle, facts.market, profile);
          assert.equal(facts.marketHidden, null, profile);
          assert.equal(facts.pickLines.length, 1, profile);
          assert.ok(Math.abs(facts.pickLines[0].top - facts.probabilityLine.top) <= 2, profile);
          assert.ok(facts.oddsLine.top < facts.probabilityLine.bottom && facts.probabilityLine.top < facts.oddsLine.bottom, profile);
          if (facts.confidence) assert.equal(facts.confidenceLabel, `Confidence ${facts.confidence}/100`, profile);
        }
        const long = await example("long-pick").locator("[data-phone-facts-aligned]").evaluate(pickFacts);
        assert.equal(long.marketTitle, "Match result and total goals");
        assert.equal(long.pick, "Home Win and Over 2.5 Match Goals and Under 4.5 Away Team Goals");
        assert.ok(long.pickLines.length > 1 && long.pickOverflow === "visible");
        assert.ok(long.marketClipped && long.marketEllipsis);
        assert.ok(long.pickLines.every(line => line.right <= long.rowRight) && long.oddsRight <= long.rowRight + 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        console.log(`PASS ${colorScheme}/${width}: grouped picks stay together and long selections wrap without overflow`);
      }
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
