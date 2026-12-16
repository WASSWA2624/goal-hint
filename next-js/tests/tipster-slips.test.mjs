import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { canTransitionTipsterPayout, eligiblePrice, projectTipsterSlip, settleTipsterSlip, tipsterSaleShares,
  tipsterSlipVisible, tipsterWinRate, totalTipsterOdds } from '../src/domain/tipster-slips.ts';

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
  assert.equal(totalTipsterOdds([2, 1.5]), 3);
  assert.equal(totalTipsterOdds([2, null]), null);
  assert.equal(totalTipsterOdds([2, 1]), null);
});

test('paid picks are absent from locked projections and free access follows the configured audience', () => {
  const picks = [{ homeTeam: 'Private Home', outcome: 'home-win' }];
  const locked = projectTipsterSlip({ code: 'TS1234567890ABCDEF', locked: true }, picks, false);
  assert.equal(locked.selections, null);
  assert.equal(JSON.stringify(locked).includes('Private Home'), false);
  assert.deepEqual(projectTipsterSlip({ code: 'TS1234567890ABCDEF', locked: false }, picks, true).selections, picks);
  assert.equal(tipsterSlipVisible({ priceUgx: 5000, owner: false, purchased: false, freeAccessPolicy: 'members', signedInMember: true }), false);
  assert.equal(tipsterSlipVisible({ priceUgx: 0, owner: false, purchased: false, freeAccessPolicy: 'members', signedInMember: false }), false);
  assert.equal(tipsterSlipVisible({ priceUgx: 0, owner: false, purchased: false, freeAccessPolicy: 'members', signedInMember: true }), true);
  assert.equal(tipsterSlipVisible({ priceUgx: 0, owner: false, purchased: false, freeAccessPolicy: 'public', signedInMember: false }), true);
  assert.equal(tipsterSlipVisible({ priceUgx: 5000, owner: false, purchased: true, freeAccessPolicy: 'members', signedInMember: false }), true);
});

test('settlement and performance exclude unresolved, void and cancelled slips', () => {
  assert.equal(settleTipsterSlip(['correct', 'void']), 'won');
  assert.equal(settleTipsterSlip(['correct', 'incorrect']), 'lost');
  assert.equal(settleTipsterSlip(['correct', 'pending']), 'pending');
  assert.equal(settleTipsterSlip(['incorrect', 'pending']), 'lost');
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
