"use client";

import Image from "next/image";
import { useEffect, useId, useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, TextInput } from "@/components/ui/controls";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { CopyIcon } from "@/components/ui/icons";
import { Inline, Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import { bookmakerBookingCode, type BookmakerOption, type SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { slipsMessages } from "@/i18n/messages/slips";

const Row = styled.li`
  display: flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0;
  padding-block: var(--gh-spacing-1); border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  > div { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
  > :is(img, span, button) { flex-shrink: 0; }
`;
const List = styled.ul`list-style: none; padding: 0; margin: 0;`;
const Logo = styled.span`
  display: inline-grid; place-items: center; inline-size: var(--gh-size-7); block-size: var(--gh-size-7);
  background: ${({ theme }) => theme.color.field}; color: ${({ theme }) => theme.color.text};
`;

export function BookmakerLogo({ bookmaker }: { bookmaker: BookmakerOption }) {
  return bookmaker.logoUrl ? <Image src={bookmaker.logoUrl} alt="" width={28} height={28} unoptimized />
    : <Logo aria-hidden="true">{(bookmaker.shortName || bookmaker.name).slice(0, 2)}</Logo>;
}

export function useBookmakerOptions(search: string, active: boolean) {
  const [items, setItems] = useState<readonly BookmakerOption[]>([]), [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(active);
  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: search });
        const response = await fetch("/api/bookmakers/options?" + params, { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error(response.status === 403 ? slipsMessages["tipsterSlips.loginToBrowseBookmakers"] : "Bookmakers are temporarily unavailable.");
        const data = await response.json() as { items: BookmakerOption[] };
        if (!request.signal.aborted) setItems(data.items);
      } catch (issue) {
        if (!request.signal.aborted) setError(issue instanceof Error ? issue.message : "Bookmakers are temporarily unavailable.");
      } finally { if (!request.signal.aborted) setBusy(false); }
    }, search ? 180 : 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [active, search]);
  return { items, error, busy };
}

function CopyBookmakerCode({ entry }: { entry: SlipBookmakerCodeView }) {
  const { copy, status } = useCopyFeedback(entry.code, 2_000);
  return <Button type="button" variant="secondary" aria-label={`Copy ${entry.name} booking code`} onClick={() => void copy()}>
    <CopyIcon /> <span role={status ? "status" : undefined}>{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy"}</span>
  </Button>;
}

export const manageCodesLabel = "Manage Booking Codes";

export function SlipBookmakerCodesDialog({ initial, locale, onClose, onSave }: {
  initial: readonly SlipBookmakerCodeView[]; locale: string; onClose: () => void;
  onSave?: (values: SlipBookmakerCodeView[]) => Promise<void> | void;
}) {
  const id = useId();
  const [values, setValues] = useState([...initial]), [search, setSearch] = useState(""), [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<BookmakerOption | null>(null), [code, setCode] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const options = useBookmakerOptions(search, !!onSave && editing && !selected);
  const shown = values.filter(item => `${item.name} ${item.shortName ?? ""}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const reset = () => { setEditing(false); setSelected(null); setSearch(""); setCode(""); setError(null); };
  function choose(bookmaker: BookmakerOption, previous = "") {
    setSelected(bookmaker); setCode(previous); setEditing(true); setError(null);
  }
  function submitCode(event: FormEvent) {
    event.preventDefault();
    if (!selected || !bookmakerBookingCode.safeParse(code).success) { setError("Enter a valid booking code."); return; }
    setValues(current => [...current.filter(entry => entry.id !== selected.id), { ...selected, code }]);
    reset();
  }
  async function save() {
    if (!onSave || saving) return;
    setSaving(true); setError(null);
    try { await onSave(values); onClose(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to save codes."); }
    finally { setSaving(false); }
  }
  return <CriteriaDialog id={id} open locale={locale} title={editing ? selected && values.some(item => item.id === selected.id) ? "Edit Booking Code" : "Add Booking Code"
    : onSave ? manageCodesLabel : "Copy Booking Codes"} closeLabel="Close" onCancel={onClose}
    footer={editing ? <Button type="button" variant="quiet" onClick={reset}>Cancel</Button>
      : <><Button type="button" variant="quiet" onClick={onClose}>{onSave ? "Cancel" : "Close"}</Button>
        {onSave && <Button type="button" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Done"}</Button>}</>}>
    <Stack $gap="sm">
      {editing && selected ? <form onSubmit={submitCode}><Stack $gap="sm">
        <Inline>Betting company <BookmakerLogo bookmaker={selected} /><strong>{selected.name}</strong></Inline>
        <TextInput label="Booking code" value={code} maxLength={128} autoComplete="off" onChange={event => setCode(event.target.value)} />
        <small>Manually supplied code. Odds and selections have not been independently verified.</small>
        <Button type="submit">{values.some(item => item.id === selected.id) ? "Update Booking Code" : "Add Booking Code"}</Button>
      </Stack></form> : editing ? <>
        <SearchBar label="Betting company" value={search} onChange={event => setSearch(event.target.value)} />
        <List aria-busy={options.busy}>{options.items.filter(item => !values.some(value => value.id === item.id)).map(item =>
          <Row key={item.id}><BookmakerLogo bookmaker={item} /><div>{item.name}{item.shortName && <small> · {item.shortName}</small>}</div>
            <Button type="button" variant="secondary" onClick={() => choose(item)}>Select</Button></Row>)}</List>
        {options.error && <p role="alert">{options.error}</p>}
        {!options.busy && !options.error && !options.items.some(item => !values.some(value => value.id === item.id)) && <p>No matching bookmakers.</p>}
      </> : <>
        {!onSave && values.length > 4 && <SearchBar label="Search bookmakers" value={search} onChange={event => setSearch(event.target.value)} />}
        <List>{shown.map(entry => <Row key={entry.id}><BookmakerLogo bookmaker={entry} />
          <div><strong>{entry.name}</strong><br /><code>{entry.code}</code></div>
          {onSave ? <><Button variant="secondary" type="button" onClick={() => choose(entry, entry.code)}>Edit</Button>
            <Button variant="quiet" type="button" aria-label={`Remove ${entry.name} booking code`}
              onClick={() => {
                if (window.confirm(`Remove the booking code for ${entry.name}?`)) setValues(current => current.filter(value => value.id !== entry.id));
              }}>Remove</Button></>
            : <CopyBookmakerCode entry={entry} />}</Row>)}</List>
        {onSave && <Button type="button" variant="secondary" disabled={values.length >= 50} onClick={() => setEditing(true)}>Add Booking Code</Button>}
      </>}
      {error && <p role="alert">{error}</p>}
    </Stack>
  </CriteriaDialog>;
}
