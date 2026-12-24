import "server-only";
import { permanentRedirect } from "next/navigation";
import { addReportingDays, type ReportingDate } from "../../domain/calendar.ts";
import { feedDefaults } from "../../domain/feed-query.ts";
import { feedHref, homeHref, informationHref, performanceHref } from "../../domain/navigation.ts";
import type { TextKey } from "../../i18n/messages.ts";

/** Root and locale entry points share the Slips feed while retaining explicitly supplied query parameters. */
export function redirectHomeQuery(locale: string, query: Readonly<Record<string, string | string[] | undefined>>): never {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) parameters.append(key, item);
  permanentRedirect(`${homeHref(locale)}${parameters.size ? `?${parameters}` : ""}`);
}

/** Without Goal Hint publications, nearby archive links keep the related dates and help easy to reach. */
export function homeBrowseLinks(result: Readonly<{ day: ReportingDate; slips: readonly unknown[] }>, locale: string): ReadonlyArray<readonly [string, TextKey]> {
  if (result.slips.length > 0) return [];
  const day = (offset: number) => feedHref({ date: addReportingDays(result.day, offset), status: feedDefaults.today.status }, locale);
  return [[day(-1), "feed.date.yesterday"], [day(0), "feed.date.today"], [day(1), "feed.date.tomorrow"],
    [informationHref("help", locale), "navigation.help"], [performanceHref(locale), "performance.title"]];
}
