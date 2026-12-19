import { z } from "zod";
import { parseDecimalOdds } from "../../src/domain/odds.ts";
import { wilsonInterval } from "../../src/domain/selective-prediction.ts";
import { evidenceFingerprint } from "../../src/server/evidence/evidence-input.ts";
import { calibratedProbability, fitCalibration } from "./ultra-safe-calibration.mjs";

const threshold = 0.95;
const label = z.string().min(1).max(128).regex(/^[a-zA-Z0-9.:~_-]+$/u);
const instant = z.number().int().positive().max(253_402_300_799_999);
const pick = z.strictObject({
  market: label, probability: z.number().min(0.5).max(1), won: z.boolean(),
  odds: z.string().refine(value => parseDecimalOdds(value)?.text === value),
});
const record = z.strictObject({
  id: label, date: z.iso.date(), decisionAt: instant, verifiedAt: instant, leadMinutes: z.number().int().positive(),
  competition: label, modelVersion: label, official: pick,
  // Null preserves the official denominator when the original quote replay failed.
  replay: z.strictObject({ highest: pick, shortest: pick }).nullable(),
});
const archive = z.strictObject({
  version: z.literal("ultra-safe-replay-v1"), policy: z.literal("local-featured-pre-match-v9"),
  fitThrough: z.iso.date(), testFrom: z.iso.date(), testThrough: z.iso.date(),
  rows: z.array(record).min(1).max(100_000),
});

function check(condition, reason) {
  if (!condition) throw new Error(`ultra-safe: ${reason}`);
}

function validate(input, hash) {
  const bundle = archive.parse(input);
  check(evidenceFingerprint(bundle) === hash, "archive fingerprint mismatch");
  const { fitThrough, testFrom, testThrough, rows } = bundle;
  check(fitThrough < testFrom && testFrom <= testThrough, "invalid split");
  const ids = new Set();
  for (const row of rows) {
    check(!ids.has(row.id), "duplicate record");
    ids.add(row.id);
    // This extract records a rounded lead time, not the original kickoff timestamp.
    const kickoffMinute = (Math.ceil((row.decisionAt - 30_000) / 60_000) + row.leadMinutes) * 60_000;
    check(row.date <= testThrough && kickoffMinute > row.decisionAt && row.verifiedAt > kickoffMinute &&
      new Date(kickoffMinute).toISOString().slice(0, 10) === row.date, "invalid record clocks");
    if (!row.replay) continue;
    const { highest, shortest } = row.replay;
    const outcomes = new Map();
    for (const chosen of [row.official, highest, shortest]) {
      check(chosen.probability <= highest.probability + 1e-10 && Number(chosen.odds) >= Number(shortest.odds),
        "inconsistent ranking");
      const prior = outcomes.get(chosen.market);
      check(!prior || (prior.won === chosen.won && prior.odds === chosen.odds &&
        Math.abs(prior.probability - chosen.probability) <= 1e-10), "conflicting outcome");
      outcomes.set(chosen.market, chosen);
    }
  }
  return bundle;
}

export function metrics(picks) {
  const samples = picks.length;
  let wins = 0, prices = 0n, paid = 0n, sum = 0, squaredError = 0, logLoss = 0;
  for (const { won, odds, probability } of picks) {
    const price = parseDecimalOdds(odds).scaled;
    prices += price;
    if (won) { wins++; paid += price; }
    sum += probability;
    squaredError += (probability - Number(won)) ** 2;
    logLoss -= Math.log(Math.max(Number.EPSILON, won ? probability : 1 - probability));
  }
  const mean = value => samples ? value / samples : null;
  const netUnits = Number(paid - BigInt(samples) * 10_000n) / 10_000;
  return {
    samples, wins, losses: samples - wins, hitRate: mean(wins), interval95: samples ? wilsonInterval(wins, samples, 1.96) : null,
    meanOdds: mean(Number(prices) / 10_000), netUnits, returnRate: mean(netUnits),
    meanProbability: mean(sum), brier: mean(squaredError), logLoss: mean(logLoss),
  };
}

