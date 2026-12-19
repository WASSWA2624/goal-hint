import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, goalAsianHandicapMarket, goalDefinitionsForLocalFirstProfile, goalResultMarket, goalTotalsMarket, liveGoalMarketDefinitions,
  LOCAL_FIRST_GOAL_EVALUATION_PROFILE, localFirstGoalMarketDefinitions, SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE } from '../src/domain/goal-market-definitions.ts';
import { deriveCompleteLocalRegulationMarket, deriveLocalGoalMarket, settleGoalSelection } from '../src/domain/score-distribution-markets.ts';
import { SCORE_DISTRIBUTION_VERSION } from '../src/domain/score-distribution.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { goalMarketExtensionFromRow, goalMarketSettlementFromRow, goalMarketSettlementRevisionSchema,
  parseGoalMarketExtensionInput, prepareGoalMarketExtension, projectGoalMarketSettlements } from '../src/server/predictions/goal-market-store.ts';
import { preparePublishedExtendedPicks } from '../src/server/predictions/extended-market-picks.ts';
import { PredictionHistoryError } from '../src/server/predictions/history-contract.ts';

const at = Date.parse('2026-10-12T08:00:00Z'), fixtureId = randomUUID(), cycleId = randomUUID(), revisionId = randomUUID();
const denied = (reason) => (error) => error instanceof PredictionHistoryError && error.reason === reason;

test('the approved local catalog derives goal outcomes with verified half rates and no odds', () => {
  const rates = { home: 1.4, away: 0.9, firstHalfShare: { home: 0.4, away: 0.45 } };
  const derived = liveGoalMarketDefinitions.map((definition) => deriveLocalGoalMarket(rates, definition));
  assert.equal(derived.length, 216);
  assert.ok(derived.every((result) => result.available && result.market.selections.every(({ outcomes }) =>
    Math.abs(Object.values(outcomes).reduce((sum, value) => sum + value, 0) - 1) < 1e-12)));
  const zero = derived.find(({ market }) => market.definition.key === 'goal:half-time:exact-count:home').market.selections[0];
  assert.equal(zero.key, '0');
  assert.equal(zero.winProbability, Math.exp(-rates.home * rates.firstHalfShare.home));
});
const distribution = () => ({ version: SCORE_DISTRIBUTION_VERSION, unrepresentedProbability: 0, states: [
  { home: 0, away: 0, halfHome: 0, halfAway: 0, probability: .1 },
  { home: 1, away: 0, halfHome: 0, halfAway: 0, probability: .2 },
  { home: 2, away: 1, halfHome: 1, halfAway: 0, probability: .3 },
  { home: 0, away: 2, halfHome: 0, halfAway: 1, probability: .4 },
] });
const extension = (input = { scoreDistribution: distribution(), definitions: [goalResultMarket(), goalResultMarket('half-time'), goalAsianHandicapMarket(-.25)] }) => {
  const prepared = prepareGoalMarketExtension(input);
  return { ...prepared, fixtureId, cycleId, revisionId, recordedAt: at, contentHash: evidenceFingerprint(prepared) };
};
const cycle = (overrides = {}) => ({ fixtureId, id: cycleId, state: 'closed', lockedSetId: revisionId, voidReason: null, ...overrides });
const context = (overrides = {}) => ({ status: 'finished-regulation', cycleEligibility: { eligible: true },
  regulationScore: { verified: true, period: 'regulation-including-stoppage-time', home: 1, away: 0 }, halfTimeScore: null, ...overrides });
const row = (body) => ({ ...body, body, validIntegrity: 1, recordedAt: new Date(body.recordedAt ?? at), at: new Date(body.at ?? at) });

