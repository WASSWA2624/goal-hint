import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { feedPerformanceSchema } from '../src/domain/match-feed.ts';
import { parseFeedQuery, resolveFeedDates } from '../src/domain/feed-query.ts';
import { parseReportingDate } from '../src/domain/calendar.ts';
import { feedPerformanceCacheKey, readFeedPerformance, restrictFeedPredictionSql } from '../src/server/matches/feed-performance.ts';
import { feedSql } from '../src/server/matches/feed-read.ts';
import { evidenceFingerprint, evidenceSerialize } from '../src/server/evidence/evidence-input.ts';
import { settlementContextFor, settlementInputFor } from '../src/server/settlement/settlement-read.ts';
import { fixtureResultFromRow } from '../src/server/results/result-read.ts';

const today = parseReportingDate('2026-10-09'), at = Date.parse('2026-10-09T15:00:00Z');
const query = parseFeedQuery({ date: today, page: '2', pageSize: '1' }, { today });
const sql = feedSql(query, resolveFeedDates(query, today), [39]);

test('supported availability narrows the cohort while retaining the exact outcome check', () => {
  const make = availability => {
    const input = parseFeedQuery({ date: today, availability, ...(availability === 'supported' && {
      bookmakerCountry: 'UG', bookmakers: 'a7b2df59-e7a9-4301-a9a9-a722a71516a4' }) }, { today, providerOdds: true });
    return feedSql(input, resolveFeedDates(input, today), [39], true, null, false, false,
      null, true, [], [], [], at);
  };
  const supported = make('supported');
  assert.match(supported.cohortWhere.sql, /EXISTS \(SELECT 1 FROM BookmakerAvailability eligible/u);
  assert.match(supported.cohortWhere.sql, /eligible\.fixtureId=f\.id/u);
  assert.match(supported.cohortWhere.sql, /eligible\.kickoff=f\.kickoff/u);
  assert.match(supported.countJoins.sql, /av\.marketKey=/u);
  assert.match(supported.countJoins.sql, /av\.pickKey=/u);
  assert.doesNotMatch(make('unverified').cohortWhere.sql, /BookmakerAvailability eligible/u);
  assert.doesNotMatch(make('unsupported').cohortWhere.sql, /BookmakerAvailability eligible/u);
});

test('the predicted feed keeps replay picks and excludes featured abstentions before pagination', () => {
  const predicted = restrictFeedPredictionSql(sql, new Map([
    ['replay', { baseline: 'unavailable', result: 'pending', hasPrediction: true }],
    ['abstention', { baseline: 'pending', result: 'unavailable', hasPrediction: false }],
  ]));
  assert.equal(predicted.pageJoins, sql.countJoins);
  assert.match(predicted.where.sql, /m.available=TRUE OR CAST\(f\.id AS BINARY\)\s+IN/u);
  assert.match(predicted.where.sql, /CAST\(f\.id AS BINARY\)\s+NOT IN/u);
  assert.ok(predicted.where.values.includes('["replay"]'));
  assert.ok(predicted.where.values.includes('["abstention"]'));
});

test('statistics cache identity follows resolved UTC cohorts and exact filtering/ranking rules', () => {
  const key = (parameters, scope = [39], prices = false) => {
    const parsed = parseFeedQuery(parameters, { today, providerOdds: prices });
    return feedPerformanceCacheKey(feedSql(parsed, resolveFeedDates(parsed, today), scope, prices), parsed.locale, prices);
  };
  assert.equal(key({ date: today }), key({ when: 'today', tz: 'Africa/Kampala' }), 'device adoption with the same UTC boundaries reuses audited statistics');
  assert.equal(key({ date: today }), key({ date: today, page: '2', pageSize: '1', sort: 'probability' }), 'page position, page size and display order do not change the cohort');
  for (const different of [{ date: today, tz: 'America/New_York' }, { date: '2026-10-10' }, { date: today, status: 'live' },
    { date: today, market: 'match-result' }, { date: today, prob: '60-100' }]) assert.notEqual(key({ date: today }), key(different));
  assert.notEqual(key({ date: today }), key({ date: today }, [40]));
  assert.notEqual(key({ date: today }), key({ date: today }, [39], true));
});

function sample({ score = [2, 1], selection = 'home-win', family = 'match-result', issue = null, canonicalScore = score,
  probabilities = family === 'match-result' ? { 'home-win': .7, draw: .2, 'away-win': .1 }
    : family === 'double-chance' ? { 'home-or-draw': .82, 'away-or-draw': .46, 'home-or-away': .72 }
      : { 'under-2.5': .7, 'over-2.5': .3 } } = {}) {
  const fixtureId = randomUUID(), cycle = { id: randomUUID(), lockedSetId: randomUUID(), state: 'closed', voidReason: null };
  const market = { family, selection, source: 'ai', selectedProbability: probabilities[selection], probabilities };
  const content = { status: 'finished-regulation', providerStatus: 'FT', elapsedMinutes: null,
    reportedGoals: { home: score[0], away: score[1] }, extraTimeScore: { home: null, away: null }, penaltyScore: { home: null, away: null },
    regulation: { verified: true, home: score[0], away: score[1], evidenceRef: 'synthetic-verified-regulation' } };
  const result = { id: evidenceFingerprint(fixtureId), fixtureId, fixtureVersion: 1n, previousId: null,
    observationId: 'b'.repeat(64), observedAt: at, providerUpdatedAt: null, regulationVerifiedAt: at, ...content };
  const fixture = { status: content.status, regulationHome: score[0], regulationAway: score[1],
    regulationVerifiedAt: new Date(at), regulationEvidenceRef: content.regulation.evidenceRef };
  const input = settlementInputFor(fixtureId, cycle, family, market, result, true, settlementContextFor(fixture, result, null, cycle), null);
  const previous = { id: evidenceFingerprint(cycle.id), batchId: 'c'.repeat(64), previousId: null,
    inputHash: evidenceFingerprint(input), at, correctedAt: null, kind: 'initial', ...input };
  const row = { ...previous, at: new Date(at), body: evidenceSerialize(previous), validIntegrity: 1n,
    fixtureKickoff: new Date(at), fixtureStatus: fixture.status, fixtureRegulationHome: canonicalScore[0], fixtureRegulationAway: canonicalScore[1],
    fixtureRegulationVerifiedAt: fixture.regulationVerifiedAt, fixtureRegulationEvidenceRef: fixture.regulationEvidenceRef,
    currentLockedSetId: cycle.lockedSetId, currentVoidReason: null, currentResultId: result.id, issue,
    currentFamily: family, currentSelection: selection, currentSource: market.source, currentProbability: market.selectedProbability,
    storedSelection: selection, storedProbability: market.selectedProbability,
    marketPayload: JSON.stringify({ available: true, market }), marketValidIntegrity: 1n };
  const resultRow = { ...result, observedAt: new Date(at), regulationVerified: true, regulationHome: score[0], regulationAway: score[1],
    contentHash: evidenceFingerprint(content), body: evidenceSerialize(result), validIntegrity: 1n };
  return { row, resultRow };
}
function transaction(samples) {
  const calls = [];
  let batch = 0, current = [];
  return { calls, async $queryRaw(statement) {
    calls.push(statement);
    if (statement.sql.includes('FROM FixtureResult r')) return samples.map((value) => value.resultRow).filter((row) => statement.values.includes(row.id));
    if (statement.sql.includes('SELECT STRAIGHT_JOIN f.id,f.kickoff')) {
      current = samples.slice(batch++ * 500, batch * 500);
      return current.map(value => ({ id: value.row.fixtureId, kickoff: value.row.fixtureKickoff }));
    }
    return current.map((value) => value.row);
  } };
}

function cachedTransaction(samples, entries, generations) {
  return Object.assign(transaction(samples), {
    publicCacheTag: { findMany: async ({ where }) => where.tag.in.map(tag => ({ tag, generation: generations.get(tag) ?? 0n })) },
    publicResponseCache: {
      findUnique: async ({ where }) => entries.get(where.key) ?? null,
      upsert: async ({ where, create }) => { entries.set(where.key, structuredClone(create)); return create; },
    },
  });
}

test('cohort counts preserve missing predictions and voids without classifying them as pending or losses', async () => {
  const tx = transaction([]);
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 9, available: 3, void: 3 }),
    { total: 9, won: 0, lost: 0, pending: 0, void: 3, unavailable: 6 });
  assert.equal(tx.calls.length, 0);
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 9, available: 3, void: 0 }),
    { total: 9, won: 0, lost: 0, pending: 3, void: 0, unavailable: 6 });
});

