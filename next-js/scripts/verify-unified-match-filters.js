/* eslint-disable @typescript-eslint/no-unused-vars -- Playwright CLI evaluates this function through run-code --filename. */
/** Run against scripts/verify-app-loading-rendering.py --serve (synthetic 55-match cohort). */
async function verifyUnifiedMatchFilters(page) {
  const origin = new URL(page.url()).origin;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname)) throw new Error("Use a local acceptance fixture.");
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const segment = (field, part) => field.locator(`[data-date-part="${part}"]`);
  const dateText = field => field.evaluate(node => [...node.children].map(child => child.value ?? child.textContent).join(''));
  const pasteDate = (field, value) => field.locator('input').first().evaluate((node, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, value);
  async function checkGrouping(target, activate = control => control.click(), verifyHistory = false) {
    const opener = target.locator('[data-feed-filters] [data-search-filters]');
    const dialog = target.getByRole('dialog', { name: 'Filters', exact: true });
    const mode = dialog.locator('button[data-feed-group-by][role="combobox"]');
    const sort = dialog.locator('button[data-feed-group-sort][role="combobox"]');
    const sections = target.locator('[data-feed-group]');
    const groupOptions = ['Kickoff time', 'League'];
    const sharedSorts = ['Highest chance', 'Lowest chance', 'Highest odds', 'Lowest odds', 'Market (A–Z)'];
    const current = async control => (await control.locator('[data-select-value] [data-current]').innerText()).trim();
    const open = async (control, name, expected) => {
      await activate(control);
      const listbox = dialog.getByRole('listbox', { name, exact: true });
      await listbox.waitFor();
      const options = (await listbox.getByRole('option').allTextContents()).map(text => text.trim());
      assert(options.join('|') === expected.join('|'), `${name} offers only ${expected.join(', ')}`);
      assert(await listbox.getAttribute('id') === await control.getAttribute('aria-controls')
        && await listbox.getByRole('option', { selected: true }).count() === 1, `${name} has one accessible current option`);
      return listbox;
    };
    const choose = (listbox, name) => activate(listbox.getByRole('option', { name, exact: true }));
    const ids = async () => sections.locator('[data-fixture-id]').evaluateAll(rows => rows.map(row => row.dataset.fixtureId).sort());
    const before = target.url(), originalRows = await ids();
    assert(await target.locator('button[data-feed-group-by]:visible, button[data-feed-group-sort]:visible').count() === 0,
      'Grouping controls are inside Filters');
    await activate(opener);
    await dialog.waitFor();
    assert(originalRows.length > 0 && await current(mode) === 'Kickoff time' && await current(sort) === 'Feed order',
      'Matches starts in kickoff sections in feed order');
    const kickoffSorts = await open(sort, 'Sort by', ['Feed order', 'League (A–Z)', 'Country (A–Z)', ...sharedSorts]);
    await activate(sort);
    await kickoffSorts.waitFor({ state: 'hidden' });
    await choose(await open(mode, 'Group by', groupOptions), 'League');
    assert(await current(sort) === 'Earliest first', 'League sections start with earliest kickoff');
    await choose(await open(sort, 'Sort by', ['Earliest first', ...sharedSorts]), 'Market (A–Z)');
    await choose(await open(mode, 'Group by', groupOptions), 'Kickoff time');
    assert(await current(sort) === 'Market (A–Z)', 'Switching grouping preserves a compatible sort');
    await choose(await open(mode, 'Group by', groupOptions), 'League');
    assert(await current(sort) === 'Market (A–Z)' && target.url() === before && (await ids()).join(',') === originalRows.join(',')
      && await target.locator('[data-feed-group^="league:"]').count() === 0, 'Draft grouping and sorting leave the applied results and URL alone');
    await target.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await activate(opener);
    assert(await current(mode) === 'Kickoff time' && await current(sort) === 'Feed order', 'Cancel discards the grouping draft');
    await choose(await open(mode, 'Group by', groupOptions), 'League');
    await activate(dialog.getByRole('button', { name: 'Reset Filters', exact: true }));
    assert(await current(mode) === 'Kickoff time' && await current(sort) === 'Feed order' && target.url() === before,
      'Reset restores default grouping within the draft');
    await target.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (!verifyHistory) return;

    await activate(opener);
    await choose(await open(mode, 'Group by', groupOptions), 'League');
    await choose(await open(sort, 'Sort by', ['Earliest first', ...sharedSorts]), 'Market (A–Z)');
    await activate(dialog.getByRole('button', { name: 'Apply Filters', exact: true }));
    await target.waitForURL(url => url.searchParams.get('groupBy') === 'league' && url.searchParams.get('groupSort') === 'market');
    await target.locator('[data-feed-group^="league:"]').first().waitFor();
    assert((await ids()).join(',') === originalRows.join(','), 'Applying display preferences keeps the same loaded fixtures');
    const applied = target.url();
    await activate(opener);
    assert(await current(mode) === 'League' && await current(sort) === 'Market (A–Z)', 'Reopening restores applied group and sort');
    await activate(dialog.getByRole('button', { name: 'Reset Filters', exact: true }));
    assert(await current(mode) === 'Kickoff time' && await current(sort) === 'Feed order' && target.url() === applied,
      'Reset does not replace the applied URL without Apply');
    await target.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await target.goBack();
    await target.waitForURL(before);
    await target.locator('[data-feed-group^="kickoff:"]').first().waitFor();
    await target.goForward();
    await target.waitForURL(applied);
    await target.locator('[data-feed-group^="league:"]').first().waitFor();
    await target.goBack();
    await target.waitForURL(before);
    await target.locator('[data-feed-group^="kickoff:"]').first().waitFor();
  }
  async function checkKeyboardViewport(picker) {
    const expected = { top: 88, height: 300 };
    await picker.evaluate((_popup, { height, top }) => {
      Object.defineProperties(window.visualViewport, {
        height: { value: height, configurable: true }, offsetTop: { value: top, configurable: true },
      });
      window.visualViewport.dispatchEvent(new Event("resize"));
    }, expected);
    try {
      await page.waitForFunction(({ height, top }) => {
        const popup = document.activeElement?.closest('[data-select-popup]');
        const options = popup?.querySelector('[role="listbox"]');
        if (!popup || !options || options.children.length < 3) return false;
        const bounds = popup.getBoundingClientRect(), search = document.activeElement.getBoundingClientRect();
        const actions = [...popup.querySelectorAll('button')].slice(-2);
        const list = options.getBoundingClientRect();
        return search.top >= bounds.top && search.bottom <= list.top && list.height >=
            options.children[2].getBoundingClientRect().bottom - options.children[0].getBoundingClientRect().top - 1
          && actions.every(action => {
            const button = action.getBoundingClientRect();
            return button.top >= list.bottom && button.bottom <= bounds.bottom
              && button.left >= bounds.left && button.right <= bounds.right;
          })
          && bounds.top >= top && bounds.bottom <= top + height && bounds.bottom >= top + height - 12;
      }, expected);
    } finally {
      await page.evaluate(() => {
        delete window.visualViewport.height;
        delete window.visualViewport.offsetTop;
        window.visualViewport.dispatchEvent(new Event("resize"));
      });
    }
  }
  const results = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  async function ready() {
    await page.locator('[data-feed-filters] [data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: "attached" });
    await page.locator('[data-feed-performance-state="ready"]').waitFor({ state: "attached" });
    await page.evaluate(() => document.fonts.ready);
  }
  for (const mode of ["light", "dark"]) for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${origin}/en/matches?when=today&result=all&picks=all`);
    await page.evaluate(value => localStorage.setItem("goal-hint-theme", value), mode);
    await page.reload(); await ready();
    await page.waitForFunction(mode => document.querySelector('meta[name="color-scheme"]')?.content === mode, mode);
    const form = page.locator('[data-feed-filters]'), opener = form.locator('[data-search-filters]');
    const dialog = page.getByRole('dialog', { name: 'Filters', exact: true });
    assert((await opener.innerText()).trim() === (width >= 1024 ? 'Advanced Filters' : 'Filters'), 'The filter label follows the viewport');
    const toolbar = await form.evaluate(element => {
      const row = element.querySelector('[data-feed-toolbar]'), league = row.querySelector('[data-searchable-select] [data-select-trigger]');
      const calendar = row.querySelector('[data-feed-calendar]'), filter = row.querySelector('[data-search-filters]');
      const summary = element.querySelector('[data-performance-summary="matches"]'), search = element.querySelector('[data-feed-search]');
      const strip = row.querySelector('[data-date-strip-days]'), arrows = [...row.querySelectorAll('[data-date-strip-arrow]')];
      const [picker, date, button, performance, field] = [league, calendar, filter, summary, search].map(node => node.getBoundingClientRect());
      const stripBounds = strip.getBoundingClientRect();
      const [earlier, later] = arrows.map(node => node.getBoundingClientRect());
      const controlHeight = parseFloat(getComputedStyle(row).getPropertyValue('--form-control-height'));
      return { sameRow: [picker, date, button].every(box => Math.abs(box.top - picker.top) < 1 && box.height === controlHeight),
        ordered: performance.bottom <= picker.top && picker.right < date.left && date.right < button.left && button.bottom <= field.top,
        labeled: league.getAttribute('aria-label') === 'League: All leagues'
          && /^Open calendar\. Selected date: .*\d{4}$/u.test(calendar.getAttribute('aria-label'))
          && /^\d{1,2}$/u.test(calendar.textContent.trim()) && !!calendar.querySelector('svg text'),
        fullWidthSearch: Math.abs(field.width - row.clientWidth) < 1,
        stripVisible: stripBounds.width > 0,
        stripOrdered: picker.right < earlier.left && earlier.right < stripBounds.left
          && stripBounds.right < later.left && later.right < date.left
          && [earlier, stripBounds, later].every(box => Math.abs(box.top - date.top) < 1 && box.height === controlHeight),
        stripHidden: stripBounds.width === 0 && arrows.every(node => getComputedStyle(node).display === 'none'),
        columns: getComputedStyle(summary.querySelector('[data-performance-figures]')).gridTemplateColumns.split(' ').length };
    });
    assert(toolbar.sameRow && toolbar.ordered && toolbar.labeled && toolbar.fullWidthSearch
      && (width >= 1024 ? toolbar.stripVisible && toolbar.stripOrdered : toolbar.stripHidden)
      && toolbar.columns === (width >= 1024 ? 6 : 3),
    `${mode}/${width}: League, calendar, Advanced Filters, performance and search ${JSON.stringify(toolbar)}`);
    assert(await page.locator('[data-fixture-id]').count() === 50, 'First page shows fifty available matches');
    assert(await page.locator('[data-results-header]:visible,[data-results-period]:visible,[data-match-count]:visible').count() === 0,
      'Matches omits the visible results summary strip');
    await checkGrouping(page, control => control.click(), width === 1440);
    assert(/^[A-Z]{3} \d{2}-[A-Z][a-z]{2}-\d{4}$/u.test(await page.locator('[data-feed-performance-section] [data-performance-period]').innerText()),
      'Matches performance starts with the weekday and uses a date without the zone suffix');
    if (width <= 390 || width === 1440) {
      const calendar = form.locator('[data-feed-calendar]');
      if (width === 1440) {
        const strip = form.locator('[data-feed-toolbar] [data-date-strip-days]');
        const beforeScroll = await strip.evaluate(list => list.scrollLeft);
        await form.locator('[data-feed-toolbar] [data-date-strip-arrow]').last().click();
        await page.waitForFunction(before => document.querySelector('[data-feed-toolbar] [data-date-strip-days]').scrollLeft > before, beforeScroll);
      }
      const beforeDate = page.url(), progress = page.locator('[data-navigation-progress]:visible');
      await progress.waitFor({ state: 'hidden' });
      await calendar.press('Enter');
      await page.waitForFunction(() => {
        const id = document.querySelector('[data-feed-calendar]')?.getAttribute('aria-controls');
        return id && document.getElementById(id)?.contains(document.activeElement);
      });
      const dates = page.getByRole('dialog', { name: 'Choose dates', exact: true });
      assert(!await progress.isVisible(), 'Opening the calendar leaves the progress bar quiet');
      await dates.getByRole('button', { name: 'Previous month', exact: true }).click();
      await dates.getByRole('button', { name: 'Next month', exact: true }).click();
      assert(!await progress.isVisible() && page.url() === beforeDate, 'Browsing calendar months leaves the progress bar quiet');
      await dates.getByRole('button', { name: 'Apply dates', exact: true }).click();
      await dates.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.matches('[data-feed-calendar]'));
      assert(!await progress.isVisible() && page.url() === beforeDate, 'Applying the same date does not start fixture loading');
      const card = page.locator('[data-fixture-id]').first();
      const background = await card.evaluate(node => getComputedStyle(node).backgroundColor);
      const header = await page.locator('[data-feed-group-header]').first().evaluate(node => getComputedStyle(node).backgroundColor);
      await card.hover();
      const hover = await card.evaluate(async node => {
        await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {})));
        return getComputedStyle(node).backgroundColor;
      });
      assert(hover !== background && hover !== header, 'Hovered match uses a separate, faint fill');
    }
    if (width < 1024) {
      const typography = await page.locator('[data-fixture-id]').first().evaluate(node => {
        const name = node.querySelector('[data-team-name], [data-ledger-home] [data-ledger-name]');
        const score = node.querySelector('[data-score-home]'), logo = node.querySelector('[data-ledger-teams] [data-team-logo]');
        return { name: getComputedStyle(name).fontWeight, score: getComputedStyle(score).fontWeight,
          font: parseFloat(getComputedStyle(name).fontSize), logo: logo.getBoundingClientRect().height };
      });
      assert(typography.name === '500' && typography.score === '500' && typography.font === typography.logo, `Mobile typography: ${JSON.stringify(typography)}`);
    }
    await opener.click();
    await page.mouse.click(1, 1);
    assert(await dialog.isVisible(), 'Clicking the backdrop keeps the filter draft open');
    assert(await dialog.getByRole('combobox', { name: /^Sort by\b/u }).count() === 1, 'Group sorting is part of the filter draft');
    const paired = await dialog.locator('[data-date-time-fields]').evaluate(row => {
      const [first, second] = row.children;
      const left = first.getBoundingClientRect(), right = second.getBoundingClientRect();
      return Math.abs(left.top - right.top) < 1 && right.left >= left.right;
    });
    assert(paired && await dialog.locator('legend:visible').filter({ hasText: /^(Sort by|Match Date & Time)$/u }).count() === 0, 'From and To share a row without duplicate headings');
    const sections = await dialog.locator('[data-feed-dialog] > [data-filter-section]').evaluateAll(groups =>
      groups.map(group => parseFloat(getComputedStyle(group).borderBlockStartWidth)));
    assert(sections.length === 7 && sections[0] === 0 && sections.slice(1).every(width => width > 0), 'Subtle dividers separate every Matches filter section');
    const locations = dialog.locator('[data-location-fields] [data-searchable-select]');
    const stacked = await locations.evaluateAll(fields => {
      if (fields.length !== 2) return false;
      const [league, country] = fields.map(field => field.getBoundingClientRect());
      const row = fields[0].parentElement.getBoundingClientRect();
      return country.top >= league.bottom && Math.abs(league.left - country.left) < 1
        && Math.abs(league.width - row.width) < 1 && Math.abs(country.width - row.width) < 1;
    });
    assert(stacked, 'League and country each take a full-width row');
    assert(await dialog.locator(':scope > header h2 svg').count() === 1 && await dialog.locator(':scope > header h2 img').count() === 0, 'Filters use the sliders icon');
    const apply = dialog.getByRole('button', { name: 'Apply Filters', exact: true });
    const reset = dialog.getByRole('button', { name: 'Reset Filters', exact: true });
    assert(await dialog.locator('[data-date-time-input="datetime"]').count() === 2, 'Exactly two combined date-time editors');
    assert(await dialog.locator('[data-feed-period],select[name="tz"]').count() === 0, 'Period and editable zone removed');
    const dateWindow = dialog.getByRole('group', { name: 'Date and time window', exact: true });
    assert(await dateWindow.locator('[data-date-strip-days]').isVisible(), 'Advanced Filters keeps its date strip');
    const from = dateWindow.getByRole('group', { name: 'From', exact: true });
    const to = dateWindow.getByRole('group', { name: 'To', exact: true });
    assert(/^\d{2}-[A-Z]{3}-\d{4} \d{2}:\d{2}$/u.test(await dateText(from)), 'Day-first abbreviated date and 24-hour time');
    for (const field of [from, to]) {
      assert(await field.locator('[data-date-part]').evaluateAll(segments => {
        if (segments.length !== 5) return false;
        const group = segments[0].parentElement.getBoundingClientRect();
        const picker = segments[0].closest('[data-date-time-field]').querySelector('[data-date-time-picker-trigger]').getBoundingClientRect();
        const boxes = segments.map(segment => segment.getBoundingClientRect());
        return boxes.every((box, index) => Math.abs(box.top - boxes[0].top) < 1 && box.width > 0
          && box.left >= group.left && box.right <= picker.left + 0.5
          && (index === 0 || box.left >= boxes[index - 1].right - 0.5));
      }), 'All date and time segments fit on one line');
    }
    const before = page.url();
    await segment(from, 'day').fill('0');
    assert(await dialog.getByRole('alert').count() === 0 && await segment(from, 'day').inputValue() === '0', 'Leading zero stays editable without premature error');
    await segment(to, 'day').focus(); assert(await segment(from, 'day').getAttribute('aria-invalid') === 'true', 'Incomplete value is explained inline on blur');
    await pasteDate(from, '30-APR-2026 09:00');
    await segment(from, 'day').fill('31');
    await segment(from, 'hour').fill('24');
    await segment(from, 'minute').fill('60');
    assert(await dateText(from) === '30-APR-2026 09:00', 'Impossible day, hour and minute values are rejected');
    await segment(from, 'month').fill('5');
    await segment(from, 'month').press('Home');
    await segment(from, 'month').press('Backspace');
    assert(await dateText(from) === '30-5-2026 09:00', 'Backspace at the segment boundary preserves separators');
    await segment(to, 'day').focus();
    assert(await dateText(from) === '30-MAY-2026 09:00', 'Numeric month normalizes on blur');
    await pasteDate(from, '07-JAN-2026 09:00'); await pasteDate(to, '06-JAN-2026 17:00');
    assert(await apply.isDisabled() && await segment(to, 'day').getAttribute('aria-invalid') === 'true', 'Reversed interval fails under affected field');
    await pasteDate(from, '04-JAN-2026 09:00');
    const probability = dialog.locator('[data-probability-fields]');
    const odds = dialog.locator('[data-odds-fields]');
    for (const [group, heading] of [[probability, 'Probability (%)'], [odds, 'Odds']]) {
      const legend = group.locator('legend');
      assert(await legend.isVisible() && (await legend.innerText()).trim() === heading, `${heading} has a visible heading`);
      const labels = (await group.locator('label:visible').allTextContents()).map(label => label.trim());
      assert(labels.join(',') === 'Minimum,Maximum', `${heading} uses consistent range-bound labels`);
    }
    await probability.getByRole('textbox', { name: 'Min probability (%)', exact: true }).fill('101');
    assert(await apply.isDisabled(), 'Probability bounds prevent application');
    await reset.click(); assert(!(await apply.isDisabled()), 'Reset restores a valid draft');
    const minOdds = odds.getByRole('textbox', { name: 'Min odds', exact: true });
    const maxOdds = odds.getByRole('textbox', { name: 'Max odds', exact: true });
    if (await minOdds.count()) {
      await minOdds.fill('2.50'); await maxOdds.fill('1.90');
      assert(await apply.isDisabled(), 'Reversed odds bounds prevent application');
      await maxOdds.fill('3.50');
      assert(!(await apply.isDisabled()), 'Eligible odds fields accept a valid range');
      await reset.click();
    } else {
      for (const name of ['Min odds', 'Max odds']) {
        const explanation = odds.getByRole('button', { name, exact: true });
        await explanation.focus();
        assert((await odds.getByRole('tooltip').innerText()).length > 0, 'An unavailable odds field explains why');
        await explanation.press('Escape');
      }
    }
    const original = await dateText(from);
    assert(page.url() === before, 'Draft editing does not navigate');
    await dialog.getByRole('button', { name: 'Choose date and time', exact: true }).first().click();
    const picker = page.getByRole('dialog', { name: 'Choose date and time', exact: true });
    await picker.waitFor();
    await page.mouse.click(1, 1);
    assert(await picker.isVisible(), 'Backdrop clicks also keep the nested picker open');
    const pickerLayout = await picker.evaluate(node => {
      const columns = [...node.querySelectorAll('[data-scroll-picker-column]')];
      const controlHeight = parseFloat(getComputedStyle(node).getPropertyValue('--form-control-height'));
      const top = columns[0].getBoundingClientRect().top;
      return {
        labels: columns.map(column => column.dataset.scrollPickerColumn).join(','),
        aligned: columns.every(column => Math.abs(column.getBoundingClientRect().top - top) < 1),
        fits: node.scrollWidth <= node.clientWidth,
        height: node.getBoundingClientRect().height,
        chrome: [...node.querySelectorAll(':scope > header, :scope > footer')].map(region => region.getBoundingClientRect().height - controlHeight),
      };
    });
    assert(pickerLayout.labels === 'Day,Month,Year,Hour,Minute' && pickerLayout.aligned && pickerLayout.fits, 'Five date-time columns fit on one row in order');
    assert(pickerLayout.height < 400 && pickerLayout.chrome.every(padding => padding <= 8), 'Picker uses compact header and footer spacing');
    assert(await picker.locator('header h2 svg').count() === 1, 'Picker title has an icon');
    const day = picker.getByRole('listbox', { name: 'Day', exact: true });
    const month = picker.getByRole('listbox', { name: 'Month', exact: true });
    const year = picker.getByRole('listbox', { name: 'Year', exact: true });
    const selected = wheel => wheel.getByRole('option', { selected: true }).innerText();
    const initialYear = await selected(year);
    await month.press('Home');
    await month.press('ArrowUp');
    assert(await selected(month) === 'DEC', 'Keyboard wraps January backward to December');
    await picker.getByRole('button', { name: 'Next Month', exact: true }).click();
    assert(await selected(month) === 'JAN' && await selected(year) === initialYear, 'Month arrow wraps without changing year');
    await day.press('Home');
    await picker.getByRole('button', { name: 'Previous Day', exact: true }).click();
    assert(await selected(day) === '31', 'Day arrow wraps backward to the last day');
    await day.hover();
    const rowHeight = (await day.boundingBox()).height / 3;
    await page.mouse.wheel(0, rowHeight);
    await page.waitForFunction(() => document.querySelector('[data-scroll-picker-column="Day"] [aria-selected="true"]')?.textContent === '01');
    await page.mouse.wheel(0, -rowHeight);
    await page.waitForFunction(() => document.querySelector('[data-scroll-picker-column="Day"] [aria-selected="true"]')?.textContent === '31');
    for (const [label, upper] of [['Hour', '23'], ['Minute', '59']]) {
      const wheel = picker.getByRole('listbox', { name: label, exact: true });
      await wheel.press('Home'); await wheel.press('ArrowUp');
      assert(await selected(wheel) === upper, `${label} wraps backward with the keyboard`);
      await wheel.press('ArrowDown');
      assert(await selected(wheel) === '00', `${label} wraps forward with the keyboard`);
      await wheel.press('End'); await wheel.hover();
      const height = (await wheel.boundingBox()).height / 3;
      const waitForSelection = expected => page.waitForFunction(({ label, expected }) =>
        document.querySelector(`[data-scroll-picker-column="${label}"] [aria-selected="true"]`)?.textContent === expected, { label, expected });
      await page.mouse.wheel(0, height); await waitForSelection('00');
      await page.mouse.wheel(0, -height); await waitForSelection(upper);
    }
    const yearRows = await picker.locator('[data-scroll-picker-column="Year"] [role="option"]').count();
    assert(yearRows <= 12, 'Year wheel virtualizes its long range');
    assert((await picker.getByRole('listbox', { name: 'Month', exact: true }).getByRole('option', { selected: true }).innerText()).length === 3, 'Month labels use three letters');
    await page.screenshot({ path: `output/playwright/date-time-picker-${mode}-${width}.png` });
    await page.keyboard.press('Escape');
    assert(await dialog.isVisible() && await dateText(from) === original, 'Picker cancellation preserves field and outer dialog');
    const countries = dialog.locator('[data-searchable-select]').filter({ has: page.getByRole('button', { name: /^Countries:/u }) });
    await countries.locator('[data-select-trigger]').click();
    const search = countries.getByRole('combobox');
    if (width === 390) await checkKeyboardViewport(countries.getByRole('dialog', { name: 'Countries', exact: true }));
    await search.fill('E');
    assert(await countries.getByRole('option', { name: 'Egypt', exact: true }).isVisible(), 'E immediately finds Egypt');
    await search.fill('eG');
    const egypt = countries.getByRole('option', { name: 'Egypt', exact: true });
    await egypt.click(); assert(await egypt.getAttribute('aria-selected') === 'true', 'A single click selects Egypt');
    await search.fill('France'); await search.fill('eg');
    assert(await egypt.getAttribute('aria-selected') === 'true', 'Selection persists across live searches');
    await search.press('Escape');
    assert(await dialog.isVisible() && await countries.locator('[data-select-trigger]').getAttribute('aria-label') === 'Countries: All countries',
      'Search Escape abandons its draft and closes only its own popup');
    await countries.locator('[data-select-trigger]').click();
    await search.fill('eg');
    assert(await egypt.getAttribute('aria-selected') === 'false', 'Country reopens with the unmodified parent draft');
    await egypt.click();
    const countryPopup = countries.getByRole('dialog', { name: 'Countries', exact: true });
    assert(await countryPopup.getByRole('status').innerText() === '1 selected', 'Country announces tentative selections');
    await countryPopup.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
    assert(await dialog.isVisible() && page.url() === before && await countries.locator('[data-select-trigger]').getAttribute('aria-label') === 'Countries: 1 selected',
      'Applying a country updates only the parent draft');
    const marketSection = dialog.locator('[data-market-section]');
    const marketTrigger = marketSection.locator('[data-market-trigger]');
    const markets = page.getByRole('dialog', { name: 'Markets', exact: true });
    assert(await marketTrigger.isVisible() && await marketTrigger.locator('svg').count() >= 1, 'Markets opens through a labeled icon button');
    assert(await marketSection.evaluate(section => {
      const bounds = section.getBoundingClientRect();
      const button = section.querySelector('[data-market-trigger]');
      const summary = document.getElementById(button.getAttribute('aria-describedby'));
      const buttonBounds = button.getBoundingClientRect(), summaryBounds = summary.getBoundingClientRect();
      return Math.abs(buttonBounds.width - bounds.width) < 1 && summaryBounds.top >= buttonBounds.bottom;
    }), 'Markets has a full-width trigger above its selection summary');
    assert(!(await markets.isVisible()) && await dialog.locator('[data-market-choices]:visible').count() === 0, 'Market choices stay inside their own dialog');
    await marketTrigger.click(); await markets.waitFor();
    assert(await marketTrigger.getAttribute('aria-controls') === await markets.getAttribute('id')
      && await markets.locator(':scope > header h2 svg').count() === 1, 'The Markets trigger targets an icon-titled dialog');
    const homeWin = markets.locator('[data-market-outcome="match-result:home-win"] input');
    await homeWin.waitFor();
    assert(await markets.getByRole('checkbox', { checked: true }).count() === 0, 'Markets starts with no explicit selections');
    await homeWin.check();
    assert(await homeWin.isChecked(), 'One exact outcome can be selected');
    await page.keyboard.press('Escape'); await markets.waitFor({ state: 'hidden' });
    assert(await dialog.isVisible() && await marketTrigger.evaluate(node => node === document.activeElement), 'Escape closes only Markets and restores its trigger focus');
    await marketTrigger.click();
    await homeWin.waitFor();
    assert(!await homeWin.isChecked(), 'Reopening Markets discards the cancelled edit');
    await homeWin.check();
    await markets.getByRole('button', { name: 'Apply', exact: true }).click();
    await markets.waitFor({ state: 'hidden' });
    assert(await dialog.isVisible() && page.url() === before && (await marketSection.innerText()).includes('Home Win'), 'Market Apply updates the parent summary without navigating');
    await pasteDate(from, '04-JAN-2026 09:00'); await pasteDate(to, '06-JAN-2026 17:00');
    const geometry = await dialog.evaluate(node => ({ overflow: node.scrollWidth > node.clientWidth + 1,
      background: getComputedStyle(node).backgroundColor, height: node.getBoundingClientRect().height }));
    assert(!geometry.overflow, 'Dialog fits the viewport');
    await page.screenshot({ path: `output/playwright/match-filters-${mode}-${width}.png` });
    await apply.click();
    await page.waitForURL(url => url.searchParams.get('start') === '2026-01-04T09:00' && url.searchParams.get('end') === '2026-01-06T17:00'
      && url.searchParams.get('country') === 'Egypt' && url.searchParams.get('dir') === 'asc'
      && url.searchParams.get('marketPick') === 'match-result:home-win' && !url.searchParams.get('marketAuto'));
    await ready(); await opener.click();
    assert(await dateText(from) === '04-JAN-2026 09:00' && await dateText(to) === '06-JAN-2026 17:00', 'Reopening prefills applied dates');
    await countries.locator('[data-select-trigger]').click();
    assert(await countries.getByRole('option', { name: 'Egypt', exact: true }).getAttribute('aria-selected') === 'true',
      'Reopening prefills the applied country');
    await countries.getByRole('button', { name: 'Cancel', exact: true }).click();
    await marketTrigger.click();
    await homeWin.waitFor();
    assert(await homeWin.isChecked(), 'Reopening Markets prefills the applied outcome');
    await markets.getByRole('button', { name: 'Reset', exact: true }).click();
    assert(await markets.getByRole('checkbox', { checked: true }).count() === 0, 'Market Reset clears every explicit choice');
    await markets.getByRole('button', { name: 'Apply', exact: true }).click();
    await markets.waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' }); await opener.click();
    assert((await marketSection.innerText()).includes('Home Win'), 'Cancelling Filters also discards applied child edits');
    await page.keyboard.press('Escape');
    await page.goto(`${origin}/en/matches?when=today&result=all&picks=all&page=2`); await ready();
    assert(await page.locator('[data-fixture-id]').count() === 5 && /51–55 of 55/u.test(await page.locator('[data-feed-pagination]').innerText()),
      'Pagination still reports the remaining five fixtures');
    if (width === 390 || width === 1440) {
      const beforeLeague = page.url();
      const trigger = form.locator('[data-feed-toolbar] [data-select-trigger]');
      const picker = page.getByRole('dialog', { name: 'League', exact: true });
      const list = picker.getByRole('listbox', { name: 'League', exact: true });
      const search = picker.getByRole('combobox');
      const france = list.locator('[role="option"][data-select-option="france"]');
      const england = list.locator('[role="option"][data-select-option="england"]');
      await trigger.click();
      if (width <= 390) await checkKeyboardViewport(picker);
      await search.fill('Ligue 1');
      if (width <= 390) {
        const controlHeight = (await trigger.boundingBox()).height;
        await page.setViewportSize({ width, height: 240 });
        await search.fill('France');
        await page.waitForFunction(() => {
          const popup = document.querySelector('[data-feed-toolbar] [data-select-popup]');
          const options = popup?.querySelector('[role="listbox"]');
          if (!popup || !options) return false;
          const option = options.querySelector('[data-select-option="france"]');
          const input = popup.querySelector('input[type="search"]');
          if (!option || input !== document.activeElement) return false;
          const viewport = window.visualViewport;
          const viewportTop = viewport?.offsetTop ?? 0;
          const viewportBottom = viewportTop + (viewport?.height ?? innerHeight);
          const panelBounds = popup.getBoundingClientRect();
          const optionBounds = option.getBoundingClientRect();
          return options.clientHeight >= optionBounds.height && panelBounds.top >= viewportTop
            && panelBounds.bottom <= viewportBottom && optionBounds.bottom <= panelBounds.bottom;
        });
        assert((await trigger.boundingBox()).height === controlHeight, 'The focused League trigger keeps the shared control height');
        await page.setViewportSize({ width, height: 900 });
        await search.fill('Ligue 1');
      }
      await france.click();
      await search.press('Escape'); await picker.waitFor({ state: 'hidden' });
      assert(page.url() === beforeLeague && await trigger.evaluate(node => node === document.activeElement),
        'Escaping the League draft preserves the active page and restores trigger focus');
      await trigger.click();
      await search.fill('Ligue 1');
      assert(await france.getAttribute('aria-selected') === 'false', 'Reopening League discards the cancelled selection');
      await france.click();
      await search.fill('England'); await england.click();
      await search.fill('Ligue 1');
      assert(await france.getAttribute('aria-selected') === 'true' && page.url() === beforeLeague,
        'League drafts survive a search edit without applying to the feed');
      await picker.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
      await page.waitForURL(url => url.searchParams.get('league') === 'england,france' && !url.searchParams.has('page'));
      await ready();
      assert(await trigger.getAttribute('aria-label') === 'League: 2 selected' && await page.locator('[data-fixture-id]').count() === 37,
        'League Apply sets the selected count and updates results from the first page');
      await opener.click();
      const advancedLeagues = dialog.getByRole('button', { name: /^Leagues:/u });
      await advancedLeagues.click();
      const advancedPicker = dialog.getByRole('dialog', { name: 'Leagues', exact: true });
      const advancedOptions = advancedPicker.getByRole('listbox', { name: 'Leagues', exact: true });
      if (width === 390) await checkKeyboardViewport(advancedPicker);
      assert(await advancedOptions.getByRole('option', { selected: true }).count() === 2, 'Advanced Filters opens with the same applied league IDs');
      await advancedOptions.getByRole('option', { name: 'All leagues', exact: true }).click();
      await advancedPicker.getByRole('button', { name: 'Cancel', exact: true }).click();
      await advancedLeagues.click();
      assert(await advancedOptions.getByRole('option', { selected: true }).count() === 2, 'Cancelling the league edit keeps both applied leagues');
      const beforeLocalApply = page.url();
      await advancedOptions.getByRole('option', { name: 'All leagues', exact: true }).click();
      await advancedPicker.getByRole('button', { name: 'Apply', exact: true }).click();
      assert(page.url() === beforeLocalApply && (await advancedLeagues.getAttribute('aria-label')).endsWith('All leagues'),
        'Applying a league draft only updates the parent dialog');
      await dialog.getByRole('button', { name: 'Apply Filters', exact: true }).click();
      await page.waitForURL(url => !url.searchParams.has('league'));
      await ready();
      assert(await trigger.getAttribute('aria-label') === 'League: All leagues', 'Clearing the Advanced Filters league choices clears the toolbar count');
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page has no horizontal overflow');
    results.push({ mode, width, ...geometry });
  }
  const touch = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const phone = await touch.newPage();
    await phone.goto(`${origin}/en/matches?when=today&result=all&picks=all`);
    await phone.locator('[data-feed-filters] [data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: 'attached' });
    await phone.locator('[data-feed-group^="kickoff:"]').first().waitFor();
    await checkGrouping(phone, control => control.tap(), true);
    await phone.goto(`${origin}/en/matches?when=today&result=all&picks=all&sort=kickoff`);
    await phone.locator('[data-feed-group^="kickoff:"]').first().waitFor();
    const opener = phone.locator('[data-feed-filters] [data-search-filters]');
    const dialog = phone.getByRole('dialog', { name: 'Filters', exact: true });
    await opener.tap();
    await dialog.waitFor();
    assert(await phone.locator('[data-feed-filters] input[name="sort"]').inputValue() === 'kickoff'
      && await phone.locator('[data-feed-filters] input[name="dir"]').inputValue() === 'desc',
      'A legacy latest-first link retains its transport order');

    await touch.addCookies([{ name: 'synthetic-match-history-guest', value: '1', url: origin }]);
    await phone.goto(`${origin}/en/matches`);
    await phone.locator('[data-feed-filters] [data-criteria-dialog][data-enhanced="true"]').first().waitFor({ state: 'attached' });
    const catalogueRequests = [];
    phone.on('request', request => {
      if (new URL(request.url()).pathname === '/api/matches/markets') catalogueRequests.push(request);
    });
    await opener.tap();
    await dialog.locator('[data-market-trigger]').tap();
    const guestMarkets = phone.getByRole('dialog', { name: 'Markets', exact: true });
    await guestMarkets.getByText('Subscribe to filter unfinished matches by published outcome.', { exact: true }).waitFor();
    await guestMarkets.locator('summary').filter({ hasText: 'More markets' }).tap();
    await guestMarkets.getByRole('heading', { name: 'Match result and total goals 2.5', exact: true }).waitFor();
    const guestPicks = guestMarkets.locator('[data-market-outcome]');
    assert(await guestPicks.evaluateAll(rows => rows.length === 62 && new Set(rows.map(row => row.dataset.marketOutcome)).size === 62
      && rows.every(row => row.querySelector('input[type="checkbox"]:disabled:not(:checked)'))),
      'The guest phone picker shows all 62 public labels with disabled exact controls');
    assert(await guestMarkets.getByRole('checkbox', { name: 'Match result', exact: true }).isEnabled(), 'Broad family filters remain available');
    await guestMarkets.locator('[data-market-outcome="match-result:home-win"] input').evaluate(input => input.click());
    await guestMarkets.getByRole('button', { name: 'Apply', exact: true }).tap();
    await dialog.getByRole('button', { name: 'Apply Filters', exact: true }).tap();
    await dialog.waitFor({ state: 'hidden' });
    assert(catalogueRequests.length === 0 && !new URL(phone.url()).searchParams.has('marketPick'),
      'The locked picker uses the public catalogue without requesting or applying exact outcomes');

    await phone.goto(`${origin}/en/matches?when=today&result=all&picks=all`);
    const odds = dialog.getByRole('checkbox', { name: 'Odds required', exact: true });
    const enabledOdds = url => url.searchParams.get('oddsRequired') === '1';
    const rows = phone.locator('[data-fixture-id]');
    const publicPricedRows = () => rows.evaluateAll(cards => cards.every(card => {
      const index = Number(card.getAttribute('data-fixture-id').split('-').at(-1)) - 1;
      return index % 5 !== 0 && Math.floor(index / 3) % 3 === 2;
    }));
    await rows.first().waitFor();
    assert(!await publicPricedRows(), 'The default feed includes rows without public prices');
    await opener.tap();
    assert(await odds.isEnabled() && !await odds.isChecked(), 'Odds required defaults to off and is usable on a guest phone');
    await odds.check();
    await dialog.getByRole('button', { name: 'Apply Filters', exact: true }).tap();
    await phone.waitForURL(enabledOdds);
    await rows.first().waitFor();
    assert(await publicPricedRows(), 'The priced feed shows only completed rows with prices for this viewer');
    const continuation = phone.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === '/api/matches' && url.searchParams.get('page') === '2';
    });
    await phone.locator('[data-feed-pagination] [data-show-more]').tap();
    assert(enabledOdds(new URL((await continuation).url())), 'Load More keeps the required price scope');
    await phone.waitForFunction(() => document.querySelectorAll('[data-fixture-id]').length > 50);
    assert(await publicPricedRows(), 'Appended rows stay within the priced cohort');

    const progress = phone.locator('[data-navigation-progress]:visible');
    await progress.waitFor({ state: 'hidden' });
    const dateButton = phone.locator('[data-feed-calendar]');
    const dates = phone.getByRole('dialog', { name: 'Choose dates', exact: true });
    await dateButton.tap();
    const currentDay = dates.locator('button[aria-current="date"]');
    const nextDay = currentDay.locator('xpath=following-sibling::button[1]');
    if (await nextDay.count()) await nextDay.tap();
    else {
      await dates.getByRole('button', { name: 'Next month', exact: true }).tap();
      await dates.locator('button[aria-pressed]').first().tap();
    }
    assert(!await progress.isVisible(), 'Selecting a date in the draft keeps the progress bar quiet');
    await phone.route(url => url.pathname === '/en/matches' && url.searchParams.get('when') === 'tomorrow', async route => {
      await new Promise(resolve => setTimeout(resolve, 500));
      await route.continue();
    });
    await dates.getByRole('button', { name: 'Apply dates', exact: true }).tap();
    await progress.waitFor();
    await phone.waitForURL(url => url.searchParams.get('when') === 'tomorrow' && enabledOdds(url));
    await progress.waitFor({ state: 'hidden' });
    assert(await publicPricedRows(), 'The selected date preserves required odds and its public cohort');

    const teamSearch = phone.locator('[data-feed-filters] input[name="q"]');
    await teamSearch.fill('Synthetic Home 9');
    await teamSearch.press('Enter');
    await phone.waitForURL(url => url.searchParams.get('q') === 'Synthetic Home 9' && enabledOdds(url));
    await rows.first().waitFor();
    assert(await publicPricedRows(), 'Search stays in the priced cohort');
    await opener.tap();
    assert(await odds.isChecked(), 'Reopening restores the required odds choice');
    await dialog.getByRole('button', { name: 'Reset Filters', exact: true }).tap();
    assert(!await odds.isChecked() && enabledOdds(new URL(phone.url())), 'Reset clears odds only in the draft');
    await dialog.getByRole('button', { name: 'Apply Filters', exact: true }).tap();
    await phone.waitForURL(url => !enabledOdds(url) && !url.searchParams.has('q'));
    await rows.first().waitFor();
    assert(!await publicPricedRows(), 'Applying Reset restores unpriced forecasts');
  } finally { await touch.close(); }
  // Date-only and standalone-time reuse, including successful form values and real leap-day clamping.
  await page.goto(origin); await page.locator('[data-date-gallery] [data-date-time-input]').first().waitFor();
  const gallery = page.locator('[data-date-gallery]');
  await gallery.getByRole('button', { name: 'Choose date', exact: true }).first().click();
  let picker = page.getByRole('dialog', { name: 'Choose date', exact: true });
  assert(await picker.getByRole('listbox').count() === 3, 'Date-only mode has three columns');
  assert(await picker.getByRole('button', { name: 'Previous Year', exact: true }).isDisabled(), 'Year stops at its lower bound');
  const restrictedDay = picker.getByRole('listbox', { name: 'Day', exact: true });
  await picker.getByRole('button', { name: 'Next Day', exact: true }).click();
  assert(await restrictedDay.getByRole('option', { selected: true }).innerText() === '30', 'Restricted day wheel wraps within the allowed dates');
  assert(await restrictedDay.getByRole('option').count() === 2, 'Repeated options are announced only once');
  await picker.getByRole('button', { name: 'Previous Day', exact: true }).click();
  await picker.getByRole('button', { name: 'Next Month', exact: true }).click();
  assert(await picker.getByRole('listbox', { name: 'Day', exact: true }).getByRole('option', { selected: true }).innerText() === '28', 'January 31 clamps to February 28');
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  assert(await dateText(gallery.getByRole('group', { name: 'Report date', exact: true })) === '28-FEB-2026', 'Date-only picker commits formatted date');
  await gallery.getByRole('button', { name: 'Choose time', exact: true }).click();
  picker = page.getByRole('dialog', { name: 'Choose time', exact: true });
  assert(await picker.getByRole('listbox').count() === 2, 'Time-only mode has hour and minute columns');
  const minute = picker.getByRole('listbox', { name: 'Minute', exact: true });
  await minute.press('End');
  await picker.getByRole('button', { name: 'Next Minute', exact: true }).click();
  assert(await minute.getByRole('option', { selected: true }).innerText() === '00', 'Time-only minutes wrap from 59 to 00');
  await picker.getByRole('button', { name: 'Next Minute', exact: true }).click();
  await picker.getByRole('button', { name: 'Apply', exact: true }).click();
  await gallery.getByRole('combobox', { name: /^Example choice/u }).click();
  await gallery.getByRole('option', { name: 'Second choice', exact: true }).click();
  assert((await gallery.getByRole('combobox', { name: /^Example choice/u }).getAttribute('aria-label')).includes('Second choice'), 'Shared single-select commits on one click');
  await gallery.getByRole('button', { name: 'Submit dates' }).click();
  assert(JSON.parse(await gallery.locator('[data-saved-date]').innerText()).date === '2026-02-28', 'Formatted dates submit canonical civil values');
  assert(JSON.parse(await gallery.locator('[data-saved-date]').innerText()).time === '14:01', 'Time-only picker submits the stepped minute');
  assert(JSON.parse(await gallery.locator('[data-saved-date]').innerText()).receivedAt === '2026-01-04T14:05', 'Uncontrolled payment-style date-time defaults submit canonical values');
  assert(errors.length === 0, errors.join('; '));
  return { passed: results.length, results, gallery: 'passed', pageErrors: errors };
}
