import "server-only";
import { summarizeMatch } from "../risk/match-context.ts";
import { contextMode } from "../risk/rollout.ts";

import type { UtcInstant } from "../../domain/calendar.ts";
import { marketRules, validateMarketGroup, validateMarketSnapshot, type SourceGroup } from "../../domain/markets.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { readArchivedFixtureContext } from "../evidence/fixture-context-evidence.ts";
import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { buildFixtureModelEvidence } from "../evidence/fixture-model-evidence.ts";
import { LIVE_FORECAST_CASCADE, SUPPORTED_REGULATION_FORECAST_CASCADE, type FallbackContext, type ForecastCascade,
  type LocalForecastAbstention, type ResolvedForecastCandidate } from "../fallback/fallback-contract.ts";
import { localGoalFirstHalfShare, readLiveLocalGoalHistory, type LocalGoalTarget } from "./live-local-history.ts";
import { estimateLocalGoals, goalProbabilities, hasLocalGoalSamples, localGoalDefaults, localGoalModelVersion } from "./local-goals-model.ts";

import { estimateSparseLocalGoalPrior, SPARSE_LOCAL_GOAL_PRIOR_VERSION, verifiesSparseLocalGoalPrior } from "./sparse-local-goal-prior.ts";
import { fitCompetitionGoalModel, fittedGoalMarketProbabilities, fittedGoalModelVersion,
  scoreFittedCompetitionGoals } from "./fitted-goals-model.ts";

const archiveContextBudgetMs = 300;
/** Bump when live local-market qualification changes so hourly forecast jobs are reissued. */
export const LIVE_LOCAL_GOAL_QUALIFICATION_VERSION = "local-goal-market-proof-v3";
type SparsePriorAuthority = Readonly<{
  competitionReference: string;
  comparable: readonly Readonly<{ providerIds: readonly number[]; qualificationRef: string }>[];
  verify(reference: string): boolean;
}>;

async function readComparableCompetitionIds(database: DatabaseRuntime, target: LocalGoalTarget, authority: SparsePriorAuthority) {
  const reviewedCohorts = authority.comparable.filter(({ qualificationRef }) => authority.verify(qualificationRef));
  const { externalFixtureId } = target;
  if (!reviewedCohorts.length || externalFixtureId === null) return null;
  return database.query(async (tx) => {
    const row = await tx.footballFixture.findFirst({ where: { id: target.fixtureId, provider: "api-football",
      externalId: BigInt(externalFixtureId), homeTeamId: target.homeTeamId, awayTeamId: target.awayTeamId,
      kickoff: new Date(target.kickoffAt) }, select: { season: { select: { competition: { select: { id: true,
        providers: { where: { provider: "api-football" }, select: { externalId: true } } } } } } } });
    const competition = row?.season.competition;
    const group = reviewedCohorts.find(({ providerIds }) =>
      competition?.providers.some(({ externalId }) => providerIds.includes(Number(externalId))));
    if (!competition || !group) return null;
    const mappings = await tx.footballCompetitionProvider.findMany({ where: { provider: "api-football",
      externalId: { in: group.providerIds.map((id) => BigInt(id)) } }, select: { competitionId: true } });
    const competitionIds = [...new Set(mappings.map(({ competitionId }) => competitionId))];
    return competitionIds.length === group.providerIds.length && competitionIds.includes(competition.id)
      ? { primaryCompetitionId: competition.id, competitionIds, qualificationRef: group.qualificationRef } : null;
  });
}

