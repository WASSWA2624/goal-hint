import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds, type ReportingDate, type UtcInstant } from "../../domain/calendar.ts";
import { isPlayedFinalStatus } from "../../domain/market-settlement.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { historyJson } from "../predictions/history-read.ts";
import type { createApiFootballAdapter } from "./api-football-adapter.ts";
import { API_FOOTBALL_CONTRACT_VERSION, type ApiFootballResult } from "./api-football-contract.ts";
import { scoredGoalDetails } from "./fixture-event-evidence.ts";
import { FIXTURE_FACTS_MAX_BYTES, saveFixtureFacts } from "./fixture-facts-store.ts";
import type { FixtureDetailFacts, NormalizedFixtureMatchDetails } from "./fixture-match-details.ts";
import { footballHistoryCutoffAt } from "./history-retention.ts";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const quotaStops = new Set(["quota-denied", "rate-limited"]);
const stopReasons = new Set([...quotaStops, "operation-not-authorized", "authentication-error",
  "invalid-credential", "subscription-expired", "shared-work-pending"]);
const requiredSections = ["statistics", "lineups", "players", "events"] as const;
const sectionNames = ["info", ...requiredSections] as const;
const sectionCoverage = { events: "fixtures.events", statistics: "fixtures.statistics_fixtures",
  lineups: "fixtures.lineups", players: "fixtures.statistics_players" } as const;
const sectionState = z.enum(["available", "known-empty", "unsupported", "partial", "missing"]);
type Section = typeof sectionNames[number];
type SectionState = z.infer<typeof sectionState>;
const stateSchema = z.strictObject({ version: z.literal(1), attempts: z.number().int().nonnegative(),
  observations: z.number().int().nonnegative(), reservation: z.uuid().nullable(),
  retry: z.enum(["quota-delayed", "temporarily-failed", "incomplete"]).optional(),
  failures: z.number().int().nonnegative().optional(),
  sections: z.record(z.enum(sectionNames), sectionState) });
type DetailState = z.infer<typeof stateSchema>;
type StoredFlags = Readonly<{ hasInfo: number; hasEvents: number; hasEventRows: number; hasStatistics: number; hasLineups: number; hasPlayers: number }>;
type Target = Readonly<{ fixtureId: string; externalId: number; competitionId: number; season: number; kickoffAt: Date;
  homeExternalId: number; awayExternalId: number; homeGoals: number; awayGoals: number; providerStatus: string | null; coverage: unknown;
  archiveState: unknown }> & StoredFlags;
type ClaimedTarget = Readonly<{ target: Target; previous: DetailState; reservation: string }>;
type BatchCounts = Readonly<{ requested: number; received: number; written: number; completed: number; deferred: number; requests: number }>;
type BatchReport = BatchCounts & Readonly<{ newestDate: ReportingDate; oldestDate: ReportingDate }>;
type DetailCoverage = "stored-complete" | "unsupported" | "legacy-exhausted" | "quota-delayed" | "temporarily-failed" | "delayed" | "due";
type CoverageRow = Readonly<{ detailCoverage: DetailCoverage; fixtureCount: bigint; nextCheckAt: Date | null }>;

const eligibleFixture = (at: number) => Prisma.sql`f.provider='api-football' AND f.kickoff>=${new Date(footballHistoryCutoffAt(at))}
  AND f.kickoff<=${new Date(at)} AND f.status IN ('finished-regulation','finished-extra-time','finished-penalties')
  AND f.regulationVerifiedAt IS NOT NULL AND f.regulationVerifiedAt<=${new Date(at)}
  AND f.regulationEvidenceRef IS NOT NULL AND f.regulationHome IS NOT NULL AND f.regulationAway IS NOT NULL`;

