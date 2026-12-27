import "server-only";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, openSync, closeSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { createConnection } from "mariadb";
import { PrismaClient } from "../src/server/generated/prisma/client.ts";
import { getRuntimePolicy, assertOperationAllowed } from "../src/server/config/runtime-policy.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../src/server/live/live-approvals.ts";
import { approvedOddsDisplay } from "../src/server/odds/public-odds-policy.ts";
import { parseReportingDate, getReportingDayBounds, addReportingDays } from "../src/domain/calendar.ts";
import { bestSlipFixtureInterval, bestSlipPublicationHour, bestSlipPublicationOpen } from "../src/domain/best-slip-publication-hour.ts";
import { automaticBestSlipOddsBands } from "../src/domain/best-slip-odds-bands.ts";
import { scheduledBestSlipCriteria, automaticSlipMinimumProbability, bestSlipCombinationIdentity } from "../src/domain/best-slips.ts";
import { serializeSlipCriteria } from "../src/domain/slip-builder.ts";
import { publicPolicy } from "../src/domain/public-policy.ts";
import { evidenceFingerprint, evidenceSerialize } from "../src/server/evidence/evidence-input.ts";
import { discoverPools } from "../src/server/slips/automatic-cohort.ts";
import { automaticChunk } from "../src/server/slips/automatic-publication.ts";
import { automaticProvider, ProviderStop } from "../src/server/slips/automatic-provider.ts";
import { bookingRequest, claimIdentity, proveContents, attachBooking } from "../src/server/slips/automatic-booking.ts";
import { bookingTargets } from "../src/server/slips/bookmaker-targets.ts";
import { confirmAvailability } from "../src/server/slips/availability-store.ts";
import { bindSlipForecasts } from "../src/server/slips/slip-forecast.ts";
import { verifyFeaturedSlipOffers } from "../src/server/slips/best-slip-recommendations.ts";
import { isEditorialSlipOfferFresh } from "../src/domain/slip-quote.ts";
import { bestSlipKickoffBufferMs } from "../src/domain/best-slip-publication-hour.ts";
import { slipPublicationIdentity, validRollingStagedSlip } from "../src/server/slips/published-slips.ts";

// One-time, explicitly authorized production operation. No discovery or odds
// refresh is permitted. Only booking and verification readbacks can spend.
const mode = process.argv[2], day = parseReportingDate("2026-12-27");
if (process.getuid?.() !== 0 || !["--plan", "--stage", "--publish"].includes(mode)) throw new Error("Root and an explicit operation are required.");
const policy = getRuntimePolicy();
if (policy.choices.bookingBudget.daily !== 500 || policy.choices.bookingBudget.monthly !== 2400)
  throw new Error("The approved process-only budget is required.");
