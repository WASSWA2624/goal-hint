export type FeedGroupBy = "kickoff" | "league";
export type FeedSectionSort = "feed-order" | "kickoff" | "league" | "country" | "probability-desc" | "probability-asc" | "odds-desc" | "odds-asc" | "market";
export type FeedGrouping = Readonly<{ groupBy: FeedGroupBy; sortBy: FeedSectionSort }>;

const predictionSorts = ["probability-desc", "probability-asc", "odds-desc", "odds-asc", "market"] as const;
export const feedSectionSortOptions: Readonly<Record<FeedGroupBy, readonly FeedSectionSort[]>> = {
  kickoff: ["feed-order", "league", "country", ...predictionSorts],
  league: ["kickoff", ...predictionSorts],
};
export const defaultFeedSectionSort = { kickoff: "feed-order", league: "kickoff" } as const;
export const defaultFeedGrouping: FeedGrouping = { groupBy: "kickoff", sortBy: defaultFeedSectionSort.kickoff };

export function selectFeedGrouping(current: FeedGrouping, groupBy: FeedGroupBy): FeedGrouping {
  const sortBy = feedSectionSortOptions[groupBy].includes(current.sortBy) ? current.sortBy : defaultFeedSectionSort[groupBy];
  return { groupBy, sortBy };
}

export function feedGroupingPreference(grouping: FeedGrouping | undefined): FeedGrouping | undefined {
  if (!grouping || grouping.groupBy === defaultFeedGrouping.groupBy && grouping.sortBy === defaultFeedGrouping.sortBy) return undefined;
  return grouping;
}

/** Add the page-only preference without changing the existing transport or canonical parameters. */
export function withFeedGrouping(href: string, grouping: FeedGrouping | undefined): string {
  if (!grouping) return href;
  const parameters = new URLSearchParams();
  if (grouping.groupBy !== defaultFeedGrouping.groupBy) parameters.set("groupBy", grouping.groupBy);
  if (grouping.sortBy !== defaultFeedSectionSort[grouping.groupBy]) parameters.set("groupSort", grouping.sortBy);
  const suffix = parameters.toString();
  return suffix ? `${href}${href.includes("?") ? "&" : "?"}${suffix}` : href;
}
