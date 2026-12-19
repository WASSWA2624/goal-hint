import { fullAccess } from './helpers/full-access.ts';
import assert from 'node:assert/strict';
import { execFile } from "./helpers/command-runtime.mjs";
import { promisify } from 'node:util';
import test from 'node:test';
import { hashFeedContinuation } from '../src/domain/feed-continuation.ts';
import { parseFeedQuery } from '../src/domain/feed-query.ts';
import { feedMarketPickIdentity } from '../src/domain/feed-market-picks.ts';
import { predictionPickDefinition } from '../src/domain/prediction-pick-catalogue.ts';
import { defaultOfficialBestPickPolicy } from '../src/domain/official-best-pick.ts';
import { matchFeedResponseSchema, matchFeedRules } from '../src/domain/match-feed.ts';
import { parseFixtureSnapshot } from '../src/domain/fixture-snapshot.ts';
import { cardResultStatus, resolveMatchCardPrediction, selectedCardPrice } from '../src/domain/match-card.ts';
import { bestCardFamily } from '../src/domain/feed-presentation.ts';
import { gateDetailResponse, gateFeedResponse } from '../src/domain/paywall.ts';
import { createMatchFeedService } from '../src/server/matches/feed-service.ts';
import { appendOfficialBestPickRevision } from '../src/server/matches/official-best-pick-store.ts';
import { createMatchFeedSummaryService } from '../src/server/matches/feed-summary-service.ts';
import { createMatchFeedHandler } from '../src/server/matches/feed-http.ts';
import { createMysqlPublicSearchLimiter } from '../src/server/matches/search-limit.ts';
import { createFootballCatalogImporter } from '../src/server/football/catalog-service.ts';
import { createScheduleLifecycleService } from '../src/server/predictions/lifecycle-service.ts';
import { parseLifecycleInput } from '../src/server/predictions/lifecycle-input.ts';
import { createMysqlResultSyncStore } from '../src/server/results/result-sync-mysql-store.ts';
import { createMarketSettlementService } from '../src/server/settlement/settlement-service.ts';
import { createMysqlOddsStore } from '../src/server/odds/odds-mysql-store.ts';
import { createOddsImportService } from '../src/server/odds/odds-service.ts';
import { catalogFixture, catalogRequest, catalogResponse, createSyntheticCatalogAdapter, CATALOG_NOW } from './helpers/catalog-fixtures.mjs';
import { catalogSelectionAuthority } from './helpers/selection-fixtures.mjs';
import { historyCandidate, cycleCreation } from './helpers/prediction-history-fixtures.mjs';
import { modelVersion } from './helpers/predictor-fixtures.mjs';
import { lifecycleAuthority, lifecyclePolicy, lifecycleInput } from './helpers/lifecycle-fixtures.mjs';
import { resultHash } from './helpers/result-sync-fixtures.mjs';
import { PUBLICATION_NOW } from './helpers/publication-fixtures.mjs';
import { createSyntheticOddsAdapter, launchBetCatalog, launchBets, oddsAuthority, oddsBounds, oddsHash, oddsPolicy, oddsRequest, offsetTime,
  rawOddsRow } from './helpers/odds-fixtures.mjs';
import { withPredictionPipeline } from './prediction-pipeline.mjs';
import { createMatchDetailService } from '../src/server/matches/detail-service.ts';
import { savePageScenarios } from './helpers/page-capture.mjs';

const execute = promisify(execFile), period = 'regulation-including-stoppage-time';
const groups = (home, over) => ({
  'match-result': { period, probabilities: { 'home-win': home, draw: 0.2, 'away-win': Number((0.8 - home).toFixed(6)) } },
  'total-goals': { period, line: 2.5, probabilities: { 'over-2.5': over, 'under-2.5': Number((1 - over).toFixed(6)) } },
  'both-teams-to-score': { period, probabilities: { yes: 0.6, no: 0.4 } },
});

test('exhaustive pick filters apply inclusive probability, evidence and price to the exact outcome', { timeout: 240_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    await p.cohort('2026-10-09', p.first, { rows: [catalogFixture(3400, { kickoff: '2026-10-09T15:00:00Z' })] });
    const state = await p.setup(3400);
    state.input.candidate = historyCandidate({ snapshot: state.snapshot, model: modelVersion(), jobId: state.lease.jobId,
      probabilities: groups(0.65, 0.60) });
    const outcome = await p.publisher.publish(state.input, state.lease);
    assert.equal(outcome.refresh.outcome, 'published');
    const revisionId = outcome.refresh.revisionId, fixtureId = state.fixture.id;
    await p.a.query((tx) => tx.fixturePickPrediction.create({ data: {
      refreshResultId: outcome.refresh.id, fixtureId, cycleId: outcome.refresh.cycleId, revisionId,
      marketKey: 'goal:full-time:totals:total:2.5:binary', pickKey: 'over', family: 'total-goals', period: 'full-time',
      line: 2.5, side: null, status: 'estimated', probability: 0.60, confidence: 68, source: 'local-engine',
      modelVersion: 'synthetic-engine-v1', calibrationVersion: null, lossProbability: 0.40, pushProbability: 0,
      halfWinProbability: 0, halfLossProbability: 0, sortOrder: 1, ruleVersion: 'test',
    } }));
    const service = createMatchFeedService({ database: p.a, competitionIds: [39], providerOdds: true, includePerformance: false,
      clock: { now: () => PUBLICATION_NOW } });
    const query = (parameters) => service.query({ date: '2026-10-09', marketPick: 'total-goals:over-2.5', ...parameters },
      { publishedForecasts: true, predictedMatchesOnly: true });
    const eligible = await query({ prob: '60-100', confidence: '68' });
    assert.equal(eligible.total, 1);
    assert.equal(eligible.records[0].filteredPrediction?.probability, 0.60);
    assert.equal(eligible.records[0].filteredPrediction?.confidence, 68);
    assert.equal(eligible.records[0].filteredPrediction?.odds, null);
    assert.equal((await query({ prob: '70-100' })).total, 0);
    assert.equal((await query({ confidence: '69' })).total, 0);
    assert.equal((await query({ oddsRequired: '1' })).total, 0);

    const details = await createMatchDetailService({ database: p.a, providerOdds: true, clock: { now: () => PUBLICATION_NOW } }).query(fixtureId);
    const over = details.exactPicks.find((pick) => pick.marketKey === 'goal:full-time:totals:total:2.5:binary' && pick.pickKey === 'over');
    assert.equal(over.probability, 0.60);
    assert.equal(over.official, false);
    assert.equal(over.settlement, 'pending');
    assert.equal(gateDetailResponse(details, { tier: 'free', signedIn: false }).exactPicks, undefined);
  }, { migrationTimeoutMs: 180_000 });
});

test('exact market filters select a qualifying non-top prediction before counting and paging fixtures', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const marketPick = 'total-goals:over-2.5', total15Pick = 'total-goals:over-1.5', topPick = 'match-result:home-win';
    const exactMarket = feedMarketPickIdentity(marketPick), total15Market = feedMarketPickIdentity(total15Pick);
    const topMarket = feedMarketPickIdentity(topPick);
    const candidates = [
      { id: 3400, probability: 0.76, confidence: 75, price: 186 },
      { id: 3401, probability: 0.70, confidence: 68, price: 180 },
      { id: 3402, probability: 0.69, confidence: 75, price: 186 },
      { id: 3403, probability: 0.76, confidence: 67, price: 186 },
      { id: 3404, probability: 0.76, confidence: 75, price: 179 },
    ];
    const today = '2026-10-09', clock = { now: () => p.now() };
    const kickoff = (id) => Date.parse(`${today}T15:00:00Z`) + (id - candidates[0].id) * 60_000;
    await p.cohort(today, p.first, { rows: candidates.map(({ id }) =>
      catalogFixture(id, { kickoff: new Date(kickoff(id)).toISOString(), homeId: id * 2, awayId: id * 2 + 1 })) });
    const fixtureIds = new Map();
    for (const { id, probability, confidence } of candidates) {
      const state = await p.setup(id);
      state.input.candidate = historyCandidate({ snapshot: state.snapshot, model: modelVersion(), jobId: state.lease.jobId,
        probabilities: groups(0.79, 0.60) });
      const { refresh } = await p.publisher.publish(state.input, state.lease);
      assert.equal(refresh.outcome, 'published');
      await p.queue.acknowledge(state.lease);
      const fixtureId = state.fixture.id;
      fixtureIds.set(id, fixtureId);
      const indexedPick = (identity, fields) => ({ refreshResultId: refresh.id, fixtureId, cycleId: refresh.cycleId,
        revisionId: refresh.revisionId, marketKey: identity.marketKey, pickKey: identity.selection, family: identity.family,
        period: 'full-time', side: null, status: 'estimated', modelVersion: 'synthetic-engine-v1', calibrationVersion: null,
        lossProbability: Number((1 - fields.probability).toFixed(2)), pushProbability: 0, halfWinProbability: 0,
        halfLossProbability: 0, ruleVersion: 'test', ...fields });
      await p.a.query(async (tx) => {
        await tx.fixturePickPrediction.createMany({ data: [
          indexedPick(exactMarket, { line: 2.5, probability, confidence, source: 'local-engine', sortOrder: 2 }),
          indexedPick(total15Market, { line: 1.5, probability, confidence, source: 'local-engine', sortOrder: 3 }),
          indexedPick(topMarket, { line: null, probability: 0.89, confidence: 90, source: 'ai', sortOrder: 1 }),
        ] });
      });
    }
    const accountId = oddsHash('exact-market-feed-odds'), policy = oddsPolicy();
    await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const odds = createSyntheticOddsAdapter(clock, { setTime: (value) => p.setTime(value) });
    const importer = createOddsImportService({ adapter: odds.adapter.odds, store: createMysqlOddsStore(p.a),
      authority: oddsAuthority({ publicDisplay: true }, policy), accountId: () => accountId, bounds: () => oddsBounds(p.now()), clock });
    const slot = Math.floor(p.now() / 10_800_000) * 10_800_000;
    odds.state.bets = launchBetCatalog();
    assert.equal((await importer.importCatalog(oddsRequest('bets', slot, { policy }))).status, 'complete');
    const extendedPrices = new Map([[3400, '1.9201'], [3402, '1.92'], [3403, '1.92'], [3404, '1.75']]);
    odds.state.rows = candidates.map(({ id, price }) => {
      const otherOffers = [{ value: 'Under 1.5', odd: '1.92' }, { value: 'Over 2.5', odd: (price / 100).toFixed(2) }, { value: 'Under 2.5', odd: '2.05' }];
      const exactPrice = extendedPrices.get(id);
      const overUnder = exactPrice ? [{ value: 'Over 1.5', odd: exactPrice }, ...otherOffers] : otherOffers;
      return rawOddsRow(id, kickoff(id), { update: offsetTime(p.now() - 60_000), bets: launchBets({ home: '1.91', overUnder }) });
    });
    const imported = await importer.importDate(oddsRequest('prices', slot, { date: today, policy }));
    assert.equal(imported.status, 'complete');
    assert.equal(imported.outcomes.apply, candidates.length);
    const service = createMatchFeedService({ database: p.a, competitionIds: [39], providerOdds: true, includePerformance: false,
      clock });
    const read = (parameters) => service.query(parameters, { publishedForecasts: true, predictedMatchesOnly: true });
    const limits = { prob: '70-100', confidence: '68', odds: '1.80-2.00', sort: 'probability' };
    const parameters = { date: today, marketPick, ...limits };
    const unrestricted = await read({ date: today, marketPick: `${marketPick},${topPick}`, ...limits });
    assert.equal(unrestricted.total, candidates.length);
    assert.deepEqual(unrestricted.records.map(({ filteredPrediction: pick }) => [pick?.key, pick?.selection, pick?.probability]),
      candidates.map(() => ['match-result', 'home-win', 0.89]));
    const page = await read({ ...parameters, pageSize: '1' });
    assert.equal(page.total, 2);
    assert.equal(page.totalPages, 2);
    assert.equal(page.nextPage, 2);
    const next = await read(new URL(page.links.next, 'http://localhost').searchParams);
    assert.equal(next.total, 2);
    assert.equal(next.nextPage, null);
    assert.deepEqual([...page.records, ...next.records].map(({ fixtureId, filteredPrediction: pick }) =>
      [fixtureId, pick.key, pick.selection, pick.probability, pick.confidence, Number(pick.odds), pick.source]), [
      [fixtureIds.get(3400), 'total-goals', 'over-2.5', 0.76, 75, 1.86, 'local-engine'],
      [fixtureIds.get(3401), 'total-goals', 'over-2.5', 0.70, 68, 1.8, 'local-engine'],
    ]);
    const excluded = await read({ ...parameters, prob: '77-100' });
    assert.equal(excluded.total, 0);
    assert.equal(excluded.state, 'no-filter-matches');
    const total15 = await read({ date: today, marketPick: total15Pick, prob: '70-100', confidence: '68', sort: 'probability' });
    assert.deepEqual(total15.records.map(({ fixtureId, filteredPrediction: pick }) => [fixtureId, pick.key, pick.odds]),
      [[3400, '1.9201'], [3404, '1.75'], [3401, null]].map(([id, price]) => [fixtureIds.get(id), total15Market.marketKey, price]));
    const gated = gateFeedResponse(page, { tier: 'free', signedIn: false });
    assert.equal(gated.records[0].forecast.gated, true);
    assert.equal(gated.records[0].filteredPrediction, null);
    assert.deepEqual(gated.records[0].prices, []);

    const extendedParameters = { ...parameters, marketPick: total15Pick };
    assert.equal((await read({ ...extendedParameters, odds: '1.80-1.92' })).total, 0,
      'An exact 1.9201 price cannot pass a 1.92 maximum by rounding down.');
    const pricedExact = await read(extendedParameters);
    assert.equal(pricedExact.total, 1);
    assert.deepEqual(pricedExact.records.map(({ fixtureId, filteredPrediction: pick }) =>
      [fixtureId, pick.key, pick.selection, pick.probability, pick.confidence, pick.odds, pick.source]),
    [[fixtureIds.get(3400), total15Market.marketKey, 'over', 0.76, 75, '1.9201', 'local-engine']]);
    const summary = createMatchFeedSummaryService({ database: p.a, competitionIds: [39], providerOdds: true, clock });
    const counts = await summary.query(extendedParameters, { publishedForecasts: true });
    assert.equal(counts.total, pricedExact.total);
    assert.equal(counts.paginationVersion, pricedExact.performanceVersion);

    if (process.env.MATCH_EXACT_MARKET_PAGE_CAPTURE) {
      const captures = {};
      for (const [name, params] of Object.entries({ exactMarketDefault: { date: today },
        exactMarketQualifies: extendedParameters, exactMarketEmpty: { ...extendedParameters, prob: '77-100' } })) {
        const query = parseFeedQuery(params, { today, providerOdds: true });
        const data = matchFeedResponseSchema.parse(gateFeedResponse(await read(params), await fullAccess()));
        captures[name] = { query, today, result: { data, error: null } };
      }
      await savePageScenarios(t, 'MATCH_EXACT_MARKET_PAGE_CAPTURE', captures);
    }
  }, { migrationTimeoutMs: 360_000 });
});

