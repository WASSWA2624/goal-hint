import "server-only";

import type { PredictionWindowDays, ReportingDate } from "../../domain/calendar.ts";
import type { PreMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import type { ApiFootballBounds } from "../football/api-football-contract.ts";
import type { CatalogImportRequest } from "../football/catalog-contract.ts";
import type { JobEnvelope } from "../jobs/job-contract.ts";
import type { ForecastLifecyclePolicy } from "../refresh/forecast-orchestration.ts";

export class DailySelectionError extends Error {
  readonly reason: "invalid-request" | "unauthorized" | "policy-required" | "conflicting-request" |
    "lost-lease" | "incomplete-import" | "capacity-exceeded" | "unavailable";
  constructor(reason: DailySelectionError["reason"]) {
    super("Daily selection refused or unavailable; private diagnostics are withheld.");
    this.name = "DailySelectionError"; this.reason = reason;
  }
}
export const selectionFail = (reason: DailySelectionError["reason"]): never => { throw new DailySelectionError(reason); };
export const outsidePreMatchBatchCoverage = "outside-pre-match-batch";
export type DegradedSelectionAction = Readonly<{ actor: string; evidenceRef: string; policyRef: string }>;
export type PreMatchBatchSelectionScope = Readonly<{ window: PreMatchBatchWindow; processNotBefore: number }>;
export type SelectionPolicy = Readonly<{
  version: 1; evidenceRef: string; competitionIds: readonly number[]; eligibleStatuses: readonly ["scheduled"];
  degradationPolicyRef: string | null; retentionEvidenceRef: string; leaseMs: number;
  attemptsPerInvocation: number; maxFixtures: number;
  /** Immutable operational horizon; omitted preserves the original seven-date contract. */
  windowDays?: PredictionWindowDays;
  /** Nearest-kickoff refresh budget; later eligible fixtures are recorded as deferred exclusions. */
  refreshCapacity?: number;
  /** Dates the provider plan can serve, from the run date; omitted imports the complete horizon. */
  importDays?: number;
  /** Budgeted runs skip fixtures whose publication cutoff is closer than this, so queued refreshes can still finish. */
  refreshLeadMs?: number;
  /** Sealed material identity and recovery policy for new coordinated runs. */
  forecastLifecycle?: ForecastLifecyclePolicy;
  preMatchBatch?: PreMatchBatchSelectionScope;
  importBounds: Omit<ApiFootballBounds, "deadlineAt"> & Readonly<{ deadlineMs: number }>;
  refresh: Omit<JobEnvelope, "version" | "idempotencyKey" | "refresh" | "notBefore" | "expiresAt" | "priority">;
}>;
export type SelectionAuthority = Readonly<{
  authorize(policy: SelectionPolicy): void;
  verifyPolicy(policy: SelectionPolicy): boolean;
  verifyDegradedAction(action: DegradedSelectionAction, runDate: ReportingDate): boolean;
  verifyCycleEligibility(input: CycleSelectionEligibility): boolean;
}>;
export type CycleSelectionEligibility = Readonly<{
  id: string; fixtureId: string; previousCycleId: string; previousVersion: number;
  kickoffAt: number; state: "postponed" | "void"; actor: string; evidenceRef: string;
}>;
export type SelectionLease = Readonly<{ runId: string; ownerId: string; fence: number;
  /** Rejoining a committed run renews with its original sealed lease policy. */
  leaseMs?: number;
}>;
export type SelectionImport = Readonly<{ id: string; request: CatalogImportRequest; finished: boolean }>;
export type SelectionCoverage = Readonly<{
  date: string; status: string; importId: string | null; fixtureIds: readonly string[];
  reasons: readonly string[]; missingCoverage: readonly string[]; provenance: unknown;
}>;
export type SelectionEntry = Readonly<{ fixtureId: string; cycleId: string; kickoffAt: number; rank: number; envelope: JobEnvelope }>;
export type SelectionManifest = Readonly<{
  version: 1; runId: string; runDate: string; sequence: string; selectionHash: string; startInclusive: number; endExclusive: number;
  committedAt: number; partial: boolean; degradedAction: DegradedSelectionAction | null;
  coverage: readonly SelectionCoverage[]; exclusions: readonly Readonly<{ fixtureId: string; reason: string }>[];
  preMatchBatch?: PreMatchBatchSelectionScope;
  entries: readonly SelectionEntry[];
}>;
