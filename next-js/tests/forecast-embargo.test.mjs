import assert from "node:assert/strict";
import test from "node:test";
import { parseReportingDate } from "../src/domain/calendar.ts";
import { preMatchBatchWindow } from "../src/domain/pre-match-batch.ts";
import { preMatchBatchStageEnvelope } from "../src/server/football/pre-match-batch-job.ts";
import { durableJobId } from "../src/server/jobs/job-input.ts";
import { forecastEmbargoRunIds, forecastVisibilityPhase } from "../src/server/matches/forecast-embargo.ts";

const date = parseReportingDate("2026-12-05");
const window = preMatchBatchWindow(date, date);
const runId = "a7978cc6-d097-4bdb-b9c3-b19e49d0ab5a";
const envelope = preMatchBatchStageEnvelope(window, "process");
const processJob = { id: durableJobId(envelope), finishedAt: new Date(window.deadlineAt - 1), envelopeJson: envelope };

function transaction(completed) {
  return {
    dailyRun: { findMany: async ({ where }) => {
      assert.equal(where.slotHour, 4);
      assert.equal(where.selectionJson.equals, "exception");
      return [{ id: runId, eatDate: new Date(`${date}T00:00:00Z`),
        selectionJson: { preMatchBatch: { window, processNotBefore: window.startAt } } }];
    } },
    durableJob: { findMany: async ({ where }) => {
      assert.deepEqual(where.id.in, [processJob.id]);
      assert.equal(where.state, "succeeded");
      return completed;
    } },
  };
}

test("the public cache and projection change at 07:00 only after a timely successful exact process", async () => {
  const tx = transaction([processJob]);
  assert.notEqual(forecastVisibilityPhase(window.releaseAt - 1), forecastVisibilityPhase(window.releaseAt));
  assert.deepEqual(await forecastEmbargoRunIds(tx, window.releaseAt - 1), [runId]);
  assert.deepEqual(await forecastEmbargoRunIds(tx, window.releaseAt), []);
});

test("an unsuccessful, late or mismatched process does not release the stored forecast on a later date", async () => {
  const cases = [[], [{ ...processJob, finishedAt: new Date(window.deadlineAt + 1) }],
    [{ ...processJob, envelopeJson: { ...envelope, expiresAt: envelope.expiresAt + 1 } }]];
  for (const jobs of cases) assert.deepEqual(await forecastEmbargoRunIds(transaction(jobs), window.releaseAt + 86_400_000), [runId]);
});