const verify = (reference, requirement) => ownerEvidenceVerifier(loadOwnerApprovals())(reference, requirement);
assertOperationAllowed(policy, "database", verify);
const verifyPublicOdds = () => approvedOddsDisplay(policy.choices.odds.rightsRef, verify);
if (!verifyPublicOdds() || !policy.choices.competitionIds?.length) throw new Error("Evidence authority is unavailable.");
const dir = "/root/goalhint-stored-replacement-20261227", planPath = dir + "/plan.json";
mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
const save = (path, value) => {
  writeFileSync(path + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(path + ".tmp", path);
};
const socketPath = "/run/mysqld/mysqld.sock";
const defaults = execFileSync("my_print_defaults", ["--defaults-file=/root/.my.cnf", "client"], { encoding: "utf8" });
const password = defaults.split(/\r?\n/u).find(line => line.startsWith("--password="))?.slice("--password=".length);
if (!password) throw new Error("The local database administrator credential is unavailable.");
const connection = { socketPath, user: "root", password, database: "ghprod_prod" };
const admin = await createConnection(connection);
const prisma = new PrismaClient({ adapter: new PrismaMariaDb({ ...connection, connectionLimit: 4 },
  { database: "ghprod_prod", onConnectionError: () => {} }), log: [] });
const database = { query: fn => fn(prisma), transaction: (fn, options) => prisma.$transaction(fn, options) };
const runId = evidenceFingerprint({ kind: "owner-stored-replacement", day });
const clock = async () => +(await prisma.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`)[0].at;
const deadline = getReportingDayBounds(day).endExclusive;
const assertTime = at => {
  if (!bestSlipPublicationOpen(day, at) || at >= deadline || !verifyPublicOdds()) throw new Error("Publication authority has closed.");
};
const eligible = async (tx, target, slip, at) => {
  if (!validRollingStagedSlip(slip, day, slip.band, at) || slip.selections.some(p =>
    p.kickoffAt - at < bestSlipKickoffBufferMs || !p.offer || !isEditorialSlipOfferFresh(p.offer, at) ||
    !p.bookingQuote || p.bookingQuote.checkedAt > at || p.bookingQuote.expiresAt <= at)) return false;
  return !!await confirmAvailability(tx, target, slip.selections, at)
    && !!await bindSlipForecasts(tx, slip, at) && await verifyFeaturedSlipOffers(tx, slip.selections, at);
};
const withBand = (slip, band) => ({ ...slip, band });
const safeName = value => { if (!/^[A-Za-z0-9_]+$/u.test(value)) throw new Error("Invalid SQL identifier."); return "`" + value + "`"; };
const hexList = ids => {
  if (!ids.length || ids.some(id => !/^[a-f0-9]{64}$/u.test(id))) throw new Error("Invalid record identity.");
  return ids.map(id => "'" + id + "'").join(",");
};
try {
  const [identity] = await admin.query("SELECT DATABASE() AS db,CURRENT_USER() AS user,GET_LOCK('goalhint-stored-replacement-20261227',0) AS locked");
  if (identity.db !== "ghprod_prod" || identity.user !== "root@localhost" || Number(identity.locked) !== 1)
    throw new Error("The production maintenance lock is unavailable.");
  const at = await clock(); assertTime(at);
  const target = (await prisma.$transaction(tx => bookingTargets(tx, "UG"))).find(t => t.country === "UG" && t.providerKey === "betpawa");
  if (!target) throw new Error("The stored Uganda target is unavailable.");
  let plan;
  if (existsSync(planPath)) {
    plan = JSON.parse(readFileSync(planPath, "utf8"));
    if (plan.day !== day || plan.runId !== runId || evidenceFingerprint(plan.target) !== evidenceFingerprint(target))
      throw new Error("The saved plan does not match the current target.");
  } else {
    if (mode === "--publish") throw new Error("A staged plan is required.");
    const context = { database, competitionIds: policy.choices.competitionIds, verifyPublicOdds, day, runId, deadline,
      now: Date.now, storedOnly: true, targetId: target.id };
    const pools = await discoverPools(context);
    if (pools.length !== 1 || pools[0].target.id !== target.id) throw new Error("Stored cohort is unavailable.");
    const pool = pools[0], bands = [];
    for (const { id: band } of automaticBestSlipOddsBands) {
      const found = automaticChunk(day, band, Date.now(), pool, new Set(), () => Date.now() < deadline);
      bands.push({ band, limited: found.limited, slips: found.slips });
    }
    if (bands.some(b => !b.slips.length || b.slips.length > 20)) throw new Error("Every band must have eligible replacements.");
    plan = { day, runId, target, bands };
    save(planPath, plan);
  }
  if (mode === "--plan") {
    const ids = plan.bands.flatMap(({ band, slips }) => slips.map(slip =>
      bookingRequest({ target, day, band, runId, staged: false }, slip).id));
    const existing = await prisma.automaticBooking.findMany({ where: { id: { in: ids } },
      select: { state: true, runId: true } });
    if (existing.some(row => row.runId !== runId)) throw new Error("The plan overlaps a prior booking; no new requests were made.");
    console.log(JSON.stringify({ event: "replacement-plan", bands: plan.bands.map(b => [b.band, b.slips.length]),
      limited: plan.bands.map(b => b.limited), conflictingBookings: existing.filter(row => row.runId !== runId).length }));
  } else if (mode === "--stage") {
    const provider = automaticProvider(database, day, runId, deadline).forTarget(target);
    // Repeated bookmaker rejections can share a single unavailable pick.
    // Avoid repeatedly submitting that pick in different combinations.
    const failures = new Map(), proven = new Set(), quarantined = new Set();
    const history = await prisma.automaticBooking.findMany({ where: { runId, state: { in: ["failed", "verified"] } },
      select: { state: true, proposal: true } });
    for (const row of history) {
      if (!row.proposal) continue;
      const picks = JSON.parse(row.proposal).slip.selections;
      for (const pick of picks) {
        const key = claimIdentity(pick);
        if (row.state === "verified") proven.add(key);
        else failures.set(key, (failures.get(key) ?? 0) + 1);
      }
    }
    function quarantine() {
      const suspect = [...failures].filter(([key, count]) => count >= 2 && !proven.has(key) && !quarantined.has(key))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (suspect) quarantined.add(suspect[0]);
    }
    function rejectedPicks(slip) {
      for (const pick of slip.selections) {
        const key = claimIdentity(pick); failures.set(key, (failures.get(key) ?? 0) + 1);
      }
      quarantine();
    }
    quarantine();
    async function attempt(band, slip) {
      const scope = { target, day, band, runId, staged: false }, request = bookingRequest(scope, slip);
      const proposal = evidenceSerialize({ scope, slip }), seal = evidenceFingerprint({ id: request.id, proposal });
      const row = await prisma.$transaction(async tx => {
        const now = +(await tx.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`)[0].at; assertTime(now);
        const existing = await tx.automaticBooking.findUnique({ where: { id: request.id } });
        if (existing) {
          if (existing.runId !== runId || existing.seal !== seal || existing.proposal !== proposal || existing.slipId)
            return null;
          return existing;
        }
        if (slip.selections.some(p => quarantined.has(claimIdentity(p)))) return null;
        if (!await eligible(tx, target, withBand(slip, band), now)) return null;
        return tx.automaticBooking.create({ data: { id: request.id, footballDay: new Date(day), country: target.country,
          targetId: target.id, oddsBand: band, state: "reserved", createdAt: new Date(now), proposal, seal, runId } });
      });
      if (!row || row.state === "failed") return false;
      if (row.state === "verified") return true;
      if (row.state !== "reserved") throw new Error("An uncertain booking cannot be charged again.");
      const changed = await prisma.automaticBooking.updateMany({ where: { id: request.id, state: "reserved" }, data: { state: "pending" } });
      if (!changed.count) throw new Error("The booking was claimed concurrently.");
      let code, received = false;
      try {
        const response = await provider("book", "/book", 0, request.body, request.id);
        received = true;
        code = await proveContents(response, request, slip, provider);
      } catch (error) {
        if (error instanceof ProviderStop && ["games_not_bookable", "book_failed", "odds_changed"].includes(error.reason)) {
          await prisma.automaticBooking.updateMany({ where: { id: request.id, state: "pending" }, data: { state: "failed" } });
          rejectedPicks(slip);
          console.log(JSON.stringify({ event: "replacement-rejected", band, reason: error.reason }));
          return false;
        }
        if (!received && error instanceof ProviderStop && ["budget", "configuration", "quota", "rate-limit", "disabled", "deadline"].includes(error.reason))
          await prisma.automaticBooking.updateMany({ where: { id: request.id, state: "pending" }, data: { state: "reserved" } });
        // An uncertain booking remains pending and cannot be charged again.
        throw error;
      }
      if (!code) {
        await prisma.automaticBooking.updateMany({ where: { id: request.id, state: "pending" }, data: { state: "failed" } });
        rejectedPicks(slip);
        console.log(JSON.stringify({ event: "replacement-rejected", band, reason: "unverified" }));
        return false;
      }
      await prisma.automaticBooking.updateMany({ where: { id: request.id, state: "pending" },
        data: { state: "verified", code, verifiedAt: new Date(await clock()) } });
      for (const pick of slip.selections) proven.add(claimIdentity(pick));
      console.log(JSON.stringify({ event: "replacement-verified", band }));
      return true;
    }
    let pool;
    for (const entry of plan.bands) {
      entry.targetCount ??= entry.slips.length;
      entry.rejected ??= [];
      save(planPath, plan);
      const verified = [];
      for (const slip of entry.slips) {
        if (await attempt(entry.band, slip)) verified.push(slip);
        else entry.rejected.push(bestSlipCombinationIdentity(slip.selections));
      }
      entry.slips = verified;
      save(planPath, plan);
      let consecutiveRejections = 0;
      while (entry.slips.length < entry.targetCount && Date.now() < deadline && consecutiveRejections < 8) {
        if (!pool) {
          const pools = await discoverPools({ database, competitionIds: policy.choices.competitionIds, verifyPublicOdds,
            day, runId, deadline, now: Date.now, storedOnly: true, targetId: target.id });
          pool = pools.find(p => p.target.id === target.id);
          if (!pool) throw new Error("Stored replacement cohort is unavailable.");
        }
        const used = new Set(entry.slips.flatMap(s => s.selections.map(claimIdentity)));
        const remaining = { ...pool, selections: pool.selections.filter(p => !used.has(claimIdentity(p)) && !quarantined.has(claimIdentity(p))) };
        const next = automaticChunk(day, entry.band, Date.now(), remaining, new Set(entry.rejected), () => Date.now() < deadline, 1).slips[0];
        if (!next) break;
        // Seal the candidate locally before any paid request.
        entry.slips.push(next); save(planPath, plan);
        if (!await attempt(entry.band, next)) {
          consecutiveRejections++;
          entry.slips.pop(); entry.rejected.push(bestSlipCombinationIdentity(next.selections)); save(planPath, plan);
        } else consecutiveRejections = 0;
      }
      entry.slips.sort((a, b) => a.selections[0].kickoffAt - b.selections[0].kickoffAt);
      save(planPath, plan);
    }
    if (plan.bands.some(b => !b.slips.length)) throw new Error("A band has no verified replacement.");
    console.log(JSON.stringify({ event: "replacement-staged", bands: plan.bands.map(b => [b.band, b.slips.length]) }));
  } else {
    const count = plan.bands.reduce((n, b) => n + b.slips.length, 0);
    if (!count || plan.bands.some(b => !b.slips.length || b.slips.length > 20)) throw new Error("Invalid replacement plan.");
    const oldParents = await prisma.dailySlipPublication.findMany({ where: { eatDate: new Date(day) }, select: { id: true } });
    const oldSlips = await prisma.publishedSlip.findMany({ where: { publicationId: { in: oldParents.map(p => p.id) } }, select: { id: true } });
    const oldIds = oldSlips.map(s => s.id);
    const oldBookings = await prisma.automaticBooking.findMany({ where: { slipId: { in: oldIds } } });
    if (!oldIds.length || oldBookings.length !== oldIds.length || oldBookings.some(b => b.country !== "UG" || b.state !== "published"))
      throw new Error("The existing publication scope changed; no deletion was made.");
    const proofs = [];
    for (const { band, slips } of plan.bands) for (const slip of slips) {
      const scope = { target, day, band, runId, staged: false }, id = bookingRequest(scope, slip).id;
      const row = await prisma.automaticBooking.findUnique({ where: { id } });
      if (!row?.code || row.state !== "verified" || row.runId !== runId || !row.verifiedAt || row.slipId ||
        row.proposal !== evidenceSerialize({ scope, slip }) || row.seal !== evidenceFingerprint({ id, proposal: row.proposal }))
        throw new Error("Not every replacement is verified.");
      proofs.push({ band, slip, booking: { target, requestId: id, runId, staged: false, verifiedAt: +row.verifiedAt } });
    }
    if (new Set(proofs.map(p => p.booking.requestId)).size !== count) throw new Error("Duplicate replacement identities.");
    const oldHex = hexList(oldIds), parentHex = hexList(oldParents.map(p => p.id));
    const backup = dir + "/before-" + Date.now(); mkdirSync(backup, { mode: 0o700 });
    const tables = [
      ["DailySlipPublication", "id IN (" + parentHex + ")"],
      ["DailyBestSlipAppendBatch", "publicationId IN (" + parentHex + ")"],
      ["PublishedSlip", "id IN (" + oldHex + ")"], ["PublishedSlipLeg", "slipId IN (" + oldHex + ")"],
      ["PublishedSlipBookmakerCode", "slipId IN (" + oldHex + ")"], ["DailyBestSlipCombination", "slipId IN (" + oldHex + ")"],
      ["AutomaticBooking", "slipId IN (" + oldHex + ")"],
      ["AutomaticPickClaim", "bookingId IN (" + hexList(oldBookings.map(b => b.id)) + ")"],
    ];
    for (const [table, where] of tables) {
      const out = execFileSync("mariadb-dump", ["--socket=" + socketPath, "--user=root", "--single-transaction",
        "--no-create-info", "--skip-triggers", "--skip-add-locks", "--complete-insert", "--where=" + where, "ghprod_prod", table],
        { maxBuffer: 64 * 1024 * 1024 });
      const fd = openSync(backup + "/" + table + ".sql", "wx", 0o600); writeFileSync(fd, out); closeSync(fd);
    }
    const triggerTables = ["DailySlipPublication", "DailyBestSlipAppendBatch", "PublishedSlip", "PublishedSlipLeg", "DailyBestSlipCombination"];
    const placeholders = triggerTables.map(() => "?").join(",");
    const triggers = await admin.query("SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_MANIPULATION='DELETE' AND EVENT_OBJECT_TABLE IN (" + placeholders + ")", triggerTables);
    if (triggers.length !== 5) throw new Error("Unexpected immutable archive triggers.");
    const definitions = [];
    for (const { name } of triggers) {
      const [row] = await admin.query("SHOW CREATE TRIGGER " + safeName(name));
      definitions.push({ name, sql: row["SQL Original Statement"], mode: row.sql_mode });
      if (!definitions.at(-1).sql) throw new Error("Trigger definition unavailable.");
    }
    save(backup + "/triggers.json", definitions);
    const dropped = [];
    try {
      for (const definition of definitions) {
        await admin.query("DROP TRIGGER " + safeName(definition.name)); dropped.push(definition);
      }
      await prisma.$transaction(async tx => {
        for (const lock of ["claims", "ranks"]) {
          await tx.$executeRaw`INSERT IGNORE INTO AutomaticBudget (month) VALUES (${lock})`;
          await tx.$queryRaw`SELECT month FROM AutomaticBudget WHERE month=${lock} FOR UPDATE`;
        }
        const now = +(await tx.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`)[0].at; assertTime(now);
        const current = await tx.publishedSlip.findMany({ where: { publicationId: { in: oldParents.map(p => p.id) } }, select: { id: true } });
        if (evidenceFingerprint(current.map(s => s.id).sort()) !== evidenceFingerprint([...oldIds].sort())) throw new Error("Publication changed.");
        const used = new Map();
        for (const { band, slip } of proofs) {
          const picks = used.get(band) ?? new Set(); used.set(band, picks);
          for (const pick of slip.selections) {
            const key = claimIdentity(pick); if (picks.has(key)) throw new Error("Duplicate band pick."); picks.add(key);
          }
          if (!await eligible(tx, target, withBand(slip, band), now)) throw new Error("A replacement became stale.");
        }
        await tx.publishedSlipBookmakerCode.deleteMany({ where: { slipId: { in: oldIds } } });
        await tx.dailyBestSlipCombination.deleteMany({ where: { slipId: { in: oldIds } } });
        await tx.publishedSlipLeg.deleteMany({ where: { slipId: { in: oldIds } } });
        await tx.automaticPickClaim.deleteMany({ where: { bookingId: { in: oldBookings.map(b => b.id) } } });
        for (const b of oldBookings) {
          await tx.automaticBooking.update({ where: { id: b.id }, data: { state: "retired", slipId: null } });
        }
        await tx.publishedSlip.deleteMany({ where: { id: { in: oldIds } } });
        await tx.dailyBestSlipAppendBatch.deleteMany({ where: { publicationId: { in: oldParents.map(p => p.id) } } });
        await tx.dailySlipPublication.deleteMany({ where: { id: { in: oldParents.map(p => p.id) } } });
        const hourAt = bestSlipPublicationHour(now).hourAt, date = new Date(day);
        for (const { band, slips, limited } of plan.bands) {
          const publicationId = slipPublicationIdentity(day, band), interval = bestSlipFixtureInterval(day);
          const criteria = { ...scheduledBestSlipCriteria(day, band), slips: 32, probMin: automaticSlipMinimumProbability * 100,
            dateTo: addReportingDays(day, 1), timeFrom: interval.from.slice(11), timeTo: interval.to.slice(11),
            interval: { ...interval, zone: publicPolicy.reportingTimeZone } };
          const parent = JSON.stringify({ version: 6, oddsBand: band, day, publishedAt: now, model: null,
            criteria: serializeSlipCriteria(criteria).toString(), count: 0, searchLimited: false, partialCoverage: false });
          await tx.$executeRaw`INSERT INTO DailySlipPublication (id,eatDate,oddsBand,publishedAt,modelId,bodyJson,integrity)
            VALUES (${publicationId},${date},${band},${new Date(now)},NULL,JSON_EXTRACT(${parent},'$'),SHA2(CAST(JSON_EXTRACT(${parent},'$') AS CHAR),256))`;
          for (let index = 0; index < slips.length; index++) {
            const slip = slips[index], proof = proofs.find(p => p.band === band && p.slip === slip).booking, rank = index + 1;
            const batchId = evidenceFingerprint({ kind: "hourly-best-slip-append", publicationId, hourAt, requestId: proof.requestId });
            const body = JSON.stringify({ version: 3, hourAt, publishedAt: now, firstRank: rank, count: 1,
              searchLimited: limited, partialCoverage: false, scheduledVersion: 2, booking: proof });
            await tx.$executeRaw`INSERT INTO DailyBestSlipAppendBatch (id,publicationId,chunkId,hourAt,publishedAt,firstRank,count,bodyJson,integrity)
              VALUES (${batchId},${publicationId},${proof.requestId},${new Date(hourAt)},${new Date(now)},${rank},1,
              JSON_EXTRACT(${body},'$'),SHA2(CAST(JSON_EXTRACT(${body},'$') AS CHAR),256))`;
            const snapshot = JSON.stringify({ slip });
            const [normalized] = await tx.$queryRaw`SELECT JSON_EXTRACT(${snapshot},'$') AS snapshot`;
            const parsed = typeof normalized.snapshot === "string" ? JSON.parse(normalized.snapshot) : normalized.snapshot;
            const slipId = evidenceFingerprint({ publicationId, rank, snapshot: parsed });
            await tx.$executeRaw`INSERT INTO PublishedSlip (id,publicationId,appendBatchId,\`rank\`,snapshotJson,integrity)
              VALUES (${slipId},${publicationId},${batchId},${rank},JSON_EXTRACT(${snapshot},'$'),SHA2(CAST(JSON_EXTRACT(${snapshot},'$') AS CHAR),256))`;
            await tx.automaticPickClaim.createMany({ data: slip.selections.map(p => ({ footballDay: date, country: target.country,
              oddsBand: band, fixtureId: p.fixtureId, kickoff: new Date(p.kickoffAt), identity: claimIdentity(p), bookingId: proof.requestId })) });
            if (!await attachBooking(tx, proof, slip, slipId, day, band, now)) throw new Error("Booking attachment failed.");
            const combination = evidenceFingerprint({ kind: "band-slip-combination", oddsBand: band,
              combination: bestSlipCombinationIdentity(slip.selections), country: target.country });
            await tx.dailyBestSlipCombination.create({ data: { eatDate: date, combination, slipId } });
            await tx.publishedSlipLeg.createMany({ data: slip.selections.map(p => ({ slipId, fixtureId: p.fixtureId,
              cycleId: p.forecast.cycleId, revisionId: p.forecast.revisionId })) });
          }
        }
        assertTime(+(await tx.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`)[0].at);
      }, { isolationLevel: "ReadCommitted", timeout: 180_000, maxWait: 15_000 });
    } finally {
      for (const definition of dropped) {
        if (definition.mode !== undefined) await admin.query("SET SESSION sql_mode=?", [definition.mode]);
        await admin.query(definition.sql);
      }
    }
    console.log(JSON.stringify({ event: "replacement-published", removed: oldIds.length, published: count,
      bands: plan.bands.map(b => [b.band, b.slips.length]), backup }));
  }
} finally {
  await prisma.$disconnect();
  await admin.end();
}
