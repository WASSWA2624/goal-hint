# GoalHint database optimization progress

- **Updated:** 14 December 2026
- **Current stage:** Development validation; staging not started
- **Production approval:** Not requested or granted
- **Scope:** Read-only hosted measurements and local compact-intent validation

No hosted data, schemas, releases, services, schedules, or backups were changed.
This plan follows the progressive gates in
[goalhint-database-optimization.md](../prompts/goalhint-database-optimization.md).
The prior
[database audit](./database-storage-audit-2026-12-14.md) and its
[per-table inventory](./database-storage-audit-2026-12-14-tables.csv) remain
the historical baseline; the figures below are a fresh, read-only recheck.

## Current baseline

Rechecked around 09:48 UTC using the pinned SSH host key and MariaDB's existing
root options file. The database queries used metadata and eight indexed,
primary-key probes; no payloads, user records, or provider calls were returned.

| Environment | Current release / database | Physical database allocation | InnoDB metadata | Other evidence |
| --- | --- | ---: | ---: | --- |
| Production | `f9d8f01482d092e1ba3ccd966c7824947f559b6c`; `ghprod_prod` | 433,900,699,648 bytes (about 404.1 GiB) | 153 tables; about 365.77 GiB data + indexes; 125,209,323 estimated rows | `PredictionRefreshIntent`: 100,546 estimated rows, 156,172,468,224 data bytes; `.ibd` is 177,842,683,904 apparent bytes (about 165.63 GiB). |
| Staging | Same release; `ghprod_test` | 27,222,016 bytes (about 26 MiB) | 153 tables; about 9.5 MiB data + indexes; 805 estimated rows | `PredictionRefreshIntent` and `DailyRunManifest` each have zero estimated rows. |
| VPS root filesystem | Shared host | 528,219,406,336 bytes total; 465,266,872,320 used; 36,093,243,392 available (about 33.61 GiB, 93% used) | Not database-only | MariaDB and Apache were active. |

Both hosted databases reported MariaDB 11.4.14 and 107 applied migrations with
no unfinished entries. The production and staging symlinks resolve to the same
release archive. These are point-in-time measurements, not a growth rate.

The local checkout is `codex/pre-match-batch` at
`a8e6dfc125ae4cca59761193712384d510b61d38`; it is not an approved hosted
release. `origin/development` is at
`d2d8151367e3b82d13de4ad111f28b46d252e0da`, while staging and production are
at `f9d8f01482d092e1ba3ccd966c7824947f559b6c`. The development branch does not
contain the compact-intent implementation. The local feature checkout has 104
migration directories, versus 107 applied on both hosted databases.

The prior audit did not verify a complete current production backup or
off-host recovery copy, and that recovery gap remains a production blocker.

## Ranked optimization opportunities