const storedFacts = {
  info: Prisma.sql`(facts.venueExternalId IS NOT NULL OR facts.venueName IS NOT NULL OR facts.venueCity IS NOT NULL OR facts.referee IS NOT NULL)`,
  events: Prisma.sql`COALESCE(JSON_TYPE(facts.events)='ARRAY' AND JSON_LENGTH(facts.events)>0, FALSE)`,
  statistics: Prisma.sql`COALESCE(JSON_LENGTH(facts.statistics,'$[0].statistics')>0 AND JSON_LENGTH(facts.statistics,'$[1].statistics')>0, FALSE)`,
  lineups: Prisma.sql`COALESCE(JSON_LENGTH(facts.lineups,'$[0].startXI')>0 AND JSON_LENGTH(facts.lineups,'$[1].startXI')>0, FALSE)`,
  players: Prisma.sql`COALESCE(JSON_LENGTH(facts.playerStatistics,'$[0].players')>0 AND JSON_LENGTH(facts.playerStatistics,'$[1].players')>0, FALSE)`,
};
const scoredDetail = Prisma.sql`LOWER(TRIM(timeline.eventDetail))`;
const goalAttempt = Prisma.sql`CAST(timeline.eventType AS BINARY)='Goal' AND COALESCE(${scoredDetail}, '')<>'missed penalty'`;
const ordinaryGoal = Prisma.sql`${goalAttempt} AND ${scoredDetail}<>'own goal'`;
// Only expand stored FT timelines. Other final phases cannot be checked against regulation goals alone.
const verifiedEvents = Prisma.sql`CASE
  WHEN NOT (${storedFacts.events}) THEN FALSE
  WHEN COALESCE(f.providerStatus, '')<>'FT' THEN TRUE
  ELSE (SELECT
    COUNT(DISTINCT CASE WHEN ${goalAttempt} THEN CAST(JSON_ARRAY(timeline.teamId, timeline.minuteAt,
      COALESCE(timeline.extra, 0), ${scoredDetail}, COALESCE(CONCAT('id:', timeline.playerId), CONCAT('name:', TRIM(timeline.playerName)), '')) AS CHAR) END)
      =f.regulationHome+f.regulationAway
    AND COUNT(CASE WHEN ${goalAttempt} THEN 1 END)=f.regulationHome+f.regulationAway
    AND COUNT(CASE WHEN ${ordinaryGoal} AND timeline.teamId=h.externalId THEN 1 END)<=f.regulationHome
    AND COUNT(CASE WHEN ${ordinaryGoal} AND timeline.teamId=a.externalId THEN 1 END)<=f.regulationAway
    AND COUNT(CASE WHEN timeline.eventType IS NULL OR timeline.teamId IS NULL OR timeline.teamId NOT IN (h.externalId, a.externalId)
      OR (CAST(timeline.eventType AS BINARY) IN ('Var', 'VAR') AND ${scoredDetail}='goal cancelled')
      OR (${goalAttempt} AND (COALESCE(${scoredDetail}, '') NOT IN (${Prisma.join(scoredGoalDetails)})
        OR timeline.minuteAt IS NULL OR timeline.minuteAt NOT BETWEEN 0 AND 90)) THEN 1 END)=0
    FROM JSON_TABLE(facts.events, '$[*]' COLUMNS (
      eventType VARCHAR(32) PATH '$.type', eventDetail VARCHAR(160) PATH '$.detail', teamId BIGINT UNSIGNED PATH '$.team.id',
      minuteAt INT PATH '$.time.elapsed', extra INT PATH '$.time.extra',
      playerId BIGINT UNSIGNED PATH '$.player.id', playerName VARCHAR(160) PATH '$.player.name'
    )) AS timeline)
  END`;
const factFlags = Prisma.sql`${storedFacts.info} AS hasInfo, ${verifiedEvents} AS hasEvents,
  ${storedFacts.events} AS hasEventRows, ${storedFacts.statistics} AS hasStatistics,
  ${storedFacts.lineups} AS hasLineups, ${storedFacts.players} AS hasPlayers`;
