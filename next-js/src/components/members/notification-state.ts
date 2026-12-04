import { accountNotificationRules, type AccountNotificationPage } from "../../domain/account-notifications.ts";
import { startRequestDeadline } from "../../domain/request-deadline.ts";
import { getAdminSessionSnapshot, getMemberSessionSnapshot, refreshMemberSession, subscribeMemberSession } from "./member-session.ts";

type Inbox = Readonly<{ before: string | null; accept(page: AccountNotificationPage | null): void }>;
let unread: number | null = null, identity: string | null = null, inbox: Inbox | undefined;
let pending: { result: Promise<void>; controller: AbortController } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let unsubscribeSession: (() => void) | undefined;
const listeners = new Set<() => void>();
export const getNotificationUnread = () => unread;
export const getServerNotificationUnread = () => null;
function publish(value: number | null) { if (unread !== value) { unread = value; for (const listener of listeners) listener(); } }

const online = () => document.visibilityState === "visible" && navigator.onLine;
const hasConsumers = () => !!inbox || listeners.size > 0;

function cancel() {
  pending?.controller.abort();
  pending = null;
  clearTimeout(timer);
}

function schedule() {
  clearTimeout(timer);
  if (hasConsumers() && identity && online()) timer = setTimeout(onRefresh, accountNotificationRules.pollMs);
}

/** Use the inbox read for both records and badge when open, and just the count elsewhere. */
export function refreshNotificationUnread({ afterMutation = false } = {}): Promise<void> {
  if (afterMutation) cancel();
  if (!hasConsumers() || !identity || !online()) return Promise.resolve();
  if (pending) return pending.result;
  const activeInbox = inbox, request = new AbortController();
  const query = activeInbox ? (activeInbox.before ? `?${new URLSearchParams({ before: activeInbox.before })}` : "") : "?summary=1";
  const clearDeadline = startRequestDeadline(request);
  const result = Promise.resolve().then(async () => {
    try {
      request.signal.throwIfAborted();
      const response = await fetch(`/api/account/notifications${query}`, { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" }, signal: request.signal });
      request.signal.throwIfAborted();
      if (response.status === 401 || response.status === 403) {
        publish(null);
        activeInbox?.accept(null);
        void refreshMemberSession();
        return;
      }
      if (!response.ok) return;
      const page: AccountNotificationPage = await response.json();
      request.signal.throwIfAborted();
      if (!Number.isSafeInteger(page?.unread) || page.unread < 0 || !Array.isArray(page.items)) return;
      const newNotice = unread !== null && page.unread > unread;
      activeInbox?.accept(page);
      publish(page.unread);
      if (newNotice) void refreshMemberSession();
    } catch { /* Keep the last confirmed count during a temporary outage. */ }
    finally {
      clearDeadline();
      if (pending?.controller === request) { pending = null; schedule(); }
    }
  });
  pending = { result, controller: request };
  return result;
}

/** The write response supersedes any earlier read, even when the network subsequently drops. */
export function acceptNotificationUnread(unread: number) {
  if (!hasConsumers() || !identity || !Number.isSafeInteger(unread) || unread < 0) return;
  cancel();
  publish(unread);
  schedule();
}

function sessionChanged() {
  const next = getAdminSessionSnapshot() ? null : getMemberSessionSnapshot();
  if (identity !== next) {
    cancel();
    if (identity !== null) inbox?.accept(null);
    identity = next;
    publish(null);
    if (identity) void refreshNotificationUnread();
  }
}
const onRefresh = () => { if (online()) void refreshNotificationUnread(); else cancel(); };

function watch() {
  if (unsubscribeSession) return;
  unsubscribeSession = subscribeMemberSession(sessionChanged);
  window.addEventListener("focus", onRefresh);
  window.addEventListener("pageshow", onRefresh);
  window.addEventListener("online", onRefresh);
  window.addEventListener("offline", onRefresh);
  document.addEventListener("visibilitychange", onRefresh);
  sessionChanged();
}

function unwatchIfUnused() {
  if (hasConsumers()) return;
  unsubscribeSession?.(); unsubscribeSession = undefined;
  window.removeEventListener("focus", onRefresh);
  window.removeEventListener("pageshow", onRefresh);
  window.removeEventListener("online", onRefresh);
  window.removeEventListener("offline", onRefresh);
  document.removeEventListener("visibilitychange", onRefresh);
  cancel();
  identity = null;
  unread = null;
}

export function subscribeNotificationUnread(listener: () => void) {
  listeners.add(listener);
  watch();
  return () => {
    listeners.delete(listener);
    unwatchIfUnused();
  };
}

export function subscribeNotificationPage(current: Inbox) {
  cancel();
  inbox = current;
  watch();
  void refreshNotificationUnread();
  return () => {
    if (inbox !== current) return;
    inbox = undefined;
    cancel();
    unwatchIfUnused();
    schedule();
  };
}
