"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { getAdminSessionSnapshot, getServerAdminSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { Button } from "@/components/ui/controls";
import type { BookmakerOption, SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import type { ManageBetCodesExclusion } from "@/domain/booking-code-generation";
import { manageCodesLabel, SlipBookmakerCodesDialog, type GeneratedBookingCode } from "./slip-bookmaker-codes";

const Actions = styled.div`
  display: flex; box-sizing: border-box; inline-size: 100%; min-inline-size: 0;
  padding: var(--gh-spacing-1) var(--gh-spacing-1_5); gap: var(--gh-spacing-1);
  > button { flex: 1; inline-size: 100%; min-inline-size: 0; }
  &[data-goal-hint-code-action="compact"] {
    display: inline-flex; inline-size: auto; flex: 0 0 auto; padding: 0; gap: var(--gh-spacing-1);
    > button { flex: 0 0 auto; inline-size: auto; min-inline-size: var(--gh-size-7); padding-inline: var(--gh-spacing-1); white-space: nowrap; }
  }
  &[data-booking-copy] > button { padding-inline: var(--gh-spacing-2_25); border: var(--gh-stroke-thin) solid currentColor; }
  &[data-booking-copy] { padding: 0; background: transparent; }
`;

const api = "/api/best-slips/bookmaker-codes";
export function useGoalHintCodeCounts(ids: string, entitled: boolean) {
  const admin = useSyncExternalStore(subscribeMemberSession, getAdminSessionSnapshot, getServerAdminSessionSnapshot);
  const [data, setData] = useState<{ counts: Record<string, number>; admin: boolean } | null>(null);
  useEffect(() => {
    if (!ids || !entitled && !admin) return;
    const request = new AbortController();
    async function readCounts() {
      const all = new URLSearchParams(ids).getAll("id");
      const counts: Record<string, number> = {};
      let administrator = false;
      for (let start = 0; start < all.length; start += 100) {
        const params = new URLSearchParams(all.slice(start, start + 100).map(id => ["id", id]));
        const response = await fetch(api + "?" + params, { cache: "no-store", signal: request.signal });
        if (!response.ok) return null;
        const result = await response.json() as { counts: Record<string, number>; admin: boolean };
        Object.assign(counts, result.counts);
        administrator = result.admin;
      }
      return { counts, admin: administrator };
    }
    void readCounts().then(reply => { if (!request.signal.aborted) setData(reply); }).catch(() => undefined);
    return () => request.abort();
  }, [ids, entitled, admin]);
  return entitled || admin ? data : null;
}

export function GoalHintCodeAction({ id, locale, admin, compact = false, copyLabel = false, onPartial }: { id: string; locale: string; admin: boolean; compact?: boolean; copyLabel?: boolean;
  onPartial?: (exclusions: readonly ManageBetCodesExclusion[]) => void }) {
  const [codes, setCodes] = useState<SlipBookmakerCodeView[] | null>(null), [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [verifiedSelections, setVerifiedSelections] = useState(false);
  async function open() {
    setLoading(true); setError(null);
    try {
      const response = await fetch(api + "?slip=" + encodeURIComponent(id), { cache: "no-store" });
      if (!response.ok) throw new Error("Booking codes are unavailable.");
      const result = await response.json() as { codes: SlipBookmakerCodeView[]; verifiedSelections?: boolean };
      setVerifiedSelections(result.verifiedSelections === true);
      setCodes(result.codes);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Booking codes are unavailable."); }
    finally { setLoading(false); }
  }
  return <Actions data-goal-hint-code-action={compact ? "compact" : "full"} data-booking-copy={copyLabel || !admin ? "" : undefined} aria-busy={loading || undefined}><AppLoading active={loading} />
    <Button ref={triggerRef} variant="secondary" type="button" disabled={loading} onClick={() => void open()}>
    {admin ? manageCodesLabel : "Copy Booking Codes"}</Button>{error && <small role="alert">{error}</small>}
    {codes && <SlipBookmakerCodesDialog initial={codes} verifiedSelections={verifiedSelections} locale={locale} onClose={() => {
      setCodes(null); requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }} {...(onPartial && { onPartial })}
      {...(admin && { onGenerate: async (bookmaker: BookmakerOption, requestId: string, verifyIntent?: string): Promise<GeneratedBookingCode> => {
        const response = await fetch("/api/members/tipsters", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "generate-booking-code", bookmakerKey: bookmaker.manageBetCodesKey, requestId, verifyIntent, goalHintSlipId: id }) });
        const result = await response.json() as GeneratedBookingCode & { message?: string };
        if (!response.ok) throw new Error(result.message ?? "Booking code generation failed.");
        return result;
      }, returnTo: `/${locale}/slips` })}
      {...(admin && { onSave: async (entries: SlipBookmakerCodeView[]) => {
        const response = await fetch("/api/admin/bookmakers", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "goal-hint-codes", slipId: id, codes: entries.map(({ id, code }) => ({ bookmakerId: id, code })) }) });
        if (!response.ok) throw new Error((await response.json()).message ?? "Unable to save codes.");
      } })} />}
  </Actions>;
}
