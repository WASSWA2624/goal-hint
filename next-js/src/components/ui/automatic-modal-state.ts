import { communicationPriorityRank } from "../../domain/communication-priority.ts";

type Release = () => void;
type Offer = Readonly<{
  key: string;
  priority: number;
  deadline: number;
  claim: (release: Release) => Promise<boolean>;
}>;

let reserved = false;
let sending = false;
let communicationsEnabled = false;
let gap = 60_000;
let deliveryPriority = Infinity;
let lastClosedAt: number | null = null;
let wake: ReturnType<typeof setTimeout> | undefined;
let observer: MutationObserver | undefined;
let queued = false;
const listeners = new Set<() => void>();
const offers = new Set<Offer>();
const protectedOperations = new Set<symbol>();

/** Check again after an asynchronous claim while this caller owns the reservation. */
export function automaticModalCanPresent() {
  const editing = document.activeElement?.matches('textarea, input:not([type="button"], [type="submit"], [type="radio"], [type="checkbox"]), [contenteditable="true"]');
  return !editing && document.visibilityState !== "hidden" && !protectedOperations.size
    && ![...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [aria-haspopup="listbox"][aria-expanded="true"]')]
      .some(dialog => dialog.getClientRects().length > 0);
}

export function rankedAutomaticModalCanPresent() {
  return communicationsEnabled && automaticModalCanPresent()
    && ![...offers].some(offer => offer.priority < deliveryPriority);
}

export function hasPendingCommunications() { return communicationsEnabled && !!offers.size; }

export function automaticModalAvailable() {
  return !reserved && automaticModalCanPresent();
}

function signal() {
  for (const listener of listeners) queueMicrotask(listener);
  checkSoon();
}

export function reserveAutomaticModal(): Release | null {
  if (!automaticModalAvailable()) return null;
  reserved = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    reserved = false;
    signal();
  };
}

function stopWatchingIfIdle() {
  if (offers.size || listeners.size) return;
  observer?.disconnect();
  observer = undefined;
  document.removeEventListener("visibilitychange", signal);
  document.removeEventListener("focusin", signal);
  document.removeEventListener("focusout", signal);
  clearTimeout(wake);
  wake = undefined;
}

function watch() {
  if (observer) return;
  observer = new MutationObserver(checkSoon);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden", "aria-modal", "aria-expanded"] });
  document.addEventListener("visibilitychange", signal);
  document.addEventListener("focusin", signal);
  document.addEventListener("focusout", signal);
}

function checkSoon() {
  if (queued || !offers.size) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    void deliver();
  });
}

async function deliver() {
  if (sending || !offers.size || !communicationsEnabled || !automaticModalAvailable()) return;
  const wait = lastClosedAt === null ? 0 : gap - (Date.now() - lastClosedAt);
  if (wait > 0) {
    clearTimeout(wake);
    wake = setTimeout(checkSoon, wait);
    return;
  }
  const offer = [...offers.keys()].sort((left, right) => left.priority - right.priority || left.deadline - right.deadline
    || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))[0];
  if (!offer) return;
  const release = reserveAutomaticModal();
  if (!release) return;
  offers.delete(offer);
  stopWatchingIfIdle();
  sending = true;
  deliveryPriority = offer.priority;
  let displayed = false, closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    if (displayed) lastClosedAt = Date.now();
    release();
  };
  try { displayed = await offer.claim(finish); }
  catch { /* An automatic dialog must never affect the underlying page. */ }
  finally {
    sending = false;
    deliveryPriority = Infinity;
    if (!displayed) finish();
    else if (closed) lastClosedAt = Date.now();
    checkSoon();
  }
}

export function offerAutomaticCommunication(offer: Offer): Release {
  offers.add(offer);
  watch();
  checkSoon();
  return () => { offers.delete(offer); stopWatchingIfIdle(); };
}

export function offerCommunityInvitation(claim: Offer["claim"]): Release {
  return offerAutomaticCommunication({ key: "community", priority: communicationPriorityRank.low, deadline: Infinity, claim });
}

export function configureAutomaticCommunications(enabled: boolean, gapSeconds = 60) {
  communicationsEnabled = enabled;
  gap = gapSeconds * 1000;
  signal();
}

/** Block automatic dialogs during an existing sensitive operation. */
export function protectAutomaticDialogs(): Release {
  const operation = Symbol();
  protectedOperations.add(operation);
  return () => { if (protectedOperations.delete(operation)) signal(); };
}

export async function withProtectedAutomaticDialogs<T>(operation: () => Promise<T>): Promise<T> {
  const finish = protectAutomaticDialogs();
  try { return await operation(); }
  finally { finish(); }
}

export function observeModalAvailability(listener: () => void) {
  // Manual and return-confirmation callers need notifications on DOM changes too.
  const manualObserver = new MutationObserver(listener);
  manualObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden", "aria-modal"] });
  listeners.add(listener);
  return () => { listeners.delete(listener); manualObserver.disconnect(); stopWatchingIfIdle(); };
}
