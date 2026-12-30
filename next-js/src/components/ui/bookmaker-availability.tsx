"use client";

import { useEffect, useState } from "react";
import { availabilityFilter, availabilityLabels, availabilityStates, canonicalAvailabilityKey,
  type Availability, type AvailabilityEvidence, type AvailabilityIndex } from "@/domain/bookmaker-availability";
import { createMessages } from "@/i18n/messages";
import { BookmakerLogo } from "@/components/slips/slip-bookmaker-codes";
import { SelectInput } from "./controls";
import { SearchableSelect } from "./searchable-select";

export function AvailabilitySelect({ locale, enhanced, bookmaker, value, onChange }: {
  locale: string; enhanced: boolean; bookmaker: { name: string; logoUrl: string | null } | null;
  value: string | undefined; onChange: (state: Availability | undefined) => void;
}) {
  const messages = createMessages(locale);
  // Builder scopes one availability status to the country default. Only the menu uses "all".
  const options = [{ value: "all", label: "All" }, ...availabilityStates.map(state => ({
    value: state, label: bookmaker ? `${bookmaker.name} \u00b7 ${availabilityLabels[state]}` : availabilityLabels[state],
    icon: bookmaker?.logoUrl ? <BookmakerLogo bookmaker={bookmaker} /> : null,
  }))];
  if (!enhanced) return <SelectInput name="availability" label="Bookmaker availability" defaultValue={value ?? ""}>
    {options.map(option => <option key={option.value} value={option.value === "all" ? "" : option.value}>{option.label}</option>)}
  </SelectInput>;
  return <>
    <input type="hidden" name="availability" value={value ?? ""} />
    <SearchableSelect single label="Bookmaker availability" values={[value || "all"]} options={options}
      searchLabel="Find bookmakers" emptyLabel="No matching bookmakers"
      confirmation={{ scope: bookmaker?.name ?? "availability", resetValues: ["all"], resetLabel: messages.text("feed.filters.reset"),
        cancelLabel: messages.text("feed.filters.cancel"), applyLabel: messages.text("filters.apply") }}
      onValuesChange={([state]) => onChange(state === "all" ? undefined : availabilityFilter.parse(state))} />
  </>;
}

type Fixture = { fixtureId: string; kickoffAt: number | null };
type Snapshot = Record<string, { countryPricing?: boolean; kickoffAt: number; prices: AvailabilityIndex }>;
const empty: Snapshot = {};

export function useAvailability(fixtures: readonly Fixture[], scope?: {
  bookmakers?: readonly string[] | undefined; bookmakerCountry?: string | undefined;
}) {
  const idsKey = [...new Set(fixtures.map(f => f.fixtureId))].sort().join(",");
  const selection = scope?.bookmakers?.length ? new URLSearchParams({
    bookmakers: [...scope.bookmakers].sort().join(","), bookmakerCountry: scope.bookmakerCountry ?? "",
  }).toString() : "";
  const key = idsKey ? idsKey + "?" + selection : "";
  const [result, setResult] = useState<{ key: string; snapshot: Snapshot }>();
  // Closing a picker must discard the previous check, even when the same fixture reopens.
  if (result && result.key !== key) setResult(undefined);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    async function read() {
      const snapshot: Snapshot = {};
      const ids = idsKey.split(",");
      for (let start = 0; start < ids.length; start += 100) {
        const params = new URLSearchParams(selection);
        for (const id of ids.slice(start, start + 100)) params.append("id", id);
        const response = await fetch("/api/bookmakers/availability?" + params, { cache: "no-store", signal: controller.signal });
        if (!response.ok) break;
        Object.assign(snapshot, await response.json());
      }
      return snapshot;
    }
    void read().catch(() => empty).then(snapshot => {
      if (!controller.signal.aborted) setResult({ key, snapshot });
    });
    return () => controller.abort();
  }, [key, idsKey, selection]);
  const snapshot = result?.key === key ? result.snapshot : empty;
  function check(fixture: Fixture, family: string, selection: string) {
    const entry = snapshot[fixture.fixtureId];
    if (entry && entry.kickoffAt === fixture.kickoffAt) return entry.prices[canonicalAvailabilityKey(family, selection)];
  }
  return { check, countryPricing: (fixture: Fixture) => snapshot[fixture.fixtureId]?.countryPricing === true, pending: !!key && result?.key !== key };
}

export function AvailabilityText({ evidence }: { evidence: AvailabilityEvidence | undefined }) {
  return <small>{evidence?.bookmaker && evidence.bookmaker + " · "}{availabilityLabels[evidence?.status ?? "unverified"]}
    {evidence?.price && " · " + evidence.price}
    {evidence?.checkedAt && <> · <time dateTime={new Date(evidence.checkedAt).toISOString()}>
      {new Date(evidence.checkedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</time></>}</small>;
}

export function AvailabilityWarning({ picks }: { picks: readonly (Fixture & { family: string; selection: string })[] }) {
  const { check, pending } = useAvailability(picks);
  if (pending) return null;
  const missing = new Set<string>();
  for (const pick of picks) {
    const state = check(pick, pick.family, pick.selection)?.status ?? "unverified";
    if (state !== "supported") missing.add(state);
  }
  return missing.size ? <p role="status">Some selections are {[...missing].join(" or ")} for your default bookmaker.
    Check the markets before using a code.</p> : null;
}
