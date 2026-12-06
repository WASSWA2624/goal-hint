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

function fullTouchTarget(button) {
  const { x, y, width, height } = button.getBoundingClientRect();
  const centerX = x + width / 2, centerY = y + height / 2;
  return [[centerX - 21, centerY], [centerX + 21, centerY], [centerX, centerY - 21], [centerX, centerY + 21]]
    .every(([left, top]) => document.elementFromPoint(left, top)?.closest("button") === button);
}

function copyIconHasHitTarget(button) {
  const { x, y, width, height } = button.querySelector("svg").getBoundingClientRect();
  return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button") === button;
}

function cardGeometry(card) {
  const frame = card.getBoundingClientRect();
  const bounds = (element, text = false) => {
    if (!element || !element.getClientRects().length) return null;
    const target = text ? document.createRange() : element;
    if (text) target.selectNodeContents(element.hasAttribute("data-pick-probability") ? element.firstChild : element);
    const { left, right, top, bottom } = target.getBoundingClientRect();
    return { left: left - frame.left, right: right - frame.left, top: top - frame.top, bottom: bottom - frame.top };
  };
  const find = selector => card.querySelector(selector);
  const score = side => {
    const element = find(`[data-score-${side}]`);
    const box = bounds(element);
    if (!box) return null;
    const { fontSize, fontWeight, color } = getComputedStyle(element);
    return { ...box, fontSize: parseFloat(fontSize), fontWeight: Number(fontWeight), color, text: element.textContent };
  };
  const price = find("[data-match-pick-odd]");
  let oddsColon = null;
  if (price?.firstChild && price.textContent.includes(":")) {
    const colon = price.textContent.indexOf(":");
    const range = document.createRange();
    range.setStart(price.firstChild, colon);
    range.setEnd(price.firstChild, colon + 1);
    oddsColon = range.getBoundingClientRect().right - frame.left;
  }
  const divider = card.parentElement.nextElementSibling;
  const dividerStyle = divider && getComputedStyle(divider);
  const facts = find("[data-mobile-prediction-row]");
  const factsLabels = facts && [...facts.querySelectorAll(
    "[data-market-label], [data-pick-label], [data-pick-probability], [data-match-pick-odd], [data-no-pick-label]",
  )].map(element => bounds(element, true)).filter(Boolean);
  return {
    header: bounds(find("[data-ledger-meta]")), status: bounds(find("[data-stack-result]")),
    headerText: find("[data-ledger-meta]")?.textContent, statusText: find("[data-stack-result]")?.textContent,
    leagueText: bounds(find("[data-league-name]"), true),
    homeText: bounds(find('[data-team-side="home"] [data-team-name] [data-mobile-only]'), true),
    awayText: bounds(find('[data-team-side="away"] [data-team-name] [data-mobile-only]'), true),
    homeCopy: bounds(find('[data-team-side="home"] [data-team-copy]')),
    homeCopyIcon: bounds(find('[data-team-side="home"] [data-team-copy] svg')),
    awayCopy: bounds(find('[data-team-side="away"] [data-team-copy]')),
    awayCopyIcon: bounds(find('[data-team-side="away"] [data-team-copy] svg')),
    rowGaps: [card, find("[data-ledger-meta]"), find("[data-mobile-teams]")].map(element => element && getComputedStyle(element).rowGap),
    facts: factsLabels?.length ? {
      top: Math.min(...factsLabels.map(({ top }) => top)),
      bottom: Math.max(...factsLabels.map(({ bottom }) => bottom)),
    } : null,
    factsText: facts?.textContent,
    divider: divider && divider.getBoundingClientRect().top - frame.top,
    dividerStyle: dividerStyle && [dividerStyle.borderBlockStartWidth, dividerStyle.borderBlockStartColor],
    width: frame.width, height: frame.height, homeScore: score("home"), awayScore: score("away"), oddsColon,
  };
}

