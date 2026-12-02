import { canonicalFeedMarketPicks, feedAutomaticMarketFamilies, feedAutomaticMarketFamily, feedMarketPickIdentity,
  type FeedAutomaticMarketFamily, type FeedMarketPick } from "./feed-market-picks.ts";
import { defaultMarkets, isAnyMarkets, type FeedQuery } from "./feed-query.ts";

export type FeedMarketDraft = Pick<FeedQuery, "markets" | "marketPicks" | "marketAutomatic">;

export type FeedMarketEditor = Readonly<{
  original: FeedMarketDraft;
  enabled: readonly FeedAutomaticMarketFamily[];
  automatic: readonly FeedAutomaticMarketFamily[];
  picks: readonly FeedMarketPick[];
  edited: boolean;
}>;

export function feedMarketCategory(pick: FeedMarketPick) {
  const identity = feedMarketPickIdentity(pick);
  return identity ? feedAutomaticMarketFamily(identity) : null;
}

export function feedMarketDraftKey(value: FeedMarketDraft): string {
  return JSON.stringify([value.markets, value.marketAutomatic ?? null, value.marketPicks ?? []]);
}

export function createFeedMarketEditor(value: FeedMarketDraft, remembered: readonly FeedMarketPick[], locked: boolean): FeedMarketEditor {
  const any = isAnyMarkets(value.markets);
  const selected = locked ? [] : (value.marketPicks ?? []).filter(pick => {
    const identity = feedMarketPickIdentity(pick);
    return identity && (any || value.markets.some(family => family === identity.family));
  });
  const automatic = value.marketAutomatic ?? (value.marketPicks?.length || any ? [] : value.markets);
  const manual = selected.map(feedMarketCategory);
  return {
    original: { markets: value.markets, marketPicks: locked ? undefined : value.marketPicks,
      marketAutomatic: locked ? undefined : value.marketAutomatic },
    enabled: feedAutomaticMarketFamilies.filter(family => automatic.includes(family) || manual.includes(family)),
    automatic: feedAutomaticMarketFamilies.filter(family => !manual.includes(family) || automatic.includes(family)),
    picks: [...new Set([...(locked ? [] : remembered.filter(pick => feedMarketPickIdentity(pick) !== null)), ...selected])],
    edited: false,
  };
}

export function activeFeedMarketPicks(editor: FeedMarketEditor): FeedMarketPick[] {
  return editor.picks.filter(pick => {
    const family = feedMarketCategory(pick);
    return !family || (editor.enabled.includes(family) && !editor.automatic.includes(family));
  });
}

/** Opening or applying an untouched legacy URL preserves its original family and exact-pick intersection. */
export function applyFeedMarketEditor(editor: FeedMarketEditor, locked: boolean): FeedMarketDraft | null {
  if (!editor.edited) return editor.original;
  if (locked) {
    const markets = defaultMarkets.filter(family => editor.enabled.includes(family));
    return { markets: markets.length ? markets : [...defaultMarkets] };
  }
  const marketPicks = canonicalFeedMarketPicks(activeFeedMarketPicks(editor));
  if (!marketPicks || editor.enabled.some(family => !editor.automatic.includes(family) &&
    !marketPicks.some(pick => feedMarketCategory(pick) === family))) return null;
  const marketAutomatic = feedAutomaticMarketFamilies.filter(family => editor.enabled.includes(family) && editor.automatic.includes(family));
  return { markets: [...defaultMarkets], ...(marketAutomatic.length || marketPicks.length ? { marketAutomatic } : {}),
    ...(marketPicks.length ? { marketPicks } : {}) };
}
