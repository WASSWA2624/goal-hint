"use client";

import { useId, useState, type FormEvent } from "react";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { BookmakerLogo } from "@/components/slips/slip-bookmaker-codes";
import { AdvancedFilterDialog, FilterDialogContent } from "@/components/ui/advanced-filter-dialog";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { PlusIcon } from "@/components/ui/icons";
import { Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { countries, markets, type Country } from "@/domain/payment-markets";
import { bookmakerSchema, type BookmakerOption } from "@/domain/bookmaker-codes";
import { adminRecordAction, adminRecordRequest, useAdminRecords } from "./admin-record-requests";
import { CanonicalRecordList } from "./canonical-record-list";
import { FactList } from "./desk-styles";
import { RecordBack, RecordBody, RecordCard, RecordDetailHead, RecordDetails, RecordEmpty, RecordFeedback, RecordFooter,
  RecordScroll, RecordWorkspace, useRecordView } from "./record-workspace";
import { RecordFormDialog, RecordPrimaryAction, RecordToolbar } from "./record-toolbar";

type Bookmaker = BookmakerOption & { active: boolean; linkedSlips: number; automaticCountries: Country[] };
type Listing = { defaults: { country: Country; providerKey: string; verified: boolean; issue: string | null }[]; items: Bookmaker[]; count: number; hasMore: boolean };
const api = "/api/admin/bookmakers";

export function BookmakersEditor() {
  const [search, setSearch] = useState(""), [status, setStatus] = useState(""), [draftStatus, setDraftStatus] = useState("");
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0), [selected, setSelected] = useState<Bookmaker | null>(null);
  const [mode, setMode] = useState<"add" | "edit" | "delete" | null>(null), [filters, setFilters] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const dialogId = useId(), filterId = useId(), formId = useId(), view = useRecordView();
  const query = new URLSearchParams({ q: search, page: String(page), ...(status && { active: status }) });
  const listing = useAdminRecords<Listing>(api + "?" + query, revision, 140), data = listing.previous;
  const item = data?.items.find(row => row.id === selected?.id) ?? selected;
  const [country, setCountry] = useState<Country>("UG");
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
      onChange={event => { setSearch(event.currentTarget.value); setPage(1); }} onSearch={() => setRevision(value => value + 1)}
      filters={{ label: "Filters", dialogId: filterId, open: filters, count: Number(!!status),
        onOpen: () => { setDraftStatus(status); setFilters(true); } }}
      trailingAction={<RecordPrimaryAction icon={<PlusIcon />} label="Add Bookmaker" onClick={() => setMode("add")} />} />
    </RecordToolbar><RecordFeedback>
      <AppLoading active={listing.pending || busy} />{listing.error && <p role="alert">{listing.error}</p>}{notice && <p role="status">{notice}</p>}
    </RecordFeedback>
    <CanonicalRecordList label="Bookmakers" items={data?.items ?? []} identify={item => item.id} focused={item?.id ?? null}
      summary={item => ({ title: item.name, label: item.name, icon: <BookmakerLogo bookmaker={item} />,
        detail: [item.shortName, item.active ? "Active" : "Inactive", item.manageBetCodesKey
          ? item.global ? "Global" : item.countries?.length ? item.countries.join(", ") : "API mapped" : null].filter(Boolean).join(" · ") })}
      count={data?.count ?? 0} busy={listing.pending} page={page} hasMore={data?.hasMore ?? false} onPage={setPage}
      onOpen={(item, event) => { setSelected(item); view.openDetail(event.currentTarget); }}
      toolbar={null} />
    <RecordDetails>{item ? <RecordCard><RecordScroll>
      <RecordDetailHead><RecordBack onClick={view.closeDetail}>Bookmakers</RecordBack><h2>{item.name}</h2></RecordDetailHead>
      <RecordBody><FactList>
        <div><dt>Logo</dt><dd><BookmakerLogo bookmaker={item} /></dd></div><div><dt>Full name</dt><dd>{item.name}</dd></div>
        <div><dt>Short name</dt><dd>{item.shortName ?? "—"}</dd></div><div><dt>Status</dt><dd>{item.active ? "Active" : "Inactive"}</dd></div>
        <div><dt>ManageBetCodes API mapping</dt><dd>{item.manageBetCodesKey ?? "Not mapped"}</dd></div>
        {item.manageBetCodesKey && <><div><dt>Availability</dt><dd>{item.global ? "Global" : item.countries?.length
          ? item.countries.map(code => new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code).join(", ") : "Catalog scope unavailable"}</dd></div>
          <div><dt>Booking support</dt><dd>{item.supportsBook === undefined ? "Catalog status unavailable" : item.supportsBook ? "Supported" : "Not supported"}</dd></div></>}
        <div><dt>Linked slips</dt><dd>{item.linkedSlips}</dd></div>
      </FactList>
      {item.manageBetCodesKey && <Stack>
        <SelectInput label="Automatic Best Slips" value={country} onChange={event => setCountry(event.target.value as Country)}>
          {countries.map(code => <option key={code} value={code}>{markets[code].name}</option>)}
        </SelectInput>
        <p>{current ? "Country default · " + current.providerKey : "No country default"}</p>
        {selectedDefault && <p>{!item.active ? "Bookmaker disabled." : !item.automaticCountries?.includes(country)
          ? "Country coverage, search, markets or booking unavailable." : current?.verified
          ? "Regional code verified." : current?.issue ?? "Publication paused until an exact booking code is verified in this country."}</p>}
        <Button type="button" variant="secondary" disabled={busy || !selectedDefault && (!item.active || !item.automaticCountries?.includes(country))}
          onClick={changeDefault}>{selectedDefault ? "Disable for this country" : "Set as country default"}</Button>
      </Stack>}
      </RecordBody>
    </RecordScroll><RecordFooter><Button type="button" variant="secondary" onClick={() => setMode("edit")}>Edit</Button>
      <Button type="button" variant="quiet" onClick={() => setMode("delete")}>Delete or Deactivate</Button></RecordFooter></RecordCard>
      : <RecordEmpty>Select a bookmaker.</RecordEmpty>}</RecordDetails>
    {filters && <AdvancedFilterDialog id={filterId} open closeLabel="Close filters" onCancel={() => setFilters(false)}
      onReset={() => setDraftStatus("")} onApply={() => { setStatus(draftStatus); setPage(1); setFilters(false); }}>
      <FilterDialogContent><SelectInput label="Status" value={draftStatus} onChange={event => setDraftStatus(event.currentTarget.value)}>
        <option value="">All</option><option value="true">Active</option><option value="false">Inactive</option>
      </SelectInput></FilterDialogContent>
    </AdvancedFilterDialog>}
    {mode && <RecordFormDialog id={dialogId} formId={formId} busy={busy} onClose={close}
      title={mode === "add" ? "Add Bookmaker" : mode === "edit" ? "Edit Bookmaker" : "Delete or Deactivate"}
      submitLabel={mode === "delete" ? (item?.linkedSlips || item?.manageBetCodesKey ? "Deactivate" : "Delete") : "Save"}>
      <form id={formId} onSubmit={submit}><Stack $gap="sm">
        {mode === "delete" ? <><p>{item?.linkedSlips || item?.manageBetCodesKey
          ? "Linked slips or the API mapping will keep this bookmaker and its logo inactive."
          : "This permanently removes the unused bookmaker."}</p>
          <TextInput name="reason" label="Reason" required maxLength={200} /><TextInput name="confirmation" label="Type DELETE to confirm" required /></>
          : <><TextInput name="name" label="Full name" required maxLength={100} defaultValue={mode === "edit" ? item?.name : ""} />
            <TextInput name="shortName" label="Short name (optional)" maxLength={32} defaultValue={mode === "edit" ? item?.shortName ?? "" : ""} />
            <label>Official logo <input type="file" name="image" accept="image/png,image/jpeg" /></label>
            {mode === "edit" && item?.logoUrl && <label><input type="checkbox" name="clearLogo" /> Remove current logo</label>}
            <label><input type="checkbox" name="active" defaultChecked={mode === "add" || item?.active} /> Active</label></>}
        {error && <p role="alert">{error}</p>}
      </Stack></form>
    </RecordFormDialog>}
  </RecordWorkspace>;
}
