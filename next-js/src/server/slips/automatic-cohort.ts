import "server-only";
import { recordRegionalPicks } from "../matches/regional-best-pick.ts";
import { activeMappingVersion, contextMode, countryPricingEnabled } from "../risk/rollout.ts";
import { readRiskPolicy } from "../risk/risk-service.ts";
import { assessPick } from "../../domain/selection-risk.ts";
import { bestSlipFixtureInterval, bestSlipFixtureWindow, automaticKickoffLeadMs } from "../../domain/best-slip-publication-hour.ts";
import { automaticSlipMinimumProbability } from "../../domain/best-slips.ts";
import { outcomeByKey, type BookingTarget } from "../../domain/bookmaker-availability.ts";
import { getPublicationDeadline, utcInstantFromEpochMilliseconds, type ReportingDate } from "../../domain/calendar.ts";
import { localFeaturedBookmakerBetIds } from "../../domain/local-featured-decision.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { officialBestPickQuoteIsEligible } from "../../domain/official-best-pick.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { SlipSelection } from "../../domain/slip-builder.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readOfficialFeaturedDecisions } from "../matches/official-best-pick-store.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { availabilityRows, checkpointDiscovery, exactBookingQuote, quoteKey } from "./availability-store.ts";
import { currentFeaturedSlipForecast, exactOffer, readSlipBatchDecisions } from "./best-slip-recommendations.ts";
import { discoveryKey, type DiscoveryFixture } from "./bookmaker-discovery.ts";
import { bookingTargets, targetSupported } from "./bookmaker-targets.ts";
import { manageBetCodesBookmakers } from "./manage-bet-codes.ts";
import { createStoredSlipCohort, type FeaturedSlipCursor } from "./slip-cohort.ts";
import { qualifiedEditorialSlipRevision, slipRevisionMatches } from "./slip-forecast.ts";
import { readSlipGoalExtensions } from "./slip-goal-forecast.ts";
import { automaticProvider, ProviderStop } from "./automatic-provider.ts";

const catalogueKeys = [...outcomeByKey.keys()];
type Alternative = Omit<SlipSelection, "bookmaker" | "odds" | "oddsBasis">;
type Fixture = DiscoveryFixture & { alternatives: Map<string, Alternative> };
export type TargetPool = { target: BookingTarget; selections: SlipSelection[]; partialCoverage: boolean };

async function forecastFixtures(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], at: number, runId?: string, rejected?: Map<string, number>) {
  const current = records.flatMap(record => {
    const { forecast, kickoffAt } = record;
    if (!forecast || kickoffAt === null || !record.cycleId || record.cycle?.state !== "open" ||
      record.cycle.mode !== "current" || record.status !== "scheduled" || forecast.publishedAt > at ||
      at >= getPublicationDeadline(kickoffAt) || runId && forecast.runId !== runId) return [];
    // A visible forecast can identify markets while its next revision is delayed.
    // Only the fully current reference can supply automatic slip selections.
    return [{ record, kickoffAt, revisionId: forecast.revisionId, ref: currentFeaturedSlipForecast(record, at) }];
  });
  if (!current.length) return [];
  const ids = current.map(item => item.revisionId);
  const independent = countryPricingEnabled();
  const [picks, revisions, extensions, quotes, decisions] = await Promise.all([
    tx.fixturePickPrediction.findMany({ where: { revisionId: { in: ids }, status: "estimated", probability: { not: null } },
      select: { revisionId: true, marketKey: true, pickKey: true, probability: true, confidence: true, source: true } }),
    storedRevisions(tx, ids), readSlipGoalExtensions(tx, ids),
    independent ? undefined : storedCurrentBookmakerQuotes(tx, current.map(item => item.record), at, localFeaturedBookmakerBetIds),
    independent ? undefined : runId ? readSlipBatchDecisions(tx, records, runId, at) : readOfficialFeaturedDecisions(tx, ids, at),
  ]);
  const byRevision = new Map<string, typeof picks>();
  for (const pick of picks) if (pick.revisionId) {
    const list = byRevision.get(pick.revisionId) ?? [];
    list.push(pick);
    byRevision.set(pick.revisionId, list);
  }
  const { policy } = await readRiskPolicy(tx);
  const mode = contextMode();
  const fixtures: Fixture[] = [];
  for (const { record, ref, kickoffAt, revisionId } of current) {
    const { fixtureId } = record;
    const home = record.homeTeam.name, away = record.awayTeam.name, league = record.competition.name;
    const prices = quotes?.get(fixtureId);
    if (!home || !away || !league) continue;
    const official = decisions?.get(revisionId), alternatives = new Map<string, Alternative>();
    for (const pick of byRevision.get(revisionId) ?? []) {
      const key = discoveryKey(pick), item = outcomeByKey.get(key);
      if (!item || pick.probability === null) continue;
      const offer = exactOffer(prices, { fixtureId, kickoffAt }, item.marketKey, item.pickKey, at);
      if (!independent && !offer) continue;
      if (item.legacy && record.forecast?.markets.some(m => m.market.family === item.legacy!.family && m.outcome && m.outcome.status !== "pending")) continue;
      if (!ref || pick.source !== "local-engine" || pick.probability < automaticSlipMinimumProbability || !item.binding ||
        !independent && (runId || official) && official?.status !== "priced") continue;
      if (official && offer && !officialBestPickQuoteIsEligible(offer, at, official.policy)) continue;
      const candidate: Alternative = { ...ref, competition: record.competition, family: item.marketFamily, selection: item.outcome,
        probability: pick.probability, source: "local-engine", ...(offer && { offer }), ...(pick.confidence !== null && { confidence: pick.confidence }) };
      const revision = revisions.get(revisionId), extension = extensions.get(revisionId);
      const result = revision?.candidate.markets["match-result"];
      const context = result?.available && result.provenance.kind === "local-engine" ? result.provenance.matchContext : null;
      const { reason } = assessPick({ ...candidate, ...(mode !== "off" && { context, enforceContext: mode === "enforce" }) }, policy, at);
      if (reason) {
        if (rejected) rejected.set(reason, (rejected.get(reason) ?? 0) + 1);
        continue;
      }
      if (qualifiedEditorialSlipRevision(candidate, revision, extension, at) &&
        slipRevisionMatches(candidate, revision ?? null, extension, at, { editorial: true })) alternatives.set(key, candidate);
    }
    fixtures.push({ fixtureId, kickoffAt, home, away, league, keys: catalogueKeys, priority: new Set(alternatives.keys()), alternatives });
  }
  return fixtures;
}

