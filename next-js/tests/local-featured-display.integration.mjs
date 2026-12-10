import assert from 'node:assert/strict';
import test from 'node:test';
import { getReportingDate, parseReportingDate } from '../src/domain/calendar.ts';
import { bestSlipPublicationHour } from '../src/domain/best-slip-publication-hour.ts';
import { total15MarketKey } from '../src/domain/extended-markets.ts';
import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, LOCAL_FIRST_GOAL_EVALUATION_PROFILE, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE, goalDefinitionsForLocalFirstProfile } from '../src/domain/goal-market-definitions.ts';
import { currentFeaturedOutcome, featuredFamily } from '../src/domain/match-details.ts';
import { matchDetailResponseSchema } from '../src/domain/match-detail.ts';
import { matchFeedResponseSchema } from '../src/domain/match-feed.ts';
import { SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION } from "../src/domain/market-registry.ts";
import { marketRules, validateMarketSnapshot } from '../src/domain/markets.ts';
import { defaultOfficialBestPickPolicy } from '../src/domain/official-best-pick.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { parseSlipCriteria } from '../src/domain/slip-builder.ts';
import { gateDetailResponse, gateFeedResponse } from '../src/domain/paywall.ts';
import { createMysqlPublicResponseCache } from '../src/server/cache/mysql-public-cache.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { COMPLETE_LOCAL_FIRST_FORECAST_CASCADE, LOCAL_FIRST_FORECAST_CASCADE, SUPPORTED_REGULATION_FORECAST_CASCADE } from '../src/server/fallback/fallback-contract.ts';
import { preMatchBatchStageEnvelope } from '../src/server/football/pre-match-batch-job.ts';
import { goalProbabilities } from '../src/server/intelligence/local-goals-model.ts';
import { readAcceptedBatchOfficialPicks } from '../src/server/matches/batch-official-picks.ts';
import { createMatchDetailService } from '../src/server/matches/detail-service.ts';
import { createMatchFeedService } from '../src/server/matches/feed-service.ts';
import { createMatchFeedSummaryService } from '../src/server/matches/feed-summary-service.ts';
import { readFrozenLocalFeaturedPicks } from '../src/server/matches/frozen-featured-picks.ts';
import { appendOfficialBestPickForOdds, readOfficialBestPickFixtureHistory, readOfficialFeaturedDecisions } from '../src/server/matches/official-best-pick-store.ts';
import { readPricedForecastFallbacks } from '../src/server/matches/priced-forecast-fallback.ts';
import { preMatchOddsFreshMs } from '../src/server/odds/odds-contract.ts';
import { createMysqlOddsStore, storedClosingBookmakerQuoteCohort } from '../src/server/odds/odds-mysql-store.ts';
import { createOddsImportService } from '../src/server/odds/odds-service.ts';
import { createSlipOddsRefreshCandidates } from '../src/server/odds/slip-odds-refresh-candidates.ts';
import { createPerformanceService } from '../src/server/performance/performance-service.ts';
import { createCutoffLockingService } from '../src/server/predictions/cutoff-service.ts';
import { parseLifecycleInput } from '../src/server/predictions/lifecycle-input.ts';
import { createScheduleLifecycleService } from '../src/server/predictions/lifecycle-service.ts';
import { createRevisionPublicationService } from '../src/server/predictions/publication-service.ts';
import { createMysqlRefreshStore } from '../src/server/refresh/refresh-mysql-store.ts';
import { createMysqlResultSyncStore } from '../src/server/results/result-sync-mysql-store.ts';
import { readFeaturedSlipSelections, verifyFeaturedSlipOffers } from '../src/server/slips/best-slip-recommendations.ts';
import { createStoredSlipBuild } from '../src/server/slips/public-slips.ts';
import { createStoredSlipCohort } from '../src/server/slips/slip-cohort.ts';
import { catalogFixture } from './helpers/catalog-fixtures.mjs';
import { cutoffAuthority, cutoffPolicy } from './helpers/cutoff-fixtures.mjs';
import { lifecycleAuthority, lifecycleInput, lifecyclePolicy } from './helpers/lifecycle-fixtures.mjs';
import { createSyntheticOddsAdapter, launchBetCatalog, oddsAuthority, oddsBounds, oddsHash, oddsPolicy, oddsRequest, rawOddsRow } from './helpers/odds-fixtures.mjs';
import { publicationAuthority, publicationPolicy } from './helpers/publication-fixtures.mjs';
import { historyCandidate } from './helpers/prediction-history-fixtures.mjs';
import { modelVersion } from './helpers/predictor-fixtures.mjs';
import { withPredictionPipeline } from './prediction-pipeline.mjs';

async function publishLocalForecast(p, target, officialBestPick, rates = { home: 1.4, away: 1.1 }, supportedRegulation = false) {
  const base = target.input.candidate;
  const probabilities = goalProbabilities(rates.home, rates.away);
  const resolved = validateMarketSnapshot({
    'match-result': { source: 'local-engine', period: marketRules.period, probabilities: probabilities['match-result'] },
    'total-goals': { source: 'local-engine', period: marketRules.period, line: marketRules.totalGoalsLine, probabilities: probabilities['total-goals'] },
    'both-teams-to-score': { source: 'local-engine', period: marketRules.period, probabilities: probabilities['both-teams-to-score'] },
  });
  const at = target.snapshot.context.analysisAt + 1000;
  const provenance = { kind: 'local-engine', modelVersion: 'synthetic-featured-local-model', historyHash: oddsHash('featured-model-history'),
    evidenceHash: target.snapshot.hash, rates, sample: { matches: 200, homeEffectiveMatches: 20, awayEffectiveMatches: 24 },
    numericalBasis: 'qualified-local-model' };
  const entries = Object.entries(resolved.markets);
  const transitions = Object.fromEntries(entries.map(([family]) => [family,
    { selected: 'local-engine', ai: 'not-requested', local: 'candidate', provider: 'not-requested' }]));
  const candidate = { ...base, context: { ...base.context, pin: null },
    markets: Object.fromEntries(entries.map(([family, market]) => [family, market.available ? { ...market, provenance,
      fallback: null, timestamps: { generatedAt: at, retrievedAt: at, providerUpdatedAt: null }, flags: ['unknown-provider-update-time'],
    } : market])), issues: resolved.issues,
    audit: { aiStatus: 'denied', aiReason: 'unconfigured', providerStatus: 'not-requested', providerReason: null,
      sourceCascade: supportedRegulation ? SUPPORTED_REGULATION_FORECAST_CASCADE
        : officialBestPick ? COMPLETE_LOCAL_FIRST_FORECAST_CASCADE : LOCAL_FIRST_FORECAST_CASCADE, localStatus: 'candidate', transitions } };
  const refresh = createMysqlRefreshStore(p.a, p.queue);
  assert.equal(await refresh.start(target.lease, 'fallback'), true);
  await refresh.complete(target.lease, 'fallback', { status: 'candidate', candidate });
  const staged = await refresh.stage(target.lease.jobId, 'fallback', 'completed');
  const policy = publicationPolicy();
  const evaluationProfile = supportedRegulation ? SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE
    : officialBestPick ? COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE : LOCAL_FIRST_GOAL_EVALUATION_PROFILE;
  const goalExtension = { evaluationProfile, localPoisson: rates, definitions: goalDefinitionsForLocalFirstProfile(evaluationProfile) };
  const publisher = createRevisionPublicationService({ database: p.a, queue: p.queue,
    policy: publicationPolicy({ sources: { ...policy.sources, 'local-engine': policy.sources.ai } }),
    ...(officialBestPick ? { officialBestPick, recordForecastDecision: true } : {}),
    authority: publicationAuthority({ verifyGoalExtension: (value) => evidenceFingerprint(value.goalExtension) === evidenceFingerprint(goalExtension) }) });
  return publisher.publish({ ...target.input, candidate, generationCompletedAt: staged.at, goalExtension }, target.lease);
}

