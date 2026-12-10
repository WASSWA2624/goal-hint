import "server-only";
import { predictionRunOrder } from "../../domain/prediction-run-order.ts";

import { isInWindow, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { isIndexedForecastRegistry } from "../../domain/market-registry.ts";
import type { SettlementStatus } from "../../domain/market-settlement.ts";
import { preMatchBatchWorkDeadline } from "../../domain/pre-match-batch.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint, evidenceSerialize, freezeEvidence } from "../evidence/evidence-input.ts";
import { createMysqlEvidenceStore } from "../evidence/evidence-mysql-store.ts";
import { isLocalFirstForecastCascade, SUPPORTED_REGULATION_FORECAST_CASCADE } from "../fallback/fallback-contract.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { JobQueueError, type JobLease, type JobQueue } from "../jobs/job-contract.ts";
import { durableJobId, parseJobEnvelope } from "../jobs/job-input.ts";
import { appendOfficialBestPickRevision, type OfficialBestPickOptions } from "../matches/official-best-pick-store.ts";
import { projectBookmakerOdds } from "../odds/bookmaker-odds-read.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { createMysqlModelVersionStore } from "../predictor/predictor-mysql-store.ts";
import type { SelectionManifest } from "../selection/selection-contract.ts";
import { parseSelectionPolicy } from "../selection/selection-input.ts";
import { selectionRunWindow } from "../selection/selection-read.ts";
import { PredictionHistoryError } from "./history-contract.ts";
import { historyHash, historyId, historyVersion } from "./history-input.ts";
import { createMysqlPredictionHistoryStore } from "./history-mysql-store.ts";
import { historyTime, storedCycle, storedCycleDisplay, storedRevision } from "./history-read.ts";
import { publicationFail, RevisionPublicationError, type PublicationAuthority, type PublicationPolicy,
  type PublicationResult, type PublishRevisionInput, type RefreshPublicationResult } from "./publication-contract.ts";
import { observationShowsPlay, publicationEligibility, publicationSourceIsFresh, revisionEligibleForSchedule, statusShowsPlay } from "./publication-eligibility.ts";
import { parsePublication, parsePublicationPolicy, parsePublishRevision } from "./publication-input.ts";
import { publicationResult, storedPublicationBarrier, storedRefreshResult } from "./publication-read.ts";
import { recordPublicationBarrier } from "./publication-barrier.ts";
import { appendGoalMarketExtension, type StoredGoalMarketExtension } from "./goal-market-store.ts";
import { appendImpliedMarketExtension } from "./implied-market-store.ts";
import type { StoredImpliedMarketExtension } from "./implied-market-contract.ts";
import { appendPublishedExtendedPicks } from "./extended-market-picks.ts";
import { appendPredictionQuotes } from "./prediction-quote-store.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { usesScoreDistribution } from "../predictor/predictor-prompt.ts";
import { legacyMarketsFromScoreDistribution } from "../../domain/score-distribution-legacy.ts";
import { validatePublishedRecommendation } from "./recommendation-publication.ts";
import { storedRefreshStage } from "../refresh/refresh-mysql-store.ts";
import { buildForecastDecision, buildLocalFirstForecastDecision, type ForecastDecision } from "./forecast-decision.ts";
import { appendFixturePickPredictions } from "./fixture-pick-store.ts";

type Transaction = Prisma.TransactionClient;
async function serverNow(tx: Transaction) {
  return utcInstantFromEpochMilliseconds((await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)[0]!.at.getTime());
}
function checked(value: unknown, expected: true | undefined) {
  if (value === expected) return;
  void Promise.resolve(value).catch(() => {});
  publicationFail("unauthorized");
}
function authorized(authority: PublicationAuthority, policy: PublicationPolicy, input: PublishRevisionInput, now: ReturnType<typeof utcInstantFromEpochMilliseconds>) {
  try {
    checked(authority.authorize(input), undefined); checked(authority.verifyPolicy(policy), true);
    checked(authority.verifyObservation(input.observation), true); checked(authority.verifyCandidate(input, now), true);
    if (input.candidate.audit.recommendation !== undefined) checked(authority.verifyRecommendation?.(input, now), true);
    if (input.goalExtension !== undefined) checked(authority.verifyGoalExtension?.(input, now), true);
    if (input.impliedExtension !== undefined) checked(authority.verifyImpliedExtension?.(input, now), true);
  } catch { return publicationFail("unauthorized"); }
}

/** Only acceptance entry point. Provider/evidence/model I/O completes before
 * entry; the transaction shares catalog/history synchronization with lifecycle writes.
 * `quotes` captures the public price beside each published family (A04/T02). Omitted, nothing touches
 * PredictionQuote; `verify` must prove both the odds display flag and the recorded display rights. */
export function createRevisionPublicationService(options: Readonly<{
  database: DatabaseRuntime; queue: Pick<JobQueue, "assertOwned">; policy: unknown; authority: PublicationAuthority;
  quotes?: Readonly<{ verify: () => boolean; freshnessMs: number }>;
  officialBestPick?: OfficialBestPickOptions;
  recordForecastDecision?: boolean;
}>) {
  const { database, authority, queue } = options, policy = parsePublicationPolicy(options.policy);
  const history = createMysqlPredictionHistoryStore(database), evidence = createMysqlEvidenceStore(database), models = createMysqlModelVersionStore(database);

  async function publish(value: PublishRevisionInput, lease: JobLease): Promise<PublicationResult> {
    const input = parsePublishRevision(value), candidate = input.candidate, context = candidate.context.context;
    const identity = { runId: context.runId!, fixtureId: context.fixtureId, cycleId: context.cycleId! };
    const id = evidenceFingerprint({ ...identity, attemptKey: input.attemptKey }), requestHash = evidenceFingerprint(input);
    let failure: unknown;
    try {
      return await history.withFixtureTransaction(context.fixtureId, async (writer, tx) => {
        try {
          // Accepted jobs are final. Recover the original receipt even after closure,
          // lease loss, changed composition/pin or an ambiguous commit response.
          const accepted = await tx.predictionRefreshResult.findFirst({ where: { ...identity, outcome: "published" }, select: { id: true } });
          if (accepted) return publicationResult(tx, (await storedRefreshResult(tx, accepted.id))!);
          const replay = await storedRefreshResult(tx, id);
          if (replay) {
            if (replay.requestHash !== requestHash) return publicationFail("conflicting-request");
            return publicationResult(tx, replay);
          }
          let now = await serverNow(tx); authorized(authority, policy, input, now);
          const member = await tx.runFixture.findUnique({ where: { runId_fixtureId_cycleId: identity }, include: { run: { include: { manifest: true } } } });
          if (!member || !member.run.manifest || member.run.committedAt === null) return publicationFail("invalid-request");
          const run = member.run, sealed = run.manifest!, manifest = sealed.manifestJson as unknown as SelectionManifest;
          const window = selectionRunWindow(run);
          const entry = manifest.entries.find((item) => item.fixtureId === identity.fixtureId && item.cycleId === identity.cycleId);
          if (evidenceFingerprint(manifest) !== sealed.manifestHash || manifest.runId !== run.id || manifest.sequence !== String(run.sequence) ||
            manifest.selectionHash !== run.selectionHash || evidenceFingerprint(run.selectionJson) !== run.selectionHash ||
            manifest.runDate !== window.runDate || manifest.startInclusive !== window.startInclusive || manifest.endExclusive !== window.endExclusive ||
            run.windowStart?.getTime() !== window.startInclusive || run.windowEnd?.getTime() !== window.endExclusive ||
            manifest.committedAt !== run.committedAt!.getTime() || !entry || entry.kickoffAt !== member.kickoffAt.getTime() ||
            entry.rank !== member.rank || evidenceFingerprint(entry.envelope) !== evidenceFingerprint(member.envelopeJson) ||
            !isInWindow(utcInstantFromEpochMilliseconds(entry.kickoffAt), window)) return publicationFail("invalid-request");
          const envelope = parseJobEnvelope(member.envelopeJson), jobId = durableJobId(envelope);
          if (member.jobId !== jobId || candidate.context.jobId !== jobId || lease.jobId !== jobId ||
            evidenceFingerprint(envelope.refresh) !== evidenceFingerprint(identity)) return publicationFail("invalid-request");
          const batch = parseSelectionPolicy(run.selectionJson).preMatchBatch;
          const refreshPayload = envelope.payload as { preMatchBatch?: unknown } | null;
          if (evidenceFingerprint(batch ?? null) !== evidenceFingerprint(manifest.preMatchBatch ?? null) ||
            evidenceFingerprint(batch ?? null) !== evidenceFingerprint(refreshPayload?.preMatchBatch ?? null)) return publicationFail("invalid-request");
          let batchDeadline: number | null = null;
          if (batch) {
            batchDeadline = preMatchBatchWorkDeadline(batch.window, entry.kickoffAt);
            if (batchDeadline === null || envelope.expiresAt !== batchDeadline || envelope.notBefore < batch.processNotBefore ||
              context.kickoffAt !== entry.kickoffAt || Object.values(candidate.markets).some(item => item.available &&
                (item.market.source !== "local-engine" || item.provenance.kind !== "local-engine"))) return publicationFail("invalid-request");
            if (now >= batchDeadline || now < envelope.notBefore) return publicationFail("eligibility-expired");
          }
          const fixture = await tx.footballFixture.findUniqueOrThrow({ where: { id: context.fixtureId } });
          const cycle = await storedCycle(tx, identity.cycleId);
          if (!cycle || cycle.fixtureId !== fixture.id || fixture.externalId !== BigInt(context.externalFixtureId) ||
            fixture.homeTeamId !== context.home.teamId || fixture.awayTeamId !== context.away.teamId ||
            context.fixtureVersion > fixture.dataVersion || context.analysisAt < run.committedAt!.getTime() ||
            context.analysisAt < cycle.openedAt) return publicationFail("invalid-request");
          const previous = cycle.currentSetId === null ? null : await storedRevision(tx, cycle.currentSetId);
          let barrier = await storedPublicationBarrier(tx, cycle.id);
          // A trusted observation permanently closes publication, even if stale.
          // Final closure/locked-set selection remains the responsibility of 023.
          const play = input.observation.retrievedAt <= now && observationShowsPlay(input.observation) ? input.observation
            : statusShowsPlay(fixture.status) && fixture.retrievedAt.getTime() <= now ? { ...input.observation,
              status: fixture.status as SettlementStatus, retrievedAt: utcInstantFromEpochMilliseconds(fixture.retrievedAt.getTime()),
              providerUpdatedAt: fixture.providerUpdatedAt === null ? null : historyTime(fixture.providerUpdatedAt), actualStartedAt: null,
              evidenceRef: `canonical-fixture:${fixture.id}:version:${fixture.dataVersion}` } : null;
          if (!barrier && fixture.activeCycleId === cycle.id && cycle.state === "open" && play !== null) {
            barrier = await recordPublicationBarrier(tx, play, now);
          }
          let reason = publicationEligibility({ now, cycle, activeCycleId: fixture.activeCycleId,
            kickoffAt: fixture.kickoff === null ? null : utcInstantFromEpochMilliseconds(fixture.kickoff.getTime()), status: fixture.status,
            scheduleVersion: input.scheduleVersion, candidateKickoffAt: context.kickoffAt, originalWindow: window,
            observation: input.observation, maxObservationAgeMs: policy.maxObservationAgeMs,
            earlierCloseAt: barrier?.closedAt ?? null });
          // Do not let an older observation override newer canonical status/kickoff evidence.
          if (reason === null && input.observation.retrievedAt < fixture.retrievedAt.getTime()) reason = "stale-observation";
          if (reason === null && (await tx.fixtureLifecycleState.findUnique({ where: { fixtureId: fixture.id } }))?.issue)
            reason = "status-ineligible";
          const latest = await tx.predictionSet.findFirst({ where: { fixtureId: fixture.id }, orderBy: { fixtureRevision: "desc" } });
          if (reason === null && latest && predictionRunOrder(latest.runSequence) >= predictionRunOrder(run.sequence)) reason = "older-run";
          let quoteCapture = false, forecastDecision: ForecastDecision | undefined;
          const localFirstPublication = isLocalFirstForecastCascade(candidate.audit.sourceCascade);
          const supportedRegulation = candidate.audit.sourceCascade === SUPPORTED_REGULATION_FORECAST_CASCADE;
          const recordDecision = localFirstPublication || options.recordForecastDecision && candidate.audit.sourceCascade !== undefined;
          let storedGoalExtension: StoredGoalMarketExtension | null = null;
          let revision = null, impliedSnapshot: StoredImpliedMarketExtension | null = null,
            outcome: RefreshPublicationResult["outcome"] = "skipped";
          if (reason === null) {
            await queue.assertOwned(tx, lease);
            const snapshot = await evidence.findInTransaction(tx, input.evidenceSnapshotId);
            if (!snapshot || snapshot.snapshot.hash !== candidate.context.evidenceHash ||
              evidenceFingerprint(snapshot.snapshot.context) !== evidenceFingerprint(context)) return publicationFail("invalid-request");
            const model = candidate.context.pin === null ? null : await models.findInTransaction(tx, candidate.context.pin.modelVersionId);
            if (candidate.context.pin !== null && model === null) return publicationFail("invalid-request");
            if (recordDecision || candidate.audit.localGoalRates || Object.values(candidate.markets).some((item) => item.available && item.provenance.kind === "local-engine")) {
              const stage = await storedRefreshStage(tx, jobId, "fallback", "completed");
              const selected = stage?.value as { status?: unknown; candidate?: unknown } | undefined;
              if (stage?.at !== input.generationCompletedAt || (selected?.status !== "candidate" && selected?.status !== "retain-previous-or-unavailable") ||
                evidenceFingerprint(selected.candidate) !== evidenceFingerprint(candidate)) return publicationFail("invalid-request");
            }
            const goalExtension = input.goalExtension;
            if (goalExtension?.localPoisson) {
              const local = Object.values(candidate.markets).flatMap((item) => item.available && item.provenance.kind === "local-engine" ? [item.provenance.rates] : []);
              if (candidate.audit.localGoalRates) local.push(candidate.audit.localGoalRates);
              if (!local.length || local.some((rates) => evidenceFingerprint(rates) !== evidenceFingerprint(goalExtension.localPoisson)))
                return publicationFail("invalid-request");
            }
            if (goalExtension?.scoreDistribution) {
              if (!model || !usesScoreDistribution(model) || model.calibration.kind !== "none" || candidate.audit.aiStatus !== "candidate")
                return publicationFail("invalid-request");
              const derived = legacyMarketsFromScoreDistribution(goalExtension.scoreDistribution);
              for (const [family, item] of Object.entries(candidate.markets)) if (item.available && item.market.source === "ai" &&
                  evidenceFingerprint(derived.markets[family as keyof typeof derived.markets]) !==
                    evidenceFingerprint({ available: true, market: item.market })) return publicationFail("invalid-request");
            }
            for (const [family, item] of Object.entries(candidate.markets)) if (item.available) {
              if (item.provenance.kind === "ai" && candidate.audit.aiStatus !== "candidate" ||
                item.provenance.kind === "api-football" && (candidate.audit.providerStatus !== "candidate" || !item.provenance.source.supportEvidenceRefs[
                  (family === "double-chance" ? "match-result" : family) as "match-result" | "total-goals" | "both-teams-to-score"]))
                return publicationFail("invalid-request");
            }
            for (const item of Object.values(candidate.markets)) if (item.available && item.provenance.kind === "ai") {
              const source = item.provenance;
              if (!model || !snapshot.snapshot.coverage.sufficient || item.timestamps.generatedAt !== null && item.timestamps.generatedAt < context.analysisAt ||
                evidenceFingerprint(source.pin) !== evidenceFingerprint(candidate.context.pin) ||
                evidenceFingerprint(source.outputTiming) !== evidenceFingerprint(model.outputTiming) ||
                source.calibration.version !== model.calibration.version || source.evaluation.version !== model.evaluation.version ||
                evidenceFingerprint(source.evidence) !== evidenceFingerprint({ policyVersion: snapshot.snapshot.policy.version,
                  coverage: snapshot.snapshot.coverage, missingness: snapshot.snapshot.missingness }) || source.sources.some((attribution) => {
                  const original = snapshot.snapshot.sources.find((entry) => entry.id === attribution.sourceId);
                  return !original || evidenceFingerprint(attribution) !== evidenceFingerprint({ sourceId: original.id,
                    publisher: original.publisher, title: original.title, sourceUrl: original.sourceUrl, version: original.version,
                    publishedAt: original.publishedAt, retrievedAt: original.retrievedAt, providerUpdatedAt: original.providerUpdatedAt });
                })) return publicationFail("invalid-request");
            }
            now = await serverNow(tx); authorized(authority, policy, input, now);
            const selected = Object.values(candidate.markets).filter((item) => item.available);
            if (input.generationCompletedAt > now) return publicationFail("invalid-request");
            if (now >= cycle.cutoffAt || now - input.observation.retrievedAt > policy.maxObservationAgeMs) return publicationFail("eligibility-expired");
            const recommendationFresh = await validatePublishedRecommendation(tx, input, now);
            if (!recommendationFresh || selected.some((item) => !publicationSourceIsFresh(item.timestamps, policy.sources[item.market.source], now) ||
              item.provenance.kind === "ai" && !publicationSourceIsFresh(item.timestamps, item.provenance.outputTiming, now))) reason = "stale-source";
            else if (selected.length === 0 || supportedRegulation && (!goalExtension?.localPoisson ||
              !Object.values(candidate.markets).every((market) => market.available && market.provenance.kind === "local-engine"))) {
              reason = "no-valid-family";
              if (previous && revisionEligibleForSchedule(previous, cycle, barrier?.closedAt ?? null)) {
                revision = previous; outcome = "retained-previous";
              } else outcome = "unavailable";
            } else {
              const actor = { actor: "revision-publication", reason: "Eligible complete snapshot accepted", evidenceRef: policy.evidenceRef };
              revision = await writer.appendRevision({ ...actor, candidate, evidenceSnapshotId: input.evidenceSnapshotId,
                scheduleVersion: input.scheduleVersion, generationCompletedAt: input.generationCompletedAt, publishedAt: now });
              if (input.goalExtension !== undefined) storedGoalExtension = await appendGoalMarketExtension(tx, { ...input.goalExtension,
                revisionId: revision.id, cycleId: cycle.id, fixtureId: fixture.id, recordedAt: now });
              if (input.impliedExtension !== undefined) impliedSnapshot = await appendImpliedMarketExtension(tx, { ...input.impliedExtension,
                revisionId: revision.id, cycleId: cycle.id, fixtureId: fixture.id, recordedAt: now });
              if (input.goalExtension !== undefined || input.impliedExtension !== undefined) await appendPublishedExtendedPicks(tx, revision.id, now);
              // Captured with this revision only; the final re-check below rolls it back together with the revision.
              if (options.quotes && provenTrue(options.quotes.verify)) {
                await appendPredictionQuotes(tx, { revisionId: revision.id, cycleId: cycle.id,
                  fixtureId: fixture.id, recordedAt: now, freshnessMs: options.quotes.freshnessMs, markets: candidate.markets });
                quoteCapture = true;
              }
              const recorded = (await storedCycle(tx, cycle.id))!;
              await writer.changeCycle({ ...actor, cycleId: cycle.id, expectedVersion: recorded.version,
                eventKey: evidenceFingerprint({ kind: "revision-published", ...identity }), at: now,
                next: { state: "open", currentSetId: revision.id, lockedSetId: null, closedAt: null, lockedAt: null, voidedAt: null, voidReason: null } });
              outcome = "published"; reason = "accepted";
            }
            if (recordDecision && outcome !== "skipped") {
              const decision = { candidate, snapshot: snapshot.snapshot, evidenceSnapshotId: input.evidenceSnapshotId,
                scheduleVersion: input.scheduleVersion, generationCompletedAt: input.generationCompletedAt, publicationCutoffAt: cycle.cutoffAt };
              forecastDecision = localFirstPublication
                ? await buildLocalFirstForecastDecision({ ...decision, goalExtension: storedGoalExtension, loadOdds: async () => {
                  if (!publicOddsEnabled()) return null;
                  const prices = await storedCurrentBookmakerQuotes(tx, [{ fixtureId: fixture.id, kickoffAt: cycle.kickoffAt }], context.cutoffAt).catch(() => null);
                  return projectBookmakerOdds(prices?.get(fixture.id), "pre-match");
                } }) : buildForecastDecision(decision);
            }
          }
          // History mutations already advance the fixture version. Operational
          // refresh outcomes also change its public freshness/delay projection.
          if (outcome !== "published") await tx.footballFixture.update({ where: { id: fixture.id }, data: { dataVersion: { increment: 1 } } });
          const version = (await tx.footballFixture.findUniqueOrThrow({ where: { id: fixture.id }, select: { dataVersion: true } })).dataVersion;
          const refresh: RefreshPublicationResult = freezeEvidence({ id, requestHash, attemptKey: input.attemptKey, ...identity,
            runSequence: run.sequence, jobId, fixtureVersion: version, outcome, reason: reason!, revisionId: revision?.id ?? null, at: now,
            evidenceSnapshotId: input.evidenceSnapshotId, candidateHash: evidenceFingerprint(candidate), generationCompletedAt: input.generationCompletedAt,
            policyHash: evidenceFingerprint(policy), observation: input.observation,
            ...(forecastDecision === undefined ? {} : { forecastDecision }) });
          const payload = evidenceSerialize(refresh);
          await tx.$executeRaw`INSERT INTO PredictionRefreshResult
            (id, requestHash, attemptKey, runId, runSequence, fixtureId, cycleId, jobId, fixtureVersion, outcome, reason, revisionId, at, integrity, resultJson)
            VALUES (${id}, ${requestHash}, ${input.attemptKey}, ${run.id}, ${run.sequence}, ${fixture.id}, ${cycle.id}, ${jobId}, ${version},
              ${outcome}, ${reason}, ${revision?.id ?? null}, ${new Date(now)}, SHA2(CAST(JSON_EXTRACT(${payload}, '$') AS CHAR), 256), JSON_EXTRACT(${payload}, '$'))`;
          await appendFixturePickPredictions(tx, refresh);
          if (revision && outcome === "published" && options.officialBestPick &&
            isIndexedForecastRegistry(forecastDecision?.registryVersion)) {
            await appendOfficialBestPickRevision(tx, { fixtureId: fixture.id, cycleId: cycle.id, revisionId: revision.id,
              kickoffAt: cycle.kickoffAt, decisionAt: now, triggerKey: refresh.id }, options.officialBestPick);
          }
          await tx.predictionChangeEvent.create({ data: { fixtureId: fixture.id, version, resultId: id,
            kind: outcome === "published" ? "revision-published" : reason === "early-play" ? "eligibility-closed" : "refresh-result", at: new Date(now) } });
          const result = await publicationResult(tx, refresh);
          if (outcome === "published" || outcome === "retained-previous" || outcome === "unavailable") {
            await queue.assertOwned(tx, lease);
            const finished = await serverNow(tx); authorized(authority, policy, input, finished);
            if (quoteCapture && (!options.quotes || !provenTrue(options.quotes.verify))) return publicationFail("eligibility-expired");
            if (impliedSnapshot && (finished - impliedSnapshot.confirmedAt > impliedSnapshot.freshnessMs ||
                impliedSnapshot.snapshots.some((snapshot) => snapshot.retainUntil <= finished))) return publicationFail("eligibility-expired");
            if (finished < now || finished >= Math.min(cycle.cutoffAt, batchDeadline ?? Infinity) || finished - input.observation.retrievedAt > policy.maxObservationAgeMs ||
              Object.values(candidate.markets).some((item) => item.available && (!publicationSourceIsFresh(item.timestamps, policy.sources[item.market.source], finished) ||
                item.provenance.kind === "ai" && !publicationSourceIsFresh(item.timestamps, item.provenance.outputTiming, finished)))) return publicationFail("eligibility-expired");
          }
          return result;
        } catch (error) { failure = error; throw error; }
      });
    } catch {
      if (failure instanceof RevisionPublicationError) throw failure;
      if (failure instanceof JobQueueError && failure.reason === "lost-lease") return publicationFail("lost-lease");
      if (failure instanceof PredictionHistoryError && ["invalid-request", "conflicting-request"].includes(failure.reason)) return publicationFail("invalid-request");
      return publicationFail("unavailable");
    }
  }
  async function read<Result>(operation: (tx: Transaction) => Promise<Result>) {
    try { return await database.transaction(operation, { isolationLevel: "RepeatableRead", timeout: 30_000 }); }
    catch { return publicationFail("unavailable"); }
  }
  return Object.freeze({
    publish,
    resultForAttempt(id: string) { parsePublication(historyHash, id);
      return read(async (tx) => { const refresh = await storedRefreshResult(tx, id); return refresh === null ? null : publicationResult(tx, refresh); }); },
    changesForFixture(fixtureId: string, { afterVersion = 0n, limit = 100 }: Readonly<{ afterVersion?: bigint; limit?: number }> = {}) {
      parsePublication(historyId, fixtureId); parsePublication(historyVersion.max(100), limit);
      if (typeof afterVersion !== "bigint" || afterVersion < 0n || afterVersion > 18_446_744_073_709_551_615n) return publicationFail("invalid-request");
      return read(async (tx) => freezeEvidence((await tx.predictionChangeEvent.findMany({ where: { fixtureId, version: { gt: afterVersion } },
        orderBy: { version: "asc" }, take: limit })).map((event) => ({ ...event, at: historyTime(event.at) }))));
    },
    displayForFixture(fixtureId: string) {
      parsePublication(historyId, fixtureId);
      return read(async (tx) => {
        const fixture = await tx.footballFixture.findUnique({ where: { id: fixtureId } });
        if (!fixture || fixture.activeCycleId === null) return null;
        const display = await storedCycleDisplay(tx, fixture.activeCycleId);
        if (!display) return publicationFail("unavailable");
        const { cycle, revision } = display;
        const latest = await tx.predictionRefreshResult.findFirst({ where: { fixtureId, cycleId: cycle.id },
          orderBy: [{ selection: { run: { eatDate: "desc" } } }, { selection: { run: { slotHour: "desc" } } }, { fixtureVersion: "desc" }], select: { id: true } });
        const refresh = latest === null ? null : await storedRefreshResult(tx, latest.id);
        return freezeEvidence({ fixtureVersion: fixture.dataVersion, ...display, refresh,
          updateDelayed: cycle.state === "open" && refresh?.outcome === "retained-previous" && refresh.revisionId === revision?.id });
      });
    },
  });
}
