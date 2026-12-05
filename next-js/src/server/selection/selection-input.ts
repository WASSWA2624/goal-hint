import "server-only";

import { z } from "zod";
import { createPredictionWindow, getReportingDate, parseReportingDate, utcInstantFromEpochMilliseconds, type PredictionWindowDays } from "../../domain/calendar.ts";
import { maximumCompetitionScope } from "../../domain/feed-query.ts";
import { preMatchBatchForecastDeadline, preMatchBatchProcessReserve, preMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { freezeEvidence } from "../evidence/evidence-input.ts";
import { parseCatalogImportRequest } from "../football/catalog-input.ts";
import { jobHash, jobInstant, jobVersion, parseJobEnvelope } from "../jobs/job-input.ts";
import { forecastLifecyclePolicy } from "../refresh/forecast-orchestration.ts";
import { selectionFail, type CycleSelectionEligibility, type DegradedSelectionAction, type SelectionPolicy } from "./selection-contract.ts";

const ref = z.string().min(1).max(512).regex(/^[^\p{Cc}]+$/u);
const actor = z.string().min(1).max(128).regex(/^[^\p{Cc}]+$/u);
export const SELECTION_HOUR_MS = 3_600_000;
export function hourlySelectionWindow(scheduledFor: number, days: PredictionWindowDays = 7) {
  const at = utcInstantFromEpochMilliseconds(scheduledFor), window = createPredictionWindow(getReportingDate(at), days);
  const slotHour = (at - window.startInclusive) / SELECTION_HOUR_MS;
  if (!Number.isInteger(slotHour) || slotHour < 1 || slotHour > 23) return selectionFail("invalid-request");
  return { window, slotHour };
}
export const scheduledHourlySelection = z.strictObject({ scheduledFor: jobInstant }).refine(({ scheduledFor }) => {
  try { return hourlySelectionWindow(scheduledFor).slotHour > 0; } catch { return false; }
});

export const scheduledSelection = z.strictObject({ scheduledFor: jobInstant }).refine(({ scheduledFor }) => {
  try { return selectionWindow(scheduledFor).startInclusive === scheduledFor; } catch { return false; }
});
export function selectionWindow(scheduledFor: number, days: PredictionWindowDays = 7) {
  const at = utcInstantFromEpochMilliseconds(scheduledFor), window = createPredictionWindow(getReportingDate(at), days);
  if (at !== window.startInclusive) return selectionFail("invalid-request");
  return window;
}
export function parseSelection<Value>(schema: z.ZodType<Value>, value: unknown): Value {
  try { return freezeEvidence(schema.parse(value)); } catch { return selectionFail("invalid-request"); }
}
export const degradedActionSchema = z.strictObject({ actor, evidenceRef: ref, policyRef: ref });
export function parseDegradedAction(input: unknown): DegradedSelectionAction { return parseSelection(degradedActionSchema, input); }
export function parseCycleSelectionEligibility(input: unknown): CycleSelectionEligibility {
  return parseSelection(z.strictObject({ id: jobHash, fixtureId: z.uuid(), previousCycleId: z.uuid(), previousVersion: jobVersion,
    kickoffAt: jobInstant, state: z.enum(["postponed", "void"]), actor, evidenceRef: ref }), input);
}
export const preMatchBatchSelectionScope = z.strictObject({
  window: z.strictObject({ date: z.iso.date().refine(value => !value.startsWith("0000")), mode: z.enum(["daily", "exception"]),
    startAt: jobInstant, prepareDeadlineAt: jobInstant, deadlineAt: jobInstant, releaseAt: jobInstant, firstKickoffAt: jobInstant,
    endKickoffExclusive: jobInstant, processReserveMinutes: z.number().int().min(preMatchBatchProcessReserve.minimumMinutes)
      .max(preMatchBatchProcessReserve.maximumMinutes) }),
  processNotBefore: jobInstant,
}).transform(({ window, processNotBefore }, context) => {
  const date = parseReportingDate(window.date);
  const expected = preMatchBatchWindow(date, window.mode === "exception" ? date : undefined, window.processReserveMinutes);
  const valid = window.startAt === expected.startAt && window.prepareDeadlineAt === expected.prepareDeadlineAt && window.deadlineAt === expected.deadlineAt &&
    window.releaseAt === expected.releaseAt && window.firstKickoffAt === expected.firstKickoffAt &&
    window.endKickoffExclusive === expected.endKickoffExclusive && processNotBefore >= window.startAt && processNotBefore < preMatchBatchForecastDeadline(expected);
  if (valid) return { window: expected, processNotBefore };
  context.addIssue({ code: "custom", message: "Invalid pre-match batch scope." });
  return z.NEVER;
});
const policy = z.strictObject({ version: z.literal(1), evidenceRef: ref,
  competitionIds: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(maximumCompetitionScope)
    .refine((ids) => new Set(ids).size === ids.length), eligibleStatuses: z.tuple([z.literal("scheduled")]),
  degradationPolicyRef: ref.nullable(), retentionEvidenceRef: ref, leaseMs: z.number().int().min(1000).max(120_000),
  attemptsPerInvocation: z.number().int().min(1).max(4), maxFixtures: z.number().int().min(1).max(10_000),
  windowDays: z.union([z.literal(7), z.literal(8)]).optional(),
  // Optional nearest-kickoff budget priority; omitted keeps every eligible fixture.
  refreshCapacity: z.number().int().min(0).max(10_000).optional(),
  // Optional provider date horizon; later dates stay explicit missing coverage without a request.
  importDays: z.number().int().min(1).max(8).optional(),
  // Optional minimum time before the publication cutoff; omitted keeps the cutoff itself as the limit.
  refreshLeadMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
  forecastLifecycle: forecastLifecyclePolicy.optional(),
  preMatchBatch: preMatchBatchSelectionScope.optional(),
  importBounds: z.strictObject({ priority: z.literal("daily-inputs"), deadlineMs: z.number().int().min(100).max(3_600_000),
    timeoutMs: z.number().int().positive(), maxRequests: z.number().int().positive(), maxPages: z.number().int().positive(),
    maxRows: z.number().int().positive(), maxResponseBytes: z.number().int().positive(),
    retry: z.strictObject({ maxAttempts: z.number().int().positive(), baseDelayMs: z.number().int().nonnegative(), maxDelayMs: z.number().int().nonnegative() }),
    cacheMaxAgeMs: z.number().int().nonnegative() }), refresh: z.unknown(),
}).refine((value) => (value.importDays ?? value.windowDays ?? 7) <= (value.windowDays ?? 7));
export function parseSelectionPolicy(input: unknown): SelectionPolicy {
  if (input === null || input === undefined) return selectionFail("policy-required");
  const value = parseSelection(policy, input);
  const refresh = value.refresh as Record<string, unknown>;
  const template = parseJobEnvelope({ ...refresh, version: 1, idempotencyKey: "0".repeat(64), refresh: null,
    notBefore: Date.UTC(2026, 0, 1), expiresAt: Date.UTC(2027, 0, 1), priority: 0 });
  if (!refresh || Object.keys(refresh).some((key) => !["type", "handlerVersion", "payload", "maxAttempts", "timeoutMs", "leaseMs", "fallbackReserveMs", "backoff"].includes(key))) return selectionFail("invalid-request");
  const { deadlineMs, ...bounds } = value.importBounds;
  parseCatalogImportRequest({ id: "00000000-0000-4000-8000-000000000000", selection: { kind: "fixtures", query: { date: "2026-10-07" } },
    retentionEvidenceRef: value.retentionEvidenceRef, bounds: { ...bounds, deadlineAt: Date.UTC(2026, 0, 1) + deadlineMs } });
  return freezeEvidence({ ...value, refresh: { type: template.type, handlerVersion: template.handlerVersion, payload: template.payload,
    maxAttempts: template.maxAttempts, timeoutMs: template.timeoutMs, leaseMs: template.leaseMs,
    fallbackReserveMs: template.fallbackReserveMs, backoff: template.backoff } }) as SelectionPolicy;
}
