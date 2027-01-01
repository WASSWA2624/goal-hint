import "server-only";

import type { Clock } from "../../domain/calendar.ts";
import { getDatabase } from "../database/client.ts";
import { createMysqlPublicResponseCache } from "../cache/mysql-public-cache.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { createMatchDetailService } from "./detail-service.ts";

/** API and Server Components share stored reads, permission checks and cache. */
export function readPublicMatchDetail(id: string, parameters = new URLSearchParams(), clock?: Clock, viewerCountry?: string | null) {
  const database = getDatabase();
  const providerOdds = publicOddsEnabled();
  return createMatchDetailService({ database, ...(viewerCountry ? { viewerCountry } : { cache: createMysqlPublicResponseCache(database) }), providerOdds, allowInPlayOdds: providerOdds,
    ...(clock ? { clock } : {}) }).query(id, parameters);
}
