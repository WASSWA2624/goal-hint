# GoalHint database optimization progress

- **Updated:** 14 December 2026
- **Current stage:** Compact result/lifecycle receipt storage deployed to staging; representative-data pipeline qualification remains blocked
- **Development base:** `b6b6cbefe44a1590b9619177a31964b843591a8d`
- **Staging candidate:** `759f7cb94454ee465b366e30287d9c592ad31a49`; build `mrhzbAw0h8wgIkr0wgss6`
- **Validation runtime:** Node.js 24.18.1, npm 11.16.0, isolated MySQL 8.4.13
- **Production approval:** Not requested or granted
- **Scope:** Development and staging validation; production remains blocked

Staging now runs the validated development candidate. Its reviewed
receipt-shape migration was applied and the 108-migration ledger verified. No
historical or user data was changed, provider schedules were not enabled, and
production and backups were not changed.
This plan follows the progressive gates in
[goalhint-database-optimization.md](../prompts/goalhint-database-optimization.md).
The prior
[database audit](./database-storage-audit-2026-12-14.md) and its
[per-table inventory](./database-storage-audit-2026-12-14-tables.csv) remain
the historical baseline; the figures below are a fresh, read-only recheck.

## Pre-deployment storage baseline

Rechecked around 09:48 UTC using the pinned SSH host key and MariaDB's existing
root options file. The database queries used metadata and eight indexed,
primary-key probes; no payloads, user records, or provider calls were returned.

| Environment | Release / database at audit time | Physical database allocation | InnoDB metadata | Other evidence |
| --- | --- | ---: | ---: | --- |
| Production | `f9d8f01482d092e1ba3ccd966c7824947f559b6c`; `ghprod_prod` | 433,900,699,648 bytes (about 404.1 GiB) | 153 tables; about 365.77 GiB data + indexes; 125,209,323 estimated rows | `PredictionRefreshIntent`: 100,546 estimated rows, 156,172,468,224 data bytes; `.ibd` is 177,842,683,904 apparent bytes (about 165.63 GiB). |
| Staging | Same release; `ghprod_test` | 27,222,016 bytes (about 26 MiB) | 153 tables; about 9.5 MiB data + indexes; 805 estimated rows | `PredictionRefreshIntent` and `DailyRunManifest` each have zero estimated rows. |
| VPS root filesystem | Shared host | 528,219,406,336 bytes total; 465,266,872,320 used; 36,093,243,392 available (about 33.61 GiB, 93% used) | Not database-only | MariaDB and Apache were active. |

Both hosted databases reported MariaDB 11.4.14 and 107 applied migrations with
no unfinished entries at the 09:48 UTC audit. At that time, production and
staging symlinks resolved to the same release archive. These are point-in-time
measurements, not a growth rate. Staging has since advanced to the candidate
above and applied the new migration; production remains at its audited release
and 107-migration ledger.

At the prior baseline, development and staging both contained
`b6b6cbefe44a1590b9619177a31964b843591a8d`; production remains at
`f9d8f01482d092e1ba3ccd966c7824947f559b6c`. The three migration directories
previously missing from the feature checkout were reconciled without editing
or replaying applied migrations. The new
`20261214115300_compact_result_observation_bodies` migration changes only the
accepted JSON shapes for legacy and compact receipt bodies. Development and
staging now have 108 verified migrations; the migration has not been applied
to production.

The prior audit did not verify a complete current production backup or
off-host recovery copy, and that recovery gap remains a production blocker.

## Revised objective and historical-data findings

The fixed 50 GB target is superseded. The objective is to minimize storage only
where measured savings do not compromise prediction quality, published
history, settlement, recovery, user data, or application behavior.

| Data and use | Before cleanup | After cleanup | Evidence and limitation |
| --- | --- | --- | --- |
| Stored fixture kickoff span | 2015-03-12 through 2027-06-13; about 12.25 years including future fixtures at the audit date | Unchanged; no fixture history was removed | The audit estimated 1,217,235 `FootballFixture` rows. The span is not 12.25 years of completed results. |
| Local Engine history | Up to 730 days before each forecast cutoff; 180-day recency half-life; at most 1,500 eligible results | Unchanged | The reader requires same-competition, point-in-time, verified regulation results and excludes the target fixture. The fit requires effective support of 30 competition results and six per team. |
| Recommendation history | Up to 120 days and eight matches per team | Unchanged | This separate recent-form input does not establish a safe retention period for other readers. |
| Minimum reliable retention | Not established | Not established | No real-data shorter-window accuracy comparison is available. The selected AI model/calibration provenance and approved chronological evaluation protocol remain unresolved; synthetic tests do not establish an accuracy-preserving cutoff. |
| New result/lifecycle receipts | Each observation was repeated in the sealed batch and two receipt bodies | Development and staging write compact v2 receipts referencing the sealed batch; legacy rows remain readable | One synthetic fixture measured serialized JSON of 994→384 bytes for `ResultProviderObservation` and 1,090→530 for `FixtureLifecycleObservation`. No historical backfill or production storage measurement has occurred. |
| Physical database storage | Production 433,900,699,648 bytes at the baseline above | No cleanup or rebuild; unchanged and not remeasured | No physical disk space has been reclaimed. |

