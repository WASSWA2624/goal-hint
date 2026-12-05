import "server-only";

import { playedFinalFixtureStatuses } from "../../domain/market-settlement.ts";
import { Prisma } from "../generated/prisma/client.ts";
import type { feedSql } from "./feed-read.ts";
import { readPricedForecastFallbacks } from "./priced-forecast-fallback.ts";

/** Count the same price-backed selections as the cards across the whole requested cohort. */
export async function readFeedPricedFallbackCount(tx: Prisma.TransactionClient, sql: ReturnType<typeof feedSql>, asOf: number) {
  type Candidate = { id: string; kickoff: Date };
  const at = new Date(asOf), batchSize = 100;
  let after: Candidate | undefined, count = 0;
  for (;;) {
    const candidates: Candidate[] = await tx.$queryRaw(Prisma.sql`SELECT STRAIGHT_JOIN f.id,f.kickoff
      ${sql.countJoins} ${sql.searchJoin} WHERE ${sql.where} AND f.kickoff IS NOT NULL AND rp.id IS NOT NULL AND (
        (c.state='open' AND f.status='scheduled' AND c.currentSetId IS NOT NULL AND c.cutoffAt>${at}
          AND EXISTS (SELECT 1 FROM FixtureOddsState receipt WHERE receipt.fixtureId=f.id AND receipt.withdrawnAt IS NULL))
        OR (c.lockedSetId IS NOT NULL AND (
          (c.state='closed' AND f.status IN (${Prisma.join(["scheduled", "live", ...playedFinalFixtureStatuses])}))
          OR (c.state='void' AND c.voidReason='fixture-abandoned' AND f.status='abandoned'))
          AND EXISTS (SELECT 1 FROM ProviderOddsSnapshot quote WHERE quote.fixtureId=f.id AND quote.retainUntil>=${at}))
      ) ${after ? Prisma.sql`AND (f.kickoff>${after.kickoff} OR (f.kickoff=${after.kickoff} AND f.id>${after.id}))` : Prisma.empty}
      ORDER BY f.kickoff,f.id LIMIT ${batchSize}`);
    if (candidates.length) count += (await readPricedForecastFallbacks(tx, candidates.map(({ id }) => id), asOf, true)).size;
    if (candidates.length < batchSize) return count;
    after = candidates.at(-1);
  }
}
