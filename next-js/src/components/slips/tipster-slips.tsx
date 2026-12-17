"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import styled from "styled-components";
import { Button, ButtonLink, SelectInput, TextInput, TextLink } from "@/components/ui/controls";
import { Inline, Stack, Surface } from "@/components/ui/layout";
import { DateStrip } from "@/components/match/feed-dates";
import { PerformanceSummary } from "@/components/performance/performance-summary";
import { addReportingDays, type ReportingDate } from "@/domain/calendar";
import { memberAuthPath } from "@/domain/member-navigation";
import type { TipsterId } from "@/domain/tipster-id";
import { CriteriaPanel, Note, SlipList, SlipStack } from "./slip-styles";
import { media } from "@/styles/theme";
import { UnderlinedTabs } from "@/components/ui/underlined-tabs";
import { SlipCardSummary } from "./slip-card";

type Slip = { code: string; tipsterNickname: string; tipsterCode: string; publishedAt: string; priceUgx: number;
  totalOdds: number | null; selectionCount: number; status: string };
type Performance = { tipsterNickname: string; tipsterCode: string; won: number; lost: number; settledCount: number;
  winRate: number | null; averageTotalOdds: number | null; oddsSampleSize: number };
type Page = { slips: Slip[]; performances: Performance[]; nextCursor: string | null };
type Pick = { fixtureId: string; kickoffAt: string; homeTeam: string; awayTeam: string; competition: string;
  marketFamily: string; outcome: string; line: number | null; oddsDecimal: number | null };
type Detail = Slip & { locked: boolean; purchaseRequired: boolean; selections: Pick[] | null; paymentStatus?: string | null;
  performance: { won: number; settledCount: number; winRate: number | null; averageTotalOdds: number | null; oddsSampleSize: number } };
type SlipStatus = "all" | "won" | "lost" | "pending" | "void" | "cancelled";
const money = (value: number) => `UGX ${new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 }).format(value)}`;