test('displayed outcomes replace only their own original audit rows and adjust the denominator', async () => {
  const legacy = sample(), tx = transaction([legacy]), seen = [];
  const overrides = new Map([
    ['replay-loss', { baseline: 'pending', result: 'lost' }],
    ['no-original', { baseline: 'unavailable', result: 'won' }],
    ['suppressed', { baseline: 'pending', result: 'unavailable' }],
    ['archived-cancel', { baseline: 'cancelled', result: 'void' }],
    ['unverified-display', { baseline: 'unavailable', result: 'pending' }],
  ]);
  const summary = await readFeedPerformance(tx, sql, { total: 6, available: 4, void: 0, cancelled: 1 }, undefined,
    (id, result) => seen.push([id, result]), overrides);
  assert.deepEqual(summary, { total: 6, won: 2, lost: 1, pending: 1, void: 1, cancelled: 0, unavailable: 1 });
  assert.deepEqual(seen, [[legacy.row.fixtureId, 'won'], ['replay-loss', 'lost'], ['no-original', 'won'], ['archived-cancel', 'void']]);
  assert.match(tx.calls[0].sql, /NOT IN\s*\(\s*SELECT CAST\(matched\.id AS BINARY\) FROM JSON_TABLE/u);
  assert.match(tx.calls[1].sql, /NOT IN\s*\(\s*SELECT CAST\(matched\.id AS BINARY\) FROM JSON_TABLE/u);
});

test('result observers receive audited fixture membership even when aggregate counts are cached', async () => {
  const values = [sample(), sample({ canonicalScore: [0, 0] })], entries = new Map(), generations = new Map();
  const counts = { total: 2, available: 2, void: 0, cancelled: 0 }, context = { key: 'observer-test', nowMs: at };
  await readFeedPerformance(cachedTransaction(values, entries, generations), sql, counts, context);
  const tx = cachedTransaction(values, entries, generations), observed = [];
  const summary = await readFeedPerformance(tx, sql, counts, context, (id, result) => observed.push({ id, result }));
  assert.deepEqual(observed, [{ id: values[0].row.fixtureId, result: 'won' }]);
  assert.equal(summary.pending, 1);
  assert.ok(tx.calls.some(statement => statement.sql.includes('AS fixtureStatus')), 'cached counts cannot replace membership evidence');
});

test('a cancellation remains pending until its original settlement is audited, then has its own category', async () => {
  const value = sample(); value.row.fixtureStatus = 'canceled';
  const counts = { total: 1, available: 1, void: 0, cancelled: 0 };
  assert.deepEqual(await readFeedPerformance(transaction([value]), sql, counts),
    { total: 1, won: 0, lost: 0, pending: 1, void: 0, cancelled: 0, unavailable: 0 });
  const row = value.row, result = fixtureResultFromRow(value.resultRow), previous = JSON.parse(row.body);
  const fixture = { status: row.fixtureStatus, regulationHome: row.fixtureRegulationHome, regulationAway: row.fixtureRegulationAway,
    regulationVerifiedAt: row.fixtureRegulationVerifiedAt, regulationEvidenceRef: row.fixtureRegulationEvidenceRef };
  const cycle = { id: row.cycleId, lockedSetId: row.currentLockedSetId, state: 'closed', voidReason: null };
  const market = { selection: row.storedSelection, source: row.currentSource, selectedProbability: row.storedProbability };
  const input = settlementInputFor(row.fixtureId, cycle, row.currentFamily, market, result, false,
    settlementContextFor(fixture, result, null, cycle), previous);
  assert.equal(input.status, 'void');
  const recorded = { ...previous, ...input, inputHash: evidenceFingerprint(input) };
  Object.assign(row, recorded, { at: new Date(at), body: evidenceSerialize(recorded) });
  assert.deepEqual(await readFeedPerformance(transaction([value]), sql, counts),
    { total: 1, won: 0, lost: 0, pending: 0, void: 0, cancelled: 1, unavailable: 0 });
  assert.equal((await readFeedPerformance(transaction([value]), sql, { total: 1, available: 1, void: 0 })).void, 1,
    'the existing list API keeps its combined void contract');
});

test('large cohorts continue across bounded batches without losing matches or applying the visible page limit', async () => {
  const samples = Array.from({ length: 501 }, () => sample()).sort((left, right) => left.row.fixtureId.localeCompare(right.row.fixtureId));
  const tx = transaction(samples);
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 501, available: 501, void: 0 }),
    { total: 501, won: 501, lost: 0, pending: 0, void: 0, unavailable: 0 });
  const batches = tx.calls.filter((statement) => statement.sql.includes('SELECT STRAIGHT_JOIN f.id,f.kickoff'));
  assert.equal(batches.length, 2);
  assert.ok(batches[1].values.includes(samples[499].row.fixtureId));
  assert.ok(batches[1].values.some(value => value instanceof Date && value.getTime() === samples[499].row.fixtureKickoff.getTime()));
});