test('supported regulation stores and replays the exact fitted correction without altering legacy projections', () => {
  const evaluationProfile = SUPPORTED_REGULATION_GOAL_EVALUATION_PROFILE;
  const input = { evaluationProfile, definitions: goalDefinitionsForLocalFirstProfile(evaluationProfile), localPoisson: { home: 0.85, away: 0.8 } };
  const previous = extension(input), corrected = extension({ ...input, dixonColesRho: -0.15 });
  assert.ok(!Object.hasOwn(previous, 'dixonColesRho'));
  assert.deepEqual(goalMarketExtensionFromRow(row(previous)), previous);
  assert.deepEqual(goalMarketExtensionFromRow(row(corrected)), corrected);
  assert.deepEqual(extension({ ...input, dixonColesRho: 0 }).markets, previous.markets);
  assert.notEqual(corrected.contentHash, previous.contentHash);
  const total = (value, line, metric) => value.markets.find(({ definition }) => definition.key === goalTotalsMarket(line, metric).key).derivation.market;
  assert.equal(total(previous, 1.5).selection, 'under');
  assert.equal(total(corrected, 1.5).selection, 'over');
  assert.deepEqual(total(corrected, 1.5, 'home'), total(previous, 1.5, 'home'));
  assert.deepEqual(total(corrected, 2.5), total(previous, 2.5));
  assert.throws(() => goalMarketExtensionFromRow(row({ ...corrected, dixonColesRho: -0.1 })), denied('invalid-state'));
  for (const dixonColesRho of [NaN, -0.17, 0.028]) {
    assert.throws(() => parseGoalMarketExtensionInput({ ...input, dixonColesRho }), denied('invalid-request'));
    assert.equal(deriveCompleteLocalRegulationMarket(input.localPoisson, goalTotalsMarket(1.5), dixonColesRho).reason, 'invalid-distribution');
  }
  assert.throws(() => parseGoalMarketExtensionInput({ localPoisson: input.localPoisson, dixonColesRho: 0,
    evaluationProfile: LOCAL_FIRST_GOAL_EVALUATION_PROFILE, definitions: localFirstGoalMarketDefinitions }), denied('invalid-request'));
});

test('new local publication covers 1.5–5.5 full-match totals with separate payouts and retains old profiles', () => {
  const rates = { home: 1.7, away: 1.3, firstHalfShare: { home: 0.4, away: 0.45 } };
  const profile = { evaluationProfile: LOCAL_FIRST_GOAL_EVALUATION_PROFILE, localPoisson: rates, definitions: localFirstGoalMarketDefinitions };
  const current = extension(profile);
  assert.deepEqual(goalMarketExtensionFromRow(row(current)), current);
  const picks = preparePublishedExtendedPicks(current, null);
  assert.equal(picks.length, current.markets.length);
  assert.ok(picks.every(({ probabilityBasis }) => probabilityBasis === 'model-event'));
  assert.ok(current.markets.every(({ definition, derivation }) => definition.period === 'full-time' && derivation.available));
  const totals = current.markets.filter(({ definition }) => definition.key.startsWith('goal:full-time:totals:total:'))
    .map(({ definition, derivation }) => ({ line: definition.selections[0].rule.line, ...derivation.market }))
    .sort((left, right) => left.line - right.line);
  assert.deepEqual(totals.map(({ line }) => line), Array.from({ length: 17 }, (_, index) => 1.5 + index / 4));
  for (const [index, { selections: [over, under] }] of totals.entries()) {
    for (const selection of [over, under]) {
      assert.equal(selection.winProbability, selection.outcomes.win);
      assert.ok(Math.abs(Object.values(selection.outcomes).reduce((sum, probability) => sum + probability, 0) - 1) < 1e-12);
    }
    if (index > 0) assert.ok(over.winProbability <= totals[index - 1].selections[0].winProbability);
  }
  const integer = totals.find(({ line }) => line === 5), quarter = totals.find(({ line }) => line === 5.25);
  const verifiedFive = context({ regulationScore: { verified: true, period: 'regulation-including-stoppage-time', home: 2, away: 3 } });
  assert.ok(integer.selections[1].outcomes.push > 0);
  assert.ok(quarter.selections[1].outcomes['half-win'] > 0);
  assert.equal(settleGoalSelection(integer.definition, 'under', verifiedFive).status, 'push');
  assert.equal(settleGoalSelection(quarter.definition, 'under', verifiedFive).status, 'half-win');
  assert.equal(settleGoalSelection(quarter.definition, 'over', verifiedFive).status, 'half-loss');
  assert.throws(() => prepareGoalMarketExtension({ ...profile, definitions: [...profile.definitions, goalTotalsMarket(6.5)] }), denied('invalid-request'));
  const previous = extension({ localPoisson: rates, definitions: liveGoalMarketDefinitions });
  assert.deepEqual(goalMarketExtensionFromRow(row(previous)), previous);
  assert.ok(preparePublishedExtendedPicks(previous, null).some(({ probabilityBasis }) => probabilityBasis === 'model-positive-payout'));
  for (const key of [goalTotalsMarket(0.5).key, goalTotalsMarket(6.5).key, goalTotalsMarket(0.5, 'total', 'half-time').key]) {
    assert.ok(previous.markets.some(({ definition, derivation }) => definition.key === key && derivation.available));
  }
});