test('an unpriced daily Local Engine forecast survives later odds and the archive lock', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const date = parseReportingDate('2026-10-12'), window = preMatchBatchWindow(date);
    const publicationAt = window.prepareDeadlineAt + 60_000, externalFixtureId = 3099;
    await p.cohort(date, p.first, { selectionAt: window.startAt, afterSelectionAt: publicationAt,
      policy: { preMatchBatch: { window, processNotBefore: window.prepareDeadlineAt } },
      rows: [catalogFixture(externalFixtureId, { kickoff: '2026-10-12T19:00:00Z' })] });
    const target = await p.setup(externalFixtureId, date, { publicationAt });
    const official = { policy: defaultOfficialBestPickPolicy, oddsPermitted: () => true };
    const published = await publishLocalForecast(p, target, official, undefined, true);
    assert.equal(published.refresh.outcome, 'published');
    assert.equal(published.refresh.forecastDecision.registryVersion, SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION);
    await p.queue.acknowledge(target.lease);

    const fixtureId = target.fixture.id, revisionId = published.revision.id, clock = { now: p.now };
    const persisted = await p.a.query(tx => tx.fixturePickPrediction.findMany({ where: { revisionId } }));
    assert.equal(persisted.length, 62);
    assert.equal(new Set(persisted.map(({ marketKey }) => marketKey)).size, 26);
    assert.ok(persisted.every(({ status, probability }) => status === 'estimated' && Number.isFinite(probability)));
    const detail = createMatchDetailService({ database: p.a, clock, providerOdds: true });
    const feed = createMatchFeedService({ database: p.a, clock, competitionIds: [39], providerOdds: true });
    const summary = createMatchFeedSummaryService({ database: p.a, clock, competitionIds: [39], providerOdds: true });
    const readAccepted = () => p.a.query(tx => readAcceptedBatchOfficialPicks(tx, [revisionId], p.now())).then((picks) => picks.get(revisionId));
    const readBest = () => feed.query({ date, matchWindow: '1', picks: 'best', priced: '1' }, { publishedForecasts: true });
    const wide = { date, matchWindow: '1', picks: 'forecast' };
    const readForecasts = (filters = {}) => feed.query({ ...wide, ...filters }, { publishedForecasts: true });
    const initial = await readAccepted();
    assert.equal(initial.decision.reason, 'no-verified-odds');
    assert.equal(initial.decision.status, 'abstained');
    const current = await detail.query(fixtureId);
    assert.equal(current.snapshot.revisionId, revisionId);
    assert.ok(current.snapshot.markets.some(({ market }) => market.source === 'local-engine'));
    assert.ok(current.exactPicks.some(({ status }) => status === 'estimated'));
    assert.ok(current.exactPicks.every(({ official }) => !official));
    assert.equal((await readBest()).total, 0);
    const expanded = await readForecasts({ marketAuto: 'total-goals' });
    assert.equal(expanded.total, 1);
    assert.deepEqual([expanded.records[0].forecast.revisionId, expanded.records[0].filteredPrediction.source,
      expanded.records[0].filteredPrediction.family, expanded.records[0].filteredPrediction.odds],
    [revisionId, 'local-engine', 'total-goals', null]);
    const officialSummary = await summary.query({ ...wide, marketAuto: 'total-goals' }, { publishedForecasts: true });
    assert.equal(officialSummary.performance.total, 0);
    assert.equal(officialSummary.performanceScope, expanded.performanceScope);
    assert.equal(officialSummary.paginationVersion, expanded.performanceVersion);
    assert.equal((await readForecasts({ result: 'pending' })).total, 0);
    assert.equal((await readForecasts({ marketPick: 'total-goals:over-1.5', odds: '1.10-2.00' })).total, 0);

    p.setTime(window.deadlineAt + 1000);
    const policy = oddsPolicy({ bookmakerScope: 'all' }), accountId = oddsHash('unpriced-batch-odds');
    await p.a.query(tx => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const { adapter, state } = createSyntheticOddsAdapter(clock);
    state.bets = launchBetCatalog();
    state.rows = [rawOddsRow(externalFixtureId, target.cycle.kickoffAt, { bets: [
      { id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 1.5', odd: '1.40' }] },
    ] })];
    const importer = createOddsImportService({ adapter: adapter.odds, accountId: () => accountId, clock,
      authority: oddsAuthority({ publicDisplay: true }, policy), bounds: () => oddsBounds(p.now()),
      store: createMysqlOddsStore(p.a, { onPreMatchReceipt: (tx, receipt) => appendOfficialBestPickForOdds(tx, receipt, official) }) });
    assert.equal((await importer.importCatalog(oddsRequest('bets', p.now(), { policy }))).status, 'complete');
    assert.equal((await importer.importDate(oddsRequest('prices', p.now(), { date, policy }))).outcomes.apply, 1);
    assert.deepEqual(await readAccepted(), initial);
    assert.equal((await readBest()).total, 0);

    const build = createStoredSlipBuild({ database: () => p.a, competitionIds: () => [39],
      consume: async () => {}, oddsEnabled: () => true });
    const custom = { dateFrom: date, dateTo: date, build: '1', markets: 'total-goals,both-teams-to-score',
      'picks.total-goals': 'over-1.5', 'picks.both-teams-to-score': 'yes', totalMin: '1.40', totalMax: '1.40',
      teamsMax: '1', probMin: '0' };
    const built = await build(parseSlipCriteria(custom, date), clock);
    assert.equal(built.state, 'generated');
    const [leg] = built.data.slips[0].selections;
    assert.deepEqual([leg.fixtureId, leg.family, leg.selection, Number(leg.odds), leg.forecast.revisionId],
      [fixtureId, 'total-goals', 'over-1.5', 1.4, revisionId]);
    for (const criteria of [{ ...custom, 'picks.total-goals': 'under-1.5' }, { ...custom, oddsMin: '1.41' }]) {
      assert.equal((await build(parseSlipCriteria(criteria, date), clock)).data?.slips.length, 0);
    }
    const totalOnly = await build(parseSlipCriteria({ ...custom, markets: 'total-goals',
      'picks.both-teams-to-score': undefined }, date), clock);
    assert.equal(totalOnly.state, 'generated');
    assert.equal(totalOnly.data.slips[0].selections[0].selection, 'over-1.5');
    assert.equal((await readBest()).total, 0);

    const cutoff = createCutoffLockingService({ database: p.a, queue: p.queue, policy: cutoffPolicy(), authority: cutoffAuthority(),
      featuredPicks: { extendedMarkets: true, officialPolicy: official.policy, oddsPermitted: official.oddsPermitted } });
    p.setTime(window.endKickoffExclusive + 1);
    assert.equal((await cutoff.close(p.target(target))).operation.cycle.lockedSetId, revisionId);
    assert.deepEqual(await p.a.query(tx => readFrozenLocalFeaturedPicks(tx, [fixtureId])).then(picks => picks.get(fixtureId)),
      initial.decision);
    const archive = await detail.query(fixtureId, new URLSearchParams({ revision: revisionId }));
    assert.equal(archive.snapshot.revisionId, revisionId);
    assert.ok(archive.exactPicks.every(({ official }) => !official));
    assert.equal((await readBest()).total, 0);
    assert.equal((await readForecasts()).records[0].forecast.revisionId, revisionId);

    const fallbacks = await p.a.query(tx => readPricedForecastFallbacks(tx, [fixtureId], p.now(), true));
    assert.equal(fallbacks.has(fixtureId), false, 'The frozen abstention has no verified replacement price.');
    const browse = { publishedForecasts: true, browseFixtures: true };
    const list = createMatchFeedService({ database: p.a, clock, competitionIds: [39], providerOdds: true, includePerformance: false });
    const matches = await list.query({ date, matchWindow: '1', sort: 'live-first' }, browse);
    assert.equal(matchFeedResponseSchema.parse(gateFeedResponse(matches, { tier: 'free', signedIn: false })).total, 1);
    assert.equal(matches.total, 1);
    const [row] = matches.records;
    assert.equal(row.fixtureId, fixtureId);
    assert.equal(row.forecast.revisionId, revisionId);
    assert.equal(row.cycle.state, 'closed');
    assert.equal(row.featuredPrediction, undefined);
    assert.equal(row.featuredDecisionFrozen, undefined);
    const exact = await list.query({ date, matchWindow: '1', marketPick: 'total-goals:under-1.5', prob: '0-100' }, browse);
    const saved = persisted.find(({ marketKey, pickKey }) => marketKey === total15MarketKey && pickKey === 'under');
    assert.ok(saved);
    assert.deepEqual(exact.records.map(({ fixtureId, filteredPrediction: { selection, probability, odds } }) => [fixtureId, selection, probability, odds]),
      [[fixtureId, 'under', Number(saved.probability), null]]);
    assert.equal((await list.query({ date, matchWindow: '1', picks: 'best' }, browse)).total, 0);
  }, { migrationTimeoutMs: 300_000 });
});

