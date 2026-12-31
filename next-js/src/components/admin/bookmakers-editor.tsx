"use client";

import { useId, useState, type FormEvent } from "react";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { BookmakerLogo } from "@/components/slips/slip-bookmaker-codes";
import { AdvancedFilterDialog, FilterDialogContent } from "@/components/ui/advanced-filter-dialog";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { PencilIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { countries, markets, type Country } from "@/domain/payment-markets";
import { keepsBookmaker, bookmakerSchema, type BookmakerOption } from "@/domain/bookmaker-codes";
import { adminRecordAction, adminRecordRequest } from "./admin-record-requests";
import { useRecordPages } from "./use-record-pages";
import { CanonicalRecordList } from "./canonical-record-list";
import { BookingFlag } from "@/components/ui/country-label";
import { DangerButton } from "./admin-form";
import { BookmakerStatus, BookmakerTerritory, BookmakerForm, BookmakerSection, LogoPicker, Consequence } from "./bookmaker-parts";
import { FactList } from "./desk-styles";
import { RecordBack, RecordBody, RecordCard, RecordDetailHead, RecordDetails, RecordEmpty, RecordFeedback, RecordFooter,
  RecordScroll, RecordWorkspace, useRecordView } from "./record-workspace";
import { RecordFormDialog, RecordPrimaryAction, RecordToolbar } from "./record-toolbar";

type Bookmaker = BookmakerOption & { active: boolean; linkedSlips: number; automaticCountries: Country[] };
type Listing = { defaults: { country: Country; providerKey: string; verified: boolean; issue: string | null }[]; items: Bookmaker[]; count: number; hasMore: boolean };
const api = "/api/admin/bookmakers";

export function BookmakersEditor() {
  const [search, setSearch] = useState(""), [status, setStatus] = useState(""), [draftStatus, setDraftStatus] = useState("");
  const [revision, setRevision] = useState(0), [selected, setSelected] = useState<Bookmaker | null>(null);
  const [mode, setMode] = useState<"add" | "edit" | "delete" | null>(null), [filters, setFilters] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const dialogId = useId(), filterId = useId(), formId = useId(), view = useRecordView();
  const query = new URLSearchParams({ q: search, ...(status && { active: status }) });
  const listing = useRecordPages<Listing>(api + "?" + query, revision, 140), data = listing.data;
  const item = data?.items.find(row => row.id === selected?.id) ?? selected;
  const [country, setCountry] = useState<Country>("UG");
  const protectedRecord = item && keepsBookmaker(item);
  const current = data?.defaults?.find(entry => entry.country === country);
  const selectedDefault = !!item?.manageBetCodesKey && current?.providerKey === item.manageBetCodesKey;
  async function changeDefault() {
    if (!item) return;
    setBusy(true); setNotice(null); setError(null);
    try {
      await adminRecordAction(api, { action: "default", id: item.id, country, enabled: !selectedDefault });
      setRevision(value => value + 1);
      setNotice(selectedDefault ? "Automatic publication disabled for this country." : "Country default saved.");
    } catch (issue) { setNotice(issue instanceof Error ? issue.message : "Could not save this default."); }
    finally { setBusy(false); }
  }
  const close = () => { setError(null); setMode(null); };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(null); setNotice(null);
    try {
      if (mode === "delete" && item) {
        const result = await adminRecordAction<{ deactivated: boolean }>(api, { action: "remove", id: item.id,
          reason: form.get("reason"), confirmation: form.get("confirmation") });
        setNotice(result.deactivated ? "Bookmaker deactivated." : "Bookmaker deleted.");
        if (!result.deactivated) { setSelected(null); view.closeDetail(); }
      } else {
        const parsed = bookmakerSchema.safeParse({ name: form.get("name"), shortName: form.get("shortName") || null, active: form.get("active") === "on" });
        if (!parsed.success) throw new Error("Enter a full name and an optional short name.");
        const input = { action: "save", ...(mode === "edit" ? { id: item?.id } : {}), bookmaker: parsed.data, clearLogo: form.get("clearLogo") === "on" };
        const image = form.get("image");
        if (image instanceof File && image.size) {
          const upload = new FormData(); upload.set("details", JSON.stringify(input)); upload.set("image", image);
          await adminRecordRequest(api, { method: "POST", body: upload });
        } else await adminRecordAction(api, input);
        setNotice("Bookmaker saved.");
      }
      setRevision(value => value + 1); close();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "The bookmaker could not be saved."); }
    finally { setBusy(false); }
  }
  return <RecordWorkspace $compact $detailOpen={view.detailOpen} aria-busy={listing.pending || busy}>
    <RecordToolbar><h1>Bookmakers</h1><SearchBar label="Search bookmakers" value={search}
      onChange={event => { setSearch(event.currentTarget.value); }} onSearch={() => setRevision(value => value + 1)}
      filters={{ label: "Filters", dialogId: filterId, open: filters, count: Number(!!status),
        onOpen: () => { setDraftStatus(status); setFilters(true); } }}
      trailingAction={<RecordPrimaryAction icon={<PlusIcon />} label="Add Bookmaker" onClick={() => setMode("add")} />} />
    </RecordToolbar><RecordFeedback>
      <AppLoading active={listing.pending || busy} />{listing.error && <p role="alert">{listing.error}</p>}{notice && <p role="status">{notice}</p>}
    </RecordFeedback>
    <CanonicalRecordList label="Bookmakers" items={data?.items ?? []} identify={item => item.id} focused={item?.id ?? null}
      summary={item => ({ title: <span title={item.name}>{item.name}</span>, label: item.name, icon: <BookmakerLogo bookmaker={item} />,
        detail: <BookmakerTerritory item={item} compact />, end: <BookmakerStatus active={item.active} /> })}
      count={data?.count ?? 0} busy={listing.pending} paging={listing.paging} hasMore={data?.hasMore ?? false}
      onOpen={(item, event) => { setNotice(null); setSelected(item); view.openDetail(event.currentTarget); }}
      toolbar={null} />
    <RecordDetails>{item ? <RecordCard><RecordScroll>
      <RecordDetailHead><RecordBack onClick={view.closeDetail}>Bookmakers</RecordBack></RecordDetailHead>
      <RecordBody>
        <BookmakerSection>
          <header><BookmakerLogo bookmaker={item} /><h2>{item.name}</h2><BookmakerStatus active={item.active} /></header>
          <FactList>
            <div><dt>Short name</dt><dd>{item.shortName ?? "—"}</dd></div>
            <div><dt>Availability</dt><dd><BookmakerTerritory item={item} /></dd></div>
          </FactList>
        </BookmakerSection>
        <BookmakerSection>
          <h3>Booking and API</h3>
          <FactList>
            <div><dt>ManageBetCodes API mapping</dt><dd>{item.manageBetCodesKey ?? "Not mapped"}</dd></div>
            {item.manageBetCodesKey && <div><dt>Booking support</dt><dd>{item.supportsBook === undefined ? "Catalog status unavailable" : item.supportsBook ? "Supported" : "Not supported"}</dd></div>}
            <div><dt>Linked slips</dt><dd>{item.linkedSlips}</dd></div>
          </FactList>
        </BookmakerSection>
        {item.manageBetCodesKey && <BookmakerSection>
          <h3>Country settings</h3>
          <div data-country-control><BookingFlag scope={country} />
            <SelectInput label="Country for automatic booking codes" fitOptions={false} value={country} disabled={busy}
              onChange={event => { setCountry(event.target.value as Country); setNotice(null); }}>
              {countries.map(code => <option key={code} value={code}>{markets[code].name}</option>)}
            </SelectInput>
          </div>
          <FactList>
            <div><dt>Country default</dt><dd>{current?.providerKey ?? "None"}</dd></div>
            <div><dt>Regional code</dt><dd>{!selectedDefault ? "Not selected" : !item.active ? "Bookmaker disabled" : !item.automaticCountries?.includes(country)
              ? "Country coverage, search, markets or booking unavailable" : current?.verified ? "Verified" :
                current?.issue ?? "Publication paused until an exact booking code is verified in this country."}</dd></div>
          </FactList>
          <Button type="button" variant="secondary" disabled={busy || listing.pending || !selectedDefault && (!item.active || !item.automaticCountries?.includes(country))}
            onClick={changeDefault}>{(selectedDefault ? "Disable for " : "Set as default for ") + markets[country].name}</Button>
        </BookmakerSection>}
      </RecordBody>
    </RecordScroll><RecordFooter><Button type="button" variant="secondary" onClick={() => setMode("edit")}><PencilIcon />Edit</Button>
      <DangerButton type="button" onClick={() => setMode("delete")}><TrashIcon />Delete or Deactivate</DangerButton></RecordFooter></RecordCard>
      : <RecordEmpty>Select a bookmaker.</RecordEmpty>}</RecordDetails>
    {filters && <AdvancedFilterDialog id={filterId} open closeLabel="Close filters" onCancel={() => setFilters(false)}
      onReset={() => setDraftStatus("")} onApply={() => { setStatus(draftStatus); setFilters(false); }}>
      <FilterDialogContent><SelectInput label="Status" value={draftStatus} onChange={event => setDraftStatus(event.currentTarget.value)}>
        <option value="">All</option><option value="true">Active</option><option value="false">Inactive</option>
      </SelectInput></FilterDialogContent>
    </AdvancedFilterDialog>}
    {mode && <RecordFormDialog id={dialogId} formId={formId} busy={busy} onClose={close}
      title={mode === "add" ? "Add Bookmaker" : mode === "edit" ? "Edit Bookmaker" : "Delete or Deactivate"}
      destructive={mode === "delete"} submitLabel={mode === "delete" ? (protectedRecord ? "Deactivate" : "Delete") : "Save"}>
      <BookmakerForm id={formId} onSubmit={submit}><Stack $gap="sm">
        {mode === "delete" ? <><Consequence>
          <strong>{item?.name} will be {protectedRecord ? "deactivated" : "deleted"}</strong>
          <span>{protectedRecord ? "Linked slips or an API mapping prevent deletion. The bookmaker and its logo will remain inactive."
            : "This permanently removes the unused bookmaker and its logo."}</span>
        </Consequence>
          <TextInput name="reason" label="Reason" required maxLength={200} /><TextInput name="confirmation" label="Type DELETE to confirm" pattern="DELETE" required /></>
          : <><TextInput name="name" label="Full name" required maxLength={100} defaultValue={mode === "edit" ? item?.name : ""} />
            <TextInput name="shortName" label="Short name (optional)" maxLength={32} defaultValue={mode === "edit" ? item?.shortName ?? "" : ""} />
            <LogoPicker item={mode === "edit" ? item : null} /></>}
        {error && <p role="alert">{error}</p>}
      </Stack></BookmakerForm>
    </RecordFormDialog>}
  </RecordWorkspace>;
}