test('extension derives reviewed period/line definitions, preserving immutable PMF mass and legacy separation', () => {
  const input = { scoreDistribution: distribution(), definitions: [goalTotalsMarket(1.5), goalTotalsMarket(2.5), goalResultMarket('half-time')] };
  const prepared = prepareGoalMarketExtension(input), original = structuredClone(input);
  assert.equal(prepared.markets.length, 3);
  assert.notEqual(prepared.markets[0].definition.key, prepared.markets[1].definition.key);
  assert.ok(prepared.markets.every((entry) => entry.derivation.available));
  assert.ok(Object.isFrozen(prepared.markets[0].derivation.market.selections));
  assert.ok(Object.isFrozen(prepared.scoreDistribution.states[0]));
  assert.deepEqual(input, original);
  assert.equal(Object.hasOwn(prepared, 'candidate'), false);
  assert.equal(Object.hasOwn(prepared, 'lockedSetId'), false);
});

test('complete local definitions stay sealed and settleable within existing indexed projection constraints', () => {
  const evaluationProfile = COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE;
  const value = extension({ evaluationProfile, localPoisson: { home: 1.7, away: 1.3 },
    definitions: goalDefinitionsForLocalFirstProfile(evaluationProfile) });
  const projection = preparePublishedExtendedPicks(value, null);
  const plans = projectGoalMarketSettlements(value, cycle(), context(), 'a'.repeat(64), true, new Map());
  const pickKeys = projection.map(({ key }) => key);
  assert.deepEqual(plans.map(({ base }) => base.marketKey), pickKeys);
  assert.ok(pickKeys.every((key) => /:(?:totals|exact-count|count-range|odd-even):/u.test(key)));
  assert.ok(pickKeys.includes(goalTotalsMarket(6.5, 'away').key));
  assert.ok(pickKeys.length < value.markets.length);
  const cleanSheet = value.markets.find(({ definition }) => definition.key === 'goal:full-time:clean-sheet:home');
  assert.equal(cleanSheet.derivation.available, true);
  assert.ok(!pickKeys.includes(cleanSheet.definition.key));
  assert.equal(settleGoalSelection(cleanSheet.definition, 'yes', context()).status, 'correct');
});

test('source inputs cannot inject derived probabilities, duplicate identities, omit period identity or exceed bounded definitions', () => {
  const input = { scoreDistribution: distribution(), definitions: [goalResultMarket()] };
  for (const malformed of [{ ...input, markets: [] }, { ...input, definitions: [goalResultMarket(), goalResultMarket()] },
    { ...input, definitions: [{ ...goalResultMarket(), key: 'goal:half-time:result' }] },
    { ...input, definitions: Array.from({ length: 257 }, () => goalResultMarket()) }]) {
    assert.throws(() => parseGoalMarketExtensionInput(malformed), denied('invalid-request'));
  }
});

test('unknown tail and missing half time remain explicitly unavailable rather than silently dropping mass', () => {
  const tail = distribution(); tail.states[0].probability = .05; tail.unrepresentedProbability = .05;
  assert.equal(prepareGoalMarketExtension({ scoreDistribution: tail, definitions: [goalResultMarket()] }).markets[0].derivation.reason, 'unrepresented-score-mass');
  const noHalf = distribution(); noHalf.states.forEach((state) => { state.halfHome = null; state.halfAway = null; });
  const prepared = prepareGoalMarketExtension({ scoreDistribution: noHalf, definitions: [goalResultMarket(), goalResultMarket('half-time')] });
  assert.equal(prepared.markets[0].derivation.available, true);
  assert.equal(prepared.markets[1].derivation.reason, 'missing-half-time-distribution');
});

