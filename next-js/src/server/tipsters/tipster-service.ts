import { canonicalAvailabilityKey } from "../../domain/bookmaker-availability.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { readAvailability } from "../slips/availability-store.ts";
import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CalendarValidationError, getReportingDate, getReportingDayBounds, parseReportingDate, utcInstantFromEpochMilliseconds, type InstantWindow } from "../../domain/calendar.ts";
import { tipsterPerformanceDateWindow } from "../../domain/tipster-performance-window.ts";
import { slipKickoffIntervalRange } from "../../domain/slip-filter-window.ts";
import { dateTimeIntervalRange } from "../../domain/date-time.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import { activeWorkerSettings } from "../slips/worker-settings.ts";
import { inWorkerBand } from "../../domain/worker-settings.ts";
import { bestSlipsBrowseBands } from "../../domain/best-slip-odds-bands.ts";
import { nextTipsterId } from "../../domain/tipster-id.ts";
import { settleTipsterSlip as summarizeSlip, tipsterDraftSchema, tipsterApplicationSchema,
  tipsterSaleShares, eligiblePrice, totalTipsterOdds, canTransitionTipsterPayout,
  projectTipsterSlip, tipsterSlipVisible, tipsterWinRate, type TipsterDraft, type TipsterPickResult } from "../../domain/tipster-slips.ts";
import { withinAverageProbability } from "../../domain/filter-bounds.ts";
import { averageTipsterProbability, tipsterFeedPageSize, tipsterFeedSorts, tipsterFeedStatuses, tipsterFiltersSchema,
  tipsterRating, withinTipsterBounds } from "../../domain/tipster-feed.ts";
import { slipBookmakerCodesSchema } from "../../domain/bookmaker-codes.ts";
import { saveSlipBookmakerCodes, slipBookmakerCodes } from "../slips/bookmaker-codes.ts";
import { BookmakerError, bookmakerOptions } from "../slips/bookmakers.ts";
import { inTodaySlips } from "../../domain/slip-status.ts";
import { liveClockFromProvider } from "../../domain/match-card.ts";
import { earliestSlipKickoff, firstKickoffInWindow, isPostponedOrDelayedOnlyPendingSlip, slipProgress, compareSlipProgress } from "../../domain/slip-kickoff-order.ts";
import { fixtureResultMatchesCanonical, resultStatus } from "../results/result-read.ts";
import { readFixtureResults } from "../slips/slip-forecast.ts";
import { isPlayedFinalStatus } from "../../domain/market-settlement.ts";
import { settleSlipSelection } from "../../domain/slip-settlement.ts";
import { validUgandanMobilePhone } from "../../domain/phone-mobile.ts";
import { bookingCodeGenerationSchema } from "../../domain/booking-code-generation.ts";
import { tipsterMarketCatalogue } from "../../domain/tipster-market-catalogue.ts";
import { resolvedTipsterOdds, tipsterQuotes } from "./tipster-prices.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { readFixturePickPredictions } from "../predictions/fixture-pick-store.ts";
import { projectSlipAdditionalGoalForecast, projectSlipTotal15Forecast, readSlipGoalExtensions } from "../slips/slip-goal-forecast.ts";
import { slipGoalExtensions } from "../../domain/slip-markets.ts";
import { validBusinessReceiptEmail } from "../../domain/subscription-settings.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import type { FlutterwaveMode } from "../../domain/flutterwave-checkout.ts";
import type { MemberIdentity } from "../members/member-sessions.ts";
import { DatabaseBusinessError, type DatabaseRuntime } from "../database/client.ts";
import { Prisma, type TipsterSettings as TipsterSettingsRow } from "../generated/prisma/client.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import { checkoutPayerRoute } from "../../domain/checkout.ts";
import { hasPublicPhoneSupport } from "../../domain/support-contacts.ts";
import { settingsServiceFor, lockSettings } from "../members/settings.ts";
import { memberCountry, paymentProvider, payerOptions, type MarketConfig } from "../members/payment-markets.ts";
import { shulekeeperReceiptKey, type Checkout } from "../members/checkout.ts";
import { shulekeeperTransactionId, type ShulekeeperClient, type ShulekeeperPayment } from "../members/shulekeeper.ts";
import { flutterwaveSessionMinutes, matchesFlutterwaveIntent, flutterwaveReference, flutterwaveTransactionId, FlutterwaveStartRefused, validFlutterwaveCheckoutUrl, type FlutterwaveClient } from "../members/flutterwave.ts";
import { flutterwaveReturnUrl } from "../members/flutterwave-navigation.ts";
import { lockMemberAccount } from "../members/access-codes.ts";
import { forecastEmbargoRunIds } from "../matches/forecast-embargo.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { isMarketFamily } from "../../domain/markets.ts";
import { manageBetCodesBookmakers, bookManageBetCode, type ManageBetCodesPick } from "../slips/manage-bet-codes.ts";
import { appendWalletEntry, spendableCredit, InsufficientCredit } from "../members/wallet.ts";
import { slipSnapshotSchema } from "../../domain/slip-snapshot.ts";
import { assertHistorySeal, historyJson } from "../predictions/history-read.ts";

type Tx = Prisma.TransactionClient;
type MarketReference = { revisionId: string; cycleId: string };
function groupBySlip<T extends { slipId: string }>(rows: readonly T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.slipId);
    if (list) list.push(row);
    else grouped.set(row.slipId, [row]);
  }
  return grouped;
}

type TipsterForecastTarget = MarketReference & { fixtureId: string; kickoffAt: number };

/** Project only released, sealed forecasts for the exact fixture and revision. */
async function tipsterForecasts(tx: Tx, targets: readonly TipsterForecastTarget[], at: number) {
  const result = new Map<string, Map<string, { probability: number; confidence: number | null }>>();
  if (!targets.length) return result;
  const embargo = new Set(await forecastEmbargoRunIds(tx, at));
  const revisions = await tx.predictionSet.findMany({ where: { publishedAt: { lte: new Date(at) },
    OR: targets.map(({ fixtureId, revisionId, cycleId }) => ({ id: revisionId, fixtureId, cycleId,
      cycle: { fixture: { activeCycleId: cycleId } } })) }, select: { id: true, runId: true } });
  const ids = revisions.filter(revision => !embargo.has(revision.runId)).map(revision => revision.id);
  if (!ids.length) return result;
  const [sealed, extensions, indexed] = await Promise.all([
    storedRevisions(tx, ids), readSlipGoalExtensions(tx, ids), readFixturePickPredictions(tx, ids, tipsterMarketKeys),
  ]);
  for (const target of targets) {
    const revision = sealed.get(target.revisionId);
    if (!revision || revision.fixtureId !== target.fixtureId || revision.cycleId !== target.cycleId) continue;
    const ref = { revisionId: revision.id, cycleId: revision.cycleId, publishedAt: revision.publishedAt };
    const extension = extensions.get(revision.id) ?? null;
    const total15 = projectSlipTotal15Forecast(extension, target.fixtureId, target.kickoffAt, ref, at);
    const additional = projectSlipAdditionalGoalForecast(extension, target.fixtureId, target.kickoffAt, ref, at, slipGoalExtensions.map(({ key }) => key));
    const exact = new Map(indexed.get(revision.id)?.map(pick => [pick.marketKey + "~" + pick.pickKey, pick]));
    const estimates = new Map<string, { probability: number; confidence: number | null }>();
    for (const entry of tipsterMarketCatalogue) {
      const key = entry.marketFamily + ":" + entry.outcome;
      const pick = exact.get(entry.marketKey + "~" + entry.pickKey);
      if (pick) {
        if (pick.fixtureId === target.fixtureId && pick.cycleId === target.cycleId && pick.status === "estimated" && pick.probability != null)
          estimates.set(key, { probability: pick.probability, confidence: pick.confidence });
        continue;
      }
      const core = isMarketFamily(entry.marketFamily) ? revision.candidate.markets[entry.marketFamily] : undefined;
      const value = total15 && entry.marketFamily === "total-goals" && entry.line === 1.5
        ? total15.probabilities[entry.outcome as keyof typeof total15.probabilities]
        : additional?.markets.find(({ key }) => key === entry.marketKey)?.probabilities[entry.pickKey]
          ?? (core?.available ? (core.market.probabilities as Readonly<Record<string, number>>)[entry.outcome] : undefined);
      if (value !== undefined) estimates.set(key, { probability: value, confidence: null });
    }
    result.set(target.fixtureId, estimates);
  }
  return result;
}

const tipsterMarketKeys = [...new Set(tipsterMarketCatalogue.map(entry => entry.marketKey))];

type Policy = Readonly<{
  applicationsEnabled: boolean; reapplicationEnabled: boolean; applicationFeeUgx: number; freeAccessPolicy: string;
  dailyPublishLimit: number; minimumPriceUgx: number; priceIncrementUgx: number; maximumPriceUgx: number;
  tipsterShareBasisPoints: number; clearingDays: number; minimumPayoutUgx: number;
}>;

export class TipsterError extends DatabaseBusinessError {
  readonly code: "unavailable" | "not-approved" | "application-closed" | "invalid-application" | "invalid-draft"
    | "fixture-unavailable" | "price-unavailable" | "daily-limit" | "not-found" | "not-entitled" | "payout-unavailable"
    | "invalid-transition" | "invalid-filter" | "insufficient-credit" | "booking-failed";
  constructor(code: TipsterError["code"], message: string) {
    super(message); this.name = "TipsterError";
    this.code = code;
  }

