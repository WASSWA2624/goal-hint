import "server-only";

import { compareSlipProgress, isPostponedOrDelayedOnlyPendingSlip, slipKickoffPriority, type SlipKickoffRank } from "../../domain/slip-kickoff-order.ts";

import { z } from "zod";
import { getReportingDate, getReportingDayBounds, parseReportingDate, utcInstantFromEpochMilliseconds, validateReportingDateRange } from "../../domain/calendar.ts";
import { automaticSlipMinimumProbability, automaticSlipSelectionsEligible, bestSlipCombinationIdentity, bestSlipDailyCriteria, bestSlipExactTotal, bestSlipView, compareBestSlips, jointSlipProbability, qualifiedJointModel,
  scheduledBestSlipCriteria, type BestSlip, type BestSlipView, type BestSlipsResult, type JointSlipModel } from "../../domain/best-slips.ts";
import { bestSlipBandRank, bestSlipExactRange, bestSlipOddsBands, bestSlipBandLimit, bestSlipOddsBandFor,
  bestSlipBrowseBandFor, bestSlipBrowseBandForExactTotal, bestSlipBrowsePublicationBands, bestSlipBrowseStorageBands, bestSlipsBrowseBands,
  bestSlipPublicationBands, bestSlipPublicRank, scheduledBandReservations,
  dailyBestSlipBandLimit, defaultBestSlipOddsBand, defaultBestSlipsBrowseFilterBand, maximumBestSlipLocalRank, maximumBestSlipPublicRank, scheduledBestSlipRange,
  type BestSlipOddsBand, type BestSlipsBrowseFilterBand, type BestSlipsBrowseBand } from "../../domain/best-slip-odds-bands.ts";
import { bestSlipsQueryRules, matchesBestSlipsRanges, matchesBestSlipsStatus, parseBestSlipsCursor, parseBestSlipsQuery, parseBestSlipsWindow,
  resolveBestSlipsDates, serializeBestSlipsQuery, type BestSlipsQuery, type BestSlipsWindow } from "../../domain/best-slips-query.ts";
import type { ReportingDate } from "../../domain/calendar.ts";
import { bestSlipActivePublicationDays, bestSlipAppendBatchSize, bestSlipFixtureInterval, bestSlipFixtureWindow, bestSlipGenerationOpen, bestSlipKickoffBufferMs,
  bestSlipPublicationHour, bestSlipPublicationIntervalMs, rollingStagedSlipKickoffAnchor, rollingStagedSlipPlanVersion,
  scheduledBestSlipDays, stagedBestSlipBandCapacity, stagedSlipKickoffAnchor } from "../../domain/best-slip-publication-hour.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { publishedSlipRules, type PublishedSlipHistory, type PublishedSlipHistoryQuery } from "../../domain/published-slips.ts";
