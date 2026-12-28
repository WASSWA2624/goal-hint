import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublicationDeadline } from '../src/domain/calendar.ts';
import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, goalDefinitionsForLocalFirstProfile, LOCAL_FIRST_SCORE_GOAL_EVALUATION_PROFILE, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE } from '../src/domain/goal-market-definitions.ts';
import { COMPLETE_LOCAL_FIRST_MARKET_REGISTRY_VERSION, SCORE_LOCAL_FIRST_MARKET_REGISTRY_VERSION, SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION } from '../src/domain/market-registry.ts';
import { marketRules, validateMarketSnapshot } from '../src/domain/markets.ts';
import { predictionPickCatalogue, regulationBinaryGoalLines, supportedPredictionPicks } from '../src/domain/prediction-pick-catalogue.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { buildEvidenceSnapshot } from '../src/server/evidence/evidence-snapshot.ts';
import { COMPLETE_LOCAL_FIRST_FORECAST_CASCADE, SCORE_LOCAL_FIRST_FORECAST_CASCADE, SUPPORTED_REGULATION_FORECAST_CASCADE } from '../src/server/fallback/fallback-contract.ts';
import { goalProbabilities, localGoalModelVersion } from '../src/server/intelligence/local-goals-model.ts';
import { buildForecastDecision, buildLocalFirstForecastDecision, forecastDecisionSchema, unavailableForecastMarkets } from '../src/server/predictions/forecast-decision.ts';
import { fixturePickRowsFromDecision, predictionEvidenceConfidence } from '../src/server/predictions/fixture-pick-store.ts';
import { prepareGoalMarketExtension } from '../src/server/predictions/goal-market-store.ts';
import { evidenceAuthority, evidenceContext, evidenceHash, evidencePolicy, evidenceSource } from './helpers/evidence-fixtures.mjs';
import { historyCandidate } from './helpers/prediction-history-fixtures.mjs';
import { emptyCandidate } from './helpers/publication-fixtures.mjs';

const context = evidenceContext(undefined, { cycleId: '30000000-0000-4000-8000-000000000001', runId: '30000000-0000-4000-8000-000000000002' });
const snapshot = buildEvidenceSnapshot({ context, policy: evidencePolicy(), sources: [evidenceSource(context)] }, evidenceAuthority());
const input = (candidate = historyCandidate({ snapshot, source: 'api-football' })) => ({ candidate, snapshot,
  scheduleVersion: 2, evidenceSnapshotId: evidenceHash('sealed-test-snapshot-record'), generationCompletedAt: context.analysisAt + 2_500,
  publicationCutoffAt: getPublicationDeadline(context.kickoffAt) });

test('private receipt binds partial results, transparent support and a ranked pick to canonical market parameters', () => {
  const source = input(), win = source.candidate.markets['match-result'].market;
  const selected = { family: win.family, selection: 'draw', source: win.source, probability: win.probabilities.draw,
    confidence: 'limited', quote: null };
  const decision = buildForecastDecision({ ...source, candidate: { ...source.candidate, audit: { ...source.candidate.audit, recommendation: { selected } } } });
  const result = decision.markets.find(row => row.marketKey === 'goal:full-time:result');
  const unavailable = unavailableForecastMarkets(decision);
  assert.equal(decision.markets.length, 2, 'a supported result and its coherent double-chance survive independent unavailable families');
  assert.equal(result.definition.period, 'full-time');
  assert.equal(result.provenance.modelVersion, 'synthetic-provider-v1');
  assert.equal(result.confidence.status, 'provider-unqualified');
  assert.equal(decision.status, 'estimated');
  assert.equal(decision.evidenceHash, snapshot.hash);
  assert.equal(result.recommendation.selection, 'home');
  assert.deepEqual(decision.topPick, { marketKey: result.marketKey, selection: 'draw', canonicalSelection: 'draw',
    winProbability: win.probabilities.draw, source: 'api-football', confidence: 'limited' });
  assert.ok(unavailable.some(row => row.family === 'total-goals' && row.status === 'unavailable'));
  assert.ok(unavailable.some(row => row.family === 'correct-score' && row.reason === 'no-qualified-goal-model'));
  assert.ok(unavailable.every(row => !Object.hasOwn(row, 'selections')));
  assert.ok(forecastDecisionSchema.safeParse(decision).success);
});