  static is(error: unknown): error is TipsterError {
    return DatabaseBusinessError.is(error) && error.name === "TipsterError";
  }
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const atFromDatabase = async (tx: Tx) => (await tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)[0]!.at;
function performanceWindow(from?: string, to?: string): InstantWindow | null {
  try { return tipsterPerformanceDateWindow(from, to); }
  catch (error) {
    if (!(error instanceof CalendarValidationError)) throw error;
    throw new TipsterError("invalid-filter", "Choose a valid performance date range of up to 366 days.");
  }
}
const rowPolicy = (row: TipsterSettingsRow): Policy => ({
  applicationsEnabled: row.applicationsEnabled, reapplicationEnabled: row.reapplicationEnabled, applicationFeeUgx: row.applicationFeeUgx,
  freeAccessPolicy: row.freeAccessPolicy, dailyPublishLimit: row.dailyPublishLimit, minimumPriceUgx: row.minimumPriceUgx,
  priceIncrementUgx: row.priceIncrementUgx, maximumPriceUgx: row.maximumPriceUgx,
  tipsterShareBasisPoints: row.tipsterShareBasisPoints, clearingDays: row.clearingDays, minimumPayoutUgx: row.minimumPayoutUgx,
});

async function policyFor(tx: Tx, lock = false): Promise<Policy> {
  if (lock) await tx.$queryRaw`SELECT id FROM TipsterSettings WHERE id = 1 FOR UPDATE`;
  const row = await tx.tipsterSettings.findUnique({ where: { id: 1 } });
  if (!row) throw new TipsterError("unavailable", "Tipster settings are unavailable.");
  return rowPolicy(row);
}

function normalizedApplication(value: unknown) {
  const parsed = tipsterApplicationSchema.safeParse(value);
  const phone = parsed.success ? validUgandanMobilePhone(parsed.data.payoutPhone) : null;
  if (!parsed.success || !phone) throw new TipsterError("invalid-application", "Check the nickname and payout details.");
  return { ...parsed.data, payoutPhone: phone };
}

function hashSnapshot(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function tipsterCode() { return `KT${randomBytes(12).toString("hex").toUpperCase()}`; }
function slipCode() { return `TS${randomBytes(8).toString("hex").toUpperCase()}`; }
function publicTipsterId(identity: { publicId: string } | null | undefined) {
  if (!identity) throw new TipsterError("unavailable", "The Tipster public ID is unavailable.");
  return identity.publicId;
}

async function allocatePublicTipsterId(tx: Tx) {
  const settings = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM TipsterSettings WHERE id = 1 FOR UPDATE`;
  if (!settings.length) throw new TipsterError("unavailable", "Tipster settings are unavailable.");
  const [latest, retired] = await Promise.all([
    tx.tipsterPublicIdentity.findFirst({ orderBy: { publicId: "desc" }, select: { publicId: true } }),
    tx.retiredTipsterIdentity.findFirst({ orderBy: { publicId: "desc" }, select: { publicId: true } }),
  ]);
  const id = nextTipsterId([latest?.publicId, retired?.publicId].filter((value): value is string => !!value).sort().at(-1) ?? null);
  if (!id) throw new TipsterError("unavailable", "The Tipster ID sequence is full.");
  return id;
}

async function audit(tx: Tx, accountId: string, actorId: string | null, action: string, subjectId: string | null, details?: Prisma.InputJsonValue, at?: Date) {
  await tx.tipsterAuditEvent.create({ data: { id: randomUUID(), accountId, actorId, action, subjectId, ...(details ? { details } : {}), createdAt: at ?? await atFromDatabase(tx) } });
}

async function ensureAdministratorTipsterProfile(tx: Tx, accountId: string) {
  await policyFor(tx, true);
  await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${accountId} FOR UPDATE`;
  const at = await atFromDatabase(tx);
  let application = await tx.tipsterApplication.findUnique({ where: { accountId } });
  const previousStatus = application?.status ?? "not_applied";
  if (!application) {
    application = await tx.tipsterApplication.create({ data: { id: randomUUID(), accountId, status: "approved",
      nickname: "Administrator", decidedAt: at, decidedBy: accountId } });
  } else if (application.status !== "approved") {
    application = await tx.tipsterApplication.update({ where: { id: application.id }, data: {
      status: "approved", decidedAt: at, decidedBy: accountId, decisionReason: null,
    } });
  }

  let profile = await tx.tipsterProfile.findUnique({ where: { accountId }, include: { publicIdentity: true } });
  let identityProvisioned = false;
  if (!profile) {
    const profileId = randomUUID(), publicId = await allocatePublicTipsterId(tx);
    profile = await tx.tipsterProfile.create({ data: { id: profileId, applicationId: application.id, accountId,
      code: tipsterCode(), createdAt: at, publicIdentity: { create: { publicId, createdAt: at } } }, include: { publicIdentity: true } });
    identityProvisioned = true;
  } else if (!profile.publicIdentity) {
    const publicId = await allocatePublicTipsterId(tx);
    profile = await tx.tipsterProfile.update({ where: { id: profile.id }, data: {
      publicIdentity: { create: { publicId, createdAt: at } },
    }, include: { publicIdentity: true } });
    identityProvisioned = true;
  }

  if (previousStatus !== "approved" || identityProvisioned) {
    await tx.tipsterApplicationEvent.create({ data: { id: randomUUID(), applicationId: application.id,
      action: "administrator-access", actorId: accountId,
      reason: "Default Tipster permissions assigned to administrator.", createdAt: at } });
    await audit(tx, accountId, accountId, "administrator-tipster-enabled", profile.id,
      { previousStatus, status: "approved", publicId: profile.publicIdentity?.publicId ?? null }, at);
  }
  return profile;
}

async function approvedProfile(tx: Tx, accountId: string, lock = false, administrator = false) {
  if (administrator) await ensureAdministratorTipsterProfile(tx, accountId);
  if (lock) await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE accountId = ${accountId} FOR UPDATE`;
  const profile = await tx.tipsterProfile.findUnique({ where: { accountId }, include: { publicIdentity: true } });
  if (!profile) throw new TipsterError("not-approved", "Only approved tipsters can publish slips.");
  if (!profile.publicIdentity) throw new TipsterError("unavailable", "The Tipster public ID is unavailable.");
  const application = await tx.tipsterApplication.findUnique({ where: { accountId }, select: { status: true } });
  if (application?.status !== "approved") throw new TipsterError("not-approved", "Tipster publishing is unavailable for this account.");
  return profile;
}

type FixtureForPick = {
  id: string; kickoff: Date | null; status: string; regulationHome: number | null; regulationAway: number | null; regulationVerifiedAt: Date | null;
  homeTeam: { name: string | null }; awayTeam: { name: string | null };
  season: { competition: { name: string | null; country: string | null } };
};

async function fixturesForDraft(tx: Tx, draft: TipsterDraft, now: Date, forPublication: boolean, viewerCountry?: string | null) {
  const ids = draft.selections.map(({ fixtureId }) => fixtureId);
  const fixtures = await tx.footballFixture.findMany({ where: { id: { in: ids } }, select: {
    id: true, kickoff: true, status: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
    homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
    season: { select: { competition: { select: { name: true, country: true } } } },
  } });
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture as FixtureForPick]));
  if (fixtures.length !== ids.length) throw new TipsterError("fixture-unavailable", "One or more fixtures are no longer available.");
  const occurrences = fixtures.map(fixture => ({ fixtureId: fixture.id, kickoffAt: fixture.kickoff?.getTime() ?? null }));
  const supported = viewerCountry !== undefined && publicOddsEnabled() && draft.selections.some(pick => pick.defaultBookmakerPrice)
    ? await readAvailability(tx, occurrences, viewerCountry, now.getTime()) : null;
  const prices = await tipsterQuotes(tx, occurrences, now.getTime());
  const selections = draft.selections.map((selection) => {
    const fixture = byId.get(selection.fixtureId);
    if (!fixture?.kickoff || forPublication && (fixture.status !== "scheduled" || fixture.kickoff <= now)) {
      throw new TipsterError("fixture-unavailable", "Remove fixtures that have started, ended or become unavailable.");
    }
    const useDefault = selection.defaultBookmakerPrice === true && viewerCountry !== undefined;
    const cached = supported?.byFixture.get(fixture.id)?.[canonicalAvailabilityKey(selection.marketFamily, selection.outcome)];
    const price = useDefault ? cached?.status === "supported" ? cached.price : null
      : prices.get(fixture.id)?.get(selection.marketFamily + ":" + selection.outcome) ?? null;
    if (useDefault && forPublication && price === null)
      throw new TipsterError("fixture-unavailable", "A selected default bookmaker price is no longer verified.");
    return {
      fixtureId: fixture.id, kickoffAt: fixture.kickoff, homeTeam: fixture.homeTeam.name?.trim() || "Home team",
      awayTeam: fixture.awayTeam.name?.trim() || "Away team", competition: fixture.season.competition.name?.trim() || "Competition",
      country: fixture.season.competition.country,
      marketFamily: selection.marketFamily, outcome: selection.outcome,
      line: tipsterMarketCatalogue.find(entry => entry.marketFamily === selection.marketFamily && entry.outcome === selection.outcome)?.line ?? null,
      oddsDecimal: price,
      ...(useDefault && { defaultBookmakerPrice: true as const }),
    };
  });
  return { fixtures: byId, selections };
}

type TipsterSettlement = {
  kickoffAt: number | null;
  status: ReturnType<typeof summarizeSlip>; settledAt: Date | null; selections: Map<string, TipsterPickResult>;
  progress: ReturnType<typeof slipProgress>; fixtures: readonly Readonly<{ status: string; kickoff: number | null; outcome: TipsterPickResult }>[];
};
async function pendingAndSettled(tx: Tx, slipIds: readonly string[], asOf = Date.now()) {
  if (!slipIds.length) return new Map<string, TipsterSettlement>();
  const selections = await tx.tipsterSlipSelection.findMany({ where: { slipId: { in: [...slipIds] } }, select: {
    slipId: true, fixtureId: true, marketFamily: true, outcome: true, kickoffAt: true,
    fixture: { select: { kickoff: true, status: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
      resultState: { select: { lastVerifiedAt: true } } } },
  } });
  const grouped = new Map<string, typeof selections>();
  for (const selection of selections) { const rows = grouped.get(selection.slipId) ?? []; rows.push(selection); grouped.set(selection.slipId, rows); }
  const results = new Map<string, TipsterSettlement>();
  for (const slipId of slipIds) {
    const rows = grouped.get(slipId) ?? [];
    const outcomes: TipsterPickResult[] = [], dates: Date[] = [], selectionResults = new Map<string, TipsterPickResult>();
    for (const item of rows) {
      const fixture = item.fixture;
      const status = fixture.status as Parameters<typeof settleSlipSelection>[2]["status"];
      const regulationScore = fixture.regulationVerifiedAt && fixture.regulationHome !== null && fixture.regulationAway !== null
        ? { verified: true as const, period: "regulation-including-stoppage-time" as const, home: fixture.regulationHome, away: fixture.regulationAway } : null;
      const adjudication = settleSlipSelection(item.marketFamily, item.outcome, {
        status, cycleEligibility: { eligible: true }, regulationScore,
      });
      const selectionResult = (fixture.status === "canceled" || fixture.status === "cancelled") && adjudication.status === "void" ? "cancelled"
        : adjudication.status === "correct" || adjudication.status === "incorrect" || adjudication.status === "void" ? adjudication.status : "pending";
      outcomes.push(selectionResult);
      selectionResults.set(item.fixtureId, selectionResult);
      if (adjudication.status !== "pending" && fixture.resultState?.lastVerifiedAt) dates.push(fixture.resultState.lastVerifiedAt);
    }
    const settledAt = dates.length === rows.length && rows.length ? new Date(Math.max(...dates.map(Number))) : null;
    const status = summarizeSlip(outcomes);
    const progress = slipProgress(status, rows.map(({ fixture, fixtureId }) => ({ status: fixture.status,
      kickoff: fixture.kickoff?.getTime() ?? null,
      finalAt: selectionResults.get(fixtureId) === "pending" ? undefined : fixture.resultState?.lastVerifiedAt?.getTime() })), asOf);
    results.set(slipId, { status, settledAt, kickoffAt: earliestSlipKickoff(rows.map(row => row.fixture.kickoff ?? row.kickoffAt)), selections: selectionResults, progress,
      fixtures: rows.map(({ fixture, fixtureId }) => ({ status: fixture.status, kickoff: fixture.kickoff?.getTime() ?? null,
        outcome: selectionResults.get(fixtureId) ?? "pending" })) });
  }
  return results;
}

const tipsterPerformancePeriod = 30 * 86_400_000;

async function profilePerformance(tx: Tx, profileIds: readonly string[], at: number) {
  const cutoff = new Date(at - tipsterPerformancePeriod);
  const metrics = new Map(profileIds.map(id => [id, { published: 0, won: 0, lost: 0, settledCount: 0, winRate: null as number | null,
    rating: null as number | null, averageTotalOdds: null as number | null, oddsSampleSize: 0 }]));
  if (!profileIds.length) return metrics;
  const [rows, published] = await Promise.all([
    tx.tipsterSlip.findMany({ where: { profileId: { in: [...profileIds] }, status: "published",
      publication: { is: { OR: [{ publishedAt: { gte: cutoff } }, { selections: { some: { fixture: {
        resultState: { is: { lastVerifiedAt: { gte: cutoff } } },
      } } } }] } } }, select: { id: true, profileId: true, publication: { select: { publishedAt: true, totalOdds: true } } } }),
    tx.tipsterSlip.groupBy({ by: ["profileId"], where: { profileId: { in: [...profileIds] }, status: "published" }, _count: { _all: true } }),
  ]);
  for (const row of published) metrics.get(row.profileId)!.published = row._count._all;
  const totals = new Map<string, number>();
  for (let offset = 0; offset < rows.length; offset += 200) {
    const batch = rows.slice(offset, offset + 200);
    const outcomes = await pendingAndSettled(tx, batch.map(({ id }) => id));
    for (const row of batch) {
      const summary = metrics.get(row.profileId)!;
      const result = outcomes.get(row.id);
      if (!result?.settledAt || result.settledAt < cutoff || +result.settledAt > at || result.status !== "won" && result.status !== "lost") continue;
      if (result.status === "won") summary.won++; else summary.lost++;
      if (row.publication?.totalOdds != null) {
        totals.set(row.profileId, (totals.get(row.profileId) ?? 0) + Number(row.publication.totalOdds));
        summary.oddsSampleSize++;
      }
    }
  }
  for (const [id, summary] of metrics) {
    summary.settledCount = summary.won + summary.lost;
    summary.winRate = tipsterWinRate(summary.won, summary.lost);
    summary.rating = tipsterRating(summary.won, summary.lost);
    if (summary.oddsSampleSize) summary.averageTotalOdds = Number((totals.get(id)! / summary.oddsSampleSize).toFixed(2));
  }
  return metrics;
}

export function createTipsterService(database: DatabaseRuntime, { now = Date.now, flutterwave, shulekeeper, checkout, config, receiptEmail, manageBetCodesApiKey }:
  { now?: () => number; checkout?: Checkout; shulekeeper?: { client: ShulekeeperClient; checkoutReady: boolean; mode?: FlutterwaveMode };
    flutterwave?: { markets?: MarketConfig; client: FlutterwaveClient; checkoutReady: boolean; mode: FlutterwaveMode; hostedOrigin?: string | null };
    config?: Pick<AnalyticsConfig, "key" | "production">; receiptEmail?: () => Promise<string | null>; manageBetCodesApiKey?: string | null } = {}) {
  async function submitApplication(member: MemberIdentity, input: unknown) {
    const details = normalizedApplication(input);
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), settings = await policyFor(tx, true);
      await tx.$queryRaw`SELECT id FROM MemberAccount WHERE id = ${member.accountId} FOR UPDATE`;
      const existing = await tx.tipsterApplication.findUnique({ where: { accountId: member.accountId } });
      if (!settings.applicationsEnabled) throw new TipsterError("application-closed", "Tipster applications are currently closed.");
      if (existing?.status === "rejected" && !settings.reapplicationEnabled) throw new TipsterError("application-closed", "Reapplication is currently unavailable.");
      if (existing?.status === "suspended") throw new TipsterError("application-closed", "Contact support about this account.");
      if (existing?.status === "approved" || existing?.status === "pending") {
        const payoutChanged = existing.payoutProvider !== details.payoutProvider || existing.payoutPhone !== details.payoutPhone ||
          existing.payoutAccountHolder !== details.payoutAccountHolder;
        await tx.tipsterApplication.update({ where: { id: existing.id }, data: { ...details,
          ...(payoutChanged ? { payoutVerifiedAt: null, payoutVerifiedBy: null } : {}) } });
        if (existing.status === "pending") await tx.tipsterApplicationEvent.create({ data: { id: randomUUID(), applicationId: existing.id,
          action: "updated", createdAt: at } });
        else await audit(tx, member.accountId, member.accountId, "profile-updated", existing.id, undefined, at);
        return { status: existing.status, nickname: details.nickname,
          tipsterId: (await tx.tipsterProfile.findUnique({ where: { accountId: member.accountId }, select: { publicIdentity: { select: { publicId: true } } } }))?.publicIdentity?.publicId ?? null };
      }
      const id = existing?.id ?? randomUUID(), reapplied = existing?.status === "rejected";
      if (existing) await tx.tipsterApplication.update({ where: { id }, data: { ...details, status: "pending", submittedAt: at,
        decidedAt: null, decidedBy: null, decisionReason: null, payoutVerifiedAt: null, payoutVerifiedBy: null } });
      else await tx.tipsterApplication.create({ data: { id, accountId: member.accountId, ...details, status: "pending", submittedAt: at } });
      await tx.tipsterApplicationEvent.create({ data: { id: randomUUID(), applicationId: id, action: reapplied ? "reapplied" : "applied", createdAt: at } });
      return { status: "pending", nickname: details.nickname, tipsterId: null };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function readApplication(accountId: string, administrator = false) {
    const read = async (tx: Tx) => {
      if (administrator) await approvedProfile(tx, accountId, false, true);
      const application = await tx.tipsterApplication.findUnique({ where: { accountId }, select: {
        status: true, nickname: true, payoutProvider: true, payoutPhone: true, payoutAccountHolder: true,
        payoutVerifiedAt: true, submittedAt: true, decisionReason: true,
      } });
      const profile = await tx.tipsterProfile.findUnique({ where: { accountId }, select: { id: true, publicIdentity: { select: { publicId: true } } } });
      return { application: application ?? { status: "not_applied" },
        profile: profile?.publicIdentity ? { id: profile.publicIdentity.publicId } : null };
    };
    return administrator ? database.transaction(read) : database.query(read);
  }

  async function purchasedSlips(member: MemberIdentity) {
    return database.query(async (tx) => {
      const purchases = await tx.tipsterSlipPurchase.findMany({ where: { accountId: member.accountId, status: "confirmed" },
        orderBy: { confirmedAt: "desc" }, take: 100, select: { id: true, amountUgx: true, confirmedAt: true, providerTransactionId: true, transactionRef: true,
          slip: { select: { id: true, code: true, status: true, profile: { select: { publicIdentity: { select: { publicId: true } }, application: { select: { nickname: true } } }, },
            publication: { select: { publishedAt: true, totalOdds: true, selectionCount: true } } } } } });
      const settlements = await pendingAndSettled(tx, purchases.map(({ slip }) => slip.id));
      return purchases.map(({ id, amountUgx, confirmedAt, providerTransactionId, transactionRef, slip }) => ({ id, code: slip.code,
        tipsterNickname: slip.profile.application.nickname ?? "Tipster", tipsterCode: publicTipsterId(slip.profile.publicIdentity),
        amountUgx, providerTransactionId, transactionRef, purchasedAt: confirmedAt?.toISOString() ?? null, publishedAt: slip.publication?.publishedAt.toISOString() ?? null,
        totalOdds: slip.publication?.totalOdds == null ? null : Number(slip.publication.totalOdds),
        selectionCount: slip.publication?.selectionCount ?? 0, status: settlements.get(slip.id)?.status ?? "pending" }));
    });
  }

  async function readAdminApplications(status = "all", options: { search?: string; verified?: string; publication?: string; joinedSince?: string; page?: number } = {}) {
    const search = options.search?.trim().slice(0, 100);
    const joined = options.joinedSince ? getReportingDayBounds(parseReportingDate(options.joinedSince)).startInclusive : null;
    return database.query(async tx => {
      const identityIds = search ? await tx.$queryRaw<{ id: string }[]>`SELECT a.id FROM TipsterApplication a
        LEFT JOIN TipsterProfile p ON p.applicationId=a.id LEFT JOIN TipsterPublicIdentity i ON i.profileId=p.id
        WHERE LOCATE(LOWER(${search}), LOWER(a.nickname)) > 0 OR LOCATE(UPPER(${search}), i.publicId) > 0` : null;
      const where: Prisma.TipsterApplicationWhereInput = {
        status: status === "all" ? { in: ["pending", "approved", "rejected", "suspended"] } : status,
        ...(identityIds && { id: { in: identityIds.map(row => row.id) } }),
        ...(options.verified === "yes" ? { payoutVerifiedAt: { not: null } } : options.verified === "no" ? { payoutVerifiedAt: null } : {}),
        ...(options.publication === "enabled" ? { profile: { is: { publishingDisabledAt: null } } }
          : options.publication === "disabled" ? { profile: { is: { publishingDisabledAt: { not: null } } } } : {}),
        ...(joined !== null && { account: { is: { createdAt: { gte: new Date(joined) } } } }),
      };
      const [applications, total] = await Promise.all([tx.tipsterApplication.findMany({ where, orderBy: [{ submittedAt: "desc" }, { id: "asc" }],
        skip: ((options.page ?? 1) - 1) * 25, take: 25,
      select: { id: true, accountId: true, status: true, nickname: true, payoutProvider: true, payoutPhone: true, payoutAccountHolder: true,
        payoutVerifiedAt: true, submittedAt: true, decidedAt: true, decisionReason: true,
        account: { select: { phone: true, createdAt: true } }, profile: { select: { publicIdentity: { select: { publicId: true } },
          publishingDisabledAt: true, payoutsRestrictedAt: true, createdAt: true } },
        events: { orderBy: { createdAt: "desc" }, take: 10, select: { action: true, actorId: true, reason: true, createdAt: true } },
      } }), tx.tipsterApplication.count({ where })]);
      return { applications, total, hasMore: (options.page ?? 1) * 25 < total };
    });
  }

  async function reviewApplication(ownerId: string, id: string, action: "approved" | "rejected" | "suspended" | "verify-payout", reason?: string) {
    return database.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM TipsterApplication WHERE id=${id} FOR UPDATE`;
      const at = await atFromDatabase(tx), row = await tx.tipsterApplication.findUnique({ where: { id } });
      if (!row) throw new TipsterError("not-found", "Application not found.");
      if (action === "verify-payout") {
        if (row.status !== "approved" || !row.payoutPhone || !row.payoutAccountHolder) throw new TipsterError("invalid-transition", "Approve the tipster and check their payout details.");
        await tx.tipsterApplication.update({ where: { id }, data: { payoutVerifiedAt: at, payoutVerifiedBy: ownerId } });
        await tx.tipsterApplicationEvent.create({ data: { id: randomUUID(), applicationId: id, action: "payout-verified", actorId: ownerId, createdAt: at } });
      } else {
        const allowed = action === "approved" ? ["pending", "suspended"] : action === "rejected" ? ["pending"] : ["approved"];
        if (!allowed.includes(row.status)) throw new TipsterError("invalid-transition", "This application cannot move to that status.");
        if ((action === "rejected" || action === "suspended") && !reason?.trim()) throw new TipsterError("invalid-transition", "Add a reason for this decision.");
        if (action === "approved") {
          const existing = await tx.tipsterProfile.findUnique({ where: { accountId: row.accountId } });
          if (!existing) {
            const profileId = randomUUID(), publicId = await allocatePublicTipsterId(tx);
            await tx.tipsterProfile.create({ data: { id: profileId, applicationId: id, accountId: row.accountId, code: tipsterCode(), createdAt: at,
              publicIdentity: { create: { publicId, createdAt: at } } } });
          }
        }
        await tx.tipsterApplication.update({ where: { id }, data: { status: action, decidedAt: at, decidedBy: ownerId,
          decisionReason: action === "approved" ? null : reason!.trim().slice(0, 500) } });
        await tx.tipsterApplicationEvent.create({ data: { id: randomUUID(), applicationId: id, action, actorId: ownerId,
          reason: reason?.trim().slice(0, 500) ?? null, createdAt: at } });
      }
      await audit(tx, row.accountId, ownerId, action === "verify-payout" ? "payout-verified" : `application-${action}`, id,
        { before: row.status, after: action === "verify-payout" ? row.status : action, reason: reason?.trim().slice(0, 500) ?? null,
          verifiedBefore: row.payoutVerifiedAt?.toISOString() ?? null, verifiedAfter: action === "verify-payout" ? at.toISOString() : row.payoutVerifiedAt?.toISOString() ?? null }, at);
      return { updated: true };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function readAdminDetail(id: string) {
    return database.transaction(async tx => {
      const application = await tx.tipsterApplication.findUnique({ where: { id }, include: {
        account: { select: { phone: true, createdAt: true, phoneVerifiedAt: true } },
        profile: { include: { publicIdentity: true } },
        events: { orderBy: { createdAt: "desc" }, take: 100, select: { action: true, actorId: true, reason: true, createdAt: true } },
      } });
      if (!application) throw new TipsterError("not-found", "Tipster not found.");
      const profile = application.profile;
      const activity = await tx.tipsterAuditEvent.findMany({ where: { accountId: application.accountId }, take: 100, orderBy: { createdAt: "desc" },
        select: { id: true, action: true, actorId: true, details: true, createdAt: true } });
      if (!profile) return { application, activity, performance: null, earnings: null, payouts: [] };
      const [performance, ledger, payouts] = await Promise.all([
        profilePerformance(tx, [profile.id], now()),
        tx.tipsterLedgerEntry.groupBy({ by: ["bucket"], where: { profileId: profile.id }, _sum: { amountUgx: true } }),
        tx.tipsterPayoutRequest.findMany({ where: { profileId: profile.id }, take: 100, orderBy: [{ requestedAt: "desc" }, { id: "desc" }] }),
      ]);
      const balances = new Map(ledger.map(item => [item.bucket, item._sum.amountUgx ?? 0]));
      const openPayouts = await tx.tipsterPayoutRequest.aggregate({ where: { profileId: profile.id, status: { in: ["requested", "approved", "processing"] } },
        _sum: { amountUgx: true } });
      const reserved = openPayouts._sum.amountUgx ?? 0;
      return { application, activity, performance: performance.get(profile.id)!, payouts, earnings: {
        clearing: balances.get("clearing") ?? 0, available: (balances.get("available") ?? 0) - reserved, paid: balances.get("paid-out") ?? 0, reserved,
      } };
    }, { isolationLevel: "RepeatableRead" });
  }

  async function readAdminSlips({ id, search, state, page }: { id?: string; search: string; state: string; page: number }) {
    return database.query(async tx => {
      const profile = id ? await tx.tipsterProfile.findUnique({ where: { applicationId: id }, select: { id: true } }) : null;
      if (id && !profile) return { items: [], total: 0, hasMore: false };
      const where = { ...(profile ? { profileId: profile.id } : { publication: { isNot: null } }),
        ...(search.trim() && { code: { contains: search.trim().slice(0, 24).toUpperCase() } }), ...(state !== "all" && { status: state }) };
      const [rows, total] = await Promise.all([tx.tipsterSlip.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 25, take: 25, select: { code: true, status: true, createdAt: true, moderationReason: true,
          publication: { select: { publishedAt: true, totalOdds: true, selectionCount: true, priceUgx: true } },
          profile: { select: { publicIdentity: { select: { publicId: true } }, application: { select: { nickname: true } } } },
          _count: { select: { purchases: true } },
        } }), tx.tipsterSlip.count({ where })]);
      return { items: rows, total, hasMore: page * 25 < total };
    });
  }