import { completedSlipFixtureIds, indexSlipResults, slipCompleted, slipSnapshotOutcome, slipSnapshotStatus, slipSnapshotSchema, slipResultView, type SlipResult } from "../../domain/slip-snapshot.ts";
import { playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { inTodaySlips, slipStatusCategory } from "../../domain/slip-status.ts";
import { predictionResults } from "../../domain/performance-summary.ts";
import { summarizeSlipPerformance } from "../../domain/slip-performance.ts";
import { slipMatchStatesFromResults } from "../../domain/slip-match-state.ts";
import { compareSlipDisplayProbability } from "../../domain/slip-pagination.ts";
import { isEditorialSlipOfferFresh } from "../../domain/slip-quote.ts";
import { parseSlipCriteria, serializeSlipCriteria, type BuiltSlip, type SlipCriteria } from "../../domain/slip-builder.ts";
import { compareKickoffWindows, slipKickoffWindow, type SlipKickoffWindow } from "../../domain/slip-kickoff-flow.ts";
import { DatabaseOperationError, getDatabase, type DatabaseRuntime } from "../database/client.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { assertHistorySeal, historyJson } from "../predictions/history-read.ts";
import { provenTrue } from "../shared/authority-proof.ts";
import { isDevelopmentDemo } from "../../domain/development-demo.ts";
import { addReportingDays } from "../../domain/calendar.ts";
import { bindSlipForecasts, readSlipForecastResults } from "./slip-forecast.ts";
import { readWithSlipAccess } from "./slip-access.ts";
import { lockFeaturedSlipOdds, verifyFeaturedSlipOffers } from "./best-slip-recommendations.ts";

const hash = z.string().regex(/^[a-f0-9]{64}$/u), instant = z.number().int().positive();
const modelSchema = z.strictObject({ id: hash, calibrationReference: z.string().trim().min(1).max(512),
  correlationReference: z.string().trim().min(1).max(512), validFrom: instant, validUntil: instant });
const oddsBandSchema = z.enum(bestSlipOddsBands.map(band => band.id));
const historyStatusSchema = z.enum(["all", ...predictionResults]);
const publicationSchema = z.strictObject({ version: z.literal([1, 2, 3, 4, 5, 6]), oddsBand: oddsBandSchema.optional(), day: z.string().refine((value) => {
  try { parseReportingDate(value); return true; } catch { return false; }
}), publishedAt: instant, model: modelSchema.nullable(), criteria: z.string().max(2048),
  count: z.number().int().min(0).max(100), searchLimited: z.boolean(), partialCoverage: z.boolean(),
}).refine((value) => (value.version === 6 ? scheduledBestSlipDays(value.publishedAt).includes(parseReportingDate(value.day))
  : value.version === 5 ? bestSlipActivePublicationDays(value.publishedAt).includes(parseReportingDate(value.day))
  : getReportingDate(utcInstantFromEpochMilliseconds(value.publishedAt)) === value.day)
  && (value.version >= 4 ? value.oddsBand !== undefined && value.count === 0 && value.model === null
    : value.model !== null && value.model.validFrom <= value.publishedAt && value.publishedAt < value.model.validUntil && value.count > 0
    && (value.version === 1 ? value.oddsBand === undefined && value.count <= 100
      : value.oddsBand !== undefined && value.count <= (value.version === 2 ? bestSlipBandLimit : dailyBestSlipBandLimit))));
const snapshotSchema = z.strictObject({ slip: slipSnapshotSchema, estimatedProbability: z.number().min(0).max(1).optional() })
  .refine((value) => value.slip.selections.every((selection) => selection.forecast !== undefined), "Reviewed original forecasts are required.")
  .transform((value) => ({ ...value, slip: value.slip as BuiltSlip }));
const appendBatchSchema = z.strictObject({ version: z.literal([1, 2, 3]), hourAt: instant, publishedAt: instant,
  firstRank: z.number().int().positive().max(maximumBestSlipLocalRank), count: z.number().int().positive().max(maximumBestSlipLocalRank),
  searchLimited: z.boolean(), partialCoverage: z.boolean(),
  stagedPlan: z.strictObject({ version: z.literal(rollingStagedSlipPlanVersion), runId: z.uuid() }).optional(),
  // Earlier scheduled batches carry the original eight-leg, same-book evidence rules.
  scheduledVersion: z.literal(2).optional(),
}).refine(({ version, hourAt, publishedAt, firstRank, count, stagedPlan, scheduledVersion }) => hourAt % bestSlipPublicationIntervalMs === 0 && publishedAt >= hourAt
  && publishedAt - hourAt < (version === 1 && hourAt % 3_600_000 === 0 ? 3_600_000 : bestSlipPublicationIntervalMs)
  && firstRank + count - 1 <= (version === 1 ? dailyBestSlipBandLimit : maximumBestSlipLocalRank)
  && (!stagedPlan || version === 2 && count <= stagedBestSlipBandCapacity)
  && (!scheduledVersion || version === 3 && count <= bestSlipAppendBatchSize));
type Publication = z.infer<typeof publicationSchema> & Readonly<{ bounds: SlipCriteria | null }>;
type PublicationRow = { id: string; eatDate: Date; oddsBand?: string; publishedAt: Date; modelId: string | null; bodyJson: unknown; validIntegrity: unknown };
type SlipRow = { id: string; publicationId: string; appendBatchId?: string | null; rank: number; snapshotJson: unknown; validIntegrity: unknown };
type RawSlipRow = Omit<SlipRow, "rank"> & { rank: number | bigint };
type AppendBatch = z.infer<typeof appendBatchSchema> & Readonly<{ id: string }>;
type AppendBatchRow = { id: string; publicationId: string; hourAt: Date; publishedAt: Date; firstRank: number | bigint; count: number | bigint;
  bodyJson: unknown; validIntegrity: unknown };
export class SlipPublicationError extends Error {
  readonly reason: "invalid-input" | "unauthorized" | "unavailable";
  constructor(reason: SlipPublicationError["reason"]) {
    super(`Slip publication ${reason}; private diagnostics are withheld.`); this.name = "SlipPublicationError"; this.reason = reason;
  }
}
const fail = (reason: SlipPublicationError["reason"]): never => { throw new SlipPublicationError(reason); };
export const slipPublicationIdentity = (day: string, oddsBand?: BestSlipOddsBand) => evidenceFingerprint(
  oddsBand ? { kind: "daily-best-slips", version: 2, day, oddsBand } : { kind: "daily-best-slips", version: 1, day });
const publicRank = (parent: Publication, rank: number) => parent.oddsBand ? bestSlipPublicRank(parent.oddsBand, rank) : rank;
export function slipModelIdentity(model: JointSlipModel) {
  return evidenceFingerprint({ calibrationReference: model.calibrationReference, correlationReference: model.correlationReference,
    validFrom: model.validFrom, validUntil: model.validUntil });
}
const appendBatchIdentity = (publicationId: string, hourAt: number) =>
  evidenceFingerprint({ kind: "hourly-best-slip-append", publicationId, hourAt });

function publication(row: PublicationRow): Publication {
  assertHistorySeal(row.validIntegrity);
  const value = publicationSchema.parse(historyJson(row.bodyJson));
  if (row.id !== slipPublicationIdentity(value.day, value.oddsBand) || (row.oddsBand ?? "legacy") !== (value.oddsBand ?? "legacy") || row.eatDate.toISOString().slice(0, 10) !== value.day ||
    row.publishedAt.getTime() !== value.publishedAt || row.modelId !== (value.model?.id ?? null)) fail("unavailable");
  return { ...value, bounds: value.oddsBand ? parseSlipCriteria(new URLSearchParams(value.criteria), value.day) : null };
}

async function readAppendBatches(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>, asOf?: number) {
  const appendable = [...parents].filter(([, parent]) => parent.version >= 3).map(([id]) => id);
  const batches = new Map<string, AppendBatch[]>();
  if (!appendable.length) return batches;
  const maximum = appendable.reduce((total, id) => {
    const parent = parents.get(id)!;
    const day = parseReportingDate(parent.day);
    const start = Math.min(parent.publishedAt, getReportingDayBounds(day).startInclusive);
    return total + Math.ceil((bestSlipFixtureWindow(day).endExclusive - start) / bestSlipPublicationIntervalMs) + 1;
  }, 0);
  const rows = await tx.$queryRaw<AppendBatchRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
    FROM DailyBestSlipAppendBatch WHERE publicationId IN (${Prisma.join(appendable)}) ORDER BY publicationId,firstRank LIMIT ${maximum + 1}`);
  if (rows.length > maximum) fail("unavailable");
  for (const row of rows) {
    assertHistorySeal(row.validIntegrity);
    const parent = parents.get(row.publicationId), batch = appendBatchSchema.parse(historyJson(row.bodyJson));
    if (!parent || parent.version < 3 || row.id !== appendBatchIdentity(row.publicationId, batch.hourAt)
      || row.hourAt.getTime() !== batch.hourAt || row.publishedAt.getTime() !== batch.publishedAt
      || Number(row.firstRank) !== batch.firstRank || Number(row.count) !== batch.count
      || (batch.scheduledVersion ? !bestSlipGenerationOpen(parseReportingDate(parent.day), batch.publishedAt)
        : batch.version === 3 ? !scheduledBestSlipDays(batch.hourAt).includes(parseReportingDate(parent.day))
        : batch.version === 1 ? parent.version >= 5 || getReportingDate(utcInstantFromEpochMilliseconds(batch.publishedAt)) !== parent.day
        : !bestSlipActivePublicationDays(batch.hourAt).includes(parseReportingDate(parent.day)))
      || asOf !== undefined && batch.publishedAt > asOf) return fail("unavailable");
    const group = batches.get(row.publicationId) ?? [], last = group.at(-1);
    const nextRank = last ? last.firstRank + last.count : parent.count + 1;
    if (batch.firstRank !== nextRank || (last ? batch.hourAt <= last.hourAt
      : parent.version >= 4 ? batch.publishedAt !== parent.publishedAt : batch.publishedAt < parent.publishedAt)) fail("unavailable");
    group.push({ id: row.id, ...batch });
    batches.set(row.publicationId, group);
  }
  for (const id of appendable) {
    if (parents.get(id)!.version >= 4 && !batches.has(id)) fail("unavailable");
  }
  return batches;
}

function publicationCount(parent: Publication, appendBatches: readonly AppendBatch[] = []) {
  const last = appendBatches.at(-1);
  return last ? last.firstRank + last.count - 1 : parent.count;
}

function publicationCoverage(parents: ReadonlyMap<string, Publication>, batches: ReadonlyMap<string, readonly AppendBatch[]>) {
  const sources = [...parents.values(), ...[...batches.values()].flat()];
  return { searchLimited: sources.some((source) => source.searchLimited), partialCoverage: sources.some((source) => source.partialCoverage) };
}

async function readDayPublicationParents(tx: Prisma.TransactionClient, day: ReportingDate) {
  const rows = await tx.$queryRaw<PublicationRow[]>`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
    FROM DailySlipPublication WHERE eatDate=${new Date(`${day}T00:00:00Z`)}`;
  const asOf = await databaseTime(tx);
  const parents = new Map(rows.map(row => [row.id, publication(row)]));
  if (rows.length > bestSlipOddsBands.length || [...parents.values()].some(parent => parent.publishedAt > asOf)) fail("unavailable");
  return { parents, asOf };
}
function exactSlipOdds(slip: BuiltSlip, { minimum, maximum, exclusiveMaximum }: ReturnType<typeof scheduledBestSlipRange>) {
  const { product, denominator } = bestSlipExactTotal(slip.selections), scaled = product * 100n;
  const upper = maximum === undefined ? undefined : BigInt(maximum) * denominator;
  const rounded = (scaled * 2n + denominator) / (2n * denominator);
  return scaled >= BigInt(minimum) * denominator && (upper === undefined || (exclusiveMaximum ? scaled < upper : scaled <= upper))
    && rounded === BigInt(slip.totalOdds.replace(".", ""));
}

/** Stored version-two bounds and public rank addresses remain valid for the original archive. */
function verifyPublishedOdds(parent: Publication, slip: BuiltSlip, publishedAt: number, appendBatch?: AppendBatch): BestSlipOddsBand | null {
  // A recovered pre-v4 plan still uses one bookmaker, but its Above 50 range has no ceiling.
  const openEnded = appendBatch?.version === 2 && parent.oddsBand === "50-100" && parent.bounds?.totalMax === undefined
    && parent.bounds?.totalMin === scheduledBestSlipRange(parent.oddsBand).minimum;
  if (appendBatch?.version === 3 || appendBatch?.stagedPlan || openEnded) {
    if (!parent.oddsBand || !exactSlipOdds(slip, scheduledBestSlipRange(parent.oddsBand))
      || !reviewedSlipOffers(slip, publishedAt, Boolean(appendBatch.scheduledVersion || appendBatch.stagedPlan))
      || !accurateAverage(slip)) return fail("unavailable");
    return parent.oddsBand;
  }
  if (parent.version >= 3) {
    if (!parent.oddsBand || !parent.bounds || parent.bounds.totalMax === undefined || !exactSlipOdds(slip, {
      minimum: parent.bounds.totalMin, maximum: parent.bounds.totalMax, exclusiveMaximum: parent.oddsBand !== "100-200",
    }) || !reviewedSlipOffers(slip, publishedAt)) return fail("unavailable");
    return parent.oddsBand;
  }
  const value = BigInt(slip.totalOdds.replace(".", ""));
  if (parent.bounds && (value < BigInt(parent.bounds.totalMin) || parent.bounds.totalMax !== undefined && value > BigInt(parent.bounds.totalMax))) fail("unavailable");
  return bestSlipOddsBandFor(slip.totalOdds);
}

function reviewedSlipOffers(slip: BuiltSlip, at: number, perLegBookmaker = false) {
  return slip.oddsBasis === "bookmaker" && slip.selections.every((selection) => selection.oddsBasis === "bookmaker" &&
    selection.source === "local-engine" && selection.offer !== undefined && selection.offer.checkedAt <= at &&
    (perLegBookmaker || selection.bookmaker?.id === slip.selections[0]!.bookmaker?.id) && selection.forecast !== undefined);
}

function accurateAverage(slip: BuiltSlip) {
  const average = slip.selections.reduce((total, selection) => total + selection.probability, 0) / slip.selections.length;
  return Math.abs(average - slip.averageProbability) <= Number.EPSILON * slip.selections.length * 2;
}

function belongsToBrowseBand(parent: Publication, slip: BuiltSlip, band: BestSlipsBrowseBand, publishedAt: number, appendBatch?: AppendBatch) {
  if (verifyPublishedOdds(parent, slip, publishedAt, appendBatch) === null) return false;
  if (parent.version < 3) return bestSlipBrowseBandFor(slip.totalOdds) === band;
  const { product, denominator } = bestSlipExactTotal(slip.selections);
  return bestSlipBrowseBandForExactTotal(product, denominator) === band;
}

/** The snapshot parser binds each quoted decimal and bookmaker to its own offer before this check. */
export function validRollingStagedSlip(slip: BuiltSlip, day: ReportingDate, band: BestSlipOddsBand, at: number) {
  const { teamsMin, teamsMax } = scheduledBestSlipCriteria(day, band);
  return slip.selections.length >= teamsMin && (teamsMax === undefined || slip.selections.length <= teamsMax)
    && reviewedSlipOffers(slip, at, true) && slip.selections.every(({ forecast }) => forecast!.publishedAt <= at)
    && exactSlipOdds(slip, scheduledBestSlipRange(band)) && accurateAverage(slip);
}

function offerStillEligible(selection: BuiltSlip["selections"][number], at: number) {
  const { offer, kickoffAt } = selection;
  return offer && isEditorialSlipOfferFresh(offer, at) && kickoffAt - at >= bestSlipKickoffBufferMs;
}

function publicEditorialSlip(slip: BuiltSlip): BuiltSlip {
  if (!slip.selections.some(({ offer }) => offer)) return slip;
  const selections = slip.selections.map((selection) => {
    const view = { ...selection };
    delete view.offer;
    return view;
  });
  return { ...slip, selections };
}
const databaseTime = async (tx: Prisma.TransactionClient) => (await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)[0]!.at.getTime();
export function parsePublishedSlipHistoryQuery(input: PublishedSlipHistoryQuery): PublishedSlipHistoryQuery {
  try {
    validateReportingDateRange(input.from, input.to, publishedSlipRules.maximumDays);
    if (!Number.isSafeInteger(input.page) || input.page < 1 || input.page > 9999 || !Number.isSafeInteger(input.pageSize)
      || input.pageSize < 1 || input.pageSize > publishedSlipRules.maximumPageSize) fail("invalid-input");
    return { ...input, oddsBand: oddsBandSchema.parse(input.oddsBand ?? defaultBestSlipOddsBand),
      status: historyStatusSchema.parse(input.status ?? "all") };
  } catch { return fail("invalid-input"); }
}

const emptyAppend = (status: "already-published" | "full" | "stale" | "no-qualifying") => ({ status, appended: 0 } as const);

const publicationConflict = (error: unknown) => error instanceof DatabaseOperationError
  && (error.code === "conflict" || error.code === "lock-timeout");

const publicationDate = (day: ReportingDate) => new Date(`${day}T00:00:00Z`);
const adjacentPublicationDates = (day: ReportingDate) => [publicationDate(addReportingDays(day, -1)), publicationDate(addReportingDays(day, 1))] as const;

/** Overlapping next-key locks make competing writes retry before a fixture can be allocated twice. */
async function lockPublicationDay(tx: Prisma.TransactionClient, day: ReportingDate) {
  const [previous, next] = adjacentPublicationDates(day);
  await tx.$queryRaw`SELECT combination FROM DailyBestSlipCombination FORCE INDEX (PRIMARY)
    WHERE eatDate BETWEEN ${previous} AND ${next} ORDER BY eatDate,combination LOCK IN SHARE MODE`;
}

async function lockPublicationFixtures(tx: Prisma.TransactionClient, ids: readonly string[]) {
  const fixtures = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM FootballFixture
    WHERE id IN (${Prisma.join([...ids].sort())}) ORDER BY id LOCK IN SHARE MODE`);
  // Lock odds before the first consistent read so the commit check cannot see superseded prices.
  await lockFeaturedSlipOdds(tx, fixtures.map(({ id }) => id));
  return fixtures;
}

