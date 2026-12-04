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

function copyGeometry(button) {
  const { width, height, left, top } = button.getBoundingClientRect();
  const card = button.closest("[data-fixture-id]").getBoundingClientRect();
  return { width, height, x: left - card.left, y: top - card.top };
}

async function verifyTeamCopy(page, compact) {
  const card = id => page.locator(`[data-fixture-id="${id}"]`);
  const side = (row, team) => row.locator(compact ? `[data-team-side="${team}"]` : `[data-${team}]`);
  const name = compact ? "[data-team-name]" : "[data-ellipsis-text]";
  const link = compact ? "[data-match-open]" : "[data-row-analysis]";
  const normal = card("feed-live");
  const long = card("phone-long-pick");
  const locked = card("feed-gated");
  const initialUrl = page.url();
  assert.equal(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), compact);
  for (const row of [normal, long, locked]) assert.equal(await row.locator("button[data-team-copy]").count(), 2);

  for (const team of ["home", "away"]) {
    const shortTeam = side(normal, team);
    await shortTeam.scrollIntoViewIfNeeded();
    const gap = await shortTeam.evaluate((element, { name, copyBeforeName }) => {
      const label = document.createRange();
      label.selectNodeContents(element.querySelector(name));
      const text = label.getBoundingClientRect();
      const copy = element.querySelector("button[data-team-copy] svg").getBoundingClientRect();
      return copyBeforeName ? text.left - copy.right : copy.left - text.right;
    }, { name, copyBeforeName: !compact && team === "home" });
    assert.ok(gap >= -1 && gap <= 8, `${team}: copy button sits directly beside the name (gap ${gap}px)`);

    const longTeam = side(long, team);
    const text = longTeam.locator(name);
    await longTeam.scrollIntoViewIfNeeded();
    const fullName = await longTeam.locator(compact ? `${name} [data-mobile-only]` : name).textContent();
    assert.ok(await text.evaluate(element => element.scrollWidth > element.clientWidth), `${team}: long name is clipped on screen`);
    const copy = longTeam.getByRole("button", { name: `Copy ${fullName}`, exact: true });
    await copy.scrollIntoViewIfNeeded();
    const buttonBounds = await copy.evaluate(copyGeometry);
    if (compact) {
      const reachable = await copy.evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const centerX = x + width / 2, centerY = y + height / 2;
        return [[centerX - 21, centerY], [centerX + 21, centerY], [centerX, centerY - 21], [centerX, centerY + 21]]
          .every(([left, top]) => document.elementFromPoint(left, top)?.closest("button") === button);
      });
      assert.ok(reachable, `${team}: the icon has a 44px effective touch target`);
    }
    if (team === "home") await copy.click();
    else {
      await copy.press("Space");
      assert.ok(await copy.evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
    }
    await longTeam.locator('button[data-team-copy][data-copy-state="copied"]').waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), fullName);
    assert.deepEqual(await copy.evaluate(copyGeometry), buttonBounds, "Copy confirmation retains the button's position and size");
    assert.equal(page.url(), initialUrl, "Copying a team name leaves the match card page open");
  }

  await locked.scrollIntoViewIfNeeded();
  const lockedHome = side(locked, "home");
  const lockedName = await lockedHome.locator(compact ? `${name} [data-mobile-only]` : name).textContent();
  const lockedCopy = lockedHome.getByRole("button", { name: `Copy ${lockedName}`, exact: true });
  await lockedCopy.click();
  await lockedHome.locator('button[data-team-copy][data-copy-state="copied"]').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), lockedName);
  assert.equal(page.url(), initialUrl, "Copying a public team name leaves the locked match card page open");
  const unlock = locked.locator("a[data-unlock-card]");
  const unlockTarget = new URL(await unlock.getAttribute("href"), fixture);
  assert.equal(unlockTarget.pathname, "/en/account");
  assert.equal(unlockTarget.searchParams.get("view"), "login");
  const lockedBounds = await locked.boundingBox();
  await page.mouse.click(lockedBounds.x + 4, lockedBounds.y + 4);
  await page.waitForURL(unlockTarget.href);
  await page.goBack();

  const analysis = normal.locator(link);
  const target = "/en/matches/feed-live/example-home-v-away";
  assert.equal(await analysis.getAttribute("href"), target);
  await analysis.press("Enter");
  await page.waitForURL(new URL(target, fixture).href);
}