  function requiredAdminReason(reason: string) {
    const value = reason.trim();
    if (!value || value.length > 500) throw new TipsterError("invalid-transition", "Enter a reason of up to 500 characters.");
    return value;
  }

  async function setProfileControl(actorId: string, id: string, control: "publication" | "payouts", restricted: boolean, explanation: string) {
    const reason = requiredAdminReason(explanation);
    return database.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE applicationId=${id} FOR UPDATE`;
      const profile = await tx.tipsterProfile.findUnique({ where: { applicationId: id } });
      if (!profile) throw new TipsterError("not-found", "Tipster profile not found.");
      const at = await atFromDatabase(tx), field = control === "publication" ? "publishingDisabledAt" : "payoutsRestrictedAt";
      await tx.tipsterProfile.update({ where: { id: profile.id }, data: { [field]: restricted ? at : null } });
      await audit(tx, profile.accountId, actorId, control === "publication" ? "publication-policy" : "payout-restriction", profile.id,
        { reason, before: !!profile[field], after: restricted }, at);
      return { updated: true };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function eraseSlip(ownerId: string, code: string, reason: string, applicationId?: string) {
    return database.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: { profile: true, publication: true, _count: { select: { purchases: true } } } });
      if (!slip || applicationId && slip.profile.applicationId !== applicationId) throw new TipsterError("not-found", "Slip not found.");
      if (slip._count.purchases) throw new TipsterError("invalid-transition", "This slip has payment records or buyer access to retain.");
      const at = await atFromDatabase(tx);
      if (slip.publication) {
        const fixtureIds = await tx.tipsterSlipSelection.findMany({ where: { slipId: slip.id }, select: { fixtureId: true } });
        if (!fixtureIds.length) throw new TipsterError("invalid-transition", "The published snapshot needs manual review.");
        const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM FootballFixture
          WHERE id IN (${Prisma.join(fixtureIds.map(row => row.fixtureId))}) ORDER BY id FOR UPDATE`);
        const ineligible = await tx.tipsterSlipSelection.count({ where: { slipId: slip.id, OR: [{ kickoffAt: { lte: at } },
          { fixture: { is: { OR: [{ status: { not: "scheduled" } }, { kickoff: null }, { kickoff: { lte: at } },
            { lifecycleState: { is: { OR: [{ actualStartedAt: { not: null } }, { issue: { not: null } }] } } }] } } },
        ] } });
        if (locked.length !== fixtureIds.length || ineligible)
          throw new TipsterError("invalid-transition", "Keep slips with started, changed or settled fixtures in the archive.");
      }
      await audit(tx, slip.profile.accountId, ownerId, "slip-erased", slip.id, { reason, before: slip.status, after: "erased", code }, at);
      if (slip.publication) {
        await tx.tipsterSlipSelection.deleteMany({ where: { slipId: slip.id } });
        await tx.tipsterSlipPublication.delete({ where: { slipId: slip.id } });
      }
      await tx.tipsterSlip.delete({ where: { id: slip.id } });
      return { code, status: "erased" };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function eraseSlips(ownerId: string, scope: "selected" | "all", codes: readonly string[], explanation: string, applicationId?: string) {
    const reason = requiredAdminReason(explanation);
    if (scope === "all" && !applicationId) throw new TipsterError("invalid-transition", "Choose one tipster for all eligible slips.");
    const targets = scope === "selected" ? [...new Set(codes)] : await database.query(async tx =>
      (await tx.tipsterSlip.findMany({ where: { profile: { is: { applicationId: applicationId! } } }, orderBy: { createdAt: "desc" },
        select: { code: true } })).map(slip => slip.code));
    const results = [];
    for (const code of targets) {
      try { results.push(await eraseSlip(ownerId, code, reason, applicationId)); }
      catch (error) { results.push({ code, status: "blocked", message: TipsterError.is(error) ? error.message : "The slip could not be erased." }); }
    }
    return { results };
  }

  async function deleteProfile(ownerId: string, applicationId: string, explanation: string) {
    const reason = requiredAdminReason(explanation);
    return database.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM TipsterApplication WHERE id=${applicationId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE applicationId=${applicationId} FOR UPDATE`;
      const profile = await tx.tipsterProfile.findUnique({ where: { applicationId }, include: { publicIdentity: true,
        _count: { select: { slips: true, ledger: true, payouts: true } } } });
      if (!profile?.publicIdentity) throw new TipsterError("not-found", "Tipster profile not found.");
      if (profile._count.slips || profile._count.ledger || profile._count.payouts)
        throw new TipsterError("invalid-transition", "The profile still has slips, earnings or payouts linked to it.");
      const at = await atFromDatabase(tx), publicId = profile.publicIdentity.publicId;
      await tx.retiredTipsterIdentity.create({ data: { publicId, profileId: profile.id, retiredAt: at } });
      await audit(tx, profile.accountId, ownerId, "profile-erased", profile.id, { publicId, reason, before: "registered", after: "retired" }, at);
      await tx.tipsterPublicIdentity.delete({ where: { profileId: profile.id } });
      await tx.tipsterProfile.delete({ where: { id: profile.id } });
      await tx.tipsterApplication.update({ where: { id: applicationId }, data: { status: "rejected", nickname: null, payoutProvider: null,
        payoutPhone: null, payoutAccountHolder: null, payoutVerifiedAt: null, payoutVerifiedBy: null, decidedAt: at, decidedBy: ownerId, decisionReason: reason } });
      return { erased: true };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function searchFixtures(search: string, limit = 20, fixtureId?: string, requestedReference?: MarketReference | "current") {
    const term = search.trim().slice(0, 80);
    if (!fixtureId && term.length < 2) return [];
    return database.query(async (tx) => {
      const at = new Date(now());
      const fixtures = await tx.footballFixture.findMany({ where: {
        status: "scheduled", kickoff: { gt: at },
        ...(fixtureId ? { id: fixtureId } : { OR: [{ homeTeam: { nameSearch: { contains: term.toLocaleLowerCase("en") } } },
          { awayTeam: { nameSearch: { contains: term.toLocaleLowerCase("en") } } },
          { season: { competition: { nameSearch: { contains: term.toLocaleLowerCase("en") } } } }] }),
      }, orderBy: [{ kickoff: "asc" }, { id: "asc" }], take: Math.min(Math.max(limit, 1), 30), select: {
        id: true, kickoff: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
        season: { select: { competition: { select: { name: true, country: true } } } },
      } });
      const prices = await tipsterQuotes(tx, fixtures.map(fixture => ({ fixtureId: fixture.id, kickoffAt: fixture.kickoff?.getTime() ?? null })), at.getTime());
      let reference = typeof requestedReference === "object" ? requestedReference : undefined;
      if (fixtureId && requestedReference === "current" && fixtures[0]?.kickoff) {
        const cycle = await tx.footballFixture.findUnique({ where: { id: fixtureId },
          select: { activeCycle: { select: { id: true, currentSetId: true, lockedSetId: true, state: true } } } });
        const active = cycle?.activeCycle, revisionId = active?.state === "closed" ? active.lockedSetId : active?.currentSetId;
        if (active && revisionId) reference = { revisionId, cycleId: active.id };
      }
      const estimates = fixtureId && reference && fixtures[0]?.kickoff
        ? (await tipsterForecasts(tx, [{ ...reference, fixtureId, kickoffAt: fixtures[0].kickoff.getTime() }], at.getTime())).get(fixtureId)
        : undefined;
      return fixtures.map((fixture) => ({ id: fixture.id, kickoff: fixture.kickoff?.toISOString() ?? null,
        home: fixture.homeTeam.name ?? "Home team", away: fixture.awayTeam.name ?? "Away team",
        competition: fixture.season.competition.name ?? "Competition",
        country: fixture.season.competition.country,
        prices: tipsterMarketCatalogue.map(({ marketFamily, outcome, line }) => ({ marketFamily, outcome, line,
          odds: prices.get(fixture.id)?.get(marketFamily + ":" + outcome) ?? null,
          ...(estimates?.get(marketFamily + ":" + outcome) ?? { probability: null, confidence: null }) })),
      }));
    });
  }

  async function saveDraft(member: MemberIdentity, input: unknown, id?: string, codeInput?: unknown, administrator = false) {
    const parsed = tipsterDraftSchema.safeParse(input);
    if (!parsed.success) throw new TipsterError("invalid-draft", "Review the fixtures, picks and price.");
    const draft = parsed.data;
    const codes = codeInput === undefined ? undefined : validatedBookingCodes(codeInput);
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), profile = await approvedProfile(tx, member.accountId, false, administrator);
      const settings = await policyFor(tx);
      if (!eligiblePrice(draft.priceUgx, settings)) throw new TipsterError("price-unavailable", "Choose a supported price increment.");
      const { selections } = await fixturesForDraft(tx, draft, at, false, memberCountry(member.phone));
      if (id) await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE id=${id} AND profileId=${profile.id} FOR UPDATE`;
      const saved = id ? await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft" } }) : null;
      if (id && !saved) throw new TipsterError("not-found", "Draft not found.");
      const code = saved?.code ?? slipCode();
      const row = saved ? await tx.tipsterSlip.update({ where: { id: saved.id }, data: { draftJson: draft as unknown as Prisma.InputJsonValue, updatedAt: at } })
        : await tx.tipsterSlip.create({ data: { id: randomUUID(), profileId: profile.id, code, status: "draft", draftJson: draft as unknown as Prisma.InputJsonValue, createdAt: at, updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, saved ? "draft-updated" : "draft-created", row.id, undefined, at);
      if (codes) await writeBookingCodes(tx, row.id, member.accountId, member.accountId, codes, at, true);
      return { id: row.id, code: row.code, priceUgx: draft.priceUgx, updatedAt: row.updatedAt.toISOString(),
        selections: selections.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() })) };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function savePrivateSlip(member: MemberIdentity, input: unknown, id?: string, codeInput?: unknown) {
    if (member.blocked) throw new TipsterError("not-approved", "This account cannot manage private slips.");
    const parsed = tipsterDraftSchema.safeParse({ priceUgx: 0, selections: input });
    if (!parsed.success) throw new TipsterError("invalid-draft", "Review the fixtures and picks.");
    const codes = codeInput === undefined ? undefined : validatedBookingCodes(codeInput);
    return database.transaction(async tx => {
      const at = await atFromDatabase(tx);
      const { selections } = await fixturesForDraft(tx, parsed.data, at, false, memberCountry(member.phone));
      if (id) await tx.$queryRaw`SELECT id FROM MemberPrivateSlip WHERE id=${id} AND accountId=${member.accountId} FOR UPDATE`;
      const saved = id ? await tx.memberPrivateSlip.findFirst({ where: { id, accountId: member.accountId } }) : null;
      if (id && !saved) throw new TipsterError("not-found", "Private slip not found.");
      const row = saved
        ? await tx.memberPrivateSlip.update({ where: { id: saved.id }, data: { draftJson: parsed.data as unknown as Prisma.InputJsonValue, updatedAt: at } })
        : await tx.memberPrivateSlip.create({ data: { id: randomUUID(), accountId: member.accountId,
          draftJson: parsed.data as unknown as Prisma.InputJsonValue, createdAt: at, updatedAt: at } });
      if (codes) await saveSlipBookmakerCodes(tx, { kind: "private", id: row.id }, codes, at, true);
      return { id: row.id, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
        selections: selections.map(selection => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() })),
        codes: await slipBookmakerCodes(tx, { kind: "private", id: row.id }) };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function privateSlips(accountId: string, country?: string | null) {
    return database.query(async tx => {
      const rows = await tx.memberPrivateSlip.findMany({ where: { accountId }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 50,
        select: { id: true, draftJson: true, createdAt: true, updatedAt: true } });
      const at = await atFromDatabase(tx);
      const slips = [];
      for (const row of rows) {
        const parsed = tipsterDraftSchema.safeParse(row.draftJson);
        const codes = await slipBookmakerCodes(tx, { kind: "private", id: row.id });
        let selections: Awaited<ReturnType<typeof fixturesForDraft>>["selections"] = [];
        let unavailable = !parsed.success;
        if (parsed.success) {
          try { selections = (await fixturesForDraft(tx, parsed.data, at, false, country)).selections; }
          catch (error) {
            if (!(error instanceof TipsterError)) throw error;
            unavailable = true;
          }
        }
        slips.push({ id: row.id, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
          selectionCount: parsed.success ? parsed.data.selections.length : 0, selections: selections.map(selection => ({
            ...selection, kickoffAt: selection.kickoffAt.toISOString() })), codes, unavailable });
      }
      return slips;
    });
  }

  async function readPrivateSlip(member: MemberIdentity, id: string) {
    if (member.blocked) throw new TipsterError("not-approved", "This account cannot manage private slips.");
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id)) throw new TipsterError("not-found", "Private slip not found.");
    return database.query(async tx => {
      const row = await tx.memberPrivateSlip.findFirst({ where: { id, accountId: member.accountId },
        select: { id: true, draftJson: true, updatedAt: true } });
      if (!row) throw new TipsterError("not-found", "Private slip not found.");
      const parsed = tipsterDraftSchema.safeParse(row.draftJson);
      if (!parsed.success) throw new TipsterError("invalid-draft", "This private slip cannot be edited.");
      const at = await atFromDatabase(tx);
      const codes = await slipBookmakerCodes(tx, { kind: "private", id: row.id });
      try {
        const { selections } = await fixturesForDraft(tx, parsed.data, at, false, memberCountry(member.phone));
        return { id: row.id, code: null, priceUgx: 0, updatedAt: row.updatedAt.toISOString(),
          selections: selections.map(item => ({ ...item, kickoffAt: item.kickoffAt.toISOString() })), codes };
      } catch (error) {
        if (!(error instanceof TipsterError)) throw error;
        throw new TipsterError("fixture-unavailable", "Some saved fixture details are no longer available; edit is unavailable.");
      }
    });
  }

  async function deletePrivateSlip(member: MemberIdentity, id: string) {
    if (member.blocked) throw new TipsterError("not-approved", "This account cannot manage private slips.");
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id)) throw new TipsterError("not-found", "Private slip not found.");
    return database.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM MemberPrivateSlip WHERE id=${id} AND accountId=${member.accountId} FOR UPDATE`;
      const deleted = await tx.memberPrivateSlip.deleteMany({ where: { id, accountId: member.accountId } });
      if (!deleted.count) throw new TipsterError("not-found", "Private slip not found.");
      return { id, deleted: true };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function readDraft(member: MemberIdentity, id: string, includeForecasts = false, administrator = false) {
    const read = async (tx: Tx) => {
      const profile = await approvedProfile(tx, member.accountId, false, administrator);
      const row = await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft", publication: null },
        select: { id: true, code: true, draftJson: true, updatedAt: true } });
      if (!row) throw new TipsterError("not-found", "Draft not found.");
      const parsed = tipsterDraftSchema.safeParse(row.draftJson);
      if (!parsed.success) throw new TipsterError("invalid-draft", "This draft needs to be reviewed before it can be edited.");
      const at = now();
      const { selections } = await fixturesForDraft(tx, parsed.data, new Date(at), false, memberCountry(member.phone));
      const fixtures = includeForecasts ? await tx.footballFixture.findMany({ where: { id: { in: selections.map(selection => selection.fixtureId) } },
        select: { id: true, kickoff: true, activeCycle: { select: { id: true, state: true, currentSetId: true, lockedSetId: true } } } }) : [];
      const targets = fixtures.flatMap(({ id, kickoff, activeCycle }) => {
        const revisionId = activeCycle?.state === "closed" ? activeCycle.lockedSetId : activeCycle?.currentSetId;
        return kickoff && activeCycle && revisionId ? [{ fixtureId: id, kickoffAt: kickoff.getTime(), revisionId, cycleId: activeCycle.id }] : [];
      });
      const probabilities = await tipsterForecasts(tx, targets, at);
      return { id: row.id, code: row.code, priceUgx: parsed.data.priceUgx, updatedAt: row.updatedAt.toISOString(),
        codes: await slipBookmakerCodes(tx, { kind: "tipster", id: row.id }),
        selections: selections.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString(),
          ...(includeForecasts ? { probability: probabilities.get(selection.fixtureId)?.get(`${selection.marketFamily}:${selection.outcome}`)?.probability ?? null } : {}) })) };
    };
    return administrator ? database.transaction(read) : database.query(read);
  }

  async function countPublishedToday(tx: Tx, profileId: string, at: Date) {
    const day = getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(at.getTime())));
    const [row] = await tx.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM TipsterSlip s
      JOIN TipsterSlipPublication p ON p.slipId=s.id WHERE s.profileId=${profileId} AND p.publishedAt>=${new Date(day.startInclusive)}
      AND p.publishedAt<${new Date(day.endExclusive)}`;
    return Number(row?.count ?? 0n);
  }

  async function publishDraft(member: MemberIdentity, id: string, confirmed: boolean, includeForecasts = false, administrator = false) {
    if (!confirmed) throw new TipsterError("invalid-draft", "Confirm the original picks and price before publishing.");
    return database.transaction(async (tx) => {
      const profile = await approvedProfile(tx, member.accountId, true, administrator), settings = await policyFor(tx, true), at = await atFromDatabase(tx);
      if (profile.publishingDisabledAt && !administrator) throw new TipsterError("not-approved", "New publication is disabled for this tipster.");
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE id=${id} AND profileId=${profile.id} FOR UPDATE`;
      const publishedToday = await countPublishedToday(tx, profile.id, at);
      if (publishedToday >= settings.dailyPublishLimit) throw new TipsterError("daily-limit", "The daily publication limit has been reached.");
      const slip = await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft", publication: null } });
      if (!slip || !record(slip.draftJson)) throw new TipsterError("not-found", "Draft not found.");
      const parsed = tipsterDraftSchema.safeParse(slip.draftJson);
      if (!parsed.success || !eligiblePrice(parsed.data.priceUgx, settings)) throw new TipsterError("invalid-draft", "The draft needs to be reviewed before publishing.");
      const { selections } = await fixturesForDraft(tx, parsed.data, at, true, memberCountry(member.phone));
      const current = includeForecasts ? await tx.footballFixture.findMany({ where: { id: { in: selections.map(selection => selection.fixtureId) } },
        select: { id: true, kickoff: true, activeCycle: { select: { id: true, currentSetId: true, state: true } } } }) : [];
      const probabilities = await tipsterForecasts(tx, current.flatMap(({ id, kickoff, activeCycle }) =>
        kickoff && activeCycle?.state === "open" && activeCycle.currentSetId
          ? [{ fixtureId: id, kickoffAt: +kickoff, revisionId: activeCycle.currentSetId, cycleId: activeCycle.id }] : []), +at);
      const picks = selections.map(selection => ({ ...selection, probability: probabilities.get(selection.fixtureId)
        ?.get(selection.marketFamily + ":" + selection.outcome)?.probability ?? null }));
      const odds = totalTipsterOdds(selections.map((selection) => selection.oddsDecimal));
      const snapshot = { slipCode: slip.code, tipsterCode: publicTipsterId(profile.publicIdentity), nickname: (await tx.tipsterApplication.findUniqueOrThrow({ where: { accountId: member.accountId }, select: { nickname: true } })).nickname,
        priceUgx: parsed.data.priceUgx, totalOdds: odds, selectionCount: selections.length, publishedAt: at.toISOString(),
        selections: picks.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() })) };
      await tx.tipsterSlipPublication.create({ data: { slipId: slip.id, priceUgx: parsed.data.priceUgx,
        totalOdds: odds, selectionCount: selections.length, snapshotJson: snapshot, integrity: hashSnapshot(snapshot), publishedAt: at,
        selections: { create: picks.map((selection, position) => ({ id: randomUUID(), position, fixtureId: selection.fixtureId,
          kickoffAt: selection.kickoffAt, homeTeam: selection.homeTeam, awayTeam: selection.awayTeam, competition: selection.competition,
          marketFamily: selection.marketFamily, outcome: selection.outcome, line: selection.line, oddsDecimal: selection.oddsDecimal,
          probability: selection.probability })) } } });
      await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status: "published", updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, "slip-published", slip.id, { count: selections.length, priceUgx: parsed.data.priceUgx }, at);
      return { code: slip.code, publishedAt: at.toISOString(), totalOdds: odds, selectionCount: selections.length,
        dailyLimit: settings.dailyPublishLimit, publishedToday: publishedToday + 1 };
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  }

  async function builderAccess(accountId: string, administrator = false) {
    const read = async (tx: Tx) => {
      const profile = administrator ? await approvedProfile(tx, accountId, false, true)
        : await tx.tipsterProfile.findUnique({ where: { accountId }, include: { publicIdentity: true } });
      if (!profile?.publicIdentity || !administrator &&
        (await tx.tipsterApplication.findUnique({ where: { accountId }, select: { status: true } }))?.status !== "approved")
        return { role: "private" as const, profile: null };
      const settings = await policyFor(tx), at = await atFromDatabase(tx);
      const publishedToday = await countPublishedToday(tx, profile.id, at);
      return { role: "publisher" as const,
        profile: { id: publicTipsterId(profile.publicIdentity), publishingDisabled: !administrator && !!profile.publishingDisabledAt },
        pricing: { minimumPriceUgx: settings.minimumPriceUgx, maximumPriceUgx: settings.maximumPriceUgx, priceIncrementUgx: settings.priceIncrementUgx },
        allowance: { publishedToday, dailyLimit: settings.dailyPublishLimit } };
    };
    return administrator ? database.transaction(read) : database.query(read);
  }

  function validatedBookingCodes(input: unknown) {
    const parsed = slipBookmakerCodesSchema.safeParse(input);
    if (!parsed.success) throw new TipsterError("invalid-draft", "Enter one valid code per bookmaker.");
    return parsed.data;
  }

  async function writeBookingCodes(tx: Tx, id: string, accountId: string, actorId: string, codes: ReturnType<typeof validatedBookingCodes>,
    at: Date, mayAdd: boolean) {
    const target = { kind: "tipster", id } as const;
    try {
      const changes = await saveSlipBookmakerCodes(tx, target, codes, at, mayAdd);
      if (Object.values(changes).some(changed => changed.length))
        await audit(tx, accountId, actorId, "bookmaker-codes-changed", id, changes, at);
    } catch (error) {
      if (BookmakerError.is(error)) throw new TipsterError("invalid-draft", error.message);
      throw error;
    }
    return { codes: await slipBookmakerCodes(tx, target) };
  }

  async function manageBookmakerCodes(actorId: string, code: string, input: unknown, admin = false) {
    const codes = validatedBookingCodes(input);
    return database.transaction(async tx => {
      if (!admin) await approvedProfile(tx, actorId, true);
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, select: { id: true, status: true,
        profile: { select: { accountId: true } }, publication: { select: { slipId: true } } } });
      if (!slip || !admin && slip.profile.accountId !== actorId) throw new TipsterError("not-found", "Slip not found.");
      const at = await atFromDatabase(tx);
      const upcoming = slip.publication ? await tx.tipsterSlipSelection.count({ where: { slipId: slip.id, kickoffAt: { gt: at },
        fixture: { status: "scheduled", kickoff: { gt: at }, OR: [
          { lifecycleState: null }, { lifecycleState: { is: { actualStartedAt: null, issue: null } } },
        ] },
      } }) : Number(slip.status === "draft");
      return writeBookingCodes(tx, slip.id, slip.profile.accountId, actorId, codes, at, upcoming > 0);
    }, { isolationLevel: "ReadCommitted" });
  }

  async function generateBookingCode(member: MemberIdentity, input: unknown, administrator = false) {
    const parsed = bookingCodeGenerationSchema.safeParse(input);
    if (!parsed.success) throw new TipsterError("invalid-draft", "Review the bookmaker and original slip selections.");
    if (!manageBetCodesApiKey) throw new TipsterError("unavailable", "Booking code generation is not configured.");
    const bookmaker = (await manageBetCodesBookmakers()).find(item => item.key === parsed.data.bookmakerKey);
    if (!bookmaker?.supportsBook) throw new TipsterError("invalid-draft", "This bookmaker cannot create booking codes.");
    if (parsed.data.goalHintSlipId || parsed.data.slipCode || parsed.data.draftId)
      await database.query(tx => approvedProfile(tx, member.accountId, false, administrator));

    let picks: Array<Omit<ManageBetCodesPick, "oddsDecimal"> & { oddsDecimal: string | null }>;
    if (parsed.data.goalHintSlipId) {
      if (!administrator) throw new TipsterError("not-found", "Slip not found.");
      const slip = await database.query(async tx => {
        const [row] = await tx.$queryRaw<{ snapshotJson: unknown; validIntegrity: unknown }[]>`
          SELECT snapshotJson, integrity=SHA2(CAST(snapshotJson AS CHAR),256) AS validIntegrity
          FROM PublishedSlip WHERE id=${parsed.data.goalHintSlipId} LIMIT 1`;
        if (!row) throw new TipsterError("not-found", "Slip not found.");
        try {
          assertHistorySeal(row.validIntegrity);
          return slipSnapshotSchema.parse(historyJson(row.snapshotJson));
        } catch { throw new TipsterError("unavailable", "The published slip is unavailable."); }
      });
      picks = slip.selections.map(selection => ({ fixtureId: selection.fixtureId, kickoffAt: new Date(selection.kickoffAt).toISOString(),
        homeTeam: selection.homeTeam.name ?? "", awayTeam: selection.awayTeam.name ?? "", competition: selection.competition.name ?? "",
        marketFamily: selection.family, outcome: selection.selection, line: null, oddsDecimal: selection.odds }));
    } else if (parsed.data.privateSlipId) {
      picks = await database.query(async tx => {
        const slip = await tx.memberPrivateSlip.findFirst({ where: { id: parsed.data.privateSlipId!, accountId: member.accountId },
          select: { draftJson: true } });
        const inputDraft = slip && tipsterDraftSchema.safeParse(slip.draftJson);
        if (!inputDraft || !inputDraft.success) throw new TipsterError("not-found", "Private slip not found.");
        const { selections } = await fixturesForDraft(tx, inputDraft.data, await atFromDatabase(tx), false);
        return selections.map(selection => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() }));
      });
    } else if (parsed.data.slipCode) {
      const slip = await database.query(tx => tx.tipsterSlip.findUnique({ where: { code: parsed.data.slipCode! }, select: {
        status: true, profile: { select: { accountId: true } },
        publication: { select: { selections: { orderBy: { position: "asc" }, select: {
          fixtureId: true, kickoffAt: true, homeTeam: true, awayTeam: true, competition: true,
          marketFamily: true, outcome: true, line: true, oddsDecimal: true,
        } } } },
      } }));
      if (!slip?.publication || slip.status !== "published" || !administrator && slip.profile.accountId !== member.accountId)
        throw new TipsterError("not-found", "Slip not found.");
      picks = slip.publication.selections.map(selection => ({ fixtureId: selection.fixtureId, kickoffAt: selection.kickoffAt.toISOString(),
        homeTeam: selection.homeTeam, awayTeam: selection.awayTeam, competition: selection.competition,
        marketFamily: selection.marketFamily, outcome: selection.outcome, line: selection.line === null ? null : Number(selection.line),
        oddsDecimal: selection.oddsDecimal?.toString() ?? "" }));
    } else if (parsed.data.draftId) {
      const draftId = parsed.data.draftId!;
      picks = await database.query(async tx => {
        const draft = await tx.tipsterSlip.findFirst({ where: { id: draftId, status: "draft", profile: { accountId: member.accountId } },
          select: { draftJson: true } });
        if (!draft || !record(draft.draftJson)) throw new TipsterError("not-found", "Draft not found.");
        const inputDraft = tipsterDraftSchema.safeParse(draft.draftJson);
        if (!inputDraft.success) throw new TipsterError("invalid-draft", "Review the original slip selections before generating a code.");
        const { selections } = await fixturesForDraft(tx, inputDraft.data, await atFromDatabase(tx), false);
        return selections.map(selection => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() }));
      });
    } else {
      const submitted = parsed.data.picks ?? [];
      const draft = tipsterDraftSchema.safeParse({ priceUgx: 0, selections: submitted.map(({ fixtureId, marketFamily, outcome }) => ({ fixtureId, marketFamily, outcome })) });
      if (!draft.success) throw new TipsterError("invalid-draft", "Review the original slip selections before generating a code.");
      picks = await database.query(async tx => {
        const { selections } = await fixturesForDraft(tx, draft.data, await atFromDatabase(tx), false);
        return selections.map(selection => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() }));
      });
    }
    if (!picks.length || picks.length > 30 || picks.some(item => !item.oddsDecimal || !item.homeTeam.trim() || !item.awayTeam.trim() || !item.competition.trim()))
      throw new TipsterError("invalid-draft", "Every original selection needs match details and a saved decimal price before code generation.");
    const bookablePicks: ManageBetCodesPick[] = picks.map(item => ({ ...item, oddsDecimal: item.oddsDecimal! }));

    const idempotencyKey = `mbc:${createHash("sha256").update(member.accountId).update(":").update(parsed.data.requestId).digest("hex")}`;
    let charged = false;
    if (!administrator) {
      try {
        await database.transaction(async tx => {
          const previous = await tx.walletEntry.findUnique({ where: { requestKey: idempotencyKey }, select: { amountUgx: true } });
          if (previous) {
            const refunded = await tx.walletEntry.findUnique({ where: { requestKey: `${idempotencyKey}:refund` }, select: { id: true } });
            if (refunded || previous.amountUgx !== -1_500) throw new TipsterError("invalid-transition", "Start a new generation request.");
            return;
          }
          const available = await spendableCredit(tx, member.accountId);
          if (available === null) throw new TipsterError("unavailable", "Wallet credit is unavailable.");
          if (available < 1_500) throw new InsufficientCredit(available);
          const at = await atFromDatabase(tx);
          await appendWalletEntry(tx, member.accountId, { kind: "purchase", amountUgx: -1_500, actor: "member", at,
            requestKey: idempotencyKey, note: "Manage Bet Codes booking code" });
        }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
        charged = true;
      } catch (error) {
        if (error instanceof InsufficientCredit) throw new TipsterError("insufficient-credit", "Add UGX 1,500 to your wallet to generate this code.");
        throw error;
      }
    }

    try {
      const booking = await bookManageBetCode({ apiKey: manageBetCodesApiKey, bookmaker, picks: bookablePicks, idempotencyKey });
      return { ...booking, chargeUgx: administrator ? 0 : 1_500 };
    } catch (error) {
      if (charged) await database.transaction(async tx => {
        const refundKey = `${idempotencyKey}:refund`;
        if (await tx.walletEntry.findUnique({ where: { requestKey: refundKey }, select: { id: true } })) return;
        const at = await atFromDatabase(tx);
        await appendWalletEntry(tx, member.accountId, { kind: "reversal", amountUgx: 1_500, actor: "system", at,
          requestKey: refundKey, note: "Refunded failed booking code generation" });
      }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
      if (TipsterError.is(error)) throw error;
      throw new TipsterError("booking-failed", error instanceof Error ? error.message : "Booking code generation failed.");
    }
  }

  async function searchBookmakers(accountId: string, search: string, administrator = false) {
    const read = async (tx: Tx) => {
      await approvedProfile(tx, accountId, false, administrator);
      return bookmakerOptions(tx, search);
    };
    return administrator ? database.transaction(read) : database.query(read);
  }

  async function hasPublicId(id: string) {
    return database.query(async tx => {
      const identity = await tx.tipsterPublicIdentity.findUnique({ where: { publicId: id },
        select: { profile: { select: { application: { select: { status: true } } } } } });
      return identity?.profile.application.status === "approved";
    });
  }

  async function publicFeed({ search = "", sort = "live-first", limit = tipsterFeedPageSize, cursor, from, to, start, end, status = "all", filters: input = {},
    accountId = null, signedIn = false, admin = false, allDates = false, wonFirst = false }:
    { search?: string; sort?: string; limit?: number; cursor?: string; from?: string; to?: string; start?: string; end?: string; status?: string; filters?: unknown;
      accountId?: string | null; signedIn?: boolean; admin?: boolean; allDates?: boolean; wonFirst?: boolean } = {}) {
    const at = now();
    let window: InstantWindow | null;
    try {
      if (start !== undefined || end !== undefined) {
        if (!start || !end) throw new RangeError("Both kickoff bounds are required.");
        window = slipKickoffIntervalRange({ from: start, to: end }).window;
      } else window = performanceWindow(from, to);
    } catch (error) {
      if (error instanceof TipsterError) throw error;
      throw new TipsterError("invalid-filter", "Choose a valid kickoff date and time range.");
    }
    const today = getReportingDate(utcInstantFromEpochMilliseconds(at));
    const rolling = !window && !allDates ? getReportingDayBounds(today) : null;
    const parsed = tipsterFiltersSchema.safeParse(input);
    if (!Number.isInteger(limit) || limit < 1 || limit > 120 || !parsed.success || !tipsterFeedSorts.some(value => value === sort) || !tipsterFeedStatuses.some(value => value === status)
      || cursor && !/^TS[A-F0-9]{16}\.[a-f0-9]{64}$/u.test(cursor))
      throw new TipsterError("invalid-filter", "Review the slip filters and try again.");
    const filters = parsed.data;
    const searchTerm = search.trim().slice(0, 100).toLocaleLowerCase("en");
    const identityTerm = filters.identity?.toLocaleLowerCase("en");
    const hasLocationFilters = !!(filters.countries?.length || filters.leagues?.length || filters.league || filters.team);
    const hasMatchFilters = !!(hasLocationFilters || filters.bookmaker || filters.bookmakers?.length || filters.codes);
    const joinedSince = filters.joinedSince ? new Date(filters.joinedSince.length === 10
      ? getReportingDayBounds(parseReportingDate(filters.joinedSince)).startInclusive
      : dateTimeIntervalRange({ from: filters.joinedSince, to: filters.joinedSince }, publicPolicy.reportingTimeZone).window.startInclusive) : undefined;
    const joinedEnd = filters.joinedUntil ? dateTimeIntervalRange({ from: filters.joinedUntil, to: filters.joinedUntil },
      publicPolicy.reportingTimeZone).window.endExclusive - 1 : at;
    const membershipCutoff = new Date(Math.min(joinedEnd, at - (filters.membershipDays ?? 0) * 86_400_000));
    const like = (value: string, term: string | undefined) => !term || value.toLocaleLowerCase("en").includes(term.toLocaleLowerCase("en"));
    const publication: Prisma.TipsterSlipPublicationWhereInput = {
      publishedAt: { lte: new Date(at) },
      ...(window && { selections: { some: { OR: [
        { fixture: { kickoff: { gte: new Date(window.startInclusive), lt: new Date(window.endExclusive) } } },
        { fixture: { kickoff: null }, kickoffAt: { gte: new Date(window.startInclusive), lt: new Date(window.endExclusive) } },
      ] } } }),
      priceUgx: { ...(filters.pricing === "free" ? { equals: 0 } : filters.pricing === "paid" ? { gt: 0 } : {}),
        ...(filters.priceMin !== undefined && { gte: filters.priceMin }), ...(filters.priceMax !== undefined && { lte: filters.priceMax }) },
      selectionCount: { ...(filters.matchesMin !== undefined && { gte: filters.matchesMin }),
        ...(filters.matchesMax !== undefined && { lte: filters.matchesMax }) },
    };
    return database.transaction(async tx => {
      const settings = await policyFor(tx);
      const rules = filters.oddsBands?.length ? await activeWorkerSettings(tx) : undefined;
      const rows = await tx.tipsterSlip.findMany({ where: { status: "published", publication: { is: publication },
        profile: { is: { publishingDisabledAt: null, application: { is: { status: "approved" } },
          createdAt: { ...(joinedSince && { gte: joinedSince }), ...(membershipCutoff && { lte: membershipCutoff }) } } } },
        orderBy: [{ publication: { publishedAt: "desc" } }, { code: "desc" }], select: { id: true, code: true, createdAt: true, profileId: true,
          profile: { select: { accountId: true, createdAt: true, publicIdentity: { select: { publicId: true } },
            application: { select: { nickname: true } } } },
          publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } },
          purchases: { where: { accountId: accountId ?? "unavailable", status: { in: ["confirmed", "pending"] } },
            select: { status: true } },
        } });
      const candidates = rows.flatMap(row => {
        if (!row.publication || !row.profile.publicIdentity) return [];
        const tipsterCode = publicTipsterId(row.profile.publicIdentity), tipsterNickname = row.profile.application.nickname ?? "Tipster";
        if (identityTerm && tipsterCode.toLocaleLowerCase("en") !== identityTerm && !like(tipsterNickname, identityTerm)) return [];
        const own = !!accountId && row.profile.accountId === accountId;
        const purchased = row.purchases.some(({ status }) => status === "confirmed");
        const paymentStatus = purchased ? "confirmed" : row.purchases.some(({ status }) => status === "pending") ? "pending" : null;
        const visible = admin || tipsterSlipVisible({ priceUgx: row.publication.priceUgx, owner: own, purchased,
          freeAccessPolicy: settings.freeAccessPolicy, signedInMember: signedIn });
        if (filters.access === "purchased" && !purchased || filters.access === "not-purchased" && (!signedIn || purchased || own)) return [];
        return [{ row, publication: row.publication, tipsterCode, tipsterNickname, own, purchased, paymentStatus, visible }];
      });
      const performance = await profilePerformance(tx, [...new Set(candidates.map(({ row }) => row.profileId))], at);
      const cards: Array<{ code: string; tipsterNickname: string; tipsterCode: string; joinedAt: string; publishedAt: string; kickoffAt: number | null;
        priceUgx: number; totalOdds: number | null; averageProbability: number | null; selectionCount: number; status: string;
        performance: { published: number; won: number; settledCount: number; winRate: number | null; rating: number | null };
        locked: boolean; purchaseRequired: boolean; paymentStatus: string | null; own: boolean; shareable: boolean;
        displayStatus: string; canManageCodes: boolean; codeCount: number | null }> = [];
      const ranks = new Map<string, ReturnType<typeof slipProgress> & { id: string }>();
      const leagues = new Map<string, { id: string; name: string; country: string | null; logoUrl: null; fixtures: number }>();
      const totals = { total: 0, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0 };
      for (let offset = 0; offset < candidates.length; offset += 200) {
        const batch = candidates.slice(offset, offset + 200);
        const ids = batch.map(({ row }) => row.id), settlement = await pendingAndSettled(tx, ids, at);
        const accessible = batch.map(candidate => ({ ...candidate,
          visible: candidate.visible || settlement.get(candidate.row.id)!.status !== "pending" }))
          .filter(({ visible }) => (!hasMatchFilters || visible) && (filters.access !== "unlocked" || visible));
        const entitledIds = accessible.filter(({ visible }) => visible).map(({ row }) => row.id);
        const [probabilityRows, matchRows, codeRows] = await Promise.all([
          tx.tipsterSlipSelection.findMany({ where: { slipId: { in: ids } }, select: { slipId: true, probability: true } }),
          entitledIds.length ? tx.tipsterSlipSelection.findMany({
            where: { slipId: { in: entitledIds } }, select: { slipId: true, competition: true, homeTeam: true, awayTeam: true,
              fixtureId: true, kickoffAt: true, marketFamily: true, outcome: true, oddsDecimal: true,
              fixture: { select: { season: { select: { competition: { select: { id: true, country: true } } } } } } },
          }) : [],
          entitledIds.length ? tx.tipsterSlipBookmakerCode.findMany({ where: { slipId: { in: entitledIds } }, select: { slipId: true, bookmakerId: true } }) : [],
        ]);
        const eligible = accessible.filter(({ row }) => {
          const state = settlement.get(row.id)!;
          return (!window || firstKickoffInWindow(state.kickoffAt, window))
            && (!rolling || inTodaySlips(row.createdAt.getTime(), state.status, rolling));
        });
        const eligibleIds = new Set(eligible.map(({ row }) => row.id));
        const probabilities = groupBySlip(probabilityRows);
        const matches = groupBySlip(matchRows);
        const odds = await resolvedTipsterOdds(tx, matchRows, at);
        for (const match of matchRows) {
          if (!eligibleIds.has(match.slipId)) continue;
          const { id, country } = match.fixture.season.competition;
          const league = leagues.get(id);
          if (league) league.fixtures++;
          else leagues.set(id, { id, country, name: match.competition, logoUrl: null, fixtures: 1 });
        }
        const codes = groupBySlip(codeRows);
        for (const { row, publication: pub, tipsterCode, tipsterNickname, own, purchased, paymentStatus, visible } of eligible) {
          const person = performance.get(row.profileId)!;
          const averageProbability = averageTipsterProbability((probabilities.get(row.id) ?? []).map(({ probability }) => probability === null ? null : Number(probability)));
          if (!withinTipsterBounds(person.rating, filters.ratingMin, filters.ratingMax)
            || !withinTipsterBounds(person.winRate, filters.winRateMin, filters.winRateMax)
            || person.settledCount < (filters.settledMin ?? 0)
            || !withinAverageProbability(averageProbability, filters.probabilityMin, filters.probabilityMax)) continue;
          const slipMatches = matches.get(row.id) ?? [], slipCodes = codes.get(row.id) ?? [];
          if (hasLocationFilters && !slipMatches.some(match => {
            const { id, country } = match.fixture.season.competition;
            return (!filters.countries?.length || country && filters.countries.includes(country))
              && (!filters.leagues?.length || filters.leagues.includes(id)) && like(match.competition, filters.league)
              && (like(match.homeTeam, filters.team) || like(match.awayTeam, filters.team));
          })) continue;
          if (filters.bookmaker && !slipCodes.some(code => code.bookmakerId === filters.bookmaker)
            || filters.bookmakers?.length && !slipCodes.some(code => filters.bookmakers!.includes(code.bookmakerId))
            || filters.codes && (filters.codes === "available") !== (slipCodes.length > 0)) continue;
          const { status: outcome, progress, kickoffAt } = settlement.get(row.id)!;
          if (ranks.has(row.code)) continue;
          ranks.set(row.code, { ...progress, id: row.code });
          const totalOdds = odds.total(pub.totalOdds, slipMatches, pub.selectionCount);
          if (!withinTipsterBounds(totalOdds, filters.oddsMin, filters.oddsMax)) continue;
          if (filters.oddsBands?.length && (totalOdds === null || !filters.oddsBands.some(id => {
            if (rules) {
              const rule = rules.settings.bands.find(item => item.id === id);
              const [whole, fraction = ""] = String(totalOdds).split(".");
              return !!rule && inWorkerBand(rule, BigInt(whole + fraction), 10n ** BigInt(fraction.length));
            }
            const band = bestSlipsBrowseBands.find(item => item.id === id)!;
            return totalOdds >= band.minimumTotal / 100 && (band.maximumTotal === null || totalOdds < band.maximumTotal / 100);
          }))) continue;
          if (searchTerm && ![row.code, tipsterNickname, tipsterCode, outcome, totalOdds === null ? "" : displayMarketOddsPrice(String(totalOdds))].some(value => like(value, searchTerm))
            && !slipMatches.some(match => [match.competition, match.fixture.season.competition.country ?? "", match.homeTeam, match.awayTeam].some(value => like(value, searchTerm)))) continue;
          totals.total++;
          totals[outcome]++;
          if (status !== "all" && status !== outcome) continue;
          if (status === "all" && outcome === "pending" && isPostponedOrDelayedOnlyPendingSlip(settlement.get(row.id)!.fixtures, at)) continue;
          cards.push({ code: row.code, tipsterNickname, tipsterCode, joinedAt: row.profile.createdAt.toISOString(), publishedAt: pub.publishedAt.toISOString(), kickoffAt,
            priceUgx: pub.priceUgx, totalOdds, averageProbability, selectionCount: pub.selectionCount, status: outcome, performance: person,
            locked: !visible, purchaseRequired: pub.priceUgx > 0 && !purchased && !own && !admin,
            paymentStatus, own, shareable: true, displayStatus: progress.status, canManageCodes: own || admin, codeCount: visible ? slipCodes.length : null });
        }
      }
      const statusPriority = (slip: typeof cards[number]) => {
        if (slip.status === "won") return wonFirst ? 0 : 2;
        if (slip.status === "lost" || slip.status === "void" || slip.status === "cancelled") return 3;
        if (slip.displayStatus === "in-progress") return wonFirst ? 1 : 0;
        return wonFirst ? 2 : 1;
      };
      cards.sort((left, right) => statusPriority(left) - statusPriority(right)
        || (sort === "live-first" ? (right.performance.rating ?? -1) - (left.performance.rating ?? -1)
        || (right.performance.winRate ?? -1) - (left.performance.winRate ?? -1)
        || compareSlipProgress(ranks.get(left.code)!, ranks.get(right.code)!)
        : (sort === "price-low" ? left.priceUgx - right.priceUgx
        : sort === "highest-odds" ? (right.totalOdds ?? -1) - (left.totalOdds ?? -1)
          : sort === "win-rate" ? (right.performance.winRate ?? -1) - (left.performance.winRate ?? -1) : 0))
        || right.publishedAt.localeCompare(left.publishedAt) || right.code.localeCompare(left.code));
      const version = hashSnapshot({ sort, status, filters, from: window?.startInclusive ?? null, to: window?.endExclusive ?? null, searchTerm,
        viewer: accountId, wonFirst, rolling: rolling?.startInclusive, codes: cards.map(({ code, status }) => [code, status]) });
      const position = cursor ? cards.findIndex(({ code }) => code + "." + version === cursor) : -1;
      if (cursor && position < 0) throw new TipsterError("invalid-transition", "The slip list changed. Reload the first page.");
      const slips = cards.slice(position + 1, position + 1 + limit);
      return { slips, today, leagues: [...leagues.values()], statistics: totals, nextCursor: position + 1 + slips.length < cards.length ? slips.at(-1)!.code + "." + version : null };
    }, { isolationLevel: "RepeatableRead", timeout: 20_000 });
  }

  async function readSlip(code: string, accountId: string | null, visitorEligible = false, admin = false, summary = false) {
    return database.transaction(async (tx) => {
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, select: {
        id: true, code: true, profileId: true, status: true, moderatedAt: true,
        profile: { select: { accountId: true, createdAt: true, publishingDisabledAt: true,
          publicIdentity: { select: { publicId: true } }, application: { select: { status: true, nickname: true } } } },
        publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } },
      } });
      if (!slip?.publication) throw new TipsterError("not-found", "Slip not found.");
      const settings = await policyFor(tx);
      const purchases = accountId ? await tx.tipsterSlipPurchase.findMany({ where: { slipId: slip.id, accountId, status: { in: ["confirmed", "pending"] } },
        select: { status: true } }) : [];
      const owned = purchases.some(purchase => purchase.status === "confirmed");
      const own = !!accountId && slip.profile.accountId === accountId;
      const publicSlip = slip.status === "published" && slip.publication.publishedAt.getTime() <= now() && slip.profile.application.status === "approved" && !slip.profile.publishingDisabledAt;
      if (!publicSlip && (summary || !owned && !own && !admin)) throw new TipsterError("not-found", "Slip not found.");
      const settlement = await pendingAndSettled(tx, [slip.id], now());
      const settled = settlement.get(slip.id)?.status;
      const visible = tipsterSlipVisible({ priceUgx: slip.publication.priceUgx, owner: own || admin, purchased: owned,
        freeAccessPolicy: settings.freeAccessPolicy, signedInMember: visitorEligible }) || settled !== undefined && settled !== "pending";
      const selections = visible && !summary ? await tx.tipsterSlipSelection.findMany({ where: { slipId: slip.id }, orderBy: { position: "asc" }, select: {
        fixtureId: true, kickoffAt: true, homeTeam: true, awayTeam: true, competition: true, marketFamily: true, outcome: true, line: true, oddsDecimal: true, probability: true,
        fixture: { select: { status: true, kickoff: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
          regulationEvidenceRef: true, resultState: { select: { resultId: true } }, lifecycleState: { select: { issue: true } },
          homeTeam: { select: { logoUrl: true } }, awayTeam: { select: { logoUrl: true } },
          season: { select: { competition: { select: { country: true, logoUrl: true, countryFlagUrl: true } } } } } },
      } }) : [];
      const oddsRows = visible && summary && slip.publication.totalOdds === null
        ? await tx.tipsterSlipSelection.findMany({ where: { slipId: slip.id },
          select: { fixtureId: true, kickoffAt: true, marketFamily: true, outcome: true, oddsDecimal: true } })
        : selections;
      const odds = await resolvedTipsterOdds(tx, oddsRows, now());
      const [performance, codes, probabilities, codeCount, liveResults] = await Promise.all([
        profilePerformance(tx, [slip.profileId], now()),
        visible && !summary ? slipBookmakerCodes(tx, { kind: "tipster", id: slip.id }) : null,
        visible && !summary ? selections : tx.tipsterSlipSelection.findMany({ where: { slipId: slip.id }, select: { probability: true } }),
        visible && summary ? tx.tipsterSlipBookmakerCode.count({ where: { slipId: slip.id } }) : null,
        readFixtureResults(tx, selections.flatMap(({ fixture }) => fixture.status === "live" && fixture.resultState?.resultId ? [fixture.resultState.resultId] : [])),
      ]);
      return projectTipsterSlip({ code: slip.code, tipsterNickname: slip.profile.application.nickname ?? "Tipster", tipsterCode: publicTipsterId(slip.profile.publicIdentity),
        status: settlement.get(slip.id)?.status ?? "pending", publishedAt: slip.publication.publishedAt.toISOString(), priceUgx: slip.publication.priceUgx,
        totalOdds: odds.total(slip.publication.totalOdds, oddsRows, slip.publication.selectionCount), selectionCount: slip.publication.selectionCount,
        joinedAt: slip.profile.createdAt.toISOString(), performance: performance.get(slip.profileId)!,
        averageProbability: averageTipsterProbability(probabilities.map(({ probability }) => probability === null ? null : Number(probability))),
        codes, codeCount: codeCount ?? codes?.length ?? null, own, shareable: publicSlip, kickoffAt: settlement.get(slip.id)?.kickoffAt ?? null, displayStatus: settlement.get(slip.id)?.progress.status, canManageCodes: own || admin,
        locked: !visible, purchaseRequired: publicSlip && slip.publication.priceUgx > 0 && !owned && !own && !admin,
        paymentStatus: owned ? "confirmed" : purchases.some(purchase => purchase.status === "pending") ? "pending" : null,
      }, selections.map((selection) => {
        const { fixture, ...snapshot } = selection;
        const result = liveResults.get(fixture.resultState?.resultId ?? "");
        const goals = result?.status === "live" && result.fixtureId === selection.fixtureId && result.observedAt <= now()
          && fixtureResultMatchesCanonical(fixture, result, fixture.lifecycleState?.issue ?? null) ? result.reportedGoals : null;
        return { ...snapshot, kickoffAt: (fixture.kickoff ?? snapshot.kickoffAt).toISOString(), line: snapshot.line === null ? null : Number(snapshot.line),
          oddsDecimal: odds.price(selection),
          probability: snapshot.probability === null ? null : Number(snapshot.probability),
          homeTeamLogoUrl: fixture.homeTeam.logoUrl, awayTeamLogoUrl: fixture.awayTeam.logoUrl,
          competitionLogoUrl: fixture.season.competition.logoUrl, competitionCountry: fixture.season.competition.country,
          competitionCountryFlagUrl: fixture.season.competition.countryFlagUrl, fixtureStatus: fixture.status,
          liveClock: goals && result ? liveClockFromProvider(result.providerStatus, result.elapsedMinutes, result.stoppageMinutes, result.observedAt) : null,
          score: goals && goals.home !== null && goals.away !== null ? { home: goals.home, away: goals.away }
            : isPlayedFinalStatus(resultStatus.parse(fixture.status)) && fixture.regulationVerifiedAt && fixture.regulationHome !== null && fixture.regulationAway !== null
              ? { home: fixture.regulationHome, away: fixture.regulationAway } : null,
          selectionResult: settlement.get(slip.id)?.selections.get(snapshot.fixtureId) ?? "pending" };
      }), visible && !summary);
    }, { isolationLevel: "RepeatableRead" });
  }

  async function slipProviders(email: string | null) {
    const settings = (await settingsServiceFor(database).currentFresh()).settings;
    const support = !!settings && hasPublicPhoneSupport(settings, "UG");
    return { routes: settings?.paymentRoutes ?? [], shulekeeper: !!shulekeeper?.checkoutReady && (shulekeeper.mode !== "live" || support), sms: !!checkout?.smsReady(),
      flutterwave: !!email && !!flutterwave?.checkoutReady && (flutterwave.mode !== "live" || support),
      ...(flutterwave?.markets && { config: flutterwave.markets }) };
  }

  // Publication, seller balances and payout instructions are still exclusively UGX.
  async function paymentOptions(member: MemberIdentity) {
    const country = memberCountry(member.phone);
    return payerOptions(country === "UG" ? country : null, await slipProviders(validBusinessReceiptEmail(await receiptEmail?.().catch(() => null))));
  }

  function resumableLink(row: { checkoutUrl: string | null; status: string; createdAt: Date; checkoutProvider: string }) {
    return flutterwave && row.checkoutProvider === "flutterwave" && row.status === "pending" && row.checkoutUrl
      && now() < +row.createdAt + flutterwaveSessionMinutes * 60_000 && validFlutterwaveCheckoutUrl(row.checkoutUrl, flutterwave.mode)
      ? row.checkoutUrl : null;
  }

  async function purchaseSlip(member: MemberIdentity, input: { code: unknown; requestKey: unknown; payerRoute: unknown;
    challengeId?: unknown; otp?: unknown; confirmed: boolean; origin: string | null }) {
    const code = typeof input.code === "string" && /^[A-Z0-9]{6,24}$/u.test(input.code) ? input.code : null;
    const requestKey = flutterwaveReference.safeParse(input.requestKey);
    const parsed = checkoutPayerRoute.safeParse(input.payerRoute);
    if (!code || !requestKey.success || input.confirmed !== true || !parsed.success)
      throw new TipsterError("invalid-draft", "Review the slip, phone choice and purchase confirmation.");
    const route = parsed.data;
    const email = route === "card" ? validBusinessReceiptEmail(await receiptEmail?.()) : null;
    const providers = await slipProviders(email);
    const attempt = await database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), account = await lockMemberAccount(tx, member.accountId);
      const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
      if (!account || account.blockedAt || account.erasedAt || !session || session.accountId !== account.id || !session.authenticatedAt
        || session.passwordResetAt || session.expiresAt <= at || member.administrator) throw new TipsterError("not-entitled", "Sign in again before buying this slip.");
      const country = memberCountry(account.phone);
      const locked = await lockSettings(tx, "checkout", at);
      const provider = paymentProvider(country, route, { ...providers, routes: locked.paymentRoutes });
      if (!account.phone || country !== "UG" || !provider || provider === "flutterwave" && (!input.origin || !config))
        throw new TipsterError("unavailable", "This UGX slip is unavailable for your registered number or payment method.");
      const existingKey = await tx.tipsterSlipPurchase.findUnique({ where: { requestKey: requestKey.data } });
      if (existingKey) {
        if (existingKey.accountId !== account.id || existingKey.payerRoute !== route || existingKey.slipId !== (await tx.tipsterSlip.findUnique({ where: { code }, select: { id: true } }))?.id)
          throw new TipsterError("invalid-transition", "This purchase request has already been used.");
        return { row: existingKey, reuse: true };
      }
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code = ${code} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: {
        publication: true, profile: { select: { accountId: true, publishingDisabledAt: true, application: { select: { status: true } } } },
      } });
      if (!slip?.publication || slip.status !== "published" || slip.profile.publishingDisabledAt || slip.profile.application.status !== "approved")
        throw new TipsterError("not-found", "This slip is no longer available for purchase.");
      if (slip.profile.accountId === account.id) throw new TipsterError("invalid-transition", "Tipsters do not need to buy their own slips.");
      if (slip.publication.priceUgx <= 0) throw new TipsterError("invalid-transition", "This slip is free to open.");
      const confirmed = await tx.tipsterSlipPurchase.findFirst({ where: { accountId: account.id, slipId: slip.id, status: "confirmed" }, select: { id: true } });
      if (confirmed) return { row: await tx.tipsterSlipPurchase.findUniqueOrThrow({ where: { id: confirmed.id } }), reuse: true };
      const phone = route === "alternate" ? await checkout?.verifySlipCode(tx, account, member, requestKey.data, slip.id, slip.publication.priceUgx,
        { challengeId: input.challengeId, code: input.otp }, at) : account.phone;
      if (!phone) return null; // Commit any failed verification attempt.
      const lease = randomUUID(), id = randomUUID();
      const row = await tx.tipsterSlipPurchase.create({ data: { id, accountId: account.id, slipId: slip.id, amountUgx: slip.publication.priceUgx,
        checkoutProvider: provider, merchantId: provider === "flutterwave" ? flutterwave!.markets!.merchantId : null,
        status: "pending", payerRoute: route, payerPhone: phone, requestKey: requestKey.data, checkoutLease: lease,
        checkoutLeaseUntil: new Date(at.getTime() + 15 * 60_000), termsVersion: termsNotice.reviewedOn, acceptedAt: at, createdAt: at } });
      return { row, reuse: false };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });

    if (!attempt) throw new TipsterError("invalid-draft", "The SMS code is invalid or expired.");
    if (attempt.row.status === "confirmed") return { id: attempt.row.id, status: "confirmed", checkoutUrl: null };
    if (attempt.reuse) return { id: attempt.row.id, status: attempt.row.status, checkoutUrl: resumableLink(attempt.row) };
    const lease = attempt.row.checkoutLease;
    if (!lease) return { id: attempt.row.id, status: attempt.row.status, checkoutUrl: resumableLink(attempt.row) };
    const phone = attempt.row.payerPhone;
    if (attempt.row.checkoutProvider === "shulekeeper") {
      let accepted: string | null = null;
      try {
        const response = await shulekeeper!.client.create({ reference: attempt.row.id, amountUgx: attempt.row.amountUgx, phone });
        if (shulekeeperTransactionId.safeParse(response).success) accepted = response;
      } catch { /* The signed callback remains authoritative after a timeout. */ }
      if (accepted) await database.transaction(tx => tx.tipsterSlipPurchase.updateMany({
        where: { id: attempt.row.id, checkoutLease: lease, status: "pending", providerTransactionId: null },
        data: { providerTransactionId: accepted, checkoutLease: null, checkoutLeaseUntil: null } }));
      return { id: attempt.row.id, status: "pending", checkoutUrl: null };
    }
    if (!email || !flutterwave || !input.origin || !config) throw new TipsterError("unavailable", "Checkout is unavailable.");
    let checkoutUrl: string | null;
    try {
      checkoutUrl = await flutterwave.client.create({ country: attempt.row.country, payerRoute: route,
        reference: attempt.row.id, amountUgx: attempt.row.amountUgx, email, phone,
        redirectUrl: flutterwaveReturnUrl(input.origin, attempt.row.id, `/en/slips?source=tipster&slip=${code}`, config.key) });
      if (!checkoutUrl || !validFlutterwaveCheckoutUrl(checkoutUrl, flutterwave.mode)) throw new Error("Invalid provider checkout URL.");
    } catch (error) {
      if (error instanceof FlutterwaveStartRefused) await database.transaction((tx) => tx.tipsterSlipPurchase.updateMany({
        where: { id: attempt.row.id, checkoutLease: lease, status: "pending" }, data: { status: "failed", checkoutLease: null, checkoutLeaseUntil: null } }));
      throw new TipsterError("unavailable", "Flutterwave could not open this payment. Check its status before trying again.");
    }
    await database.transaction((tx) => tx.tipsterSlipPurchase.updateMany({ where: { id: attempt.row.id, checkoutLease: lease, status: "pending" },
      data: { checkoutUrl, checkoutLease: null, checkoutLeaseUntil: null } }));
    return { id: attempt.row.id, status: "pending", checkoutUrl };
  }

  async function reconcileFlutterwave(reference: string, transactionId?: string) {
    if (!flutterwave || !flutterwaveReference.safeParse(reference).success) return null;
    const candidate = await database.query((tx) => tx.tipsterSlipPurchase.findUnique({ where: { id: reference }, include: { slip: { select: { code: true, profileId: true } } } }));
    if (!candidate || candidate.checkoutProvider !== "flutterwave") return null;
    const view = { requestId: candidate.id, status: candidate.status, tipsterSlipCode: candidate.slip.code };
    if (["refunded", "failed"].includes(candidate.status)) return view;
    const lookup = await flutterwave.client.lookup(reference, transactionId);
    if (lookup.kind !== "found") return view;
    const verified = lookup.transaction, state = verified.status.toLowerCase();
    if (!matchesFlutterwaveIntent(candidate, verified) || candidate.providerTransactionId && candidate.providerTransactionId !== verified.id
      || verified.reference !== candidate.id || !flutterwaveTransactionId.safeParse(verified.id).success || transactionId && verified.id !== transactionId) return view;
    if (verified.amountUgx !== candidate.amountUgx) return view;
    if (candidate.status === "pending" && ["failed", "cancelled", "canceled"].includes(state)) {
      await database.transaction(async (tx) => {
        await lockMemberAccount(tx, candidate.accountId);
        await tx.tipsterSlipPurchase.updateMany({ where: { id: candidate.id, status: "pending" }, data: { status: "failed", providerTransactionId: verified.id } });
      });
      return { ...view, status: "failed" };
    }
    const amountMatches = verified.currency === "UGX" && verified.amountUgx === candidate.amountUgx
      && (!candidate.merchantId && verified.chargedAmountUgx === undefined || verified.chargedAmountUgx === candidate.amountUgx);
    if (candidate.status === "confirmed" && ["reversed", "refunded"].includes(state) && amountMatches) {
      return database.transaction(async (tx) => {
        const at = await atFromDatabase(tx);
        await lockMemberAccount(tx, candidate.accountId);
        const row = await tx.tipsterSlipPurchase.findUnique({ where: { id: candidate.id }, include: { slip: { include: { profile: true } } } });
        if (!row || row.status !== "confirmed") return { ...view, status: row?.status ?? candidate.status };
        await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${row.slip.profileId} FOR UPDATE`;
        const alreadyReversed = await tx.tipsterPlatformLedgerEntry.findUnique({ where: { providerRef: `${row.id}:reversal` }, select: { id: true } });
        if (alreadyReversed) return { ...view, status: "refunded" };
        const sale = await tx.tipsterLedgerEntry.findUnique({ where: { profileId_kind_providerRef: {
          profileId: row.slip.profileId, kind: "sale", providerRef: row.id } }, select: { amountUgx: true } });
        const platformSale = await tx.tipsterPlatformLedgerEntry.findUnique({ where: { providerRef: `${row.id}:sale` }, select: { grossShareUgx: true } });
        let remaining = sale?.amountUgx ?? 0;
        const balances = await tx.tipsterLedgerEntry.groupBy({ by: ["bucket"], where: { purchaseId: row.id, bucket: { in: ["pending", "available"] } },
          _sum: { amountUgx: true } });
        const pending = Math.max(0, balances.find((item) => item.bucket === "pending")?._sum.amountUgx ?? 0);
        const available = Math.max(0, balances.find((item) => item.bucket === "available")?._sum.amountUgx ?? 0);
        const pendingReverse = Math.min(remaining, pending); remaining -= pendingReverse;
        const availableReverse = Math.min(remaining, available); remaining -= availableReverse;
        const postPayoutDebt = remaining;
        if (pendingReverse) await tx.tipsterLedgerEntry.create({ data: { id: randomUUID(), profileId: row.slip.profileId, purchaseId: row.id,
          kind: "reversal", bucket: "pending", amountUgx: -pendingReverse, feeUgx: 0, providerRef: `${row.id}:reversal:pending`, createdAt: at } });
        if (availableReverse) await tx.tipsterLedgerEntry.create({ data: { id: randomUUID(), profileId: row.slip.profileId, purchaseId: row.id,
          kind: "reversal", bucket: "available", amountUgx: -availableReverse, feeUgx: 0, providerRef: `${row.id}:reversal:available`, createdAt: at } });
        if (postPayoutDebt) await tx.tipsterLedgerEntry.create({ data: { id: randomUUID(), profileId: row.slip.profileId, purchaseId: row.id,
          kind: "reversal", bucket: "pending", amountUgx: -postPayoutDebt, feeUgx: 0, providerRef: `${row.id}:reversal:recovery`, createdAt: at } });
        if (platformSale) await tx.tipsterPlatformLedgerEntry.create({ data: { id: randomUUID(), purchaseId: row.id, kind: "reversal",
          grossShareUgx: -platformSale.grossShareUgx, providerFeeUgx: null, netUgx: null, providerRef: `${row.id}:reversal`, createdAt: at } });
        await tx.tipsterSlipPurchase.update({ where: { id: row.id }, data: { status: "refunded" } });
        await audit(tx, row.accountId, null, "purchase-reversed", row.id, { transactionId: verified.id, postPayoutRecoveryUgx: postPayoutDebt }, at);
        return { ...view, status: "refunded" };
      }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
    }
    if (candidate.status === "confirmed") return view;
    if (state !== "successful" || !amountMatches) return view;
    return settlePurchase(candidate, view, verified);
  }

  async function reconcileShulekeeper(payment: ShulekeeperPayment) {
    const candidate = await database.query(tx => tx.tipsterSlipPurchase.findUnique({ where: { id: payment.reference },
      include: { slip: { select: { code: true } } } }));
    if (!candidate || candidate.checkoutProvider !== "shulekeeper" || payment.phone !== candidate.payerPhone
      || payment.amountUgx !== candidate.amountUgx || payment.currency !== candidate.currency || candidate.country !== "UG"
      || !shulekeeperTransactionId.safeParse(payment.id).success) return null;
    return settlePurchase(candidate, { requestId: candidate.id, status: candidate.status, tipsterSlipCode: candidate.slip.code }, payment);
  }

  async function settlePurchase(candidate: { id: string; accountId: string; checkoutProvider: string },
    view: { requestId: string; status: string; tipsterSlipCode: string }, verified: { id: string; reference: string; paidAt: Date | null }) {
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx);
      await lockMemberAccount(tx, candidate.accountId);
      const row = await tx.tipsterSlipPurchase.findUnique({ where: { id: candidate.id }, include: { slip: { include: { profile: true } } } });
      if (!row || row.checkoutProvider !== candidate.checkoutProvider || row.providerTransactionId && row.providerTransactionId !== verified.id) return null;
      if (row.status === "confirmed") return { ...view, status: "confirmed" };
      if (row.status !== "pending") return { ...view, status: row.status };
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${row.slip.profileId} FOR UPDATE`;
      const identity = row.checkoutProvider === "shulekeeper" ? shulekeeperReceiptKey(verified.id) : { provider: "flw", transactionKey: verified.id };
      const receipt = await tx.paymentReceipt.findUnique({ where: { provider_transactionKey: identity } });
      if (receipt) return null;
      await tx.paymentReceipt.create({ data: { id: randomUUID(), ...identity, transactionId: verified.id, country: row.country, currency: row.currency,
        verifiedBy: row.checkoutProvider, verifiedAt: at, receivedAt: verified.paidAt ?? at, amountUgx: row.amountUgx,
        intendedSubmissionId: row.id, allocatedSubmissionId: row.id, allocatedAt: at } });
      const settings = await policyFor(tx, true), shares = tipsterSaleShares(row.amountUgx, settings.tipsterShareBasisPoints);
      const existing = await tx.tipsterLedgerEntry.findUnique({ where: { profileId_kind_providerRef: {
        profileId: row.slip.profileId, kind: "sale", providerRef: row.id } }, select: { id: true } });
      if (!existing) await tx.tipsterLedgerEntry.create({ data: { id: randomUUID(), profileId: row.slip.profileId, purchaseId: row.id,
        kind: "sale", bucket: "pending", amountUgx: shares.tipsterUgx, feeUgx: shares.platformGrossUgx, providerRef: row.id, createdAt: at } });
      const platformExisting = await tx.tipsterPlatformLedgerEntry.findUnique({ where: { providerRef: `${row.id}:sale` }, select: { id: true } });
      if (!platformExisting) await tx.tipsterPlatformLedgerEntry.create({ data: { id: randomUUID(), purchaseId: row.id, kind: "sale",
        grossShareUgx: shares.platformGrossUgx, providerFeeUgx: null, netUgx: null, providerRef: `${row.id}:sale`, createdAt: at } });
      await tx.tipsterSlipPurchase.update({ where: { id: row.id }, data: { status: "confirmed", providerTransactionId: verified.id,
        transactionRef: verified.reference, checkoutUrl: null, checkoutLease: null, checkoutLeaseUntil: null, confirmedAt: at } });
      await audit(tx, row.accountId, null, "purchase-confirmed", row.id, { amountUgx: row.amountUgx, transactionId: verified.id }, at);
      return { ...view, status: "confirmed" };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function checkPurchase(member: MemberIdentity, code: string) {
    const purchase = await database.query((tx) => tx.tipsterSlipPurchase.findFirst({ where: { accountId: member.accountId, slip: { code } },
      orderBy: { createdAt: "desc" }, select: { id: true, status: true } }));
    if (!purchase) throw new TipsterError("not-found", "Purchase not found.");
    if (purchase.status === "pending") await reconcileFlutterwave(purchase.id);
    const updated = await database.query((tx) => tx.tipsterSlipPurchase.findUnique({ where: { id: purchase.id }, select: {
      status: true, createdAt: true, checkoutProvider: true, checkoutUrl: true } }));
    return { status: updated?.status ?? purchase.status, checkoutUrl: updated ? resumableLink(updated) : null };
  }

  async function deleteDraft(member: MemberIdentity, id: string, administrator = false) {
    return database.transaction(async (tx) => {
      const profile = await approvedProfile(tx, member.accountId, false, administrator), at = await atFromDatabase(tx);
      const result = await tx.tipsterSlip.deleteMany({ where: { id, profileId: profile.id, status: "draft", publication: null } });
      if (result.count !== 1) throw new TipsterError("not-found", "Draft not found.");
      await audit(tx, member.accountId, member.accountId, "draft-deleted", id, undefined, at);
      return { deleted: true };
    });
  }

  async function forkPublishedSlip(member: MemberIdentity, code: string, administrator = false) {
    return database.transaction(async tx => {
      const profile = await approvedProfile(tx, member.accountId, true, administrator);
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} AND profileId=${profile.id} FOR UPDATE`;
      const source = await tx.tipsterSlip.findFirst({ where: { code, profileId: profile.id, publication: { isNot: null },
        OR: [{ status: "published" }, { status: "hidden", moderatedAt: null }] }, select: { id: true, draftJson: true } });
      if (!source) throw new TipsterError("not-found", "This published slip cannot be edited from this account.");
      const parsed = tipsterDraftSchema.safeParse(source.draftJson);
      if (!parsed.success) throw new TipsterError("invalid-draft", "The original slip cannot be copied into a draft.");
      const at = await atFromDatabase(tx), id = randomUUID(), draftCode = slipCode();
      const draft = await tx.tipsterSlip.create({ data: { id, profileId: profile.id, code: draftCode, status: "draft",
        draftJson: parsed.data as unknown as Prisma.InputJsonValue, createdAt: at, updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, "published-slip-copied-to-draft", source.id,
        { sourceCode: code, draftCode }, at);
      return { id: draft.id, code: draft.code, updatedAt: draft.updatedAt.toISOString() };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function unpublishOwnedSlip(member: MemberIdentity, code: string, administrator = false) {
    return database.transaction(async tx => {
      const profile = await approvedProfile(tx, member.accountId, true, administrator);
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} AND profileId=${profile.id} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findFirst({ where: { code, profileId: profile.id, status: "published", publication: { isNot: null } },
        select: { id: true, status: true } });
      if (!slip) throw new TipsterError("not-found", "Published slip not found.");
      const at = await atFromDatabase(tx);
      await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status: "hidden", updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, "slip-unpublished", slip.id, { code, preservedBuyerAccess: true }, at);
      return { code, status: "hidden", preservedBuyerAccess: true };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function deleteOwnedSlip(member: MemberIdentity, code: string, administrator = false) {
    const profile = await database.query(tx => approvedProfile(tx, member.accountId, false, administrator));
    const owned = await database.query(tx => tx.tipsterSlip.findFirst({ where: { code, profileId: profile.id }, select: { id: true, status: true, moderatedAt: true,
      publication: { select: { slipId: true } } } }));
    if (!owned) throw new TipsterError("not-found", "Slip not found.");
    if (!owned.publication) {
      await deleteDraft(member, owned.id, administrator);
      return { code, deleted: true, archived: false };
    }
    if (!owned.moderatedAt) {
      try {
        await eraseSlip(member.accountId, code, "Owner deleted slip.");
        return { code, deleted: true, archived: false };
      } catch (error) {
        if (!TipsterError.is(error) || error.code !== "invalid-transition") throw error;
      }
    }
    return database.transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} AND profileId=${profile.id} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findFirst({ where: { code, profileId: profile.id, publication: { isNot: null } },
        select: { id: true, status: true } });
      if (!slip) throw new TipsterError("not-found", "Slip not found.");
      const at = await atFromDatabase(tx);
      if (slip.status === "published") await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status: "hidden", updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, "slip-archived", slip.id,
        { code, preservedBuyerAccess: true, reason: "Buyer records or fixture history require retention." }, at);
      return { code, deleted: true, archived: true, status: "hidden", preservedBuyerAccess: true };
    }, { isolationLevel: "ReadCommitted" });
  }

  async function dashboard(member: MemberIdentity, administrator = false) {
    return database.transaction(async (tx) => {
      if (administrator) await approvedProfile(tx, member.accountId, false, true);
      const profile = await tx.tipsterProfile.findUnique({ where: { accountId: member.accountId }, include: { application: true, publicIdentity: true } });
      if (!profile) {
        const application = await tx.tipsterApplication.findUnique({ where: { accountId: member.accountId }, select: {
          status: true, nickname: true, payoutProvider: true, payoutPhone: true, payoutAccountHolder: true,
          payoutVerifiedAt: true, submittedAt: true, decisionReason: true,
        } });
        return { application: application ?? { status: "not_applied" }, profile: null, drafts: [], slips: [], earnings: null, payouts: [], ledgerEntries: [], allowance: null };
      }
      const at = await atFromDatabase(tx), settings = await policyFor(tx);
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${profile.id} FOR UPDATE`;
      const eligibleAt = new Date(at.getTime() - settings.clearingDays * 86_400_000);
      const mature = await tx.tipsterLedgerEntry.findMany({ where: { profileId: profile.id, kind: "sale", bucket: "pending", createdAt: { lte: eligibleAt } },
        select: { purchaseId: true, amountUgx: true } });
      for (const entry of mature) {
        if (!entry.purchaseId) continue;
        const released = await tx.tipsterLedgerEntry.findUnique({ where: { profileId_kind_providerRef: {
          profileId: profile.id, kind: "release", providerRef: `${entry.purchaseId}:available` } }, select: { id: true } });
        if (released) continue;
        await tx.tipsterLedgerEntry.createMany({ data: [
          { id: randomUUID(), profileId: profile.id, purchaseId: entry.purchaseId, kind: "release", bucket: "pending", amountUgx: -entry.amountUgx, feeUgx: 0, providerRef: `${entry.purchaseId}:pending`, createdAt: at },
          { id: randomUUID(), profileId: profile.id, purchaseId: entry.purchaseId, kind: "release", bucket: "available", amountUgx: entry.amountUgx, feeUgx: 0, providerRef: `${entry.purchaseId}:available`, createdAt: at },
        ], skipDuplicates: true });
      }
      const [ledger, payouts, drafts, published, ledgerEntries] = await Promise.all([
        tx.tipsterLedgerEntry.groupBy({ by: ["bucket"], where: { profileId: profile.id }, _sum: { amountUgx: true } }),
        tx.tipsterPayoutRequest.findMany({ where: { profileId: profile.id }, orderBy: { requestedAt: "desc" }, take: 20,
          select: { id: true, amountUgx: true, provider: true, status: true, requestedAt: true, decidedAt: true, transactionRef: true, reason: true } }),
        tx.tipsterSlip.findMany({ where: { profileId: profile.id, status: "draft" }, orderBy: { updatedAt: "desc" }, take: 20,
          select: { id: true, code: true, updatedAt: true, draftJson: true } }),
        tx.tipsterSlip.findMany({ where: { profileId: profile.id, publication: { isNot: null } }, orderBy: { publication: { publishedAt: "desc" } }, take: 40,
          select: { id: true, code: true, status: true, moderatedAt: true, _count: { select: { purchases: true } },
            publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } } } }),
        tx.tipsterLedgerEntry.findMany({ where: { profileId: profile.id }, orderBy: { createdAt: "desc" }, take: 100,
          select: { id: true, purchaseId: true, payoutId: true, kind: true, bucket: true, amountUgx: true, feeUgx: true, createdAt: true } }),
      ]);
      const sums = Object.fromEntries(ledger.map(({ bucket, _sum }) => [bucket, _sum.amountUgx ?? 0])) as Record<string, number>;
      const reserved = payouts.filter(({ status }) => ["requested", "approved", "processing"].includes(status)).reduce((sum, payout) => sum + payout.amountUgx, 0);
      const publishedToday = await countPublishedToday(tx, profile.id, at);
      return { application: { status: profile.application.status, nickname: profile.application.nickname, payoutProvider: profile.application.payoutProvider,
          payoutPhone: profile.application.payoutPhone, payoutAccountHolder: profile.application.payoutAccountHolder,
          payoutVerifiedAt: profile.application.payoutVerifiedAt?.toISOString() ?? null },
        profile: { id: publicTipsterId(profile.publicIdentity) },
        drafts: drafts.map(({ id, code, updatedAt }) => ({ id, code, updatedAt: updatedAt.toISOString() })),
        slips: published.map(({ code, status, moderatedAt, _count, publication }) => ({ code, status, editable: !moderatedAt,
          buyerCount: _count.purchases, priceUgx: publication?.priceUgx ?? 0,
          totalOdds: publication?.totalOdds == null ? null : Number(publication.totalOdds), selectionCount: publication?.selectionCount ?? 0,
          publishedAt: publication?.publishedAt.toISOString() ?? null })),
        earnings: { pendingUgx: sums.pending ?? 0, availableUgx: Math.max(0, (sums.available ?? 0) - reserved), paidOutUgx: sums["paid-out"] ?? 0,
          reservedUgx: reserved }, payouts: payouts.map((item) => ({ ...item, requestedAt: item.requestedAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null })),
        ledgerEntries: ledgerEntries.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
        allowance: { publishedToday, dailyLimit: settings.dailyPublishLimit },
        pricing: { minimumPriceUgx: settings.minimumPriceUgx, maximumPriceUgx: settings.maximumPriceUgx, priceIncrementUgx: settings.priceIncrementUgx } };
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  }

  async function requestPayout(member: MemberIdentity, amountUgx: unknown, administrator = false) {
    if (!Number.isSafeInteger(amountUgx) || (amountUgx as number) < 1) throw new TipsterError("payout-unavailable", "Enter a valid payout amount.");
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), profile = await approvedProfile(tx, member.accountId, true, administrator), settings = await policyFor(tx);
      const application = await tx.tipsterApplication.findUniqueOrThrow({ where: { accountId: member.accountId } });
      if (profile.payoutsRestrictedAt) throw new TipsterError("payout-unavailable", "Payout requests are restricted for this tipster.");
      if (!application.payoutVerifiedAt || !application.payoutPhone || !application.payoutProvider) throw new TipsterError("payout-unavailable", "Verify payout details before requesting a withdrawal.");
      const ledger = await tx.tipsterLedgerEntry.aggregate({ where: { profileId: profile.id, bucket: "available" }, _sum: { amountUgx: true } });
      const reserved = await tx.tipsterPayoutRequest.aggregate({ where: { profileId: profile.id, status: { in: ["requested", "approved", "processing"] } }, _sum: { amountUgx: true } });
      const available = (ledger._sum.amountUgx ?? 0) - (reserved._sum.amountUgx ?? 0);
      const amount = amountUgx as number;
      if (amount < settings.minimumPayoutUgx || amount > available) throw new TipsterError("payout-unavailable", "The amount exceeds cleared available earnings or the payout minimum.");
      const id = randomUUID();
      await tx.tipsterPayoutRequest.create({ data: { id, profileId: profile.id, amountUgx: amount, recipient: application.payoutPhone,
        provider: application.payoutProvider, status: "requested", requestedAt: at } });
      await audit(tx, member.accountId, member.accountId, "payout-requested", id, { amountUgx: amount }, at);
      return { id, status: "requested", amountUgx: amount, requestedAt: at.toISOString() };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function reviewPayout(ownerId: string, id: string, status: string, reason?: string, transactionRef?: string) {
    if (!canTransitionTipsterPayout("requested", status) && !canTransitionTipsterPayout("approved", status) && !canTransitionTipsterPayout("processing", status)) {
      throw new TipsterError("invalid-transition", "This payout transition is not allowed.");
    }
    return database.transaction(async (tx) => {
      const owner = await tx.tipsterPayoutRequest.findUnique({ where: { id }, select: { profileId: true } });
      if (!owner) throw new TipsterError("not-found", "Payout request not found.");
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${owner.profileId} FOR UPDATE`;
      const at = await atFromDatabase(tx), row = await tx.tipsterPayoutRequest.findUnique({ where: { id }, include: { profile: true } });
      if (!row || !canTransitionTipsterPayout(row.status, status)) throw new TipsterError("invalid-transition", "This payout cannot move to that status.");
      if (row.profile.payoutsRestrictedAt && (status === "approved" || status === "processing"))
        throw new TipsterError("payout-unavailable", "Restore payouts before advancing this request.");
      if ((status === "failed" || status === "cancelled") && !reason?.trim()) throw new TipsterError("invalid-transition", "Add a reason for this payout decision.");
      if (status === "paid" && !transactionRef?.trim()) throw new TipsterError("invalid-transition", "Record the confirmed disbursement reference before marking paid.");
      await tx.tipsterPayoutRequest.update({ where: { id }, data: { status, decidedAt: at, decidedBy: ownerId,
        reason: reason?.trim().slice(0, 500) ?? null, transactionRef: status === "paid" ? transactionRef!.trim().slice(0, 64) : row.transactionRef } });
      if (status === "paid") {
        const existing = await tx.tipsterLedgerEntry.findUnique({ where: { profileId_kind_providerRef: {
          profileId: row.profileId, kind: "payout-paid", providerRef: id } }, select: { id: true } });
        if (!existing) await tx.tipsterLedgerEntry.createMany({ data: [
          { id: randomUUID(), profileId: row.profileId, payoutId: id, kind: "payout-paid", bucket: "paid-out", amountUgx: row.amountUgx, feeUgx: 0, providerRef: id, createdAt: at },
          { id: randomUUID(), profileId: row.profileId, payoutId: id, kind: "payout-release", bucket: "available", amountUgx: -row.amountUgx, feeUgx: 0, providerRef: `${id}:available`, createdAt: at },
        ], skipDuplicates: true });
      }
      await audit(tx, row.profile.accountId, ownerId, `payout-${status}`, id,
        { before: row.status, after: status, reason: reason?.trim().slice(0, 500) ?? null }, at);
      return { id, status };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function readAdminPayouts(status = "requested") {
    const where = status === "all" ? {} : status === "open" ? { status: { in: ["requested", "approved", "processing"] } } : { status };
    return database.query((tx) => tx.tipsterPayoutRequest.findMany({ where,
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }], take: 100, select: { id: true, profileId: true, amountUgx: true,
        recipient: true, provider: true, status: true, requestedAt: true, decidedAt: true, transactionRef: true, reason: true,
        profile: { select: { accountId: true, publicIdentity: { select: { publicId: true } }, application: { select: { nickname: true } } } },
      } }));
  }

  async function readSettings() { return database.query((tx) => policyFor(tx)); }

  async function moderateSlip(ownerId: string, code: string, status: "published" | "hidden" | "suspended", reason?: string) {
    return database.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code=${code} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: { publication: true, profile: { select: { accountId: true, application: { select: { status: true } } } } } });
      if (!slip?.publication) throw new TipsterError("not-found", "Published slip not found.");
      if (status === "published" && slip.profile.application.status !== "approved") throw new TipsterError("invalid-transition", "A suspended tipster cannot be republished.");
      if ((status === "hidden" || status === "suspended") && !reason?.trim()) throw new TipsterError("invalid-transition", "Add a moderation reason.");
      const at = await atFromDatabase(tx);
      await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status, moderatedAt: at, moderatedBy: ownerId,
        moderationReason: status === "published" ? null : reason!.trim().slice(0, 500) } });
      await audit(tx, slip.profile.accountId, ownerId, `slip-${status}`, slip.id,
        { reason: reason?.trim().slice(0, 500) ?? null, before: slip.status, after: status }, at);
      return { code, status };
    });
  }

  async function updateSettings(ownerId: string, input: unknown) {
    if (!record(input)) throw new TipsterError("unavailable", "Invalid tipster settings.");
    const fields = ["applicationsEnabled", "reapplicationEnabled", "freeAccessPolicy", "dailyPublishLimit", "minimumPriceUgx", "priceIncrementUgx", "maximumPriceUgx", "clearingDays", "minimumPayoutUgx"] as const;
    const current = await database.query((tx) => policyFor(tx));
    const next = { ...current };
    for (const field of fields) if (Object.hasOwn(input, field)) Object.assign(next, { [field]: input[field] });
    if (typeof next.applicationsEnabled !== "boolean" || typeof next.reapplicationEnabled !== "boolean" ||
      !["members", "public"].includes(next.freeAccessPolicy) ||
      ![next.dailyPublishLimit, next.minimumPriceUgx, next.priceIncrementUgx, next.maximumPriceUgx, next.clearingDays, next.minimumPayoutUgx]
        .every((value) => Number.isSafeInteger(value) && value >= 0) || next.dailyPublishLimit < 1 || next.priceIncrementUgx < 1 ||
      next.minimumPriceUgx > next.maximumPriceUgx) throw new TipsterError("unavailable", "Tipster settings are outside supported limits.");
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx);
      await tx.$queryRaw`SELECT id FROM TipsterSettings WHERE id = 1 FOR UPDATE`;
      const row = await tx.tipsterSettings.update({ where: { id: 1 }, data: { ...next, updatedAt: at, updatedBy: ownerId } });
      await audit(tx, ownerId, ownerId, "settings-updated", null, { fields: Object.keys(input) }, at);
      return rowPolicy(row);
    });
  }

  return Object.freeze({ submitApplication, readApplication, readAdminApplications, reviewApplication, searchFixtures, searchBookmakers, manageBookmakerCodes, generateBookingCode,
    saveDraft, savePrivateSlip, privateSlips, readPrivateSlip, deletePrivateSlip, readDraft, publishDraft, deleteDraft, builderAccess, publicFeed, readSlip, purchasedSlips, paymentOptions, purchaseSlip, checkPurchase, reconcileFlutterwave, reconcileShulekeeper, dashboard, requestPayout, reviewPayout,
    readAdminPayouts, readSettings, moderateSlip, updateSettings, hasPublicId, readAdminDetail, readAdminSlips, setProfileControl, eraseSlips, deleteProfile,
    forkPublishedSlip, unpublishOwnedSlip, deleteOwnedSlip });
}
