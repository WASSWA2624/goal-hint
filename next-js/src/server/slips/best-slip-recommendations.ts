import "server-only";
import { countryPricingEnabled, activeMappingVersion } from "../risk/rollout.ts";

import { canonicalSlipOutcome } from "../../domain/slip-markets.ts";
import { getPublicationDeadline } from "../../domain/calendar.ts";
import { total15MarketKey, type FeaturedPrediction } from "../../domain/extended-markets.ts";
import { displayMarketOddsPrice } from "../../domain/in-play-odds.ts";
import { legacyForecastOutcome } from "../../domain/legacy-goal-market-identities.ts";
import { decideLocalFeaturedPick, localFeaturedBookmakerBetIds, localFeaturedQuoteScopeReason,
  probabilityFirstTieredFeaturedDecisionVersion, verifiedLocalFeaturedBinding } from "../../domain/local-featured-decision.ts";
import type { StoredMatchFeedRecord } from "../../domain/match-feed.ts";
import { officialBestPickQuoteIsEligible, type OfficialBestPickDecision } from "../../domain/official-best-pick.ts";
import { additionalSlipGoalMarket, additionalSlipGoalSelection, isSlipMarketSelection, isTotal15SlipSelection,
  total15Direction, type SlipTotal15Forecast } from "../../domain/slip-markets.ts";
