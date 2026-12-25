"use client";

import { useId, useState, type FormEvent } from "react";
import styled from "styled-components";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { readTipsterSlip } from "@/components/slips/tipster-slip-card";
import { SlipBookmakerCodesDialog } from "@/components/slips/slip-bookmaker-codes";
import { AdvancedFilterDialog, FilterDialogContent, FilterFieldRow } from "@/components/ui/advanced-filter-dialog";
import { Button, SelectInput, TextInput } from "@/components/ui/controls";
import { GearIcon } from "@/components/ui/icons";
import { Inline, Stack } from "@/components/ui/layout";
import { SearchBar } from "@/components/ui/search-bar";
import { adminRecordAction, useAdminRecords } from "./admin-record-requests";
import { CanonicalRecordList } from "./canonical-record-list";
import { FactList, Segmented } from "./desk-styles";
import { RecordBack, RecordBody, RecordCard, RecordDetailHead, RecordDetails, RecordEmpty, RecordFeedback, RecordFooter,
  RecordScroll, RecordWorkspace, useRecordView } from "./record-workspace";
import { RecordFormDialog, RecordPrimaryAction, RecordToolbar } from "./record-toolbar";

const api = "/api/admin/tipsters";
const statuses = ["All", "Pending", "Approved", "Rejected", "Suspended"] as const;
export type TipsterSection = "Applications" | "Payouts" | "Settings" | "Slip moderation";
const tabs = ["Overview", "Application", "Slips", "Earnings", "Activity"] as const;
const money = (value: number) => "UGX " + new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value);
const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kampala", dateStyle: "medium" }).format(new Date(value)) : "—";
const actionLabel = (label: string) => label.replace(/[-_]/gu, " ").replace(/^./u, letter => letter.toUpperCase());
type Application = { id: string; status: string; nickname: string | null; submittedAt: string | null; decidedAt: string | null; decisionReason: string | null;
  payoutProvider: string | null; payoutPhone: string | null; payoutAccountHolder: string | null; payoutVerifiedAt: string | null;
  account: { phone: string | null; phoneVerifiedAt?: string | null; createdAt: string };
  profile: { publicIdentity: { publicId: string } | null; publishingDisabledAt: string | null; payoutsRestrictedAt: string | null; createdAt: string } | null;
};
type Directory = { applications: Application[]; total: number; hasMore: boolean };
type Detail = { application: Application; activity: { id: string; action: string; actorId: string | null; details: { reason?: string } | null; createdAt: string }[];
  performance: { published: number; won: number; settledCount: number; winRate: number | null; rating: number | null } | null;
  earnings: { clearing: number; available: number; paid: number; reserved: number } | null;
  payouts: { id: string; status: string; amountUgx: number; requestedAt: string; transactionRef: string | null }[] };
type Slip = { code: string; status: string; createdAt: string; moderationReason: string | null; _count: { purchases: number };
  publication: { publishedAt: string; totalOdds: string | null; selectionCount: number; priceUgx: number } | null;
  profile: { publicIdentity: { publicId: string } | null; application: { nickname: string | null } };
};
type SlipPage = { items: Slip[]; total: number; hasMore: boolean };
type Operation = { title: string; options: { label: string; body: Record<string, unknown> | Record<string, unknown>[]; destructive?: boolean }[] };
const ToolbarActions = styled.div`display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--gh-spacing-1_5); min-inline-size: 0;
  > [data-search-bar] { min-inline-size: 0; }`;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}
function TipsterName({ item }: { item: Application }) {
  return <>{item.profile?.publicIdentity ? item.profile.publicIdentity.publicId + " - " : ""}{item.nickname ?? "Unnamed applicant"}</>;
}

export function TipsterAdminToolbar({ section, onSectionChange, onSettings, children }: {
  section: TipsterSection; onSectionChange: (section: TipsterSection) => void; onSettings: () => void; children?: React.ReactNode;
}) {
  return <RecordToolbar><h1>Tipsters</h1><ToolbarActions>{children}<RecordPrimaryAction icon={<GearIcon />} label="Settings" onClick={onSettings} /></ToolbarActions>
    <Segmented role="tablist" aria-label="Tipster administration">
    {(["Applications", "Payouts", "Slip moderation"] as const).map(value => <button key={value} type="button" role="tab"
      aria-selected={section === value} data-selected={section === value || undefined} onClick={() => onSectionChange(value)}>{value}</button>)}
  </Segmented></RecordToolbar>;
}