function gapBetweenGroups(groups) {
  const [first, next] = groups.map(group => group.getBoundingClientRect());
  return next.top - first.bottom;
}

async function verifyStatusCards(page) {
  await page.addStyleTag({ content: "[data-match-list] > li { content-visibility: visible; }" });
  const examples = [
    ["layout-matches-priced", "live", "live-soft"], ["layout-matches-feed-halftime", "live", "accent-orange-soft"],
    ["layout-matches-feed-cancelled", "canceled", "accent-orange-soft"],
    ["layout-matches-feed-upcoming", "upcoming", "accent-blue-soft"],
    ["layout-matches-feed-overdue", "delayed", "outcome-pending-background"],
    ["feed-frozen-pending", "pending", "outcome-pending-background"],
    ["feed-missing-odds", "correct", "outcome-correct-background"],
    ["feed-frozen-lost", "incorrect", "outcome-incorrect-background"],
    ["feed-frozen-void", "void", "outcome-void-background"],
    ["layout-matches-feed-pen", "finished-penalties", "outcome-unavailable-background"],
  ];
  const measurements = await Promise.all(examples.map(async ([id, status, palette]) => {
    const card = page.locator(`[data-fixture-id="${id}"] [data-match-status="${status}"]`);
    return card.evaluate((badge, token) => {
      const styles = getComputedStyle(badge), swatch = new Option();
      swatch.style.backgroundColor = styles.getPropertyValue(`--gh-theme-color-${token}`).trim();
      return { width: badge.getBoundingClientRect().width, fill: styles.backgroundColor, expected: swatch.style.backgroundColor };
    }, palette);
  }));
  for (const [index, { width, fill, expected }] of measurements.entries()) {
    assert.ok(expected && fill === expected, `${examples[index][0]} uses its themed status fill`);
    assert.equal(width, 96, `${examples[index][0]} uses the shared status width`);
  }
}

