import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogScopeKey } from '../src/server/football/catalog-input.ts';
import { forecastHistoryEnvelope, forecastHistoryQueries, createForecastHistoryPreparation, latestForecastHistorySlot }
  from '../src/server/football/forecast-history-preparation.ts';

const now = Date.parse('2026-12-04T08:00:00Z');
const target = { fixtureId: 'd14112f8-6203-4a20-890e-2272ab39f27a', competitionId: 'league', leagueId: 39n, season: 2026,
  homeTeamId: 'home', awayTeamId: 'away', homeExternalId: 101n, awayExternalId: 102n, cutoffAt: new Date(now + 60 * 60_000) };

test('preparation looks only for deficient teams in their competition and excludes the current date', () => {
  const support = { effectiveMatches: 40, teamEffectiveMatches: new Map([['home', 7], ['away', 2]]) };
  const queries = forecastHistoryQueries(target, support, now).map(({ query }) => query);
  assert.deepEqual(queries.map(({ competitionId, season, teamId, to }) => [competitionId, season, teamId, to]),
    [[39, 2026, 102, '2026-12-03'], [39, 2025, 102, '2026-12-03']]);
  assert.equal(forecastHistoryQueries(target, { ...support, effectiveMatches: 0 }, now)[0].query.teamId, undefined);
});

function fixtureLane({ last = null, dayEndsAt = now + 60_000, kickoffWindow,
  receipt = { status: 'complete', requestsDispatched: 1, importedCount: 0 } } = {}) {
  const calls = [], reports = [], usage = [];
  const database = { query: operation => operation({
    $queryRaw: async (query) => Array.isArray(query) ? [] : [target],
    footballImport: { findFirst: async () => last },
  }) };
  const lane = createForecastHistoryPreparation({ database, queue: {}, now: () => now, competitionIds: [39], kickoffWindow,
    retentionEvidenceRef: 'test-retention', providerDayEndsAt: () => dayEndsAt, report: report => reports.push(report),
    importer: { async import(request, _, workflow) { workflow.beforeDispatch(); calls.push(request); return receipt; } } });
  const context = { signal: new AbortController().signal, deadlineAt: now + 60_000,
    checkpoint: async () => {}, recordUsage: async value => { usage.push(value); } };
  return { lane, calls, reports, usage, context };
}

test('scheduled and targeted jobs have stable separate identities and targeted history has a request cap', async () => {
  const slot = latestForecastHistorySlot(now), scan = forecastHistoryEnvelope(slot), targeted = forecastHistoryEnvelope(slot, target.fixtureId);
  assert.equal(targeted.idempotencyKey, forecastHistoryEnvelope(slot, target.fixtureId).idempotencyKey);
  assert.notEqual(targeted.idempotencyKey, scan.idempotencyKey);
  const { lane, calls, usage, reports, context } = fixtureLane();
  assert.deepEqual(await lane.definition.handle(targeted.payload, context), { status: 'succeeded' });
  assert.equal(calls.length, 3);
  assert.equal(usage.reduce((total, entry) => total + entry.requests, 0), 3);
  assert.ok(calls.every(call => call.bounds.priority === 'enrichment' && call.selection.query.to === '2026-12-03'));
  assert.deepEqual(reports, [{ targeted: true, checked: 1, ready: 0, insufficient: 1, requests: 3, skipped: 0, deferred: true }]);
});

test('a complete prior receipt avoids provider traffic and a settling provider day defers the job', async () => {
  const scope = forecastHistoryEnvelope(latestForecastHistorySlot(now)).payload;
  const stored = fixtureLane({ last: { status: 'complete', recordedAt: new Date(now - 60_000), rejectedCount: 0 } });
  await stored.lane.definition.handle(scope, stored.context);
  assert.equal(stored.calls.length, 0);
  assert.equal(stored.reports[0].skipped, 6);
  const settling = fixtureLane({ dayEndsAt: null });
  await settling.lane.definition.handle(scope, settling.context);
  assert.equal(settling.calls.length, 0);
  assert.equal(settling.reports[0].deferred, true);
});

test('batch history requests stop at preparation close even when the job lease is longer', async () => {
  const slot = latestForecastHistorySlot(now), { payload } = forecastHistoryEnvelope(slot, target.fixtureId);
  const window = { firstKickoffAt: now + 60_000, endKickoffExclusive: now + 24 * 60 * 60_000 };
  const prepareDeadlineAt = now + 5_000;
  const open = fixtureLane({ kickoffWindow: () => ({ ...window, prepareDeadlineAt }) });
  await open.lane.definition.handle(payload, open.context);
  assert.equal(open.calls.length, 3);
  assert.ok(open.calls.every(({ bounds }) => bounds.deadlineAt === prepareDeadlineAt));

  for (const closedAt of [now, now - 1]) {
    const closed = fixtureLane({ kickoffWindow: () => ({ ...window, prepareDeadlineAt: closedAt }) });
    await closed.lane.definition.handle(payload, closed.context);
    assert.equal(closed.calls.length, 0);
    assert.equal(closed.reports[0].deferred, true);
  }
});

test('scoped rounds advance past the fixture and competition limits, then return to the start', async () => {
  const kickoffAt = new Date(now + 4 * 60 * 60_000);
  const targets = Array.from({ length: 145 }, (_, index) => {
    const leagueId = BigInt(index < 128 ? 39 : index + 100);
    return { ...target, kickoffAt, competitionId: String(leagueId), leagueId,
      fixtureId: `d14112f8-6203-4a20-890e-${String(index).padStart(12, '0')}` };
  });
  const noSupport = { effectiveMatches: 0, teamEffectiveMatches: new Map() };
  const alreadyComplete = new Set(targets.slice(0, -1).flatMap(fixture => forecastHistoryQueries(fixture, noSupport, now).map(catalogScopeKey)));
  const reports = [], reads = [], imports = [];
  const database = { query: operation => operation({
    $queryRaw: async (query) => {
      if (Array.isArray(query)) return [];
      const after = targets.findIndex(fixture => query.values.includes(fixture.fixtureId));
      reads.push(after);
      return targets.slice(after + 1, after + 1 + query.values.at(-1));
    },
    footballImport: { findFirst: async ({ where }) => alreadyComplete.has(where.scopeKey)
      ? { status: 'complete', recordedAt: new Date(now - 60_000), rejectedCount: 0 } : null },
  }) };
  const lane = createForecastHistoryPreparation({ database, queue: {}, now: () => now, competitionIds: [39, ...targets.slice(128).map(fixture => Number(fixture.leagueId))],
    kickoffWindow: () => ({ firstKickoffAt: now + 60_000, endKickoffExclusive: now + 24 * 60 * 60_000 }),
    retentionEvidenceRef: 'test-retention', providerDayEndsAt: () => now + 60_000, report: report => reports.push(report),
    importer: { async import({ selection }) {
      imports.push(selection.query.competitionId);
      return { status: 'complete', requestsDispatched: 1, importedCount: 0 };
    } } });
  const context = { signal: new AbortController().signal, deadlineAt: now + 60_000,
    checkpoint: async () => {}, recordUsage: async () => {} };
  const { payload } = forecastHistoryEnvelope(latestForecastHistorySlot(now));
  for (let round = 0; round < 4; round++) await lane.definition.handle(payload, context);
  assert.deepEqual(reads, [-1, 127, 143, 144, -1]);
  assert.deepEqual(reports.map(({ checked }) => checked), [128, 16, 1, 128]);
  assert.deepEqual(imports, Array(6).fill(Number(targets.at(-1).leagueId)));
});
