import { canonicalFeedMarketPicks, expandFeedMarketGroups, feedAutomaticMarketGroups, feedEnabledMarketGroups, feedMarketGroupForPick,
  feedMarketPickIdentity, feedPicksForMarketGroup, type FeedMarketGroupId, type FeedMarketPick } from "./feed-market-picks.ts";
import { defaultMarkets, isAnyMarkets, type FeedQuery } from "./feed-query.ts";

export type FeedMarketDraft = Pick<FeedQuery, "markets" | "marketPicks" | "marketAutomatic" | "marketAll" | "marketExcluded">;

export type FeedMarketEditor = Readonly<{
  original: FeedMarketDraft;
  enabled: readonly FeedMarketGroupId[];
  automatic: readonly FeedMarketGroupId[];
  picks: readonly FeedMarketPick[];
  edited: boolean;
}>;

export function feedMarketCategory(pick: FeedMarketPick) {
  const identity = feedMarketPickIdentity(pick);
  return identity ? feedMarketGroupForPick(identity) : null;
}

export function feedMarketDraftKey(value: FeedMarketDraft): string {
  return JSON.stringify([value.markets, value.marketAutomatic ?? null, value.marketAll ?? [], value.marketExcluded ?? [], value.marketPicks ?? []]);
}

export function createFeedMarketEditor(value: FeedMarketDraft, remembered: readonly FeedMarketPick[], locked: boolean): FeedMarketEditor {
  const any = isAnyMarkets(value.markets);
  const selected = locked ? [] : [...(value.marketAll ?? []).flatMap(feedPicksForMarketGroup), ...(value.marketPicks ?? []).filter(pick => {
    const identity = feedMarketPickIdentity(pick);
    return identity && (any || value.markets.some(family => family === identity.family));
  })];
  const defaultAutomatic = !value.marketPicks?.length && !value.marketAll?.length && value.marketAutomatic === undefined;
  const automatic = locked ? value.markets : defaultAutomatic && any ? feedEnabledMarketGroups :
    defaultAutomatic ? value.markets : expandFeedMarketGroups(feedAutomaticMarketGroups(value));
  const manual = new Set(selected.map(feedMarketCategory)), automaticGroups = new Set<FeedMarketGroupId>(automatic);
  return {
    original: locked ? { markets: value.markets } : value,
    enabled: feedEnabledMarketGroups.filter(group => automaticGroups.has(group) || manual.has(group)),
    automatic,
    picks: [...new Set([...(locked ? [] : remembered.filter(pick => feedMarketPickIdentity(pick) !== null)), ...selected])],
    edited: false,
  };
}

export function activeFeedMarketPicks(editor: FeedMarketEditor): FeedMarketPick[] {
  const enabled = new Set(expandFeedMarketGroups(editor.enabled)), automatic = new Set(expandFeedMarketGroups(editor.automatic));
  return editor.picks.filter(pick => {
    const group = feedMarketCategory(pick);
    return group !== null && enabled.has(group) && !automatic.has(group);
  });
}

export function setFeedMarketGroupAutomatic(editor: FeedMarketEditor, group: FeedMarketGroupId, checked: boolean): FeedMarketEditor {
  const groups = expandFeedMarketGroups([group]), remembered = new Set(editor.picks);
  const automatic = new Set(expandFeedMarketGroups(editor.automatic)), enabled = new Set(expandFeedMarketGroups(editor.enabled));
  for (const id of groups) {
    if (checked) { automatic.add(id); enabled.add(id); }
    else {
      automatic.delete(id);
      if (!feedPicksForMarketGroup(id).some((pick) => remembered.has(pick))) enabled.delete(id);
    }
  }
  return { ...editor, automatic: [...automatic], enabled: [...enabled], edited: true };
}

export function setFeedMarketGroupAll(editor: FeedMarketEditor, group: FeedMarketGroupId, checked: boolean): FeedMarketEditor {
  const groupPicks = feedPicksForMarketGroup(group), grouped = new Set(groupPicks);
  const picks = checked ? [...new Set([...editor.picks, ...groupPicks])] : editor.picks.filter((pick) => !grouped.has(pick));
  const enabled = new Set([...expandFeedMarketGroups(editor.enabled), ...expandFeedMarketGroups([group])]);
  return setFeedMarketGroupAutomatic({ ...editor, enabled: [...enabled], picks }, group, false);
}

export function setFeedMarketPick(editor: FeedMarketEditor, pick: FeedMarketPick, checked: boolean): FeedMarketEditor {
  const group = feedMarketCategory(pick);
  if (!group) return editor;
  const picks = checked ? [...new Set([...editor.picks, pick])] : editor.picks.filter((item) => item !== pick);
  const enabled = new Set([...expandFeedMarketGroups(editor.enabled), group]);
  return setFeedMarketGroupAutomatic({ ...editor, enabled: [...enabled], picks }, group, false);
}

/** Opening or applying an untouched legacy URL preserves its original family and exact-pick intersection. */
export function applyFeedMarketEditor(editor: FeedMarketEditor, locked: boolean): FeedMarketDraft | null {
  if (!editor.edited) return editor.original;
  if (locked) {
    const markets = defaultMarkets.filter(family => editor.enabled.includes(family));
    return { markets: markets.length ? markets : [...defaultMarkets] };
  }
  const enabled = new Set(expandFeedMarketGroups(editor.enabled)), automatic = new Set(expandFeedMarketGroups(editor.automatic));
  const appliedAutomatic = feedEnabledMarketGroups.filter((group) => enabled.has(group) && automatic.has(group));
  if (!enabled.size) return null;
  if (appliedAutomatic.length === feedEnabledMarketGroups.length) return { markets: [...defaultMarkets], marketAutomatic: ["all"] };
  const activePicks = activeFeedMarketPicks(editor), active = new Set(activePicks);
  const manualGroups = feedEnabledMarketGroups.filter((group) => enabled.has(group) && !automatic.has(group));
  const marketAll: FeedMarketGroupId[] = [];
  for (const group of manualGroups) {
    const picks = feedPicksForMarketGroup(group);
    if (!picks.some((pick) => active.has(pick))) return null;
    if (picks.every((pick) => active.has(pick))) marketAll.push(group);
  }
  const allPicks = new Set(marketAll.flatMap(feedPicksForMarketGroup));
  const marketPicks = canonicalFeedMarketPicks(activePicks.filter((pick) => !allPicks.has(pick)));
  if (!marketPicks) return null;
  const excluded = feedEnabledMarketGroups.filter((group) => !enabled.has(group));
  const explicitWords = new URLSearchParams({ marketAuto: appliedAutomatic.join(",") }).toString();
  const wildcardWords = new URLSearchParams({ marketAuto: "all", ...(excluded.length ? { marketOff: excluded.join(",") } : {}) }).toString();
  const wildcard = wildcardWords.length < explicitWords.length;
  return { markets: [...defaultMarkets], marketAutomatic: wildcard ? ["all"] : appliedAutomatic,
    ...(marketAll.length ? { marketAll } : {}), ...(wildcard && excluded.length ? { marketExcluded: excluded } : {}),
    ...(marketPicks.length ? { marketPicks } : {}) };
}