const archiveFixtures = Prisma.sql`FROM FootballFixture f JOIN FootballSeason s ON s.id=f.seasonId
  JOIN FootballCompetitionProvider cp ON cp.competitionId=s.competitionId AND cp.provider='api-football'
  JOIN FootballTeamProvider h ON h.teamId=f.homeTeamId AND h.provider='api-football'
  JOIN FootballTeamProvider a ON a.teamId=f.awayTeamId AND a.provider='api-football'
  LEFT JOIN FixtureFacts facts ON facts.fixtureId=f.id
  LEFT JOIN FootballHistoryDetailState detail ON detail.fixtureId=f.id`;
const candidateColumns = Prisma.sql`f.id AS fixtureId, f.externalId, cp.externalId AS competitionId, s.year AS season,
  f.kickoff AS kickoffAt, h.externalId AS homeExternalId, a.externalId AS awayExternalId,
  f.regulationHome AS homeGoals, f.regulationAway AS awayGoals, f.providerStatus, s.coverage, ${factFlags},
  detail.state AS archiveState`;
const candidateQuery = Prisma.sql`SELECT ${candidateColumns} ${archiveFixtures}`;

const unambiguous = Prisma.sql`NOT EXISTS (SELECT 1 FROM FootballTeamProvider m WHERE m.teamId=f.homeTeamId
  AND m.provider='api-football' AND m.externalId<>h.externalId)
  AND NOT EXISTS (SELECT 1 FROM FootballTeamProvider m WHERE m.teamId=f.awayTeamId
  AND m.provider='api-football' AND m.externalId<>a.externalId)
  AND NOT EXISTS (SELECT 1 FROM FootballCompetitionProvider m WHERE m.competitionId=s.competitionId
  AND m.provider='api-football' AND m.externalId<>cp.externalId)`;

const withinScope = (ids: readonly number[], at: number) => Prisma.sql`cp.externalId IN (${Prisma.join(ids)}) AND ${eligibleFixture(at)} AND ${unambiguous}`;
// Reopen old, unresolved rows that stopped after three attempts. Resolved rows
// remain excluded by the separate evidence predicate.
const retryDue = (at: number) => Prisma.sql`(detail.nextCheckAt IS NULL OR detail.nextCheckAt<=${new Date(at)})`;
const hasSectionState = (name: Section, state: "known-empty" | "unsupported") => Prisma.sql`COALESCE(
  JSON_EXTRACT(detail.state,'$.version')=1 AND JSON_UNQUOTE(JSON_EXTRACT(detail.state,${`$.sections.${name}`}))=${state}, FALSE)`;
const reportingBoundsAt = (at: number) => getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(at)));

function detailEvidence(at: number) {
  const closed = Prisma.sql`f.kickoff < ${new Date(reportingBoundsAt(at).startInclusive)}`;
  const emptyEvents = Prisma.sql`(${closed} AND f.providerStatus='FT' AND f.regulationHome=0 AND f.regulationAway=0
    AND NOT (${storedFacts.events}) AND ${hasSectionState("events", "known-empty")})`;
  const completeFacts = { ...storedFacts, events: Prisma.sql`(${verifiedEvents} OR COALESCE(${emptyEvents}, FALSE))` };
  const storedComplete = Prisma.join(requiredSections.map((name) => completeFacts[name]), " AND ");
  const resolved = Prisma.join(requiredSections.map((name) => Prisma.sql`(${completeFacts[name]} OR (${closed}
    AND ${hasSectionState(name, "unsupported")}
    ${name === "events" ? Prisma.sql`AND NOT (${storedFacts.events})` : Prisma.empty}
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(s.coverage, ${`$."${sectionCoverage[name]}"`}))='false', FALSE)))`), " AND ");
  return { storedComplete, resolved };
}

