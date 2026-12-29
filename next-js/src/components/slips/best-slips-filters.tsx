"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { DateStrip } from "@/components/match/feed-dates";
import { FilterDialogTrigger } from "@/components/ui/filter-dialog-trigger";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { FilterDialogContent, FilterDialogSection, FilterFieldRow, FilterSection, FiltersDialog } from "@/components/ui/advanced-filter-dialog";
import { SelectInput } from "@/components/ui/controls";
import { DateTimeField } from "@/components/ui/date-time-field";
import { MutedText } from "@/components/ui/layout";
import { BestSlipsQueryError, bestSlipsPeriods, bestSlipsQueryRules, bestSlipsRangeFields, bestSlipsStatuses,
  bestSlipsPageSearch, defaultBestSlipsQuery, defaultBestSlipsStatus, parseBestSlipsQuery, resolveBestSlipsDates, selectBestSlipsDates, selectSlipSummaryResult,
  type BestSlipsDates, type BestSlipsPeriod, type BestSlipsQuery, type BestSlipsRangeField, type BestSlipsStatus } from "@/domain/best-slips-query";
import type { ReportingDate } from "@/domain/calendar";
import { formatProbabilityValue } from "@/domain/feed-query";
import { bestSlipsHref } from "@/domain/navigation";
import type { PerformanceSummaryCounts } from "@/domain/performance-summary";
import { publicPolicy } from "@/domain/public-policy";
import { commitSlipNumber, type SlipNumericField } from "@/domain/slip-input-guards";
import { createMessages, type Messages } from "@/i18n/messages";
import { bestSlipsBrowseBand, browsableBestSlipOddsBands, defaultBestSlipsBrowseFilterBand, type BestSlipsBrowseFilterBand } from "@/domain/best-slip-odds-bands";
import { AppliedSelection, AppliedSummary, FilterButton, FiltersPanel, OddsBandButtons } from "./best-slips-filter-styles";
import { SlipNumericInput } from "./slip-numeric-input";
import { media } from "@/styles/theme";
import styled from "styled-components";

const OddsBandSelector = styled.div`
  display: grid; min-inline-size: 0; inline-size: 100%;
  [data-desktop-odds-bands] { display: grid; }
  [data-mobile-odds-band] { display: none; }
  [data-mobile-odds-band] [data-floating-field] > label,
  [data-mobile-odds-band] [data-control-field] > [data-select-trigger] > [data-select-label] { padding-inline: 0; }
  ${media.belowDesktop} {
    [data-desktop-odds-bands] { display: none; }
    [data-mobile-odds-band] { display: block; inline-size: 100%; }
    [data-mobile-odds-band] select, [data-mobile-odds-band] [data-select-trigger] {
      padding-inline-start: var(--gh-spacing-1_5); padding-inline-end: var(--gh-spacing-1_5); gap: var(--gh-spacing-1);
    }
    [data-mobile-odds-band] [data-select-label] { white-space: nowrap; }
    [data-select-trigger] > [data-select-label] { inset-inline-start: var(--gh-spacing-1); max-inline-size: calc(100% - var(--gh-spacing-2)); }
    [data-select-options] > li > span { white-space: nowrap; }
  }
`;

const SlipFilterTrigger = styled(FilterDialogTrigger)`
  ${media.belowDesktop} {
    position: relative; inline-size: max-content; gap: var(--gh-spacing-1); padding-inline: var(--gh-spacing-1_5);
    > svg { font-size: var(--gh-size-3_5); }
    > b {
      position: absolute; inset-block-start: var(--gh-spacing-0_25); inset-inline-end: var(--gh-spacing-0_5);
      font-size: var(--gh-font-micro); line-height: var(--gh-leading-compact);
    }
  }
`;

const periodLabels = {
  upcoming: "bestSlips.filters.todayUpcoming",
  today: "feed.date.today", yesterday: "feed.date.yesterday", tomorrow: "feed.date.tomorrow",
  last3: "feed.date.last-3-days", last7: "feed.date.last-7-days", last30: "feed.date.last-30-days",
  next3: "feed.date.next-3-days", next7: "feed.date.next-7-days", next30: "feed.date.next-30-days",
  all: "bestSlips.filters.allDates", custom: "bestSlips.filters.customRange",
} as const satisfies Record<BestSlipsPeriod, Parameters<Messages["text"]>[0]>;
const numericFields = { probMin: "totalProbMin", probMax: "totalProbMax", matchesMin: "teamsMin", matchesMax: "teamsMax" } as const satisfies Record<BestSlipsRangeField, SlipNumericField>;

