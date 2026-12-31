"use client";

import { useEffect, useState } from "react";
import { minimumConfigurablePickPercent } from "@/domain/slip-probability";
import { riskMarkets, riskPicks, riskPolicySchema, type RiskPolicy } from "@/domain/risk-policy";
import { ActionButton, FieldBlock, postAdmin, replyMessage } from "./admin-form";
import { PanelBody, Drawer } from "./desk-styles";
import { SettingsHint, TwoUp } from "./settings-styles";
import { readAdminSnapshot } from "./use-admin-refresh";

const endpoint = "/api/admin/risk";
const fields = [
  ["minimumProbability", "Minimum probability (%)", minimumConfigurablePickPercent, 100],
  ["minimumVote", "Minimum safety vote", 8, 10],
  ["preferredVote", "Preferred vote", 8, 10],
  ["maximumFailure", "Maximum individual risk (%)", 0, 20],
  ["maximumSlipRisk", "Maximum slip risk (%)", 0, 99],
  ["minimumConfidence", "Minimum confidence (%)", 50, 100],
  ["minimumSample", "Minimum effective matches per team", 1, 1500],
  ["maximumLegs", "Maximum selections per slip", 1, 50],
  ["maximumRepetition", "Maximum slips per fixture", 1, 25],
  ["maximumAgeHours", "Maximum forecast age (hours)", 1, 48],
] as const;
type View = { mode?: "off" | "enforce" | "shadow"; revision: number; policy: RiskPolicy; competitions: {id: string; country: string | null; name: string}[] };
function toggle<T>(values: T[], item: T) {
  return values.includes(item) ? values.filter(v => v !== item) : [...values,item];
}
const label = (text: string) => text.replaceAll("-", " ").replace(/^./u, first => first.toUpperCase());

export function RiskSettings() {
  const [saved,setSaved] = useState<View>();
  const [draft,setDraft] = useState<RiskPolicy>();
  const [message,setMessage] = useState("");
  const [search,setSearch] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void readAdminSnapshot<View>(endpoint).then(view => {
      if (active) { setSaved(view); setDraft(view.policy); }
    }).catch(() => { if (active) setMessage("Could not load risk settings."); });
    return () => { active = false; };
  }, []);
  if (!draft || !saved) return <PanelBody aria-busy={!message}>{message || "Loading risk settings…"}</PanelBody>;
  const update = (change: Partial<RiskPolicy>) => { setDraft({ ...draft, ...change }); setMessage(""); };
  const save = async () => {
    const check = riskPolicySchema.safeParse(draft);
    if (!check.success) {
      setMessage("Check the displayed limits. The preferred vote must meet the minimum vote.");
      return;
    }
    setBusy(true);
    const reply = await postAdmin(endpoint, { revision: saved.revision, policy: check.data });
    setBusy(false);
    if (!reply.ok) return setMessage(replyMessage(reply, "Risk settings could not be saved."));
    setSaved({ ...saved, policy: draft, revision: Number(reply.body.revision) });
    setMessage("Risk settings saved.");
  };
  const competitions = saved.competitions.filter(c => (c.country + " " + c.name).toLowerCase().includes(search.toLowerCase()));
  return <PanelBody aria-busy={busy}>
    <SettingsHint>Applies to new recommendations, Auto Build and scheduled slips. Each slip allows one pick per fixture. Missing evidence, repeated teams and repeated competitions exclude a combination. Limits never relax to fill a band.</SettingsHint>
    <SettingsHint>Match context is {saved.mode === "enforce" ? "enforced" : saved.mode === "shadow" ? "in shadow mode" : "off"}.
      {" "}The check compares scoring and defending form, venue and head-to-head results with the forecast.
      It tests each pick and the combined slip against a safety margin. Shadow mode records results without changing selections.</SettingsHint>
    <SettingsHint>Slip risk uses the product of conservative probabilities assuming independent results.
      The average on the card describes individual picks.</SettingsHint>
    <TwoUp>{fields.map(([field,title,min,max]) => <FieldBlock key={field} label={title + " (" + min + "–" + max + ")"}>
      <input type="number" disabled={busy} min={min} max={max} step="any" value={Number.isNaN(draft[field]) ? "" : draft[field]}
        onChange={e => update({ [field]: e.currentTarget.valueAsNumber })} />
    </FieldBlock>)}</TwoUp>
    <h2>Permitted markets and picks</h2>
    {riskMarkets.map(market => <Drawer $plain key={market}><summary>{label(market)}</summary><div>
      <label><input type="checkbox" disabled={busy} checked={!draft.excludedMarkets.includes(market)}
        onChange={() => update({ excludedMarkets: toggle(draft.excludedMarkets, market) })} /> Allow this market</label>
      <FieldBlock label="Minimum vote (8–10)">
        <input type="number" min={8} max={10} step="0.01" disabled={busy} placeholder={String(draft.minimumVote)}
          value={draft.marketVotes[market] ?? ""} onChange={e => {
            const marketVotes = { ...draft.marketVotes };
            if (!e.currentTarget.value) delete marketVotes[market];
            else marketVotes[market] = e.currentTarget.valueAsNumber;
            update({ marketVotes });
          }} />
      </FieldBlock>
      <TwoUp>{riskPicks.filter(p => p.market === market).map(({ outcome }) => <label key={outcome}>
        <input type="checkbox" disabled={busy || draft.excludedMarkets.includes(market)} checked={!draft.excludedPicks.includes(outcome)}
          onChange={() => update({ excludedPicks: toggle(draft.excludedPicks, outcome) })} /> {label(outcome)}
      </label>)}</TwoUp>
    </div></Drawer>)}
    <Drawer $plain><summary>Excluded competitions ({draft.excludedCompetitions.length})</summary><div>
      <FieldBlock label="Find a competition"><input type="search" value={search} onChange={e => setSearch(e.target.value)} /></FieldBlock>
      {competitions.filter(c => draft.excludedCompetitions.includes(c.id)).concat(competitions.filter(c =>
        !draft.excludedCompetitions.includes(c.id)).slice(0,50)).map(c => <label key={c.id}>
        <input type="checkbox" disabled={busy} checked={draft.excludedCompetitions.includes(c.id)}
          onChange={() => update({ excludedCompetitions: toggle(draft.excludedCompetitions, c.id) })} /> {c.country} {c.name}
      </label>)}
    </div></Drawer>
    {message && <SettingsHint role="status">{message}</SettingsHint>}
    <TwoUp>
      <ActionButton type="button" disabled={busy} onClick={() => { setDraft(saved.policy); setMessage(""); }}>Undo</ActionButton>
      <ActionButton type="button" $variant="primary" disabled={busy || draft === saved.policy} onClick={save}>Save risk settings</ActionButton>
    </TwoUp>
  </PanelBody>;
}
