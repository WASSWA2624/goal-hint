"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ButtonLink } from "@/components/ui/controls";
import { ChatIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { paymentSupportLinks, subscriptionPaymentSupportAt, type SubscriptionPaymentSupport } from "@/domain/payment-support";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { AccountSectionActions } from "./account-workspace";
import { refreshMemberSession } from "./member-session";

export type StatusSettings = SupportContactSettings & { supportEmail: string | null };

type SupportPayment = SubscriptionPaymentSupport & { currency?: string; planName: string; priceUgx: number; reference: string };

export function PaymentStatusSupport({ settings, payment, includeFailed = false }: {
  settings: StatusSettings; payment: SupportPayment; includeFailed?: boolean;
}) {
  const supportAt = subscriptionPaymentSupportAt(payment, { includeFailed });
  const whatsapp = paymentSupportLinks(settings, { planName: payment.planName, reference: payment.reference,
    status: payment.status, currency: payment.currency, amountUgx: payment.amountToSend || payment.priceUgx }).whatsapp;
  const subscribe = useCallback((notify: () => void) => {
    if (!whatsapp || supportAt === null || supportAt <= Date.now()) return () => {};
    const timer = setTimeout(notify, Math.max(0, supportAt - Date.now()));
    return () => clearTimeout(timer);
  }, [supportAt, whatsapp]);
  const eligible = useSyncExternalStore(subscribe, () => supportAt !== null && supportAt <= Date.now(), () => supportAt === 0);
  if (!eligible || !whatsapp) return null;
  return <Stack as="section" $gap="sm" aria-label="Payment support" data-account-payment-support>
    <h3>Need help with your payment?</h3>
    <AccountSectionActions>
      <ButtonLink href={whatsapp} variant="secondary" prefetch={false} data-analytics-ignore><ChatIcon />WhatsApp admin</ButtonLink>
    </AccountSectionActions>
  </Stack>;
}

/** While a report waits, re-read the page every 20 s and whenever the tab comes back. router.refresh also drops the
 * client router cache, so the render that first shows the approval already carries the unlocked tier to every gated page. */
export function useApprovalRefresh(waiting: boolean, refreshAt: string | null = null) {
  const router = useRouter();
  useEffect(() => {
    const expiresAt = refreshAt ? Date.parse(refreshAt) : NaN;
    if (!waiting && !Number.isFinite(expiresAt)) return;
    void refreshMemberSession();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh(); void refreshMemberSession();
    };
    const onRestore = () => { if (waiting || expiresAt <= Date.now()) refresh(); };
    const timer = waiting ? setInterval(refresh, 20_000) : undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleExpiry = () => {
      const delay = expiresAt - Date.now();
      if (delay <= 0) refresh();
      else expiryTimer = setTimeout(scheduleExpiry, Math.min(delay, 2_147_483_647));
    };
    if (Number.isFinite(expiresAt)) scheduleExpiry();
    document.addEventListener("visibilitychange", onRestore);
    window.addEventListener("focus", onRestore);
    return () => { clearInterval(timer); clearTimeout(expiryTimer); document.removeEventListener("visibilitychange", onRestore); window.removeEventListener("focus", onRestore); };
  }, [router, waiting, refreshAt]);
}
/** The hook for server-rendered pages that only show the card. */
export function ApprovalRefresh({ waiting, refreshAt = null }: { waiting: boolean; refreshAt?: string | null }) {
  useApprovalRefresh(waiting, refreshAt);
  return null;
}
