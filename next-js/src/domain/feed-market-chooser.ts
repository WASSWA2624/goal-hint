import type { Messages } from "../i18n/messages.ts";
import { expandFeedMarketGroups, feedMarketPickIdentity, feedPicksForMarketGroup, feedTeamGoalMarketGroups,
  type FeedMarketGroupId, type FeedMarketPick } from "./feed-market-picks.ts";
import { doubleChanceTotal25MarketKey, isSupportedRegulationGoalMarket, resultTotal25MarketKey } from "./goal-market-definitions.ts";
import { marketFilterCategoryLabel } from "./market-filter-search.ts";
import { marketDisplayName } from "./prediction-label.ts";

const requestedGroups: readonly FeedMarketGroupId[] = ["match-result", "double-chance", "total-goals", "both-teams-to-score", ...feedTeamGoalMarketGroups,
  doubleChanceTotal25MarketKey, resultTotal25MarketKey];
const picksByGroup = new Map<FeedMarketGroupId, readonly FeedMarketPick[]>();
for (const group of requestedGroups) {
  const picks = new Set<FeedMarketPick>();
  for (const pick of feedPicksForMarketGroup(group)) {
    const identity = feedMarketPickIdentity(pick);
    if (!identity || !isSupportedRegulationGoalMarket(identity.definition.key)) continue;
    picks.add(identity.id);
  }
  if (picks.size) picksByGroup.set(group, [...picks]);
}

/** Expose active supported markets without dropping historical pick identities. */
export const matchesMarketChooserGroups: readonly FeedMarketGroupId[] = Object.freeze([...picksByGroup.keys()]);
export const matchesMarketChooserPicks: readonly FeedMarketPick[] = Object.freeze([...new Set([...picksByGroup.values()].flat())]);
const allowedPicks = new Set(matchesMarketChooserPicks);
const emptyPicks: readonly FeedMarketPick[] = [];
const teamGoalPicks = Object.freeze(feedTeamGoalMarketGroups.flatMap(group => picksByGroup.get(group) ?? emptyPicks));

export function matchesMarketPicksForGroup(group: FeedMarketGroupId): readonly FeedMarketPick[] {
  return group === "team-goals" ? teamGoalPicks : picksByGroup.get(group) ?? emptyPicks;
}

export function matchesMarketChooserGroupLabel(messages: Pick<Messages, "text">, group: FeedMarketGroupId): string {
  switch (group) {
    case "home-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "home" });
    case "away-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "away" });
    case doubleChanceTotal25MarketKey: return messages.text("feed.filters.doubleChanceAndTotalGoals");
    case resultTotal25MarketKey: return messages.text("feed.filters.matchResultAndTotalGoals");
    case "match-result": case "double-chance": case "total-goals": case "both-teams-to-score": case "team-goals":
      return marketFilterCategoryLabel(messages, group);
    default: return group;
  }
}

export function isMatchesMarketChooserPick(pick: FeedMarketPick): boolean {
  return allowedPicks.has(pick);
}

/** Automatic uses the stored group. Expose it only when that entire group is offered. */
export function supportsMatchesMarketAutomatic(group: FeedMarketGroupId): boolean {
  return expandFeedMarketGroups([group]).every(id => {
    const picks = feedPicksForMarketGroup(id);
    return picks.length > 0 && picks.every(isMatchesMarketChooserPick);
  });
}
