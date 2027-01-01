"use client";

import { useCallback, useEffect, useId, useState } from "react";
import styled from "styled-components";
import { AccountPanel, AccountSectionActions } from "./account-workspace";
import { Button, ButtonLink } from "@/components/ui/controls";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { SlipBookmakerCodesDialog, type GeneratedBookingCode } from "@/components/slips/slip-bookmaker-codes";
import type { BuilderPick } from "@/components/slips/tipster-builder-actions";
import type { SlipBookmakerCodeView, BookmakerOption } from "@/domain/bookmaker-codes";
import { totalTipsterOdds } from "@/domain/tipster-slips";
import { builderHref } from "@/domain/navigation";
import { manageBetCodesAiEditorJson } from "@/domain/manage-bet-codes-ai-editor";
import { SlipAiEditorCopyButton } from "@/components/slips/slip-ai-editor-copy-button";

type PrivateSlip = Readonly<{
  id: string; createdAt: string; updatedAt: string; selectionCount: number; selections: BuilderPick[];
  codes: SlipBookmakerCodeView[]; unavailable: boolean;
}>;
type Exclusion = Readonly<{ match: string; reason: string }>;

const List = styled.ul`
  display: grid; list-style: none; margin: 0; padding: 0; min-inline-size: 0;
`;
const Item = styled.li`
  display: grid; gap: var(--gh-spacing-3); min-inline-size: 0; padding-block: var(--gh-spacing-3);
  & + & { border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
`;
const SlipHeading = styled.div`
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline;
  gap: var(--gh-spacing-1) var(--gh-spacing-3); min-inline-size: 0;
  > span { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); }
`;
const Picks = styled.ol`
  display: grid; gap: var(--gh-spacing-1); margin: 0; padding-inline-start: var(--gh-spacing-5); min-inline-size: 0;
  > li { min-inline-size: 0; overflow-wrap: anywhere; }
  small { display: block; color: ${({ theme }) => theme.color.mutedText}; }
`;
const PrivateNotice = styled.p`
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);
`;

async function request(path: string, body?: Record<string, unknown>) {
  const response = await fetch(path, {
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });
  let result: { message?: string } & Record<string, unknown>;
  try { result = await response.json() as typeof result; }
  catch { throw new Error("Private slip services are temporarily unavailable."); }
  if (!response.ok) throw new Error(result.message ?? "Private slip services are temporarily unavailable.");
  return result;
}

function selectionInputs(selections: readonly BuilderPick[]) {
  return selections.map(({ fixtureId, marketFamily, outcome, line }) => ({ fixtureId, marketFamily, outcome, line }));
}

async function loadPrivateSlips() {
  const result = await request("/api/account/private-slips");
  return Array.isArray(result.slips) ? result.slips as PrivateSlip[] : [];
}

