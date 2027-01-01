"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { CheckIcon, CopyIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { Inline, Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import { bookmakerBookingCode, type BookmakerOption, type SlipBookmakerCodeView } from "@/domain/bookmaker-codes";
import { slipsMessages } from "@/i18n/messages/slips";
import type { ManageBetCodesExclusion } from "@/domain/booking-code-generation";

export type GeneratedBookingCode = Readonly<{ intentId: string; code: string; totalOdds: string; verified: true; exclusions: readonly ManageBetCodesExclusion[] }>;
const countryLabels: Readonly<Record<string, string>> = { BW: "Botswana", GH: "Ghana", KE: "Kenya", MW: "Malawi", MZ: "Mozambique",
  NG: "Nigeria", TZ: "Tanzania", ZM: "Zambia", ZA: "South Africa" };
const Row = styled.li`
  display: flex; align-items: center; gap: var(--gh-spacing-2); min-inline-size: 0;
  padding-block: var(--gh-spacing-1); border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  > div { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
  > :is(img, span, button) { flex-shrink: 0; }
  &[data-code-manage] { gap: var(--gh-spacing-1); }
  &[data-code-manage] code { flex-shrink: 0; max-inline-size: 100%; }
  > [data-code-management] { flex: none; display: flex; align-items: center; gap: var(--gh-spacing-1); }
  [data-code-management] > button {
    position: relative; min-inline-size: 0; padding: 0; inline-size: var(--form-control-height);
    block-size: var(--form-control-height); min-block-size: var(--form-control-height);
    border: var(--gh-stroke-thin) solid currentColor;
  }
  [data-code-management] [role="alert"] {
    position: absolute; inset-inline-end: 100%; white-space: nowrap; padding: var(--gh-spacing-1);
    color: ${({ theme }) => theme.color.accent.red.text}; background: ${({ theme }) => theme.color.surface};
  }
  [data-code-management] > button:last-child {
    color: ${({theme}) => theme.color.accent.red.text}; background: ${({theme}) => theme.color.accent.red.soft};
  }
`;
const List = styled.ul`list-style: none; padding: 0; margin: 0;`;
const BookingDialog = styled(CriteriaDialog)`
  white-space: normal;
  > [data-add-code] { display: grid; padding: var(--gh-spacing-2); }
  > header, > footer { background: ${({ theme }) => theme.phoneCardFrame.header}; }
  [data-criteria-dialog-body] { background: ${({ theme }) => theme.phoneCardFrame.selection}; overflow-wrap: anywhere; }
`;
const CopyButton = styled(Button)`
  && { min-block-size: var(--gh-size-7); block-size: var(--gh-size-7); padding: var(--gh-spacing-0_5) var(--gh-spacing-1); }
`;
const BookingEntry = styled.div`
  display: flex; align-items: baseline; min-inline-size: 0;
  > code { flex: 0 1 auto; min-inline-size: 0; overflow-wrap: anywhere; }
  > span { flex: none; white-space: pre; }
  > strong { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
const InputRow = styled(Inline)`
  inline-size: 100%; min-inline-size: 0; flex-wrap: wrap; align-items: end;
  > [data-control-field] { flex: 1 1 var(--gh-size-40); min-inline-size: 0; }
`;
const CodeDetails = styled.div`
  min-inline-size: 0; overflow-wrap: anywhere;
  [data-booking-exclusions] { padding-inline-start: var(--gh-spacing-4); margin-block: var(--gh-spacing-1) 0; }
  [data-booking-exclusions] li { margin-block: var(--gh-spacing-1); }
`;
const Company = styled(Inline)`
  min-inline-size: 0; flex-wrap: wrap;
  > strong { min-inline-size: 0; overflow-wrap: anywhere; }
`;
const Logo = styled.span`
  display: inline-grid; place-items: center; inline-size: var(--gh-size-7); block-size: var(--gh-size-7);
  background: ${({ theme }) => theme.color.field}; color: ${({ theme }) => theme.color.text};
