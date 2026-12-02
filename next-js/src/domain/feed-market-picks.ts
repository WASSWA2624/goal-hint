import { total15MarketKey } from "./extended-markets.ts";
import { legacyForecastOutcome } from "./legacy-goal-market-identities.ts";
import type { RegisteredMarketFamily } from "./market-registry.ts";
import { marketSelections, type MarketFamily, type SelectionFor } from "./markets.ts";
import { predictionPickCatalogue, predictionPickDefinition } from "./prediction-pick-catalogue.ts";
import { publicPolicy } from "./public-policy.ts";
import type { GoalMarketDefinition } from "./score-distribution-markets.ts";

type LegacyFeedMarketPick = { [Family in MarketFamily]: `${Family}:${SelectionFor<Family>}` }[MarketFamily];
type RegisteredFeedMarketPick = `goal:${string}~${string}`;
export type FeedMarketPick = LegacyFeedMarketPick | `total-goals:${"over" | "under"}-1.5` | RegisteredFeedMarketPick;
export type FeedMarketPickIdentity = Readonly<{ id: FeedMarketPick; family: RegisteredMarketFamily;
  marketKey: string; selection: string; definition: GoalMarketDefinition; legacy?: Readonly<{ family: MarketFamily; selection: string }> }>;

export const feedAutomaticMarketFamilies = [...publicPolicy.markets, "team-goals"] as const;
export type FeedAutomaticMarketFamily = typeof feedAutomaticMarketFamilies[number];

/** The unified picker covers regulation markets and exact binary goal lines. */
export function feedAutomaticMarketFamily({ family, definition }: Pick<FeedMarketPickIdentity, "family" | "definition">): FeedAutomaticMarketFamily | null {
  if (definition.period !== "full-time") return null;
  const rule = definition.selections[0]?.rule;
  switch (family) {
    case "match-result": return rule?.kind === "result" ? family : null;
    case "double-chance": return rule?.kind === "double-chance" ? family : null;
    case "both-teams-to-score": return rule?.kind === "both-teams-score" ? family : null;
    case "total-goals": return rule?.kind === "total" && rule.metric === "total" ? family : null;
    case "team-goals": return rule?.kind === "total" && rule.metric !== "total" ? family : null;
    default: return null;
  }
}

export function canonicalFeedAutomaticMarkets(values: readonly string[]): FeedAutomaticMarketFamily[] | null {
  const ordered = feedAutomaticMarketFamilies.filter((family) => values.includes(family));
  return ordered.length === values.length ? ordered : null;
}

const canonicalId = (marketKey: string, selection: string) => `${marketKey}~${selection}` as RegisteredFeedMarketPick;

/** URL aliases retain their original identity; the registry supplies the exact period, line, team and outcome. */
export function feedMarketPickIdentity(value: string): FeedMarketPickIdentity | null {
  if (typeof value !== "string") return null;
  const delimiter = value.indexOf("~");
  if (delimiter === -1) return legacyAliases.get(value) ?? null;
  const marketKey = value.slice(0, delimiter), selection = value.slice(delimiter + 1);
  const entry = predictionPickDefinition(marketKey, selection);
  return entry ? identity(entry.family, entry.definition, selection) : null;
}

function identity(family: RegisteredMarketFamily, definition: GoalMarketDefinition, selection: string): FeedMarketPickIdentity {
  const marketKey = definition.key, legacy = legacyForecastOutcome(marketKey, selection);
  const id = legacy ? `${legacy.family}:${legacy.selection}` as LegacyFeedMarketPick
    : marketKey === total15MarketKey && (selection === "over" || selection === "under") ? `total-goals:${selection}-1.5` as const
      : canonicalId(marketKey, selection);
  return { id, family, marketKey, selection, definition, ...(legacy ? { legacy } : {}) };
}
const catalogueIdentities = predictionPickCatalogue.map(({ family, definition, pickKey }) => identity(family, definition, pickKey));
const legacyAliases = new Map<string, FeedMarketPickIdentity>(catalogueIdentities.filter(({ id }) => !id.includes("~"))
  .map((entry) => [entry.id, entry]));

export const predictionCatalogueFeedPicks: readonly FeedMarketPick[] = Object.freeze(catalogueIdentities.map(({ id }) => id));
const aliasOrder: readonly FeedMarketPick[] = [
  ...publicPolicy.markets.flatMap((family) => marketSelections[family].map((selection) => `${family}:${selection}` as LegacyFeedMarketPick)),
  "total-goals:over-1.5", "total-goals:under-1.5",
];

export function feedMarketPickId(marketKey: string, selection: string): FeedMarketPick | null {
  return feedMarketPickIdentity(canonicalId(marketKey, selection))?.id ?? null;
}
export function canonicalFeedMarketPicks(values: readonly string[]): FeedMarketPick[] | null {
  const picks = new Set<FeedMarketPick>();
  for (const value of values) {
    const identity = feedMarketPickIdentity(value);
    if (!identity || picks.has(identity.id)) return null;
    picks.add(identity.id);
  }
  const aliases = aliasOrder.filter((id) => picks.delete(id));
  return [...aliases, ...[...picks].sort()];
}
