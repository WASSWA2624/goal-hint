import "server-only";

import { prefersWonFirst } from "../../domain/paywall.ts";
import type { BestSlipsResult } from "../../domain/best-slips.ts";
import { bestSlipsQueryRules, parseBestSlipsQuery, resolveBestSlipsDates, serializeBestSlipsQuery,
  type BestSlipsDates, type BestSlipsQuery, type BestSlipsWindow } from "../../domain/best-slips-query.ts";
import { addReportingDays, type ReportingDate, getReportingDate, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { isDevelopmentDemo } from "../../domain/development-demo.ts";
import { emptySlipBrowsePage } from "../../domain/slip-browse-window.ts";
import { getDatabase } from "../database/client.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import type { ViewerAccess } from "../members/viewer-access.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { gateBestSlips } from "./slip-preview.ts";
import { createPublishedSlips } from "./published-slips.ts";
import { allBookingScopes } from "../../domain/bookmaker-availability.ts";

type BestSlipsBrowseReader = (query: BestSlipsQuery, today: ReportingDate, locale: string, completedOnly: boolean, wonFirst?: boolean, country?: string | null, publicPreviews?: boolean) => Promise<BestSlipsResult>;
async function publishedBestSlips(query: BestSlipsQuery, today: ReportingDate, country?: string | null, publicPreviews = false) {
  const database = getDatabase();
  if (isDevelopmentDemo()) {
    const dates = resolveBestSlipsDates(query, today);
    const { ensureDemoSlipDates } = await import("../demo/slips-seed.ts");
    // Demo seeding has its own finite date bounds; future dates never create a publication.
    const from = dates.from ?? addReportingDays(today, 1 - bestSlipsQueryRules.scanDays), to = dates.to && dates.to < today ? dates.to : today;
    const days: string[] = [];
    for (let day = from; day <= to; day = addReportingDays(day, 1)) days.push(day);
    await ensureDemoSlipDates(database, days);
  }
  return createPublishedSlips(database, { viewerCountry: country ?? null, publicPreviews });
}
const readPublishedBestSlips: BestSlipsBrowseReader = async (query, today, _locale, completedOnly, wonFirst, country, publicPreviews) => {
  return (await publishedBestSlips(query, today, country, publicPreviews)).browse(query, today, completedOnly, wonFirst);
};

function withPublicationSummary(result: BestSlipsResult, dates: BestSlipsDates, day: ReportingDate, asOf: number): BestSlipsResult {
  const state = result.state === "generated" && dates.from === day && dates.to === day
    && (result.browse?.bandTotal ?? result.statistics?.total) === 0
    ? "awaiting-publication" : result.state;
  const displayedDates = result.browse?.query.period === "upcoming" ? { ...dates, from: result.browse.from } : dates;
  return { ...result, state, summary: { asOf: result.summary?.asOf ?? asOf, ...displayedDates, statistics: result.statistics ?? null } };
}

function createBestSlipsSnapshotReader({ read = readPublishedBestSlips, providerOdds, now = Date.now }: {
  read?: typeof readPublishedBestSlips; providerOdds?: boolean; now?: () => number;
} = {}) {
  return async (input: BestSlipsQuery, locale = "en", wonFirst?: boolean, country?: string | null, publicPreviews = false): Promise<BestSlipsResult> => {
    const asOf = now(), day = getReportingDate(utcInstantFromEpochMilliseconds(asOf));
    const query = parseBestSlipsQuery(serializeBestSlipsQuery(input), day), dates = resolveBestSlipsDates(query, day);
    if (!(providerOdds ?? publicOddsEnabled())) return emptySlipBrowsePage(day, query, "odds-unavailable");
    try {
      // The browse reader aggregates the entire selected period before outcome
      // filtering and pagination. Reuse that snapshot for both list and summary.
      const result = await timedRequestPhase("archive", () => read(query, day, locale, false, wonFirst, country, publicPreviews));
      return withPublicationSummary(result, dates, day, asOf);
    }
    catch { return emptySlipBrowsePage(day, query, "data-unavailable"); }
  };
}

/** Server-only publication snapshot. Check access immediately before returning a viewer projection. */
export const readBestSlipsBrowseSnapshot = createBestSlipsSnapshotReader();

/** One audited snapshot for consecutively displayed pages. Gate all pages with the final viewer. */
export async function readBestSlipsBrowseWindowSnapshot(input: BestSlipsQuery, window: BestSlipsWindow, wonFirst?: boolean, country?: string | null, publicPreviews = false) {
  const asOf = Date.now(), day = getReportingDate(utcInstantFromEpochMilliseconds(asOf));
  const query = parseBestSlipsQuery(serializeBestSlipsQuery(input), day), dates = resolveBestSlipsDates(query, day);
  if (!publicOddsEnabled()) return { pages: [emptySlipBrowsePage(day, query, "odds-unavailable")], reusedPrefix: false };
  const result = await timedRequestPhase("archive", async () =>
    (await publishedBestSlips(query, day, country, publicPreviews)).browseWindow(query, day, false, window, wonFirst));
  return { ...result, pages: result.pages.map(page => withPublicationSummary(page, dates, day, asOf)) };
}

export function createBestSlipsBrowseService(options?: Parameters<typeof createBestSlipsSnapshotReader>[0]) {
  const snapshot = createBestSlipsSnapshotReader(options);
  return async (access: ViewerAccess, input: BestSlipsQuery, locale?: string): Promise<BestSlipsResult> => {
    if (input.bookmakers?.length && access.tier !== "full") {
      const today = getReportingDate(utcInstantFromEpochMilliseconds(options?.now?.() ?? Date.now()));
      return gateBestSlips({ ...emptySlipBrowsePage(today, input, "odds-unavailable"), state: "generated",
        statistics: { total: 0, won: 0, lost: 0, pending: 0, void: 0, cancelled: 0 } }, access);
    }
    return gateBestSlips(await snapshot(input, locale, access.signedIn && prefersWonFirst(access), access.country,
      allBookingScopes(access)), access);
  };
}

export const readBestSlipsBrowse = createBestSlipsBrowseService();
