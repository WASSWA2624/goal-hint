"use client";

import { useState, type ReactNode } from "react";
import styled from "styled-components";
import { orderPredictionMarketRows, sectionPredictionMarketRows, type PredictionMarketRow } from "@/domain/prediction-market-filter-options";
import type { Messages } from "@/i18n/messages";
import { TextButton } from "./controls";
import { Disclosure } from "./disclosure";

const Period = styled.section`
  padding-block: var(--gh-spacing-2);
  & + & { border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border}; }
`;
const PeriodHeading = styled.h3`
  margin: 0 0 var(--gh-spacing-1);
  font-size: var(--gh-font-body);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
`;
const FamilyHeading = styled.h4`
  margin: var(--gh-spacing-2) 0 var(--gh-spacing-1);
  font-size: var(--gh-font-secondary);
  font-weight: ${({ theme }) => theme.typography.weight.bold};
`;
const Definitions = styled.div`
  display: grid;
  gap: var(--gh-spacing-1);
  > fieldset + fieldset {
    padding-block-start: var(--gh-spacing-1);
    border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  }
`;

const MoreHeading = styled(PeriodHeading)`
  margin-block-start: var(--gh-spacing-3);
  padding: var(--gh-spacing-2);
  border-inline-start: var(--gh-stroke-focus) solid ${({ theme }) => theme.color.brand};
  background: ${({ theme }) => theme.color.brandSoft};
`;

const pageSize = 24;

/** A market disclosure with optional period and family headings. */
export function MarketFilterCatalogue({ messages, rows, query, selectedOnly = false, showSectionHeadings = true, inline = false, note, children }: Readonly<{
  messages: Messages; rows: readonly PredictionMarketRow[]; query: string; selectedOnly?: boolean; showSectionHeadings?: boolean; inline?: boolean; note?: ReactNode;
  children(row: PredictionMarketRow): ReactNode;
}>) {
  if (!rows.length) return null;
  const title = messages.text("feed.filters.moreMarkets");
  if (inline) return <section>
    <MoreHeading>{title}</MoreHeading>
    {note}
    <Definitions>{orderPredictionMarketRows(rows).map(children)}</Definitions>
  </section>;
  return <MarketDisclosure {...{ messages, rows, query, selectedOnly, showSectionHeadings, note, children }} />;
}

function MarketDisclosure({ messages, rows, query, selectedOnly = false, showSectionHeadings, note, children }:
  Parameters<typeof MarketFilterCatalogue>[0]) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState({ query: "", selectedOnly: false, limit: pageSize });
  const search = query.trim();
  const forceOpen = Boolean(search) || selectedOnly;
  const open = expanded || forceOpen;
  const limit = page.query === search && page.selectedOnly === selectedOnly ? page.limit : pageSize;

  const ordered = open ? orderPredictionMarketRows(rows) : [];
  const displayed = ordered.slice(0, limit);
  return <Disclosure $plain open={open} onToggle={event => {
    if (!forceOpen) setExpanded(event.currentTarget.open);
  }}>
    <summary>{messages.text("feed.filters.moreMarkets")}</summary>
    {open && <>
      {note}
      {showSectionHeadings ? [...sectionPredictionMarketRows(displayed)].map(([period, families]) => <Period key={period}>
        <PeriodHeading>{period}</PeriodHeading>
        {[...families].map(([family, definitions]) => <div key={family}>
          {(definitions.length !== 1 || definitions[0]?.[0]?.marketLabel !== family) && <FamilyHeading>{family}</FamilyHeading>}
          <Definitions>{definitions.map(children)}</Definitions>
        </div>)}
      </Period>) : <Definitions>{displayed.map(children)}</Definitions>}
      {ordered.length > limit && <TextButton onClick={() => setPage({ query: search, selectedOnly, limit: limit + pageSize })}>
        {messages.text("details.moreMarkets")}
      </TextButton>}
    </>}
  </Disclosure>;
}
