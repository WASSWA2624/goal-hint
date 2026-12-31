"use client";

import { useEffect, useState } from "react";
import { defaultSlipAi, effectiveAi, maxCharge, slipAiEfforts, slipAiModelIds, slipAiModels,
  reviewInstructions, reconcileSchema, slipAiSchema, type SlipAiSettings } from "@/domain/slip-ai";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { ActionButton, FieldBlock, postAdmin, replyMessage } from "./admin-form";
import { PanelBody, Drawer } from "./desk-styles";
import { SettingsHint, TwoUp } from "./settings-styles";
import { readAdminSnapshot } from "./use-admin-refresh";

const endpoint = "/api/admin/slip-ai";
type View = { settings: SlipAiSettings; revision: number; previous: SlipAiSettings | null; countries: string[];
  daily: number; monthly: number; held: number; credential: boolean; ready: boolean;
  pending?: { id: string; country: string; model: string; createdAt: number; reserved: number; state: string }[];
  breakers?: Record<string,number>;
  summary?: { reviews: number; fallback: number; shadow: number; assisted: number };
  window: { nextDay: number; nextMonth: number };
  groups: { country: string; model: string; stage: string; state: string; requests: number; input: number; cached: number;
    writes: number; output: number; reasoning: number; estimated: number; monthly: number }[] };
const money = (nano: number) => "$" + (nano / 1e9).toFixed(6);
const capValue = (value: string) => value === "" ? null : Math.round(Number(value) * 100);
const remaining = (cap: number | null, spent: number) => cap === null ? "No cap" : money(Math.max(0,cap * 1e7 - spent));