test('priced browser scope admits odds without forecasts and verifies the explicitly selected outcome', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    t.diagnostic('Synthetic pipeline migrations completed.');
    const date = '2026-10-09', clock = { now: () => p.now() }, kickoff = Date.parse(`${date}T15:00:00Z`);
    const offered = 3500, noOdds = 3501, differentMarket = 3502, selectedMarket = 3503, stale = 3504, unmapped = 3505;
    const providerIds = [offered, noOdds, differentMarket, selectedMarket, stale, unmapped];
    await p.cohort(date, p.first, { rows: providerIds.map((id, index) => catalogFixture(id, {
      kickoff: new Date(kickoff + index * 60_000).toISOString(), homeId: id * 2, awayId: id * 2 + 1,
    })) });
    const fixtureIds = new Map(await p.a.query((tx) => tx.footballFixture.findMany({
      where: { externalId: { in: providerIds.map(BigInt) } }, select: { id: true, externalId: true },
    })).then((rows) => rows.map(({ id, externalId }) => [Number(externalId), id])));
    for (const id of [differentMarket, selectedMarket, stale]) {
      const state = await p.setup(id);
      const { refresh } = await p.publisher.publish(state.input, state.lease);
      assert.equal(refresh.outcome, 'published');
      await p.queue.acknowledge(state.lease);
    }

    const accountId = oddsHash('priced-browser-feed-odds'), policy = oddsPolicy();
    await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const odds = createSyntheticOddsAdapter(clock, { setTime: (value) => p.setTime(value) });
    const importer = createOddsImportService({ adapter: odds.adapter.odds, store: createMysqlOddsStore(p.a),
      authority: oddsAuthority({ publicDisplay: true }, policy), accountId: () => accountId, bounds: () => oddsBounds(p.now()), clock });
    const slot = Math.floor(p.now() / 10_800_000) * 10_800_000;
    odds.state.bets = launchBetCatalog();
    await importer.importCatalog(oddsRequest('bets', slot, { policy }));
    odds.state.rows = [[offered, 1], [differentMarket, 1], [selectedMarket, 5], [stale, 5], [unmapped, 99]]
      .map(([id, betId]) => rawOddsRow(id, kickoff + (id - offered) * 60_000, {
        update: offsetTime(p.now() - (id === stale ? 13 * 3_600_000 : 60_000)),
        bets: launchBets().filter(({ id }) => id === betId),
      }));
    assert.equal((await importer.importDate(oddsRequest('prices', slot, { date, policy }))).status, 'complete');

    const context = { publishedForecasts: true, predictedMatchesOnly: true };
    const service = createMatchFeedService({ database: p.a, competitionIds: [39], clock, providerOdds: true, includePerformance: false });
    const criteria = { date, picks: 'all', priced: '1', dir: 'asc', pageSize: '1' };
    const any = await service.query(criteria, context);
    assert.equal(any.total, 3);
    assert.deepEqual(any.records.map(({ fixtureId }) => fixtureId), [fixtureIds.get(offered)]);
    assert.equal(any.records[0].forecast, null);
    const publicMatches = { publishedForecasts: true, browseFixtures: true };
    const all = await service.query({ date, dir: 'asc', pageSize: '1' }, publicMatches);
    assert.equal(all.total, providerIds.length);
    assert.equal(all.records[0].baselinePrediction.pick.odds, null);
    const guest = gateFeedResponse(all, { tier: 'free', signedIn: false });
    assert.deepEqual(guest.records[0].baselinePrediction, { gated: true });
    assert.equal(resolveMatchCardPrediction(guest.records[0], { publishedMarket: true }).gated, true);
    assert.doesNotThrow(() => matchFeedResponseSchema.parse(guest));
    const exactBaselineCriteria = { date, marketPick: 'match-result:home-win', oddsRequired: '1', pageSize: '1', dir: 'asc' };
    const pricedBaseline = await service.query(exactBaselineCriteria, publicMatches);
    assert.equal(pricedBaseline.records[0].fixtureId, fixtureIds.get(offered));
    assert.ok(pricedBaseline.records[0].baselinePrediction.pick.odds);
    assert.equal(pricedBaseline.records[0].forecast, null);
    const baselineWithoutPrice = await service.query({ ...exactBaselineCriteria, oddsRequired: undefined, page: '2' }, publicMatches);
    assert.equal(baselineWithoutPrice.records[0].fixtureId, fixtureIds.get(noOdds));
    assert.equal(baselineWithoutPrice.records[0].baselinePrediction.pick.odds, null);
    const next = await service.query(new URL(any.links.next, 'https://example.test').searchParams, context);
    assert.deepEqual(next.records.map(({ fixtureId }) => fixtureId), [fixtureIds.get(differentMarket)]);
    const marketPick = 'total-goals:over-2.5';
    const selected = await service.query({ ...criteria, marketPick }, context);
    assert.deepEqual(selected.records.map(({ fixtureId }) => fixtureId), [fixtureIds.get(selectedMarket)]);
    assert.ok(selected.records[0].filteredPrediction?.odds);
    const summary = createMatchFeedSummaryService({ database: p.a, competitionIds: [39], clock, providerOdds: true });
    assert.equal((await summary.query(criteria, context)).total, any.total);
    const pricedBaselineSummary = await summary.query(exactBaselineCriteria, publicMatches);
    assert.equal(pricedBaselineSummary.total, pricedBaseline.total);
    assert.equal(pricedBaselineSummary.performance.won, 0);
    assert.equal(pricedBaseline.performanceVersion, pricedBaselineSummary.paginationVersion);
    assert.equal((await summary.query({ ...criteria, marketPick }, context)).total, selected.total);
    const noRights = createMatchFeedService({ database: p.a, competitionIds: [39], clock, providerOdds: false, includePerformance: false });
    assert.equal((await noRights.query(criteria, context)).total, 0);
    assert.equal((await noRights.query({ date, picks: 'best' }, context)).total, 0);
    await p.a.query((tx) => tx.footballFixture.update({ where: { id: fixtureIds.get(selectedMarket) },
      data: { kickoff: new Date(kickoff + 3_600_000) } }));
    assert.equal((await service.query({ ...criteria, marketPick }, context)).total, 0);
  }, { migrationTimeoutMs: 360_000 });
});

