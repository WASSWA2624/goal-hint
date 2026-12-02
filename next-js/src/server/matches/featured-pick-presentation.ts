import "server-only";

import type { FeaturedPrediction } from "../../domain/extended-markets.ts";
import { feedMarketPickIdentity } from "../../domain/feed-market-picks.ts";
import { isPricedOnlyLocalFeaturedDecision } from "../../domain/local-featured-decision.ts";
import { isMarketFamily } from "../../domain/markets.ts";
import { officialBestPickDecisionVersion, type FeaturedPickDecision } from "../../domain/official-best-pick.ts";
import { marketDisplayName, marketDisplayPick } from "../../domain/prediction-label.ts";
import { createMessages } from "../../i18n/messages.ts";

type FeaturedIdentity = Pick<FeaturedPrediction, "key" | "family" | "label" | "code" | "selection" | "selectionLabel">;

/** Keep legacy aliases and extended labels identical across read-time and frozen decisions. */
export function featuredPickIdentity(marketKey: string, selection: string, locale: string): FeaturedIdentity | null {
  const identity = feedMarketPickIdentity(isMarketFamily(marketKey) ? `${marketKey}:${selection}` : `${marketKey}~${selection}`);
  if (!identity) return null;
  const { definition, legacy } = identity;
  const choice = definition.selections.find(({ key }) => key === identity.selection)!;
  const messages = createMessages(locale);
  const context = { marketKey: legacy?.family ?? identity.marketKey, marketLabel: definition.label, rule: choice.rule, label: choice.label };
  return { key: legacy?.family ?? marketKey, family: legacy?.family ?? "total-goals",
    label: marketDisplayName(messages, context), code: legacy ? null : definition.code,
    selection: legacy?.selection ?? selection,
    selectionLabel: marketDisplayPick(messages, legacy?.selection ?? selection, context) };
}

/** Convert a sealed selection without making a fresh odds choice or exposing private receipt identities. */
export function toFeaturedLocalDecision(decision: FeaturedPickDecision, locale = "en", oddsPermitted = true,
  knownIdentity?: FeaturedIdentity): (FeaturedPrediction & { source: "local-engine" }) | null {
  if (decision.status === "abstained" || !oddsPermitted && (decision.version === officialBestPickDecisionVersion ||
    isPricedOnlyLocalFeaturedDecision(decision.version))) return null;
  const identity = knownIdentity ?? featuredPickIdentity(decision.marketKey, decision.selection, locale);
  if (!identity) return null;
  const base = { ...identity, probability: decision.probability, source: "local-engine" as const };
  if (decision.status === "forecast-only") return { ...base, tier: "forecast-only", odds: null, forecastOnlyReason: decision.reason };
  const tier = "tier" in decision ? decision.tier : undefined;
  if (!oddsPermitted) return { ...base, odds: null, ...(tier ? { tier: "forecast-only", forecastOnlyReason: "odds-not-permitted" } : {}) };
  const { snapshotId: _snapshotId, receiptId: _receiptId, ...featuredQuote } = decision.quote;
  void _snapshotId; void _receiptId;
  return { ...base, odds: featuredQuote.decimal, featuredQuote, featuredExpectedNetReturn: decision.expectedNetReturn,
    ...(decision.version === officialBestPickDecisionVersion ? { confidence: decision.confidence } : {}),
    ...(tier ? { tier } : {}) };
}