async function readHourlyPublicationState(tx: Prisma.TransactionClient, day: ReportingDate, asOf: number,
  { includeAdjacent = true, includeKickoffWindows = false } = {}) {
  const date = publicationDate(day);
  const parents = new Map((await tx.$queryRaw<PublicationRow[]>`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
    FROM DailySlipPublication WHERE eatDate=${date}`).map(row => [row.id, publication(row)]));
  if (parents.size > bestSlipOddsBands.length || [...parents.values()].some(parent => parent.publishedAt > asOf)) fail("unavailable");
  const batches = await readAppendBatches(tx, parents, asOf);
  const counts = new Map<BestSlipOddsBand, number>(), publishedHours = new Map<BestSlipOddsBand, ReadonlySet<number>>();
  const bandFixtures = new Map(bestSlipOddsBands.map(({ id }) => [id, new Set<string>()]));
  const bandCombinations = new Map(bestSlipOddsBands.map(({ id }) => [id, new Set<string>()]));
  const bandKickoffWindows = new Map(bestSlipOddsBands.map(({ id }) => [id, [] as SlipKickoffWindow[]]));
  const fixtures = new Set<string>(), combinations = new Set<string>();
  const closed = new Set<BestSlipOddsBand>();
  const kickoffWindows: SlipKickoffWindow[] = [];
  for (const [id, parent] of parents) {
    if (!parent.oddsBand) {
      for (const { id: band } of bestSlipOddsBands) closed.add(band);
      continue;
    }
    const current = batches.get(id);
    counts.set(parent.oddsBand, publicationCount(parent, current));
    publishedHours.set(parent.oddsBand, new Set(current?.map(({ hourAt }) => hourAt)));
    if (parent.version === 2) closed.add(parent.oddsBand);
  }
  for await (const snapshots of readAuditedPublicationPages(tx, parents, batches)) {
    for (const { parent, snapshot } of snapshots) {
      const combination = bestSlipCombinationIdentity(snapshot.slip.selections);
      const band = parent.oddsBand ?? bestSlipOddsBandFor(snapshot.slip.totalOdds);
      combinations.add(combination);
      if (band) bandCombinations.get(band)!.add(combination);
      for (const { fixtureId } of snapshot.slip.selections) {
        fixtures.add(fixtureId);
        if (band) bandFixtures.get(band)!.add(fixtureId);
      }
      if (includeKickoffWindows) {
        const kickoffs = snapshot.slip.selections.map(({ kickoffAt }) => kickoffAt);
        const value = { start: Math.min(...kickoffs), end: Math.max(...kickoffs) };
        kickoffWindows.push(value);
        if (band) bandKickoffWindows.get(band)!.push(value);
        if (band === "100-200") bandKickoffWindows.get("50-100")!.push(value);
      }
    }
  }
  if (includeAdjacent) {
    const [previous, next] = adjacentPublicationDates(day);
    const pageSize = 500;
    let after = "";
    for (;;) {
      const rows = await tx.$queryRaw<{ fixtureId: string; bandKeys: string | null }[]>`SELECT l.fixtureId,
        GROUP_CONCAT(DISTINCT COALESCE(NULLIF(p.oddsBand,'legacy'),JSON_UNQUOTE(JSON_EXTRACT(s.snapshotJson,'$.slip.totalOdds')))) AS bandKeys
        FROM DailySlipPublication p JOIN PublishedSlip s ON s.publicationId=p.id JOIN PublishedSlipLeg l ON l.slipId=s.id
        WHERE p.eatDate IN (${previous},${next}) AND l.fixtureId>${after} GROUP BY l.fixtureId ORDER BY l.fixtureId LIMIT ${pageSize}`;
      for (const { fixtureId, bandKeys } of rows) {
        fixtures.add(fixtureId);
        for (const key of bandKeys?.split(",") ?? []) {
          const parsed = oddsBandSchema.safeParse(key);
          const band = parsed.success ? parsed.data : bestSlipOddsBandFor(key);
          if (band) bandFixtures.get(band)!.add(fixtureId);
        }
      }
      if (rows.length < pageSize) break;
      after = rows.at(-1)!.fixtureId;
    }
  }
  return { parents, counts, publishedHours, bandFixtures, bandCombinations, fixtures, combinations, closed, kickoffWindows, bandKickoffWindows };
}

