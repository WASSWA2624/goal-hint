import { tipsterFeedCriteria } from "../src/domain/tipster-feed.ts";
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTipsterService } from '../src/server/tipsters/tipster-service.ts';
import { canTransitionTipsterPayout, eligiblePrice, projectTipsterSlip, settleTipsterSlip, tipsterSaleShares,
  tipsterSlipVisible, tipsterWinRate, totalTipsterOdds } from '../src/domain/tipster-slips.ts';

test('administrator Builder access provisions a valid approval event once', async () => {
  const migration = await readFile(new URL('../prisma/migrations/20261216150000_tipster_slips/migration.sql', import.meta.url), 'utf8');
  const allowed = migration.match(/TipsterApplicationEvent_action_check CHECK \(action IN \(([^)]+)\)\)/u)?.[1];
  assert.ok(allowed);
  let application = null, profile = null;
  const events = [], audits = [];
  const tx = {
    $queryRaw: async strings => {
      const statement = strings.join('?');
      if (statement.includes('UTC_TIMESTAMP')) return [{ at: new Date('2027-01-02T05:00:00Z') }];
      if (statement.includes('COUNT(*)')) return [{ count: 0n }];
      return [{ id: 1 }];
    },
    tipsterSettings: { findUnique: async () => ({ dailyPublishLimit: 3, minimumPriceUgx: 0, maximumPriceUgx: 100000, priceIncrementUgx: 500 }) },
    tipsterApplication: { findUnique: async () => application, create: async ({ data }) => (application = data) },
    tipsterProfile: { findUnique: async () => profile, create: async ({ data }) => (profile = { ...data, publicIdentity: data.publicIdentity.create }) },
    tipsterPublicIdentity: { findFirst: async () => null }, retiredTipsterIdentity: { findFirst: async () => null },
    tipsterApplicationEvent: { create: async ({ data }) => { assert.ok(allowed.includes(`'${data.action}'`)); events.push(data); } },
    tipsterAuditEvent: { create: async ({ data }) => audits.push(data) },
  };
  const service = createTipsterService({ transaction: async callback => callback(tx) });
  const first = await service.builderAccess('administrator', true);
  const second = await service.builderAccess('administrator', true);
  assert.equal(first.role, 'publisher');
  assert.deepEqual(second, first);
  assert.equal(events.length, 1);
  assert.equal(events[0].action, 'approved');
  assert.equal(audits.length, 1);
});

test('free and paid Tipster prices follow the configured UGX policy', () => {
  const policy = { minimumPriceUgx: 1000, maximumPriceUgx: 10000, priceIncrementUgx: 500 };
  assert.equal(eligiblePrice(0, policy), true);
  assert.equal(eligiblePrice(1000, policy), true);
  assert.equal(eligiblePrice(1500, policy), true);
  assert.equal(eligiblePrice(1250, policy), false);
  assert.equal(eligiblePrice(500, policy), false);
  assert.equal(eligiblePrice(10500, policy), false);
});

test('published odds stay unavailable when any leg lacks a genuine price', () => {
  assert.equal(totalTipsterOdds(['2', '1.5']), '3');
  assert.equal(totalTipsterOdds(['1.7001', '1.9002']), '3.2305');
  assert.equal(totalTipsterOdds(['2', null]), null);
  assert.equal(totalTipsterOdds(['2', '1']), null);
  assert.equal(totalTipsterOdds(['99999.9999', '99999.9999']), null);
});

test('published picks require full access, with existing owner and purchase entitlements retained', () => {
  const picks = [{ homeTeam: 'Private Home', outcome: 'home-win' }];
  const locked = projectTipsterSlip({ code: 'TS1234567890ABCDEF', locked: true }, picks, false);
  assert.equal(locked.selections, null);
  assert.equal(JSON.stringify(locked).includes('Private Home'), false);
  assert.deepEqual(projectTipsterSlip({ code: 'TS1234567890ABCDEF', locked: false }, picks, true).selections, picks);
  assert.equal(tipsterSlipVisible({ owner: false, purchased: false, fullAccess: false }), false);
  assert.equal(tipsterSlipVisible({ owner: false, purchased: false, fullAccess: true }), true);
  assert.equal(tipsterSlipVisible({ owner: true, purchased: false, fullAccess: false }), true);
  assert.equal(tipsterSlipVisible({ owner: false, purchased: true, fullAccess: false }), true);
});

