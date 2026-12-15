import "server-only";

import { DatabaseOperationError, disconnectDatabase, getDatabase } from "../server/database/client.ts";
import { createFootballFixtureDataRetention, createHistoricalPayloadRetention, createPredictionRefreshOperationalRetention } from "../server/football/history-retention.ts";

const args = process.argv.slice(2);
const fixturesOnly = args.length === 1 && args[0] === "--fixtures-only";
if (args.length > 0 && !fixturesOnly) throw new Error("Unknown football history retention option.");

const controller = new AbortController();
const retryableDatabaseErrors = new Set(["unavailable", "lock-timeout", "conflict"]);
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

async function retryTransientDatabaseOperation<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof DatabaseOperationError) || !retryableDatabaseErrors.has(error.code) || attempt >= 5) {
        throw error;
      }
      const delay = 1_000 * 2 ** attempt;
      console.error(JSON.stringify({ event: "football-history-retention-retry", attempt: attempt + 1, delay, reason: error.code }));
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

try {
  const database = getDatabase();
  const reconcile = createFootballFixtureDataRetention(database);
  const reconcilePayloads = createHistoricalPayloadRetention(database);
  const reconcileRefreshData = createPredictionRefreshOperationalRetention(database);
  while (!controller.signal.aborted) {
    const clock = (await retryTransientDatabaseOperation(() =>
      database.query((client) => client.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)))[0];
    if (!clock || !(clock.at instanceof Date) || !Number.isFinite(clock.at.getTime())) {
      throw new Error("Could not read the database clock for football history retention.");
    }
    const result = await retryTransientDatabaseOperation(() => reconcile(clock.at.getTime()));
    if (!fixturesOnly || result.deletedFixtures > 0) {
      console.log(JSON.stringify({ at: clock.at.toISOString(), event: "football-history-retention", ...result }));
    }
    if (result.complete) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!fixturesOnly) {
    while (!controller.signal.aborted) {
      const clock = (await retryTransientDatabaseOperation(() =>
        database.query((client) => client.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`)))[0];
      if (!clock || !(clock.at instanceof Date) || !Number.isFinite(clock.at.getTime())) {
        throw new Error("Could not read the database clock for historical payload retention.");
      }
      const result = await retryTransientDatabaseOperation(() => reconcilePayloads());
      console.log(JSON.stringify({ at: clock.at.toISOString(), event: "football-payload-retention", ...result }));
      if (result.complete) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    while (!controller.signal.aborted) {
      const result = await retryTransientDatabaseOperation(() => reconcileRefreshData());
      console.log(JSON.stringify({ at: new Date().toISOString(), event: "prediction-refresh-operational-retention", ...result }));
      if (result.complete) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  if (controller.signal.aborted) {
    console.error("Football history retention stopped between committed batches; the next run will resume.");
    process.exitCode = 1;
  }
} finally {
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  await disconnectDatabase();
}
