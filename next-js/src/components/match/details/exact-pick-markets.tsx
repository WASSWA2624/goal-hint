"use client";

import { useMemo, useState } from "react";
import styled from "styled-components";
import { exactPredictionPrice } from "@/domain/bookmaker-odds";
import { feedMarketPickId, feedMarketPickIdentity, type FeedMarketPick } from "@/domain/feed-market-picks";
import { searchPublishedMarkets } from "@/domain/market-filter-search";
import type { DetailPick } from "@/domain/match-detail";
import { marketDisplayName } from "@/domain/prediction-label";
import { groupPredictionMarketOptions, orderPredictionMarketRows, predictionMarketFilterOptions,
  sectionPredictionMarketRows, type PredictionMarketRow } from "@/domain/prediction-market-filter-options";
import { isMarketFamily } from "@/domain/markets";
import type { TextKey } from "@/i18n/messages";
import { LinkButton, Note, RowList, useDetails } from "./details-ui";
import { percent } from "./labels";

const Market = styled.details`
  color: ${({ theme }) => theme.color.text};
  padding-block: var(--gh-spacing-1);
  > summary {
    cursor: pointer;
    font-weight: var(--gh-weight-bold);
    padding-block: var(--gh-spacing-1);
    overflow-wrap: anywhere;
  }
`;

const PickList = styled.ul`
  margin: 0;
  padding: 0 var(--gh-spacing-1);
  list-style: none;
  > li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--gh-spacing-1) var(--gh-spacing-2);
    padding-block: var(--gh-spacing-1);
    color: ${({ theme }) => theme.color.mutedText};
    font-size: var(--gh-font-secondary);
  }
  > li strong { color: ${({ theme }) => theme.color.text}; }
  span[data-exact-probability], span[data-exact-odds] { font-variant-numeric: tabular-nums; }
`;

const PeriodSection = styled.section`
  & + & { margin-block-start: var(--gh-spacing-2); }
  h3, h4 { margin: 0; padding-block: var(--gh-spacing-1); }
  > h3 { font-size: var(--gh-font-body); }
  h4 { font-size: var(--gh-font-secondary); }
`;

const pageSize = 24;
const settlementText: Record<DetailPick["settlement"], TextKey> = {
  correct: "details.pickWon",
  incorrect: "details.pickLost",
  pending: "outcome.pending",
  void: "outcome.void",
  unavailable: "outcome.unavailable",
  push: "details.pickPush",
  "half-win": "details.pickHalfWin",
  "half-loss": "details.pickHalfLoss",
};

export function ExactPickMarkets({ picks, search }: { picks: readonly DetailPick[]; search: string }) {
  const { data, messages } = useDetails();
  const [limit, setLimit] = useState(pageSize);
  const featured = data.selection === "applicable" ? data.fixture.featuredPrediction : null;
  const featuredIdentity = featured?.featuredQuote ? feedMarketPickIdentity(isMarketFamily(featured.key)
    ? `${featured.key}:${featured.selection}` : `${featured.key}~${featured.selection}`) : null;
  const { options, byId } = useMemo(() => {
    const byId = new Map<FeedMarketPick, DetailPick>();
    for (const pick of picks) {
      const id = feedMarketPickId(pick.marketKey, pick.pickKey);
      if (id) byId.set(id, pick);
    }
    return { byId, options: predictionMarketFilterOptions(messages, [...byId.keys()]) };
  }, [picks, messages]);
  const groups = useMemo(() => orderPredictionMarketRows(groupPredictionMarketOptions(searchPublishedMarkets(options, search))), [options, search]);
  if (!groups.length) return <Note>{messages.text("details.noMarketMatch", { query: search })}</Note>;
  const renderMarket = (group: PredictionMarketRow) => {
    const { marketKey, definition, line, direction } = group[0]!;
    const market = marketDisplayName(messages, { marketKey, marketLabel: definition.label });
    const heading = line !== null && direction !== null ? `${market} ${messages.number(line)}` : market;
    return <li key={marketKey}><Market data-exact-market={marketKey} open={search.trim() ? true : undefined}>
      <summary title={definition.label}>{heading}</summary>
      <PickList>
        {group.map(({ id, label }) => {
          const choice = byId.get(id)!;
          const official = choice.official || (featuredIdentity?.marketKey === choice.marketKey && featuredIdentity.selection === choice.pickKey);
          const odds = official && featured?.odds ? featured.odds : exactPredictionPrice(data.bookmakerOdds, choice.marketKey, choice.pickKey) ??
            exactPredictionPrice(data.recoveredBookmakerOdds, choice.marketKey, choice.pickKey);
          return <li key={choice.pickKey} data-exact-pick={choice.pickKey} data-official-pick={official || undefined}>
            <strong>{label}</strong>
            <span data-exact-probability>{choice.status === "estimated"
              ? percent(messages, choice.probability) : messages.text("details.exactPickUnavailable")}</span>
            {choice.confidence !== null && <span>{messages.text("details.confidenceScore", { score: messages.number(choice.confidence) })}</span>}
            <span data-exact-odds>{odds ? `${messages.text("details.odds")} ${odds}` : messages.text("details.oddsUnavailable")}</span>
            <span>{messages.text(settlementText[choice.settlement])}</span>
            {official && <strong>{messages.text("details.officialPick")}</strong>}
          </li>;
        })}
      </PickList>
    </Market></li>;
  };
  return <>
    {[...sectionPredictionMarketRows(groups.slice(0, limit))].map(([period, families]) => <PeriodSection key={period}>
      <h3>{period}</h3>
      {[...families].map(([family, rows]) => <div key={family}>
        <h4>{family}</h4>
        <RowList>{rows.map(renderMarket)}</RowList>
      </div>)}
    </PeriodSection>)}
    {groups.length > limit && <LinkButton as="button" type="button" onClick={() => setLimit((value) => value + pageSize)}>
      {messages.text("details.moreMarkets")}
    </LinkButton>}
  </>;
}
