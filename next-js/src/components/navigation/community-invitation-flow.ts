import { nativeAppIdentity } from "../../domain/app-download-presentation.ts";
import { communityActivityDay } from "../../domain/community.ts";
import {
  ensureMemberSession, getAdminSessionSnapshot, getMemberSessionSnapshot, getMemberSignOutSnapshot,
  hasConfirmedMemberSession, refreshMemberSession, subscribeMemberSession,
} from "../members/member-session.ts";
import {
  automaticModalAvailable, observeModalAvailability, offerCommunityInvitation, rankedAutomaticModalCanPresent, reserveAutomaticModal,
} from "../ui/automatic-modal.tsx";
import { randomId } from "../ui/random-id.ts";
import { postCommunityAction } from "./community-invitation-api.ts";
import {
  clearCommunityAttempt, communityStorageChanged, guestInvitationAvailable, hasPendingAccountAttempt, hasReturnedFromCommunity,
  isCommunityHandoffInProgress, lockCommunityConfirmation, markCommunityDeparture, markGuestInvited, readCommunityAttempt,
  retireLegacyGuestCommunityStorage, startCommunityAttempt, type CommunityAttempt,
} from "./community-invitation-storage.ts";

type CommunityPromptTarget = { accountKey: string | null; attemptId: string };
export type CommunityPrompt = CommunityPromptTarget & (
  { kind: "invitation" } | { kind: "confirmation"; saving?: boolean; failed?: boolean }
);