export function SlipAiEditor() {
  const [view,setView] = useState<View>();
  const [draft,setDraft] = useState(defaultSlipAi);
  const [country,setCountry] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [statement,setStatement] = useState<Record<string,string>>({});
  const [confirmUnlimited,setUnlimited] = useState(false);
  const [approveAssist,setApproval] = useState(false);
  useEffect(() => {
    let mounted = true;
    void readAdminSnapshot<View>(endpoint).then(value => {
      if (mounted) { setView(value); setDraft(value.settings); }
    }).catch(() => { if (mounted) setMessage("Could not read AI settings."); });
    const timer = setInterval(() => {
      if (document.hidden) return;
      void readAdminSnapshot<View>(endpoint).then(value => {
        if (mounted) setView(old => old?.revision === value.revision ? value : old);
      }).catch(() => {});
    }, 60_000);
    return () => { mounted = false; clearInterval(timer); };
  },[]);
  if (!view) return <PanelBody aria-busy={!message}><AppLoading active={!message} />{message}</PanelBody>;
  const update = (change: Partial<SlipAiSettings>) => {
    setDraft({ ...draft,...change }); setUnlimited(false); setApproval(false); setMessage("");
  };
  const local = draft.countries[country];
  const shown: SlipAiSettings = country ? { ...draft, enabled: local?.enabled ?? draft.enabled,
    review: local?.review ?? draft.review, propose: local?.propose ?? draft.propose, model: local?.model ?? draft.model,
    effort: local?.effort ?? draft.effort, daily: local?.daily ?? null, monthly: local?.monthly ?? null } : draft;
  const override = (change: Partial<Pick<SlipAiSettings, keyof NonNullable<typeof local>>>) => country ?
    update({ countries: { ...draft.countries, [country]: { ...local,...change } } }) : update(change);
  const validation = slipAiSchema.safeParse(draft);
  const prices = slipAiModels[shown.model];
  const resolved = effectiveAi(draft,country);
  const pausedUntil = view.breakers?.[shown.model] ?? 0;
  const errors = view.groups.reduce((sum,g) => sum + (["accepted","pending","cancelled","reconciled"].includes(g.state) ? 0 : g.requests),0);
  const usageKeys = ["input","cached","write","output","reasoning"];
  const reconciliation = reconcileSchema.safeParse({ id: statement.id, reference: statement.reference,
    confirmed: statement.confirmed === "yes", usage: Object.fromEntries(usageKeys.map(k => [k, statement[k] ? Number(statement[k]) : undefined])) });
  const confirm = draft.enabled && (draft.daily === null || draft.monthly === null);
  const approve = draft.enabled && draft.mode === "assist";
  const date = (time: number) => new Date(time).toLocaleString("en-GB",{ timeZone: view.settings.timezone });
  const numeric = (label: string, name: "fixtures"|"maxInput"|"maxOutput"|"timeout"|"retries"|"concurrency") =>
    <FieldBlock label={label}><input disabled={busy} type="number" min={0} value={draft[name]}
      onChange={e => update({ [name]: Number(e.target.value) })} /></FieldBlock>;
  const cap = (label: string, name: "daily"|"monthly") => <FieldBlock label={label}>
    <input type="number" disabled={busy} min={0} step="0.01" value={shown[name] === null ? "" : shown[name] / 100}
      onChange={e => override({ [name]: capValue(e.target.value) })} /></FieldBlock>;
  async function reconcile() {
    if (busy || !reconciliation.success) return;
    setBusy(true);
    try {
      const response = await postAdmin(endpoint, { reconcile: reconciliation.data });
      setMessage(replyMessage(response,"Check the provider statement."));
      if (response.ok) {
        setStatement({});
        const refreshed = await readAdminSnapshot<View>(endpoint);
        if (refreshed.revision === view?.revision) setView(refreshed);
      }
    } catch { setMessage("Refresh usage before trying again."); }
    finally { setBusy(false); }
  }
  async function submit(test: boolean) {
    if (busy || !view || !validation.success) return;
    setBusy(true);
    const response = await postAdmin(endpoint, { revision: view.revision, settings: validation.data, confirmUnlimited, approveAssist, test, ...(test && country && { country }) });
    if (test || !response.ok) setMessage(replyMessage(response,"Request unavailable."));
    else {
      setView({ ...view, previous: view.settings, revision: Number(response.body.revision), settings: validation.data });
      setDraft(validation.data); setApproval(false); setUnlimited(false); setMessage("AI settings saved.");
      await readAdminSnapshot<View>(endpoint).then(setView).catch(() => setMessage("Saved. Reload for current usage."));
    }
    setBusy(false);
  }
  return <PanelBody data-ai-settings aria-busy={busy}>
    <AppLoading active={busy} />
    <SettingsHint>Revision {view.revision} · {view.settings.enabled ? view.settings.mode : "Local only"}. Local risk rules always apply.</SettingsHint>
    {!view.credential && <SettingsHint>Server credential absent. Local generation continues.</SettingsHint>}
    {!view.ready && <SettingsHint>Worker settings and verified country pricing must both be active for AI review.</SettingsHint>}
    <h2>AI review</h2>
    <FieldBlock label="Scope"><select value={country} disabled={busy} onChange={e => setCountry(e.target.value)}>
      <option value="">Shared defaults</option>
      {[...new Set([...view.countries,...Object.keys(draft.countries)])].map(c => <option key={c}>{c}</option>)}
    </select></FieldBlock>
    {country && <>
      <SettingsHint>{local ? "Overridden fields · " + Object.keys(local).join(", ") : "Using shared defaults"}.
        Shared limits and disabled stages always apply.</SettingsHint>
      <ActionButton type="button" disabled={busy || !local} onClick={() => {
        const countries = { ...draft.countries }; delete countries[country]; update({ countries });
      }}>Reset to shared</ActionButton>
    </>}
    {(["enabled","review","propose"] as const).map((name,i) => <label key={name}>
      <input type="checkbox" disabled={busy} checked={shown[name]} onChange={e => override({ [name]: e.target.checked })} />
      {" "}{["Enable AI","Review forecast candidates","Propose slip combinations"][i]}</label>)}
    <TwoUp>
      <FieldBlock label="Model"><select disabled={busy} value={shown.model}
        onChange={e => override({ model: e.target.value as SlipAiSettings["model"] })}>
        {slipAiModelIds.map(id => <option key={id}>{id}</option>)}</select></FieldBlock>
      <FieldBlock label="Reasoning effort"><select disabled={busy} value={shown.effort}
        onChange={e => override({ effort: e.target.value as SlipAiSettings["effort"] })}>
        {slipAiEfforts.map(id => <option value={id} key={id}>{id === "default" ? "Provider default" : id}</option>)}</select></FieldBlock>
    </TwoUp>
    <SettingsHint>Structured output · USD per million tokens · Input {prices.input/1000} · Cached {prices.cached/1000} · Write {prices.write/1000} · Output {prices.output/1000}</SettingsHint>
    <TwoUp>{cap("Daily cap (USD)","daily")}{cap("Monthly cap (USD)","monthly")}</TwoUp>
    <SettingsHint>Zero blocks new requests. A blank {country ? "country limit keeps the shared ceiling" : "limit means unlimited for that period"}.</SettingsHint>
    {!country && <Drawer $plain><summary>Processing and prompt</summary><div>
      <TwoUp>
        <FieldBlock label="Mode"><select value={draft.mode} disabled={busy} onChange={e => update({ mode: e.target.value as SlipAiSettings["mode"] })}>
          <option value="shadow">Shadow review</option><option value="assist">Production assistance</option></select></FieldBlock>
        <FieldBlock label="Processing"><select value={draft.processing} disabled={busy} onChange={e => update({ processing: e.target.value as SlipAiSettings["processing"] })}>
          <option value="grouped">Grouped requests</option><option value="batch">Provider Batch (24h)</option></select></FieldBlock>
        {numeric("Fixtures per group","fixtures")}{numeric("Concurrent requests","concurrency")}
        {numeric("Input tokens","maxInput")}{numeric("Output tokens","maxOutput")}
        {numeric("Timeout (seconds)","timeout")}{numeric("Retries","retries")}
      </TwoUp>
      <FieldBlock label="Billing time zone"><input disabled={busy} value={draft.timezone} onChange={e => update({ timezone: e.target.value })} /></FieldBlock>
      <FieldBlock label="Review instructions"><textarea disabled={busy} rows={5} maxLength={2000} value={draft.prompt}
        onChange={e => update({ prompt: e.target.value })} /></FieldBlock>
    </div></Drawer>}
    {draft.processing === "batch" && <SettingsHint>The 24-hour window exceeds the publication deadline. The worker will use local generation.</SettingsHint>}
    <h2>Configuration preview</h2>
    <Drawer $plain><summary>Effective instructions</summary><div>
      <SettingsHint>{reviewInstructions}</SettingsHint><SettingsHint>{draft.prompt}</SettingsHint>
    </div></Drawer>
    {pausedUntil > 0 && <SettingsHint>Requests paused until {date(pausedUntil)} after provider failures.</SettingsHint>}
    {validation.success ? <SettingsHint>{resolved.enabled && (resolved.review || resolved.propose) && pausedUntil === 0 &&
      shown.daily !== 0 && shown.monthly !== 0 && draft.daily !== 0 && draft.monthly !== 0 && draft.processing === "grouped" && view.credential && view.ready ?
      draft.mode : "Local only"} · Maximum reservation {money(maxCharge(shown))} per request. Shadow requests also use credits.</SettingsHint>
      : <SettingsHint role="alert">{validation.error.issues[0]?.message}</SettingsHint>}
    {confirm && <label><input type="checkbox" checked={confirmUnlimited} onChange={e => setUnlimited(e.target.checked)} /> Confirm periods with no cap</label>}
    {approve && <label><input type="checkbox" checked={approveAssist} onChange={e => setApproval(e.target.checked)} /> Approve assistance for production selection</label>}
    {message && <SettingsHint role="status">{message}</SettingsHint>}
    <TwoUp>
      <ActionButton type="button" disabled={busy || !validation.success || !view.credential} onClick={() => submit(true)}>Test connection</ActionButton>
      <ActionButton type="button" disabled={busy} onClick={() => update(defaultSlipAi)}>Restore defaults</ActionButton>
      {view.previous && <ActionButton type="button" disabled={busy} onClick={() => update(view.previous!)}>Restore previous revision</ActionButton>}
      <ActionButton type="button" disabled={busy} onClick={() => update(view.settings)}>Cancel</ActionButton>
      <ActionButton type="button" $variant="primary" disabled={busy || !validation.success || confirm && !confirmUnlimited ||
        approve && !approveAssist} onClick={() => submit(false)}>Save AI settings</ActionButton>
    </TwoUp>
    <h2>Usage · {view.settings.timezone}</h2>
    <SettingsHint>Today {money(view.daily)} · {remaining(view.settings.daily,view.daily+view.held)} remaining · Resets {date(view.window.nextDay)}
      <br />Month {money(view.monthly)} · {remaining(view.settings.monthly,view.monthly+view.held)} remaining · Resets {date(view.window.nextMonth)}
      <br />Outstanding reservations {money(view.held)}</SettingsHint>
    {view.summary && <SettingsHint>Last 100 scheduled audits · {view.summary.reviews} reviews · {view.summary.fallback} local fallbacks · {view.summary.shadow} shadow · {view.summary.assisted} assisted
      <br />Request errors this month {errors}</SettingsHint>}
    {!!view.pending?.length && <Drawer $plain><summary>Reconcile provider usage</summary><div>
      <SettingsHint>Match the client request ID to your provider statement. Enter confirmed totals, including zeros. Never enter API keys.</SettingsHint>
      <FieldBlock label="Outstanding request"><select disabled={busy} value={statement.id ?? ""}
        onChange={e => setStatement({ id: e.target.value })}>
        <option value="">Choose a request</option>
        {view.pending.map(p => <option key={p.id} value={p.id}>{p.country} · {date(p.createdAt)} · {p.id.slice(0,8)}</option>)}
      </select></FieldBlock>
      {statement.id && <FieldBlock label="Client request ID"><input readOnly value={statement.id} /></FieldBlock>}
      <FieldBlock label="Statement reference"><input value={statement.reference ?? ""} disabled={busy} maxLength={64}
        onChange={e => setStatement({ ...statement, reference: e.target.value, confirmed: "" })} /></FieldBlock>
      <TwoUp>{usageKeys.map((key,i) => <FieldBlock key={key} label={["Input tokens","Cached input","Cache writes","Output tokens","Reasoning tokens"][i]!}>
        <input type="number" disabled={busy} min={0} value={statement[key] ?? ""}
          onChange={e => setStatement({ ...statement, [key]: e.target.value, confirmed: "" })} />
      </FieldBlock>)}</TwoUp>
      <label><input type="checkbox" disabled={busy} checked={statement.confirmed === "yes"}
        onChange={e => setStatement({ ...statement, confirmed: e.target.checked ? "yes" : "" })} /> I verified this usage with the provider</label>
      <ActionButton type="button" disabled={busy || !reconciliation.success} onClick={reconcile}>Reconcile usage</ActionButton>
    </div></Drawer>}
    {view.groups.map(g => <SettingsHint key={[g.country,g.model,g.stage,g.state].join("/")}>
      {g.country} · {g.model} · {g.stage} · {g.requests} {g.state} · {money(g.monthly)} of {money(g.estimated)} reserved
      <br />Input {g.input} · Cached {g.cached} · Writes {g.writes} · Output {g.output} including {g.reasoning} reasoning
    </SettingsHint>)}
  </PanelBody>;
}
