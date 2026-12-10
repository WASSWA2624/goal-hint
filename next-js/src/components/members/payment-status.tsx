"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { informationHref } from "@/domain/navigation-paths";
import { paymentSupportLinks, type PaymentSupportContext } from "@/domain/payment-support";
import type { SubscriptionSettings } from "@/domain/subscription-settings";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { createMessages } from "@/i18n/messages";
import { AccountActionLink } from "./account-overview";
import { CheckoutSupport } from "./checkout-parts";
import { refreshMemberSession } from "./member-session";

export type StatusSettings = SupportContactSettings & Pick<SubscriptionSettings, "reviewTime">;
export function PaymentStatusSupport({ locale, settings, context }: { locale: string; settings: SupportContactSettings; context: PaymentSupportContext }) {
  const links = paymentSupportLinks(settings, context);
  return links.call || links.whatsapp || links.text ? <CheckoutSupport settings={settings} context={context} />
    : <AccountActionLink href={informationHref("contact", locale)} prefetch={false}>{createMessages(locale).text("account.contactSupport")}</AccountActionLink>;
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