export async function readFootballHistoryDetailCoverage(database: DatabaseRuntime, ids: readonly number[], at: number) {
  const { storedComplete, resolved } = detailEvidence(at);
  // Group once by detail state instead of expanding the JSON predicates for every count.
  const rows = await database.query((tx) => tx.$queryRaw<CoverageRow[]>(Prisma.sql`
    SELECT detailCoverage, COUNT(*) AS fixtureCount, MIN(nextCheckAt) AS nextCheckAt
    FROM (SELECT CASE
      WHEN ${storedComplete} THEN 'stored-complete'
      WHEN ${resolved} THEN 'unsupported'
      WHEN detail.fixtureId IS NOT NULL AND detail.nextCheckAt IS NULL THEN 'legacy-exhausted'
      WHEN ${retryDue(at)} THEN 'due'
      WHEN JSON_UNQUOTE(JSON_EXTRACT(detail.state,'$.retry'))='quota-delayed' THEN 'quota-delayed'
      WHEN JSON_UNQUOTE(JSON_EXTRACT(detail.state,'$.retry'))='temporarily-failed' THEN 'temporarily-failed'
      ELSE 'delayed' END AS detailCoverage, detail.nextCheckAt
      ${archiveFixtures} WHERE ${withinScope(ids, at)}) AS fixtureCoverage
    GROUP BY detailCoverage`));
  const counts = new Map(rows.map((row) => [row.detailCoverage, Number(row.fixtureCount)]));
  const pending = counts.get("due") ?? 0, legacyExhausted = counts.get("legacy-exhausted") ?? 0;
  const quotaDelayed = counts.get("quota-delayed") ?? 0, temporarilyFailed = counts.get("temporarily-failed") ?? 0;
  const incomplete = counts.get("delayed") ?? 0;
  const nextCheckAt = rows.filter((row) => ["delayed", "quota-delayed", "temporarily-failed"].includes(row.detailCoverage))
    .map((row) => row.nextCheckAt?.getTime() ?? Infinity).reduce((first, time) => Math.min(first, time), Infinity);
  return { eligible: [...counts.values()].reduce((total, count) => total + count, 0),
    storedComplete: counts.get("stored-complete") ?? 0, unsupported: counts.get("unsupported") ?? 0,
    exhausted: legacyExhausted, delayed: incomplete + quotaDelayed + temporarilyFailed, due: pending + legacyExhausted,
    pending, quotaDelayed, temporarilyFailed, incomplete,
    nextCheckAt: Number.isFinite(nextCheckAt) ? new Date(nextCheckAt).toISOString() : null };
}

function target(row: Target): Target {
  const normalized = { ...row, externalId: Number(row.externalId), competitionId: Number(row.competitionId),
    homeExternalId: Number(row.homeExternalId), awayExternalId: Number(row.awayExternalId),
    homeGoals: Number(row.homeGoals), awayGoals: Number(row.awayGoals) };
  if (![normalized.externalId, normalized.competitionId, normalized.homeExternalId, normalized.awayExternalId]
    .every((value) => Number.isSafeInteger(value) && value > 0)) throw new Error("Invalid archived football identity.");
  return normalized;
}

function storedSections(row: StoredFlags): Record<Section, SectionState> {
  const status = (available: number): SectionState => Number(available) === 1 ? "available" : "missing";
  return { info: status(row.hasInfo), events: status(row.hasEvents), statistics: status(row.hasStatistics),
    lineups: status(row.hasLineups), players: status(row.hasPlayers) };
}

function initialState(row: Target): DetailState {
  if (row.archiveState !== null) return stateSchema.parse(historyJson(row.archiveState));
  return { version: 1, attempts: 0, observations: 0, reservation: null, sections: storedSections(row) };
}

function coverage(row: Target, name: string): boolean | null {
  const value = historyJson(row.coverage);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const flag = (value as Record<string, unknown>)[name];
  return typeof flag === "boolean" ? flag : null;
}

const resolvedSection = (state: SectionState) => state === "available" || state === "known-empty" || state === "unsupported";

