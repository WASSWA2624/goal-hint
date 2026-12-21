import { createMessages } from "../i18n/messages.ts";
import { resolveLocale } from "../i18n/locales.ts";
import type { UtcInstant } from "./calendar.ts";
import { countryDisplayName } from "./country-code.ts";
import { defaultFeedSectionSort, feedSectionSortOptions, type FeedGroupBy, type FeedSectionSort } from "./feed-grouping-preference.ts";
import { feedLifecyclePhase, feedLifecyclePhases, type FeedLifecyclePhase } from "./feed-lifecycle-phase.ts";
import type { FixtureSnapshot } from "./fixture-snapshot.ts";
import { resolveMatchCardPrediction } from "./match-card.ts";
import type { MarketFamily } from "./markets.ts";
import { marketDisplayName } from "./prediction-label.ts";

export { defaultFeedGrouping, defaultFeedSectionSort, feedSectionSortOptions, selectFeedGrouping } from "./feed-grouping-preference.ts";
export type { FeedGroupBy, FeedGrouping, FeedSectionSort } from "./feed-grouping-preference.ts";

type GroupRows<T> = { key: string; records: T[] };
type KickoffGroup<T> = GroupRows<T> & { kind: "kickoff"; kickoffAt: UtcInstant | null };
type LeagueGroup<T> = GroupRows<T> & { kind: "league"; competition: FixtureSnapshot["competition"]; country: string; league: string };
export type FeedMatchGroup<T extends FixtureSnapshot> = KickoffGroup<T> | LeagueGroup<T>;

type GroupOptions = Readonly<{
  groupBy: FeedGroupBy; sortBy?: FeedSectionSort; locale: string; markets: readonly MarketFamily[];
  gated?: boolean; signedIn?: boolean;
}>;
type Messages = ReturnType<typeof createMessages>;

function withUnavailableLast<T>(left: T | null, right: T | null, compare: (left: T, right: T) => number): number {
  return left === null ? Number(right !== null) : right === null ? -1 : compare(left, right);
}

const ascending = (left: number, right: number) => left - right;
const descending = (left: number, right: number) => right - left;
const compareKickoff = (left: UtcInstant | null, right: UtcInstant | null) => withUnavailableLast(left, right, ascending);
const leagueName = (competition: FixtureSnapshot["competition"]) => competition.name?.trim() || null;
const countryName = (record: FixtureSnapshot) => countryDisplayName(record.competition.country) || null;

function sortValue(record: FixtureSnapshot, sortBy: FeedSectionSort, options: GroupOptions, messages: Messages) {
  if (sortBy === "kickoff") return record.kickoffAt;
  if (sortBy === "league") return leagueName(record.competition);
  if (sortBy === "country") return countryName(record);

  const { markets, gated = false, signedIn = false } = options;
  const { prediction, price, shownFamily, featured } = resolveMatchCardPrediction(record, {
    markets, gated, signedIn, publishedMarket: true, phoneFeed: true,
  });
  if (!prediction) return null;
  if (sortBy === "probability-asc" || sortBy === "probability-desc") return prediction.probability.probability;
  if (sortBy === "odds-asc" || sortBy === "odds-desc") return price ? Number(price.price) : null;
  return marketDisplayName(messages, {
    market: shownFamily,
    ...(featured ? { marketKey: featured.key, marketLabel: featured.label, label: featured.selectionLabel } : {}),
  });
}

/** Keep the server's win and search partitions intact when a league or kickoff recurs. */
export function feedDisplaySections<T extends { wonPriority?: boolean | undefined; similarMatch?: boolean | undefined }>(
  records: readonly T[], exactCount: number,
) {
  const sections: { rows: T[]; won: boolean; similar: boolean }[] = [];
  records.forEach((record, index) => {
    const won = !!record.wonPriority, similar = record.similarMatch ?? index >= exactCount;
    const previous = sections.at(-1);
    if (previous && previous.won === won && previous.similar === similar) previous.rows.push(record);
    else sections.push({ rows: [record], won, similar });
  });
  return sections;
}

/** Project already-visible rows into sections without changing feed membership, pagination or tie order. */
export function groupFeedMatches<T extends FixtureSnapshot>(records: readonly T[], options: GroupOptions): FeedMatchGroup<T>[] {
  const { groupBy } = options;
  const sortBy = options.sortBy && feedSectionSortOptions[groupBy].includes(options.sortBy) ? options.sortBy : defaultFeedSectionSort[groupBy];
  if (sortBy === "feed-order") {
    // A kickoff can recur later in the feed when live progress or fixture status differs.
    // Group consecutive rows only so their headings cannot change the server order.
    const consecutive: KickoffGroup<T>[] = [];
    const opened = new Set<UtcInstant | null>();
    for (const record of records) {
      const { kickoffAt } = record, previous = consecutive.at(-1);
      if (previous?.kickoffAt === kickoffAt) previous.records.push(record);
      else {
        const key = `kickoff:${kickoffAt ?? "unknown"}${opened.has(kickoffAt) ? `:${record.fixtureId}` : ""}`;
        consecutive.push({ kind: "kickoff", key, kickoffAt, records: [record] });
        opened.add(kickoffAt);
      }
    }
    return consecutive;
  }
  const locale = resolveLocale(options.locale);
  const messages = createMessages(locale);
  const { compare } = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const compareNumber = sortBy === "probability-desc" || sortBy === "odds-desc" ? descending : ascending;
  const compareValues = (left: string | number, right: string | number) =>
    typeof left === "number" && typeof right === "number" ? compareNumber(left, right) : compare(String(left), String(right));
  const groups = new Map<string, FeedMatchGroup<T>>();
  for (const record of records) {
    const { kickoffAt, competition } = record;
    const key = groupBy === "kickoff" ? `kickoff:${kickoffAt ?? "unknown"}` : `league:${competition.id}`;
    const group = groups.get(key);
    if (group) group.records.push(record);
    else if (groupBy === "kickoff") groups.set(key, { kind: "kickoff", key, kickoffAt, records: [record] });
    else groups.set(key, { kind: "league", key, competition, country: countryName(record) ?? "",
      league: leagueName(competition) ?? messages.text("match.competitionUnknown"), records: [record] });
  }
  return Array.from(groups.values(), (group) => {
    if (group.records.length < 2) return group;
    const rows = group.records.map((record) => ({ record, value: sortValue(record, sortBy, options, messages) }));
    rows.sort((left, right) => withUnavailableLast(left.value, right.value, compareValues));
    return { ...group, records: rows.map(({ record }) => record) };
  }).sort((left, right) => {
    if (left.kind === "kickoff" && right.kind === "kickoff") return compareKickoff(left.kickoffAt, right.kickoffAt);
    if (left.kind === "league" && right.kind === "league") return withUnavailableLast(leagueName(left.competition), leagueName(right.competition), compare) ||
      withUnavailableLast(left.country || null, right.country || null, compare);
    return 0;
  });
}

/** Group only within a canonical phase, so a shared kickoff cannot make a final appear live. */
export function groupFeedMatchesByPhase<T extends FixtureSnapshot>(records: readonly T[], options: GroupOptions) {
  const buckets: Record<FeedLifecyclePhase, T[]> = { live: [], upcoming: [], results: [] };
  for (const record of records) buckets[feedLifecyclePhase(record.status)].push(record);
  return feedLifecyclePhases.flatMap((phase) => groupFeedMatches(buckets[phase], options).map((group, index) => ({
    group, phase, showPhase: index === 0,
  })));
}