test('Matches finds fixture scores and exact forecasts independently of odds and Best Picks', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const date = '2026-10-09', clock = { now: () => p.now() }, kickoff = Date.parse(date + 'T15:00:00Z');
    const homePrice = 3510, awayPrice = 3511, stale = 3512, unpriced = 3513, noForecast = 3514;
    const ids = [homePrice, awayPrice, stale, unpriced, noForecast];
    const tomorrow = '2026-10-10', atBoundary = 3515, upcoming = 3516, closingWindow = 3517, outOfScope = 3518;
    const fixtureKickoff = id => kickoff + (id - homePrice) * 60_000;
    const row = (id, at, competitionId = 39) => catalogFixture(id,
      { kickoff: at, competitionId, homeId: id * 2, awayId: id * 2 + 1 });
    await p.cohort(date, p.first, { rows: [
      ...ids.map(id => row(id, new Date(fixtureKickoff(id)).toISOString())),
      row(atBoundary, tomorrow + 'T00:00:00Z'),
      row(upcoming, tomorrow + 'T15:00:00Z'),
      row(closingWindow, '2026-10-08T23:59:00Z'),
      row(outOfScope, date + 'T16:00:00Z', 40),
    ] });
    const seededIds = [...ids, atBoundary, upcoming, closingWindow, outOfScope];
    const fixtures = new Map(await p.a.query((tx) => tx.footballFixture.findMany({
      where: { externalId: { in: seededIds.map(BigInt) } }, select: { id: true, externalId: true, homeTeam: { select: { name: true } } },
    })).then(rows => rows.map(row => [Number(row.externalId), row])));
    assert.equal(fixtures.size, seededIds.length);
    const home = 'goal:full-time:totals:home:1.5:binary~over';
    const away = 'goal:full-time:totals:away:1.5:binary~over';
    const drawAway = 'double-chance:away-or-draw';
    const estimates = [[home, 0.62], [away, 0.53], [drawAway, 0.64], ['match-result:home-win', 0.84]];
    const revisions = new Map();
    for (const id of ids.slice(0, -1)) {
      const state = await p.setup(id);
      const { refresh } = await p.publisher.publish(state.input, state.lease);
      assert.equal(refresh.outcome, 'published');
      await p.queue.acknowledge(state.lease);
      revisions.set(id, refresh);
      await p.a.query((tx) => tx.fixturePickPrediction.createMany({ data: estimates.map(([pick, probability], sortOrder) => {
        const identity = feedMarketPickIdentity(pick);
        const { marketKey, pickKey, family, period, line, side } = predictionPickDefinition(identity.marketKey, identity.selection);
        return { refreshResultId: refresh.id, fixtureId: state.fixture.id, cycleId: refresh.cycleId, revisionId: refresh.revisionId,
          marketKey, pickKey, family, period, line, side, status: 'estimated', probability, confidence: 88, source: 'local-engine', modelVersion: 'synthetic-engine-v1',
          lossProbability: Number((1 - probability).toFixed(2)), pushProbability: 0, halfWinProbability: 0, halfLossProbability: 0,
          sortOrder, ruleVersion: 'test' };
      }) }));
    }

    const accountId = oddsHash('matches-independent-odds'), policy = oddsPolicy();
    await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const odds = createSyntheticOddsAdapter(clock, { setTime: (value) => p.setTime(value) });
    const importer = createOddsImportService({ adapter: odds.adapter.odds, store: createMysqlOddsStore(p.a),
      authority: oddsAuthority({ publicDisplay: true }, policy), accountId: () => accountId, bounds: () => oddsBounds(p.now()), clock });
    const slot = Math.floor(p.now() / 10_800_000) * 10_800_000;
    const homeTotal = (value, odd) => ({ id: 16, name: 'Total - Home', values: [{ value, odd }] });
    const awayTotal = (value, odd) => ({ id: 17, name: 'Total - Away', values: [{ value, odd }] });
    odds.state.bets = [...launchBetCatalog(), { id: 16, name: 'Total - Home' }, { id: 17, name: 'Total - Away' }];
    assert.equal((await importer.importCatalog(oddsRequest('bets', slot, { policy }))).status, 'complete');
    const doubleChance = (value, odd) => ({ id: 12, name: 'Double Chance', values: [{ value, odd }] });
    const oddsByFixture = [
      [homePrice, [...launchBets().filter(({ id }) => id === 1), homeTotal('Over 1.5', '1.84'), awayTotal('Over 2.5', '1.92'),
        doubleChance('Draw/Away', '1.77')]],
      [awayPrice, [homeTotal('Under 1.5', '1.80'), awayTotal('Over 1.5', '1.67'), doubleChance('Home/Draw', '1.70')]],
      [stale, [homeTotal('Over 1.5', '1.95')]],
    ];
    odds.state.rows = oddsByFixture.map(([id, bets]) => rawOddsRow(id, fixtureKickoff(id), { bets,
      update: offsetTime(p.now() - (id === stale ? 13 * 3_600_000 : 60_000)) }));
    assert.equal((await importer.importDate(oddsRequest('prices', slot, { date, policy }))).status, 'complete');

    const selected = revisions.get(homePrice);
    const decision = await p.a.transaction((tx) => appendOfficialBestPickRevision(tx, {
      fixtureId: fixtures.get(homePrice).id, revisionId: selected.revisionId, cycleId: selected.cycleId,
      kickoffAt: fixtureKickoff(homePrice), decisionAt: p.now(), triggerKey: oddsHash('fixture-official-different-outcome'),
    }, { policy: defaultOfficialBestPickPolicy, oddsPermitted: () => true }));
    assert.equal(decision.marketKey, 'goal:full-time:result');

    const context = { publishedForecasts: true, browseFixtures: true };
    const service = createMatchFeedService({ database: p.a, competitionIds: [39], clock, providerOdds: true, includePerformance: false });
    const query = (params = {}) => service.query({ date, matchWindow: '1', dir: 'asc', ...params }, context);
    async function verifyBaseline(browseDate, expectedIds, pageSize) {
      const actual = [];
      let next = { date: browseDate, matchWindow: '1', sort: 'live-first', pageSize };
      const expected = expectedIds.map(id => fixtures.get(id).id);
      for (let page = 1; page <= Math.ceil(expected.length / Number(pageSize)); page++) {
        assert.ok(next, 'All in-scope fixture IDs are reachable from the default listing');
        const result = await service.query(next, context);
        assert.equal(result.total, expected.length);
        assert.equal(result.coverage.knownFixtures, expected.length);
        assert.equal(result.coverage.matchingWithMarket, expected.length);
        assert.equal(result.state, 'ready');
        assert.equal(result.page, page);
        actual.push(...result.records);
        next = result.links.next ? new URL(result.links.next, 'https://example.test').searchParams : null;
      }
      assert.equal(next, null);
      const actualIds = actual.map(({ fixtureId }) => fixtureId);
      assert.equal(new Set(actualIds).size, actualIds.length);
      assert.deepEqual([...actualIds].sort(), [...expected].sort());
      return actual;
    }
    const todayRows = await verifyBaseline(date, ids, '2');
    const pendingRows = await verifyBaseline(tomorrow, [atBoundary, upcoming], '1');
    const unavailable = todayRows.find(({ fixtureId }) => fixtureId === fixtures.get(noForecast).id);
    assert.equal(unavailable.forecast, null);
    assert.equal(unavailable.baselinePrediction.basis, 'historical-prior');
    assert.ok(unavailable.baselinePrediction.evidenceCutoffAt < unavailable.kickoffAt);
    assert.ok(resolveMatchCardPrediction(unavailable, { publishedMarket: true }).prediction);
    assert.ok(pendingRows.every(row => row.forecast === null && row.baselinePrediction?.pick));
    const search = await query({ q: fixtures.get(noForecast).homeTeam.name });
    assert.ok(search.records.some(({ fixtureId, baselinePrediction }) => fixtureId === fixtures.get(noForecast).id && baselinePrediction?.pick));
    const summary = createMatchFeedSummaryService({ database: p.a, competitionIds: [39], clock, providerOdds: true });
    for (const [pick, id, probability, price] of [
      [home, homePrice, 0.62, '1.84'], [away, awayPrice, 0.53, '1.67'], [drawAway, homePrice, 0.64, '1.77'],
    ]) {
      const filters = { marketPick: pick, prob: '0-100' };
      const full = await query(filters);
      assert.equal(full.total, pick === drawAway ? ids.length : ids.length - 1);
      assert.ok(full.records.filter(({ filteredPrediction }) => filteredPrediction).every(({ filteredPrediction }) => filteredPrediction.probability === probability));
      const pages = await service.queryWindow({ date, matchWindow: '1', dir: 'asc', pageSize: '2', ...filters }, Math.ceil(full.total / 2), context);
      assert.deepEqual(pages.flatMap(({ records }) => records.map(({ fixtureId }) => fixtureId)),
        full.records.map(({ fixtureId }) => fixtureId));
      assert.equal(pages.at(-1).nextPage, null);
      const withQuote = await query({ ...filters, oddsRequired: '1' });
      assert.deepEqual(withQuote.records.map(({ fixtureId, filteredPrediction }) => [fixtureId, filteredPrediction.odds]),
        [[fixtures.get(id).id, price]]);
      assert.ok(full.records.filter(({ fixtureId }) => fixtureId !== fixtures.get(id).id)
        .every(({ filteredPrediction, baselinePrediction }) => (filteredPrediction ?? baselinePrediction.pick).odds === null));
      assert.equal((await summary.query({ date, matchWindow: '1', ...filters, oddsRequired: '1' }, context)).total, withQuote.total);
    }
    const best = await query({ picks: 'best', marketPick: home });
    assert.deepEqual(best.records.map(({ fixtureId, filteredPrediction }) => [fixtureId, filteredPrediction.probability]),
      [[fixtures.get(homePrice).id, 0.62]]);
    assert.equal((await query({ marketPick: home, prob: '62.01-100' })).total, 0);
    const archiveFixture = unavailable.fixtureId;
    const playedAt = new Date(fixtureKickoff(noForecast) + 105 * 60_000);
    p.setTime(playedAt.getTime() + 60_000);
    await p.a.query((tx) => tx.footballFixture.update({ where: { id: archiveFixture }, data: {
      status: 'finished-regulation', providerStatus: 'FT', regulationHome: 6, regulationAway: 0,
      regulationEvidenceRef: 'synthetic-preverified-regulation', regulationVerifiedAt: playedAt,
    } }));
    const historical = await query({ status: 'finished' });
    const archived = historical.records.find(({ fixtureId }) => fixtureId === archiveFixture);
    assert.deepEqual(archived.baselinePrediction, unavailable.baselinePrediction);
    assert.equal(archived.forecast, null);
    assert.equal(archived.baselinePrediction.pick.settlementStatus, undefined);
    assert.deepEqual(archived.score, { home: 6, away: 0 });
    assert.equal(archived.matchesForecastSettlement, 'correct');
    const free = gateFeedResponse(historical, { tier: 'free', signedIn: false });
    assert.equal(free.records.find(({ fixtureId }) => fixtureId === archiveFixture).baselinePrediction.pick.odds, null);
    assert.equal(free.records.find(({ fixtureId }) => fixtureId === archiveFixture).matchesForecastSettlement, 'correct');

    const incomplete = fixtures.get(unpriced).id, cancelled = fixtures.get(stale).id;
    await p.a.query(async (tx) => {
      await tx.footballFixture.update({ where: { id: incomplete }, data: { status: 'finished-regulation', providerStatus: 'FT' } });
      await tx.footballFixture.update({ where: { id: cancelled }, data: { status: 'canceled', providerStatus: 'CANC' } });
    });
    const counts = await summary.query({ date, matchWindow: '1' }, context);
    assert.deepEqual(counts.performance, { total: 5, won: 1, lost: 0, pending: 3, void: 0, cancelled: 1, unavailable: 0 });
    const won = await query({ result: 'won', pageSize: '1' });
    assert.deepEqual(won.records.map(record => [record.fixtureId, record.matchesForecastSettlement]), [[archiveFixture, 'correct']]);
    assert.equal(won.performanceVersion, counts.paginationVersion);
    const pending = await query({ result: 'pending', pageSize: '1' });
    assert.equal(pending.total, counts.performance.pending);
    const pendingNext = await service.query(new URL(pending.links.next, 'https://example.test').searchParams, context);
    assert.notEqual(pendingNext.records[0].fixtureId, pending.records[0].fixtureId);
    assert.deepEqual((await query({ result: 'others' })).records.map(record => record.fixtureId), [cancelled]);

    const exactFilters = { date, matchWindow: '1', status: 'finished', marketPick: drawAway };
    const exact = await summary.query(exactFilters, context);
    const lost = await query({ ...exactFilters, result: 'lost' });
    assert.deepEqual(lost.records.map(record => [record.fixtureId, record.matchesForecastSettlement, record.baselinePrediction?.pick.odds]),
      [[archiveFixture, 'incorrect', null]]);
    assert.equal(exact.performance.lost, lost.total);
    assert.equal(exact.paginationVersion, lost.performanceVersion);
    assert.equal((await summary.query({ ...exactFilters, oddsRequired: '1' }, context)).performance.lost, 0);
    for (const alias of [{ picks: 'forecast' }, { includeScheduled: '1' }]) {
      const aliased = await summary.query({ date, matchWindow: '1', ...alias }, context);
      assert.equal(aliased.performance.won, counts.performance.won);
      assert.equal(aliased.paginationVersion, counts.paginationVersion);
      assert.deepEqual((await query({ ...alias, result: 'won' })).records.map(record => record.fixtureId), [archiveFixture]);
    }
    assert.equal((await summary.query({ date, matchWindow: '1', picks: 'best' }, context)).performance.won, 0);
  }, { migrationTimeoutMs: 360_000 });
});

test('the Kampala Matches window shares kickoff boundaries, coverage and continuation with its summary', { timeout: 240_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const date = '2026-10-09', nextDate = '2026-10-10';
    const start = Date.parse(`${date}T00:00:00Z`), end = Date.parse(`${nextDate}T00:00:00Z`);
    const kickoffTimes = [start - 1, start, end - 1, end];
    const fixtures = kickoffTimes.map((kickoff, index) => {
      const id = 3950 + index;
      const row = catalogFixture(id, { kickoff: new Date(kickoff).toISOString(), homeId: id * 2, awayId: id * 2 + 1 });
      row.fixture.timestamp = Math.floor(kickoff / 1000);
      return row;
    });
    const provider = createSyntheticCatalogAdapter({ respond: (url) => catalogResponse(url,
      url.searchParams.get('date') === date ? fixtures.slice(0, 2) : fixtures.slice(2)) });
    const importer = createFootballCatalogImporter({ adapter: provider.adapter, store: p.catalog,
      authority: catalogSelectionAuthority, clock: provider.clock });
    for (const eatDate of [date, nextDate]) {
      const receipt = await importer.import(catalogRequest({ kind: 'fixtures', query: { date: eatDate } }));
      assert.equal(receipt.status, 'complete');
    }

    const options = { database: p.a, competitionIds: [39], clock: { now: () => PUBLICATION_NOW }, providerOdds: false };
    const feed = createMatchFeedService(options), summary = createMatchFeedSummaryService(options);
    const criteria = { when: 'today', matchWindow: '1', dir: 'asc', pageSize: '1' };
    const first = await feed.query(criteria);
    assert.deepEqual(first.range, { from: date, to: date, startInclusive: start, endExclusive: end });
    assert.equal(first.total, 2);
    assert.equal(first.coverage.knownFixtures, 2);
    assert.equal(first.coverage.partial, false);
    assert.deepEqual(first.coverage.dates.map(({ date, authoritative }) => [date, authoritative]), [[date, true], [nextDate, true]]);
    assert.deepEqual(first.records.map(({ kickoffAt }) => kickoffAt), [start]);

    const next = new URL(first.links.next, 'http://localhost').searchParams;
    assert.equal(next.get('date'), date);
    assert.equal(next.get('matchWindow'), '1');
    assert.equal(next.get('when'), null);
    const hash = await hashFeedContinuation(1, first.records.map(({ fixtureId }) => fixtureId));
    const second = await feed.query(next, { continuation: { firstPage: 1, hash } });
    assert.deepEqual(second.records.map(({ kickoffAt }) => kickoffAt), [end - 1]);
    assert.equal(second.nextPage, null);
    assert.deepEqual(second.range, first.range);
    assert.equal(second.paginationVersion, first.paginationVersion);

    const audit = await summary.query(next);
    assert.equal(audit.total, 2);
    assert.equal(audit.performance.total, first.total);
    assert.equal(audit.performance.unavailable, 2);
    assert.equal(audit.performanceScope, first.performanceScope);
    assert.equal(audit.paginationVersion, first.performanceVersion);

    const civil = await feed.query({ date, dir: 'asc' });
    assert.deepEqual(civil.records.map(({ kickoffAt }) => kickoffAt), [start - 1, start]);
    assert.deepEqual(civil.coverage.dates.map(({ date }) => date), [date]);
    assert.notEqual(civil.performanceScope, first.performanceScope);
  });
});