const Card = styled(Surface)`display: grid; gap: var(--gh-spacing-2); padding: var(--gh-spacing-2_5);`;
const CardTop = styled.div`display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: var(--gh-spacing-2);`;
const Identity = styled.div`display: grid; gap: var(--gh-spacing-0_5); min-inline-size: 0; strong { overflow-wrap: anywhere; }`;
const Meta = styled.div`display: flex; flex-wrap: wrap; gap: var(--gh-spacing-1) var(--gh-spacing-3); color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary);`;
const PerformanceList = styled.div`display: grid; gap: var(--gh-spacing-1);`;
const SortControl = styled.div`
  inline-size: var(--gh-size-44); min-inline-size: 0;
  ${media.belowDesktop} { inline-size: var(--gh-size-32); }
`;
const PerformanceToolbar = styled.div`
  min-inline-size: 0;
  [data-date-strip-calendar] { min-inline-size: 0; }
  [data-date-control-copy] { flex: 1 1 auto; min-inline-size: 0; }
  [data-date-control-copy] > small { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
  ${media.phone} {
    [data-date-strip-calendar] { gap: var(--gh-spacing-0_5); padding-inline: var(--gh-spacing-1); }
    [data-date-strip-calendar] > svg { font-size: var(--gh-size-5); }
    [data-date-control-copy] > b { display: none; }
  }
`;
const PerformanceRow = styled.div`display: grid; grid-template-columns: minmax(0,1fr) auto; gap: var(--gh-spacing-1) var(--gh-spacing-3); padding-block: var(--gh-spacing-1_5); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const DetailPanel = styled(Surface)`display: grid; gap: var(--gh-spacing-3);`;
const PickRow = styled.li`display: grid; gap: var(--gh-spacing-0_5); padding-block: var(--gh-spacing-2); border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};`;
const RadioGroup = styled.fieldset`display: grid; gap: var(--gh-spacing-1_5); border: 0; padding: 0; margin: 0; legend { font-weight: ${({ theme }) => theme.typography.weight.bold}; margin-block-end: var(--gh-spacing-1); }
  label { display: flex; align-items: center; gap: var(--gh-spacing-2); min-block-size: var(--form-control-height); }`;

async function postAction(body: Record<string, unknown>) {
  const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as { message?: string };
  if (!response.ok) throw new Error(result.message ?? "Unable to complete this request.");
}

export function SlipSourceSwitch({ tipsterSelected }: { tipsterSelected: boolean }) {
  return <UnderlinedTabs label="Slip source" tabs={[
    { href: "/en/slips?source=tipster", label: "Tipster Slips", active: tipsterSelected },
    { href: "/en/slips?source=goalhint", label: "Goal Hint Slips", active: !tipsterSelected },
  ]} />;
}

export function TipsterSlips({ initialCode, initialTipsterId, locale, today }: { initialCode?: string; initialTipsterId?: TipsterId; locale: string; today: ReportingDate }) {
  const [query, setQuery] = useState(initialTipsterId ?? ""), [dates, setDates] = useState(() => ({ from: addReportingDays(today, -29), to: today }));
  const [sort, setSort] = useState("recent"), [status, setStatus] = useState<SlipStatus>("all");
  const [page, setPage] = useState<Page | null>(null), [activeCode, setActiveCode] = useState(initialCode ?? null);
  const [detail, setDetail] = useState<Detail | null>(null), [feedLoading, setFeedLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(Boolean(initialCode)), [error, setError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null), [payerRoute, setPayerRoute] = useState("registered");
  const [paymentBusy, setPaymentBusy] = useState(false), [paymentError, setPaymentError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setFeedLoading(true); setError(null);
      const params = new URLSearchParams({ q: query, from: dates.from, to: dates.to, sort });
      fetch(`/api/tipster-slips?${params}`, { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error("Tipster slips are temporarily unavailable.");
        return response.json() as Promise<Page>;
      }).then(value => { if (active) { setPage(value); setNextCursor(value.nextCursor); } })
        .catch(issue => { if (active) setError(issue instanceof Error ? issue.message : "Unable to load Tipster slips."); })
        .finally(() => { if (active) setFeedLoading(false); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [query, dates.from, dates.to, sort]);

  const detailUrl = useCallback((code: string) => `/api/tipster-slips/${encodeURIComponent(code)}?${new URLSearchParams({ from: dates.from, to: dates.to })}`,
    [dates.from, dates.to]);

  useEffect(() => {
    if (!activeCode) return;
    let active = true;
    fetch(detailUrl(activeCode), { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("This slip is unavailable.");
      return response.json() as Promise<Detail>;
    }).then(value => { if (active) setDetail(value); })
      .catch(issue => { if (active) { setDetail(null); setPaymentError(issue instanceof Error ? issue.message : "Unable to open this slip."); } })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [activeCode, detailUrl]);

  async function loadMore() {
    if (!nextCursor) return;
    setFeedLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ q: query, from: dates.from, to: dates.to, sort, before: nextCursor });
      const response = await fetch(`/api/tipster-slips?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error("More Tipster slips are temporarily unavailable.");
      const value = await response.json() as Page;
      setPage(current => current ? { ...value, slips: [...current.slips, ...value.slips] } : value); setNextCursor(value.nextCursor);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Unable to load more slips."); }
    finally { setFeedLoading(false); }
  }

  function openSlip(code: string) {
    if (activeCode === code) return;
    setPaymentError(null); setDetailLoading(true); setActiveCode(code);
  }

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return;
    setPaymentBusy(true); setPaymentError(null);
    const fields = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/account/tipster", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "buy-slip", code: detail.code, requestKey: crypto.randomUUID(), payerRoute,
          ...(payerRoute === "alternate" ? { alternatePhone: fields.get("alternatePhone") } : {}), confirmed: fields.get("confirm") === "on" }) });
      const result = await response.json() as { message?: string; status?: string; checkoutUrl?: string | null };
      if (!response.ok) throw new Error(result.message ?? "Unable to begin this payment.");
      if (result.checkoutUrl) { window.location.assign(result.checkoutUrl); return; }
      const refreshed = await fetch(detailUrl(detail.code), { cache: "no-store" });
      if (refreshed.ok) setDetail(await refreshed.json() as Detail);
      else setPaymentError("Payment is being checked. Return to this slip in a moment.");
    } catch (issue) { setPaymentError(issue instanceof Error ? issue.message : "Unable to begin this payment."); }
    finally { setPaymentBusy(false); }
  }

  async function checkPayment() {
    if (!detail) return;
    setPaymentBusy(true); setPaymentError(null);
    try {
      await postAction({ action: "check-purchase", code: detail.code });
      const refreshed = await fetch(detailUrl(detail.code), { cache: "no-store" });
      if (!refreshed.ok) throw new Error("Unable to refresh this slip.");
      setDetail(await refreshed.json() as Detail);
    } catch (issue) { setPaymentError(issue instanceof Error ? issue.message : "Unable to check payment status."); }
    finally { setPaymentBusy(false); }
  }

  async function copySelection(pick: Pick) {
    const selection = `${pick.homeTeam} vs ${pick.awayTeam} · ${pick.competition} · ${pick.marketFamily.replaceAll("-", " ")} · ${pick.outcome}${pick.line === null ? "" : ` ${pick.line}`}`;
    try { await navigator.clipboard.writeText(selection); setShareNotice("Selection copied."); }
    catch { setShareNotice(selection); }
  }

  const returnTo = activeCode ? `/en/slips?source=tipster${initialTipsterId ? `&tipster=${initialTipsterId}` : ""}&slip=${activeCode}` : "/en/slips?source=tipster";
  const displayedDetail = detail?.code === activeCode ? detail : null;
  const visibleSlips = status === "all" ? page?.slips ?? [] : (page?.slips ?? []).filter(slip => slip.status === status);
  const summaryCounts = page ? {
    total: page.slips.length,
    won: page.slips.filter(slip => slip.status === "won").length,
    lost: page.slips.filter(slip => slip.status === "lost").length,
    pending: page.slips.filter(slip => slip.status === "pending").length,
    void: page.slips.filter(slip => slip.status === "void").length,
    cancelled: page.slips.filter(slip => slip.status === "cancelled").length,
  } : null;
  return <SlipStack data-tipster-slips aria-busy={feedLoading || detailLoading || paymentBusy || undefined}>
    <PerformanceSummary locale={locale} kind="slips" counts={summaryCounts} compactHeader showHeader={false}
      showPricedFallbacks={false} showCoverage={false} activeResult={status === "all" ? undefined : status}
      onResult={result => setStatus(result ?? "all")} disabled={!page} />
    <CriteriaPanel>
      <Stack $gap="sm">
        <PerformanceToolbar><DateStrip locale={locale} today={today} from={dates.from} to={dates.to} compactControls label="Tipster performance dates"
          onDatesChange={(from, to) => { if (activeCode) setDetailLoading(true); setDates({ from, to }); }}
          filters={<SortControl><SelectInput label="Sort slips" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="recent">Most recent</option><option value="win-rate">Tipster win rate</option><option value="price-low">Price: low to high</option>
          </SelectInput></SortControl>} /></PerformanceToolbar>
        <TextInput label="Search tipster or slip" value={query} onChange={event => setQuery(event.target.value)} placeholder="Nickname, Tipster ID or slip code" />
      </Stack>
    </CriteriaPanel>
    {displayedDetail && <DetailPanel aria-label={`Tipster slip ${displayedDetail.code}`}>
      <CardTop><Identity><strong>{displayedDetail.tipsterNickname} · Tipster ID {displayedDetail.tipsterCode}</strong><span>Slip {displayedDetail.code}</span></Identity>
        <Button type="button" variant="quiet" onClick={() => { setActiveCode(null); setDetail(null); setDetailLoading(false); setPaymentError(null); }}>Close</Button></CardTop>
      <Meta><span>{new Date(displayedDetail.publishedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</span>
        <span>{displayedDetail.selectionCount} selections</span><span>{displayedDetail.totalOdds ? `Total odds ${displayedDetail.totalOdds.toFixed(2)}` : "Odds unavailable"}</span>
        <span>{displayedDetail.status}</span></Meta>
      {displayedDetail.performance && <Note>Tipster record: {displayedDetail.performance.won} won / {displayedDetail.performance.settledCount} settled · {displayedDetail.performance.winRate === null ? "No settled slips" : `${displayedDetail.performance.winRate}% win rate`}
        · {displayedDetail.performance.averageTotalOdds === null ? "Average odds unavailable" : `average odds ${displayedDetail.performance.averageTotalOdds.toFixed(2)} across ${displayedDetail.performance.oddsSampleSize} slips`}.</Note>}
      <SlipCardSummary totalOdds={displayedDetail.totalOdds === null ? "Unavailable" : displayedDetail.totalOdds.toFixed(2)} averageProbability={null}
        selectionCount={displayedDetail.selectionCount} index={0} locale={locale} publishedAt={Date.parse(displayedDetail.publishedAt)} slipId={displayedDetail.code}
        status="pending" outcome="pending" statusLabel={displayedDetail.locked ? "Locked" : displayedDetail.status} showRank={false} initiallyOpen>
        {displayedDetail.locked ? <>
          <p>{displayedDetail.priceUgx === 0 ? "This free slip needs an eligible signed-in account. Selections stay hidden until access is confirmed." : `Selections are locked. Buy this slip for ${money(displayedDetail.priceUgx)} to open them after payment is verified.`}</p>
          {displayedDetail.priceUgx === 0 ? <ButtonLink href={memberAuthPath("login", returnTo)}>Sign in to open</ButtonLink>
            : displayedDetail.paymentStatus === "pending" ? <Stack $gap="sm"><p role="status">Your payment is awaiting provider confirmation. Picks stay locked until verification completes.</p>
              <Button type="button" disabled={paymentBusy} onClick={() => void checkPayment()}>{paymentBusy ? "Checking…" : "Check payment status"}</Button>
              {paymentError && <p role="alert">{paymentError}</p>}</Stack>
            : <form onSubmit={buy}>
              <RadioGroup><legend>Pay with</legend>
                <label><input type="radio" name="payerRoute" checked={payerRoute === "registered"} onChange={() => setPayerRoute("registered")} />Registered account phone</label>
                <label><input type="radio" name="payerRoute" checked={payerRoute === "alternate"} onChange={() => setPayerRoute("alternate")} />Another phone number</label>
              </RadioGroup>
              {payerRoute === "alternate" && <TextInput name="alternatePhone" label="Mobile Money phone" type="tel" inputMode="tel" autoComplete="tel" required />}
              <label><input type="checkbox" name="confirm" required /> I have reviewed the purchase and agree to the <TextLink href="/en/terms">Terms</TextLink>.</label>
              {displayedDetail.paymentStatus === "failed" && <p role="status">The previous payment attempt did not complete. You can try again.</p>}
              {paymentError && <p role="alert">{paymentError}</p>}
              <Inline><Button type="submit" disabled={paymentBusy}>{paymentBusy ? "Opening secure checkout…" : `Buy this slip for ${money(displayedDetail.priceUgx)}`}</Button>
                <ButtonLink variant="quiet" href={memberAuthPath("login", returnTo)}>Sign in</ButtonLink></Inline>
            </form>}
        </> : <ol>{displayedDetail.selections?.map((pick, index) => <PickRow key={`${pick.fixtureId}-${index}`}>
          <strong>{pick.homeTeam} vs {pick.awayTeam}</strong><span>{pick.competition} · {new Date(pick.kickoffAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</span>
          <span>{pick.marketFamily.replaceAll("-", " ")} · {pick.outcome}{pick.line === null ? "" : ` ${pick.line}`}</span>
          <span>{pick.oddsDecimal === null ? "Odds unavailable" : `Odds ${pick.oddsDecimal.toFixed(2)}`} · Probability unavailable</span>
          <Button type="button" variant="quiet" onClick={() => void copySelection(pick)}>Copy selection</Button>
        </PickRow>)}</ol>}
      </SlipCardSummary>
      {paymentError && !displayedDetail.locked && <p role="status">{paymentError}</p>}
    </DetailPanel>}
    {page?.performances?.length ? <CriteriaPanel><Stack $gap="sm"><h2>Tipster performance</h2><PerformanceList>
      {page.performances.map(person => <PerformanceRow key={person.tipsterCode}>
        <strong>{person.tipsterNickname} · Tipster ID {person.tipsterCode}</strong><span>{person.winRate === null ? "No settled slips" : `${person.winRate}% win rate`}</span>
        <span>{person.won} won / {person.settledCount} settled</span><span>{person.averageTotalOdds === null ? "Odds unavailable" : `Avg odds ${person.averageTotalOdds.toFixed(2)} · ${person.oddsSampleSize} slips`}</span>
      </PerformanceRow>)}
    </PerformanceList></Stack></CriteriaPanel> : null}
    {error && <CriteriaPanel role="alert"><p>{error}</p></CriteriaPanel>}
    {page && <SlipList>{visibleSlips.map(slip => <Card key={slip.code}>
      <CardTop><Identity><strong>{slip.tipsterNickname} · Tipster ID {slip.tipsterCode}</strong><span>Slip {slip.code}</span></Identity>
        <strong>{slip.priceUgx === 0 ? "Free" : money(slip.priceUgx)}</strong></CardTop>
      <Meta><span>{new Date(slip.publishedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</span>
        <span>{slip.selectionCount} selections</span><span>{slip.totalOdds === null ? "Odds unavailable" : `Total odds ${slip.totalOdds.toFixed(2)}`}</span><span>{slip.status}</span></Meta>
      <Inline><Button type="button" variant="secondary" onClick={() => openSlip(slip.code)}>{slip.priceUgx === 0 ? "Open free slip" : `View slip · ${money(slip.priceUgx)}`}</Button></Inline>
    </Card>)}</SlipList>}
    {!feedLoading && page && visibleSlips.length === 0 && <CriteriaPanel role="status"><p>{page.slips.length ? `No ${status} Tipster Slips match this search.` : "No Tipster Slips have been published for this search yet."}</p></CriteriaPanel>}
    {(feedLoading || detailLoading) && <p role="status">Loading Tipster Slips…</p>}
    {shareNotice && <CriteriaPanel role="status"><p>{shareNotice}</p></CriteriaPanel>}
    {nextCursor && <Button type="button" variant="secondary" disabled={feedLoading} onClick={() => void loadMore()}>Load more</Button>}
  </SlipStack>;
}
