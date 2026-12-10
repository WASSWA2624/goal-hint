import "server-only";

import { feedMarketPickIdentity } from "../../domain/feed-market-picks.ts";
import { isPlayedFinalStatus } from "../../domain/market-settlement.ts";
import { isMarketFamily } from "../../domain/markets.ts";
import { settleGoalSelection, type GoalSettlement } from "../../domain/score-distribution-markets.ts";
import { Prisma } from "../generated/prisma/client.ts";
import type { StoredCycle } from "../predictions/history-contract.ts";
import type { HistoryRow } from "../predictions/history-read.ts";
import { fixtureResultFromRow, fixtureResultMatchesCanonical, type StoredFixtureResult } from "../results/result-read.ts";
import { settlementContextFor, type SettlementFixture } from "../settlement/settlement-read.ts";

export type FeaturedSettlementPick = Readonly<{ key: string; selection: string }>;
type FixtureFacts = SettlementFixture & Readonly<{ fixtureId: string; kickoff: Date | null;
  issue: string | null; resultId: string | null; cycleState: StoredCycle["state"] | null; voidReason: StoredCycle["voidReason"] }>;

/** Resolve the same canonical market and outcome the view chose, including period, team scope and payout terms. */
export function settleFeaturedPick(pick: FeaturedSettlementPick, fixture: FixtureFacts, result: StoredFixtureResult | null): GoalSettlement {
  const settle = featuredSettlementEvaluator(fixture, result);
  return settle(pick);
}

function featuredSettlementEvaluator(fixture: FixtureFacts, result: StoredFixtureResult | null, matchesAsOf?: number) {
  const verified = result !== null && result.fixtureId === fixture.fixtureId && fixture.kickoff !== null &&
    result.observedAt > fixture.kickoff.getTime() && (matchesAsOf === undefined || result.observedAt <= matchesAsOf) &&
    fixtureResultMatchesCanonical(fixture, result, fixture.issue) ? result : null;
  const context = settlementContextFor(fixture, verified, fixture.issue,
    { state: fixture.cycleState ?? "closed", voidReason: fixture.voidReason });
  const observedAt = fixture.regulationVerifiedAt?.getTime();
  const catalogScore = matchesAsOf !== undefined && !fixture.resultId && !fixture.issue && !!fixture.kickoff &&
    observedAt !== undefined && observedAt > fixture.kickoff.getTime() && observedAt <= matchesAsOf &&
    isPlayedFinalStatus(context.status) && !!fixture.regulationEvidenceRef &&
    fixture.regulationHome !== null && fixture.regulationAway !== null
    ? { verified: true as const, period: "regulation-including-stoppage-time" as const, home: fixture.regulationHome, away: fixture.regulationAway } : null;
  const half = verified?.halfTime;
  const scoring = { ...context, regulationScore: context.regulationScore ?? catalogScore, halfTimeScore: half ? { verified: half.verified, period: half.period, home: half.home, away: half.away } : null };
  return (pick: FeaturedSettlementPick) => {
    const identity = feedMarketPickIdentity(isMarketFamily(pick.key) ? `${pick.key}:${pick.selection}` : `${pick.key}~${pick.selection}`);
    return settleGoalSelection(identity?.definition, identity?.selection ?? pick.selection, scoring);
  };
}

async function readSettlementFacts(tx: Prisma.TransactionClient, fixtureIds: readonly string[], cycleId?: string, matchesAsOf?: number) {
  const cycle = cycleId === undefined ? Prisma.sql`f.activeCycleId` : Prisma.sql`${cycleId}`;
  const facts = await tx.$queryRaw<FixtureFacts[]>(Prisma.sql`SELECT f.id AS fixtureId,f.kickoff,f.status,
    f.regulationHome,f.regulationAway,f.regulationVerifiedAt,f.regulationEvidenceRef,
    c.state AS cycleState,c.voidReason,life.issue,resultState.resultId
    FROM FootballFixture f LEFT JOIN PredictionCycle c ON c.id=${cycle} AND c.fixtureId=f.id
    LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id LEFT JOIN FixtureResultState resultState ON resultState.fixtureId=f.id
    WHERE f.id IN (${Prisma.join(fixtureIds)})`);
  const ids = [...new Set(facts.flatMap(({ resultId }) => resultId ? [resultId] : []))];
  const rows = ids.length ? await tx.$queryRaw<HistoryRow[]>(Prisma.sql`SELECT r.*,SHA2(CAST(body AS CHAR),256)=integrity AS validIntegrity
    FROM FixtureResult r WHERE r.id IN (${Prisma.join(ids)})`) : [];
  const results = new Map(rows.map((row) => [String(row.id), fixtureResultFromRow(row)]));
  return new Map(facts.map((fixture) => [fixture.fixtureId, featuredSettlementEvaluator(fixture,
    fixture.resultId ? results.get(fixture.resultId) ?? null : null, matchesAsOf)]));
}

/** Grade exact choices against one verified result per occurrence. */
export async function readFeaturedSettlements(tx: Prisma.TransactionClient,
  picks: ReadonlyMap<string, FeaturedSettlementPick>): Promise<ReadonlyMap<string, GoalSettlement>> {
  if (!picks.size) return new Map();
  const evaluators = await readSettlementFacts(tx, [...picks.keys()]);
  return new Map([...evaluators].map(([fixtureId, settle]) => [fixtureId, settle(picks.get(fixtureId)!)]));
}

/** A Matches view can evaluate retained catalog results without writing the official settlement ledger. */
export async function readMatchesForecastSettlements(tx: Prisma.TransactionClient,
  picks: ReadonlyMap<string, FeaturedSettlementPick>, asOf: number): Promise<ReadonlyMap<string, GoalSettlement>> {
  if (!picks.size) return new Map();
  const evaluators = await readSettlementFacts(tx, [...picks.keys()], undefined, asOf);
  return new Map([...evaluators].map(([fixtureId, settle]) => [fixtureId, settle(picks.get(fixtureId)!)]));
}

export async function readExactPickSettlementEvaluator(tx: Prisma.TransactionClient, fixtureId: string, cycleId?: string) {
  return (await readSettlementFacts(tx, [fixtureId], cycleId)).get(fixtureId);
}
