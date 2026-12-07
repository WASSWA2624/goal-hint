"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import styled from "styled-components";
import { inlineControlRow } from "@/components/ui/control-layout";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { ButtonLink, SelectInput, TextInput } from "@/components/ui/controls";
import { AlertIcon, ChevronLeftIcon, ClipboardIcon, MoreIcon } from "@/components/ui/icons";
import { randomId } from "@/components/ui/random-id";
import { invalidatePublicCommunications } from "@/components/communications/communication-refresh";
import { communicationActions, communicationDefaults, communicationTypes, communicationTypeLabels,
  type CommunicationConfig, type CommunicationConflict, type CommunicationItem, type CommunicationPreset,
} from "@/domain/communications";
import { media } from "@/styles/theme";
import { ActionButton, CheckField, FieldError, FieldRow, FormStack, postAdmin, replyErrors, replyMessage, Hint } from "./admin-form";
import { communicationAdminApi, communicationHref, communicationReadMessage, readCommunications,
  type CommunicationDetails, type CommunicationDirectory, type CommunicationQuery } from "./communication-admin-state";
import { CommunicationAdImage, CommunicationAdvancedFields, CommunicationAudienceFields, CommunicationScheduleFields } from "./communication-editor-fields";
import { CommunicationConflictDialog, CommunicationPreviewDialog, CommunicationStatus } from "./communication-review";
import { CommunicationRichTextEditor } from "./communication-rich-text-editor";
import { Panel, PanelBody, PanelHead, StickyActions } from "./desk-styles";
import { UserActionMenu, UserMenuButton } from "./user-action-menu";

type Commit = "save" | "publish";
type ConflictReview = { conflicts: CommunicationConflict[]; confirmation: string; commit: Commit };
type PresetAction = "create" | "update" | "rename" | "delete";
type PresetChange = { action: PresetAction; preset?: CommunicationPreset };
const presetLabels = { create: "Save as preset", update: "Update preset", rename: "Rename preset", delete: "Delete preset" };

