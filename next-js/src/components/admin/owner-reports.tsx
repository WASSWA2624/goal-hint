"use client";

import { useEffect, useState, type ComponentType } from "react";
import styled from "styled-components";
import Link from "@/components/navigation/navigation-link";
import { BellIcon, CalendarIcon, CardIcon, ChartIcon, ChevronRightIcon, ImageIcon, UserIcon, UserPlusIcon, type IconProps } from "@/components/ui/icons";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { filledTableRows, sectionSurface } from "@/components/ui/filled-surfaces";
import { desktopSectionFrame, SectionHeading } from "@/components/ui/layout";
import { formatMoney } from "@/domain/payment-markets";
import { formatUgx } from "@/domain/subscription-plans";
import type { OwnerOverview } from "@/domain/owner-members";
import type { FootballCoverage } from "@/domain/football-coverage";
import type { AdminOverviewSnapshot } from "@/domain/admin-overview.ts";
import { publicPolicy } from "@/domain/public-policy";
import { media } from "@/styles/theme";
import { startAdminOverviewPolling } from "./admin-overview-polling.ts";

type Report = Readonly<{ value: OwnerOverview; noticeCount: number | null; uploadAlertsHref: string }>;
type Metric = Readonly<{
  label: string;
  value: string | number;
  icon: ComponentType<IconProps>;
  href?: string | undefined;
  attention?: boolean;
}>;