import { editorialSlipOfferSchema, type EditorialSlipOffer } from "../../domain/slip-quote.ts";
import type { SlipForecastReference, SlipSelection } from "../../domain/slip-builder.ts";
import { evidenceFingerprint } from "../evidence/evidence-input.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { readAcceptedBatchOfficialPicks } from "../matches/batch-official-picks.ts";
import { readOfficialFeaturedDecisions } from "../matches/official-best-pick-store.ts";
import { collectUpcomingLocalFeaturedCandidates, upcomingFeaturedPick } from "../matches/upcoming-featured-pick.ts";
import { displayQuote } from "../odds/display-quote.ts";
import { storedCurrentBookmakerQuotes, type StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import { projectFeaturedGoalMarkets, readFeaturedGoalMarkets, type FeaturedGoalMarkets } from "../predictions/extended-market-read.ts";
import { storedRevisions } from "../predictions/history-read.ts";
import { qualifiedEditorialSlipRevision } from "./slip-forecast.ts";
import { projectSlipTotal15Forecast, readSlipGoalExtensions, storedSlipTotal15Forecasts } from "./slip-goal-forecast.ts";

type QuoteOccurrence = Readonly<{ fixtureId: string; kickoffAt: number }>;
type PricedFeaturedSelection = SlipSelection & { forecast: SlipForecastReference; offer: EditorialSlipOffer };

export function exactOffer(quotes: StoredCurrentBookmakerQuotes | undefined, occurrence: QuoteOccurrence,
  marketKey: string, selection: string, at: number): EditorialSlipOffer | null {
  const binding = verifiedLocalFeaturedBinding(marketKey, selection);
  if (!quotes || !binding || localFeaturedQuoteScopeReason({ ...occurrence, quotes, decisionAt: at, quotesPermitted: true })) return null;
  const best = displayQuote(quotes, binding, at);
  const offer = editorialSlipOfferSchema.safeParse(best?.quote);
  return offer.success ? offer.data : null;
}

export function currentFeaturedSlipForecast(record: StoredMatchFeedRecord, at: number) {
  const { forecast, fixtureId, kickoffAt, cycleId } = record;
  if (!forecast || forecast.updateDelayed || forecast.publishedAt > at || !cycleId || kickoffAt === null ||
    forecast.publishedAt >= getPublicationDeadline(kickoffAt) || record.status !== "scheduled" || record.cycle?.state !== "open" ||
    record.cycle.mode !== "current" || record.update.prediction !== "current" || at >= getPublicationDeadline(kickoffAt)) return null;
  return { fixtureId, kickoffAt, homeTeam: record.homeTeam, awayTeam: record.awayTeam,
    forecast: { cycleId, revisionId: forecast.revisionId, publishedAt: forecast.publishedAt } };
}

type SlipFeaturedPick = Pick<FeaturedPrediction, "key" | "family" | "selection" | "probability" | "source">;

function supportedFeaturedSlipPick(forecast: NonNullable<StoredMatchFeedRecord["forecast"]>, pick: SlipFeaturedPick,
  total15: SlipTotal15Forecast | undefined, includeAdditionalGoals: boolean) {
  if (pick.source !== "local-engine") return null;
  const additional = includeAdditionalGoals ? additionalSlipGoalMarket(pick.key) : undefined;
  if (additional && pick.selection !== "over" && pick.selection !== "under") return null;
  if (!additional && pick.key !== pick.family && pick.key !== total15MarketKey) return null;
  const family = additional?.family ?? pick.family;
  const selection = additional ? pick.selection === "over" ? additional.over : additional.under
    : pick.key === total15MarketKey ? `${pick.selection}-1.5` : pick.selection;
  if (!isSlipMarketSelection(family, selection)) return null;
  // Additional totals are checked against the sealed goal extension after exact prices are established.
  if (!additional) {
    const market = forecast.markets.find((entry) => entry.market.family === pick.family);
    const supported = isTotal15SlipSelection(selection) ? total15?.source === "local-poisson" && total15.probabilities[selection] === pick.probability
      : market?.market.source === pick.source && (!market.outcome || market.outcome.status === "pending") &&
        (market.market.probabilities as Readonly<Record<string, number>>)[selection] === pick.probability;
    if (!supported) return null;
  }
  return { family, selection, probability: pick.probability, source: pick.source };
}

function featuredSlipCandidates(record: StoredMatchFeedRecord, goals: FeaturedGoalMarkets | undefined,
  quotes: StoredCurrentBookmakerQuotes | undefined, total15: SlipTotal15Forecast | undefined, at: number,
  includeAdditionalGoals: boolean, official?: OfficialBestPickDecision, acceptedBatch?: boolean): PricedFeaturedSelection[] {
  const reference = currentFeaturedSlipForecast(record, at);
  if (!reference) return [];
  const pick = upcomingFeaturedPick(record, goals, quotes, at, true, official);
  if (!pick?.featuredQuote || !pick.odds) return [];
  const supported = supportedFeaturedSlipPick(record.forecast!, pick, total15, includeAdditionalGoals);
  if (!supported) return [];
  const [quotedMarket, quotedSelection] = official?.status === "priced" ? [official.marketKey, official.selection] : [pick.key, pick.selection];
  const offer = exactOffer(quotes, reference, quotedMarket, quotedSelection, at);
  if (!offer || official?.status === "priced" && !officialBestPickQuoteIsEligible(offer, at, official.policy)) return [];
  // A batch's audited choice can use a newly verified offer for the same outcome.
  if (!acceptedBatch) {
    const { snapshotId: _snapshotId, receiptId: _receiptId, ...featuredQuote } = offer;
    void _snapshotId; void _receiptId;
    if (evidenceFingerprint(featuredQuote) !== evidenceFingerprint(pick.featuredQuote)) return [];
  }
  return [
    { ...reference, ...supported, competition: record.competition, odds: displayMarketOddsPrice(offer.decimal), oddsBasis: "bookmaker",
      ...(pick.confidence === undefined ? {} : { confidence: pick.confidence }),
      bookmaker: { id: offer.bookmakerId, name: offer.bookmakerName }, offer },
  ];
}

export async function readSlipBatchDecisions(tx: Prisma.TransactionClient, occurrences: readonly Readonly<{
  fixtureId: string; kickoffAt: number | null; cycleId?: string | null;
  forecast?: Readonly<{ revisionId: string; cycleId?: string; publishedAt: number }> | null;
}>[], runId: string, at: number) {
  const ids = occurrences.flatMap(({ forecast }) => forecast ? [forecast.revisionId] : []);
  const accepted = await readAcceptedBatchOfficialPicks(tx, ids, at);
  const decisions = new Map<string, OfficialBestPickDecision>();
  for (const { fixtureId, kickoffAt, cycleId, forecast } of occurrences) {
    if (!forecast) continue;
    const member = accepted.get(forecast.revisionId);
    if (member?.runId === runId && member.fixtureId === fixtureId && member.cycleId === (cycleId ?? forecast.cycleId) && member.kickoffAt === kickoffAt
        && member.publishedAt === forecast.publishedAt && member.decision) decisions.set(forecast.revisionId, member.decision);
  }
  return decisions;
}

async function readFeaturedSlipInputs(tx: Prisma.TransactionClient, upcoming: readonly StoredMatchFeedRecord[], at: number,
  officialFeaturedOnly?: true, batchRunId?: string) {
  const revisionIds = upcoming.map(({ forecast }) => forecast!.revisionId);
  const official = batchRunId ? await readSlipBatchDecisions(tx, upcoming, batchRunId, at) : await readOfficialFeaturedDecisions(tx, revisionIds, at);
  const quoteOccurrences = officialFeaturedOnly
    ? upcoming.filter(({ forecast }) => official.get(forecast!.revisionId)?.status === "priced") : upcoming;
  const total15Occurrences = officialFeaturedOnly ? quoteOccurrences.filter(({ forecast }) => {
    const decision = official.get(forecast!.revisionId);
    return decision?.status === "priced" && decision.marketKey === total15MarketKey;
  }) : upcoming;
  const [goals, quotes, total15] = await Promise.all([
    readFeaturedGoalMarkets(tx, officialFeaturedOnly ? [] : revisionIds.filter((revisionId) => !official.has(revisionId))),
    storedCurrentBookmakerQuotes(tx, quoteOccurrences, at, localFeaturedBookmakerBetIds),
    storedSlipTotal15Forecasts(tx, total15Occurrences, at),
  ]);
  return { goals, quotes, total15, official };
}

export async function readFeaturedSlipSelections(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], at: number,
  readInputs = readFeaturedSlipInputs, includeAdditionalGoals = false, officialFeaturedOnly?: true, batchRunId?: string) {
  const upcoming = records.filter(({ forecast, kickoffAt }) => forecast && kickoffAt !== null && at < getPublicationDeadline(kickoffAt));
  if (!upcoming.length) return [];
  const { goals, quotes, total15, official } = await readInputs(tx, upcoming, at, officialFeaturedOnly, batchRunId);
  const priced = upcoming.flatMap((record) => {
    const revisionId = record.forecast!.revisionId;
    const decision = official?.get(revisionId);
    if ((officialFeaturedOnly || batchRunId) && decision?.status !== "priced") return [];
    return featuredSlipCandidates(record, goals.get(revisionId), quotes.get(record.fixtureId), total15[record.fixtureId],
      at, includeAdditionalGoals, decision, batchRunId !== undefined);
  });
  const additionalRevisions = [...new Set(priced.flatMap(({ selection, forecast }) =>
    additionalSlipGoalSelection(selection) ? [forecast.revisionId] : []))];
  const [revisions, extensions] = await Promise.all([
    storedRevisions(tx, priced.map(({ forecast }) => forecast.revisionId)), readSlipGoalExtensions(tx, additionalRevisions),
  ]);
  return priced.filter((selection) => {
    const { revisionId } = selection.forecast;
    return qualifiedEditorialSlipRevision(selection, revisions.get(revisionId), extensions.get(revisionId), at);
  });
}

