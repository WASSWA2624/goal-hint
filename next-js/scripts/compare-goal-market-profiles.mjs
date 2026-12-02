import path from "node:path";
import { COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE, goalDefinitionsForLocalFirstProfile,
  LOCAL_FIRST_SCORE_GOAL_EVALUATION_PROFILE } from "../src/domain/goal-market-definitions.ts";
import { marketRules, validateMarketSnapshot } from "../src/domain/markets.ts";
import { predictionPickCatalogue } from "../src/domain/prediction-pick-catalogue.ts";
import { goalSelectionGradeAtScore } from "../src/domain/score-distribution-markets.ts";
import { evidenceFingerprint } from "../src/server/evidence/evidence-input.ts";
import { readEvaluationFile } from "../src/server/evaluation/evaluation-archive.ts";
import { estimateLocalGoals } from "../src/server/intelligence/local-goals-model.ts";
import { predictionEvidenceConfidence } from "../src/server/predictions/fixture-pick-store.ts";
import { evaluateForecastMarkets } from "../src/server/predictions/forecast-market-evaluator.ts";
import { prepareGoalMarketExtension } from "../src/server/predictions/goal-market-store.ts";
import { loadPilotAuthority } from "./lib/intelligence-pilot-archive.mjs";

const profiles = [LOCAL_FIRST_SCORE_GOAL_EVALUATION_PROFILE, COMPLETE_LOCAL_FIRST_GOAL_EVALUATION_PROFILE];
const bands = [0, 0.2, 0.4, 0.6, 0.8, 1];
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const keyFor = (marketKey, pickKey) => JSON.stringify([marketKey, pickKey]);

function estimateProfile(profile, { expectedGoals, probabilities }) {
  const { markets: candidateMarkets } = validateMarketSnapshot(Object.fromEntries(Object.entries(probabilities ?? {}).map(([family, values]) =>
    [family, { source: "local-engine", period: marketRules.period, probabilities: values,
      ...(family === "total-goals" ? { line: marketRules.totalGoalsLine } : {}) }])));
  const publishedLocalMarkets = expectedGoals ? prepareGoalMarketExtension({ localPoisson: expectedGoals, evaluationProfile: profile,
    definitions: goalDefinitionsForLocalFirstProfile(profile) }).markets : [];
  return new Map(evaluateForecastMarkets({ candidateMarkets, localFirst: profile, publishedLocalMarkets }).markets
    .filter(({ status }) => status === "estimated").flatMap(({ marketKey, selections }) =>
      selections.map(({ key, winProbability }) => [keyFor(marketKey, key), winProbability])));
}

function metrics(samples) {
  if (!samples.length) return null;
  const calibration = bands.slice(0, -1).map((lower, index) => {
    const upper = bands[index + 1], rows = samples.filter(({ probability }) => probability >= lower &&
      (probability < upper || upper === 1 && probability === upper));
    return { lower, upper, count: rows.length, meanProbability: rows.length ? mean(rows.map(({ probability }) => probability)) : null,
      observedFrequency: rows.length ? mean(rows.map(({ actual }) => actual)) : null };
  });
  return { count: samples.length, brier: mean(samples.map(({ probability, actual }) => (probability - actual) ** 2)),
    logLoss: mean(samples.map(({ probability, actual }) => -Math.log(Math.max(Number.EPSILON, actual ? probability : 1 - probability)))),
    calibrationError: calibration.reduce((error, { count, meanProbability, observedFrequency }) =>
      error + (count ? count / samples.length * Math.abs(meanProbability - observedFrequency) : 0), 0), calibration,
    smallestProbability: Math.min(...samples.map(({ probability }) => probability)),
    largestProbability: Math.max(...samples.map(({ probability }) => probability)) };
}

