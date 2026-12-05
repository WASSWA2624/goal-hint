import "server-only";

import { utcInstantFromEpochMilliseconds, type UtcInstant } from "../../domain/calendar.ts";
import { decideLocalFeaturedPick } from "../../domain/local-featured-decision.ts";
import type { OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { readAcceptedBatchOfficialPicks } from "../matches/batch-official-picks.ts";
import { collectUpcomingLocalFeaturedCandidates } from "../matches/upcoming-featured-pick.ts";
import { frozenLocalFeaturedPickSchema, type FrozenLocalFeaturedPick } from "../matches/frozen-featured-picks.ts";
import { estimateOfficialBestPick } from "../matches/official-best-pick-store.ts";
import { storedCutoffFeaturedBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { readFeaturedGoalMarkets } from "./extended-market-read.ts";
import type { StoredRevision } from "./history-contract.ts";

export type CutoffFeaturedOptions = Readonly<{ extendedMarkets: boolean; oddsPermitted(): boolean; officialPolicy?: OfficialBestPickPolicy }>;
type FixtureOccurrence = Readonly<{ id: string; kickoff: Date | null; homeTeamId: string; awayTeamId: string }>;

export async function freezeCutoffLocalFeaturedPick(tx: Prisma.TransactionClient, fixture: FixtureOccurrence,
  revision: StoredRevision, effectiveCloseAt: UtcInstant, auditedAt: UtcInstant,
  { extendedMarkets, oddsPermitted, officialPolicy }: CutoffFeaturedOptions): Promise<FrozenLocalFeaturedPick | null> {
  const { kickoff, homeTeamId, awayTeamId } = fixture;
  const { kickoffAt, home, away } = revision.candidate.context.context;
  const beforeCutoff = effectiveCloseAt - 1;
  if (!kickoff || kickoff.getTime() !== kickoffAt || homeTeamId !== home.teamId || awayTeamId !== away.teamId ||
    beforeCutoff < revision.publishedAt || beforeCutoff >= kickoffAt) return null;
  const decisionAt = utcInstantFromEpochMilliseconds(beforeCutoff);
  const identity = { fixtureId: fixture.id, cycleId: revision.cycleId, revisionId: revision.id, kickoffAt, decisionAt };
  const batch = (await readAcceptedBatchOfficialPicks(tx, [revision.id], decisionAt)).get(revision.id);
  if (batch) {
    if (batch.fixtureId !== fixture.id || batch.cycleId !== revision.cycleId || batch.runId !== revision.runId ||
      batch.kickoffAt !== kickoffAt || batch.publishedAt !== revision.publishedAt || !batch.decision) return null;
    return frozenLocalFeaturedPickSchema.parse({ ...identity, homeTeamId, awayTeamId, decisionAt: batch.decision.selectedAt,
      decision: batch.decision, batch: { runId: batch.runId, publicationReceiptId: batch.publicationReceiptId } });
  }
  const readQuotes = () => storedCutoffFeaturedBookmakerQuotes(tx, identity, auditedAt);
  const official = officialPolicy && await estimateOfficialBestPick(tx, identity, { policy: officialPolicy, oddsPermitted }, readQuotes);
  if (official) return frozenLocalFeaturedPickSchema.parse({ ...identity, homeTeamId, awayTeamId, decision: official });
  const markets = Object.values(revision.candidate.markets).flatMap((entry) => entry.available ? [entry] : []);
  const goals = extendedMarkets ? (await readFeaturedGoalMarkets(tx, [revision.id])).get(revision.id) : undefined;
  const candidates = collectUpcomingLocalFeaturedCandidates({ markets }, goals);
  if (candidates === null) return null;
  const quotesPermitted = oddsPermitted();
  const quotes = quotesPermitted ? await readQuotes() : undefined;
  const decision = decideLocalFeaturedPick({ fixtureId: fixture.id, kickoffAt, decisionAt,
    outcomes: candidates.map(({ outcome }) => outcome), quotes, quotesPermitted });
  return frozenLocalFeaturedPickSchema.parse({ ...identity, homeTeamId, awayTeamId, decision });
}