| Rank | Candidate and root cause | Potential benefit | Risk and dependencies | Status |
| --- | --- | --- | --- | --- |
| 1 | **Compact new refresh intents.** The current feature checkout stores a reference to the shared, sealed `DailyRunManifest` rather than repeating the manifest in every refresh intent. The implementation is in [refresh-intent-archive.ts](../next-js/src/server/refresh/refresh-intent-archive.ts#L44) and the [refresh store](../next-js/src/server/refresh/refresh-mysql-store.ts#L117). | Reduces future intent-body growth. Eight indexed production probes found legacy bodies of 677,010–1,745,569 bytes; embedded manifest text was 608,088–1,701,104 bytes. The manifest accounted for 93.7% of the combined sampled body bytes. These probes are not a statistical cohort, so no whole-table savings are projected. | Low data-loss risk for the reference format because it verifies the manifest hash and reconstructs the original intent. Read-path overhead, worker compatibility, and exact production savings remain unmeasured. Deployment must use a migration-aligned, approved development/staging release. | Local unit validation passed; regression assertion added to require each compact synthetic intent to serialize smaller than its legacy form. Staging is blocked by release-branch and migration divergence. |
| 2 | **Bounded result/lifecycle history review.** Repeated result polls write batches, observations, and lifecycle receipts. | Potentially material: the audit estimated about 19.35 GiB for lifecycle observations, 11.35 GiB for provider observations, and 4.75 GiB for sync batches. Eligible rows and bytes are unknown. | High: settlement, corrections, cursors, and recovery depend on these records. The existing tool is read-only; retention approval and a verified recovery point are prerequisites to any deletion. | Keep unchanged. A small off-peak census may be proposed after environment and load review; no deletion is authorized. |
| 3 | **Supported-market filtering at ingestion.** Avoid storing data that no supported feature consumes. | Unknown until an authoritative market list and provider request/response behavior are traced. | High: market support spans ingestion, predictions, odds, published history, and settlement. Previously supported markets may still have obligations. | Investigate only; retain data until dependencies and rights are established. |
| 4 | **Expired response-cache bodies.** Expired rows can be reconciled, but deleting rows does not shrink the InnoDB file. | The prior audit measured 15,231 expired rows; the entire table was under 1 GiB then. The count and byte share need a fresh bounded measurement before any proposal. | Low logical-data risk, but little near-term capacity benefit and no direct filesystem reclaim. Rebuild needs substantial temporary space. | Defer; not the first meaningful optimization. |
| 5 | **Historical odds retention.** Large immutable odds datasets may eventually qualify for source-specific policies. | The audit estimated about 9.32 GiB for provider snapshots. No eligible deletion total is established. | High: rights, closing prices, published quotes, and replay dependencies remain unresolved; the current documentation says no purge job exists. | Retain pending an owner-approved policy and complete reader review. |

Even hypothetically removing all estimated `PredictionRefreshIntent` data would
leave about 220.32 GiB of other production data and index metadata. Reaching
50,000,000,000 bytes therefore requires separately proven optimizations or a
larger storage redesign; the target is not a reason to discard required history.

## Candidate 1 evidence and limits

The active release stores the full intent. The local code already implements
versioned compact writes and legacy hydration; this task did not replace that
logic. The new test assertion in
[prediction-refresh.test.mjs](../next-js/tests/prediction-refresh.test.mjs#L37)
checks that the compact serialized body is smaller for a two-entry synthetic
run, while existing tests verify lossless hydration, integrity validation,
foreign-job rejection, and legacy compatibility.

Eight read-only probes selected the first primary-key row at hexadecimal
prefixes `0`, `2`, `4`, `6`, `8`, `a`, `c`, and `e`. The query returned only
serialized body length, embedded manifest length, and whether `storageVersion`
was present. All eight were legacy rows. Across these probes, mean body length
was 1,006,963 bytes and mean embedded-manifest text was 943,212 bytes. This is
useful root-cause evidence, not a production savings estimate: it is a small,
hash-spaced sample, and compact body lengths were not calculated from production
payloads.

The existing [legacy-compaction rehearsal](../next-js/scripts/compact-prediction-refresh-intents.mjs#L1)
copies, verifies, and can switch tables only in an explicitly isolated
MariaDB restore. It retains the original table for rollback. It is not a
production cleanup command. A full table copy/rebuild would need temporary
space on the order of the current 165.63 GiB file plus safety headroom, while
the VPS has only 33.61 GiB available. Dropping the legacy copy would require a
separate approval and a verified recovery plan.

### Development validation

- `node --conditions=react-server --test tests/compact-prediction-refresh-intents.test.mjs tests/prediction-refresh.test.mjs tests/recommendation-publication.test.mjs`: **18 passed, 0 failed**.
- `npm run test:refresh`: **7 passed, 5 integration tests skipped**. The isolated MySQL tests require a genuine MySQL server binary via `MYSQL_TEST_SERVER_BINARY`; none was available. MariaDB and the hosted databases are not acceptable substitutes for this test harness.
- No complete MySQL integration, representative-data size comparison, database query-performance comparison, or prediction-accuracy benchmark has been established. The exact-in-memory round-trip tests show the compact form restores the same intent; this is not a staging qualification.

## Environment gates

### Development: partial

The local feature checkout contains compact intent writes and compatibility
reads. The focused unit tests pass, including the new measurable size assertion.
The owned-MySQL integration suite is still required. No local or hosted database
was modified.

### Staging: not started

The staging database has no refresh intents or run manifests, so it cannot
demonstrate storage savings from historical compaction. The deployed staging
release also lacks the compact writer. The documented `deploy-hosted.py`
procedure requires a candidate commit reachable from `origin/development` and
the approved commit at the tip of `origin/staging`. The current checkout is not
reachable from either release branch, and its migration inventory omits three
migrations present in both hosted databases. No deployment was attempted and
these gates must not be bypassed.

To resume: integrate only the reviewed compact-intent change into the
migration-aligned development release; run its real-MySQL integration suite;
advance the approved artifact through the documented staging branch and
deployment process; then qualify matching web and worker behavior, legacy
intent recovery, new compact writes, retries, publication, and rollback.
Staging's empty intent tables mean any data-size result there must be labeled
synthetic or prospective.

### Production: blocked

No production deployment, table copy, rename, delete, backup deletion, or other
database write was performed. Before proposing the first production change:

1. Complete development and staging validation for the exact artifact.
2. Obtain a current encrypted off-host production backup and verified restore
   evidence, with owner-approved RPO/RTO and retention.
3. Use an isolated, adequately sized restore for the full-table rehearsal;
   do not attempt a rebuild on the VPS with its current free space.
4. Report exact affected rows, byte reduction, locks, temporary capacity,
   rollback procedure, worker/web compatibility, and monitoring limits.
5. Present that specific plan and obtain explicit owner approval.

## Reassessment and next step

The safest first optimization remains compact writes for future refresh intents,
not immediate historical deletion. It is already implemented in the feature
checkout, and the local test now enforces a positive serialized-size reduction.
The next work is release-aligned development integration and genuine MySQL
validation. If the branch and migration prerequisites cannot be reconciled,
stop before staging. After any approved stage or production action, record
logical and physical results separately and reassess before selecting another
candidate. Do not claim the 50 GB target or a growth rate until comparable
measurements support it.
