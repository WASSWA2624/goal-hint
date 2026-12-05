import "server-only";

import { getReportingDate, parseReportingDate, utcInstantFromEpochMilliseconds } from "../../domain/calendar.ts";
import { preMatchBatchWindow } from "../../domain/pre-match-batch.ts";
import { preMatchBatchStageEnvelope } from "../football/pre-match-batch-job.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { durableJobId, jobFingerprint } from "../jobs/job-input.ts";
import type { CycleDisplay } from "../predictions/history-contract.ts";
import { preMatchBatchSelectionScope } from "../selection/selection-input.ts";

/** Use this in public cache keys so an entry observed before release cannot outlive the boundary. */
export function forecastVisibilityPhase(asOf: number) {
  const date = getReportingDate(utcInstantFromEpochMilliseconds(asOf));
  return asOf < preMatchBatchWindow(date, date).releaseAt ? "before-exception-release" : "released";
}

/** A failed exception stays private on later dates. Ordinary runs have no release gate. */
export async function forecastEmbargoRunIds(tx: Pick<Prisma.TransactionClient, "dailyRun" | "durableJob">, asOf: number) {
  const date = getReportingDate(utcInstantFromEpochMilliseconds(asOf));
  const rows = await tx.dailyRun.findMany({ where: { eatDate: { lte: new Date(`${date}T00:00:00Z`) }, slotHour: 4,
    selectionJson: { path: "$.preMatchBatch.window.mode", equals: "exception" } }, select: { id: true, eatDate: true, selectionJson: true } });
  const runs = rows.map(({ id, eatDate, selectionJson }) => {
    const marker = selectionJson && typeof selectionJson === "object" && !Array.isArray(selectionJson) ? selectionJson.preMatchBatch : undefined;
    const { window } = preMatchBatchSelectionScope.parse(marker);
    if (window.date !== eatDate.toISOString().slice(0, 10) || window.mode !== "exception") throw new Error("Invalid staged forecast run scope.");
    const envelope = preMatchBatchStageEnvelope(preMatchBatchWindow(parseReportingDate(window.date), window.date, window.processReserveMinutes), "process");
    return { id, window, envelope, processId: durableJobId(envelope) };
  });
  const processIds = runs.filter(({ window }) => asOf >= window.releaseAt).map(({ processId }) => processId);
  const completed = processIds.length ? await tx.durableJob.findMany({ where: { id: { in: processIds }, state: "succeeded" },
    select: { id: true, finishedAt: true, envelopeJson: true } }) : [];
  const processById = new Map(completed.map((job) => [job.id, job]));
  return runs.flatMap(({ id, window, envelope, processId }) => {
    const job = processById.get(processId), finishedAt = job?.finishedAt?.getTime();
    return finishedAt !== undefined && finishedAt >= window.startAt && finishedAt <= window.deadlineAt &&
      jobFingerprint(job?.envelopeJson) === jobFingerprint(envelope) ? [] : [id];
  });
}

export function forecastRunVisible(runId: Prisma.Sql, embargoRunIds: readonly string[]) {
  return embargoRunIds.length ? Prisma.sql`${runId} NOT IN (${Prisma.join(embargoRunIds)})` : Prisma.sql`TRUE`;
}

export function visibleForecastSetSql(setId: Prisma.Sql, embargoRunIds: readonly string[]) {
  if (!embargoRunIds.length) return setId;
  return Prisma.sql`(SELECT visibleSet.id FROM PredictionSet visibleSet WHERE visibleSet.id=${setId}
    AND ${forecastRunVisible(Prisma.sql`visibleSet.runId`, embargoRunIds)})`;
}

export function visibleForecastDisplay(display: CycleDisplay | null, embargoRunIds: readonly string[]) {
  return display?.revision && embargoRunIds.includes(display.revision.runId) ? { ...display, revision: null } : display;
}
