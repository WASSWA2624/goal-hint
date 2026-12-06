import { randomId } from "../ui/random-id.ts";

const attemptPrefix = "goal-hint-community-attempt-v1:";
const accountAttemptPrefix = `${attemptPrefix}account:`;
const guestAttemptKey = `${attemptPrefix}guest-return`;
const guestHandoffLifetimeMs = 60 * 60_000;
const memory = new Map<string, string>();
const failedWrites = new Set<string>();

export type CommunityAttempt = Readonly<{ id: string; source: string }>;

let pageId: string | undefined;
let departed = false;
let guestInvited = false;
let guestAttempt: CommunityAttempt | null | undefined;
let retiredGuestStorage = false;

export function retireLegacyGuestCommunityStorage() {
  if (retiredGuestStorage) return;
  retiredGuestStorage = true;
  try {
    localStorage.removeItem("goal-hint-community-guest-v1");
    localStorage.removeItem(`${attemptPrefix}guest`);
  } catch { /* Storage may be blocked. */ }
}

export const guestInvitationAvailable = () => !guestInvited;
export function markGuestInvited() { guestInvited = true; }

function read(key: string): unknown {
  let raw: string | null | undefined = memory.get(key);
  if (!failedWrites.has(key)) {
    try { raw = localStorage.getItem(key); } catch { /* Keep the in-memory state. */ }
  }
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function write(key: string, value: object | null) {
  const raw = value === null ? null : JSON.stringify(value);
  if (raw === null) memory.delete(key); else memory.set(key, raw);
  try {
    if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw);
    failedWrites.delete(key);
  } catch { failedWrites.add(key); }
}

const attemptKey = (accountKey: string) => accountAttemptPrefix + accountKey;

function parseAttempt(value: unknown): CommunityAttempt | null {
  return value && typeof value === "object" && "id" in value && typeof value.id === "string"
    && "source" in value && typeof value.source === "string" ? { id: value.id, source: value.source } : null;
}

function readGuestAttempt() {
  if (guestAttempt !== undefined) return guestAttempt;
  guestAttempt = null;
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(guestAttemptKey) ?? "null");
    if (value && typeof value === "object" && "expiresAt" in value && typeof value.expiresAt === "number" && value.expiresAt > Date.now()) {
      guestAttempt = parseAttempt(value);
    }
    if (guestAttempt) markGuestInvited();
    else sessionStorage.removeItem(guestAttemptKey);
  } catch { /* In-memory handoff still works within this document. */ }
  return guestAttempt;
}

export function hasPendingAccountAttempt() {
  for (const key of failedWrites) if (key.startsWith(accountAttemptPrefix) && memory.has(key)) return true;
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(accountAttemptPrefix) && !failedWrites.has(key)) return true;
    }
  } catch { return [...memory.keys()].some(key => key.startsWith(accountAttemptPrefix)); }
  return false;
}

export function readCommunityAttempt(accountKey: string | null): CommunityAttempt | null {
  return accountKey === null ? readGuestAttempt() : parseAttempt(read(attemptKey(accountKey)));
}

export function startCommunityAttempt(accountKey: string | null, id: string) {
  pageId ??= randomId();
  departed = false;
  const attempt = { id, source: pageId };
  if (accountKey !== null) {
    write(attemptKey(accountKey), attempt);
    return;
  }
  guestAttempt = attempt;
  try { sessionStorage.setItem(guestAttemptKey, JSON.stringify({ ...attempt, expiresAt: Date.now() + guestHandoffLifetimeMs })); }
  catch { /* The current document retains the handoff. */ }
}

export function clearCommunityAttempt(accountKey: string | null, id: string) {
  if (readCommunityAttempt(accountKey)?.id !== id) return;
  if (accountKey !== null) {
    write(attemptKey(accountKey), null);
    return;
  }
  guestAttempt = null;
  try { sessionStorage.removeItem(guestAttemptKey); } catch { /* The guest attempt is cleared in memory. */ }
}

export function markCommunityDeparture() { departed = true; }

/** An outbound click alone leaves this document ineligible to ask. */
export function hasReturnedFromCommunity(attempt: CommunityAttempt) {
  return attempt.source !== pageId || departed;
}

export function isCommunityHandoffInProgress() { return pageId !== undefined && !departed; }

/** Prevent two tabs of this browser from displaying the same return prompt. */
export function lockCommunityConfirmation(attempt: CommunityAttempt): Promise<(() => void) | null> {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise(resolve => {
    void navigator.locks.request(`${attemptPrefix}confirmation:${attempt.id}`, { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(() => resolve(null));
  });
}

export function communityStorageChanged(event: StorageEvent) {
  return event.key === null || event.key.startsWith(accountAttemptPrefix);
}
