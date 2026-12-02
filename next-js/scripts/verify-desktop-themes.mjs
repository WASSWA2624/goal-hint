/** Browser acceptance for an existing Playwright Page; no runtime dependency. */
export const themes = ["porcelain-blue", "evergreen", "ink-and-paper", "copper-sand", "arctic-teal", "plum-studio",
  "slate-precision", "cobalt-night", "forest-night", "graphite-gold"];
export const screens = ["best-slips", "matches", "slip-builder", "results", "help", "privacy", "terms", "contacts",
  "invites", "dashboard", "admin", "analytics"];

const markers = {
  "best-slips": "[data-best-slips-page] [data-slip-id]", matches: "[data-fixture-id]",
  "slip-builder": "[data-slip-builder]", results: "[data-performance-dashboard]", help: "main h1",
  privacy: "main h1", terms: "main h1", contacts: "main h1", invites: "[data-account-referrals]",
  dashboard: "[data-subscription-summary]", admin: '[aria-label="Admin overview"]', analytics: "[data-analytics-dashboard]",
};

function contrast(foreground, background) {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
      const normalized = value / 255;
      return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
    });
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

export async function verifyDesktopThemes(page, { origin = "http://127.0.0.1:3110", themeIds = themes,
  screenIds = screens, width = 1440, captureDirectory } = {}) {
  const errors = [], checks = [], consoleErrors = [];
  const collectError = error => consoleErrors.push(String(error));
  const collectConsole = message => { if (message.type() === "error") consoleErrors.push(message.text()); };
  page.on("pageerror", collectError); page.on("console", collectConsole);
  await page.setViewportSize({ width, height: 1000 });
  try {
    for (const theme of themeIds) for (const screen of screenIds) {
      const path = `/themes/${theme}${screen === "best-slips" ? "" : `/${screen}`}`;
      const response = await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      if (response.status() !== 200) { errors.push(`${theme}/${screen}: HTTP ${response.status()}`); continue; }
      await page.locator(`[data-preview-theme="${theme}"][data-preview-screen="${screen}"]`).waitFor();
      await page.locator('[data-preview-ready="true"]').waitFor();
      const marker = screen === "slip-builder" ? 'form[action="/en/builder"]'
        : screen === "analytics" ? '[aria-label="Analytics date range"], [data-analytics-dashboard], main h1' : markers[screen];
      await page.locator(marker).first().waitFor({ timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      if (screen === "matches") await page.locator('[data-performance-summary="matches"]').waitFor();
      if (screen === "analytics") await page.getByText("2,846", { exact: true }).waitFor({ timeout: 10000 });
      const result = await page.evaluate(() => {
        const ruleProbe = document.createElement("span");
        ruleProbe.style.borderTop = "1px solid";
        document.body.append(ruleProbe);
        const ruleWidth = getComputedStyle(ruleProbe).borderTopWidth;
        ruleProbe.remove();
        const body = getComputedStyle(document.body), canvas = document.querySelector("[data-preview-canvas]");
        const rootStyle = getComputedStyle(document.documentElement);
        const roleColor = name => {
          const probe = document.createElement("span");
          probe.style.color = `var(--gh-chrome-${name})`;
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        };
        const expectedGutter = Number.parseFloat(rootStyle.getPropertyValue("--gh-layout-gutter"));
        const expectedInset = Number.parseFloat(rootStyle.getPropertyValue("--gh-layout-sectionPadding"));
        const expectedSlipGap = Number.parseFloat(rootStyle.getPropertyValue("--gh-layout-slipGap"));
        const layoutErrors = [];
        if (![expectedGutter, expectedInset, expectedSlipGap].every(Number.isFinite)) layoutErrors.push("missing layout tokens");
        const studioElement = document.querySelector("[data-theme-studio]");
        const headerElement = [...canvas.querySelectorAll("[data-app-header], [data-mobile-app-header] > div")]
          .find(element => element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0)
          ?? canvas.querySelector("[data-app-header]");
        const studio = studioElement.getBoundingClientRect(), header = headerElement.getBoundingClientRect();
        const muted = getComputedStyle(studioElement.querySelector("p")), surface = getComputedStyle(studioElement);
        const active = getComputedStyle(studioElement.querySelector('nav[aria-label="Desktop themes"] a[aria-current]'));
        const headerStyle = getComputedStyle(headerElement);
        const outsideParent = [...canvas.querySelectorAll("main section, main article, main form")].filter(element => {
          const child = element.getBoundingClientRect(), parent = element.parentElement.getBoundingClientRect();
          return child.width > 0 && parent.width > 0 && (child.left < parent.left - 2 || child.right > parent.right + 2);
        }).length;
        const outerRailErrors = [];
        for (const shell of canvas.querySelectorAll("[data-app-shell]")) {
          const frame = shell.getBoundingClientRect(), gutter = Number.parseFloat(getComputedStyle(shell).paddingLeft);
          if (Math.abs(gutter - expectedGutter) > .1) layoutErrors.push("app gutter differs from its theme");
          for (const section of shell.querySelectorAll(":scope > header, :scope > main, :scope > footer, [data-mobile-app-header]")) {
            const bounds = section.getBoundingClientRect();
            if (!bounds.width || !bounds.height) continue;
            if (Math.abs(bounds.left - frame.left - gutter) > .2 || Math.abs(frame.right - bounds.right - gutter) > .2) {
              outerRailErrors.push(section.tagName.toLowerCase());
            }
          }
        }
        const filterSections = new Set(canvas.querySelectorAll('[data-best-slips-filters], [data-slip-builder-toolbar], section[aria-label="Report filters"]'));
        for (const marker of canvas.querySelectorAll("[data-desktop-filter-search], [data-phone-query-filters], [data-phone-filter-toolbar]")) {
          const form = marker.closest("form");
          if (form) filterSections.add(form);
        }
        for (const section of filterSections) {
          if (!section.getBoundingClientRect().width) continue;
          const style = getComputedStyle(section);
          for (const edge of ["Left", "Right", "Top", "Bottom"]) {
            if (Math.abs(Number.parseFloat(style[`padding${edge}`]) - expectedInset) > .1) layoutErrors.push(`filter ${edge.toLowerCase()} inset differs from its theme`);
          }
          if (section.matches("[data-best-slips-filters], [data-slip-builder-toolbar]") && style.backgroundColor !== roleColor("content")) {
            layoutErrors.push("Best Slips/Slip Builder filters must use the content surface");
          }
        }
        for (const list of canvas.querySelectorAll("[data-slip-list]")) {
          if (!list.getBoundingClientRect().width) continue;
          if (Math.abs(Number.parseFloat(getComputedStyle(list).rowGap) - expectedSlipGap) > .1) layoutErrors.push("slip gap differs from its theme");
          const cards = [...list.children].filter(card => card.getBoundingClientRect().height);
          for (let index = 1; index < cards.length; index += 1) {
            if (Math.abs(cards[index].getBoundingClientRect().top - cards[index - 1].getBoundingClientRect().bottom - expectedSlipGap) > 1) {
              layoutErrors.push("slip card bounds do not match the themed gap");
            }
          }
        }
        const bordered = [...canvas.querySelectorAll("*")].filter(element => {
          const bounds = element.getBoundingClientRect();
          if (!bounds.width || !bounds.height || element.matches('select[aria-hidden="true"]')) return false;
          const style = getComputedStyle(element);
          if (element.matches("[data-floating-outline]")) return ["Top", "Right", "Bottom", "Left"].some(edge => Number.parseFloat(style[`border${edge}Width`]) > 2);
          const edges = ["Top", "Right", "Bottom", "Left"];
          if (element.matches("[data-compact-slip]")) {
            const frameWidth = rootStyle.getPropertyValue("--gh-spacing-2").trim();
            const slipHeader = roleColor(window.innerWidth < 1024 ? "mobileSlipHeader" : "slipHeader");
            return edges.some(edge => style[`border${edge}Width`] !== frameWidth || style[`border${edge}Color`] !== slipHeader);
          }
          if (element.matches("[data-slip-selections] > [data-slip-selection] + [data-slip-selection]")) {
            const separatorProbe = document.createElement("span");
            separatorProbe.style.color = "var(--gh-theme-phoneCardFrame-separator)";
            document.body.append(separatorProbe);
            const separator = getComputedStyle(separatorProbe).color;
            separatorProbe.remove();
            return edges.some(edge => style[`border${edge}Width`] !== (edge === "Top" ? ruleWidth : "0px")) || style.borderTopColor !== separator;
          }
          if (element.matches("[data-match-list] > li:has(> article:only-child), [data-match-list] > li:has(> [data-desktop-row]:only-child)")) {
            return edges.some(edge => style[`border${edge}Width`] !== (edge === "Top" && !element.matches(":first-child") ? "0px" : ruleWidth));
          }
          if (element.matches("[data-match-list] > li + li, [data-feed-pagination]")) {
            return edges.some(edge => !["0px", edge === "Top" ? ruleWidth : "0px"].includes(style[`border${edge}Width`]));
          }
          if (element.matches('input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="hidden"]), textarea, select, [data-select-trigger], [data-floating-control], [data-text-field-frame]')) {
            return edges.some(edge => !["0px", ruleWidth].includes(style[`border${edge}Width`]));
          }
          return ["borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"]
            .some(edge => Number.parseFloat(style[edge]) > 0);
        }).map(element => element.tagName.toLowerCase() + (element.id ? `#${element.id}` : ""));
        const idleProgressVisible = !document.querySelector('[data-navigation-pending], [data-app-loading], main[aria-busy="true"], main [aria-busy="true"]')
          && [...canvas.querySelectorAll("[data-navigation-progress]")].some(element => getComputedStyle(element).opacity !== "0");
        const footer = canvas.querySelector("[data-app-footer]");
        const statusSelect = [...canvas.querySelectorAll("[data-feed-status]")].find(element => element.getBoundingClientRect().width > 0);
        const statusStyle = statusSelect && getComputedStyle(statusSelect);
        const statusOutline = statusSelect?.parentElement.querySelector("[data-floating-outline]");
        const statusOutlineStyle = statusOutline && getComputedStyle(statusOutline);
        const statusCorners = !statusStyle || ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"]
          .every(corner => Number.parseFloat(statusStyle[corner]) > 0) && (statusSelect.matches("select")
            ? statusStyle.borderTopWidth === "0px"
            : statusStyle.borderTopColor === "rgba(0, 0, 0, 0)" && statusOutlineStyle?.borderTopWidth === ruleWidth);
        const distributionBars = canvas.querySelectorAll("[data-performance-summary] > [aria-hidden=true]").length;
        const subscriptionBanners = canvas.querySelectorAll("[data-subscription-status-bar], [data-desktop-subscription-status], [data-mobile-subscription-status]").length;
        const textFieldErrors = [], selectErrors = [];
        if (document.querySelector('[data-preview-theme="porcelain-blue"], [data-preview-theme="cobalt-night"]')) {
          const contentSurface = roleColor("content");
          for (const select of canvas.querySelectorAll('select:not([aria-hidden="true"]), [data-select-trigger]')) {
            const bounds = select.getBoundingClientRect();
            if (!bounds.width || !bounds.height || select.matches(":disabled")) continue;
            const face = getComputedStyle(select).opacity === "0" ? select.closest("[data-floating-control]") : select;
            if (face && select.getAttribute("aria-invalid") !== "true" && getComputedStyle(face).backgroundColor !== contentSurface) {
              selectErrors.push(`${select.id || select.name || select.getAttribute("aria-label")}: select differs from its content surface`);
            }
          }
          for (const input of canvas.querySelectorAll('input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="hidden"], [type="button"], [type="submit"]), textarea')) {
            const bounds = input.getBoundingClientRect();
            if (!bounds.width || !bounds.height || input.matches(":disabled")) continue;
            const nativeStyle = getComputedStyle(input);
            const frame = nativeStyle.borderTopWidth === ruleWidth ? input : input.closest("[data-text-field-frame]");
            const style = frame && getComputedStyle(frame);
            if (!style || style.borderTopWidth !== ruleWidth || style.borderRightWidth !== ruleWidth) {
              textFieldErrors.push(`${input.id || input.name || input.type}: missing field boundary`);
            } else if (input.getAttribute("aria-invalid") !== "true" && style.backgroundColor !== contentSurface) {
              textFieldErrors.push(`${input.id || input.name || input.type}: text field differs from its content surface`);
            }
          }
        }
        return { overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          foreground: body.color, background: body.backgroundColor,
          mutedForeground: muted.color, mutedBackground: surface.backgroundColor,
          activeForeground: active.color, activeBackground: active.backgroundColor,
          headerForeground: headerStyle.color, headerBackground: headerStyle.backgroundColor,
          themes: document.querySelectorAll('nav[aria-label="Desktop themes"] a').length,
          screens: document.querySelectorAll('nav[aria-label="Preview screens"] a').length,
          overlap: header.width > 0 && header.height > 0 && header.top < studio.bottom - 1,
          outsideParent, outerRailErrors, bordered, idleProgressVisible, textFieldErrors, selectErrors,
          footerBackground: footer ? getComputedStyle(footer).backgroundColor : null, expectedFooterBackground: roleColor("footer"),
          layoutErrors, statusCorners, distributionBars, subscriptionBanners, content: canvas.textContent.trim().length };
      });
      const ratio = contrast(result.foreground, result.background);
      if (result.overflow) errors.push(`${theme}/${screen}: horizontal overflow at ${width}px`);
      if (result.outsideParent) errors.push(`${theme}/${screen}: a panel or form exceeds its parent`);
      if (result.outerRailErrors.length) errors.push(`${theme}/${screen}: inconsistent outer margins on ${result.outerRailErrors.join(", ")}`);
      if (result.bordered.length) errors.push(`${theme}/${screen}: decorative borders on ${[...new Set(result.bordered)].join(", ")}`);
      if (result.idleProgressVisible) errors.push(`${theme}/${screen}: idle loading track must not form a header border`);
      if (result.footerBackground && result.footerBackground !== result.expectedFooterBackground) errors.push(`${theme}/${screen}: footer must use its themed chrome background`);
      for (const error of result.layoutErrors) errors.push(`${theme}/${screen}/${width}: ${error}`);
      for (const error of result.textFieldErrors) errors.push(`${theme}/${screen}/${width}: ${error}`);
      for (const error of result.selectErrors) errors.push(`${theme}/${screen}/${width}: ${error}`);
      if (!result.statusCorners) errors.push(`${theme}/${screen}: status selection needs subtle borderless corners`);
      if (result.distributionBars) errors.push(`${theme}/${screen}: performance distribution bar must be absent`);
      if (result.subscriptionBanners) errors.push(`${theme}/${screen}: subscription header banner must be absent`);
      if (result.themes !== 10 || result.screens !== 12) errors.push(`${theme}/${screen}: missing navigation`);
      if (result.overlap) errors.push(`${theme}/${screen}: app header overlaps the studio`);
      if (ratio < 4.5) errors.push(`${theme}/${screen}: body contrast ${ratio.toFixed(2)}`);
      for (const role of ["muted", "active", "header"]) {
        const value = contrast(result[`${role}Foreground`], result[`${role}Background`]);
        if (value < 4.5) errors.push(`${theme}/${screen}: ${role} contrast ${value.toFixed(2)}`);
      }
      if (result.content < 100) errors.push(`${theme}/${screen}: incomplete screen`);
      checks.push({ theme, screen, width, contrast: Number(ratio.toFixed(2)), ...result });
      if (captureDirectory && (screen === "best-slips" || theme === themes[0])) {
        await page.screenshot({ path: `${captureDirectory}/${theme}-${screen}-${width}.png`, fullPage: true });
      }
    }
  } finally { page.off("pageerror", collectError); page.off("console", collectConsole); }
  return { passed: errors.length === 0 && consoleErrors.length === 0, checks, errors, consoleErrors: [...new Set(consoleErrors)] };
}

export async function verifyDesktopInteractions(page, origin = "http://127.0.0.1:3110") {
  const checks = [];
  const assert = (condition, label) => { if (!condition) throw new Error(label); checks.push(label); };
  const visit = async path => { await page.goto(origin + path, { waitUntil: "domcontentloaded" }); await page.locator('[data-preview-ready="true"]').waitFor(); };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await visit("/themes/forest-night/matches?q=Northbridge");
  await page.getByRole("navigation", { name: "Desktop themes", exact: true }).getByRole("link", { name: "03 Ink & Paper", exact: true }).click();
  await page.waitForURL("**/ink-and-paper/matches?q=Northbridge");
  assert(page.url().includes("/ink-and-paper/matches?q=Northbridge"), "Theme navigation retains the screen and URL filters");
  await page.getByRole("navigation", { name: "Preview screens", exact: true }).getByRole("link", { name: "Best Slips", exact: true }).click();
  await page.getByRole("button", { name: "Custom range", exact: true }).click();
  assert(await page.getByRole("dialog").isVisible(), "Custom-date dialog opens");
  await page.keyboard.press("Escape");
  assert(await page.getByRole("dialog").count() === 0 || !await page.getByRole("dialog").isVisible(), "Escape closes the dialog");
  await page.getByRole("button", { name: "Custom range", exact: true }).focus();
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth);
  assert(outline !== "0px", "Keyboard focus has a visible outline");
  await page.getByRole("button", { name: "Won: 1 (33.3%)", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-slip-id]").length === 1);
  assert(await page.locator("[data-slip-id]").count() === 1, "Result filters update the slip list");
  const observation = page.waitForResponse(response => response.url().endsWith("/api/slips/match-states") && response.request().method() === "POST");
  await visit("/themes/forest-night");
  assert((await observation).status() === 200, "Synthetic slip observation reads succeed");
  assert(await page.locator("[data-slip-id]").first().locator("details").getAttribute("open") !== null, "Slips start expanded");
  await page.locator("[data-slip-id]").first().locator("summary").click();
  assert(await page.locator("[data-slip-id]").first().locator("details").getAttribute("open") === null, "Native slip disclosure collapses");
  await page.locator("[data-slip-id]").first().locator("summary").click();
  assert(await page.locator("[data-slip-id]").first().locator("details").getAttribute("open") !== null, "Native slip disclosure expands");
  assert(!(await page.locator("[data-slip-id]").first().innerText()).includes("Unknown"), "Observation refresh preserves the sample result labels");
  const originalPreference = await page.evaluate(() => localStorage.getItem("goal-hint-theme"));
  await page.locator("[data-app-header] [data-theme-toggle]").click();
  assert(await page.evaluate(() => localStorage.getItem("goal-hint-theme")) === originalPreference, "The preview leaves the application theme preference intact");
  await page.getByRole("button", { name: /Shortlist/ }).click();
  const selected = await page.getByRole("button", { name: /Shortlist/ }).getAttribute("aria-pressed");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-preview-ready="true"]').waitFor();
  assert(await page.getByRole("button", { name: /Shortlist/ }).getAttribute("aria-pressed") === selected, "The shortlist survives reload");
  await page.getByRole("button", { name: /Shortlist/ }).click();
  await page.getByRole("navigation", { name: "Preview screens", exact: true }).getByRole("link", { name: "Slip Builder", exact: true }).click();
  await page.locator('form[action="/en/builder"] button[type="submit"]').click();
  await page.waitForURL(url => url.pathname === "/themes/forest-night/slip-builder" && url.searchParams.get("build") === "1");
  assert(await page.locator("[data-slip-id]").count() > 0, "Building sample slips stays in the selected theme");
  await page.getByRole("navigation", { name: "Preview screens", exact: true }).getByRole("link", { name: "Help", exact: true }).click();
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy", exact: true }).click();
  await page.waitForURL("**/themes/forest-night/privacy");
  assert(page.url().includes("/themes/forest-night/privacy"), "Footer navigation stays inside the selected theme");
  await page.evaluate(() => window.scrollTo(0, 800));
  const positioned = await page.evaluate(() => {
    const studio = document.querySelector("[data-theme-studio]").getBoundingClientRect();
    const header = document.querySelector("[data-app-header]").getBoundingClientRect();
    return Math.abs(studio.top) < 1 && header.top >= studio.bottom - 1;
  });
  assert(positioned, "Studio and app headers remain visible without overlapping while scrolling");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const duration = await page.locator("[data-app-header] [data-theme-toggle]").evaluate(element => getComputedStyle(element).transitionDuration);
  assert(duration === "0s" || duration === "1e-05s", "Reduced-motion preference removes the preview transitions");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  return { passed: true, count: checks.length, checks };
}

/** Filters belong to document flow; header actions and selection stay compact and readable. */
export async function verifyFilterScrolling(page, { origin = "http://127.0.0.1:3110", widths = [320, 390, 768, 1024, 1440, 1920] } = {}) {
  const checks = [];
  for (const theme of ["porcelain-blue", "cobalt-night"]) for (const width of widths) {
    await page.setViewportSize({ width, height: 600 });
    for (const screen of ["best-slips", "matches", "slip-builder"]) {
      await page.goto(`${origin}/themes/${theme}/${screen}`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-preview-ready="true"]').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const result = await page.evaluate(async () => {
        const canvas = document.querySelector("[data-preview-canvas]");
        const visible = element => element.checkVisibility({ visibilityProperty: true });
        const filters = new Set(canvas.querySelectorAll("[data-best-slips-filters], [data-slip-builder-toolbar]"));
        for (const marker of canvas.querySelectorAll("[data-desktop-filter-search], [data-phone-query-filters], [data-phone-filter-toolbar]")) {
          const form = marker.closest("form");
          if (form) filters.add(form);
        }
        const sections = [...filters].filter(visible), errors = [];
        if (!sections.length) errors.push("No visible filter section");
        // A short sample still needs enough document space to exercise scrolling.
        const tail = document.createElement("div");
        tail.style.height = `${innerHeight}px`;
        document.body.append(tail);
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        scrollTo({ top: 0, behavior: "instant" });
        await frame();
        const initial = sections.map(section => section.getBoundingClientRect().top);
        scrollTo({ top: 250, behavior: "instant" });
        await frame();
        const movement = scrollY;
        sections.forEach((section, index) => {
          if (["sticky", "fixed"].includes(getComputedStyle(section).position)) errors.push("Filter remains pinned");
          if (Math.abs(initial[index] - section.getBoundingClientRect().top - movement) > 1) errors.push("Filter does not scroll with its content");
        });
        scrollTo({ top: 0, behavior: "instant" });
        tail.remove();
        await frame();
        const navigation = [...canvas.querySelectorAll('[data-responsive-navigation]')].filter(visible);
        for (const root of navigation) {
          const selected = [...root.querySelectorAll('[aria-current="page"]')].filter(visible);
          if (!selected.length) errors.push("Current destination is not visible");
          for (const item of selected) {
            const style = getComputedStyle(item), marker = getComputedStyle(item, "::after");
            if (marker.content === "none" || Number.parseFloat(marker.height) <= 0) errors.push("Missing current-page indicator");
            if (style.color === style.backgroundColor || style.backgroundColor === "rgba(0, 0, 0, 0)") errors.push("Missing selected fill/text");
          }
        }
        const actions = [...canvas.querySelectorAll('[data-account-actions] [data-header-auth], [data-account-actions] [data-theme-toggle], [data-account-actions] [data-account-menu] > summary')].filter(visible);
        const metric = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--form-control-height"));
        const inset = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gh-headerControl-blockInset"));
        const expected = metric - 2 * inset;
        if (![metric, inset, expected].every(Number.isFinite) || expected < 24) errors.push("Invalid header action metrics");
        if (!actions.length) errors.push("Missing header actions");
        for (const action of actions) {
          const bounds = action.getBoundingClientRect();
          if (Math.abs(bounds.height - expected) > 1) errors.push(`Header action height ${bounds.height} differs from ${expected}`);
          if (getComputedStyle(action).paddingTop !== "0px" || getComputedStyle(action).paddingBottom !== "0px") errors.push("Extra header action vertical padding");
        }
        return { errors, movement, sections: sections.length, actions: actions.length, expected };
      });
      if (result.movement < 200 || result.errors.length) throw new Error(`${theme}/${width}/${screen}: ${JSON.stringify(result)}`);
      // Check the selected item inside More as well as the disclosure itself.
      const overflow = page.locator('[data-responsive-navigation]:visible details:has(a[aria-current="page"])');
      for (const details of await overflow.all()) {
        await details.locator("summary").click();
        const selected = details.locator('a[aria-current="page"]');
        const colors = await selected.evaluate(item => { const style = getComputedStyle(item); return { text: style.color, fill: style.backgroundColor }; });
        if (!await selected.isVisible() || contrast(colors.text, colors.fill) < 4.5) throw new Error(`${theme}/${width}/${screen}: unreadable More selection`);
        await details.locator("summary").click();
      }
      checks.push({ theme, width, screen, ...result });
    }
  }
  return { passed: true, checks };
}

