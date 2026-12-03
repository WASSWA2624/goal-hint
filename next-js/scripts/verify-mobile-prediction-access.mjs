import assert from 'node:assert/strict';

function unlockLabel(signedIn, slip) {
  const action = signedIn ? 'Subscribe' : 'Log in or register';
  return action + ' to unlock this ' + (slip ? 'slip' : 'prediction');
}

/** Check real desktop access targets, their geometry and surface-specific prediction fields. */
export async function verifyDesktopPredictionAccess(page, {
  signedIn = false, expectedLocked, expectedUnlocked, expectedOdds = [], expectedProbabilities = [],
} = {}) {
  const rows = page.locator('[data-desktop-row]');
  assert.ok(await rows.count(), 'Desktop match rows are rendered.');
  const cards = [];
  for (const row of await rows.all()) {
    if (!await row.isVisible()) continue;
    await row.scrollIntoViewIfNeeded();
    cards.push(await row.evaluate((element) => {
      const visible = (node) => Boolean(node?.getClientRects().length);
      const area = element.querySelector('[data-row-unlock]');
      const button = area?.querySelector('a[data-unlock-button]');
      const areaBounds = area?.getBoundingClientRect(), buttonBounds = button?.getBoundingClientRect();
      const labelBounds = button?.querySelector('span')?.getBoundingClientRect();
      const teams = element.querySelector('[data-row-teams]')?.getBoundingClientRect();
      const status = element.querySelector('[data-row-status]')?.getBoundingClientRect();
      const hit = buttonBounds ? document.elementFromPoint(buttonBounds.left + buttonBounds.width / 2,
        buttonBounds.top + buttonBounds.height / 2) : null;
      const gap = parseFloat(getComputedStyle(element).columnGap);
      const metrics = ['market', 'odds', 'probability', 'pick'].map((name) => element.querySelector(`[data-row-${name}]`));
      const marketBounds = metrics[0]?.getBoundingClientRect(), pickBounds = metrics[3]?.getBoundingClientRect();
      const chance = metrics[3]?.querySelector('[data-pick-probability]');
      const engine = metrics[3]?.querySelector('[data-forecast-source]');
      const selection = metrics[3]?.querySelector('[data-pick-selection]');
      const slip = element.closest('[data-locked-slip]');
      const headerButton = slip?.querySelector('[data-slip-header-action] a[data-unlock-button]');
      return {
        feed: element.hasAttribute('data-row-hide-metrics'), locked: Boolean(area),
        label: button?.textContent.trim(), href: button?.getAttribute('href'), inSlip: Boolean(slip), headerHref: headerButton?.getAttribute('href'),
        buttons: area?.querySelectorAll('a, button').length,
        decorativeIcon: button?.querySelector('svg')?.getAttribute('aria-hidden') === 'true',
        labelFits: Boolean(buttonBounds && labelBounds && labelBounds.left >= buttonBounds.left - 1
          && labelBounds.right <= buttonBounds.right + 1 && labelBounds.top >= buttonBounds.top - 1
          && labelBounds.bottom <= buttonBounds.bottom + 1 && button.scrollWidth <= button.clientWidth + 1
          && button.scrollHeight <= button.clientHeight + 1),
        fillsArea: Boolean(areaBounds && buttonBounds && Math.abs(areaBounds.width - buttonBounds.width) < 1),
        spansMetrics: Boolean(areaBounds && teams && status && Math.abs(areaBounds.left - teams.right - gap) < 1
          && Math.abs(status.left - areaBounds.right - gap) < 1),
        controlHeight: Boolean(buttonBounds && buttonBounds.height >= parseFloat(getComputedStyle(button).getPropertyValue('--form-control-height'))),
        receivesPointer: Boolean(button && hit && button.contains(hit)),
        rowOverlay: Boolean(element.querySelector('[data-row-analysis]')),
        metricCount: metrics.filter(Boolean).length, visibleMetrics: metrics.filter(Boolean).every(visible),
        separateForecastColumns: Boolean(marketBounds && pickBounds && marketBounds.right <= pickBounds.left),
        wellOrderedPick: !selection || Boolean(engine && chance && /^\([<>]?\d+%\)$/.test(chance.textContent)
          && engine.getBoundingClientRect().right <= selection.getBoundingClientRect().left
          && selection.getBoundingClientRect().right <= chance.getBoundingClientRect().left
          && chance.getBoundingClientRect().left - selection.getBoundingClientRect().right <= 5
          && chance.getBoundingClientRect().right <= pickBounds.right + 1),
        odds: metrics[1]?.textContent, probability: metrics[2]?.textContent,
        publicFields: ['date', 'time', 'country', 'league', 'teams', 'status'].every((name) => visible(element.querySelector(`[data-row-${name}]`))),
        visibleTeams: ['home', 'away'].every((side) => visible(element.querySelector(`[data-${side}]`))),
        validDescriptions: (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).every((id) => Boolean(document.getElementById(id))),
      };
    }));
  }
  assert.ok(cards.length, 'At least one desktop row is visible.');
  const locked = cards.filter((card) => card.locked), unlocked = cards.filter((card) => !card.locked);
  if (expectedLocked !== undefined) assert.equal(locked.length, expectedLocked, 'Expected locked desktop rows.');
  if (expectedUnlocked !== undefined) assert.equal(unlocked.length, expectedUnlocked, 'Expected authorized desktop rows.');
  for (const card of cards) {
    assert.ok(card.publicFields && card.visibleTeams, 'Date, time, competition, teams and status stay visible.');
    assert.ok(card.validDescriptions, 'Row descriptions never reference removed prediction fields.');
  }
  for (const card of locked) {
    assert.equal(card.buttons, 1, 'One access target replaces the protected metrics.');
    assert.equal(card.label, unlockLabel(signedIn, card.inSlip));
    assert.ok(card.labelFits, 'The complete action label fits without clipping or overflow.');
    assert.ok(card.decorativeIcon, 'A decorative lock icon accompanies the accessible button text.');
    assert.equal(card.metricCount, 0, 'Market, odds and probability are replaced, including placeholders.');
    assert.ok(card.fillsArea && card.spansMetrics, 'The access target fills the prediction region.');
    assert.ok(card.controlHeight, 'The access target preserves shared control height.');
    assert.ok(card.receivesPointer && !card.rowOverlay, 'No card or slip overlay intercepts the access target.');
    const target = new URL(card.href, 'https://example.test');
    assert.equal(target.pathname, signedIn ? '/en/subscribe' : '/en/account');
    assert.equal(target.searchParams.get('checkout'), '1');
    if (!signedIn) assert.equal(target.searchParams.get('view'), 'login');
    const returnTo = target.searchParams.get('return');
    assert.ok(returnTo?.startsWith(card.inSlip ? '/en/slips/' : '/en/matches/'), 'Access retains the original match or slip return destination.');
    if (card.inSlip) assert.equal(card.href, card.headerHref, 'Slip row access retains the header return destination.');
  }
  for (const card of unlocked) {
    assert.ok(card.metricCount === (card.feed ? 2 : 3) && card.visibleMetrics, 'Authorized rows show the fields for their surface.');
    if (card.feed) {
      assert.ok(card.separateForecastColumns, 'Matches shows market and pick in distinct columns.');
      assert.ok(card.wellOrderedPick, 'Engine, pick and bracketed probability fit the forecast track.');
    }
  }
  for (const value of expectedOdds) assert.ok(unlocked.some((card) => card.odds?.includes(value)), `Authorized odds ${value} remain visible.`);
  for (const value of expectedProbabilities) assert.ok(unlocked.some((card) => card.probability?.includes(value)), `Authorized probability ${value} remains visible.`);
  return { locked: locked.length, unlocked: unlocked.length };
}

