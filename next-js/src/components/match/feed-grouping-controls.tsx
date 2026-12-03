"use client";

import { useId } from "react";
import styled from "styled-components";
import { controlBodyHeight, controlRow } from "@/components/ui/control-layout";
import { selectSurface } from "@/components/ui/filled-surfaces";
import { defaultFeedSectionSort, feedSectionSortOptions, type FeedGroupBy, type FeedSectionSort } from "@/domain/feed-grouping";
import { createMessages, type TextKey } from "@/i18n/messages";
import { useDeviceTimeZone } from "@/i18n/use-messages";
import { media } from "@/styles/theme";

export type FeedGrouping = Readonly<{ groupBy: FeedGroupBy; sortBy: FeedSectionSort }>;
export const defaultFeedGrouping: FeedGrouping = { groupBy: "kickoff", sortBy: defaultFeedSectionSort.kickoff };

const groupLabels = { kickoff: "feed.filters.sort.kickoff", league: "feed.grouping.league" } as const satisfies Record<FeedGroupBy, TextKey>;
const sortLabels = {
  kickoff: "feed.sort.compact.kickoff-asc",
  league: "feed.grouping.sort.league",
  country: "feed.grouping.sort.country",
  "probability-desc": "feed.sort.compact.probability-desc",
  "probability-asc": "feed.sort.compact.probability-asc",
  "odds-desc": "feed.grouping.sort.odds-desc",
  "odds-asc": "feed.grouping.sort.odds-asc",
  market: "feed.grouping.sort.market",
} as const satisfies Record<FeedSectionSort, TextKey>;

const Toolbar = styled.div`
  ${controlRow}
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--gh-spacing-2) var(--gh-spacing-5);
  padding-block: var(--gh-spacing-2);
`;
const Fields = styled.div`
  display: grid;
  grid-template-columns: minmax(0, .8fr) minmax(0, 1fr);
  gap: var(--gh-spacing-2);
  inline-size: min(100%, var(--gh-size-80));
  ${media.phone} { inline-size: 100%; }
  label {
    display: grid;
    gap: var(--gh-spacing-1);
    min-inline-size: 0;
    color: ${({ theme }) => theme.color.text};
    font-size: var(--gh-font-secondary);
    font-weight: var(--gh-weight-bold);
  }
`;
const Field = styled.select`
  ${selectSurface}
  ${controlBodyHeight}
  inline-size: 100%;
  padding-inline: var(--gh-spacing-2);
  border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.controlBorder};
  border-radius: ${({ theme }) => theme.radius.control};
  color: ${({ theme }) => theme.color.text};
  font-family: inherit;
  font-size: var(--gh-font-body);
  font-weight: var(--gh-weight-body);
  @supports (-webkit-touch-callout: none) { ${media.belowDesktop} { font-size: var(--gh-font-section); } }
`;
const Notes = styled.div`
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary);
  > p { margin: 0; }
  > p + p { margin-block-start: var(--gh-spacing-1); }
  ${media.phone} {
    > p { display: inline; }
    > p + p { margin-inline-start: var(--gh-spacing-1); }
  }
`;

export function FeedGroupingControls({ locale, grouping, onChange }: {
  locale: string; grouping: FeedGrouping; onChange?: (next: FeedGrouping) => void;
}) {
  const messages = createMessages(locale), zone = useDeviceTimeZone(), noteId = useId();
  const { groupBy, sortBy } = grouping;
  return <Toolbar data-feed-grouping-controls>
    <Fields>
      <label>{messages.text("feed.grouping.label")}
        <Field data-feed-group-by value={groupBy} disabled={!onChange} onChange={event => {
          const next = event.currentTarget.value as FeedGroupBy;
          onChange?.({ groupBy: next, sortBy: defaultFeedSectionSort[next] });
        }}>
          <option value="kickoff">{messages.text(groupLabels.kickoff)}</option>
          <option value="league">{messages.text(groupLabels.league)}</option>
        </Field>
      </label>
      <label>{messages.text("feed.sort.label")}
        <Field data-feed-group-sort value={sortBy} disabled={!onChange} aria-describedby={noteId} onChange={event => {
          onChange?.({ groupBy, sortBy: event.currentTarget.value as FeedSectionSort });
        }}>
          {feedSectionSortOptions[groupBy].map(sort => <option key={sort} value={sort}>{messages.text(sortLabels[sort])}</option>)}
        </Field>
      </label>
    </Fields>
    <Notes>
      <p id={noteId}>{messages.text("feed.grouping.sort.note")}</p>{" "}
      <p>{messages.text("feed.grouping.timeZone", { zone })}</p>
    </Notes>
  </Toolbar>;
}
