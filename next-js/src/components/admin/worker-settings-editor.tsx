"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { bandGaps, bandLabel, defaultWorkerSettings, parseBandPrice, workerSettingsSchema,
  type WorkerBand, type WorkerPreview, type WorkerSettings } from "@/domain/worker-settings";
import { ActionButton, FieldBlock, postAdmin, replyMessage } from "./admin-form";
import { PanelBody, Drawer } from "./desk-styles";
import { SettingsHint, TwoUp } from "./settings-styles";
import { readAdminSnapshot } from "./use-admin-refresh";
import { AppLoading } from "@/components/navigation/navigation-progress";

const endpoint = "/api/admin/workers";
type View = { settings: WorkerSettings; revision: number; previous: WorkerSettings | null; active: boolean;
  targets: { country: string; name: string; legLimit: number }[]; counts: Record<string, number> };
const nullable = (value: string) => value === "" ? null : Number(value);

export function WorkerSettingsEditor() {
  const [view, setView] = useState<View>();
  const [draft, setDraft] = useState<WorkerSettings>();
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<WorkerPreview>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void readAdminSnapshot<View>(endpoint).then(data => {
      if (active) { setView(data); setDraft(data.settings); }
    }).catch(() => { if (active) setMessage("Could not load worker settings."); });
    return () => { active = false; };
  }, []);
  if (!view || !draft) return <PanelBody aria-busy={!message}><AppLoading active={!message} />{message}</PanelBody>;
  const update = (changes: Partial<WorkerSettings>) => { setMessage(""); setPreview(undefined); setDraft({ ...draft, ...changes }); };
  const edit = (row: WorkerBand, changes: Partial<WorkerBand>) => update({
    bands: draft.bands.map(band => band.id === row.id ? { ...row, ...changes } : band),
  });
  const validation = workerSettingsSchema.safeParse(draft);
  const gaps = validation.success ? bandGaps(draft.bands) : [];
  const field = (label: string, value: number | null, change: (value: string) => void, step = 1) =>
    <FieldBlock label={label}><input type="number" min={0} step={step} disabled={busy}
      value={value !== null && Number.isFinite(value) ? value : ""} onChange={e => change(e.currentTarget.value)} /></FieldBlock>;
  async function project() {
    if (!view || !validation.success || busy) return;
    setBusy(true);
    setMessage("");
    const reply = await postAdmin(endpoint, { revision: view.revision, settings: validation.data, preview: true });
    setBusy(false);
    if (!reply.ok) return setMessage(replyMessage(reply, "Could not preview settings."));
    setPreview(reply.body as WorkerPreview);
  }
  async function save() {
    if (!view || !validation.success || busy) return;
    setBusy(true);
    const reply = await postAdmin(endpoint, { revision: view.revision, settings: validation.data });
    setBusy(false);
    if (!reply.ok) return setMessage(replyMessage(reply, "Could not save settings."));
    setView({ ...view, revision: Number(reply.body.revision), previous: view.settings, settings: validation.data });
    setDraft(validation.data);
    setMessage("Worker settings saved.");
  }
  return <PanelBody aria-busy={busy} data-worker-settings>
    <AppLoading active={busy} />
    <SettingsHint>Revision {view.revision} · {view.active ? "Enabled" : "Staged only"}. Daily counts use the Kampala reporting day.
      {" "}{view.counts.published ?? 0} published · {(view.counts.reserved ?? 0) + (view.counts.pending ?? 0) + (view.counts.verified ?? 0)} held.</SettingsHint>
    <h2>Scheduled Goal Hint slips</h2>
    <SettingsHint>Leave a cap blank for no additional limit. Zero pauses that scope. Risk management still limits every pick, fixture and slip.</SettingsHint>
    <TwoUp>
      {field("Daily maximum", draft.daily, value => update({ daily: nullable(value) }))}
      {field("Maximum per run", draft.perRun, value => update({ perRun: nullable(value) }))}
      {field("Shared fixtures per pair", draft.overlap, value => update({ overlap: nullable(value) }))}
      {field("Near tie (percentage points)", draft.tolerance, value => update({ tolerance: value ? Number(value) : NaN }), 0.01)}
    </TwoUp>
    <h2>Country limits</h2>
    <SettingsHint><Link href="/admin/bookmakers">Manage default bookmakers</Link></SettingsHint>
    {!view.targets.length && <SettingsHint>No verified default bookmaker. Automatic booking is unavailable.</SettingsHint>}
    {view.targets.map(({ country, name, legLimit }) => <div key={country}>
      <SettingsHint>{country === "*" ? "Global" : country} · {name} · Up to {legLimit} selections</SettingsHint>
      {country !== "*" && field(country + " daily maximum", draft.countries[country] ?? null, value =>
        update({ countries: { ...draft.countries, [country]: nullable(value) } }))}
    </div>)}
    <h2>Odds bands</h2>
    <SettingsHint>Square brackets include an endpoint. Parentheses exclude it. Lower priority numbers run first.</SettingsHint>
    {draft.bands.map((row, index) => <Drawer $plain key={row.id}>
      <summary>Band {index + 1} · {bandLabel(row)} · {row.enabled ? "Enabled" : "Paused"}{preview && " · " + (preview.counts[row.id] ?? 0) + " projected"}</summary>
      <div>
        <label><input disabled={busy} type="checkbox" checked={row.enabled} onChange={e => edit(row, { enabled: e.target.checked })} /> Enabled</label>
        <TwoUp>
          {field("Minimum odds", row.lower / 100, raw => edit(row, { lower: parseBandPrice(raw) }), 0.01)}
          {row.upper !== null && field("Maximum odds", row.upper / 100, raw => edit(row, { upper: parseBandPrice(raw) }), 0.01)}
          <label><input disabled={busy} type="checkbox" checked={row.includeLower}
            onChange={e => edit(row, { includeLower: e.target.checked })} /> Include minimum</label>
          <label><input disabled={busy || row.upper === null} type="checkbox" checked={row.includeUpper}
            onChange={e => edit(row, { includeUpper: e.target.checked })} /> Include maximum</label>
          <label><input disabled={busy} type="checkbox" checked={row.upper === null}
            onChange={e => edit(row, { upper: e.target.checked ? null : NaN, includeUpper: false })} /> No upper limit</label>
          {field("Priority", row.priority, raw => edit(row, { priority: Number(raw) }))}
          {field("Daily slip cap", row.cap, raw => edit(row, { cap: nullable(raw) }))}
        </TwoUp>
      </div>
    </Drawer>)}
    {!validation.success && <SettingsHint role="alert">{validation.error.issues[0]?.message}</SettingsHint>}
    {gaps.length > 0 && <SettingsHint role="status">Excluded odds · {gaps.join(" · ")}</SettingsHint>}
    <ActionButton type="button" disabled={busy || !validation.success} onClick={project}>Preview stored picks</ActionButton>
    {preview && <SettingsHint role="status">
      {preview.day} · {preview.open ? "Inside the publication window" : "Publication closed"} · Kampala 00:00–02:30
      <br />{preview.picks} eligible picks · {preview.slips} projected slips · {preview.distinct} fixtures
      <br />Longest span {preview.longestMinutes} min · Maximum overlap {preview.overlap}
      <br />Estimated booking and readback cost {preview.estimatedCredits} credits before retries. Preview is free.
      {preview.partial && <><br />Incomplete coverage or search. Counts may change.</>}
      {preview.reasons.length > 0 && <><br />{preview.reasons.join(" · ")}</>}
    </SettingsHint>}
    {message && <SettingsHint role="status">{message}</SettingsHint>}
    <TwoUp>
      <ActionButton type="button" disabled={busy} onClick={() => update(defaultWorkerSettings)}>Restore defaults</ActionButton>
      {view.previous && <ActionButton type="button" disabled={busy} onClick={() => update(view.previous!)}>Restore previous revision</ActionButton>}
      <ActionButton type="button" disabled={busy} onClick={() => update(view.settings)}>Cancel</ActionButton>
      <ActionButton type="button" $variant="primary" disabled={busy || !validation.success || draft === view.settings} onClick={save}>Save worker settings</ActionButton>
    </TwoUp>
  </PanelBody>;
}