/** Find forecast-qualified fixtures that could supply a supported featured pick if a suitable quote arrives. */
export async function readPotentialFeaturedSlipFixtures(tx: Prisma.TransactionClient, records: readonly StoredMatchFeedRecord[], at: number) {
  const current = records.flatMap((record) => {
    const reference = currentFeaturedSlipForecast(record, at);
    return reference ? [{ record, reference }] : [];
  });
  if (!current.length) return [];
  const revisionIds = current.map(({ reference }) => reference.forecast.revisionId);
  const [revisions, extensions, official] = await Promise.all([storedRevisions(tx, revisionIds), readSlipGoalExtensions(tx, revisionIds),
    readOfficialFeaturedDecisions(tx, revisionIds, at)]);
  return current.flatMap(({ record, reference }) => {
    const { revisionId } = reference.forecast;
    const extension = extensions.get(revisionId) ?? null;
    const total15 = projectSlipTotal15Forecast(extension, reference.fixtureId, reference.kickoffAt, reference.forecast, at) ?? undefined;
    const goals = extension ? projectFeaturedGoalMarkets(extension.markets) : undefined;
    const outcomes = collectUpcomingLocalFeaturedCandidates(record.forecast, goals)?.flatMap(({ outcome, pick }) => {
      if (!verifiedLocalFeaturedBinding(outcome.marketKey, outcome.selection)) return [];
      const supported = supportedFeaturedSlipPick(record.forecast!, { ...pick, probability: outcome.settlementProbabilities.win },
        total15, true);
      return supported && qualifiedEditorialSlipRevision({ ...reference, ...supported }, revisions.get(revisionId), extension, at)
        ? [outcome] : [];
    });
    const saved = official.get(revisionId);
    if (saved) {
      if (saved.status === "priced") return [record.fixtureId];
      return outcomes?.length && (saved.reason === "no-verified-odds" || saved.reason === "no-comparable-quote" ||
        saved.reason === "below-minimum-odds") ? [record.fixtureId] : [];
    }
    // Target odds collection for forecasts that could qualify once a quote arrives.
    const decision = decideLocalFeaturedPick({ ...reference, decisionAt: at, outcomes: outcomes ?? [], quotes: null, quotesPermitted: true },
      probabilityFirstTieredFeaturedDecisionVersion);
    return decision.status === "forecast-only" ? [record.fixtureId] : [];
  });
}