async function verifyMatchCopy(page, compact) {
  const competition = compact ? "[data-mobile-league-copy]" : "[data-row-league]";
  const kickoff = compact ? "[data-mobile-kickoff]" : "[data-row-kickoff-copy]";
  const unknownKickoff = compact ? kickoff : "[data-row-date][data-kickoff-unknown]";
  const usual = "Example Home FC vs Example Away FC Synthetic league";
  const initialUrl = page.url();
  const cases = [
    ["feed-local-priced-fallback", competition,
      "Example Home FC vs Example Away FC Bosnia and Herzegovina Synthetic International Association Championship of Metropolitan Football Clubs"],
    ["phone-team-total", competition, usual],
    ["phone-provider-double-chance", kickoff, usual],
    ["feed-gated", competition, usual],
    ["phone-copy-missing-competition", unknownKickoff, "Example Home FC vs Example Away FC"],
  ];
  for (const [id, selector, expected] of cases) {
    const row = page.locator(`[data-fixture-id="${id}"]`);
    const copy = row.locator(`${selector} > button[data-match-copy]`);
    assert.equal(await row.getByRole("button", { name: "Copy match", exact: true }).count(), 1, id);
    await copy.scrollIntoViewIfNeeded();
    assert.ok(await copy.isVisible(), id);

    const controls = await row.locator("button:is([data-team-copy], [data-match-copy])").evaluateAll(buttons =>
      buttons.map(button => {
        const svg = button.querySelector("svg");
        const { width, height } = svg.getBoundingClientRect();
        const { backgroundColor, margin, padding } = getComputedStyle(button);
        return { markup: svg.innerHTML, width, height, backgroundColor, margin, padding };
      }));
    assert.equal(controls.length, 3, id);
    for (const control of controls) {
      assert.deepEqual(control, { markup: controls[0].markup, width: 16, height: 16,
        backgroundColor: "rgba(0, 0, 0, 0)", margin: "0px", padding: "0px" }, id);
    }
    const buttonBounds = await copy.evaluate(copyGeometry);
    assert.equal(buttonBounds.width, 16, id);
    assert.equal(buttonBounds.height, 16, id);

    if (!compact) {
      await copy.hover();
      assert.equal(await copy.evaluate(button => getComputedStyle(button).backgroundColor), "rgba(0, 0, 0, 0)", id);
    }
    if (id === "phone-provider-double-chance") await copy.press("Enter");
    else await copy.click();
    await row.locator('button[data-match-copy][data-copy-state="copied"]').waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected, id);
    assert.deepEqual(await copy.evaluate(copyGeometry), buttonBounds, id);
    assert.equal(page.url(), initialUrl, `${id}: copying the match leaves the Matches page open`);
  }
  const missing = page.locator('[data-fixture-id="phone-copy-missing-away"]');
  assert.equal(await missing.locator("button[data-match-copy]").count(), 0);
  assert.equal(await missing.locator("button[data-team-copy]").count(), 1);
}

try {
  const profiles = ["light", "dark"].flatMap(colorScheme => [true, false].map(compact => ({ colorScheme, compact })));
  for (const { colorScheme, compact } of profiles) {
    const page = await browser.newPage({ colorScheme, isMobile: compact, hasTouch: compact, serviceWorkers: "block",
      permissions: ["clipboard-read", "clipboard-write"] });
    try {
      for (const width of compact ? [320, 360, 390] : [1024, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(fixture.href);
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, colorScheme);
        await page.evaluate(() => document.fonts.ready);
        const example = id => page.locator(`[data-fixture-id="phone-${id}"]`);
        if (!compact) {
          await page.locator('[data-fixture-id="phone-team-total"][data-desktop-row] [data-match-pick-odd]').waitFor();
          assert.notEqual(await example("team-total").getAttribute("data-desktop-row"), null);
          await verifyMatchCopy(page, false);
          console.log(`PASS ${colorScheme}/${width}: the competition or kickoff icon copies the complete match`);
          if (width === 1440) {
            await verifyTeamCopy(page, false);
            console.log(`PASS ${colorScheme}/${width}: both team names copy independently of the match details link`);
          } else {
            assert.equal(await example("team-total").locator("button[data-team-copy]:visible").count(), 2);
            console.log(`PASS ${colorScheme}/${width}: both team copy controls are visible at the desktop breakpoint`);
          }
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
        if (width === 320) {
          await verifyMatchCopy(page, true);
          console.log(`PASS ${colorScheme}/${width}: the competition or kickoff icon copies the complete match`);
          await verifyTeamCopy(page, true);
          console.log(`PASS ${colorScheme}/${width}: both team names copy independently of the match details link`);
        }
      }
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
