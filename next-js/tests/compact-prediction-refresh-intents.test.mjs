import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { convertIntentRow, rehearsalOptions } from "../scripts/compact-prediction-refresh-intents.mjs";
import { evidenceFingerprint, evidenceSerialize } from "../src/server/evidence/evidence-input.ts";
import { durableJobId } from "../src/server/jobs/job-input.ts";
import { refreshArchiveJson } from "../src/server/refresh/refresh-archive.ts";
import { hydrateRefreshIntent } from "../src/server/refresh/refresh-intent-archive.ts";
import { jobEnvelope } from "./helpers/job-fixtures.mjs";

function sample() {
  const runId = randomUUID(), fixtureId = randomUUID(), cycleId = randomUUID();
  const envelope = jobEnvelope({ refresh: { runId, fixtureId, cycleId } });
  const jobId = durableJobId(envelope);
  const entry = { fixtureId, cycleId, rank: 0, kickoffAt: 2000, envelope };
  const manifest = { version: 1, runId, entries: [entry] };
  const sealed = { runId, manifestHash: evidenceFingerprint(manifest), manifestJson: evidenceSerialize(manifest) };
  const intent = { member: { jobId, manifest, entry, context: { runId, fixtureId, cycleId }, cycle: { id: cycleId }, now: 1000 },
    plan: { ai: null, modelVersionId: null, retainedHistoricalValue: 10n ** 37n }, pin: null };
  const body = evidenceSerialize(intent);
  const row = { jobId, runId, fixtureId, cycleId, body, integrity: createHash("sha256").update(body).digest("hex") };
  return { intent, sealed, row };
}

test("rehearsal arguments pin the schema, datadir and loopback endpoint and reject hosted schema names", () => {
  const args = ["copy", "--database", "intent_manifest_rehearsal", "--datadir", "/private/owned", "--port", "33088"];
  const parsed = rehearsalOptions(args);
  assert.equal(parsed.batchSize, 12);
  assert.equal(parsed.port, 33088);
  assert.equal(parsed.database, "intent_manifest_rehearsal");
  assert.throws(() => rehearsalOptions(args.map((value) => value === parsed.database ? "ghprod_prod" : value)), /isolated restore/u);
  assert.throws(() => rehearsalOptions([...args, "--batch-size", "64"]), /Batch size/u);
  assert.throws(() => rehearsalOptions(args.slice(0, -2)), /TCP port/u);
});

test("legacy conversion retains the original integrity seal and reconstructs all archived data", async () => {
  const { intent, sealed, row } = sample();
  const converted = await convertIntentRow(row, async () => sealed);
  const archive = refreshArchiveJson(converted);
  assert.equal(archive.storageVersion, 2);
  assert.equal(archive.legacyIntegrity, row.integrity);
  assert.equal(Object.hasOwn(archive.member, "manifest"), false);
  assert.deepEqual(hydrateRefreshIntent(archive, sealed), intent);
  const alreadyCompact = { ...row, body: converted, integrity: createHash("sha256").update(converted).digest("hex") };
  assert.equal(await convertIntentRow(alreadyCompact, async () => sealed), converted);
});

test("legacy conversion rejects a damaged seal, foreign job or different canonical manifest", async () => {
  const { sealed, row } = sample();
  await assert.rejects(convertIntentRow({ ...row, integrity: "b".repeat(64) }, async () => sealed), /database seal/u);
  await assert.rejects(convertIntentRow({ ...row, cycleId: randomUUID() }, async () => sealed), /owning refresh job/u);
  await assert.rejects(convertIntentRow(row, async () => ({ ...sealed, manifestHash: "b".repeat(64) })), /different run manifest/u);
});
