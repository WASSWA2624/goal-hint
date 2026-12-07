"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import styled from "styled-components";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { SelectInput, TextInput } from "@/components/ui/controls";
import { AlertIcon, BellIcon, CopyIcon, FilterIcon, GearIcon, MoreIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { SearchBar } from "@/components/ui/search-bar";
import { ShowMore } from "@/components/ui/show-more";
import { appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { invalidatePublicCommunications } from "@/components/communications/communication-refresh";
import { CommunicationBody } from "@/components/communications/communication-dialog";
import { communicationActions, communicationPriorityLabels, communicationStatuses, communicationStatusLabels,
  communicationTypes, communicationTypeLabels, type CommunicationConfig, type CommunicationConflict, type CommunicationItem,
  type CommunicationListItem, type CommunicationSettings, type CommunicationStats } from "@/domain/communications";
import { useMessages } from "@/i18n/use-messages";
import { ActionButton, CheckField, FieldError, FieldRow, FormStack, Hint, postAdmin, replyMessage } from "./admin-form";
import {
  communicationAdminApi, communicationHref, communicationQueryDefaults, communicationQueryParams, communicationReadDeadline, communicationReadMessage,
  communicationSearchDelay, isCommunicationAccessError, readCommunications, type CommunicationDetails, type CommunicationDirectory, type CommunicationQuery,
} from "./communication-admin-state";
import { CommunicationConflictDialog, communicationClock, communicationDate, CommunicationPreviewDialog, CommunicationStatus,
  CommunicationTargetFacts, communicationTitle, communicationWeekdays } from "./communication-review";
import { Panel, PanelBody, PanelHead } from "./desk-styles";
import { RecordPrimaryAction, RecordToolbar } from "./record-toolbar";
import { RecordBack, RecordBody, RecordCard, RecordDetailHead, RecordDetails, RecordEmpty, RecordFeedback, RecordItem, RecordItemTitle,
  RecordList, RecordListScroll, RecordMobile, RecordRowContent, RecordScroll, RecordWorkspace, useRecordView } from "./record-workspace";
import { ReviewFacts } from "./referral-review-styles";
import { UserActionMenu, UserMenuButton } from "./user-action-menu";

const emptyItems: readonly CommunicationListItem[] = [];
const sortLabels = { updated: "Recently updated", schedule: "Publication date", priority: "Priority" };
const actionLabels = { edit: "Edit", duplicate: "Duplicate draft", suspend: "Suspend", resume: "Resume",
  cancel: "Cancel publication", archive: "Archive", delete: "Delete" };
type RowAction = keyof typeof actionLabels;
type ActionItem = Pick<CommunicationListItem, "id" | "status" | "version" | "title" | "type">;
type PendingAction = { action: Exclude<RowAction, "edit">; item: ActionItem };
type Conflict = { conflicts: CommunicationConflict[]; confirmation: string; config: CommunicationConfig };
const confirmationIcons = { duplicate: CopyIcon, suspend: BellIcon, resume: BellIcon, cancel: AlertIcon, archive: AlertIcon, delete: TrashIcon };
const rowTitle = (item: ActionItem) => item.title || communicationTypeLabels[item.type];

export function CommunicationWorkspace({ initialQuery, initialId }: { initialQuery: CommunicationQuery; initialId?: string }) {
  const id = useId(), messages = useMessages(), router = useRouter();
  const settingsDialogId = `${id}-settings`;
  const view = useRecordView({ initiallyOpen: !!initialId });
  const [query, setQuery] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery.q);
  const [draftFilters, setDraftFilters] = useState<CommunicationQuery | null>(null);
  const [listing, setListing] = useState<CommunicationDirectory | null>(null);
  const [selectedId, setSelectedId] = useState(initialId);
  const [detail, setDetail] = useState<CommunicationDetails | null>(null);
  const [listBusy, setListBusy] = useState(true);
  const [detailBusy, setDetailBusy] = useState(!!initialId);
  const [accessEnded, setAccessEnded] = useState(false);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [changeSettings, setChangeSettings] = useState(false);
  const [preview, setPreview] = useState(false);
  const [listRequest, setListRequest] = useState({ revision: 0, delay: 0 });
  const [detailRevision, setDetailRevision] = useState(0);
  const listController = useRef<AbortController>(null);
  const detailController = useRef<AbortController>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const listScroll = useRef<HTMLOListElement>(null);
  const detailsScroll = useRef<HTMLDivElement>(null);
  const listScope = communicationQueryParams(query).toString();
  const paging = useAppendRequest(listScope + ":" + listRequest.revision, communicationReadDeadline);
  const rows = listing?.items ?? emptyItems;
  const selected = detail?.item.id === selectedId ? detail : null;
  const ConfirmationIcon = pending && confirmationIcons[pending.action];
  const endAccess = useCallback((message: string) => {
    const list = listController.current, detail = detailController.current;
    listController.current = null;
    detailController.current = null;
    list?.abort();
    detail?.abort();
    setAccessEnded(true);
    setListing(null);
    setDetail(null);
    setChangeSettings(false);
    setPending(null);
    setConflict(null);
    setListError(message);
  }, []);

  useEffect(() => {
    if (accessEnded) return;
    const controller = new AbortController();
    listController.current = controller;
    const timer = window.setTimeout(() => {
      void readCommunications<CommunicationDirectory>(new URLSearchParams(listScope), controller).then(page => {
        if (listController.current !== controller) return;
        setListing(page);
        setListBusy(false);
      }).catch(error => {
        if (listController.current !== controller) return;
        const message = communicationReadMessage(error);
        if (isCommunicationAccessError(error)) endAccess(message);
        else setListError(message);
        setListBusy(false);
      });
    }, listRequest.delay);
    return () => {
      if (listController.current === controller) listController.current = null;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accessEnded, endAccess, listRequest, listScope]);

  useEffect(() => {
    if (accessEnded || !selectedId) return;
    const controller = new AbortController();
    detailController.current = controller;
    void readCommunications<CommunicationDetails>(new URLSearchParams({ id: selectedId }), controller).then(reply => {
      if (detailController.current !== controller) return;
      setDetail(reply);
      setDetailBusy(false);
    }).catch(error => {
      if (detailController.current !== controller) return;
      const message = communicationReadMessage(error);
      if (isCommunicationAccessError(error)) endAccess(message);
      else setDetailError(message);
      setDetailBusy(false);
    });
    return () => {
      if (detailController.current === controller) detailController.current = null;
      controller.abort();
    };
  }, [accessEnded, detailRevision, endAccess, selectedId]);

  function reloadList(next: CommunicationQuery, delay = 0, resetScroll = false) {
    const previous = listController.current;
    listController.current = null;
    previous?.abort();
    paging.cancel();
    if (resetScroll) listScroll.current?.scrollTo({ top: 0 });
    setQuery(next);
    setListBusy(true);
    setListError("");
    setListRequest(current => ({ revision: current.revision + 1, delay }));
  }

  function reloadDetail(next: string) {
    const previous = detailController.current;
    detailController.current = null;
    previous?.abort();
    setSelectedId(next);
    setDetailBusy(true);
    setDetailError("");
    setDetailRevision(current => current + 1);
  }

  function showMore() {
    const cursor = listing?.nextCursor;
    if (!cursor || listBusy || accessEnded) return;
    const params = new URLSearchParams(listScope);
    params.set("cursor", cursor);
    void paging.append(async signal => {
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      try {
        const page = await readCommunications<CommunicationDirectory>(params, controller);
        signal.throwIfAborted();
        setListing(current => current?.nextCursor === cursor
          ? { ...page, items: appendUniqueRecords(current.items, page.items, item => item.id) } : current);
      } catch (error) {
        if (!signal.aborted && isCommunicationAccessError(error)) endAccess(communicationReadMessage(error));
        throw error;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    });
  }

  function closeFilters() {
    setDraftFilters(null);
    requestAnimationFrame(() => searchTrigger.current?.focus({ preventScroll: true }));
  }

  function selectAction(item: ActionItem, action: RowAction) {
    if (action === "edit") {
      router.push(communicationHref(query, item.id, true));
      return;
    }
    setNotice("");
    setActionError("");
    setPending({ action, item });
  }

  async function confirmAction(conflictConfirmation?: string) {
    if (!pending || running) return;
    const { item, action } = pending;
    setRunning(true);
    setActionError("");
    const reply = await postAdmin(communicationAdminApi, { action, id: item.id, version: item.version, confirmation: true,
      ...(conflictConfirmation ? { conflictConfirmation } : {}) });
    if (!reply.ok) {
      if (reply.status === 401 || reply.status === 403) {
        endAccess(replyMessage(reply, "The communication could not be updated."));
        setRunning(false);
        return;
      }
      if (reply.status === 409 && Array.isArray(reply.body.conflicts) && typeof reply.body.conflictConfirmation === "string") {
        try {
          const current = selected?.item;
          const config = current?.id === item.id && current.version === item.version ? current.config
            : (await readCommunications<CommunicationDetails>(new URLSearchParams({ id: item.id }), new AbortController())).item.config;
          setConflict({ conflicts: reply.body.conflicts as CommunicationConflict[], confirmation: reply.body.conflictConfirmation, config });
        } catch (failure) {
          const message = communicationReadMessage(failure);
          if (isCommunicationAccessError(failure)) endAccess(message);
          else {
            setConflict(null);
            setActionError(message);
          }
        }
      } else {
        setConflict(null);
        setActionError(replyMessage(reply, "The communication could not be updated."));
      }
      setRunning(false);
      return;
    }
    setRunning(false);
    setPending(null);
    setConflict(null);
    invalidatePublicCommunications();
    setNotice(action === "duplicate" ? "Draft duplicated." : action === "delete" ? "Communication deleted." : "Communication updated.");
    reloadList(query);
    if (action === "delete" && selectedId === item.id) {
      detailController.current?.abort();
      detailController.current = null;
      setSelectedId(undefined);
      setDetail(null);
      setDetailBusy(false);
    } else if (action === "duplicate") {
      const duplicate = reply.body.item as CommunicationItem | undefined;
      if (duplicate?.id) reloadDetail(duplicate.id);
    } else if (selectedId === item.id) reloadDetail(item.id);
  }

  function closePending() {
    setPending(null);
    setConflict(null);
    setActionError("");
  }

  return <RecordWorkspace $compact $detailOpen={view.detailOpen}>
    <RecordToolbar>
      <h1>Communications</h1>
      <SearchBar label="Search" placeholder="Search" aria-label="Search communications" submitLabel="Search" value={search} maxLength={100}
        disabled={accessEnded} onSearch={() => reloadList({ ...query, q: search.trim() }, 0, true)}
        onChange={event => {
          const value = event.currentTarget.value;
          setSearch(value);
          if (value.trim() !== query.q) reloadList({ ...query, q: value.trim() }, communicationSearchDelay, true);
        }}
        filterButtonRef={searchTrigger}
        filters={{ label: "Filters", dialogId: `${id}-filters`, open: draftFilters !== null, onOpen: () => setDraftFilters(query),
          count: Number(Boolean(query.type)) + Number(Boolean(query.status)) + Number(query.sort !== "updated") }}
        trailingAction={<RecordPrimaryAction label="Create" icon={<PlusIcon />} disabled={accessEnded}
          onClick={() => router.push(communicationHref(query, undefined, true))} />}
        actions={[{ label: "Delivery settings", icon: <GearIcon />, hasPopup: "dialog", controls: settingsDialogId, expanded: changeSettings,
          disabled: !listing?.settings || accessEnded, onClick: () => setChangeSettings(true) }]} />
    </RecordToolbar>
    {(notice || listError || actionError && !pending) && <RecordFeedback>
      {notice && <p role="status">{notice}</p>}
      {(listError || actionError && !pending) && <FieldError role="alert">{listError || actionError}</FieldError>}
      {listError && !accessEnded && <ActionButton type="button" onClick={() => reloadList(query)}>Retry list</ActionButton>}
    </RecordFeedback>}
    <RecordList aria-label="Communication directory" aria-busy={!accessEnded && (listBusy || paging.loading || running)}>
      <RecordListScroll ref={listScroll} aria-label="Communications" tabIndex={0}>
        {rows.map(item => <ListRow key={item.id}>
          <RecordItem aria-controls={`${id}-detail`} aria-current={item.id === selectedId ? "true" : undefined}
            onClick={event => {
              if (item.id !== selectedId || detailError) reloadDetail(item.id);
              view.openDetail(event.currentTarget);
              detailsScroll.current?.scrollTo({ top: 0 });
            }}>
            <RecordRowContent icon={<BellIcon />} primary={<><RecordItemTitle>{rowTitle(item)}</RecordItemTitle><CommunicationStatus status={item.status} /></>}
              secondary={<>{communicationTypeLabels[item.type]} · {communicationPriorityLabels[item.priority]}
                {item.publishAt && <> · <time dateTime={item.publishAt}>
                  {communicationDate(item.publishAt, item.timeZone)}</time></>}</>} />
          </RecordItem>
          <CommunicationMenu item={item} disabled={running || accessEnded} onAction={selectAction} />
        </ListRow>)}
        {!rows.length && !listBusy && !listError && <li><RecordEmpty>{listScope ? "No matching communications." : "No communications yet."}</RecordEmpty></li>}
        {listing?.nextCursor && <li><ShowMore hasMore messages={messages} scope={listScope} label="Load more" disabled={listBusy || accessEnded}
          loading={paging.loading} failed={paging.failed} retryable={paging.retryable} onShowMore={showMore} /></li>}
      </RecordListScroll>
    </RecordList>
    <RecordDetails id={`${id}-detail`} aria-label="Communication details" aria-busy={!accessEnded && detailBusy}>
      <RecordBack onClick={view.closeDetail}>Back to communications</RecordBack>
      <RecordCard>
        <RecordScroll ref={detailsScroll} tabIndex={0} aria-label="Selected communication">
          {detailError && <RecordFeedback><FieldError role="alert">{detailError}</FieldError>
            {selectedId && !accessEnded && <ActionButton type="button" onClick={() => reloadDetail(selectedId)}>Retry details</ActionButton>}</RecordFeedback>}
          {selected ? <>
            <RecordDetailHead>
              <h2>{communicationTitle(selected.item)}</h2><CommunicationStatus status={selected.item.status} />
              <RecordMobile><CommunicationMenu item={{ ...selected.item, title: communicationTitle(selected.item), type: selected.item.config.type }}
                disabled={running || accessEnded} onAction={selectAction} /></RecordMobile>
            </RecordDetailHead>
            <RecordBody><CommunicationFacts item={selected.item} stats={selected.stats} onPreview={() => setPreview(true)} /></RecordBody>
          </> : !detailBusy && !detailError && <RecordEmpty>Select a communication</RecordEmpty>}
        </RecordScroll>
      </RecordCard>
    </RecordDetails>
    {draftFilters && <CriteriaDialog id={`${id}-filters`} open title={<CriteriaDialogTitle><FilterIcon />Communications filters</CriteriaDialogTitle>}
      closeLabel="Close filters" onCancel={closeFilters}
      onReset={() => setDraftFilters({ ...communicationQueryDefaults, q: draftFilters.q })} resetLabel="Reset" cancelLabel="Cancel" applyLabel="Apply filters"
      onApply={() => { reloadList({ ...draftFilters, q: search.trim() }, 0, true); closeFilters(); }}>
      <FormStack>
        <SelectInput label="Communication type" value={draftFilters.type}
          onChange={event => setDraftFilters({ ...draftFilters, type: event.currentTarget.value as CommunicationQuery["type"] })}>
          <option value="">All types</option>{communicationTypes.map(type => <option key={type} value={type}>{communicationTypeLabels[type]}</option>)}
        </SelectInput>
        <SelectInput label="Status" value={draftFilters.status}
          onChange={event => setDraftFilters({ ...draftFilters, status: event.currentTarget.value as CommunicationQuery["status"] })}>
          <option value="">All statuses</option>{communicationStatuses.map(status => <option key={status} value={status}>{communicationStatusLabels[status]}</option>)}
        </SelectInput>
        <SelectInput label="Sort by" value={draftFilters.sort}
          onChange={event => setDraftFilters({ ...draftFilters, sort: event.currentTarget.value as CommunicationQuery["sort"] })}>
          {Object.entries(sortLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </SelectInput>
      </FormStack>
    </CriteriaDialog>}
    {pending && !conflict && ConfirmationIcon && <CriteriaDialog id={`${id}-confirm`} open
      title={<CriteriaDialogTitle><ConfirmationIcon />{actionLabels[pending.action]}</CriteriaDialogTitle>} closeLabel="Close confirmation"
      onCancel={closePending} cancelLabel="Back" onApply={() => { void confirmAction(); }} applyLabel={actionLabels[pending.action]} busy={running}>
      <FormStack><p>{confirmationText(pending)}</p>{actionError && <FieldError role="alert">{actionError}</FieldError>}</FormStack>
    </CriteriaDialog>}
    {pending && conflict && <CommunicationConflictDialog conflicts={conflict.conflicts} config={conflict.config} busy={running}
      onAdjust={closePending} onProceed={() => { void confirmAction(conflict.confirmation); }} />}
    {changeSettings && listing && <CommunicationSettingsDialog id={settingsDialogId} initialSettings={listing.settings}
      onClose={() => setChangeSettings(false)} onAccessEnded={endAccess}
      onSave={settings => { setListing(current => current ? { ...current, settings } : current); setChangeSettings(false); setNotice("Delivery settings saved."); }} />}
    {preview && selected && <CommunicationPreviewDialog config={selected.item.config} onClose={() => setPreview(false)} />}
  </RecordWorkspace>;
}

function CommunicationMenu({ item, disabled, onAction }: {
  item: ActionItem; disabled: boolean; onAction: (item: ActionItem, action: RowAction) => void;
}) {
  const actions = communicationActions(item.status);
  return actions.length > 0 && <UserActionMenu label={`Actions for ${rowTitle(item)}`} disabled={disabled} icon={<MoreIcon />}>
    {() => actions.map(action => <UserMenuButton key={action} onClick={() => onAction(item, action)}>{actionLabels[action]}</UserMenuButton>)}
  </UserActionMenu>;
}

function confirmationText({ action, item }: PendingAction) {
  const title = rowTitle(item);
  switch (action) {
    case "duplicate": return `Create a new draft from “${title}”?`;
    case "suspend": return `Pause automatic delivery of “${title}”?`;
    case "resume": return `Resume eligible deliveries of “${title}”?`;
    case "cancel": return `Cancel all remaining deliveries of “${title}”?`;
    case "archive": return `Archive “${title}” and keep its delivery history?`;
    case "delete": return `Permanently delete “${title}”?`;
  }
}

function CommunicationFacts({ item, stats, onPreview }: { item: CommunicationItem; stats: CommunicationStats | null; onPreview: () => void }) {
  const { config } = item;
  const { content, schedule, targeting, frequency } = config;
  const { timeZone } = schedule;
  const timing: ReadonlyArray<[string, string | null]> = [
    ["Publication", schedule.publishAt], ["Expires", schedule.expiresAt], ["Event start", schedule.eventStartAt], ["Event end", schedule.eventEndAt],
  ];
  return <FormStack>
    <ReviewFacts>
      <div><dt>Type</dt><dd>{communicationTypeLabels[config.type]}</dd></div>
      <div><dt>Priority</dt><dd>{communicationPriorityLabels[config.priority]}</dd></div>
      <div><dt>Time zone</dt><dd>{timeZone}</dd></div>
      {timing.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd><time dateTime={value}>{communicationDate(value, timeZone)}</time></dd></div>)}
      <CommunicationTargetFacts targeting={targeting} />
    </ReviewFacts>
    <Panel><PanelHead><h3>Content</h3><ActionButton onClick={onPreview}>Preview</ActionButton></PanelHead>
      <PanelBody>{content.title && <strong>{content.title}</strong>}
        {!!content.body.length && <CommunicationBody blocks={content.body} preview />}
        {content.action && <Hint>{content.action.label || "Action"} · {content.action.url}</Hint>}
        {content.image && <Hint>Image · {content.image.alt || "Decorative"}</Hint>}
      </PanelBody>
    </Panel>
    <Panel><PanelHead><h3>Delivery</h3></PanelHead><PanelBody><ReviewFacts>
      <div><dt>On publication</dt><dd>{schedule.onPublication ? "Yes" : "No"}</dd></div>
      {!!schedule.offsetsMinutes.length && <div><dt>Event reminders</dt><dd>{schedule.offsetsMinutes.map(minutes =>
        minutes === 0 ? "At start" : `${Math.abs(minutes)} min ${minutes < 0 ? "before" : "after"} start`).join(" · ")}</dd></div>}
      {!!schedule.reminderTimes.length && <div><dt>Additional reminders</dt><dd>{schedule.reminderTimes.map(value => communicationDate(value, timeZone)).join(" · ")}</dd></div>}
      {schedule.windowMinutes !== null && <div><dt>Reminder window</dt><dd>{schedule.windowMinutes} min</dd></div>}
      {schedule.recurrence && <div><dt>Recurring window</dt><dd>{schedule.recurrence.weekdays.map(day => communicationWeekdays[day]).join(", ")} ·
        {" "}{communicationClock(schedule.recurrence.startMinute)} to {communicationClock(schedule.recurrence.endMinute)}</dd></div>}
      <div><dt>Frequency</dt><dd>{frequency.once ? "Once per recipient" : "Once per reminder window"}</dd></div>
      {frequency.maxImpressions !== null && <div><dt>Maximum impressions</dt><dd>{frequency.maxImpressions}</dd></div>}
      {frequency.minIntervalMinutes !== null && <div><dt>Minimum interval</dt><dd>{frequency.minIntervalMinutes} min</dd></div>}
      <div><dt>Acknowledgment button</dt><dd>{frequency.acknowledge ? "Enabled" : "Disabled"}</dd></div>
    </ReviewFacts></PanelBody></Panel>
    {stats && <Panel><PanelHead><h3>Analytics</h3></PanelHead><PanelBody><ReviewFacts>
      <div><dt>Impressions</dt><dd>{stats.impressions}</dd></div>
      <div><dt>Identified accounts reached</dt><dd>{stats.identifiedReach}</dd></div>
      <div><dt>Guest impressions</dt><dd>{stats.guestImpressions}</dd></div>
      <div><dt>Dismissals</dt><dd>{stats.dismissals}</dd></div>
      <div><dt>Acknowledgments</dt><dd>{stats.acknowledgments}</dd></div>
      <div><dt>Action clicks</dt><dd>{stats.clicks}</dd></div>
      <div><dt>Click-through rate</dt><dd>{stats.clickThroughRate.toLocaleString("en", { maximumFractionDigits: 2 })}%</dd></div>
    </ReviewFacts></PanelBody></Panel>}
  </FormStack>;
}

function CommunicationSettingsDialog({ id, initialSettings, onClose, onSave, onAccessEnded }: {
  id: string; initialSettings: CommunicationSettings; onClose: () => void; onSave: (settings: CommunicationSettings) => void;
  onAccessEnded: (message: string) => void;
}) {
  const [enabled, setEnabled] = useState(initialSettings.enabled);
  const [gap, setGap] = useState(String(initialSettings.gapSeconds));
  const [adInterval, setAdInterval] = useState(String(initialSettings.registeredAdIntervalHours));
  const [guestLimit, setGuestLimit] = useState(String(initialSettings.guestAdLimitPerVisit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    const reply = await postAdmin(communicationAdminApi, { action: "settings",
      settings: { enabled, gapSeconds: Number(gap), registeredAdIntervalHours: Number(adInterval), guestAdLimitPerVisit: Number(guestLimit) } });
    setBusy(false);
    if (reply.ok) {
      invalidatePublicCommunications();
      onSave(reply.body.settings as CommunicationSettings);
    }
    else {
      const message = replyMessage(reply, "The delivery settings could not be saved.");
      if (reply.status === 401 || reply.status === 403) onAccessEnded(message);
      else setError(message);
    }
  }

  return <CriteriaDialog id={id} title={<CriteriaDialogTitle><GearIcon />Delivery settings</CriteriaDialogTitle>} open closeLabel="Close delivery settings" busy={busy}
    onCancel={onClose} cancelLabel="Cancel" onApply={() => { void save(); }} applyLabel="Save settings" applyDisabled={!gap || !adInterval || !guestLimit}>
    <FormStack>
      <CheckField><input type="checkbox" role="switch" checked={enabled} onChange={event => setEnabled(event.currentTarget.checked)} />Automatic communications</CheckField>
      <Hint>Turning this off pauses automatic communications and Community invitations. The manual Community dialog follows its own visibility setting.</Hint>
      <FieldRow>
        <TextInput type="number" label="Gap between dialogs (seconds)" value={gap} min={1} max={3600} onChange={event => setGap(event.currentTarget.value)} />
        <TextInput type="number" label="Ad interval for accounts (hours)" value={adInterval} min={1} max={720} onChange={event => setAdInterval(event.currentTarget.value)} />
        <TextInput type="number" label="Ads per guest visit" value={guestLimit} min={1} max={20} onChange={event => setGuestLimit(event.currentTarget.value)} />
      </FieldRow>
      {error && <FieldError role="alert">{error}</FieldError>}
    </FormStack>
  </CriteriaDialog>;
}

const ListRow = styled.li`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--gh-spacing-0_5);
`;