/** Verify the numerical source and point-in-time proof for a local regulation market. */
export function verifiesLocalGoalMarket(candidate: ResolvedForecastCandidate, expected: FallbackContext, group: SourceGroup,
  verifySparsePrior?: (reference: string) => boolean): boolean {
  const item = candidate.markets[group];
  if (!item.available || item.provenance.kind !== "local-engine" ||
    item.provenance.evidenceHash !== expected.evidenceHash || evidenceFingerprint(candidate.context) !== evidenceFingerprint(expected) ||
    item.timestamps.generatedAt !== item.timestamps.retrievedAt || item.timestamps.retrievedAt < expected.context.analysisAt ||
    item.timestamps.retrievedAt >= expected.context.kickoffAt) return false;
  const { rates, sample, modelVersion, sparsePrior, dixonColes } = item.provenance;
  let probabilities: ReturnType<typeof goalProbabilities>[SourceGroup];
  if (sparsePrior) {
    if (dixonColes !== undefined || modelVersion !== SPARSE_LOCAL_GOAL_PRIOR_VERSION || !verifySparsePrior?.(sparsePrior.qualificationRef) ||
      !verifiesSparseLocalGoalPrior(sparsePrior, sample.matches)) return false;
    probabilities = goalProbabilities(rates.home, rates.away)[group];
  } else if (modelVersion === fittedGoalModelVersion()) {
    if (!dixonColes || !/^[a-f0-9]{64}$/u.test(dixonColes.artifactHash) || !/^[a-f0-9]{64}$/u.test(dixonColes.trainingHash) ||
      dixonColes.dependence !== "dixon-coles" || !dixonColes.connectedTeamHistory || dixonColes.usesSparsePrior ||
      dixonColes.trainingHash !== item.provenance.historyHash || dixonColes.trainingMatches !== sample.matches ||
      dixonColes.homeEffectiveMatches !== sample.homeEffectiveMatches || dixonColes.awayEffectiveMatches !== sample.awayEffectiveMatches ||
      !hasLocalGoalSamples(dixonColes.competitionEffectiveMatches, dixonColes.homeEffectiveMatches, dixonColes.awayEffectiveMatches)) return false;
    const fittedProbabilities = fittedGoalMarketProbabilities(rates.home, rates.away, dixonColes.rho);
    if (!fittedProbabilities) return false;
    probabilities = fittedProbabilities[group];
  } else {
    if (modelVersion !== localGoalModelVersion() || dixonColes !== undefined ||
      !hasLocalGoalSamples(sample.matches, sample.homeEffectiveMatches, sample.awayEffectiveMatches)) return false;
    probabilities = goalProbabilities(rates.home, rates.away)[group];
  }
  try {
    const expectedGroup = validateMarketGroup(group, { source: "local-engine", period: marketRules.period,
      probabilities, ...(group === "total-goals" ? { line: marketRules.totalGoalsLine } : {}) });
    return expectedGroup.valid && evidenceFingerprint(expectedGroup.markets[0]) === evidenceFingerprint(item.market);
  } catch { return false; }
}

/** Read only point-in-time regulation results for the target's canonical league.
 * No fixture needs a prediction cycle to be useful as historical evidence. */
