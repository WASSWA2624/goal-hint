import "server-only";

import type { BestSlipOddsBand } from "../../domain/best-slip-odds-bands.ts";
import type { ReportingDate } from "../../domain/calendar.ts";
import type { DatabaseRuntime } from "../database/client.ts";

export async function recordScheduledBandRun(database: DatabaseRuntime, slotAt: number, outcome: Readonly<{
  day: ReportingDate; band: BestSlipOddsBand; reason: string; eligibleFixtures: number; exactOffers: number;
  published: number; searchLimited: boolean;
}>) {
  const { day, band, reason, eligibleFixtures, exactOffers, published, searchLimited } = outcome;
  await database.transaction(tx => tx.$executeRaw`
    INSERT INTO DailyBestSlipBandRun (eatDate, oddsBand, slotAt, checkedAt, reason, eligibleFixtures, exactOffers, published, searchLimited)
    VALUES (${new Date(`${day}T00:00:00Z`)}, ${band}, ${new Date(slotAt)}, UTC_TIMESTAMP(3), ${reason}, ${eligibleFixtures}, ${exactOffers}, ${published}, ${searchLimited})
    ON DUPLICATE KEY UPDATE
      reason = IF(published > 0, reason, VALUES(reason)),
      eligibleFixtures = GREATEST(eligibleFixtures, VALUES(eligibleFixtures)),
      exactOffers = GREATEST(exactOffers, VALUES(exactOffers)),
      searchLimited = searchLimited OR VALUES(searchLimited),
      published = GREATEST(published, VALUES(published)), checkedAt = UTC_TIMESTAMP(3)`);
}
