import "server-only";
import { regionalPicks } from "./regional-best-pick.ts";
import { regionalFixturePredicate } from "../slips/fixture-union.ts";
import { Prisma as RegionalSql } from "../generated/prisma/client.ts";

import { bestSlipKickoffBufferMs } from "../../domain/best-slip-publication-hour.ts";
import { getReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange, type Clock } from "../../domain/calendar.ts";
import { storedMatchDetailResponseSchema, type StoredMatchDetailResponse } from "../../domain/match-detail.ts";
import { total15MarketKey, type Total15Odds } from "../../domain/extended-markets.ts";
import { matchFeedRules } from "../../domain/match-feed.ts";
import { matchHref } from "../../domain/navigation.ts";
import { canonicalMatchSlug } from "../../domain/match-slug.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { createMysqlEvidenceStore } from "../evidence/evidence-mysql-store.ts";
import { freezeEvidence } from "../evidence/evidence-input.ts";
import { runFromRow, storedCycles, storedCycleDisplay, storedRevision, storedRevisions } from "../predictions/history-read.ts";
import { readExtendedMarketSnapshot } from "../predictions/extended-market-read.ts";
import { storedFeedFixture } from "./fixture-read.ts";
import { readNovemberReplayProjections } from "../intelligence/november-replay-store.ts";
import { projectRetrospectiveForecast, readReplayBookmakerQuotes, replayPickPricing } from "./retrospective-picks.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { storedFixtureOddsGroups, storedUpcomingOddsForFixtures } from "../odds/odds-read.ts";
import { storedClosingBookmakerQuotes, storedCurrentBookmakerQuotes, storedRecoveredBookmakerQuotes, total15OddsForBookmaker } from "../odds/odds-mysql-store.ts";
import { currentFeaturedPrice } from "../odds/display-quote.ts";
import { projectBookmakerOdds } from "../odds/bookmaker-odds-read.ts";
import { storedInPlayOdds } from "../odds/in-play-odds-read.ts";
import { isLocalFootballDevelopment } from "../../domain/development-demo.ts";
import { storedFeedCoverage, storedFeedRunContext } from "./feed-read.ts";
import { MatchFeedError } from "./feed-error.ts";
import { detailHistoryLink, parseMatchDetailQuery } from "./detail-query.ts";
import { publicDetailCycle, publicDetailRevision, publicDetailSnapshot } from "./detail-read.ts";
import { publicCacheDescriptor, type PublicResponseCache } from "../cache/public-cache.ts";
import { storedLiveMatchSnapshot } from "../live-match/live-match-read.ts";
import { isPlayedFinalStatus } from "../../domain/market-settlement.ts";
import { prepareDemoFixture } from "../demo/read-seed.ts";
import { createSettlementProjectionReader } from "../settlement/settlement-read.ts";
import { readUpcomingFeaturedOutcomes } from "./upcoming-featured-pick.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { readExactPickSettlementEvaluator } from "./featured-settlement.ts";
import { eligibleFrozenFeaturedStatus, readFrozenLocalFeaturedPicks } from "./frozen-featured-picks.ts";
import { readExactMatchDetailPicks } from "./detail-pick-read.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";
import { forecastEmbargoRunIds, forecastVisibilityPhase, visibleForecastDisplay } from "./forecast-embargo.ts";
import { readAcceptedBatchOfficialPicks, type AcceptedBatchOfficialPick } from "./batch-official-picks.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import type { StoredRevision } from "../predictions/history-contract.ts";

export { canonicalMatchSlug } from "../../domain/match-slug.ts";

const archivedBatchVoidReasons = ["formal-postponement", "fixture-canceled", "fixture-abandoned", "fixture-awarded"];

function detailBatchOccurrenceMatches(batch: AcceptedBatchOfficialPick, fixture: StoredMatchFeedRecord, revision: StoredRevision) {
  const { kickoffAt, home, away } = revision.candidate.context.context;
  return batch.fixtureId === fixture.fixtureId && batch.cycleId === revision.cycleId &&
    batch.runId === revision.runId && batch.revisionId === revision.id && batch.kickoffAt === kickoffAt &&
    batch.publishedAt === revision.publishedAt && home.teamId === fixture.homeTeam.id && away.teamId === fixture.awayTeam.id;
}

