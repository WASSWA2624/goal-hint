"use client";

import { useState } from "react";
import styled from "styled-components";
import { Button } from "@/components/ui/controls";

const Status = styled.span`
  position: absolute; inline-size: 1px; block-size: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
`;

export function SlipAiEditorCopyButton({ getJson }: { getJson: () => string | Promise<string> }) {
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false), [error, setError] = useState("");
  async function copy() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const json = await getJson();
      if (!json || !navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(json);
      setCopied(true);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Unable to copy slip JSON.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Button type="button" variant="secondary" disabled={busy} title="Copy slip JSON for the Manage Bet Codes AI Editor" onClick={() => void copy()}>
      {busy ? "Copying…" : copied ? "Copied" : "Copy Slip"}
    </Button>
    {error ? <span role="alert">{error}</span> : copied && <Status role="status" aria-live="polite">Slip JSON copied.</Status>}
  </>;
}
