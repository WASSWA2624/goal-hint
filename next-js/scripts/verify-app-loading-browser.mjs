/** Simulate transport responses without creating or signing out a real account. */
export async function verifyLogoutProgress(browser, origin) {
  const results = [];
  for (const { theme, width, native } of [{ theme: 'light', width: 1440, native: false }, { theme: 'dark', width: 390, native: true }]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    const failedResponse = Promise.withResolvers();
    let posts = 0;
    try {
      await page.addInitScript(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.route('**/api/account/session', route => route.fulfill({ json: { phone: posts < 2 ? '256700555010' : null,
        administrator: false, subscription: null } }));
      await page.route('**/api/account/sign-out', async route => {
        if (++posts === 1) {
          await failedResponse.promise;
          await route.fulfill({ status: 204 });
        } else {
          if (route.request().headers().accept !== 'application/json') throw new Error('Expected the existing JSON logout response.');
          await route.fulfill({ json: { phone: null, next: '/en/matches' } });
        }
      });
      await page.goto(`${origin}/en/matches`);
      const menu = page.locator('[data-account-menu] summary:visible');
      const login = page.locator('[data-header-auth="login"]:visible');
      const progress = page.getByRole('progressbar', { name: /loading/i });
      const logout = page.getByRole('button', { name: 'Log out', exact: true });
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      await progress.waitFor({ state: 'hidden' });
      if (native) {
        await page.evaluate(() => {
          window.fixtureNativeClears = 0;
          window.goalHintPaymentAlerts = { clear: async () => { window.fixtureNativeClears++; } };
        });
      }
      await menu.click();
      await logout.click();
      await progress.waitFor({ state: 'visible' });
      await page.evaluate(() => {
        document.querySelector('main').setAttribute('data-app-loading', '');
        document.querySelector('main').setAttribute('data-overlapping-work', '');
      });
      failedResponse.resolve();
      await page.getByRole('alert').filter({ hasText: 'We couldn’t log you out.' }).waitFor();
      if (await login.count() || !await progress.isVisible()) throw new Error('A failed logout must keep the account and preserve overlapping progress.');
      await page.locator('[data-overlapping-work]').evaluate(element => element.removeAttribute('data-app-loading'));
      await progress.waitFor({ state: 'hidden' });

      // Leave the current document in place to inspect the header after a successful response.
      await page.route('**/en/matches', route => route.request().isNavigationRequest() ? route.fulfill({ status: 204 }) : route.continue());
      const replacement = page.waitForResponse(response => response.request().isNavigationRequest() &&
        response.url() === `${origin}/en/matches`, { timeout: 12_000 });
      await logout.click();
      await replacement;
      await login.waitFor();
      await progress.waitFor({ state: 'hidden' });
      const nativeClears = await page.evaluate(() => window.fixtureNativeClears ?? 0);
      if (nativeClears !== (native ? 2 : 0)) throw new Error('The native alert bridge must clear before each logout attempt.');
      results.push({ theme, width, nativeClears, logoutPosts: posts });
    } finally {
      failedResponse.resolve();
      await page.close();
    }
  }
  return results;
}

/** A held calendar chunk must not reveal the enclosing Matches loading fallback. */
export async function verifyCalendarProgress(browser, origin) {
  const results = [];
  const appScript = url => url.origin === origin && url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js');
  for (const { theme, width, mobile } of [{ theme: 'light', width: 1440, mobile: false }, { theme: 'dark', width: 390, mobile: true }]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    const chunk = Promise.withResolvers();
    try {
      await page.addInitScript(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.goto(`${origin}/browser-matches`);
      const fixture = page.locator('[data-fixture-id]:visible').first();
      const trigger = page.locator('[data-feed-calendar]:visible');
      const progress = page.getByRole('progressbar', { name: /loading/i });
      await page.locator('[data-feed-filters] [data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: 'attached' });
      await fixture.waitFor();
      await progress.waitFor({ state: 'hidden' });
      await page.route(appScript, async route => { await chunk.promise; await route.continue(); });
      const requested = page.waitForRequest(request => appScript(new URL(request.url())), { timeout: 10_000 });
      await trigger.click();
      await requested;
      // Hold the first-use module long enough for an enclosing Suspense fallback to paint.
      await page.waitForTimeout(600);
      if (await progress.count() || !await fixture.isVisible() || await page.locator('[data-matches-loading]:visible').count()) {
        throw new Error('A pending calendar chunk revealed Matches loading or hid the accepted fixture list.');
      }
      chunk.resolve();
      const dates = page.getByRole('dialog', { name: 'Choose dates', exact: true });
      await dates.getByRole('button', { name: 'Previous month', exact: true }).click();
      if (await progress.count()) throw new Error('Browsing calendar months started app progress.');
      await page.keyboard.press('Escape');
      await dates.waitFor({ state: 'hidden' });
      results.push({ theme, width, isolatedCalendar: true });
    } finally {
      chunk.resolve();
      await page.close();
    }
  }
  return results;
}

/** Match each card count with its drilldown, including completed baselines without odds. */
export async function verifyMatchesForecastOutcomes(browser, origin) {
  const results = [];
  for (const { theme, width, mobile } of [{ theme: 'light', width: 1440, mobile: false }, { theme: 'dark', width: 390, mobile: true }]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    try {
      await page.addInitScript(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.goto(`${origin}/en/matches`);
      const group = page.getByRole('group', { name: 'Match forecast outcomes', exact: true });
      const rows = page.locator('[data-feed-match-results] [data-fixture-id]');
      const count = key => group.locator(`[data-summary-count="${key}"]`).textContent();
      const ready = page.locator('[data-feed-performance-state="ready"]');
      const progress = page.getByRole('progressbar', { name: /loading/i });
      await ready.waitFor();
      if (await count('all') !== '55' || await rows.count() !== 50) throw new Error('All forecasts must count every page of qualifying picks.');
      for (const [key, expected, baselineId] of [['won', 10, 'fixture-16'], ['lost', 8, 'fixture-36'], ['pending', 37, null]]) {
        if (await count(key) !== String(expected)) throw new Error(`Wrong forecast total for ${key}.`);
        const action = group.locator(`[data-summary-result="${key}"]`);
        await action.click();
        await page.waitForURL(url => url.searchParams.get('result') === key);
        await progress.waitFor({ state: 'hidden' });
        await page.waitForFunction(expected => document.querySelectorAll('[data-feed-match-results] [data-fixture-id]').length === expected, expected);
        await action.and(page.locator('[aria-pressed="true"]')).waitFor();
        await ready.waitFor();
        if (await count(key) !== String(expected)) throw new Error(`The ${key} drilldown must retain the confirmed outcome counts.`);
        if (baselineId) {
          const row = rows.and(page.locator(`[data-fixture-id="${baselineId}"]`));
          await row.waitFor();
          const shown = await row.evaluate(card => ({
            pick: card.querySelector('[data-pick-label]')?.textContent,
            settled: card.matches('[data-pick-state="settled"]') || !!card.querySelector('[data-pick-state="settled"]'),
            hasOdds: !!card.querySelector('[data-match-pick-odd], [data-odds-kind]'),
          }));
          if (!shown.pick?.includes('Home Win') || shown.hasOdds || !shown.settled) {
            throw new Error(`The ${key} drilldown must show the settled baseline without odds: ${JSON.stringify(shown)}.`);
          }
        }
      }
      await group.locator('[data-summary-result="all"]').click();
      await page.waitForURL(url => !url.searchParams.has('result'));
      await page.waitForFunction(() => document.querySelectorAll('[data-feed-match-results] [data-fixture-id]').length === 50);
      await page.locator('[data-feed-filters] [data-search-filters]').click();
      const filters = page.getByRole('dialog', { name: 'Filters', exact: true });
      await filters.getByRole('checkbox', { name: 'Odds required', exact: true }).check();
      await filters.getByRole('button', { name: 'Apply Filters', exact: true }).click();
      await page.waitForURL(url => url.searchParams.get('oddsRequired') === '1');
      await progress.waitFor({ state: 'hidden' });
      await ready.waitFor();
      if (await count('all') !== '44' || await count('won') !== '8') throw new Error('Odds required must narrow both the list and the forecast counts.');
      await group.locator('[data-summary-result="won"]').click();
      await page.waitForURL(url => url.searchParams.get('oddsRequired') === '1' && url.searchParams.get('result') === 'won');
      await page.waitForFunction(() => document.querySelectorAll('[data-feed-match-results] [data-fixture-id]').length === 8);
      if (await rows.and(page.locator('[data-fixture-id="fixture-16"]')).count()) throw new Error('The priced Won drilldown must exclude an unpriced baseline.');
      results.push({ theme, width, outcomes: { all: 55, won: 10, lost: 8, pending: 37 }, unpricedBaselines: 2, pricedWon: 8 });
    } finally {
      await page.close();
    }
  }
  return results;
}

/** Verify the clean browser route separately from the server-rendered crawler fixture. */
export async function verifyBrowserMatches(page, origin) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const summaryUrl = /\/api\/matches\/summary(?:\?|$)/u;
  const listUrl = /\/api\/matches\?/u;
  const appScript = url => url.origin === origin && url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js');
  const results = [], errors = [];
  const recordError = error => errors.push(error.message);
  page.on('pageerror', recordError);
  try {
    for (const theme of ['light', 'dark']) for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      // A reload of the same entry restores its history and can legitimately
      // start a list request. Each case here measures a fresh navigation.
      await page.goto(origin);
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      const testPreload = theme === 'light' && width === 390;
      const updateGeneration = theme === 'dark' && width === 1440;
      const generation = 'b'.repeat(64);
      let releaseSummary, releaseList, expectedPending, summaryRequests = 0, listRequests = 0;
      const summaryGate = new Promise(resolve => { releaseSummary = resolve; });
      const listGate = new Promise(resolve => { releaseList = resolve; });
      const scripts = Promise.withResolvers();
      const holdScript = async route => { await scripts.promise; await route.continue(); };
      const delaySummary = async route => {
        summaryRequests++;
        await summaryGate;
        const response = await route.fetch();
        const json = await response.json();
        const { performance } = json, provisional = 12;
        expectedPending = performance.pending;
        await route.fulfill({ response, json: { ...json, ...(updateGeneration && { paginationVersion: generation }),
          performance: { ...performance, total: performance.total + provisional, unavailable: performance.unavailable + provisional, provisional } } });
      };
      const refreshList = async route => {
        listRequests++;
        await listGate;
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({ response, json: { ...json, performanceVersion: generation } });
      };
      await page.route(summaryUrl, delaySummary);
      if (testPreload) await page.route(appScript, holdScript);
      if (updateGeneration) await page.route(listUrl, refreshList);
      try {
        await page.goto(`${origin}/browser-matches`, { waitUntil: 'commit' });
        const progress = page.getByRole('progressbar', { name: /loading/i });
        await progress.waitFor({ state: 'visible' });
        assert(await page.locator('[data-feed-match-results]').count() === 0, 'The browser shell must precede the delayed list');
        const list = page.locator('[data-feed-match-results]'), summary = page.locator('[data-performance-summary="matches"]');
        const deferred = page.locator('[data-feed-performance-deferred="true"]');
        await list.waitFor();
        if (testPreload) {
          await page.waitForFunction(() => document.querySelector('link[rel="preload"][as="fetch"][href^="/api/matches/summary?"]'));
          if (!summaryRequests) await page.waitForRequest(request => summaryUrl.test(request.url()), { timeout: 6000 });
          assert(summaryRequests === 1, 'The accepted list must start one summary request before app scripts load');
          scripts.resolve();
          await page.waitForLoadState('domcontentloaded');
        }
        await deferred.waitFor();
        try { await progress.waitFor({ state: 'hidden' }); }
        catch (cause) {
          const busy = await page.evaluate(() => Array.from(document.querySelectorAll(
            '[data-navigation-pending], [data-app-loading], main[aria-busy="true"]:not([data-navigation-passive]), main [aria-busy="true"]:not([data-navigation-passive])'
          ), element => ({ tag: element.tagName, data: Object.keys(element.dataset) })));
          throw new Error(`${theme}/${width} progress after list settlement: ${JSON.stringify(busy)}`, { cause });
        }
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
        if (width === 1440) await list.locator('[data-desktop-row]').first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert(await list.locator('[data-fixture-id]').count() === 50, 'The accepted first page must precede the audit');
        assert(await summary.getAttribute('aria-busy') === 'true', 'The cards must indicate the separate read');
        const before = await list.boundingBox();
        const height = (await summary.boundingBox()).height;
        await page.evaluate(() => {
          window.fixtureHeader = document.querySelector('header');
          window.fixtureRow = document.querySelector('[data-fixture-id]');
        });
        const refreshing = updateGeneration && page.waitForRequest(request => listUrl.test(request.url()));
        releaseSummary();
        if (refreshing) {
          await refreshing;
          assert(await deferred.isVisible() && await progress.count() === 0, 'An unconfirmed generation must stay hidden during a quiet observation');
          releaseList();
        }
        await page.locator('[data-feed-performance-state="ready"]').waitFor();
        assert(await summary.locator('[data-summary-result="won"]').getAttribute('aria-label') === 'Won: 10', 'The cards must show the verified period counts');
        const pending = summary.locator('[data-summary-result="pending"]');
        assert(await pending.getAttribute('aria-label') === `Pending: ${expectedPending}`, 'The Pending filter keeps its official total');
        assert(!/Provisional/u.test(await summary.locator('[data-summary-card="pending"]').innerText()), 'The Pending card has no provisional line');
        const grid = await summary.locator('[data-performance-figures]').evaluate(figures => ({
          columns: getComputedStyle(figures).gridTemplateColumns.split(' ').length,
          rows: getComputedStyle(figures).gridTemplateRows.split(' ').length,
          order: Array.from(figures.children, card => card.dataset.summaryCard).join(','),
        }));
        assert(grid.columns === (width === 390 ? 3 : 6) && grid.rows === (width === 390 ? 2 : 1)
          && grid.order === 'all,won,lost,pending,void,cancelled', `${theme}/${width}: six performance cards in desktop order`);
        const kickoff = list.locator('[data-feed-group-header]').first();
        const heading = await kickoff.getByRole('heading').innerText();
        assert(await kickoff.locator('[data-feed-group-clock]').count() === 1 && /[A-Z][a-z]{2}, \d{1,2}-[A-Za-z]{3}-\d{4}/u.test(heading),
          `${theme}/${width}: unexpected kickoff heading ${heading}`);
        assert(Math.abs((await summary.boundingBox()).height - height) < 1 && Math.abs((await list.boundingBox()).y - before.y) < 1,
          'The resolved counts must preserve the list position and card height');
        const stable = await page.evaluate(() => ({ header: window.fixtureHeader === document.querySelector('header'),
          row: window.fixtureRow === document.querySelector('[data-fixture-id]') }));
        assert(stable.header && stable.row, `The shell and first accepted row must stay mounted at ${width}px ${theme} (${JSON.stringify(stable)}${errors.length ? `, errors: ${errors.join('; ')}` : ''})`);
        assert(summaryRequests === 1 && listRequests === Number(updateGeneration), 'The generation check must reuse the one verified audit');
        results.push({ theme, width, summaryRequests, listRequests, summaryHeight: height });
      } finally {
        scripts.resolve();
        releaseSummary();
        releaseList();
        if (testPreload) await page.unroute(appScript, holdScript);
        await page.unroute(summaryUrl, delaySummary);
        if (updateGeneration) await page.unroute(listUrl, refreshList);
      }
    }
    await page.setViewportSize({ width: 390, height: 900 });
    const context = page.context(), cookie = 'synthetic-summary-generation';
    for (const [listGeneration, summaryGeneration, extraWins] of [['a', 'b', 1], ['b', 'c', 2]]) {
      await page.goto(origin);
      let summaryRequests = 0, listRequests = 0;
      const observe = request => { if (listUrl.test(request.url())) listRequests++; };
      const newerSummary = async route => {
        summaryRequests++;
        const response = await route.fetch();
        const json = await response.json();
        const performance = { ...json.performance, won: json.performance.won + extraWins, pending: json.performance.pending - extraWins };
        await route.fulfill({ response, json: { ...json, performance, asOf: json.asOf + 5_000,
          access: { tier: 'free', signedIn: false }, performanceScope: '1'.repeat(64), paginationVersion: summaryGeneration.repeat(64) } });
      };
      await context.addCookies([{ name: cookie, value: listGeneration, url: origin }]);
      await page.route(summaryUrl, newerSummary);
      page.on('request', observe);
      try {
        await page.goto(`${origin}/browser-matches`, { waitUntil: 'commit' });
        const list = page.locator('[data-feed-match-results]');
        await list.waitFor();
        const accepted = await list.locator('[data-fixture-id]').count();
        const ready = page.locator('[data-feed-performance-state="ready"]');
        await ready.waitFor();
        assert(await ready.locator('[data-summary-result="won"]').getAttribute('aria-label') === `Won: ${10 + extraWins}`,
          'The newer verified guest observation must supply the counts');
        assert(!/Provisional/u.test(await ready.locator('[data-summary-card="pending"]').innerText()), 'The guest Pending card has no provisional line');
        assert(summaryRequests === 1 && listRequests === 0 && await list.locator('[data-fixture-id]').count() === accepted,
          'A newer verified guest observation must complete without advancing the list generation');
        results.push({ width: 390, summaryRequests, listRequests, accepted, newerGuestSummary: true });
      } finally {
        page.off('request', observe);
        await page.unroute(summaryUrl, newerSummary);
        await context.clearCookies({ name: cookie });
      }
    }
    assert(errors.length === 0, errors.join('\n'));
    return results;
  } finally {
    page.off('pageerror', recordError);
  }
}

/** The verified counts can appear while the actual Match rows are still pending. */
export async function verifyEarlyMatchesCounts(page, origin) {
  const results = [], cookie = 'synthetic-early-summary';
  await page.context().addCookies([{ name: cookie, value: '1', url: origin }]);
  try {
    for (const [theme, width] of [['light', 390], ['dark', 1440]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(origin);
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      let aggregateRequests = 0;
      const observe = request => { if (new URL(request.url()).pathname === '/api/matches/summary') aggregateRequests++; };
      page.on('request', observe);
      try {
        const start = performance.now();
        await page.goto(origin + '/browser-matches', { waitUntil: 'commit' });
        const early = page.locator('[data-matches-loading] [data-summary-count="won"]');
        await early.and(page.getByText('10', { exact: true })).waitFor({ state: 'visible' });
        const countsMs = Math.round(performance.now() - start);
        if (await page.locator('[data-feed-match-results]').count()) throw new Error('Early cards did not precede the delayed list');
        await page.locator('[data-feed-match-results]').waitFor();
        const listMs = Math.round(performance.now() - start);
        const ready = page.locator('[data-matches-feed] [data-feed-performance-state="ready"] [data-summary-count="won"]');
        await ready.and(page.getByText('10', { exact: true })).waitFor();
        if (aggregateRequests !== 0) throw new Error('One accepted server audit must supply both phases');
        results.push({ theme, width, countsMs, listMs, aggregateRequests });
      } finally { page.off('request', observe); }
    }
    return results;
  } finally { await page.context().clearCookies({ name: cookie }); }
}

/** Replay a streamed metadata wrapper left unclaimed at the start of the body. */
export async function verifyShellHydration(browser, origin) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [], results = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /hydrat|react error|did not match/i.test(message.text())) errors.push(message.text());
  });
  try {
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const shell = document.querySelector('[data-app-shell]');
        if (!shell) return;
        observer.disconnect();
        const metadata = document.querySelector('body > div[hidden]:not([id])');
        if (!metadata) return;
        window.fixtureServerShell = shell;
        metadata.after(metadata.cloneNode(true));
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    for (const [theme, width] of [['light', 430], ['dark', 320]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${origin}/en/slips?source=goalhint`);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      await page.locator('[data-best-slips-page]').waitFor();
      const retained = await page.evaluate(() => window.fixtureServerShell === document.querySelector('[data-app-shell]')
        && document.querySelectorAll('[data-app-shell]').length === 1);
      if (!retained || errors.length) throw new Error(`${theme}: server shell was not hydrated intact. ${errors.join('\n')}`);
      results.push({ screen: 'slips-hydration', theme, width, retained });
    }
    return results;
  } finally { await page.close(); }
}

/** Drive real Next navigation while the authorized archive endpoint cannot finish. */
export async function verifyBestSlipsNavigation(page, origin) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [];
  const onError = error => errors.push(error.message);
  const archive = url => url.pathname === '/api/best-slips';
  const speculative = [];
  const observePrefetch = response => {
    const headers = response.request().headers();
    if (new URL(response.url()).pathname === '/en/slips'
      && (headers['next-router-prefetch'] || headers['next-router-segment-prefetch'])) {
      void response.text().then(body => speculative.push(body), () => {});
    }
  };
  const screen = page.locator('[data-best-slips-page]');
  const headerIsStable = () => page.evaluate(() => window.fixtureArchiveHeader instanceof HTMLElement
    && window.fixtureArchiveHeader === document.querySelector('[data-app-header]'));
  page.on('pageerror', onError);
  page.on('response', observePrefetch);
  const unavailableSeed = 'synthetic-best-slips-unavailable';
  try {
    await page.goto(origin);
    const results = [];
    for (const { theme, width, fail } of [{ theme: 'light', width: 390, fail: false }, { theme: 'dark', width: 1440, fail: true }]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      if (fail) await page.context().addCookies([{ name: unavailableSeed, value: '1', url: origin }]);
      await page.goto(`${origin}/en/matches`);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      await page.waitForFunction(() => {
        const canonical = document.head.querySelector('link[rel="canonical"]');
        return canonical && Object.keys(canonical).some(key => key.startsWith('__reactFiber$'));
      });
      await page.evaluate(() => {
        window.fixtureArchiveHeader = document.querySelector('[data-app-header]');
        // Reproduce the observed initial streaming orphan without modifying React's nodes.
        for (const node of document.head.querySelectorAll('title, link[rel="canonical"], meta[name="description"], meta[property="og:url"]')) {
          document.head.append(node.cloneNode(true));
        }
      });
      const requests = [];
      const { promise: held, resolve: release } = Promise.withResolvers();
      const committed = Promise.withResolvers();
      let scheduled, apiStartedAt;
      const intercept = route => {
        requests.push(new URL(route.request().url()).search);
        if (requests.length !== 1) return route.continue();
        apiStartedAt = performance.now();
        committed.resolve();
        scheduled = held.then(() => fail ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.continue());
        return scheduled;
      };
      const shellFlight = url => url.pathname === '/en/slips';
      const holdShell = async route => {
        const headers = route.request().headers();
        if (headers.rsc && !headers['next-router-prefetch'] && !headers['next-router-segment-prefetch']) await committed.promise;
        await route.continue();
      };
      await page.route(archive, intercept);
      await page.route(shellFlight, holdShell);
      try {
        const navigation = page.locator('[data-responsive-navigation]:visible').first();
        const link = navigation.locator('a[data-nav-key="best-slips"]:visible').first();
        if (!await link.isVisible()) await navigation.locator('[data-nav-more] summary:visible').click();
        const started = performance.now();
        const firstRequest = page.waitForRequest(request => archive(new URL(request.url())));
        await link.click();
        await page.waitForURL(url => url.pathname === '/en/slips');
        const pending = screen.and(page.locator('[data-best-slips-initial-loading]'));
        await pending.waitFor();
        const shellMs = Math.round(performance.now() - started);
        assert(await headerIsStable(), 'Best Slips must commit in the existing document and keep the shared header');
        await page.waitForFunction(() => {
          const canonical = document.head.querySelectorAll('link[rel="canonical"]');
          return canonical.length === 1 && new URL(canonical[0].href).pathname === '/en/slips'
            && document.head.querySelectorAll('title').length === 1 && document.title === 'Synthetic Best Slips loading'
            && document.head.querySelectorAll('meta[name="description"]').length === 1
            && document.head.querySelectorAll('meta[property="og:url"]').length === 1;
        });
        await pending.locator('[data-slip-result="won"]').waitFor();
        assert(await pending.getAttribute('aria-busy') === 'true',
          'The held archive displays its filter shell with a busy state');
        const pendingCounts = await pending.locator('[data-summary-count]').allTextContents();
        assert(pendingCounts.length > 0 && pendingCounts.every(count => count === '—')
          && await pending.locator('[data-slip-key], [role="alert"], [role="status"]').count() === 0,
          'A pending archive cannot claim results, empty coverage, or an error');
        const query = '?period=today&status=pending&page=1&oddsBand=1.5-5';
        await firstRequest;
        assert(requests.length === 1 && requests[0] === query, 'The mounted controls start one exact browser archive request');
        release();
        if (fail) {
          const unavailable = screen.getByRole('alert');
          const retry = unavailable.getByRole('button', { name: 'Try again', exact: true });
          await retry.waitFor();
          assert(requests.length === 1 && await screen.locator('[data-slip-key]').count() === 0 && await headerIsStable(),
            'An unavailable archive keeps the header and waits for explicit retry');
          await retry.click();
        }
        const row = screen.locator('[data-slip-key="synthetic-archive-slip"]');
        await row.waitFor();
        assert(await pending.count() === 0 && await screen.getByRole('alert').count() === 0, 'Verified rows clear pending and failure feedback');
        assert(await screen.locator('[data-summary-count="pending"]').textContent() === '65', 'The archive shows its verified count with the row');
        assert(await headerIsStable(), 'The archive updates within the initial Best Slips document and shared header');
        assert(requests.length === (fail ? 2 : 1) && requests.every(request => request === query),
          'The route starts one archive request and retry preserves the same query');
        const archiveStartMs = Math.round(apiStartedAt - started);
        assert(archiveStartMs <= shellMs, 'The archive request starts before the navigation controls are ready');
        const readyMs = Math.round(performance.now() - started), initialRequests = requests.length;
        const load = screen.locator('[data-show-more]'), secondPage = url => archive(url) && url.searchParams.get('through') === '2';
        const next = Promise.withResolvers();
        const holdNext = async route => { await next.promise; await route.continue(); };
        await page.evaluate(() => { window.fixtureFirstSlip = document.querySelector('[data-slip-key]'); });
        await page.route(secondPage, holdNext);
        const moreStarted = performance.now();
        try {
          await Promise.all([page.waitForRequest(request => secondPage(new URL(request.url()))), load.scrollIntoViewIfNeeded()]);
          await load.and(screen.locator('[aria-busy="true"]')).waitFor();
          const pendingMs = Math.round(performance.now() - moreStarted);
          assert(await screen.locator('[data-slip-key]').count() === 20, 'Show More keeps the accepted first archive page visible');
          next.resolve();
          await screen.locator('[data-slip-key="synthetic-archive-slip-40"]').waitFor();
          const unique = await screen.locator('[data-slip-key]').evaluateAll(rows => new Set(rows.map(row => row.dataset.slipKey)).size);
          assert(unique === 40 && await screen.locator('[data-summary-count="pending"]').textContent() === '65',
            'Show More appends a full page and preserves the period count');
          assert(await page.evaluate(() => window.fixtureFirstSlip === document.querySelector('[data-slip-key]')),
            'Appending the archive leaves the first rendered row mounted');
          results.push({ screen: 'best-slips-navigation', theme, width, shellMs, readyMs, archiveStartMs, initialRequests, retry: fail,
            loadMorePendingMs: pendingMs, loadMoreReadyMs: Math.round(performance.now() - moreStarted), rows: unique });
        } finally {
          next.resolve();
          await page.unroute(secondPage, holdNext);
        }
      } finally {
        release();
        committed.resolve();
        await scheduled;
        await page.unroute(shellFlight, holdShell);
        await page.unroute(archive, intercept);
        await page.context().clearCookies({ name: unavailableSeed });
      }
    }
    assert(errors.length === 0, errors.join('\n'));
    assert(speculative.every(body => !body.includes('synthetic-archive-slip')), 'Speculative Best Slips prefetches may not stream an archive row');
    results.push({ screen: 'best-slips-prefetch', checkedFlightResponses: speculative.length });
    return results;
  } finally {
    page.off('pageerror', onError);
    page.off('response', observePrefetch);
  }
}

/** Exercise deep pagination, transient failure, an atomic rebase and guest history in both themes. */
export async function verifyMatchesContinuation(page, origin) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const listEndpoint = url => url.pathname === '/api/matches';
  const matches = new URL('/en/matches?when=today&result=all', origin);
  const list = page.locator('[data-feed-match-results]');
  const rows = list.locator('[data-fixture-id]');
  const load = page.locator('[data-feed-pagination] [data-show-more]');
  const guest = 'synthetic-match-history-guest';
  const shifted = 'synthetic-match-history-shift';
  const results = [];
  async function checkedSize(expected) {
    await page.waitForFunction(size => document.querySelectorAll('[data-feed-match-results] [data-fixture-id]').length === size, expected);
    const unique = await rows.evaluateAll(elements => new Set(elements.map(element => element.dataset.fixtureId)).size);
    assert(unique === expected, 'Loaded matches must have unique fixture IDs');
  }
  async function openSlips() {
    const navigation = page.locator('[data-responsive-navigation]:visible').first();
    const link = navigation.locator('a[data-nav-key="best-slips"]:visible').first();
    if (!await link.isVisible()) await navigation.locator('[data-nav-more] summary:visible').click();
    await link.click();
    await page.waitForURL(url => url.pathname === '/en/slips');
    await page.locator('[data-best-slips-page]').waitFor();
  }
  async function heldRead(action, check) {
    const calls = [], continuing = [], first = Promise.withResolvers(), release = Promise.withResolvers();
    const intercept = route => {
      calls.push(new URL(route.request().url()));
      first.resolve();
      const result = release.promise.then(() => route.continue());
      continuing.push(result);
      return result;
    };
    await page.route(listEndpoint, intercept);
    try {
      const started = performance.now();
      await Promise.all([action(), page.waitForRequest(request => listEndpoint(new URL(request.url()))), first.promise]);
      await check(calls, release.resolve, started);
    } finally {
      release.resolve();
      try { await Promise.all(continuing); }
      finally { await page.unroute(listEndpoint, intercept); }
    }
  }
  await page.context().addCookies([{ name: guest, value: '1', url: origin }]);
  try {
    for (const { theme, width } of [{ theme: 'light', width: 390 }, { theme: 'dark', width: 1440 }]) {
      await page.context().clearCookies({ name: shifted });
      await page.goto(origin);
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.goto(matches.href);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      await page.waitForFunction(() => document.querySelectorAll('[data-feed-match-results] [data-fixture-id]').length === 50);
      await openSlips();
      await heldRead(() => page.goBack({ waitUntil: 'commit' }), async (calls, release) => {
        assert(calls.length === 1 && (calls[0].searchParams.get('page') ?? '1') === '1' && !calls[0].searchParams.has('through'),
          'The return quietly requests one current list page');
        assert(await rows.count() === 50 && await list.getAttribute('aria-busy') !== 'true',
          'An older snapshot of the same guest page remains usable while its history refresh is held');
        release();
        await page.waitForURL(matches.href);
      });
      await heldRead(() => load.scrollIntoViewIfNeeded(), async (calls, release, started) => {
        await load.and(page.locator('[aria-busy="true"]')).waitFor();
        const pendingMs = Math.round(performance.now() - started);
        assert(await rows.count() === 50, 'Show More keeps the accepted first Matches page visible');
        assert(calls.length === 1 && calls[0].searchParams.get('page') === '2' && calls[0].searchParams.has('prefix')
          && calls[0].searchParams.get('rebase') === '1' && !calls[0].searchParams.has('through'), 'Show More starts one checked next-page request');
        release();
        await checkedSize(100);
        results.push({ screen: 'matches-continuation', theme, width, loadMorePendingMs: pendingMs,
          loadMoreReadyMs: Math.round(performance.now() - started), rows: 100, quietHistory: true });
      });
      await openSlips();
      await heldRead(() => page.goBack({ waitUntil: 'commit' }), async (calls, release) => {
        assert(calls.length === 1 && calls[0].searchParams.get('through') === '2',
          'The two-page history return restores the exact window with one request');
        release();
        await checkedSize(100);
      });
      for (const [next, expected, fault] of [[3, 150, 503], [4, 200, 'order-changed'], [5, 250, 'connection'], [6, 293, null]]) {
        const calls = [];
        if (fault === 'order-changed') await page.context().addCookies([{ name: shifted, value: '1', url: origin }]);
        const initialFirst = await rows.first().getAttribute('data-fixture-id');
        const continuation = url => listEndpoint(url) && (url.searchParams.get('through') === String(next)
          || url.searchParams.get('page') === String(next) && url.searchParams.has('prefix'));
        const intercept = route => {
          const url = new URL(route.request().url());
          calls.push(url.searchParams.has('prefix') ? 'page' : 'rebase');
          if (fault === 'connection' && calls.length <= 2) return route.abort();
          if (typeof fault === 'number' && calls.length === 1) return route.fulfill({ status: fault, json: { error: 'test' },
            headers: { 'Retry-After': '0' } });
          return route.continue();
        };
        await page.route(continuation, intercept);
        try {
          const started = performance.now();
          await load.evaluate(button => button.click());
          if (fault === 'connection') {
            await page.locator('[data-feed-pagination] [data-show-more-status]').waitFor();
            await checkedSize(expected - 50);
            await load.evaluate(button => button.click());
          }
          await checkedSize(expected);
          const sequence = fault === 503 ? ['page', 'page']
            : fault === 'connection' ? ['page', 'page', 'page'] : ['page'];
          assert(JSON.stringify(calls) === JSON.stringify(sequence), `Page ${next} must read ${sequence.join(', ')} exactly`);
          if (fault === 'order-changed') {
            assert(await rows.first().getAttribute('data-fixture-id') !== initialFirst, 'One response replaces a changed visible prefix');
          }
          results.push({ screen: 'matches-deep-continuation', theme, width, rows: expected, requests: calls.length,
            fault, loadMoreReadyMs: Math.round(performance.now() - started) });
        } finally { await page.unroute(continuation, intercept); }
      }
      assert(!await load.isVisible(), 'No continuation control remains after the verified final page');
    }
    return results;
  } finally {
    await page.context().clearCookies({ name: guest });
    await page.context().clearCookies({ name: shifted });
  }
}

/** Exercise a direct archive read that fails before the browser can recover it. */
export async function verifyColdBestSlipsRetry(page, origin) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [], results = [];
  const onError = error => errors.push(error.message);
  const archive = url => url.origin === origin && url.pathname === '/api/best-slips';
  const archiveRequest = request => request.method() === 'GET' && archive(new URL(request.url()));
  const query = '?period=today&status=pending&page=1&oddsBand=1.5-5';
  const cookie = 'synthetic-best-slips-unavailable';
  const unavailableTitle = 'Slips could not be loaded. Please try again.';
  const screen = page.locator('[data-best-slips-page]');
  page.on('pageerror', onError);
  await page.context().addCookies([{ name: cookie, value: '1', url: origin }]);
  try {
    await page.goto(origin);
    for (const { theme, width } of [{ theme: 'light', width: 390 }, { theme: 'dark', width: 1440 }]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      const requests = [];
      const manualStarted = Promise.withResolvers();
      const release = Promise.withResolvers();
      let quietFlight, manualFlight;
      const intercept = route => {
        requests.push(new URL(route.request().url()).search);
        if (requests.length === 1) {
          // Keep the quiet fallback pending until the explicit retry replaces it.
          quietFlight = manualStarted.promise.then(() => route.abort()).catch(() => {});
          return quietFlight;
        }
        if (requests.length !== 2) return route.continue();
        manualStarted.resolve();
        manualFlight = release.promise.then(() => route.continue());
        return manualFlight;
      };
      await page.route(archive, intercept);
      try {
        const [document] = await Promise.all([
          page.goto(origin + '/en/slips', { waitUntil: 'commit' }),
          page.waitForRequest(archiveRequest),
        ]);
        const alert = screen.getByRole('alert');
        await alert.getByRole('heading', { name: unavailableTitle, exact: true }).waitFor();
        assert(document?.ok() && (await document.text()).includes(unavailableTitle),
          'The direct Best Slips document must contain the archive failure');
        await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
        const timeOrigin = await page.evaluate(() => {
          window.fixtureColdArchiveHeader = document.querySelector('[data-app-header]');
          return performance.timeOrigin;
        });
        const sameDocumentAndHeader = () => page.evaluate(start => performance.timeOrigin === start
          && window.fixtureColdArchiveHeader instanceof HTMLElement
          && window.fixtureColdArchiveHeader === document.querySelector('[data-app-header]'), timeOrigin);

        await Promise.all([
          page.waitForRequest(archiveRequest),
          alert.getByRole('button', { name: 'Try again', exact: true }).click(),
        ]);
        const pending = screen.and(page.locator('[data-best-slips-initial-loading][aria-busy="true"]'));
        await pending.locator('[data-best-slips-filter-trigger]').waitFor({ timeout: 5000 });
        await alert.waitFor({ state: 'hidden' });
        assert(await sameDocumentAndHeader(), 'A cold archive retry must preserve the document and shared header');
        assert(await pending.locator('[data-slip-key], [role="status"]').count() === 0,
          'A pending cold archive retry must not report results or empty coverage');

        const response = page.waitForResponse(value => archiveRequest(value.request()) && value.status() === 200);
        release.resolve();
        await response;
        await screen.locator('[data-slip-key="synthetic-archive-slip"]').waitFor();
        assert(await pending.count() === 0 && await alert.count() === 0, 'The recovered archive must clear pending and error feedback');
        assert(await screen.locator('[data-summary-count="pending"]').textContent() === '65', 'The recovered archive must show its actual count');
        assert(await sameDocumentAndHeader(), 'The recovered archive must not reload or remount shared navigation');
        assert(requests.length === 2 && requests.every(request => request === query),
          'The quiet fallback and manual retry must request the same canonical cohort once each');
        results.push({ screen: 'cold-best-slips-retry', theme, width, requests: requests.length });
      } finally {
        manualStarted.resolve();
        release.resolve();
        await Promise.all([quietFlight, manualFlight]);
        await page.unroute(archive, intercept);
      }
    }
    assert(errors.length === 0, errors.join('\n'));
    return results;
  } finally {
    await page.context().clearCookies({ name: cookie });
    page.off('pageerror', onError);
  }
}

/** Settle slips between requests and verify a single coherent numbered window. */
export async function verifyBestSlipsContinuation(page, origin) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const cookie = "synthetic-best-slips-epoch", results = [];
  const screen = page.locator("[data-best-slips-page]");
  const load = screen.locator("[data-show-more]");
  const validSlips = () => screen.locator("[data-slip-key]").evaluateAll(rows => rows.map(row => row.dataset.slipKey));
  const pending = () => screen.locator('[data-summary-count="pending"]').textContent();
  const windowAt = through => url => url.origin === origin && url.pathname === "/api/best-slips" && url.searchParams.get("through") === String(through);
  const epoch = value => page.context().addCookies([{ name: cookie, value, url: origin }]);
  const readWindow = async (through) => {
    const [response] = await Promise.all([page.waitForResponse(value => windowAt(through)(new URL(value.url()))), load.evaluate(button => button.click())]);
    assert(response.ok(), "The numbered window must be available");
    return response.json();
  };
  try {
    for (const { theme, width } of [{ theme: "light", width: 390 }, { theme: "dark", width: 1440 }]) {
      await page.setViewportSize({ width, height: 900 });
      await page.context().clearCookies({ name: cookie });
      await page.goto(origin + "/en/slips");
      await page.evaluate(value => localStorage.setItem("goal-hint-theme", value), theme);
      await page.reload();
      await page.waitForFunction(value => document.querySelector('meta[name="color-scheme"]')?.content === value, theme);
      await load.waitFor();
      const original = await validSlips();
      assert(original.length === 20 && await pending() === "65", "The active period starts with 20 visible slips and ready counts");
      await page.route(windowAt(2), route => route.fulfill({ status: 503, json: { error: "unavailable" } }), { times: 1 });
      await load.evaluate(button => button.click());
      await screen.getByRole("button", { name: "Try again", exact: true }).waitFor();
      assert(JSON.stringify(await validSlips()) === JSON.stringify(original) && await pending() === "65",
        "A failed append keeps the accepted slips and performance counts");
      const stableAt = performance.now(), stable = await readWindow(2);
      await screen.locator('[data-slip-key="synthetic-archive-slip-40"]').waitFor();
      assert(stable.reusedPrefix && stable.pages.length === 1 && (await validSlips()).length === 40,
        "An unchanged archive sends only the next page");
      const stableMs = Math.round(performance.now() - stableAt);
      await epoch("settled");
      const settledAt = performance.now(), settled = await readWindow(3);
      await screen.locator('[data-slip-key="synthetic-archive-slip-64"]').waitFor();
      const updated = await validSlips();
      assert(!settled.reusedPrefix && settled.pages.length === 3 && updated.length === 60 && new Set(updated).size === 60
        && updated[0] === "synthetic-archive-slip-5" && await pending() === "61",
      "A live settlement rebases in one request with unique rows and fresh counts");
      const settledMs = Math.round(performance.now() - settledAt);
      const last = await readWindow(4);
      await load.waitFor({ state: "hidden" });
      const complete = await validSlips();
      assert(last.reusedPrefix && last.pages.length === 1 && complete.length === 61 && new Set(complete).size === 61,
        "A fourth numbered page can still use the checked window and reach the end");
      await page.context().clearCookies({ name: cookie });
      // Use a new history entry so this case begins with one displayed page.
      await page.goto(origin);
      await page.goto(origin + "/en/slips");
      await load.waitFor();
      await epoch("shrink");
      const shrunk = await readWindow(2);
      await load.waitFor({ state: "hidden" });
      assert(!shrunk.reusedPrefix && shrunk.pages.length === 1 && (await validSlips()).length === 15 && await pending() === "15",
        "A continuation that reaches the new end presents the full current result");
      results.push({ theme, width, stableMs, settledMs, stableRows: 40, rebasedRows: 60, completedRows: 61, terminalRows: 15 });
    }
    return results;
  } finally { await page.context().clearCookies({ name: cookie }); }
}

/** Run against verify-app-loading-rendering.py's isolated server using a Playwright page. */
export async function verifyAppLoading(page, origin) {
  const failures = [], results = [];
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const onError = error => failures.push(error.message);
  const onConsole = message => { if (message.type() === 'error' && /hydrat|react error|did not match/i.test(message.text())) failures.push(message.text()); };
  page.on('pageerror', onError); page.on('console', onConsole);
  let summaryRequests = 0;
  const onRequest = request => { if (new URL(request.url()).pathname === '/api/matches/summary') summaryRequests++; };
  page.on('request', onRequest);
  try {
    for (const theme of ['light', 'dark']) for (const width of [320, 360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      summaryRequests = 0;
      await page.goto(`${origin}/en/matches?browser=1`, { waitUntil: 'commit' });
      const summary = page.locator('[data-performance-summary="matches"]').first();
      await summary.waitFor({ state: 'visible' });
      assert(await summary.getAttribute('aria-busy') === 'true', `${theme}/${width}: summary must render while pending`);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      await page.evaluate(() => document.fonts.ready);
      const { height, background, pending } = await summary.evaluate(element => ({ height: element.getBoundingClientRect().height,
        background: getComputedStyle(element).backgroundColor, pending: element.getAttribute('aria-busy') === 'true' }));
      assert(pending, `${theme}/${width}: the pending geometry must be measured before the summary is ready`);
      assert(await page.getByRole('progressbar', { name: /loading/i }).count() === 0, 'Streaming performance must keep the header progress quiet');
      assert((await summary.textContent()).includes('Won'), 'Pending summaries retain outcome labels');
      if (width === 390) await page.screenshot({ path: `output/playwright/loading-matches-${theme}.png` });
      await page.locator('[data-feed-performance-state="ready"]').waitFor();
      await page.getByRole('progressbar', { name: /loading/i }).waitFor({ state: 'hidden' });
      const readyHeight = await summary.evaluate(element => element.getBoundingClientRect().height);
      assert(Math.abs(readyHeight - height) < 1, `${theme}/${width}: summary height changed (${height} → ${readyHeight})`);
      assert(await summary.evaluate(element => getComputedStyle(element).backgroundColor) === background, `${theme}/${width}: loading colors differ from the selected theme`);
      assert(summaryRequests === 0, 'The streamed summary must not trigger an immediate duplicate API read');
      assert(await summary.locator('[data-summary-count="all"]').textContent() === '55'
        && await page.locator('[data-fixture-id]').count() === 50, 'The full-period count stays at 55 while the first page shows 50 fixtures');
      assert(await summary.locator('[data-summary-result="all"]').getAttribute('aria-pressed') === 'true', 'Matches starts with all eligible outcomes');
      assert(await summary.locator('[data-summary-predicted], [data-summary-unavailable]').count() === 0, 'Coverage has no separate summary row');
      assert(await summary.locator('[data-summary-result="won"]').getAttribute('aria-label') === 'Won: 10', 'Audited figures must replace unknown counts');
      assert(await page.evaluate(() => document.querySelectorAll('main').length === 1 && document.documentElement.scrollWidth <= innerWidth), `${theme}/${width}: landmark or viewport overflow`);
      if (width === 390 || width === 1440) await page.screenshot({ path: `output/playwright/ready-matches-${theme}-${width}.png` });
      results.push({ screen: 'matches', theme, width, stableSummaryHeight: height, duplicateSummaryRequests: summaryRequests });

      if (theme === 'light' && width === 390) {
        const catalogueUrl = '**/api/matches/markets';
        const catalogue = Promise.withResolvers();
        const holdCatalogue = async route => {
          await catalogue.promise;
          await route.fulfill({ json: { marketPicks: [] } });
        };
        const resultsPanel = page.locator('[id$="-markets-results"]');
        const busyPanel = resultsPanel.and(page.locator('[aria-busy="true"]'));
        await page.route(catalogueUrl, holdCatalogue);
        try {
          assert(await busyPanel.count() === 0, 'A closed Markets dialog without a catalogue stays idle');
          await page.locator('[data-feed-filters] [data-search-filters]').click();
          const filters = page.getByRole('dialog', { name: 'Filters', exact: true });
          assert(await busyPanel.count() === 0, 'Opening Filters leaves the closed Markets dialog idle');
          await filters.locator('[data-market-trigger]').click();
          await busyPanel.waitFor({ state: 'visible' });
          catalogue.resolve();
          await busyPanel.waitFor({ state: 'detached' });
          await page.keyboard.press('Escape');
          await resultsPanel.waitFor({ state: 'hidden' });
          await page.keyboard.press('Escape');
          await page.getByRole('progressbar', { name: /loading/i }).waitFor({ state: 'hidden' });
          results.push({ screen: 'matches', theme, width, marketCatalogueBusyOnlyWhenOpen: true });
        } finally {
          catalogue.resolve();
          await page.unroute(catalogueUrl, holdCatalogue);
        }
      }

      await page.goto(`${origin}/en/performance?stream=1&browser=1`, { waitUntil: 'commit' });
      await page.locator('[data-performance-dashboard]').waitFor({ state: 'visible' });
      await Promise.all(['#individual-performance', '#published-performance', '#league-performance']
        .map(heading => page.locator(heading).waitFor({ state: 'visible' })));
      assert(await page.locator('[data-published-slip], [data-prediction-performance]').count() === 0,
        'The dashboard shell renders all report headings while both reads are pending');
      await page.locator('[data-published-slip]').first().waitFor();
      assert(await page.locator('[data-prediction-performance]').count() === 0, 'The faster publication report must render independently');
      await page.locator('[data-prediction-performance]').first().waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}/${width}: performance overflow`);
      if (width === 390 || width === 1440) await page.screenshot({ path: `output/playwright/ready-performance-${theme}-${width}.png` });
      results.push({ screen: 'performance', theme, width, independentReports: true });
    }
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.goto(`${origin}/en/slips`, { waitUntil: 'commit' });
      await page.locator('[data-best-slips-loading]').waitFor({ state: 'visible' });
      assert(await page.getByRole('progressbar', { name: /loading/i }).count() === 1, 'Pending Best Slips uses one header progress bar');
      assert(await page.locator('[data-slip-skeleton]').count() === 0, 'Pending Best Slips has no separate skeleton');
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      const artwork = await page.locator('[data-mobile-app-header] [data-header-brand]').getAttribute('src');
      assert(theme === 'dark' ? artwork?.startsWith('data:image/svg+xml,') : artwork?.endsWith('/goal-hint-header-primary.svg'),
        'Pending header artwork must follow the selected theme');
      assert(await page.locator('[data-best-slips-loading] [data-slip-result="won"]').count() === 1, 'Homepage filters must render while its read is pending');
      await page.screenshot({ path: `output/playwright/loading-home-${theme}.png` });
      await page.locator('[data-best-slips-page]').waitFor({ state: 'visible' });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Homepage viewport overflow');
      results.push({ screen: 'home', theme, width: 390, immediateFilters: true });
    }
    results.push(...await verifyShellHydration(page.context().browser(), origin));
    results.push(...await verifyBestSlipsNavigation(page, origin));
    results.push(...await verifyMatchesContinuation(page, origin));
    results.push(...await verifyColdBestSlipsRetry(page, origin));
    for (const theme of ['light', 'dark']) {
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      summaryRequests = 0;
      const summaryUrl = /\/api\/matches\/summary(?:\?|$)/u;
      await page.route(summaryUrl, route => route.fulfill({ status: 503, body: '{}' }), { times: 1 });
      await page.goto(`${origin}/en/matches?fail=1`);
      const scheduled = page.locator('[data-feed-summary-retry="true"]');
      await scheduled.waitFor();
      assert(await scheduled.locator('[data-performance-summary="matches"]').getAttribute('aria-busy') === 'true',
        'The same summary cards stay busy until the initial automatic retry finishes');
      assert(await scheduled.locator('[data-performance-unavailable]').count() === 0, 'A scheduled recovery must not flash unavailable feedback');
      await page.locator('[data-feed-performance-state="unavailable"]').waitFor();
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      const progress = page.getByRole('progressbar', { name: /loading/i });
      await progress.waitFor({ state: 'hidden' });
      assert(await page.locator('[data-performance-summary="matches"] [data-summary-result="won"]').isDisabled(), 'Unknown result counts cannot be selected');
      let release, resumed;
      const hold = new Promise(resolve => { release = resolve; });
      const delay = route => { resumed = hold.then(() => route.continue()); return resumed; };
      await page.route(summaryUrl, delay);
      try {
        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await progress.waitFor({ state: 'visible' });
        assert(await page.locator('[data-feed-performance-state="loading"]').isVisible(), 'An explicit retry marks the summary busy');
        assert(await page.getByRole('button', { name: 'Try again', exact: true }).isDisabled(), 'The retry stays visible and cannot be submitted twice');
      } finally {
        release();
        await resumed;
        await page.unroute(summaryUrl, delay);
      }
      await page.locator('[data-feed-performance-state="ready"]').waitFor();
      await progress.waitFor({ state: 'hidden' });
      assert(summaryRequests === 2, 'One automatic failure exposes one explicit retry through the current endpoint');
      results.push({ screen: 'matches', theme, retry: true, requests: summaryRequests });
    }
    await page.clock.install();
    const summaryUrl = /\/api\/matches\/summary(?:\?|$)/u;
    for (const theme of ['light', 'dark']) {
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      let attempts = 0;
      let release, resumed;
      const hold = new Promise(resolve => { release = resolve; });
      const failOnce = async route => {
        if (++attempts === 1) await route.fulfill({ status: 503, headers: { 'Retry-After': '12' }, body: '{}' });
        else { await (resumed = hold.then(() => route.continue())); }
      };
      await page.route(summaryUrl, failOnce);
      try {
        const failed = page.waitForResponse(response => summaryUrl.test(response.url()) && response.status() === 503);
        await page.goto(`${origin}/browser-matches`);
        await failed;
        const scheduled = page.locator('[data-feed-summary-retry="true"]');
        await scheduled.waitFor();
        const rows = await page.locator('[data-fixture-id]').count();
        const footprint = (await scheduled.boundingBox()).height;
        assert(await scheduled.locator('[data-performance-unavailable]').count() === 0, 'Unavailable feedback stays hidden during the protected wait');
        await page.clock.fastForward(11_000);
        assert(attempts === 1, 'A transient summary failure must respect Retry-After');
        const started = page.waitForRequest(request => summaryUrl.test(request.url()));
        await page.clock.fastForward(2_000);
        await started;
        assert(await scheduled.isVisible(), 'The initial retry remains marked while its response is in flight');
        release();
        const ready = page.locator('[data-feed-performance-state="ready"]');
        await ready.waitFor();
        assert(Math.abs((await ready.boundingBox()).height - footprint) < 1, 'Recovering the summary must not resize the cards');
        assert(attempts === 2 && rows === await page.locator('[data-fixture-id]').count(), 'The same cohort auto-recovers without clearing the list');
        assert(await page.getByRole('progressbar', { name: /loading/i }).count() === 0, 'Automatic recovery stays quiet');
        results.push({ screen: 'matches', theme, automaticRetry: true, attempts, retainedRows: rows });
      } finally {
        release();
        await resumed;
        await page.unroute(summaryUrl, failOnce);
      }
    }
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference' });
      await page.evaluate(mode => localStorage.setItem('goal-hint-theme', mode), theme);
      await page.goto(`${origin}/en/matches`);
      await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, theme);
      const progress = page.getByRole('progressbar', { name: /loading/i });
      const track = page.locator('[data-navigation-progress]:visible').first();
      const busy = page.locator('[data-feed-results]');
      const rows = page.locator('[data-fixture-id]');
      const count = await rows.count();
      await page.evaluate(() => document.querySelector('main').setAttribute('data-navigation-pending', ''));
      await progress.waitFor({ state: 'visible' });
      if (theme === 'dark') assert(await progress.evaluate(element => getComputedStyle(element).animationName) === 'none', 'Reduced motion keeps the loading segment static');
      // Finish the track deadline while leaving the moving segment alone.
      await track.evaluate(element => element.getAnimations().forEach(animation => animation.finish()));
      await progress.waitFor({ state: 'hidden' });
      await page.evaluate(() => {
        const pending = document.createElement('span');
        pending.dataset.foregroundTest = '';
        pending.setAttribute('aria-busy', 'true');
        document.querySelector('main').append(pending);
      });
      await progress.waitFor({ state: 'visible' });
      await page.locator('[data-foreground-test]').evaluate(element => element.remove());
      await progress.waitFor({ state: 'hidden' });
      await page.evaluate(() => document.querySelector('main').setAttribute('data-app-loading', ''));
      await progress.waitFor({ state: 'visible' });
      await page.evaluate(() => {
        document.querySelector('main').removeAttribute('data-app-loading');
        document.querySelector('main').removeAttribute('data-navigation-pending');
      });
      await progress.waitFor({ state: 'hidden' });

      let release, intercepted;
      const held = new Promise(resolve => { release = resolve; });
      const target = /\/en\/matches\?.*result=won/u;
      const delay = route => intercepted = held.then(() => route.continue());
      await page.route(target, delay, { times: 1 });
      try {
        const requestReady = page.waitForRequest(request => target.test(request.url()));
        await page.locator('[data-summary-result="won"]').click();
        await requestReady;
        await progress.waitFor({ state: 'visible' });
        assert(await busy.getAttribute('aria-busy') === 'true', 'A pending filter update marks the current list busy');
        await page.clock.fastForward(15_100);
        const retry = page.locator('[data-feed-navigation-retry] a');
        await retry.waitFor();
        await progress.waitFor({ state: 'hidden' });
        assert(await busy.getAttribute('aria-busy') === 'false' && await rows.count() === count, 'A stalled update restores the existing list and its controls');
        assert(target.test(new URL(await retry.getAttribute('href'), origin).href), 'Retry keeps the exact requested filter');
      } finally {
        release();
        await intercepted;
        await page.unroute(target, delay);
      }
      // A response that eventually arrives can still update the retained list.
      await page.waitForURL(target);
      results.push({ screen: 'matches', theme, boundedProgress: true, retainedRows: count });
    }
    assert(failures.length === 0, failures.join('\n'));
    return { passed: results.length, results, hydrationErrors: failures };
  } finally {
    await page.emulateMedia({ reducedMotion: null });
    page.off('pageerror', onError); page.off('console', onConsole); page.off('request', onRequest);
  }
}
