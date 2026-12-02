"use client";

import { useId, useState } from "react";
import styled from "styled-components";
import { ChevronLeftIcon, UserPlusIcon } from "@/components/ui/icons";
import { localUgandaPhone } from "@/domain/phone";
import type { UserDirectoryQuery } from "@/domain/user-directory";
import { media } from "@/styles/theme";
import { ActionButton } from "../admin-form";
import { ActionNotices, ManualCodeForm, useCodeAction } from "../code-tools";
import { TextAction } from "../desk-styles";
import { UserDirectoryFilters, UserReviewAccountRow, type UserReviewAccount } from "../user-directory-parts";
import { RecordCard, RecordDetails, RecordEmpty, RecordFeedback, RecordHead,
  RecordList, RecordListFooter, RecordListScroll, RecordListTools, RecordWorkspace } from "../record-workspace";
import { UserDetail } from "../user-detail";
import { UserReviewDialog } from "../user-review-dialog";
import { reviewNow, samplePlans, type UserReviewRecord, type useUserDemo } from "./demo-state";

type Demo = ReturnType<typeof useUserDemo>;
type Filters = Omit<UserDirectoryQuery, "search">;
const emptyFilters: Filters = { status: "all", access: "all", plan: "all", recent: "all" };
const statusLabels: Readonly<Record<string, string>> = { open: "Open", blocked: "Blocked", erased: "Erased" };
const accessLabels = { active: "Active access", queued: "Queued access", none: "No current access" };

function accessFor(record: UserReviewRecord) {
  return record.detail.codes.find(code => code.status === "active") ?? record.detail.codes.find(code => code.status === "queued");
}

function matches(record: UserReviewRecord, search: string, filters: Filters) {
  const period = accessFor(record), access = period?.status ?? "none";
  if (filters.status !== "all" && record.status !== filters.status || filters.access !== "all" && access !== filters.access) return false;
  const assignedPackages = record.detail.codes.filter(code => code.status === "active" || code.status === "queued")
    .map(code => samplePlans.find(plan => plan.name === code.planName)).filter(plan => plan !== undefined);
  if (filters.plan !== "all" && (filters.plan === "none" ? assignedPackages.length > 0
    : !assignedPackages.some(plan => plan.id === filters.plan || plan.name === filters.plan))) return false;
  if (filters.recent !== "all" && reviewNow - new Date(record.lastSignInAt).getTime() > Number(filters.recent) * 86_400_000) return false;
  const text = [record.id, record.phone, record.phone ? localUgandaPhone(record.phone) : "", statusLabels[record.status], record.network ?? "Network unknown",
    accessLabels[access as keyof typeof accessLabels], period?.planName,
    ...record.detail.codes.flatMap(code => [code.reference, code.planName]),
    ...record.detail.submissions.map(payment => payment.reference)].join(" ").toLowerCase();
  const phoneQuery = search.replace(/[\s+().-]/gu, "");
  if (/^\d+$/u.test(phoneQuery) && (record.phone?.includes(phoneQuery) || record.phone && localUgandaPhone(record.phone).includes(phoneQuery))) return true;
  return search.trim().toLowerCase().split(/\s+/u).every(word => text.includes(word));
}

export function UserReviewWorkbench({ variant, demo }: { variant: string; demo: Demo }) {
  const id = useId(), action = useCodeAction(undefined, { request: demo.request, localOnly: true });
  const [selectedId, setSelectedId] = useState(demo.users[0]?.id ?? "");
  const [search, setSearch] = useState(""), [filters, setFilters] = useState<Filters>(emptyFilters);
  const [mobileDetail, setMobileDetail] = useState(false), [adding, setAdding] = useState(false);
  const listed = demo.users.filter(record => matches(record, search, filters));
  const selected = listed.find(record => record.id === selectedId) ?? listed[0];
  const filtered = !!search || Object.values(filters).some(value => value !== "all");
  const formId = `${id}-add-user`;
  function select(record: UserReviewRecord) { action.clearFeedback(); setSelectedId(record.id); setMobileDetail(true); }

  return <ReviewWorkspace data-user-review-workspace data-user-design={variant} $selected={mobileDetail} data-analytics-ignore>
    <RecordHead><h1>Users</h1><ActionButton type="button" onClick={() => { action.clearFeedback(); setAdding(true); }}><UserPlusIcon />Grant access / add user</ActionButton></RecordHead>
    {(action.notice || action.message) && <RecordFeedback><ActionNotices action={action} /></RecordFeedback>}
    <RecordList data-review-directory aria-label="User directory">
      <RecordListTools><UserDirectoryFilters query={{ ...filters, search }} plans={samplePlans} onQueryChange={({ search: nextSearch, ...nextFilters }) => { setSearch(nextSearch); setFilters(nextFilters); }} /></RecordListTools>
      <RecordListScroll aria-label="Users" data-review-user-list tabIndex={0}>
        {listed.length ? listed.map(record => {
          const period = accessFor(record);
          const account: UserReviewAccount = { ...record, access: period?.status === "active" ? "active" : period?.status === "queued" ? "queued" : "none", planNames: period ? [period.planName] : [] };
          return <li key={record.id}><UserReviewAccountRow account={account} selected={selected?.id === record.id} onSelect={() => select(record)} /></li>;
        }) : <li><RecordEmpty><h2>No matching users</h2><p>Try another search or clear the filters.</p></RecordEmpty></li>}
      </RecordListScroll>
      <RecordListFooter><span role="status" aria-live="polite">{listed.length} of {demo.users.length} users</span>{filtered && <TextAction type="button" onClick={() => { setSearch(""); setFilters(emptyFilters); }}>Clear filters</TextAction>}</RecordListFooter>
    </RecordList>
    <RecordDetails data-review-account aria-label="Selected user">
      {selected ? <UserDetail key={selected.id} account={selected.detail} plans={samplePlans} action={action} presentation="compact-dialog" network={selected.network}
        onDeleted={() => setSelectedId(demo.users.find(record => record.id !== selected.id)?.id ?? "")}
        back={<MobileBack type="button" onClick={() => setMobileDetail(false)}><ChevronLeftIcon />Users</MobileBack>} />
        : <RecordCard><RecordEmpty><h2>Select a user</h2><p>Choose an account to see details and actions.</p></RecordEmpty></RecordCard>}
    </RecordDetails>
    <UserReviewDialog open={adding} title="Grant access / add user" onClose={() => { if (!action.busy) setAdding(false); }} busy={action.busy}
      footer={<><ActionButton type="button" disabled={action.busy} onClick={() => setAdding(false)}>Cancel</ActionButton><ActionButton type="submit" form={formId} $variant="primary" disabled={action.busy}>Grant access</ActionButton></>}>
      {action.message && <ActionNotices action={action} />}<ManualCodeForm plans={samplePlans} action={action} formId={formId} externalActions compact onSaved={() => setAdding(false)} />
    </UserReviewDialog>
  </ReviewWorkspace>;
}

const ReviewWorkspace = styled(RecordWorkspace)<{ $selected: boolean }>`
  ${RecordHead} > h1 { position: static; inline-size: auto; block-size: auto; margin: 0; padding: 0; overflow: visible; clip: auto; clip-path: none; white-space: normal; }
  ${RecordHead} > button { margin-inline-start: auto; }
  ${media.belowDesktop} {
    > [data-review-directory] { display: ${({ $selected }) => $selected ? "none" : "grid"}; }
    > [data-review-account] { display: ${({ $selected }) => $selected ? "grid" : "none"}; }
  }
`;
const MobileBack = styled(ActionButton)`justify-self: start; ${media.desktop} { display: none; }`;