function teamEntries(rows: readonly unknown[] | null, ...fields: string[]): readonly unknown[] | null {
  if (!rows) return null;
  const populated = rows.filter((row) => {
    if (!row || typeof row !== "object") return false;
    return fields.some((field) => {
      const values = (row as Record<string, unknown>)[field];
      return Array.isArray(values) && values.length > 0;
    });
  });
  return populated.length ? populated : null;
}

function detailValues(facts: FixtureDetailFacts): FixtureDetailFacts {
  return {
    events: facts.events,
    statistics: teamEntries(facts.statistics, "statistics"),
    lineups: teamEntries(facts.lineups, "startXI", "substitutes"),
    players: teamEntries(facts.players, "players"),
    ...(facts.info ? { info: facts.info } : {}),
  };
}

function archiveSections(row: Target, flags: StoredFlags, state: DetailState, values: FixtureDetailFacts | null, closed: boolean) {
  const retained = storedSections(flags), sections = { ...state.sections };
  const canHaveEmptyEvents = closed && row.providerStatus === "FT" && row.homeGoals === 0 && row.awayGoals === 0;
  for (const name of sectionNames) {
    if (retained[name] === "available") { sections[name] = "available"; continue; }
    if (name === "events" && Number(flags.hasEventRows) === 1) { sections.events = "partial"; continue; }
    const advertised = name === "info" ? null : coverage(row, sectionCoverage[name]);
    if (sections[name] === "available" || sections[name] === "known-empty" && !canHaveEmptyEvents ||
      sections[name] === "unsupported" && (!closed || advertised !== false)) sections[name] = "missing";
    if (!values || name === "info") continue;
    const entries = values[name];
    if (entries?.length) sections[name] = "partial";
    else if (closed && sections[name] === "missing" && entries?.length === 0) {
      if (advertised === false) sections[name] = "unsupported";
      else if (name === "events" && advertised === true && canHaveEmptyEvents) sections.events = "known-empty";
    }
  }
  return sections;
}

function sameFixture(left: Target, right: Target): boolean {
  return left.externalId === right.externalId && left.competitionId === right.competitionId && left.season === right.season &&
    left.kickoffAt.getTime() === right.kickoffAt.getTime() && left.homeExternalId === right.homeExternalId &&
    left.awayExternalId === right.awayExternalId && left.homeGoals === right.homeGoals && left.awayGoals === right.awayGoals &&
    left.providerStatus === right.providerStatus;
}

function acceptDetails(response: ApiFootballResult<NormalizedFixtureMatchDetails>, ids: readonly number[], started: number, finished: number) {
  const [page] = response.provenance;
  const key = ids.length === 1 ? "id" : "ids";
  if (response.status === "failed" || response.requestsDispatched !== 1 || response.provenance.length !== 1 || !page ||
    page.provider !== "api-football" || page.endpoint !== "fixtures" || page.contractVersion !== API_FOOTBALL_CONTRACT_VERSION ||
    page.fromCache !== false || page.quota.kind !== "success" || page.currentPage !== 1 || page.totalPages !== 1 ||
    Object.keys(page.requestParameters).length !== 2 || page.requestParameters.timezone !== "Africa/Kampala" ||
    (page.requestParameters[key] !== ids.join("-") && !(ids.length === 1 && page.requestParameters.ids === String(ids[0]))) ||
    page.retrievedAt < started || page.retrievedAt > finished) return null;
  const expected = new Set(ids), result = new Map<number, NormalizedFixtureMatchDetails>();
  for (const item of response.data) {
    if (!expected.has(item.id) || result.has(item.id) || item.source.provider !== "api-football" ||
      item.source.endpoint !== "/fixtures" || item.source.retrievedAt !== page.retrievedAt) return null;
    result.set(item.id, item);
  }
  return result;
}

