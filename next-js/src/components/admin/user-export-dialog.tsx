"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import styled from "styled-components";
import type { UserDirectoryQuery } from "@/domain/user-directory";
import { FieldError, Hint } from "./admin-form";
import { RecordFormDialog } from "./record-toolbar";

const scopes = [
  { value: "selected", label: "Selected users" },
  { value: "filtered", label: "Users matching the current search and filters" },
  { value: "all", label: "All users" },
] as const;
type Scope = typeof scopes[number]["value"];
const errorMessage = "Users could not be exported. Try again.";
const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function UserExportDialog({ accountIds, query, onClose, onSessionEnded }: {
  accountIds: readonly string[];
  query: UserDirectoryQuery;
  onClose: () => void;
  onSessionEnded?: (() => void) | undefined;
}) {
  const id = useId(), formId = `${id}-form`;
  const [scope, setScope] = useState<Scope>(accountIds.length ? "selected" : "filtered");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || scope === "selected" && !accountIds.length) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError("");
    try {
      const body = scope === "selected" ? { scope, accountIds } : scope === "filtered" ? { scope, query } : { scope };
      const response = await fetch("/api/admin/users/export", { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: xlsxMime }, body: JSON.stringify(body), signal: request.signal });
      if (response.status === 401 && onSessionEnded) { onSessionEnded(); return; }
      if (!response.ok || response.headers.get("Content-Type") !== xlsxMime) {
        const reply: { message?: unknown } | null = await response.json().catch(() => null);
        throw new Error(typeof reply?.message === "string" ? reply.message : errorMessage);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = /filename="(goalhint-users-[a-z]+-\d{4}-\d{2}-\d{2}\.xlsx)"/u.exec(response.headers.get("Content-Disposition") ?? "")?.[1]
        ?? `goalhint-users-${scope}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      onClose();
    } catch (failure) {
      if (!request.signal.aborted) setError(responseMessage(failure));
    } finally {
      if (active.current === request) active.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <RecordFormDialog id={id} title="Export to Excel" submitLabel="Export" formId={formId} busy={busy} onClose={onClose}>
    <form id={formId} onSubmit={submit} aria-busy={busy || undefined}>
      <Scopes disabled={busy}>
        <legend>Users to export</legend>
        {scopes.map(option => <label key={option.value}>
          <input type="radio" name={id} value={option.value} checked={scope === option.value}
            disabled={option.value === "selected" && !accountIds.length} onChange={() => setScope(option.value)} />
          {option.label}{option.value === "selected" && accountIds.length > 0 ? ` (${accountIds.length.toLocaleString("en-UG")})` : ""}
        </label>)}
      </Scopes>
      {busy && <Hint as="p" role="status">Preparing your workbook…</Hint>}
      {error && <FieldError role="alert">{error}</FieldError>}
    </form>
  </RecordFormDialog>;
}

function responseMessage(error: unknown) {
  // Browsers report an interrupted download as a TypeError. Keep the retry message consistent.
  return error instanceof Error && !(error instanceof TypeError) ? error.message : errorMessage;
}

const Scopes = styled.fieldset`
  display: grid; min-inline-size: 0; margin: 0; padding: 0; border: 0;
  > legend { padding: 0; font-weight: var(--gh-weight-bold); }
  > label {
    display: flex; align-items: center; gap: var(--gh-spacing-2); min-block-size: var(--form-control-height);
    font-size: var(--gh-font-secondary); cursor: pointer;
    &:has(> input:disabled) { color: ${({ theme }) => theme.color.disabledText}; cursor: default; }
  }
  input { margin: 0; accent-color: ${({ theme }) => theme.color.link}; }
`;
