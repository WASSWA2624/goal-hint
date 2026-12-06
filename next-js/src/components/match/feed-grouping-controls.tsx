"use client";

import { FloatingField } from "@/components/ui/floating-field";
import { feedSectionSortOptions, selectFeedGrouping, type FeedGroupBy, type FeedGrouping, type FeedSectionSort } from "@/domain/feed-grouping-preference";
import { createMessages, type TextKey } from "@/i18n/messages";

const groupLabels = { kickoff: "feed.filters.sort.kickoff", league: "feed.grouping.league" } as const satisfies Record<FeedGroupBy, TextKey>;
const sortLabels = {
  "feed-order": "feed.grouping.sort.feedOrder",
  kickoff: "feed.sort.compact.kickoff-asc",
  league: "feed.grouping.sort.league",
  country: "feed.grouping.sort.country",
  "probability-desc": "feed.sort.compact.probability-desc",
  "probability-asc": "feed.sort.compact.probability-asc",
  "odds-desc": "feed.grouping.sort.odds-desc",
  "odds-asc": "feed.grouping.sort.odds-asc",
  market: "feed.grouping.sort.market",
} as const satisfies Record<FeedSectionSort, TextKey>;

export function FeedGroupingFields({ locale, grouping, onChange }: {
  locale: string; grouping: FeedGrouping; onChange: (next: FeedGrouping) => void;
}) {
  const messages = createMessages(locale);
  const { groupBy, sortBy } = grouping;
  const groupLabel = messages.text("feed.grouping.label"), sortLabel = messages.text("feed.sort.label");
  return <>
    <FloatingField label={groupLabel}>
      <select name="groupBy" data-feed-group-by aria-label={groupLabel} value={groupBy} onChange={event => {
        onChange(selectFeedGrouping(grouping, event.currentTarget.value as FeedGroupBy));
      }}>
        <option value="kickoff">{messages.text(groupLabels.kickoff)}</option>
        <option value="league">{messages.text(groupLabels.league)}</option>
      </select>
    </FloatingField>
    <FloatingField label={sortLabel}>
      <select name="groupSort" data-feed-group-sort aria-label={sortLabel} value={sortBy} onChange={event => {
        onChange({ groupBy, sortBy: event.currentTarget.value as FeedSectionSort });
      }}>
        {feedSectionSortOptions[groupBy].map(sort => <option key={sort} value={sort}>{messages.text(sortLabels[sort])}</option>)}
      </select>
    </FloatingField>
  </>;
}