/** Append-only editorial publications, independent of member saves, erasure and visitor requests. */
export function createPublishedSlips(database: DatabaseRuntime, {
  bindForecasts = bindSlipForecasts, resolveResults = readSlipForecastResults, verifyOffers = verifyFeaturedSlipOffers,
}: { bindForecasts?: typeof bindSlipForecasts; resolveResults?: typeof readSlipForecastResults; verifyOffers?: typeof verifyFeaturedSlipOffers } = {}) {
  const transactionOptions = { isolationLevel: "RepeatableRead", timeout: 30_000 } as const;
  const transaction = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) => database.transaction(run, transactionOptions);
  const store = Object.freeze({
    async hourlyState(day: ReportingDate) {
      parseReportingDate(day);
      return transaction(async tx => {
        const { counts, publishedHours, bandFixtures, bandCombinations, fixtures, combinations, closed, kickoffWindows, bandKickoffWindows } =
          await readHourlyPublicationState(tx, day, await databaseTime(tx), { includeKickoffWindows: true });
        return { counts, publishedHours, bandFixtures, bandCombinations, fixtures, combinations, closed, kickoffWindows, bandKickoffWindows };
      });
    },
    async append(input: Readonly<{ day: ReportingDate; oddsBand: BestSlipOddsBand; hourAt: number; slips: readonly BuiltSlip[];
      searchLimited: boolean; partialCoverage: boolean; verifyPublicOdds: () => boolean }> &
      (Readonly<{ staged?: false; scheduled?: true; independentBands?: never; stagedVersion?: never; commitBefore?: number }> |
        Readonly<{ staged: true; scheduled?: never; independentBands?: true; stagedVersion?: typeof rollingStagedSlipPlanVersion; runId: string; commitBefore: number }>)) {
      const oddsBand = oddsBandSchema.parse(input.oddsBand), slot = bestSlipPublicationHour(input.hourAt);
      const independentBands = input.scheduled || input.independentBands === true;
      const rolling = input.staged && input.stagedVersion === rollingStagedSlipPlanVersion;
      const capacity = input.staged ? stagedBestSlipBandCapacity : bestSlipAppendBatchSize;
      if (!bestSlipGenerationOpen(input.day, input.hourAt) || slot.hourAt !== input.hourAt
        || input.independentBands && !input.staged || input.stagedVersion !== undefined && (!rolling || !independentBands)
        || input.staged && (input.commitBefore === undefined || !z.uuid().safeParse(input.runId).success)
        || input.commitBefore !== undefined && (!Number.isSafeInteger(input.commitBefore) || input.commitBefore <= input.hourAt)
        || !input.slips.length || input.slips.length > capacity)
        return fail("invalid-input");
      const range = independentBands ? scheduledBestSlipRange(oddsBand) : bestSlipExactRange(oddsBand);
      const window = bestSlipFixtureWindow(input.day), interval = bestSlipFixtureInterval(input.day);
      const criteria = { ...(independentBands
        ? scheduledBestSlipCriteria(input.day, oddsBand)
        : bestSlipDailyCriteria(input.day, oddsBand)),
        slips: capacity, probMin: automaticSlipMinimumProbability * 100, dateTo: addReportingDays(input.day, 1),
        timeFrom: interval.from.slice(11), timeTo: interval.to.slice(11), interval: { ...interval, zone: publicPolicy.reportingTimeZone } };
      const publicationId = slipPublicationIdentity(input.day, oddsBand), date = publicationDate(input.day);
      const batchId = appendBatchIdentity(publicationId, input.hourAt), hourAt = new Date(input.hourAt);
      const proposed = new Map<string, BuiltSlip>(), proposedFixtures = new Set<string>();
      const proposedAnchors = new Set<number>();
      for (const slip of input.slips) {
        const snapshot = snapshotSchema.parse({ slip }).slip;
        const key = bestSlipCombinationIdentity(snapshot.selections);
        if (rolling || input.scheduled) {
          if (rollingStagedSlipKickoffAnchor(snapshot.selections, window.startInclusive, window.endExclusive) === null) return fail("invalid-input");
        } else if (input.independentBands) {
          const anchor = stagedSlipKickoffAnchor(snapshot.selections, window.startInclusive);
          if (anchor === null || proposedAnchors.has(anchor)) return fail("invalid-input");
          proposedAnchors.add(anchor);
        }
        if (proposed.has(key) || snapshot.selections.length < criteria.teamsMin
          || criteria.teamsMax !== undefined && snapshot.selections.length > criteria.teamsMax
          || !automaticSlipSelectionsEligible(snapshot) || !exactSlipOdds(snapshot, range)
          || !reviewedSlipOffers(snapshot, Number.MAX_SAFE_INTEGER, Boolean(rolling || input.scheduled))
          || !accurateAverage(snapshot)
          || snapshot.selections.some(({ fixtureId, kickoffAt }) => proposedFixtures.has(fixtureId)
            || kickoffAt < window.startInclusive || kickoffAt >= window.endExclusive))
          return fail("invalid-input");
        proposed.set(key, snapshot);
        snapshot.selections.forEach(({ fixtureId }) => proposedFixtures.add(fixtureId));
      }
      const ranked = [...proposed];
      if (input.staged) ranked.sort(([, left], [, right]) => compareKickoffWindows(slipKickoffWindow(left), slipKickoffWindow(right)));
      const authorized = (at: number) => {
        if (!provenTrue(input.verifyPublicOdds)) fail("unauthorized");
        return bestSlipPublicationHour(at).hourAt === input.hourAt && bestSlipGenerationOpen(input.day, at)
          && (input.commitBefore === undefined || at < input.commitBefore);
      };
      // Return a retry status after throwing through the transaction boundary so every provisional row rolls back.
      let rolledBack = false;
      const rollback = (): never => { rolledBack = true; return fail("unavailable"); };
      const verifyCurrentOffers = (tx: Prisma.TransactionClient, selections: BuiltSlip["selections"], at: number) =>
        input.staged ? verifyOffers(tx, selections, at, undefined, undefined, true, input.runId) : verifyOffers(tx, selections, at);
      try {
        const write = () => database.transaction(async tx => {
          await lockPublicationDay(tx, input.day);
          const locked = new Set((await lockPublicationFixtures(tx, [...proposedFixtures])).map(({ id }) => id));
          const now = await databaseTime(tx);
          if (!authorized(now)) return emptyAppend("stale");
          const state = await readHourlyPublicationState(tx, input.day, now);
          const parent = state.parents.get(publicationId), count = state.counts.get(oddsBand) ?? 0;
          if (state.publishedHours.get(oddsBand)?.has(input.hourAt)) return emptyAppend("already-published");
          if (state.closed.has(oddsBand)) return emptyAppend("full");
          const reservedFixtures = independentBands ? scheduledBandReservations(state.bandFixtures, oddsBand) : state.fixtures;
          const reservedCombinations = independentBands ? scheduledBandReservations(state.bandCombinations, oddsBand) : state.combinations;
          const advancing = ranked.filter(([key, { selections }]) => !reservedCombinations.has(key)
            && selections.every(({ fixtureId }) => locked.has(fixtureId) && !reservedFixtures.has(fixtureId)));
          if (!advancing.length) return emptyAppend("no-qualifying");

          const eligible: BuiltSlip[] = [];
          for (const [, slip] of advancing) {
            const bindAt = await databaseTime(tx);
            if (!authorized(bindAt)) return emptyAppend("stale");
            const bound = await bindForecasts(tx, slip, bindAt);
            if (bound) eligible.push(bound);
          }
          const at = await databaseTime(tx);
          if (!authorized(at)) return emptyAppend("stale");
          const fresh = eligible.filter(({ selections }) => selections.every(selection => offerStillEligible(selection, at)));
          if (!fresh.length) return emptyAppend("no-qualifying");
          const publishable = await verifyCurrentOffers(tx, fresh.flatMap(({ selections }) => selections), at) ? fresh : [];
          if (publishable !== fresh) {
            for (const slip of fresh) {
              if (await verifyCurrentOffers(tx, slip.selections, at)) publishable.push(slip);
            }
          }
          if (!publishable.length) return emptyAppend("no-qualifying");
          if (!authorized(await databaseTime(tx))) return emptyAppend("stale");

          if (!parent) {
            const body = publicationSchema.parse({ version: input.scheduled ? 6 : 5, oddsBand, day: input.day, publishedAt: at, model: null,
              criteria: serializeSlipCriteria(criteria).toString(), count: 0, searchLimited: false, partialCoverage: false });
            const json = JSON.stringify(body);
            const stored = await tx.$executeRaw`INSERT IGNORE INTO DailySlipPublication
              (id,eatDate,oddsBand,publishedAt,modelId,bodyJson,integrity) VALUES
              (${publicationId},${date},${oddsBand},${new Date(at)},NULL,JSON_EXTRACT(${json},'$'),SHA2(CAST(JSON_EXTRACT(${json},'$') AS CHAR),256))`;
            if (!stored) {
              const [existing] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM DailySlipPublication
                WHERE eatDate=${date} AND oddsBand=${oddsBand} LOCK IN SHARE MODE`;
              if (existing?.id !== publicationId) return fail("unavailable");
              return emptyAppend("stale");
            }
          }
          const firstRank = count + 1;
          const body = appendBatchSchema.parse({ version: input.scheduled ? 3 : 2, hourAt: input.hourAt, publishedAt: at, firstRank,
            count: publishable.length, searchLimited: input.searchLimited, partialCoverage: input.partialCoverage,
            ...(input.scheduled && { scheduledVersion: 2 }),
            ...(rolling && { stagedPlan: { version: rollingStagedSlipPlanVersion, runId: input.runId } }) });
          const json = JSON.stringify(body);
          const inserted = await tx.$executeRaw`INSERT IGNORE INTO DailyBestSlipAppendBatch
            (id,publicationId,hourAt,publishedAt,firstRank,count,bodyJson,integrity) VALUES
            (${batchId},${publicationId},${hourAt},${new Date(at)},${firstRank},${publishable.length},
              JSON_EXTRACT(${json},'$'),SHA2(CAST(JSON_EXTRACT(${json},'$') AS CHAR),256))`;
          if (!inserted) {
            const existing = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM DailyBestSlipAppendBatch
              WHERE publicationId=${publicationId} AND (hourAt=${hourAt} OR firstRank=${firstRank}) LOCK IN SHARE MODE`;
            if (!existing.length || !parent) return fail("unavailable");
            return emptyAppend(existing.some(({ id }) => id === batchId) ? "already-published" : "stale");
          }
          for (const [index, slip] of publishable.entries()) {
            const rank = firstRank + index;
            const snapshot = JSON.stringify(snapshotSchema.parse({ slip }));
            const [stored] = await tx.$queryRaw<{ snapshot: unknown }[]>`SELECT JSON_EXTRACT(${snapshot},'$') AS snapshot`;
            if (!stored) return fail("unavailable");
            const slipId = evidenceFingerprint({ publicationId, rank, snapshot: snapshotSchema.parse(historyJson(stored.snapshot)) });
            await tx.$executeRaw`INSERT INTO PublishedSlip (id,publicationId,appendBatchId,\`rank\`,snapshotJson,integrity)
              VALUES (${slipId},${publicationId},${batchId},${rank},JSON_EXTRACT(${snapshot},'$'),SHA2(CAST(JSON_EXTRACT(${snapshot},'$') AS CHAR),256))`;
            const combination = bestSlipCombinationIdentity(slip.selections);
            const expected = evidenceFingerprint(independentBands ? { kind: "band-slip-combination", oddsBand, combination } : combination);
            const linked = await tx.$executeRaw`INSERT IGNORE INTO DailyBestSlipCombination (eatDate,combination,slipId)
              VALUES (${date},${expected},${slipId})`;
            if (linked === 0) {
              const [existing] = await tx.$queryRaw<{ slipId: string }[]>`SELECT slipId FROM DailyBestSlipCombination
                WHERE eatDate=${date} AND combination=${expected} LOCK IN SHARE MODE`;
              if (!existing) return fail("unavailable");
              return rollback();
            }
            await tx.publishedSlipLeg.createMany({ data: slip.selections.map(({ fixtureId, forecast }) => ({
              slipId, fixtureId, cycleId: forecast!.cycleId, revisionId: forecast!.revisionId,
            })) });
          }
          const commitAt = await databaseTime(tx);
          if (!authorized(commitAt) || publishable.some(({ selections }) => !selections.every(selection => offerStillEligible(selection, commitAt))))
            return rollback();
          return { status: "published", appended: publishable.length } as const;
        }, { isolationLevel: "RepeatableRead", timeout: 30_000 });
        try { return await write(); }
        catch (error) { if (!rolledBack && publicationConflict(error)) return await write(); throw error; }
      } catch (error) {
        if (rolledBack || publicationConflict(error))
          return emptyAppend("stale");
        throw error;
      }
    },
    async publishedBands(day: string): Promise<readonly (BestSlipOddsBand | "legacy")[]> {
      parseReportingDate(day);
      return transaction(async tx => {
        const rows = await tx.$queryRaw<PublicationRow[]>`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
          FROM DailySlipPublication WHERE eatDate=${new Date(`${day}T00:00:00Z`)}`;
        return rows.map(row => publication(row).oddsBand ?? "legacy");
      });
    },
    async publishedSelections(day: ReportingDate) {
      return transaction(async (tx) => {
        const { fixtures, combinations } = await readHourlyPublicationState(tx, day, await databaseTime(tx), { includeAdjacent: false });
        return { fixtures, combinations };
      });
    },
    async publish(input: Readonly<{ day: string; slips: readonly BestSlip[]; model: JointSlipModel; oddsBand?: BestSlipOddsBand;
      searchLimited: boolean; partialCoverage: boolean; verifyModel: (model: JointSlipModel) => boolean;
      verifyPublicOdds: () => boolean }>): Promise<"published" | "already-published"> {
      const day = parseReportingDate(input.day), window = bestSlipFixtureWindow(day);
      const authorized = (at: number) => {
        if (!provenTrue(() => input.verifyModel(input.model)) || !provenTrue(() => input.verifyPublicOdds())) fail("unauthorized");
        if (!qualifiedJointModel(input.model, at) || !bestSlipGenerationOpen(day, at)) fail("invalid-input");
      };
      const oddsBand = oddsBandSchema.parse(input.oddsBand ?? defaultBestSlipOddsBand);
      const range = bestSlipExactRange(oddsBand), criteria = { ...bestSlipDailyCriteria(input.day, oddsBand),
        probMin: automaticSlipMinimumProbability * 100 };
      const ids = new Set<string>(), combinations = new Set<string>();
      if (!input.slips.length || input.slips.length > dailyBestSlipBandLimit) fail("invalid-input");
      const proposed = [...input.slips].sort(compareBestSlips).map(({ estimatedProbability, ...slip }) => {
        const snapshot = slipSnapshotSchema.parse(slip);
        if (jointSlipProbability(input.model, snapshot as BuiltSlip) !== estimatedProbability) fail("invalid-input");
        const original = snapshot as BuiltSlip;
        const combination = bestSlipCombinationIdentity(original.selections);
        if (combinations.has(combination)) fail("invalid-input");
        combinations.add(combination);
        const average = snapshot.selections.reduce((value, selection) => value + selection.probability, 0) / snapshot.selections.length;
        if (snapshot.selections.length < criteria.teamsMin || criteria.teamsMax !== undefined && snapshot.selections.length > criteria.teamsMax
          || !automaticSlipSelectionsEligible(original) || !exactSlipOdds(original, range) || !reviewedSlipOffers(original, Number.MAX_SAFE_INTEGER)
          || Math.abs(average - snapshot.averageProbability) > Number.EPSILON * snapshot.selections.length * 2) fail("invalid-input");
        for (const selection of snapshot.selections) {
          if (ids.has(selection.fixtureId) || selection.kickoffAt < window.startInclusive || selection.kickoffAt >= window.endExclusive) fail("invalid-input");
          ids.add(selection.fixtureId);
        }
        return { slip: snapshot as BuiltSlip, estimatedProbability };
      });
      const id = slipPublicationIdentity(day, oddsBand), dayDate = new Date(`${day}T00:00:00Z`);
      const write = () => transaction(async (tx): Promise<"published" | "already-published"> => {
        await lockPublicationDay(tx, day);
        const locked = await lockPublicationFixtures(tx, [...ids]);
        const now = await databaseTime(tx);
        authorized(now);
        const state = await readHourlyPublicationState(tx, day, now);
        if (state.parents.has(id) || state.parents.has(slipPublicationIdentity(day))) return "already-published";
        if (locked.length !== ids.size || [...ids].some(fixture => state.fixtures.has(fixture))) return fail("invalid-input");
        const snapshots: z.infer<typeof snapshotSchema>[] = [];
        for (const item of proposed) {
          const slip = await bindForecasts(tx, item.slip, await databaseTime(tx));
          if (!slip) fail("invalid-input");
          snapshots.push(snapshotSchema.parse({ slip, estimatedProbability: item.estimatedProbability }));
        }
        const at = await databaseTime(tx); authorized(at);
        const selections = snapshots.flatMap(({ slip }) => slip.selections);
        if (!selections.every((selection) => offerStillEligible(selection, at)) || !await verifyOffers(tx, selections, at)) fail("invalid-input");
        const body = publicationSchema.parse({ version: 3, oddsBand, day: input.day, publishedAt: at,
          model: { id: slipModelIdentity(input.model), calibrationReference: input.model.calibrationReference,
            correlationReference: input.model.correlationReference, validFrom: input.model.validFrom, validUntil: input.model.validUntil },
          criteria: serializeSlipCriteria(criteria).toString(), count: snapshots.length,
          searchLimited: input.searchLimited, partialCoverage: input.partialCoverage });
        if (body.model === null) return fail("invalid-input");
        const json = JSON.stringify(body);
        const inserted = await tx.$executeRaw`INSERT IGNORE INTO DailySlipPublication (id,eatDate,oddsBand,publishedAt,modelId,bodyJson,integrity)
          VALUES (${id},${dayDate},${oddsBand},${new Date(at)},${body.model.id},JSON_EXTRACT(${json},'$'),SHA2(CAST(JSON_EXTRACT(${json},'$') AS CHAR),256))`;
        if (inserted === 0) {
          // IGNORE may suppress a non-duplicate constraint failure. Only a current locked row proves a prior publication.
          const existing = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM DailySlipPublication WHERE eatDate=${dayDate} AND oddsBand=${oddsBand} LOCK IN SHARE MODE`;
          if (existing[0]?.id !== id) fail("unavailable");
          return "already-published";
        }
        for (const [index, snapshot] of snapshots.entries()) {
          const rank = index + 1;
          const snapshotJson = JSON.stringify(snapshot);
          // Match the database's JSON number representation when sealing the identity.
          const [stored] = await tx.$queryRaw<{ snapshot: unknown }[]>`SELECT JSON_EXTRACT(${snapshotJson},'$') AS snapshot`;
          if (!stored) return fail("unavailable");
          const storedSnapshot = snapshotSchema.parse(historyJson(stored.snapshot));
          const slipId = evidenceFingerprint({ publicationId: id, rank, snapshot: storedSnapshot });
          await tx.$executeRaw`INSERT INTO PublishedSlip (id,publicationId,\`rank\`,snapshotJson,integrity)
            VALUES (${slipId},${id},${rank},JSON_EXTRACT(${snapshotJson},'$'),SHA2(CAST(JSON_EXTRACT(${snapshotJson},'$') AS CHAR),256))`;
          const combination = evidenceFingerprint(bestSlipCombinationIdentity(snapshot.slip.selections));
          await tx.$executeRaw`INSERT INTO DailyBestSlipCombination (eatDate,combination,slipId)
            VALUES (${dayDate},${combination},${slipId})`;
          await tx.publishedSlipLeg.createMany({ data: snapshot.slip.selections.map((selection) => ({ slipId, fixtureId: selection.fixtureId,
            cycleId: selection.forecast!.cycleId, revisionId: selection.forecast!.revisionId })) });
        }
        const committedAt = await databaseTime(tx); authorized(committedAt);
        if (!selections.every((selection) => offerStillEligible(selection, committedAt))) fail("invalid-input");
        return "published";
      });
      try { return await write(); }
      catch (error) { if (publicationConflict(error)) return write(); throw error; }
    },
    async day(day: string, completedOnly = false, oddsBand?: BestSlipOddsBand, sourceSlipId?: string): Promise<BestSlipsResult | null> {
      const publicationDay = parseReportingDate(day);
      return transaction(async tx => {
        const { parents, asOf } = await readDayPublicationParents(tx, publicationDay);
        if (!parents.size) return null;
        const batches = await readAppendBatches(tx, parents, asOf);
        const views: BestSlipView[] = [];
        const statistics = { total: 0, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0 };
        const pages = sourceSlipId === undefined ? readAuditedPublicationPages(tx, parents, batches)
          : readSelectedPublicationPages(tx, parents, batches, sourceSlipId);
        for await (const entries of pages) {
          const matching = entries.filter(({ parent, snapshot, publishedAt, appendBatch }) => {
            const band = verifyPublishedOdds(parent, snapshot.slip, publishedAt, appendBatch);
            return !oddsBand || band === oddsBand;
          });
          const results = await resolveResults(tx, matching.flatMap(({ snapshot }) => snapshot.slip.selections), asOf, { editorial: true });
          const resultsFor = indexSlipResults(results);
          for (const entry of matching) {
            const view = publishedSlipView(entry, resultsFor(entry.snapshot.slip));
            if (completedOnly && !view.completed) continue;
            views.push(view);
            statistics.total++;
            statistics[slipStatusCategory(view.status ?? "pending")]++;
          }
        }
        views.sort((left, right) => left.rank - right.rank);
        return { day: publicationDay, state: "generated", slips: views, statistics, ...publicationCoverage(parents, batches) };
      });
    },
    async byRank(day: ReportingDate, rank: number): Promise<BestSlipsResult | null> {
      const publicationDay = parseReportingDate(day), address = bestSlipBandRank(rank);
      return transaction(async tx => {
        const { parents, asOf } = await readDayPublicationParents(tx, publicationDay);
        const matching = new Map([...parents].filter(([, parent]) => parent.oddsBand ? parent.oddsBand === address.band : rank <= parent.count));
        const batches = await readAppendBatches(tx, matching, asOf);
        for (const [id, parent] of matching) {
          const localRank = parent.oddsBand ? address.rank : rank;
          if (localRank > publicationCount(parent, batches.get(id))) continue;
          const rows = await tx.$queryRaw<RawSlipRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(snapshotJson AS CHAR),256) AS validIntegrity
            FROM PublishedSlip WHERE publicationId=${id} AND \`rank\`=${localRank}`);
          if (rows.length !== 1) return fail("unavailable");
          const [entry] = await readAuditedPublicationSnapshots(tx, new Map([[id, parent]]), rows, batches, localRank - 1);
          const { snapshot, publishedAt, appendBatch } = entry!;
          verifyPublishedOdds(parent, snapshot.slip, publishedAt, appendBatch);
          const results = await resolveResults(tx, snapshot.slip.selections, asOf, { editorial: true });
          const outcome = slipSnapshotOutcome(snapshot.slip, results);
          const category = slipStatusCategory(slipSnapshotStatus(snapshot.slip, results, outcome));
          const { status } = slipKickoffPriority(snapshot.slip, results, asOf, category);
          return { day: publicationDay, state: "generated", slips: [publishedSlipView(entry!, results, outcome, status)], ...publicationCoverage(matching, batches) };
        }
        return null;
      });
    },
    async browse(input: BestSlipsQuery, today: ReportingDate, completedOnly = false, wonFirst?: boolean): Promise<BestSlipsResult> {
      const page = async (query: BestSlipsQuery) => (await store.browseWindow(query, today, completedOnly, undefined, wonFirst)).pages[0]!;
      const first = await page(input);
      if (!wonFirst || input.period !== "all" || input.status !== "all" || first.slips.length || !first.browse?.nextCursor) return first;

      // An empty winning pass is an internal archive boundary, not an empty result for the viewer.
      let result = first;
      const visited = new Set<string>();
      while (!result.slips.length && result.browse?.nextCursor) {
        const cursor = result.browse.nextCursor;
        if (visited.has(cursor)) return fail("unavailable");
        visited.add(cursor);
        result = await page({ ...input, cursor });
      }
      return result.browse ? { ...result, browse: { ...result.browse, query: first.browse.query } } : result;
    },
    /** Apply the same original-cycle adjudication to every requested page in one snapshot. */
    async browseWindow(input: BestSlipsQuery, today: ReportingDate, completedOnly = false,
      window?: BestSlipsWindow, wonFirst?: boolean): Promise<Readonly<{ pages: readonly BestSlipsResult[]; reusedPrefix: boolean }>> {
      const query = parseBestSlipsQuery(serializeBestSlipsQuery(input), today), dates = resolveBestSlipsDates(query, today);
      const requested = window ? parseBestSlipsWindow(query, String(window.through), window.knownVersion) : undefined;
      const through = requested?.through ?? query.page;
      const cursor = query.cursor === undefined ? null : parseBestSlipsCursor(query.cursor), allDates = query.period === "all";
      const kickoffOrder = wonFirst !== undefined;
      const prioritize = wonFirst && query.status === "all";
      const orderedCursor = kickoffOrder ? cursor : null;
      const dailyView = dates.from !== null && dates.from === dates.to;
      const fixtureWindow = dates.from && dates.to && query.period !== "today" && kickoffOrder
        ? validateReportingDateRange(dates.from, dates.to, bestSlipsQueryRules.maximumDays).window : null;
      const rolling = query.period === "today" && !completedOnly ? getReportingDayBounds(today) : null;
      return database.transaction((tx) => timedRequestPhase("archive-snapshot", async () => {
        const archiveDay = orderedCursor?.rank === maximumBestSlipPublicRank
          ? orderedCursor.phase === "rest" && orderedCursor.day === today ? Prisma.empty
            : Prisma.sql`AND eatDate<${publicationDate(orderedCursor.day)}`
          : cursor ? Prisma.sql`AND eatDate<=${publicationDate(cursor.anchor ?? cursor.day)}` : Prisma.empty;
        const sourceBands = bestSlipBrowsePublicationBands(query.oddsBand ?? defaultBestSlipsBrowseFilterBand);
        const earlier = rolling ? await earlierSlipCandidates(tx, sourceBands, rolling.startInclusive) : null;
        const scope = allDates ? archiveDay : earlier ? earlier.scope
          : Prisma.sql`AND eatDate>=${publicationDate(fixtureWindow ? addReportingDays(dates.from!, -1) : dates.from!)} AND eatDate<=${publicationDate(dates.to!)}`;
        const publicationLimit = (allDates ? bestSlipsQueryRules.scanDays : bestSlipsQueryRules.maximumDays + 1) * (sourceBands.length + 1);
        // Read a table before sampling the clock. A clock-only SELECT does not establish an InnoDB snapshot.
        const headers = await timedRequestPhase("archive-headers", () => tx.$queryRaw<PublicationRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
          FROM DailySlipPublication WHERE oddsBand IN ('legacy',${Prisma.join([...sourceBands])}) ${scope}
          ORDER BY eatDate DESC, FIELD(oddsBand,'legacy',${Prisma.join([...sourceBands])}) ${rolling ? Prisma.empty : Prisma.sql`LIMIT ${publicationLimit + 1}`}`));
        const asOf = await databaseTime(tx);
        const publications = headers.filter(({ publishedAt }) => publishedAt.getTime() <= asOf);
        if (!allDates && !rolling && publications.length > publicationLimit) fail("unavailable");
        const scannedDays = new Set<number>();
        let selected = publications.slice(0, rolling ? undefined : publicationLimit).filter(row => {
          if (!allDates) return true;
          const date = row.eatDate.getTime();
          if (!scannedDays.has(date) && scannedDays.size >= bestSlipsQueryRules.scanDays) return false;
          scannedDays.add(date); return true;
        });
        const hasOlder = allDates && publications.length > selected.length;
        // For multi-block archives consume the winning pass across every block before resuming the original order.
        const archivePhase = allDates && prioritize && (cursor?.phase === "won" || cursor?.phase === "rest")
          ? cursor.phase : allDates && prioritize && hasOlder ? "won" : "ordered";
        // Never skip the rest of a civil day when a bounded scan ends between adjacent bands.
        if (hasOlder && selected.at(-1)?.eatDate.getTime() === publications[publicationLimit]?.eatDate.getTime()) {
          const incompleteDay = selected.at(-1)!.eatDate.getTime();
          selected = selected.filter(row => row.eatDate.getTime() !== incompleteDay);
        }
        const parents = new Map(selected.map((row) => [row.id, publication(row)]));
        const requestedBand = query.oddsBand ?? defaultBestSlipsBrowseFilterBand;
        const batches = await timedRequestPhase("archive-append-batches", () => readAppendBatches(tx, parents, asOf));
        const dailyPublication = dailyView ? [...parents].find(([, parent]) => parent.day === dates.from && parent.version >= 3
          && bestSlipBrowseStorageBands(requestedBand).includes(parent.oddsBand!)) : undefined;
        // Archive days always use their original public ranks.
        const legacyDailyOrder = dailyView && dates.from >= today && !dailyPublication;
        const statistics = { total: 0, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0 };
        const views: BestSlipView[] = [];
        let total = 0, bandTotal = 0;
        let scannedThrough: ReportingDate | null = null;
        const membership: string[] = [];
        const seen = new Set<string>();
        const ranked: (SlipKickoffRank & { day: string; rank: number; entry: PublishedSlipEntry; results: readonly SlipResult[];
          outcome: ReturnType<typeof slipSnapshotOutcome>; status: ReturnType<typeof slipSnapshotStatus>; completed: boolean })[] = [];
        const { pageSize } = bestSlipsQueryRules, offset = (query.page - 1) * pageSize;
        for await (const entries of readOrderedBrowseBandPages(tx, parents, batches, requestedBand, legacyDailyOrder && !kickoffOrder)) {
          if (allDates) {
            const throughDay = parseReportingDate(entries.at(-1)!.parent.day);
            if (scannedThrough === null || throughDay < scannedThrough) scannedThrough = throughDay;
          }
          const ordered = entries.filter(({ row, snapshot, publishedAt }) => {
            if (earlier && publishedAt < earlier.start && !earlier.ids.has(row.id)) return false;
            if (seen.has(row.id)) return false;
            seen.add(row.id);
            if (fixtureWindow) return snapshot.slip.selections.some(({ kickoffAt }) =>
              kickoffAt >= fixtureWindow.startInclusive && kickoffAt < fixtureWindow.endExclusive);
            return true;
          });
          const matching = ordered.filter(({ snapshot, parent, row }) => (kickoffOrder || !cursor || parent.day < cursor.day
            || parent.day === cursor.day && publicRank(parent, row.rank) > cursor.rank) && matchesBestSlipsRanges(query, {
              averageProbability: snapshot.slip.averageProbability, matchCount: snapshot.slip.selections.length,
            }));
          // The archive makes no all-history count claim. With no outcome filter, only the page and one lookahead need result evidence.
          const candidates = !kickoffOrder && allDates && query.status === "all" && !completedOnly ? matching.slice(0, pageSize + 1 - views.length) : matching;
          const needsAll = !!rolling || completedOnly;
          const results = await resolveResults(tx, (needsAll ? ordered : candidates).flatMap(({ snapshot }) => snapshot.slip.selections), asOf, { editorial: true });
          const resultsFor = indexSlipResults(results);
          if (!needsAll) bandTotal += ordered.length;
          else for (const { snapshot, publishedAt } of ordered) {
            const slip = snapshot.slip, observed = resultsFor(slip);
            if (rolling ? inTodaySlips(publishedAt, slipSnapshotOutcome(slip, observed), rolling) : slipCompleted(slip, observed)) bandTotal++;
          }
          for (const entry of candidates) {
            const { row, snapshot, parent } = entry;
            const slipResults = resultsFor(snapshot.slip);
            const completed = slipCompleted(snapshot.slip, slipResults);
            if (completedOnly && !completed) continue;
            const outcome = slipSnapshotOutcome(snapshot.slip, slipResults), status = slipSnapshotStatus(snapshot.slip, slipResults, outcome);
            if (rolling && !inTodaySlips(entry.publishedAt, status, rolling)) continue;
            const category = slipStatusCategory(status);
            statistics.total++; statistics[category]++;
            if (!matchesBestSlipsStatus(category, query.status)) continue;
            if (query.status === "all" && category === "pending") {
              const states = slipMatchStatesFromResults(snapshot.slip.selections, slipResults);
              const stateByFixture = new Map(states.map(state => [state.fixtureId, state]));
              if (isPostponedOrDelayedOnlyPendingSlip(snapshot.slip.selections.map(selection => {
                const state = stateByFixture.get(selection.fixtureId);
                return { status: state?.status ?? "unknown", kickoff: selection.kickoffAt, outcome: state?.outcome ?? "pending" };
              }), asOf)) continue;
            }
            if (kickoffOrder) {
              const won = category === "won";
              if (allDates && (archivePhase === "won" && !won || archivePhase === "rest" && won)) continue;
              ranked.push({ ...slipKickoffPriority(snapshot.slip, slipResults, asOf, category), id: row.id,
                rank: publicRank(parent, row.rank), day: parent.day, entry, results: slipResults, outcome, completed });
              continue;
            }
            if (!allDates) membership.push(row.id);
            const position = total++;
            if (!allDates && (position < offset || position >= through * pageSize)) continue;
            views.push(publishedSlipView(entry, slipResults, outcome, status, completed));
            if (allDates && views.length > pageSize) break;
          }
          if (allDates && views.length > pageSize) break;
        }
        if (kickoffOrder) {
          const statusPriority = (status: typeof ranked[number]["status"]) => {
            if (status === "won") return wonFirst ? 0 : 2;
            if (status === "lost" || status === "void" || status === "cancelled") return 3;
            if (status === "in-progress") return wonFirst ? 1 : 0;
            return wonFirst ? 2 : 1;
          };
          let ordered = ranked.sort((a, b) => statusPriority(a.status) - statusPriority(b.status) || compareSlipProgress(a, b));
          if (allDates) {
            // Reuse the same audited block until the cursor has consumed all of its ranks.
            if (cursor && cursor.rank !== maximumBestSlipPublicRank) {
              const from = ordered.findIndex(row => row.day === cursor.day && row.rank === cursor.rank);
              ordered = from >= 0 ? ordered.slice(from + 1) : ordered.filter(row => row.day < cursor.day
                || !orderedCursor && row.day === cursor.day && row.rank > cursor.rank);
            }
          } else {
            total = ordered.length;
            membership.push(...ordered.map(({ entry }) => entry.row.id));
          }
          for (const item of (allDates ? ordered.slice(0, pageSize + 1) : ordered.slice(offset, through * pageSize))) {
            views.push(publishedSlipView(item.entry, item.results, item.outcome, item.status, item.completed));
          }
        }
        const retained = views.slice(0, pageSize), overflow = views.length > retained.length;
        const last = retained.at(-1), oldest = selected.at(-1);
        const phaseSuffix = kickoffOrder ? `:${archivePhase}` : "";
        const block = kickoffOrder && selected[0] ? `:${parents.get(selected[0].id)!.day}` : "";
        const nextCursor = allDates && overflow && last ? `${last.publicationDay}:${last.rank}${phaseSuffix}${block}`
          : allDates && hasOlder && oldest ? `${parents.get(oldest.id)!.day}:${maximumBestSlipPublicRank}${phaseSuffix}`
            : allDates && kickoffOrder && archivePhase === "won" ? `${today}:${maximumBestSlipPublicRank}:rest` : null;
        const dailyCount = dailyPublication ? publicationCount(dailyPublication[1], batches.get(dailyPublication[0])) : undefined;
        const dailyBandLimit = !completedOnly && dates.from !== today && dailyCount === bandTotal && dailyPublication
          && dailyPublication[1].version < 5 && !batches.get(dailyPublication[0])?.some(({ version }) => version === 2) ? dailyBestSlipBandLimit : undefined;
        const periodStatistics = allDates && (!kickoffOrder || hasOlder || archivePhase !== "ordered" || cursor && !cursor.anchor) ? null : statistics;
        const version = allDates ? null : evidenceFingerprint({ bandTotal, membership });
        const coverage = publicationCoverage(parents, batches);
        const lastPage = Math.max(query.page, Math.min(through, Math.ceil(total / pageSize)));
        const reusedPrefix = lastPage === through && through > query.page && requested?.knownVersion === version;
        const firstPage = reusedPrefix ? through : query.page;
        const pages = Array.from({ length: lastPage - firstPage + 1 }, (_, index): BestSlipsResult => {
          const page = firstPage + index, start = (page - query.page) * pageSize;
          return { day: today, state: "generated", slips: allDates ? retained : views.slice(start, start + pageSize),
            ...coverage, statistics: periodStatistics, summary: { ...dates, asOf, statistics: periodStatistics },
            browse: { query: { ...query, page }, ...(wonFirst && { wonFirst: true as const }), version, total: allDates ? null : total, bandTotal: allDates ? null : bandTotal,
              ...(dailyBandLimit === undefined ? {} : { dailyBandLimit }), pageSize, nextCursor,
              hasMore: allDates ? nextCursor !== null : page * pageSize < total,
              from: allDates ? overflow ? scannedThrough : oldest ? parseReportingDate(parents.get(oldest.id)!.day) : null : dates.from,
              to: allDates ? selected[0] ? parseReportingDate(parents.get(selected[0].id)!.day) : null : dates.to } };
        });
        return { pages, reusedPrefix };
      }), { ...transactionOptions, maxWait: 5_000 });
    },
    async history(input: PublishedSlipHistoryQuery, completedOnly = false): Promise<PublishedSlipHistory> {
      const query = parsePublishedSlipHistoryQuery(input);
      return transaction(async (tx) => {
        const asOf = await databaseTime(tx);
        const sourceBands = bestSlipPublicationBands(query.oddsBand);
        const publicationLimit = publishedSlipRules.maximumDays * (sourceBands.length + 1);
        const publications = await tx.$queryRaw<PublicationRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(bodyJson AS CHAR),256) AS validIntegrity
          FROM DailySlipPublication WHERE eatDate>=${new Date(`${query.from}T00:00:00Z`)} AND eatDate<=${new Date(`${query.to}T00:00:00Z`)}
          AND oddsBand IN ('legacy',${Prisma.join([...sourceBands])}) AND publishedAt<=${new Date(asOf)} ORDER BY eatDate DESC LIMIT ${publicationLimit + 1}`);
        if (publications.length > publicationLimit) fail("unavailable");
        const parents = new Map(publications.map((row) => [row.id, publication(row)]));
        const batches = await readAppendBatches(tx, parents, asOf);
        const samples = [], records: PublishedSlipHistory["records"][number][] = [];
        const through = query.page * query.pageSize;
        let total = 0;
        for await (const entries of readOrderedBandPages(tx, parents, batches, query.oddsBand ?? defaultBestSlipOddsBand, false)) {
          const results = await resolveResults(tx, entries.flatMap(({ snapshot }) => snapshot.slip.selections), asOf, { editorial: true });
          const resultsFor = indexSlipResults(results);
          for (const { row, parent, snapshot, publishedAt: at } of entries) {
            const slipResults = resultsFor(snapshot.slip);
            if (completedOnly && !slipCompleted(snapshot.slip, slipResults)) continue;
            const publishedAt = new Date(at).toISOString();
            const view = slipResultView(row.id, publishedAt, publicEditorialSlip(snapshot.slip), slipResults);
            const outcome = view?.outcome ?? slipSnapshotOutcome(snapshot.slip, slipResults);
            const status = view?.status ?? slipSnapshotStatus(snapshot.slip, slipResults, outcome);
            const rank = publicRank(parent, row.rank);
            samples.push({ id: row.id, publishedAt: at, rank, totalOdds: view ? snapshot.slip.totalOdds : "", outcome, status });
            // Until every original cycle has ended, no selections, quote or probabilities leave this boundary.
            if (view && (query.status === "all" || slipStatusCategory(status) === query.status)) {
              total++;
              records.push({ ...view, publicationDay: parseReportingDate(parent.day), publishedAt, rank,
                ...(snapshot.estimatedProbability !== undefined && parent.model ? { modelId: parent.model.id, estimatedProbability: snapshot.estimatedProbability } : {}) });
            }
          }
          records.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.rank - b.rank);
          if (records.length > through) records.length = through;
        }
        return { asOf, records: records.slice(through - query.pageSize), total, page: query.page, pageSize: query.pageSize,
          statistics: summarizeSlipPerformance(samples) };
      });
    },
  });
  return store;
}