export async function lockFeaturedSlipOdds(tx: Prisma.TransactionClient, fixtureIds: readonly string[]) {
  if (!fixtureIds.length) return [];
  return tx.$queryRaw<{ fixtureId: string }[]>(Prisma.sql`SELECT fixtureId FROM FixtureOddsState
    WHERE fixtureId IN (${Prisma.join([...fixtureIds].sort())}) ORDER BY fixtureId LOCK IN SHARE MODE`);
}

/** The fixture locks are already held. Hold the current odds state through the publication commit. */
export async function verifyFeaturedSlipOffers(tx: Prisma.TransactionClient, selections: readonly SlipSelection[], at: number,
  readQuotes = storedCurrentBookmakerQuotes, readOfficial = readOfficialFeaturedDecisions, officialFeaturedOnly = false, batchRunId?: string) {
  if (!selections.length) return false;
  // The caller locks and verifies every exact default quote and binds the current
  // forecast. Official Best Pick and API reference receipts remain independent.
  if (countryPricingEnabled() && selections.some(p => p.bookingQuote)) {
    return selections.every(p => p.source === "local-engine" && !!p.forecast && !!p.bookmaker &&
      p.bookingQuote?.version === activeMappingVersion() && p.bookingQuote.targetId === p.bookmaker.id &&
      p.bookingQuote.checkedAt <= at && at < p.bookingQuote.expiresAt && p.bookingQuote.price === p.odds &&
      !!canonicalSlipOutcome(p.family, p.selection));
  }
  const ids = [...new Set(selections.map(({ fixtureId }) => fixtureId))];
  const locked = await lockFeaturedSlipOdds(tx, ids);
  if (locked.length !== ids.length) return false;
  const [quotes, officialPicks] = await Promise.all([readQuotes(tx, selections, at, localFeaturedBookmakerBetIds), batchRunId
    ? readSlipBatchDecisions(tx, selections, batchRunId, at)
    : readOfficial(tx, selections.flatMap(({ forecast }) => forecast ? [forecast.revisionId] : []), at)]);
  return selections.every(({ fixtureId, kickoffAt, forecast, family, selection, probability, source, offer, bookingQuote }) => {
    const additional = additionalSlipGoalSelection(selection);
    if (!offer || additional && additional.family !== family) return false;
    const [marketKey, choice] = additional ? [additional.key, selection === additional.over ? "over" : "under"]
      : isTotal15SlipSelection(selection) ? [total15MarketKey, total15Direction(selection)] : [family, selection];
    const official = forecast && officialPicks.get(forecast.revisionId);
    if ((officialFeaturedOnly || batchRunId) && (source !== "local-engine" || official?.status !== "priced")) return false;
    if (bookingQuote && official && official.status !== "priced") return false;
    if (official && !bookingQuote) {
      if (official.status !== "priced" || official.probability !== probability) return false;
      const legacy = legacyForecastOutcome(official.marketKey, official.selection);
      if ((legacy?.family ?? official.marketKey) !== marketKey || (legacy?.selection ?? official.selection) !== choice) return false;
    }
    const canonical = bookingQuote && canonicalSlipOutcome(family, selection);
    const current = exactOffer(quotes.get(fixtureId), { fixtureId, kickoffAt }, canonical?.marketKey ?? marketKey, canonical?.pickKey ?? choice, at);
    if (bookingQuote && official && !officialBestPickQuoteIsEligible({ ...offer, decimal: bookingQuote.price,
      observedAt: bookingQuote.checkedAt, checkedAt: bookingQuote.checkedAt, providerUpdatedAt: null }, at, official.policy)) return false;
    return !!current && (!official || officialBestPickQuoteIsEligible(current, at, official.policy)) &&
      evidenceFingerprint(current) === evidenceFingerprint(offer);
  });
}