type Draft = { period: BestSlipsPeriod; status: BestSlipsStatus | undefined; oddsBand: BestSlipsBrowseFilterBand; from: string; to: string }
  & Record<BestSlipsRangeField, string>;

function filterDraft(query: BestSlipsQuery, today: ReportingDate, wonFirst: boolean): Draft {
  const { from, to } = resolveBestSlipsDates(query, today);
  const status = query.status === defaultBestSlipsStatus(query, today, wonFirst) ? undefined : query.status;
  return { period: query.period, status, oddsBand: query.oddsBand ?? defaultBestSlipsBrowseFilterBand,
    from: from ?? today, to: to ?? today, probMin: query.probMin === undefined ? "" : formatProbabilityValue(query.probMin),
    probMax: query.probMax === undefined ? "" : formatProbabilityValue(query.probMax),
    matchesMin: String(query.matchesMin ?? ""), matchesMax: String(query.matchesMax ?? "") };
}

function compileDraft(draft: Draft, today: ReportingDate, wonFirst: boolean): BestSlipsQuery {
  const fields = { ...draft };
  for (const field of bestSlipsRangeFields) {
    const parsed = commitSlipNumber(numericFields[field], fields[field]);
    if (!parsed.accepted) throw new BestSlipsQueryError("invalid-query");
    fields[field] = parsed.value;
  }
  return parseBestSlipsQuery(fields, today, wonFirst ? "all" : undefined);
}

function rangeLabel(minimum: number | undefined, maximum: number | undefined, format: (value: number) => string) {
  if (minimum !== undefined && maximum !== undefined) return `${format(minimum)}–${format(maximum)}`;
  if (minimum !== undefined) return `≥${format(minimum)}`;
  if (maximum !== undefined) return `≤${format(maximum)}`;
  return null;
}

