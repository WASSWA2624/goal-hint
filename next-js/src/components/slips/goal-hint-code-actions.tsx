"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { getAdminSessionSnapshot, getServerAdminSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { Button } from "@/components/ui/controls";
import type { SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { media } from "@/styles/theme";
import { manageCodesLabel, SlipBookmakerCodesDialog } from "./slip-bookmaker-codes";

const Actions = styled.div`
  display: flex; padding: var(--gh-spacing-1) var(--gh-spacing-1_5); gap: var(--gh-spacing-1);
  ${media.desktop} { justify-content: flex-end; }
  ${media.belowDesktop} { > button { flex: 1; } }
`;

const api = "/api/best-slips/bookmaker-codes";
export function useGoalHintCodeCounts(ids: string, entitled: boolean) {
  const admin = useSyncExternalStore(subscribeMemberSession, getAdminSessionSnapshot, getServerAdminSessionSnapshot);
  const [data, setData] = useState<{ counts: Record<string, number>; admin: boolean } | null>(null);
  useEffect(() => {
    if (!ids || !entitled && !admin) return;
    const request = new AbortController();
    void fetch(api + "?" + ids, { cache: "no-store", signal: request.signal }).then(async response => {
      if (!response.ok) return null;
      return response.json() as Promise<{ counts: Record<string, number>; admin: boolean }>;
    }).then(reply => { if (!request.signal.aborted) setData(reply); }).catch(() => undefined);
    return () => request.abort();
  }, [ids, entitled, admin]);
  return entitled || admin ? data : null;
}

export function GoalHintCodeAction({ id, locale, admin }: { id: string; locale: string; admin: boolean }) {
  const [codes, setCodes] = useState<SlipBookmakerCodeView[] | null>(null), [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function open() {
    setLoading(true); setError(null);
    try {
      const response = await fetch(api + "?slip=" + encodeURIComponent(id), { cache: "no-store" });
      if (!response.ok) throw new Error("Booking codes are unavailable.");
      const result = await response.json() as { codes: SlipBookmakerCodeView[] };
      setCodes(result.codes);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Booking codes are unavailable."); }
    finally { setLoading(false); }
  }
  return <Actions aria-busy={loading || undefined}><AppLoading active={loading} /><Button variant="secondary" type="button" aria-label={admin ? manageCodesLabel : undefined} disabled={loading} onClick={() => void open()}>
    {admin ? "Booking Codes" : "Copy Booking Codes"}</Button>{error && <small role="alert">{error}</small>}
    {codes && <SlipBookmakerCodesDialog initial={codes} locale={locale} onClose={() => setCodes(null)}
      {...(admin && { onSave: async (entries: SlipBookmakerCodeView[]) => {
        const response = await fetch("/api/admin/bookmakers", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "goal-hint-codes", slipId: id, codes: entries.map(({ id, code }) => ({ bookmakerId: id, code })) }) });
        if (!response.ok) throw new Error((await response.json()).message ?? "Unable to save codes.");
      } })} />}
  </Actions>;
}