export function startCommunityInvitationFlow(publish: (prompt: CommunityPrompt | null) => void) {
  retireLegacyGuestCommunityStorage();
  let active = true, visible = false, hasLinks = false, reminderVersion = "";
  let identity: string | null | undefined;
  let knownAccountKey: string | null = null;
  let displayed: CommunityPrompt | null = null, waiting: CommunityPrompt | null = null;
  let checking = false, checkAgain = false;
  let queued: { cancel: () => void } | null = null;
  let releaseConfirmation: (() => void) | null = null;
  let releaseModal: (() => void) | null = null, stopObservingModal: (() => void) | null = null;
  let pendingWrite: { id: string; promise: ReturnType<typeof postCommunityAction> } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAt: number | null = null;
  let retryDay: number | null = null;

  const foreground = () => active && document.visibilityState !== "hidden";

  function stopObserving() { stopObservingModal?.(); stopObservingModal = null; }

  function setRetry(at: number | null) {
    clearTimeout(retryTimer);
    retryAt = at;
    const now = Date.now();
    retryDay = at === null ? null : communityActivityDay(now);
    if (at === null) return;
    // A deadline already in the past can indicate clock skew between browser and server.
    const delay = at - now;
    retryTimer = setTimeout(() => {
      if (Date.now() >= at) retryAt = null;
      check();
    }, delay <= 0 ? 30_000 : Math.min(2_147_483_647, Math.max(1_000, delay)));
  }

  function display(prompt: CommunityPrompt | null) {
    displayed = prompt;
    if (!prompt) { releaseModal?.(); releaseModal = null; }
    publish(prompt);
  }

  function cancelInvitation() {
    queued?.cancel();
    queued = null;
  }

  function discardPrompt() {
    cancelInvitation();
    waiting = null;
    releaseConfirmation?.();
    releaseConfirmation = null;
    stopObserving();
    if (displayed) display(null);
  }

  function revealConfirmation() {
    if (!waiting || displayed || !visible || !foreground()) return;
    if (!automaticModalAvailable()) {
      stopObservingModal ??= observeModalAvailability(revealConfirmation);
      return;
    }
    stopObserving();
    releaseModal = reserveAutomaticModal();
    if (!releaseModal) return;
    const prompt = waiting;
    waiting = null;
    display(prompt);
  }

  async function offerConfirmation(accountKey: string | null, attempt: CommunityAttempt, stillCurrent: () => boolean) {
    const release = await lockCommunityConfirmation(attempt);
    if (!release) return;
    if (!stillCurrent() || !visible || readCommunityAttempt(accountKey)?.id !== attempt.id) { release(); return; }
    releaseConfirmation = release;
    waiting = { kind: "confirmation", accountKey, attemptId: attempt.id };
    revealConfirmation();
  }

  function queueInvitation(accountKey: string | null, stillCurrent: () => boolean) {
    if (queued || !visible || !hasLinks) return;
    const attemptId = randomId(), ticket = { cancel: () => {} };
    let granted = false;
    const canOffer = () => queued === ticket && stillCurrent() && visible && hasLinks;
    const enqueue = () => {
      ticket.cancel = offerCommunityInvitation(async release => {
        if (!canOffer()) return false;
        if (accountKey !== null && !granted) {
          const result = await postCommunityAction({ action: "claim", accountKey, attemptId });
          if (!canOffer()) return false;
          if (result.status === "ok") {
            granted = result.invited;
            setRetry(result.retryAt);
          }
          if (!granted) { queued = null; return false; }
        }
        if (!rankedAutomaticModalCanPresent()) { enqueue(); return false; }
        queued = null;
        if (accountKey === null) {
          if (!guestInvitationAvailable()) return false;
          markGuestInvited();
        }
        releaseModal = release;
        display({ kind: "invitation", accountKey, attemptId });
        return true;
      });
    };
    queued = ticket;
    enqueue();
  }

  async function evaluate(person: string | null) {
    const stillCurrent = () => active && identity === person;
    if (!visible) return;
    if (person === null) {
      const attempt = readCommunityAttempt(null);
      if (attempt) {
        if (hasReturnedFromCommunity(attempt)) await offerConfirmation(null, attempt, stillCurrent);
      } else if (guestInvitationAvailable()) queueInvitation(null, stillCurrent);
      return;
    }

    const hasPendingAttempt = knownAccountKey !== null ? readCommunityAttempt(knownAccountKey) !== null
      : !hasLinks && hasPendingAccountAttempt();
    if (!hasPendingAttempt && (!hasLinks || retryAt !== null && retryAt > Date.now())) {
      if (retryAt !== null && hasLinks) setRetry(retryAt);
      return;
    }
    const status = await postCommunityAction({ action: "status" });
    if (!stillCurrent() || status.status !== "ok" || !visible) return;
    const { accountKey } = status;
    knownAccountKey = accountKey;
    const attempt = readCommunityAttempt(accountKey);
    if (attempt) {
      if (!hasReturnedFromCommunity(attempt)) return;
      let result = pendingWrite?.id === attempt.id ? await pendingWrite.promise : null;
      if (!stillCurrent()) return;
      if (!result || result.status === "unavailable") {
        result = await postCommunityAction({ action: "attempt", accountKey, attemptId: attempt.id });
      }
      if (!stillCurrent()) return;
      if (result.status === "ok") {
        await offerConfirmation(accountKey, attempt, stillCurrent);
        return;
      }
      if (result.status !== "stale") return;
      clearCommunityAttempt(accountKey, attempt.id);
    }
    setRetry(status.retryAt);
    if (status.retryAt === null) queueInvitation(accountKey, stillCurrent);
  }

  function check() {
    if (!foreground() || identity === undefined || displayed || waiting || queued) return;
    if (checking) { checkAgain = true; return; }
    checking = true;
    void evaluate(identity).finally(() => {
      checking = false;
      if (checkAgain) { checkAgain = false; check(); }
    });
  }

  function sessionChanged() {
    if (!active) return;
    if (getMemberSignOutSnapshot()) {
      identity = undefined;
      knownAccountKey = null;
      setRetry(null);
      discardPrompt();
      return;
    }
    if (!hasConfirmedMemberSession()) return;
    const person = getMemberSessionSnapshot() ?? (getAdminSessionSnapshot() ? "administrator" : null);
    if (person !== identity) {
      identity = person;
      knownAccountKey = null;
      setRetry(null);
      discardPrompt();
    }
    if (retryDay !== null && retryDay !== communityActivityDay(Date.now())) setRetry(null);
    if (waiting) revealConfirmation(); else check();
  }

  function onReturn() { void refreshMemberSession().then(sessionChanged); }
  function onVisibility() { if (document.visibilityState === "hidden") markCommunityDeparture(); else onReturn(); }
  function onNativeInteraction() {
    if (!isCommunityHandoffInProgress()) return;
    markCommunityDeparture();
    onReturn();
  }
  function onStorage(event: StorageEvent) {
    if (!communityStorageChanged(event)) return;
    const prompt = displayed ?? waiting;
    if (prompt?.kind === "confirmation" && readCommunityAttempt(prompt.accountKey)?.id !== prompt.attemptId) discardPrompt();
  }

  const unsubscribe = subscribeMemberSession(sessionChanged);
  void ensureMemberSession().then(sessionChanged);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("blur", markCommunityDeparture);
  window.addEventListener("pagehide", markCommunityDeparture);
  window.addEventListener("focus", onReturn);
  window.addEventListener("pageshow", onReturn);
  window.addEventListener("storage", onStorage);
  // Some native WebViews keep document visibility and focus while a platform app is open.
  const native = nativeAppIdentity(navigator.userAgent);
  if (native) {
    document.addEventListener("pointerdown", onNativeInteraction, true);
    document.addEventListener("keydown", onNativeInteraction, true);
  }

  return {
    configure(nextVisible: boolean, nextHasLinks: boolean, nextReminderVersion: string) {
      if (reminderVersion !== nextReminderVersion) {
        reminderVersion = nextReminderVersion;
        setRetry(null);
      }
      visible = nextVisible;
      hasLinks = nextHasLinks;
      if (!visible) discardPrompt();
      else if (!hasLinks) {
        cancelInvitation();
        if (displayed?.kind === "invitation") display(null);
      }
      if (waiting) revealConfirmation(); else check();
    },
    closeInvitation() {
      if (displayed?.kind === "invitation") display(null);
    },
    visitDestination() {
      if (displayed?.kind !== "invitation") return;
      const { accountKey, attemptId } = displayed;
      startCommunityAttempt(accountKey, attemptId);
      if (accountKey !== null) pendingWrite = { id: attemptId, promise: postCommunityAction({ action: "attempt", accountKey, attemptId }, true) };
      display(null);
    },
    async answer(joined: boolean) {
      if (displayed?.kind !== "confirmation" || displayed.saving) return;
      const { accountKey, attemptId } = displayed;
      const close = () => { if (active && displayed?.attemptId === attemptId) discardPrompt(); };
      if (accountKey === null) {
        clearCommunityAttempt(null, attemptId);
        close();
        return;
      }
      display({ ...displayed, saving: true, failed: false });
      const result = await postCommunityAction({ action: joined ? "yes" : "no", accountKey, attemptId });
      if (result.status === "ok" || result.status === "stale") {
        clearCommunityAttempt(accountKey, attemptId);
        close();
        if (joined) { setRetry(null); check(); }
      } else if (result.status === "denied") {
        close();
        onReturn();
      } else if (active && displayed?.attemptId === attemptId) {
        display({ ...displayed, saving: false, failed: true });
      }
    },
    dispose() {
      active = false;
      unsubscribe();
      cancelInvitation();
      setRetry(null);
      releaseConfirmation?.();
      releaseModal?.();
      stopObserving();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", markCommunityDeparture);
      window.removeEventListener("pagehide", markCommunityDeparture);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("storage", onStorage);
      if (native) {
        document.removeEventListener("pointerdown", onNativeInteraction, true);
        document.removeEventListener("keydown", onNativeInteraction, true);
      }
    },
  };
}