/** Appearance changes may recolor components, but must preserve the approved composition. */
export async function verifyAppearanceParity(page, { origin = "http://127.0.0.1:3110",
  widths = [320, 390, 768, 1024, 1440, 1920],
  screenIds = ["best-slips", "matches", "slip-builder", "dashboard", "admin", "analytics"] } = {}) {
  const checks = [], errors = [];
  for (const width of widths) for (const screen of screenIds) {
    await page.setViewportSize({ width, height: 1000 });
    const appearances = [];
    for (const theme of ["porcelain-blue", "cobalt-night"]) {
      await page.goto(`${origin}/themes/${theme}/${screen}`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-preview-ready="true"]').waitFor();
      const marker = screen === "slip-builder" ? 'form[action="/en/builder"]'
        : screen === "analytics" ? '[aria-label="Analytics date range"], [data-analytics-dashboard], main h1' : markers[screen];
      await page.locator(marker).first().waitFor();
      if (screen === "analytics") await page.getByText("2,846", { exact: true }).waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        document.querySelector("[data-theme-studio]").style.display = "none";
        document.querySelector("[data-theme-studio]").nextElementSibling.style.display = "none";
        document.documentElement.style.setProperty("--review-height", "0px", "important");
        scrollTo({ top: 0, behavior: "instant" });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      appearances.push(await page.locator("[data-preview-canvas]").evaluate(canvas => {
        const origin = canvas.getBoundingClientRect();
        const selector = '[data-app-header], [data-mobile-app-header], [data-app-footer], main, [data-best-slips-filters], [data-slip-builder-toolbar], [data-slip-id], [data-slip-summary], [data-fixture-id], [data-performance-summary], button, a, input, select:not([aria-hidden="true"]), textarea, summary, [data-floating-control]';
        return [...canvas.querySelectorAll(selector)].filter(element => element.checkVisibility({ visibilityProperty: true })
          && element.getBoundingClientRect().width && element.getBoundingClientRect().height).map(element => {
          const box = element.getBoundingClientRect(), style = getComputedStyle(element);
          const dimensions = { x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height };
          for (const property of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth",
            "borderBottomWidth", "borderLeftWidth", "borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius", "fontSize"]) {
            dimensions[property] = Number.parseFloat(style[property]);
          }
          return { tag: element.tagName, id: element.getAttribute("name") || element.getAttribute("data-nav-key") || element.id, dimensions };
        });
      }));
    }
    const [light, dark] = appearances;
    if (light.length !== dark.length) errors.push(`${screen}/${width}: visible component count differs (${light.length}/${dark.length})`);
    for (let index = 0; index < Math.min(light.length, dark.length); index += 1) {
      const source = light[index], equivalent = dark[index];
      if (source.tag !== equivalent.tag) { errors.push(`${screen}/${width}/${index}: component order differs`); continue; }
      for (const [dimension, value] of Object.entries(source.dimensions)) {
        if (Math.abs(value - equivalent.dimensions[dimension]) > .5) {
          errors.push(`${screen}/${width}/${source.tag}[${source.id || index}]: ${dimension} differs (${value}/${equivalent.dimensions[dimension]})`);
        }
      }
    }
    checks.push({ width, screen, components: light.length });
  }
  return { passed: !errors.length, checks, errors };
}