test('summary settles one selected market per match across the complete cohort, independent of visible page', async () => {
  const samples = [sample(), sample({ score: [0, 1] }), sample({ family: 'total-goals', selection: 'under-2.5' })];
  const tx = transaction(samples);
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 100, available: 80, void: 10 }),
    { total: 100, won: 1, lost: 2, pending: 67, void: 10, unavailable: 20 });
  assert.match(tx.calls[0].sql, /ORDER BY f\.kickoff,f\.id LIMIT/u);
  assert.doesNotMatch(tx.calls[0].sql, /OFFSET/u);
  assert.equal(tx.calls[0].values.at(-1), 500);
  const audit = tx.calls.find(statement => statement.sql.includes('AS fixtureStatus'));
  assert.ok(audit.values.includes(samples[0].row.fixtureId), 'only the bounded candidate page is ranked and audited');
});

test('a candidate batch removed by prediction filters still advances to later matching settlements', async () => {
  const samples = Array.from({ length: 501 }, () => sample()).sort((left, right) => left.row.fixtureId.localeCompare(right.row.fixtureId));
  const tx = transaction(samples), queryRaw = tx.$queryRaw.bind(tx), last = samples.at(-1).row.fixtureId;
  tx.$queryRaw = async statement => {
    if (statement.sql.includes('AS fixtureStatus') && !statement.values.includes(last)) return [];
    return queryRaw(statement);
  };
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 1, available: 1, void: 0 }),
    { total: 1, won: 1, lost: 0, pending: 0, void: 0, unavailable: 0 });
  assert.equal(tx.calls.filter(statement => statement.sql.includes('SELECT STRAIGHT_JOIN f.id,f.kickoff')).length, 2);
});

