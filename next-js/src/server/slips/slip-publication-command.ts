import "server-only";

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { bestSlipPublicationHour, goalHintBusinessDay } from "../../domain/best-slip-publication-hour.ts";
import { parseReportingDate } from "../../domain/calendar.ts";
import { preMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { assertOperationAllowed, getRuntimePolicy, type EvidenceVerifier, type RuntimePolicy } from "../config/runtime-policy.ts";
import { createDatabase, DatabaseRuntime } from "../database/client.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../live/live-approvals.ts";
import { approvedOddsDisplay } from "../odds/public-odds-policy.ts";
import { waitForSlipOddsRefresh } from "../odds/slip-odds-refresh-slot.ts";
import { createDailySlipPublisher, recordBlockedScheduledSlipSlot, runDailySlipPublisher } from "./daily-slip-publication.ts";
import { SlipPublicationError } from "./published-slips.ts";
import { recoverBestSlips } from "./recover-best-slips.ts";
import { activateBestSlipPlan, runPreMatchSlipPublisher } from "./staged-best-slip-plan.ts";

export type SlipPublicationBinding = Readonly<{
  authorizeWorker(policy: RuntimePolicy): boolean | Promise<boolean>;
  verifyEvidence: EvidenceVerifier;
  createPublisher(database: DatabaseRuntime): Pick<ReturnType<typeof createDailySlipPublisher>, "publish">;
}>;

function storedSlipPublicationBinding(policy: RuntimePolicy): SlipPublicationBinding {
  const verifyEvidence: EvidenceVerifier = (reference, requirement) => ownerEvidenceVerifier(loadOwnerApprovals())(reference, requirement);
  return {
    authorizeWorker: runtime => Boolean(runtime.choices.competitionIds?.length),
    verifyEvidence,
    createPublisher: database => createDailySlipPublisher({ database, competitionIds: policy.choices.competitionIds ?? [], scheduled: true,
      verifyPublicOdds: () => approvedOddsDisplay(policy.choices.odds.rightsRef, verifyEvidence) }),
  };
}

async function externalSlipPublicationBinding(path: string, policy: RuntimePolicy) {
  const bindingModule = await import(pathToFileURL(path).href) as {
    createSlipPublicationBinding?: (policy: RuntimePolicy) => SlipPublicationBinding | Promise<SlipPublicationBinding>;
  };
  return bindingModule.createSlipPublicationBinding?.(policy);
}

export async function runSlipPublicationCommand(args: readonly string[], signal: AbortSignal) {
  const once = args.at(-1) === "--once", options = once ? args.slice(0, -1) : args;
  const recovering = options[0] === "--stored" && options[1] === "--recover-day";
  const approvedPlanHash = options[3] === "--apply-plan" && /^[a-f0-9]{64}$/u.test(options[4] ?? "") ? options[4] : undefined;
  if (recovering && (once || options.length !== 3 && (options.length !== 5 || approvedPlanHash === undefined)))
    throw new SlipPublicationError("invalid-input");
  const recoveryDate = recovering ? parseReportingDate(options[2]!) : undefined;
  const stored = options[0] === "--stored" && (options.length === 1 || recovering);
  const path = options.length === 2 && options[0] === "--binding" ? options[1] : undefined;
  if (!stored && (!path || !isAbsolute(path) || !/\.(?:mjs|ts)$/u.test(path))) throw new SlipPublicationError("invalid-input");

  const policy = getRuntimePolicy();
  const binding = stored ? storedSlipPublicationBinding(policy) : await externalSlipPublicationBinding(path!, policy);
  if (!binding || typeof binding.authorizeWorker !== "function" || typeof binding.verifyEvidence !== "function" ||
    typeof binding.createPublisher !== "function") throw new SlipPublicationError("unauthorized");
  const authorize = async () => {
    if (await binding.authorizeWorker(policy) !== true || !approvedOddsDisplay(policy.choices.odds.rightsRef, binding.verifyEvidence)) {
      throw new SlipPublicationError("unauthorized");
    }
    // Stored-only slip publication uses the approved database and odds receipts, with no provider calls.
    assertOperationAllowed(policy, "database", binding.verifyEvidence);
  };
  await authorize();
  const readOnly = recovering && approvedPlanHash === undefined;
  const database = readOnly ? new DatabaseRuntime(policy, binding.verifyEvidence, true) : createDatabase(policy, binding.verifyEvidence);
  try {
    if (await database.readiness() !== "ready") throw new SlipPublicationError("unavailable");
    const onResult = (result: unknown) => process.stdout.write(JSON.stringify(result) + "\n");
    const batch = policy.choices.preMatchBatch;
    if (stored && batch.enabled) {
      const exceptionDate = batch.exceptionDate == null ? undefined : parseReportingDate(String(batch.exceptionDate));
      const verifyPublicOdds = () => approvedOddsDisplay(policy.choices.odds.rightsRef, binding.verifyEvidence);
      if (recoveryDate !== undefined) {
        const window = preMatchBatchWindow(recoveryDate, exceptionDate, batch.processReserveMinutes);
        const report = await recoverBestSlips({ database, competitionIds: policy.choices.competitionIds ?? [], verifyPublicOdds },
          window, signal, approvedPlanHash);
        onResult(report);
        if (report.bands.some(({ status }) => status === "slot-expired" || status === "stale" || status === "unavailable"))
          throw new SlipPublicationError("unavailable");
        return;
      }
      return await runPreMatchSlipPublisher({ signal, once, onResult,
        windowForDate: date => preMatchBatchWindow(date, exceptionDate, batch.processReserveMinutes),
        async activate(window) {
          await authorize();
          return activateBestSlipPlan({ database, verifyPublicOdds }, window);
        } });
    }
    if (recoveryDate !== undefined) throw new SlipPublicationError("unauthorized");
    const publisher = binding.createPublisher(database);
    await runDailySlipPublisher({ publish: async (hourAt) => {
      await authorize();
      const slot = bestSlipPublicationHour(hourAt ?? Date.now());
      if (!stored || !policy.choices.odds.slipRefreshEnabled) return publisher.publish(hourAt);
      const status = await waitForSlipOddsRefresh(slot.hourAt, async (id) => {
        const job = await database.query(db => db.durableJob.findUnique({ where: { id }, select: { state: true } }));
        return job?.state ?? null;
      }, signal);
      const oddsRefresh = { publicationSlot: new Date(slot.hourAt).toISOString(), status };
      if (status !== "succeeded") return { day: goalHintBusinessDay(slot.hourAt), status: "unavailable", oddsRefresh,
        bandResults: await recordBlockedScheduledSlipSlot(database, slot.hourAt) };
      await authorize();
      return { ...await publisher.publish(slot.hourAt), oddsRefresh };
    } }, signal, onResult, once);
  } finally { await database.disconnect(); }
}