export type AutomaticContext = { database: DatabaseRuntime; competitionIds: readonly number[]; verifyPublicOdds(): boolean;
  rollingSlot?: number; day: ReportingDate; runId: string; deadline: number; now: () => number; staged?: boolean; storedOnly?: boolean; targetId?: number;
  signal?: AbortSignal | undefined; checkpoint?: () => Promise<void>; retrySearch?: boolean };

/** Search each scheduled occurrence once before forecasts finish. No booking or
 * selection is possible here. Expired gaps are retried by the normal publisher. */
export async function warmBookmakerDiscovery(context: AutomaticContext) {
  const { database, day, runId, now, deadline, signal } = context;
  const active = () => !signal?.aborted && now() < deadline && context.verifyPublicOdds();
  if (!active() || !context.competitionIds.length || context.storedOnly) return;
  const targets = await database.query(tx => bookingTargets(tx));
  const client = automaticProvider(database, day, runId, deadline, { now, signal });
  const window = bestSlipFixtureWindow(day);
  let catalog: Awaited<ReturnType<typeof manageBetCodesBookmakers>> | undefined;
  for (const target of targets) {
    if (!active()) break;
    if (context.targetId !== undefined && target.id !== context.targetId) continue;
    await context.checkpoint?.();
    const rows = await database.query(tx => tx.$queryRaw<{
      fixtureId: string; kickoff: Date; home: string; away: string; league: string;
    }[]>(Prisma.sql`SELECT f.id fixtureId, f.kickoff, h.name home, a.name away, c.name league
      FROM FootballFixture f
      JOIN FootballTeam h ON h.id=f.homeTeamId JOIN FootballTeam a ON a.id=f.awayTeamId
      JOIN FootballSeason s ON s.id=f.seasonId JOIN FootballCompetition c ON c.id=s.competitionId
      WHERE f.provider='api-football' AND EXISTS (SELECT 1 FROM FootballCompetitionProvider cp
        WHERE cp.competitionId=c.id AND cp.provider='api-football' AND cp.externalId IN (${Prisma.join(context.competitionIds)}))
        ${countryPricingEnabled() ? Prisma.empty : Prisma.sql`AND EXISTS (SELECT 1 FROM RunFixture r
          WHERE r.runId=${runId} AND r.fixtureId=f.id AND f.activeCycleId=r.cycleId AND f.kickoff=r.kickoffAt)`}
        AND f.status='scheduled' AND f.kickoff>=${new Date(Math.max(window.startInclusive,now()+automaticKickoffLeadMs))}
        AND f.kickoff<${new Date(window.endExclusive)} AND h.name<>'' AND a.name<>'' AND c.name<>''
        AND NOT EXISTS (SELECT 1 FROM BookmakerAvailability av WHERE av.targetId=${target.id}
          AND av.fixtureId=f.id AND av.kickoff=f.kickoff AND av.version=${activeMappingVersion()}
          AND av.footballDay=${new Date(day)} AND av.checkedAt>=${new Date(target.selectedAt ?? 0)})
      ORDER BY f.kickoff, f.id LIMIT 100`));
    if (!rows.length || !active()) continue;
    catalog ??= await manageBetCodesBookmakers(signal);
    const item = catalog.find(book => book.key === target.providerKey);
    if (!targetSupported(item, target.country)) continue;
    let checked = 0;
    for (let start = 0; start < rows.length && active(); start += 20) {
      await context.checkpoint?.();
      const fixtures = rows.slice(start, start + 20).map(row => ({
        ...row, kickoffAt: +row.kickoff, keys: catalogueKeys, priority: new Set<string>(),
      }));
      checked += await checkpointDiscovery(database, day, target, fixtures, client.forTarget(target), false, now, true, { runId });
    }
    console.info(JSON.stringify({ event: "automatic-discovery-warmup", day, country: target.country, scope: countryPricingEnabled() ? "scheduled" : "run",
      queued: rows.length, checked, usage: client.totals }));
  }
}

