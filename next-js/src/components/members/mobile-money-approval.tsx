"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { CheckoutRequest } from "@/domain/checkout";
import { flutterwaveSessionMinutes } from "@/domain/flutterwave-checkout";
import { localePath, matchesHref } from "@/domain/navigation-paths";
import { startRequestDeadline } from "@/domain/request-deadline";
import { formatUgx } from "@/domain/subscription-plans";
import { createMessages } from "@/i18n/messages";
import { CheckoutActionError, readShulekeeperStatus } from "./checkout-client";
import { PayLayout } from "./checkout-pay-styles";
import { refreshMemberSession } from "./member-session";
import { refreshNotificationUnread } from "./notification-state";
import { PaymentStatusSupport, type StatusSettings } from "./payment-status";
import { PaymentWizard } from "./payment-wizard";

const terminalFailures = new Set(["rejected", "cancelled", "reversed"]);

function useTimeReached(deadline: number) {
  const subscribe = useCallback((notify: () => void) => {
    const delay = deadline - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return () => {};
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) notify();
      else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [deadline]);
  return useSyncExternalStore(subscribe, () => Number.isFinite(deadline) && deadline <= Date.now(), () => false);
}

/** Catch departure intent while Next's current URL still belongs to the outgoing screen. */
export function observeApprovalDeparture(href: string, onDeparture: () => void): () => void {
  const page = new URL(href);
  const checkDeparture = (next: URL) => {
    if (next.origin !== page.origin || next.pathname !== page.pathname || next.search !== page.search) onDeparture();
  };
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || link.hasAttribute("download") || link.target && link.target !== "_self") return;
    checkDeparture(new URL(link.href));
  };
  const onPop = () => checkDeparture(new URL(location.href));
  document.addEventListener("click", onClick, true);
  window.addEventListener("popstate", onPop);
  window.addEventListener("pagehide", onDeparture);
  return () => {
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("pagehide", onDeparture);
  };
}

