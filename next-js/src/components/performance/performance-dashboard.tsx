"use client";

import { DateTimeField } from "@/components/ui/date-time-field";
import { loadPerformanceLeagues, loadPerformancePublications } from "@/app/_components/performance-load-more";

import { Suspense, use, useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ServerThemeUntilHydrated } from "@/styles/provider";
import { LoadingTheme } from "@/styles/loading-theme";
import type { PerformanceCell, PerformanceLeague, PerformanceResponse } from "@/domain/performance";
import type { PublishedSlipHistory } from "@/domain/published-slips";
import type { SlipPerformanceSummary } from "@/domain/slip-performance";
import type { PickPerformanceSummary } from "@/domain/pick-performance";
import type { PredictionResult } from "@/domain/performance-summary";
import { performancePageHref, type PerformancePageFilters } from "@/domain/performance-page";
import { performanceHref } from "@/domain/navigation";
import { parseReportingDate } from "@/domain/calendar";
import { isMarketFamily } from "@/domain/markets";
import { officialPerformanceMarketGroups, performanceResearchFamilies } from "@/domain/performance";
import { marketDisplayName, marketDisplayPick } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, orderPredictionMarketRows, predictionMarketFilterOptions,
  sectionPredictionMarketRows } from "@/domain/prediction-market-filter-options";
import { createMessages, type Messages } from "@/i18n/messages";
import { Button, ButtonLink, SelectInput, TextLink } from "@/components/ui/controls";
import { EmptyState } from "@/components/ui/feedback";
import { BodyText, DesktopInset, Inline, MutedText, PageHeading, SectionHeading, Stack, Surface } from "@/components/ui/layout";
import { ShowMore } from "@/components/ui/show-more";
import { appendUniqueRecords, useAppendRequest } from "@/components/ui/use-append-request";
import { SlipCard } from "@/components/slips/slip-card";
import { SlipList } from "@/components/slips/slip-styles";
import { UnlockPanel } from "@/components/members/prediction-unlock";

const performancePickIds = officialPerformanceMarketGroups.flatMap(({ picks }) => picks.map(({ id }) => id));
import { PerformanceSummary } from "./performance-summary";
import { EvidenceList, MarketGrid, MetricList, PerformanceFilterPanel, PerformanceFilters, PerformanceSections, PerformanceTable, TableFrame } from "./performance-styles";