const numberFormat = new Intl.NumberFormat("en-UG");
const coverageCount = (count: number | null | undefined) => count === null || count === undefined ? "Unknown" : numberFormat.format(count);
const coverageDate = new Intl.DateTimeFormat("en-GB", { timeZone: publicPolicy.reportingTimeZone, day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const checkedAt = (at: number | null | undefined) => at == null ? "Unknown" : `${coverageDate.format(at)} EAT`;
const minutes = (milliseconds: number) => `${coverageCount(Math.round(milliseconds / 60_000))} min`;
const archivePhase = {
  fixtures: "Historical league seasons", replay: "Deferred fixture imports", details: "Historical match details",
  "half-statistics": "Half statistics pages", "team-statistics": "Team statistics pages",
  "player-statistics": "Player statistics pages", "odds-mapping": "Odds mapping pages",
} as const;
const archiveStatus = {
  running: "Running", "waiting-quota": "Waiting on quota", retrying: "Retrying", "caught-up": "Finished",
  pending: "Pending", unavailable: "Unavailable", unreported: "No worker report yet",
} as const;
const subscriptionPeriods = [["today", "Today"], ["week", "This week"], ["month", "This month"]] as const;

export function OverviewReport({ report }: { report: Report }) {
  const { value } = report;
  const metrics: Metric[] = [
    { label: "Upload alerts this week", value: value.busy, icon: ImageIcon, href: report.uploadAlertsHref, attention: !!value.busy },
    { label: "Users with active paid access", value: value.active, icon: UserIcon },
    { label: "Trials this week", value: value.trials, icon: UserPlusIcon },
    { label: "Active free trials", value: "Open accounts", icon: UserIcon, href: "/admin/users?status=open&access=active-trial" },
    { label: "Credit held by members", value: formatUgx(value.creditHeld), icon: CardIcon },
    { label: "Message notices to check", value: report.noticeCount ?? "Unavailable", icon: BellIcon, attention: !!report.noticeCount },
  ];
  if (value.creditOwed > 0) {
    metrics.push({ label: "Credit owed after reversals", value: formatUgx(value.creditOwed), icon: CardIcon, attention: true });
  }

  return <>
    <SubscriptionSummary summary={value.subscriptionSummary} />
    <OverviewMetrics label="Admin overview" metrics={metrics} />
  </>;
}

export function AdminOverviewLive({ initial }: { initial: AdminOverviewSnapshot }) {
  const [snapshot, setSnapshot] = useState(initial);
  useEffect(() => startAdminOverviewPolling(setSnapshot), []);
  return <>
    <OverviewReport report={{ value: snapshot.overview, noticeCount: snapshot.noticeCount,
      uploadAlertsHref: snapshot.uploadAlertsHref }} />
    <FootballCoverageReport report={snapshot.coverage} />
  </>;
}

function SubscriptionSummary({ summary }: { summary: OwnerOverview["subscriptionSummary"] }) {
  return <SubscriptionCard aria-labelledby="subscription-summary-heading">
    <SectionHeading id="subscription-summary-heading">Subscriptions and revenue</SectionHeading>
    <SubscriptionTable aria-labelledby="subscription-summary-heading" aria-describedby="subscription-summary-note">
      <thead><tr>
        <th scope="col">Period</th>
        <th scope="col">Paid subscribers</th>
        <th scope="col">Cash revenue</th>
      </tr></thead>
      <tbody>{subscriptionPeriods.map(([period, label]) => {
        const { subscribers, revenue } = summary[period];
        return <tr key={period}>
          <th scope="row">{label}</th>
          <td>{numberFormat.format(subscribers)}</td>
          <td>{formatUgx(revenue)}{Object.entries(summary[period].localRevenue ?? {}).map(([currency, units]) =>
            <div key={currency}>{formatMoney(units, currency)}</div>)}</td>
        </tr>;
      })}</tbody>
    </SubscriptionTable>
    <SubscriptionNote id="subscription-summary-note">Each subscriber is counted once per period. Cash revenue includes credit top-ups.</SubscriptionNote>
  </SubscriptionCard>;
}

export function FootballCoverageReport({ report }: { report: FootballCoverage }) {
  const { fixtures, archive, odds, workers } = report;
  const oddsSummary = (isPrice: boolean) => {
    if (odds === null) return "Unavailable";
    const batches = odds.filter(({ kind }) => (kind === "prices") === isPrice);
    if (!batches.length) return "No recent imports";
    const countStatus = (status: string) => batches.reduce((total, batch) => total + (batch.status === status ? batch.batches : 0), 0);
    const count = (field: "receipts" | "providerEmpty" | "quotaDelayed" | "paginationIncomplete") =>
      coverageCount(batches.reduce((total, batch) => total + batch[field], 0));
    const latest = Math.max(...batches.map(({ lastCheckedAt }) => lastCheckedAt));
    const summary = ["complete", "partial", "failed"].map(status => `${coverageCount(countStatus(status))} ${status}`);
    if (isPrice) summary.push(`${count("providerEmpty")} provider empty`, `${count("quotaDelayed")} quota blocked`,
      `${count("paginationIncomplete")} pagination incomplete`);
    return [...summary, `${count("receipts")} receipts`, checkedAt(latest)].join(" · ");
  };
  const excluded = fixtures.excludedBy;
  const near = fixtures.nearKickoffOdds;
  const quota = workers?.quota;
  const accountWarning = quota?.accountStatus === "credential-failure" ? "Provider credentials refused" :
    quota?.accountStatus === "subscription-expired" ? "Provider subscription expired" : null;
  const lanes = workers?.lanes.reduce((totals, lane) => ({ ready: totals.ready + lane.ready, active: totals.active + lane.active,
    stalled: totals.stalled + lane.stalled, age: Math.max(totals.age, lane.queueLagMs) }), { ready: 0, active: 0, stalled: 0, age: 0 });
  return <OverviewMetrics label="Football coverage" metrics={[
    { label: `Latest provider fixture receipt (${fixtures.date})`, icon: CalendarIcon,
      value: fixtures.receipt ? `${coverageCount(fixtures.receipt.receivedCount)} returned · ${coverageCount(fixtures.receipt.importedCount)} imported · ${coverageCount(fixtures.receipt.rejectedCount)} rejected (${fixtures.receipt.status})`
        : fixtures.attemptFailed ? "Import failed" : "No receipt" },
    { label: "Today's fixtures", icon: CalendarIcon,
      value: `${coverageCount(fixtures.stored)} stored · ${coverageCount(fixtures.publicScope)} in public scope · ${coverageCount(fixtures.published)} published` },
    { label: "Today's fixture exclusions", icon: CalendarIcon, value: excluded
      ? `${coverageCount(excluded.outsideCompetition)} outside competition scope · ${coverageCount(excluded.outsideDate)} outside date · ${coverageCount(excluded.missingKickoff)} without kickoff`
      : "Unknown" },
    { label: "Today's odds within 90 minutes of kickoff", icon: ChartIcon, value: near
      ? `${coverageCount(near.checked)} of ${coverageCount(near.scheduled)} with stored odds observations · latest ${checkedAt(near.checkedAt)}${near.meanProviderAgeAtCheckMs === null ? "" :
        ` · provider update to fetch averaged ${minutes(near.meanProviderAgeAtCheckMs)} (${coverageCount(near.providerStamped)} timed observations)`}` : "Unknown" },
    { label: "Latest odds catalog results in the last 24 hours", icon: ChartIcon, value: oddsSummary(false) },
    { label: "Latest odds price results in the last 24 hours", icon: ChartIcon, value: oddsSummary(true) },
    { label: "Football queue", icon: ChartIcon, value: lanes
      ? `${coverageCount(lanes.ready)} ready · ${coverageCount(lanes.active)} active · ${coverageCount(lanes.stalled)} stalled${lanes.ready ? ` · oldest ready ${minutes(lanes.age)}` : ""}` : "Unknown" },
    { label: "Football collectors", icon: ChartIcon, value: `Last completed result sync ${checkedAt(workers?.lastCompletedResultAt)} · details lease expires ${checkedAt(workers?.detailsLeaseUntil)}` },
    { label: "Football provider budget", icon: ChartIcon, value: quota
      ? `${coverageCount(quota.remaining)} of ${coverageCount(quota.dailyLimit)} remaining · essential reserve ${coverageCount(quota.reserve)} · ${coverageCount(quota.minuteLimit)} per minute · ${quota.resetPending ? "Reset pending" : `resets ${checkedAt(quota.resetAt)}`}` : "Unknown",
      attention: !!quota && quota.remaining <= quota.reserve },
    { label: "Football provider warnings", icon: BellIcon, value: quota
      ? `${coverageCount(quota.recentThrottles)} throttles in the last hour${quota.cooldownUntil === null ? "" : ` · pacing cooldown until ${checkedAt(quota.cooldownUntil)}`}${accountWarning ? ` · ${accountWarning}` : ""}` : "Unknown",
      attention: !!quota && (quota.cooldownUntil !== null || (quota.recentThrottles ?? 0) > 1 || accountWarning !== null) },
    ...archive.map(({ phase, status, coverage, checkpointAt }) => {
      const details = coverage?.details;
      const summary = [archiveStatus[status], `${coverageCount(coverage?.imported)} imported`, `${coverageCount(coverage?.remaining)} remaining`,
        `${coverageCount(coverage?.unavailable)} ${details ? "provider unavailable" : "unavailable"}`];
      if (details) {
        summary.push(`${coverageCount(details.pending)} pending`, `${coverageCount(details.quotaDelayed)} quota delayed`,
          `${coverageCount(details.temporarilyFailed)} temporarily failed`, `${coverageCount(details.incomplete)} incomplete`);
        if (details.legacyExhausted) summary.push(`${coverageCount(details.legacyExhausted)} previously exhausted`);
        if (details.nextCheckAt) summary.push(`next check ${checkedAt(Date.parse(details.nextCheckAt))}`);
      }
      if (checkpointAt != null) summary.push(`updated ${checkedAt(checkpointAt)}`);
      return { label: archivePhase[phase], icon: ChartIcon, value: summary.join(" · ") };
    }),
  ]} compact />;
}

function OverviewMetrics({ label, metrics, compact = false }: { label: string; metrics: readonly Metric[]; compact?: boolean }) {
  return <MetricGrid aria-label={label}>
    {metrics.map(({ label, value, icon: Icon, href, attention }) => (
      <MetricCard key={label} $attention={attention ?? false} $compact={compact}>
        <dt>
          <MetricIcon><Icon /></MetricIcon>
          {href ? <MetricLink href={href} prefetch={false}>{label}<ChevronRightIcon /></MetricLink> : label}
        </dt>
        <dd>{value}</dd>
      </MetricCard>
    ))}
  </MetricGrid>;
}

export function OverviewLoading() {
  return <AppLoading />;
}

const SubscriptionCard = styled.section`
  display: grid;
  gap: var(--gh-spacing-2);
  min-inline-size: 0;
  padding: var(--gh-spacing-3);
  border-radius: ${({ theme }) => theme.radius.surface};
  ${sectionSurface}
  ${desktopSectionFrame}
`;

const SubscriptionTable = styled.table`
  ${filledTableRows}
  inline-size: 100%;
  border-collapse: collapse;
  color: ${({ theme }) => theme.color.text};
  font-variant-numeric: tabular-nums;

  th, td {
    padding: var(--gh-spacing-2) var(--gh-spacing-1_5);
    text-align: end;

    ${media.tablet} { padding-inline: var(--gh-spacing-2); }
  }

  th:first-child { text-align: start; }
  thead th {
    background: ${({ theme }) => theme.color.cardHeader};
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-secondary);
  }

  tbody td { font-weight: var(--gh-weight-heavy); }
`;

const SubscriptionNote = styled.p`
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary);
`;

const MetricGrid = styled.dl`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gh-spacing-2);
  margin: 0;

  ${media.tablet} {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--gh-spacing-3);
  }
`;

const MetricIcon = styled.span`
  display: grid;
  place-items: center;
  inline-size: var(--gh-size-8);
  block-size: var(--gh-size-8);
  border-radius: ${({ theme }) => theme.radius.control};
  font-size: var(--gh-font-title);
`;

const MetricLink = styled(Link)`
  color: inherit;
  text-decoration: none;
  cursor: pointer;

  &::after {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    content: "";
  }

  > svg {
    position: absolute;
    inset-block-start: var(--gh-spacing-5);
    inset-inline-end: var(--gh-spacing-3);
    color: ${({ theme }) => theme.color.link};
    font-size: var(--gh-font-section);
  }

  &:focus-visible { outline: none; }
`;

const MetricCard = styled.div<{ $attention: boolean; $compact: boolean }>`
  position: relative;
  display: grid;
  grid-template-rows: 1fr auto;
  align-content: start;
  gap: var(--gh-spacing-1);
  min-inline-size: 0;
  padding: var(--gh-spacing-3) var(--gh-spacing-3) var(--gh-spacing-3_5);
  border: 0;
  border-radius: ${({ theme }) => theme.radius.control};
  background: ${({ theme }) => theme.color.section};
  cursor: default;
  transition: background-color ${({ theme }) => theme.motion.feedback} ${({ theme }) => theme.motion.easing};

  dt {
    display: grid;
    justify-items: start;
    gap: var(--gh-spacing-2_5);
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-secondary);
    font-weight: var(--gh-weight-bold);
  }

  dd {
    margin: 0;
    color: ${({ theme }) => theme.color.text};
    font-size: ${({ $compact }) => $compact ? "var(--gh-font-secondary)" : "var(--gh-font-heading)"};
    font-weight: ${({ $compact }) => $compact ? "var(--gh-weight-bold)" : "var(--gh-weight-heavy)"};
    font-variant-numeric: tabular-nums;
    line-height: ${({ $compact }) => $compact ? "var(--gh-leading-body)" : "var(--gh-leading-heading)"};
    overflow-wrap: anywhere;
  }

  ${MetricIcon} {
    background: ${({ theme, $attention }) => $attention ? theme.color.outcome.pending.background : theme.color.brandSoft};
    color: ${({ theme, $attention }) => $attention ? theme.color.outcome.pending.text : theme.color.link};
  }

  &:has(${MetricLink}) { cursor: pointer; }
  &:has(${MetricLink}:focus-visible) {
    outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus};
    outline-offset: calc(-1 * var(--gh-stroke-strong));
  }

  ${media.hover} {
    &:not([aria-hidden]):hover { background: ${({ theme }) => theme.color.cardHeader}; }
    &:has(${MetricLink}):hover, &:has(${MetricLink}:focus-visible) {
      background: ${({ theme }) => theme.color.rowHover};
    }
  }

  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