/** Keep the individual slip IDs so one unresolved leg does not trigger forecast reads for
 * every settled slip in its publication. The audited snapshots still determine settlement. */
async function earlierSlipCandidates(tx: Prisma.TransactionClient, bands: readonly BestSlipOddsBand[], start: number) {
  const since = new Date(start);
  const rows = await tx.$queryRaw<{ publicationId: string; id: string }[]>(Prisma.sql`SELECT DISTINCT s.publicationId, s.id
      FROM PublishedSlip s
      JOIN DailySlipPublication p ON p.id=s.publicationId
      LEFT JOIN DailyBestSlipAppendBatch b ON b.id=s.appendBatchId
      JOIN PublishedSlipLeg l ON l.slipId=s.id
      JOIN FootballFixture f ON f.id=l.fixtureId
      JOIN PredictionCycle c ON c.id=l.cycleId
      LEFT JOIN FixtureLifecycleState life ON life.fixtureId=f.id
      LEFT JOIN FixtureResultState state ON state.fixtureId=f.id
      LEFT JOIN FixtureResult r ON r.id=state.resultId
      WHERE p.oddsBand IN ('legacy',${Prisma.join([...bands])}) AND p.publishedAt<${since} AND
        (b.publishedAt>=${since} OR c.state<>'closed' OR NOT (f.activeCycleId <=> l.cycleId) OR life.issue IS NOT NULL
          OR f.status NOT IN (${Prisma.join(playedFinalFixtureStatuses)}) OR f.regulationVerifiedAt IS NULL
          OR r.id IS NULL OR r.status<>f.status OR r.regulationVerified=0 OR r.observedAt>UTC_TIMESTAMP(3)
          OR NOT (r.regulationHome <=> f.regulationHome) OR NOT (r.regulationAway <=> f.regulationAway))`);
  const parents = [...new Set(rows.map(row => row.publicationId))];
  const older = parents.length ? Prisma.sql`OR id IN (${Prisma.join(parents)})` : Prisma.empty;
  return { start, ids: new Set(rows.map(row => row.id)), scope: Prisma.sql`AND (publishedAt>=${since} ${older})` };
}

