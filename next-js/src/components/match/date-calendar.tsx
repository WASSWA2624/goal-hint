"use client";

import { useId, useRef, useState } from "react";
import styled from "styled-components";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "@/components/ui/icons";
import { addReportingDays, parseReportingDate, type ReportingDate } from "@/domain/calendar";
import { feedQueryRules } from "@/domain/feed-query";
import { createMessages } from "@/i18n/messages";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { dialogFooterSurface, dialogHeaderSurface } from "@/components/ui/dialog-surfaces";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { media } from "@/styles/theme";
import { focusRing } from "./filter-parts";
import { keepFocusInSheet, SheetClose, SheetHeader, SheetScrim, sheetFrame, usePhoneSheet } from "./sheet-parts";

const dayMilliseconds = 86_400_000;
const firstMonth = "1000-01-01";
const lastMonth = "9999-12-01";
const time = (date: ReportingDate) => Date.parse(`${date}T00:00:00Z`);
const monthOf = (date: ReportingDate) => parseReportingDate(`${date.slice(0, 7)}-01`);
/** Inclusive number of days from `from` to `to`. */
const spanDays = (from: ReportingDate, to: ReportingDate) => Math.round((time(to) - time(from)) / dayMilliseconds) + 1;
function shiftMonth(month: ReportingDate, offset: number): ReportingDate {
  const value = new Date(time(month));
  value.setUTCMonth(value.getUTCMonth() + offset);
  return parseReportingDate(value.toISOString().slice(0, 10));
}
/** Monday-first weeks; blanks pad the days before the first of the month. */
function monthCells(month: ReportingDate): { lead: ReportingDate; cells: (ReportingDate | null)[] } {
  const monthEnd = new Date(time(month)), offset = (monthEnd.getUTCDay() + 6) % 7;
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const cells = Array.from({ length: offset + monthEnd.getUTCDate() }, (_, index) => index < offset ? null : addReportingDays(month, index - offset));
  return { lead: addReportingDays(month, -offset), cells };
}

const Frame = styled.div`
  ${sheetFrame}
  display: flex;
  ${media.desktop} { display: none; }
`;
const CalendarFields = styled.div`
  display: grid;
  gap: var(--gh-spacing-1_5);
`;
const Body = styled(CalendarFields)`
  min-block-size: 0;
  padding: var(--gh-spacing-2) var(--gh-spacing-3_5) var(--gh-spacing-2_5);
  overflow-y: auto;
  overscroll-behavior: contain;
`;
const MonthBar = styled.div`
  ${dialogHeaderSurface}
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: var(--gh-spacing-1);
  > h3 { margin: 0; font-size: var(--gh-font-reading); font-weight: ${({ theme }) => theme.typography.weight.heavy}; }
`;
const BarButton = styled.button`
  display: inline-grid;
  place-items: center;
  min-inline-size: var(--gh-size-10);
  min-block-size: var(--form-control-height);
  padding-inline: var(--gh-spacing-2);
  color: ${({ theme }) => theme.color.link};
  background: ${({ theme }) => theme.color.brandSoft};
  border: 0;
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit;
  font-size: var(--gh-font-body);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  cursor: pointer;
  > svg { font-size: var(--gh-font-title); }
  &:disabled { color: ${({ theme }) => theme.color.disabledText}; cursor: default; }
  ${media.hover} { &:hover:not(:disabled) { background: ${({ theme }) => theme.color.fieldHover}; } }
  ${focusRing}
`;
const Weekdays = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-caption);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  text-align: center;
`;
/** Columns touch, so a selected range reads as one continuous band. */
const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  row-gap: var(--gh-spacing-0_5);
`;
const DayButton = styled.button`
  min-inline-size: 0;
  min-block-size: var(--form-control-height);
  padding: 0;
  color: ${({ theme }) => theme.color.text};
  background: transparent;
  border: 0;
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit;
  font-size: var(--gh-font-emphasis);
  font-weight: ${({ theme }) => theme.typography.weight.medium};
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  ${media.hover} { &:hover:not([aria-pressed="true"]) { background: ${({ theme }) => theme.color.rowHover}; } }
  &[aria-current="date"] {
    color: ${({ theme }) => theme.color.accent.teal.text};
    font-weight: ${({ theme }) => theme.typography.weight.heavy};
    background: ${({ theme }) => theme.color.brandSoft};
  }
  &[data-in-range] { color: ${({ theme }) => theme.color.accent.teal.text}; background: ${({ theme }) => theme.color.brandSoft}; }
  &[data-endpoint] {
    color: ${({ theme }) => theme.color.onAction};
    background: ${({ theme }) => theme.gradient.action};
    font-weight: ${({ theme }) => theme.typography.weight.heavy};
    box-shadow: none;
  }
  &:focus-visible { outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_75)); }
`;
const Summary = styled.p`
  margin: 0;
  font-size: var(--gh-font-body);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  line-height: var(--gh-leading-compact);
  > small { display: block; color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); font-weight: ${({ theme }) => theme.typography.weight.body}; }
`;
const Footer = styled.div`
  ${dialogFooterSurface}
  display: flex;
  flex: none;
  gap: var(--gh-spacing-2);
  padding: var(--gh-spacing-2) var(--gh-spacing-3_5);
  border-block-start: 0;
  > button {
    min-block-size: var(--form-control-height);
    padding-inline: var(--gh-spacing-3);
    color: ${({ theme }) => theme.color.text};
    background: ${({ theme }) => theme.color.surface};
    border: 0;
    border-radius: ${({ theme }) => theme.radius.control};
    font: inherit;
    font-size: var(--gh-font-body);
    font-weight: ${({ theme }) => theme.typography.weight.bold};
    cursor: pointer;
    ${focusRing}
  }
  > button:last-child { flex: 1; color: ${({ theme }) => theme.color.onAction}; background: ${({ theme }) => theme.gradient.action};  }
`;

