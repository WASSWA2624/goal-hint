"use client";

import { countryPrice } from "@/domain/country-prices";
import { AvailabilityText, useAvailability } from "@/components/ui/bookmaker-availability";
import { feedMarketPickIdentity } from "@/domain/feed-market-picks";
import { memo, useEffect, useId, useMemo, useRef } from "react";
import styled from "styled-components";
import { PremiumNotice } from "@/components/members/premium-notice";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { selectSurface } from "@/components/ui/filled-surfaces";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { detailAnalysis } from "@/domain/detail-presentation";
import { fullDetailSnapshot } from "@/domain/detail-snapshot";
import type { FeedMarketGroupId } from "@/domain/feed-market-picks";
import { forecastMarketTables, forecastMarketTarget } from "@/domain/forecast-market-tables";
import type { MatchView } from "@/domain/match-view";
import { ExternalIcon } from "./details-icons";
import { Note, PremiumRow, focusRing, useStableDetails, size, desktop } from "./details-ui";
import { detailPriceLabels, percent } from "./labels";
import { TouchlineHeading } from "./touchline-ui";

const Section = styled.section`
  display: grid;
  gap: var(--gh-spacing-4);
  min-inline-size: 0;
  container: forecast-markets / inline-size;
`;
const Toolbar = styled.header`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--gh-spacing-2_5) var(--gh-spacing-4);
  > ${TouchlineHeading} { margin: 0; ${desktop} { h2 { font-size: var(--gh-font-feature); } } }
  @container forecast-markets (max-width: ${({ theme }) => theme.viewport[30]}) {
    align-items: stretch;
    flex-direction: column;
  }
`;
const Jump = styled.select`
  ${controlBodyHeight}
  ${selectSurface}
  ${focusRing}
  min-inline-size: 0;
  inline-size: min(100%, var(--gh-size-64));
  border: var(--gh-stroke-thin) solid ${({ theme }) => theme.textField.borderColor};
  border-radius: ${({ theme }) => theme.radius.control};
  padding-inline: var(--gh-spacing-3);
  color: ${({ theme }) => theme.color.text};
  font: inherit;
  font-size: var(--gh-font-body);
  font-weight: var(--gh-weight-bold);
  cursor: pointer;
  @container forecast-markets (max-width: ${({ theme }) => theme.viewport[30]}) { inline-size: 100%; }
`;
const Grid = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--gh-spacing-3);
  @container forecast-markets (min-width: ${({ theme }) => theme.viewport[42]}) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--gh-spacing-4);
  }
`;
const Market = styled.section`
  min-inline-size: 0;
  border: var(--gh-stroke-thin) solid ${({ theme }) => theme.phoneCardFrame.border};
  border-radius: ${({ theme }) => theme.radius.surface};
  background: ${({ theme }) => theme.color.surface};
  > ${Note} { margin: 0; padding: var(--gh-spacing-3); }
`;
const MarketTitle = styled.h3`
  margin: 0;
  padding: var(--gh-spacing-2_5) var(--gh-spacing-3);
  scroll-margin-block-start: calc(var(--review-height, 0px) + var(--form-control-height) + var(--gh-spacing-2));
  border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.phoneCardFrame.border};
  border-start-start-radius: calc(${({ theme }) => theme.radius.surface} - var(--gh-stroke-thin));
  border-start-end-radius: calc(${({ theme }) => theme.radius.surface} - var(--gh-stroke-thin));
  background: ${({ theme }) => theme.color.cardHeader};
  font-size: var(--gh-font-emphasis);
  font-weight: var(--gh-weight-heavy);
  line-height: var(--gh-leading-heading);
  &:focus { background: ${({ theme }) => theme.color.brandSoft}; color: ${({ theme }) => theme.color.brand}; }
  ${focusRing}
  &:focus-visible { outline-offset: calc(-1 * var(--gh-stroke-focus)); }
  ${desktop} { scroll-margin-block-start: var(--gh-spacing-3); font-size: var(--gh-font-section); }