test('audited batch caches reuse the same snapshot facts and invalidate on date or catalog corrections', async () => {
  const entries = new Map(), generations = new Map(), context = { key: 'same-filter-scope-and-rules', nowMs: at };
  const initial = sample(), counts = { total: 1, available: 1, void: 0 };
  const first = cachedTransaction([initial], entries, generations);
  assert.equal((await readFeedPerformance(first, sql, counts, context)).won, 1);
  assert.equal(entries.size, 1);
  const second = cachedTransaction([initial], entries, generations);
  assert.equal((await readFeedPerformance(second, sql, counts, context)).won, 1);
  assert.equal(second.calls.some(statement => statement.sql.includes('AS fixtureStatus')), false, 'a valid generation stamp reuses audited counts');

  generations.set('date:2026-10-09', 1n);
  const corrected = cachedTransaction([initial], entries, generations);
  assert.equal((await readFeedPerformance(corrected, sql, counts, context)).won, 1);
  assert.ok(corrected.calls.some(statement => statement.sql.includes('AS fixtureStatus')), 'a result-date correction requires the authoritative audit again');
  generations.set('global:catalog', 1n);
  const renamed = cachedTransaction([initial], entries, generations);
  await readFeedPerformance(renamed, sql, counts, context);
  assert.ok(renamed.calls.some(statement => statement.sql.includes('AS fixtureStatus')), 'catalog changes cannot retain a former filtered cohort');
});