test('exception forecasts stay private until the exact successful 07:00 release, including cached reads', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const previous = await p.setup(3006);
    const priorForecast = await publishLocalForecast(p, previous);
    assert.equal(priorForecast.refresh.outcome, 'published');
    await p.queue.acknowledge(previous.lease);

    const date = parseReportingDate('2026-10-12'), window = preMatchBatchWindow(date, date);
    const publicationAt = window.startAt + 60_000;
    const scope = { window, processNotBefore: window.startAt };
    await p.cohort(date, p.first, { slotHour: 4, selectionAt: window.startAt, afterSelectionAt: publicationAt,
      policy: { preMatchBatch: scope }, rows: [catalogFixture(3099, { kickoff: '2026-10-12T19:00:00Z' })] });
    const target = await p.setup(3099, date, { publicationAt });
    const official = { policy: defaultOfficialBestPickPolicy, oddsPermitted: () => true };
    const clock = { now: p.now }, policy = oddsPolicy({ bookmakerScope: 'all' }), accountId = oddsHash('pinned-exception-odds');
    await p.a.query(tx => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const { adapter, state } = createSyntheticOddsAdapter(clock);
    state.bets = launchBetCatalog();
    const importer = createOddsImportService({ adapter: adapter.odds, accountId: () => accountId, clock,
      authority: oddsAuthority({ publicDisplay: true }, policy), bounds: () => oddsBounds(p.now()),
      store: createMysqlOddsStore(p.a, { onPreMatchReceipt: (tx, receipt) => appendOfficialBestPickForOdds(tx, receipt, official) }) });
    assert.equal((await importer.importCatalog(oddsRequest('bets', p.now(), { policy }))).status, 'complete');
    const importPrice = async odd => {
      state.rows = [rawOddsRow(3099, target.cycle.kickoffAt, { bets: [
        { id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 1.5', odd }] },
      ] })];
      assert.equal((await importer.importDate(oddsRequest('prices', p.now(), { date, policy }))).outcomes.apply, 1);
    };
    await importPrice('1.40');
    const published = await publishLocalForecast(p, target, official);
    assert.equal(published.refresh.outcome, 'published');
    await p.queue.acknowledge(target.lease);
    const processJob = await p.queue.enqueue(preMatchBatchStageEnvelope(window, 'process'));
    const processLease = await p.queue.claim(oddsHash('embargo-process-owner'), [{ type: processJob.envelope.type, handlerVersion: 1 }]);
    assert.equal(processLease.jobId, processJob.id);
    await p.queue.acknowledge(processLease);

    const fixtureId = target.fixture.id, revisionId = published.revision.id;
    const pinned = await p.a.query(tx => readAcceptedBatchOfficialPicks(tx, [revisionId], p.now())).then(picks => picks.get(revisionId));
    assert.deepEqual([pinned.fixtureId, pinned.cycleId, pinned.kickoffAt, pinned.publicationReceiptId, pinned.decision?.quote?.decimal],
      [fixtureId, target.cycle.id, target.cycle.kickoffAt, published.refresh.id, '1.4']);
    const cache = createMysqlPublicResponseCache(p.a, p.now);
    const feed = createMatchFeedService({ database: p.a, clock, competitionIds: [39], providerOdds: true, cache });
    const summary = createMatchFeedSummaryService({ database: p.a, clock, competitionIds: [39], providerOdds: true, cache });
    const detail = createMatchDetailService({ database: p.a, clock, providerOdds: true, cache });
    const cohort = createStoredSlipCohort({ database: () => p.a, competitionIds: () => [39], providerOdds: true });
    const selectRevision = new URLSearchParams({ revision: revisionId });
    const find = (records) => records.find((row) => row.fixtureId === fixtureId);
    const exact = { date, marketPick: 'match-result:home-win' };
    p.setTime(window.releaseAt - 1);
    const before = await feed.query({ date }, { publishedForecasts: true });
    assert.equal(find(before.records).forecast, null);
    assert.equal(before.records.find(({ fixtureId: id }) => id === previous.fixture.id).forecast.revisionId, priorForecast.revision.id);
    const hidden = await detail.query(fixtureId);
    assert.equal(hidden.snapshot, null);
    assert.equal(hidden.fixture.featuredPrediction, null);
    assert.equal(hidden.selectedCycle.currentRevisionId, null);
    assert.equal(hidden.history.revisions.entries.length, 0);
    assert.equal(hidden.history.cycles.entries[0].currentRevisionId, null);
    await assert.rejects(detail.query(fixtureId, selectRevision), (error) => error.code === 'not-found');
    assert.equal(find((await feed.query(exact, { publishedForecasts: true })).records), undefined);
    assert.equal((await summary.query(exact, { publishedForecasts: true })).total, 1);
    assert.equal(find((await cohort({ date }, {}, clock)).records), undefined);
    assert.equal(find((await cohort({ date }, { featured: true, currentForecastsOnly: true }, clock)).records).forecast.revisionId, revisionId);

    p.setTime(window.releaseAt);
    const after = await feed.query({ date }, { publishedForecasts: true });
    assert.equal(find(after.records).forecast.revisionId, revisionId);
    assert.notEqual(after.paginationVersion, before.paginationVersion);
    const released = await detail.query(fixtureId);
    assert.equal(released.snapshot.revisionId, revisionId);
    assert.equal(released.fixture.featuredPrediction.odds, '1.4');
    assert.equal((await detail.query(fixtureId, selectRevision)).snapshot.revisionId, revisionId);
    assert.equal(find((await feed.query(exact, { publishedForecasts: true })).records).forecast.revisionId, revisionId);
    assert.equal((await summary.query(exact, { publishedForecasts: true })).total, 2);
    assert.equal(find((await cohort({ date }, {}, clock)).records).forecast.revisionId, revisionId);
    const stagedLegs = await p.a.transaction(tx => readFeaturedSlipSelections(tx, [find(after.records)], p.now(), undefined, true, true, pinned.runId));
    assert.deepEqual(stagedLegs.map(({ fixtureId: id, selection, odds }) => [id, selection, odds]), [[fixtureId, 'over-1.5', '1.40']]);
    assert.equal(await p.a.transaction(tx => verifyFeaturedSlipOffers(tx, stagedLegs, p.now(), undefined, undefined, true, pinned.runId)), true);
    assert.equal(await p.a.transaction(tx => verifyFeaturedSlipOffers(tx, stagedLegs, p.now(), undefined, undefined, true, priorForecast.revision.runId)), false);

    p.setTime(target.cycle.cutoffAt - 10_000);
    assert.ok(p.now() - pinned.decision.quote.observedAt > preMatchOddsFreshMs);
    await importPrice('1.85');
    assert.deepEqual(await p.a.query(tx => readOfficialFeaturedDecisions(tx, [revisionId], p.now()))
      .then(picks => picks.get(revisionId)), pinned.decision);
    assert.deepEqual((await p.a.query(tx => readOfficialBestPickFixtureHistory(tx, fixtureId)))
      .map(({ triggerKey }) => triggerKey), [published.refresh.id]);
    const cutoff = createCutoffLockingService({ database: p.a, queue: p.queue, policy: cutoffPolicy(), authority: cutoffAuthority(),
      featuredPicks: { extendedMarkets: true, officialPolicy: official.policy, oddsPermitted: official.oddsPermitted } });
    p.setTime(window.endKickoffExclusive + 1);
    const { operation } = await cutoff.close(p.target(target));
    assert.equal(operation.cycle.lockedSetId, revisionId);
    const frozen = await p.a.query(tx => readFrozenLocalFeaturedPicks(tx, [fixtureId])).then(picks => picks.get(fixtureId));
    assert.deepEqual(frozen, pinned.decision);
    // Emulate an earlier release's valid cutoff document with a stale-odds abstention.
    const { decision: { version, policy: oldPolicy } } = pinned;
    const decisionAt = operation.effectiveCloseAt - 1;
    const legacyDocument = { fixtureId, cycleId: target.cycle.id, revisionId, kickoffAt: pinned.kickoffAt, decisionAt,
      homeTeamId: target.fixture.homeTeamId, awayTeamId: target.fixture.awayTeamId,
      decision: { version, policy: oldPolicy, selectedAt: decisionAt, status: 'abstained', code: 'NO_ELIGIBLE_BEST_PICK', reason: 'no-verified-odds' } };
    const json = `JSON_EXTRACT(CONVERT(X'${Buffer.from(JSON.stringify(legacyDocument)).toString('hex')}' USING utf8mb4), '$')`;
    await p.instance.executeAdmin(`UPDATE PredictionCycleOperation SET featuredDecisionJson=${json},
      featuredDecisionIntegrity=SHA2(CAST(${json} AS CHAR CHARACTER SET utf8mb4), 256) WHERE id='${operation.id}'`);
    assert.deepEqual(await p.a.query(tx => readFrozenLocalFeaturedPicks(tx, [fixtureId])).then(picks => picks.get(fixtureId)),
      legacyDocument.decision, 'The old cutoff document remains available and unchanged.');
    const best = { date, matchWindow: '1', picks: 'best', priced: '1', sort: 'live-first', marketPick: 'total-goals:over-1.5' };
    const readBest = filters => feed.query({ ...best, ...filters }, { publishedForecasts: true });
    const locked = find((await readBest()).records);
    assert.equal(locked.featuredPrediction.odds, '1.4');
    assert.equal(locked.forecast.revisionId, revisionId);
    const lockedDetail = await detail.query(fixtureId);
    assert.deepEqual(lockedDetail.fixture.featuredPrediction, locked.featuredPrediction);
    assert.equal(lockedDetail.exactPicks.find(pick => pick.official)?.marketKey, pinned.decision.marketKey);

    const lifecycle = createScheduleLifecycleService({ database: p.a, cutoff, policy: lifecyclePolicy(), authority: lifecycleAuthority() });
    const replacementKickoff = target.cycle.kickoffAt + 86_400_000;
    p.setTime(p.now() + 1_000);
    await lifecycle.observe(lifecycleInput(target, p.now(), { kickoffAt: replacementKickoff }));
    const corrected = await p.a.query(tx => tx.footballFixture.findUnique({ where: { id: fixtureId }, select: { kickoff: true, activeCycleId: true } }));
    assert.deepEqual([corrected.kickoff.getTime(), corrected.activeCycleId], [replacementKickoff, target.cycle.id]);
    const correctedMatch = find((await readBest({ result: 'pending' })).records);
    assert.deepEqual([correctedMatch.kickoffAt, correctedMatch.cycleId, correctedMatch.forecast.revisionId, correctedMatch.featuredPrediction.odds],
      [target.cycle.kickoffAt, target.cycle.id, revisionId, '1.4']);
    assert.equal((await summary.query(best, { publishedForecasts: true })).performance.pending, 1);
    assert.equal((await readBest({ date: getReportingDate(replacementKickoff) })).total, 0);

    p.setTime(p.now() + 1_000);
    await lifecycle.observe(lifecycleInput(target, p.now(), { status: 'PST', kickoffAt: replacementKickoff }));
    p.setTime(p.now() + 1_000);
    await lifecycle.observe(lifecycleInput(target, p.now(), { kickoffAt: replacementKickoff }));
    const replacement = await p.a.query(tx => tx.footballFixture.findUnique({ where: { id: fixtureId }, select: { kickoff: true } }));
    assert.equal(replacement.kickoff.getTime(), replacementKickoff);
    const [voidRows, counts] = await Promise.all([readBest({ result: 'void' }), summary.query(best, { publishedForecasts: true })]);
    const original = find(voidRows.records);
    assert.deepEqual([original.kickoffAt, original.originalOccurrenceRevision, original.forecast.revisionId, original.featuredPrediction.odds,
      original.featuredPrediction.settlementStatus, original.score], [target.cycle.kickoffAt, revisionId, revisionId, '1.4', 'void', null]);
    assert.equal(counts.performance.void, 1);
    const report = await createPerformanceService({ database: p.a, clock, competitionIds: [39], providerOdds: true })
      .query(new URLSearchParams({ from: date, to: date, market: 'total-goals:over-1.5' }));
    assert.equal(report.official.void, counts.performance.void);
    assert.equal(report.official.total, counts.performance.total);
    assert.equal((await readBest({ date: getReportingDate(replacementKickoff) })).total, 0);
    const archivedDetail = await detail.query(fixtureId, selectRevision);
    assert.equal(archivedDetail.fixture.kickoffAt, replacementKickoff);
    assert.deepEqual(archivedDetail.selectedFeaturedPrediction,
      { kickoffAt: target.cycle.kickoffAt, revisionId, pick: original.featuredPrediction });
    const full = matchDetailResponseSchema.parse(gateDetailResponse(archivedDetail, { tier: 'full', signedIn: true }));
    assert.deepEqual(currentFeaturedOutcome(full), original.featuredPrediction);
    const free = matchDetailResponseSchema.parse(gateDetailResponse(archivedDetail, { tier: 'free', signedIn: false }));
    assert.equal(currentFeaturedOutcome(free), null);
    const noRights = createMatchDetailService({ database: p.a, clock, providerOdds: false });
    assert.equal((await noRights.query(fixtureId, selectRevision)).selectedFeaturedPrediction, undefined);
  }, { migrationTimeoutMs: 300_000 });
});