test('read validates both database integrity and local deterministic derivation against every sealed field', () => {
  const value = extension(); assert.deepEqual(goalMarketExtensionFromRow(row(value)), value);
  for (const broken of [{ ...row(value), validIntegrity: 0 }, { ...row(value), fixtureId: randomUUID() },
    { ...row(value), body: { ...value, markets: [] } }, { ...row(value), body: null }]) {
    assert.throws(() => goalMarketExtensionFromRow(broken), denied('invalid-state'));
  }
  const forged = structuredClone(value); forged.markets[0].derivation.market.selectedProbability = .99;
  assert.throws(() => goalMarketExtensionFromRow({ ...row(value), body: forged }), denied('invalid-state'));
});

test('settlement uses exact canonical locked pick and requires separately verified half-time evidence', () => {
  const value = extension(), plans = projectGoalMarketSettlements(value, cycle(), context(), 'a'.repeat(64), true, new Map());
  assert.equal(plans[0].base.predictionRevisionId, revisionId);
  assert.equal(plans[0].base.selection, value.markets[0].derivation.market.selection);
  assert.equal(plans[0].base.status, 'correct');
  assert.equal(plans[1].base.status, 'pending');
  assert.equal(plans[1].base.reason, 'missing-verified-half-time-score');
  assert.throws(() => projectGoalMarketSettlements(value, cycle({ lockedSetId: randomUUID() }), context(), null, false, new Map()), denied('invalid-state'));
  assert.throws(() => projectGoalMarketSettlements(value, cycle({ state: 'open' }), context(), null, false, new Map()), denied('invalid-state'));
});

test('extended settlement schema keeps half wins/losses/push distinct and preserves corrected exact selection', () => {
  const value = extension(), plan = projectGoalMarketSettlements(value, cycle(), context(), 'a'.repeat(64), true, new Map())[2];
  for (const status of ['correct','incorrect','half-win','half-loss','push','pending','void']) {
    const base = { ...plan.base, status }, revision = { ...base, id: 'b'.repeat(64), batchId: 'c'.repeat(64),
      inputHash: evidenceFingerprint(base), previousId: 'd'.repeat(64), at: at + 1000, correctedAt: at + 1000, kind: 'correction' };
    assert.deepEqual(goalMarketSettlementFromRow(row(revision)), revision);
  }
  const revision = { ...plan.base, id: 'b'.repeat(64), batchId: 'c'.repeat(64), inputHash: plan.inputHash,
    previousId: null, at, correctedAt: null, kind: 'initial' };
  assert.equal(goalMarketSettlementRevisionSchema.safeParse({ ...revision, status: 'half-win', resultId: null, resultUsable: false }).success, false);
  const previous = { ...revision, selection: 'different-pick' };
  assert.throws(() => projectGoalMarketSettlements(value, cycle(), context(), 'a'.repeat(64), true,
    new Map([[plan.base.marketKey, previous]])), denied('invalid-state'));
});

test('void historical cycles retain their own evidence while independently closed cycles never inherit a prior lock', () => {
  const value = extension(), voidCycle = cycle({ state: 'void', voidReason: 'formal-postponement' });
  const voidContext = context({ status: 'postponed', cycleEligibility: { eligible: false, reason: 'postponed-cycle' } });
  const first = projectGoalMarketSettlements(value, voidCycle, voidContext, 'a'.repeat(64), true, new Map())[0];
  const previous = { ...first.base, inputHash: first.inputHash, id: 'b'.repeat(64), previousId: null,
    batchId: 'c'.repeat(64), at, correctedAt: null, kind: 'initial' };
  const replay = projectGoalMarketSettlements(value, voidCycle, voidContext, 'd'.repeat(64), false,
    new Map([[first.base.marketKey, previous]]))[0];
  assert.equal(replay.inputHash, first.inputHash); assert.equal(replay.base.resultId, 'a'.repeat(64));
  assert.throws(() => projectGoalMarketSettlements(value, voidCycle, context(), null, false, new Map()), denied('invalid-state'));
});
