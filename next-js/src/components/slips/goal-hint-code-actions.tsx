"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { getAdminSessionSnapshot, getServerAdminSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { Button } from "@/components/ui/controls";
import type { BookmakerOption, SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import type { ManageBetCodesExclusion } from "@/domain/booking-code-generation";
import type { BuiltSlip } from "@/domain/slip-builder";
import { manageBetCodesAiEditorJson } from "@/domain/manage-bet-codes-ai-editor";
import { manageCodesLabel, SlipBookmakerCodesDialog, type GeneratedBookingCode } from "./slip-bookmaker-codes";
import { SlipAiEditorCopyButton } from "./slip-ai-editor-copy-button";

const Actions = styled.div`
  display: flex; box-sizing: border-box; inline-size: 100%; min-inline-size: 0;
  padding: var(--gh-spacing-1) var(--gh-spacing-1_5); gap: var(--gh-spacing-1);
  > button { flex: 1; inline-size: 100%; min-inline-size: 0; }
  &[data-goal-hint-code-action="compact"] {
    display: inline-flex; inline-size: auto; flex: 0 0 auto; padding: 0; gap: var(--gh-spacing-1);
    > button { flex: 0 0 auto; inline-size: auto; min-inline-size: var(--gh-size-7); padding-inline: var(--gh-spacing-1); white-space: nowrap; }
  }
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

export function GoalHintCodeAction({ id, locale, admin, compact = false, slip, onPartial }: { id: string; locale: string; admin: boolean; compact?: boolean;
  slip?: BuiltSlip;
  onPartial?: (exclusions: readonly ManageBetCodesExclusion[]) => void }) {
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
  return <Actions data-goal-hint-code-action={compact ? "compact" : undefined} aria-busy={loading || undefined}><AppLoading active={loading} />
    {admin && compact && slip && <SlipAiEditorCopyButton getJson={() => manageBetCodesAiEditorJson(slip.selections.map(selection => ({
      fixtureId: selection.fixtureId, country: selection.competition.country, league: selection.competition.name ?? "",
      homeTeam: selection.homeTeam.name ?? "", awayTeam: selection.awayTeam.name ?? "", kickoffAt: new Date(selection.kickoffAt).toISOString(),
      marketFamily: selection.family, selection: selection.selection, line: null, oddsDecimal: selection.odds,
    })))} />}
    <Button variant="secondary" type="button" aria-label={admin ? manageCodesLabel : undefined} disabled={loading} onClick={() => void open()}>
    Booking Codes</Button>{error && <small role="alert">{error}</small>}
    {codes && <SlipBookmakerCodesDialog initial={codes} locale={locale} onClose={() => setCodes(null)} {...(onPartial && { onPartial })}
      {...(admin && { onGenerate: async (bookmaker: BookmakerOption, requestId: string): Promise<GeneratedBookingCode> => {
        const response = await fetch("/api/members/tipsters", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "generate-booking-code", bookmakerKey: bookmaker.manageBetCodesKey, requestId, goalHintSlipId: id }) });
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
