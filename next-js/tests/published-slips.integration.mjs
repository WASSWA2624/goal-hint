import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getReportingDate, getReportingDayBounds, addReportingDays, utcInstantFromEpochMilliseconds } from '../src/domain/calendar.ts';
import { defaultBestSlipsQuery } from '../src/domain/best-slips-query.ts';
import { bestSlipFixtureWindow, bestSlipPublicationHour, bestSlipPublicationIntervalMs, stagedBestSlipBandCapacity } from '../src/domain/best-slip-publication-hour.ts';
import { bestSlipPublicRank, scheduledBestSlipBands } from '../src/domain/best-slip-odds-bands.ts';
import { preMatchBatchWindow } from '../src/domain/pre-match-batch.ts';
import { createPublishedSlips, slipPublicationIdentity } from '../src/server/slips/published-slips.ts';
import { createDailySlipPublisher } from '../src/server/slips/daily-slip-publication.ts';
import { recoverBestSlips } from '../src/server/slips/recover-best-slips.ts';
import { evidenceFingerprint } from '../src/server/evidence/evidence-input.ts';
import { liveRecord } from './helpers/live-refresh-fixtures.mjs';
import { MysqlServerUnavailableError } from './helpers/mysql-instance.mjs';
import { paidDatabase } from './helpers/paid-database.mjs';
import { pricedEditorialSelection } from './helpers/best-slip-publication-fixtures.mjs';

