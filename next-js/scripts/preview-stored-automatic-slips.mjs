import "server-only";
import { writeFile } from "node:fs/promises";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { automaticBestSlipOddsBands, scheduledBestSlipBands } from "../src/domain/best-slip-odds-bands.ts";
import { getRuntimePolicy } from "../src/server/config/runtime-policy.ts";
import { DatabaseRuntime } from "../src/server/database/client.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../src/server/live/live-approvals.ts";
import { approvedOddsDisplay } from "../src/server/odds/public-odds-policy.ts";
import { discoverPools } from "../src/server/slips/automatic-cohort.ts";
import { automaticChunk } from "../src/server/slips/automatic-publication.ts";
import { bookingRequest } from "../src/server/slips/automatic-booking.ts";
import { bookingTargets } from "../src/server/slips/bookmaker-targets.ts";

const day = parseReportingDate(process.argv[2]);
const output = process.argv[3];
const policy = getRuntimePolicy();
const verify = (reference, requirement) => ownerEvidenceVerifier(loadOwnerApprovals())(reference, requirement);
const verifyPublicOdds = () => approvedOddsDisplay(policy.choices.odds.rightsRef, verify);
const database = new DatabaseRuntime(policy, verify, true);
try {
  if (!verifyPublicOdds()) throw new Error("Public odds are unavailable.");
  const target = (await database.query(tx => bookingTargets(tx, "UG"))).find(t => t.country === "UG" && t.providerKey === "betpawa");
  if (!target) throw new Error("The Uganda target is unavailable.");
  const [clock] = await database.query(tx => tx.$queryRaw`SELECT UTC_TIMESTAMP(3) AS at`);
  const at = +clock.at, start = performance.now(), now = () => at + Math.floor(performance.now() - start);
  const deadline = at + 600_000;
  const context = { database, competitionIds: policy.choices.competitionIds, verifyPublicOdds, day, runId: "stored-preview",
    deadline, now, storedOnly: true, targetId: target.id };
  const pools = await discoverPools(context);
  const bookings = await database.query(tx => tx.automaticBooking.findMany({
    where: { footballDay: new Date(day), country: "UG", state: "published" }, select: { id: true, slipId: true },
  }));
  const codes = await database.query(tx => tx.publishedSlipBookmakerCode.findMany({
    where: { slipId: { in: bookings.flatMap(b => b.slipId ? [b.slipId] : []) }, bookmakerId: target.bookmakerId },
    select: { slipId: true },
  }));
  const coded = new Set(codes.map(c => c.slipId));
  const ids = new Set(bookings.filter(b => coded.has(b.slipId)).map(b => b.id));
  const bands = [];
  for (const pool of pools) for (const { id: band } of automaticBestSlipOddsBands) {
    const bandDeadline = Math.min(deadline, now() + 90_000);
    const { slips, limited } = automaticChunk(day, band, now(), pool, new Set(), () => now() < bandDeadline);
    const matching = slips.filter(slip => ids.has(bookingRequest({ day, target, band, runId: context.runId, staged: false }, slip).id));
    bands.push({ band, label: scheduledBestSlipBands.find(item => item.storageId === band).label,
      limited, exactStoredCodes: matching.length, slips: slips.map(slip => ({
      totalOdds: slip.totalOdds, averageProbability: slip.averageProbability,
      selections: slip.selections.map(pick => ({ fixtureId: pick.fixtureId, kickoffAt: pick.kickoffAt,
        home: pick.homeTeam.name, away: pick.awayTeam.name, competition: pick.competition.name,
        market: pick.family, pick: pick.selection, probability: pick.probability, odds: pick.odds,
        forecast: pick.forecast, bookmaker: target.name })),
    })) });
    console.log(JSON.stringify({ event: "stored-preview", day, band, eligible: pool.selections.length,
      candidates: slips.length, exactStoredCodes: matching.length, limited }));
  }
  if (output) await writeFile(output, JSON.stringify({ day, mode: "unpublished-stored-data-preview",
    country: target.country, bookmaker: target.name, generatedAt: new Date(now()).toISOString(), bands }, null, 2), { mode: 0o600 });
} finally {
  await database.disconnect();
}
