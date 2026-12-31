import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { defaultSlipAi, maxCharge } from "../src/domain/slip-ai.ts";
import { aiRevision, aiUsage, canUseAdvice, pendingBilling, reconcileBilling, reserveReview, settleReview } from "../src/server/slips/ai-ledger.ts";
import { defaultWorkerSettings } from "../src/domain/worker-settings.ts";
import { readWorkerSettings, lockAllocation, capacityLedger, capacityFor } from "../src/server/slips/worker-settings.ts";
import { outcomeByKey } from "../src/domain/bookmaker-availability.ts";
import { checkpointDiscovery, readAvailability } from "../src/server/slips/availability-store.ts";
import { ProviderStop } from "../src/server/slips/automatic-provider.ts";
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
  // Exercise the restricted production worker grants, including cold lease creation.
  for (const [table,columns] of [["AutomaticBudget","pauseUntil"],
    ["BookmakerAvailability","reason,eventKey,outcomeKey,price,checkedAt,expiresAt,status"]]) {
    const grant = instance.databaseName + "." + table;
    await root.query("REVOKE UPDATE ON " + grant + " FROM 'paid_application'@'127.0.0.1'");
    await root.query("GRANT UPDATE (" + columns + ") ON " + grant + " TO 'paid_application'@'127.0.0.1'");
  }
  await root.query("DELETE FROM AutomaticBudget WHERE month='leases'");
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
  const retry = async (fixture, call, time) => checkpointDiscovery(database, day, target, [fixture], call, false, () => time);
  const missing = { ...match, fixtureId: editorialFixtureId(2) };
  let attempts = 0;
  const timeout = async () => { attempts++; throw new ProviderStop("timeout"); };
  await assert.rejects(retry(missing, timeout, now), error => error.reason === "timeout");
  await retry(missing, timeout, now + 1);
  assert.equal(attempts, 1);
  const status = async () => (await root.query("SELECT status,price FROM BookmakerAvailability WHERE fixtureId=?", [missing.fixtureId]))[0];
  assert.equal((await status()).status, "unverified");
  const unsupported = async () => {
    attempts++;
    return { results: [{ has_more: false, events: [{ ...missing, live: false, bookable: true, event_id: "absent",
      kickoff: new Date(match.kickoffAt).toISOString(), markets_complete: true, markets: [] }] }] };
  };
  await retry(missing, unsupported, now + 300001);
  assert.equal((await status()).status, "unsupported");
  await retry(missing, timeout, now + 700000);
  assert.equal(attempts, 2);
  assert.equal((await status()).price, null);
  let clock = now;
  const delayed = { ...match, fixtureId: editorialFixtureId(3) };
  await assert.rejects(checkpointDiscovery(database, day, target, [delayed], async () => {
    clock += 300001;
    return unsupported();
  }, false, () => clock), error => error.reason === "inconclusive");
  assert.equal((await root.query("SELECT * FROM BookmakerAvailability WHERE fixtureId=?", [delayed.fixtureId])).length, 0);
  await root.query("UPDATE BookmakerDefault SET enabled = FALSE WHERE country = 'UG'");
  assert.equal((await lookup("UG")).byFixture.size, 0);
  assert.equal(count, 1);

  await root.query(await readFile(new URL("../prisma/migrations/20261230160000_worker_settings/migration.sql", import.meta.url), "utf8"));
  await root.query(`CREATE TABLE DailySlipPublication (id CHAR(64) PRIMARY KEY, eatDate DATE, oddsBand VARCHAR(16));
    CREATE TABLE PublishedSlip (id CHAR(64) PRIMARY KEY, publicationId CHAR(64));
    INSERT INTO DailySlipPublication VALUES ('p','2026-12-27','1.5-5');
    INSERT INTO PublishedSlip VALUES ('s1','p'),('s2','p'),('s3','p')`);
  for (const table of ["WorkerSettingsRevision", "AutomaticBooking", "DailySlipPublication", "PublishedSlip"])
    await root.query("GRANT SELECT, INSERT ON " + instance.databaseName + "." + table + " TO 'paid_application'@'127.0.0.1'");
  assert.equal((await database.query(readWorkerSettings)).revision, 0);
  await root.query("GRANT SELECT, UPDATE ON " + instance.databaseName + ".WorkerSettingsLock TO 'paid_application'@'127.0.0.1'");
  await root.query("GRANT INSERT ON " + instance.databaseName + ".BookmakerObservation TO 'paid_application'@'127.0.0.1'");
  process.env.GOAL_HINT_WORKER_SETTINGS = "true";
  process.env.GOAL_HINT_COUNTRY_PRICING = "true";
  t.after(() => {
    delete process.env.GOAL_HINT_WORKER_SETTINGS;
    delete process.env.GOAL_HINT_COUNTRY_PRICING;
  });
  await root.query("UPDATE BookmakerDefault SET enabled=TRUE, updatedAt='2026-12-26 20:00:00' WHERE country='UG'");
  const [active] = await database.query(tx => bookingTargets(tx));
  const refresh = (action, delta) => checkpointDiscovery(database, day, active, [match], action, false, () => now + delta,
    false, { runId: "refresh", refresh: true });
  await refresh(provider, 0);
  assert.equal((await lookup("UG", match, now)).byFixture.get(match.fixtureId)[key].price, "2.15");
  await assert.rejects(refresh(timeout, 1), error => error.reason === "timeout");
  assert.equal((await lookup("UG", match, now + 1)).byFixture.get(match.fixtureId)[key].price, "2.15");
  await refresh(unsupported, 2);
  assert.equal((await lookup("UG", match, now + 2)).byFixture.get(match.fixtureId)[key].status, "unsupported");
  assert.equal((await root.query("SELECT id FROM BookmakerObservation WHERE runId='refresh'")).length, 3);
  await root.query("UPDATE BookmakerDefault SET updatedAt='2026-12-26 21:15:01' WHERE country='UG'");
  assert.equal((await lookup("UG", match, now + 1001)).byFixture.size, 0);
  await refresh(provider, 1002);
  assert.equal((await lookup("UG", match, now + 1003)).byFixture.size, 0);
  const settings = { ...defaultWorkerSettings, daily: 5 };
  await root.query("INSERT INTO WorkerSettingsRevision (actor,settings) VALUES (?,?)", ["test", JSON.stringify(settings)]);
  assert.deepEqual(await database.query(readWorkerSettings), { revision: 1, settings });
  const insert = (tx, id, state, slipId, targetId) => tx.$executeRaw`INSERT INTO AutomaticBooking
    (id,footballDay,country,oddsBand,targetId,state,createdAt,slipId,seal,runId)
    VALUES (${id},${day},'UG','1.5-5',${targetId},${state},UTC_TIMESTAMP(),${slipId},'test','run')`;
  await database.query(tx => insert(tx, "a", "published", "s1", 1));
  await database.query(tx => insert(tx, "b", "pending", null, 1));
  const reserve = (id, targetId) => database.transaction(async tx => {
    await lockAllocation(tx);
    const ledger = await capacityLedger(tx, new Date(day));
    if (!capacityFor(settings, ledger, "1.5-5", "UG", "run").remaining) return 0;
    await delay(20);
    return insert(tx, id, "reserved", null, targetId);
  }, { isolationLevel: "ReadCommitted" });
  assert.deepEqual((await Promise.all([reserve("c", 1), reserve("d", 2)])).sort(), [0,1]);
  assert.equal(await reserve("e", 2), 0);
  assert.equal((await database.query(tx => capacityLedger(tx, new Date(day)))).length, 5);
  assert.equal((await database.query(tx => capacityLedger(tx, new Date("2026-12-28")))).length, 0);
  await root.query(await readFile(new URL("../prisma/migrations/20261230163000_slip_ai/migration.sql", import.meta.url), "utf8"));
  for (const table of ["SlipAiRevision", "SlipAiRequest"])
    await root.query("GRANT SELECT, INSERT, UPDATE ON " + instance.databaseName + "." + table + " TO 'paid_application'@'127.0.0.1'");
  assert.equal((await database.query(tx => aiRevision(tx))).settings.enabled, false);
  const ai = { ...defaultSlipAi, enabled: true, concurrency: 2, daily: 1, maxInput: 48000 };
  assert.ok(maxCharge(ai) > 5_000_000 && maxCharge(ai) < 10_000_000);
  const save = value => root.query("INSERT INTO SlipAiRevision (actor,settings) VALUES ('test',?)",[JSON.stringify(value)]);
  await save(ai);
  const request = (id, country = "UG", revision = 1) => reserveReview(database,
    { id, country, revision, snapshot: "scope", stage: "both", deadline: Date.now() + 20000 });
  const pair = await Promise.all([request("ug"), request("ke","KE")]);
  assert.deepEqual(pair.map(p => p.kind).sort(), ["budget","reserved"]);
  const winner = pair[0].kind === "reserved" ? "ug" : "ke";
  const usage = () => database.query(tx => aiUsage(tx, ai.timezone));
  assert.equal((await usage()).held, maxCharge(ai));
  const result = { rank: [1], slips: [] };
  await settleReview(database,winner,ai,"accepted",{ input: 120, output: 20, cached: 10, write: 10, reasoning: 8 },result);
  assert.equal((await usage()).held, 0);
  assert.equal((await usage()).daily, 21350);
  assert.equal((await request(winner,winner.toUpperCase())).kind, "cached");
  await save({ ...ai, enabled: false });
  assert.equal((await request("stale")).kind, "disabled");
  await save({ ...ai, monthly: 0, daily: null });
  assert.equal((await request("monthly","UG",3)).kind, "budget");
  await save({ ...ai, daily: null, countries: { UG: { daily: 0 } } });
  assert.equal((await request("country","UG",4)).kind, "budget");
  assert.equal((await request("other","KE",4)).kind, "reserved");
  await settleReview(database,"other",ai,"timeout");
  assert.equal((await usage()).held,maxCharge(ai));
  assert.equal((await database.query(pendingBilling))[0].id,"other");
  await root.query("CREATE TABLE IF NOT EXISTS OwnerAuditEvent(id BIGINT AUTO_INCREMENT PRIMARY KEY,at DATETIME(3),actor VARCHAR(64),action VARCHAR(48),accountId CHAR(36),targetType VARCHAR(32),targetId VARCHAR(64),details JSON)");
  await root.query("GRANT SELECT, INSERT ON " + instance.databaseName + ".OwnerAuditEvent TO 'paid_application'@'127.0.0.1'");
  const reconcile = () => database.transaction(tx => reconcileBilling(tx,"owner",{id:"other",reference:"receipt-1",
    usage: {input:120,cached:10,write:10,output:20,reasoning:8} }),{isolationLevel:"ReadCommitted"});
  assert.deepEqual((await Promise.all([reconcile(),reconcile()])).sort(),[false,true]);
  assert.equal((await usage()).held,0);
  assert.equal((await usage()).daily,42700);
  assert.equal((await database.query(pendingBilling)).length,0);
  await save({ ...ai, mode: "assist", model: "gpt-6-sol", effort: "high", daily: null });
  assert.equal(await database.query(tx => canUseAdvice(tx,5,"UG")),true);
  const live = await request("blocked","UG",5);
  assert.equal(live.settings.effort,"high");
  await settleReview(database,"blocked",live.settings,"authentication");
  assert.equal((await request("break","UG",5)).kind,"circuit");
  await save({ ...ai, enabled:false });
  assert.equal(await database.query(tx => canUseAdvice(tx,5,"UG")),false);
  assert.equal(await database.query(tx => canUseAdvice(tx,6,"UG")),false);
});