test('corrupt, future or expired aggregate cache entries never replace an authoritative audit', async () => {
  for (const corrupt of [entry => { entry.body.won = 501; }, entry => { entry.createdAt = new Date(at + 1); },
    entry => { entry.expiresAt = new Date(at); }, entry => { entry.expiresAt = new Date(at + 6 * 60 * 60 * 1000 + 1); }]) {
    const entries = new Map(), generations = new Map(), context = { key: 'same-query', nowMs: at }, row = sample();
    const counts = { total: 1, available: 1, void: 0 };
    await readFeedPerformance(cachedTransaction([row], entries, generations), sql, counts, context);
    corrupt([...entries.values()][0]);
    const checked = cachedTransaction([row], entries, generations);
    assert.equal((await readFeedPerformance(checked, sql, counts, context)).won, 1);
    assert.ok(checked.calls.some(statement => statement.sql.includes('AS fixtureStatus')));
  }
});

test('canonical score corrections and unresolved lifecycle issues make old settled outcomes pending', async () => {
  const tx = transaction([sample({ canonicalScore: [0, 1] }), sample({ issue: 'unresolved-conflict' })]);
  assert.deepEqual(await readFeedPerformance(tx, sql, { total: 2, available: 2, void: 0 }),
    { total: 2, won: 0, lost: 0, pending: 2, void: 0, unavailable: 0 });
});

test('a pending settlement recorded before cutoff remains pending after a selection locks', async () => {
  const value = sample(), previous = JSON.parse(value.row.body);
  Object.assign(previous, { lockedSetId: null, selection: null, source: null, selectedProbability: null, resultId: null,
    resultUsable: false, status: 'unavailable', reason: 'awaiting-locked-selection', cycleState: 'open' });
  const { fixtureId, cycleId, family, ruleVersion, lockedSetId, selection, source, selectedProbability,
    resultId, resultUsable, status, reason, cycleState, voidReason } = previous;
  previous.inputHash = evidenceFingerprint({ fixtureId, cycleId, family, ruleVersion, lockedSetId, selection, source, selectedProbability,
    resultId, resultUsable, status, reason, cycleState, voidReason });
  Object.assign(value.row, { lockedSetId: null, resultId: null, inputHash: previous.inputHash, body: evidenceSerialize(previous) });
  assert.deepEqual(await readFeedPerformance(transaction([value]), sql, { total: 1, available: 1, void: 0 }),
    { total: 1, won: 0, lost: 0, pending: 1, void: 0, unavailable: 0 });
});

test('corrupt evidence and mismatched shown selections cannot produce fabricated performance', async () => {
  const invalidSettlement = sample(); invalidSettlement.row.validIntegrity = 0n;
  await assert.rejects(readFeedPerformance(transaction([invalidSettlement]), sql, { total: 1, available: 1, void: 0 }));
  const invalidResult = sample(); invalidResult.resultRow.validIntegrity = 0n;
  await assert.rejects(readFeedPerformance(transaction([invalidResult]), sql, { total: 1, available: 1, void: 0 }));
  const invalidSelection = sample(); invalidSelection.row.currentSelection = 'away-win';
  await assert.rejects(readFeedPerformance(transaction([invalidSelection]), sql, { total: 1, available: 1, void: 0 }));
});

test('recommendation performance uses its exact selection while preserving the recorded family settlement', async () => {
  const value = sample({ family: 'double-chance', selection: 'home-or-draw', score: [0, 0] });
  value.row.currentSelection = 'home-or-away'; value.row.currentProbability = .72;
  const recorded = value.row.body;
  assert.deepEqual(await readFeedPerformance(transaction([value]), sql, { total: 1, available: 1, void: 0 }),
    { total: 1, won: 0, lost: 1, pending: 0, void: 0, unavailable: 0 });
  assert.equal(value.row.body, recorded); assert.equal(JSON.parse(recorded).status, 'correct');
});

test('performance count schema requires a complete nonnegative accounting', () => {
  assert.equal(feedPerformanceSchema.safeParse({ total: 100, won: 60, lost: 20, pending: 20, void: 0, unavailable: 0 }).success, true);
  assert.equal(feedPerformanceSchema.safeParse({ total: 100, won: 60, lost: 20, pending: 19, void: 0, unavailable: 0 }).success, false);
  assert.equal(feedPerformanceSchema.safeParse({ total: 100, won: 60, lost: 20, pending: 21, void: -1, unavailable: 0 }).success, false);
});
