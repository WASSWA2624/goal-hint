import "server-only";

import { prefersWonFirst } from "../../domain/paywall.ts";
import { timedRequestPhase } from "../http/request-timing.ts";
import { privateMatchHeaders } from "../matches/public-http.ts";
import { viewerContentAccessFromRequest } from "../members/viewer-access.ts";
import { BestSlipsQueryError, parseBestSlipsQuery, parseBestSlipsWindow } from "../../domain/best-slips-query.ts";
import { getReportingDate, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { matchFeedRules } from "../../domain/match-feed-rules.ts";
import { readBestSlipsBrowseSnapshot, readBestSlipsBrowseWindowSnapshot } from "./best-slips-browse.ts";
import { gateBestSlips } from "./slip-preview.ts";
import { allBookingScopes } from "../../domain/bookmaker-availability.ts";

export function createBestSlipsHandler({ snapshot = readBestSlipsBrowseSnapshot, windowSnapshot = readBestSlipsBrowseWindowSnapshot,
  access = viewerContentAccessFromRequest, now = Date.now } = {}) {
  return async (request: Request) => {
    try {
      const parameters = new URL(request.url).searchParams;
      const query = parseBestSlipsQuery(parameters, getReportingDate(utcInstantFromEpochMilliseconds(now())), "all");
      const through = parameters.getAll("through"), known = parameters.getAll("knownVersion");
      if (through.length > 1 || known.length > 1 || known.length && !through.length) throw new BestSlipsQueryError("invalid-query");
      const window = through.length ? parseBestSlipsWindow(query, through[0]!, known[0]) : undefined;
      const readAccess = () => timedRequestPhase("access", () => access(request));
      let viewer = await readAccess();
      const unavailable = () => Response.json({ error: "unavailable" }, { status: 503, headers: privateMatchHeaders });
      for (let attempt = 0; attempt < 2; attempt++) {
        const publicPreviews = allBookingScopes(viewer);
        const wonFirst = viewer.signedIn && prefersWonFirst(viewer), country = viewer.country;
        const result = window ? await windowSnapshot(query, window, wonFirst, country, publicPreviews)
          : { pages: [await snapshot(query, "en", wonFirst, country, publicPreviews)], reusedPrefix: false };
        if (result.pages.some(page => page.state === "data-unavailable")) return unavailable();
        viewer = await readAccess();
        // If access changed, page membership must be read with the new viewer's ordering.
        if (country !== viewer.country || wonFirst !== (viewer.signedIn && prefersWonFirst(viewer))
          || publicPreviews !== allBookingScopes(viewer)) continue;
        const pages = result.pages.map(page => gateBestSlips(page, viewer));
        if (!window) return Response.json(pages[0], { headers: privateMatchHeaders });
        const json = JSON.stringify({ ...result, pages });
        if (Buffer.byteLength(json, "utf8") > matchFeedRules.maximumResponseBytes) return unavailable();
        return new Response(json, { headers: { ...privateMatchHeaders, "content-type": "application/json; charset=utf-8" } });
      }
      return unavailable();
    } catch (error) {
      if (error instanceof BestSlipsQueryError) return Response.json({ error: error.code }, { status: 400, headers: privateMatchHeaders });
      return Response.json({ error: "unavailable" }, { status: 503, headers: privateMatchHeaders });
    }
  };
}