export function CommunicationEditor({ id, invalidId, returnQuery }: { id?: string; invalidId: boolean; returnQuery: CommunicationQuery }) {
  const uid = useId(), router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [item, setItem] = useState<CommunicationItem | null>(null);
  const [config, setConfig] = useState(communicationDefaults);
  const [presetId, setPresetId] = useState("system");
  const [presets, setPresets] = useState<readonly CommunicationPreset[]>([]);
  const [presetChange, setPresetChange] = useState<PresetChange | null>(null);
  const [presetName, setPresetName] = useState("");
  const [presetError, setPresetError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [replacement, setReplacement] = useState<{ next: CommunicationConfig; preset: string; label: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const [loadError, setLoadError] = useState(invalidId ? "The communication link is invalid." : "");
  const [error, setError] = useState("");
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [redisplay, setRedisplay] = useState(false);
  const [conflict, setConflict] = useState<ConflictReview | null>(null);
  const writing = useRef(false);
  const initialRequest = useRef<string>(null);
  const loading = !loadError && !ready;
  const blocked = busy || imageBusy || !ready;
  const isDraft = !item || item.status === "draft";
  const editable = !item || communicationActions(item.status).includes("edit");
  const compatiblePresets = presets.filter(preset => preset.config.type === config.type);
  const selectedPreset = compatiblePresets.find(preset => preset.id === presetId);

  useEffect(() => {
    if (invalidId) return;
    const controller = new AbortController();
    let active = true;
    void Promise.all([
      id ? readCommunications<CommunicationDetails>(new URLSearchParams({ id }), controller) : Promise.resolve(null),
      readCommunications<Pick<CommunicationDirectory, "presets">>(new URLSearchParams({ options: "1" }), controller),
    ]).then(([detail, directory]) => {
      if (!active) return;
      setPresets(directory.presets);
      if (detail) { setItem(detail.item); setConfig(detail.item.config); }
      setReady(true);
    }).catch(failure => {
      if (active) setLoadError(communicationReadMessage(failure));
    });
    return () => { active = false; controller.abort(); };
  }, [id, invalidId, loadRevision]);

  function edit(next: CommunicationConfig) {
    setDirty(true);
    setConfig(next);
    setServerErrors({});
    setError("");
  }

  function applyReplacement(next: CommunicationConfig, preset: string) {
    setReplacement(null);
    setPresetId(preset);
    setRedisplay(false);
    edit(next);
  }

  function chooseType(type: CommunicationConfig["type"]) {
    if (type === config.type) return;
    const defaults = communicationDefaults(type);
    const next = { ...defaults, content: { ...defaults.content, title: config.content.title, body: config.content.body } };
    if (dirty) setReplacement({ next, preset: "system", label: communicationTypeLabels[type] });
    else applyReplacement(next, "system");
  }

  function choosePreset(preset: string) {
    if (preset === presetId) return;
    const template = compatiblePresets.find(entry => entry.id === preset);
    if (!template && preset !== "system") return;
    const defaults = template?.config ?? communicationDefaults(config.type);
    const next = { ...defaults, content: { ...defaults.content,
      title: config.content.title || defaults.content.title, body: defaults.content.body.length ? defaults.content.body : config.content.body,
      image: config.content.image } };
    if (dirty) setReplacement({ next, preset, label: template?.name ?? "System default" });
    else applyReplacement(next, preset);
  }

  function openPreset(action: PresetAction, preset?: CommunicationPreset) {
    setPresetError("");
    setPresetName(preset?.name ?? "");
    setPresetChange({ action, ...(preset ? { preset } : {}) });
  }

  function endAccess(message: string) {
    setReady(false);
    setLoadError(message);
    setItem(null);
    setConfig(communicationDefaults());
    setPresets([]);
    setConflict(null);
    setPresetChange(null);
    setPreview(false);
    setReplacement(null);
  }

  async function commitPreset() {
    if (!presetChange || writing.current) return;
    const { action, preset } = presetChange;
    if (action !== "delete" && !presetName.trim()) return;
    writing.current = true;
    setBusy(true);
    setPresetError("");
    const reply = await postAdmin(communicationAdminApi, action === "delete"
      ? { action: "delete-preset", id: preset?.id, confirmation: true }
      : { action: "save-preset", id: preset?.id, name: presetName.trim(), config: action === "rename" ? preset?.config : config });
    writing.current = false;
    setBusy(false);
    if (!reply.ok) {
      const message = replyMessage(reply, "The preset could not be saved.");
      if (reply.status === 401 || reply.status === 403) endAccess(message);
      else setPresetError(message);
      return;
    }
    if (action === "delete" && preset) {
      setPresets(current => current.filter(entry => entry.id !== preset.id));
      setPresetId("system");
    } else {
      const saved = reply.body.preset as CommunicationPreset;
      setPresets(current => [...current.filter(entry => entry.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name, "en")));
      setPresetId(saved.id);
    }
    setPresetChange(null);
  }

  async function commit(action: Commit, conflictConfirmation?: string) {
    if (blocked || !editable || writing.current || !conflictConfirmation && !form.current?.reportValidity()) return;
    writing.current = true;
    setBusy(true);
    setError("");
    setServerErrors({});
    if (!item) initialRequest.current ??= randomId();
    const reply = await postAdmin(communicationAdminApi, {
      action, ...(item ? { id: item.id, version: item.version } : { requestId: initialRequest.current }), config,
      ...(redisplay ? { redisplay: true } : {}), ...(conflictConfirmation ? { conflictConfirmation } : {}),
    });
    writing.current = false;
    setBusy(false);
    if (!reply.ok) {
      if (reply.status === 401 || reply.status === 403) {
        endAccess(replyMessage(reply, "The communication could not be saved."));
        return;
      }
      if (reply.status === 409 && Array.isArray(reply.body.conflicts) && typeof reply.body.conflictConfirmation === "string") {
        setConflict({ conflicts: reply.body.conflicts as CommunicationConflict[], confirmation: reply.body.conflictConfirmation, commit: action });
        return;
      }
      setConflict(null);
      setServerErrors(replyErrors(reply));
      setError(replyMessage(reply, "The communication could not be saved."));
      requestAnimationFrame(() => document.getElementById(`${uid}-errors`)?.focus());
      return;
    }
    const saved = reply.body.item as CommunicationItem;
    setDirty(false);
    setConflict(null);
    invalidatePublicCommunications();
    router.replace(communicationHref(returnQuery, saved.id));
  }

  const usesJoin = config.type === "meeting" || config.type === "training";
  const defaultAction = config.type === "meeting" ? "Join meeting" : config.type === "training" ? "Join training" : "Learn more";
  const futurePublication = config.schedule.publishAt !== null && Date.parse(config.schedule.publishAt) > openedAt;
  const content = config.content;
  return <EditorLayout data-communication-editor aria-busy={loading || busy || imageBusy}>
    <EditorHead>
      <h1>{id ? "Edit communication" : "Create communication"}</h1>{item && <CommunicationStatus status={item.status} />}
      {id && <EditorBack href={communicationHref(returnQuery, id)} prefetch={false} variant="quiet"><ChevronLeftIcon />Communications</EditorBack>}
    </EditorHead>
    {(loadError || !editable) && <FormStack><FieldError role="alert">{loadError || "This communication is no longer editable."}</FieldError>
      {loadError && !invalidId && <ActionButton type="button" onClick={() => { setLoadError(""); setLoadRevision(current => current + 1); }}>Retry</ActionButton>}
    </FormStack>}
    {ready && editable && <EditorForm ref={form} onSubmit={event => { event.preventDefault(); void commit(isDraft ? "publish" : "save"); }}>
      {error && <FormStack id={`${uid}-errors`} tabIndex={-1} role="alert">
        <FieldError>{error}</FieldError>
        {!!Object.keys(serverErrors).length && <ErrorList>{Object.entries(serverErrors).map(([field, message]) => <li key={field}>{message}</li>)}</ErrorList>}
      </FormStack>}
      <EditorSection>
        <EditorSectionHead><h2>Type and preset</h2></EditorSectionHead>
        <EditorSectionBody>
          <FieldRow>
            <SelectInput fitOptions label="Communication type" value={config.type} disabled={blocked}
              onChange={event => chooseType(event.currentTarget.value as CommunicationConfig["type"])}>
              {communicationTypes.map(type => <option key={type} value={type}>{communicationTypeLabels[type]}</option>)}
            </SelectInput>
            <PresetField>
              <SelectInput fitOptions label="Preset" value={presetId} disabled={blocked} onChange={event => choosePreset(event.currentTarget.value)}>
                <option value="system">System default</option>{compatiblePresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
              </SelectInput>
              <UserActionMenu label="Preset options" disabled={blocked} icon={<MoreIcon />}>{() => <>
                <UserMenuButton onClick={() => openPreset("create")}>{presetLabels.create}</UserMenuButton>
                {selectedPreset && <>
                  <UserMenuButton onClick={() => openPreset("update", selectedPreset)}>{presetLabels.update}</UserMenuButton>
                  <UserMenuButton onClick={() => openPreset("rename", selectedPreset)}>{presetLabels.rename}</UserMenuButton>
                  <UserMenuButton onClick={() => openPreset("delete", selectedPreset)}>{presetLabels.delete}</UserMenuButton>
                </>}
              </>}</UserActionMenu>
            </PresetField>
          </FieldRow>
        </EditorSectionBody>
      </EditorSection>
      <EditorSection>
        <EditorSectionHead><h2>Content</h2></EditorSectionHead>
        <EditorSectionBody>
          <TextInput label="Title" maxLength={160} value={content.title} disabled={blocked} error={serverErrors["content.title"]}
            onChange={event => edit({ ...config, content: { ...content, title: event.currentTarget.value } })} />
          <CommunicationRichTextEditor value={content.body} onChange={body => edit({ ...config, content: { ...content, body } })} disabled={blocked} />
          <CheckField><input type="checkbox" checked={content.action !== null} disabled={blocked}
            onChange={event => edit({ ...config, content: { ...content,
              action: event.currentTarget.checked ? { label: defaultAction, url: "" } : null } })} />Include an action button</CheckField>
          {content.action && <FieldRow>
            <TextInput label="Action label" maxLength={52} required value={content.action.label} disabled={blocked} error={serverErrors["content.action.label"]}
              onChange={event => edit({ ...config, content: { ...content, action: { url: content.action!.url, label: event.currentTarget.value } } })} />
            <TextInput type="url" label={usesJoin ? "Meeting link" : "Destination link"} placeholder="https://" maxLength={2048} required
              value={content.action.url} disabled={blocked} error={serverErrors["content.action.url"]}
              onChange={event => edit({ ...config, content: { ...content, action: { label: content.action!.label, url: event.currentTarget.value } } })} />
          </FieldRow>}
          {config.type === "advertisement" && <CommunicationAdImage image={content.image} disabled={blocked}
            onBusy={setImageBusy} onChange={image => edit({ ...config, content: { ...content, image } })} />}
        </EditorSectionBody>
      </EditorSection>
      <EditorSection>
        <EditorSectionHead><h2>Audience</h2></EditorSectionHead>
        <EditorSectionBody><CommunicationAudienceFields value={config.targeting} disabled={blocked} onChange={targeting => edit({ ...config, targeting })} /></EditorSectionBody>
      </EditorSection>
      <EditorSection>
        <EditorSectionHead><h2>Schedule</h2></EditorSectionHead>
        <EditorSectionBody><CommunicationScheduleFields type={config.type} value={config.schedule} disabled={blocked}
          onChange={schedule => edit({ ...config, schedule })} /></EditorSectionBody>
      </EditorSection>
      <CommunicationAdvancedFields priority={config.priority} frequency={config.frequency} disabled={blocked} redisplay={redisplay}
        onPriority={priority => edit({ ...config, priority })} onFrequency={frequency => edit({ ...config, frequency })}
        {...(!isDraft ? { onRedisplay: setRedisplay } : {})} />
      <EditorActions>
        <ActionButton type="button" disabled={blocked} onClick={() => setPreview(true)}>Preview</ActionButton>
        {isDraft && <ActionButton type="button" disabled={blocked} onClick={() => { void commit("save"); }}>Save draft</ActionButton>}
        <ActionButton $variant="primary" type="submit" disabled={blocked}>{isDraft ? futurePublication ? "Schedule" : "Publish" : "Save changes"}</ActionButton>
      </EditorActions>
    </EditorForm>}
    {preview && <CommunicationPreviewDialog config={config} onClose={() => setPreview(false)} />}
    {replacement && <CriteriaDialog id={`${uid}-replacement`} open title={<CriteriaDialogTitle><AlertIcon />Replace current settings?</CriteriaDialogTitle>} closeLabel="Close preset confirmation"
      onCancel={() => setReplacement(null)} cancelLabel="Keep edits" onApply={() => applyReplacement(replacement.next, replacement.preset)} applyLabel="Apply">
      <p>Apply {replacement.label} to the current communication? This can replace settings you changed.</p>
    </CriteriaDialog>}
    {presetChange && <CriteriaDialog id={`${uid}-preset`} open title={<CriteriaDialogTitle><ClipboardIcon />{presetLabels[presetChange.action]}</CriteriaDialogTitle>} closeLabel="Close preset options"
      onCancel={() => setPresetChange(null)} cancelLabel="Cancel" onApply={() => { void commitPreset(); }}
      applyLabel={presetChange.action === "delete" ? "Delete" : "Save preset"} busy={busy}
      applyDisabled={presetChange.action !== "delete" && !presetName.trim()}>
      <FormStack>
        {presetChange.action === "delete" ? <p>Delete the preset “{presetChange.preset?.name}”?</p> :
          <TextInput label="Preset name" value={presetName} maxLength={80} disabled={busy} onChange={event => setPresetName(event.currentTarget.value)} />}
        <Hint>Previously created communications keep their saved configuration.</Hint>
        {presetError && <FieldError role="alert">{presetError}</FieldError>}
      </FormStack>
    </CriteriaDialog>}
    {conflict && <CommunicationConflictDialog conflicts={conflict.conflicts} config={config} busy={busy} onAdjust={() => setConflict(null)}
      onProceed={() => { void commit(conflict.commit, conflict.confirmation); }} />}
  </EditorLayout>;
}

const EditorLayout = styled.div`
  display: grid;
  gap: var(--gh-spacing-2);
  inline-size: 100%;
  min-inline-size: 0;
  max-inline-size: var(--gh-size-216);
  ${media.desktop} { padding-block-end: var(--gh-spacing-4); }
`;
const EditorHead = styled.header`
  display: flex;
  flex-wrap: wrap;
  gap: var(--gh-spacing-2);
  align-items: center;
  padding: var(--gh-spacing-1_5) ${({ theme }) => theme.layout.sectionPadding};
  h1 { margin-inline-end: auto; font-size: var(--gh-font-page); line-height: var(--gh-leading-heading); }
`;
const EditorBack = styled(ButtonLink)`
  margin-inline-start: auto;
  white-space: nowrap;
`;
const EditorForm = styled.form`
  display: grid;
  min-inline-size: 0;
  gap: var(--gh-spacing-3);
  ${media.belowDesktop} { ${FieldRow} { grid-template-columns: minmax(0, 1fr); } }
`;
const EditorSection = styled(Panel)`
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.none};
`;
const EditorSectionHead = styled(PanelHead)`
  min-block-size: 0;
  padding-block: var(--gh-spacing-1_5);
`;
const EditorSectionBody = styled(PanelBody)`
  gap: var(--gh-spacing-3);
  padding-block: var(--gh-spacing-2) var(--gh-spacing-3);
`;
const PresetField = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  min-inline-size: 0;
  gap: var(--gh-spacing-1_5);
  ${inlineControlRow}
`;
const EditorActions = styled(StickyActions)`
  flex-wrap: wrap;
  gap: var(--gh-spacing-2);
  z-index: var(--gh-layer-selected);
  inset-block-end: calc(var(--app-mobile-tab-height) + env(safe-area-inset-bottom));
  ${media.desktop} {
    justify-content: end;
    > * { flex: 0 0 auto; }
  }
`;
const ErrorList = styled.ul`
  margin: 0;
  padding-inline-start: var(--gh-spacing-5);
`;
