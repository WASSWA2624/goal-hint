import "server-only";
import { assessForecast, auditRisk, readRiskPolicy, riskContexts } from "../risk/risk-service.ts";

import { localFeaturedBookmakerBetIds, type LocalFeaturedBookmakerQuotes } from "../../domain/local-featured-decision.ts";
import { decideOfficialBestPick, isOfficialBestPickDecision, officialBestPickDecisionVersion,
  officialBestPickQuoteIsCurrent, type FeaturedPickDecision, type OfficialBestPickDecision, type OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { evidenceFingerprint, evidenceSerialize, freezeEvidence } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { readFixturePickPredictions, type FixturePickPrediction } from "../predictions/fixture-pick-store.ts";
import { historyFail } from "../predictions/history-contract.ts";
import { parseOfficialDecisionAudit, readAcceptedBatchOfficialPicks, type OfficialDecisionAuditRow } from "./batch-official-picks.ts";

export type OfficialBestPickOptions = Readonly<{ policy: OfficialBestPickPolicy; oddsPermitted(): boolean }>;
type DecisionOccurrence = Readonly<{ fixtureId: string; revisionId: string; cycleId: string; kickoffAt: number; decisionAt: number }>;

/** Use the bound double where MySQL's JSON number parser would round away an exact pick probability. */
export function storedFeaturedDecisionDocument(body: string | null, decision: FeaturedPickDecision | undefined, path: "$" | "$.decision") {
  const json = Prisma.sql`JSON_EXTRACT(${body}, '$')`;
  if (!isOfficialBestPickDecision(decision) || decision.status !== "priced") return json;
  const probability = `${path}.probability`, highest = `${path}.highestEligibleProbability`;
  const exactProbability = Prisma.sql`CAST(${decision.probability} AS DOUBLE)`;
  const exactHighest = Prisma.sql`CAST(${decision.highestEligibleProbability} AS DOUBLE)`;
  return Prisma.sql`IF(CAST(JSON_EXTRACT(${body}, ${probability}) AS DOUBLE) = ${exactProbability}
    AND CAST(JSON_EXTRACT(${body}, ${highest}) AS DOUBLE) = ${exactHighest}, ${json},
    JSON_SET(${json}, ${probability}, ${exactProbability}, ${highest}, ${exactHighest}))`;
}

/** An undefined result identifies revisions written before exhaustive pick storage. */
export async function estimateOfficialBestPick(tx: Prisma.TransactionClient, occurrence: DecisionOccurrence, options: OfficialBestPickOptions,
  loadQuotes: () => Promise<LocalFeaturedBookmakerQuotes | undefined>, auditId?: string): Promise<OfficialBestPickDecision | undefined> {
  const rows = (await readFixturePickPredictions(tx, [occurrence.revisionId])).get(occurrence.revisionId);
  if (!rows) return undefined;
  const { policy, revision } = await readRiskPolicy(tx);
  const source = await tx.predictionSet.findUniqueOrThrow({ where: { id: occurrence.revisionId },
    select: { publishedAt: true, fixture: { select: { season: { select: { competitionId: true } } } } } });
  const risks = assessForecast(rows, source.fixture.season.competitionId, occurrence.kickoffAt, +source.publishedAt, policy, occurrence.decisionAt,
    (await riskContexts(tx, [occurrence.revisionId])).get(occurrence.revisionId));
  const safety = new Map([...risks].flatMap(([key, risk]) => risk.eligible ? [[key, risk.conservative] as const] : []));
  const outcomes = officialPickOutcomes(rows, occurrence);
  const quotesPermitted = options.oddsPermitted();
  const { minimumConfidence, minimumWinProbability } = options.policy;
  const hasEligibleEstimate = outcomes.some(({ confidence, settlementProbabilities }) =>
    confidence >= minimumConfidence && settlementProbabilities.win >= minimumWinProbability);
  const quotes = quotesPermitted && hasEligibleEstimate ? await loadQuotes() : undefined;
  const decision = decideOfficialBestPick({ ...occurrence, outcomes, quotesPermitted, quotes, safety }, options.policy);
  if (auditId) await auditRisk(tx, "prediction", auditId, revision, occurrence.decisionAt, {
    revisionId: occurrence.revisionId, picks: Object.fromEntries(risks), result: decision.status, reason: decision.reason });
  return decision;
}

export function officialPickOutcomes(rows: readonly FixturePickPrediction[], occurrence: Pick<DecisionOccurrence, "fixtureId" | "cycleId">) {
  return rows.flatMap((row) => row.fixtureId === occurrence.fixtureId && row.cycleId === occurrence.cycleId &&
    row.status === "estimated" && row.source === "local-engine" && row.probability !== null && row.confidence !== null &&
    row.modelVersion !== null && row.lossProbability !== null && row.pushProbability !== null && row.halfWinProbability !== null &&
    row.halfLossProbability !== null ? [{ marketKey: row.marketKey, selection: row.pickKey, confidence: row.confidence,
      modelVersion: row.modelVersion, calibrationVersion: row.calibrationVersion, settlementProbabilities: {
        win: row.probability, loss: row.lossProbability, push: row.pushProbability, "half-win": row.halfWinProbability, "half-loss": row.halfLossProbability,
      } }] : []);
}

export async function appendOfficialBestPickRevision(tx: Prisma.TransactionClient, input: DecisionOccurrence & Readonly<{ triggerKey: string }>,
  options: OfficialBestPickOptions) {
  const { fixtureId, revisionId, cycleId, kickoffAt, decisionAt, triggerKey } = input;
  const decisionVersion = officialBestPickDecisionVersion, id = evidenceFingerprint({ revisionId, triggerKey, decisionVersion });
  const [existing] = await tx.$queryRaw<OfficialDecisionAuditRow[]>`SELECT *, integrity = SHA2(CAST(decisionJson AS CHAR CHARACTER SET utf8mb4), 256) AS valid
    FROM OfficialBestPickRevision WHERE revisionId = ${revisionId} AND triggerKey = ${triggerKey}`;
  if (existing) {
    if (existing.fixtureId !== fixtureId || existing.cycleId !== cycleId) return historyFail("invalid-state");
    return parseOfficialDecisionAudit(existing).decision;
  }
  const decision = await estimateOfficialBestPick(tx, input, options, async () => {
    const quotes = (await storedCurrentBookmakerQuotes(tx, [{ fixtureId, kickoffAt }], decisionAt, localFeaturedBookmakerBetIds)).get(fixtureId);
    return quotes && { ...quotes, provenance: "pre-match" };
  }, id);
  if (!decision) return undefined;
  const body = storedFeaturedDecisionDocument(evidenceSerialize(decision), decision, "$");
  const marketKey = decision.status === "priced" ? decision.marketKey : null;
  const pickKey = decision.status === "priced" ? decision.selection : null;
  await tx.$executeRaw`INSERT INTO OfficialBestPickRevision
    (id, revisionId, cycleId, fixtureId, triggerKey, decisionVersion, decidedAt, status, marketKey, pickKey, integrity, decisionJson)
    VALUES (${id}, ${revisionId}, ${cycleId}, ${fixtureId}, ${triggerKey}, ${decisionVersion}, ${new Date(decisionAt)}, ${decision.status},
      ${marketKey}, ${pickKey}, SHA2(CAST(${body} AS CHAR CHARACTER SET utf8mb4), 256), ${body})`;
  return decision;
}

/** The odds importer holds the fixture lock before changing the sealed odds state. */
export async function appendOfficialBestPickForOdds(tx: Prisma.TransactionClient,
  input: Readonly<{ fixtureId: string; kickoffAt: number; decisionAt: number; receiptId: string }>, options: OfficialBestPickOptions) {
  const { fixtureId, kickoffAt, decisionAt, receiptId } = input;
  const fixture = await tx.footballFixture.findUnique({ where: { id: fixtureId }, select: { activeCycleId: true, status: true } });
  if (fixture?.status !== "scheduled" || !fixture.activeCycleId) return;
  const cycleId = fixture.activeCycleId;
  const cycle = await tx.predictionCycle.findUnique({ where: { id: cycleId }, select: {
    state: true, kickoffAt: true, cutoffAt: true, currentSetId: true,
  } });
  if (cycle?.state !== "open" || !cycle.currentSetId || cycle.kickoffAt.getTime() !== kickoffAt || cycle.cutoffAt.getTime() <= decisionAt) return;
  const revisionId = cycle.currentSetId;
  if ((await readAcceptedBatchOfficialPicks(tx, [revisionId], decisionAt)).has(revisionId)) return;
  return appendOfficialBestPickRevision(tx, { fixtureId, kickoffAt, decisionAt, cycleId, revisionId, triggerKey: receiptId }, options);
}

async function readOfficialFeaturedDecisionAudits(tx: Prisma.TransactionClient, revisionIds: readonly string[], asOf: number) {
  const audits = new Map<string, ReturnType<typeof parseOfficialDecisionAudit>>();
  const ids = [...new Set(revisionIds)];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const rows = await tx.$queryRaw<OfficialDecisionAuditRow[]>(Prisma.sql`SELECT *,
      integrity = SHA2(CAST(decisionJson AS CHAR CHARACTER SET utf8mb4), 256) AS valid FROM (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY revisionId ORDER BY decidedAt DESC, sequence DESC) AS position
        FROM OfficialBestPickRevision WHERE revisionId IN (${Prisma.join(ids.slice(offset, offset + 400))}) AND decidedAt <= ${new Date(asOf)}
      ) ranked WHERE position = 1`);
    for (const row of rows) audits.set(row.revisionId, parseOfficialDecisionAudit(row));
  }
  return audits;
}

