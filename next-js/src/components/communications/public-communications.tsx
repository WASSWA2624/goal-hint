"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { communicationPriorityRank } from "@/domain/communication-priority";
import { communicationPage } from "@/domain/communication-page";
import type { CommunicationCandidate, CommunicationPage, CommunicationSettings } from "@/domain/communications";
import { startRequestDeadline } from "@/domain/request-deadline";
import { getAdminSessionSnapshot, getMemberSessionSnapshot, getMemberSignOutSnapshot, getSubscriptionSnapshot,
  subscribeMemberSession } from "@/components/members/member-session";
import { configureAutomaticCommunications, offerAutomaticCommunication, rankedAutomaticModalCanPresent } from "@/components/ui/automatic-modal-state";
import { watchCommunicationInvalidation } from "./communication-refresh";

const refreshMs = 30_000;
type Candidate = Omit<CommunicationCandidate, "content" | "acknowledge" | "visibleUntil">;
type List = Readonly<{ registered: boolean; settings: CommunicationSettings; candidates: Candidate[]; nextCheckAt: string | null; visible?: boolean }>;
type Claim = Readonly<{ token: string; candidate: CommunicationCandidate; leaseUntil: number }>;
type Dialog = typeof import("./communication-dialog").CommunicationDialog;
type EventKind = "impression" | "dismiss" | "acknowledge" | "click" | "release";
type FinishKind = Exclude<EventKind, "impression">;
type Display = Readonly<{
  token: string;
  dialog: Dialog;
  candidate: CommunicationCandidate;
  mayOpen: () => boolean;
  opened: () => void;
  finish: (kind: FinishKind) => void;
}>;

/** Anonymous scheduling is scoped to this document, including client navigation and external handoffs. */
const guestImpressions = new Map<string, { slots: Set<string>; lastAt: number }>();
let guestAdImpressions = 0;

function guestEligible(candidate: Candidate, adLimit: number, now: number) {
  if (candidate.type === "advertisement" && guestAdImpressions >= adLimit) return false;
  const history = guestImpressions.get(candidate.id);
  if (!history) return true;
  const { once, maxImpressions, minIntervalMinutes } = candidate.frequency;
  return !history.slots.has(candidate.slot) && (!once || ![...history.slots].some(slot => slot.startsWith(candidate.slot.split(":")[0] + ":"))) && (maxImpressions === null || history.slots.size < maxImpressions)
    && (minIntervalMinutes === null || now - history.lastAt >= minIntervalMinutes * 60_000);
}

function rememberGuestRender(candidate: Candidate) {
  const previous = guestImpressions.get(candidate.id);
  const slots = previous?.slots ?? new Set<string>();
  slots.add(candidate.slot);
  guestImpressions.set(candidate.id, { slots, lastAt: Date.now() });
  if (candidate.type === "advertisement") guestAdImpressions += 1;
}

async function send(input: object, controller = new AbortController(), keepalive = false) {
  const clear = startRequestDeadline(controller, 8000);
  try {
    return await fetch("/api/communications", { method: "POST", credentials: "same-origin", cache: "no-store", keepalive,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: controller.signal });
  } catch { return null; }
  finally { clear(); }
}

async function record(token: string, kind: EventKind) {
  const input = { action: "event", token, kind };
  const response = await send(input, undefined, true);
  if (!response || response.status >= 500) await send(input, undefined, true);
}

function identity() {
  return getAdminSessionSnapshot() ? "administrator" : getMemberSessionSnapshot();
}

