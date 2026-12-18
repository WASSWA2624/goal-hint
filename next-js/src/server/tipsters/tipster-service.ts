import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CalendarValidationError, getReportingDate, getReportingDayBounds, utcInstantFromEpochMilliseconds, type InstantWindow } from "../../domain/calendar.ts";
import { tipsterPerformanceDateWindow } from "../../domain/tipster-performance-window.ts";
import { nextTipsterId } from "../../domain/tipster-id.ts";
import { settleTipsterSlip as summarizeSlip, tipsterDraftSchema, tipsterApplicationSchema,
  tipsterSaleShares, eligiblePrice, totalTipsterOdds, canTransitionTipsterPayout,
  projectTipsterSlip, tipsterSlipVisible, type TipsterDraft, type TipsterPickResult } from "../../domain/tipster-slips.ts";
import { settleSlipSelection } from "../../domain/slip-settlement.ts";
import { validUgandanMobilePhone } from "../../domain/phone-mobile.ts";
import { tipsterMarketCatalogue } from "../../domain/tipster-market-catalogue.ts";
import { inspectExactLocalFeaturedQuote, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import { storedCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { projectSlipAdditionalGoalForecast, projectSlipTotal15Forecast, readSlipGoalExtensions } from "../slips/slip-goal-forecast.ts";
import { slipGoalExtensions } from "../../domain/slip-markets.ts";
import { parseDecimalOdds } from "../../domain/odds.ts";
import { validBusinessReceiptEmail } from "../../domain/subscription-settings.ts";
import { termsNotice } from "../../domain/terms-notice.ts";
import { publicPolicy } from "../../domain/public-policy.ts";
import type { FlutterwaveMode } from "../../domain/flutterwave-checkout.ts";
import type { MemberIdentity } from "../members/member-sessions.ts";
import type { DatabaseRuntime } from "../database/client.ts";
import type { Prisma, TipsterSettings as TipsterSettingsRow } from "../generated/prisma/client.ts";
import type { AnalyticsConfig } from "../analytics/analytics-config.ts";
import { flutterwaveReference, flutterwaveTransactionId, FlutterwaveStartRefused, validFlutterwaveCheckoutUrl, type FlutterwaveClient } from "../members/flutterwave.ts";
import { flutterwaveReturnUrl } from "../members/flutterwave-navigation.ts";
import { lockMemberAccount } from "../members/access-codes.ts";
import { storedUpcomingOddsRows } from "../odds/odds-read.ts";
import { forecastEmbargoRunIds } from "../matches/forecast-embargo.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { isMarketFamily } from "../../domain/markets.ts";

type Tx = Prisma.TransactionClient;
type MarketReference = { revisionId: string; cycleId: string };

type TipsterForecastTarget = MarketReference & { fixtureId: string; kickoffAt: number };

/** Project only released, sealed forecasts for the exact fixture and revision. */
async function tipsterForecastProbabilities(tx: Tx, targets: readonly TipsterForecastTarget[], at: number) {
  const result = new Map<string, Map<string, number>>();
  if (!targets.length) return result;
  const embargo = new Set(await forecastEmbargoRunIds(tx, at));
  const revisions = await tx.predictionSet.findMany({ where: { publishedAt: { lte: new Date(at) },
    OR: targets.map(({ fixtureId, revisionId, cycleId }) => ({ id: revisionId, fixtureId, cycleId,
      cycle: { fixture: { activeCycleId: cycleId } } })) }, select: { id: true, runId: true } });
  const ids = revisions.filter(revision => !embargo.has(revision.runId)).map(revision => revision.id);
  if (!ids.length) return result;
  const [sealed, extensions] = await Promise.all([storedRevisions(tx, ids), readSlipGoalExtensions(tx, ids)]);
  for (const target of targets) {
    const revision = sealed.get(target.revisionId);
    if (!revision || revision.fixtureId !== target.fixtureId || revision.cycleId !== target.cycleId) continue;
    const ref = { revisionId: revision.id, cycleId: revision.cycleId, publishedAt: revision.publishedAt };
    const extension = extensions.get(revision.id) ?? null;
    const total15 = projectSlipTotal15Forecast(extension, target.fixtureId, target.kickoffAt, ref, at);
    const additional = projectSlipAdditionalGoalForecast(extension, target.fixtureId, target.kickoffAt, ref, at, slipGoalExtensions.map(({ key }) => key));
    const probabilities = new Map<string, number>();
    for (const entry of tipsterMarketCatalogue) {
      const core = isMarketFamily(entry.marketFamily) ? revision.candidate.markets[entry.marketFamily] : undefined;
      const value = total15 && entry.marketFamily === "total-goals" && entry.line === 1.5
        ? total15.probabilities[entry.outcome as keyof typeof total15.probabilities]
        : additional?.markets.find(({ key }) => key === entry.marketKey)?.probabilities[entry.pickKey]
          ?? (core?.available ? (core.market.probabilities as Readonly<Record<string, number>>)[entry.outcome] : undefined);
      if (value !== undefined) probabilities.set(`${entry.marketFamily}:${entry.outcome}`, value);
    }
    result.set(target.fixtureId, probabilities);
  }
  return result;
}

/** Use the same verified bookmaker bindings as the slip builder for each exact outcome. */
async function tipsterQuotes(tx: Tx, fixtures: readonly { fixtureId: string; kickoffAt: number | null }[], at: number) {
  if (!publicPolicy.features.providerOdds) return new Map<string, Map<string, string>>();
  const bindings = tipsterMarketCatalogue.flatMap(entry => {
    const binding = verifiedLocalFeaturedBinding(entry.marketKey, entry.pickKey);
    return binding ? [{ entry, binding }] : [];
  });
  const quotes = await storedCurrentBookmakerQuotes(tx, fixtures, at, [...new Set(bindings.map(({ binding }) => binding.betId))]);
  const result = new Map<string, Map<string, string>>();
  for (const [fixtureId, current] of quotes) {
    const prices = new Map<string, string>();
    for (const { entry, binding } of bindings) {
      for (const book of current.bookmakers) {
        const inspected = inspectExactLocalFeaturedQuote(book, binding, at);
        if (inspected && "price" in inspected) { prices.set(`${entry.marketFamily}:${entry.outcome}`, inspected.price.text); break; }
      }
    }
    result.set(fixtureId, prices);
  }
  return result;
}
type Policy = Readonly<{
  applicationsEnabled: boolean; reapplicationEnabled: boolean; applicationFeeUgx: number; freeAccessPolicy: string;
  dailyPublishLimit: number; minimumPriceUgx: number; priceIncrementUgx: number; maximumPriceUgx: number;
  tipsterShareBasisPoints: number; clearingDays: number; minimumPayoutUgx: number;
}>;

export class TipsterError extends Error {
  readonly code: "unavailable" | "not-approved" | "application-closed" | "invalid-application" | "invalid-draft"
    | "fixture-unavailable" | "price-unavailable" | "daily-limit" | "not-found" | "not-entitled" | "payout-unavailable"
    | "invalid-transition" | "invalid-filter";
  constructor(code: TipsterError["code"], message: string) {
    super(message); this.name = "TipsterError";
    this.code = code;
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
function isWithinPerformanceWindow(settledAt: Date | null | undefined, window: InstantWindow | null, cutoff: number, allTime: boolean) {
  if (!settledAt) return false;
  const at = settledAt.getTime();
  return window ? at >= window.startInclusive && at < window.endExclusive : allTime || at >= cutoff;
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
  const latest = await tx.tipsterPublicIdentity.findFirst({ orderBy: { publicId: "desc" }, select: { publicId: true } });
  const id = nextTipsterId(latest?.publicId ?? null);
  if (!id) throw new TipsterError("unavailable", "The Tipster ID sequence is full.");
  return id;
}

async function audit(tx: Tx, accountId: string, actorId: string | null, action: string, subjectId: string | null, details?: Prisma.InputJsonValue, at?: Date) {
  await tx.tipsterAuditEvent.create({ data: { id: randomUUID(), accountId, actorId, action, subjectId, ...(details ? { details } : {}), createdAt: at ?? await atFromDatabase(tx) } });
}

async function approvedProfile(tx: Tx, accountId: string, lock = false) {
  const profile = await tx.tipsterProfile.findUnique({ where: { accountId }, include: { publicIdentity: true } });
  if (!profile) throw new TipsterError("not-approved", "Only approved tipsters can publish slips.");
  if (!profile.publicIdentity) throw new TipsterError("unavailable", "The Tipster public ID is unavailable.");
  if (lock) await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${profile.id} FOR UPDATE`;
  const application = await tx.tipsterApplication.findUnique({ where: { accountId }, select: { status: true } });
  if (application?.status !== "approved") throw new TipsterError("not-approved", "Tipster publishing is unavailable for this account.");
  return profile;
}

type FixtureForPick = {
  id: string; kickoff: Date | null; status: string; regulationHome: number | null; regulationAway: number | null; regulationVerifiedAt: Date | null;
  homeTeam: { name: string | null }; awayTeam: { name: string | null };
  season: { competition: { name: string | null } };
};

async function fixturesForDraft(tx: Tx, draft: TipsterDraft, now: Date, forPublication: boolean) {
  const ids = draft.selections.map(({ fixtureId }) => fixtureId);
  const fixtures = await tx.footballFixture.findMany({ where: { id: { in: ids } }, select: {
    id: true, kickoff: true, status: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
    homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } },
    season: { select: { competition: { select: { name: true } } } },
  } });
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture as FixtureForPick]));
  if (fixtures.length !== ids.length) throw new TipsterError("fixture-unavailable", "One or more fixtures are no longer available.");
  const prices = publicPolicy.features.providerOdds ? await storedUpcomingOddsRows(tx, ids, now.getTime()) : null;
  const extendedPrices = await tipsterQuotes(tx, fixtures.map(fixture => ({ fixtureId: fixture.id, kickoffAt: fixture.kickoff?.getTime() ?? null })), now.getTime());
  const selections = draft.selections.map((selection) => {
    const fixture = byId.get(selection.fixtureId);
    if (!fixture?.kickoff || forPublication && (fixture.status !== "scheduled" || fixture.kickoff <= now)) {
      throw new TipsterError("fixture-unavailable", "Remove fixtures that have started, ended or become unavailable.");
    }
    const odds = prices?.get(fixture.id)?.find((item) => item.marketKey === selection.marketFamily && item.selection === selection.outcome);
    const price = odds ? parseDecimalOdds(odds.priceDecimal)?.text ?? null : extendedPrices.get(fixture.id)?.get(`${selection.marketFamily}:${selection.outcome}`) ?? null;
    if (odds && price === null) throw new TipsterError("fixture-unavailable", "A fixture price is invalid. Refresh and try again.");
    return {
      fixtureId: fixture.id, kickoffAt: fixture.kickoff, homeTeam: fixture.homeTeam.name?.trim() || "Home team",
      awayTeam: fixture.awayTeam.name?.trim() || "Away team", competition: fixture.season.competition.name?.trim() || "Competition",
      marketFamily: selection.marketFamily, outcome: selection.outcome,
      line: tipsterMarketCatalogue.find(entry => entry.marketFamily === selection.marketFamily && entry.outcome === selection.outcome)?.line ?? null,
      oddsDecimal: price,
    };
  });
  return { fixtures: byId, selections };
}

async function pendingAndSettled(tx: Tx, slipIds: readonly string[]) {
  if (!slipIds.length) return new Map<string, { status: string; settledAt: Date | null; selections: Map<string, TipsterPickResult> }>();
  const selections = await tx.tipsterSlipSelection.findMany({ where: { slipId: { in: [...slipIds] } }, select: {
    slipId: true, fixtureId: true, marketFamily: true, outcome: true,
    fixture: { select: { status: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
      resultState: { select: { lastVerifiedAt: true } } } },
  } });
  const grouped = new Map<string, typeof selections>();
  for (const selection of selections) { const rows = grouped.get(selection.slipId) ?? []; rows.push(selection); grouped.set(selection.slipId, rows); }
  const results = new Map<string, { status: string; settledAt: Date | null; selections: Map<string, TipsterPickResult> }>();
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
      const selectionResult = adjudication.status === "correct" || adjudication.status === "incorrect" || adjudication.status === "void"
        ? adjudication.status : "pending";
      outcomes.push(selectionResult);
      selectionResults.set(item.fixtureId, selectionResult);
      if (adjudication.status !== "pending" && fixture.resultState?.lastVerifiedAt) dates.push(fixture.resultState.lastVerifiedAt);
    }
    const settledAt = dates.length === rows.length && rows.length ? new Date(Math.max(...dates.map(Number))) : null;
    results.set(slipId, { status: summarizeSlip(outcomes), settledAt, selections: selectionResults });
  }
  return results;
}

export function createTipsterService(database: DatabaseRuntime, { now = Date.now, flutterwave, config, receiptEmail }:
  { now?: () => number; flutterwave?: { client: FlutterwaveClient; checkoutReady: boolean; mode: FlutterwaveMode; hostedOrigin?: string | null };
    config?: Pick<AnalyticsConfig, "key" | "production">; receiptEmail?: () => Promise<string | null> } = {}) {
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

  async function readApplication(accountId: string) {
    return database.query(async (tx) => {
      const application = await tx.tipsterApplication.findUnique({ where: { accountId }, select: {
        status: true, nickname: true, payoutProvider: true, payoutPhone: true, payoutAccountHolder: true,
        payoutVerifiedAt: true, submittedAt: true, decisionReason: true,
      } });
      const profile = await tx.tipsterProfile.findUnique({ where: { accountId }, select: { id: true, publicIdentity: { select: { publicId: true } } } });
      return { application: application ?? { status: "not_applied" },
        profile: profile?.publicIdentity ? { id: profile.publicIdentity.publicId } : null };
    });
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

  async function readAdminApplications(status = "pending") {
    return database.query((tx) => tx.tipsterApplication.findMany({ where: { status }, orderBy: [{ submittedAt: "asc" }, { id: "asc" }], take: 100,
      select: { id: true, accountId: true, status: true, nickname: true, payoutProvider: true, payoutPhone: true, payoutAccountHolder: true,
        payoutVerifiedAt: true, submittedAt: true, decidedAt: true, decisionReason: true,
        account: { select: { phone: true, createdAt: true } }, profile: { select: { publicIdentity: { select: { publicId: true } } } },
        events: { orderBy: { createdAt: "desc" }, take: 10, select: { action: true, actorId: true, reason: true, createdAt: true } },
      } }));
  }

  async function reviewApplication(ownerId: string, id: string, action: "approved" | "rejected" | "suspended" | "verify-payout", reason?: string) {
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), row = await tx.tipsterApplication.findUnique({ where: { id } });
      if (!row) throw new TipsterError("not-found", "Application not found.");
      if (action === "verify-payout") {
        if (!row.payoutPhone || !row.payoutAccountHolder) throw new TipsterError("invalid-transition", "Payout details are incomplete.");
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
      await audit(tx, row.accountId, ownerId, action === "verify-payout" ? "payout-verified" : `application-${action}`, id, undefined, at);
      return { updated: true };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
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
        season: { select: { competition: { select: { name: true } } } },
      } });
      const prices = await tipsterQuotes(tx, fixtures.map(fixture => ({ fixtureId: fixture.id, kickoffAt: fixture.kickoff?.getTime() ?? null })), at.getTime());
      const legacyPrices = publicPolicy.features.providerOdds ? await storedUpcomingOddsRows(tx, fixtures.map(({ id }) => id), at.getTime()) : null;
      const probabilities = new Map<string, number>();
      let reference = typeof requestedReference === "object" ? requestedReference : undefined;
      if (fixtureId && requestedReference === "current" && fixtures[0]?.kickoff) {
        const cycle = await tx.footballFixture.findUnique({ where: { id: fixtureId },
          select: { activeCycle: { select: { id: true, currentSetId: true, lockedSetId: true, state: true } } } });
        const active = cycle?.activeCycle, revisionId = active?.state === "closed" ? active.lockedSetId : active?.currentSetId;
        if (active && revisionId) reference = { revisionId, cycleId: active.id };
      }
      if (fixtureId && reference && fixtures[0]?.kickoff) {
        const values = await tipsterForecastProbabilities(tx, [{ ...reference, fixtureId, kickoffAt: fixtures[0].kickoff.getTime() }], at.getTime());
        for (const [key, value] of values.get(fixtureId) ?? []) probabilities.set(key, value);
      }
      return fixtures.map((fixture) => ({ id: fixture.id, kickoff: fixture.kickoff?.toISOString() ?? null,
        home: fixture.homeTeam.name ?? "Home team", away: fixture.awayTeam.name ?? "Away team",
        competition: fixture.season.competition.name ?? "Competition",
        prices: tipsterMarketCatalogue.map(({ marketFamily, outcome, line }) => ({ marketFamily, outcome, line,
          odds: parseDecimalOdds(legacyPrices?.get(fixture.id)?.find(price => price.marketKey === marketFamily && price.selection === outcome)?.priceDecimal ?? "")?.text
            ?? prices.get(fixture.id)?.get(`${marketFamily}:${outcome}`) ?? null,
          probability: probabilities.get(`${marketFamily}:${outcome}`) ?? null })),
      }));
    });
  }

  async function saveDraft(member: MemberIdentity, input: unknown, id?: string) {
    const parsed = tipsterDraftSchema.safeParse(input);
    if (!parsed.success) throw new TipsterError("invalid-draft", "Review the fixtures, picks and price.");
    const draft = parsed.data;
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), profile = await approvedProfile(tx, member.accountId);
      const settings = await policyFor(tx);
      if (!eligiblePrice(draft.priceUgx, settings)) throw new TipsterError("price-unavailable", "Choose a supported price increment.");
      const { selections } = await fixturesForDraft(tx, draft, at, false);
      const saved = id ? await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft" } }) : null;
      if (id && !saved) throw new TipsterError("not-found", "Draft not found.");
      const code = saved?.code ?? slipCode();
      const row = saved ? await tx.tipsterSlip.update({ where: { id: saved.id }, data: { draftJson: draft as unknown as Prisma.InputJsonValue, updatedAt: at } })
        : await tx.tipsterSlip.create({ data: { id: randomUUID(), profileId: profile.id, code, status: "draft", draftJson: draft as unknown as Prisma.InputJsonValue, createdAt: at, updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, saved ? "draft-updated" : "draft-created", row.id, undefined, at);
      return { id: row.id, code: row.code, priceUgx: draft.priceUgx, updatedAt: row.updatedAt.toISOString(),
        selections: selections.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() })) };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function readDraft(member: MemberIdentity, id: string, includeForecasts = false) {
    return database.query(async (tx) => {
      const profile = await approvedProfile(tx, member.accountId);
      const row = await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft", publication: null },
        select: { id: true, code: true, draftJson: true, updatedAt: true } });
      if (!row) throw new TipsterError("not-found", "Draft not found.");
      const parsed = tipsterDraftSchema.safeParse(row.draftJson);
      if (!parsed.success) throw new TipsterError("invalid-draft", "This draft needs to be reviewed before it can be edited.");
      const at = now();
      const { selections } = await fixturesForDraft(tx, parsed.data, new Date(at), false);
      const fixtures = includeForecasts ? await tx.footballFixture.findMany({ where: { id: { in: selections.map(selection => selection.fixtureId) } },
        select: { id: true, kickoff: true, activeCycle: { select: { id: true, state: true, currentSetId: true, lockedSetId: true } } } }) : [];
      const targets = fixtures.flatMap(({ id, kickoff, activeCycle }) => {
        const revisionId = activeCycle?.state === "closed" ? activeCycle.lockedSetId : activeCycle?.currentSetId;
        return kickoff && activeCycle && revisionId ? [{ fixtureId: id, kickoffAt: kickoff.getTime(), revisionId, cycleId: activeCycle.id }] : [];
      });
      const probabilities = await tipsterForecastProbabilities(tx, targets, at);
      return { id: row.id, code: row.code, priceUgx: parsed.data.priceUgx, updatedAt: row.updatedAt.toISOString(),
        selections: selections.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString(),
          ...(includeForecasts ? { probability: probabilities.get(selection.fixtureId)?.get(`${selection.marketFamily}:${selection.outcome}`) ?? null } : {}) })) };
    });
  }

  async function publishDraft(member: MemberIdentity, id: string, confirmed: boolean) {
    if (!confirmed) throw new TipsterError("invalid-draft", "Confirm the original picks and price before publishing.");
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), profile = await approvedProfile(tx, member.accountId, true), settings = await policyFor(tx, true);
      const day = getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(at.getTime())));
      const count = await tx.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM TipsterSlip s
        JOIN TipsterSlipPublication p ON p.slipId=s.id WHERE s.profileId=${profile.id} AND p.publishedAt>=${new Date(day.startInclusive)}
        AND p.publishedAt<${new Date(day.endExclusive)}`;
      if (Number(count[0]?.count ?? 0n) >= settings.dailyPublishLimit) throw new TipsterError("daily-limit", "The daily publication limit has been reached.");
      const slip = await tx.tipsterSlip.findFirst({ where: { id, profileId: profile.id, status: "draft", publication: null } });
      if (!slip || !record(slip.draftJson)) throw new TipsterError("not-found", "Draft not found.");
      const parsed = tipsterDraftSchema.safeParse(slip.draftJson);
      if (!parsed.success || !eligiblePrice(parsed.data.priceUgx, settings)) throw new TipsterError("invalid-draft", "The draft needs to be reviewed before publishing.");
      const { selections } = await fixturesForDraft(tx, parsed.data, at, true);
      const odds = totalTipsterOdds(selections.map((selection) => selection.oddsDecimal));
      const snapshot = { slipCode: slip.code, tipsterCode: publicTipsterId(profile.publicIdentity), nickname: (await tx.tipsterApplication.findUniqueOrThrow({ where: { accountId: member.accountId }, select: { nickname: true } })).nickname,
        priceUgx: parsed.data.priceUgx, totalOdds: odds, selectionCount: selections.length, publishedAt: at.toISOString(),
        selections: selections.map((selection) => ({ ...selection, kickoffAt: selection.kickoffAt.toISOString() })) };
      await tx.tipsterSlipPublication.create({ data: { slipId: slip.id, priceUgx: parsed.data.priceUgx,
        totalOdds: odds, selectionCount: selections.length, snapshotJson: snapshot, integrity: hashSnapshot(snapshot), publishedAt: at,
        selections: { create: selections.map((selection, position) => ({ id: randomUUID(), position, fixtureId: selection.fixtureId,
          kickoffAt: selection.kickoffAt, homeTeam: selection.homeTeam, awayTeam: selection.awayTeam, competition: selection.competition,
          marketFamily: selection.marketFamily, outcome: selection.outcome, line: selection.line, oddsDecimal: selection.oddsDecimal,
          probability: null })) } } });
      await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status: "published", updatedAt: at } });
      await audit(tx, member.accountId, member.accountId, "slip-published", slip.id, { count: selections.length, priceUgx: parsed.data.priceUgx }, at);
      return { code: slip.code, publishedAt: at.toISOString(), totalOdds: odds, selectionCount: selections.length,
        dailyLimit: settings.dailyPublishLimit, publishedToday: Number(count[0]?.count ?? 0n) + 1 };
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  }

  async function dailyAllowance(accountId: string) {
    return database.query(async (tx) => {
      const profile = await tx.tipsterProfile.findUnique({ where: { accountId } });
      if (!profile) return null;
      const settings = await policyFor(tx), at = new Date(now());
      const day = getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(at.getTime())));
      const count = await tx.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM TipsterSlip s JOIN TipsterSlipPublication p ON p.slipId=s.id
        WHERE s.profileId=${profile.id} AND p.publishedAt>=${new Date(day.startInclusive)} AND p.publishedAt<${new Date(day.endExclusive)}`;
      return { publishedToday: Number(count[0]?.count ?? 0n), dailyLimit: settings.dailyPublishLimit };
    });
  }

  async function hasPublicId(id: string) {
    return database.query(async tx => {
      const identity = await tx.tipsterPublicIdentity.findUnique({ where: { publicId: id },
        select: { profile: { select: { application: { select: { status: true } } } } } });
      return identity?.profile.application.status === "approved";
    });
  }

  async function publicFeed({ search = "", periodDays = 30, sort = "recent", cursor, from, to }:
    { search?: string; periodDays?: number; sort?: string; cursor?: string; from?: string; to?: string } = {}) {
    periodDays = [0, 7, 15, 30, 90].includes(periodDays) ? periodDays : 30;
    const window = performanceWindow(from, to), cutoff = now() - periodDays * 86_400_000;
    sort = ["recent", "price-low", "win-rate"].includes(sort) ? sort : "recent";
    const filter = search.trim().slice(0, 60), before = cursor ? new Date(cursor) : null;
    if (before && !Number.isFinite(+before)) throw new TipsterError("not-found", "Invalid result cursor.");
    return database.query(async (tx) => {
      const where = { status: "published", ...(filter ? { OR: [
        { code: { contains: filter.toUpperCase() } },
        { profile: { is: { publicIdentity: { is: { publicId: { contains: filter.toUpperCase() } } } } } },
        { profile: { is: { application: { is: { nickname: { contains: filter } } } } } },
      ] } : {}), ...(before ? { publication: { is: { publishedAt: { lt: before } } } } : {}) };
      const rows = await tx.tipsterSlip.findMany({ where, orderBy: sort === "price-low" ? [{ publication: { priceUgx: "asc" } }, { updatedAt: "desc" }]
        : [{ publication: { publishedAt: "desc" } }, { id: "desc" }], take: 40, select: {
        id: true, code: true, profileId: true, status: true,
        profile: { select: { publicIdentity: { select: { publicId: true } }, application: { select: { nickname: true, status: true } } } },
        publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } },
      } });
      const liveRows = rows.filter((row) => row.profile.application.status === "approved" && row.publication !== null);
      const settlements = await pendingAndSettled(tx, liveRows.map((row) => row.id));
      const cards = liveRows.map((row) => ({ code: row.code, tipsterNickname: row.profile.application.nickname ?? "Tipster",
        tipsterCode: publicTipsterId(row.profile.publicIdentity), publishedAt: row.publication!.publishedAt.toISOString(), priceUgx: row.publication!.priceUgx,
        totalOdds: row.publication!.totalOdds === null ? null : Number(row.publication!.totalOdds), selectionCount: row.publication!.selectionCount,
        status: settlements.get(row.id)?.status ?? "pending" }));
      const profileIds = [...new Set(liveRows.map((row) => row.profileId))];
      const performanceRows = profileIds.length ? await tx.tipsterSlip.findMany({ where: { profileId: { in: profileIds }, status: "published", publication: { isNot: null } },
        orderBy: { publication: { publishedAt: "desc" } }, take: 2000, select: { id: true, profileId: true,
          profile: { select: { publicIdentity: { select: { publicId: true } }, application: { select: { nickname: true } } } }, publication: { select: { totalOdds: true } } } }) : [];
      const performanceSettlements = await pendingAndSettled(tx, performanceRows.map((row) => row.id));
      const byTipster = new Map<string, typeof performanceRows>();
      for (const row of performanceRows) { const group = byTipster.get(row.profileId) ?? []; group.push(row); byTipster.set(row.profileId, group); }
      const performances = [...byTipster.entries()].map(([profileId, group]) => {
        const groupResults = group.flatMap((row) => {
          const result = performanceSettlements.get(row.id); if (!result || !isWithinPerformanceWindow(result.settledAt, window, cutoff, periodDays === 0)) return [];
          return [{ row, result }];
        });
        const won = groupResults.filter(({ result }) => result.status === "won").length,
          lost = groupResults.filter(({ result }) => result.status === "lost").length,
          odds = groupResults.flatMap(({ row, result }) => !["won", "lost"].includes(result.status) || row.publication?.totalOdds == null ? [] : [Number(row.publication.totalOdds)]);
        const profile = group[0]!.profile;
        return { profileId, tipsterNickname: profile.application.nickname ?? "Tipster", tipsterCode: publicTipsterId(profile.publicIdentity),
          won, lost, settledCount: won + lost, winRate: won + lost ? Math.round(won / (won + lost) * 10_000) / 100 : null,
          averageTotalOdds: odds.length ? Number((odds.reduce((sum, value) => sum + value, 0) / odds.length).toFixed(2)) : null,
          oddsSampleSize: odds.length };
      });
      const sorted = sort === "win-rate" ? [...cards].sort((a, b) => {
        const left = performances.find((entry) => entry.tipsterCode === a.tipsterCode)?.winRate ?? -1,
          right = performances.find((entry) => entry.tipsterCode === b.tipsterCode)?.winRate ?? -1;
        return right - left || a.tipsterCode.localeCompare(b.tipsterCode);
      }) : cards;
      return { slips: sorted, performances, nextCursor: sort === "recent" && rows.length === 40 ? rows.at(-1)?.publication?.publishedAt.toISOString() ?? null : null };
    });
  }

  async function readSlip(code: string, accountId: string | null, visitorEligible = false, periodDays = 30, from?: string, to?: string) {
    periodDays = [0, 7, 15, 30, 90].includes(periodDays) ? periodDays : 30;
    const window = performanceWindow(from, to), cutoff = now() - periodDays * 86_400_000;
    return database.query(async (tx) => {
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, select: {
        id: true, code: true, profileId: true, status: true, moderatedAt: true,
        profile: { select: { accountId: true, publicIdentity: { select: { publicId: true } }, application: { select: { status: true, nickname: true } } } },
        publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } },
      } });
      if (!slip?.publication) throw new TipsterError("not-found", "Slip not found.");
      const settings = await policyFor(tx);
      const purchase = accountId ? await tx.tipsterSlipPurchase.findFirst({ where: { slipId: slip.id, accountId }, orderBy: { createdAt: "desc" },
        select: { id: true, status: true } }) : null;
      const owned = purchase?.status === "confirmed";
      const own = !!accountId && slip.profile.accountId === accountId;
      const visible = tipsterSlipVisible({ priceUgx: slip.publication.priceUgx, owner: own, purchased: owned,
        freeAccessPolicy: settings.freeAccessPolicy, signedInMember: visitorEligible });
      if (slip.status !== "published" && !owned && !own) throw new TipsterError("not-found", "Slip not found.");
      const settlement = await pendingAndSettled(tx, [slip.id]);
      const selections = visible ? await tx.tipsterSlipSelection.findMany({ where: { slipId: slip.id }, orderBy: { position: "asc" }, select: {
        fixtureId: true, kickoffAt: true, homeTeam: true, awayTeam: true, competition: true, marketFamily: true, outcome: true, line: true, oddsDecimal: true,
        fixture: { select: { status: true, regulationHome: true, regulationAway: true, regulationVerifiedAt: true,
          homeTeam: { select: { logoUrl: true } }, awayTeam: { select: { logoUrl: true } },
          season: { select: { competition: { select: { country: true, logoUrl: true, countryFlagUrl: true } } } } } },
      } }) : [];
      const profileRows = await tx.tipsterSlip.findMany({ where: { profileId: slip.profileId, status: "published", publication: { isNot: null } }, take: 2000,
        orderBy: { publication: { publishedAt: "desc" } }, select: { id: true, publication: { select: { totalOdds: true } } } });
      const profileSettlements = await pendingAndSettled(tx, profileRows.map((row) => row.id));
      const eligible = profileRows.flatMap((row) => {
        const result = profileSettlements.get(row.id);
        return result && ["won", "lost"].includes(result.status) && isWithinPerformanceWindow(result.settledAt, window, cutoff, periodDays === 0)
          ? [{ status: result.status, totalOdds: row.publication?.totalOdds == null ? null : Number(row.publication.totalOdds) }] : [];
      });
      const won = eligible.filter((item) => item.status === "won").length, lost = eligible.length - won;
      const odds = eligible.flatMap((item) => item.totalOdds === null ? [] : [item.totalOdds]);
      return projectTipsterSlip({ code: slip.code, tipsterNickname: slip.profile.application.nickname ?? "Tipster", tipsterCode: publicTipsterId(slip.profile.publicIdentity),
        status: settlement.get(slip.id)?.status ?? "pending", publishedAt: slip.publication.publishedAt.toISOString(), priceUgx: slip.publication.priceUgx,
        totalOdds: slip.publication.totalOdds === null ? null : Number(slip.publication.totalOdds), selectionCount: slip.publication.selectionCount,
        performance: { won, settledCount: won + lost, winRate: won + lost ? Math.round(won / (won + lost) * 10_000) / 100 : null,
          averageTotalOdds: odds.length ? Number((odds.reduce((sum, value) => sum + value, 0) / odds.length).toFixed(2)) : null, oddsSampleSize: odds.length },
        locked: !visible, purchaseRequired: slip.publication.priceUgx > 0 && !owned && !own,
        paymentStatus: purchase?.status ?? null,
      }, selections.map((selection) => {
        const { fixture, ...snapshot } = selection;
        return { ...snapshot, kickoffAt: snapshot.kickoffAt.toISOString(), line: snapshot.line === null ? null : Number(snapshot.line),
          oddsDecimal: snapshot.oddsDecimal === null ? null : snapshot.oddsDecimal.toString(),
          homeTeamLogoUrl: fixture.homeTeam.logoUrl, awayTeamLogoUrl: fixture.awayTeam.logoUrl,
          competitionLogoUrl: fixture.season.competition.logoUrl, competitionCountry: fixture.season.competition.country,
          competitionCountryFlagUrl: fixture.season.competition.countryFlagUrl, fixtureStatus: fixture.status,
          score: fixture.regulationVerifiedAt && fixture.regulationHome !== null && fixture.regulationAway !== null
            ? { home: fixture.regulationHome, away: fixture.regulationAway } : null,
          selectionResult: settlement.get(slip.id)?.selections.get(snapshot.fixtureId) ?? "pending" };
      }), visible);
    });
  }

  async function purchaseSlip(member: MemberIdentity, input: { code: unknown; requestKey: unknown; payerRoute: unknown; alternatePhone?: unknown;
    confirmed: boolean; origin: string | null }) {
    if (!flutterwave?.checkoutReady || !config || !receiptEmail || !input.origin) throw new TipsterError("unavailable", "Tipster checkout is unavailable.");
    const code = typeof input.code === "string" && /^[A-Z0-9]{6,24}$/u.test(input.code) ? input.code : null;
    const requestKey = flutterwaveReference.safeParse(input.requestKey);
    if (!code || !requestKey.success || !input.confirmed || !["registered", "alternate"].includes(String(input.payerRoute)))
      throw new TipsterError("invalid-draft", "Review the slip, phone choice and purchase confirmation.");
    const route = input.payerRoute as "registered" | "alternate";
    const email = validBusinessReceiptEmail(await receiptEmail());
    if (!email) throw new TipsterError("unavailable", "Tipster checkout is temporarily unavailable.");
    const phone = route === "registered" ? member.phone : validUgandanMobilePhone(input.alternatePhone);
    if (!phone) throw new TipsterError("invalid-draft", "Enter a valid Uganda phone number for the selected payment route.");

    const attempt = await database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), account = await lockMemberAccount(tx, member.accountId);
      const session = await tx.memberSession.findUnique({ where: { tokenHash: member.tokenHash } });
      if (!account || account.blockedAt || account.erasedAt || !session || session.accountId !== account.id || !session.authenticatedAt
        || session.passwordResetAt || session.expiresAt <= at || member.administrator) throw new TipsterError("not-entitled", "Sign in again before buying this slip.");
      const existingKey = await tx.tipsterSlipPurchase.findUnique({ where: { requestKey: requestKey.data } });
      if (existingKey) {
        if (existingKey.accountId !== account.id || existingKey.slipId !== (await tx.tipsterSlip.findUnique({ where: { code }, select: { id: true } }))?.id)
          throw new TipsterError("invalid-transition", "This purchase request has already been used.");
        return { row: existingKey, reuse: true };
      }
      await tx.$queryRaw`SELECT id FROM TipsterSlip WHERE code = ${code} FOR UPDATE`;
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: {
        publication: true, profile: { select: { accountId: true, application: { select: { status: true } } } },
      } });
      if (!slip?.publication || slip.status !== "published" || slip.profile.application.status !== "approved") throw new TipsterError("not-found", "This slip is no longer available for purchase.");
      if (slip.profile.accountId === account.id) throw new TipsterError("invalid-transition", "Tipsters do not need to buy their own slips.");
      if (slip.publication.priceUgx <= 0) throw new TipsterError("invalid-transition", "This slip is free to open.");
      const confirmed = await tx.tipsterSlipPurchase.findFirst({ where: { accountId: account.id, slipId: slip.id, status: "confirmed" }, select: { id: true } });
      if (confirmed) return { row: await tx.tipsterSlipPurchase.findUniqueOrThrow({ where: { id: confirmed.id } }), reuse: true };
      const pending = await tx.tipsterSlipPurchase.findFirst({ where: { accountId: account.id, slipId: slip.id, status: "pending" }, orderBy: { createdAt: "desc" } });
      if (pending) return { row: pending, reuse: true };
      const lease = randomUUID(), id = randomUUID();
      const row = await tx.tipsterSlipPurchase.create({ data: { id, accountId: account.id, slipId: slip.id, amountUgx: slip.publication.priceUgx,
        status: "pending", payerRoute: route, payerPhone: phone, requestKey: requestKey.data, checkoutLease: lease,
        checkoutLeaseUntil: new Date(at.getTime() + 15 * 60_000), termsVersion: termsNotice.reviewedOn, acceptedAt: at, createdAt: at } });
      return { row, reuse: false };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });

    if (attempt.row.status === "confirmed") return { id: attempt.row.id, status: "confirmed", checkoutUrl: null };
    if (attempt.reuse) return { id: attempt.row.id, status: attempt.row.status, checkoutUrl: attempt.row.checkoutUrl };
    const lease = attempt.row.checkoutLease;
    if (!lease) return { id: attempt.row.id, status: attempt.row.status, checkoutUrl: attempt.row.checkoutUrl };
    let checkoutUrl: string;
    try {
      checkoutUrl = await flutterwave.client.create({ reference: attempt.row.id, amountUgx: attempt.row.amountUgx, email, phone,
        redirectUrl: flutterwaveReturnUrl(input.origin, attempt.row.id, `/en/slips?source=tipster&slip=${code}`, config.key) });
      if (!validFlutterwaveCheckoutUrl(checkoutUrl, flutterwave.mode)) throw new Error("Invalid provider checkout URL.");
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
    if (!candidate) return null;
    const view = { requestId: candidate.id, status: candidate.status, tipsterSlipCode: candidate.slip.code };
    if (["refunded", "failed"].includes(candidate.status)) return view;
    const lookup = await flutterwave.client.lookup(reference, transactionId);
    if (lookup.kind !== "found") return view;
    const verified = lookup.transaction, state = verified.status.toLowerCase();
    if (verified.reference !== candidate.id || !flutterwaveTransactionId.safeParse(verified.id).success || transactionId && verified.id !== transactionId) return view;
    if (["failed", "cancelled", "canceled"].includes(state)) {
      await database.transaction(async (tx) => {
        await lockMemberAccount(tx, candidate.accountId);
        await tx.tipsterSlipPurchase.updateMany({ where: { id: candidate.id, status: "pending" }, data: { status: "failed", providerTransactionId: verified.id } });
      });
      return { ...view, status: "failed" };
    }
    const amountMatches = verified.currency === "UGX" && verified.amountUgx === candidate.amountUgx
      && (verified.chargedAmountUgx === undefined || verified.chargedAmountUgx === candidate.amountUgx);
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
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx);
      await lockMemberAccount(tx, candidate.accountId);
      const row = await tx.tipsterSlipPurchase.findUnique({ where: { id: candidate.id }, include: { slip: { include: { profile: true } } } });
      if (!row) return view;
      if (row.status === "confirmed") return { ...view, status: "confirmed" };
      if (row.status !== "pending") return { ...view, status: row.status };
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${row.slip.profileId} FOR UPDATE`;
      const settings = await policyFor(tx, true), shares = tipsterSaleShares(row.amountUgx, settings.tipsterShareBasisPoints);
      const existing = await tx.tipsterLedgerEntry.findUnique({ where: { profileId_kind_providerRef: {
        profileId: row.slip.profileId, kind: "sale", providerRef: row.id } }, select: { id: true } });
      if (!existing) await tx.tipsterLedgerEntry.create({ data: { id: randomUUID(), profileId: row.slip.profileId, purchaseId: row.id,
        kind: "sale", bucket: "pending", amountUgx: shares.tipsterUgx, feeUgx: shares.platformGrossUgx, providerRef: row.id, createdAt: at } });
      const platformExisting = await tx.tipsterPlatformLedgerEntry.findUnique({ where: { providerRef: `${row.id}:sale` }, select: { id: true } });
      if (!platformExisting) await tx.tipsterPlatformLedgerEntry.create({ data: { id: randomUUID(), purchaseId: row.id, kind: "sale",
        grossShareUgx: shares.platformGrossUgx, providerFeeUgx: null, netUgx: null, providerRef: `${row.id}:sale`, createdAt: at } });
      await tx.tipsterSlipPurchase.update({ where: { id: row.id }, data: { status: "confirmed", providerTransactionId: verified.id,
        transactionRef: verified.reference, confirmedAt: at } });
      await audit(tx, row.accountId, null, "purchase-confirmed", row.id, { amountUgx: row.amountUgx, transactionId: verified.id }, at);
      return { ...view, status: "confirmed" };
    }, { isolationLevel: "ReadCommitted", timeout: 10_000 });
  }

  async function checkPurchase(member: MemberIdentity, code: string) {
    const purchase = await database.query((tx) => tx.tipsterSlipPurchase.findFirst({ where: { accountId: member.accountId, slip: { code } },
      orderBy: { createdAt: "desc" }, select: { id: true, status: true } }));
    if (!purchase) throw new TipsterError("not-found", "Purchase not found.");
    if (purchase.status === "pending") await reconcileFlutterwave(purchase.id);
    const updated = await database.query((tx) => tx.tipsterSlipPurchase.findUnique({ where: { id: purchase.id }, select: { status: true } }));
    return { status: updated?.status ?? purchase.status };
  }

  async function deleteDraft(member: MemberIdentity, id: string) {
    return database.transaction(async (tx) => {
      const profile = await approvedProfile(tx, member.accountId), at = await atFromDatabase(tx);
      const result = await tx.tipsterSlip.deleteMany({ where: { id, profileId: profile.id, status: "draft", publication: null } });
      if (result.count !== 1) throw new TipsterError("not-found", "Draft not found.");
      await audit(tx, member.accountId, member.accountId, "draft-deleted", id, undefined, at);
      return { deleted: true };
    });
  }

  async function dashboard(member: MemberIdentity) {
    return database.transaction(async (tx) => {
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
          select: { id: true, code: true, status: true, publication: { select: { priceUgx: true, totalOdds: true, selectionCount: true, publishedAt: true } } } }),
        tx.tipsterLedgerEntry.findMany({ where: { profileId: profile.id }, orderBy: { createdAt: "desc" }, take: 100,
          select: { id: true, purchaseId: true, payoutId: true, kind: true, bucket: true, amountUgx: true, feeUgx: true, createdAt: true } }),
      ]);
      const sums = Object.fromEntries(ledger.map(({ bucket, _sum }) => [bucket, _sum.amountUgx ?? 0])) as Record<string, number>;
      const reserved = payouts.filter(({ status }) => ["requested", "approved", "processing"].includes(status)).reduce((sum, payout) => sum + payout.amountUgx, 0);
      const allowanceDay = getReportingDayBounds(getReportingDate(utcInstantFromEpochMilliseconds(at.getTime())));
      const todayCount = await tx.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM TipsterSlip s JOIN TipsterSlipPublication p ON p.slipId=s.id
        WHERE s.profileId=${profile.id} AND p.publishedAt>=${new Date(allowanceDay.startInclusive)} AND p.publishedAt<${new Date(allowanceDay.endExclusive)}`;
      return { application: { status: profile.application.status, nickname: profile.application.nickname, payoutProvider: profile.application.payoutProvider,
          payoutPhone: profile.application.payoutPhone, payoutAccountHolder: profile.application.payoutAccountHolder,
          payoutVerifiedAt: profile.application.payoutVerifiedAt?.toISOString() ?? null },
        profile: { id: publicTipsterId(profile.publicIdentity) },
        drafts: drafts.map(({ id, code, updatedAt }) => ({ id, code, updatedAt: updatedAt.toISOString() })),
        slips: published.map(({ code, status, publication }) => ({ code, status, priceUgx: publication?.priceUgx ?? 0,
          totalOdds: publication?.totalOdds == null ? null : Number(publication.totalOdds), selectionCount: publication?.selectionCount ?? 0,
          publishedAt: publication?.publishedAt.toISOString() ?? null })),
        earnings: { pendingUgx: sums.pending ?? 0, availableUgx: Math.max(0, (sums.available ?? 0) - reserved), paidOutUgx: sums["paid-out"] ?? 0,
          reservedUgx: reserved }, payouts: payouts.map((item) => ({ ...item, requestedAt: item.requestedAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null })),
        ledgerEntries: ledgerEntries.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
        allowance: { publishedToday: Number(todayCount[0]?.count ?? 0n), dailyLimit: settings.dailyPublishLimit },
        pricing: { minimumPriceUgx: settings.minimumPriceUgx, maximumPriceUgx: settings.maximumPriceUgx, priceIncrementUgx: settings.priceIncrementUgx } };
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  }

  async function requestPayout(member: MemberIdentity, amountUgx: unknown) {
    if (!Number.isSafeInteger(amountUgx) || (amountUgx as number) < 1) throw new TipsterError("payout-unavailable", "Enter a valid payout amount.");
    return database.transaction(async (tx) => {
      const at = await atFromDatabase(tx), profile = await approvedProfile(tx, member.accountId, true), settings = await policyFor(tx);
      const application = await tx.tipsterApplication.findUniqueOrThrow({ where: { accountId: member.accountId } });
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
      const at = await atFromDatabase(tx), row = await tx.tipsterPayoutRequest.findUnique({ where: { id }, include: { profile: true } });
      if (!row || !canTransitionTipsterPayout(row.status, status)) throw new TipsterError("invalid-transition", "This payout cannot move to that status.");
      if ((status === "failed" || status === "cancelled") && !reason?.trim()) throw new TipsterError("invalid-transition", "Add a reason for this payout decision.");
      if (status === "paid" && !transactionRef?.trim()) throw new TipsterError("invalid-transition", "Record the confirmed disbursement reference before marking paid.");
      await tx.$queryRaw`SELECT id FROM TipsterProfile WHERE id = ${row.profileId} FOR UPDATE`;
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
      await audit(tx, row.profile.accountId, ownerId, `payout-${status}`, id, reason ? { reason: reason.slice(0, 500) } : undefined, at);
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
      const slip = await tx.tipsterSlip.findUnique({ where: { code }, include: { publication: true, profile: { select: { accountId: true, application: { select: { status: true } } } } } });
      if (!slip?.publication) throw new TipsterError("not-found", "Published slip not found.");
      if (status === "published" && slip.profile.application.status !== "approved") throw new TipsterError("invalid-transition", "A suspended tipster cannot be republished.");
      if ((status === "hidden" || status === "suspended") && !reason?.trim()) throw new TipsterError("invalid-transition", "Add a moderation reason.");
      const at = await atFromDatabase(tx);
      await tx.tipsterSlip.update({ where: { id: slip.id }, data: { status, moderatedAt: at, moderatedBy: ownerId,
        moderationReason: status === "published" ? null : reason!.trim().slice(0, 500) } });
      await audit(tx, slip.profile.accountId, ownerId, `slip-${status}`, slip.id, status === "published" ? undefined : { reason: reason!.trim().slice(0, 500) }, at);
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

  return Object.freeze({ submitApplication, readApplication, readAdminApplications, reviewApplication, searchFixtures,
    saveDraft, readDraft, publishDraft, deleteDraft, dailyAllowance, publicFeed, readSlip, purchasedSlips, purchaseSlip, checkPurchase, reconcileFlutterwave, dashboard, requestPayout, reviewPayout,
    readAdminPayouts, readSettings, moderateSlip, updateSettings, hasPublicId });
}
