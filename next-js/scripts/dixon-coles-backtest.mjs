import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { evidenceFingerprint } from "../src/server/evidence/evidence-input.ts";
import { fitCompetitionGoalModel, scoreFittedCompetitionGoals } from "../src/server/intelligence/fitted-goals-model.ts";
import { localGoalDefaults } from "../src/server/intelligence/local-goals-fit.ts";
import { preMatchReferenceOddsFreshMs } from "../src/domain/reference-odds.ts";
import { scorePricedMarkets } from "./lib/dixon-coles-prices.mjs";
import { metrics, replayUltraSafe } from "./lib/ultra-safe-replay.mjs";
import { calibratedProbability } from "./lib/ultra-safe-calibration.mjs";

const split = { fitThrough: "2026-12-10", testFrom: "2026-12-12", testThrough: "2026-12-18" };
const digest = /^[a-f0-9]{64}$/u;
function requireEvidence(valid) {
  if (!valid) throw new Error("Invalid archive, duplicate fixture or inconsistent cutoff evidence");
}

// Private, read-only exports. Receipt and result integrity must be verified by
// the exporter before aggregating individual bookmakers to a single best quote.
function load(files) {
  const histories = new Map(), items = [], seen = new Set();
  let considered = 0;
  for (const file of files) {
    for (const line of readFileSync(file, "utf8").trim().split(/\r?\n/u)) {
      const batch = JSON.parse(line);
      if (batch.items) {
        requireEvidence(batch.trace.match === batch.items.length && batch.trace.n >= batch.items.length);
        considered += batch.trace.n;
        for (const item of batch.items) {
          requireEvidence(!seen.has(item.fixture.fixtureId));
          seen.add(item.fixture.fixtureId);
          items.push(item);
        }
      } else {
        const data = gunzipSync(Buffer.from(batch.data, "base64"), { maxOutputLength: 64 * 1024 * 1024 });
        const { rows, lists } = JSON.parse(data);
        for (const { hash, actual, indices, cutoff } of lists) {
          const history = indices.map(index => rows[index]);
          requireEvidence(!histories.has(hash) && digest.test(hash) && evidenceFingerprint(history) === actual &&
            history.every(row => row.competitionId === batch.league && row.availableAt <= cutoff && row.kickoffAt < cutoff));
          histories.set(hash, { history, actual, cutoff });
        }
      }
    }
  }
  return { histories, items, considered };
}

function validateOfferClocks(item) {
  const { fixture, publishedAt, decisionAt, verifiedAt, clocks, offers } = item;
  requireEvidence(digest.test(item.proofHash) && fixture.forecastAt <= publishedAt && publishedAt <= decisionAt &&
    decisionAt < fixture.kickoffAt && verifiedAt > fixture.kickoffAt && clocks.length === offers.length);
  for (const [observed, checked, updated] of clocks) {
    requireEvidence(Number.isSafeInteger(observed) && Number.isSafeInteger(checked) && observed <= checked &&
      checked <= decisionAt && decisionAt - observed <= preMatchReferenceOddsFreshMs &&
      (updated === null || Number.isSafeInteger(updated) && updated <= checked && decisionAt - updated <= preMatchReferenceOddsFreshMs));
  }
}

function simulate({ histories, items, considered }) {
  const fits = new Map(), skipped = {}, results = [];
  const skip = reason => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  for (const item of items) {
    validateOfferClocks(item);
    const { fixture, decisionAt, verifiedAt, historyHash, historySize, offers, score } = item;
    const { fixtureId, forecastAt, kickoffAt, competitionId } = fixture;
    const snapshot = histories.get(historyHash);
    if (!snapshot) { skip("missing-history-export"); continue; }
    const { history, actual, cutoff } = snapshot;
    requireEvidence(cutoff <= forecastAt && !history.some(r => r.fixtureId === fixtureId));
    const exact = actual === historyHash;
    if (!exact && history.length < 0.9 * historySize) { skip("incomplete-history"); continue; }
    const key = [actual, competitionId, forecastAt].join("/");
    if (!fits.has(key)) {
      const sample = history.filter(row => row.kickoffAt >= forecastAt - localGoalDefaults.lookbackMs);
      fits.set(key, fitCompetitionGoalModel({ competitionId, asOf: forecastAt, history: sample }));
    }
    const fit = fits.get(key);
    if (fit.status !== "fitted") { skip(fit.reason); continue; }
    const dc = scoreFittedCompetitionGoals(fit.artifact, fixture);
    if (dc.status !== "scored") { skip(dc.reason); continue; }
    if (exact) requireEvidence(fit.artifact.training.historyHash === historyHash &&
      Math.abs(dc.expectedGoals.home - item.rates[0]) < 1e-7 && Math.abs(dc.expectedGoals.away - item.rates[1]) < 1e-7 &&
      (!item.artifactHash || dc.artifactHash === item.artifactHash));
    const independent = scoreFittedCompetitionGoals(fit.artifact, fixture, { lowScoreCorrection: false });
    const prices = scorePricedMarkets(dc, offers, score);
    const control = scorePricedMarkets(independent, offers, score);
    const historical = scorePricedMarkets(dc, offers, score, { independentExtensions: true });
    if (!prices || !control || !historical) { skip("no-paired-selection"); continue; }
    const { highest, shortest, official } = prices;
    const row = { id: fixtureId, date: new Date(kickoffAt).toISOString().slice(0, 10), decisionAt, verifiedAt,
      leadMinutes: Math.round((kickoffAt - decisionAt) / 60_000), competition: competitionId, modelVersion: dc.modelVersion,
      official, replay: { highest, shortest } };
    results.push({ row, exact, original: item.official, liveDixonColes: Boolean(item.artifactHash),
      control: control.highest, historical: historical.highest });
  }
  return { considered, matchedQuotes: items.length, skipped, results };
}

function report(results) {
  if (!results.some(({ row }) => row.date >= split.testFrom && row.date <= split.testThrough)) return null;
  const input = { ...split, version: "ultra-safe-replay-v1", policy: "local-featured-pre-match-v9", rows: results.map(r => r.row) };
  const summary = replayUltraSafe(input, evidenceFingerprint(input));
  const test = results.filter(r => r.row.date >= split.testFrom && r.row.date <= split.testThrough);
  const originallyFitted = test.filter(r => r.liveDixonColes);
  const raw95Fitted = originallyFitted.filter(r => r.row.replay.highest.probability >= summary.threshold);
  const fit = summary.frozen.model;
  const selected = test.filter(r => fit && calibratedProbability(fit, r.row.replay.highest.probability) >= summary.threshold);
  return { ...summary, recorded: metrics(test.map(r => r.original)), independent: metrics(test.map(r => r.control)),
    historicalExtension: metrics(test.map(r => r.historical)),
    shortest: metrics(test.map(r => r.row.replay.shortest)), recordedOnSelected: metrics(selected.map(r => r.original)),
    changedByDependence: test.filter(r => r.control.market !== r.row.replay.highest.market).length,
    changedByExtension: test.filter(r => r.historical.market !== r.row.replay.highest.market).length,
    originallyFitted: {
      recorded: metrics(originallyFitted.map(r => r.original)),
      highest: metrics(originallyFitted.map(r => r.row.replay.highest)),
      shortest: metrics(originallyFitted.map(r => r.row.replay.shortest)),
      raw95: metrics(raw95Fitted.map(r => r.row.replay.highest)),
    },
  };
}

const { results, ...audit } = simulate(load(process.argv.slice(2)));
const exact = results.filter(r => r.exact);
console.log(JSON.stringify({ ...audit, exact: report(exact), sensitivity: report(results) }, null, 2));
