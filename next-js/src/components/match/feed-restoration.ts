"use client";

import { feedNavigationStorageKey, matchingFeedCheckpoint, readFeedCheckpoints, writeFeedCheckpoint, type FeedCheckpoint } from "@/domain/feed-navigation";
import { randomId } from "@/components/ui/random-id";
import { restoreSubscriptionPosition, subscriptionBrowseHistory } from "@/components/members/subscription-origin";

const markerKey = subscriptionBrowseHistory.feed;
/** Keep all router-owned fields. This marker identifies one history entry only. */
export function ensureFeedEntry(href: string): string {
  restoreSubscriptionPosition(href, markerKey);
  const state = window.history.state as Record<string, unknown> | null;
  const marker = state?.[markerKey] as { href?: unknown; entryId?: unknown } | undefined;
  if (marker?.href === href && typeof marker.entryId === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(marker.entryId)) return marker.entryId;
  // A plain-HTTP origin (the dev server by LAN address) has no crypto.randomUUID.
  const entryId = randomId();
  window.history.replaceState({ ...state, [markerKey]: { href, entryId } }, "");
  return entryId;
}
export function restoreFeedCheckpoint(entryId: string, queryKey: string, href: string, firstPage: number): FeedCheckpoint | null {
  try { return matchingFeedCheckpoint(readFeedCheckpoints(sessionStorage.getItem(feedNavigationStorageKey), Date.now()), entryId, queryKey, href, firstPage); }
  catch { return null; }
}
export function saveFeedCheckpoint(checkpoint: FeedCheckpoint) {
  try {
    const now = Date.now(), entries = readFeedCheckpoints(sessionStorage.getItem(feedNavigationStorageKey), now);
    sessionStorage.setItem(feedNavigationStorageKey, writeFeedCheckpoint(entries, checkpoint, now));
  } catch { /* Storage is optional; validated direct-page navigation remains available. */ }
}
