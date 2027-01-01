import "server-only";
import { z } from "zod";
import { bookingQuoteSchema, outcomeKey, type BookingQuote, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import type { FeaturedPrediction } from "../../domain/extended-markets.ts";
import { featuredNetReturnSchema, modeledFeaturedReturn, validLocalFeaturedDecisionTime, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import { officialLineOrder, type OfficialBestPickPolicy } from "../../domain/official-best-pick.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readFixturePickPredictions } from "../predictions/fixture-pick-store.ts";
import { assessForecast, readRiskPolicy, riskContexts } from "../risk/risk-service.ts";
import { contextMode } from "../risk/rollout.ts";
import { availabilityRows, exactBookingQuote, quoteKey } from "../slips/availability-store.ts";
import { bookingTargets } from "../slips/bookmaker-targets.ts";
import { approvedCatalogue, catalogueScope } from "../slips/fixture-union.ts";
import { featuredPickIdentity } from "./featured-pick-presentation.ts";
import { officialPickOutcomes, readOfficialFeaturedDecisions } from "./official-best-pick-store.ts";
import type { feedSql } from "./feed-read.ts";

type Tx = Prisma.TransactionClient;
type Occurrence = { fixtureId: string; cycleId: string; revisionId: string; kickoff: Date };
type Outcome = ReturnType<typeof officialPickOutcomes>[number];
const version = "local-regional-v1";
const compare = (a: string, b: string) => a < b ? -1 : Number(a > b);
const policyScope = (target: BookingTarget, revision: number, policy: OfficialBestPickPolicy) =>
  evidenceFingerprint({ version, target: catalogueScope(target), revision, policy, context: contextMode() });

/** v11 ranking, one verified regional book. No synthetic reference bookmaker or quote ID. */
export function regionalWinner(outcomes: readonly Outcome[], offers: ReadonlyMap<string, BookingQuote>,
  safety: ReadonlyMap<string, number>, at: number, kickoffAt: number, policy: OfficialBestPickPolicy) {
  if (!validLocalFeaturedDecisionTime(kickoffAt, at)) return;
  const candidates = outcomes.flatMap(pick => {
    const key = outcomeKey(pick.marketKey, pick.selection), conservative = safety.get(key);
    const quote = offers.get(key), binding = verifiedLocalFeaturedBinding(pick.marketKey, pick.selection);
    const price = quote && parseDecimalOdds(quote.price);
    if (!quote || !price || !binding || !conservative || conservative <= 0 || !Number.isFinite(conservative) ||
      quote.checkedAt > at || quote.expiresAt <= at || at - quote.checkedAt > policy.quoteFreshnessMs ||
      !Number.isInteger(pick.confidence) || pick.confidence > 100 || pick.confidence < policy.minimumConfidence ||
      pick.settlementProbabilities.win < policy.minimumWinProbability) return [];
    const expected = modeledFeaturedReturn(pick.settlementProbabilities, price, binding.terms);
    if (!featuredNetReturnSchema.safeParse(expected).success) return [];
    return [{ marketKey: pick.marketKey, selection: pick.selection, confidence: pick.confidence, probability: pick.settlementProbabilities.win,
      model: pick.modelVersion, conservative, quote, expected, scaled: price.scaled }];
  });
  const best = candidates.sort((a, b) => b.conservative - a.conservative || b.probability - a.probability ||
    b.confidence - a.confidence || officialLineOrder(a) - officialLineOrder(b) ||
    (a.scaled === b.scaled ? 0 : a.scaled > b.scaled ? -1 : 1) || compare(a.marketKey, b.marketKey) || compare(a.selection, b.selection))[0];
  if (!best) return;
  const { scaled, ...winner } = best;
  void scaled;
  return winner;
}

async function targets(tx: Tx, at: number, country?: string) {
  if (process.env.GOAL_HINT_FIXTURE_UNION !== "true") return [];
  return (await bookingTargets(tx, country)).filter(t => {
    const approval = approvedCatalogue(t.country, at);
    return approval?.providerKey === t.providerKey && approval.evidence === t.evidence;
  });
}

const open = (at: number) => Prisma.sql`f.status='scheduled' AND c.state='open'
  AND f.kickoff=c.kickoffAt AND c.cutoffAt>${new Date(at)} AND NOT EXISTS (
    SELECT 1 FROM FixtureLifecycleState ls WHERE ls.fixtureId=f.id AND (ls.issue IS NOT NULL OR ls.actualStartedAt IS NOT NULL))`;

/** Append only. Replaying a revision with identical price evidence cannot renew its observation. */
export async function recordRegionalPicks(tx: Tx, ids: string[], at: number) {
  if (!ids.length || process.env.GOAL_HINT_FIXTURE_UNION !== "true") return;
  const books = await targets(tx, at);
  if (!books.length) return;
  const occurrences = await tx.$queryRaw<(Occurrence & { competitionId: string; publishedAt: Date })[]>(Prisma.sql`
    SELECT f.id fixtureId,c.id cycleId,p.id revisionId,f.kickoff,s.competitionId,p.publishedAt
    FROM PredictionSet p JOIN FootballFixture f ON p.fixtureId=f.id JOIN FootballSeason s ON s.id=f.seasonId
    JOIN PredictionCycle c ON c.id=f.activeCycleId AND c.currentSetId=p.id AND c.id=p.cycleId
    WHERE p.id IN (${Prisma.join(ids)}) AND p.publishedAt<=${new Date(at)} AND ${open(at)}`);
  const source = await readOfficialFeaturedDecisions(tx, ids, at);
  const pending = occurrences.filter(o => source.get(o.revisionId)?.status === "abstained");
  if (!pending.length) return;
  const revisions = pending.map(o => o.revisionId);
  const { revision, policy } = await readRiskPolicy(tx), official = getRuntimePolicy().choices.officialBestPick;
  const rows = await readFixturePickPredictions(tx, revisions), contexts = await riskContexts(tx, revisions);
  const qualified = pending.map(o => {
    const picks = rows.get(o.revisionId) ?? [];
    const risk = assessForecast(picks, o.competitionId, +o.kickoff, +o.publishedAt, policy, at, contexts.get(o.revisionId));
    return { ...o, kickoffAt: +o.kickoff, outcomes: officialPickOutcomes(picks, o),
      safety: new Map([...risk].flatMap(([key, r]) => r.eligible ? [[key, r.conservative] as const] : [])) };
  });
  for (const target of books) {
    const scope = policyScope(target, revision, official);
    const grouped = new Map<string, Map<string, BookingQuote>>();
    for (const row of await availabilityRows(tx, qualified, target.id, at, target.selectedAt)) {
      const quote = exactBookingQuote(row);
      if (!quote) continue;
      const offers = grouped.get(row.fixtureId) ?? new Map<string, BookingQuote>();
      offers.set(outcomeKey(row.marketKey, row.pickKey), quote);
      grouped.set(row.fixtureId, offers);
    }
    const data = qualified.map(o => {
      const offers = grouped.get(o.fixtureId) ?? new Map<string, BookingQuote>();
      const winner = regionalWinner(o.outcomes, offers, o.safety, at, o.kickoffAt, official);
      const decision = { version, revision, cycleId: o.cycleId, fixtureId: o.fixtureId, offers: offers.size,
        ...(winner ? { winner } : { reason: offers.size ? "no-eligible-outcome" : "no-verified-offer" }) };
      const id = evidenceFingerprint({ scope, revisionId: o.revisionId, kickoff: +o.kickoff, decision });
      return { id, revisionId: o.revisionId, targetId: target.id, scope, kickoff: o.kickoff, decidedAt: new Date(at), decision };
    });
    await tx.regionalBestPick.createMany({ data, skipDuplicates: true });
  }
}

const stored = z.object({ version: z.literal(version), fixtureId: z.string(), cycleId: z.string(),
  winner: z.object({ marketKey: z.string(), selection: z.string(), quote: bookingQuoteSchema,
    probability: z.number().min(0.5).max(1), confidence: z.int().min(0).max(100) }) });

export async function regionalPicks(tx: Tx, country: string | null | undefined, at: number, locale: string,
  filter: ReturnType<typeof feedSql> | string[]) {
  const result = new Map<string, { pick: FeaturedPrediction; kickoffAt: number; cycleId: string; frozen: false; status: "scheduled" }>();
  if (!approvedCatalogue(country, at) || !country || Array.isArray(filter) && !filter.length) return result;
  const [target] = await targets(tx, at, country);
  if (!target) return result;
  const policy = getRuntimePolicy().choices.officialBestPick;
  const scope = policyScope(target, (await readRiskPolicy(tx)).revision, policy);
  const query = Array.isArray(filter) ? Prisma.sql`FROM FootballFixture f JOIN PredictionCycle c ON c.id=f.activeCycleId
      WHERE c.currentSetId IN (${Prisma.join(filter)})` :
    Prisma.sql`${filter.cohortJoins} ${filter.searchJoin} WHERE ${filter.cohortWhere} AND c.currentSetId=${filter.displayedSet}`;
  const found = await tx.$queryRaw<Occurrence[]>(Prisma.sql`SELECT DISTINCT f.id fixtureId,c.id cycleId,c.currentSetId revisionId,f.kickoff
    ${query} AND ${open(at)} AND EXISTS (SELECT 1 FROM RegionalBestPick r WHERE r.revisionId=c.currentSetId
      AND r.targetId=${target.id} AND r.scope=${scope} AND r.kickoff=f.kickoff AND r.decidedAt<=${new Date(at)})`);
  for (let start = 0; start < found.length; start += 100) {
    const batch = found.slice(start, start + 100), ids = batch.map(o => o.revisionId);
    const source = await readOfficialFeaturedDecisions(tx, ids, at);
    const decisions = await tx.regionalBestPick.findMany({ where: { targetId: target.id, scope, revisionId: { in: ids },
      decidedAt: { lte: new Date(at) } }, orderBy: [{ decidedAt: "asc" }, { id: "asc" }] });
    const current = new Map(decisions.map(d => [d.revisionId, d]));
    const available = await availabilityRows(tx, batch.map(o => ({ ...o, kickoffAt: +o.kickoff })), target.id, at, target.selectedAt);
    const prices = new Map(available.map(r => [quoteKey(r.fixtureId, outcomeKey(r.marketKey, r.pickKey)), exactBookingQuote(r)]));
    for (const { fixtureId, revisionId, cycleId, kickoff } of batch) {
      const row = current.get(revisionId), value = stored.safeParse(row?.decision).data;
      if (!row || !value || source.get(revisionId)?.status !== "abstained" || +row.kickoff !== +kickoff ||
        value.fixtureId !== fixtureId || value.cycleId !== cycleId) continue;
      const { marketKey, selection, probability, confidence, quote } = value.winner;
      const fresh = prices.get(quoteKey(fixtureId, outcomeKey(marketKey, selection)));
      const identity = featuredPickIdentity(marketKey, selection, locale);
      if (identity && fresh && quote.checkedAt <= +row.decidedAt && at - quote.checkedAt <= policy.quoteFreshnessMs &&
        evidenceFingerprint(fresh) === evidenceFingerprint(quote)) result.set(fixtureId, { cycleId, kickoffAt: +kickoff,
          frozen: false, status: "scheduled", pick: { ...identity, probability, confidence, source: "local-engine",
            odds: quote.price, regionalBookmaker: target.name } });
    }
  }
  return result;
}