test('stored public match feed on genuine isolated MySQL', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const rows = Array.from({ length: 75 }, (_, index) => catalogFixture(3000 + index, {
      homeId: 6000 + index * 2, awayId: 6001 + index * 2,
      kickoff: index < 70 ? new Date(Date.parse('2026-10-09T10:00:00Z') + index * 60_000).toISOString()
        : ['2026-10-08T21:00:00Z', '2026-10-09T20:59:59Z', '2026-10-09T21:00:00Z', '2026-10-14T21:00:00Z', '2026-10-15T21:00:00Z'][index - 70],
    }));
    rows[65].teams.home.name = 'Beyond Page Alias';
    rows[60].teams.home.name = 'Manchester United';
    rows[10].teams.away.name = 'Manchester United U21';
    rows[11].teams.home.name = 'Newcastle United';
    rows[61].teams.home.name = 'Manchester City';
    const cohort = await p.cohort('2026-10-09', p.first, { rows });
    let readAt = PUBLICATION_NOW, importAt = CATALOG_NOW + 1000;
    const service = createMatchFeedService({ database: p.a, competitionIds: [39], clock: { now: () => readAt } });
    const query = (parameters = {}) => service.query({ date: '2026-10-09', ...parameters });
    const fixture = (id) => p.catalog.fixtureByProviderId(id);
    const providerStates = [cohort.provider], published = new Map();
    async function importRows(values, selection, responseOptions = {}) {
      const provider = createSyntheticCatalogAdapter({ respond: (url) => catalogResponse(url, values, responseOptions) });
      provider.clock.value = importAt++;
      const importer = createFootballCatalogImporter({ adapter: provider.adapter, store: p.catalog,
        authority: catalogSelectionAuthority, clock: provider.clock });
      providerStates.push(provider);
      return importer.import(catalogRequest(selection, provider.clock.value));
    }
    async function card(id, reader = service) {
      const data = await reader.query({ date: '2026-10-09', pageSize: '100' });
      const fixtureId = published.get(id)?.fixture.id ?? (await fixture(id)).id;
      return data.records.find((item) => item.fixtureId === fixtureId);
    }
    async function publish(id, home, over, partial = false, source = 'ai') {
      const state = await p.setup(id);
      state.input.candidate = historyCandidate({ snapshot: state.snapshot, model: modelVersion(), jobId: state.lease.jobId,
        partial, source, probabilities: groups(home, over) });
      const receipt = await p.publisher.publish(state.input, state.lease);
      assert.equal(receipt.refresh.outcome, 'published'); await p.queue.acknowledge(state.lease);
      published.set(id, state); return state;
    }

    await t.test('fresh migration, bounded query indexes and minimal limiter grants', async () => {
      await execute(process.execPath, ['--conditions=react-server', 'scripts/database.py', 'verify'], { env: p.env, windowsHide: true, timeout: 60_000 });
      const [table] = await p.a.query((tx) => tx.$queryRaw`SELECT ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='PublicSearchLimit'`);
      assert.equal(table.ENGINE, 'InnoDB'); assert.equal(table.TABLE_COLLATION, 'utf8mb4_bin');
      await assert.rejects(p.a.query((tx) => tx.publicSearchLimit.deleteMany()));
      await assert.rejects(p.a.query((tx) => tx.publicSearchLimit.create({ data: { scope: 'visitor-identifier', windowStartedAt: new Date(), requests: 1 } })));
      const indexes = await p.a.query((tx) => tx.$queryRaw`SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('FootballFixture','FootballTeam','FootballCompetition','FootballTeamAlias','FootballCompetitionAlias')`);
      for (const [table, column] of [['FootballFixture','kickoff'], ['FootballTeam','nameSearch'], ['FootballCompetition','countrySearch'],
        ['FootballTeamAlias','normalizedSearch'], ['FootballCompetitionAlias','normalizedSearch']]) {
        assert.ok(indexes.some((item) => item.TABLE_NAME.toLowerCase() === table.toLowerCase() && item.COLUMN_NAME === column), `${table}.${column} index`);
      }
    });
    await t.test('default pagination uses exact EAT boundaries, stable ties and ordinary links', async () => {
      const first = await query(), repeat = await query();
      assert.equal(first.total, 72); assert.equal(first.records.length, 50); assert.equal(first.pageSize, 50);
      assert.deepEqual(first.performance, { total: 72, won: 0, lost: 0, pending: 0, void: 0, unavailable: 72 });
      assert.deepEqual(first.records.map((item) => item.fixtureId), repeat.records.map((item) => item.fixtureId));
      assert.equal(first.range.startInclusive, Date.parse('2026-10-08T21:00:00Z'));
      assert.equal(first.range.endExclusive, Date.parse('2026-10-09T21:00:00Z'));
      assert.equal(first.records[0].fixtureId, (await fixture(3071)).id);
      assert.equal(first.state, 'insufficient-data'); assert.equal(first.coverage.partial, false);
      assert.equal(first.nextPage, 2); assert.equal(first.previousPage, null);
      assert.match(first.links.next, /date=2026-10-09&page=2$/u);
      const second = await service.query(new URL(first.links.next, 'http://localhost').searchParams);
      assert.deepEqual(second.performance, first.performance, 'performance covers the full cohort on every page');
      assert.equal(second.records.length, 22); assert.equal(second.nextPage, null);
      assert.equal(new Set([...first.records, ...second.records].map((item) => item.fixtureId)).size, 72);
      assert.equal(second.records.at(-1).fixtureId, (await fixture(3070)).id);
      assert.equal((await query({ date: '2026-10-10' })).records[0].fixtureId, (await fixture(3072)).id);
      const range = await service.query({ from: '2026-10-09', to: '2026-10-10', pageSize: '100' });
      assert.equal(range.total, 73); assert.equal(range.coverage.dates.length, 2);
      const beyond = await query({ page: '10000' });
      assert.equal(beyond.state, 'page-out-of-range'); assert.equal(beyond.previousPage, 2);
      assert.ok(Object.isFrozen(first.records));
    });
    await t.test('an atomic page window retains one snapshot while a date write advances the live generation', async () => {
      const input = { date: '2026-10-09' }, original = await service.query(input);
      const id = original.records[0].fixtureId;
      const { retrievedAt } = await p.a.query((tx) => tx.footballFixture.findUniqueOrThrow({ where: { id }, select: { retrievedAt: true } }));
      const update = (when) => p.b.query((tx) => tx.footballFixture.update({ where: { id }, data: { retrievedAt: when } }));
      let transactions = 0, writes = 0;
      const database = { transaction: (read, options) => {
        transactions++;
        return p.a.transaction((tx) => read(new Proxy(tx, {
          get(target, key) {
            if (key === 'publicCacheTag') return { findMany: async (arguments_) => {
              const tags = await tx.publicCacheTag.findMany(arguments_);
              writes++;
              await update(new Date(retrievedAt.getTime() + 1));
              return tags;
            } };
            const value = Reflect.get(target, key);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        })), options);
      } };
      try {
        const bounded = createMatchFeedService({ database, competitionIds: [39], clock: { now: () => readAt } });
        const pages = await bounded.queryWindow(input, 3);
        assert.equal(transactions, 1);
        assert.equal(writes, 1);
        assert.deepEqual(pages.map(({ page, nextPage, total, records }) => [page, nextPage, total, records.length]), [[1, 2, 72, 50], [2, null, 72, 22]]);
        assert.ok(pages.every((page) => page.paginationVersion === original.paginationVersion && page.asOf === original.asOf));
        assert.deepEqual(pages[0], original);
        assert.equal(new Set(pages.flatMap(({ records }) => records.map(({ fixtureId }) => fixtureId))).size, 72);
        const refreshed = await service.query(input);
        assert.notEqual(refreshed.paginationVersion, original.paginationVersion);
        const originalIds = original.records.map(({ fixtureId }) => fixtureId);
        const hash = await hashFeedContinuation(1, originalIds);
        const next = await service.query({ ...input, page: '2' }, { continuation: { firstPage: 1, hash } });
        assert.deepEqual(next.records, pages[1].records);
        assert.equal(next.paginationVersion, refreshed.paginationVersion);
        const incorrectHash = await hashFeedContinuation(1, originalIds.toReversed());
        await assert.rejects(service.query({ ...input, page: '2' }, { continuation: { firstPage: 1, hash: incorrectHash } }),
          error => error.code === 'changed');
        const rebased = await service.queryContinuation({ ...input, page: '2' }, { firstPage: 1, hash: incorrectHash });
        assert.deepEqual(rebased.pages.map(({ page, records }) => [page, records.map(({ fixtureId }) => fixtureId)]),
          [[1, originalIds], [2, next.records.map(({ fixtureId }) => fixtureId)]]);
        assert.ok(rebased.pages.every(page => page.paginationVersion === next.paginationVersion && page.asOf === next.asOf));
      } finally { await update(retrievedAt); }
    });
    await t.test('case-insensitive team and league aliases and country search precede pagination', async () => {
      const renamed = structuredClone(rows[65]); renamed.teams.home.name = 'Canonical Renamed Club';
      renamed.teams.home.country = 'Faraway Land'; renamed.league.name = 'Canonical League';
      await importRows([renamed], { kind: 'fixtures', query: { fixtureId: 3065 } });
      const result = await query({ q: 'bEyOnD pAgE aLiAs' });
      assert.equal(result.total, 1); assert.equal(result.records[0].fixtureId, (await fixture(3065)).id);
      assert.equal(result.records[0].homeTeam.name, 'Canonical Renamed Club');
      assert.equal((await query({ q: 'FARAWAY LAND' })).total, 1);
      assert.equal((await query({ q: 'SYNTHETIC COMPETITION 39' })).total, 72);
      assert.equal((await query({ q: 'CANONICAL LEAGUE' })).total, 72);
      assert.equal((await query({ q: 'sYnThEtIc CoUnTrY', page: '2' })).records.length, 22);
      assert.equal((await query({ q: '%_!' })).total, 0);
      assert.equal((await query({ q: "' OR 1=1 --" })).state, 'no-filter-matches');
      assert.equal((await query({ league: 'unknown-league' })).state, 'no-filter-matches');
      const competitionId = result.records[0].competition.id;
      assert.equal((await query({ league: competitionId, status: 'scheduled' })).total, 72);
      // Multi-value lists (050): countries come from stored competitions and options count the whole date cohort;
      // an unknown list member never widens or narrows the matched cohort.
      assert.deepEqual((await query()).leagues.map((item) => [item.id, item.country, item.fixtures]), [[competitionId, 'Synthetic country', 72]]);
      assert.equal((await query({ country: 'Synthetic country' })).total, 72);
      assert.equal((await query({ country: 'Elsewhere,Synthetic country', league: `unknown-league,${competitionId}` })).total, 72);
      assert.equal((await query({ country: 'Elsewhere' })).state, 'no-filter-matches');
      assert.equal((await query({ status: 'finished' })).total, 0);
    });
    await t.test('fuzzy names rank the closest identity before earlier fixtures and paginate the complete cohort', async () => {
      const exact = (await fixture(3060)).id, related = (await fixture(3010)).id;
      const unrelated = [(await fixture(3011)).id, (await fixture(3061)).id];
      for (const q of ['Manchester United', 'Machester United', 'Man United', 'United Manchester', 'Mankheste Unitited', 'Mchster Untd']) {
        const response = await query({ q, pageSize: '100' });
        assert.equal(response.records[0]?.fixtureId, exact, q);
        // Aliases and reordered words are exact; corrected spellings and abbreviations are similar results.
        assert.deepEqual(response.search, ['Machester United', 'Mankheste Unitited', 'Mchster Untd'].includes(q)
          ? { exact: 0, similar: 2 } : { exact: 2, similar: 0 }, q);
        assert.ok(response.records.some((item) => item.fixtureId === related), `${q}: near matches follow`);
        assert.ok(!response.records.some((item) => unrelated.includes(item.fixtureId)), `${q}: both words must match`);
        const first = await query({ q, pageSize: '1' });
        assert.equal(first.total, response.total); assert.equal(first.records[0]?.fixtureId, exact);
        assert.ok(first.links.next, `${q}: near matches remain on later pages`);
        const next = await service.query(new URL(first.links.next, 'http://localhost').searchParams);
        assert.equal(next.records[0]?.fixtureId, related); assert.equal(next.total, response.total);
      }
      assert.equal((await query({ q: 'United Manchester', sort: 'kickoff', dir: 'desc' })).records[0]?.fixtureId, exact);
      assert.equal((await query({ q: 'United Manchester', sort: 'probability', dir: 'asc' })).records[0]?.fixtureId, exact);
      assert.equal((await query({ q: 'Mankheste Unitited', country: 'Elsewhere' })).total, 0);
      assert.equal((await query({ q: 'Mankheste Unitited', date: '2026-10-10' })).total, 0);
      // Two named teams: each one's fixtures are similar results; City is never a mention of United.
      const pair = await query({ q: 'Manchester United vs Newcastle United', pageSize: '100' });
      assert.deepEqual(pair.search, { exact: 0, similar: 3 });
      assert.deepEqual(new Set(pair.records.map((item) => item.fixtureId)), new Set([exact, related, unrelated[0]]));
      // Home and away cover every word; the related club remains a similar result.
      for (const sort of ['kickoff', 'live-first']) {
        const both = await query({ q: 'Manchester United vs Synthetic club 6121', pageSize: '100', sort });
        assert.deepEqual(both.search, { exact: 1, similar: 1 });
        assert.deepEqual(both.records.map((item) => item.fixtureId), [exact, related]);
      }
      assert.deepEqual((await query({ q: 'Manchester United', status: 'finished' })).search, { exact: 0, similar: 0 });
      assert.equal((await query()).search, null);
    });
    await t.test('selected-family unrounded probability ordering, missing values and stable ties', async () => {
      await publish(3000, 0.600041, 0.55); await publish(3001, 0.600049, 0.51);
      await publish(3002, 0.7, 0.5001); await publish(3003, 0.4, 0.9);
      await publish(3004, 0.5, 0.8, true); await publish(3005, 0.600049, 0.6);
      const sorted = await query({ sort: 'probability', market: 'match-result', pageSize: '100' });
      const expected = [3002, 3001, 3005, 3000, 3004, 3003].map((id) => published.get(id).fixture.id);
      assert.deepEqual(sorted.records.slice(0, 6).map((item) => item.fixtureId), expected);
      assert.ok(sorted.records.slice(6).every((item) => item.forecast === null));
      const two = await query({ sort: 'probability', market: 'match-result', pageSize: '2', page: '2' });
      assert.deepEqual(two.records.map((item) => item.fixtureId), expected.slice(2, 4));
      const goals = await query({ sort: 'probability', market: 'total-goals', pageSize: '100' });
      assert.equal(goals.records[0].fixtureId, published.get(3003).fixture.id);
      assert.equal(goals.coverage.matchingWithMarket, 5);
      assert.ok(goals.records.slice(5).every((item) => !item.forecast?.markets.some((market) => market.market.family === 'total-goals')));
      // Several markets: each fixture is ranked by its best available pick; ties keep kickoff/ID order.
      const ids = (page) => page.records.slice(0, 6).map((item) => item.fixtureId);
      const pick = (...numbers) => numbers.map((id) => published.get(id).fixture.id);
      const best = await query({ sort: 'probability', market: 'match-result,total-goals', pageSize: '100' });
      assert.deepEqual(ids(best), pick(3003, 3002, 3001, 3005, 3000, 3004));
      const ascending = await query({ sort: 'probability', dir: 'asc', market: 'match-result,total-goals', pageSize: '100' });
      assert.deepEqual(ids(ascending), pick(3004, 3000, 3001, 3005, 3002, 3003));
      const confident = await query({ market: 'match-result,total-goals', prob: '60-100', pageSize: '100' });
      assert.equal(confident.total, 5);
      assert.deepEqual(new Set(confident.records.map((item) => item.fixtureId)), new Set(pick(3003, 3002, 3001, 3005, 3000)));
      const exact = await query({ market: 'match-result', prob: '60.0049-60.0049', pageSize: '100' });
      assert.deepEqual(new Set(exact.records.map((item) => item.fixtureId)), new Set(pick(3001, 3005)), 'equal decimal bounds include exactly the unrounded percentage');
      const inclusive = await query({ market: 'match-result', prob: '60.0041-60.0049', pageSize: '100' });
      assert.deepEqual(new Set(inclusive.records.map((item) => item.fixtureId)), new Set(pick(3000, 3001, 3005)), 'both decimal endpoints are inclusive');
      assert.equal((await query({ market: 'match-result', prob: '60-60' })).total, 0, 'a pick displaying rounded 60% does not fabricate an exact 60% forecast');
      assert.equal((await query({ market: 'match-result', prob: '0-0' })).total, 0);
      assert.equal((await query({ market: 'match-result', prob: '100-100' })).total, 0);
      const partial = await card(3004);
      assert.equal(partial.unavailableMarkets.length, 2); assert.ok(partial.unavailableMarkets.every((item) => item.reason === 'unsupported'));
      await publish(3006, 0.45, 0.65);
      await publish(3007, 0.43, 0.65); await publish(3008, 0.5, 0.6, false, 'api-football');
    });
    await t.test('published engine outcomes filter before pagination and exclude provider fallback picks', async () => {
      const marketPick = 'match-result:home-win';
      const matching = await query({ marketPick, pageSize: '100' });
      assert.ok(matching.total > 1);
      assert.equal(matching.total, matching.records.length);
      assert.ok(matching.records.every(record => record.fixtureId !== published.get(3008).fixture.id &&
        record.forecast.markets.some(({ market }) => market.family === 'match-result' && market.selection === 'home-win')));
      const first = await query({ marketPick, pageSize: '1' });
      assert.equal(first.total, matching.total);
      const next = new URL(first.links.next, 'http://localhost');
      assert.equal(next.searchParams.get('marketPick'), marketPick);
      assert.equal((await service.query(next.searchParams)).records[0].fixtureId, matching.records[1].fixtureId);
      const empty = await query({ marketPick: 'match-result:draw' });
      assert.equal(empty.state, 'no-filter-matches'); assert.equal(empty.total, 0);
      assert.equal(empty.coverage.knownFixtures, matching.coverage.knownFixtures);
    });
    await t.test('Automatic and manual Markets form one eligible cohort for list, summary, limits and continuation', async () => {
      const marketAuto = 'total-goals', marketPick = 'match-result:home-win';
      const pickIds = (page) => page.records.map(({ fixtureId }) => fixtureId);
      const automatic = await query({ marketAuto, pageSize: '100' });
      const manual = await query({ marketAuto: '', marketPick, pageSize: '100' });
      const matching = await query({ marketAuto, marketPick, pageSize: '100' });
      const expected = new Set([...pickIds(automatic), ...pickIds(manual)]);
      assert.ok(pickIds(manual).some((id) => !pickIds(automatic).includes(id)));
      assert.equal(matching.total, expected.size);
      assert.deepEqual(new Set(pickIds(matching)), expected);
      assert.deepEqual(pickIds(await query({ marketAuto, marketPick: 'match-result:draw', pageSize: '100' })), pickIds(automatic),
        'an eligible automatic result does not require the selected manual outcome');
      assert.equal(expected.has(published.get(3008).fixture.id), false, 'unqualified provider data cannot match either mode');
      assert.ok(matching.records.every(({ filteredPrediction: pick }) => pick.key === 'total-goals'
        || pick.key === 'match-result' && pick.selection === 'home-win'));

      const limits = { marketAuto, marketPick, prob: '70-100', result: 'pending', sort: 'probability' };
      const limited = await query({ ...limits, pageSize: '100' });
      assert.deepEqual(new Set(pickIds(limited)), new Set(matching.records.filter(({ filteredPrediction }) => filteredPrediction.probability >= .7)
        .map(({ fixtureId }) => fixtureId)));
      assert.ok(limited.total > 1);
      const summary = createMatchFeedSummaryService({ database: p.a, competitionIds: [39], clock: { now: () => readAt } });
      const audited = await summary.query({ date: '2026-10-09', ...limits });
      assert.equal(audited.total, limited.total);

      const first = await query({ ...limits, pageSize: '1' });
      const next = new URL(first.links.next, 'http://localhost');
      assert.equal(next.searchParams.get('marketAuto'), marketAuto);
      assert.equal(next.searchParams.get('marketPick'), marketPick);
      assert.equal(first.total, limited.total);
      const continuation = { firstPage: 1, hash: await hashFeedContinuation(1, pickIds(first)) };
      const second = await service.query(next.searchParams, { continuation });
      assert.deepEqual(pickIds(second), pickIds(limited).slice(1, 2));
      assert.equal(second.total, limited.total);
    });
    await t.test('published-only pages count and rank stored forecasts without a minimum probability', async () => {
      const context = { publishedOnly: true };
      const result = await service.query({ date: '2026-10-09', picks: 'all', sort: 'live-first', pageSize: '2' }, context);
      assert.equal(result.total, 9);
      assert.equal(result.coverage.knownFixtures, 72);
      assert.equal(result.coverage.matchingWithMarket, result.total);
      assert.equal(result.performance.pending, result.total);
      assert.equal(result.performance.unavailable, 0);
      assert.ok(result.records.every(item => item.forecast?.markets.length > 0));
      assert.ok(result.links.next);
      const next = await service.query(new URL(result.links.next, 'http://localhost').searchParams, context);
      assert.equal(next.total, result.total);
      assert.equal(next.paginationVersion, (await service.query({ date: '2026-10-09', sort: 'live-first', pageSize: '2', page: '2' }, context)).paginationVersion);
      assert.notEqual(result.performanceVersion, (await query()).performanceVersion);
      assert.equal(new Set([...result.records, ...next.records].map(item => item.fixtureId)).size, 4);
      const low = await service.query({ date: '2026-10-09', market: 'match-result', prob: '40-50' }, context);
      assert.ok(low.records.some(item => item.fixtureId === published.get(3007).fixture.id
        && item.forecast.markets.some(market => market.market.selectedProbability === 0.43)));
      assert.equal((await service.query({ date: '2026-10-10' }, context)).total, 0);
    });
    await t.test('public fixture visibility and summary reconcile without predictions while explicit pick filters still apply', async () => {
      const context = { publishedForecasts: true }, date = '2026-10-09';
      const result = await service.query({ date, pageSize: '100' }, context);
      assert.equal(result.total, 72);
      assert.equal(result.coverage.knownFixtures, 72);
      assert.equal(result.coverage.matchingWithMarket, 9);
      assert.equal(result.records.filter(({ forecast }) => forecast === null).length, 63);
      const predictedContext = { ...context, predictedMatchesOnly: true };
      const predicted = await service.query({ date, pageSize: '2' }, predictedContext);
      const nextPredicted = await service.query(new URL(predicted.links.next, 'http://localhost').searchParams, predictedContext);
      assert.equal(predicted.total, 9);
      assert.equal(predicted.totalPages, 5);
      assert.equal(predicted.performanceVersion, result.performanceVersion, 'the separate period summary resolves against the same source generation');
      assert.notEqual(predicted.paginationVersion, result.paginationVersion);
      assert.ok([...predicted.records, ...nextPredicted.records].every(({ forecast }) => forecast?.markets.length));
      assert.equal(gateFeedResponse(predicted, { tier: 'free', signedIn: false }).total, 9);
      assert.equal((await service.query({ date: '2026-10-10' }, predictedContext)).total, 0);
      const tomorrow = await service.query({ date: '2026-10-10' }, context);
      assert.equal(tomorrow.total, 1);
      assert.equal(tomorrow.records[0].forecast, null);
      assert.equal(tomorrow.records[0].unavailableMarkets.length, 4);
      assert.equal(tomorrow.records[0].update.statusFreshness.state, 'current');
      const priorRead = readAt;
      try {
        readAt = tomorrow.records[0].kickoffAt + 5 * 60_000;
        const overdue = (await service.query({ date: '2026-10-10' }, context)).records[0];
        assert.equal(overdue.status, 'scheduled');
        assert.equal(overdue.update.statusFreshness.state, 'awaiting-update');
        assert.equal(overdue.update.statusFreshness.providerStatus, 'NS');
        assert.equal(overdue.score, null);
        assert.equal(overdue.forecast, null);
      } finally { readAt = priorRead; }
      const picks = await service.query({ date, picks: 'only' }, context);
      assert.equal(picks.total, 9);
      assert.ok(picks.records.every(({ forecast }) => forecast?.markets.length > 0));
      const summary = createMatchFeedSummaryService({ database: p.a, competitionIds: [39], clock: { now: () => readAt } });
      const { total, performance, paginationVersion } = await summary.query({ date }, context);
      assert.equal(total, 72);
      assert.equal(paginationVersion, result.performanceVersion);
      assert.equal(performance.unavailable, 63);
      assert.equal(performance.pending, 9);
      const free = gateFeedResponse(result, { tier: 'free', signedIn: false });
      assert.equal(free.records.length, result.records.length);
      assert.ok(free.records.every(({ forecast }) => forecast === null || 'gated' in forecast));
    });
    await t.test('anonymous HTTP shares the card snapshot, references and real sync timestamps', async () => {
      // Inspect the earliest published fixture without assuming it belongs to the default Latest first page.
      const response = await createMatchFeedHandler((parameters) => service.query(parameters), undefined, fullAccess)(new Request('http://localhost/api/matches?date=2026-10-09&dir=asc'));
      assert.equal(response.status, 200); assert.equal(response.headers.get('set-cookie'), null);
      assert.match(response.headers.get('link'), /rel="next"/u);
      const body = matchFeedResponseSchema.parse(await response.json()), record = body.records.find((item) => item.fixtureId === published.get(3000).fixture.id);
      assert.ok(record, 'the explicitly ascending HTTP page contains its earliest published fixture');
      parseFixtureSnapshot(record); assert.equal(record.cycle.mode, 'current');
      assert.equal(record.forecast.runId, cohort.selected.runId); assert.equal(record.cycleId, published.get(3000).cycle.id);
      assert.equal(record.forecast.publishedAt, PUBLICATION_NOW);
      assert.ok(record.forecast.markets.every((item) => item.market.source === 'ai' && item.outcome.status === 'pending'));
      assert.equal(body.performance.pending, body.coverage.matchingWithMarket);
      assert.equal(body.performance.unavailable, body.total - body.coverage.matchingWithMarket);
      assert.equal(record.syncedAt, (await fixture(3000)).retrievedAt);
      assert.notEqual(record.syncedAt, body.asOf);
      assert.ok(Buffer.byteLength(JSON.stringify(body)) < matchFeedRules.maximumResponseBytes);
      assert.doesNotMatch(JSON.stringify(body), /candidateJson|evidenceHash|evidenceSnapshot|provenance|prompt|workerLogs|private-key/u);
      const fallback = await card(3008);
      assert.equal(fallback.forecast.provisional, true);
      assert.ok(fallback.forecast.markets.every((item) => item.market.source === 'api-football'));
    });
    await t.test('odds (052): inclusive bounds on the shown pick\'s own fresh price; record prices follow the SQL rule', async () => {
      // Synthetic bookmaker prices through the real odds adapter, service and store; display rights are a test override.
      const accountId = oddsHash('match-feed-odds-account'), policy = oddsPolicy(), clock = { now: () => p.now() }, HOUR = 3_600_000;
      await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
      const odds = createSyntheticOddsAdapter(clock, { setTime: (value) => p.setTime(value) });
      const importer = createOddsImportService({ adapter: odds.adapter.odds, store: createMysqlOddsStore(p.a),
        authority: oddsAuthority({ publicDisplay: true }, policy), accountId: () => accountId, bounds: () => oddsBounds(p.now()), clock });
      const slot = () => Math.floor(p.now() / (3 * HOUR)) * 3 * HOUR;
      let sequence = 0;
      odds.state.bets = launchBetCatalog();
      assert.equal((await importer.importCatalog(oddsRequest('bets', slot(), { policy, id: oddsHash('match-feed-odds:bets') }))).status, 'complete');
      const kickoff = (id) => Date.parse('2026-10-09T10:00:00Z') + (id - 3000) * 60_000;
      const book = { 3000: { home: '1.50' }, 3001: { home: '1.85' }, 3002: { home: '3.00' }, 3004: { home: '5.00' },
        // A renamed match-result bet withholds that family's price; the total-goals price stays.
        // Its goals and BTTS forecasts both have unrounded 0.6 probability; BTTS has the higher exact pick price.
        3005: { matchWinnerName: 'Match Winner (synthetic rename)', over: '2.00', yes: '2.20' }, 3010: { home: '2.00' } };
      async function sweep(ids = Object.keys(book).map(Number)) {
        p.setTime(p.now() + 1000);
        odds.state.rows = ids.map((id) => rawOddsRow(id, kickoff(id), { update: offsetTime(p.now() - 60_000), bets: launchBets(book[id]) }));
        const summary = await importer.importDate(oddsRequest('prices', slot(), { date: '2026-10-09', policy, id: oddsHash(`match-feed-odds:${++sequence}`) }));
        assert.equal(summary.status, 'complete'); assert.equal(summary.outcomes.apply, ids.length); return summary;
      }
      await sweep();
      const oddsFeed = createMatchFeedService({ database: p.a, competitionIds: [39], clock: { now: () => readAt }, providerOdds: true });
      const read = (parameters) => oddsFeed.query({ date: '2026-10-09', pageSize: '100', ...parameters });
      const providerId = (record) => [...published.entries()].find(([, state]) => state.fixture.id === record.fixtureId)?.[0] ?? record.fixtureId;
      const ids = (page) => new Set(page.records.map(providerId));
      const assertPrices = (page, family, min, max) => {
        for (const record of page.records) {
          const shown = selectedCardPrice(record, family);
          assert.ok(shown, `${record.fixtureId} must have its shown pick's price`);
          const hundredths = Math.round(Number(shown.price) * 100);
          assert.ok(hundredths >= min && hundredths <= max, `${shown.price} within ${min}-${max}`);
        }
      };
      const mr = await read({ market: 'match-result', odds: '1.50-3.00' });
      assert.deepEqual(ids(mr), new Set([3000, 3001, 3002]), 'inclusive at 1.50 and 3.00; no price, no pick or another family excluded');
      assert.equal(mr.total, 3); assert.equal(mr.coverage.knownFixtures, 72, 'the 1:1 price join never fans out counts');
      assert.equal(mr.leagues[0].fixtures, 72); assertPrices(mr, 'match-result', 150, 300);
      assert.deepEqual(ids(await read({ market: 'match-result', odds: '1.51-2.99' })), new Set([3001]));
      assert.deepEqual(ids(await read({ market: 'match-result', odds: '4.00-6.00' })), new Set([3004]));
      assert.deepEqual(ids(await read({ market: 'match-result', prob: '65-100', odds: '1.50-3.00' })), new Set([3002]));
      const goals = await read({ market: 'total-goals', odds: '1.95-2.05' });
      assert.deepEqual(ids(goals), new Set([3005])); assertPrices(goals, 'total-goals', 195, 205);
      // 3005 shows its match-result pick (0.600049 > 0.6), which has no price; its in-range goals price never qualifies it.
      const mixed = await read({ market: 'match-result,total-goals', odds: '1.95-2.05' });
      assert.equal(mixed.total, 0); assert.equal(mixed.state, 'no-filter-matches');
      const tie = await read({ market: 'total-goals,both-teams-to-score', odds: '2.20-2.20', sort: 'probability' });
      assert.deepEqual(ids(tie), new Set([3005]), 'the SQL odds filter uses the highest-price pick only on an exact probability tie');
      assert.equal(bestCardFamily(tie.records[0], ['total-goals', 'both-teams-to-score']), 'both-teams-to-score', 'browser pick matches SQL filter selection');
      assert.equal(selectedCardPrice(tie.records[0], 'both-teams-to-score').price, '2.20');
      // Record prices: one per published family's pick, by the same rule as the SQL; nothing borrowed across families.
      const all = await read({ market: 'match-result' });
      const record = (id, page = all) => page.records.find((item) => item.fixtureId === published.get(id).fixture.id);
      assert.equal(all.total, 72);
      const launch = { 'home-win': '1.50', draw: '3.40', 'away-win': '4.20', 'home-or-draw': '1.25', 'home-or-away': '1.30', 'away-or-draw': '1.80',
        'over-2.5': '1.90', 'under-2.5': '1.95', yes: '1.80', no: '2.00' };
      assert.equal(record(3000).prices.length, record(3000).forecast.markets.length);
      assert.deepEqual(record(3000).prices.map((item) => [item.family, item.selection, item.price, item.basis]),
        record(3000).forecast.markets.map(({ market }) => [market.family, market.selection, launch[market.selection], 'bookmaker']));
      assert.deepEqual(record(3005).prices.map((item) => item.family), record(3005).forecast.markets.map(({ market }) => market.family)
        .filter((family) => family !== 'match-result'), 'only the renamed match-result bet is withheld');
      assert.equal(record(3005).prices.find((item) => item.family === 'total-goals').price, '2.00');
      assert.equal(selectedCardPrice(record(3005), 'match-result'), null);
      assert.deepEqual(record(3003).prices, []);
      assert.ok(all.records.filter((item) => item.forecast === null).every((item) => item.prices.length === 0), 'a price never appears without a pick');
      assert.doesNotMatch(JSON.stringify(all), /Synthetic bookmaker|bookmakerExternalId|snapshotId|impliedProbability/u);
      // Rights off (the public default): no prices and odds= rejected, even though private prices exist.
      assert.ok((await query({ pageSize: '100' })).records.every((item) => item.prices.length === 0));
      await assert.rejects(query({ odds: '1.50-3.00' }), (error) => error.code === 'invalid-query');
      const http = await createMatchFeedHandler((parameters) => oddsFeed.query(parameters), undefined, fullAccess)(
        new Request('http://localhost/api/matches?date=2026-10-09&odds=1.50-3.00'));
      assert.equal(http.status, 400, 'the public route parses with the global flag');
      // Pagination identity: a reconfirmation keeps it; a public price change or a withdrawal moves it.
      const version = async () => (await read({ market: 'match-result', odds: '1.50-3.00' })).paginationVersion;
      const before = await version();
      await sweep(); assert.equal(await version(), before, 'unchanged prices do not invalidate');
      book[3001] = { home: '2.10' }; await sweep();
      const moved = await version(); assert.notEqual(moved, before);
      assert.equal(selectedCardPrice(record(3001), 'match-result').price, '1.85', 'an earlier response keeps its own snapshot');
      const changed = await read({ market: 'match-result', odds: '2.10-2.10' });
      assert.deepEqual(ids(changed), new Set([3001])); assert.equal(selectedCardPrice(record(3001, changed), 'match-result').price, '2.10');
      // A complete sweep without 3002 withdraws it: its prices turn stale, drop out of the filter and leave the record.
      await sweep([3000, 3001, 3004, 3005, 3010]);
      assert.notEqual(await version(), moved);
      assert.deepEqual(ids(await read({ market: 'match-result', odds: '1.50-3.00' })), new Set([3000, 3001]));
      assert.deepEqual(record(3002, await read({ market: 'match-result' })).prices, []);
      await sweep([3000, 3001, 3004, 3010]);
      const staleTie = record(3005, await read({ market: 'total-goals,both-teams-to-score' }));
      assert.deepEqual(staleTie.prices, []);
      assert.equal(bestCardFamily(staleTie, ['total-goals', 'both-teams-to-score']), 'both-teams-to-score', 'withdrawn odds leave the stable market key to break the tie');
      assert.equal((await read({ market: 'total-goals,both-teams-to-score', odds: '2.20-2.20' })).total, 0, 'the SQL filter also stops reading withdrawn prices');

      const fixtureId = published.get(3000).fixture.id;
      const setPrice = (price) => p.a.query((tx) => tx.$executeRaw`UPDATE FixtureOddsPrice
        SET priceDecimal=CAST(${price} AS DECIMAL(10,4)), displayHundredths=101
        WHERE fixtureId=${fixtureId} AND marketKey='match-result' AND selection='home-win'`);
      const atMinimum = { market: 'match-result', odds: '1.01-1.01' };
      await setPrice('1.0099');
      assert.equal((await read(atMinimum)).total, 0, 'a legacy price below the minimum cannot qualify by rounding');
      assert.equal(selectedCardPrice(record(3000, await read({ market: 'match-result' })), 'match-result'), null);
      await setPrice('1.0100');
      const boundary = await read(atMinimum);
      assert.deepEqual(ids(boundary), new Set([3000]));
      assert.equal(selectedCardPrice(record(3000, boundary), 'match-result').price, '1.01');
    });
    await t.test('run progress reflects durable job states instead of stale projected counters', async () => {
      const page = await query();
      const states = await p.a.query((tx) => tx.runFixture.findMany({ where: { runId: cohort.selected.runId }, select: { job: { select: { state: true } } } }));
      assert.equal(page.run.total, states.length);
      assert.equal(page.run.completed, states.filter((entry) => entry.job?.state === 'succeeded').length);
      assert.equal(page.run.completed, 9);
      assert.equal((await p.a.query((tx) => tx.dailyRun.findUniqueOrThrow({ where: { id: cohort.selected.runId } }))).completedJobs, 0);
      assert.equal(page.run.published, 9); assert.equal(page.run.phase, 'updating'); assert.ok(page.run.message);
      assert.equal(page.run.id, cohort.selected.runId); assert.equal(page.run.sequence, cohort.manifest.sequence);
      assert.equal((await query({ date: '2026-10-08' })).run, null);
    });
    await t.test('no run and an uncommitted run expose unknown progress instead of fabricated completion', async () => {
      readAt = Date.parse('2026-10-20T08:00:00Z');
      try {
        const before = await query({ date: '2026-10-20' });
        assert.equal(before.run.phase, 'not-started'); assert.equal(before.run.total, null);
        await p.history.createRun('2026-10-20', PUBLICATION_NOW);
        const selecting = await query({ date: '2026-10-20' });
        assert.equal(selecting.run.phase, 'selecting'); assert.equal(selecting.run.total, null);
        assert.equal(selecting.run.completed, 0);
      } finally { readAt = PUBLICATION_NOW; }
    });
    await t.test('partial and failed imports preserve stored rows and cannot establish authoritative emptiness', async () => {
      const receipt = await importRows([rows[0]], { kind: 'fixtures', query: { date: '2026-10-09' } }, { paging: { current: 1, total: 2 } });
      assert.equal(receipt.status, 'partial');
      const partial = await query();
      assert.equal(partial.total, 72); assert.equal(partial.coverage.partial, true);
      assert.equal(partial.coverage.dates[0].status, 'partial'); assert.ok(partial.records.every((item) => item.partialCoverage));
      await importRows([], { kind: 'fixtures', query: { date: '2026-10-08' } });
      assert.equal((await query({ date: '2026-10-08' })).state, 'no-fixtures');
      await importRows([], { kind: 'fixtures', query: { date: '2026-10-08' } }, { paging: { current: 1, total: 2 } });
      const emptyPartial = await query({ date: '2026-10-08' });
      assert.equal(emptyPartial.state, 'data-unavailable'); assert.equal(emptyPartial.coverage.dates[0].authoritative, false);
      await importRows([], { kind: 'fixtures', query: { date: '2026-10-08' } }, { status: 500 });
      assert.equal((await query({ date: '2026-10-08' })).coverage.dates[0].status, 'failed');
      const unknown = await query({ date: '2026-10-07' });
      assert.equal(unknown.state, 'data-unavailable'); assert.equal(unknown.coverage.dates[0].status, 'unknown');
    });
    await t.test('a newer unfinished or failed import suppresses an older complete-empty receipt', async () => {
      const date = '2026-10-13', request = catalogRequest({ kind: 'fixtures', query: { date } }, importAt + 1000);
      await p.a.query((tx) => tx.dailyRunImport.create({ data: { id: request.id, runId: cohort.selected.runId,
        eatDate: new Date(`${date}T00:00:00Z`), attempt: 2, requestJson: request } }));
      const pending = await query({ date });
      assert.equal(pending.state, 'data-unavailable'); assert.equal(pending.coverage.dates[0].status, 'pending');
      await p.a.query((tx) => tx.dailyRunImport.update({ where: { id: request.id }, data: { finishedAt: new Date(importAt + 2000), failure: 'import-unavailable' } }));
      assert.equal((await query({ date })).coverage.dates[0].status, 'failed');
      importAt += 5000; await importRows([], { kind: 'fixtures', query: { date } });
      assert.equal((await query({ date })).state, 'no-fixtures');
    });
    await t.test('outside-window message leaves historical locked forecasts reachable', async () => {
      await importRows([rows[74]], { kind: 'fixtures', query: { fixtureId: 3074 } });
      const future = await query({ date: '2026-10-16' });
      assert.equal(future.records.length, 1); assert.ok(future.records[0].availabilityMessage);
      assert.equal(future.records[0].update.prediction, 'outside-window'); assert.equal(future.run, null);
      const state = published.get(3000); p.setTime(state.cycle.cutoffAt);
      await p.first.close(p.target(state));
      const locked = await card(3000); assert.equal(locked.cycle.mode, 'locked');
      assert.equal(locked.forecast.revisionId, (await p.history.findCycle(state.cycle.id)).lockedSetId);
      assert.ok(BigInt(locked.dataVersion) > BigInt(state.fixture.dataVersion));
      readAt = Date.parse('2026-10-20T08:00:00Z');
      const historicalReader = createMatchFeedService({ database: p.a, competitionIds: [999], clock: { now: () => readAt } });
      const historical = await card(3000, historicalReader);
      assert.equal(historical.forecast.revisionId, locked.forecast.revisionId); assert.equal(historical.availabilityMessage, null);
      readAt = PUBLICATION_NOW;
    });
    await t.test('closed-without-lock never falls back to a current preview', async () => {
      const state = published.get(3007);
      await p.first.closeObservedPlay({ ...state.input.observation, status: 'live', retrievedAt: p.now(), actualStartedAt: PUBLICATION_NOW - 1 });
      assert.ok((await p.history.findCycle(state.cycle.id)).currentSetId);
      const record = (await query({ pageSize: '100' })).records.find((item) => item.fixtureId === state.fixture.id);
      assert.equal(record.forecast, null); assert.equal(record.cycle.mode, 'locked');
      assert.equal(record.unavailableMarkets.length, 4); assert.ok(record.unavailableMarkets.every((item) => item.reason === 'no-locked-selection'));
    });
    await t.test('void preview retains its reason and old cycles never duplicate or displace the applicable cycle', async () => {
      const state = published.get(3006);
      await p.first.voidCycle({ ...p.target(state), actor: 'synthetic-feed-test', reason: 'formal-postponement', evidenceRef: 'private-proof-not-public' });
      const previous = await card(3006);
      assert.equal(previous.cycle.mode, 'void'); assert.equal(previous.cycle.lockedAt, null);
      assert.equal(previous.cycle.voidReason.code, 'formal-postponement'); assert.ok(previous.forecast.markets.every((item) => item.outcome.status === 'void'));
      assert.doesNotMatch(JSON.stringify(previous), /private-proof-not-public/u);
      const next = await p.history.withFixtureTransaction(state.fixture.id, (writer) => writer.createCycle(cycleCreation(state.fixture, 'rescheduled-feed')));
      const applicable = await card(3006);
      assert.equal(applicable.cycleId, next.id); assert.equal(applicable.cycle.ordinal, 2); assert.equal(applicable.forecast, null);
      assert.equal((await query({ pageSize: '100' })).records.filter((item) => item.fixtureId === state.fixture.id).length, 1);
      assert.equal((await p.history.displayForCycle(state.cycle.id)).revision.id, previous.forecast.revisionId);
    });
    await t.test('only coherent audited settlement is displayed; result corrections remain pending until settled', async () => {
      const state = published.get(3000), accountId = resultHash('match-feed-results');
      await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
      const lifecycle = createScheduleLifecycleService({ database: p.a, cutoff: p.first, policy: lifecyclePolicy(), authority: lifecycleAuthority() });
      const store = createMysqlResultSyncStore({ database: p.a, accountId, lifecycle });
      const settlement = createMarketSettlementService({ database: p.a, queue: p.queue });
      async function result(home, away, number, { status = 'FT', score = {}, goals = { home, away } } = {}) {
        p.setTime(Math.max(p.now() + 1000, state.cycle.kickoffAt + 7_200_000));
        const observation = parseLifecycleInput(lifecycleInput(state, p.now(), { status, raw: { goals, score: { fulltime: { home, away }, ...score } } }));
        const lease = await store.acquire(resultHash(`feed-result-owner:${number}`), 30_000); assert.ok(lease);
        const batch = { id: resultHash(`feed-result:${number}`), accountId, policyHash: resultHash('feed-result-policy'), receivedAt: p.now(),
          channel: 'ids', date: null, requestedIds: [3000], observations: [observation], error: null, requestsDispatched: 1 };
        try { await store.save(lease, batch); await store.apply(lease, batch); } finally { await store.release(lease); }
      }
      await result(2, 1, 1);
      let record = await card(3000);
      assert.equal(record.status, 'finished-regulation'); assert.deepEqual(record.score, { home: 2, away: 1 });
      assert.equal(record.scorePeriod, 'regulation'); assert.equal(record.syncedAt, p.now());
      assert.ok(record.forecast.markets.every((item) => item.outcome.status === 'pending'));
      const performance = async () => (await query({ status: 'finished', market: 'match-result', picks: 'only' })).performance;
      assert.deepEqual(await performance(), { total: 1, won: 0, lost: 0, pending: 1, void: 0, unavailable: 0 });
      await settlement.settleFixture(state.fixture.id); record = await card(3000);
      assert.equal(record.forecast.markets.find((item) => item.market.family === 'match-result').outcome.status, 'correct');
      assert.deepEqual(await performance(), { total: 1, won: 1, lost: 0, pending: 0, void: 0, unavailable: 0 });
      const original = record.forecast.revisionId, before = record.dataVersion;
      await result(0, 1, 2); record = await card(3000);
      assert.ok(record.forecast.markets.every((item) => item.outcome.status === 'pending'));
      assert.deepEqual(await performance(), { total: 1, won: 0, lost: 0, pending: 1, void: 0, unavailable: 0 });
      await settlement.settleFixture(state.fixture.id); record = await card(3000);
      assert.equal(record.forecast.markets.find((item) => item.market.family === 'match-result').outcome.status, 'incorrect');
      assert.deepEqual(await performance(), { total: 1, won: 0, lost: 1, pending: 0, void: 0, unavailable: 0 });
      assert.ok(record.forecast.markets.find((item) => item.market.family === 'match-result').outcome.correctedAt);
      assert.equal(record.forecast.revisionId, original); assert.ok(BigInt(record.dataVersion) > BigInt(before));

      const extraTime = { home: 2, away: 2 }, shootout = { home: 4, away: 5 };
      await result(1, 1, 3, { status: 'PEN', goals: extraTime, score: { extratime: extraTime, penalty: shootout } });
      record = matchFeedResponseSchema.parse(gateFeedResponse(await query({ status: 'finished' }), await fullAccess()))
        .records.find((item) => item.fixtureId === state.fixture.id);
      assert.equal(record.status, 'finished-penalties');
      assert.equal(record.scorePeriod, 'regulation');
      assert.deepEqual(record.score, { home: 1, away: 1 });
      assert.deepEqual(record.phaseScores, { extraTime, shootout });
      await settlement.settleFixture(state.fixture.id);
      record = await card(3000);
      assert.equal(record.forecast.revisionId, original);
      assert.equal(record.forecast.markets.find((item) => item.market.family === 'match-result').outcome.status, 'incorrect');
    });
    await t.test('visitor reads never invoke adapters or mutate fixtures, forecasts, results or jobs', async () => {
      const counts = () => p.a.query(async (tx) => ({ jobs: await tx.durableJob.count(), forecasts: await tx.predictionSet.count(),
        results: await tx.fixtureResult.count(), events: await tx.predictionChangeEvent.count(),
        versions: await tx.footballFixture.findMany({ orderBy: { id: 'asc' }, select: { id: true, dataVersion: true } }) }));
      const before = await counts(), requests = providerStates.map((provider) => provider.network.length), originalFetch = globalThis.fetch;
      let network = 0;
      globalThis.fetch = async () => { network++; throw new Error('Visitor request must not dispatch network work'); };
      try { await query({ pageSize: '100' }); await query({ q: 'Canonical League' }); }
      finally { globalThis.fetch = originalFetch; }
      assert.equal(network, 0); assert.deepEqual(providerStates.map((provider) => provider.network.length), requests);
      assert.deepEqual(await counts(), before);
    });
    await t.test('anonymous search budget is atomic across replicas, expires and does not limit ordinary browsing', async () => {
      // Advance beyond earlier searches; DB UTC owns the budget, not visitor clocks.
      p.setTime(p.now() + 60_000);
      const limiters = [createMysqlPublicSearchLimiter(p.a), createMysqlPublicSearchLimiter(p.b)];
      const results = [];
      for (let offset = 0; offset < 130; offset += 10) {
        results.push(...await Promise.allSettled(Array.from({ length: 10 }, (_, index) => limiters[index % 2].consume())));
      }
      assert.equal(results.filter((item) => item.status === 'fulfilled').length, 120);
      assert.ok(results.filter((item) => item.status === 'rejected').every((item) => item.reason.code === 'rate-limited'));
      const handler = createMatchFeedHandler((parameters) => service.query(parameters), undefined, fullAccess);
      const rejected = await handler(new Request('http://localhost/api/matches?q=club'));
      assert.equal(rejected.status, 429); assert.equal(rejected.headers.get('retry-after'), '60');
      const counter = await p.a.query((tx) => tx.publicSearchLimit.findUniqueOrThrow({ where: { scope: 'matches' } }));
      assert.equal(counter.requests, 120); assert.deepEqual(Object.keys(counter).sort(), ['requests','scope','windowStartedAt']);
      assert.equal((await query()).total, 72);
      const invalid = await handler(new Request('http://localhost/api/matches?q=club&pageSize=101'));
      assert.equal(invalid.status, 400);
      assert.equal((await p.a.query((tx) => tx.publicSearchLimit.findUniqueOrThrow({ where: { scope: 'matches' } }))).requests, 120);
      p.setTime(p.now() + 60_000); assert.ok((await query({ q: 'club' })).total > 0);
      assert.equal((await p.a.query((tx) => tx.publicSearchLimit.findUniqueOrThrow({ where: { scope: 'matches' } }))).requests, 1);
    });
    await t.test('country flag: the date sync stores league.flag, every card of the league publishes it, no fixture version moves', async () => {
      const flag = 'https://media.api-sports.io/flags/gb-eng.svg';
      const flagged = (value) => ({ ...rows[50], league: { ...rows[50].league, flag: value } });
      const stored = async () => (await p.a.query((tx) => tx.footballCompetitionProvider.findUniqueOrThrow({
        where: { provider_externalId: { provider: 'api-football', externalId: 39n } }, include: { competition: true } }))).competition.countryFlagUrl;
      const [before, sibling] = [await card(3050), await card(3051)];
      assert.equal(before.competition.countryFlagUrl, null, 'rows imported without the key store no flag');
      assert.notEqual((await importRows([flagged(flag)], { kind: 'fixtures', query: { fixtureId: 3050 } })).status, 'failed');
      assert.equal(await stored(), flag);
      const [after, other] = [await card(3050), await card(3051)];
      assert.equal(after.competition.countryFlagUrl, flag);
      assert.equal(other.competition.countryFlagUrl, flag, 'the flag belongs to the competition, so every fixture of it shows it');
      assert.deepEqual([after.dataVersion, other.dataVersion], [before.dataVersion, sibling.dataVersion], 'a flag alone versions no fixture');
      // The anonymous HTTP body carries the same field.
      const http = await createMatchFeedHandler((parameters) => service.query(parameters), undefined, fullAccess)(new Request('http://localhost/api/matches?date=2026-10-09&pageSize=100'));
      const body = matchFeedResponseSchema.parse(await http.json());
      assert.equal(body.records.find((item) => item.fixtureId === after.fixtureId).competition.countryFlagUrl, flag);
      // International rows send null and recorded rows may omit the key: neither erases the stored flag.
      for (const value of [null, undefined]) {
        assert.notEqual((await importRows([flagged(value)], { kind: 'fixtures', query: { fixtureId: 3050 } })).status, 'failed');
        assert.equal(await stored(), flag);
      }
      assert.equal((await card(3050)).competition.countryFlagUrl, flag);
    });
    await t.test('Live first separates canonical phases before pagination and sorts results by their first final observation', async () => {
      const date = '2026-10-17', time = (clock) => new Date(`${date}T${clock}:00Z`);
      readAt = time('16:00').getTime();
      const scenarios = [
        ['finished-older', '09:00', 'finished-regulation', 'FT', 90, '11:45'],
        ['walkover', '11:30', 'awarded', 'WO'],
        ['upcoming-later', '17:00', 'scheduled', 'NS'],
        ['paused', '12:00', 'live', 'INT', 85],
        ['mixed-cancelled', '12:00', 'canceled', 'CANC'],
        ['finished-newest', '08:00', 'finished-extra-time', 'AET', 120, '12:45'],
        ['mixed-finished', '12:00', 'finished-regulation', 'FT', 90, '14:00'],
        ['upcoming-nearer', '16:30', 'scheduled', 'NS'],
        ['pending', '16:30', 'scheduled', 'TBD'],
        ['mixed-postponed', '16:30', 'postponed', 'PST'],
        ['delayed-with-live', '12:00', 'scheduled', 'NS'],
        ['early-live', '10:00', 'live', '1H', 20],
        ['second-half', '12:00', 'live', '2H', 80],
        ['half-time', '12:00', 'live', 'HT', 45],
        ['delayed-only', '07:45', 'scheduled', 'NS'],
        ['finished-with-delay', '07:45', 'finished-regulation', 'FT', 90, '09:30'],
        ['suspended-only', '15:00', 'live', 'SUSP', 30],
        ['same-kickoff-older-finish', '08:00', 'finished-penalties', 'PEN', 120, '11:00'],
        ['cancelled-only', '07:30', 'canceled', 'CANC'],
      ].map(([name, kickoff, status, providerStatus, elapsedMinutes = null, finalClock], index) => ({
        name, kickoff, status, providerStatus, elapsedMinutes, finalClock, providerId: 3900 + index,
      }));
      const imported = await importRows(scenarios.map(({ providerId, kickoff }) => catalogFixture(providerId, {
        kickoff: time(kickoff).toISOString(), homeId: providerId * 2, awayId: providerId * 2 + 1,
      })), { kind: 'fixtures', query: { date } });
      assert.equal(imported.status, 'complete');

      const namesByFixture = new Map();
      for (const { providerId, name, kickoff, status, providerStatus, elapsedMinutes, finalClock } of scenarios) {
        const { id } = await fixture(providerId);
        namesByFixture.set(id, name);
        // Seed the persisted snapshot directly to isolate ordering from provider transitions.
        await p.a.transaction(async (tx) => {
          await tx.footballFixture.update({ where: { id }, data: { status, providerStatus, elapsedMinutes } });
          if (finalClock) await tx.fixtureResultState.create({ data: { fixtureId: id,
            firstTrackedAt: time(kickoff), firstFinalAt: time(finalClock) } });
        });
      }

      const criteria = { date, sort: 'live-first' };
      const names = (records) => records.map(({ fixtureId }) => namesByFixture.get(fixtureId));
      const all = await query({ ...criteria, pageSize: '100' });
      assert.deepEqual(names(all.records), [
        'early-live', 'second-half', 'half-time', 'paused', 'suspended-only',
        'delayed-only', 'delayed-with-live', 'upcoming-nearer', 'pending', 'upcoming-later',
        'mixed-postponed', 'mixed-finished', 'finished-newest', 'mixed-cancelled', 'finished-older', 'walkover',
        'same-kickoff-older-finish', 'finished-with-delay', 'cancelled-only',
      ]);
      const observedStatus = (name) => {
        const record = all.records.find(({ fixtureId }) => namesByFixture.get(fixtureId) === name);
        return cardResultStatus(record.status, 'unavailable', record.update.statusFreshness.state === 'awaiting-update', record.kickoffAt <= all.asOf);
      };
      assert.equal(observedStatus('delayed-with-live'), 'delayed');
      assert.equal(observedStatus('pending'), 'pending');

      const head = await query({ ...criteria, pageSize: '3' });
      const continuation = { firstPage: 1, hash: await hashFeedContinuation(1, head.records.map(({ fixtureId }) => fixtureId)) };
      const more = await service.query(new URL(head.links.next, 'http://localhost').searchParams, { continuation });
      assert.equal(head.records.at(-1).kickoffAt, more.records[0].kickoffAt);
      assert.deepEqual([...head.records, ...more.records], all.records.slice(0, 6));
      assert.equal(more.paginationVersion, head.paginationVersion);

      const live = await query({ ...criteria, status: 'live', pageSize: '100' });
      assert.deepEqual(names(live.records), ['early-live', 'second-half', 'half-time', 'paused', 'suspended-only']);
      const scheduled = await query({ ...criteria, status: 'scheduled', pageSize: '100' });
      assert.deepEqual(new Set(names(scheduled.records)), new Set(['delayed-with-live', 'delayed-only', 'upcoming-nearer', 'pending', 'upcoming-later']));
      const manuallySorted = await query({ date, sort: 'kickoff', dir: 'asc', pageSize: '100' });
      const kickoffs = manuallySorted.records.map(({ kickoffAt }) => kickoffAt);
      assert.equal(manuallySorted.total, all.total);
      assert.deepEqual(kickoffs, [...kickoffs].sort((left, right) => left - right));

      const delayedId = all.records.find(({ fixtureId }) => namesByFixture.get(fixtureId) === 'delayed-only').fixtureId;
      await p.a.query((tx) => tx.footballFixture.update({ where: { id: delayedId },
        data: { status: 'live', providerStatus: '1H', elapsedMinutes: 5 } }));
      const refreshed = await service.queryWindow({ ...criteria, pageSize: '4' }, 2);
      assert.deepEqual(names(refreshed.flatMap(({ records }) => records)), [
        'delayed-only', 'early-live', 'second-half', 'half-time',
        'paused', 'suspended-only', 'delayed-with-live', 'upcoming-nearer',
      ]);
      await p.a.query((tx) => tx.footballFixture.update({ where: { id: delayedId },
        data: { status: 'scheduled', providerStatus: 'NS', elapsedMinutes: null } }));

      const interruptedId = all.records.find(({ fixtureId }) => namesByFixture.get(fixtureId) === 'paused').fixtureId;
      await p.a.query((tx) => tx.footballFixture.update({ where: { id: interruptedId }, data: { providerStatus: '2H', elapsedMinutes: 88 } }));
      const resumed = await query({ ...criteria, pageSize: '100' });
      assert.deepEqual(names(resumed.records.slice(0, 7)), [
        'early-live', 'paused', 'second-half', 'half-time', 'suspended-only', 'delayed-only', 'delayed-with-live',
      ]);

      await p.a.query((tx) => tx.footballFixture.update({ where: { id: interruptedId },
        data: { status: 'canceled', providerStatus: 'CANC' } }));
      const liveWindow = await service.queryWindow({ date, status: 'live', sort: 'kickoff', dir: 'asc', pageSize: '2' }, 2);
      assert.deepEqual(new Set(names(liveWindow.flatMap(({ records }) => records))), new Set([
        'early-live', 'second-half', 'half-time', 'suspended-only',
      ]));
    });
  }, { migrationTimeoutMs: 180_000 });
});