async function compare(archive, manifestHash) {
  const authority = await loadPilotAuthority(archive, manifestHash);
  const dataset = JSON.parse(await readEvaluationFile(path.join(archive, "dataset.json")));
  authority.authorizeDataset(dataset);
  const byPick = new Map(), confidence = new Map();
  let paired = 0, maximumAbsoluteProbabilityDifference = 0, estimatedFixtures = 0, withheld = 0;
  for (const { fixture, status, result } of dataset.fixtures) {
    const fitted = estimateLocalGoals({ fixture, history: dataset.history, configuration: dataset.configuration });
    const [legacy, complete] = profiles.map((profile) => estimateProfile(profile, fitted));
    if (complete.size > 0) estimatedFixtures++;
    else withheld++;
    if (status !== "settled" || !result) continue;
    const score = { home: result.homeGoals, away: result.awayGoals };
    const confidenceScore = predictionEvidenceConfidence(fitted.diagnostics);
    const pairedBrier = [];
    for (const { marketKey, pickKey, family, definition } of predictionPickCatalogue) {
      const key = keyFor(marketKey, pickKey), current = complete.get(key), previous = legacy.get(key);
      if (current === undefined) continue;
      const grade = goalSelectionGradeAtScore(definition, pickKey, score);
      if (grade === null) throw new Error("Missing winning event grade for an estimated selection.");
      const actual = Number(grade === "win");
      const entry = byPick.get(key) ?? { family, marketKey, pickKey, previous: [], complete: [], pairedComplete: [] };
      entry.complete.push({ probability: current, actual });
      if (previous !== undefined) {
        paired++;
        maximumAbsoluteProbabilityDifference = Math.max(maximumAbsoluteProbabilityDifference, Math.abs(previous - current));
        entry.previous.push({ probability: previous, actual });
        entry.pairedComplete.push({ probability: current, actual });
        pairedBrier.push((current - actual) ** 2);
      }
      byPick.set(key, entry);
    }
    if (pairedBrier.length) {
      const lower = Math.min(90, 10 * Math.floor(confidenceScore / 10));
      const bucket = confidence.get(lower) ?? [];
      bucket.push(mean(pairedBrier));
      confidence.set(lower, bucket);
    }
  }
  return {
    mode: dataset.mode, datasetHash: evidenceFingerprint(dataset), profiles, fixtures: dataset.fixtures.length,
    history: dataset.history.length, estimatedFixtures, withheld, pairedOutcomes: paired, maximumAbsoluteProbabilityDifference,
    exactPicks: [...byPick.values()].map(({ previous, complete, pairedComplete, ...pick }) => ({
      ...pick, previous: metrics(previous), complete: metrics(complete), pairedComplete: metrics(pairedComplete) })),
    confidence: [...confidence.entries()].sort(([a], [b]) => a - b).map(([lower, errors]) => ({
      lower, upper: lower + 10, fixtures: errors.length, meanPairedBrier: mean(errors),
    })),
    methodology: [
      "Both profiles use the same frozen point-in-time team fit and score observations. Completed target results are labels only.",
      "Pick metrics are binary outright-win event scores. Push and partial wins do not count as outright wins.",
      "Log loss clips only the probability assigned to the realized event at machine epsilon. Calibration uses five equal-width bins.",
      "Each confidence row averages the fixture-level means of paired pick Brier scores. Related picks and teams repeat.",
      "One competition and one forecast horizon. Quotes, provider forecasts, lineups, other competitions and paid requests are absent.",
      "The comparison measures numerical coverage and descriptive reliability. It fits no live calibration and evaluates no official priced selection.",
    ],
  };
}

const [archive, manifestHash] = process.argv.slice(2);
if (process.argv.length !== 4 || !archive || !/^[a-f0-9]{64}$/u.test(manifestHash ?? "")) {
  process.stderr.write("Usage: node --conditions=react-server scripts/compare-goal-market-profiles.mjs <pilot archive directory> <manifest SHA-256>\n");
  process.exitCode = 1;
} else {
  try { process.stdout.write(JSON.stringify(await compare(path.resolve(archive), manifestHash), null, 2) + "\n"); }
  catch { process.stderr.write("Goal market comparison refused. Verify the pinned pilot archive and manifest.\n"); process.exitCode = 1; }
}
