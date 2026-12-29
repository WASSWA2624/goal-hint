import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getReportingDate, getReportingDayBounds, addReportingDays, utcInstantFromEpochMilliseconds } from '../src/domain/calendar.ts';
import { defaultBestSlipsQuery } from '../src/domain/best-slips-query.ts';
import { bestSlipFixtureWindow, bestSlipPublicationHour } from '../src/domain/best-slip-publication-hour.ts';
import { createPublishedSlips, slipPublicationIdentity } from '../src/server/slips/published-slips.ts';
import { availabilityVersion, outcomeBySelection } from '../src/domain/bookmaker-availability.ts';
import { bookingRequest, claimIdentity } from '../src/server/slips/automatic-booking.ts';
import { evidenceSerialize } from '../src/server/evidence/evidence-input.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { liveRecord } from './helpers/live-refresh-fixtures.mjs';
import { MysqlServerUnavailableError } from './helpers/mysql-instance.mjs';
import { paidDatabase } from './helpers/paid-database.mjs';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const migration = name => readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');
test('MySQL keeps legacy links and atomically attaches verified country codes within the slot', { timeout: 180000 }, async t => {
  let f;
  try { f = await paidDatabase(); }
  catch (error) { if (!(error instanceof MysqlServerUnavailableError)) throw error; t.skip(error.message); return; }
  t.after(() => f.close());
  const { root, database } = f;
  await root.query(`CREATE TABLE FootballFixture (id CHAR(36) PRIMARY KEY, activeCycleId CHAR(36), status VARCHAR(32),
      regulationVerifiedAt DATETIME(3), regulationHome INT, regulationAway INT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE PredictionCycle (id CHAR(36) PRIMARY KEY, state VARCHAR(16)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE FixtureLifecycleState (fixtureId CHAR(36) PRIMARY KEY, issue VARCHAR(32)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE FixtureResultState (fixtureId CHAR(36) PRIMARY KEY, resultId CHAR(36)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE FixtureResult (id CHAR(36) PRIMARY KEY, status VARCHAR(32), regulationVerified BOOLEAN,
      observedAt DATETIME(3), regulationHome INT, regulationAway INT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE FixtureOddsState (fixtureId CHAR(36) PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
    CREATE TABLE PredictionSet (id CHAR(36) NOT NULL, cycleId CHAR(36) NOT NULL, fixtureId CHAR(36) NOT NULL,
      PRIMARY KEY(id), UNIQUE KEY(id,cycleId,fixtureId)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;`);
  for (const name of ['20261021110000_saved_slips','20261025113516_daily_slip_publications','20261028130000_daily_slip_capacity','20261029180000_shared_slips']) await root.query(await migration(name));
  // Read an epoch to keep the raw connector's host-local DATETIME decoding out of the EAT clock.
  const realAt = Number((await root.query('SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP(3))*1000 AS epoch'))[0].epoch);
  const day = getReportingDate(utcInstantFromEpochMilliseconds(realAt)), yesterday = addReportingDays(day,-1);
  const at = getReportingDayBounds(day).startInclusive + 35 * 60_000;
  const fixtureId = randomUUID(), cycleId = randomUUID(), revisionId = randomUUID(), accountId = randomUUID();
  await root.query('INSERT INTO FootballFixture(id) VALUES (?)', [fixtureId]);
  await root.query('INSERT INTO PredictionSet(id,cycleId,fixtureId) VALUES (?,?,?)', [revisionId,cycleId,fixtureId]);
  await database.query(tx => tx.memberAccount.create({data:{id:accountId,phone:'256700009111',passwordHash:'test-hash',phoneVerifiedAt:new Date(at),createdAt:new Date(at),lastSignInAt:new Date(at)}}));
  await database.query(tx => tx.slipConfiguration.create({data:{id:randomUUID(),accountId,name:'Keep this filter',nameKey:'keep this filter',parameters:'slips=10',createdAt:new Date(at),updatedAt:new Date(at)}}));
  const record = liveRecord(), legacyAt = Date.parse(`${yesterday}T01:00:00Z`);
  const slip = { id:'synthetic-editorial',totalOdds:'4.00',oddsBasis:'bookmaker',averageProbability:0.7,
    selections:[{fixtureId,kickoffAt:Date.parse(`${yesterday}T20:00:00Z`),homeTeam:record.homeTeam,awayTeam:record.awayTeam,competition:record.competition,
      family:'match-result',selection:'home-win',probability:0.7,odds:'4.00',oddsBasis:'bookmaker',forecast:{cycleId,revisionId,publishedAt:legacyAt-1000}}] };
  const model = {calibrationReference:'synthetic',correlationReference:'synthetic',validFrom:legacyAt-60000,validUntil:at+86400000};
  const body = {version:1,day:yesterday,publishedAt:legacyAt,model:{id:evidenceFingerprint(model),...model},criteria:'totalMin=4.50&totalMax=5.50&slips=100',count:1,searchLimited:false,partialCoverage:false};
  const parentId=slipPublicationIdentity(yesterday), snapshot={slip,estimatedProbability:0.7}, rowId=evidenceFingerprint({publicationId:parentId,rank:1,snapshot});
  await root.query("INSERT INTO DailySlipPublication(id,eatDate,publishedAt,modelId,bodyJson,integrity) VALUES (?,?,?,?,?,SHA2(CAST(JSON_EXTRACT(?,'$') AS CHAR),256))",[parentId,`${yesterday} 00:00:00`,new Date(legacyAt),body.model.id,JSON.stringify(body),JSON.stringify(body)]);
  await root.query("INSERT INTO PublishedSlip(id,publicationId,`rank`,snapshotJson,integrity) VALUES (?,?,1,?,SHA2(CAST(JSON_EXTRACT(?,'$') AS CHAR),256))",[rowId,parentId,JSON.stringify(snapshot),JSON.stringify(snapshot)]);
  await root.query('INSERT INTO PublishedSlipLeg(slipId,fixtureId,cycleId,revisionId) VALUES (?,?,?,?)',[rowId,fixtureId,cycleId,revisionId]);
  const savedId=randomUUID();
  await root.query('INSERT INTO SavedSlip(id,accountId,fingerprint,snapshotJson,createdAt) VALUES (?,?,?,?,?)',[savedId,accountId,'e'.repeat(64),JSON.stringify(slip),new Date(at)]);
  await root.query('INSERT INTO SavedSlipFixture(slipId,fixtureId) VALUES (?,?)',[savedId,fixtureId]);
  for (const [id,value] of [['a',slip],['b',{...slip,id:'personal-only'}]]) {
    const json=JSON.stringify(value);
    await root.query("INSERT INTO SharedSlip(id,ownerKey,fingerprint,snapshotJson,integrity,createdAt) VALUES (?,?,?,?,SHA2(CAST(JSON_EXTRACT(?,'$') AS CHAR),256),?)",[id.repeat(32),'c'.repeat(64),id.repeat(64),json,json,new Date(at)]);
  }
  const before=await root.query('SELECT bodyJson,integrity FROM DailySlipPublication');
  await root.query(await migration('20261103120000_transient_slips_and_odds_bands'));
  await root.query(await migration('20261104090000_six_best_slip_odds_bands'));
  await root.query(await migration('20261122180000_daily_best_slip_combinations'));
  await root.query(await migration('20261122190000_hourly_best_slip_appends'));
  await root.query(await migration('20261124120000_half_hour_best_slip_appends'));
  await root.query(await migration('20261126120000_operational_best_slip_windows'));
  await root.query(await migration('20261206120000_longer_automatic_slips'));
  // paidDatabase already adds the two TipsterProfile columns. Apply the remaining publisher controls and guards.
  const controls = await migration('20261218190000_canonical_slip_controls');
  await root.query(controls.replace(/ALTER TABLE `TipsterProfile`[^;]+;/u, ''));
  await root.query(await migration('20261225120000_manage_bet_codes_bookmakers'));
  await root.query(await migration('20261226110000_bookmaker_availability'));
  await root.query(await migration('20261226120000_global_betpawa_registry'));
  await root.query(await migration('20261229160000_selection_risk'));
  await root.query("GRANT SELECT ON goal_hint_test.RiskPolicyRevision TO 'paid_application'@'127.0.0.1'");
  await root.query("GRANT INSERT ON goal_hint_test.SelectionRiskAudit TO 'paid_application'@'127.0.0.1'");
  assert.deepEqual(await root.query('SELECT bodyJson,integrity FROM DailySlipPublication'),before);
  assert.equal((await root.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('SavedSlip','SavedSlipFixture')")).length,0);
  assert.equal(await database.query(tx=>tx.slipConfiguration.count()),1);
  const publicLinks=await root.query('SELECT id,snapshotJson FROM SharedSlip'); assert.equal(publicLinks.length,2);
  assert.equal(publicLinks[0].snapshotJson.id,slip.id);
  for (const table of ['DailySlipPublication','PublishedSlip','PublishedSlipLeg','DailyBestSlipCombination','DailyBestSlipAppendBatch','SharedSlip']) await root.query(`GRANT SELECT, INSERT ON goal_hint_test.${table} TO 'paid_application'@'127.0.0.1'`);
  for (const table of ['FootballFixture','FixtureOddsState','PredictionCycle','FixtureLifecycleState','FixtureResultState','FixtureResult'])
    await root.query(`GRANT SELECT ON goal_hint_test.${table} TO 'paid_application'@'127.0.0.1'`);
  await root.query("GRANT SELECT, INSERT, UPDATE ON goal_hint_test.DailyBestSlipBandRun TO 'paid_application'@'127.0.0.1'");
  // Keep the genuine transactions and role, with a deterministic database clock inside a :30 slot.
  let decisionAt = at;
  const clockedDatabase = { transaction: (run, options) => database.transaction(tx => run(new Proxy(tx, {
    get(target, key, receiver) {
      if (key === '$queryRaw') return (query, ...values) => Array.isArray(query) && query.join('').includes('UTC_TIMESTAMP(3) AS at')
        ? Promise.resolve([{ at: new Date(decisionAt) }]) : target.$queryRaw(query, ...values);
      return Reflect.get(target, key, receiver);
    },
  })), options) };
  const store=createPublishedSlips(clockedDatabase,{viewerCountry:'UG', bindForecasts:async(_tx,value)=>value, verifyOffers:async()=>true,
    resolveResults:async(_tx,selections)=>selections.map(selection=>({...selection,completed:true,status:'finished-regulation',regulationVerified:true,regulationHome:0,regulationAway:1}))});
  assert.equal((await store.day(yesterday)).slips[0].id,rowId); assert.deepEqual(await store.publishedBands(yesterday),['legacy']);
  await root.query("INSERT INTO PredictionCycle VALUES (?, 'open')", [cycleId]);
  const pendingStore = createPublishedSlips(clockedDatabase, { resolveResults: async () => [] });
  const todayQuery = { ...defaultBestSlipsQuery(), period: 'today', status: 'all' };
  assert.deepEqual((await pendingStore.browse(todayQuery, day)).slips.map(row => row.id), [rowId]);
  await root.query("UPDATE PredictionCycle SET state='closed' WHERE id=?", [cycleId]);
  await root.query("UPDATE FootballFixture SET activeCycleId=?,status='finished-regulation',regulationVerifiedAt=UTC_TIMESTAMP(3),regulationHome=0,regulationAway=1 WHERE id=?", [cycleId, fixtureId]);
  const resultId = randomUUID();
  await root.query("INSERT INTO FixtureResultState VALUES (?,?)", [fixtureId, resultId]);
  await root.query("INSERT INTO FixtureResult VALUES (?,'finished-regulation',1,UTC_TIMESTAMP(3),0,1)", [resultId]);
  assert.equal((await pendingStore.browse(todayQuery, day)).slips.length, 0);
  for(const table of ['DailySlipPublication','PublishedSlip','PublishedSlipLeg','SharedSlip']) await assert.rejects(root.query(`DELETE FROM ${table}`),/append-only|permanent/);

  const runId = randomUUID();
  const [bookmaker] = await root.query("SELECT id FROM Bookmaker WHERE manageBetCodesKey='betpawa' AND active=TRUE");
  assert.ok(bookmaker, 'The country default needs its registered global bookmaker.');
  const bookmakerId = bookmaker.id;
  const target = { id: 1, country: 'UG', name: 'BetPawa', providerKey: 'betpawa', legLimit: 50, bookmakerId, evidence: 'b'.repeat(64) };
  await root.query(`UPDATE BookmakerVerification SET verifiedAt=?,evidence=?,legLimit=50,active=TRUE
    WHERE country='UG' AND providerKey='betpawa'`, [new Date(at),target.evidence]);
  for (const table of ['Bookmaker','BookmakerDefault','BookmakerVerification','BookmakerAvailability','AutomaticPickClaim'])
    await root.query(`GRANT SELECT ON goal_hint_test.${table} TO 'paid_application'@'127.0.0.1'`);
  for (const table of ['AutomaticBooking','PublishedSlipBookmakerCode','AutomaticBudget'])
    await root.query(`GRANT SELECT, INSERT, UPDATE ON goal_hint_test.${table} TO 'paid_application'@'127.0.0.1'`);

  const current = { fixtureId: randomUUID(), cycleId: randomUUID(), revisionId: randomUUID() };
  await root.query('INSERT INTO FootballFixture(id) VALUES (?)', [current.fixtureId]);
  await root.query('INSERT INTO PredictionSet(id,cycleId,fixtureId) VALUES (?,?,?)', [current.revisionId,current.cycleId,current.fixtureId]);
  const kickoffAt = bestSlipFixtureWindow(day).startInclusive + 2 * 3_600_000;
  const scope = { target, day, band: '1.5-5', runId, staged: false };
  async function verified(selection, code) {
    const quote = { targetId: target.id, version: availabilityVersion, eventKey: 'native-event',
      outcomeKey: selection, checkedAt: decisionAt, expiresAt: kickoffAt, price: '4.00' };
    const market = outcomeBySelection.get('total-goals/' + selection);
    const base = pricedEditorialSelection(1, { kickoffAt, at: decisionAt, ...current, probability: 0.97 });
    const leg = { ...base, family: market.marketFamily, confidence: 75,
      offer: { ...base.offer, betId: market.binding.betId, betName: market.binding.betName, providerSelection: market.binding.label },
      selection, bookmaker: { id: target.id, name: target.name }, bookingQuote: quote };
    const value = { id: 'verified-' + selection, totalOdds: '4.00', averageProbability: 0.97, oddsBasis: 'bookmaker', selections: [leg] };
    const { id } = bookingRequest(scope, value), proposal = evidenceSerialize({ scope, slip: value });
    await root.query(`INSERT INTO BookmakerAvailability
      (footballDay,targetId,fixtureId,kickoff,version,marketKey,pickKey,status,reason,eventKey,outcomeKey,price,checkedAt,expiresAt)
      VALUES (?,1,?,?,?,?,?,'supported','exact',?,?,?, ?,?)`,
      [day,current.fixtureId,new Date(kickoffAt),availabilityVersion,market.marketKey,market.pickKey,quote.eventKey,quote.outcomeKey,quote.price,
        new Date(decisionAt),new Date(kickoffAt)]);
    await root.query(`INSERT INTO AutomaticBooking
      (id,footballDay,country,oddsBand,targetId,state,createdAt,verifiedAt,code,proposal,seal,runId)
      VALUES (?,?,'UG','1.5-5',1,'verified',?,?,?,?,?,?)`,
      [id,day,new Date(decisionAt),new Date(decisionAt),code,proposal,evidenceFingerprint({ id, proposal }),runId]);
    await root.query(`INSERT INTO AutomaticPickClaim
      (footballDay,country,oddsBand,fixtureId,kickoff,identity,bookingId) VALUES (?,'UG','1.5-5',?,?,?,?)`,
      [day,current.fixtureId,new Date(kickoffAt),claimIdentity(leg),id]);
    const slot = bestSlipPublicationHour(decisionAt);
    return { day, oddsBand: scope.band, hourAt: slot.hourAt, commitBefore: slot.nextAt, slip: value, partialCoverage: false,
      searchLimited: false, verifyPublicOdds: () => true, booking: { target, requestId: id, verifiedAt: decisionAt, staged: false, runId } };
  }
  const first = await verified('under-5.5','CODE-A'), second = await verified('under-6.5','CODE-B');
  await assert.rejects(() => store.append({ ...first, booking: undefined }));
  const raced = await Promise.all([store.append(first), store.append(first)]);
  assert.equal(raced.filter(({ status }) => status === 'published').length, 1, JSON.stringify(raced));
  const resumed = createPublishedSlips(clockedDatabase, { viewerCountry: 'UG' });
  assert.equal((await resumed.append(first)).status, 'already-published');
  assert.equal((await store.append(second)).status, 'published');
  const duplicate = band => root.query(`INSERT INTO AutomaticPickClaim
    (footballDay,country,oddsBand,fixtureId,kickoff,identity,bookingId)
    SELECT footballDay,country,?,fixtureId,kickoff,identity,? FROM AutomaticPickClaim WHERE bookingId=?`,
    [band, second.booking.requestId, first.booking.requestId]);
  await assert.rejects(duplicate(scope.band), /Duplicate entry/);
  await duplicate("5-10");
  assert.equal((await root.query("SELECT COUNT(*) AS n FROM AutomaticPickClaim WHERE oddsBand='5-10'"))[0].n, 1n);
  const views = (await store.day(day)).slips;
  assert.deepEqual(views.map(({ bookingCountry, rank }) => [bookingCountry, rank]), [['UG',1],['UG',2]]);
  assert.equal(views[0].slip.selections[0].bookingQuote, undefined);
  assert.deepEqual((await createPublishedSlips(clockedDatabase, {viewerCountry:'KE'}).day(day)).slips, []);
  assert.equal(await createPublishedSlips(clockedDatabase).byRank(day, 1), null);
  assert.deepEqual((await root.query('SELECT code FROM PublishedSlipBookmakerCode ORDER BY code')).map(row => row.code), ['CODE-A','CODE-B']);
  assert.equal((await root.query("SELECT COUNT(*) AS n FROM SelectionRiskAudit WHERE kind='publication'"))[0].n, 2n);
  const late = await verified('under-4.5','CODE-C');
  decisionAt = getReportingDayBounds(day).startInclusive + 150 * 60_000;
  assert.equal((await store.append(late)).status, 'stale');
  assert.equal((await root.query('SELECT code FROM PublishedSlipBookmakerCode')).length, 2);
});