function TipsterActionDialog({ operation, onClose, onDone }: {
  operation: Operation; onClose: () => void; onDone: () => void;
}) {
  const [choice, setChoice] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<string[]>([]), id = useId(), formId = useId();
  const action = operation.options[choice]!;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), confirmation = form.get("confirmation");
    if (action.destructive && confirmation !== "DELETE") { setError("Type DELETE to confirm."); return; }
    setBusy(true); setError(null);
    const failures: string[] = [];
    for (const body of Array.isArray(action.body) ? action.body : [action.body]) {
      try {
        const reply = await adminRecordAction<{ results?: { code: string; status: string; message?: string }[] }>(api,
          { ...body, reason: form.get("reason"), ...(action.destructive && { confirmation }) });
        for (const blocked of reply.results?.filter(result => result.status === "blocked") ?? [])
          failures.push(blocked.code + " · " + (blocked.message ?? "Unavailable"));
      } catch (issue) { failures.push(issue instanceof Error ? issue.message : "Unable to update this record."); }
    }
    setBusy(false); onDone();
    if (failures.length) setResults(failures);
    else onClose();
  }
  return <RecordFormDialog id={id} title={operation.title} busy={busy} onClose={onClose} formId={formId}
    submitLabel={action.destructive ? "Permanently Delete" : "Confirm"} submitDisabled={results.length > 0}>
    <form id={formId} onSubmit={submit}><Stack $gap="sm">
      {operation.options.length > 1 ? <SelectInput label="Action" value={choice} onChange={event => setChoice(Number(event.currentTarget.value))}>
        {operation.options.map((option, index) => <option key={option.label} value={index}>{option.label}</option>)}</SelectInput> : <strong>{action.label}</strong>}
      {action.destructive && <p>Eligible records are removed permanently. Buyer access, financial records and started or settled slips are protected.</p>}
      <TextInput name="reason" label="Reason" maxLength={500} required />
      {action.destructive && <TextInput name="confirmation" label="Type DELETE to confirm" required />}
      {error && <p role="alert">{error}</p>}
      {results.length > 0 && <div role="status"><p>Some records could not be updated.</p><ul>{results.map((value, index) => <li key={index}>{value}</li>)}</ul></div>}
    </Stack></form>
  </RecordFormDialog>;
}

function profileActions(item: Application): Operation {
  const options: Operation["options"] = [];
  const review = (label: string, status: string) => options.push({ label, body: { action: "review-application", id: item.id, status } });
  if (item.status === "pending") { review("Approve", "approved"); review("Reject", "rejected"); }
  if (item.status === "approved") { review("Suspend", "suspended"); if (item.payoutPhone) review("Verify payout details", "verify-payout"); }
  if (item.status === "suspended") review("Reactivate", "approved");
  if (item.profile) {
    const restricted = !!item.profile.publishingDisabledAt, payouts = !!item.profile.payoutsRestrictedAt;
    options.push({ label: restricted ? "Restore publishing" : "Disable publishing", body: { action: "profile-control", id: item.id, control: "publication", restricted: !restricted } });
    options.push({ label: payouts ? "Restore payouts" : "Restrict payouts", body: { action: "profile-control", id: item.id, control: "payouts", restricted: !payouts } });
  }
  return { title: "Manage Tipster Actions", options };
}