export function createLiveLocalEngine(database: DatabaseRuntime, options: Readonly<{
  verifyPrivateUse?: () => boolean; sparsePrior?: SparsePriorAuthority; dixonColesShadowEnabled?: boolean;
}> = {}) {
  const { verifyPrivateUse, sparsePrior } = options;
  const dixonColesShadowEnabled = options.dixonColesShadowEnabled === true;
  return async (expected: FallbackContext, ai: Pick<ResolvedForecastCandidate["audit"], "aiStatus" | "aiReason">, clock: () => UtcInstant,
    check: () => void, cascade?: ForecastCascade): Promise<ResolvedForecastCandidate |
      Readonly<{ unavailable: LocalForecastAbstention }> | null> => {
    const context = expected.context;
    check();
    if (context.cutoffAt > context.analysisAt || context.analysisAt >= context.kickoffAt) return null;
    const supported = cascade === SUPPORTED_REGULATION_FORECAST_CASCADE;
    const target = { fixtureId: context.fixtureId, externalFixtureId: context.externalFixtureId, homeTeamId: context.home.teamId,
      awayTeamId: context.away.teamId, kickoffAt: context.kickoffAt };
    const rows = await database.query((tx) => readLiveLocalGoalHistory(tx, null, context.cutoffAt, target));
    check();
    if (!supported && !rows.length) return null;
    const archivedContext = !supported && verifyPrivateUse && rows.length ? await boundedArchivedContext(verifyPrivateUse) : null;
    async function boundedArchivedContext(verify: () => boolean) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([readArchivedFixtureContext(database, context, verify, controller.signal).catch(() => null),
          new Promise<null>((resolve) => { timer = setTimeout(resolve, archiveContextBudgetMs, null); })]);
      } finally { clearTimeout(timer); controller.abort(); }
    }
    check();
    const fixtureIdentity = { fixtureId: target.fixtureId, homeTeamId: target.homeTeamId, awayTeamId: target.awayTeamId,
      forecastAt: context.cutoffAt, kickoffAt: target.kickoffAt };
    const primaryCompetitionId = rows[0]?.competitionId;
    const evidence = primaryCompetitionId ? buildFixtureModelEvidence({
      fixture: { ...fixtureIdentity, competitionId: primaryCompetitionId }, history: rows,
      ...(archivedContext?.competitionId === primaryCompetitionId ? { archivedContext } : {}) }) : null;
    const forecast = evidence ? estimateLocalGoals({ fixture: evidence.fixture,
      history: evidence.history.map(({ halfTime, ...result }) => { void halfTime; return result; }) }) : null;
    let prior: ReturnType<typeof estimateSparseLocalGoalPrior> = null;
    if (supported && !forecast?.expectedGoals) {
      const competitionQualified = sparsePrior?.verify(sparsePrior.competitionReference);
      if (sparsePrior && competitionQualified && evidence && primaryCompetitionId) {
        prior = estimateSparseLocalGoalPrior({ fixture: evidence.fixture, history: evidence.history,
          primaryCompetitionId, qualificationRef: sparsePrior.competitionReference });
      }
      if (sparsePrior && !prior) {
        const comparable = await readComparableCompetitionIds(database, target, sparsePrior);
        if (comparable) {
          const { primaryCompetitionId, competitionIds, qualificationRef } = comparable;
          const history = await database.query((tx) => readLiveLocalGoalHistory(tx, primaryCompetitionId, context.cutoffAt, target, competitionIds));
          prior = estimateSparseLocalGoalPrior({ fixture: { ...fixtureIdentity, competitionId: primaryCompetitionId },
            history, primaryCompetitionId, comparableCompetitionIds: competitionIds, qualificationRef });
        }
      }
      if (!prior) {
        if (!rows.length) return { unavailable: "insufficient-competition-history" } as const;
        if (!competitionQualified) return { unavailable: "sparse-prior-unqualified" } as const;
        const sufficientHistory = (forecast?.diagnostics.effectiveMatches ?? 0) >= localGoalDefaults.minimumMatches;
        return { unavailable: sufficientHistory ? "invalid-local-score-model" : "insufficient-competition-history" } as const;
      }
    }
    check();
    let dixonShadow: ReturnType<typeof scoreFittedCompetitionGoals> | null = null;
    let dixonTrainingHash: string | null = null, dixonTrainingMatches: number | null = null;
    if (dixonColesShadowEnabled && !prior && evidence && primaryCompetitionId) {
      const fit = fitCompetitionGoalModel({
        competitionId: primaryCompetitionId,
        asOf: context.cutoffAt,
        history: evidence.history.map(({ halfTime, ...result }) => { void halfTime; return result; }),
      });
      if (fit.status === "fitted") {
        const score = scoreFittedCompetitionGoals(fit.artifact, evidence.fixture);
        if (score.status === "scored") {
          dixonShadow = score;
          dixonTrainingHash = fit.artifact.training.historyHash;
          dixonTrainingMatches = fit.artifact.training.matches;
        }
      }
    }
    const at = clock();
    const fittedCandidate = dixonShadow?.status === "scored" ? dixonShadow : null;
    const expectedGoals = prior?.rates ?? fittedCandidate?.expectedGoals ?? forecast?.expectedGoals;
    const probabilities = prior ? goalProbabilities(prior.rates.home, prior.rates.away)
      : fittedCandidate?.probabilities ?? forecast?.probabilities;
    if (at < context.analysisAt || at >= context.kickoffAt) return null;
    if (!expectedGoals || !probabilities) return supported ? { unavailable: "invalid-local-score-model" } as const : null;
    const result = validateMarketSnapshot({
      "match-result": { source: "local-engine", period: marketRules.period, probabilities: probabilities["match-result"] },
      "total-goals": { source: "local-engine", period: marketRules.period, line: marketRules.totalGoalsLine,
        probabilities: probabilities["total-goals"] },
      "both-teams-to-score": { source: "local-engine", period: marketRules.period, probabilities: probabilities["both-teams-to-score"] },
    });
    if (!Object.values(result.markets).every((entry) => entry.available)) {
      return supported ? { unavailable: "invalid-local-score-model" } as const : null;
    }
    const firstHalfShare = !supported && evidence ? localGoalFirstHalfShare(evidence.history) : undefined;
    const sample = prior?.sample ?? (fittedCandidate ? { matches: dixonTrainingMatches!,
      homeEffectiveMatches: fittedCandidate.evidence.homeEffectiveMatches, awayEffectiveMatches: fittedCandidate.evidence.awayEffectiveMatches }
      : forecast!.diagnostics);
    const provenance = { kind: "local-engine" as const,
      ...(evidence && !prior && contextMode() !== "off" && {
        matchContext: summarizeMatch(evidence.fixture, evidence.history, probabilities["match-result"]["home-win"],
          probabilities["match-result"]["away-win"]),
      }),
      modelVersion: prior ? SPARSE_LOCAL_GOAL_PRIOR_VERSION : fittedCandidate ? fittedGoalModelVersion() : forecast!.modelVersion,
      historyHash: prior?.historyHash ?? dixonTrainingHash ?? forecast!.historyHash, evidenceHash: expected.evidenceHash,
      rates: { ...expectedGoals, ...(firstHalfShare === undefined ? {} : { firstHalfShare }) },
      sample: { matches: sample.matches, homeEffectiveMatches: sample.homeEffectiveMatches, awayEffectiveMatches: sample.awayEffectiveMatches },
      ...(fittedCandidate ? { dixonColes: { artifactHash: fittedCandidate.artifactHash, trainingHash: dixonTrainingHash!,
        trainingMatches: dixonTrainingMatches!, rho: fittedCandidate.rho, dependence: fittedCandidate.dependence,
        competitionEffectiveMatches: fittedCandidate.evidence.competitionEffectiveMatches,
        homeEffectiveMatches: fittedCandidate.evidence.homeEffectiveMatches, awayEffectiveMatches: fittedCandidate.evidence.awayEffectiveMatches,
        connectedTeamHistory: true as const, usesSparsePrior: false as const } } : {}),
      ...(prior ? { sparsePrior: prior.proof } : {}) };
    const markets = Object.fromEntries(Object.entries(result.markets).map(([family, market]) => [family, market.available ? {
      ...market, fallback: null, timestamps: { generatedAt: at, retrievedAt: at, providerUpdatedAt: null },
      provenance, flags: ["unknown-provider-update-time"],
    } : market])) as ResolvedForecastCandidate["markets"];
    return freezeEvidence({ context: expected, markets, issues: result.issues, audit: {
      ...ai,
      providerStatus: "not-requested", providerReason: null, sourceCascade: LIVE_FORECAST_CASCADE, localStatus: "candidate",
    }, reasons: [
      { text: prior ? "Sparse team history. The estimate uses a verified scoring baseline with high uncertainty."
        : "The local engine estimates regulation-time scores from verified results for this league and both teams.", sourceUrls: [] },
      { text: "Double chance is derived from the same home, draw and away probability group.", sourceUrls: [] },
    ], uncertainty: { text: "This local estimate is provisional. Player availability and context effects are outside the fitted score model.", sourceUrls: [] } });
  };
}
