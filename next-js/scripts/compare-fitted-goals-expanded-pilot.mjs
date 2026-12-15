import path from "node:path";
import { readEvaluationFile } from "../src/server/evaluation/evaluation-archive.ts";
import { fitCompetitionGoalModel, scoreFittedCompetitionGoals } from "../src/server/intelligence/fitted-goals-model.ts";
import { marketSelections } from "../src/domain/markets.ts";
import { loadPilotAuthority } from "./lib/intelligence-pilot-archive.mjs";
import { madridKickoffAt, parsePilotCsv } from "./lib/intelligence-pilot-data.mjs";
import { defaultSelectivePredictionPolicy, selectSelectivePredictionThreshold, thresholdCoverage } from "../src/domain/selective-prediction.ts";

const [archive, manifestHash] = process.argv.slice(2);
const validHash = /^[a-f0-9]{64}$/u.test(manifestHash ?? "");
if (process.argv.length !== 4 || !validHash) {
  process.stderr.write("Usage: node --conditions=react-server scripts/compare-fitted-goals-expanded-pilot.mjs <pilot archive directory> <manifest SHA-256>\n");
  process.exitCode = 1;
} else {
  try {
    const root = path.resolve(archive);
    const authority = await loadPilotAuthority(root, manifestHash);
    const dataset = JSON.parse(await readEvaluationFile(path.join(root, "dataset.json")));
    authority.authorizeDataset(dataset);
    const csv = await readEvaluationFile(path.join(root, "zenodo-results.csv"));
    const rows = parsePilotCsv(csv);
    const slug = (name) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
    const competitionId = "zenodo:7831873:laliga-men";
    const teamId = (name) => `zenodo:7831873:team:${slug(name)}`;
    const targets = [];
    for (const row of rows) {
      if (row.Temporada !== "2022-23" || row.Resultado === "-" || row.Hora === "-- : --") continue;
      const kickoffAt = madridKickoffAt(row.Fecha, row.Hora);
      const result = /^(\d{1,2})-(\d{1,2})$/u.exec(row.Resultado);
      if (!result) throw new Error("Invalid expanded archive result.");
      targets.push({
        fixtureId: `zenodo:7831873:expanded:${slug(row["Equipo Local"])}:${slug(row["Equipo Visitante"])}:${row.sourceRow}`,
        competitionId,
        homeTeamId: teamId(row["Equipo Local"]),
        awayTeamId: teamId(row["Equipo Visitante"]),
        kickoffAt,
        forecastAt: kickoffAt - 86_400_000,
        cohort: "men",
        homeGoals: Number(result[1]),
        awayGoals: Number(result[2]),
      });
    }
    targets.sort((left, right) => left.forecastAt - right.forecastAt || left.fixtureId.localeCompare(right.fixtureId));
    if (targets.length < 100) throw new Error("Expanded cohort has fewer than 100 fixtures.");

    const evaluate = (entries) => {
      const totals = {
        independent: { samples: 0, wins: 0, brier: 0, logLoss: 0 },
        corrected: { samples: 0, wins: 0, brier: 0, logLoss: 0 },
      };
      const observations = {
        independent: { matchResult: [], over25: [], under25: [], bttsYes: [], bttsNo: [] },
        corrected: { matchResult: [], over25: [], under25: [], bttsYes: [], bttsNo: [] },
      };
      for (const target of entries) {
        const history = dataset.history.filter((row) => row.competitionId === competitionId
          && row.kickoffAt < target.forecastAt)
          .map((row) => ({ ...row, availableAt: row.kickoffAt + 86_400_000 }));
        const fit = fitCompetitionGoalModel({ competitionId, asOf: target.forecastAt, history });
        if (fit.status !== "fitted") continue;
        const independent = scoreFittedCompetitionGoals(fit.artifact, target, { lowScoreCorrection: false });
        const corrected = scoreFittedCompetitionGoals(fit.artifact, target);
        if (independent.status !== "scored" || corrected.status !== "scored") continue;
        const outcome = target.homeGoals > target.awayGoals ? "home-win"
          : target.awayGoals > target.homeGoals ? "away-win" : "draw";
        for (const [name, scored] of [["independent", independent], ["corrected", corrected]]) {
          const probabilities = scored.probabilities["match-result"];
          const selected = probabilities["home-win"] >= probabilities.draw && probabilities["home-win"] >= probabilities["away-win"]
            ? "home-win" : probabilities["away-win"] >= probabilities.draw ? "away-win" : "draw";
          const count = totals[name];
          count.samples++;
          if (selected === outcome) count.wins++;
          for (const key of marketSelections["match-result"]) {
            count.brier += (probabilities[key] - Number(key === outcome)) ** 2;
          }
          count.logLoss += -Math.log(Math.max(Number.EPSILON, probabilities[outcome]));
          observations[name].matchResult.push({
            probability: Math.max(...Object.values(probabilities)),
            correct: selected === outcome,
          });
          const total = scored.probabilities["total-goals"];
          const overSelected = total["over-2.5"] >= total["under-2.5"];
          const overOutcome = target.homeGoals + target.awayGoals > 2.5;
          observations[name][overSelected ? "over25" : "under25"].push({
            probability: overSelected ? total["over-2.5"] : total["under-2.5"],
            correct: overSelected === overOutcome,
          });
          const btts = scored.probabilities["both-teams-to-score"];
          const bttsSelected = btts.yes >= btts.no;
          const bttsOutcome = target.homeGoals > 0 && target.awayGoals > 0;
          observations[name][bttsSelected ? "bttsYes" : "bttsNo"].push({
            probability: bttsSelected ? btts.yes : btts.no,
            correct: bttsSelected === bttsOutcome,
          });
        }
      }
      for (const count of Object.values(totals)) {
        count.accuracy = count.samples ? count.wins / count.samples : null;
        count.meanBrier = count.samples ? count.brier / count.samples : null;
        count.meanLogLoss = count.samples ? count.logLoss / count.samples : null;
      }
      return { totals, observations };
    };

    const split = Math.floor(targets.length * 0.6);
    const validation = targets.slice(0, split);
    const final = targets.slice(split);
    const overall = evaluate(targets);
    const validationMetrics = evaluate(validation);
    const finalMetrics = evaluate(final);
    const thresholdPolicy = { ...defaultSelectivePredictionPolicy, minimumSample: 20, minimumCoverage: 0.05 };
    const thresholds = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
    const independentThreshold = selectSelectivePredictionThreshold(validationMetrics.observations.independent.matchResult, thresholdPolicy);
    const correctedThreshold = selectSelectivePredictionThreshold(validationMetrics.observations.corrected.matchResult, thresholdPolicy);
    const selectiveMarkets = {};
    for (const system of ["independent", "corrected"]) {
      const validationObservations = validationMetrics.observations[system];
      const finalObservations = finalMetrics.observations[system];
      selectiveMarkets[system] = {};
      for (const market of ["matchResult", "over25", "under25", "bttsYes", "bttsNo"]) {
        const validationThreshold = selectSelectivePredictionThreshold(validationObservations[market], thresholdPolicy);
        selectiveMarkets[system][market] = {
          validationSelected: validationThreshold,
          final: validationThreshold
            ? thresholdCoverage(finalObservations[market], validationThreshold.threshold, thresholdPolicy.confidenceZ)
            : null,
          validationCurve: thresholds.map((threshold) => thresholdCoverage(validationObservations[market], threshold, thresholdPolicy.confidenceZ)),
        };
      }
    }
    const coverageCurve = thresholds.map((threshold) => ({
      threshold,
      independent: thresholdCoverage(validationMetrics.observations.independent.matchResult, threshold),
      corrected: thresholdCoverage(validationMetrics.observations.corrected.matchResult, threshold),
    }));
    const report = {
      version: "fitted-goals-expanded-pilot-v1",
      productionQualified: false,
      source: "zenodo-7831873 LaLiga 2022-23",
      totalFixtures: targets.length,
      validationFixtures: validation.length,
      finalFixtures: final.length,
      chronology: "Forecast cutoff 24 hours before kickoff; history limited to earlier kickoff rows.",
      availabilityMethod: "Retrospective archive reconstruction; each prior result is dated at kickoff plus 24 hours.",
      overall: overall.totals,
      validation: validationMetrics.totals,
      finalBlock: finalMetrics.totals,
      selectivePolicy: thresholdPolicy,
      validationCoverageCurve: coverageCurve,
      validationSelected: { independent: independentThreshold, corrected: correctedThreshold },
      selectiveMarkets,
      finalSelective: {
        independent: independentThreshold ? thresholdCoverage(finalMetrics.observations.independent.matchResult, independentThreshold.threshold) : null,
        corrected: correctedThreshold ? thresholdCoverage(finalMetrics.observations.corrected.matchResult, correctedThreshold.threshold) : null,
      },
      limitations: [
        "No exact point-in-time bookmaker quotes.",
        "Archive result availability is reconstructed rather than an original provider receipt.",
        "No lineup, injury, rest, referee or red-card evidence.",
        "Descriptive single-league out-of-sample comparison only.",
        "No promotion claim or ROI claim.",
      ],
    };
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } catch (error) {
    process.stderr.write(`Expanded accuracy comparison refused: ${error.message}\n`);
    process.exitCode = 1;
  }
}
