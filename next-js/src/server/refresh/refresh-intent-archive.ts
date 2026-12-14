import "server-only";

import { evidenceFingerprint, freezeEvidence } from "../evidence/evidence-input.ts";
import { durableJobId } from "../jobs/job-input.ts";
import type { SelectionManifest } from "../selection/selection-contract.ts";
import { refreshArchiveJson } from "./refresh-archive.ts";
import { refreshFail, type RefreshIntent, type RefreshMember } from "./refresh-contract.ts";

type ManifestReference = Readonly<{ runId: string; manifestHash: string }>;
type SealedManifest = ManifestReference & Readonly<{ manifestJson: unknown }>;
type CompactMember = Omit<RefreshMember, "manifest">;
type CompactIntent = Omit<RefreshIntent, "member"> & Readonly<{
  storageVersion: 2; member: CompactMember; manifestHash: string; legacyIntegrity?: string;
}>;

const isHash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const isRunId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return refreshFail("unavailable");
  return value as Record<string, unknown>;
}

function assertManifestMember(member: CompactMember, manifest: SelectionManifest): void {
  if (manifest?.version !== 1 || manifest.runId !== member.context?.runId || !Array.isArray(manifest.entries) ||
      !member.entry || member.entry.fixtureId !== member.context.fixtureId || member.entry.cycleId !== member.context.cycleId)
    return refreshFail("unavailable");
  const entry = manifest.entries.find(({ fixtureId, cycleId }) => fixtureId === member.entry.fixtureId && cycleId === member.entry.cycleId);
  if (!entry || durableJobId(entry.envelope) !== member.jobId || evidenceFingerprint(entry) !== evidenceFingerprint(member.entry))
    return refreshFail("unavailable");
}

/** Callers verify the row's database seal before decoding the body. */
export function refreshIntentManifestReference(input: unknown): ManifestReference | null {
  const archive = record(input);
  if (!Object.hasOwn(archive, "storageVersion")) return null;
  const member = record(archive.member);
  const { runId } = record(member.context);
  if (archive.storageVersion !== 2 || !isHash(archive.manifestHash) || !isRunId(runId) || Object.hasOwn(member, "manifest") ||
      (Object.hasOwn(archive, "legacyIntegrity") && !isHash(archive.legacyIntegrity))) return refreshFail("unavailable");
  return { runId, manifestHash: archive.manifestHash };
}

export function compactRefreshIntent(intent: RefreshIntent, legacyIntegrity?: string): CompactIntent {
  const { manifest, ...member } = intent.member;
  assertManifestMember(member, manifest);
  const compact: CompactIntent = { ...intent, storageVersion: 2, member, manifestHash: evidenceFingerprint(manifest),
    ...(legacyIntegrity === undefined ? {} : { legacyIntegrity }) };
  refreshIntentManifestReference(compact);
  return compact;
}

export function hydrateRefreshIntent(input: unknown, sealed?: SealedManifest): RefreshIntent {
  const reference = refreshIntentManifestReference(input);
  if (reference === null) {
    const member = record(record(input).member);
    record(member.manifest);
    return freezeEvidence(input as RefreshIntent);
  }
  if (!sealed || sealed.runId !== reference.runId || sealed.manifestHash !== reference.manifestHash)
    return refreshFail("unavailable");
  const manifest = refreshArchiveJson(sealed.manifestJson) as SelectionManifest;
  if (evidenceFingerprint(manifest) !== reference.manifestHash) return refreshFail("unavailable");
  const { storageVersion: _version, manifestHash: _hash, legacyIntegrity: _legacy, ...intent } = input as CompactIntent;
  void _version; void _hash; void _legacy;
  assertManifestMember(intent.member, manifest);
  return freezeEvidence({ ...intent, member: { ...intent.member, manifest } });
}