/** Browser acceptance for the mobile-only access surface and intrinsic slip-header action slot. */
export async function verifyMobilePredictionAccess(page, { signedIn = false } = {}) {
  const cards = await page.locator('article[data-mobile-locked]').evaluateAll((elements) => elements.map((card) => {
    const feed = card.hasAttribute('data-phone-feed-card');
    const area = card.querySelector('[data-mobile-unlock-area]');
    const button = area?.querySelector('a');
    const slip = card.closest('[data-locked-slip]');
    const headerButton = slip?.querySelector('[data-header-actions] a[data-unlock-button]');
    const areaBounds = area?.getBoundingClientRect(), buttonBounds = button?.getBoundingClientRect();
    const visible = (element) => Boolean(element.getClientRects().length);
    return {
      feed, label: button?.textContent.trim(), href: button?.getAttribute('href'),
      inSlip: Boolean(slip), headerHref: headerButton?.getAttribute('href'),
      fillsArea: areaBounds && buttonBounds && Math.abs(areaBounds.width - buttonBounds.width) < 1
        && Math.abs(areaBounds.height - buttonBounds.height) < 1,
      controlHeight: buttonBounds && buttonBounds.height >= parseFloat(getComputedStyle(button).getPropertyValue('--form-control-height')),
      visibleTeams: [...card.querySelectorAll('[data-ledger-home], [data-ledger-away]')].filter(visible).length,
      hiddenFields: [...card.querySelectorAll(feed ? '[data-ledger-facts], [data-match-open]'
        : '[data-ledger-facts], [data-score], [data-score-home], [data-score-away], [data-match-open]')].every((field) => !visible(field)),
    };
  }));
  for (const card of cards) {
    assert.equal(card.label, unlockLabel(signedIn, card.inSlip));
    const target = new URL(card.href, 'https://example.test');
    assert.equal(target.pathname, signedIn ? '/en/subscribe' : '/en/account');
    assert.equal(target.searchParams.get('checkout'), '1');
    if (!signedIn) assert.equal(target.searchParams.get('view'), 'login');
    assert.ok(target.searchParams.get('return')?.startsWith(card.inSlip ? '/en/slips/' : '/en/matches/'));
    if (card.inSlip) assert.equal(card.href, card.headerHref, 'Slip row access retains the header return destination.');
    assert.ok(card.fillsArea, 'The access button fills the protected region.');
    assert.ok(card.controlHeight, 'The access button retains the shared control height.');
    assert.equal(card.visibleTeams, 2, 'Both teams remain visible.');
    assert.ok(card.hiddenFields, 'Restricted fields are hidden on locked mobile cards.');
  }
  const headers = await page.locator('[data-locked-slip] [data-mobile-slip-header]').evaluateAll((elements, label) => elements.map((header) => {
    const action = header.querySelector('[data-header-actions]'), status = header.querySelector('[data-header-status]');
    const button = action?.querySelector('a[data-unlock-button]');
    const a = button?.getBoundingClientRect(), b = status?.getBoundingClientRect(), bounds = header.getBoundingClientRect();
    return Boolean(a && b && (a.left >= b.right || a.top >= b.bottom) && a.right <= bounds.right &&
      button.textContent.trim() === label && button.scrollWidth <= button.clientWidth + 1);
  }), unlockLabel(signedIn, true));
  assert.ok(headers.every(Boolean), 'The complete slip action fits in its own track.');
  return { cards: cards.length, headers: headers.length };
}
