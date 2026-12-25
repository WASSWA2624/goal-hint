import assert from 'node:assert/strict';
import test from 'node:test';
import { getReportingDayBounds, parseReportingDate } from '../src/domain/calendar.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { recoverBestSlips } from '../src/server/slips/recover-best-slips.ts';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const day = parseReportingDate('2026-12-07');
const window = preMatchBatchWindow(day);
const minute = 60_000;
const at = getReportingDayBounds(day).startInclusive + 485 * minute;
const nextSlot = at + 25 * minute;
const signal = new AbortController().signal;
const plan = { day, runId: '4a67bb42-813a-4015-af2a-cf35fe6a52e5', version: 3, batches: [] };
const bandIds = ['1.5-5', '5-10', '10-20', '20-50', '50-100'];

function harness({ databaseAt = at, selections, append, completed = plan } = {}) {
  const approval = evidenceFingerprint(completed);
  const counts = new Map(), writes = [];
  let cohortReads = 0;
  const pairedOffers = (prices, kickoffAt, offset) => prices.map((odds, index) => pricedEditorialSelection(offset + index,
    { odds, kickoffAt, at, bookmakerId: 8 }));
  const candidates = [
    ...pairedOffers(['3.00', '6.00', '12.00', '30.00', '60.00'], at + 55 * minute, 10),
    ...pairedOffers(['3.00', '6.00', '12.00', '30.00', '60.00'], at + 15 * minute, 20),
    ...pairedOffers(['3.00', '6.00', '12.00', '30.00', '60.00'], at + 115 * minute, 30)
      .map(selection => ({ ...selection, offer: { ...selection.offer,
        checkedAt: at - 24 * 60 * minute, observedAt: at - 24 * 60 * minute } })),
  ];
  const deps = {
    database: { query: operation => operation({ $queryRaw: async () => [{ at: new Date(databaseAt) }] }) },
    competitionIds: [1], verifyPublicOdds: () => true, now: () => databaseAt,
    readCompletedPlan: async (_database, requestedWindow) => {
      assert.equal(requestedWindow, window);
      return completed;
    },
    readCohort: async (_read, cohortDay, calendarDay, asOf, batch) => {
      cohortReads++;
      assert.equal(cohortDay, day);
      assert.equal(calendarDay, day);
      assert.equal(asOf, at);
      assert.equal(batch.runId, plan.runId);
      assert.ok(batch.hasTime());
      return { selections: selections ?? candidates, partialCoverage: false, searchLimited: false };
    },
    store: {
      hourlyState: async () => ({ counts, closed: new Set(), bandFixtures: new Map(), bandCombinations: new Map() }),
      async append(input) {
        writes.push(input);
        const result = await append?.(input) ?? { status: 'published', appended: input.slips.length };
        if (result.appended) counts.set(input.oddsBand, result.appended);
        return result;
      },
    },
  };
  return { deps, approval, writes, reads: () => cohortReads };
}

test('same-day recovery previews all supported bands and appends once using the live slot and original run', async () => {
  const { deps, approval, writes, reads } = harness();
  const preview = await recoverBestSlips(deps, window, signal);
  assert.equal(preview.mode, 'preview');
  assert.equal(preview.planHash, approval);
  assert.deepEqual(preview.bands.map(({ oddsBand }) => oddsBand), bandIds);
  assert.ok(preview.bands.every(({ generated, status }) => generated === 1 && status === 'preview'));
  assert.equal(writes.length, 0);

  const applied = await recoverBestSlips(deps, window, signal, approval);
  assert.equal(applied.mode, 'apply');
  assert.ok(applied.bands.every(({ published, status }) => published === 1 && status === 'published'));
  assert.ok(writes.every(input => input.independentBands && input.staged && input.day === day
    && input.runId === plan.runId && input.hourAt === at - 5 * minute && input.commitBefore === nextSlot
    && input.slips.every(({ selections }) => selections.every(({ kickoffAt }) => kickoffAt === at + 55 * minute))));

  const replay = await recoverBestSlips(deps, window, signal, approval);
  assert.ok(replay.bands.every(({ published, existing, status }) => published === 0 && existing === 1 && status === 'already-published'));
  assert.equal(writes.length, 5);
  assert.equal(reads(), 2);
});

test('same-day recovery declines invalid timing and seals and reports empty or rechecked bands', async () => {
  const { deps: early } = harness({ databaseAt: window.deadlineAt - 1 });
  const { deps: late } = harness({ databaseAt: getReportingDayBounds(day).endExclusive });
  await assert.rejects(() => recoverBestSlips(early, window, signal), /invalid-input/u);
  await assert.rejects(() => recoverBestSlips(late, window, signal), /invalid-input/u);

  const { deps, approval, writes } = harness({ append: async input => input.oddsBand === '10-20'
    ? { status: 'no-qualifying', appended: 0 }
    : { status: 'published', appended: input.slips.length } });
  await assert.rejects(() => recoverBestSlips(deps, window, signal, '0'.repeat(64)), /invalid-input/u);
  await assert.rejects(() => recoverBestSlips({ ...deps, readCompletedPlan: async () => null }, window, signal), /unavailable/u);
  assert.equal(writes.length, 0);
  const applied = await recoverBestSlips(deps, window, signal, approval);
  assert.deepEqual(applied.bands[2], { oddsBand: '10-20', generated: 1, existing: 0, published: 0, status: 'no-qualifying' });

  const { deps: empty } = harness({ selections: [] });
  const emptyPreview = await recoverBestSlips(empty, window, signal);
  assert.ok(emptyPreview.bands.every(({ generated, status }) => generated === 0 && status === 'no-qualifying'));
});

test('recovery uses rolling mixed-book candidates only for the version-four sealed run', async () => {
  const selections = ['1.80', '1.80', '1.80'].map((odds, index) => pricedEditorialSelection(index + 1, {
    odds, kickoffAt: at + (35 + index * 30) * minute, at, bookmakerId: [8, 11, 19][index],
  }));
  const legacy = harness({ selections });
  const legacyPreview = await recoverBestSlips(legacy.deps, window, signal);
  assert.ok(legacyPreview.bands.every(({ generated }) => generated === 0));
  const current = harness({ selections, completed: { ...plan, version: 4 } });
  const currentPreview = await recoverBestSlips(current.deps, window, signal);
  assert.equal(currentPreview.bands.find(({ oddsBand }) => oddsBand === '5-10').generated, 1);
  assert.equal(current.writes.length, 0);
  const applied = await recoverBestSlips(current.deps, window, signal, current.approval);
  assert.equal(applied.bands[0].published, 1);
  const first = current.writes.find(({ oddsBand }) => oddsBand === '5-10');
  assert.equal(first.stagedVersion, 4);
  assert.equal(first.runId, plan.runId);
  assert.deepEqual(first.slips[0].selections.map(({ bookmaker }) => bookmaker.id), [8, 11, 19]);
});