`;

export function BookmakerLogo({ bookmaker, inline = false }: {
  bookmaker: Pick<BookmakerOption, "name" | "logoUrl"> & Partial<Pick<BookmakerOption, "shortName">>; inline?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const { logoUrl, name } = bookmaker;
  if (!logoUrl || failed === logoUrl) return inline ? null
    : <Logo aria-hidden="true">{(bookmaker.shortName || name).slice(0, 2)}</Logo>;
  return <>{inline && "\u00a0"}<Image src={logoUrl} alt={inline ? name : ""} title={inline ? name : undefined}
    width={28} height={28} unoptimized style={{ objectFit: "contain" }} onError={() => setFailed(logoUrl)} /></>;
}

export function useBookmakerOptions(search: string, active: boolean) {
  const [items, setItems] = useState<readonly BookmakerOption[]>([]), [error, setError] = useState<string | null>(null);
  const [catalogAvailable, setCatalogAvailable] = useState(true);
  const [administrator, setAdministrator] = useState(false);
  const [eligible, setEligible] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(active);
  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      setAdministrator(false);
      setEligible([]);
      setBusy(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: search });
        const response = await fetch("/api/bookmakers/options?" + params, { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error(response.status === 403 ? slipsMessages["tipsterSlips.loginToBrowseBookmakers"] : "Bookmakers are temporarily unavailable.");
        const data = await response.json() as { items: BookmakerOption[]; apiCatalog?: boolean; administrator?: boolean; eligible?: string[] };
        if (!request.signal.aborted) { setItems(data.items); setCatalogAvailable(data.apiCatalog !== false); setAdministrator(data.administrator === true);
          setEligible(data.eligible ?? []); }
      } catch (issue) {
        if (!request.signal.aborted) { setAdministrator(false); setError(issue instanceof Error ? issue.message : "Bookmakers are temporarily unavailable."); }
      } finally { if (!request.signal.aborted) setBusy(false); }
    }, search ? 180 : 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [active, search]);
  return { items, error, busy, catalogAvailable, administrator: active && !busy && administrator, eligible };
}

function CopyBookmakerCode({ entry, iconOnly = false }: { entry: SlipBookmakerCodeView; iconOnly?: boolean }) {
  const { copy, status } = useCopyFeedback(entry.code, 2_000);
  const label = `Copy ${entry.name} booking code`;
  if (iconOnly) return <Button type="button" variant="secondary" aria-label={label} title={label} onClick={() => void copy()}>
    {status === "copied" ? <CheckIcon /> : <CopyIcon />}
    {status === "copied" && <VisuallyHidden role="status">Copied</VisuallyHidden>}
    {status === "failed" && <small role="alert">Copy failed</small>}
  </Button>;
  return <CopyButton type="button" variant="secondary" aria-label={`Copy ${entry.name} booking code`} onClick={() => void copy()}>
    <CopyIcon /> <span role={status ? "status" : undefined}>{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy"}</span>
  </CopyButton>;
}

export const manageCodesLabel = "Manage Booking Codes";

export function SlipBookmakerCodesDialog({ initial, locale, onClose, onSave, onGenerate, onPartial, verifiedSelections = false }: {
  initial: readonly SlipBookmakerCodeView[]; locale: string; onClose: () => void;
  onSave?: (values: SlipBookmakerCodeView[]) => Promise<void> | void;
  onGenerate?: (bookmaker: BookmakerOption, requestId: string, verifyIntent?: string) => Promise<GeneratedBookingCode>;
  onPartial?: (exclusions: readonly ManageBetCodesExclusion[]) => void;
  returnTo?: string;
  verifiedSelections?: boolean;
}) {
  const id = useId();
  const generationLock = useRef(false);
  const proofs = useRef(new Map<string, GeneratedBookingCode>());
  const [values, setValues] = useState([...initial]), [search, setSearch] = useState(""), [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<BookmakerOption | null>(null), [code, setCode] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const [country, setCountry] = useState("all"), [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<GeneratedBookingCode | null>(null);
  const options = useBookmakerOptions(search, !!onGenerate && editing);
  const canGenerate = options.administrator && selected?.supportsBook !== false && !!selected?.manageBetCodesKey && options.eligible.includes(selected.manageBetCodesKey);
  const countries = [...new Set(options.items.flatMap(item => item.countries ?? []))].sort();
  const selectable = options.items.filter(item => {
    const alreadyAdded = values.some(value => value.id === item.id || !!item.manageBetCodesKey && value.manageBetCodesKey === item.manageBetCodesKey);
    const inCountry = country === "all" || !item.manageBetCodesKey || item.global || item.countries?.includes(country);
    return !alreadyAdded && inCountry;
  });
  const shown = values.filter(item => `${item.name} ${item.shortName ?? ""}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const reset = () => { setEditing(false); setSelected(null); setSearch(""); setCode(""); setError(null); setGenerated(null); };
  function choose(bookmaker: BookmakerOption, previous = "") {
    setSelected(bookmaker); setCode(previous); setEditing(true); setError(null); setGenerated(null);
  }
  async function pasteCode() {
    try { setCode(await navigator.clipboard.readText()); setGenerated(null); setError(null); }
    catch { setError("Clipboard access is unavailable. Paste the code manually."); }
  }
  async function generateCode() {
    if (!selected || !onGenerate || !canGenerate || generationLock.current || !selected.manageBetCodesKey) return;
    generationLock.current = true;
    setGenerating(true); setError(null); setGenerated(null);
    try {
      const result = await onGenerate(selected, crypto.randomUUID());
      if (!/^[a-f0-9]{64}$/u.test(result.intentId) || result.verified !== true || result.exclusions.length || !bookmakerBookingCode.safeParse(result.code).success)
        throw new Error("The complete booking code could not be verified.");
      setCode(result.code); setGenerated(result);
    } catch (issue) {
      const message = issue instanceof Error ? issue.message : "Booking code generation failed.";
      setError(message);
    } finally { generationLock.current = false; setGenerating(false); }
  }
  function submitCode(event: FormEvent) {
    event.preventDefault();
    if (!selected || !bookmakerBookingCode.safeParse(code).success) { setError("Enter a valid booking code."); return; }
    if (generated) proofs.current.set(selected.id, generated);
    else if (proofs.current.get(selected.id)?.code !== code) proofs.current.delete(selected.id);
    setValues(current => [...current.filter(entry => entry.id !== selected.id), { ...selected, code }]);
    reset();
  }
  function close() {
    if (generating || saving) return;
    onPartial?.([]);
    onClose();
  }
  async function save() {
    if (!onSave || saving) return;
    setSaving(true); setError(null);
    try {
      for (const entry of values) {
        const proof = proofs.current.get(entry.id);
        if (!proof) continue;
        const checked = await onGenerate?.(entry, crypto.randomUUID(), proof.intentId);
        if (!checked?.verified || checked.intentId !== proof.intentId || checked.code !== entry.code ||
          checked.totalOdds !== proof.totalOdds || checked.exclusions.length) throw new Error("The complete booking code could not be verified.");
      }
      await onSave(values);
      onClose();
    }
    catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to save codes."); }
    finally { setSaving(false); }
  }
  return <BookingDialog id={id} open locale={locale} title={editing ? selected && values.some(item => item.id === selected.id) ? "Edit Booking Code" : "Add Booking Code"
    : onSave ? manageCodesLabel : "Copy Booking Codes"} closeLabel="Close" onCancel={close} busy={generating || saving}
    beforeBody={onSave && !editing ? <div data-add-code><Button type="button" variant="secondary" disabled={saving || values.length >= 50}
      onClick={() => setEditing(true)}><PlusIcon />Add Booking Code</Button></div> : null}
    footer={editing ? <Button type="button" variant="quiet" disabled={generating || saving} onClick={reset}>Cancel</Button>
      : <><Button type="button" variant="quiet" disabled={generating || saving} onClick={close}>{onSave ? "Cancel" : "Close"}</Button>
        {onSave && <Button type="button" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Done"}</Button>}</>}>
    <Stack $gap="sm">
      {editing && selected ? <form onSubmit={submitCode}><Stack $gap="sm">
        <Company>Betting company <BookmakerLogo bookmaker={selected} /><strong>{selected.name}</strong></Company>
        <InputRow>
          <TextInput label="Booking code" value={code} maxLength={128} autoComplete="off" disabled={generating || saving} onChange={event => {
            setCode(event.target.value); setGenerated(null); setError(null);
          }} />
          <Button type="button" variant="secondary" disabled={generating || saving} onClick={() => void pasteCode()}>Paste</Button>
          {onGenerate && <Button aria-describedby={`${id}-generation`} type="button" variant="secondary" disabled={!canGenerate || generating || saving || !!generated}
            aria-busy={generating || undefined} onClick={() => void generateCode()}>{generating ? "Generating…" : "Generate"}</Button>}
        </InputRow>
        {onGenerate && <small id={`${id}-generation`}>{!options.administrator
          ? "Automatic code generation is available to administrators only."
          : canGenerate ? "All selections must be verified at this bookmaker." : "Automatic code generation is unavailable for this bookmaker."}</small>}
        {generated && <CodeDetails role="status" data-booking-code-result>
          <p>Verified · returned odds {generated.totalOdds}</p>
        </CodeDetails>}
        {!onGenerate && <small>Manually supplied code. Odds and selections have not been independently verified.</small>}
        <Button type="submit" disabled={generating || saving}>
          {values.some(item => item.id === selected.id) ? "Update Booking Code" : "Add Booking Code"}</Button>
      </Stack></form> : editing ? <>
        <SearchBar label="Betting company" value={search} onChange={event => setSearch(event.target.value)} />
        {!options.catalogAvailable && <p role="status">Automatic bookmaker configurations are temporarily unavailable. Manual entries remain available.</p>}
        <SelectInput label="Country" value={country} onChange={event => setCountry(event.target.value)}>
          <option value="all">All configurations</option>
          {countries.map(key => <option key={key} value={key}>{countryLabels[key] ?? key}</option>)}
        </SelectInput>
        <List aria-busy={options.busy}>{selectable.map(item =>
          <Row key={item.id}><BookmakerLogo bookmaker={item} /><div>{item.name}{item.shortName && <small> · {item.shortName}</small>}
            {item.manageBetCodesKey && <small> · {item.global ? "Global" : item.countries?.length ? item.countries.map(value => countryLabels[value] ?? value).join(", ") : "API configuration"}</small>}
          </div>
            <Button type="button" variant="secondary" onClick={() => choose(item)}>Select</Button></Row>)}</List>
        {options.error && <p role="alert">{options.error}</p>}
        {!options.busy && !options.error && !selectable.length && <p>No matching bookmakers.</p>}
      </> : <>
        {verifiedSelections && <small>Automatic booking selections are verified when the code is created. Codes may be edited, and the bookmaker may show different odds.</small>}
        {!onSave && values.length > 4 && <SearchBar label="Search bookmakers" value={search} onChange={event => setSearch(event.target.value)} />}
        <List>{shown.map(entry => <Row key={entry.id} data-code-manage={onSave ? "" : undefined}><BookmakerLogo bookmaker={entry} />
          <BookingEntry data-booking-entry><code>{entry.code}</code><span aria-hidden="true"> - </span><strong title={entry.name}>{entry.name}</strong></BookingEntry>
          {!onSave ? <CopyBookmakerCode entry={entry} /> : <div data-code-management>
            <CopyBookmakerCode entry={entry} iconOnly />
            <Button variant="secondary" type="button" aria-label={`Edit ${entry.name} booking code`} title="Edit" onClick={() => choose(entry, entry.code)}><PencilIcon /></Button>
            <Button variant="quiet" type="button" title="Remove" aria-label={`Remove ${entry.name} booking code`}
              onClick={() => {
                if (window.confirm(`Remove the booking code for ${entry.name}?`)) {
                  proofs.current.delete(entry.id);
                  setValues(current => current.filter(value => value.id !== entry.id));
                }
              }}><TrashIcon /></Button></div>}</Row>)}</List>
      </>}
      {error && <p role="alert">{error}</p>}
    </Stack>
  </BookingDialog>;
}
