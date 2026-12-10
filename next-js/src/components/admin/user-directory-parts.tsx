"use client";

import { useId, useState, type ReactNode } from "react";
import { SearchBar, type SearchBarProps } from "@/components/ui/search-bar";
import { AdvancedFilterDialog, FilterDialogContent, FilterDialogSection, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { authCopy } from "@/i18n/messages/auth";
import styled from "styled-components";
import Link from "@/components/navigation/navigation-link";
import { MobileMoneyLogo } from "@/components/members/mobile-money-logo";
import { GlobeIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { formatPhone, type MobileNetwork } from "@/domain/phone";
import { emptyUserDirectoryQuery, type UserAccess, type UserDirectoryAccount, type UserDirectoryQuery } from "@/domain/user-directory";
import { formatPeriodEnd } from "@/domain/subscription-period";
import { formatCompactKampalaTimestamp, formatSubscriptionExpiry } from "@/domain/subscription-expiry";
import type { SubscriptionPlanView } from "@/domain/subscription-plans";
import { Badge } from "./admin-form";
import { FloatingField } from "./floating-field";
import { RecordItem, RecordItemMeta, RecordItemTitle, RecordRowContent } from "./record-workspace";
import { CopyContact } from "./copy-text-button";
import { DirectoryCheckbox } from "./user-styles";

const statusLabels: Readonly<Record<string, string>> = { open: "Open", blocked: "Blocked", erased: "Erased" };
const accessLabels = { active: "Active access", queued: "Queued access", none: "No current access" } as const;
export type UserReviewAccount = UserDirectoryAccount & {
  access: UserAccess; planNames: readonly string[]; network: MobileNetwork | null;
};

export function UserDirectoryFilters({ query, plans, onQueryChange, onSearch, trailingAction, actions, showTrialFilter = false }: {
  query: UserDirectoryQuery; plans: readonly SubscriptionPlanView[]; onQueryChange: (query: UserDirectoryQuery) => void;
  onSearch?: () => void; trailingAction?: ReactNode; actions?: SearchBarProps["actions"]; showTrialFilter?: boolean;
}) {
  const dialogId = useId(), [open, setOpen] = useState(false), [draft, setDraft] = useState(query);
  const filterCount = Number(query.status !== "all") + Number(query.access !== "all") + Number(query.plan !== "all") + Number(query.recent !== "all");
  const planOptions = plans.map(plan => ({ value: plan.id, label: plan.name }));
  const initialDraft = { ...query, plan: plans.find(plan => plan.name === query.plan)?.id ?? query.plan };
  if (initialDraft.plan !== "all" && initialDraft.plan !== "none" && !planOptions.some(plan => plan.value === initialDraft.plan)) {
    planOptions.push({ value: initialDraft.plan, label: "Previously selected package" });
  }
  return <Filters data-user-review-filters data-user-search role="search" aria-label="Search and filter users">
    <SearchBar label="Search users" value={query.search} onChange={event => onQueryChange({ ...query, search: event.currentTarget.value })}
      submitLabel="Search" onSearch={onSearch ?? (() => onQueryChange(query))} maxLength={120} autoComplete="off" trailingAction={trailingAction}
      actions={actions ?? []}
      filters={{ label: "Filters", accessibleLabel: "Filter users", dialogId, open, count: filterCount, showLabel: true,
        onOpen: () => { setDraft(initialDraft); setOpen(true); } }} />
    {open && <AdvancedFilterDialog id={dialogId} open onCancel={() => setOpen(false)} closeLabel="Close user filters"
      onApply={() => { onQueryChange({ ...draft, search: query.search }); setOpen(false); }}
      onReset={() => setDraft({ ...emptyUserDirectoryQuery, search: query.search })}>
      <FilterDialogContent>
        <FilterDialogSection><DirectoryChoices label="Account status" value={draft.status} onChange={status => setDraft({ ...draft, status })}
          choices={[["all", "All"], ["open", "Open"], ["blocked", "Blocked"], ["erased", "Erased"]]} /></FilterDialogSection>
        <FilterDialogSection><DirectoryChoices label="Access periods" value={draft.access} onChange={access => setDraft({ ...draft, access })}
          choices={[["all", "All"], ["active", "Active"], ...(showTrialFilter ? [["active-trial", "Active free trial"]] as const : []),
            ["queued", "Queued"], ["none", "No current access"]]} /></FilterDialogSection>
        <FilterDialogSection><FloatingField label="Package"><select value={draft.plan} onChange={event => setDraft({ ...draft, plan: event.currentTarget.value })}>
          <option value="all">All packages</option><option value="none">No package</option>
          {planOptions.map(plan => <option key={plan.value} value={plan.value}>{plan.label}</option>)}
        </select></FloatingField></FilterDialogSection>
        <FilterDialogSection>
          <DirectoryChoices label={authCopy.lastLogin} value={draft.recent} onChange={recent => setDraft({ ...draft, recent })}
            choices={[["all", "Any time"], ["1", "24 hours"], ["7", "7 days"], ["30", "30 days"]]}
            description="Rolling periods ending now. Each day is 24 hours and includes both endpoints." />
        </FilterDialogSection>
      </FilterDialogContent>
    </AdvancedFilterDialog>}
  </Filters>;
}

function DirectoryChoices<Value extends string>({ label, value, choices, onChange, description }: {
  label: string; value: Value; choices: readonly (readonly [Value, string])[];
  onChange: (value: Value) => void; description?: string;
}) {
  const id = useId(), descriptionId = description ? `${id}-description` : undefined;
  return <FilterSection aria-describedby={descriptionId}><legend>{label}</legend>
    <ChoiceGroup>{choices.map(([choice, text]) => <Choice key={choice}>
      <input type="radio" name={id} value={choice} checked={value === choice} onChange={() => onChange(choice)} />{text}
    </Choice>)}</ChoiceGroup>
    {description && <FilterDescription id={descriptionId}>{description}</FilterDescription>}
  </FilterSection>;
}

export function UserAccountRow({ account, asOf, selected, href, checked, disabled, onCheck, onAccountClick }: {
  account: UserDirectoryAccount; asOf: Date; selected: boolean; href: string; checked: boolean; disabled: boolean;
  onCheck: (checked: boolean) => void;
  onAccountClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const identity = account.phone ? `+${formatPhone(account.phone)}` : account.status === "erased"
    ? "Erased account" : "Account without a phone number";
  const signedIn = new Date(account.lastSignInAt || "");
  return <ManageableRow data-user-row={account.id} data-current={selected || undefined}>
    <RowCheck><DirectoryCheckbox type="checkbox" aria-label={`Select ${identity}`} checked={checked} disabled={disabled}
      onChange={event => onCheck(event.currentTarget.checked)} /></RowCheck>
    <Identity as={Link} href={href} prefetch={false} scroll={false} aria-current={selected ? "true" : undefined}
      data-user-open onClick={event => onAccountClick(event)}>
      <span>{identity}</span>
      <RowMetadata data-user-row-meta>
        <span>{account.access === "none" ? "No access" : accessLabels[account.access]}</span><span aria-hidden="true"> · </span>
        <span data-user-last-sign-in>{Number.isFinite(+signedIn) ? <>{authCopy.lastLogin} <time dateTime={account.lastSignInAt}>
          <span aria-hidden="true">{formatCompactKampalaTimestamp(signedIn, asOf)}</span>
          <VisuallyHidden>{formatSubscriptionExpiry(signedIn)}</VisuallyHidden>
        </time></> : authCopy.noLoginRecorded}</span>
      </RowMetadata>
      {account.trialEndsAt && <RowMetadata>Free trial until{" "}
        <time dateTime={account.trialEndsAt}>{formatSubscriptionExpiry(new Date(account.trialEndsAt))}</time>
      </RowMetadata>}
    </Identity>
    <CopyContact phone={account.phone} />
  </ManageableRow>;
}

export function UserReviewAccountRow({ account, selected, onSelect }: {
  account: UserReviewAccount; selected: boolean; onSelect: () => void;
}) {
  const networkLabel = account.network === "mtn" ? "MTN network" : account.network === "airtel" ? "Airtel network" : "Network unknown";
  const content = <RecordRowContent
    icon={<span data-review-network role="img" aria-label={networkLabel} title={networkLabel}>{account.network ? <MobileMoneyLogo network={account.network} /> : <GlobeIcon />}</span>}
    primary={<><RecordItemTitle data-review-phone>{account.phone ? `+${formatPhone(account.phone)}` : "Erased account"}</RecordItemTitle>
      <Badge data-review-row-status data-user-status={account.status} $tone={account.status === "open" ? "good" : account.status === "blocked" ? "warning" : "muted"}>{statusLabels[account.status] ?? "Unknown"}</Badge></>}
    secondary={<span data-review-row-meta>{account.planNames.length ? account.planNames.join(", ") : accessLabels[account.access]} · <span data-user-last-sign-in>{authCopy.lastLogin} <time dateTime={account.lastSignInAt}>{formatPeriodEnd(new Date(account.lastSignInAt))}</time></span></span>} />;
  const attributes = { "data-review-user-row": account.id, "data-user-row": account.id };
  return <RecordItem {...attributes} type="button" aria-current={selected ? "true" : undefined} onClick={onSelect}>{content}</RecordItem>;
}

const Filters = styled.div`
  display: grid; min-inline-size: 0;
`;
const ChoiceGroup = styled.div`
  display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1);
`;
const Choice = styled.label`
  display: inline-flex; align-items: center; gap: var(--gh-spacing-1);
  padding-inline: var(--gh-spacing-1_5); min-block-size: var(--form-control-height);
  border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
  font-size: var(--gh-font-secondary); cursor: pointer;
  > input { margin: 0; accent-color: ${({ theme }) => theme.color.link}; }
  &:has(> input:checked) { color: ${({ theme }) => theme.color.link}; background: ${({ theme }) => theme.color.brandSoft}; }
`;
const FilterDescription = styled.p`
  margin: var(--gh-spacing-1) 0 0; color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-caption);
`;
const ManageableRow = styled.div`
  --directory-row-block-inset: var(--gh-spacing-1);
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; min-inline-size: 0;
  gap: var(--gh-spacing-1); min-block-size: var(--form-control-height); padding-inline: var(--directory-row-inset);
  &[data-current] { background: ${({ theme }) => theme.color.brandSoft}; }
`;
const Identity = styled(RecordItemTitle)`
  display: grid; align-content: start; align-self: stretch; gap: var(--gh-spacing-0_25);
  min-block-size: var(--form-control-height); padding-block: var(--directory-row-block-inset);
  color: ${({ theme }) => theme.color.text}; text-decoration: none; font-variant-numeric: tabular-nums;
  &:hover > :first-child { color: ${({ theme }) => theme.color.link}; text-decoration: underline; }
  &:focus-visible { outline: var(--gh-stroke-strong) solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_5)); }
`;
const RowMetadata = styled(RecordItemMeta)`font-weight: var(--gh-weight-body); line-height: var(--gh-leading-label);`;
const RowCheck = styled.label`
  display: grid; place-items: start; align-self: stretch;
  min-inline-size: var(--gh-size-7); min-block-size: var(--form-control-height);
  padding-block: calc(var(--directory-row-block-inset) + var(--gh-spacing-1_5)) var(--directory-row-block-inset);
  padding-block-start: calc(var(--directory-row-block-inset) + (1lh - 1cap) / 2);
  cursor: pointer;
`;