`;
const Table = styled.table`
  inline-size: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
  col[data-probability] { inline-size: 24%; }
  col[data-confidence] { inline-size: 24%; }
  col[data-odds] { inline-size: 17%; }
  th, td {
    padding: var(--gh-spacing-2) var(--gh-spacing-1);
    border-block-end: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
    text-align: start;
    overflow-wrap: anywhere;
  }
  tr > :first-child { padding-inline-start: var(--gh-spacing-3); }
  tr > :last-child { padding-inline-end: var(--gh-spacing-3); text-align: end; }
  thead th, th[scope="rowgroup"] { color: ${({ theme }) => theme.color.mutedText}; font-size: var(--gh-font-secondary); }
  tbody th, tbody td { font-size: var(--gh-font-body); line-height: var(--gh-leading-compact); }
  th[scope="rowgroup"] { padding-block: var(--gh-spacing-1); text-align: start; background: ${({ theme }) => theme.color.section}; }
  tbody:last-child tr:last-child > * { border-block-end: 0; }
  @container forecast-markets (max-width: ${({ theme }) => theme.viewport[22]}) {
    col[data-probability], col[data-confidence] { inline-size: var(--gh-size-16); }
    col[data-odds] { inline-size: var(--gh-size-13); }
    tr > :first-child { padding-inline-start: var(--gh-spacing-2); }
    tr > :last-child { padding-inline-end: var(--gh-spacing-2); }
    thead th { font-size: var(--gh-font-caption); white-space: nowrap; }
  }
`;
const Probability = styled.span`
  color: ${({ theme }) => theme.color.brand};
  font-weight: var(--gh-weight-heavy);
  font-variant-numeric: tabular-nums;
`;
const Meter = styled.span`
  display: block;
  inline-size: min(100%, var(--gh-size-18));
  block-size: var(--gh-size-0_75);
  margin-block-start: var(--gh-spacing-1);
  border-radius: ${({ theme }) => theme.radius.small};
  background: ${({ theme }) => theme.color.brandSoft};
  > span { display: block; block-size: 100%; border-radius: inherit; background: ${({ theme }) => theme.color.brand}; }
`;
const Score = styled.span`font-variant-numeric: tabular-nums; white-space: nowrap;`;
const Price = styled.span`
  display: inline-block;
  max-inline-size: 100%;
  border-radius: ${({ theme }) => theme.radius.control};
  padding: var(--gh-spacing-0_5) var(--gh-spacing-1);
  background: ${({ theme }) => theme.color.section};
  font-weight: var(--gh-weight-heavy);
  font-variant-numeric: tabular-nums;
  @container forecast-markets (max-width: ${({ theme }) => theme.viewport[22]}) { padding-inline: var(--gh-spacing-0_5); }