These are model input bounds, not deletion authorization. The current model
does not consume fixture results older than 730 days for a live fit, but
published forecasts, historical reads, result corrections, settlement,
replay, and other evidence consumers can have different retention needs. The
minimum period that preserves reliable predictions must be established with a
frozen, point-in-time dataset and a qualified chronological comparison before
shortening the model window or deleting older records.

The API-Football inventory describes endpoint-specific normalized and raw
fields. Its current raw-data policy preserves successful provider payloads,
including unfamiliar nested fields, for source-history and schema-change
detection; it does not claim that every adapter stores every raw field. Removing
archived fields is therefore a lossy schema/retention change, not a harmless
projection cleanup. No API payload or historical source page was changed.

Expired `PublicResponseCache` rows remain the clearest low-risk logical cleanup
candidate. The live worker already calls the bounded reconciler with batches
of 100, and the operator command is bounded. The isolated MySQL cache suite's
maintenance-command subtest passed; the same run had two other failures outside
that subtest: an unordered immutable-row comparison and an active-lifetime/as-of
comparison. The prior 15,231-row count and whole-table allocation are not a
current expired-subset measurement. Deleting expired rows does not reclaim
InnoDB file space; rebuilding the table requires separate capacity, staging,
recovery, and production-approval checks.

Development also now stores each incoming result observation once in its sealed
`ResultSyncBatch`; new `ResultProviderObservation` and
`FixtureLifecycleObservation` rows retain compact metadata and a source
reference. Lifecycle reads verify the batch seal and reconstruct the exact
legacy-shaped receipt. The versioned shape-check migration preserves legacy
rows. Genuine-MySQL result synchronization (27 tests) and history-compaction
(17 tests) pass, including reconstruction and the compact lifecycle status
used by the census. For one synthetic observation, serialized JSON across the
two receipt bodies fell from 2,084 to 914 bytes: 994→384 bytes for
`ResultProviderObservation` and 1,090→530 for `FixtureLifecycleObservation`.
This is one synthetic payload-size comparison, not MariaDB physical allocation
or a production-wide savings estimate; it is a future-growth reduction, not
historical compaction.

## Ranked optimization opportunities

