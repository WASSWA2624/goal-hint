import { subscriptionBrowseReturn } from "../../domain/member-navigation.ts";
import { feedCheckpointSchema, feedNavigationStorageKey, readFeedCheckpoints, writeFeedCheckpoint, type FeedCheckpoint } from "../../domain/feed-navigation.ts";

export const subscriptionBrowseHistory = { feed: "goalHintFeed", slips: "goalHintBestSlips" } as const;
type BrowseKey = typeof subscriptionBrowseHistory[keyof typeof subscriptionBrowseHistory];
type BrowsePosition = Readonly<{ href: string; entryId: string } | { href: string; depth: number; scrollY: number }>;
type Origin = Readonly<{ key: BrowseKey; position: BrowsePosition; expiresAt: number; returning?: boolean; feedCheckpoint?: FeedCheckpoint }>;
const storageKey = "goal-hint.subscription-origin";
const bookmarkLifetime = 2 * 86_400_000;

function readOrigin(): Origin | null {
  try {
    const origin = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as Origin | null;
    return origin?.position && origin.expiresAt > Date.now() ? origin : null;
  } catch { return null; }
}

function storeOrigin(origin: Origin) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(origin)); } catch { /* The exact URL still works without storage. */ }
}

/** Save only local list position. Feed checkpoints and server reads own the data. */
export function rememberSubscriptionOrigin(href: string) {
  const destination = subscriptionBrowseReturn(href);
  if (!destination) return;
  const key = location.pathname === "/en/slips" ? subscriptionBrowseHistory.slips : subscriptionBrowseHistory.feed;
  const value = history.state?.[key] as Partial<BrowsePosition> | undefined;
  const now = Date.now(), expiresAt = now + bookmarkLifetime;
  if (key === subscriptionBrowseHistory.feed) {
    try {
      const markedId = value?.href === destination && "entryId" in value && typeof value.entryId === "string" ? value.entryId : null;
      // The feed saves its exact checkpoint during click capture. The router may already have replaced the history marker.
      const checkpoint = readFeedCheckpoints(sessionStorage.getItem(feedNavigationStorageKey), now)
        .find(entry => entry.href === destination && (markedId ? entry.entryId === markedId : now - entry.createdAt <= 1_000));
      const entryId = checkpoint?.entryId ?? markedId;
      if (entryId && /^[a-zA-Z0-9_-]{1,128}$/u.test(entryId)) {
        storeOrigin({ key, position: { href: destination, entryId }, expiresAt, ...(checkpoint ? { feedCheckpoint: checkpoint } : {}) });
      }
    } catch { /* The exact URL still works without storage. */ }
  } else if (value && destination.startsWith("/en/slips")
    && "depth" in value && "scrollY" in value && typeof value.depth === "number"
    && Number.isInteger(value.depth) && value.depth >= 1 && typeof value.scrollY === "number" && Number.isFinite(value.scrollY) && value.scrollY >= 0) {
    storeOrigin({ key, position: { href: destination, depth: value.depth, scrollY: value.scrollY }, expiresAt });
  }
}

export function prepareSubscriptionReturn(destination: string) {
  const origin = readOrigin();
  if (origin?.position.href === destination) storeOrigin({ ...origin, returning: true });
}

export function restoreSubscriptionPosition(href: string, key: BrowseKey) {
  const origin = readOrigin();
  if (!origin?.returning || origin.key !== key || origin.position.href !== href) return;
  try {
    const checkpoint = feedCheckpointSchema.safeParse(origin.feedCheckpoint);
    if (key === subscriptionBrowseHistory.feed && checkpoint.success && checkpoint.data.href === href
      && "entryId" in origin.position && checkpoint.data.entryId === origin.position.entryId) {
      const now = Date.now(), entries = readFeedCheckpoints(sessionStorage.getItem(feedNavigationStorageKey), now);
      sessionStorage.setItem(feedNavigationStorageKey, writeFeedCheckpoint(entries, { ...checkpoint.data, createdAt: now }, now));
    }
    history.replaceState({ ...history.state, [key]: origin.position }, "");
    sessionStorage.removeItem(storageKey);
  } catch { /* Browsing still uses the applied destination filters. */ }
}