function matchesDetail(row: Target, detail: NormalizedFixtureMatchDetails | undefined) {
  return detail && detail.id === row.externalId && detail.competition.id === row.competitionId && detail.competition.season === row.season &&
    detail.kickoff === row.kickoffAt.getTime() && detail.homeTeam.id === row.homeExternalId && detail.awayTeam.id === row.awayExternalId &&
    isPlayedFinalStatus(detail.status) && detail.providerStatus === row.providerStatus && detail.regulationScore?.verified === true &&
    detail.regulationScore.home === row.homeGoals && detail.regulationScore.away === row.awayGoals &&
    Buffer.byteLength(JSON.stringify(detail.facts)) <= FIXTURE_FACTS_MAX_BYTES ? detail : undefined;
}

/** Private archive work shares the adapter's provider account and yields to current fixtures. */
export function createFootballHistoryDetails(options: Readonly<{
  database: DatabaseRuntime;
  adapter: Pick<ReturnType<typeof createApiFootballAdapter>["evidence"], "matchDetails">;
  competitionIds: readonly number[];
  batchSize?: number;
  now(): UtcInstant;
  providerDayEndsAt(): number | null;
  currentFixtureWorkDue?(): Promise<boolean>;
  onFinalDetails?(input: Readonly<{ fixtureId: string; detail: NormalizedFixtureMatchDetails; checkedAt: number }>): Promise<unknown>;
}>) {
  const { database, adapter, now, providerDayEndsAt } = options;
  const approved = new Set(options.competitionIds), batchSize = options.batchSize ?? 1;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 20 || !approved.size ||
    [...approved].some((value) => !Number.isSafeInteger(value) || value < 1)) throw new RangeError("Invalid archive detail scope.");

  const due = (at: number) => Prisma.sql`${retryDue(at)} AND NOT (${detailEvidence(at).resolved})`;

  async function claim(ids: readonly number[], at: number, todayOnly: boolean) {
    // Do not lock the candidate scan or its league, season and team joins.
    // A descending kickoff scan covers Kampala dates newest first. Persisted retry times let it continue past gaps.
    const day = reportingBoundsAt(at);
    const scope = Prisma.sql`${withinScope(ids, at)} AND ${due(at)} ${todayOnly
      ? Prisma.sql`AND f.kickoff>=${new Date(day.startInclusive)} AND f.kickoff<${new Date(day.endExclusive)}` : Prisma.empty}`;
    const rows = await database.query((tx) => tx.$queryRaw<Target[]>(Prisma.sql`SELECT STRAIGHT_JOIN ${candidateColumns} ${archiveFixtures}
      WHERE ${scope}
      ORDER BY f.kickoff DESC, f.id DESC LIMIT ${batchSize}`));
    const claimed = await database.transaction(async (tx) => {
      const claimed: ClaimedTarget[] = [];
      for (const { fixtureId } of rows) {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM FootballFixture WHERE id=${fixtureId} FOR UPDATE SKIP LOCKED`;
        if (!locked) continue;
        const [raw] = await tx.$queryRaw<Target[]>(Prisma.sql`${candidateQuery} WHERE f.id=${fixtureId} AND ${scope}`);
        if (!raw) continue;
        const row = target(raw), previous = initialState(row), reservation = randomUUID();
        const state = { ...previous, reservation }, checkedAt = new Date(at), nextCheckAt = new Date(at + 5 * MINUTE);
        await tx.footballHistoryDetailState.upsert({ where: { fixtureId: row.fixtureId },
          create: { fixtureId: row.fixtureId, state, checkedAt, nextCheckAt }, update: { state, nextCheckAt } });
        claimed.push({ target: row, previous, reservation });
      }
      return claimed;
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
    return { claimed, busy: !claimed.length && rows.length > 0 };
  }

  async function save(claimed: readonly ClaimedTarget[], accepted: ReadonlyMap<number, NormalizedFixtureMatchDetails> | null,
    requests: number, checkedAt: number, quotaRetryAt: number | null): Promise<BatchCounts> {
    const { startInclusive, endExclusive } = reportingBoundsAt(checkedAt);
    let received = 0, written = 0, completed = 0;
    for (const item of claimed) {
      const result = await database.transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM FootballFixture WHERE id=${item.target.fixtureId} FOR UPDATE`;
        if (!locked) return null;
        const [raw] = await tx.$queryRaw<Target[]>(Prisma.sql`${candidateQuery} WHERE f.id=${item.target.fixtureId}
          AND ${eligibleFixture(checkedAt)} AND ${unambiguous}`);
        if (!raw) return null;
        const row = target(raw);
        if (initialState(row).reservation !== item.reservation || !sameFixture(row, item.target)) return null;
        const detail = matchesDetail(row, accepted?.get(row.externalId));
        const values = detail ? detailValues(detail.facts) : null;
        const saved = detail && values ? await saveFixtureFacts(tx, row, { values, retrievedAt: detail.source.retrievedAt }, new Date(checkedAt), false) : false;
        const [stored] = saved ? await tx.$queryRaw<StoredFlags[]>(Prisma.sql`SELECT ${factFlags} ${archiveFixtures}
          WHERE f.id=${row.fixtureId}`) : [row];
        const closed = row.kickoffAt.getTime() < startInclusive;
        const sections = archiveSections(row, stored ?? row, item.previous, detail?.facts ?? null, closed);
        const observations = item.previous.observations + Number(Boolean(detail));
        const done = requiredSections.every((name) => resolvedSection(sections[name]));
        const failures = detail ? 0 : (item.previous.failures ?? 0) + Number(quotaRetryAt === null);
        const retry = quotaRetryAt !== null ? "quota-delayed" : detail ? "incomplete" : "temporarily-failed";
        const nextCheckAt = done ? null : new Date(quotaRetryAt ?? checkedAt + (detail
          ? Math.min(Math.min(7, observations) * DAY, closed ? Infinity : endExclusive - checkedAt)
          : Math.min(DAY, 15 * MINUTE * 2 ** Math.min(failures - 1, 7))));
        await tx.footballHistoryDetailState.update({ where: { fixtureId: row.fixtureId }, data: { checkedAt: new Date(checkedAt), nextCheckAt,
          state: { version: 1, attempts: item.previous.attempts + requests, observations, reservation: null, sections,
            ...(done ? {} : { retry, failures }) } } });
        return { detail, saved, done };
      }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
      if (result) {
        received += Number(Boolean(result.detail)); written += Number(result.saved); completed += Number(result.done);
        // Optional settlement evidence has its own fixture transaction. A
        // projection failure cannot roll back the authoritative detail import.
        if (options.onFinalDetails && result.detail) {
          try { await options.onFinalDetails({ fixtureId: item.target.fixtureId, detail: result.detail, checkedAt }); } catch { /* evidence remains unavailable */ }
        }
      }
    }
    return { requested: claimed.length, received, written, completed, deferred: claimed.length - completed, requests };
  }

  return async function run(input: Readonly<{ maxRequests: number; competitionId?: number }>, onBatch?: (batch: BatchReport) => void, signal?: AbortSignal) {
    const { maxRequests, competitionId } = input;
    if (!Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 100 || competitionId !== undefined && !approved.has(competitionId))
      throw new RangeError("Choose an approved competition and a detail request limit between 1 and 100.");
    const scope = competitionId === undefined ? [...approved] : [competitionId], dayEnd = providerDayEndsAt();
    if (dayEnd === null || now() >= dayEnd) throw new Error("The historical detail import needs a verified provider day.");
    const requestSignal = signal ?? new AbortController().signal;
    const totals = { requested: 0, received: 0, written: 0, completed: 0, deferred: 0, requests: 0 };
    let stopped: string | null = null;
    let transportFailures = 0;
    let tryCurrentDate = true;
    while (totals.requests < maxRequests) {
      if (requestSignal.aborted) { stopped = "interrupted"; break; }
      if (providerDayEndsAt() !== dayEnd || now() >= dayEnd) { stopped = "provider-day-ended"; break; }
      if (await options.currentFixtureWorkDue?.()) { stopped = "current-fixture-work-due"; break; }
      let selection = await claim(scope, now(), tryCurrentDate);
      if (tryCurrentDate && !selection.claimed.length && !selection.busy) selection = await claim(scope, now(), false);
      tryCurrentDate = false;
      const { claimed, busy } = selection;
      if (!claimed.length) { if (busy) stopped = "detail-work-busy"; break; }
      const started = now(), deadlineAt = utcInstantFromEpochMilliseconds(Math.min(dayEnd, started + 45_000));
      const ids = claimed.map(({ target: row }) => row.externalId).sort((left, right) => left - right);
      const check = () => {
        if (requestSignal.aborted || providerDayEndsAt() !== dayEnd || now() >= deadlineAt)
          throw new Error("The historical detail request expired.");
      };
      let response: ApiFootballResult<NormalizedFixtureMatchDetails> | null = null;
      try {
        check();
        response = await adapter.matchDetails(ids, { priority: "historical-backfill", deadlineAt, timeoutMs: 30_000, maxRequests: 1,
          maxPages: 1, maxRows: batchSize, maxResponseBytes: 8_000_000, retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0 },
          cacheMaxAgeMs: 0 }, { signal: requestSignal, deadlineAt, check, beforeReserve: check, beforeDispatch: check });
      } catch { /* Unconfirmed work is deferred rather than recording it as an empty fixture. */ }
      const checkedAt = now(), requests = response?.requestsDispatched ?? 0;
      const error = response?.error, reason = error?.reason;
      const quotaRetryAt = reason && quotaStops.has(reason)
        ? Math.max(checkedAt + MINUTE, error?.retryAt ?? checkedAt, checkedAt + (error?.retryAfterMs ?? (error?.retryAt ? 0 : 15 * MINUTE)))
        : null;
      const batch = await save(claimed, response ? acceptDetails(response, ids, started, checkedAt) : null, requests, checkedAt, quotaRetryAt);
      for (const key of Object.keys(totals) as (keyof BatchCounts)[]) totals[key] += batch[key];
      onBatch?.({ ...batch, newestDate: getReportingDate(utcInstantFromEpochMilliseconds(claimed[0]!.target.kickoffAt.getTime())),
        oldestDate: getReportingDate(utcInstantFromEpochMilliseconds(claimed.at(-1)!.target.kickoffAt.getTime())) });
      if (reason && stopReasons.has(reason)) { stopped = reason; break; }
      if (!requests) { stopped = requestSignal.aborted ? "interrupted" : reason ?? "detail-unavailable"; break; }
      const failedTransport = batch.received === 0 && (reason === "transport-error" || reason === "deadline-exceeded");
      transportFailures = failedTransport ? transportFailures + 1 : 0;
      if (transportFailures >= 3) { stopped = "provider-transport-unavailable"; break; }
    }
    if (stopped === "current-fixture-work-due") {
      return { status: "partial" as const, ...totals, stopped, passComplete: false, fullyCovered: false, coverage: null };
    }
    const coverage = await readFootballHistoryDetailCoverage(database, scope, now());
    if (stopped === null && requestSignal.aborted) stopped = "interrupted";
    if (stopped === null && coverage.due > 0 && totals.requests >= maxRequests) stopped = "request-budget";
    const passComplete = stopped === null && coverage.due === 0;
    const fullyCovered = coverage.eligible > 0 && coverage.storedComplete === coverage.eligible;
    return { status: passComplete && fullyCovered ? "complete" as const : "partial" as const, ...totals, stopped,
      passComplete, fullyCovered, coverage };
  };
}
