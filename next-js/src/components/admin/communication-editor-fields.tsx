"use client";

import { useEffect, useRef, useState } from "react";
import { iso31661 } from "iso-3166";
import styled from "styled-components";
import { FileInput, SelectInput, TextInput, TextLink } from "@/components/ui/controls";
import { DateTimeField } from "@/components/ui/date-time-field";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { communicationAudiences, communicationAudienceLabels, communicationPages, communicationPageLabels,
  communicationPriorities, communicationPriorityLabels, type CommunicationConfig } from "@/domain/communications";
import { dateTimeIntervalRange, localDateTimeValue } from "@/domain/date-time";
import { toUtcIsoString } from "@/domain/calendar";
import { startRequestDeadline } from "@/domain/request-deadline";
import { ActionButton, CheckField, FieldError, FieldRow, FormStack, Hint } from "./admin-form";
import { communicationAdminApi } from "./communication-admin-state";
import { communicationClock, communicationWeekdays } from "./communication-review";

const audiences = communicationAudiences.filter(value => value !== "everyone").map(value => ({ value, label: communicationAudienceLabels[value] }));
const pages = communicationPages.map(value => ({ value, label: communicationPageLabels[value] }));
const countries = iso31661.map(({ alpha2, name }) => ({ value: alpha2, label: name })).sort((a, b) => a.label.localeCompare(b.label, "en"));
const weekdays = communicationWeekdays.map((label, index) => ({ value: String(index), label }));
const timeZones = [...new Set(["Africa/Kampala", "UTC", ...Intl.supportedValuesOf("timeZone")])].sort();

type Targeting = CommunicationConfig["targeting"];
type Schedule = CommunicationConfig["schedule"];

export function CommunicationAudienceFields({ value, disabled, onChange }: {
  value: Targeting; disabled: boolean; onChange: (next: Targeting) => void;
}) {
  const unknownCountry = <SelectInput fitOptions label="Unknown country" disabled={disabled} value={value.countries.unknown}
    onChange={event => onChange({ ...value, countries: { ...value.countries,
      unknown: event.currentTarget.value as Targeting["countries"]["unknown"] } })}>
    <option value="default">{value.countries.mode === "include" ? "Default · Exclude" : "Default · Include"}</option>
    <option value="include">Include</option><option value="exclude">Exclude</option>
  </SelectInput>;
  return <FormStack>
    <SearchableSelect fitOptions label="Audience" values={value.audiences.filter(audience => audience !== "everyone")} options={audiences}
      onValuesChange={selected => onChange({ ...value, audiences: selected.length ? selected as Targeting["audiences"] : ["everyone"] })}
      allLabel="Everyone" searchLabel="Find audience" emptyLabel="No matching audiences" disabled={disabled} />
    <FieldRow>
      <SelectInput fitOptions label="Country targeting" disabled={disabled} value={value.countries.mode} onChange={event => {
        const mode = event.currentTarget.value as Targeting["countries"]["mode"];
        onChange({ ...value, countries: { ...value.countries, mode, values: mode === "all" ? [] : value.countries.values } });
      }}>
        <option value="all">All countries</option><option value="include">Include countries</option><option value="exclude">Exclude countries</option>
      </SelectInput>
      {value.countries.mode !== "all" && <SearchableSelect fitOptions label="Countries" values={value.countries.values} options={countries}
        onValuesChange={values => onChange({ ...value, countries: { ...value.countries, values } })}
        allLabel="Select countries" searchLabel="Find countries" emptyLabel="No matching countries" disabled={disabled} />}
      {value.countries.mode !== "all" && unknownCountry}
    </FieldRow>
    {value.countries.mode === "all" ? <Disclosure>
      <summary>Unknown country handling</summary>
      <FormStack>{unknownCountry}<Hint>Country comes from approximate analytics location and can be unknown.</Hint></FormStack>
    </Disclosure> : <Hint>Country comes from approximate analytics location and can be unknown.</Hint>}
    <FieldRow>
      <SelectInput fitOptions label="Page targeting" disabled={disabled} value={value.pages.mode} onChange={event => {
        const mode = event.currentTarget.value as Targeting["pages"]["mode"];
        onChange({ ...value, pages: { mode, values: mode === "all" ? [] : value.pages.values } });
      }}>
        <option value="all">All pages</option><option value="include">Include pages</option><option value="exclude">Exclude pages</option>
      </SelectInput>
      {value.pages.mode !== "all" && <SearchableSelect fitOptions label="Pages" values={value.pages.values} options={pages}
        onValuesChange={values => onChange({ ...value, pages: { ...value.pages, values: values as Targeting["pages"]["values"] } })}
        allLabel="Select pages" searchLabel="Find pages" emptyLabel="No matching pages" disabled={disabled} />}
    </FieldRow>
  </FormStack>;
}

