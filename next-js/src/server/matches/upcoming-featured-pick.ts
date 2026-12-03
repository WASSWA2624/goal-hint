import "server-only";

import { getPublicationDeadline } from "../../domain/calendar.ts";
import type { FeaturedPrediction } from "../../domain/extended-markets.ts";
import type { StoredFixtureSnapshot } from "../../domain/fixture-snapshot.ts";
import { binaryFeaturedSettlement, decideLocalFeaturedPick, localFeaturedQuoteScopeReason } from "../../domain/local-featured-decision.ts";
import { rankFixtureOutcomes } from "../../domain/market-ranking.ts";
import type { AcceptedMarket } from "../../domain/markets.ts";
import type { OfficialBestPickDecision } from "../../domain/official-best-pick.ts";
import { marketDisplayName, marketDisplayPick } from "../../domain/prediction-label.ts";
import { preMatchReferenceOddsFreshMs } from "../../domain/reference-odds.ts";
import { createMessages } from "../../i18n/messages.ts";
import { projectBookmakerOdds } from "../odds/bookmaker-odds-read.ts";
import type { StoredCurrentBookmakerQuotes } from "../odds/odds-mysql-store.ts";
import type { FeaturedGoalMarkets } from "../predictions/extended-market-read.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { toFeaturedLocalDecision } from "./featured-pick-presentation.ts";
import { readOfficialFeaturedDecisions } from "./official-best-pick-store.ts";
import { readForecastPricingOccurrences, readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";

const messages = createMessages("en");
const fullTimeTotal25 = "goal:full-time:totals:total:2.5:binary";
type Candidate = Parameters<typeof decideLocalFeaturedPick>[0]["outcomes"][number];

type FeaturedOccurrence = Pick<StoredFixtureSnapshot, "fixtureId" | "cycleId" | "kickoffAt" | "status"> & Readonly<{
  cycle?: Readonly<{ state: string }> | null;
  forecast: Readonly<{ revisionId: string; publishedAt: number }> | null;
}>;

/** Read sealed current decisions using the same eligibility checks as the featured display. */
async function readUpcomingOfficialDecisions(tx: Prisma.TransactionClient, fixtures: readonly FeaturedOccurrence[], asOf: number) {
  const expected = new Map<string, { cycleId: string; revisionId: string; kickoffAt: number }>();
  for (const { fixtureId, cycleId, cycle, kickoffAt, status, forecast } of fixtures) {
    if (status !== "scheduled" || cycle?.state !== "open" || !cycleId || kickoffAt === null || !forecast ||
        asOf >= getPublicationDeadline(kickoffAt) || forecast.publishedAt > asOf) continue;
    expected.set(fixtureId, { cycleId, revisionId: forecast.revisionId, kickoffAt });
  }
  const applicable = (await readForecastPricingOccurrences(tx, [...expected.keys()], asOf, expected)).filter(({ fixtureId, kickoff, state }) =>
    state === "open" && kickoff.getTime() === expected.get(fixtureId)?.kickoffAt);
  const official = await readOfficialFeaturedDecisions(tx, applicable.map(({ revisionId }) => revisionId), asOf);
  return { applicable, expected, official };
}

export async function countUpcomingOfficialFeaturedPicks(tx: Prisma.TransactionClient, fixtures: readonly FeaturedOccurrence[], asOf: number) {
  const { applicable, official } = await readUpcomingOfficialDecisions(tx, fixtures, asOf);
  return applicable.filter(({ revisionId }) => official.get(revisionId)?.status === "priced").length;
}

/** Use one observed snapshot for the saved official selection and its priced fallback. */
export async function readUpcomingFeaturedCoverage(tx: Prisma.TransactionClient, fixtures: readonly FeaturedOccurrence[],
  asOf: number, oddsPermitted: boolean, locale = "en") {
  const eligible = new Set<string>();
  const available = new Map<string, FeaturedPrediction>();
  if (!oddsPermitted) return { eligible, available };
  const { applicable, expected, official } = await readUpcomingOfficialDecisions(tx, fixtures, asOf);
  for (const { fixtureId, revisionId } of applicable) {
    eligible.add(fixtureId);
    const decision = official.get(revisionId);
    const pick = decision?.status === "priced" ? toFeaturedLocalDecision(decision, locale) : null;
    if (pick) available.set(fixtureId, pick);
  }
  const remaining = applicable.filter(({ fixtureId }) => !available.has(fixtureId)).map(({ fixtureId }) => fixtureId);
  for (const [fixtureId, pick] of await readPricedForecastFallbacks(tx, remaining, asOf, oddsPermitted, locale, expected))
    available.set(fixtureId, pick);
  return { eligible, available };
}

export async function readUpcomingFeaturedOutcomes(tx: Prisma.TransactionClient, fixtures: readonly FeaturedOccurrence[],
  asOf: number, oddsPermitted: boolean, locale = "en"): Promise<ReadonlyMap<string, FeaturedPrediction>> {
  return (await readUpcomingFeaturedCoverage(tx, fixtures, asOf, oddsPermitted, locale)).available;
}

/** Reuse the accepted Local Engine distributions for display and read-only decision comparisons. */
export function collectUpcomingLocalFeaturedCandidates(forecast: Readonly<{ markets: readonly Readonly<{ market: AcceptedMarket }>[] }> | null,
  goals: FeaturedGoalMarkets | undefined) {
  const launch = forecast?.markets.filter(({ market }) => market.source === "local-engine") ?? [];
  if (!launch.length && !goals?.local.length) return null;
  const candidates: { outcome: Candidate; pick: Omit<FeaturedPrediction, "odds" | "probability"> }[] = [];
  for (const { market } of launch) for (const [selection, probability] of Object.entries(market.probabilities)) {
    const { family, source } = market;
    candidates.push({ outcome: { marketKey: family, selection, settlementProbabilities: binaryFeaturedSettlement(probability) },
      pick: { key: family, family, label: marketDisplayName(messages, { market: family }), code: null, selection,
        selectionLabel: marketDisplayPick(messages, selection, { market: family }), source } });
  }
  const hasLegacyTotal25 = launch.some(({ market }) => market.family === "total-goals");
  for (const market of goals?.local ?? []) for (const { key, label, settlementProbabilities } of market.selections) {
    if (!settlementProbabilities || market.key === fullTimeTotal25 && hasLegacyTotal25) continue;
    candidates.push({ outcome: { marketKey: market.key, selection: key, settlementProbabilities,
      ...(market.unrepresentedProbability === undefined ? {} : { unrepresentedProbability: market.unrepresentedProbability }) },
      pick: { key: market.key, family: "total-goals", label: marketDisplayName(messages, { marketKey: market.key, marketLabel: market.label }),
        code: market.code, selection: key, selectionLabel: marketDisplayPick(messages, key, { marketKey: market.key, label }), source: "local-engine" } });
  }
  return candidates;
}

/** Use the same private, occurrence-scoped inputs for Matches and Match Details. */
export function upcomingFeaturedPick(fixture: Pick<StoredFixtureSnapshot, "fixtureId" | "kickoffAt" | "status" | "forecast" | "marketOdds">,
  goals: FeaturedGoalMarkets | null | undefined, quotes: StoredCurrentBookmakerQuotes | null | undefined,
  decisionAt: number, quotesPermitted: boolean, official?: OfficialBestPickDecision): FeaturedPrediction | null {
  const { fixtureId, kickoffAt, forecast, marketOdds } = fixture;
  if (!forecast || fixture.status !== "scheduled" || kickoffAt === null) return null;
  const deadline = getPublicationDeadline(kickoffAt);
  if (decisionAt >= deadline || forecast.publishedAt > decisionAt || forecast.publishedAt >= deadline) return null;
  if (official) return toFeaturedLocalDecision(official, "en", quotesPermitted);
  if (goals === null) return null;
  const currentQuotes = quotes && decisionAt - quotes.checkedAt <= preMatchReferenceOddsFreshMs && quotes.provenance !== "historical-pre-match"
    && !localFeaturedQuoteScopeReason({ fixtureId, kickoffAt, decisionAt, quotes, quotesPermitted }) ? quotes : null;
  const candidates = collectUpcomingLocalFeaturedCandidates(forecast, goals);
  if (!candidates) {
    const timelyMarketOdds = quotesPermitted && marketOdds?.kind === "pre-match" && marketOdds.checkedAt <= decisionAt
      && decisionAt - marketOdds.checkedAt <= preMatchReferenceOddsFreshMs ? marketOdds : null;
    return rankFixtureOutcomes(forecast.markets, goals?.published ?? [], projectBookmakerOdds(currentQuotes, "pre-match"),
      timelyMarketOdds, forecast.recommendation);
  }
  const decision = decideLocalFeaturedPick({ fixtureId, kickoffAt, decisionAt, outcomes: candidates.map(({ outcome }) => outcome),
    quotes: currentQuotes, quotesPermitted });
  if (decision.status !== "priced") return null;
  const candidate = candidates.find(({ outcome }) => outcome.marketKey === decision.marketKey && outcome.selection === decision.selection);
  return candidate ? toFeaturedLocalDecision(decision, "en", quotesPermitted, candidate.pick) : null;
}
