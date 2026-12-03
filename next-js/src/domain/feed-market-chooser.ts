import { expandFeedMarketGroups, feedMarketPickIdentity, feedPicksForMarketGroup, feedTeamGoalMarketGroups,
  type FeedMarketGroupId, type FeedMarketPick } from "./feed-market-picks.ts";
import { binaryGoalLines } from "./goal-market-lines.ts";

const requestedGroups: readonly FeedMarketGroupId[] = ["match-result", "double-chance", "total-goals", "both-teams-to-score", ...feedTeamGoalMarketGroups,
  "goal:full-time:combination:double-chance:total:2.5", "goal:full-time:combination:result:total:2.5"];
const goalLines: ReadonlySet<number> = new Set(binaryGoalLines);
const picksByGroup = new Map<FeedMarketGroupId, readonly FeedMarketPick[]>();
for (const group of requestedGroups) {
  const picks = new Set<FeedMarketPick>();
  for (const pick of feedPicksForMarketGroup(group)) {
    const identity = feedMarketPickIdentity(pick);
    if (!identity || identity.definition.period !== "full-time") continue;
    const rule = identity.definition.selections.find(({ key }) => key === identity.selection)?.rule;
    if (rule?.kind === "total" && !goalLines.has(rule.line)) continue;
    picks.add(identity.id);
  }
  if (picks.size) picksByGroup.set(group, [...picks]);
}

/** The Matches chooser exposes a subset of the stored engine and API catalogue. */
export const matchesMarketChooserGroups: readonly FeedMarketGroupId[] = Object.freeze([...picksByGroup.keys()]);
export const matchesMarketChooserPicks: readonly FeedMarketPick[] = Object.freeze([...new Set([...picksByGroup.values()].flat())]);
const allowedPicks = new Set(matchesMarketChooserPicks);
const emptyPicks: readonly FeedMarketPick[] = [];
const teamGoalPicks = Object.freeze(feedTeamGoalMarketGroups.flatMap(group => picksByGroup.get(group) ?? emptyPicks));

export function matchesMarketPicksForGroup(group: FeedMarketGroupId): readonly FeedMarketPick[] {
  return group === "team-goals" ? teamGoalPicks : picksByGroup.get(group) ?? emptyPicks;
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