test('exhaustive predictions, current official pick, automatic legs and cutoff share the sealed exact identity', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const providerId = 3005, target = await p.setup(providerId);
    const official = { policy: defaultOfficialBestPickPolicy, oddsPermitted: () => true };
    const rates = { home: 1.4, away: 1.0 };
    const published = await publishLocalForecast(p, target, official, rates);
    assert.equal(published.refresh.outcome, 'published');
    await p.queue.acknowledge(target.lease);
    const providerTarget = await p.setup(3006);
    const providerFixtureId = providerTarget.fixture.id;
    providerTarget.input.candidate = historyCandidate({ snapshot: providerTarget.snapshot, model: modelVersion(),
      jobId: providerTarget.lease.jobId, source: 'api-football' });
    const providerForecast = await p.publisher.publish(providerTarget.input, providerTarget.lease);
    assert.equal(providerForecast.refresh.outcome, 'published');
    await p.queue.acknowledge(providerTarget.lease);
    const { fixture: { id }, cycle: { kickoffAt, cutoffAt } } = target, revisionId = published.revision.id;
    const readCurrent = () => p.a.query((tx) => readOfficialFeaturedDecisions(tx, [revisionId], p.now()).then((values) => values.get(revisionId)));
    assert.equal((await readCurrent()).code, 'NO_ELIGIBLE_BEST_PICK');

    const accountId = oddsHash('official-exhaustive-display');
    await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const date = getReportingDate(kickoffAt), clock = { now: p.now }, policy = oddsPolicy({ bookmakerScope: 'all' });
    const { adapter, state } = createSyntheticOddsAdapter(clock);
    state.bets = launchBetCatalog();
    const importer = createOddsImportService({ adapter: adapter.odds,
      store: createMysqlOddsStore(p.a, { onPreMatchReceipt: (tx, receipt) => appendOfficialBestPickForOdds(tx, receipt, official) }),
      clock, accountId: () => accountId, authority: oddsAuthority({ publicDisplay: true }, policy), bounds: () => oddsBounds(p.now()) });
    assert.equal((await importer.importCatalog(oddsRequest('bets', p.now(), { policy }))).status, 'complete');
    async function importPrices(at, odds, bttsOdds = '1.4643', bttsSelection = 'No') {
      p.setTime(at);
      state.rows = [rawOddsRow(providerId, kickoffAt, { bets: [
        ...(odds ? [{ id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 1.5', odd: odds }] }] : []),
        { id: 8, name: 'Both Teams Score', values: [{ value: bttsSelection, odd: bttsOdds }] },
      ] })];
      const result = await importer.importDate(oddsRequest('prices', p.now(), { date, policy }));
      assert.equal(result.outcomes.apply, 1);
    }
    const importProviderPrice = async (at, odd) => {
      p.setTime(at);
      state.rows = [rawOddsRow(3006, providerTarget.cycle.kickoffAt, { bets: [
        { id: 1, name: 'Match Winner', values: [{ value: 'Away', odd }] },
      ] })];
      assert.equal((await importer.importDate(oddsRequest('prices', p.now(), { date, policy }))).outcomes.apply, 1);
    };
    const originalFallbackAt = p.now() + 1_000;
    const staleAt = originalFallbackAt + preMatchOddsFreshMs + 1_000;
    assert.ok(staleAt < cutoffAt, 'The original offer will be stale at cutoff.');
    await importProviderPrice(originalFallbackAt, '14.00');
    const feeds = createMatchFeedService({ database: p.a, competitionIds: [39], clock, providerOdds: true });
    const details = createMatchDetailService({ database: p.a, clock, providerOdds: true });
    const summary = createMatchFeedSummaryService({ database: p.a, clock, competitionIds: [39], providerOdds: true });
    const cohort = createStoredSlipCohort({ database: () => p.a, competitionIds: () => [39], providerOdds: true });
    const readStagedCohort = (forecastRunId) => cohort({ date, status: 'scheduled' }, { featured: true, includeAdditionalFeaturedGoals: true,
      currentForecastsOnly: true, officialFeaturedOnly: true, automaticPage: { day: date }, forecastRunId }, clock);
    const search = (filters = {}) => feeds.query({ date, ...filters }, { publishedForecasts: true });
    const readPerformance = () => summary.query({ date }, { publishedForecasts: true }).then(({ performance }) => performance);
    const readFallback = () => p.a.query(tx => readPricedForecastFallbacks(tx, [providerFixtureId], p.now(), true)
      .then(picks => picks.get(providerFixtureId)));
    const readProviderHistory = () => details.query(providerFixtureId, new URLSearchParams({ revision: providerForecast.revision.id }));
    assert.equal(await readFallback(), undefined, 'A verified current quote cannot feature a provider forecast.');
    assert.equal((await search()).records.find(({ fixtureId }) => fixtureId === providerFixtureId).featuredPrediction, null);
    assert.equal((await details.query(providerFixtureId)).fixture.featuredPrediction, null);
    assert.ok((await readProviderHistory()).snapshot.markets.some(({ market }) => market.source === 'api-football'));
    p.setTime(staleAt);
    assert.ok(goalProbabilities(rates.home, rates.away)['both-teams-to-score'].yes < 0.5);
    await importPrices(p.now() + 1_000, null, '10.00', 'Yes');
    const excluded = await readCurrent();
    assert.deepEqual([excluded.status, excluded.reason], ['abstained', 'no-comparable-quote']);
    assert.deepEqual((await readStagedCohort()).records, [], 'the latest official abstention and the provider forecast are excluded before hydration');
    const personal = await cohort({ date, status: 'scheduled', market: 'both-teams-to-score', sort: 'live-first' }, {}, clock);
    assert.equal(personal.records.find(({ fixtureId }) => fixtureId === id)?.forecast.revisionId, revisionId);
    assert.deepEqual(personal.selectionPrices[id].map(({ selection, price }) => [selection, Number(price)]), [['yes', 10]]);

    await importPrices(p.now() + 1_000, '1.01', '1.10');
    const boundary = await readCurrent();
    assert.equal(boundary.status, 'priced');
    assert.deepEqual([boundary.marketKey, boundary.selection, boundary.quote.decimal], ['goal:full-time:btts', 'no', '1.1']);

    await importPrices(p.now() + 1_000, '1.01', '1.09');
    const lowPrice = await readCurrent();
    assert.deepEqual([lowPrice.version, lowPrice.status, lowPrice.quote.decimal], ['local-featured-pre-match-v9', 'priced', '1.01']);
    assert.ok(lowPrice.probability > boundary.probability, 'The preferred 1.10 quote takes priority over a higher probability below that price.');
    const lowPriceFixture = (await search()).records.find(({ fixtureId }) => fixtureId === id);
    const featured = lowPriceFixture.featuredPrediction;
    assert.deepEqual([featured.pricedFallback, featured.selection, featured.odds, featured.confidence], [undefined, 'over', '1.01', 77]);
    const lowPriceLegs = await p.a.transaction(tx => readFeaturedSlipSelections(tx, [lowPriceFixture], p.now(), undefined, true));
    assert.deepEqual(lowPriceLegs.map(({ selection, odds }) => [selection, odds]), [['over-1.5', '1.01']]);
    assert.equal(await p.a.transaction(tx => verifyFeaturedSlipOffers(tx, lowPriceLegs, p.now())), true);
    const stagedCohort = await readStagedCohort(target.selected.selected.runId);
    assert.deepEqual(stagedCohort.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.deepEqual(stagedCohort.featuredSelections, lowPriceLegs);
    assert.equal(await p.a.transaction(tx => verifyFeaturedSlipOffers(tx, stagedCohort.featuredSelections, p.now(), undefined, undefined, true)), true);
    const coverage = await readPerformance();
    assert.deepEqual([coverage.pricedFallbacks, coverage.provisional, coverage.pending, coverage.won, coverage.lost], [0, 1, 1, 0, 0]);
    assert.equal(coverage.unavailable, coverage.total - 1);
    const bestScope = { publishedForecasts: true, predictedMatchesOnly: true };
    const bestQuery = { date, picks: 'best', priced: '1' };
    const [bestOpen, bestOpenSummary, pendingOpen] = await Promise.all([
      feeds.query(bestQuery, bestScope), summary.query(bestQuery, bestScope), feeds.query({ ...bestQuery, result: 'pending' }, bestScope),
    ]);
    assert.deepEqual(bestOpen.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.deepEqual(bestOpenSummary.performance,
      { total: 1, won: 0, lost: 0, pending: 1, void: 0, cancelled: 0, unavailable: 0, provisional: 1 });
    assert.equal(pendingOpen.total, bestOpenSummary.performance.pending);
    assert.deepEqual(pendingOpen.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.ok(date > getReportingDate(p.now()));
    const mixedQuery = { date, includeScheduled: '1' };
    const mixed = await feeds.query(mixedQuery, bestScope);
    assert.equal(mixed.state, 'ready');
    assert.equal(mixed.total, mixed.coverage.knownFixtures);
    assert.ok(mixed.records.some(record => record.forecast === null));
    assert.deepEqual(mixed.records.find(record => record.fixtureId === id)?.featuredPrediction, bestOpen.records[0].featuredPrediction);
    const unpriced = mixed.records.find(record => record.fixtureId === providerFixtureId);
    assert.ok(unpriced?.forecast?.markets.length);
    assert.equal(unpriced.featuredPrediction, undefined);
    const gated = matchFeedResponseSchema.parse(gateFeedResponse(mixed, { tier: 'free', signedIn: false }));
    assert.equal(gated.records.find(record => record.fixtureId === id)?.featuredPrediction, null);
    assert.equal(gated.records.find(record => record.fixtureId === providerFixtureId)?.forecast?.gated, true);
    assert.ok(gated.records.some(record => record.forecast === null));
    assert.deepEqual((await summary.query(mixedQuery, bestScope)).performance, bestOpenSummary.performance);
    assert.equal(mixed.performanceScope, bestOpenSummary.performanceScope);
    const continued = await feeds.queryWindow({ ...mixedQuery, pageSize: '1' }, 2, bestScope);
    assert.equal(continued.length, 2);
    assert.ok(continued.every(page => page.total === mixed.total));
    assert.notEqual(continued[0].records[0].fixtureId, continued[1].records[0].fixtureId);
    assert.equal(new URL(continued[0].links.next, 'https://example.test').searchParams.get('includeScheduled'), '1');
    assert.equal((await feeds.query({ ...mixedQuery, result: 'pending' }, bestScope)).total, pendingOpen.total);
    const wide = { date, picks: 'forecast' };
    const expandedLocal = await feeds.query(wide, bestScope);
    assert.deepEqual(expandedLocal.records.map(({ fixtureId }) => fixtureId), [id], 'The provider forecast is never included.');
    assert.deepEqual(expandedLocal.records[0].featuredPrediction, bestOpen.records[0].featuredPrediction);
    assert.equal(expandedLocal.records[0].filteredPrediction, undefined);
    assert.deepEqual((await summary.query(wide, bestScope)).performance, bestOpenSummary.performance);
    const currentOnly = await feeds.query({ date, picks: 'only' }, { publishedForecasts: true, predictedMatchesOnly: true });
    assert.deepEqual(currentOnly.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.deepEqual([currentOnly.coverage.matchingWithMarket, currentOnly.coverage.matchingWithPerformancePick], [1, 1]);

    await importPrices(p.now() + 1_000, '1.67');
    const current = await readCurrent();
    assert.equal(current.status, 'priced', current.reason);
    assert.equal(current.marketKey, 'goal:full-time:totals:total:1.5:binary');
    assert.equal(current.selection, 'over');
    assert.equal(current.quote.decimal, '1.67');
    assert.equal(current.confidence, 77);

    const feed = await search();
    const fixture = feed.records.find(({ fixtureId }) => fixtureId === id);
    assert.deepEqual([fixture.featuredPrediction.key, fixture.featuredPrediction.selection, fixture.featuredPrediction.probability],
      [current.marketKey, current.selection, current.probability]);
    const provisional = await readPerformance();
    assert.deepEqual([provisional.provisional, provisional.pricedFallbacks, provisional.pending], [1, 0, 1]);
    for (const filters of [{ picks: 'only' }, { result: 'won', page: '2', pageSize: '1' }, { status: 'scheduled' }]) {
      assert.equal((await summary.query({ date, ...filters }, { publishedForecasts: true })).performance.provisional, 1);
    }
    assert.equal((await summary.query({ date, status: 'finished' }, { publishedForecasts: true })).performance.provisional, 0);
    assert.equal((await summary.query({ date, country: 'France' }, { publishedForecasts: true })).performance.provisional, 0);
    const setWithdrawal = (withdrawnAt) => p.a.query(tx => tx.fixtureOddsState.update({ where: { fixtureId: id }, data: { withdrawnAt } }));
    await setWithdrawal(new Date(p.now()));
    try {
      assert.equal((await readPerformance()).provisional, 0);
      assert.equal((await search()).records.find(({ fixtureId }) => fixtureId === id).featuredPrediction, null);
    } finally {
      await setWithdrawal(null);
    }
    const slips = await p.a.query(tx => readFeaturedSlipSelections(tx, [fixture], p.now(), undefined, true));
    assert.deepEqual(slips.map(({ family, selection, probability, odds }) => [family, selection, probability, odds]),
      [['total-goals', 'over-1.5', current.probability, '1.67']]);
    const exactOfficial = { ...bestQuery, marketPick: 'total-goals:over-1.5', odds: '1.67-1.67', confidence: '77', sort: 'probability' };
    const [officialRows, officialSummary, otherOutcome, otherSummary] = await Promise.all([
      feeds.query({ ...exactOfficial, result: 'pending' }, bestScope), summary.query(exactOfficial, bestScope),
      feeds.query({ ...bestQuery, marketPick: 'both-teams-to-score:no' }, bestScope),
      summary.query({ ...bestQuery, marketPick: 'both-teams-to-score:no' }, bestScope),
    ]);
    assert.deepEqual(officialRows.records.map(({ fixtureId, featuredPrediction }) => [fixtureId, featuredPrediction.selection,
      featuredPrediction.odds]), [[id, 'over', '1.67']]);
    assert.equal(officialSummary.performance.pending, 1);
    assert.equal(otherOutcome.total, 0, 'A different priced forecast cannot qualify a fixture in official Best Pick mode.');
    assert.equal(otherSummary.performance.total, 0);
    const autoBtts = (await search({ marketAuto: 'both-teams-to-score' })).records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.deepEqual([autoBtts.selection, autoBtts.odds, autoBtts.confidence], ['no', '1.4643', 77]);
    assert.equal((await search({ marketAuto: 'match-result' })).total, 0, 'Unpriced outcomes cannot win Automatic.');
    const browse = { publishedForecasts: true, browseFixtures: true };
    const browseParams = { date, marketAuto: 'match-result' };
    const browseResult = await feeds.query(browseParams, browse);
    const browsePick = browseResult.records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.ok(browsePick, 'Matches can browse the same unpriced Automatic forecast.');
    assert.equal(browsePick.odds, null);
    assert.equal((await summary.query(browseParams, browse)).performanceScope, browseResult.performanceScope);
    assert.equal((await search({ marketAuto: 'both-teams-to-score', prob: '60-100' })).total, 0,
      'The quoted No is below the requested probability floor.');
    const ranged = (await search({ marketAuto: 'total-goals,both-teams-to-score', odds: '1.40-1.50' })).records
      .find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.deepEqual([ranged.selection, ranged.odds], ['no', '1.4643'], 'Filter exact bookmaker offers before choosing the highest-ranked pick.');
    const manual = (await search({ marketPick: 'both-teams-to-score:yes' })).records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.deepEqual([manual.selection, manual.odds], ['yes', null]);
    const pricedMarket = { date, picks: 'all', marketPick: 'both-teams-to-score:yes', priced: '1' };
    const [unpricedList, unpricedCounts] = await Promise.all([
      feeds.query(pricedMarket, bestScope), summary.query(pricedMarket, bestScope),
    ]);
    assert.equal(unpricedList.total, 0);
    assert.equal(unpricedCounts.total, 0);
    assert.equal(unpricedCounts.performance.provisional, 0);
    const manualAll = (await search({ marketAll: 'both-teams-to-score' })).records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    const manualNo = (await search({ marketPick: 'both-teams-to-score:no' })).records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.equal(manualAll.selection, 'no');
    assert.deepEqual(manualAll, manualNo);
    const listOnly = createMatchFeedService({ database: p.a, competitionIds: [39], clock, providerOdds: true, includePerformance: false });
    const listed = await listOnly.query({ date, marketAll: 'both-teams-to-score' }, { publishedForecasts: true, predictedMatchesOnly: true });
    assert.equal(listed.total, 1);
    assert.equal(listed.coverage.matchingWithPerformancePick, listed.total);
    assert.deepEqual(listed.records[0].filteredPrediction, manualAll);

    await importPrices(cutoffAt - 5_000, '1.56', '1.4743');
    await importProviderPrice(cutoffAt - 4_000, '14.00');
    await importPrices(cutoffAt, '1.81', '1.8612');
    const atCutoff = await readPerformance();
    assert.deepEqual([atCutoff.pending, atCutoff.provisional], [0, 0]);
    const cutoff = createCutoffLockingService({ database: p.a, queue: p.queue, policy: cutoffPolicy(), authority: cutoffAuthority(),
      featuredPicks: { extendedMarkets: true, officialPolicy: official.policy, oddsPermitted: official.oddsPermitted } });
    const close = () => cutoff.close(p.target(target));
    const [closed, repeated] = await Promise.all([close(), close()]);
    assert.deepEqual(repeated, closed);
    const readFrozen = () => p.a.query(tx => readFrozenLocalFeaturedPicks(tx, [id]).then((values) => values.get(id)));
    const frozen = await readFrozen();
    assert.equal(frozen.selectedAt, cutoffAt - 1);
    assert.equal(frozen.quote.decimal, '1.56');
    assert.equal(frozen.probability, current.probability);
    assert.equal(frozen.modelVersion, current.modelVersion);
    await cutoff.close(p.target(providerTarget));
    await importProviderPrice(cutoffAt + 1_000, '6.1');
    assert.equal(await readFallback(), undefined, 'A verified archived quote cannot feature a locked provider forecast.');
    assert.equal((await readPerformance()).pricedFallbacks, 0);
    await importPrices(cutoffAt + 2_000, '1.91');
    assert.deepEqual(await readFrozen(), frozen);
    const audit = await p.a.query(tx => readOfficialBestPickFixtureHistory(tx, id));
    assert.deepEqual(audit.map(({ decision }) => decision.status === 'priced' ? decision.quote.decimal : decision.code),
      ['1.56', '1.67', '1.01', '1.1', 'NO_ELIGIBLE_BEST_PICK', 'NO_ELIGIBLE_BEST_PICK']);
    const pending = await readPerformance();
    assert.deepEqual([pending.won, pending.lost, pending.pending, pending.provisional], [0, 0, 1, 0]);
    assert.deepEqual((await feeds.query({ ...bestQuery, result: 'pending' }, bestScope)).records.map(({ fixtureId }) => fixtureId), [id]);

    const lifecycle = createScheduleLifecycleService({ database: p.a, cutoff, policy: lifecyclePolicy(), authority: lifecycleAuthority() });
    const results = createMysqlResultSyncStore({ database: p.a, accountId, lifecycle });
    for (const [status, elapsed] of [['1H', 30_000], ['FT', 7_200_000]]) {
      p.setTime(kickoffAt + elapsed);
      const goals = { home: 2, away: 0 };
      const observation = parseLifecycleInput(lifecycleInput(target, p.now(), { status, actualStartedAt: kickoffAt,
        raw: { goals, ...(status === 'FT' ? { score: { fulltime: goals } } : {}) } }));
      const lease = await results.acquire(oddsHash(`official-price-result-owner:${status}`), 30_000);
      assert.ok(lease);
      const fallbackResult = parseLifecycleInput(lifecycleInput(providerTarget, p.now(), { status, actualStartedAt: kickoffAt,
        raw: { goals, ...(status === 'FT' ? { score: { fulltime: goals } } : {}) } }));
      const batch = { id: oddsHash(`official-price-result:${status}`), accountId, policyHash: oddsHash('official-price-results'),
        receivedAt: p.now(), channel: 'ids', date: null, requestedIds: [providerId, 3006], observations: [observation, fallbackResult], error: null, requestsDispatched: 1 };
      try { await results.save(lease, batch); await results.apply(lease, batch); } finally { await results.release(lease); }
      const [feed, detail, history] = await Promise.all([search(), details.query(providerFixtureId), readProviderHistory()]);
      const providerRecord = feed.records.find(record => record.fixtureId === providerFixtureId);
      assert.equal(providerRecord.featuredPrediction, null);
      assert.equal(detail.fixture.featuredPrediction, null);
      assert.ok(history.snapshot.markets.some(({ market }) => market.source === 'api-football'));
    }
    const settled = await readPerformance();
    assert.deepEqual([settled.won, settled.lost, settled.pending], [1, 0, 0], 'Only the frozen Over 1.5 counts after 2–0, even though BTTS Yes lost.');
    assert.equal(settled.pricedFallbacks, 0);
    const expanded = { date, picks: 'all', marketPick: 'both-teams-to-score:yes' };
    const [filteredCards, officialWins, officialLosses, filteredList] = await Promise.all([
      summary.query(expanded, bestScope),
      feeds.query({ ...expanded, result: 'won' }, bestScope),
      feeds.query({ ...expanded, result: 'lost' }, bestScope),
      feeds.query(expanded, bestScope),
    ]);
    assert.equal(filteredCards.performance.won, 1);
    assert.equal(filteredCards.performance.lost, 0);
    assert.deepEqual(officialWins.records.map(({ fixtureId, featuredPrediction }) =>
      [fixtureId, featuredPrediction?.key, featuredPrediction?.selection, featuredPrediction?.settlementStatus]),
    [[id, frozen.marketKey, frozen.selection, 'correct']]);
    assert.deepEqual(filteredList.records.map(({ fixtureId, filteredPrediction }) => [fixtureId, filteredPrediction?.settlementStatus]), [[id, 'incorrect']]);
    assert.equal(officialLosses.total, 0);
    const [rankedOnly, rankedSummary] = await Promise.all([
      feeds.query({ date, picks: 'only' }, { publishedForecasts: true, predictedMatchesOnly: true }),
      summary.query({ date, picks: 'only' }, { publishedForecasts: true }),
    ]);
    assert.deepEqual(rankedOnly.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.deepEqual([rankedOnly.coverage.matchingWithMarket, rankedOnly.coverage.matchingWithPerformancePick], [1, 1]);
    assert.equal(rankedSummary.total, rankedOnly.total);
    assert.deepEqual([rankedSummary.performance.pricedFallbacks, rankedSummary.performance.won,
      rankedSummary.performance.lost, rankedSummary.performance.unavailable], [0, 1, 0, 0]);
    const archivedAuto = (await search({ marketAuto: 'both-teams-to-score' })).records.find(({ fixtureId }) => fixtureId === id)?.filteredPrediction;
    assert.deepEqual([archivedAuto.selection, archivedAuto.odds, archivedAuto.settlementStatus], ['no', '1.4743', 'correct']);
    assert.deepEqual(await readFrozen(), frozen);

    const { _max } = await p.a.query((tx) => tx.providerOddsSnapshot.aggregate({
      where: { fixtureId: id }, _max: { retainUntil: true },
    }));
    p.setTime(_max.retainUntil.getTime() + 1000);
    const expired = await p.a.transaction((tx) => storedClosingBookmakerQuoteCohort(tx, [{ fixtureId: id, kickoffAt }], p.now()));
    assert.equal(expired.has(id), false);
    const anyWithOdds = { ...bestQuery, picks: 'all' };
    const [retainedBest, retainedAll, retainedCounts] = await Promise.all([
      feeds.query(bestQuery, bestScope), feeds.query(anyWithOdds, bestScope), summary.query(anyWithOdds, bestScope),
    ]);
    assert.deepEqual(retainedBest.records.map(({ fixtureId }) => fixtureId), [id]);
    assert.ok(retainedAll.records.some(({ fixtureId }) => fixtureId === id));
    assert.equal(retainedCounts.total, retainedAll.total);
    assert.equal(retainedCounts.performance.won, 1);
  }, { migrationTimeoutMs: 300_000 });
});

test('Matches and Match Details preserve one exact Local Engine featured quote and settle its locked selection', { timeout: 480_000 }, async (t) => {
  await withPredictionPipeline(t, async (p) => {
    const providerId = 3005, target = await p.setup(providerId);
    const published = await publishLocalForecast(p, target);
    assert.equal(published.refresh.outcome, 'published');
    await p.queue.acknowledge(target.lease);
    const canceledTarget = await p.setup(3006);
    const canceledForecast = await publishLocalForecast(p, canceledTarget);
    assert.equal(canceledForecast.refresh.outcome, 'published');
    await p.queue.acknowledge(canceledTarget.lease);
    const { fixture: { id }, cycle: { kickoffAt } } = target, date = getReportingDate(kickoffAt);
    const accountId = oddsHash('local-featured-display');
    await p.a.query((tx) => tx.apiQuotaAccount.create({ data: { id: accountId } }));
    const clock = { now: p.now }, policy = oddsPolicy({ bookmakerScope: 'all' });
    const { adapter, state } = createSyntheticOddsAdapter(clock);
    state.bets = [...launchBetCatalog(), { id: 16, name: 'Total - Home' }, { id: 17, name: 'Total - Away' }];
    const importer = createOddsImportService({ adapter: adapter.odds, store: createMysqlOddsStore(p.a), clock, accountId: () => accountId,
      authority: oddsAuthority({ publicDisplay: true }, policy), bounds: () => oddsBounds(p.now()) });
    assert.equal((await importer.importCatalog(oddsRequest('bets', p.now(), { policy }))).status, 'complete');
    const book = (bookmakerId, bookmakerName, id, name, value, odd) =>
      rawOddsRow(providerId, kickoffAt, { bookmakerId, bookmakerName, bets: [{ id, name, values: [{ value, odd }] }] }).bookmakers[0];
    async function store(bookmakers) {
      p.setTime(p.now() + 1000);
      state.rows = [{ ...rawOddsRow(providerId, kickoffAt), bookmakers }];
      const result = await importer.importDate(oddsRequest('prices', p.now(), { date, policy }));
      assert.equal(result.outcomes.apply, 1);
      return p.now();
    }
    const preferredBooks = [
      book(8, 'Primary synthetic book', 16, 'Total - Home', 'Under 4.5', '1.15'),
      book(6, 'Other synthetic book', 16, 'Total - Home', 'Under 4.5', '1.1543'),
      book(7, 'Different side synthetic book', 17, 'Total - Away', 'Under 0.5', '7.00'),
    ];
    const { hourAt: publicationSlot } = bestSlipPublicationHour(kickoffAt - 3_600_000);
    p.setTime(publicationSlot - 300_000);
    const candidates = createSlipOddsRefreshCandidates({ database: p.a, competitionIds: [39], policy, now: p.now });
    assert.deepEqual(await candidates(publicationSlot + 86_400_000, 12), []);
    assert.deepEqual((await candidates(publicationSlot, 12)).map(({ fixtureId }) => fixtureId).sort(), [3005, 3006]);
    const empty = await importer.importFixture({ ...oddsRequest('prices', publicationSlot,
      { date, policy, id: oddsHash('empty-targeted-featured-odds') }), fixtureId: 3006 });
    assert.equal(empty.status, 'complete');
    assert.deepEqual(await candidates(publicationSlot, 1), [{ fixtureId: providerId, date }]);
    assert.deepEqual(await candidates(publicationSlot, 12), [{ fixtureId: providerId, date }, { fixtureId: 3006, date }]);
    const observedAt = await store(preferredBooks);
    assert.deepEqual(await candidates(publicationSlot, 12), [{ fixtureId: 3006, date }]);
    const readFeed = (providerOdds = true, database = p.a, filters = {}) => createMatchFeedService({ database, competitionIds: [39], clock, providerOdds })
      .query({ date, ...filters }, { publishedForecasts: true });
    const readDetail = (providerOdds = true, database = p.a, parameters) => createMatchDetailService({ database, clock, providerOdds }).query(id, parameters);
    const record = (feed) => feed.records.find(({ fixtureId }) => fixtureId === id);
    const [feed, detail] = await Promise.all([readFeed(), readDetail()]);
    const pick = record(feed).featuredPrediction;
    assert.deepEqual([pick.key, pick.selection, pick.odds], ['goal:full-time:totals:home:4.5:binary', 'under', '1.1543']);
    assert.equal(pick.pricedFallback, true);
    assert.deepEqual(pick.featuredQuote, { bookmakerId: 6, bookmakerName: 'Other synthetic book', betId: 16, betName: 'Total - Home',
      providerSelection: 'Under 4.5', decimal: '1.1543', observedAt, checkedAt: observedAt, providerUpdatedAt: null });
    assert.deepEqual(pick, detail.fixture.featuredPrediction);
    const full = { tier: 'full', signedIn: true }, free = { tier: 'free', signedIn: false };
    assert.deepEqual(currentFeaturedOutcome(matchDetailResponseSchema.parse(gateDetailResponse(detail, full))), pick);
    assert.equal(record(matchFeedResponseSchema.parse(gateFeedResponse(feed, free))).featuredPrediction, null);
    assert.equal(matchDetailResponseSchema.parse(gateDetailResponse(detail, free)).fixture.featuredPrediction, null);
    const noRights = record(await readFeed(false));
    assert.equal(noRights.featuredPrediction, null);
    assert.equal(noRights.forecast.revisionId, published.revision.id);
    assert.equal((await readDetail(false)).fixture.featuredPrediction, null);
    const unavailableQuotes = { query: p.a.query, transaction(operation, options) {
      if (options?.timeout === 5000) return Promise.reject(new Error('Synthetic current quotes timeout'));
      return p.a.transaction(operation, options);
    } };
    const noQuotes = record(await readFeed(true, unavailableQuotes)).featuredPrediction;
    assert.equal(noQuotes, null);
    assert.deepEqual((await readDetail(true, unavailableQuotes)).fixture.featuredPrediction, noQuotes);

    const newRungAt = await store([book(7, 'Synthetic away book', 17, 'Total - Away', 'Under 1.5', '1.6001')]);
    const [lowerRungFeed, lowerRungDetail] = await Promise.all([readFeed(), readDetail()]);
    const lowerRung = record(lowerRungFeed).featuredPrediction;
    assert.deepEqual([lowerRung.key, lowerRung.selection, lowerRung.odds], ['goal:full-time:totals:away:1.5:binary', 'under', '1.6001']);
    assert.ok(lowerRung.probability >= 0.65 && lowerRung.probability < 0.70);
    assert.equal(lowerRung.featuredQuote.checkedAt, newRungAt);
    assert.deepEqual(currentFeaturedOutcome(gateDetailResponse(lowerRungDetail, full)), lowerRung);

    await store([book(8, 'Primary synthetic book', 16, 'Total - Home', 'Under 4.5', '1.0999')]);
    const [fallbackFeed, fallbackDetail] = await Promise.all([readFeed(), readDetail()]);
    const fallback = record(fallbackFeed).featuredPrediction;
    assert.equal(fallback.pricedFallback, true);
    assert.equal(fallback.odds, '1.0999');
    const displayed = matchDetailResponseSchema.parse(gateDetailResponse(fallbackDetail, full));
    assert.deepEqual(currentFeaturedOutcome(displayed), fallback);
    assert.equal(displayed.snapshot.revisionId, published.revision.id);
    assert.ok(displayed.extendedMarkets.markets.some(({ key }) => key === pick.key));

    const { cutoffAt } = target.cycle;
    p.setTime(cutoffAt - 10_000);
    const frozenQuoteAt = await store([
      book(8, 'Primary synthetic book', 16, 'Total - Home', 'Under 4.5', '1.1501'),
      book(6, 'Other synthetic book', 16, 'Total - Home', 'Under 4.5', '1.1546'),
    ]);
    p.setTime(cutoffAt - 1000);
    const atCutoffQuote = await store([book(8, 'At-lock synthetic book', 16, 'Total - Home', 'Under 4.5', '1.4044')]);
    assert.equal(atCutoffQuote, cutoffAt);
    const cutoff = createCutoffLockingService({ database: p.a, queue: p.queue, policy: cutoffPolicy(), authority: cutoffAuthority(),
      featuredPicks: { extendedMarkets: true, oddsPermitted: () => true } });
    const closed = await cutoff.close(p.target(target));
    assert.equal(closed.operation.effectiveCloseAt, cutoffAt);
    const sealed = () => p.a.query((tx) => readFrozenLocalFeaturedPicks(tx, [id])).then((result) => result.get(id));
    const decision = await sealed();
    assert.equal(decision.quote.observedAt, frozenQuoteAt);
    assert.equal(decision.quote.checkedAt, frozenQuoteAt);
    assert.equal(decision.quote.decimal, '1.1546');
    assert.ok(decision.quote.snapshotId && decision.quote.receiptId);
    const [lockedFeed, lockedDetail] = await Promise.all([readFeed(), readDetail()]);
    assert.equal(lockedDetail.snapshot.applicability, 'locked');
    const locked = record(lockedFeed).featuredPrediction;
    assert.equal(record(lockedFeed).featuredDecisionFrozen, true);
    assert.equal(lockedDetail.fixture.featuredDecisionFrozen, true);
    assert.equal(locked.odds, '1.1546');
    assert.deepEqual(currentFeaturedOutcome(gateDetailResponse(lockedDetail, full)), locked);
    const lockedWithoutOdds = record(await readFeed(false)).featuredPrediction;
    assert.equal(lockedWithoutOdds, null);
    assert.deepEqual((await readDetail(false)).fixture.featuredPrediction, lockedWithoutOdds);
    await store([book(8, 'After-lock synthetic book', 16, 'Total - Home', 'Under 4.5', '1.5099')]);
    assert.deepEqual(await cutoff.close(p.target(target)), closed);
    assert.deepEqual(await sealed(), decision);

    const lifecycle = createScheduleLifecycleService({ database: p.a, cutoff, policy: lifecyclePolicy(), authority: lifecycleAuthority() });
    const resultStore = createMysqlResultSyncStore({ database: p.a, accountId, lifecycle });
    await cutoff.close(p.target(canceledTarget));
    await lifecycle.observe(lifecycleInput(canceledTarget, p.now(), { status: 'CANC', actualStartedAt: null }));
    const canceledCard = (await readFeed()).records.find(({ fixtureId }) => fixtureId === canceledTarget.fixture.id);
    const canceledDetail = await createMatchDetailService({ database: p.a, clock, providerOdds: true }).query(canceledTarget.fixture.id);
    assert.deepEqual([canceledCard.status, canceledCard.featuredDecisionFrozen, canceledCard.featuredPrediction], ['canceled', true, null]);
    assert.deepEqual(canceledCard.featuredPrediction, canceledDetail.fixture.featuredPrediction);
    for (const [status, expected, elapsed] of [['1H', 'live', 30_000], ['FT', 'finished-regulation', 7_200_000]]) {
      p.setTime(kickoffAt + elapsed);
      const raw = { goals: { home: 5, away: 0 }, ...(status === 'FT' ? { score: { fulltime: { home: 5, away: 0 } } } : {}) };
      const observation = parseLifecycleInput(lifecycleInput(target, p.now(), { status, actualStartedAt: kickoffAt, raw }));
      const lease = await resultStore.acquire(oddsHash(`featured-display-owner:${status}`), 30_000);
      assert.ok(lease);
      const batch = { id: oddsHash(`featured-display-result:${status}`), accountId, policyHash: oddsHash('featured-display-results'),
        receivedAt: p.now(), channel: 'ids', date: null, requestedIds: [providerId], observations: [observation], error: null, requestsDispatched: 1 };
      try { await resultStore.save(lease, batch); await resultStore.apply(lease, batch); } finally { await resultStore.release(lease); }
      const [pastFeed, pastDetail] = await Promise.all([readFeed(), readDetail()]);
      assert.equal(record(pastFeed).status, expected);
      assert.equal(record(pastFeed).featuredDecisionFrozen, true);
      const expectedPick = status === 'FT' ? { ...locked, settlementStatus: 'incorrect' } : locked;
      assert.deepEqual(record(pastFeed).featuredPrediction, expectedPick);
      assert.deepEqual(currentFeaturedOutcome(gateDetailResponse(pastDetail, full)), expectedPick);
      assert.equal(featuredFamily(gateDetailResponse(pastDetail, full)), 'total-goals');
      assert.equal(pastDetail.snapshot.revisionId, published.revision.id);
      assert.ok(pastDetail.extendedMarkets.markets.some(({ key }) => key === pick.key));
    }
    const [wins, losses] = await Promise.all([readFeed(true, p.a, { result: 'won' }), readFeed(true, p.a, { result: 'lost' })]);
    assert.equal(record(wins), undefined);
    assert.equal(record(losses), undefined, 'The legacy featured pick settles in the match view but has no official decision for the summary.');
    assert.equal(losses.total, 0);
    assert.equal(wins.total, 0);
    const explicit = await readDetail(true, p.a, new URLSearchParams({ revision: published.revision.id }));
    assert.equal(explicit.fixture.featuredPrediction, undefined);
    assert.equal(explicit.snapshot.revisionId, published.revision.id);
    const matchResult = displayed.snapshot.markets.find(({ market }) => market.family === 'match-result').market;
    const named = await readFeed(true, p.a, { marketPick: `match-result:${matchResult.selection}` });
    assert.equal(record(named).featuredPrediction, undefined);
    assert.equal(record(named).filteredPrediction.selection, matchResult.selection);
  }, { migrationTimeoutMs: 300_000 });
});