function CommunicationRuntime({ page }: { page: CommunicationPage | null }) {
  const [display, setDisplay] = useState<Display | null>(null);
  const current = useRef<Display | null>(null);

  useEffect(() => () => {
    configureAutomaticCommunications(false);
    current.current?.finish("release");
  }, []);

  useEffect(() => {
    let active = true, revision = 0, lastRefreshAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let read: AbortController | null = null;
    let rerun = false;
    let cancellations: (() => void)[] = [];
    let lastIdentity = identity(), lastSubscription = getSubscriptionSnapshot();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const context = { page, ...(timeZone ? { timeZone } : {}) };
    const stopOffers = () => {
      revision += 1;
      for (const cancel of cancellations) cancel();
      cancellations = [];
    };
    const recheckAt = (nextCheckAt?: string | null) => {
      clearTimeout(timer);
      if (!active || document.visibilityState === "hidden") return;
      const until = nextCheckAt ? Date.parse(nextCheckAt) - Date.now() : refreshMs;
      const delay = Number.isFinite(until) ? Math.min(refreshMs, Math.max(2000, until)) : refreshMs;
      timer = setTimeout(() => void refresh(), delay);
    };

    function offer(candidate: Candidate, result: List, epoch: number) {
      const owner = identity();
      const valid = () => active && revision === epoch && owner === identity() && !getMemberSignOutSnapshot() && Date.now() < candidate.expiresAt
        && (result.registered || guestEligible(candidate, result.settings.guestAdLimitPerVisit, Date.now()));
      return offerAutomaticCommunication({ key: candidate.id, priority: communicationPriorityRank[candidate.priority], deadline: candidate.deadline,
        claim: async release => {
          if (!valid() || !rankedAutomaticModalCanPresent() || current.current) return false;
          // Load presentation before claiming so a slow connection cannot consume the display lease.
          const { CommunicationDialog } = await import("./communication-dialog");
          if (!valid() || !rankedAutomaticModalCanPresent()) return false;
          const response = await send({ action: "claim", id: candidate.id, slot: candidate.slot, ...context });
          if (!response?.ok) return false;
          const claim = await response.json() as Claim;
          if (!valid() || !rankedAutomaticModalCanPresent() || claim.leaseUntil <= Date.now()) {
            void record(claim.token, "release");
            return false;
          }
          return new Promise<boolean>(resolve => {
            let didOpen = false, finished = false;
            let recording: Promise<void> | undefined;
            const lease = setTimeout(() => finish("release"), Math.max(0, claim.leaseUntil - Date.now()));
            let expiry: ReturnType<typeof setTimeout> | undefined;
            const finish = (kind: FinishKind) => {
              if (finished) return;
              finished = true;
              clearTimeout(lease);
              clearTimeout(expiry);
              if (current.current?.token === claim.token) {
                current.current = null;
                setDisplay(null);
              }
              if (didOpen) {
                if (kind !== "release") void recording?.then(() => record(claim.token, kind));
                release();
              } else {
                void record(claim.token, "release");
                resolve(false);
              }
            };
            const opened = () => {
              if (didOpen || finished) return;
              didOpen = true;
              clearTimeout(lease);
              if (!result.registered) rememberGuestRender(claim.candidate);
              recording = record(claim.token, "impression");
              if (typeof claim.candidate.visibleUntil === "number") {
                const remaining = claim.candidate.visibleUntil - Date.now();
                if (remaining <= 2_147_483_647) expiry = setTimeout(() => finish("release"), Math.max(0, remaining));
              }
              resolve(true);
            };
            const item = { token: claim.token, dialog: CommunicationDialog, candidate: claim.candidate, opened, finish,
              mayOpen: () => valid() && !finished && claim.leaseUntil > Date.now() && rankedAutomaticModalCanPresent() };
            current.current = item;
            setDisplay(item);
          });
        },
      });
    }

    async function refresh(force = false) {
      if (!active || document.visibilityState === "hidden") return;
      if (read) { rerun ||= force; return; }
      if (!force && Date.now() - lastRefreshAt < 1000) return;
      if (getMemberSignOutSnapshot()) { stopOffers(); recheckAt(); return; }
      const controller = new AbortController();
      read = controller;
      let nextCheckAt: string | null = null;
      const token = current.current?.token;
      try {
        const response = await send({ action: "list", ...context, ...(token ? { visibleToken: token } : {}) }, controller);
        if (!active || controller.signal.aborted) return;
        stopOffers();
        if (!response?.ok) { configureAutomaticCommunications(false); return; }
        const result = await response.json() as List;
        if (!active || controller.signal.aborted) return;
        if ((!result.settings.enabled || result.visible === false) && current.current?.token === token) current.current?.finish("release");
        if (result.settings.enabled) {
          const epoch = revision;
          const now = Date.now();
          cancellations = result.candidates.filter(candidate => candidate.expiresAt > now
            && (result.registered || guestEligible(candidate, result.settings.guestAdLimitPerVisit, now)))
            .map(candidate => offer(candidate, result, epoch));
        }
        configureAutomaticCommunications(result.settings.enabled, result.settings.gapSeconds);
        nextCheckAt = result.nextCheckAt;
      } catch { if (active) { stopOffers(); configureAutomaticCommunications(false); } }
      finally {
        read = null;
        lastRefreshAt = Date.now();
        if (active && rerun) { rerun = false; void refresh(true); }
        else recheckAt(nextCheckAt);
      }
    }

    const focus = () => { if (Date.now() - lastRefreshAt > 4000) void refresh(); else recheckAt(); };
    const invalidate = () => { stopOffers(); void refresh(true); };
    const stopInvalidation = watchCommunicationInvalidation(invalidate);
    const unsubscribe = subscribeMemberSession(() => {
      const owner = identity(), subscription = getSubscriptionSnapshot();
      if (owner !== lastIdentity || subscription !== lastSubscription || getMemberSignOutSnapshot()) {
        if (owner !== lastIdentity || getMemberSignOutSnapshot()) current.current?.finish("release");
        lastIdentity = owner;
        lastSubscription = subscription;
        invalidate();
      }
    });
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", focus);
    window.addEventListener("online", invalidate);
    document.addEventListener("visibilitychange", focus);
    void refresh();
    return () => {
      active = false;
      stopOffers();
      clearTimeout(timer);
      read?.abort();
      stopInvalidation();
      unsubscribe();
      window.removeEventListener("focus", focus);
      window.removeEventListener("pageshow", focus);
      window.removeEventListener("online", invalidate);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [page]);

  if (!display) return null;
  const Dialog = display.dialog;
  return <Dialog key={display.token} type={display.candidate.type} content={display.candidate.content}
    acknowledge={display.candidate.acknowledge} onClose={() => display.finish("dismiss")}
    onAcknowledge={() => display.finish("acknowledge")} onAction={() => { setTimeout(() => display.finish("click"), 0); }}
    mayOpen={display.mayOpen} onShown={display.opened} onDeferred={() => display.finish("release")} />;
}

function RouteCommunicationRuntime() {
  const pathname = usePathname();
  const params = useSearchParams();
  const page = communicationPage(pathname ?? "/", params.get("view"));
  return <CommunicationRuntime page={page} />;
}

export function PublicCommunications() {
  return <Suspense fallback={null}><RouteCommunicationRuntime /></Suspense>;
}