function localMinute(instant: string | null, zone: string) {
  return instant ? localDateTimeValue(Date.parse(instant), zone) : "";
}

function scheduleInstant(value: string, zone: string) {
  if (!value) return null;
  try { return toUtcIsoString(dateTimeIntervalRange({ from: value, to: value }, zone).window.startInclusive); }
  catch { return null; }
}

const clockMinute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

export function CommunicationScheduleFields({ type, value, disabled, onChange }: {
  type: CommunicationConfig["type"]; value: Schedule; disabled: boolean; onChange: (next: Schedule) => void;
}) {
  const { timeZone } = value;
  const usesEvent = type === "meeting" || type === "training" || type === "maintenance";
  const zones = timeZones.includes(timeZone) ? timeZones : [timeZone, ...timeZones];
  const updateTime = (field: "publishAt" | "expiresAt" | "eventStartAt" | "eventEndAt", local: string) => {
    onChange({ ...value, [field]: scheduleInstant(local, timeZone) });
  };

  return <FormStack>
    <FieldRow>
      <SelectInput fitOptions label="Time zone" value={timeZone} disabled={disabled} onChange={event => onChange({ ...value, timeZone: event.currentTarget.value })}>
        {zones.map(zone => <option key={zone}>{zone}</option>)}
      </SelectInput>
      <DateTimeField mode="datetime" label="Publish at" hint="Leave blank to publish now" timeZone={timeZone} disabled={disabled}
        value={localMinute(value.publishAt, timeZone)} onValueChange={local => updateTime("publishAt", local)} />
      <DateTimeField mode="datetime" label="Expires at" timeZone={timeZone} disabled={disabled}
        hint={type === "advertisement" ? "Defaults to seven days after publication" : undefined}
        value={localMinute(value.expiresAt, timeZone)} onValueChange={local => updateTime("expiresAt", local)} />
    </FieldRow>
    <div><TextLink href="/analytics#visits-by-hour" prefetch={false} target="_blank" rel="noopener noreferrer">View peak activity in Analytics</TextLink></div>
    {usesEvent && <FieldRow>
      <DateTimeField mode="datetime" label="Event starts" timeZone={timeZone} disabled={disabled}
        value={localMinute(value.eventStartAt, timeZone)} onValueChange={local => updateTime("eventStartAt", local)} />
      <DateTimeField mode="datetime" label="Event ends" timeZone={timeZone} disabled={disabled}
        value={localMinute(value.eventEndAt, timeZone)} onValueChange={local => updateTime("eventEndAt", local)} />
    </FieldRow>}
    <Disclosure>
      <summary>Reminders and display windows</summary>
      <FormStack>
        <CheckField><input type="checkbox" checked={value.onPublication} disabled={disabled}
          onChange={event => onChange({ ...value, onPublication: event.currentTarget.checked })} />Show on publication</CheckField>
        {usesEvent && <ReminderOffsets values={value.offsetsMinutes} disabled={disabled}
          onChange={offsetsMinutes => onChange({ ...value, offsetsMinutes })} />}
        <ReminderDates values={value.reminderTimes} zone={timeZone} disabled={disabled}
          onChange={reminderTimes => onChange({ ...value, reminderTimes })} />
        <TextInput type="number" label="Reminder window (minutes)" min={1} value={value.windowMinutes ?? ""} disabled={disabled}
          hint="Time a reminder stays eligible after its start"
          onChange={event => onChange({ ...value, windowMinutes: event.currentTarget.value === "" ? null : Number(event.currentTarget.value) })} />
        <CheckField><input type="checkbox" checked={value.recurrence !== null} disabled={disabled} onChange={event =>
          onChange({ ...value, recurrence: event.currentTarget.checked ? { weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 18 * 60, endMinute: 21 * 60 } : null })} />Repeat on selected days</CheckField>
        {value.recurrence && <RecurringFields value={value.recurrence} disabled={disabled}
          onChange={recurrence => onChange({ ...value, recurrence })} />}
      </FormStack>
    </Disclosure>
  </FormStack>;
}