type PublishedSlipEntry = Readonly<{ row: SlipRow; parent: Publication; snapshot: z.infer<typeof snapshotSchema>;
  publishedAt: number; appendBatch?: AppendBatch }>;

/** Existing share requests identify the sealed slip by its snapshot identity. */
async function* readSelectedPublicationPages(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  batches: ReadonlyMap<string, readonly AppendBatch[]>, sourceSlipId: string) {
  for (const [id, parent] of parents) {
    const rows = await tx.$queryRaw<RawSlipRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(snapshotJson AS CHAR),256) AS validIntegrity
      FROM PublishedSlip WHERE publicationId=${id} AND CAST(JSON_UNQUOTE(JSON_EXTRACT(snapshotJson,'$.slip.id')) AS BINARY)=CAST(${sourceSlipId} AS BINARY)
      ORDER BY \`rank\` LIMIT 1`);
    const row = rows[0];
    if (!row) continue;
    yield await readAuditedPublicationSnapshots(tx, new Map([[id, parent]]), [row], batches, Number(row.rank) - 1);
  }
}

/** Each day's historical addresses sort before the extended ranks of the requested band. */
async function* readOrderedBandPages(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  batches: ReadonlyMap<string, readonly AppendBatch[]>, band: BestSlipOddsBand, legacyDailyOrder: boolean, overlapDay?: ReportingDate) {
  const days = new Map<string, Map<string, Publication>>();
  for (const [id, parent] of parents) {
    const group = days.get(parent.day) ?? new Map<string, Publication>();
    group.set(id, parent);
    days.set(parent.day, group);
  }
  const overlap = overlapDay ? days.get(overlapDay) : undefined;
  if (overlapDay) days.delete(overlapDay);
  let chunk: PublishedSlipEntry[] = [];
  for (const day of overlap ? [overlap, ...days.values()] : days.values()) {
    for await (const entries of readOrderedDayBandPages(tx, day, batches, band, legacyDailyOrder && day !== overlap)) {
      if (chunk.length && (chunk.length + entries.length > 128 || day !== overlap && chunk[0]?.parent.day === overlapDay)) {
        yield chunk;
        chunk = [];
      }
      chunk.push(...entries);
    }
  }
  if (chunk.length) yield chunk;
}