test('locked detail resolves access before selecting private pick snapshots or media', async () => {
  const service = await readFile(new URL('../src/server/tipsters/tipster-service.ts', import.meta.url), 'utf8');
  const start = service.indexOf('async function readSlip('), end = service.indexOf('\n  async function ', start + 1);
  assert.notEqual(start, -1);
  const readSlip = service.slice(start, end);
  const accessCheck = readSlip.indexOf('const visible = admin || tipsterSlipVisible');
  const selectionQuery = readSlip.indexOf('const selections = visible && !summary ? await tx.tipsterSlipSelection.findMany');
  assert.ok(accessCheck >= 0 && selectionQuery > accessCheck, 'private selection query follows the server access decision');
  assert.match(readSlip.slice(0, selectionQuery), /publication: \{ select: \{ priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true \} \}/u,
    'public metadata query contains no publication selections');
  assert.doesNotMatch(readSlip.slice(0, selectionQuery), /publication\.selections|selections:\s*\{/u);
  assert.match(readSlip.slice(selectionQuery), /\}\) : \[\];[\s\S]*projectTipsterSlip\([\s\S]*selections\.map/u,
    'locked viewers project an empty selection list to null');
  assert.match(readSlip, /totalOdds: odds\.total\(slip\.publication\.totalOdds/u,
    'the public detail summary retains its stored aggregate odds while picks stay locked');
  assert.match(readSlip, /averageProbability: averageTipsterProbability\(probabilities\.map/u,
    'the public detail summary retains aggregate probability without returning individual pick probabilities');
  assert.match(readSlip, /tx\.tipsterSlipSelection\.findMany\(\{ where: \{ slipId: slip\.id \}, select: \{ probability: true \} \}\)/u,
    'locked details read only probability values needed for the aggregate summary');
  assert.doesNotMatch(readSlip, /settled\s*!==\s*"pending"/u, 'settlement does not bypass access');
  assert.match(readSlip.slice(selectionQuery), /homeTeamLogoUrl: fixture\.homeTeam\.logoUrl[\s\S]*selectionResult:/u,
    'fixture media and current selection status are part of the authorized projection only');
  assert.match(readSlip.slice(selectionQuery), /visible && !summary \? slipBookmakerCodes/u);
});

test('authorized Tipster details use the original numbered slip-row components with a single public share action', async () => {
  const row = await readFile(new URL('../src/components/slips/tipster-slip-selection-row.tsx', import.meta.url), 'utf8');
  const desktop = await readFile(new URL('../src/components/slips/desktop-slip/desktop-slip-row.tsx', import.meta.url), 'utf8');
  const mobile = await readFile(new URL('../src/components/slips/compact-slip/clean-ledger-selection.tsx', import.meta.url), 'utf8');
  const detail = await readFile(new URL('../src/components/slips/tipster-slip-card.tsx', import.meta.url), 'utf8');
  assert.match(row, /<DesktopSlipRow tipsterSelection=/u);
  assert.match(row, /<CleanLedgerSelection tipsterSelection=/u);
  assert.match(desktop, /<SlipMatchNumber position=\{position\}/u);
  assert.match(mobile, /<SlipMatchNumber position=\{position\}/u);
  assert.doesNotMatch(row, /Copy selection|data-tipster-selection-copy/u);
  const desktopTipster = desktop.slice(desktop.indexOf('if (tipsterSelection)'), desktop.indexOf('const probability = formatSlipProbability'));
  const mobileTipster = mobile.slice(mobile.indexOf('function TipsterCleanLedgerSelection'));
  assert.match(desktopTipster, /showForecastProbability && tipsterSelection\.probability/u);
  assert.match(mobileTipster, /showForecastProbability && selection\.probability/u);
  assert.match(desktop, /showForecastProbability = false/u);
  assert.match(mobileTipster, /showForecastProbability = false/u);
  assert.match(desktopTipster, /odds=/u, 'desktop Tipster selections continue to show their stored odds');
  assert.match(mobileTipster, /data-leg-odds/u, 'mobile Tipster selections continue to show their stored odds');
  assert.match(detail, /<SlipCardSummary tipsterHeader totalOdds=\{odds\} averageProbability=\{validAverage\}/u);
  assert.match(detail, /headerAction=\{card\.shareable \? <SlipShareAction publicHref=\{shareHref\}/u);
  assert.match(detail, /expanded && !card\.locked && \(systemGenerated \? slip\.selections : detail\?\.selections\)/u);
  assert.match(detail, /<BrandMark alt=""\s*\/>/u, 'system-generated slips show the adaptive app mark');
  assert.match(detail, /Start another payment/u, 'a pending purchase retains status review and a separate payment action');
  assert.doesNotMatch(row, /SlipShareAction|Share this slip/u);
});

test('administrators and slip owners share Copy Slip while ownership actions preserve buyer access', async () => {
  const card = await readFile(new URL('../src/components/slips/tipster-slip-card.tsx', import.meta.url), 'utf8');
  const copyButton = await readFile(new URL('../src/components/slips/slip-ai-editor-copy-button.tsx', import.meta.url), 'utf8');
  const account = await readFile(new URL('../src/components/members/private-slips-account.tsx', import.meta.url), 'utf8');
  const listing = await readFile(new URL('../src/components/slips/tipster-slips.tsx', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/server/tipsters/tipster-service.ts', import.meta.url), 'utf8');
  const http = await readFile(new URL('../src/server/tipsters/tipster-http.ts', import.meta.url), 'utf8');
  assert.match(card, /const copyAction = \(administrator \|\| !systemGenerated && card\.own\) && !card\.locked/u);
  assert.match(card, /<SlipAiEditorCopyButton[^>]+ownerSlipCode: card\.code[^>]+getJson=/u,
    'the Slip card keeps the Copy Slip text visible on mobile');
  assert.match(copyButton, /aria-label=\{busy \|\| loading \? "Loading bookmakers" : copied \? "Slip copied" : "Copy Slip"\}/u);
  assert.match(copyButton, /if \(!canCopy\) return null/u);
  assert.match(listing, /signedIn=\{!!identity \|\| page\?\.signedIn === true\}/u,
    'a confirmed browser session can restore Copy Slip when the feed read started before session state loaded');
  assert.match(card, /slip\.goalHintSlip\.selections\.map/u);
  assert.match(account, /privateSlip=\$\{encodeURIComponent\(slip\.id\)\}/u);
  assert.match(service, /async function forkPublishedSlip/u);
  assert.match(service, /async function unpublishOwnedSlip/u);
  assert.match(service, /preservedBuyerAccess: true/u);
  assert.match(service, /async function readPrivateSlip/u);
  for (const action of ['copy-slip-to-draft', 'unpublish-slip', 'delete-slip']) assert.match(http, new RegExp(`case "${action}"`));
  assert.doesNotMatch(http, /Manual Build is for approved Tipsters/u);
});

test('Builder retries access failures and keeps fallback controls private until server authorization succeeds', async () => {
  const actions = await readFile(new URL('../src/components/slips/tipster-builder-actions.tsx', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/server/tipsters/tipster-service.ts', import.meta.url), 'utf8');
  assert.match(actions, /getBuilderSessionIdentity/u);
  assert.match(actions, /const availableAccount = account \?\? \(failed && sessionIdentity \? \{ role: "private"/u);
  assert.match(actions, /retryTimer = setTimeout\(\(\) => \{ retryTimer = undefined; void refresh\(\); \}/u);
  assert.match(actions, /!manualSelected \? children : availableAccount \? children : loading \? <AppLoading \/>/u,
    'a confirmed private fallback keeps the existing builder controls available');
  assert.match(service, /const profile = administrator \? await approvedProfile\(tx, accountId, false, true\)/u,
    'administrator publication access remains provisioned and decided by the server');
});

test('Manual Build selected rows use the shared numbered slip templates', async () => {
  const builder = await readFile(new URL('../src/components/slips/tipster-manual-builder.tsx', import.meta.url), 'utf8');
  const start = builder.indexOf('<ManualSlip data-manual-current-slip');
  const end = builder.indexOf('</SlipCardSummary>', start);
  const currentSlip = builder.slice(start, end);
  const row = builder.slice(builder.indexOf('function draftRow('), builder.indexOf('return <div aria-busy', builder.indexOf('function draftRow(')));
  assert.match(row, /<TipsterSlipSelectionRow[^>]*\bcompact\b/u);
  assert.match(row, /showForecastProbability=\{fullAccess\}/u);
  assert.match(row, /position=\{index \+ 1\}/u);
  assert.match(row, /<ManualPickActions[\s\S]*onChange=[\s\S]*onRemove=/u);
  assert.match(row, /selectionAction=\{action\}/u);
  assert.match(currentSlip, /groupedPicks\.map\(pick => draftRow\(/u);
  assert.match(currentSlip, /picks\.map\(draftRow\)/u);
  assert.ok(currentSlip.includes('data-slip-selections'), 'the rows remain inside the shared numbered selection list');
  assert.doesNotMatch(currentSlip, /<MatchCard\b/u, 'Matches cards stay in the fixture browser rather than replacing slip rows');
  assert.match(currentSlip, /showProbability=\{false\}/u);
  assert.ok(currentSlip.indexOf('data-slip-selections') < currentSlip.indexOf('{actions}'),
    'Save draft and Publish remain after the expanded selection rows');
  assert.match(builder, /\{picks\.length > 0 && <ManualSlip data-manual-current-slip/u,
    'the current-slip card is absent until at least one selection exists');
});

test('settlement and performance exclude unresolved, void and cancelled slips', () => {
  assert.equal(settleTipsterSlip(['correct', 'void']), 'won');
  assert.equal(settleTipsterSlip(['correct', 'incorrect']), 'lost');
  assert.equal(settleTipsterSlip(['correct', 'pending']), 'pending');
  assert.equal(settleTipsterSlip(['incorrect', 'pending']), 'pending');
  assert.equal(settleTipsterSlip(['correct', 'cancelled']), 'won');
  assert.equal(settleTipsterSlip(['void', 'void']), 'void');
  assert.equal(settleTipsterSlip(['cancelled', 'cancelled']), 'cancelled');
  assert.equal(tipsterWinRate(3, 1), 75);
  assert.equal(tipsterWinRate(0, 0), null);
});

test('sales split gross revenue at 60/40 without assuming a provider fee', () => {
  assert.deepEqual(tipsterSaleShares(5000), { grossUgx: 5000, tipsterUgx: 3000, platformGrossUgx: 2000 });
});

test('payout transitions require processing before a paid confirmation', () => {
  assert.equal(canTransitionTipsterPayout('requested', 'approved'), true);
  assert.equal(canTransitionTipsterPayout('approved', 'processing'), true);
  assert.equal(canTransitionTipsterPayout('processing', 'paid'), true);
  assert.equal(canTransitionTipsterPayout('requested', 'paid'), false);
});

test('MariaDB migration uses unique one-statement immutable guards', async () => {
  const migration = await readFile(new URL('../prisma/migrations/20261216150000_tipster_slips/migration.sql', import.meta.url), 'utf8');
  const definitions = [...migration.matchAll(/^CREATE TRIGGER ([A-Za-z0-9_]+) .* FOR EACH ROW\r?\n  SIGNAL [^;]+;$/gmu)];
  const names = definitions.map(([, name]) => name);
  assert.equal(names.length, 14);
  assert.equal(new Set(names).size, names.length);
});

test('Tipster feed ranks older live slips before slicing, counts the cohort and applies exact kickoff bounds', async () => {
  const now = Date.parse('2026-12-20T20:00:00Z');
  let where, profileWhere;
  const rows = Array.from({ length: 22 }, (_, id) => ({
    id: String(id), code: 'TS' + String(id).padStart(16, '0'), profileId: 'tipster', purchases: [], createdAt: new Date(now - (id + 1) * 86400000),
    profile: { accountId: 'owner', publicIdentity: { publicId: 'AA0001' }, createdAt: new Date(now - 864000000),
      application: { nickname: 'One' } },
    publication: { publishedAt: new Date(now - (id + 1) * 86400000), totalOdds: 3, priceUgx: 500, selectionCount: id === 21 ? 2 : 1 },
  }));
  const legs = rows.map(({ id }) => ({ slipId: id, fixtureId: id, marketFamily: 'match-result', outcome: 'home-win',
    probability: 0.72, competition: 'League', homeTeam: 'Home', awayTeam: 'Away', oddsDecimal: '2.00',
    fixture: { status: 'scheduled', kickoff: new Date(now + 3600000), season: { competition: { id: 'league', country: 'UG' } } } }));
  legs.push({ ...legs[21], fixtureId: 'live', fixture: { status: 'live', kickoff: new Date(now - 120000), season: { competition: { id: 'league', country: 'UG' } } } });
  const tx = {
    tipsterSettings: { findUnique: async () => ({ freeAccessPolicy: 'public' }) },
    tipsterSlipBookmakerCode: { findMany: async () => [] },
    tipsterSlip: { findMany: async input => {
      if (input.where.profileId) return [];
      where = input.where.publication.is;
      profileWhere = input.where.profile.is;
      return rows;
    }, groupBy: async () => [{ profileId: 'tipster', _count: { _all: rows.length } }] },
    tipsterSlipSelection: { findMany: async () => legs },
  };
  const service = createTipsterService({ transaction: run => run(tx) }, { now: () => now });
  const first = await service.publicFeed();
  assert.deepEqual(where.publishedAt, { lte: new Date(now) });
  assert.equal(first.statistics.pending, 22);
  assert.equal(first.slips[0].code, rows[21].code);
  assert.equal(first.slips[0].displayStatus, 'in-progress');
  assert.equal(first.slips[0].locked, true);
  assert.equal(first.slips[0].shareable, true);
  assert.equal(first.slips[0].canManageCodes, false);
  assert.equal(first.slips[0].totalOdds, 3);
  assert.equal(first.slips[0].averageProbability, 0.72);
  assert.ok(!('selections' in first.slips[0]));
  const fullAccess = await service.publicFeed({ fullAccess: true, limit: 1 });
  assert.equal(fullAccess.slips[0].locked, false);
  assert.equal(fullAccess.slips[0].totalOdds, 3);
  assert.equal(fullAccess.slips[0].averageProbability, 0.72);
  const more = await service.publicFeed({ cursor: first.nextCursor });
  assert.equal(new Set([...first.slips, ...more.slips].map(item => item.code)).size, 22);
  assert.equal((await service.publicFeed({ sort: 'recent' })).slips[0].code, rows[21].code,
    'the selected sort stays within the in-progress category before upcoming slips');
  legs[21].fixture = { ...legs[21].fixture, status: 'finished-regulation', regulationHome: 0, regulationAway: 1, regulationVerifiedAt: new Date(now) };
  const unfinished = await service.publicFeed({ limit: 40 });
  assert.equal(unfinished.statistics.pending, 22);
  assert.equal(unfinished.statistics.lost, 0);
  legs.at(-1).fixture = { ...legs.at(-1).fixture, status: 'finished-regulation', regulationHome: 2, regulationAway: 0, regulationVerifiedAt: new Date(now) };
  const today = await service.publicFeed({ limit: 40 });
  assert.equal(today.statistics.total, 21);
  assert.equal(today.statistics.lost, 0);
  const refreshed = await service.publicFeed({ limit: 40, allDates: true });
  assert.equal(refreshed.slips.at(-1).status, 'lost');
  assert.equal(refreshed.statistics.lost, 1);
  assert.equal(refreshed.statistics.pending, 21);
  await assert.rejects(service.publicFeed({ cursor: first.nextCursor }), /list changed/);
  const filtered = await service.publicFeed({ from: '2026-12-19', to: '2026-12-20', status: 'lost' });
  assert.deepEqual(where.selections.some.OR[0].fixture.kickoff, {
    gte: new Date('2026-12-18T21:00Z'), lt: new Date('2026-12-20T21:00Z'),
  });
  assert.deepEqual(where.selections.some.OR[1].kickoffAt, {
    gte: new Date('2026-12-18T21:00Z'), lt: new Date('2026-12-20T21:00Z'),
  });
  assert.equal(filtered.statistics.total, 1);
  assert.equal(filtered.slips.length, 1);
  const minutes = await service.publicFeed({ start: '2026-12-20T22:58', end: '2026-12-20T23:59', status: 'lost',
    filters: { joinedSince: '2026-11-01T00:00' } });
  assert.equal(minutes.statistics.total, 1);
  assert.equal(minutes.slips[0].code, rows[21].code);
  assert.equal(profileWhere.createdAt.gte.toISOString(), '2026-10-31T21:00:00.000Z');
  await assert.rejects(service.publicFeed({ start: '2026-12-20T23:59', end: '2026-12-20T22:58' }), /valid kickoff/);
  await assert.rejects(service.publicFeed({ start: '', end: '' }), /valid kickoff/);
  rows[20].createdAt = new Date('2026-12-19T21:00Z');
  legs[20].fixture = { ...legs[21].fixture, regulationHome: 2 };
  for (const sort of ['live-first', 'recent', 'highest-odds', 'price-low', 'win-rate']) {
    const ordered = await service.publicFeed({ sort, limit: 40 });
    const priority = await service.publicFeed({ sort, wonFirst: true, limit: 40 });
    assert.equal(priority.statistics.won, 1);
    assert.equal(priority.slips[0].code, rows[20].code);
    assert.deepEqual(priority.slips.slice(1), ordered.slips.filter(card => card.status !== 'won'));
    assert.deepEqual((await service.publicFeed({ sort, wonFirst: true, status: 'pending', limit: 40 })).slips, priority.slips.slice(1));
  }
});

test("saved Tipster links restore explicit dates and criteria without a creation-day default", () => {
  const criteria = tipsterFeedCriteria({ from: "2026-11-02", sort: "price-low", status: "won", q: "AA0001",
    filters: JSON.stringify({ oddsMin: 5 }) });
  assert.deepEqual(criteria, { dates: { from: "2026-11-02", to: "2026-11-02" }, sort: "price-low",
    status: "won", query: "AA0001", filters: { oddsMin: 5 } });
  assert.deepEqual(tipsterFeedCriteria({ from: "broken", sort: "invalid", filters: "{" }),
    { dates: null, status: "all", sort: "live-first", query: "", filters: {} });
});