function RecurringFields({ value, disabled, onChange }: {
  value: NonNullable<Schedule["recurrence"]>; disabled: boolean; onChange: (next: NonNullable<Schedule["recurrence"]>) => void;
}) {
  return <FieldRow>
    <SearchableSelect fitOptions label="Repeat days" values={value.weekdays.map(String)} disabled={disabled} options={weekdays}
      allLabel="Every day" allValues={weekdays.map(day => day.value)} searchLabel="Find day" emptyLabel="No matching day" searchable={false}
      onValuesChange={days => onChange({ ...value, weekdays: days.map(Number) })} />
    <DateTimeField mode="time" label="Window starts" value={communicationClock(value.startMinute)} disabled={disabled}
      onValueChange={time => { if (time) onChange({ ...value, startMinute: clockMinute(time) }); }} />
    <DateTimeField mode="time" label="Window ends" value={communicationClock(value.endMinute)} disabled={disabled}
      onValueChange={time => { if (time) onChange({ ...value, endMinute: clockMinute(time) }); }} />
    {value.endMinute <= value.startMinute && <Hint>This window continues to the next day.</Hint>}
  </FieldRow>;
}

function ReminderOffsets({ values, disabled, onChange }: { values: readonly number[]; disabled: boolean; onChange: (next: number[]) => void }) {
  const [offset, setOffset] = useState("");
  const [direction, setDirection] = useState<"before" | "at" | "after">("before");
  const minutes = direction === "at" ? 0 : Number(offset) * (direction === "before" ? -1 : 1);
  const canAdd = (direction === "at" || Number.isInteger(minutes) && Number(offset) > 0 && Math.abs(minutes) <= 525600)
    && !values.includes(minutes) && values.length < 40;
  return <FormStack>
    <FieldRow>
      <SelectInput fitOptions label="Event reminder" value={direction} disabled={disabled}
        onChange={event => setDirection(event.currentTarget.value as typeof direction)}>
        <option value="before">Before event starts</option><option value="at">At event start</option><option value="after">After event starts</option>
      </SelectInput>
      {direction !== "at" && <TextInput type="number" min={1} max={525600} label="Offset (minutes)" value={offset} disabled={disabled}
        onChange={event => setOffset(event.currentTarget.value)} />}
      <InlineAction type="button" disabled={disabled || !canAdd} onClick={() => {
        onChange([...values, minutes].sort((a, b) => a - b));
        setOffset("");
      }}>Add reminder</InlineAction>
    </FieldRow>
    {!!values.length && <ReminderList aria-label="Event reminders">
      {values.map(value => <li key={value}>
        <span>{value === 0 ? "At start" : `${Math.abs(value)} min ${value < 0 ? "before" : "after"} start`}</span>
        <ActionButton type="button" disabled={disabled} aria-label={`Remove event reminder ${value} minutes`}
          onClick={() => onChange(values.filter(other => other !== value))}>Remove</ActionButton>
      </li>)}
    </ReminderList>}
  </FormStack>;
}

function ReminderDates({ values, zone, disabled, onChange }: {
  values: readonly string[]; zone: string; disabled: boolean; onChange: (next: string[]) => void;
}) {
  const [pending, setPending] = useState("");
  const instant = scheduleInstant(pending, zone);
  return <FormStack>
    <FieldRow>
      <DateTimeField mode="datetime" label="Additional reminder time" timeZone={zone} disabled={disabled} value={pending} onValueChange={setPending} />
      <InlineAction type="button" disabled={disabled || !instant || values.includes(instant) || values.length >= 40}
        onClick={() => { if (instant) { onChange([...values, instant].sort()); setPending(""); } }}>Add time</InlineAction>
    </FieldRow>
    {!!values.length && <ReminderList aria-label="Additional reminders">
      {values.map(value => <li key={value}>
        <time dateTime={value}>{localMinute(value, zone).replace("T", " · ")}</time>
        <ActionButton type="button" disabled={disabled} aria-label={`Remove reminder at ${localMinute(value, zone).replace("T", " ")}`}
          onClick={() => onChange(values.filter(other => other !== value))}>Remove</ActionButton>
      </li>)}
    </ReminderList>}
  </FormStack>;
}

