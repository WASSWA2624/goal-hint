"use client";

import { useId, useState } from "react";
import styled from "styled-components";
import { CriteriaDialog, CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { Button, SelectInput } from "@/components/ui/controls";
import { visuallyHidden } from "@/components/admin/desk-styles";
import type { ManageBetCodesAiEditorBookmaker } from "@/domain/manage-bet-codes-ai-editor";

const Status = styled.span`${visuallyHidden}`;
type BookmakerChoice = ManageBetCodesAiEditorBookmaker & { countries: readonly string[]; global: boolean };

export function SlipAiEditorCopyButton({ getJson }: { getJson: (bookmaker: ManageBetCodesAiEditorBookmaker) => string | Promise<string> }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<BookmakerChoice[]>([]), [selected, setSelected] = useState(""), [copied, setCopied] = useState(false);
  const [error, setError] = useState(""), id = useId();

  async function openDialog() {
    if (loading || busy) return;
    setError(""); setOpen(true);
    if (options.length) return;
    setLoading(true);
    try {
      const response = await fetch("/api/admin/bookmakers?catalog=manage-bet-codes", { cache: "no-store" });
      const result = await response.json() as { items?: BookmakerChoice[]; message?: string };
      if (!response.ok) throw new Error(result.message ?? "ManageBetCodes bookmakers are unavailable.");
      const items = Array.isArray(result.items) ? result.items : [];
      const preferred = items.find(item => /betpawa/iu.test(`${item.key} ${item.name}`));
      setOptions(items); setSelected(preferred?.key ?? "");
      if (!items.length) setError("No active bookmakers support booking code generation.");
      else if (!preferred) setError("BetPawa is not available in the current API catalog. Select another bookmaker.");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "ManageBetCodes bookmakers are unavailable."); }
    finally { setLoading(false); }
  }

  async function copy() {
    if (busy || loading) return;
    const bookmaker = options.find(item => item.key === selected);
    if (!bookmaker) { setError("Select a bookmaker."); return; }
    setBusy(true); setError("");
    try {
      const json = await getJson({ key: bookmaker.key, name: bookmaker.name });
      if (!json || !navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(json);
      setCopied(true); setOpen(false);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to copy slip JSON."); }
    finally { setBusy(false); }
  }

  return <>
    <Button type="button" variant="secondary" disabled={busy || loading} title="Copy slip JSON for the Manage Bet Codes AI Editor" onClick={() => void openDialog()}>
      {busy || loading ? "Loading…" : copied ? "Copied" : "Copy Slip"}
    </Button>
    {copied && <Status role="status" aria-live="polite">Slip JSON copied.</Status>}
    <CriteriaDialog id={id} title="Copy slip for AI Editor" open={open} closeLabel="Close bookmaker selection" onCancel={() => setOpen(false)}
      busy={loading || busy} footer={<><CriteriaDialogButton type="button" variant="secondary" disabled={loading || busy} onClick={() => setOpen(false)}>Cancel</CriteriaDialogButton>
        <CriteriaDialogButton type="button" disabled={loading || busy || !selected} onClick={() => void copy()}>Copy Slip</CriteriaDialogButton></>}>
      {loading ? <p role="status">Loading bookmakers…</p> : options.length > 0 && <SelectInput label="Bookmaker" value={selected}
        onChange={event => setSelected(event.currentTarget.value)}>
        <option value="">Select a bookmaker</option>
        {options.map(option => <option key={option.key} value={option.key}>
          {option.name} · {option.global ? "Global" : option.countries.join(", ")}
        </option>)}
      </SelectInput>}
      {error && <p role="alert">{error}</p>}
    </CriteriaDialog>
  </>;
}
