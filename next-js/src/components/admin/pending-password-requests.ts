import { adminPasswordRequestsApi, passwordRequestPassiveReadHeader } from "../../domain/admin-password-requests.ts";
import { startRequestDeadline } from "../../domain/request-deadline.ts";

let count: number | null = null;
let active: AbortController | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let listRefresh: (() => void) | null = null;
const listeners = new Set<() => void>();

export const getPendingPasswordRequestsSnapshot = () => count;
export const getServerPendingPasswordRequestsSnapshot = () => null;

function publish(next: number | null) {
  if (next === count) return;
  count = next;
  for (const listener of listeners) listener();
}

export function publishPendingPasswordRequests(next: number | null) { publish(next); }

/** Both admin menus share one quiet request and retain the last confirmed count on a connection failure. */
export async function refreshPendingPasswordRequests(force = false) {
  if (listRefresh) { listRefresh(); return; }
  if (!listeners.size || active && !force) return;
  active?.abort();
  const controller = new AbortController();
  const clearDeadline = startRequestDeadline(controller);
  active = controller;
  try {
    const response = await fetch(`${adminPasswordRequestsApi}?count=1`, { cache: "no-store", signal: controller.signal,
      headers: { [passwordRequestPassiveReadHeader]: "1" } });
    if (active !== controller) return;
    if (response.status === 401 || response.status === 403) { publish(null); return; }
    if (!response.ok) return;
    const { pendingCount } = await response.json();
    if (active === controller && Number.isSafeInteger(pendingCount) && pendingCount >= 0) publish(pendingCount);
  } catch { /* A later poll can recover without interrupting the active admin screen. */ }
  finally {
    clearDeadline();
    if (active === controller) active = null;
  }
}

const recheck = () => {
  if (document.visibilityState === "visible" && navigator.onLine) void refreshPendingPasswordRequests();
};

function schedule() {
  if (timer !== undefined) {
    window.removeEventListener("focus", recheck);
    window.removeEventListener("online", recheck);
    document.removeEventListener("visibilitychange", recheck);
    clearInterval(timer);
    timer = undefined;
  }
  if (listRefresh || listeners.size) {
    window.addEventListener("focus", recheck);
    window.addEventListener("online", recheck);
    document.addEventListener("visibilitychange", recheck);
    timer = setInterval(recheck, listRefresh ? 8_000 : 15_000);
  } else {
    active?.abort();
    active = null;
    count = null;
  }
}

/** An open requests list supplies the badge count with its own bounded read. */
export function subscribePasswordRequestList(refresh: () => void) {
  listRefresh = refresh;
  active?.abort();
  active = null;
  schedule();
  return () => {
    if (listRefresh !== refresh) return;
    listRefresh = null;
    schedule();
  };
}

export function subscribePendingPasswordRequests(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && !listRefresh) {
    schedule();
    recheck();
  }
  return () => {
    if (listeners.delete(listener) && !listeners.size && !listRefresh) schedule();
  };
}