test('abstention keeps only reasons, and late or malformed market content cannot acquire a valid seal', () => {
  const source = input(), abstained = buildForecastDecision({ ...source, candidate: emptyCandidate(source.candidate) });
  assert.equal(abstained.status, 'abstained');
  assert.equal(abstained.topPick, null);
  assert.equal(abstained.markets.length, 0);
  assert.ok(unavailableForecastMarkets(abstained).length > 250);
  assert.ok(Buffer.byteLength(JSON.stringify(abstained), 'utf8') < 24_000, 'repeat unavailable reasons are stored only once per family and period');
  assert.throws(() => buildForecastDecision({ ...source, generationCompletedAt: source.publicationCutoffAt }));
  assert.throws(() => buildForecastDecision({ ...source, snapshot: { ...snapshot, hash: evidenceHash('unbound') } }), /sealed candidate/u);
  const { hash, ...forged } = structuredClone(buildForecastDecision(source));
  assert.ok(hash);
  forged.markets.find(row => row.status === 'estimated').selections[0].outcomes.push = 0.5;
  assert.equal(forecastDecisionSchema.safeParse({ ...forged, hash: evidenceFingerprint(forged) }).success, false);
});

async function localScoreDecision(rates, evaluationProfile, cascade, loadOdds) {
  const source = input();
  const probabilities = goalProbabilities(rates.home, rates.away);
  const { markets } = validateMarketSnapshot(Object.fromEntries(Object.entries(probabilities).map(([family, values]) => [family, {
    source: 'local-engine', period: marketRules.period, probabilities: values,
    ...(family === 'total-goals' ? { line: marketRules.totalGoalsLine } : {}),
  }])));
  const candidate = { ...source.candidate,
    audit: { ...source.candidate.audit, sourceCascade: cascade },
    markets: Object.fromEntries(Object.entries(markets).map(([family, market]) => [family, {
      ...market, timestamps: { generatedAt: context.analysisAt, retrievedAt: context.analysisAt, providerUpdatedAt: null },
      provenance: { kind: 'local-engine', modelVersion: localGoalModelVersion(), historyHash: evidenceHash('training-receipts'),
        numericalBasis: 'qualified-local-model', sample: { matches: 250, homeEffectiveMatches: 36, awayEffectiveMatches: 39 } },
    }])) };
  const extension = prepareGoalMarketExtension({ evaluationProfile, localPoisson: rates,
    definitions: goalDefinitionsForLocalFirstProfile(evaluationProfile) });
  const goalExtension = { ...extension, contentHash: evidenceFingerprint(extension) };
  const sealed = await buildLocalFirstForecastDecision({ ...source, candidate, goalExtension, loadOdds });
  return { decision: forecastDecisionSchema.parse(JSON.parse(JSON.stringify(sealed))), goalExtension };
}

test('a score-profile decision seals each exact payout and keeps the Local Engine support provisional', async () => {
  const { decision, goalExtension } = await localScoreDecision({ home: 1.7, away: 1.3 },
    LOCAL_FIRST_SCORE_GOAL_EVALUATION_PROFILE, SCORE_LOCAL_FIRST_FORECAST_CASCADE);
  assert.equal(decision.registryVersion, SCORE_LOCAL_FIRST_MARKET_REGISTRY_VERSION);
  assert.equal(decision.goalExtensionHash, goalExtension.contentHash);
  const handicap = decision.markets.find(({ marketKey }) => marketKey === 'goal:full-time:asian-handicap:-0.25');
  assert.equal(handicap.confidence.status, 'provisional');
  assert.equal(handicap.confidence.calibrationVersion, null);
  const { outcomes, winProbability } = handicap.selections.find(({ key }) => key === 'home');
  assert.equal(outcomes.win, winProbability);
  assert.ok(Number(outcomes['half-loss']) > 0);
});

