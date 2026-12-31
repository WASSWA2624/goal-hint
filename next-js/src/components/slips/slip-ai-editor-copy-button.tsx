"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import styled from "styled-components";
import { CriteriaDialog, CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { Button } from "@/components/ui/controls";
import { CopyIcon } from "@/components/ui/icons";
import { SearchBar } from "@/components/ui/search-bar";
import { Inline } from "@/components/ui/layout";
import { media } from "@/styles/theme";
import type { BookmakerOption } from "@/domain/bookmaker-codes";
import type { ManageBetCodesAiEditorBookmaker } from "@/domain/manage-bet-codes-ai-editor";
import { BookmakerLogo } from "./slip-bookmaker-codes";
import { getAdminSessionSnapshot, getServerAdminSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";

type BookmakerChoice = BookmakerOption & ManageBetCodesAiEditorBookmaker & { countries: readonly string[]; global: boolean };
const Choices = styled.ul`
  display: grid; gap: var(--gh-spacing-1); max-block-size: min(52dvh, var(--gh-size-80)); overflow-y: auto;
  list-style: none; padding: 0; margin: 0; min-inline-size: 0;
`;
const Choice = styled.button`
  display: flex; align-items: center; gap: var(--gh-spacing-2); inline-size: 100%; min-inline-size: 0;
  padding: var(--gh-spacing-1_5); border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control}; color: ${({ theme }) => theme.color.text};
  background: ${({ theme }) => theme.color.surface}; text-align: start; cursor: pointer;
  &[aria-pressed="true"] { border-color: ${({ theme }) => theme.color.link}; background: ${({ theme }) => theme.color.selection.background}; }
  &[aria-pressed="true"]::after { content: "\\2713"; margin-inline-start: auto; color: ${({ theme }) => theme.color.link}; }
  > span:last-child { display: grid; gap: var(--gh-spacing-0_25); min-inline-size: 0; overflow-wrap: anywhere; }
  small { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption); }
`;
const CopyAction = styled(Button)`
  border: var(--gh-stroke-thin) solid currentColor;
  > [data-copy-slip-icon] { display: none; }
  ${media.belowDesktop} {
    &[data-compact-mobile] {
      flex: 0 0 var(--form-control-height); inline-size: var(--form-control-height); min-inline-size: var(--form-control-height);
      block-size: var(--form-control-height); min-block-size: var(--form-control-height);
      padding-inline: var(--gh-spacing-1);
    }
    &[data-compact-mobile] > [data-copy-slip-label] { display: none; }
    &[data-compact-mobile] > [data-copy-slip-icon] { display: block; inline-size: var(--gh-size-4); block-size: var(--gh-size-4); }
  }
`;

export function SlipAiEditorCopyButton({ getJson, compactMobile = false, ownerSlipCode }: {
  getJson: (bookmaker: ManageBetCodesAiEditorBookmaker) => string | Promise<string>; compactMobile?: boolean; ownerSlipCode?: string;
}) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<BookmakerChoice[]>([]), [selected, setSelected] = useState(""), [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false), [error, setError] = useState("");
  const copyLock = useRef(false), id = useId();
  const administrator = useSyncExternalStore(subscribeMemberSession, getAdminSessionSnapshot, getServerAdminSessionSnapshot);
  const canCopy = administrator || !!ownerSlipCode;
  const canCopyNow = () => !!ownerSlipCode || getAdminSessionSnapshot();
  const optionsPath = "/api/bookmakers/options?" + new URLSearchParams({
    purpose: "slip-copy", ...(ownerSlipCode && { slip: ownerSlipCode }),
  });
  const shown = options.filter(item => `${item.name} ${item.key} ${item.countries.join(" ")}`.toLocaleLowerCase("en").includes(search.trim().toLocaleLowerCase("en")));
  const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

  async function openDialog() {
    if (!canCopyNow() || loading || busy) return;
    setError(""); setCopied(false); setOpen(true);
    if (options.length) return;
    setLoading(true);
    try {
      const response = await fetch(optionsPath, { cache: "no-store" });
      const result = await response.json() as { items?: BookmakerChoice[]; message?: string };
      if (!response.ok) throw new Error(result.message ?? "ManageBetCodes bookmakers are unavailable.");
      const items = Array.isArray(result.items) ? [...new Map(result.items.map(item => [item.id, item])).values()] : [];
      setOptions(items);
      setSelected(items[0]?.id ?? "");
      if (!items.length) setError("No active bookmakers support booking code generation in your country.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "ManageBetCodes bookmakers are unavailable."); }
    finally { setLoading(false); }
  }

  async function copy() {
    if (!canCopyNow() || copyLock.current || loading) return;
    const bookmaker = options.find(item => item.id === selected);
    if (!bookmaker?.key) { setError("Select a bookmaker."); return; }
    copyLock.current = true; setBusy(true); setError("");
    try {
      const authorization = await fetch(optionsPath, { cache: "no-store" });
      if (!authorization.ok) throw new Error(authorization.status === 401 || authorization.status === 403
        ? "You do not have access to copy this slip." : "Unable to verify access to copy this slip. Try again.");
      const json = await getJson({ key: bookmaker.key, name: bookmaker.name });
      if (!canCopyNow()) throw new Error("You do not have access to copy this slip.");
      if (!json || !navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(json);
      setCopied(true); setOpen(false);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to copy slip JSON."); }
    finally { copyLock.current = false; setBusy(false); }
  }

  if (!canCopy) return null;
  return <>
    <CopyAction type="button" variant="secondary" data-slip-ai-copy disabled={busy || loading} title="Copy this slip for the Manage Bet Codes AI Editor"
      aria-label={busy || loading ? "Loading bookmakers" : copied ? "Slip copied" : "Copy Slip"}
      {...(compactMobile ? { "data-compact-mobile": "" } : {})} onClick={() => void openDialog()}>
      <CopyIcon data-copy-slip-icon />
      <span data-copy-slip-label>{busy || loading ? "Loading…" : copied ? "Copied" : "Copy Slip"}</span>
    </CopyAction>
    <CriteriaDialog id={id} title="Copy slip for AI Editor" open={open} closeLabel="Close bookmaker selection" onCancel={() => setOpen(false)}
      busy={loading || busy} footer={<><CriteriaDialogButton type="button" variant="secondary" disabled={loading || busy} onClick={() => setOpen(false)}>Cancel</CriteriaDialogButton>
        <CriteriaDialogButton type="button" disabled={loading || busy || !selected} onClick={() => void copy()}>Copy Slip</CriteriaDialogButton></>}>
      {loading ? <p role="status">Loading bookmakers…</p> : options.length > 0 && <>
        <SearchBar label="Search bookmakers" value={search} onChange={event => setSearch(event.currentTarget.value)} />
        <Choices aria-label="Available bookmakers">
          {shown.map(option => <li key={option.id}><Choice type="button" aria-pressed={selected === option.id} onClick={() => setSelected(option.id)}>
            <BookmakerLogo bookmaker={option} />
            <span><strong>{option.name}</strong><small>{option.global ? "Global" : option.countries.map(code => countryNames.of(code) ?? code).join(", ")}</small></span>
          </Choice></li>)}
        </Choices>
        {!shown.length && <p role="status">No matching bookmakers.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      {selected && shown.length > 0 && <Inline><small>{options.find(item => item.id === selected)?.name} selected</small></Inline>}
    </CriteriaDialog>
  </>;
}