export function TipsterManagement({ onSectionChange, onSettings }: { onSectionChange: (section: TipsterSection) => void; onSettings: () => void }) {
  const [status, setStatus] = useState("all"), [draftStatus, setDraftStatus] = useState("all"), [search, setSearch] = useState(""), [page, setPage] = useState(1);
  const [applied, setApplied] = useState({ verified: "", joinedSince: "", publication: "" }), [draft, setDraft] = useState(applied);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set()), [id, setId] = useState<string | null>(null);
  const [tab, setTab] = useState<typeof tabs[number]>("Overview"), [showFilters, setShowFilters] = useState(false), [revision, setRevision] = useState(0);
  const [operation, setOperation] = useState<Operation | null>(null);
  const filterId = useId(), view = useRecordView();
  const query = new URLSearchParams({ status, q: search, page: String(page), ...applied });
  const list = useAdminRecords<Directory>(api + "?" + query, revision, 160);
  const detail = useAdminRecords<Detail>(id ? api + "?scope=detail&id=" + id : "", revision);
  const item = detail.data?.application;
  const update = () => setRevision(value => value + 1);
  const resetList = () => { setSelected(new Set()); setPage(1); };
  const filters = Object.values(applied).filter(Boolean).length + Number(status !== "all");
  const matchingSelected = (list.data?.applications ?? []).filter(row => row.profile && selected.has(row.id));
  const bulk = () => setOperation({ title: "Manage Selected Tipsters", options: [true, false].map(restricted => ({
    label: restricted ? "Disable publishing" : "Restore publishing", body: matchingSelected.map(row => ({
      action: "profile-control", id: row.id, control: "publication", restricted,
    })),
  })) });
  return <RecordWorkspace $compact $detailOpen={view.detailOpen}>
    <TipsterAdminToolbar section="Applications" onSectionChange={onSectionChange} onSettings={onSettings}>
      <SearchBar label="Search tipsters" value={search}
        onChange={event => { setSearch(event.currentTarget.value); resetList(); }} onSearch={update}
        filters={{ label: "Filters", dialogId: filterId, open: showFilters, count: filters, onOpen: () => { setDraft(applied); setDraftStatus(status); setShowFilters(true); } }} />
    </TipsterAdminToolbar><RecordFeedback>
      <AppLoading active={list.pending || detail.pending} />
      {(list.error || detail.error) && <p role="alert">{list.error ?? detail.error}</p>}
    </RecordFeedback>
    <CanonicalRecordList label="Tipsters" items={list.previous?.applications ?? []} identify={item => item.id}
      summary={item => ({ title: <TipsterName item={item} />, label: item.nickname ?? "Unnamed applicant",
        detail: [actionLabel(item.status), date(item.submittedAt), item.profile ? item.payoutVerifiedAt ? "Payout verified" : "Payout unverified" : null].filter(Boolean).join(" · ") })}
      count={list.previous?.total ?? 0} selected={selected} onSelect={setSelected} focused={id}
      page={page} hasMore={list.previous?.hasMore ?? false} onPage={next => { setSelected(new Set()); setPage(next); }} busy={list.pending}
      onOpen={(item, event) => { setId(item.id); setTab("Overview"); view.openDetail(event.currentTarget); }}
      toolbar={null} footer={<Button type="button" variant="secondary" disabled={!matchingSelected.length || list.pending} onClick={bulk}>
        Manage Selected Tipsters{matchingSelected.length ? ` (${matchingSelected.length})` : ""}
      </Button>} />
    <RecordDetails>{item && detail.data ? <RecordCard><RecordScroll>
      <RecordDetailHead><RecordBack onClick={view.closeDetail}>Tipsters</RecordBack><h2><TipsterName item={item} /></h2></RecordDetailHead>
      <RecordBody><Segmented role="tablist" aria-label="Tipster details">{tabs.map(value => <button type="button" key={value}
        role="tab" data-selected={tab === value || undefined} aria-selected={tab === value} onClick={() => setTab(value)}>{value}</button>)}</Segmented>
      {tab === "Overview" && <FactList>
        <Fact label="Status">{actionLabel(item.status)}</Fact><Fact label="Account">{item.account.phone ?? "—"}</Fact>
        <Fact label="Joined Goal Hint">{date(item.account.createdAt)}</Fact><Fact label="Tipster since">{date(item.profile?.createdAt)}</Fact>
        <Fact label="Publication">{item.profile && item.status === "approved" && !item.profile.publishingDisabledAt ? "Enabled" : "Restricted"}</Fact>
        <Fact label="Payout verification">{item.payoutVerifiedAt ? "Verified" : "Unverified"}</Fact>
        <Fact label="Rating">{detail.data.performance?.rating?.toFixed(1) ?? "No rating"}</Fact>
        {detail.data.performance && <><Fact label="Slips in the last 30 days">{detail.data.performance.published} published · {detail.data.performance.won} won</Fact>
          <Fact label="30-day win rate">{detail.data.performance.winRate ?? "—"}% · {detail.data.performance.settledCount} settled</Fact></>}
      </FactList>}
      {tab === "Application" && <FactList>
        <Fact label="Application status">{actionLabel(item.status)}</Fact><Fact label="Applied">{date(item.submittedAt)}</Fact>
        <Fact label="Account phone">{item.account.phone ?? "—"}</Fact><Fact label="Phone verification">{date(item.account.phoneVerifiedAt)}</Fact>
        <Fact label="Payout provider">{item.payoutProvider ?? "—"}</Fact><Fact label="Payout phone">{item.payoutPhone ?? "—"}</Fact>
        <Fact label="Account holder">{item.payoutAccountHolder ?? "—"}</Fact><Fact label="Payout verified">{date(item.payoutVerifiedAt)}</Fact>
        {item.decisionReason && <Fact label="Decision reason">{item.decisionReason}</Fact>}
      </FactList>}
      {tab === "Slips" && <TipsterSlipManagement id={item.id} />}
      {tab === "Earnings" && <><FactList>
        <Fact label="Clearing">{money(detail.data.earnings?.clearing ?? 0)}</Fact>
        <Fact label="Available">{money(detail.data.earnings?.available ?? 0)}</Fact><Fact label="Payout holds">{money(detail.data.earnings?.reserved ?? 0)}</Fact>
        <Fact label="Paid out">{money(detail.data.earnings?.paid ?? 0)}</Fact>
        <Fact label="Payout access">{item.profile?.payoutsRestrictedAt ? "Restricted" : "Enabled"}</Fact>
      </FactList><h3>Payout history</h3><FactList>{detail.data.payouts.map(payout => <Fact key={payout.id}
        label={date(payout.requestedAt) + " · " + actionLabel(payout.status)}>{money(payout.amountUgx)}
        {payout.transactionRef ? " · " + payout.transactionRef : ""}</Fact>)}</FactList></>}
      {tab === "Activity" && <FactList>{detail.data.activity.map(event => <Fact key={event.id} label={date(event.createdAt)}>
        {actionLabel(event.action)}{event.details?.reason ? " · " + event.details.reason : ""}</Fact>)}</FactList>}
      </RecordBody>
    </RecordScroll><RecordFooter>
      {profileActions(item).options.length > 0 && <Button type="button" variant="secondary" onClick={() => setOperation(profileActions(item))}>Manage Actions</Button>}
      {item.profile && <Button type="button" variant="quiet" onClick={() => setOperation({ title: "Delete or Erase", options: [
        { label: "All eligible slips", destructive: true, body: { action: "erase-slips", id: item.id, scope: "all", codes: [] } },
        { label: "Tipster profile", destructive: true, body: { action: "delete-profile", id: item.id } },
      ] })}>Delete or Erase</Button>}
    </RecordFooter></RecordCard> : <RecordEmpty>{detail.pending ? "Loading tipster…" : "Select a tipster."}</RecordEmpty>}</RecordDetails>
    {showFilters && <AdvancedFilterDialog id={filterId} open closeLabel="Close filters" onCancel={() => setShowFilters(false)}
      onReset={() => { setDraft({ verified: "", joinedSince: "", publication: "" }); setDraftStatus("all"); }}
      onApply={() => { setApplied(draft); setStatus(draftStatus); resetList(); setShowFilters(false); }}>
      <FilterDialogContent><FilterFieldRow>
        <SelectInput label="Status" value={draftStatus} onChange={event => setDraftStatus(event.currentTarget.value)}>
          {statuses.map(value => <option key={value} value={value.toLowerCase()}>{value}</option>)}
        </SelectInput>
        <SelectInput label="Payout verification" value={draft.verified} onChange={event => setDraft({ ...draft, verified: event.currentTarget.value })}>
          <option value="">All</option><option value="yes">Verified</option><option value="no">Unverified</option></SelectInput>
        <SelectInput label="Publication" value={draft.publication} onChange={event => setDraft({ ...draft, publication: event.currentTarget.value })}>
          <option value="">All</option><option value="enabled">Enabled</option><option value="disabled">Restricted</option></SelectInput>
        <TextInput label="Joined since" type="date" value={draft.joinedSince} onChange={event => setDraft({ ...draft, joinedSince: event.currentTarget.value })} />
      </FilterFieldRow></FilterDialogContent>
    </AdvancedFilterDialog>}
    {operation && <TipsterActionDialog operation={operation} onClose={() => setOperation(null)} onDone={update} />}
  </RecordWorkspace>;
}