export function MobileMoneyApproval({ locale, initialRequest, contact }: {
  locale: string; initialRequest?: CheckoutRequest | null; contact?: StatusSettings;
}) {
  const m = createMessages(locale), router = useRouter(), heading = useRef<HTMLHeadingElement>(null);
  const [updated, setUpdated] = useState<CheckoutRequest>();
  const [readError, setReadError] = useState(false);
  const request = updated && updated.id === initialRequest?.id && updated.revision >= initialRequest.revision ? updated : initialRequest;
  const id = request?.id;
  const activationStatus = request?.status === "approved" && request.endsAt;
  const accessEnds = activationStatus ? Date.parse(activationStatus) : NaN;
  const accessExpired = useTimeReached(accessEnds);
  const activated = Number.isFinite(accessEnds) && !accessExpired;
  const failed = !!request && terminalFailures.has(request.status);
  const credited = request?.status === "provider-credit";
  const confirmed = !!request && (request.status === "approved" || credited
    || request.verifiedUgx > 0 && request.verifiedUgx >= request.amountToSend);
  const pending = !!request && !confirmed && !failed;
  const submittedAt = request?.submittedAt ? Date.parse(request.submittedAt) : NaN;
  const deadline = submittedAt + flutterwaveSessionMinutes * 60_000;
  const paymentWindowElapsed = useTimeReached(deadline);
  const overdue = pending && paymentWindowElapsed;
  const needsStatus = !!id && !failed && !credited && !activationStatus && !request?.subscriptionGranted;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!id || !needsStatus) return;
    const href = window.location.href;
    let left = false, controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = () => {
      clearTimeout(timer);
      controller?.abort();
      controller = null;
    };
    const stop = () => { left = true; pause(); };
    const stopObserving = observeApprovalDeparture(href, stop);
    const check = async () => {
      if (left || controller || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      const current = new AbortController();
      controller = current;
      const dispose = startRequestDeadline(current);
      try {
        const saved = await readShulekeeperStatus(id, current.signal);
        if (!left && controller === current) {
          setReadError(false);
          setUpdated(previous => previous?.id === saved.id && previous.revision > saved.revision ? previous : saved);
          if (terminalFailures.has(saved.status) || saved.status === "provider-credit" || saved.endsAt || saved.subscriptionGranted) stop();
        }
      } catch (error) {
        if (!left && controller === current) {
          setReadError(true);
          if (error instanceof CheckoutActionError && ["401", "403", "404"].includes(error.code)) stop();
        }
      } finally {
        dispose();
        if (controller === current) {
          controller = null;
          if (!left && document.visibilityState === "visible") {
            timer = setTimeout(check, overdue || confirmed ? 30_000 : 10_000);
          }
        }
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void check();
      else pause();
    };
    timer = setTimeout(check, 1_000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);
    window.addEventListener("online", onVisibility);
    return () => {
      stop();
      stopObserving();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
      window.removeEventListener("online", onVisibility);
    };
  }, [confirmed, id, needsStatus, overdue]);

  useEffect(() => {
    if (!activated || accessEnds <= Date.now() || !id) return;
    const href = window.location.href;
    const page = new URL(href);
    if (page.pathname !== localePath(locale) + "/subscribe" || page.searchParams.get("approval") !== id) return;
    let left = false, redirecting = false;
    const stopObserving = observeApprovalDeparture(href, () => { left = true; });
    const stillOpen = () => !left && window.location.href === href && document.visibilityState === "visible";
    const navigate = async () => {
      if (redirecting || !stillOpen() || document.querySelector("[data-navigation-pending]")) return;
      redirecting = true;
      await refreshMemberSession();
      if (stillOpen() && !document.querySelector("[data-navigation-pending]")) {
        void refreshNotificationUnread({ afterMutation: true });
        router.replace(matchesHref("en"));
      } else redirecting = false;
    };
    const retry = () => { void navigate(); };
    const navigation = new MutationObserver(retry);
    navigation.observe(document.body, { childList: true, subtree: true });
    retry();
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("focus", retry);
    return () => {
      left = true;
      stopObserving();
      navigation.disconnect();
      document.removeEventListener("visibilitychange", retry);
      window.removeEventListener("focus", retry);
    };
  }, [accessEnds, activated, id, locale, router]);

  let status: string;
  if (request === undefined) status = m.text("checkout.shulekeeper.submitting");
  else if (!request) status = m.text("checkout.shulekeeper.unavailable");
  else if (activated) status = m.text("checkout.shulekeeper.activated");
  else if (failed) status = request.reason || m.text(request.status === "cancelled" ? "checkout.shulekeeper.cancelled"
    : request.status === "reversed" ? "checkout.shulekeeper.reversed" : "checkout.shulekeeper.failed");
  else if (credited) status = m.text("checkout.shulekeeper.credited", { amount: formatUgx(request.verifiedUgx) });
  else if (confirmed) status = m.text(activationStatus || request.subscriptionGranted
    ? "checkout.shulekeeper.accessUnavailable" : "checkout.shulekeeper.missingGrant");
  else if (overdue) status = m.text("checkout.shulekeeper.overdue");
  else status = m.text(readError ? "checkout.shulekeeper.statusUnavailable"
    : request.providerAccepted ? "checkout.shulekeeper.waiting" : "checkout.shulekeeper.waitingForProvider");

  return <PaymentWizard locale={locale} title={m.text("checkout.shulekeeper.title")} headingRef={heading}
    step={1} totalSteps={2} hideProgress variant="pay">
    <PayLayout data-payment-approval data-checkout-status={request?.status ?? (request === undefined ? "submitting" : "unavailable")}>
      {(request === undefined || pending && !overdue) && <p>{m.text("checkout.shulekeeper.pin")}</p>}
      <p role="status">{status}</p>
      {request && contact && <PaymentStatusSupport settings={contact} payment={request} includeFailed />}
    </PayLayout>
  </PaymentWizard>;
}