/**
 * Month calendar shared by the date strip and Filters. The first tap picks a day; a later tap within a year ends a
 * range, and any other tap starts again. Apply with one day picked selects that day.
 */
export function DateCalendar({ id, presentation = "sheet", locale, today, from, to, onApply, onClose, onClear }: {
  id?: string; presentation?: "sheet" | "dialog" | "responsive"; locale: string; today: ReportingDate; from: ReportingDate; to: ReportingDate;
  onApply: (from: ReportingDate, to: ReportingDate) => void; onClose: () => void; onClear?: () => void;
}) {
  const messages = createMessages(locale), sheet = useRef<HTMLDivElement>(null), titleId = useId();
  const [month, setMonth] = useState(() => monthOf(from));
  const [start, setStart] = useState(from), [end, setEnd] = useState<ReportingDate | null>(to);
  const desktop = useDesktopLayout();
  const nativeDialog = presentation === "dialog" || presentation === "responsive" && desktop;
  usePhoneSheet(!nativeDialog, sheet, onClose);
  const choose = (date: ReportingDate) => {
    if (end === null && date >= start && spanDays(start, date) <= feedQueryRules.maximumDays) setEnd(date);
    else { setStart(date); setEnd(null); }
  };
  const { lead, cells } = monthCells(month);
  const summary = end === null ? <>{messages.reportingDateShort(start)}<small>{messages.text("feed.calendar.pickEnd")}</small></>
    : start === end ? <>{messages.reportingDate(start)}<small>{messages.text("feed.calendar.limit")}</small></>
    : <>{messages.reportingDateSpan(start, end)} · {messages.plural("feed.calendar.days", spanDays(start, end))}<small>{messages.text("feed.calendar.limit")}</small></>;
  const fields = <>
        {onClear && <BarButton type="button" onClick={onClear}>Clear dates</BarButton>}
        <MonthBar>
          <h3 aria-live="polite">{messages.reportingMonth(month)}</h3>
          <BarButton type="button" aria-label={messages.text("feed.calendar.thisMonthLabel")} onClick={() => setMonth(monthOf(today))}>
            {messages.text("feed.calendar.thisMonth")}
          </BarButton>
          <BarButton type="button" aria-label={messages.text("feed.calendar.previousMonth")} title={messages.text("feed.calendar.previousMonth")}
            disabled={month <= firstMonth} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeftIcon /></BarButton>
          <BarButton type="button" aria-label={messages.text("feed.calendar.nextMonth")} title={messages.text("feed.calendar.nextMonth")}
            disabled={month >= lastMonth} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRightIcon /></BarButton>
        </MonthBar>
        <Weekdays aria-hidden="true">
          {Array.from({ length: 7 }, (_, index) => <span key={index}>{messages.reportingDayParts(addReportingDays(lead, index)).weekday}</span>)}
        </Weekdays>
        <Grid>
          {cells.map((date, index) => {
            if (date === null) return <span key={`blank-${index}`} />;
            const endpoint = date === start || date === end, inRange = end !== null && date > start && date < end;
            return <DayButton key={date} type="button" aria-pressed={endpoint || inRange} aria-current={date === today ? "date" : undefined}
              data-endpoint={endpoint || undefined} data-in-range={inRange || undefined} aria-label={messages.reportingDate(date)}
              onClick={() => choose(date)}>{messages.reportingDayParts(date).day}</DayButton>;
          })}
        </Grid>
        <Summary role="status" aria-live="polite">{summary}</Summary>
  </>;
  const title = messages.text("feed.calendar.title"), closeLabel = messages.text("feed.calendar.close");
  const applyLabel = messages.text("feed.calendar.apply"), cancelLabel = messages.text("feed.calendar.cancel");
  const apply = () => onApply(start, end ?? start);
  if (nativeDialog) return <CriteriaDialog id={id ?? titleId} title={title} open onCancel={onClose}
    closeLabel={closeLabel} cancelLabel={cancelLabel} applyLabel={applyLabel} onApply={apply}>
    <CalendarFields>{fields}</CalendarFields>
  </CriteriaDialog>;
  return <>
    <SheetScrim aria-hidden="true" />
    <Frame id={id} ref={sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      else keepFocusInSheet(event);
    }}>
      <SheetHeader>
        <h2 id={titleId}>{title}</h2>
        <SheetClose type="button" aria-label={closeLabel} title={closeLabel} onClick={onClose}><CloseIcon /></SheetClose>
      </SheetHeader>
      <Body>{fields}</Body>
      <Footer>
        <button type="button" onClick={onClose}>{cancelLabel}</button>
        <button type="button" onClick={apply}>{applyLabel}</button>
      </Footer>
    </Frame>
  </>;
}