async function verifyMatchesCardSpacing(page, phone) {
  // Use actual row heights when comparing offscreen divider positions.
  await page.addStyleTag({ content: "[data-layout-example] [data-match-list] > li { content-visibility: visible; }" });
  const groups = (layout, key) => page.locator(`[data-layout-example="${layout}"] [data-feed-group^="${key}"]`);
  const groupShape = element => ({ text: element.textContent, height: element.getBoundingClientRect().height,
    background: getComputedStyle(element).backgroundColor });
  assert.deepEqual(await groups("matches", "layout-").first().locator("[data-feed-group-header]").evaluate(groupShape),
    await groups("archive", "layout-").first().locator("[data-feed-group-header]").evaluate(groupShape));
  const archiveGap = await groups("archive", "layout-").evaluateAll(gapBetweenGroups);
  const kickoffGap = await groups("matches", "layout-").evaluateAll(gapBetweenGroups);
  assert.equal(kickoffGap, phone ? 32 : archiveGap, "Only phone Matches separates kickoff groups by 32px");
  assert.equal(await groups("matches", "league-").evaluateAll(gapBetweenGroups),
    await groups("archive", "league-").evaluateAll(gapBetweenGroups), "League grouping keeps the established separation");
  const phoneRowGaps = ["4px", "4px", "4px"];
  if (phone) {
    const leagueCard = page.locator('[data-fixture-id="layout-matches-league-first"]');
    await leagueCard.scrollIntoViewIfNeeded();
    assert.deepEqual((await leagueCard.evaluate(cardGeometry)).rowGaps, phoneRowGaps, "League cards use the shared phone row gaps");
  }
  let scoreColumn;
  let pricedGaps;
  for (const id of ["priced", "no-pick", "feed-halftime", "feed-pen", "feed-overdue", "feed-upcoming", "feed-cancelled", "feed-gated"]) {
    const measure = async layout => {
      const card = page.locator(`[data-fixture-id="layout-${layout}-${id}"]`);
      await card.scrollIntoViewIfNeeded();
      return card.evaluate(cardGeometry);
    };
    const before = await measure("archive"), after = await measure("matches");
    if (!phone) {
      assert.deepEqual(after, before, id);
      continue;
    }
    if (id === "no-pick") assert.equal(after.factsText, "No pick available");
    if (id === "priced" || id === "no-pick") {
      const card = page.locator(`[data-fixture-id="layout-matches-${id}"]`);
      for (const side of ["home", "away"]) {
        const button = card.locator(`[data-team-side="${side}"] [data-team-copy]`);
        await button.scrollIntoViewIfNeeded();
        assert.ok(await button.evaluate(fullTouchTarget), `${id}/${side}: the compact icon retains an effective 44px touch target`);
        assert.ok(await button.evaluate(copyIconHasHitTarget), `${id}/${side}: the visible icon activates its own button`);
      }
      const matchCopy = card.locator("[data-mobile-league-copy] > button[data-match-copy]");
      await matchCopy.scrollIntoViewIfNeeded();
      assert.ok(await matchCopy.evaluate(copyIconHasHitTarget), `${id}: the visible league icon activates the match copy button`);
    }
    if (id === "priced") assert.notEqual(after.oddsColon, null);
    assert.deepEqual(after.rowGaps, phoneRowGaps, `${id}: kickoff cards use the shared phone row gaps`);
    for (const key of ["status", "headerText", "statusText", "factsText", "dividerStyle", "width"]) {
      assert.deepEqual(after[key], before[key], `${id}: ${key} stays the same`);
    }
    const leagueGap = after.homeText.top - after.leagueText.bottom;
    assert.ok(leagueGap >= 3 && leagueGap <= 7, `${id}: the league sits directly above the home label (${leagueGap}px)`);
    const teamGap = after.awayText.top - after.homeText.bottom;
    assert.ok(teamGap >= 3 && teamGap <= 7, `${id}: the team labels are separated by ${teamGap}px`);
    assert.ok(after.homeCopyIcon.top >= after.homeCopy.top && after.homeCopyIcon.bottom <= after.homeCopy.bottom,
      `${id}: the raised home icon stays inside its copy target`);
    if (after.facts) {
      const factsGap = after.facts.top - after.awayText.bottom;
      assert.ok(factsGap >= 3 && factsGap <= 7, `${id}: facts follow the away label by ${factsGap}px`);
      assert.ok(after.facts.top >= after.awayCopyIcon.bottom, `${id}: facts clear the copy icon`);
      if (after.divider !== null) {
        const dividerGap = after.divider - after.facts.bottom;
        assert.ok(dividerGap >= 18 && dividerGap <= 24, `${id}: the facts leave ${dividerGap}px above the divider`);
        if (id === "priced") pricedGaps = { leagueGap, teamGap, factsGap, dividerGap, kickoffGap };
      }
    }
    for (const side of ["home", "away"]) {
      const copy = after[`${side}Copy`], oldCopy = before[`${side}Copy`];
      assert.equal(copy.right - copy.left, oldCopy.right - oldCopy.left, `${id}: copy width stays intact`);
      assert.equal(copy.bottom - copy.top, oldCopy.bottom - oldCopy.top, `${id}: copy height stays intact`);
      const score = after[`${side}Score`], oldScore = before[`${side}Score`];
      assert.equal(score?.text, oldScore?.text, `${id}: score value and visibility stay intact`);
      if (!score) continue;
      assert.equal(score.color, oldScore.color, `${id}: score color stays intact`);
      assert.ok(score.left >= copy.right && score.right < oldScore.right, `${id}: score shifts left with room for the copy control`);
      assert.ok(score.fontSize > oldScore.fontSize && score.fontWeight > oldScore.fontWeight, `${id}: scores grow slightly bolder and larger`);
      scoreColumn ??= score.right;
      assert.ok(Math.abs(scoreColumn - score.right) < 1, `${id}: all scores share one column`);
      if (after.oddsColon !== null) assert.ok(Math.abs(after.oddsColon - score.right) < 8, `${id}: scores align near the odds colon`);
    }
  }
  return pricedGaps;
}

