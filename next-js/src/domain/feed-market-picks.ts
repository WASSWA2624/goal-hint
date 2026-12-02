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
export const feedTeamGoalMarketGroups = ["home-team-goals", "away-team-goals"] as const;
export type FeedMarketGroupId = FeedAutomaticMarketFamily | typeof feedTeamGoalMarketGroups[number] | `goal:${string}`;
export type FeedAutomaticMarketId = FeedMarketGroupId | "all";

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

export function feedMarketGroupForPick(identity: Pick<FeedMarketPickIdentity, "family" | "definition">): FeedMarketGroupId {
  const family = feedAutomaticMarketFamily(identity);
  if (family === "team-goals") {
    const rule = identity.definition.selections[0]?.rule;
    return rule?.kind === "total" && rule.metric === "home" ? "home-team-goals" : "away-team-goals";
  }
  return family ?? identity.definition.key as `goal:${string}`;
}

const groupPicks = new Map<FeedMarketGroupId, FeedMarketPick[]>();
for (const pick of catalogueIdentities) {
  const key = feedMarketGroupForPick(pick);
  const picks = groupPicks.get(key);
  if (picks) picks.push(pick.id);
  else groupPicks.set(key, [pick.id]);
}
export const feedEnabledMarketGroups: readonly FeedMarketGroupId[] = Object.freeze([...publicPolicy.markets, ...feedTeamGoalMarketGroups,
  ...[...groupPicks.keys()].filter((group) => group.startsWith("goal:")).sort()]);
export const feedMarketGroups: readonly FeedMarketGroupId[] = Object.freeze([...feedAutomaticMarketFamilies,
  ...feedTeamGoalMarketGroups, ...feedEnabledMarketGroups.filter((group) => group.startsWith("goal:"))]);
const teamGoalPicks = Object.freeze(feedTeamGoalMarketGroups.flatMap((group) => groupPicks.get(group) ?? []));
const noGroupPicks: readonly FeedMarketPick[] = Object.freeze([]);

export function feedPicksForMarketGroup(group: FeedMarketGroupId): readonly FeedMarketPick[] {
  return group === "team-goals" ? teamGoalPicks : groupPicks.get(group) ?? noGroupPicks;
}

export function expandFeedMarketGroups(groups: readonly FeedMarketGroupId[]): FeedMarketGroupId[] {
  return groups.flatMap((group) => group === "team-goals" ? [...feedTeamGoalMarketGroups] : [group]);
}

export function canonicalFeedMarketGroups(values: readonly string[]): FeedMarketGroupId[] | null {
  const requested = new Set(values);
  const ordered = feedMarketGroups.filter((group) => requested.has(group));
  const expanded = expandFeedMarketGroups(ordered);
  if (ordered.length !== values.length || new Set(expanded).size !== expanded.length) return null;
  return ordered;
}

export function canonicalFeedAutomaticMarkets(values: readonly string[]): FeedAutomaticMarketId[] | null {
  return values.length === 1 && values[0] === "all" ? ["all"] : canonicalFeedMarketGroups(values);
}

export type FeedMarketGroupsFilter = Readonly<{
  marketAutomatic?: readonly FeedAutomaticMarketId[] | undefined;
  marketAll?: readonly FeedMarketGroupId[] | undefined;
  marketExcluded?: readonly FeedMarketGroupId[] | undefined;
  marketPicks?: readonly FeedMarketPick[] | undefined;
}>;

/** Automatic mode suspends the groups with explicit manual or excluded selections. */
export function feedAutomaticMarketGroups(filter: FeedMarketGroupsFilter): FeedMarketGroupId[] {
  const automatic = filter.marketAutomatic ?? [];
  if (automatic[0] !== "all") return automatic.filter((group): group is FeedMarketGroupId => group !== "all");
  const manual = (filter.marketPicks ?? []).flatMap((pick) => {
    const identity = feedMarketPickIdentity(pick);
    return identity ? [feedMarketGroupForPick(identity)] : [];
  });
  const excluded = new Set([...expandFeedMarketGroups([...(filter.marketExcluded ?? []), ...(filter.marketAll ?? [])]), ...manual]);
  return feedEnabledMarketGroups.filter((group) => !excluded.has(group));
}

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