test('complete pick coverage preserves coherent probability tails without prices', async () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  const revisionId = '30000000-0000-4000-8000-000000000003';
  for (const rates of [{ home: 0.05, away: 0.05 }, { home: 1.7, away: 1.3 }, { home: 6, away: 6 }]) {
    const { decision } = await localScoreDecision(rates, COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, COMPLETE_LOCAL_FIRST_FORECAST_CASCADE);
    const rows = fixturePickRowsFromDecision({ id: evidenceHash('complete-picks'), cycleId: context.cycleId, fixtureId: context.fixtureId,
      outcome: 'published', revisionId, forecastDecision: decision });
    assert.equal(decision.registryVersion, COMPLETE_LOCAL_FIRST_MARKET_REGISTRY_VERSION);
    assert.equal(rows.length, predictionPickCatalogue.length);
    assert.equal(new Set(rows.map(({ marketKey, pickKey }) => JSON.stringify([marketKey, pickKey]))).size, rows.length);
    const rowByPick = (market, key) => rows.find(({ marketKey, pickKey }) => marketKey === `goal:full-time:${market}` && pickKey === key);
    const p = (market, key) => rowByPick(market, key).probability;
    const home = p('result', 'home'), draw = p('result', 'draw'), away = p('result', 'away');
    near(home + draw + away, 1);
    near(p('double-chance', 'home-draw'), home + draw);
    near(p('double-chance', 'draw-away'), draw + away);
    near(p('double-chance', 'home-away'), home + away);
    near(p('btts', 'yes') + p('btts', 'no'), 1);
    for (const metric of ['total', 'home', 'away']) {
      let previousOver = 1, previousUnder = 0;
      for (const line of regulationBinaryGoalLines) {
        const key = `totals:${metric}:${line}:binary`;
        const over = p(key, 'over'), under = p(key, 'under');
        assert.ok(Number.isFinite(over) && Number.isFinite(under));
        near(over + under, 1);
        assert.ok(over <= previousOver && under >= previousUnder);
        previousOver = over; previousUnder = under;
      }
    }
    assert.ok(p('btts', 'yes') <= p('totals:total:1.5:binary', 'over'));
    assert.ok(p('totals:total:6.5:binary', 'over') > 0);
    near(p('clean-sheet:home', 'yes'), Math.exp(-rates.away));
    near(p('team-to-score:home', 'yes'), 1 - Math.exp(-rates.home));
    assert.ok(p('combination:result:total:2.5', 'home-over') <= home + 1e-12);
    for (const row of rows.filter(({ period }) => period !== 'full-time')) {
      assert.equal(row.status, 'unavailable');
      assert.equal(row.probability, null);
      assert.equal(row.unavailableReason, 'no-qualified-period-model');
    }
    assert.equal(rowByPick('result', 'home').confidence, 86);
  }
});

test('a complete no-model run retains per-outcome reasons and age-weighted support is separate from probabilities', async () => {
  const source = input(), base = emptyCandidate(source.candidate);
  const candidate = { ...base, audit: { ...base.audit, sourceCascade: COMPLETE_LOCAL_FIRST_FORECAST_CASCADE } };
  const decision = await buildLocalFirstForecastDecision({ ...source, candidate, goalExtension: null });
  const rows = fixturePickRowsFromDecision({ id: evidenceHash('no-model'), cycleId: context.cycleId, fixtureId: context.fixtureId,
    outcome: 'unavailable', revisionId: null, forecastDecision: decision });
  assert.equal(rows.length, predictionPickCatalogue.length);
  assert.ok(rows.every((row) => row.status === 'unavailable' && row.unavailableReason && row.probability === null && row.revisionId === null));
  assert.equal(predictionEvidenceConfidence(null), 0);
  const support = (homeEffectiveMatches, awayEffectiveMatches) => predictionEvidenceConfidence({ matches: 50, homeEffectiveMatches, awayEffectiveMatches });
  assert.equal(support(6, 12), 50);
  assert.equal(support(12, 6), 50);
  assert.ok(support(12, 12) > support(6, 12));
});

