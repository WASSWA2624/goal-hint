import "server-only";

import { createHash } from "node:crypto";
import { addReportingDays, getReportingDate, utcInstantFromEpochMilliseconds,
  type ReportingDate, type UtcInstant } from "../../domain/calendar.ts";
import type { createApiFootballAdapter } from "./api-football-adapter.ts";
import { API_FOOTBALL_CONTRACT_VERSION, apiFootballFixtureRoundParameters, type ApiFootballBounds, type ApiFootballFallbackWorkflow,
  type ApiFootballFixtureRound, type ApiFootballResult, type FixtureRoundQuery } from "./api-football-contract.ts";
import { normalizeCompetition, type NormalizationContext, type NormalizedCompetition } from "./api-football-normalize.ts";
import { catalogPersistenceUnavailable, type FootballCatalogStore } from "./catalog-mysql-store.ts";
import { CatalogPersistenceDeferredError, type createFootballCatalogImporter } from "./catalog-service.ts";
import type { HistoricalDateRepair } from "./history-date-repair.ts";
import { reviewedHistoryFixtureRepair } from "./history-fixture-correction.ts";
import { footballHistoryCatalogMaxAgeMs, footballHistoryFixtureScopeFingerprint, type FootballHistorySeasonScope } from "./history-fixture-scope.ts";
import { footballHistorySourceMaxRows } from "./history-source.ts";
import { footballHistoryCutoffDate } from "./history-retention.ts";
import type { FixtureBackfillManifest, FixtureBackfillManifestStore } from "./history-fixture-manifest.ts";

export const historyBackfillLimits = Object.freeze({ defaultRequests: 6, maximumRequests: 100 });
const retryDelayMs = 15 * 60_000;
const dateRepairMaxRetryDelayMs = 24 * 60 * 60_000;
const missedDateAwaitingScan = "missed-date-awaiting-scan";
const consecutiveTransportLimit = 3;
const previousWholeSeasonRowLimit = 5_000;
const transportFailures = new Set(["transport-error", "deadline-exceeded"]);
const stopReasons = new Set(["quota-denied", "rate-limited", "operation-not-authorized", "authentication-error",
  "invalid-credential", "subscription-expired"]);

type LeagueSeason = FixtureRoundQuery;
type FixtureScope = LeagueSeason & Readonly<{ round?: string }>;
type FixtureSelector = Readonly<{ league: string; season: string; timezone: string; round?: string }>;
type FixtureSourceObservation = Readonly<{ retrievedAt: number; rowCount: number; pageId?: string }>;
type SeasonCoverage = Readonly<Record<string, boolean | null>>;
type HistoricalImport = FixtureScope & Readonly<{ status: string; received: number; imported: number; requests: number; reasons: readonly string[] }>;
type CompetitionsReader = ReturnType<typeof createApiFootballAdapter>["evidence"]["competitions"];
type ArchiveCompetition = Pick<NormalizedCompetition, "id"> & Readonly<{ seasons: readonly Readonly<{ year: number; coverage: SeasonCoverage }>[] }>;
type CompetitionCatalog = Omit<Pick<Awaited<ReturnType<CompetitionsReader>>, "data" | "status" | "error" | "requestsDispatched">, "data"> &
  Readonly<{ data: readonly ArchiveCompetition[] }>;
export type HistoricalDateDiscovery = Readonly<{ status: "scanned" | "deferred"; reason: string | null; requests: number }>;

/** Some leagues list the same selector year more than once. Archive that year once, retaining the broadest reported coverage. */
export function normalizeHistoryCompetition(row: unknown, context: NormalizationContext): ArchiveCompetition | null {
  const normalized = normalizeCompetition(row, context);
  if (normalized.valid) return normalized.data;
  if (!row || typeof row !== "object" || !("seasons" in row) || !Array.isArray(row.seasons) || row.seasons.length > 200) return null;

  let id: number | null = null;
  const seasons = new Map<number, SeasonCoverage>();
  for (const season of row.seasons) {
    const single = normalizeCompetition({ ...row, seasons: [season] }, context);
    if (!single.valid) continue;
    id = single.data.id;
    const { year, coverage } = single.data.seasons[0]!;
    const previous = seasons.get(year);
    if (!previous) { seasons.set(year, coverage); continue; }
    seasons.set(year, Object.fromEntries(Object.entries(coverage).map(([key, value]) => [key,
      value === true || previous[key] === true ? true : value === false && previous[key] === false ? false : null,
    ])));
  }
  return id === null ? null : { id, seasons: [...seasons].map(([year, coverage]) => ({ year, coverage })) };
}

