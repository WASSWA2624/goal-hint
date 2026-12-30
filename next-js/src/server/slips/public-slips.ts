import "server-only";
import { countryPricingEnabled } from "../risk/rollout.ts";

import type { Clock } from "../../domain/calendar.ts";
import { buildSlips, generatedSlipCriteria, type SlipCriteria } from "../../domain/slip-builder.ts";
import { getRuntimePolicy } from "../config/runtime-policy.ts";
import { getDatabase, type DatabaseRuntime } from "../database/client.ts";
import { createMysqlPublicSearchLimiter } from "../matches/search-limit.ts";
import { publicOddsEnabled } from "../odds/public-odds-policy.ts";
import { createSlipBuildService, type SlipJointModelBinding } from "./slip-service.ts";
import { boundJointSlipModel } from "./joint-model.ts";
import { createStoredSlipCohort, currentSlipFixtures } from "./slip-cohort.ts";

/** One bounded stored snapshot uses the match feed's exact scope, filters, order and public projections.
 * Database initialization stays lazy while the public odds feature is disabled. */
export function createStoredSlipBuild({ database, competitionIds, consume, jointModel = null, oddsEnabled = publicOddsEnabled }: Readonly<{
  database: () => DatabaseRuntime; competitionIds: () => readonly number[]; consume?: () => Promise<void>;
  jointModel?: SlipJointModelBinding | (() => SlipJointModelBinding | null) | null;
  oddsEnabled?: () => boolean;
}>) {
  return function readStoredSlipBuild(criteria: SlipCriteria, clock?: Clock, locale = "en", build: typeof buildSlips = buildSlips, viewerCountry: string | null = null) {
    if (build === buildSlips && countryPricingEnabled()) criteria = { ...criteria, availability: "supported" };
    const providerOdds = oddsEnabled();
    return createSlipBuildService({ riskDatabase: database, ...(clock ? { clock } : {}), ...(build !== buildSlips ? { build } : {
      recheck: (slips, asOf) => currentSlipFixtures(database(), slips, asOf,
        criteria.availability ? { state: criteria.availability, country: viewerCountry } : undefined),
    }), jointModel, providerOdds,
      readCohort: createStoredSlipCohort({ database, competitionIds, providerOdds, viewerCountry }),
      consume: consume ?? (() => createMysqlPublicSearchLimiter(database()).consume()),
    }).query(build === buildSlips ? generatedSlipCriteria(criteria) : criteria, locale);
  };
}

export const readPublicSlipBuild = createStoredSlipBuild({ database: getDatabase,
  competitionIds: () => getRuntimePolicy().choices.competitionIds ?? [], jointModel: boundJointSlipModel });