export async function readOfficialBestPickFixtureHistory(tx: Prisma.TransactionClient, fixtureId: string) {
  const rows = await tx.$queryRaw<OfficialDecisionAuditRow[]>`SELECT *,
    integrity = SHA2(CAST(decisionJson AS CHAR CHARACTER SET utf8mb4), 256) AS valid
    FROM OfficialBestPickRevision WHERE fixtureId = ${fixtureId} ORDER BY decidedAt DESC, sequence DESC LIMIT 25`;
  return rows.map(parseOfficialDecisionAudit);
}

export async function readOfficialFeaturedDecisions(tx: Prisma.TransactionClient, revisionIds: readonly string[], asOf: number) {
  const batch = await readAcceptedBatchOfficialPicks(tx, revisionIds, asOf);
  const audits = await readOfficialFeaturedDecisionAudits(tx, revisionIds.filter(id => !batch.has(id)), asOf);
  const decisions = new Map<string, OfficialBestPickDecision>([...audits].map(([revisionId, { decision }]) => [revisionId,
    decision.status === "priced" && !officialBestPickQuoteIsCurrent(decision.quote, asOf, decision.policy)
      ? freezeEvidence({ version: decision.version, policy: decision.policy, selectedAt: decision.selectedAt, status: "abstained",
        code: "NO_ELIGIBLE_BEST_PICK", reason: "no-verified-odds" }) : decision]));
  for (const [id, { decision }] of batch) if (decision) decisions.set(id, decision);
  return decisions;
}