`;

function revealMarket(heading: HTMLHeadingElement | undefined) {
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
}

export const MarketsCard = memo(function MarketsCard({ market, marketSearch }: Pick<MatchView, "market" | "marketSearch">) {
  const { data, messages } = useStableDetails();
  const id = useId();
  const headings = useRef(new Map<FeedMarketGroupId, HTMLHeadingElement>());
  const current = data.access.tier === "full" && data.selection === "applicable" && data.fixture.status === "scheduled";
  const availability = useAvailability(current ? [data.fixture] : []);
  const tables = useMemo(() => forecastMarketTables(data, messages), [data, messages]);
  const target = forecastMarketTarget(tables, market, marketSearch);
  useEffect(() => {
    if (target) revealMarket(headings.current.get(target));
  }, [target]);

  if ("gated" in data.history && data.snapshot) return <PremiumRow><PremiumNotice kind="markets" signedIn={data.access.signedIn} returnTo={data.route.path} /></PremiumRow>;
  const unavailable = messages.text("details.notAvailable");
  const jumpLabel = messages.text("touchline.markets.jump");
  return <Section aria-labelledby={id} data-section="markets" data-forecast-markets>
    <Toolbar>
      <TouchlineHeading>
        <h2 id={id}>{messages.text("touchline.tab.markets")}</h2>
        <p>{messages.text("touchline.hint.markets")}</p>
      </TouchlineHeading>
      {tables.length > 0 && <Jump aria-label={jumpLabel} value="" data-forecast-market-jump
        onChange={event => {
          const table = tables.find(({ id }) => id === event.currentTarget.value);
          if (table) revealMarket(headings.current.get(table.id));
        }}>
        <option value="">{jumpLabel}</option>
        {tables.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </Jump>}
    </Toolbar>
    {tables.length === 0 ? <Note>{messages.text("touchline.markets.noForecasts")}</Note> : <>
      <Grid data-forecast-market-grid>
        {tables.map(({ id: family, label, lines }) => {
          const title = `${id}-${family}`;
          return <Market key={family} aria-labelledby={title} data-forecast-market={family}>
            <MarketTitle id={title} tabIndex={-1} ref={element => {
              if (element) headings.current.set(family, element);
              else headings.current.delete(family);
            }}>{label}</MarketTitle>
            {lines.length === 0 ? <Note>{messages.text("details.exactPickUnavailable")}</Note> : <Table aria-labelledby={title}>
              <colgroup><col /><col data-probability /><col data-confidence /><col data-odds /></colgroup>
              <thead><tr>
                <th scope="col">{messages.text("touchline.markets.outcome")}</th>
                <th scope="col">{messages.text("details.probability")}</th>
                <th scope="col">{messages.text("details.confidence")}</th>
                <th scope="col">{messages.text("details.odds")}</th>
              </tr></thead>
              {lines.map(({ id, total, outcomes }) => <tbody key={id}>
                {total !== null && <tr><th scope="rowgroup" colSpan={4}>{messages.text("touchline.markets.goalLine", { line: messages.number(total) })}</th></tr>}
                {outcomes.map(outcome => {
                  const pick = feedMarketPickIdentity(outcome.id);
                  const evidence = current && pick ? availability.check(data.fixture, pick.marketKey, pick.selection) : undefined;
                  const resolved = current && pick && availability.countryPricing(data.fixture)
                    ? countryPrice(outcome.odds, evidence) : null;
                  const odds = resolved ? resolved.display : outcome.odds;
                  const oddsType = resolved ? resolved.source : outcome.oddsKind ? messages.text(detailPriceLabels[outcome.oddsKind]) : undefined;
                  return <tr key={outcome.id} data-forecast-outcome={outcome.id}>
                    <th scope="row">{outcome.name}{current && pick && !availability.pending && <><br />
                      <AvailabilityText evidence={evidence} /></>}</th>
                    <td><Probability>{percent(messages, outcome.probability)}</Probability>
                      <Meter aria-hidden="true"><span style={{ inlineSize: `${outcome.probability * 100}%` }} /></Meter></td>
                    <td><Score>{outcome.confidence === null ? <MissingValue label={unavailable} /> : `${messages.number(outcome.confidence)}/100`}</Score></td>
                    <td>{odds === null ? <MissingValue label={messages.text("details.oddsUnavailable")} /> :
                      <Price title={oddsType}>{odds}{resolved ? <><br /><small>{resolved.source}</small></> : oddsType && <VisuallyHidden>{` · ${oddsType}`}</VisuallyHidden>}</Price>}</td>
                  </tr>;
                })}
              </tbody>)}
            </Table>}
          </Market>;
        })}
      </Grid>
      <Note>{messages.text("details.settlesFullTime")} {messages.text("details.probabilityNotOdds")}</Note>
    </>}
  </Section>;
});

function MissingValue({ label }: { label: string }) {
  return <><span aria-hidden="true">—</span><VisuallyHidden>{label}</VisuallyHidden></>;
}

const Reasons = styled.ol`
  display: grid;
  gap: var(--gh-spacing-1_5);
  margin: 0;
  padding-inline-start: var(--gh-size-4_4);
  font-size: ${size("secondary")};
  line-height: var(--gh-leading-reading);
  ${desktop} { font-size: ${size("body")}; }
  a { color: ${({ theme }) => theme.color.accent.blue.solid}; ${focusRing} }
`;
const SubHeading = styled.h5`
  margin: 0;
  font-size: ${size("body")};
  font-weight: ${({ theme }) => theme.typography.weight.heavy};
`;

/** The revision's generated reasons and key uncertainty, each with its permitted sources linked. */
export function Explanation() {
  const { data, messages } = useStableDetails();
  const snapshot = fullDetailSnapshot(data);
  const analysis = snapshot ? detailAnalysis(snapshot.analysis) : null;
  if ("gated" in data.history && data.snapshot) return <PremiumNotice kind="markets" signedIn={data.access.signedIn} returnTo={data.route.path} />;
  const cite = (urls: readonly string[]) => [...new Set(urls)].flatMap((url) => {
    const source = analysis?.sources.find((entry) => entry.url === url);
    return source ? [<a key={url} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"> {source.publisher}<ExternalIcon /></a>] : [];
  });
  return analysis?.state === "available" ? <>
    {data.fixture.retrospective && <SubHeading>{messages.text("touchline.originalPublication")}</SubHeading>}
    <Note>{messages.text("details.explanationGenerated")}</Note>
    <Reasons>
      {analysis.reasons.map((entry, index) => <li key={index}>{entry.text}{cite(entry.sourceUrls)}</li>)}
      {analysis.uncertainty && <li><b>{messages.text("detail.uncertainty")}:</b> {analysis.uncertainty.text}{cite(analysis.uncertainty.sourceUrls)}</li>}
    </Reasons>
  </> : <Note>{messages.text(analysis ? "detail.analysisWithheld" : "detail.analysisUnavailable")}</Note>;
}