/** A single local draft and shared controls serve both layouts. */
export function BestSlipsFilters({ query, appliedQuery = query, today, locale, busy = false, wonFirst = false, statistics, scannedDates, countSummary, onChange, ordinary = false }: {
  query: BestSlipsQuery; today: ReportingDate; locale: string; entitled?: boolean; busy?: boolean; wonFirst?: boolean; onChange: (query: BestSlipsQuery) => void;
  appliedQuery?: BestSlipsQuery;
  statistics?: PerformanceSummaryCounts | null | undefined; countSummary?: ReactNode;
  scannedDates?: BestSlipsDates | undefined;
  ordinary?: boolean;
}) {
  const m = createMessages(locale), prefix = useId();
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(() => filterDraft(appliedQuery, today, wonFirst));
  const [resetKey, setResetKey] = useState(0);
  const opener = useRef<HTMLButtonElement>(null);
  const dialogId = `${prefix}-filters`;
  const draftStatus = draft.status ?? defaultBestSlipsStatus(draft, today, wonFirst);

  function openFilters() {
    setDraft(filterDraft(appliedQuery, today, wonFirst)); setOpen(true);
  }
  function closeFilters() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  let compiled: BestSlipsQuery | undefined, applyError: string | undefined;
  if (open) try { compiled = compileDraft(draft, today, wonFirst); }
  catch (error) {
    const code = error instanceof BestSlipsQueryError ? error.code : "invalid-query";
    applyError = m.text(code === "invalid-date" ? "bestSlips.filters.invalidDate"
      : code === "range-too-large" ? "bestSlips.filters.rangeTooLong"
      : code === "invalid-range" ? (draft.period === "custom" && draft.from > draft.to ? "bestSlips.filters.invalidRange" : "slips.guard.range")
      : "bestSlips.filters.invalidNumbers", { days: m.number(bestSlipsQueryRules.maximumDays) });
  }
  function applyFilters() {
    if (!compiled) return;
    onChange(compiled);
    closeFilters();
  }

  function edit<Field extends keyof Draft>(field: Field, value: Draft[Field]) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  function numericInput(field: BestSlipsRangeField, label: string, edge: "minimum" | "maximum") {
    return <SlipNumericInput name={field} field={numericFields[field]} locale={locale} value={draft[field]} feedbackKey={resetKey}
      label={m.text(edge === "minimum" ? "feed.filters.min" : "feed.filters.max")}
      aria-label={m.text(`feed.filters.${edge}`, { label })} onValueChange={value => edit(field, value)} />;
  }

  const bounds = resolveBestSlipsDates(appliedQuery, today);
  const performanceDates = bounds.from && bounds.to ? m.reportingDateRangeCompact(bounds.from, bounds.to) : m.text("bestSlips.filters.allDates");
  const browsingDates = appliedQuery.period === "all" ? scannedDates : bounds;
  const currentRange = browsingDates?.from && browsingDates.to ? m.reportingDateRangeCompact(browsingDates.from, browsingDates.to) : null;
  const oddsLabel = appliedQuery.oddsBand === "all" ? "All odds bands" : bestSlipsBrowseBand(appliedQuery.oddsBand).label;
  const probabilityLabel = m.text("slips.averagePick"), matchCountLabel = m.text("bestSlips.filters.matchCount");
  const probabilityRange = rangeLabel(appliedQuery.probMin, appliedQuery.probMax,
    (value) => m.number(value / 100, { style: "percent", maximumFractionDigits: 3 }));
  const matchCountRange = rangeLabel(appliedQuery.matchesMin, appliedQuery.matchesMax, (value) => m.number(value));
  const selectBand = (oddsBand: BestSlipsBrowseFilterBand) => {
    if ((appliedQuery.oddsBand ?? defaultBestSlipsBrowseFilterBand) === oddsBand) return;
    const { cursor, ...filters } = appliedQuery;
    void cursor;
    onChange({ ...filters, oddsBand, page: 1 });
  };
  const selectDates = (from: ReportingDate, to: ReportingDate = from) => selectBestSlipsDates(appliedQuery, from, to, today, wonFirst);
  return <FiltersPanel aria-label={m.text("bestSlips.filters.title")} aria-busy={busy} data-best-slips-filters>
    <PerformanceSummary locale={locale} kind="slips" counts={statistics ?? null} slipBrowseRates
      compactHeader showHeader={false} showPricedFallbacks={false} showCoverage={false} activeResult={appliedQuery.status === "all" ? undefined : appliedQuery.status}
      onResult={(result) => onChange(selectSlipSummaryResult(appliedQuery, result ?? "all"))}
      disabled={busy}
      resultAttributes={(result) => ({ "data-slip-result": result ?? "all" })} />
    <DateStrip locale={locale} today={today} {...bounds} label={m.text("bestSlips.filters.dateLabel")} compactControls flexLeading
      leadingControl={<OddsBandSelector>
        <OddsBandButtons role="group" aria-label={m.text("bestSlips.filters.oddsRange")} data-best-slips-odds-bands data-desktop-odds-bands>
          <FilterButton type="button" disabled={busy} aria-pressed={appliedQuery.oddsBand === "all"}
            onClick={() => selectBand("all")}>All odds bands</FilterButton>
          {browsableBestSlipOddsBands.map(({ id, label }) => <FilterButton key={id} type="button" disabled={busy}
            aria-pressed={(appliedQuery.oddsBand ?? defaultBestSlipsBrowseFilterBand) === id} onClick={() => selectBand(id)}>{label}</FilterButton>)}
        </OddsBandButtons>
        <div data-mobile-odds-band>
          <SelectInput label={ordinary ? m.text("bestSlips.filters.mobileOddsRange") : m.text("bestSlips.filters.oddsRange")} aria-label={ordinary ? m.text("bestSlips.filters.mobileOddsRange") : m.text("bestSlips.filters.oddsRange")} fitOptions name="oddsBand"
            value={appliedQuery.oddsBand ?? defaultBestSlipsBrowseFilterBand} disabled={busy}
            onChange={event => selectBand(event.currentTarget.value as BestSlipsBrowseFilterBand)}>
            <option value="all">All odds bands</option>
            {browsableBestSlipOddsBands.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </SelectInput>
        </div>
      </OddsBandSelector>}
      filters={<SlipFilterTrigger ref={opener} aria-disabled={busy} data-best-slips-filter-trigger
        count={bestSlipsRangeFields.filter(field => appliedQuery[field] !== undefined).length}
        dialogId={dialogId} open={open} onClick={() => { if (!busy) openFilters(); }}>{m.text("filters.title")}</SlipFilterTrigger>}
      hrefForDay={date => `${bestSlipsHref(locale)}${bestSlipsPageSearch(selectDates(date))}`}
      onClearDates={() => {
        const cleared = { ...appliedQuery };
        delete cleared.cursor; delete cleared.from; delete cleared.to; delete cleared.interval;
        onChange({ ...cleared, period: "all", page: 1 });
      }}
      onDatesChange={(from, to) => onChange(selectDates(from, to))} />
    <AppliedSummary data-best-slips-applied aria-live="polite" aria-atomic="true">
      <AppliedSelection data-applied-selection>
        <span data-browse-scope="mobile">{performanceDates}</span>
        <span data-browse-scope="desktop">{currentRange ?? m.text("bestSlips.filters.allDates")}</span>
        <span data-applied-result data-browse-scope="desktop">{m.text(`bestSlips.filters.${appliedQuery.status}`)}</span>
        <span data-browse-scope="mobile" data-applied-odds-range>{m.text("bestSlips.filters.mobileOddsRange")}: {oddsLabel}</span>
        <span data-browse-scope="desktop">{m.text("bestSlips.filters.oddsRange")}: {oddsLabel}</span>
        {probabilityRange && <span data-browse-scope="desktop">{probabilityLabel} {probabilityRange}</span>}
        {matchCountRange && <span data-browse-scope="desktop">{matchCountLabel} {matchCountRange}</span>}
      </AppliedSelection>
      {countSummary}
    </AppliedSummary>
    {open && <FiltersDialog id={dialogId} open={open} locale={locale}
      onApply={applyFilters} onCancel={closeFilters} applyDisabled={busy || !compiled} applyError={applyError}
      onReset={() => { setDraft(filterDraft(defaultBestSlipsQuery(), today, wonFirst)); setResetKey(key => key + 1); }}
      closeLabel={m.text("filters.close")}>
      <FilterDialogContent data-best-slips-dialog-fields>
        <FilterDialogSection><FilterFieldRow>
          <SelectInput label={m.text("bestSlips.filters.slipDate")} name="period" value={draft.period} data-slip-period-select
            onChange={event => edit("period", event.currentTarget.value as BestSlipsPeriod)}>
            {bestSlipsPeriods.map(period => <option key={period} value={period}>{m.text(periodLabels[period])}</option>)}
          </SelectInput>
          <SelectInput label={m.text("slips.header.status")} name="status" value={draftStatus}
            onChange={event => edit("status", event.currentTarget.value as BestSlipsStatus)}>
            {bestSlipsStatuses.filter(status => status !== "others" || draftStatus === "others").map(status => <option key={status} value={status}>{m.text(`bestSlips.filters.${status}`)}</option>)}
          </SelectInput>
        </FilterFieldRow>
        {draft.period === "custom" && <FilterSection>
          <FilterFieldRow>
            <DateTimeField key={`from-${resetKey}`} mode="date" name="from" label={m.text("slips.dateFrom")} locale={locale}
              timeZone={publicPolicy.reportingTimeZone} value={draft.from} required onValueChange={from => edit("from", from)} />
            <DateTimeField key={`to-${resetKey}`} mode="date" name="to" label={m.text("slips.dateTo")} locale={locale}
              timeZone={publicPolicy.reportingTimeZone} value={draft.to} required onValueChange={to => edit("to", to)} />
          </FilterFieldRow>
          <MutedText>{m.text("bestSlips.filters.dateHint", { days: m.number(bestSlipsQueryRules.maximumDays) })}</MutedText>
        </FilterSection>}
        </FilterDialogSection>
        <FilterDialogSection><FilterSection>
          <legend>{m.text("bestSlips.filters.averageProbability")}</legend>
          <FilterFieldRow>{numericInput("probMin", probabilityLabel, "minimum")}{numericInput("probMax", probabilityLabel, "maximum")}</FilterFieldRow>
        </FilterSection></FilterDialogSection>
        <FilterDialogSection><FilterSection>
          <legend>{matchCountLabel}</legend>
          <FilterFieldRow>{numericInput("matchesMin", matchCountLabel, "minimum")}{numericInput("matchesMax", matchCountLabel, "maximum")}</FilterFieldRow>
        </FilterSection></FilterDialogSection>
      </FilterDialogContent>
    </FiltersDialog>}
  </FiltersPanel>;
}