/** Browse buckets classify persisted slips by their quoted total, without changing publication IDs or ranks. */
async function* readOrderedBrowseBandPages(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  batches: ReadonlyMap<string, readonly AppendBatch[]>, band: BestSlipsBrowseFilterBand, sortByProbability: boolean): AsyncGenerator<PublishedSlipEntry[], void, unknown> {
  if (band === "all") {
    for (const browseBand of bestSlipsBrowseBands) yield* readOrderedBrowseBandPages(tx, parents, batches, browseBand.id, sortByProbability);
    return;
  }
  const sourceBands = bestSlipBrowsePublicationBands(band);
  const days = new Map<string, Map<string, Publication>>();
  for (const [id, parent] of parents) {
    if (parent.version >= 3 && !sourceBands.includes(parent.oddsBand!)) continue;
    const group = days.get(parent.day) ?? new Map<string, Publication>();
    group.set(id, parent);
    days.set(parent.day, group);
  }
  let chunk: PublishedSlipEntry[] = [];
  const append = (entries: readonly PublishedSlipEntry[]) => {
    if (chunk.length && chunk.length + entries.length > 128) return false;
    chunk.push(...entries);
    return true;
  };
  for (const day of days.values()) {
    if (band === "above-50") {
      const entries: PublishedSlipEntry[] = [];
      for await (const page of readAuditedPublicationPages(tx, day, batches)) {
        entries.push(...page.filter(({ parent, snapshot, publishedAt, appendBatch }) =>
          belongsToBrowseBand(parent, snapshot.slip, band, publishedAt, appendBatch)));
      }
      entries.sort((left, right) => (sortByProbability ? compareSlipDisplayProbability(left.snapshot.slip, right.snapshot.slip) : 0)
        || publicRank(left.parent, left.row.rank) - publicRank(right.parent, right.row.rank));
      for (let start = 0; start < entries.length; start += 128) {
        const page = entries.slice(start, start + 128);
        if (!append(page)) { yield chunk; chunk = []; chunk.push(...page); }
      }
      continue;
    }
    const storageBand = bestSlipBrowseStorageBands(band)[0]!;
    for await (const page of readOrderedDayBandPages(tx, day, batches, storageBand, sortByProbability)) {
      const entries = page.filter(({ parent, snapshot, publishedAt, appendBatch }) =>
        belongsToBrowseBand(parent, snapshot.slip, band, publishedAt, appendBatch));
      if (!entries.length) continue;
      if (!append(entries)) { yield chunk; chunk = [...entries]; }
    }
  }
  if (chunk.length) yield chunk;
}