const migration = name => readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');
test('MySQL preserves legacy slips and seals independent staged bands before cutoff', { timeout: 180000 }, async t => {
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
  const store=createPublishedSlips(clockedDatabase,{bindForecasts:async(_tx,value)=>value, verifyOffers:async()=>true,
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
  const kickoffAt=Date.parse(`${day}T20:59:00Z`);
  const probability = 0.84;
  const scheduledFixture = async () => {
    const occurrence = { fixtureId: randomUUID(), cycleId: randomUUID(), revisionId: randomUUID() };
    await root.query('INSERT INTO FootballFixture(id) VALUES (?)', [occurrence.fixtureId]);
    await root.query('INSERT INTO PredictionSet(id,cycleId,fixtureId) VALUES (?,?,?)', [occurrence.revisionId, occurrence.cycleId, occurrence.fixtureId]);
    return occurrence;
  };
  const scheduled = await scheduledFixture();
  const current={...slip,averageProbability:probability,estimatedProbability:probability,
    selections:[pricedEditorialSelection(1,{odds:'4.00',kickoffAt,at,...scheduled,probability})]};
  const input={day,slips:[current],searchLimited:false,partialCoverage:false,model:{...model,estimate:()=>probability},verifyModel:()=>true,verifyPublicOdds:()=>true};
  const other = { fixtureId: randomUUID(), cycleId: randomUUID(), revisionId: randomUUID() };
  await root.query('INSERT INTO FootballFixture(id) VALUES (?)', [other.fixtureId]);
  await root.query('INSERT INTO PredictionSet(id,cycleId,fixtureId) VALUES (?,?,?)', [other.revisionId,other.cycleId,other.fixtureId]);
  const upper = { ...current, totalOdds: '150.00', selections: [pricedEditorialSelection(2,{odds:'150.00',kickoffAt,at,...other,probability})] };
  assert.deepEqual((await Promise.all([store.publish({ ...input, slips: [upper], oddsBand: '100-200' }),
    store.publish({ ...input, slips: [upper], oddsBand: '100-200' })])).sort(), ['already-published', 'published']);
  const upperDay = await store.day(day, false, '100-200');
  assert.equal(upperDay.slips[0].rank, 101); assert.equal(upperDay.slips[0].totalOdds, '150.00');
  assert.deepEqual((await Promise.all([store.publish(input),store.publish(input)])).sort(),['already-published','published']);
  assert.equal((await store.browse({ ...defaultBestSlipsQuery(), oddsBand: '2-5', status: 'all' }, day)).slips.length, 1);
  assert.equal((await store.history({from:day,to:day,page:1,pageSize:10})).records[0].outcome,'lost');
  const high={...current,totalOdds:'7.00',selections:[pricedEditorialSelection(1,{odds:'7.00',kickoffAt,at,...scheduled,probability})]};
  await assert.rejects(() => store.publish({...input,oddsBand:'5-10',slips:[high]}));
  assert.equal((await store.day(day,false,'5-10')).slips.length,0);

  const lateAt = at;
  const appendClock = bestSlipPublicationHour(lateAt);
  const additional = await scheduledFixture(), later = await scheduledFixture();
  const laterKickoff = kickoffAt + 5_400_000;
  const additionalSlip = { ...slip, id: 'model-free-editorial', averageProbability: probability,
    selections: [pricedEditorialSelection(3, { odds: '2.00', kickoffAt, at: lateAt, ...additional, probability }),
      pricedEditorialSelection(4, { odds: '2.00', kickoffAt: laterKickoff, at: lateAt, ...later, probability })] };
  const hourly = { day, oddsBand: '1.5-5', hourAt: appendClock.hourAt, slips: [additionalSlip],
    verifyPublicOdds: () => true, searchLimited: false, partialCoverage: false };
  const raced = await Promise.all([store.append(hourly), store.append(hourly)]);
  assert.equal(raced.filter(({ status }) => status === 'published').length, 1);
  assert.ok(raced.some(({ status }) => status === 'already-published' || status === 'stale'));
  const entries = (await store.day(day, false, '1.5-5')).slips;
  assert.deepEqual(entries.map(({ rank, estimatedProbability }) => [rank, estimatedProbability]), [[1, probability], [2, undefined]]);
  assert.deepEqual(entries[1].slip.selections.map(({ kickoffAt }) => kickoffAt), [kickoffAt, laterKickoff]);
  assert.equal(await database.query(tx => tx.dailyBestSlipAppendBatch.count()), 1);
  assert.equal((await store.hourlyState(day)).counts.get('1.5-5'), 2);
  assert.equal(new Date(appendClock.hourAt).getUTCMinutes(), 30);

  const shared = { fixtureId: randomUUID(), cycleId: randomUUID(), revisionId: randomUUID() };
  await root.query('INSERT INTO FootballFixture(id) VALUES (?)', [shared.fixtureId]);
  await root.query('INSERT INTO PredictionSet(id,cycleId,fixtureId) VALUES (?,?,?)', [shared.revisionId, shared.cycleId, shared.fixtureId]);
  const claim = (oddsBand, odds, family, selection) => ({ ...hourly, oddsBand, slips: [{ ...additionalSlip, totalOdds: odds,
    selections: [{ ...pricedEditorialSelection(4, { odds, kickoffAt, at, ...shared, probability }), family, selection }] }] });
  const claims = [claim('5-10', '7.00', 'match-result', 'home-win'), claim('10-20', '17.00', 'total-goals', 'over-2.5')];
  assert.deepEqual((await Promise.all(claims.map(input => store.append(input)))).map(({ status }) => status).sort(),
    ['no-qualifying', 'published']);
  assert.deepEqual((await Promise.all(claims.map(input => store.append(input)))).map(({ status }) => status).sort(),
    ['already-published', 'no-qualifying']);
  assert.equal((await root.query('SELECT fixtureId FROM PublishedSlipLeg WHERE fixtureId=?', [shared.fixtureId])).length, 1);
  assert.equal(await database.query(tx => tx.dailyBestSlipAppendBatch.count()), 2);

  const additions = [];
  decisionAt += 1_800_000;
  for (let index = 0; index < 20; index++) {
    additions.push({ ...additionalSlip, id: `additional-${index}`, selections: [pricedEditorialSelection(index, {
      kickoffAt, at: decisionAt, ...await scheduledFixture(), probability,
    })] });
  }
  const unlimited = { ...hourly, hourAt: bestSlipPublicationHour(decisionAt).hourAt, slips: additions };
  assert.deepEqual(await store.append(unlimited), { status: 'published', appended: 20 });
  assert.equal((await store.hourlyState(day)).counts.get('1.5-5'), 22);
  assert.equal((await store.day(day, false, '1.5-5')).slips.at(-1).rank, 127);
  assert.deepEqual((await store.day(day, false, '1.5-5')).slips.slice(0, 2), entries);

  // A rescheduled fixture remains reserved in its band after the next midnight handoff.
  const nextDay = addReportingDays(day, 2), previousDay = addReportingDays(nextDay, -1);
  const crossover = await scheduledFixture();
  const { startInclusive } = bestSlipFixtureWindow(nextDay);
  const claimCrossover = (date, kickoff) => ({
    ...hourly, day: date, hourAt: bestSlipPublicationHour(decisionAt).hourAt, scheduled: true,
    slips: [{ ...additionalSlip, id: `handoff-${date}`,
      selections: [pricedEditorialSelection(27, { kickoffAt: kickoff, at: decisionAt, ...crossover, probability })] }],
  });
  decisionAt = getReportingDayBounds(previousDay).startInclusive + 60_000;
  const original = claimCrossover(previousDay, startInclusive - 1);
  const concurrent = await Promise.all([store.append(original), store.append(original)]);
  assert.equal(concurrent.filter(({ status }) => status === 'published').length, 1);
  assert.ok(concurrent.some(({ status }) => status === 'already-published' || status === 'stale'));
  decisionAt = getReportingDayBounds(nextDay).startInclusive + 60_000;
  await assert.rejects(() => store.append(claimCrossover(previousDay, startInclusive - 1)), /invalid-input/u);
  assert.deepEqual(await store.append(claimCrossover(nextDay, startInclusive)), { status: 'no-qualifying', appended: 0 });
  assert.equal((await root.query('SELECT fixtureId FROM PublishedSlipLeg WHERE fixtureId=?', [crossover.fixtureId])).length, 1);

  const stagedDay = addReportingDays(day, 3);
  const deadline = getReportingDayBounds(stagedDay).startInclusive + 150 * 60_000;
  const { startInclusive: firstStagedKickoff } = bestSlipFixtureWindow(stagedDay);
  decisionAt = deadline - 5 * 60_000;
  const stagedSlips = [];
  for (let bucket = 0; bucket < stagedBestSlipBandCapacity; bucket++) {
    stagedSlips.push({ ...additionalSlip, id: `staged-${bucket}`, selections: [pricedEditorialSelection(bucket, {
      kickoffAt: firstStagedKickoff + bucket * bestSlipPublicationIntervalMs,
      at: decisionAt, ...await scheduledFixture(), probability,
    })] });
  }
  const runId = randomUUID();
  let strictChecks = 0;
  const stagedStore = createPublishedSlips(clockedDatabase, { bindForecasts: async (_tx, value) => value,
    verifyOffers: async (_tx, selections, _at, _readQuote, _readOfficial, officialOnly, acceptedRunId) => {
      strictChecks++;
      assert.equal(officialOnly, true);
      assert.equal(acceptedRunId, runId);
      assert.equal(selections.length, stagedBestSlipBandCapacity);
      return true;
    }, resolveResults: async () => [] });
  const stagedInput = { ...hourly, day: stagedDay, hourAt: bestSlipPublicationHour(decisionAt).hourAt,
    slips: [...stagedSlips].reverse(), commitBefore: deadline };
  await assert.rejects(() => stagedStore.append(stagedInput), /invalid-input/u);
  const appendStarted = performance.now();
  assert.deepEqual(await stagedStore.append({ ...stagedInput, staged: true, runId }), { status: 'published', appended: 48 });
  const appendElapsed = Math.round(performance.now() - appendStarted);
  assert.equal(strictChecks, 1);
  t.diagnostic(`Full 48-window MySQL append completed in ${appendElapsed} ms from the 02:25 simulated start.`);
  const published = (await stagedStore.day(stagedDay, false, '1.5-5')).slips;
  assert.equal(published.length, 48);
  assert.deepEqual(published.map(({ slip }) => slip.id), stagedSlips.map(({ id }) => id));
  const query = { ...defaultBestSlipsQuery(), oddsBand: '2-5', status: 'all' };
  const pageRanks = [];
  for (let page = 1; page <= 3; page++) {
    const result = await stagedStore.browse({ ...query, page }, stagedDay);
    assert.equal(result.browse.total, 48);
    pageRanks.push(...result.slips.map(({ rank }) => rank));
  }
  assert.deepEqual(pageRanks, published.map(({ rank }) => rank));
  assert.equal((await stagedStore.byRank(stagedDay, bestSlipPublicRank('1.5-5', 48))).slips[0].slip.id, 'staged-47');
  assert.deepEqual(await stagedStore.append({ ...stagedInput, staged: true, runId }), { status: 'already-published', appended: 0 });

  const cutoffDay = addReportingDays(stagedDay, 1);
  const cutoff = getReportingDayBounds(cutoffDay).startInclusive + 150 * 60_000;
  decisionAt = cutoff - 1;
  const cutoffSelection = pricedEditorialSelection(50, { kickoffAt: bestSlipFixtureWindow(cutoffDay).startInclusive,
    at: decisionAt, ...await scheduledFixture(), probability });
  const cutoffStore = createPublishedSlips(clockedDatabase, { bindForecasts: async (_tx, value) => value,
    verifyOffers: async () => { decisionAt = cutoff; return true; } });
  const cutoffInput = { ...hourly, day: cutoffDay, hourAt: bestSlipPublicationHour(decisionAt).hourAt,
    slips: [{ ...additionalSlip, selections: [cutoffSelection] }], staged: true, runId, commitBefore: cutoff };
  assert.deepEqual(await cutoffStore.append(cutoffInput), { status: 'stale', appended: 0 });
  decisionAt = cutoff - 1;
  assert.deepEqual(await cutoffStore.append({ ...cutoffInput, independentBands: true }), { status: 'stale', appended: 0 });
  assert.equal(await cutoffStore.day(cutoffDay), null);

  // A later caller-supplied deadline cannot reopen the closed window.
  decisionAt = cutoff + 1;
  await assert.rejects(() => cutoffStore.append({ ...cutoffInput,
    hourAt: bestSlipPublicationHour(decisionAt).hourAt, commitBefore: decisionAt + 60_000 }), /invalid-input/u);

  const independentDay = addReportingDays(cutoffDay, 1), independentStart = getReportingDayBounds(independentDay).startInclusive;
  const independentKickoff = bestSlipFixtureWindow(independentDay).startInclusive;
  decisionAt = independentStart + 60 * 60_000;
  const occurrences = [];
  for (let index = 0; index < 12; index++) occurrences.push(await scheduledFixture());
  const lowLegs = occurrences.map((occurrence, index) => pricedEditorialSelection(index, {
    ...occurrence, odds: '1.10', bookmakerId: 8, at: decisionAt, probability,
    kickoffAt: independentKickoff + (index < 6 ? 0 : bestSlipPublicationIntervalMs),
  }));
  const highLegs = lowLegs.map(({ kickoffAt }, index) => pricedEditorialSelection(index, {
    ...occurrences[index], odds: '1.50', bookmakerId: 11, at: decisionAt, probability, kickoffAt,
  }));
  const longer = { ...additionalSlip, id: 'long-upper-band', totalOdds: '129.75', selections: highLegs };
  const lower = { ...additionalSlip, id: 'cross-band-fixtures', totalOdds: '3.14', selections: lowLegs };
  const independent = { ...hourly, day: independentDay, hourAt: bestSlipPublicationHour(decisionAt).hourAt,
    staged: true, independentBands: true, runId, commitBefore: independentStart + 150 * 60_000 };
  const low = { ...independent, stagedVersion: 4, oddsBand: '1.5-5', slips: [lower] };
  const highBand = { ...independent, stagedVersion: 4, oddsBand: '50-100', slips: [longer] };
  await assert.rejects(() => store.append({ ...highBand, independentBands: undefined }), /invalid-input/u);
  await assert.rejects(() => store.append({ ...highBand, stagedVersion: undefined, slips: [{ ...longer, selections: [...highLegs.slice(0, -1), {
    ...highLegs.at(-1), kickoffAt: independentKickoff + 2 * bestSlipPublicationIntervalMs,
  }] }] }), /invalid-input/u);
  const sameWindow = [highLegs.slice(0, 6), highLegs.slice(6)].map((group, index) => ({
    ...longer, id: `same-window-${index}`, totalOdds: '11.39',
    selections: group.map(selection => ({ ...selection, kickoffAt: independentKickoff })),
  }));
  await assert.rejects(() => store.append({ ...independent, oddsBand: '10-20', slips: sameWindow }), /invalid-input/u);
  const simultaneous = await Promise.all([store.append(low), store.append(highBand)]);
  assert.ok(simultaneous.some(({ status }) => status === 'published'));
  for (const input of [low, highBand]) {
    assert.ok(['already-published', 'published'].includes((await store.append(input)).status));
    assert.equal((await store.day(independentDay, false, input.oddsBand)).slips[0].slip.selections.length, 12);
  }
  assert.equal((await root.query('SELECT fixtureId FROM PublishedSlipLeg WHERE fixtureId=?', [occurrences[0].fixtureId])).length, 2);
  assert.deepEqual(await store.append({ ...independent, stagedVersion: 4, oddsBand: '10-20', slips: sameWindow }),
    { status: 'published', appended: 2 });
  const reservations = await store.hourlyState(independentDay);
  assert.deepEqual(reservations.bandFixtures.get('1.5-5'), reservations.bandFixtures.get('50-100'));
  assert.deepEqual(reservations.bandCombinations.get('1.5-5'), reservations.bandCombinations.get('50-100'));

  decisionAt += bestSlipPublicationIntervalMs;
  assert.deepEqual(await store.append({ ...low, hourAt: bestSlipPublicationHour(decisionAt).hourAt }),
    { status: 'no-qualifying', appended: 0 });
  const followingDay = addReportingDays(independentDay, 1), followingStart = getReportingDayBounds(followingDay).startInclusive;
  const followingKickoff = bestSlipFixtureWindow(followingDay).startInclusive;
  decisionAt = followingStart + 60_000;
  const moved = (odds) => ({ ...additionalSlip, totalOdds: odds, selections: [pricedEditorialSelection(0, {
    ...occurrences[0], odds, at: decisionAt, kickoffAt: followingKickoff, probability,
  })] });
  const following = { ...independent, day: followingDay, hourAt: bestSlipPublicationHour(decisionAt).hourAt,
    commitBefore: followingStart + 150 * 60_000 };
  assert.deepEqual(await store.append({ ...following, oddsBand: '1.5-5', slips: [moved('4.00')] }),
    { status: 'no-qualifying', appended: 0 });
  assert.deepEqual(await store.append({ ...following, oddsBand: '5-10', slips: [moved('7.00')] }),
    { status: 'published', appended: 1 });

  const recoveryDay = addReportingDays(followingDay, 1), recoveryWindow = preMatchBatchWindow(recoveryDay);
  decisionAt = recoveryWindow.deadlineAt - 5 * 60_000;
  const recoverySlot = bestSlipPublicationHour(decisionAt);
  const recoverySelections = [];
  for (const [index, odds] of ['2.00', '3.00', '6.00', '12.00', '30.00'].entries()) {
    const selection = pricedEditorialSelection(index, { ...await scheduledFixture(), odds, at: decisionAt, probability,
      kickoffAt: recoveryWindow.firstKickoffAt + bestSlipPublicationIntervalMs });
    recoverySelections.push({ ...selection, forecast: { ...selection.forecast, publishedAt: decisionAt - 60_000 } });
  }
  const recoveryDatabase = { ...clockedDatabase,
    query: run => run({ $queryRaw: async () => [{ at: new Date(decisionAt) }] }) };
  const recoveryStore = createPublishedSlips(recoveryDatabase, { bindForecasts: async (_tx, value) => value, resolveResults: async () => [],
    verifyOffers: async (_tx, _selections, recheckedAt, _readQuotes, _readOfficial, officialOnly, fromRun) => {
      assert.equal(recheckedAt, decisionAt);
      assert.equal(officialOnly, true);
      assert.equal(fromRun, runId);
      return true;
    } });
  const recovery = { database: recoveryDatabase, store: recoveryStore, competitionIds: [1], verifyPublicOdds: () => true,
    now: () => decisionAt, readCompletedPlan: async () => ({ day: recoveryDay, runId, version: 3, batches: [] }),
    readCohort: async () => ({ selections: recoverySelections, partialCoverage: false, searchLimited: false }) };
  const recoverySignal = new AbortController().signal;
  const preview = await recoverBestSlips(recovery, recoveryWindow, recoverySignal);
  assert.deepEqual(await recoveryStore.publishedBands(recoveryDay), []);
  const recovered = await recoverBestSlips(recovery, recoveryWindow, recoverySignal, preview.planHash);
  const recoveryBands = ['1.5-5', '5-10', '10-20', '20-50', '50-100'];
  assert.deepEqual(recovered.bands.map(({ oddsBand, published }) => [oddsBand, published]),
    recoveryBands.map(oddsBand => [oddsBand, 1]));
  for (const band of recoveryBands) {
    const result = await recoveryStore.day(recoveryDay, false, band);
    assert.equal(result.slips.length, 1);
    assert.equal(result.slips[0].publishedAt, decisionAt);
  }
  const recoveredState = await recoveryStore.hourlyState(recoveryDay);
  assert.ok(recoveryBands.every(band => recoveredState.publishedHours.get(band).has(recoverySlot.hourAt)));
  const replayed = await recoverBestSlips(recovery, recoveryWindow, recoverySignal, preview.planHash);
  assert.ok(replayed.bands.every(({ existing, published }) => existing === 1 && published === 0));

  const rollingDay = addReportingDays(recoveryDay, 1), rollingWindow = preMatchBatchWindow(rollingDay);
  decisionAt = rollingWindow.deadlineAt - 1_000;
  const mixedLegs = [];
  for (const [index, odds] of ['1.50', '1.60', '2.50'].entries()) {
    mixedLegs.push(pricedEditorialSelection(index, { ...await scheduledFixture(), odds, at: decisionAt, probability,
      bookmakerId: [8, 11, 19][index], kickoffAt: rollingWindow.firstKickoffAt + index * bestSlipPublicationIntervalMs }));
  }
  const mixed = { ...additionalSlip, id: 'rolling-mixed-books', totalOdds: '6.00', selections: mixedLegs };
  const rollingInput = { ...hourly, day: rollingDay, oddsBand: '5-10', hourAt: bestSlipPublicationHour(decisionAt).hourAt,
    slips: [mixed], staged: true, independentBands: true, stagedVersion: 4, runId, commitBefore: rollingWindow.deadlineAt };
  await assert.rejects(() => store.append({ ...rollingInput, stagedVersion: undefined }), /invalid-input/u);
  assert.deepEqual(await store.append(rollingInput), { status: 'published', appended: 1 });
  const mixedView = (await store.day(rollingDay, false, '5-10')).slips[0];
  assert.deepEqual(mixedView.slip.selections.map(({ odds, bookmaker }) => [odds, bookmaker.id]),
    mixedLegs.map(({ odds, bookmaker }) => [odds, bookmaker.id]));
  const [seal] = await root.query(`SELECT JSON_UNQUOTE(JSON_EXTRACT(bodyJson,'$.stagedPlan.runId')) AS runId,
    JSON_UNQUOTE(JSON_EXTRACT(bodyJson,'$.stagedPlan.version')) AS version FROM DailyBestSlipAppendBatch WHERE publicationId = ?`,
    [slipPublicationIdentity(rollingDay, '5-10')]);
  assert.deepEqual({ ...seal }, { runId, version: '4' });

  // Run the standalone selector and writer together, with an isolated failure between successful bands.
  const scheduledDay = addReportingDays(rollingDay, 1), range = bestSlipFixtureWindow(scheduledDay);
  decisionAt = getReportingDayBounds(scheduledDay).startInclusive + 60_000;
  const selections = [];
  for (let index = 0; index < 12; index++) {
    selections.push(pricedEditorialSelection(index, { ...await scheduledFixture(), odds: '1.50', probability,
      at: decisionAt, bookmakerId: index + 1, kickoffAt: range.startInclusive }));
  }
  const freshPublisher = (destination = store) => createDailySlipPublisher({
    database: clockedDatabase, competitionIds: [1], scheduled: true, verifyPublicOdds: () => true,
    store: destination, now: () => decisionAt,
    read: async (_params, context, clock) => {
      assert.equal(context.automaticPage.day, scheduledDay);
      assert.equal(context.independentBands, true);
      return { today: scheduledDay, asOf: clock.now(), range, records: [], featuredSelections: selections,
        partialCoverage: false, searchLimited: false };
    },
  });
  const interrupted = await freshPublisher({ ...store, append: async input => {
    if (input.oddsBand === '10-20') throw new Error('Simulated interrupted band');
    return store.append(input);
  } }).publish();
  assert.equal(interrupted.newBands, 4);
  assert.equal(interrupted.bandResults.find(result => result.band === '10-20').reason, 'unavailable');
  assert.equal((await freshPublisher().publish()).newBands, 1);
  assert.equal((await freshPublisher().publish()).newSlips, 0);
  const state = await store.hourlyState(scheduledDay);
  const expectedCounts = [6, 3, 2, 1, 1], expectedLegs = [2, 4, 6, 8, 10];
  for (const [index, { id, storageId }] of scheduledBestSlipBands.entries()) {
    const result = await store.browse({ ...defaultBestSlipsQuery(), oddsBand: id }, scheduledDay);
    assert.equal(result.slips.length, expectedCounts[index]);
    assert.equal(state.counts.get(storageId), expectedCounts[index]);
    const reserved = state.bandFixtures.get(storageId);
    assert.equal(selections.filter(({ fixtureId }) => reserved.has(fixtureId)).length, expectedCounts[index] * expectedLegs[index]);
    for (const { slip } of result.slips) {
      assert.equal(slip.selections.length, expectedLegs[index]);
      assert.equal(new Set(slip.selections.map(({ bookmaker }) => bookmaker.id)).size, expectedLegs[index]);
    }
  }
  const [scheduledSeal] = await root.query(`SELECT COUNT(*) AS count FROM DailyBestSlipAppendBatch b
    JOIN DailySlipPublication p ON p.id=b.publicationId WHERE p.eatDate=?
      AND JSON_EXTRACT(b.bodyJson,'$.scheduledVersion')=2 AND JSON_EXTRACT(b.bodyJson,'$.version')=3`, [scheduledDay]);
  assert.equal(Number(scheduledSeal.count), scheduledBestSlipBands.length);
  const logged = await root.query('SELECT oddsBand, published FROM DailyBestSlipBandRun WHERE eatDate=?', [scheduledDay]);
  const byBand = new Map(logged.map(({ oddsBand, published }) => [oddsBand, published]));
  assert.deepEqual(scheduledBestSlipBands.map(({ storageId }) => byBand.get(storageId)), expectedCounts);
  decisionAt += bestSlipPublicationIntervalMs;
  assert.equal((await freshPublisher().publish()).newSlips, 0);
  assert.deepEqual((await store.hourlyState(scheduledDay)).counts, state.counts);

  await assert.rejects(root.query('DELETE FROM DailyBestSlipAppendBatch'), /batches are immutable/u);
  await assert.rejects(root.query('DELETE FROM DailyBestSlipCombination'), /membership is immutable/u);
  await assert.rejects(root.query(`INSERT INTO DailySlipPublication(id,eatDate,oddsBand,publishedAt,modelId,bodyJson,integrity)
    SELECT REPEAT('d',64),DATE_ADD(eatDate,INTERVAL 1 DAY),oddsBand,publishedAt,modelId,JSON_SET(bodyJson,'$.count',21),integrity FROM DailySlipPublication WHERE oddsBand='1.5-5' LIMIT 1`),/check|constraint/);
  await assert.rejects(root.query(`INSERT INTO DailySlipPublication(id,eatDate,publishedAt,modelId,bodyJson,integrity)
    SELECT REPEAT('f',64),DATE_ADD(eatDate,INTERVAL 2 DAY),publishedAt,modelId,bodyJson,integrity FROM DailySlipPublication LIMIT 1`),/odds band/);
});