export type PerformanceDashboardProps = Readonly<{
  locale: string;
  filters: PerformancePageFilters;
  report: PerformanceResponse | null;
  history: PublishedSlipHistory | null;
  reportPromise?: Promise<PerformanceResponse | null>;
  historyPromise?: Promise<PublishedSlipHistory | null>;
  historyPage?: number;
  historyLocked?: boolean;
  signedIn?: boolean;
}>;
const percent = (value: number | null, m: Messages) => value === null ? "—" : m.number(value, { style: "percent", maximumFractionDigits: 1 });
const metric = (value: number | null, m: Messages) => value === null ? "—" : m.number(value, { maximumFractionDigits: 3 });
function Metrics({ values }: { values: readonly Readonly<{ label: string; value: ReactNode }>[] }) {
  return <MetricList>{values.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</MetricList>;
}
function ReturnMetrics({ summary, locale, kind }: { summary: PickPerformanceSummary | SlipPerformanceSummary; locale: string; kind: "pick" | "slip" }) {
  const m = createMessages(locale), units = (value: number) => m.text("performance.units", { count: m.number(value, { maximumFractionDigits: 2 }) });
  return <Stack $gap="sm" data-return-performance={kind}>
    <Metrics values={[
      { label: m.text("performance.returnCount"), value: m.number(summary.returnsSampleCount) },
      { label: m.text("performance.stake"), value: summary.returnsSampleCount ? units(summary.stakeUnits) : "—" },
      { label: m.text("performance.returns"), value: summary.returnsSampleCount ? units(summary.returnUnits) : "—" },
      { label: m.text("performance.profit"), value: summary.returnsSampleCount ? units(summary.profitUnits) : "—" },
      { label: m.text("performance.roi"), value: percent(summary.roi, m) },
      { label: m.text("performance.meanOdds"), value: metric(summary.meanQuotedOdds, m) },
      { label: m.text("performance.longestLosing"), value: m.number(summary.longestLosingStreak) },
      { label: m.text("performance.currentLosing"), value: m.number(summary.currentLosingStreak) },
    ]} />
    <MutedText>{m.text(kind === "pick" ? "performance.pickReturnsHint" : "performance.returnsHint")}</MutedText>
    <MutedText>{m.text(kind === "pick" ? "performance.pickStreakHint" : "performance.streakHint")}</MutedText>
    {summary.returnsSampleCount === 0 && <MutedText>{m.text("performance.noReturnQuotes")}</MutedText>}
    {summary.excludedQuoteCount > 0 && <MutedText>{m.text(kind === "pick" ? "performance.excludedPickQuotes" : "performance.excludedQuotes",
      { count: m.number(summary.excludedQuoteCount) })}</MutedText>}
  </Stack>;
}
function Calibration({ cell, m }: { cell: PerformanceCell; m: Messages }) {
  const rows = cell.metrics.calibration.filter((row) => row.count > 0);
  if (cell.metrics.state !== "available" || !rows.length) return null;
  return <details><summary>{m.text("performance.calibration")}</summary>
    <TableFrame tabIndex={0} role="region" aria-label={m.text("performance.calibration")}><PerformanceTable>
      <thead><tr>{(["selection", "band", "samples", "meanProbability", "observedFrequency", "confidenceInterval"] as const).map((key) =>
        <th key={key} scope="col">{m.text(`performance.${key}`)}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={`${row.selection}-${index}`}>
        <th scope="row">{marketDisplayPick(m, row.selection, { market: cell.family })}</th>
        <td>{percent(row.lower, m)}–{percent(row.upper, m)}</td><td>{m.number(row.count)}</td>
        <td>{percent(row.meanProbability, m)}</td><td>{percent(row.observedFrequency, m)}</td>
        <td>{row.interval ? `${percent(row.interval.lower, m)}–${percent(row.interval.upper, m)}` : "—"}</td>
      </tr>)}</tbody>
    </PerformanceTable></TableFrame>
  </details>;
}
function PredictionCard({ cell, locale, period }: { cell: PerformanceCell; locale: string; period: string }) {
  const m = createMessages(locale), values = cell.metrics;
  return <Surface data-prediction-performance={cell.family}><Stack $gap="sm">
    <strong data-performance-market>{marketDisplayName(m, { market: cell.family })}</strong>
    <PerformanceSummary counts={{ total: cell.coverage.total, won: values.correct, lost: values.incorrect,
      pending: cell.coverage.pending, void: cell.coverage.void, unavailable: cell.coverage.unavailable, filteredOut: cell.coverage.filteredOut }}
      locale={locale} period={period} kind="matches" headingLevel={3} />
    <strong>{m.text(values.state === "available" ? "performance.qualityAvailable" : "performance.qualityPending")}</strong>
    <Metrics values={[
      { label: m.text("performance.settled"), value: m.number(values.denominator) },
      { label: m.text("performance.hitRate"), value: percent(values.hitRate, m) },
      { label: m.text("performance.brier"), value: metric(values.brier, m) },
      { label: m.text("performance.logLoss"), value: metric(values.logLoss, m) },
      { label: m.text("performance.calibrationError"), value: percent(values.calibrationError, m) },
    ]} />
    {values.state !== "available" && <MutedText>{m.text("performance.qualityHint")}</MutedText>}
    {values.minimumSamples !== null && <MutedText>{m.text("performance.sampleMinimum", { count: m.number(values.minimumSamples) })}</MutedText>}
    <Calibration cell={cell} m={m} />
    <details><summary>{m.text("performance.pickReturns")}</summary><ReturnMetrics summary={cell.returns} locale={locale} kind="pick" /></details>
    {cell.evidence.links.length > 0 && <details><summary>{m.text("performance.evidence")}</summary>
      <EvidenceList>{cell.evidence.links.map((link) => <li key={link.revisionId}><TextLink href={link.pageHref} prefetch={false}>{link.matchLabel}</TextLink></li>)}</EvidenceList>
    </details>}
  </Stack></Surface>;
}
function LeagueCard({ league, locale }: { league: PerformanceLeague; locale: string }) {
  const m = createMessages(locale), name = league.competition.name ?? m.text(league.competition.id === null ? "performance.unknownLeague" : "performance.unnamedLeague");
  return <Surface data-league-performance={league.competition.id ?? "unknown"}><details>
    <summary><strong>{name}</strong>{league.competition.country ? ` · ${league.competition.country}` : ""}
      {` · ${m.text("performance.fixtureCount")}: ${m.number(league.fixtureCount)}`}</summary>
    <Stack $gap="sm">
      <MutedText>{m.text("performance.qualityHint")}</MutedText>
      <TableFrame tabIndex={0} role="region" aria-label={`${name} — ${m.text("performance.pickHeading")}`}><PerformanceTable>
        <thead><tr>{(["market", "won", "lost", "pending", "void", "unavailable", "filteredOut", "settled", "hitRate", "leagueQuality"] as const).map((key) =>
          <th key={key} scope="col">{m.text(`performance.${key}`)}</th>)}</tr></thead>
        <tbody>{league.cells.map((cell) => <tr key={cell.family}>
          <th scope="row">{marketDisplayName(m, { market: cell.family })}</th><td>{m.number(cell.metrics.correct)}</td><td>{m.number(cell.metrics.incorrect)}</td>
          <td>{m.number(cell.coverage.pending)}</td><td>{m.number(cell.coverage.void)}</td><td>{m.number(cell.coverage.unavailable)}</td>
          <td>{m.number(cell.coverage.filteredOut)}</td><td>{m.number(cell.metrics.denominator)}</td><td>{percent(cell.metrics.hitRate, m)}</td>
          <td>{m.text(cell.metrics.state === "available" ? "performance.leagueReviewed" : "performance.leagueWithheld")}</td>
        </tr>)}</tbody>
      </PerformanceTable></TableFrame>
    </Stack>
  </details></Surface>;
}
function SlipMetrics({ summary, locale, period, activeResult, onResult, disabled }: {
  summary: SlipPerformanceSummary; locale: string; period: string; activeResult?: PredictionResult | undefined;
  onResult: (result: PredictionResult | undefined) => void; disabled: boolean;
}) {
  const m = createMessages(locale);
  return <Surface><Stack $gap="sm">
    <PerformanceSummary counts={summary} locale={locale} kind="slips" period={period} headingLevel={3}
      activeResult={activeResult} onResult={onResult} disabled={disabled}
      resultAttributes={result => ({ "data-slip-history-result": result ?? "all" })} />
    <Metrics values={[
      { label: m.text("performance.slipSettled"), value: m.number(summary.settled) },
      { label: m.text("performance.slipWinRate"), value: percent(summary.winRate, m) },
    ]} />
    <MutedText>{m.text("performance.slipWinRateHint")}</MutedText>
    <ReturnMetrics summary={summary} locale={locale} kind="slip" />
  </Stack></Surface>;
}

const performancePeriod = (m: Messages, filters: PerformancePageFilters) =>
  `${m.reportingDateRangeCompact(parseReportingDate(filters.from), parseReportingDate(filters.to))} · EAT`;

type SectionProps = Pick<PerformanceDashboardProps, "locale" | "filters" | "historyLocked" | "signedIn">;
type PerformanceWindow<T> = Readonly<{ page: number; pageSize: number; total: number; records: readonly T[] }>;

function usePerformanceAppend<T>(source: object | null, initial: PerformanceWindow<T> | null, key: (item: T) => string | null,
  load: (nextPage: number) => Promise<PerformanceWindow<T> | null>) {
  const request = useAppendRequest(source);
  const [accepted, setAccepted] = useState<{ source: object | null; window: PerformanceWindow<T> } | null>(null);
  const current = accepted?.source === source ? accepted.window : initial;
  const hasMore = !!current && current.page < Math.min(9999, Math.ceil(current.total / current.pageSize));
  function next() {
    if (!current || !hasMore) return;
    const page = current.page + 1;
    void request.append(async signal => {
      const batch = await load(page);
      if (signal.aborted) return;
      if (!batch || batch.page !== page || batch.pageSize !== current.pageSize
        || batch.records.length !== Math.max(0, Math.min(batch.pageSize, batch.total - (page - 1) * batch.pageSize))) throw new Error();
      const records = appendUniqueRecords(current.records, batch.records, key);
      if (records.length !== current.records.length + batch.records.length) throw new Error();
      setAccepted({ source, window: { ...batch, records } });
    });
  }
  return { ...request, hasMore, next, records: current?.records ?? [] };
}

/** Independent reads stream into their existing positions; filters and headings render immediately. */
export function PerformanceDashboard({ locale, filters, report, history, reportPromise, historyPromise, historyPage, historyLocked, signedIn }: PerformanceDashboardProps) {
  const m = createMessages(locale), page = historyPage ?? history?.page ?? 1;
  const marketSections = useMemo(() => sectionPredictionMarketRows(orderPredictionMarketRows(groupPredictionMarketOptions(
    predictionMarketFilterOptions(createMessages(locale), performancePickIds)))), [locale]);
  const historyScope = [filters.from, filters.to, filters.slipStatus, page].join(":");
  const [confirmedHistory, setConfirmedHistory] = useState<{ scope: string; value: PublishedSlipHistory } | null>(null);
  const retainedHistory = confirmedHistory?.scope === historyScope ? confirmedHistory.value : history;
  const rememberHistory = useCallback((resolved: PublishedSlipHistory | null) => {
    if (resolved !== null) setConfirmedHistory({ scope: historyScope, value: resolved });
  }, [historyScope]);
  return <PerformanceSections $gap="lg" data-performance-dashboard>
    <DesktopInset><PageHeading>{m.text("performance.title")}</PageHeading><BodyText>{m.text("performance.description")}</BodyText></DesktopInset>
    <PerformanceFilterPanel><Stack $gap="sm">
      <PerformanceFilters key={[filters.from, filters.to, filters.market, filters.source].join(":")}
        action={performanceHref(locale)} method="get" aria-label={m.text("performance.filters")}>
        {filters.slipStatus && <input type="hidden" name="slipStatus" value={filters.slipStatus} />}
        <DateTimeField label={m.text("performance.from")} name="from" required defaultValue={filters.from} />
        <DateTimeField label={m.text("performance.to")} name="to" required defaultValue={filters.to} />
        <SelectInput label={m.text("performance.market")} name="market" defaultValue={filters.market}>
          <option value="all">{m.text("performance.allMarkets")}</option>
          {officialPerformanceMarketGroups.map(({ family, label }) => <option key={family} value={family}>
            {isMarketFamily(family) ? marketDisplayName(m, { market: family }) : label}
          </option>)}
          {[...marketSections].flatMap(([period, families]) => [...families].map(([family, rows]) =>
            <optgroup key={`${period}:${family}`} label={`${period} · ${family}`}>
              {rows.flatMap((row) => row.map(({ id, marketLabel, label }) => <option key={id} value={id}>
                {`${marketLabel} · ${label}`}
              </option>))}
            </optgroup>))}
        </SelectInput>
        <SelectInput label={m.text("performance.source")} name="source" defaultValue={filters.source}>
          <option value="combined">{m.text("performance.combined")}</option><option value="ai">{m.text("performance.ai")}</option>
          <option value="local-engine">{m.text("market.source.short.local-engine")}</option>
          <option value="api-football">{m.text("performance.provider")}</option>
        </SelectInput>
        <Button type="submit">{m.text("performance.apply")}</Button>
      </PerformanceFilters>
      <MutedText>{m.text("performance.periodHint")}</MutedText><MutedText>{m.text("performance.pickFilterHint")}</MutedText>
    </Stack></PerformanceFilterPanel>
    {reportPromise ? <Suspense fallback={<LoadingTheme><PredictionSections locale={locale} filters={filters} report={null} page={page} loading /></LoadingTheme>}>
      <ServerThemeUntilHydrated><StreamedPredictions locale={locale} filters={filters} read={reportPromise} page={page} /></ServerThemeUntilHydrated>
    </Suspense> : <PredictionSections locale={locale} filters={filters} report={report} page={page} />}
    {historyPromise ? <Suspense fallback={<LoadingTheme><HistorySection locale={locale} filters={filters} history={retainedHistory} loading /></LoadingTheme>}>
      <ServerThemeUntilHydrated><StreamedHistory locale={locale} filters={filters} read={historyPromise} onResolved={rememberHistory} /></ServerThemeUntilHydrated>
    </Suspense> : <HistorySection locale={locale} filters={filters} history={history}
      {...(historyLocked !== undefined ? { historyLocked } : {})} {...(signedIn !== undefined ? { signedIn } : {})} />}
    <DesktopInset><MutedText>{m.text("performance.noGuarantee")}</MutedText></DesktopInset>
  </PerformanceSections>;
}

function StreamedPredictions({ read, ...props }: SectionProps & { read: Promise<PerformanceResponse | null>; page: number }) {
  return <PredictionSections {...props} report={use(read)} />;
}
function StreamedHistory({ read, onResolved, ...props }: SectionProps & {
  read: Promise<PublishedSlipHistory | null>; onResolved: (history: PublishedSlipHistory | null) => void;
}) {
  const history = use(read);
  useEffect(() => { onResolved(history); }, [history, onResolved]);
  return <HistorySection {...props} history={history} />;
}
function PredictionSections({ locale, filters, report, page, loading = false }: SectionProps & {
  report: PerformanceResponse | null; page: number; loading?: boolean;
}) {
  const m = createMessages(locale), cells = report?.cells.filter((cell) => cell.horizon === null && cell.source === filters.source) ?? [];
  const researchSupported = performanceResearchFamilies(filters.market).length > 0;
  const leaguePages = report ? Math.ceil(report.leagues.totalGroups / report.leagues.pageSize) : 0;
  const leagueOutOfRange = Boolean(report && report.leagues.page > Math.max(1, leaguePages));
  const leagueHref = (next: number) => performancePageHref({ ...filters, leaguePage: next }, page, locale);
  const leagues = report?.leagues;
  const append = usePerformanceAppend(leagues ?? null, leagues ? { ...leagues, total: leagues.totalGroups } : null, league => league.competition.id,
    async next => {
      const batch = await loadPerformanceLeagues(filters, next);
      return { ...batch, total: batch.totalGroups };
    });
  return <>
    {(report?.official || !researchSupported) && <DesktopInset as="section" aria-labelledby="official-performance"><Stack>
      <SectionHeading id="official-performance">{m.text("performance.officialHeading")}</SectionHeading>
      {report?.official ? <PerformanceSummary counts={{ ...report.official, total: report.official.total - report.official.unavailable,
        cancelled: report.official.cancelled ?? 0 }} locale={locale} kind="predictions" period={performancePeriod(m, filters)}
        headingLevel={3} showHeader={false} showCoverage={false} showAll={false} settledRate title={m.text("performance.officialHeading")} />
        : loading ? <PerformanceSummary counts={null} locale={locale} kind="predictions" period={performancePeriod(m, filters)} loading />
          : <EmptyState headingLevel={3} title={m.text("performance.dataUnavailable")} />}
    </Stack></DesktopInset>}
    {researchSupported && <DesktopInset as="section" aria-labelledby="individual-performance"><Stack>
      <SectionHeading id="individual-performance">{m.text("performance.pickHeading")}</SectionHeading><MutedText>{m.text("performance.pickBasis")}</MutedText>
      {loading ? <PerformanceSummary counts={null} locale={locale} kind="matches" period={performancePeriod(m, filters)} loading /> : report ? <>
        <Inline><strong>{m.text("performance.fixtureCount")}: {m.number(report.cohort.fixtureCount)}</strong></Inline>
        {report.cohort.fixtureCount === 0 ? <EmptyState headingLevel={3} title={m.text("performance.noPredictions")} />
          : <MarketGrid>{cells.map((cell) => <PredictionCard key={cell.family} cell={cell} locale={locale} period={performancePeriod(m, filters)} />)}</MarketGrid>}
      </> : <EmptyState headingLevel={3} title={m.text("performance.dataUnavailable")} />}
    </Stack></DesktopInset>}
    {researchSupported && (report || loading) && <DesktopInset as="section" aria-labelledby="league-performance"><Stack>
      <SectionHeading id="league-performance">{m.text("performance.leagueHeading")}</SectionHeading><MutedText>{m.text("performance.leagueBasis")}</MutedText>
      {loading ? <PerformanceSummary counts={null} locale={locale} kind="matches" period={performancePeriod(m, filters)} loading /> : append.records.length ? append.records.map((league) => <LeagueCard key={league.competition.id ?? "unknown"} league={league} locale={locale} />)
        : <EmptyState headingLevel={3} title={m.text(leagueOutOfRange ? "performance.leaguePageUnavailable" : "performance.noLeagueGroups")}
          {...(leagueOutOfRange ? { action: <ButtonLink href={leagueHref(1)}>{m.text("performance.firstLeaguePage")}</ButtonLink> } : {})} />}
      <ShowMore hasMore={append.hasMore && !leagueOutOfRange} messages={m} loading={append.loading} failed={append.failed} onShowMore={append.next} />
    </Stack></DesktopInset>}
  </>;
}
function HistorySection({ locale, filters, history, loading = false, historyLocked = false, signedIn = false }: SectionProps & {
  history: PublishedSlipHistory | null; loading?: boolean;
}) {
  const router = useRouter(), [pending, startTransition] = useTransition();
  const m = createMessages(locale), pages = history ? Math.ceil(history.total / history.pageSize) : 0;
  const outOfRange = Boolean(history && history.page > Math.max(1, pages));
  const href = (page: number) => performancePageHref(filters, page, locale);
  const append = usePerformanceAppend(history, history, slip => slip.id, next => loadPerformancePublications(filters, next));
  const selectResult = (slipStatus: PredictionResult | undefined) => {
    append.cancel();
    startTransition(() => router.push(performancePageHref({ ...filters, slipStatus }, 1, locale), { scroll: false }));
  };
  return (
    <DesktopInset as="section" aria-labelledby="published-performance" aria-busy={pending || loading} data-slip-history><Stack>
      <SectionHeading id="published-performance">{m.text("performance.slipHeading")}</SectionHeading><MutedText>{m.text("performance.slipBasis")}</MutedText>
      {historyLocked ? <UnlockPanel locale={locale} signedIn={signedIn} returnTo={performanceHref(locale)} target="slip" /> : <>
      {history?.statistics ? <SlipMetrics summary={history.statistics} locale={locale} period={performancePeriod(m, filters)}
        activeResult={filters.slipStatus} onResult={selectResult} disabled={pending || loading} />
        : loading ? <PerformanceSummary counts={null} locale={locale} kind="slips" period={performancePeriod(m, filters)} loading /> : <MutedText>{m.text("performance.statisticsUnavailable")}</MutedText>}
      {append.records.length ? <SlipList $inset={false} data-slip-list>{append.records.map((item) => <article key={item.id} data-published-slip={item.id}>
        <SlipCard slip={item.slip} index={item.rank - 1} wholeSlipProbability={item.estimatedProbability} results={item.results} locale={locale}
          publicationDay={item.publicationDay} publishedAt={Date.parse(item.publishedAt)} outcome={item.outcome} {...(item.status ? { status: item.status } : {})} />
      </article>)}</SlipList> : loading && history === null ? null : <EmptyState headingLevel={3} title={m.text(history === null ? "performance.historyUnavailable" : outOfRange ? "performance.pageUnavailable" : "performance.historyEmpty")}
        {...(outOfRange ? { action: <ButtonLink href={href(1)}>{m.text("performance.firstPage")}</ButtonLink> } : {})} />}
      <ShowMore hasMore={append.hasMore && !outOfRange} messages={m} loading={append.loading} failed={append.failed}
        onShowMore={append.next} disabled={pending || loading} />
      </>}
    </Stack></DesktopInset>
  );
}