function compare(rows, probability, includeCalibration = false) {
  const scored = [];
  for (const row of rows) {
    const p = probability(row);
    if (p !== null) scored.push({ row, candidate: { ...row.replay.highest, probability: p } });
  }
  const selected = scored.filter(({ candidate }) => candidate.probability >= threshold);
  return {
    // Measure calibration before filtering on exactly the same outcomes.
    ...(includeCalibration && { calibration: {
      raw: metrics(scored.map(({ row }) => row.replay.highest)),
      adjusted: metrics(scored.map(({ candidate }) => candidate)),
    } }),
    eligible: rows.length, unavailable: rows.length - scored.length, belowThreshold: scored.length - selected.length,
    coverage: rows.length ? selected.length / rows.length : null,
    competitions: new Set(selected.map(({ row }) => row.competition)).size,
    candidate: metrics(selected.map(({ candidate }) => candidate)),
    officialOnSameFixtures: metrics(selected.map(({ row }) => row.official)),
    shortestOnSameFixtures: metrics(selected.map(({ row }) => row.replay.shortest)),
  };
}

const highestPick = row => row.replay.highest;
const earliestDecision = rows => rows.reduce((min, row) => Math.min(min, row.decisionAt), Infinity);
const adjusted = (fit, row) => fit ? calibratedProbability(fit, highestPick(row).probability) : null;

// Keep a separate expanding history per exact engine version. Freeze each day's
// coefficients before its first decision, even when results arrive mid-day.
function walkForward(training, test) {
  const scores = new Map(), fits = [];
  for (const [modelVersion, cohort] of Object.entries(Object.groupBy(test, row => row.modelVersion))) {
    const history = training.filter(row => row.replay && row.modelVersion === modelVersion);
    for (const [date, day] of Object.entries(Object.groupBy(cohort, row => row.date))) {
      const before = earliestDecision(day);
      const available = history.filter(row => row.verifiedAt < before);
      const model = fitCalibration(available.map(highestPick));
      fits.push({ modelVersion, date, before, available: available.length, model });
      for (const row of day) if (row.replay) {
        scores.set(row, adjusted(model, row));
        history.push(row);
      }
    }
  }
  return { scores, fits };
}

/** Retrospective, settled, single-pick diagnostic. No live reader or publication path. */
export function replayUltraSafe(input, expectedHash) {
  const { rows, policy, fitThrough, testFrom, testThrough } = validate(input, expectedHash);
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.decisionAt - b.decisionAt || a.id.localeCompare(b.id));
  const test = rows.filter(row => row.date >= testFrom);
  check(test.length > 0, "empty test window");
  const before = earliestDecision(test);
  const training = rows.filter(row => row.date <= fitThrough);
  const matched = test.filter(row => row.replay);
  const prior = training.filter(row => row.replay && row.verifiedAt < before);
  const frozen = fitCalibration(prior.map(highestPick));
  const { scores, fits } = walkForward(training, test);
  const frozenScore = row => adjusted(frozen, row);
  const rollingScore = row => scores.get(row);
  const stratify = key => Object.entries(Object.groupBy(test, row => row[key])).map(([value, group]) => {
    const paired = group.filter(row => row.replay);
    return { [key]: value, settled: group.length, matched: paired.length, official: metrics(group.map(row => row.official)),
      frozen: compare(paired, frozenScore), walkForward: compare(paired, rollingScore) };
  });
  return {
    version: "ultra-safe-backtest-v1", mode: "offline-retrospective", policy, threshold, inputHash: expectedHash,
    productionQualified: false, publicationAuthorized: false, publicClaimAuthorized: false,
    split: { fitThrough, testFrom, testThrough, before, training: training.length, gap: rows.length - test.length - training.length,
      trainingUnmatched: training.filter(row => !row.replay).length,
      trainingTooLate: training.filter(row => row.replay && row.verifiedAt >= before).length,
      calibrationRows: prior.length, settled: test.length, matched: matched.length, unmatched: test.length - matched.length },
    official: metrics(test.map(row => row.official)), matchedOfficial: metrics(matched.map(row => row.official)),
    highest: metrics(matched.map(highestPick)), raw95: compare(matched, row => highestPick(row).probability),
    frozen: { model: frozen, ...compare(matched, frozenScore, true) },
    walkForward: { fits, ...compare(matched, rollingScore, true) },
    byModel: stratify("modelVersion"), byDay: stratify("date"),
  };
}