function historicalImportId({ competitionId, season, round }: FixtureScope, attempt: number, expandedLimit?: number): string {
  const key = round === undefined ? `goal-hint:historical-results:v1:${competitionId}:${season}:${attempt}`
    : `goal-hint:historical-results:round:v1:${JSON.stringify([competitionId, season, round, attempt])}`;
  const bytes = createHash("sha256").update(expandedLimit === undefined ? key : `${key}:row-limit:${expandedLimit}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function fixtureSelector({ competitionId, season, round }: FixtureScope): FixtureSelector {
  return { league: String(competitionId), season: String(season), timezone: "Africa/Kampala", ...(round === undefined ? {} : { round }) };
}

const requiresPartition = (reasons: readonly string[]) => reasons.includes("response-too-large") || reasons.includes("pagination-incomplete");

function orderedRounds(rows: readonly ApiFootballFixtureRound[]): readonly string[] {
  const dates = new Map<string, string>();
  for (const { round, dates: roundDates } of rows) {
    const last = roundDates.reduce<string>((latest, date) => date > latest ? date : latest, dates.get(round) ?? "");
    dates.set(round, last);
  }
  return [...dates].sort(([left, leftDate], [right, rightDate]) =>
    rightDate.localeCompare(leftDate) || left.localeCompare(right, "en", { numeric: true })).map(([round]) => round);
}

function verifiedRoundObservation(response: ApiFootballResult<ApiFootballFixtureRound>, scope: LeagueSeason, started: UtcInstant, finished: UtcInstant) {
  const [page] = response.provenance, expected = apiFootballFixtureRoundParameters(scope);
  if (response.status !== "complete" || response.error !== null || !response.completeness.complete || response.completeness.invalidRows !== 0 ||
    response.requestsDispatched !== 1 || response.provenance.length !== 1 || !page || page.endpoint !== "fixtureRounds" ||
    page.provider !== "api-football" || page.contractVersion !== API_FOOTBALL_CONTRACT_VERSION || page.fromCache ||
    page.quota.kind !== "success" || page.currentPage !== 1 || page.totalPages !== 1 ||
    page.retrievedAt < started || page.retrievedAt > finished || Object.keys(page.requestParameters).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([key, value]) => page.requestParameters[key] !== value)) return null;
  return page;
}

function bounds(now: UtcInstant, providerDayEndsAt: number): ApiFootballBounds {
  return { priority: "historical-backfill", deadlineAt: utcInstantFromEpochMilliseconds(Math.min(providerDayEndsAt, now + 45_000)),
    timeoutMs: 30_000, maxRequests: 1, maxPages: 1, maxRows: footballHistorySourceMaxRows, maxResponseBytes: 24_000_000,
    retry: { maxAttempts: 4, baseDelayMs: 500, maxDelayMs: 2500 }, cacheMaxAgeMs: 0 };
}

/** Whole seasons are preferred. Oversized scopes resume from their independently verified round receipts. */
export function createFootballHistoryBackfill(options: Readonly<{
  competitions(query: Parameters<CompetitionsReader>[0], requestBounds: ApiFootballBounds): Promise<CompetitionCatalog>;
  store: Pick<FootballCatalogStore, "findImport"> & Partial<Pick<FootballCatalogStore, "hasReplayedImport">>;
  importer: Pick<ReturnType<typeof createFootballCatalogImporter>, "import">;
  competitionIds: readonly number[];
  manifest?: FixtureBackfillManifestStore;
  initializeDate?(date: ReportingDate, requestBounds: ApiFootballBounds, signal?: AbortSignal): Promise<HistoricalDateDiscovery>;
  repairDate?(date: ReportingDate, attempt: number, requestBounds: ApiFootballBounds, workflow: ApiFootballFallbackWorkflow): Promise<HistoricalDateRepair>;
  upcomingSeasons?(): Promise<readonly (LeagueSeason & Readonly<{ fixtures: number }>)[]>;
  prioritizeFixtureScope?(scopes: readonly FootballHistorySeasonScope[], at: UtcInstant, signal?: AbortSignal): Promise<FootballHistorySeasonScope | null>;
  hasFixtureSource?(parameters: FixtureSelector, observation?: FixtureSourceObservation): Promise<boolean>;
  hasExactFixtureScope?(parameters: FixtureSelector, observation: FixtureSourceObservation): Promise<boolean>;
  rounds?: Readonly<{
    read(scope: LeagueSeason): Promise<readonly ApiFootballFixtureRound[] | null>;
    fetch(scope: LeagueSeason, requestBounds: ApiFootballBounds, workflow?: ApiFootballFallbackWorkflow): Promise<ApiFootballResult<ApiFootballFixtureRound>>;
    save(scope: LeagueSeason, rows: readonly ApiFootballFixtureRound[], retrievedAt: UtcInstant): Promise<unknown>;
  }>;
  recordCoverage?(season: LeagueSeason, coverage: SeasonCoverage): Promise<void>;
  retentionEvidenceRef: string;
  now(): UtcInstant;
  providerDayEndsAt(): number | null;
  currentFixtureWorkDue?(): Promise<boolean>;
}>) {
  const approved = new Set(options.competitionIds);

  async function hasSource(scope: FixtureScope, receipt: Readonly<{ observedAt: number; receivedCount: number }>) {
    if (!options.hasFixtureSource) return scope.round === undefined;
    return options.hasFixtureSource(fixtureSelector(scope), { retrievedAt: receipt.observedAt, rowCount: receipt.receivedCount });
  }

  async function verifiedArchive(scope: FixtureScope, observation: FixtureSourceObservation) {
    return options.hasExactFixtureScope?.(fixtureSelector(scope), observation).catch(() => false) ?? false;
  }

  async function archivedWithoutCanonicalResults(scope: FixtureScope, receipt: Readonly<{
    status: string; observedAt: number; receivedCount: number; requestsDispatched: number; reasons: readonly string[]; rawArchived?: boolean;
  }>) {
    if (receipt.status === "complete" || receipt.requestsDispatched !== 1 || receipt.receivedCount === 0) return null;
    const persistence = receipt.reasons.includes(catalogPersistenceUnavailable);
    const rowConflicts = receipt.reasons.includes("schema-error") && receipt.reasons.every((reason) =>
      ["schema-error", "invalid-rows", "retrieval-incomplete"].includes(reason));
    if (!(persistence || rowConflicts)) return null;
    if (receipt.rawArchived !== true && !await verifiedArchive(scope, { retrievedAt: receipt.observedAt, rowCount: receipt.receivedCount })) return null;
    return persistence ? "persistence" as const : "normalization" as const;
  }

  async function progress(scope: FixtureScope) {
    let oversized = false, reachedPreviousLimit = false, expanded = false;
    for (let attempt = 1; ; attempt++) {
      const id = historicalImportId(scope, attempt, expanded ? footballHistorySourceMaxRows : undefined);
      const receipt = await options.store.findImport(id);
      if (!receipt) {
        if (!expanded && reachedPreviousLimit && !oversized) {
          // The old local limit did not prove the provider could not return the whole season.
          expanded = true;
          reachedPreviousLimit = false;
          attempt = 0;
          continue;
        }
        return { id, complete: false, archivedOnly: null, oversized, coolingDown: false };
      }
      if (receipt.status === "complete" && await hasSource(scope, receipt)) return { id, complete: true, archivedOnly: null, oversized,
        coolingDown: false, empty: receipt.receivedCount === 0 };
      const reviewed = reviewedHistoryFixtureRepair(id);
      if ((reviewed || receipt.reasons.includes(catalogPersistenceUnavailable)) && await options.store.hasReplayedImport?.(id)) {
        const archived = reviewed
          ? await verifiedArchive(scope, { retrievedAt: receipt.observedAt, rowCount: receipt.receivedCount, pageId: reviewed.pageId })
          : await hasSource(scope, receipt);
        if (archived) return { id, complete: true, archivedOnly: null, oversized, coolingDown: false };
      }
      const archivedOnly = await archivedWithoutCanonicalResults(scope, receipt);
      if (archivedOnly) return { id, complete: false, archivedOnly, oversized, coolingDown: false };
      if (!expanded && scope.round === undefined && receipt.requestsDispatched === 1 && receipt.receivedCount === previousWholeSeasonRowLimit &&
        receipt.reasons.includes("pagination-incomplete") && !receipt.reasons.includes("response-too-large")) {
        reachedPreviousLimit = true;
      } else oversized ||= requiresPartition(receipt.reasons);
      if (!oversized && !reachedPreviousLimit && receipt.status !== "complete" && options.now() - receipt.recordedAt < retryDelayMs) {
        return { id, complete: false, archivedOnly: null, oversized, coolingDown: true };
      }
    }
  }

  return async function run(input: Readonly<{ maxRequests: number; competitionId?: number; oldestSeason?: number; rediscover?: boolean }>,
    onImport?: (result: HistoricalImport) => void, signal?: AbortSignal) {
    const today = getReportingDate(options.now());
    const currentYear = Number(today.slice(0, 4));
    const requestedMinSeason = input.oldestSeason ?? 1000;
    const minSeason = Math.max(requestedMinSeason, Number(footballHistoryCutoffDate(options.now()).slice(0, 4)));
    if (!Number.isSafeInteger(input.maxRequests) || input.maxRequests < 2 || input.maxRequests > historyBackfillLimits.maximumRequests ||
        !Number.isSafeInteger(requestedMinSeason) || requestedMinSeason < 1000 || requestedMinSeason > currentYear ||
        (input.competitionId === undefined ? approved.size === 0 : !approved.has(input.competitionId))) {
      throw new RangeError("Choose an approved competition, a valid oldest season, and a request limit between 2 and 100.");
    }
    const scoped = input.competitionId === undefined ? approved : new Set([input.competitionId]);
    const competitionIds = [...scoped];
    const dayEnd = options.providerDayEndsAt();
    if (dayEnd === null || options.now() >= dayEnd || signal?.aborted) throw new Error("The historical import needs a verified provider day.");
    const existing = await options.manifest?.read(competitionIds, minSeason) ?? null;
    const newYear = existing !== null && currentYear > Number(existing.anchorDate.slice(0, 4));
    const anchorDate = newYear ? today : existing?.anchorDate ?? today;
    const anchor: HistoricalDateDiscovery | null = existing?.dateScanned && !newYear ? { status: "scanned", reason: null, requests: 0 } :
      options.initializeDate ? await options.initializeDate(anchorDate, bounds(options.now(), dayEnd), signal) : null;
    const dateScanned = anchor?.status === "scanned";
    let requests = anchor?.requests ?? 0;
    const anchorStop = anchor?.reason && stopReasons.has(anchor.reason) ? anchor.reason : null;
    const catalogReviewDue = existing !== null && (existing.cursor?.next ?? 0) === existing.seasons.length &&
      options.now() - existing.catalogAt >= footballHistoryCatalogMaxAgeMs;
    let manifest = existing;
    if (!manifest || input.rediscover || newYear || catalogReviewDue) {
      const reason = signal?.aborted ? "interrupted" : options.providerDayEndsAt() !== dayEnd || options.now() >= dayEnd ? "provider-day-ended" : anchorStop;
      if (reason) return { status: "catalog-unavailable" as const, reason, requests };
      if (await options.currentFixtureWorkDue?.()) return { status: "catalog-unavailable" as const, reason: "current-fixture-work-due", requests };
      // Discovery may expand compatible scopes but a restart cannot reorder already-manifested work.
      const metadata = await options.competitions(input.competitionId === undefined ? {} : { competitionId: input.competitionId },
        bounds(options.now(), dayEnd));
      requests += metadata.requestsDispatched;
      if (metadata.status === "failed") return { status: "catalog-unavailable" as const, reason: metadata.error?.reason ?? null, requests };
      const upcoming = await options.upcomingSeasons?.() ?? [];
      const activeSeasons = new Set(upcoming.map(({ competitionId, season }) => `${competitionId}:${season}`));
      const weights = new Map<number, number>();
      for (const { competitionId, fixtures } of upcoming) weights.set(competitionId, (weights.get(competitionId) ?? 0) + fixtures);
      const weight = (competitionId: number) => weights.get(competitionId) ?? 0;
      const known = new Set<number>(), seasons = new Map<string, FixtureBackfillManifest["seasons"][number]>();
      const key = (scope: LeagueSeason) => `${scope.competitionId}:${scope.season}`;
      for (const league of metadata.data) {
        if (!scoped.has(league.id) || !league.seasons.length) continue;
        known.add(league.id);
        for (const season of league.seasons) {
          const scope = { competitionId: league.id, season: season.year }, id = key(scope);
          if (season.year >= minSeason && (season.year <= currentYear || activeSeasons.has(id))) {
            seasons.set(id, { scope, coverage: season.coverage ?? {} });
          }
        }
      }
      const planned = [...seasons.values()].sort((left, right) => right.scope.season - left.scope.season ||
        weight(right.scope.competitionId) - weight(left.scope.competitionId) || left.scope.competitionId - right.scope.competitionId);
      const included = new Set(existing?.seasons.map(({ scope }) => key(scope)));
      const next: FixtureBackfillManifest = { version: 1, anchorDate, catalogAt: options.now(),
        ...(dateScanned && { dateScanned: true }),
        seasons: [...(existing?.seasons ?? []).map((item) => seasons.get(key(item.scope)) ?? item),
          ...planned.filter(({ scope }) => !included.has(key(scope)))],
        unlistedCompetitions: competitionIds.filter((id) => !known.has(id)),
        ...(existing?.cursor && !input.rediscover && { cursor: existing.cursor }),
        ...(existing?.dateRepair && { dateRepair: existing.dateRepair }) };
      await options.manifest?.save(competitionIds, minSeason, next, options.now());
      manifest = next;
    }
    let plan = manifest.seasons;
    const cursor = manifest.cursor;
    let nextSeasonIndex = cursor?.next ?? 0;
    const pendingSeasons = new Set(cursor?.deferred);
    const verifiedDayEnd = dayEnd;
    let completed = cursor?.completed ?? 0, imported = 0, deferred = 0, processed = 0, partitioned = 0, roundsPlanned = 0, roundsCompleted = 0;
    let archivedOnly = 0, roundsArchivedOnly = 0;
    let persistenceDeferred = 0, roundsPersistenceDeferred = 0;
    let consecutiveTransportErrors = 0;
    let stopped: string | null = anchorStop, verifiedEmpty = cursor?.empty ?? 0;
    let nextScope: FixtureScope | null = null;
    function canContinue() {
      if (signal?.aborted) stopped = "interrupted";
      else if (options.providerDayEndsAt() !== verifiedDayEnd || options.now() >= verifiedDayEnd) stopped = "provider-day-ended";
      return stopped === null;
    }
    async function canDispatch() {
      if (!canContinue()) return false;
      if (requests >= input.maxRequests) { stopped = "request-budget"; return false; }
      if (await options.currentFixtureWorkDue?.()) { stopped = "current-fixture-work-due"; return false; }
      return canContinue();
    }

    // Reserve at most one dated request per archive job. The season scan continues to make progress with the remaining budget.
    let dateRepair = manifest.dateRepair;
    const oldestDate = footballHistoryCutoffDate(options.now());
    if (dateRepair) {
      const pending = dateRepair.pending.filter((entry) => entry.date >= oldestDate);
      if (pending.length !== dateRepair.pending.length) {
        dateRepair = { ...dateRepair, pending };
        manifest = { ...manifest, dateRepair };
        await options.manifest?.save(competitionIds, minSeason, manifest, options.now());
      }
    }
    if (options.repairDate && options.manifest && input.competitionId === undefined && await canDispatch()) {
      const state: NonNullable<FixtureBackfillManifest["dateRepair"]> = dateRepair ?? { nextOlder: addReportingDays(today, -1), nextRecent: today, completed: 0, unavailable: 0,
        fixtures: 0, changed: 0, pending: [], retryTurn: false, last: null };
      const now = options.now();
      const retainedPending = state.pending.filter((entry) => entry.date >= oldestDate);
      const retry = retainedPending.find((entry) => entry.reason !== missedDateAwaitingScan && entry.retryAt <= now);
      const missed = retainedPending.find((entry) => entry.reason === missedDateAwaitingScan);
      const newlyClosed = state.nextRecent < today ? addReportingDays(today, -1) : null;
      const unscanned = newlyClosed ?? missed?.date ?? (state.nextOlder >= oldestDate ? state.nextOlder : null);
      const pending = state.retryTurn || unscanned === null ? retry : undefined;
      const date = pending?.date ?? unscanned;
      if (date !== null) {
        const attempt = pending?.attempt ?? 1;
        const requestBounds = bounds(now, verifiedDayEnd);
        const check = () => {
          if (signal?.aborted || options.providerDayEndsAt() !== verifiedDayEnd || options.now() >= requestBounds.deadlineAt) {
            throw new Error("The historical date repair request expired.");
          }
        };
        const outcome = await options.repairDate(date, attempt, requestBounds, { signal: signal ?? new AbortController().signal,
          deadlineAt: requestBounds.deadlineAt, check, beforeReserve: check, beforeDispatch: check });
        requests += outcome.requests;
        const waiting = retainedPending.filter((entry) => entry.date !== date);
        if (outcome.status === "partial" || outcome.status === "failed" || outcome.status === "deferred") {
          const delay = Math.min(dateRepairMaxRetryDelayMs, retryDelayMs * 2 ** Math.min(attempt - 1, 7));
          waiting.push({ date, status: outcome.status, reason: outcome.reason ?? "incomplete-date-coverage",
            attempt: outcome.resumeObservation ? attempt : attempt + 1, retryAt: options.now() + delay });
        }
        const advancedRecent = !pending && newlyClosed !== null;
        const missedDates: typeof state.pending = [];
        if (advancedRecent) {
          // The v1 worker treats each queued date as due pending work during rollback.
          for (let skipped = addReportingDays(newlyClosed, -1); skipped >= state.nextRecent && skipped >= oldestDate; skipped = addReportingDays(skipped, -1)) {
            missedDates.push({ date: skipped, status: "deferred", reason: missedDateAwaitingScan, attempt: 1, retryAt: 0 });
          }
        }
        dateRepair = {
          nextOlder: !pending && date === state.nextOlder ? addReportingDays(state.nextOlder, -1) : state.nextOlder,
          nextRecent: advancedRecent ? today : state.nextRecent,
          completed: state.completed + Number(outcome.status === "complete"),
          unavailable: state.unavailable + Number(outcome.status === "unavailable"),
          fixtures: state.fixtures + outcome.fixtures, changed: state.changed + outcome.changed,
          pending: missedDates.concat(waiting), retryTurn: !pending, last: { date, status: outcome.status, reason: outcome.reason },
        };
        manifest = { ...manifest, dateRepair };
        await options.manifest.save(competitionIds, minSeason, manifest, options.now());
        if (outcome.reason !== null && stopReasons.has(outcome.reason)) stopped = outcome.reason;
        if (outcome.status === "failed") recordTransport(outcome.requests, outcome.reason !== null && transportFailures.has(outcome.reason), false);
      }
    }

    function recordTransport(dispatched: number, failed: boolean, retrieved: boolean) {
      if (dispatched === 0) return;
      if (failed) {
        consecutiveTransportErrors++;
        if (consecutiveTransportErrors >= consecutiveTransportLimit) stopped ??= "provider-transport-unavailable";
      } else if (retrieved) consecutiveTransportErrors = 0;
    }
    async function importScope(scope: FixtureScope, id: string) {
      const requestBounds = bounds(options.now(), verifiedDayEnd);
      const check = () => {
        if (signal?.aborted || options.providerDayEndsAt() !== verifiedDayEnd || options.now() >= requestBounds.deadlineAt) {
          throw new Error("The historical fixture request expired.");
        }
      };
      const result = await options.importer.import({ id, selection: { kind: "fixtures", query: scope },
        bounds: requestBounds, retentionEvidenceRef: options.retentionEvidenceRef },
      (observation) => verifiedArchive(scope, observation), { signal: signal ?? new AbortController().signal,
        deadlineAt: requestBounds.deadlineAt, check, beforeReserve: check, beforeDispatch: check }).catch((error: unknown) => {
        if (!(error instanceof CatalogPersistenceDeferredError)) throw error;
        return { status: "deferred" as const, observedAt: error.observedAt, receivedCount: error.receivedCount,
          requestsDispatched: error.requestsDispatched, importedCount: 0, reasons: error.reasons, rawArchived: error.rawArchived };
      });
      requests += result.requestsDispatched;
      processed++;
      imported += result.importedCount;
      const pendingPersistence = result.reasons.includes(catalogPersistenceUnavailable);
      if (pendingPersistence) {
        if (scope.round === undefined) persistenceDeferred++;
        else roundsPersistenceDeferred++;
      }
      onImport?.({ ...scope, status: pendingPersistence ? "deferred" : result.status, received: result.receivedCount, imported: result.importedCount,
        requests: result.requestsDispatched, reasons: result.reasons });
      stopped = result.reasons.find((reason) => stopReasons.has(reason)) ?? null;
      recordTransport(result.requestsDispatched, result.reasons.some((reason) => transportFailures.has(reason)),
        result.status === "complete" || result.status === "partial" || result.status === "degraded" || "rawArchived" in result && result.rawArchived);
      return result;
    }

    let preferredIndex: number | undefined;
    const deferredIndexes = [...pendingSeasons].sort((left, right) => left - right);
    // Keep at least one request for the normal archive order after the optional priority request.
    if (options.prioritizeFixtureScope && canContinue() && requests + 1 < input.maxRequests) {
      const unresolved = [...plan.slice(nextSeasonIndex), ...deferredIndexes.map((index) => plan[index]!)];
      const recent = unresolved.map(({ scope }) => scope).filter(({ season }) => season >= currentYear - 2);
      const preferred = recent.length ? await options.prioritizeFixtureScope(recent, options.now(), signal).catch(() => null) : null;
      if (preferred) {
        const index = plan.findIndex(({ scope }) => scope.competitionId === preferred.competitionId && scope.season === preferred.season);
        if (index > nextSeasonIndex) {
          // The scanned prefix owns the cursor's deferred indexes. Only move an unscanned item.
          plan = [...plan.slice(0, nextSeasonIndex), plan[index]!, ...plan.slice(nextSeasonIndex, index), ...plan.slice(index + 1)];
          preferredIndex = nextSeasonIndex;
        } else if (pendingSeasons.has(index)) preferredIndex = index;
      }
    }
    const candidates = [...plan.keys()].slice(nextSeasonIndex).concat(deferredIndexes.filter((index) => index !== preferredIndex));
    if (preferredIndex !== undefined && pendingSeasons.has(preferredIndex)) candidates.unshift(preferredIndex);
    for (const index of candidates) {
      const { scope: item, coverage } = plan[index]!;
      nextScope = item;
      if (!canContinue()) break;
      const completedBefore = completed;
      const startingRequests = requests;
      const usedPriorityRequest = () => index === preferredIndex && requests > startingRequests;
      try {
        const whole = await progress(item);
        if (whole.complete) { completed++; verifiedEmpty += Number(whole.empty === true); continue; }
        if (whole.archivedOnly) {
          archivedOnly++; deferred++;
          if (whole.archivedOnly === "persistence") persistenceDeferred++;
          continue;
        }
        if (whole.coolingDown) { deferred++; continue; }
        let oversized = whole.oversized;
        if (!oversized) {
          if (!await canDispatch()) break;
          const result = await importScope(item, whole.id);
          if (!result.reasons.includes(catalogPersistenceUnavailable) && Object.values(coverage).some((value) => typeof value === "boolean")) {
            await options.recordCoverage?.(item, coverage);
          }
          if (result.status === "complete" && await hasSource(item, result)) { completed++; verifiedEmpty += Number(result.receivedCount === 0); continue; }
          if (await archivedWithoutCanonicalResults(item, result)) { archivedOnly++; deferred++; continue; }
          oversized = requiresPartition(result.reasons);
        }
        deferred++;
        if (stopped) break;
        if (!oversized || !options.rounds || !options.hasFixtureSource) continue;
        if (usedPriorityRequest()) continue;
        let roundRows = await options.rounds.read(item);
        if (roundRows === null) {
          if (!await canDispatch()) break;
          const started = options.now(), requestBounds = bounds(started, verifiedDayEnd);
          const check = () => {
            if (signal?.aborted || options.providerDayEndsAt() !== verifiedDayEnd || options.now() >= requestBounds.deadlineAt) {
              throw new Error("The historical round request expired.");
            }
          };
          const response = await options.rounds.fetch(item, requestBounds, { signal: signal ?? new AbortController().signal,
            deadlineAt: requestBounds.deadlineAt, check, beforeReserve: check, beforeDispatch: check });
          requests += response.requestsDispatched;
          if (!canContinue()) break;
          if (response.error && stopReasons.has(response.error.reason)) { stopped = response.error.reason; break; }
          const observation = verifiedRoundObservation(response, item, started, options.now());
          recordTransport(response.requestsDispatched, response.error !== null && transportFailures.has(response.error.reason), observation !== null);
          if (stopped) break;
          if (!observation) continue;
          roundRows = response.data;
          await options.rounds.save(item, roundRows, observation.retrievedAt);
        }
        const rounds = orderedRounds(roundRows);
        roundsPlanned += rounds.length;
        let verified = 0;
        for (const round of rounds) {
          nextScope = { ...item, round };
          if (!canContinue()) break;
          const scope = nextScope;
          const previous = await progress(scope);
          if (previous.complete) { verified++; continue; }
          if (previous.archivedOnly) {
            roundsArchivedOnly++;
            if (previous.archivedOnly === "persistence") roundsPersistenceDeferred++;
            continue;
          }
          if (previous.coolingDown || previous.oversized) continue;
          if (usedPriorityRequest()) break;
          if (!await canDispatch()) break;
          const result = await importScope(scope, previous.id);
          if (result.status === "complete" && await hasSource(scope, result)) verified++;
          else if (await archivedWithoutCanonicalResults(scope, result)) roundsArchivedOnly++;
          if (stopped) break;
        }
        roundsCompleted += verified;
        // A round catalog cannot establish a season-wide total or rule out unlabelled fixtures.
        if (rounds.length > 0 && verified === rounds.length) partitioned++;
        if (stopped) break;
      } finally {
        if (!stopped) {
          if (index === nextSeasonIndex) nextSeasonIndex++;
          if (completed > completedBefore) pendingSeasons.delete(index);
          else pendingSeasons.add(index);
        }
      }
    }

    const unlistedCompetitions = [...manifest.unlistedCompetitions].sort((left, right) => left - right);
    if (options.manifest && (nextSeasonIndex !== (cursor?.next ?? 0) || completed !== (cursor?.completed ?? 0) || dateScanned && !manifest.dateScanned)) {
      await options.manifest.save(competitionIds, minSeason, { ...manifest, seasons: plan, ...(dateScanned && { dateScanned: true }),
        cursor: { next: nextSeasonIndex, completed, empty: verifiedEmpty, deferred: [...pendingSeasons] } }, options.now());
    }
    // Details totals use the fully verified league/season scan, independently of the supplemental date scan.
    const seasonsComplete = plan.length > 0 && !stopped && pendingSeasons.size === 0 && unlistedCompetitions.length === 0;
    const dateComplete = dateRepair === undefined ? null : dateRepair.pending.length === 0 && dateRepair.nextOlder < oldestDate && dateRepair.nextRecent >= today;
    const complete = seasonsComplete && dateComplete !== false;
    const nextDeferred = [...pendingSeasons].sort((left, right) => left - right).at(0);
    return { status: complete ? "complete" as const : "partial" as const,
      requests, planned: plan.length, completed, verifiedEmpty, archivedOnly, deferred: options.manifest ? pendingSeasons.size : deferred,
      processed, imported, partitioned, roundsPlanned, roundsCompleted,
      ...(seasonsComplete && { fixtureScopeFingerprint: footballHistoryFixtureScopeFingerprint(plan.map(({ scope }) => scope)) }),
      providerDayEndsAt: verifiedDayEnd, anchorDate: manifest.anchorDate, dateScanned,
      dateDiscovery: anchor, scannedSeasons: nextSeasonIndex, partialSeasons: pendingSeasons.size,
      nextScope: stopped ? nextScope : nextDeferred === undefined ? null : plan[nextDeferred]!.scope,
      dateComplete, ...(dateRepair && { dateRepair: {
        nextOlder: dateRepair.nextOlder, nextRecent: dateRepair.pending.find(({ reason }) => reason === missedDateAwaitingScan)?.date ?? dateRepair.nextRecent,
        completed: dateRepair.completed, unavailable: dateRepair.unavailable,
        fixtures: dateRepair.fixtures, changed: dateRepair.changed, last: dateRepair.last,
        partial: dateRepair.pending.filter(({ status }) => status === "partial").length,
        failed: dateRepair.pending.filter(({ status }) => status === "failed").length,
        deferred: dateRepair.pending.filter(({ status, reason }) => status === "deferred" && reason !== missedDateAwaitingScan).length,
      } }), roundsArchivedOnly, persistenceDeferred, roundsPersistenceDeferred, consecutiveTransportErrors, unlistedCompetitions, stopped };
  };
}
