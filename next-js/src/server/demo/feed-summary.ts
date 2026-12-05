import "server-only";

import { getReportingDate, type Clock } from "../../domain/calendar.ts";
import { applyFeedPageDefaults, parseFeedQuery, serializeFeedQuery } from "../../domain/feed-query.ts";
import { performanceFeedQuery } from "../../domain/feed-performance-summary.ts";
import { feedPerformanceSchema } from "../../domain/match-feed.ts";
import { readPublicMatchFeedSummary } from "../matches/public-feed.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";

/** Validate the ordinary page/API summaries before the demo server opens.
 * One captured clock keeps later preparation from invalidating earlier fills. */
export async function warmDemoFeedSummaries(clock: Clock, read: typeof readPublicMatchFeedSummary = readPublicMatchFeedSummary): Promise<void> {
  const asOf = clock.now(), today = getReportingDate(asOf), warmClock = { now: () => asOf };
  const api = new URLSearchParams();
  const query = parseFeedQuery(api, { today, asOf, providerOdds: publicOddsEnabled() });
  const page = serializeFeedQuery(performanceFeedQuery(applyFeedPageDefaults(query, api, today)), today);
  for (const parameters of [page, api]) {
    const result = await read(parameters, { locale: query.locale }, warmClock);
    const performance = feedPerformanceSchema.safeParse(result.performance);
    if (!performance.success || performance.data.total !== result.total) throw new Error("The validated default match summary is not ready.");
  }
}
