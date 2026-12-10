"use client";

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import styled from "styled-components";
import { goHistoryBack, writeContextHistory } from "@/components/navigation/context-history";
import { useMobileScreenRefresh } from "@/components/navigation/mobile-refresh";
import { UserIcon, UserPlusIcon } from "@/components/ui/icons";
import { AppendResponseError, appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "@/domain/calendar";
import { startRequestDeadline } from "@/domain/request-deadline";
import { emptyUserDirectoryQuery, parseUserDirectoryPage, parseUserDirectoryQuery, userDirectoryBackgroundRefreshHeader, userDirectoryReturnEvent, type UserDirectoryAccount,
  type UserDirectoryPage, type UserDirectoryPaging, type UserDirectoryQuery } from "@/domain/user-directory";
import { parseUserIndividualAction, type UserIndividualAction } from "@/domain/user-actions";
import type { OwnerUser } from "@/domain/owner-members";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { authCopy } from "@/i18n/messages/auth";
import { media } from "@/styles/theme";
import { ActionButton, FieldError, Hint } from "./admin-form";
import { ActionNotices, ManualCodeForm, useCodeAction } from "./code-tools";
import { RecordCard, RecordEmpty, RecordFeedback, RecordScroll } from "./record-workspace";
import { UserDirectory } from "./user-directory";
import { postUserAction } from "./user-bulk-actions";
import { UserDirectoryFilters } from "./user-directory-parts";
import { UserDetail } from "./user-detail";
import { RecordFormDialog } from "./record-toolbar";
import { AccountColumn, Workspace, WorkspaceTitle } from "./user-styles";

type Props = {
  accounts: readonly UserDirectoryAccount[];
  detail: OwnerUser | null;
  plans: readonly SubscriptionPlanView[];
  initialQuery?: UserDirectoryQuery;
  initialPaging?: UserDirectoryPaging;
  initialDirectoryAsOf?: string;
  initialRequestedPage?: number;
  initialAccountId?: string;
  initialAction?: UserIndividualAction;
  initialDirectoryError?: string;
  initialDetailError?: string;
  initialPlansError?: string;
  initialAdminPhone?: string;
  selectedExplicitly?: boolean;
  canManagePasswords?: boolean;
};
type DirectoryLocation = Readonly<{ query: UserDirectoryQuery; page: number }>;
type RecordLocation = Readonly<{ accountId: string | null; action: UserIndividualAction | null }>;
type DirectoryAppend = Readonly<{ scope: string; accounts: readonly UserDirectoryAccount[];
  cursor: UserDirectoryAccount | null; hasMore: boolean; total: number; batches: number }>;
type ReadMode = "foreground" | "passive" | "background";
type ListPosition = Readonly<{ row: Element | null; offset: number; focus: HTMLElement | null }>;
const directoryPath = "/admin/users";
const directoryApi = "/api/admin/users";
const queryKey = (query: UserDirectoryQuery) => JSON.stringify(parseUserDirectoryQuery(query) ?? emptyUserDirectoryQuery);
const locationKey = ({ query, page }: DirectoryLocation) => `${queryKey(query)}:${page}`;
const requestHeaders = { Accept: "application/json" };
const directoryReadDeadlineMs = 15_000;
const directoryRefreshIntervalMs = 8_000;

function sameRows(current: readonly UserDirectoryAccount[], next: readonly UserDirectoryAccount[]) {
  return current.length === next.length && current.every((account, index) => {
    const updated = next[index]!;
    return account.id === updated.id && account.phone === updated.phone && account.status === updated.status
      && account.access === updated.access && account.lastSignInAt === updated.lastSignInAt
      && account.trialEndsAt === updated.trialEndsAt;
  });
}

function sameDirectory(current: UserDirectoryPage, next: UserDirectoryPage) {
  return current.total === next.total && current.page === next.page && current.pages === next.pages && !!current.asOf
    && getReportingDate(utcInstantFromEpochMilliseconds(Date.parse(current.asOf))) === getReportingDate(utcInstantFromEpochMilliseconds(Date.parse(next.asOf)))
    && sameRows(current.accounts, next.accounts);
}

function sameTail(current: DirectoryAppend | null, next: DirectoryAppend | null) {
  return current === next || !!current && !!next && current.total === next.total && current.hasMore === next.hasMore
    && current.batches === next.batches && sameRows(current.accounts, next.accounts);
}

function captureListPosition(list: HTMLOListElement): ListPosition {
  const { top, bottom } = list.getBoundingClientRect();
  const row = list.scrollTop > 0 && bottom > top
    ? Array.from(list.querySelectorAll("[data-user-row]")).find(element => element.getBoundingClientRect().bottom > top) ?? null : null;
  const active = document.activeElement;
  return { row, offset: row ? row.getBoundingClientRect().top - top : 0,
    focus: active instanceof HTMLElement && list.contains(active) ? active : null };
}

function userDirectoryHref({ query, page }: DirectoryLocation, { accountId, action }: RecordLocation) {
  const params = new URLSearchParams();
  const normalized = parseUserDirectoryQuery(query) ?? emptyUserDirectoryQuery;
  for (const name of Object.keys(normalized) as (keyof UserDirectoryQuery)[]) {
    if (normalized[name] !== emptyUserDirectoryQuery[name]) params.set(name, normalized[name]);
  }
  if (page > 1) params.set("page", String(page));
  if (accountId) params.set("accountId", accountId);
  if (accountId && action) params.set("action", action);
  return params.size ? `${directoryPath}?${params}` : directoryPath;
}

function writeLocation(location: DirectoryLocation, record: RecordLocation, mode: "replace" | "push" = "replace") {
  const href = userDirectoryHref(location, record);
  if (window.location.pathname === directoryPath && window.location.pathname + window.location.search !== href) {
    writeContextHistory({}, href, mode);
  }
}

function isDirectoryPage(value: unknown): value is UserDirectoryPage {
  if (!value || typeof value !== "object") return false;
  const { accounts, page, pages, total, asOf, hasMore } = value as Partial<UserDirectoryPage>;
  return Array.isArray(accounts) && accounts.every(account => account && typeof account.id === "string"
      && (typeof account.phone === "string" || account.phone === null) && typeof account.status === "string"
      && typeof account.lastSignInAt === "string" && Number.isFinite(Date.parse(account.lastSignInAt))
      && (account.trialEndsAt === undefined || typeof account.trialEndsAt === "string" && Number.isFinite(Date.parse(account.trialEndsAt)))
      && ["active", "queued", "none"].includes(account.access))
    && typeof asOf === "string" && Number.isFinite(Date.parse(asOf))
    && typeof page === "number" && Number.isSafeInteger(page) && page >= 1
    && typeof pages === "number" && Number.isSafeInteger(pages) && pages >= page
    && typeof total === "number" && Number.isSafeInteger(total) && total >= accounts.length
    && (hasMore === undefined || typeof hasMore === "boolean");
}

async function requestDirectory(location: DirectoryLocation, signal: AbortSignal, after?: UserDirectoryAccount, background = false) {
  return fetch(directoryApi, { method: "POST", cache: "no-store", signal,
    headers: { ...requestHeaders, "Content-Type": "application/json", ...(background ? { [userDirectoryBackgroundRefreshHeader]: "background" } : {}) },
    body: JSON.stringify({ ...location.query, page: location.page, ...(after ? { after: { id: after.id, lastSignInAt: after.lastSignInAt } } : {}) }) });
}

function useUserRead(error = "") {
  const [status, setStatus] = useState({ busy: false, passive: false, error });
  const active = useRef<{ controller: AbortController; mode: ReadMode } | null>(null);
  const cancel = useCallback((busy = false) => {
    active.current?.controller.abort();
    active.current = null;
    setStatus({ busy, passive: false, error: "" });
  }, []);
  const cancelBackground = useCallback(() => {
    if (active.current?.mode !== "background") return;
    active.current.controller.abort();
    active.current = null;
  }, []);
  useEffect(() => () => {
    active.current?.controller.abort();
    active.current = null;
  }, []);

  async function read(load: (signal: AbortSignal) => Promise<void>, failed: string, mode: ReadMode = "foreground") {
    const background = mode === "background";
    if (background && active.current) return true;
    active.current?.controller.abort();
    const controller = new AbortController();
    const request = { controller, mode };
    active.current = request;
    const clearDeadline = startRequestDeadline(controller, directoryReadDeadlineMs);
    if (!background) setStatus({ busy: true, passive: mode === "passive", error: "" });
    try {
      await load(controller.signal);
      if (active.current !== request) return true;
      controller.signal.throwIfAborted();
      if (background) setStatus(current => current.error ? { ...current, error: "" } : current);
      else setStatus({ busy: false, passive: false, error: "" });
      return true;
    } catch (error) {
      if (active.current !== request) return true;
      if (!background) setStatus({ busy: false, passive: false, error: controller.signal.aborted ? "The request took too long. Try again."
        : error instanceof UserReadError ? error.message : failed });
      return false;
    } finally {
      clearDeadline();
      if (active.current === request) active.current = null;
    }
  }
  return { ...status, read, cancel, cancelBackground };
}

class UserReadError extends Error {}

/** Directory and record reads update their own pane. Account links remain navigable URLs. */
export function UsersWorkspace({ accounts, detail: initialDetail, plans: seedPlans, initialQuery = emptyUserDirectoryQuery,
  initialPaging, initialDirectoryAsOf = "", initialRequestedPage, initialAccountId, initialAction, initialDirectoryError, initialDetailError, initialPlansError,
  initialAdminPhone, selectedExplicitly = false, canManagePasswords = false }: Props) {
  const router = useRouter(), parameters = useSearchParams().toString(), id = useId();
  const [location, setLocation] = useState<DirectoryLocation>({ query: initialQuery, page: initialRequestedPage ?? initialPaging?.page ?? 1 });
  const [directory, setDirectory] = useState<UserDirectoryPage>({ accounts, asOf: initialDirectoryAsOf, page: 1, pages: 1, total: accounts.length, ...initialPaging });
  const [added, setAdded] = useState<DirectoryAppend | null>(null);
  const [record, setRecord] = useState<RecordLocation>({ accountId: selectedExplicitly ? initialAccountId ?? initialDetail?.id ?? null : null, action: initialAction ?? null });
  const [detail, setDetail] = useState(initialDetail);
  const [plans, setPlans] = useState(seedPlans);
  const [adminPhone, setAdminPhone] = useState(initialAdminPhone ?? null);
  const [adding, setAdding] = useState(false), [sessionEnded, setSessionEnded] = useState(false);
  const listRead = useUserRead(initialDirectoryError), detailRead = useUserRead(initialDetailError), plansRead = useUserRead(initialPlansError);
  const currentLocation = useRef(location), currentRecord = useRef(record), displayedDetail = useRef(detail);
  const detailTarget = useRef(initialAccountId ?? initialDetail?.id ?? null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const detailsPane = useRef<HTMLElement>(null), listScroll = useRef<HTMLOListElement>(null);
  const listPosition = useRef<ListPosition | null>(null);
  const openedFrom = useRef<{ id: string; url: string; scrollTop: number } | null>(null);
  const { query } = location, scope = locationKey(location);
  const append = useAppendRequest(scope, directoryReadDeadlineMs);
  const tail = added?.scope === scope ? added : null;
  const listed = tail ? appendUniqueRecords(directory.accounts, tail.accounts, account => account.id) : directory.accounts;
  const hasMore = tail?.hasMore ?? directory.page < directory.pages;
  const formId = `${id}-add-user`;

  useLayoutEffect(() => {
    const position = listPosition.current, list = listScroll.current;
    listPosition.current = null;
    if (!position || !list) return;
    if (position.row && list.contains(position.row)) {
      list.scrollTop += position.row.getBoundingClientRect().top - list.getBoundingClientRect().top - position.offset;
    }
    if (position.focus && list.contains(position.focus) && document.activeElement === document.body) {
      position.focus.focus({ preventScroll: true });
    }
  }, [directory, added]);

  function replaceDetail(next: OwnerUser | null) {
    displayedDetail.current = next;
    setDetail(next);
  }

  function endSession() {
    clearTimeout(searchTimer.current);
    listRead.cancel(); detailRead.cancel(); plansRead.cancel(); append.cancel();
    replaceDetail(null);
    setDirectory({ accounts: [], asOf: "", page: 1, pages: 1, total: 0 });
    setAdded(null);
    setAdminPhone(null);
    setPlans([]);
    setAdding(false);
    setSessionEnded(true);
    router.refresh();
  }

  function checkSession(response: Response, signal: AbortSignal) {
    if (!signal.aborted && response.status === 401) endSession();
  }

  function loadDetail(accountId: string) {
    detailTarget.current = accountId;
    return detailRead.read(async signal => {
      const response = await fetch(`${directoryApi}/${encodeURIComponent(accountId)}?view=workspace`, { cache: "no-store", headers: requestHeaders, signal });
      checkSession(response, signal);
      if (signal.aborted) return;
      if (response.status === 404) {
        if (displayedDetail.current?.id === accountId) replaceDetail(null);
        throw new UserReadError("This user account is no longer available.");
      }
      if (!response.ok) throw new Error();
      const body: { detail?: OwnerUser } = await response.json();
      if (signal.aborted) return;
      if (body?.detail?.id !== accountId || !Array.isArray(body.detail.codes) || !Array.isArray(body.detail.submissions)
        || !Array.isArray(body.detail.devices) || !Array.isArray(body.detail.wallet)) throw new Error();
      replaceDetail(body.detail);
    }, "Account details could not be loaded. Try again.");
  }

  async function directoryBatch(requested: DirectoryLocation, signal: AbortSignal, after?: UserDirectoryAccount, background = false) {
    const response = await requestDirectory(requested, signal, after, background);
    checkSession(response, signal);
    signal.throwIfAborted();
    if ([502, 503, 504].includes(response.status)) throw new UserReadError("Users are temporarily unavailable. Try again.");
    if (!response.ok) throw new AppendResponseError(response.status);
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (!isDirectoryPage(body) || after && (typeof body.hasMore !== "boolean" || body.hasMore && !body.accounts.length)) throw new Error();
    const administratorPhone = "adminPhone" in body && typeof body.adminPhone === "string" ? body.adminPhone : null;
    return { body, administratorPhone };
  }

  function loadDirectory(mode: ReadMode = "foreground") {
    const background = mode === "background";
    if (!background) {
      clearTimeout(searchTimer.current);
      append.cancel();
    }
    const requested = currentLocation.current;
    const requestedScope = locationKey(requested);
    const loadedBatches = tail?.scope === requestedScope ? tail.batches : 0;
    return listRead.read(async signal => {
      const { body, administratorPhone } = await directoryBatch(requested, signal, undefined, background);
      let fresh: DirectoryAppend | null = null;
      let accounts: readonly UserDirectoryAccount[] = [];
      let cursor = body.accounts.at(-1);
      if (body.page === requested.page && body.page < body.pages) {
        for (let batch = 0; batch < loadedBatches && cursor; batch++) {
          const { body: continuation } = await directoryBatch(requested, signal, cursor, background);
          cursor = continuation.accounts.at(-1) ?? cursor;
          accounts = appendUniqueRecords(accounts, continuation.accounts, account => account.id);
          fresh = { scope: requestedScope, accounts,
            cursor, hasMore: continuation.hasMore === true, total: continuation.total, batches: batch + 1 };
          if (!fresh.hasMore) break;
        }
      }
      signal.throwIfAborted();
      if (requestedScope !== locationKey(currentLocation.current)) return;
      const changedDirectory = !background || !sameDirectory(directory, body);
      const changedTail = !background || !sameTail(tail, fresh);
      if (background && (changedDirectory || changedTail) && listScroll.current) listPosition.current = captureListPosition(listScroll.current);
      if (changedDirectory) setDirectory(body);
      if (changedTail) setAdded(fresh);
      setAdminPhone(administratorPhone);
      if (!background && body.page !== requested.page) {
        const accepted = { ...requested, page: body.page };
        currentLocation.current = accepted;
        setLocation(accepted);
        writeLocation(accepted, currentRecord.current);
      }
    }, "Users could not be loaded. Try again.", mode);
  }

  function appendDirectory() {
    const frontier = tail ? tail.cursor : directory.accounts.at(-1);
    if (!hasMore || !frontier || listRead.busy || listRead.error || sessionEnded) return;
    listRead.cancelBackground();
    const requested = currentLocation.current;
    void append.append(async signal => {
      const { body: batch } = await directoryBatch(requested, signal, frontier);
      if (signal.aborted || scope !== locationKey(currentLocation.current)) return;
      setAdded(current => ({
        scope, hasMore: batch.hasMore === true, total: batch.total, cursor: batch.accounts.at(-1) ?? frontier,
        batches: (current?.scope === scope ? current.batches : 0) + 1,
        accounts: appendUniqueRecords(current?.scope === scope ? current.accounts : [], batch.accounts, account => account.id),
      }));
    });
  }

  function loadPlans() {
    return plansRead.read(async signal => {
      const response = await fetch("/api/admin/plans", { cache: "no-store", headers: requestHeaders, signal });
      checkSession(response, signal);
      if (signal.aborted) return;
      if (!response.ok) throw new Error();
      const body: { plans?: SubscriptionPlanView[] } = await response.json();
      if (signal.aborted) return;
      if (!Array.isArray(body?.plans)) throw new Error();
      setPlans(body.plans);
    }, "Subscription plans could not be loaded. Try again.");
  }

  const action = useCodeAction(async ({ body }) => {
    const accountId = detailTarget.current;
    const fields = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const kind = String(fields.action);
    const directoryChanged = !["credit-adjust", "sign-out-selected", "sign-out-all", "password-reset", "auto-renew-off"].includes(kind)
      && (kind !== "edit-login" || !!fields.change);
    const accountIds = fields.accountIds;
    const detailChanged = accountId && kind !== "password-reset" && (Array.isArray(accountIds) ? accountIds.includes(accountId) : kind !== "delete");
    const results = await Promise.all([directoryChanged ? loadDirectory("passive") : true,
      detailChanged ? loadDetail(accountId) : true]);
    if (results.includes(false)) throw new Error("User data could not be refreshed.");
  }, { request: postUserAction, refreshRoute: false });

  useMobileScreenRefresh({ blocked: sessionEnded || adding || action.busy || listRead.busy || detailRead.busy || append.loading,
    refresh: async () => {
      const accountId = currentRecord.current.accountId;
      listRead.cancelBackground();
      const results = await Promise.all([loadDirectory("background"), accountId ? loadDetail(accountId) : true]);
      if (results.includes(false)) throw new Error("User data could not be refreshed.");
    } });

  const refreshVisibleDirectory = useEffectEvent(() => {
    if (!sessionEnded && !listRead.busy && !append.loading && !action.busy) void loadDirectory("background");
  });
  const cancelBackground = listRead.cancelBackground;
  useEffect(() => {
    if (action.busy) cancelBackground();
  }, [action.busy, cancelBackground]);
  // Space out larger snapshots so loading more rows doesn't multiply the background request rate.
  const refreshInterval = directoryRefreshIntervalMs * Math.ceil(((tail?.batches ?? 0) + 1) / 2);
  useEffect(() => {
    if (sessionEnded) return;
    let due = Date.now() + refreshInterval;
    let last = Date.now();
    const refresh = (event?: Event) => {
      if (document.visibilityState !== "visible" || !navigator.onLine) { cancelBackground(); return; }
      const time = Date.now();
      if (time < due && (!event || time - last < directoryRefreshIntervalMs)) return;
      last = time;
      due = time + refreshInterval;
      refreshVisibleDirectory();
    };
    const timer = window.setInterval(refresh, directoryRefreshIntervalMs);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      cancelBackground();
    };
  }, [cancelBackground, refreshInterval, sessionEnded]);

  function updateLocation(next: DirectoryLocation, { write = true, debounce = false } = {}) {
    const changed = locationKey(next) !== locationKey(currentLocation.current);
    currentLocation.current = next;
    setLocation(next);
    if (write && changed) writeLocation(next, currentRecord.current);
    if (!changed) return;
    listRead.cancelBackground();
    append.cancel();
    setAdded(null);
    if (listScroll.current) listScroll.current.scrollTop = 0;
    clearTimeout(searchTimer.current);
    if (debounce) {
      listRead.cancel(true);
      searchTimer.current = setTimeout(() => { void loadDirectory(); }, 180);
    }
    else void loadDirectory();
  }

  function updateRecord(next: RecordLocation) {
    currentRecord.current = next;
    setRecord(next);
    const target = next.accountId ?? displayedDetail.current?.id ?? listed[0]?.id ?? null;
    if (target === detailTarget.current && !(target && detailRead.error && target !== displayedDetail.current?.id)) return;
    if (target && target !== displayedDetail.current?.id) { void loadDetail(target); return; }
    detailRead.cancel();
    detailTarget.current = target;
  }

  // Native history handles record deep links and browser Back without reloading the other pane.
  const syncHistory = useEffectEvent((encoded: string) => {
    const params = new URLSearchParams(encoded);
    const query = parseUserDirectoryQuery({
      ...emptyUserDirectoryQuery,
      ...Object.fromEntries(Object.keys(emptyUserDirectoryQuery).flatMap(key => params.has(key) ? [[key, params.get(key)]] : [])),
    }) ?? emptyUserDirectoryQuery;
    const nextLocation = { query, page: parseUserDirectoryPage(params.get("page") ?? undefined) ?? 1 };
    if (locationKey(nextLocation) !== locationKey(currentLocation.current)) updateLocation(nextLocation, { write: false });
    const requested = params.get("accountId");
    const accountId = requested && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(requested) ? requested.toLowerCase() : null;
    const nextAction = accountId ? parseUserIndividualAction(params.get("action")) : null;
    if (accountId !== currentRecord.current.accountId || nextAction !== currentRecord.current.action) {
      updateRecord({ accountId, action: nextAction });
    }
  });
  const lastParameters = useRef(parameters);
  useEffect(() => {
    if (lastParameters.current === parameters) return;
    lastParameters.current = parameters;
    // A newer search or click can already have updated the browser before this commit.
    if (parameters === new URLSearchParams(window.location.search).toString()) syncHistory(parameters);
  }, [parameters]);
  useEffect(() => {
    const restoreRecord = () => {
      if (window.location.pathname === directoryPath) syncHistory(window.location.search);
    };
    window.addEventListener("popstate", restoreRecord);
    return () => window.removeEventListener("popstate", restoreRecord);
  }, []);
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  const lastOpened = useRef(record.accountId);
  useEffect(() => {
    const previous = lastOpened.current;
    lastOpened.current = record.accountId;
    if (previous === record.accountId) return;
    if (record.accountId) {
      if (!window.matchMedia(media.desktop.replace(/^@media\s+/u, "")).matches) {
        detailsPane.current?.focus({ preventScroll: true });
      }
    } else {
      const origin = openedFrom.current, list = listScroll.current;
      if (!list?.getClientRects().length) return;
      if (origin) list.scrollTop = origin.scrollTop;
      const row = list.querySelector<HTMLElement>(`[data-user-row="${CSS.escape(origin?.id ?? previous ?? "")}"] [data-user-open]`);
      (row ?? list).focus({ preventScroll: true });
    }
  }, [record.accountId]);

  function accountHref(accountId: string, requestedAction?: UserIndividualAction) {
    return userDirectoryHref(location, { accountId, action: requestedAction ?? null });
  }

  function selectAccount(event: MouseEvent<HTMLAnchorElement>, accountId: string, requestedAction?: UserIndividualAction) {
    if (action.busy) { event.preventDefault(); return; }
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (requestedAction) action.clearFeedback();
    const changed = currentRecord.current.accountId !== accountId;
    if (changed) openedFrom.current = { id: accountId, url: window.location.pathname + window.location.search, scrollTop: listScroll.current?.scrollTop ?? 0 };
    const next = { accountId, action: requestedAction ?? null };
    writeLocation(currentLocation.current, next, changed ? "push" : "replace");
    updateRecord(next);
  }

  const backToDirectory = useEffectEvent((event: Event) => {
    if (!record.accountId) return;
    event.preventDefault();
    if (action.busy) return;
    const origin = openedFrom.current, next = { accountId: null, action: null };
    if (origin?.id === record.accountId && origin.url === userDirectoryHref(currentLocation.current, next)) { goHistoryBack(); return; }
    writeLocation(currentLocation.current, next);
    updateRecord(next);
  });
  useEffect(() => {
    const returnToDirectory = (event: Event) => backToDirectory(event);
    window.addEventListener(userDirectoryReturnEvent, returnToDirectory);
    return () => window.removeEventListener(userDirectoryReturnEvent, returnToDirectory);
  }, []);

  function dismissAction() {
    const next = { ...currentRecord.current, action: null };
    writeLocation(currentLocation.current, next);
    updateRecord(next);
  }

  function removeAccount(accountId: string) {
    detailRead.cancel();
    replaceDetail(null);
    detailTarget.current = null;
    setDirectory(previous => ({ ...previous, accounts: previous.accounts.filter(account => account.id !== accountId) }));
    setAdded(previous => previous && ({ ...previous, accounts: previous.accounts.filter(account => account.id !== accountId) }));
    const next = { accountId: null, action: null };
    currentRecord.current = next;
    setRecord(next);
    writeLocation(currentLocation.current, next);
  }

  const requestedDetail = !record.accountId || detail?.id === record.accountId;
  const detailsError = sessionEnded ? authCopy.administratorSessionEnded : detailRead.error;
  return <LiveWorkspace aria-busy={action.busy || undefined} $compact $detailOpen={!!record.accountId} data-user-workspace data-analytics-ignore>
    {(action.notice || action.message || plansRead.error) && <RecordFeedback>
      <ActionNotices action={action} />
      {plansRead.error && <ReadError message={plansRead.error} label="Retry subscription plans" onRetry={() => { void loadPlans(); }} />}
    </RecordFeedback>}
    <UserDirectory accounts={listed} asOf={directory.asOf} selectedId={record.accountId ?? detail?.id ?? null} query={query}
      loading={listRead.busy} passive={listRead.passive} error={sessionEnded ? authCopy.administratorSessionEnded : listRead.error}
      toolbar={manage => <WorkspaceTitle>{!record.accountId && <h1>Users</h1>}
        <UserDirectoryFilters query={query} plans={plans} showTrialFilter onSearch={() => { void loadDirectory(); }} onQueryChange={next => {
          const current = currentLocation.current;
          updateLocation({ query: next, page: queryKey(next) === queryKey(current.query) ? current.page : 1 }, { debounce: next.search !== current.query.search });
        }} trailingAction={manage} actions={[{ label: "Add User", icon: <UserPlusIcon />, hasPopup: "dialog",
          disabled: action.busy || sessionEnded, onClick: () => { action.clearFeedback(); setAdding(true); } }]} />
      </WorkspaceTitle>}
      action={action} plans={plans} selectionScope={scope} listRef={listScroll}
      paging={{ hasMore, total: tail?.total ?? directory.total, loading: append.loading, failed: append.failed, retryable: append.retryable, onShowMore: appendDirectory }}
      adminPhone={adminPhone} accountHref={accountHref} onAccountClick={selectAccount} onRefresh={sessionEnded ? undefined : () => { void loadDirectory(); }}
      exportAvailable={!sessionEnded} onSessionEnded={endSession} />
    <DetailColumn ref={detailsPane} aria-label="Account details" tabIndex={-1} aria-busy={detailRead.busy || plansRead.busy || undefined}>
      <DetailContent>
        {detailsError && <ReadError message={detailsError} label="Retry account details" onRetry={sessionEnded ? undefined : () => {
          if (detailTarget.current) void loadDetail(detailTarget.current);
        }} />}
        {detail ? <DetailRecord inert={!requestedDetail || undefined}>
          <UserDetail key={detail.id} account={detail} plans={plans} action={action} presentation="workspace"
            canManagePasswords={canManagePasswords}
            onRefreshDetails={() => { if (detailTarget.current === detail.id) void loadDetail(detail.id); }} onSessionEnded={endSession}
            onPaymentChanged={affectsAccess => {
              if (detailTarget.current === detail.id) void loadDetail(detail.id);
              if (affectsAccess) void loadDirectory("passive");
            }}
            {...(requestedDetail && record.action ? { initialAction: record.action, onInitialActionDismissed: dismissAction } : {})}
            onDeleted={() => removeAccount(detail.id)} />
        </DetailRecord> : <RecordCard><RecordScroll><RecordEmpty><UserIcon />
          {!detailsError && <><h2>{detailRead.busy ? "Loading account details" : "Select an account"}</h2>
            {!detailRead.busy && <p>Choose a matching user to manage their access and details.</p>}</>}
        </RecordEmpty></RecordScroll></RecordCard>}
      </DetailContent>
    </DetailColumn>
    {adding && <RecordFormDialog id={`${id}-grant-dialog`} title="Add User" submitLabel="Grant access" formId={formId}
      busy={action.busy} onClose={() => { if (!action.busy) setAdding(false); }}>
      <Hint as="p">A new number creates an account with access.</Hint>
      {action.message && <ActionNotices action={action} />}<ManualCodeForm formId={formId} plans={plans} action={action} externalActions compact onSaved={() => setAdding(false)} />
    </RecordFormDialog>}
  </LiveWorkspace>;
}

function ReadError({ message, label, onRetry }: { message: string; label: string; onRetry?: (() => void) | undefined }) {
  return <PaneError role="alert"><FieldError>{message}</FieldError>
    {onRetry && <ActionButton type="button" aria-label={label} onClick={onRetry}>Retry</ActionButton>}
  </PaneError>;
}

const DetailColumn = styled(AccountColumn)`
  ${media.desktop} { [data-record-workspace] > && { grid-template-rows: minmax(0, 1fr); } }
  [data-record-workspace][data-record-detail-open] > &&& { grid-template-rows: minmax(0, 1fr); }
`;
const LiveWorkspace = styled(Workspace)`
  &[data-record-compact] { --record-list-default: 37%; }
`;
const DetailContent = styled.div`
  display: grid; grid-template-rows: minmax(0, 1fr); min-block-size: 0; min-inline-size: 0;
  &:has(> [role="alert"]) { grid-template-rows: auto minmax(0, 1fr); }
`;
const DetailRecord = styled.div`display: grid; min-block-size: 0; min-inline-size: 0;`;
const PaneError = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--gh-spacing-2);
  padding: var(--gh-spacing-1_5) ${({ theme }) => theme.layout.sectionPadding};
`;