export function TipsterSlipManagement({ id, onSectionChange, onSettings }: { id?: string; onSectionChange?: (section: TipsterSection) => void; onSettings?: () => void }) {
  const [search, setSearch] = useState(""), [state, setState] = useState("all"), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set()), [operation, setOperation] = useState<Operation | null>(null);
  const [focused, setFocused] = useState<Slip | null>(null), [detail, setDetail] = useState<Awaited<ReturnType<typeof readTipsterSlip>> | null>(null);
  const [error, setError] = useState<string | null>(null), [codeDialog, setCodeDialog] = useState(false);
  const workspace = !id && !!onSectionChange && !!onSettings, view = useRecordView();
  const query = new URLSearchParams({ scope: "slips", q: search, status: state, page: String(page), ...(id && { id }) });
  const list = useAdminRecords<SlipPage>(api + "?" + query, revision, 160);
  const refresh = () => { setRevision(value => value + 1); setSelected(new Set()); };
  const selectedCodes = [...selected];
  const moderate = (codes: string[]) => setOperation({ title: "Moderate Slips", options: [
    { label: "Hide selected slips", body: { action: "moderate-slips", status: "hidden", codes } },
    { label: "Restore selected slips", body: { action: "moderate-slips", status: "published", codes } },
    { label: "Suspend selected slips", body: { action: "moderate-slips", status: "suspended", codes } },
  ] });
  const listContent = <CanonicalRecordList label="Slips" items={list.previous?.items ?? []} identify={slip => slip.code}
      summary={slip => ({ title: date(slip.publication?.publishedAt ?? slip.createdAt), label: date(slip.createdAt) + " " + actionLabel(slip.status),
        detail: [slip.profile.application.nickname, actionLabel(slip.status), slip.publication ? slip.publication.selectionCount + " matches" : "Draft"].filter(Boolean).join(" · ") })}
      count={list.previous?.total ?? 0} selected={selected} onSelect={setSelected} focused={focused?.code ?? null}
      page={page} hasMore={list.previous?.hasMore ?? false} onPage={next => { setPage(next); setSelected(new Set()); }} busy={list.pending}
      onOpen={(slip, event) => { setFocused(slip); setDetail(null); if (workspace) view.openDetail(event.currentTarget); }}
      footer={workspace ? <><Button type="button" variant="secondary" disabled={!selected.size || list.pending} onClick={() => moderate(selectedCodes)}>Hide / Restore</Button>
        <Button type="button" variant="quiet" disabled={!selected.size || list.pending} onClick={() => setOperation({ title: "Delete or Erase", options: [
          { label: "Selected slips", destructive: true, body: { action: "erase-slips", scope: "selected", codes: selectedCodes } },
        ] })}>Delete or Erase</Button></> : undefined}
      toolbar={workspace ? <Inline><SelectInput label="Slip status" value={state} onChange={event => { setState(event.currentTarget.value); setPage(1); setSelected(new Set()); }}>
        {["all", "published", "hidden", "suspended", "draft"].map(value => <option key={value} value={value}>{actionLabel(value)}</option>)}
      </SelectInput></Inline> : <Stack $gap="sm"><SearchBar label="Search slips by code" value={search} onChange={event => {
        setSearch(event.currentTarget.value); setPage(1); setSelected(new Set());
      }} onSearch={refresh} />
        <Inline><SelectInput label="Slip status" value={state} onChange={event => { setState(event.currentTarget.value); setPage(1); setSelected(new Set()); }}>
          {["all", "published", "hidden", "suspended", "draft"].map(value => <option key={value} value={value}>{actionLabel(value)}</option>)}
        </SelectInput><Button type="button" variant="secondary" disabled={!selected.size} onClick={() => moderate(selectedCodes)}>Hide / Restore</Button>
          <Button type="button" variant="quiet" disabled={!selected.size && !id} onClick={() => setOperation({ title: "Delete or Erase", options: [
            ...(selected.size ? [{ label: "Selected slips", destructive: true, body: { action: "erase-slips", scope: "selected", codes: selectedCodes, ...(id && { id }) } }] : []),
            ...(id ? [{ label: "All eligible slips", destructive: true, body: { action: "erase-slips", scope: "all", id, codes: [] } }] : []),
          ] })}>Delete or Erase</Button></Inline></Stack>} />
  const detailContent = focused && <FactList>
    <Fact label="Slip status">{actionLabel(focused.status)}</Fact><Fact label="Purchase records">{focused._count.purchases}</Fact>
    {focused.moderationReason && <Fact label="Moderation reason">{focused.moderationReason}</Fact>}
    {focused.publication && <Fact label="Published selection count">{focused.publication.selectionCount}</Fact>}
    {focused.publication && <Fact label="Booking codes"><Button type="button" variant="secondary" onClick={() => void readTipsterSlip(focused.code)
      .then(value => { setDetail(value); setCodeDialog(true); }).catch(issue => setError(issue instanceof Error ? issue.message : "Unable to open slip."))}>
      Manage Booking Codes</Button></Fact>}
  </FactList>;
  return workspace ? <RecordWorkspace $compact $detailOpen={view.detailOpen} aria-busy={list.pending || undefined}>
    <TipsterAdminToolbar section="Slip moderation" onSectionChange={onSectionChange!} onSettings={onSettings!}>
      <SearchBar label="Search slips by code" value={search} onChange={event => { setSearch(event.currentTarget.value); setPage(1); setSelected(new Set()); }} onSearch={refresh} />
    </TipsterAdminToolbar>
    <RecordFeedback><AppLoading active={list.pending} />{(error || list.error) && <p role="alert">{error ?? list.error}</p>}</RecordFeedback>
    {listContent}
    <RecordDetails>{focused ? <RecordCard><RecordScroll><RecordDetailHead><RecordBack onClick={view.closeDetail}>Slips</RecordBack>
      <h2>{date(focused.publication?.publishedAt ?? focused.createdAt)} · {focused.profile.application.nickname}</h2></RecordDetailHead>
      <RecordBody>{detailContent}</RecordBody></RecordScroll><RecordFooter>
        {focused.publication && <Button type="button" variant="secondary" onClick={() => void readTipsterSlip(focused.code)
          .then(value => { setDetail(value); setCodeDialog(true); }).catch(issue => setError(issue instanceof Error ? issue.message : "Unable to open slip."))}>Manage Booking Codes</Button>}
      </RecordFooter></RecordCard> : <RecordEmpty>Select a slip.</RecordEmpty>}</RecordDetails>
    {operation && <TipsterActionDialog operation={operation} onClose={() => setOperation(null)} onDone={refresh} />}
    {codeDialog && focused && detail && <SlipBookmakerCodesDialog initial={detail.codes ?? []} locale="en" onClose={() => setCodeDialog(false)}
      onSave={async values => { await adminRecordAction(api, { action: "bookmaker-codes", code: focused.code,
        codes: values.map(({ id, code }) => ({ bookmakerId: id, code })) }); }} />}
  </RecordWorkspace> : <Stack $gap="sm">
    <AppLoading active={list.pending} />{(error || list.error) && <p role="alert">{error ?? list.error}</p>}
    {listContent}{detailContent}
    {operation && <TipsterActionDialog operation={operation} onClose={() => setOperation(null)} onDone={refresh} />}
    {codeDialog && focused && detail && <SlipBookmakerCodesDialog initial={detail.codes ?? []} locale="en" onClose={() => setCodeDialog(false)}
      onSave={async values => { await adminRecordAction(api, { action: "bookmaker-codes", code: focused.code,
        codes: values.map(({ id, code }) => ({ bookmakerId: id, code })) }); }} />}
  </Stack>;
}