async function verifyTeamCopy(page, compact) {
  const card = id => page.locator(`[data-fixture-id="${id}"]`);
  const side = (row, team) => row.locator(compact ? `[data-team-side="${team}"]` : `[data-${team}]`);
  const name = compact ? "[data-team-name]" : "[data-ellipsis-text]";
  const link = compact ? "[data-match-open]" : "[data-row-analysis]";
  const normal = card("feed-live");
  const long = card(compact ? "layout-matches-no-pick" : "phone-long-pick");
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
      const reachable = await copy.evaluate(fullTouchTarget);
      assert.ok(reachable, `${team}: the icon has a 44px effective touch target`);
    }
    if (team === "home" && compact) {
      const icon = await copy.locator("svg").boundingBox();
      await page.touchscreen.tap(icon.x + icon.width / 2, icon.y + icon.height / 2);
    }
    else if (team === "home") await copy.click();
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
    ...(compact ? [["layout-matches-priced", competition, "Brighton vs Everton Synthetic league"]] : []),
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
        return { markup: svg.innerHTML, width, height, backgroundColor, margin, padding, team: button.hasAttribute("data-team-copy") };
      }));
    assert.equal(controls.length, 3, id);
    for (const { margin, team, ...icon } of controls) {
      assert.deepEqual(icon, { markup: controls[0].markup, width: 16, height: 16,
        backgroundColor: "rgba(0, 0, 0, 0)", padding: "0px" }, id);
      if (!team || id !== "layout-matches-priced") assert.equal(margin, "0px", id);
    }
    const buttonBounds = await copy.evaluate(copyGeometry);
    assert.equal(buttonBounds.width, 16, id);
    assert.equal(buttonBounds.height, 16, id);

    if (!compact) {
      await copy.hover();
      assert.equal(await copy.evaluate(button => getComputedStyle(button).backgroundColor), "rgba(0, 0, 0, 0)", id);
    }
    if (id === "phone-provider-double-chance") await copy.press("Enter");
    else if (id === "layout-matches-priced") await copy.tap();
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
  const firstRender = await browser.newPage({ javaScriptEnabled: false, serviceWorkers: "block" });
  try {
    for (const width of [1024, 1440]) {
      await firstRender.setViewportSize({ width, height: 844 });
      await firstRender.goto(fixture.href);
      const fallback = firstRender.locator('[data-fixture-id="layout-matches-priced"][data-mobile-match-card] [data-match-status]');
      assert.equal((await fallback.boundingBox())?.width, 96, `Desktop status width before hydration at ${width}px`);
    }
  } finally {
    await firstRender.close();
  }
  const profiles = ["light", "dark"].flatMap(colorScheme => [true, false].map(compact => ({ colorScheme, compact })));
  for (const { colorScheme, compact } of profiles) {
    const page = await browser.newPage({ colorScheme, isMobile: compact, hasTouch: compact, serviceWorkers: "block",
      permissions: ["clipboard-read", "clipboard-write"] });
    try {
      for (const width of compact ? [320, 360, 390, 768] : [1024, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(fixture.href);
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, colorScheme);
        await page.evaluate(() => document.fonts.ready);
        const example = id => page.locator(`[data-fixture-id="phone-${id}"]`);
        if (width === 390 || width === 1440) await verifyStatusCards(page);
        if (compact && width === 768) {
          await verifyMatchesCardSpacing(page, false);
          continue;
        }
        if (!compact) {
          await page.locator('[data-fixture-id="phone-team-total"][data-desktop-row] [data-match-pick-odd]').waitFor();
          assert.notEqual(await example("team-total").getAttribute("data-desktop-row"), null);
          await verifyMatchesCardSpacing(page, false);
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
        const spacing = await verifyMatchesCardSpacing(page, true);
        console.log(`PASS ${colorScheme}/${width}: kickoff card spacing in CSS pixels ${JSON.stringify(spacing)}`);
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