/** Public readers supply their verified odds permission. */
export function createMatchDetailService(options: Readonly<{ database: DatabaseRuntime; viewerCountry?: string; clock?: Clock; cache?: PublicResponseCache;
  providerOdds?: boolean; allowLiveMatch?: boolean; allowInPlayOdds?: boolean; extendedMarketsEnabled?: boolean }>) {
  const clock = options.clock ?? { now: () => utcInstantFromEpochMilliseconds(Date.now()) };
  const providerOdds = options.providerOdds ?? publicPolicy.features.providerOdds;
  const allowLiveMatch = options.allowLiveMatch ?? publicPolicy.features.liveMatchDetails;
  const allowInPlayOdds = providerOdds && (options.allowInPlayOdds ?? isLocalFootballDevelopment());
  const extendedMarketsEnabled = options.extendedMarketsEnabled ?? true;
  const evidenceStore = createMysqlEvidenceStore(options.database);
  return Object.freeze({ async query(id: string, parameters = new URLSearchParams()): Promise<StoredMatchDetailResponse> {
    const query = parseMatchDetailQuery(id, parameters), asOf = clock.now(), today = getReportingDate(asOf);
    let refused: MatchFeedError | undefined;
    let permissionDeadline = Number.MAX_SAFE_INTEGER;
    try {
      await prepareDemoFixture(options.database, id, asOf);
      const read = () => options.database.transaction(async (tx) => {
        try {
          const embargoRunIds = await forecastEmbargoRunIds(tx, asOf);
          const visibleRun = embargoRunIds.length ? { runId: { notIn: embargoRunIds } } : {};
          const readSettlement = createSettlementProjectionReader(tx);
          const known = await tx.footballFixture.findUnique({ where: { id }, select: { id: true, provider: true, kickoff: true, activeCycleId: true,
            lifecycleState: { select: { actualStartedAt: true } } } });
          if (!known || known.provider === "mbc" && (!providerOdds || !options.viewerCountry ||
            !(await tx.$queryRaw<{ id: string }[]>(RegionalSql.sql`SELECT f.id FROM FootballFixture f
              WHERE f.id=${id} AND ${regionalFixturePredicate(options.viewerCountry)}`)).length))
            throw new MatchFeedError("not-found");
          const embargoSetIds = new Set(embargoRunIds.length ? (await tx.predictionSet.findMany({ where: { fixtureId: id,
            runId: { in: embargoRunIds } }, select: { id: true } })).map(({ id: setId }) => setId) : []);
          const date = known.kickoff ? getReportingDate(utcInstantFromEpochMilliseconds(known.kickoff.getTime())) : today;
          const range = validateReportingDateRange(date, date, 1), coverage = await storedFeedCoverage(tx, range);
          const { run, window } = await storedFeedRunContext(tx, today, range, embargoRunIds);
          // The card projection and full current detail share this transaction's
          // verified cycle/revision instead of reading the same archive twice.
          const currentDisplay = visibleForecastDisplay(known.activeCycleId ? await storedCycleDisplay(tx, known.activeCycleId) : null, embargoRunIds);
          const fixture = await storedFeedFixture(tx, id, !coverage[0]?.authoritative, window, "en",
            { prices: providerOdds, display: currentDisplay, readSettlement, asOf, embargoRunIds });
          const currentRevisionId = fixture.forecast?.revisionId ?? null;
          const applicable = !query.cycle && !query.revision;
          const eligibleFrozen = currentRevisionId && eligibleFrozenFeaturedStatus(fixture.status, fixture.cycle?.state);
          const currentRevision = currentDisplay?.revision;
          // A previously stored fixture-cutoff decision may predate the scoped batch's pinned audit.
          const currentBatch = applicable && providerOdds && currentRevision && (eligibleFrozen || fixture.status === "scheduled")
            ? (await readAcceptedBatchOfficialPicks(tx, [currentRevision.id], asOf)).get(currentRevision.id) : undefined;
          const batchDecision = currentBatch && currentRevision && detailBatchOccurrenceMatches(currentBatch, fixture, currentRevision) &&
            (known.lifecycleState?.actualStartedAt == null || currentBatch.publishedAt < known.lifecycleState.actualStartedAt.getTime()) &&
            fixture.kickoffAt !== null && (fixture.kickoffAt === currentBatch.kickoffAt ||
              fixture.kickoffAt - currentBatch.publishedAt > bestSlipKickoffBufferMs) ? currentBatch.decision : null;
          const frozen = eligibleFrozen && !currentBatch ? (await readFrozenLocalFeaturedPicks(tx, [id])).get(id) : undefined;
          if (applicable) {
            if (currentBatch) {
              if (eligibleFrozen) fixture.featuredDecisionFrozen = true;
              fixture.featuredPrediction = batchDecision?.status === "priced" ? toFeaturedLocalDecision(batchDecision) : null;
            } else if (eligibleFrozen || fixture.cycle?.state !== "open" || fixture.status !== "scheduled") {
              if (frozen) fixture.featuredDecisionFrozen = true;
              const fallback = providerOdds && eligibleFrozen && frozen?.status !== "priced"
                ? (await readPricedForecastFallbacks(tx, [id], asOf, providerOdds)).get(id) : undefined;
              fixture.featuredPrediction = providerOdds && frozen?.status === "priced" ? toFeaturedLocalDecision(frozen) : fallback ?? null;
            }
          }
          const replay = applicable && !currentBatch && fixture.kickoffAt !== null &&
            (!currentRevisionId || fixture.cycle?.state === "closed") && (fixture.status === "live" || isPlayedFinalStatus(fixture.status))
            ? projectRetrospectiveForecast(fixture, (await readNovemberReplayProjections(tx, [id])).get(id), "en", undefined, providerOdds) : null;
          if (replay?.card) fixture.retrospective = replay.card;
          else if (replay) fixture.retrospectiveSuppression = replay.metadata;
          if ((fixture.featuredPrediction || fixture.retrospective) &&
              (isPlayedFinalStatus(fixture.status) || eligibleFrozen && fixture.cycle?.state === "void")) {
            const settle = await readExactPickSettlementEvaluator(tx, id);
            if (settle && fixture.retrospective) {
              const { pick } = fixture.retrospective;
              fixture.retrospective = { ...fixture.retrospective, pick: { ...pick, settlementStatus: settle(pick).status } };
            }
            if (settle && fixture.featuredPrediction) fixture.featuredPrediction = { ...fixture.featuredPrediction,
              settlementStatus: settle(fixture.featuredPrediction).status };
          }
          // History selections replace the detail snapshot; the card keeps the active cycle.
          let display = !query.cycle && !query.revision ? currentDisplay : null;
          if (query.cycle) {
            const owned = await tx.predictionCycle.findFirst({ where: { id: query.cycle, fixtureId: id }, select: { id: true } });
            if (!owned) throw new MatchFeedError("not-found");
            display = visibleForecastDisplay(await storedCycleDisplay(tx, owned.id), embargoRunIds);
          }
          let revision = display?.revision ?? null;
          if (query.revision) {
            const owned = await tx.predictionSet.findFirst({ where: { id: query.revision, fixtureId: id, ...visibleRun }, select: { id: true } });
            if (!owned) throw new MatchFeedError("not-found");
            revision = await storedRevision(tx, owned.id);
            display = visibleForecastDisplay(revision ? await storedCycleDisplay(tx, revision.cycleId) : null, embargoRunIds);
            if (!revision || !display) throw new MatchFeedError("unavailable");
          }
          const evidence = revision ? await evidenceStore.findInTransaction(tx, revision.evidenceSnapshotId) : null;
          if (revision && (!evidence || evidence.snapshot.hash !== revision.evidenceHash || evidence.snapshot.context.fixtureId !== id)) throw new MatchFeedError("unavailable");
          if (evidence) permissionDeadline = Math.min(permissionDeadline, ...evidence.snapshot.sources
            .filter((source) => source.reuse.retainUntil >= asOf).map((source) => source.reuse.retainUntil + 1));
          const snapshot = revision && display ? await publicDetailSnapshot(tx, revision, display.cycle, currentRevisionId, evidence!.snapshot,
            asOf, options.cache, readSettlement, embargoSetIds) : null;
          const selectedBatch = !applicable && providerOdds && revision && snapshot?.applicability === "void" &&
            display?.cycle.voidReason && archivedBatchVoidReasons.includes(display.cycle.voidReason)
            ? (await readAcceptedBatchOfficialPicks(tx, [revision.id], asOf)).get(revision.id) : undefined;
          const selectedDecision = selectedBatch && revision && detailBatchOccurrenceMatches(selectedBatch, fixture, revision) &&
            (fixture.cycleId !== selectedBatch.cycleId || known.lifecycleState?.actualStartedAt == null ||
              selectedBatch.publishedAt < known.lifecycleState.actualStartedAt.getTime()) ? selectedBatch.decision : null;
          const selectedPick = selectedDecision?.status === "priced" ? toFeaturedLocalDecision(selectedDecision) : null;
          const selectedFeaturedPrediction = selectedBatch && selectedPick ? { revisionId: selectedBatch.revisionId,
            kickoffAt: selectedBatch.kickoffAt, pick: { ...selectedPick, settlementStatus: "void" as const } } : undefined;
          const [odds, extendedMarkets] = await Promise.all([
            storedFixtureOddsGroups(tx, id, providerOdds && !!snapshot?.markets.length),
            extendedMarketsEnabled && revision && display && snapshot?.applicability === display.mode && display.revision?.id === revision.id &&
              (display.cycle.state === "open" ? display.cycle.currentSetId : display.cycle.lockedSetId) === revision.id
              ? readExtendedMarketSnapshot(tx, display, { enabled: true }) : null,
          ]);
          const sameRevision = snapshot !== null && snapshot.revisionId === currentRevisionId;
          const official = selectedDecision ?? (sameRevision ? currentBatch ? batchDecision : frozen : null);
          const exactPicks = query.cycle && !snapshot ? undefined : await readExactMatchDetailPicks(tx, id, snapshot, extendedMarkets,
            official?.status === "priced" ? official : undefined);
          const latestRevision = query.revisionAnchor === null ? await tx.predictionSet.findFirst({ where: { fixtureId: id, ...visibleRun },
            orderBy: { fixtureRevision: "desc" }, select: { fixtureRevision: true } }) : null;
          const latestCycle = query.cycleAnchor === null ? await tx.predictionCycle.findFirst({ where: { fixtureId: id }, orderBy: { ordinal: "desc" }, select: { ordinal: true } }) : null;
          const anchors = { revision: query.revisionAnchor ?? latestRevision?.fixtureRevision ?? 0, cycle: query.cycleAnchor ?? latestCycle?.ordinal ?? 0 };
          const rows = await tx.predictionSet.findMany({ where: { fixtureId: id, ...visibleRun,
            fixtureRevision: { lte: anchors.revision ?? 0, ...(query.revisionBefore ? { lt: query.revisionBefore } : {}) } },
            orderBy: { fixtureRevision: "desc" }, take: query.limit + 1, select: { id: true } });
          const cycles = await tx.predictionCycle.findMany({ where: { fixtureId: id, ordinal: { lte: anchors.cycle ?? 0, ...(query.cycleBefore ? { lt: query.cycleBefore } : {}) } },
            orderBy: { ordinal: "desc" }, take: query.limit + 1, select: { id: true } });
          const revisionRows = rows.slice(0, query.limit), revisionCache = new Map(revision ? [[revision.id, revision]] : []);
          for (const [key, entry] of await storedRevisions(tx, revisionRows.filter((row) => !revisionCache.has(row.id)).map((row) => row.id))) revisionCache.set(key, entry);
          const published = revisionRows.map((row) => {
            const entry = revisionCache.get(row.id);
            if (!entry || entry.fixtureId !== id) throw new MatchFeedError("unavailable");
            return entry;
          });
          const cycleCache = new Map(display ? [[display.cycle.id, display.cycle]] : []);
          const historyCycleIds = [...new Set([...published.map((entry) => entry.cycleId), ...cycles.slice(0, query.limit).map((row) => row.id)])];
          for (const [key, cycle] of await storedCycles(tx, historyCycleIds.filter((cycleId) => !cycleCache.has(cycleId)))) cycleCache.set(key, cycle);
          const cycleFor = (cycleId: string) => {
            const cycle = cycleCache.get(cycleId);
            if (!cycle || cycle.fixtureId !== id) throw new MatchFeedError("unavailable");
            return cycle;
          };
          const runs = await tx.dailyRun.findMany({ where: { id: { in: [...new Set(published.map((entry) => entry.runId))] } },
            select: { id: true, sequence: true, eatDate: true, slotHour: true, createdAt: true } });
          const runDates = new Map(runs.map((row) => { const run = runFromRow(row); return [run.id, run.eatDate]; }));
          const revisions = published.map((entry) => ({ ...publicDetailRevision(entry), runDate: runDates.get(entry.runId),
            sources: [...new Set(Object.values(entry.candidate.markets).flatMap((market) => market.available ? [market.market.source] : []))],
            cycle: publicDetailCycle(cycleFor(entry.cycleId), embargoSetIds) }));
          const cycleHistory = cycles.slice(0, query.limit).map((row) => publicDetailCycle(cycleFor(row.id), embargoSetIds));
          const slug = canonicalMatchSlug(fixture.homeTeam.name, fixture.awayTeam.name);
          const response = storedMatchDetailResponseSchema.parse({ fixture, asOf: Math.max(asOf, replay?.metadata.activatedAt ?? asOf),
            run, odds, route: { fixtureId: id, slug, path: matchHref(id, slug, "en") },
            currentRevisionId, selection: query.revision ? "revision" : query.cycle ? "cycle" : "applicable",
            selectedCycle: display ? publicDetailCycle(display.cycle, embargoSetIds) : null, snapshot,
            ...(selectedFeaturedPrediction && { selectedFeaturedPrediction }),
            ...(extendedMarketsEnabled ? { extendedMarkets } : {}), ...(replay ? { retrospectiveMarkets: replay.markets } : {}),
            ...(exactPicks === undefined ? {} : { exactPicks }),
            history: { limit: query.limit, revisions: { anchor: anchors.revision, entries: revisions,
              next: detailHistoryLink(id, parameters, anchors, "revision", rows.length > query.limit ? revisions.at(-1)!.fixtureRevision : null) },
            cycles: { anchor: anchors.cycle, entries: cycleHistory,
              next: detailHistoryLink(id, parameters, anchors, "cycle", cycles.length > query.limit ? cycleHistory.at(-1)!.ordinal : null) } } });
          if (Buffer.byteLength(JSON.stringify(response), "utf8") > matchFeedRules.maximumResponseBytes) throw new MatchFeedError("unavailable");
          return freezeEvidence(response);
        } catch (error) { if (error instanceof MatchFeedError) refused = error; throw error; }
      }, { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30_000 });
      const descriptor = publicCacheDescriptor({ kind: "detail", locale: "en", now: asOf, fixtureId: id,
        query: { id, projection: 22, forecastVisibility: forecastVisibilityPhase(asOf), providerOdds, extendedMarketsEnabled, ...query },
        parse: (value) => storedMatchDetailResponseSchema.parse(value) });
      const response = options.cache ? await options.cache.read({ ...descriptor, validUntil: () => permissionDeadline }, read) : await read();
      const historical = response.selection !== "applicable", kickoffAt = response.fixture.kickoffAt;
      const total15Available = response.extendedMarkets?.markets.some(({ key, source }) => key === total15MarketKey && source !== "market-implied");
      if (!historical && response.fixture.status === "scheduled") {
        // The cached snapshot resolves a scoped batch's audit, including an explicit abstention.
        const needsUpcomingPick = response.fixture.cycle?.state === "open" && response.fixture.featuredPrediction === undefined;
        const [[entry], quotes, featured] = kickoffAt !== null && kickoffAt > asOf ? await Promise.all([
          providerOdds ? options.database.query((tx) => storedUpcomingOddsForFixtures(tx, [id], asOf)).catch(() => []) : [],
          providerOdds ? options.database.transaction((tx) => storedCurrentBookmakerQuotes(tx, [{ fixtureId: id, kickoffAt }], asOf),
            { isolationLevel: "RepeatableRead", maxWait: 2_000, timeout: 5_000 }).then((read) => read.get(id)).catch(() => undefined)
            : undefined,
          providerOdds && needsUpcomingPick ? options.database.transaction(
            (tx) => readUpcomingFeaturedOutcomes(tx, [response.fixture], asOf, providerOdds),
            { isolationLevel: "RepeatableRead", maxWait: 2_000, timeout: 5_000 }).then((read) => read.get(id)).catch(() => undefined) : undefined,
        ]) : [[], null, undefined] as const;
        const marketOdds = entry?.kickoffAt === kickoffAt ? entry.observation : null;
        const extendedOdds = total15Available ? total15OddsForBookmaker(quotes) : null;
        const withObservation = { ...response.fixture, ...(providerOdds ? { marketOdds } : {}) };
        const saved = needsUpcomingPick ? featured ?? null : response.fixture.featuredPrediction;
        let featuredPrediction = saved && response.fixture.cycle?.state === "open" && !response.fixture.featuredDecisionFrozen
          ? currentFeaturedPrice(saved, quotes ?? undefined, asOf) : saved;
        const revision = response.fixture.forecast?.revisionId;
        if (!featuredPrediction && revision && providerOdds && options.viewerCountry && response.fixture.cycle?.state === "open" &&
          process.env.GOAL_HINT_FIXTURE_UNION === "true") {
          featuredPrediction = (await options.database.query(tx => regionalPicks(tx, options.viewerCountry, asOf, "en", [revision]))).get(id)?.pick ?? null;
        }
        const fixture = { ...withObservation, featuredPrediction };
        const compact = { ...response, asOf, fixture, ...(extendedOdds ? { extendedOdds } : {}) };
        const bytes = Buffer.byteLength(JSON.stringify(compact), "utf8");
        if (bytes > matchFeedRules.maximumResponseBytes) {
          const minimum = { ...response, asOf, fixture: { ...response.fixture, featuredPrediction } };
          if (Buffer.byteLength(JSON.stringify(minimum), "utf8") > matchFeedRules.maximumResponseBytes) throw new MatchFeedError("unavailable");
          return freezeEvidence(storedMatchDetailResponseSchema.parse(minimum));
        }
        const bookmakerOdds = providerOdds ? projectBookmakerOdds(quotes, "pre-match", matchFeedRules.maximumResponseBytes - bytes) : undefined;
        const projected = storedMatchDetailResponseSchema.parse({ ...compact, ...(providerOdds ? { bookmakerOdds } : {}) });
        return freezeEvidence(Buffer.byteLength(JSON.stringify(projected), "utf8") <= matchFeedRules.maximumResponseBytes ? projected : compact);
      }
      if (!allowLiveMatch && !allowInPlayOdds && !providerOdds) return response;
      // The live envelope bypasses the revision/detail cache; repeated visitor reads only read this bounded stored row.
      if (!historical && response.fixture.status !== "live" && !isPlayedFinalStatus(response.fixture.status) && response.fixture.status !== "abandoned") return response;
      const replay = response.fixture.retrospective;
      const [liveMatch, inPlayOdds, closingQuotes, recoveredQuotes, replayQuotes] = await Promise.all([
        allowLiveMatch ? options.database.query((tx) => storedLiveMatchSnapshot(tx, { fixtureId: id, asOf, historical,
          cycleId: historical ? response.selectedCycle?.id ?? null : response.fixture.cycleId,
          kickoffAt: historical ? response.selectedCycle?.kickoffAt ?? null : kickoffAt })).catch(() => null) : undefined,
        allowInPlayOdds && !historical && response.fixture.status === "live" && kickoffAt !== null
          ? options.database.query((tx) => storedInPlayOdds(tx, { fixtureId: id, kickoffAt, asOf })).catch(() => null) : undefined,
        providerOdds && !historical && kickoffAt !== null
          ? options.database.transaction((tx) => storedClosingBookmakerQuotes(tx, { fixtureId: id, kickoffAt }, asOf),
            { isolationLevel: "RepeatableRead", maxWait: 2_000, timeout: 5_000 }).catch(() => null) : null,
        providerOdds && !historical && kickoffAt !== null && (response.fixture.status === "live" || isPlayedFinalStatus(response.fixture.status))
          ? options.database.transaction((tx) => storedRecoveredBookmakerQuotes(tx, [{ fixtureId: id, kickoffAt }], asOf),
            { isolationLevel: "RepeatableRead", maxWait: 2_000, timeout: 5_000 }).then((quotes) => quotes.get(id)).catch(() => undefined) : undefined,
        providerOdds && !historical && replay && !replay.featuredDecisionSealed && kickoffAt !== null
          ? readReplayBookmakerQuotes(options.database, [{ fixtureId: id, kickoffAt }], asOf).then((quotes) => quotes?.get(id)) : undefined,
      ]);
      const extendedOdds: Total15Odds | null = total15Available && inPlayOdds?.prices.total15Prices
        ? { marketKey: total15MarketKey, kind: "in-play", checkedAt: inPlayOdds.checkedAt, selections: inPlayOdds.prices.total15Prices } : null;
      const retrospectiveMarkets = replay && replayQuotes?.kickoffAt === kickoffAt
        ? response.retrospectiveMarkets?.map(replayPickPricing(replayQuotes)) : null;
      const replayPick = retrospectiveMarkets?.find((pick) => pick.key === replay?.pick.key && pick.selection === replay.pick.selection);
      const compact = { ...response, asOf: response.asOf > asOf ? response.asOf : asOf,
        ...(replay && replayPick && retrospectiveMarkets
          ? { fixture: { ...response.fixture, retrospective: { ...replay,
            pick: { ...replayPick, ...(replay.pick.settlementStatus ? { settlementStatus: replay.pick.settlementStatus } : {}) } } }, retrospectiveMarkets } : {}),
        ...(allowLiveMatch ? { liveMatch } : {}),
        ...(allowInPlayOdds ? { inPlayOdds: inPlayOdds ?? null } : {}),
        ...(extendedOdds ? { extendedOdds } : {}) };
      const oddsBudget = matchFeedRules.maximumResponseBytes - Buffer.byteLength(JSON.stringify(compact), "utf8");
      const bookmakerOdds = providerOdds && !historical ? projectBookmakerOdds(closingQuotes, "closing", oddsBudget) : undefined;
      const recoveredBookmakerOdds = projectBookmakerOdds(recoveredQuotes, "historical-pre-match",
        oddsBudget - (bookmakerOdds ? Buffer.byteLength(JSON.stringify(bookmakerOdds), "utf8") + 32 : 0));
      const projected = storedMatchDetailResponseSchema.parse({ ...compact, ...(bookmakerOdds !== undefined ? { bookmakerOdds } : {}),
        ...(recoveredBookmakerOdds ? { recoveredBookmakerOdds } : {}) });
      // A large optional observation cannot make an otherwise valid forecast response exceed its wire bound.
      return freezeEvidence(Buffer.byteLength(JSON.stringify(projected), "utf8") <= matchFeedRules.maximumResponseBytes
        ? projected : { ...response, asOf, ...(allowLiveMatch ? { liveMatch: null } : {}), ...(allowInPlayOdds ? { inPlayOdds: null } : {}) });
    } catch (error) {
      if (refused) throw refused;
      if (error instanceof MatchFeedError) throw error;
      throw new MatchFeedError("unavailable");
    }
  } });
}
