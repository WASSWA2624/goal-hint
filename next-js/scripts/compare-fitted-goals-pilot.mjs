import path from "node:path";
import { readEvaluationFile } from "../src/server/evaluation/evaluation-archive.ts";
import { fitCompetitionGoalModel, scoreFittedCompetitionGoals } from "../src/server/intelligence/fitted-goals-model.ts";
import { marketSelections } from "../src/domain/markets.ts";
import { loadPilotAuthority } from "./lib/intelligence-pilot-archive.mjs";

const day = 86_400_000;
const [archive, manifestHash] = process.argv.slice(2);
if (process.argv.length !== 4 || !/^[a-f0-9]{64}$/u.test(manifestHash ?? "")) {
  process.stderr.write("Usage: node --conditions=react-server scripts/compare-fitted-goals-pilot.mjs <pilot archive directory> <manifest SHA-256>\n");
  process.exitCode = 1;
} else {
  try {
    const authority = await loadPilotAuthority(path.resolve(archive), manifestHash);
    const dataset = JSON.parse(await readEvaluationFile(path.join(path.resolve(archive), "dataset.json")));
    authority.authorizeDataset(dataset);
    const settled = dataset.fixtures.filter((entry) => entry.status === "settled" && entry.result)
      .sort((left, right) => left.fixture.forecastAt - right.fixture.forecastAt);
    const split = Math.floor(settled.length * 0.6);
    const validationEntries = settled.slice(0, split);
    const finalEntries = settled.slice(split);
    const configurations = [
      { lookbackMs: 365 * day, halfLifeMs: 90 * day, ridge: 1 },
      { lookbackMs: 365 * day, halfLifeMs: 180 * day, ridge: 3 },
      { lookbackMs: 365 * day, halfLifeMs: 365 * day, ridge: 10 },
      { lookbackMs: 730 * day, halfLifeMs: 90 * day, ridge: 1 },
      { lookbackMs: 730 * day, halfLifeMs: 180 * day, ridge: 3 },
      { lookbackMs: 730 * day, halfLifeMs: 365 * day, ridge: 10 },
      { lookbackMs: 1095 * day, halfLifeMs: 90 * day, ridge: 1 },
      { lookbackMs: 1095 * day, halfLifeMs: 180 * day, ridge: 3 },
      { lookbackMs: 1095 * day, halfLifeMs: 365 * day, ridge: 10 },
    ];

    const evaluate = (entries, configuration, correctedMode) => {
      let samples = 0, wins = 0, brier = 0, logLoss = 0;
      for (const entry of entries) {
        const training = dataset.history.filter((row) => row.competitionId === entry.fixture.competitionId
          && row.kickoffAt < entry.fixture.forecastAt && row.availableAt <= entry.fixture.forecastAt);
        const fit = fitCompetitionGoalModel({ competitionId: entry.fixture.competitionId,
          asOf: entry.fixture.forecastAt, history: training, configuration });
        if (fit.status !== "fitted") continue;
        const scored = scoreFittedCompetitionGoals(fit.artifact, entry.fixture,
          { lowScoreCorrection: correctedMode });
        if (scored.status !== "scored") continue;
        const probabilities = scored.probabilities["match-result"];
        const home = entry.result.homeGoals, away = entry.result.awayGoals;
        const outcome = home > away ? "home-win" : away > home ? "away-win" : "draw";
        const selected = probabilities["home-win"] >= probabilities.draw && probabilities["home-win"] >= probabilities["away-win"]
          ? "home-win" : probabilities["away-win"] >= probabilities.draw ? "away-win" : "draw";
        samples++; if (selected === outcome) wins++;
        for (const key of marketSelections["match-result"]) {
          brier += (probabilities[key] - Number(key === outcome)) ** 2;
        }
        logLoss += -Math.log(Math.max(Number.EPSILON, probabilities[outcome]));
      }
      return { samples, wins, accuracy: samples ? wins / samples : null,
        meanBrier: samples ? brier / samples : null, meanLogLoss: samples ? logLoss / samples : null };
    };

    const candidates = configurations.map((configuration) => ({
      configuration,
      validation: evaluate(validationEntries, configuration, true),
    })).sort((left, right) => (left.validation.meanLogLoss ?? Infinity) - (right.validation.meanLogLoss ?? Infinity)
      || (left.validation.meanBrier ?? Infinity) - (right.validation.meanBrier ?? Infinity));
    const selected = candidates[0];
    const finalIndependent = evaluate(finalEntries, selected.configuration, false);
    const finalCorrected = evaluate(finalEntries, selected.configuration, true);
    const baseline = evaluate(finalEntries, {}, false);

    const report = {
      version: "fitted-goals-chronological-pilot-v1",
      productionQualified: false,
      validationFixtures: validationEntries.length,
      finalFixtures: finalEntries.length,
      configurationsEvaluated: configurations.length,
      selectedConfiguration: selected.configuration,
      selectedValidation: selected.validation,
      baselineIndependentFinal: baseline,
      correctedFinal: finalCorrected,
      independentFinalWithSelectedConfiguration: finalIndependent,
      improvements: {
        accuracy: (finalCorrected.accuracy ?? 0) - (baseline.accuracy ?? 0),
        meanBrier: (baseline.meanBrier ?? 0) - (finalCorrected.meanBrier ?? 0),
        meanLogLoss: (baseline.meanLogLoss ?? 0) - (finalCorrected.meanLogLoss ?? 0),
      },
      limitations: [
        "Configuration selection used only the chronological validation block.",
        "The final block was not used to choose this configuration.",
        "Small public retrospective cohort; no exact historical odds.",
        "No lineup, injury, rest, venue, referee or red-card evidence.",
        "Final result establishes only a descriptive candidate improvement.",
      ],
    };
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } catch (error) {
    process.stderr.write(`Fitted-goal comparison refused: ${error.message}\n`);
    process.exitCode = 1;
  }
}