test('supported forecast receipts store exactly 62 probabilities in 26 market keys without odds', async () => {
  for (const rates of [{ home: 0.05, away: 0.05 }, { home: 1.7, away: 1.3 }, { home: 6, away: 6 }]) {
    const { decision, goalExtension } = await localScoreDecision(rates, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE,
      SUPPORTED_REGULATION_FORECAST_CASCADE);
    const rows = fixturePickRowsFromDecision({ id: evidenceHash('supported-picks'), cycleId: context.cycleId, fixtureId: context.fixtureId,
      outcome: 'published', revisionId: '30000000-0000-4000-8000-000000000003', forecastDecision: decision });
    assert.equal(decision.registryVersion, SUPPORTED_REGULATION_MARKET_REGISTRY_VERSION);
    if (rates.home === 0.05) {
      const withQuoteReader = await localScoreDecision(rates, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE,
        SUPPORTED_REGULATION_FORECAST_CASCADE, () => assert.fail('Forecast decisions cannot request bookmaker odds.'));
      assert.deepEqual(withQuoteReader.decision, decision);
    }
    assert.equal(goalExtension.markets.length, 23);
    assert.equal(decision.markets.length, 26);
    assert.equal(unavailableForecastMarkets(decision).length, 0);
    assert.equal(rows.length, 62);
    assert.ok(rows.every(({ confidence }) => Number.isFinite(confidence) && confidence >= 0 && confidence <= 100));
    assert.deepEqual(rows.map(({ marketKey, pickKey }) => [marketKey, pickKey]), supportedPredictionPicks.map(({ marketKey, pickKey }) => [marketKey, pickKey]));
    assert.ok(rows.every(({ probability, status }) => status === 'estimated' && Number.isFinite(probability) && probability >= 0 && probability <= 1));
    const example = rows.find(({ marketKey, pickKey }) => marketKey === 'goal:full-time:combination:double-chance:total:2.5' && pickKey === 'draw-away-over');
    assert.ok(example);
    const drawAway = rows.find(({ marketKey, pickKey }) => marketKey === 'goal:full-time:double-chance' && pickKey === 'draw-away');
    const over = rows.find(({ marketKey, pickKey }) => marketKey === 'goal:full-time:totals:total:2.5:binary' && pickKey === 'over');
    assert.ok(example.probability <= Math.min(drawAway.probability, over.probability) + 1e-12);
  }
});

test('supported forecast receipts explicitly index unavailable picks without creating a revision', async () => {
  const source = input();
  const empty = emptyCandidate(source.candidate);
  const candidate = { ...empty, audit: { ...empty.audit, sourceCascade: SUPPORTED_REGULATION_FORECAST_CASCADE } };
  const decision = await buildLocalFirstForecastDecision({ ...source, candidate, goalExtension: null });
  const rows = fixturePickRowsFromDecision({ id: evidenceHash('supported-unavailable'), cycleId: context.cycleId,
    fixtureId: context.fixtureId, outcome: 'unavailable', revisionId: null, forecastDecision: decision });
  assert.equal(decision.status, 'abstained');
  assert.equal(rows.length, 62);
  assert.ok(rows.every(({ status, probability, revisionId, unavailableReason }) =>
    status === 'unavailable' && probability === null && revisionId === null && unavailableReason));
});
