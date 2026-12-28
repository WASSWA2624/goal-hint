"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getAdminSessionSnapshot, getMemberSessionSnapshot, getServerAdminSessionSnapshot,
  getServerMemberSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";

/** Apply the browsing presentation only after the current member's role is known. */
export function useSlipViewerRole() {
  const phone = useSyncExternalStore(subscribeMemberSession, getMemberSessionSnapshot, getServerMemberSessionSnapshot);
  const admin = useSyncExternalStore(subscribeMemberSession, getAdminSessionSnapshot, getServerAdminSessionSnapshot);
  const [role, setRole] = useState<{ phone: string; ordinary: boolean; noTipsterProfile: boolean } | null>(null);
  useEffect(() => {
    if (!phone || admin) return;
    const controller = new AbortController();
    void fetch("/api/account/tipster?scope=application", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const result = await response.json() as { application?: { status?: string }; profile?: { id: string } | null };
        if (!controller.signal.aborted && result.application && typeof result.application.status === "string")
          setRole({ phone, ordinary: result.application.status !== "approved", noTipsterProfile: result.profile === null });
      }).catch(() => { /* Retain the existing presentation if the role cannot be confirmed. */ });
    return () => controller.abort();
  }, [phone, admin]);
  const confirmed = !!phone && !admin && role?.phone === phone;
  return { ordinary: confirmed && role.ordinary, tipster: confirmed && !role.ordinary, noTipsterProfile: confirmed && role.noTipsterProfile };
}

export function useOrdinarySlipView() { return useSlipViewerRole().ordinary; }
