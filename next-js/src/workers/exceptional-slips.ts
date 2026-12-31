import "server-only";

import { bestSlipPublicationOpen, bestSlipGenerationWindow } from "../domain/best-slip-publication-hour.ts";
import { getReportingDate, getReportingDayBounds, parseReportingDate, utcInstantFromEpochMilliseconds } from "../domain/calendar.ts";
import { assertOperationAllowed, getRuntimePolicy } from "../server/config/runtime-policy.ts";
import { createDatabase, DatabaseRuntime } from "../server/database/client.ts";
import { inspectPreMatchForecastJobs } from "../server/live/pre-match-batch-runtime.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../server/live/live-approvals.ts";
import { approvedOddsDisplay } from "../server/odds/public-odds-policy.ts";
import { discoverPools, warmBookmakerDiscovery } from "../server/slips/automatic-cohort.ts";
import { publishVerified } from "../server/slips/automatic-publication.ts";
import { bookingTargets } from "../server/slips/bookmaker-targets.ts";

// The owner authorized a single late publication on this date for BetPawa Uganda.
const day = parseReportingDate("2026-12-31");
const args = process.argv.slice(2);
if (args.length !== 1 || !["--discover", "--preview", "--apply"].includes(args[0]!)) throw new Error("Choose --discover, --preview or --apply.");
const apply = args[0] === "--apply";
const discover = args[0] === "--discover";
const policy = getRuntimePolicy();
const verifyEvidence = (reference: string, requirement: Parameters<ReturnType<typeof ownerEvidenceVerifier>>[1]) =>
  ownerEvidenceVerifier(loadOwnerApprovals())(reference, requirement);
const verifyPublicOdds = () => approvedOddsDisplay(policy.choices.odds.rightsRef, verifyEvidence);
if (!verifyPublicOdds() || !policy.choices.competitionIds?.length) throw new Error("Publication is not authorized.");
assertOperationAllowed(policy, "database", verifyEvidence);
const database = apply || discover ? createDatabase(policy, verifyEvidence) : new DatabaseRuntime(policy, verifyEvidence, true);
try {
  if (await database.readiness() !== "ready") throw new Error("Database unavailable.");
  const [clock] = await database.query(tx => tx.$queryRaw<{ at: Date }[]>`SELECT UTC_TIMESTAMP(3) AS at`);
  const at = +clock!.at, started = performance.now();
  if (getReportingDate(utcInstantFromEpochMilliseconds(at)) !== day || !bestSlipPublicationOpen(day, at) ||
    at < bestSlipGenerationWindow(day).endExclusive) throw new Error("The dated exception is closed.");
  const now = () => at + Math.floor(performance.now() - started);
  const target = (await database.query(tx => bookingTargets(tx, "UG"))).find(item => item.country === "UG" && item.providerKey === "betpawa");
  if (!target) throw new Error("The verified Uganda target is unavailable.");
  const run = await database.query(tx => tx.dailyRun.findUnique({
    where: { eatDate_slotHour: { eatDate: new Date(day), slotHour: 0 } }, select: { id: true },
  }));
  if (!run || !(await inspectPreMatchForecastJobs(database, run.id)).ready) throw new Error("No accepted forecast batch.");
  const context = { database, competitionIds: policy.choices.competitionIds, verifyPublicOdds, day, runId: run.id,
    deadline: Math.min(getReportingDayBounds(day).endExclusive, at + 2 * 3_600_000), now, staged: true, retrySearch: true, storedOnly: !discover, targetId: target.id };
  if (discover) await warmBookmakerDiscovery(context);
  const rejected = new Map<string,number>();
  const pools = await discoverPools(context, rejected);
  console.log(JSON.stringify({ event: "dated-eligibility", day, rejected: Object.fromEntries(rejected) }));
  if (discover) {
    console.log(JSON.stringify({ event: "dated-discovery", day, pools: pools.map(pool => ({ country: pool.target.country,
      eligible: pool.selections.length, partialCoverage: pool.partialCoverage })) }));
  } else {
    const result = await publishVerified(context, pools, { preview: !apply });
    console.log(JSON.stringify({ event: "dated-publication", mode: apply ? "apply" : "preview", ...result }));
  }
} finally { await database.disconnect(); }
