import "server-only";

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { parseReportingDate } from "../../domain/calendar.ts";
import { preMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { assertOperationAllowed, getRuntimePolicy, type EvidenceVerifier, type RuntimePolicy } from "../config/runtime-policy.ts";
import { createDatabase, DatabaseRuntime } from "../database/client.ts";
import { loadOwnerApprovals, ownerEvidenceVerifier } from "../live/live-approvals.ts";
import { approvedOddsDisplay } from "../odds/public-odds-policy.ts";
import { createDailySlipPublisher, runDailySlipPublisher } from "./daily-slip-publication.ts";
import { rollingCadence } from "./publication-window.ts";
import { SlipPublicationError } from "./published-slips.ts";
import { recoverBestSlips } from "./recover-best-slips.ts";
import { createBestSlipPlanActivator, runPreMatchSlipPublisher } from "./staged-best-slip-plan.ts";

export type SlipPublicationBinding = Readonly<{
  authorizeWorker(policy: RuntimePolicy): boolean | Promise<boolean>;
  verifyEvidence: EvidenceVerifier;
  createPublisher(database: DatabaseRuntime): Pick<ReturnType<typeof createDailySlipPublisher>, "publish">;
}>;

function storedSlipPublicationBinding(policy: RuntimePolicy, signal: AbortSignal): SlipPublicationBinding {
  const verifyEvidence: EvidenceVerifier = (reference, requirement) => ownerEvidenceVerifier(loadOwnerApprovals())(reference, requirement);
  return {
    authorizeWorker: runtime => Boolean(runtime.choices.competitionIds?.length),
    verifyEvidence,
    createPublisher: database => createDailySlipPublisher({ database, signal, competitionIds: policy.choices.competitionIds ?? [],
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
  const rolling = once && options.length === 2 && options[0] === "--stored" && options[1] === "--rolling-slot";
  const recovering = options[0] === "--stored" && options[1] === "--recover-day";
  const approvedPlanHash = options[3] === "--apply-plan" && /^[a-f0-9]{64}$/u.test(options[4] ?? "") ? options[4] : undefined;
  if (recovering && (once || options.length !== 3 && (options.length !== 5 || approvedPlanHash === undefined)))
    throw new SlipPublicationError("invalid-input");
  const recoveryDate = recovering ? parseReportingDate(options[2]!) : undefined;
  const stored = options[0] === "--stored" && (options.length === 1 || recovering || rolling);
  const path = options.length === 2 && options[0] === "--binding" ? options[1] : undefined;
  if (!stored && (!path || !isAbsolute(path) || !/\.(?:mjs|ts)$/u.test(path))) throw new SlipPublicationError("invalid-input");

  const policy = getRuntimePolicy();
  if (rolling && !rollingCadence()) return;
  const binding = stored ? storedSlipPublicationBinding(policy, signal) : await externalSlipPublicationBinding(path!, policy);
  if (!binding || typeof binding.authorizeWorker !== "function" || typeof binding.verifyEvidence !== "function" ||
    typeof binding.createPublisher !== "function") throw new SlipPublicationError("unauthorized");
  const authorize = async () => {
    if (await binding.authorizeWorker(policy) !== true || !approvedOddsDisplay(policy.choices.odds.rightsRef, binding.verifyEvidence)) {
      throw new SlipPublicationError("unauthorized");
    }
    // Discovery and strict booking also require an active verified target and a funded worker budget.
    assertOperationAllowed(policy, "database", binding.verifyEvidence);
  };
  await authorize();
  const readOnly = recovering && approvedPlanHash === undefined;
  const database = readOnly ? new DatabaseRuntime(policy, binding.verifyEvidence, true) : createDatabase(policy, binding.verifyEvidence);
  try {
    if (await database.readiness() !== "ready") throw new SlipPublicationError("unavailable");
    const onResult = (result: unknown) => process.stdout.write(JSON.stringify(result) + "\n");
    const batch = policy.choices.preMatchBatch;
    if (stored && batch.enabled && !rolling) {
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
      const activate = createBestSlipPlanActivator({ database, verifyPublicOdds, signal, competitionIds: policy.choices.competitionIds ?? [] });
      return await runPreMatchSlipPublisher({ signal, once, onResult,
        windowForDate: date => preMatchBatchWindow(date, exceptionDate, batch.processReserveMinutes),
        async activate(window, retry) {
          await authorize();
          return activate(window, retry);
        } });
    }
    if (recoveryDate !== undefined) throw new SlipPublicationError("unauthorized");
    const publisher = binding.createPublisher(database);
    await runDailySlipPublisher({ publish: async (hourAt) => {
      await authorize();
      return publisher.publish(hourAt);
    } }, signal, onResult, once);
  } finally { await database.disconnect(); }
}