export async function discoverPools(context: AutomaticContext, rejected?: Map<string, number>): Promise<TargetPool[]> {
  const { database, day, runId, now, deadline, competitionIds } = context;
  const targets = (await database.query(tx => bookingTargets(tx))).filter(target => context.targetId === undefined || target.id === context.targetId);
  if (!targets.length) {
    console.info(JSON.stringify({ event: "automatic-discovery", day, runId, reason: "no-verified-default" }));
    return [];
  }
  // Preserve time for sealing and booking, including when a provider stalls.
  const discoverUntil = context.storedOnly ? deadline
    : deadline - Math.min(context.staged ? 30_000 : 300_000, Math.ceil((deadline - now()) / 3));
  const catalog = context.storedOnly ? [] : await manageBetCodesBookmakers(context.signal).catch(() => {
    console.warn(JSON.stringify({ event: "automatic-discovery", day, runId, reason: "catalog-unavailable" }));
    return null;
  });
  const client = context.storedOnly || !catalog ? null : automaticProvider(database, day, runId, discoverUntil, { now, signal: context.signal });
  const pools = targets.flatMap(target => {
    const item = catalog?.find(item => item.key === target.providerKey);
    if (!context.storedOnly && catalog && !targetSupported(item, target.country)) {
      console.info(JSON.stringify({ event: "automatic-discovery", day, runId, country: target.country, reason: "capabilities" }));
      return [];
    }
    return [{ target, selections: [] as SlipSelection[], partialCoverage: catalog === null,
      supportedFixtures: new Set<string>(), call: client?.forTarget(target), resolve: !!item?.supportsResolve, stop: "", checked: 0, hits: 0,
      counts: { supported: 0, unverified: 0, unsupported: 0 } }];
  });
  const asOf = utcInstantFromEpochMilliseconds(now()), interval = bestSlipFixtureInterval(day), window = bestSlipFixtureWindow(day);
  const hasTime = () => !context.signal?.aborted && now() < discoverUntil && context.verifyPublicOdds();
  const read = createStoredSlipCohort({ database: () => database, competitionIds: () => competitionIds, providerOdds: true });
  const query = new URLSearchParams({ start: interval.from, end: interval.to, status: "scheduled",
    market: publicPolicy.markets.join(","), sort: "kickoff", dir: "asc" });
  let after: FeaturedSlipCursor | undefined;
  const seen = new Set<string>();
  if (!context.storedOnly) await database.query(tx => tx.$executeRaw`DELETE FROM BookmakerAvailability WHERE kickoff<=UTC_TIMESTAMP(3) LIMIT 10000`);
  while (hasTime() && pools.length) {
    await context.checkpoint?.();
    const page = await read(query, { featured: true, catalogue: true, independentBands: true,
      automaticPage: { day, ...(after && { after }) }, minimumKickoffLeadMs: automaticKickoffLeadMs,
      ...(context.staged && { currentForecastsOnly: true, forecastRunId: runId, acceptedBatchOnly: true }) }, { now: () => asOf });
    if (page.asOf !== asOf || page.today !== day || page.range.startInclusive !== window.startInclusive ||
      page.range.endExclusive !== window.endExclusive) throw new Error("Unbound automatic cohort.");
    const fixtures: Fixture[] = [];
    for (let index = 0; index < page.records.length; index += 50) {
      const batch = page.records.slice(index, index + 50).filter(record => !seen.has(record.fixtureId));
      batch.forEach(record => seen.add(record.fixtureId));
      fixtures.push(...await database.query(tx => forecastFixtures(tx, batch, asOf, context.staged ? runId : undefined, rejected)));
    }
    const pending = await Promise.all(pools.map(async pool => {
      pool.partialCoverage ||= page.partialCoverage;
      const cached = await database.query(tx => availabilityRows(tx, fixtures, pool.target.id, now(), pool.target.selectedAt));
      const present = new Set(cached.map(row => quoteKey(row.fixtureId, discoveryKey(row))));
      pool.hits += present.size;
      const missing = (f: Fixture, key: string) => !present.has(quoteKey(f.fixtureId, key));
      const work = fixtures.filter(f => f.keys.some(key => missing(f, key)));
      // Avoid spending each short pass refreshing incomplete markets on the same fixtures.
      const checked = new Set(cached.map(row => row.fixtureId));
      const priority = (f: Fixture) => Number(!checked.has(f.fixtureId)) * 2 + Number([...f.priority].some(key => missing(f, key)));
      return { pool, work: work.sort((left, right) => priority(right) - priority(left)) };
    }));
    for (let offset = 0; client && hasTime() && pending.some(({ pool, work }) => !pool.stop && work.length > offset); offset += 20) {
      for (const { pool, work } of pending) {
        if (pool.stop || !hasTime() || work.length <= offset) continue;
        await context.checkpoint?.();
        try { pool.checked += await checkpointDiscovery(database, day, pool.target, work.slice(offset, offset + 20), pool.call!, pool.resolve, now, false, { runId }); }
        catch (error) {
          if (!(error instanceof ProviderStop)) throw error;
          pool.partialCoverage = true;
          if (error.reason !== "inconclusive" && error.reason !== "timeout") pool.stop = error.reason;
        }
      }
    }
    for (const pool of pools) {
      const rows = await database.query(tx => availabilityRows(tx, fixtures, pool.target.id, now(), pool.target.selectedAt));
      const byKey = new Map(rows.map(row => [quoteKey(row.fixtureId, discoveryKey(row)), row]));
      for (const fixture of fixtures) for (const key of fixture.keys) {
        const row = byKey.get(quoteKey(fixture.fixtureId, key)), quote = row && exactBookingQuote(row);
        pool.counts[quote ? "supported" : row?.status === "unsupported" ? "unsupported" : "unverified"]++;
        if (quote) pool.supportedFixtures.add(fixture.fixtureId);
        if (!quote && row?.status !== "unsupported") pool.partialCoverage = true;
        const candidate = fixture.alternatives.get(key);
        if (quote && candidate) pool.selections.push({ ...candidate, bookingQuote: quote, odds: quote.price, oddsBasis: "bookmaker",
          bookmaker: { id: pool.target.id, name: pool.target.name } });
      }
    }
    if (!context.storedOnly && hasTime() && process.env.GOAL_HINT_FIXTURE_UNION === "true") {
      const ids = page.records.flatMap(r => r.forecast ? [r.forecast.revisionId] : []);
      for (let i = 0; i < ids.length && hasTime(); i += 50) {
        await context.checkpoint?.();
        await database.transaction(tx => recordRegionalPicks(tx, ids.slice(i, i + 50), now()), { isolationLevel: "RepeatableRead" });
      }
    }
    if (!page.searchLimited) break;
    const tail = page.records.at(-1);
    if (!tail?.kickoffAt || after && (tail.kickoffAt < after.kickoffAt || tail.kickoffAt === after.kickoffAt && tail.fixtureId <= after.fixtureId))
      throw new Error("Invalid automatic cursor.");
    after = { kickoffAt: tail.kickoffAt, fixtureId: tail.fixtureId };
  }
  await context.checkpoint?.();
  if (!hasTime()) for (const pool of pools) pool.stop ||= "deadline";
  for (const pool of pools) console.info(JSON.stringify({ event: "automatic-discovery", day, runId, country: pool.target.country,
    scope: context.staged ? "accepted-forecasts" : "current-cohort", fixtures: seen.size, supportedFixtures: pool.supportedFixtures.size, checked: pool.checked, cacheHits: pool.hits, ...pool.counts, eligible: pool.selections.length,
    partialCoverage: pool.partialCoverage, reason: pool.stop || (pool.partialCoverage ? "partial" : "complete"), runUsage: client?.totals }));
  return pools.map(({ target, selections, partialCoverage, stop }) => ({ target, selections, partialCoverage: partialCoverage || !!stop }));
}
