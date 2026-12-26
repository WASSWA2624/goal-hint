import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { outcomeByKey } from "../src/domain/bookmaker-availability.ts";
import { checkpointDiscovery, readAvailability } from "../src/server/slips/availability-store.ts";
import { bookingTargets } from "../src/server/slips/bookmaker-targets.ts";
import { providerMarket } from "../src/server/slips/manage-bet-codes.ts";
import { editorialFixtureId } from "./helpers/best-slip-publication-fixtures.mjs";
import { MysqlServerUnavailableError } from "./helpers/mysql-instance.mjs";
import { paidDatabase } from "./helpers/paid-database.mjs";

test("isolated MySQL combines discovery, preserves old slots and scopes warmed prices", { timeout: 180000 }, async t => {
  let f;
  try { f = await paidDatabase(); }
  catch (error) { if (!(error instanceof MysqlServerUnavailableError)) throw error; t.skip(error.message); return; }
  t.after(() => f.close());
  const { root, database, instance } = f;
  await root.query(`CREATE TABLE DailyBestSlipAppendBatch (
      publicationId CHAR(64) NOT NULL, hourAt DATETIME(3) NOT NULL,
      UNIQUE INDEX DailyBestSlipAppendBatch_publicationId_hourAt_key(publicationId,hourAt));
    INSERT INTO DailyBestSlipAppendBatch VALUES ('old','2026-12-25 21:00:00');
    CREATE TABLE Bookmaker (
      id CHAR(36) PRIMARY KEY, name VARCHAR(100) NOT NULL, shortName VARCHAR(32) NULL,
      logoKey VARCHAR(48) NULL UNIQUE, manageBetCodesKey VARCHAR(64) NULL UNIQUE,
      active BOOLEAN NOT NULL DEFAULT TRUE, createdAt DATETIME(3) NOT NULL, updatedAt DATETIME(3) NOT NULL
    );`);
  await root.query(await readFile(new URL("../prisma/migrations/20261226110000_bookmaker_availability/migration.sql", import.meta.url), "utf8"));
  await root.query(await readFile(new URL("../prisma/migrations/20261226120000_global_betpawa_registry/migration.sql", import.meta.url), "utf8"));
  for (const table of ["Bookmaker", "BookmakerDefault", "BookmakerVerification", "BookmakerAvailability", "BookmakerDiscoveryLease", "AutomaticBudget"])
    await root.query("GRANT SELECT, INSERT, UPDATE, DELETE ON " + instance.databaseName + "." + table + " TO 'paid_application'@'127.0.0.1'");
  assert.equal((await root.query("SELECT chunkId FROM DailyBestSlipAppendBatch"))[0].chunkId, "");
  const [target] = await database.query(tx => bookingTargets(tx));
  assert.equal(target.country, "UG");
  assert.equal(target.providerKey, "betpawa");
  assert.equal(target.legLimit, 50);
  assert.equal(target.evidence, "34fc33d60fb83b9aef5e36600812a5a5282f606c9dd6a37ec95bccc3f1a73ca5");
  const day = "2026-12-27", now = Date.parse("2026-12-26T21:15:00Z");
  const [key, item] = [...outcomeByKey].find(([, value]) => value.outcome === "home-win");
  const market = providerMarket(item.marketFamily, item.outcome);
  const match = { fixtureId: editorialFixtureId(1), home: "Test Home", away: "Test Away", league: "Test",
    kickoffAt: Date.parse(day + "T11:00:00Z"), keys: [key], priority: new Set() };
  let count = 0;
  const provider = async action => {
    assert.equal(action, "discovery");
    count++;
    await delay(50);
    return { results: [{ has_more: false, events: [{ ...match, live: false, bookable: true, event_id: "fixture",
      kickoff: new Date(match.kickoffAt).toISOString(), markets: [{ sport: "football", period: "full", stat: "goals",
        kind: "result_3way", subject: "any", key: market.key, canonical: true, outcomes: [
          { canonical_outcome: market.outcome, available: true, key: "choice", odds: "2.15" }] }] }] }] };
  };
  const run = () => checkpointDiscovery(database, day, target, [match], provider, false, () => now);
  await Promise.all([run(), run()]);
  await run();
  const lookup = (country, fixture = match, at = now) => database.query(tx => readAvailability(tx, [fixture], country, at));
  assert.equal((await lookup("UG")).byFixture.get(match.fixtureId)[key].price, "2.15");
  assert.equal((await lookup("KE")).byFixture.size, 0);
  assert.equal((await lookup("UG", { ...match, kickoffAt: match.kickoffAt + 1 })).byFixture.size, 0);
  assert.equal((await lookup("UG", match, match.kickoffAt)).byFixture.size, 0);
  await root.query("UPDATE BookmakerDefault SET enabled = FALSE WHERE country = 'UG'");
  assert.equal((await lookup("UG")).byFixture.size, 0);
  assert.equal(count, 1);
});