export function CommunicationAdvancedFields({ priority, frequency, disabled, redisplay, onPriority, onFrequency, onRedisplay }: {
  priority: CommunicationConfig["priority"]; frequency: CommunicationConfig["frequency"]; disabled: boolean; redisplay: boolean;
  onPriority: (next: CommunicationConfig["priority"]) => void; onFrequency: (next: CommunicationConfig["frequency"]) => void;
  onRedisplay?: (next: boolean) => void;
}) {
  return <Disclosure>
    <summary>Advanced</summary>
    <FormStack>
      <FieldRow>
        <SelectInput fitOptions label="Priority" value={priority} disabled={disabled}
          onChange={event => onPriority(event.currentTarget.value as CommunicationConfig["priority"])}>
          {communicationPriorities.map(value => <option key={value} value={value}>{communicationPriorityLabels[value]}</option>)}
        </SelectInput>
        <TextInput type="number" min={1} max={1000} label="Maximum impressions per recipient" value={frequency.maxImpressions ?? ""} disabled={disabled}
          onChange={event => onFrequency({ ...frequency, maxImpressions: event.currentTarget.value === "" ? null : Number(event.currentTarget.value) })} />
        <TextInput type="number" min={1} max={525600} label="Minimum interval (minutes)" value={frequency.minIntervalMinutes ?? ""} disabled={disabled}
          onChange={event => onFrequency({ ...frequency, minIntervalMinutes: event.currentTarget.value === "" ? null : Number(event.currentTarget.value) })} />
      </FieldRow>
      <CheckField><input type="checkbox" checked={frequency.once} disabled={disabled}
        onChange={event => onFrequency({ ...frequency, once: event.currentTarget.checked })} />Show only once per recipient</CheckField>
      <CheckField><input type="checkbox" checked={frequency.acknowledge} disabled={disabled}
        onChange={event => onFrequency({ ...frequency, acknowledge: event.currentTarget.checked })} />Offer an acknowledgment button</CheckField>
      {onRedisplay && <CheckField><input type="checkbox" checked={redisplay} disabled={disabled}
        onChange={event => onRedisplay(event.currentTarget.checked)} />Allow this revision to appear again</CheckField>}
    </FormStack>
  </Disclosure>;
}

export function CommunicationAdImage({ image, disabled, onChange, onBusy }: {
  image: CommunicationConfig["content"]["image"]; disabled: boolean;
  onChange: (next: CommunicationConfig["content"]["image"]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const active = useRef<AbortController>(null);
  const [error, setError] = useState("");
  useEffect(() => () => { active.current?.abort(); }, []);
  async function upload(file: File) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const endDeadline = startRequestDeadline(controller, 30_000);
    setError("");
    onBusy(true);
    const data = new FormData();
    data.set("image", file);
    try {
      const response = await fetch(`${communicationAdminApi}/image`, { method: "POST", body: data, signal: controller.signal });
      const body = await response.json();
      controller.signal.throwIfAborted();
      if (!response.ok || typeof body.url !== "string") throw new Error(typeof body.message === "string" ? body.message : "The image could not be uploaded.");
      onChange({ url: body.url, alt: image?.alt ?? "" });
    } catch (failure) {
      if (active.current === controller) setError(failure instanceof Error ? failure.message : "The image could not be uploaded.");
    } finally {
      endDeadline();
      if (active.current === controller) { active.current = null; onBusy(false); }
    }
  }

  return <FormStack>
    <FileInput label={image ? "Replace advertisement image" : "Advertisement image"} accept="image/jpeg,image/png,image/webp"
      disabled={disabled} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }} />
    {image && <FieldRow>
      <TextInput label="Image description" hint="Describe the image for people using assistive technology" required value={image.alt} maxLength={160} disabled={disabled}
        onChange={event => onChange({ ...image, alt: event.currentTarget.value })} />
      <InlineAction type="button" disabled={disabled} onClick={() => onChange(null)}>Remove image</InlineAction>
    </FieldRow>}
    {error && <FieldError role="alert">{error}</FieldError>}
  </FormStack>;
}

const Disclosure = styled.details`
  border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  > summary {
    cursor: pointer;
    padding-block: var(--gh-spacing-2);
    min-block-size: var(--form-control-height);
    color: ${({ theme }) => theme.color.link};
    font-weight: var(--gh-weight-bold);
  }
  > div { padding-block-start: var(--gh-spacing-2); }
`;
const InlineAction = styled(ActionButton)`
  justify-self: start;
  align-self: end;
`;
const ReminderList = styled.ul`
  display: grid;
  gap: var(--gh-spacing-1);
  margin: 0;
  padding: 0;
  list-style: none;
  > li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--gh-spacing-2);
    align-items: center;
    justify-content: space-between;
  }
`;