async function* readOrderedDayBandPages(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  batches: ReadonlyMap<string, readonly AppendBatch[]>, band: BestSlipOddsBand, sortByProbability: boolean) {
  // Adjacent legacy bands can contribute old boundary quotes, so read them before the only extendable band in this stream.
  const ordered = new Map([...parents].filter(([, parent]) => parent.version < 3 || parent.oddsBand === band)
    .sort(([, a], [, b]) => Number(a.oddsBand === band) - Number(b.oddsBand === band)));
  const head: PublishedSlipEntry[] = [];
  let reachedExtension = false;
  const sortHead = () => head.sort((a, b) => (sortByProbability ? compareSlipDisplayProbability(a.snapshot.slip, b.snapshot.slip) : 0)
    || publicRank(a.parent, a.row.rank) - publicRank(b.parent, b.row.rank));
  for await (const entries of readAuditedPublicationPages(tx, ordered, batches)) {
    const matching = entries.filter(({ parent, snapshot, publishedAt, appendBatch }) => verifyPublishedOdds(parent, snapshot.slip, publishedAt, appendBatch) === band);
    if (!matching.length) continue;
    if (reachedExtension) {
      yield matching;
      continue;
    }
    const firstExtended = matching.findIndex(({ parent, row }) => parent.oddsBand !== undefined && row.rank > bestSlipBandLimit);
    if (firstExtended === -1) {
      head.push(...matching);
      continue;
    }
    head.push(...matching.slice(0, firstExtended));
    if (head.length) yield sortHead();
    reachedExtension = true;
    yield matching.slice(firstExtended);
  }
  if (!reachedExtension && head.length) yield sortHead();
}

/** Traverse every sealed rank in bounded primary-index pages without truncating a publication. */
async function* readAuditedPublicationPages(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  batches: ReadonlyMap<string, readonly AppendBatch[]>) {
  const size = 64;
  for (const [id, parent] of parents) {
    const scope = new Map([[id, parent]]), count = publicationCount(parent, batches.get(id));
    let after = 0;
    do {
      const expected = Math.min(size, count - after), last = after + expected === count;
      const rows = await timedRequestPhase("archive-rows", () => tx.$queryRaw<RawSlipRow[]>(Prisma.sql`SELECT *,integrity=SHA2(CAST(snapshotJson AS CHAR),256) AS validIntegrity
        FROM PublishedSlip WHERE publicationId=${id} AND \`rank\`>${after} ORDER BY \`rank\` LIMIT ${expected + Number(last)}`));
      if (rows.length !== expected) fail("unavailable");
      yield await readAuditedPublicationSnapshots(tx, scope, rows, batches, after);
      after += expected;
    } while (after < count);
  }
}

async function readAuditedPublicationSnapshots(tx: Prisma.TransactionClient, parents: ReadonlyMap<string, Publication>,
  rows: readonly RawSlipRow[], batches: ReadonlyMap<string, readonly AppendBatch[]>, after?: number): Promise<readonly PublishedSlipEntry[]> {
  const counts = new Map([...parents].map(([id, parent]) => [id, publicationCount(parent, batches.get(id))]));
  if (after === undefined && rows.length !== [...counts.values()].reduce((sum, count) => sum + count, 0)) fail("unavailable");
  const checked = new Map<string, number>();
  const memberships = rows.map((stored) => {
    const row = { ...stored, rank: Number(stored.rank) };
    const parent = parents.get(row.publicationId), rank = (checked.get(row.publicationId) ?? after ?? 0) + 1;
    if (!parent || row.rank !== rank || rank > counts.get(row.publicationId)!) return fail("unavailable");
    checked.set(row.publicationId, rank);
    const appendBatch = rank > parent.count ? batches.get(row.publicationId)?.find((batch) =>
      rank >= batch.firstRank && rank < batch.firstRank + batch.count) : undefined;
    if ((rank > parent.count && !appendBatch) || (row.appendBatchId ?? null) !== (appendBatch?.id ?? null)) return fail("unavailable");
    return { row, parent, publishedAt: appendBatch?.publishedAt ?? parent.publishedAt, ...(appendBatch ? { appendBatch } : {}) };
  });
  const snapshots = await timedRequestPhase("archive-row-evidence", () => readSnapshots(tx, memberships.map(({ row }) => row)));
  const windows = new Map<string, ReturnType<typeof bestSlipFixtureWindow>>();
  return memberships.map((membership, index) => {
    const snapshot = snapshots[index]!;
    if ((snapshot.estimatedProbability === undefined) !== Boolean(membership.appendBatch)) fail("unavailable");
    if (membership.appendBatch && membership.appendBatch.version >= 2) {
      const day = membership.parent.day;
      const window = windows.get(day) ?? bestSlipFixtureWindow(parseReportingDate(day));
      windows.set(day, window);
      const { startInclusive, endExclusive } = window;
      if (membership.appendBatch.stagedPlan || membership.appendBatch.scheduledVersion) {
        if (membership.appendBatch.scheduledVersion && (!automaticSlipSelectionsEligible(snapshot.slip)
          || !snapshot.slip.selections.every(selection => offerStillEligible(selection, membership.publishedAt)))) fail("unavailable");
        if (!membership.parent.oddsBand || rollingStagedSlipKickoffAnchor(snapshot.slip.selections, startInclusive, endExclusive) === null
          || !validRollingStagedSlip(snapshot.slip, parseReportingDate(day), membership.parent.oddsBand, membership.publishedAt)) fail("unavailable");
      } else if (snapshot.slip.selections.some(({ kickoffAt }) => kickoffAt < startInclusive || kickoffAt >= endExclusive)
        || membership.appendBatch.version === 3 && (snapshot.slip.selections.length > 8
          || !snapshot.slip.selections.every(selection => offerStillEligible(selection, membership.publishedAt)))) fail("unavailable");
    }
    return { ...membership, snapshot };
  });
}

function publishedSlipView({ row, parent, snapshot, publishedAt }: PublishedSlipEntry, results: readonly SlipResult[],
  outcome = slipSnapshotOutcome(snapshot.slip, results), status = slipSnapshotStatus(snapshot.slip, results, outcome),
  completed = slipCompleted(snapshot.slip, results)): BestSlipView {
  const slip = { ...publicEditorialSlip(snapshot.slip),
    ...(snapshot.estimatedProbability === undefined ? {} : { estimatedProbability: snapshot.estimatedProbability }) };
  return { ...bestSlipView(slip, publicRank(parent, row.rank), true, slipMatchStatesFromResults(snapshot.slip.selections, results)),
    id: row.id, publicationDay: parseReportingDate(parent.day), publishedAt, outcome, status, completed,
    completedFixtureIds: completedSlipFixtureIds(snapshot.slip, results) };
}

async function readSnapshots(tx: Prisma.TransactionClient, rows: readonly SlipRow[]) {
  const legs = rows.length ? await tx.publishedSlipLeg.findMany({ where: { slipId: { in: rows.map((row) => row.id) } } }) : [];
  const membershipBySlip = new Map<string, typeof legs>();
  for (const leg of legs) {
    const group = membershipBySlip.get(leg.slipId) ?? []; group.push(leg); membershipBySlip.set(leg.slipId, group);
  }
  return rows.map((row) => {
    assertHistorySeal(row.validIntegrity);
    const value = snapshotSchema.parse(historyJson(row.snapshotJson));
    if (row.rank < 1 || row.rank > maximumBestSlipLocalRank || row.id !== evidenceFingerprint({ publicationId: row.publicationId, rank: row.rank, snapshot: value })) fail("unavailable");
    const membership = membershipBySlip.get(row.id) ?? [];
    if (membership.length !== value.slip.selections.length || value.slip.selections.some((selection) => !membership.some((leg) =>
      leg.fixtureId === selection.fixtureId && leg.cycleId === selection.forecast!.cycleId && leg.revisionId === selection.forecast!.revisionId))) fail("unavailable");
    return value;
  });
}

export async function readPublishedSlipHistory(query: PublishedSlipHistoryQuery): Promise<PublishedSlipHistory | null> {
  try {
    const database = getDatabase();
    if (isDevelopmentDemo()) {
      const range = validateReportingDateRange(query.from, query.to, publishedSlipRules.maximumDays);
      const { ensureDemoSlipDates } = await import("../demo/slips-seed.ts");
      await ensureDemoSlipDates(database, Array.from({ length: range.dayCount }, (_, index) => addReportingDays(range.startDate, index)));
    }
    return await readWithSlipAccess((viewer) => createPublishedSlips(database).history(query, viewer.tier === "free"));
  } catch { return null; }
}