| Rank | Candidate and root cause | Potential benefit | Risk and dependencies | Status |
| --- | --- | --- | --- | --- |
| 1 | **Compact new refresh intents.** Development stores a reference to the shared, sealed `DailyRunManifest` rather than repeating it in every refresh intent. The implementation is in [refresh-intent-archive.ts](../next-js/src/server/refresh/refresh-intent-archive.ts#L44) and the [refresh store](../next-js/src/server/refresh/refresh-mysql-store.ts#L117). | Reduces future intent-body growth. Eight indexed production probes found legacy bodies of 677,010–1,745,569 bytes; embedded manifest text was 608,088–1,701,104 bytes. The manifest accounted for 93.7% of the combined sampled body bytes. These probes are not a statistical cohort, so no whole-table savings are projected. | The reader validates the shared manifest hash and reconstructs the original intent. Production read-path overhead and savings remain unmeasured. Staging has no intent or manifest rows, so any staged size result must use labeled synthetic data. | Deployed to staging; historical compaction and representative measurements remain pending. |
| 2 | **Bounded result/lifecycle history review.** Development and staging now write compact v2 result/lifecycle receipts, keeping the complete observation once in its sealed batch; legacy rows remain readable. | The audit estimated about 19.35 GiB for lifecycle observations, 11.35 GiB for provider observations, and 4.75 GiB for sync batches. Actual duplicate bytes and historical candidates are unknown. | High: settlement, corrections, cursors, and recovery depend on these records. The census remains read-only; historical deletion needs a qualified staging run, retention approval, and verified recovery. | Compact writers and the shape migration are deployed to staging. No historical purge, production rollout, or physical reclaim. |
| 3 | **Supported-market filtering at ingestion.** Avoid storing data that no supported feature consumes. | Unknown until an authoritative market list and provider request/response behavior are traced. | High: market support spans ingestion, predictions, odds, published history, and settlement. Previously supported markets may still have obligations. | Investigate only; retain data until dependencies and rights are established. |
| 4 | **Expired response-cache bodies.** The worker already runs bounded reconciliation, and the operator command supports bounded batches. | The prior audit measured 15,231 expired rows; the whole table was under 1 GiB then. Current expired rows and their bytes are unmeasured. | Low logical-data risk. Row deletion does not shrink the InnoDB file; rebuild needs separate temporary-space and approval checks. | Existing cleanup retained; no new deletion or rebuild performed. |
| 5 | **Historical odds retention.** Large immutable odds datasets may eventually qualify for source-specific policies. | The audit estimated about 9.32 GiB for provider snapshots. No eligible deletion total is established. | High: rights, closing prices, published quotes, and replay dependencies remain unresolved; the current documentation says no purge job exists. | Retain pending an owner-approved policy and complete reader review. |

Even hypothetically removing all estimated `PredictionRefreshIntent` data would
leave about 220.32 GiB of other production data and index metadata. The
remaining large tables need separate dependency, capacity, and recovery
analysis; this estimate does not justify discarding required history.

## Candidate 1 evidence and limits

The active hosted release stores the full intent. Development implements
versioned compact writes and legacy hydration. The test assertion in
[prediction-refresh.test.mjs](../next-js/tests/prediction-refresh.test.mjs#L37)
checks that the compact serialized body is smaller for a synthetic run, while
tests verify lossless hydration, integrity validation, foreign-job rejection,
legacy compatibility, and the saved-legacy/compact mixed-run path.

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

- Compact-intent, refresh, and recommendation tests on the pinned runtime: **57 passed, 0 failed, 0 skipped**, including the genuine isolated MySQL integration cases. No external provider calls were made.
- Compact result/lifecycle receipt storage and its census compatibility: **27 result-sync and 17 history-compaction tests passed**, with genuine isolated MySQL and no skips. One synthetic result reduced the two receipt bodies from 2,084 to 914 serialized JSON bytes (1,170 bytes, 56.1%); this is not physical allocation or a production estimate.
- Related worker, selection, publication, slips, and settlement regression/integration suites on isolated MySQL: **285 passed, 0 failed, 0 skipped**.
- Historical prediction reads: **23 passed**; predictor registry and chronology integration: **12 passed**; prediction-model, walk-forward, and slip-accuracy regressions: **126 passed**, all with no skips. One predictor run timed out during migration startup while other MySQL suites were running; the isolated rerun passed.
- `npm run db:generate`, `npm run db:validate`, `npm run typecheck`, and changed-file ESLint: **passed** on Node.js 24.18.1 / npm 11.16.0. A Node 26 build also passed with two existing dynamic-filesystem tracing warnings in the downloads catalog. Candidate `759f7cb94454ee465b366e30287d9c592ad31a49` was packaged on pinned Node.js 24.18.1 / npm 11.16.0 as a 45,709,642-byte ZIP (43.6 MiB, 8,918 files); SHA-256 `d20ea3fdbec28ae39660dbfe0c452356db36c6f4db5c7650daa023dc0cb7ca9a`.
- Full-repository ESLint reports one existing purity error in `tests/helpers/rendering/checkout/app/[locale]/subscribe/page.tsx` (`Date.now()` during render).
- Earlier full unit suite on the pinned runtime: **3,901 passed, 29 failed, 1 skipped**. Failures were in unchanged account, checkout, locale, matches/feed, and page-loading tests. This suite was not rerun for the compact-receipt follow-up, so it is not a full-suite result for candidate `759f7cb9`.
- A physical database or query-performance comparison and a prediction-accuracy benchmark have not been established. The synthetic serialization assertion demonstrates a smaller body, not a production savings estimate.

## Environment gates

### Development: compact-intent and compact-receipt validation passed

The development base is `b6b6cbefe44a1590b9619177a31964b843591a8d`; candidate
`759f7cb94454ee465b366e30287d9c592ad31a49` adds compact result/lifecycle
receipts while retaining legacy hydration and uses the sealed batch as the
single full-observation source.
Migration validation, typecheck, targeted lint, production build, result-sync
(43 tests), prediction-history (23 tests), history-compaction (17 tests), and
November replay-store integration (1 test) passed on the pinned runtime and
isolated MySQL 8.4.13. No provider calls were made. The build retains two
existing dynamic-filesystem tracing warnings in the downloads catalog. The
previous full unit suite and repository lint still have the unrelated failures
listed above; they were not rerun for this follow-up.

### Staging: deployed; data-pipeline qualification is limited

`origin/staging` was fast-forwarded from
`b6b6cbefe44a1590b9619177a31964b843591a8d` to candidate
`759f7cb94454ee465b366e30287d9c592ad31a49` and deployed over strict,
verified SSH. The preview showed 31 additions, 221 changed files, and 29
obsolete files; 3,354,691 bytes were transferred. The receiver applied
`20261214115300_compact_result_observation_bodies`, then verified all 108
required MariaDB migrations and the candidate build `mrhzbAw0h8wgIkr0wgss6`.
Its HTTPS release checks passed. Post-deployment browser visits loaded Matches,
Best Slips, and Builder. Matches showed “Fixture data unavailable,” and Best
Slips showed its empty state, consistent with staging's limited data and
disabled provider jobs.

Staging provider jobs remain disabled. No representative staging rows were
inserted: there is no validated staging seed/cleanup facility, and a live
pipeline run would require trusted fixture ingestion and controlled worker
execution. The compact/legacy, worker, generation, publication, slips,
settlement, and historical-read paths were instead exercised by the passing
isolated genuine-MySQL suites listed above. Those tests are not a substitute
for staged end-to-end data, storage-efficiency measurements, or live worker
qualification. The migration changed the accepted receipt JSON shapes and
recorded its ledger entry; no historical rows were compacted or deleted. The
receiver removed the prior active installation after the candidate passed its
smoke checks; it retains failure-time recovery, but post-success rollback was
not rehearsed. A rollback release must be rebuilt from the prior commit.

#### Staging optimization measurements

The staging rollout applied one schema migration but did not compact records,
rebuild tables, or intentionally reclaim database storage. The latest
read-only `information_schema` query reported 153 InnoDB tables, 807 estimated
rows, 9,977,856 bytes of data plus indexes, and 14,172,160 bytes including
`DATA_FREE`. The prior audit reported 805 estimated rows, the same data-plus-
index estimate, and 27,222,016 bytes including `DATA_FREE`. The metadata
difference is in estimated free space; it is not a physical-reclamation
measurement. Direct `du` of the staging schema directory was denied to the
deployment account.

| Metric | Pre-deployment baseline | Post-deployment measurement | Interpretation |
| --- | --- | --- | --- |
| Staging schema directory allocation | 27,222,016 bytes | Not measurable by the deployment account | No filesystem savings established |
| Staging InnoDB data + index estimate | 9,977,856 bytes | 9,977,856 bytes | No estimated data/index reduction |
| Staging `DATA_FREE` estimate | 17,244,160 bytes | 4,194,304 bytes | 13,049,856-byte metadata decrease; not proven reclaimed disk |
| Production database allocation | 433,900,699,648 bytes in the pre-deployment audit | Not remeasured; no production writes | No production savings established |
| VPS root filesystem used | 465,266,872,320 bytes | 467,084,873,728 bytes | 1,818,001,408 bytes more used; cause not attributed |
| VPS root filesystem available | 36,093,243,392 bytes | 34,275,241,984 bytes | 1,818,001,408 bytes less available |
| Refresh-intent file size / database growth | Not established as a current comparison | Not remeasured | No savings or growth rate claimed |

No physical database bytes are claimed as recovered. The staging directory
could not be measured after deployment, and root filesystem usage increased
between snapshots. The compact serialization tests establish smaller synthetic
payloads, not an observed table or filesystem reduction. Prediction accuracy
and calibration were exercised in isolated regression suites; no
staging-data or production accuracy comparison was possible.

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

The pre-deployment audit showed 36,093,243,392 bytes free on the VPS and a
177,842,683,904-byte apparent `PredictionRefreshIntent` file. A single
additional copy at the current file size would exceed the available space by
at least 141,749,440,512 bytes (132.01 GiB), before temporary sort space,
transaction logs, safety headroom, or rollback capacity. This is a lower-bound
shortfall, not a complete rebuild estimate. No production table rebuild,
physical reclamation, or storage purchase was attempted; an adequately sized
off-server restore and measured rehearsal are prerequisites.

## Reassessment and next step

The compact refresh-intent and result/lifecycle writers are now deployed to
staging, but the staging database has no refresh intents or run manifests.
Historical compaction, live pipeline qualification, comparative storage
measurements, and rollback rehearsal remain unverified; do not treat isolated
MySQL tests or the successful web smoke as substitutes. A controlled,
removable synthetic-fixture method and a measured isolated MariaDB rehearsal
are needed before staging can pass the historical compaction gate.

Development's exact MySQL, worker, slip, settlement, type-check, and package
gates pass. Production remains blocked by incomplete staging qualification,
missing verified off-host backup/restore evidence, absent owner approval, and
insufficient on-host scratch capacity. No database physical bytes have been
reclaimed, no fixed size target applies, and no daily growth rate is
established. Measure logical reduction, reusable tablespace, filesystem
reclamation, backup/cache storage, and growth separately; never project the
eight-record sample to the full production table.
