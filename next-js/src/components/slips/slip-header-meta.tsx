"use client";

import styled from "styled-components";
import { LiveDot } from "@/components/ui/live-dot";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { getReportingDate, toUtcIsoString, utcInstantFromEpochMilliseconds, type ReportingDate } from "@/domain/calendar";
import type { SlipResultView } from "@/domain/slip-snapshot";
import type { SlipStatus } from "@/domain/slip-status";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { createMessages } from "@/i18n/messages";
import { media } from "@/styles/theme";
import { formatSlipPublicationDate } from "./slip-format";

export type SlipHeaderPublication = { publicationDay?: ReportingDate; publishedAt?: number; updatedAt?: number; kickoffAt?: number | null };

const PublicationTime = styled.time`
  color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-caption); font-weight: ${({ theme }) => theme.typography.weight.body};
  line-height: var(--gh-leading-label); white-space: nowrap; font-variant-numeric: tabular-nums;
  [data-slip-date-layout="desktop"] { display: none; }
  ${media.desktop} {
    [data-slip-date-layout="mobile"] { display: none; }
    [data-slip-date-layout="desktop"] { display: inline; }
  }
`;

/** A publication date never implies an invented midnight timestamp. */
export function SlipHeaderDate({ publicationDay, publishedAt, updatedAt, kickoffAt, locale }: SlipHeaderPublication & { locale: string }) {
  const m = createMessages(locale);
  if (kickoffAt === null) return null;
  const timestamp = kickoffAt ?? publishedAt;
  if (timestamp !== undefined) {
    const instant = utcInstantFromEpochMilliseconds(timestamp);
    const day = getReportingDate(instant), parts = m.reportingDayParts(day);
    return <PublicationTime data-slip-publication-date data-slip-kickoff-at={kickoffAt === undefined ? undefined : ""} dateTime={toUtcIsoString(instant)}>
      <strong data-slip-date-layout="mobile" data-slip-generated-at={kickoffAt === undefined ? "" : undefined}>
        {parts.day} {parts.month} · {m.reportingTime(instant)} EAT</strong>
      <span data-slip-date-layout="desktop">{formatSlipPublicationDate(day, locale)} · {m.reportingTime(instant)} EAT</span>
    </PublicationTime>;
  }
  if (updatedAt !== undefined) {
    const instant = utcInstantFromEpochMilliseconds(updatedAt), day = getReportingDate(instant), parts = m.reportingDayParts(day);
    return <PublicationTime data-slip-publication-date data-slip-updated-at dateTime={toUtcIsoString(instant)}>
      <strong data-slip-date-layout="mobile">Updated {parts.day} {parts.month} · {m.reportingTime(instant)} EAT</strong>
      <span data-slip-date-layout="desktop">Updated {formatSlipPublicationDate(day, locale)} · {m.reportingTime(instant)} EAT</span>
    </PublicationTime>;
  }
  if (!publicationDay) return null;
  const parts = m.reportingDayParts(publicationDay);
  return <PublicationTime data-slip-publication-date dateTime={publicationDay}>
    <strong data-slip-date-layout="mobile">{parts.day} {parts.month} · EAT</strong>
    <span data-slip-date-layout="desktop">{formatSlipPublicationDate(publicationDay, locale)} · EAT</span>
  </PublicationTime>;
}

const ProgressDot = styled(LiveDot)`
  margin-inline-end: var(--gh-spacing-1_25);
`;
const OutlinedSlipStatus = styled(StatusBadge)`border: var(--gh-stroke-thin) solid currentColor;`;

const slipStatusTones = {
  "not-started": "upcoming", "in-progress": "live", pending: "pending",
  won: "correct", lost: "incorrect", void: "void", cancelled: "paused",
} satisfies Record<SlipStatus, StatusTone>;

export function SlipStatusBadge({ outcome, status = outcome, locale, label }: { outcome: SlipResultView["outcome"]; status?: SlipStatus; locale: string; label?: string }) {
  const m = createMessages(locale);
  return <OutlinedSlipStatus $tone={slipStatusTones[status]} data-slip-status data-slip-outcome={outcome} data-slip-status-value={status}>
    <VisuallyHidden>{m.text("slips.header.status")}: </VisuallyHidden>
    {status === "in-progress" && <ProgressDot data-slip-progress-dot aria-hidden="true" />}
    <span data-status-full>{label ?? m.text(`slips.header.${status}`)}</span>
  </OutlinedSlipStatus>;
}
