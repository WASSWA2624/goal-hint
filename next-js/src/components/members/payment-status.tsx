"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ButtonLink } from "@/components/ui/controls";
import { ChatIcon, MailIcon, PhoneIcon } from "@/components/ui/icons";
import { informationHref } from "@/domain/navigation-paths";
import { paymentSupportLinks, type PaymentSupportContext } from "@/domain/payment-support";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { createMessages } from "@/i18n/messages";
import { AccountSectionActions } from "./account-workspace";
import { refreshMemberSession } from "./member-session";

export type StatusSettings = SupportContactSettings & { supportEmail: string | null };

export function PaymentStatusSupport({ locale, settings, context }: { locale: string; settings: StatusSettings; context: PaymentSupportContext }) {
  const m = createMessages(locale);
  const links = paymentSupportLinks(settings, context);
  return <AccountSectionActions>
    {links.call && <ButtonLink href={links.call} variant="secondary" data-analytics-ignore><PhoneIcon />Call admin</ButtonLink>}
    {links.whatsapp && <ButtonLink href={links.whatsapp} variant="secondary" data-analytics-ignore><ChatIcon />WhatsApp admin</ButtonLink>}
    {links.text && <ButtonLink href={links.text} variant="secondary" data-analytics-ignore><ChatIcon />Text admin</ButtonLink>}
    {links.email && <ButtonLink href={links.email} variant="secondary" data-analytics-ignore><MailIcon />{m.text("subscribe.emailAdmin")}</ButtonLink>}
    {!links.call && !links.whatsapp && !links.text && !links.email &&
      <ButtonLink href={informationHref("contact", locale)} variant="secondary" prefetch={false}>{m.text("account.contactSupport")}</ButtonLink>}
  </AccountSectionActions>;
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
