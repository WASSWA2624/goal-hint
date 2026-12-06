"use client";

import { useEffect, useState, type ReactNode } from "react";

import { automaticModalAvailable, hasPendingCommunications, observeModalAvailability, reserveAutomaticModal } from "./automatic-modal-state.ts";

export { automaticModalAvailable, configureAutomaticCommunications, observeModalAvailability, offerAutomaticCommunication,
  offerCommunityInvitation, rankedAutomaticModalCanPresent, reserveAutomaticModal } from "./automatic-modal-state.ts";

export function DeferredAutomaticModal({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    let release: (() => void) | null = null;
    const check = () => {
      if (!active || release || hasPendingCommunications() || !automaticModalAvailable()) return;
      release = reserveAutomaticModal();
      if (release) { stopObserving(); setReady(true); }
    };
    const stopObserving = observeModalAvailability(check);
    document.addEventListener("visibilitychange", check);
    queueMicrotask(check);
    return () => {
      active = false;
      stopObserving();
      release?.();
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return ready ? children : null;
}