export function PrivateSlipsAccount({ locale }: { locale: string }) {
  const [slips, setSlips] = useState<PrivateSlip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PrivateSlip | null>(null);
  const [deleting, setDeleting] = useState<PrivateSlip | null>(null);
  const [exclusions, setExclusions] = useState<Record<string, Record<string, Exclusion>>>({});
  const deleteDialogId = useId();

  const refresh = useCallback(async () => {
    try {
      const rows = await loadPrivateSlips();
      setError(null);
      setSlips(rows);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Unable to load private slips.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadPrivateSlips().then(rows => {
      if (active) { setError(null); setSlips(rows); }
    }).catch(issue => {
      if (active) setError(issue instanceof Error ? issue.message : "Unable to load private slips.");
    });
    return () => { active = false; };
  }, []);

  async function saveCodes(slip: PrivateSlip, codes: SlipBookmakerCodeView[]) {
    setBusyId(slip.id); setError(null);
    try {
      const saved = await request("/api/account/private-slips", {
        action: "save", id: slip.id, selections: selectionInputs(slip.selections),
        codes: codes.map(({ id, code }) => ({ bookmakerId: id, code })),
      });
      const next = saved as unknown as PrivateSlip;
      setSlips(current => current?.map(item => item.id === slip.id ? { ...item, ...next } : item) ?? [next]);
    } catch (issue) {
      throw issue instanceof Error ? issue : new Error("Unable to save booking codes.");
    } finally { setBusyId(null); }
  }

  async function generateCode(slip: PrivateSlip, bookmaker: BookmakerOption, requestId: string, verifyIntent?: string) {
    const result = await request("/api/account/tipster", {
      action: "generate-booking-code", bookmakerKey: bookmaker.manageBetCodesKey, requestId, verifyIntent, privateSlipId: slip.id,
    });
    return result as unknown as GeneratedBookingCode;
  }

  async function deleteSlip() {
    if (!deleting || busyId) return;
    setBusyId(deleting.id); setError(null);
    try {
      await request("/api/account/private-slips", { action: "delete", id: deleting.id });
      setSlips(current => current?.filter(item => item.id !== deleting.id) ?? []);
      setExclusions(current => { const next = { ...current }; delete next[deleting.id]; return next; });
      setDeleting(null);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Unable to delete this private slip.");
    } finally { setBusyId(null); }
  }

  return <AccountPanel title="My private slips" data-private-slips-account>
    <PrivateNotice>Only you can view these slips. They cannot be published or sold.</PrivateNotice>
    {error && <p role="alert">{error}</p>}
    {error && <AccountSectionActions><Button type="button" variant="secondary" onClick={() => void refresh()}>Retry</Button></AccountSectionActions>}
    {slips === null && !error ? <p role="status" aria-busy="true">Loading private slips…</p>
      : slips?.length ? <List aria-label="Private slips">{slips.map(slip => {
        const totalOdds = totalTipsterOdds(slip.selections.map(pick => pick.oddsDecimal));
        return <Item key={slip.id} data-private-slip={slip.id}>
          <SlipHeading>
            <strong>{`${slip.selectionCount} ${slip.selectionCount === 1 ? "selection" : "selections"}`}</strong>
            <span><time dateTime={slip.updatedAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(slip.updatedAt))}</time>
              {totalOdds ? ` · Odds ${Number(totalOdds).toFixed(2)}` : " · Odds unavailable"}</span>
          </SlipHeading>
          {slip.unavailable ? <p role="status">Some saved fixture details are no longer available. You can still remove this slip.</p>
            : <Picks>{slip.selections.map(selection => {
              const exclusion = exclusions[slip.id]?.[selection.fixtureId];
              return <li key={selection.fixtureId}>
                {selection.homeTeam} vs {selection.awayTeam}{exclusion && <span role="img" title={exclusion.reason}
                  aria-label={`${exclusion.match}: ${exclusion.reason}`}> *</span>}
                <small>{selection.outcome} · {selection.oddsDecimal ?? "Odds unavailable"}</small>
              </li>;
            })}</Picks>}
          <AccountSectionActions>
            {!slip.unavailable && <ButtonLink variant="secondary" href={`${builderHref(locale)}?mode=manual&privateSlip=${encodeURIComponent(slip.id)}`}>Edit slip</ButtonLink>}
            {!slip.unavailable && <SlipAiEditorCopyButton getJson={bookmaker => manageBetCodesAiEditorJson(bookmaker, slip.selections.map(selection => ({
              country: selection.country ?? null, league: selection.competition, homeTeam: selection.homeTeam, awayTeam: selection.awayTeam,
              kickoffAt: selection.kickoffAt, marketFamily: selection.marketFamily, selection: selection.outcome, oddsDecimal: selection.oddsDecimal,
            })))} />}
            <Button type="button" variant="secondary" disabled={!!busyId || slip.unavailable} onClick={() => {
              setError(null); setExclusions(current => { const next = { ...current }; delete next[slip.id]; return next; }); setEditing(slip);
            }}>Booking codes</Button>
            <Button type="button" variant="quiet" disabled={!!busyId} onClick={() => setDeleting(slip)}>Delete</Button>
          </AccountSectionActions>
        </Item>;
      })}</List> : <p>No private slips saved yet.</p>}
    {editing && <SlipBookmakerCodesDialog initial={editing.codes} locale={locale} onClose={() => setEditing(null)}
      onSave={codes => saveCodes(editing, codes)} onGenerate={(bookmaker, requestId, verifyIntent) => generateCode(editing, bookmaker, requestId, verifyIntent)}
      onPartial={items => {
        setExclusions(current => ({ ...current,
          [editing.id]: Object.fromEntries(items.map(item => [item.fixtureId, { match: item.match, reason: item.reason }])) }));
      }} returnTo={`/${locale}/account?section=private-slips`} />}
    <CriteriaDialog id={deleteDialogId} open={!!deleting} locale={locale} onCancel={() => { if (!busyId) setDeleting(null); }} busy={!!busyId}
      title={<CriteriaDialogTitle>Delete private slip?</CriteriaDialogTitle>} closeLabel="Close delete confirmation"
      cancelLabel="Keep slip" applyLabel="Delete slip" applyDisabled={!!busyId} onApply={() => void deleteSlip()}>
      <p>This deletes the slip and its booking codes from your private account.</p>
    </CriteriaDialog>
  </AccountPanel>;
}
