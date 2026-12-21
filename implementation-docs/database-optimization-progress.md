# GoalHint database optimization progress

- **Updated:** 21 December 2026
- **Current stage:** The production compact v2 result/lifecycle writer and reader are deployed after both MariaDB shape checks were restored and migration `20261214115300_compact_result_observation_bodies` was verified complete. Retention schedules resumed after the copy operations but failed startup checks on 20 December. No historical receipt backfill or physical observation-table compaction was performed; large live prediction, settlement and observation tables remain protected.
- **Production target:** `server2.goalhint.com` (`104.207.86.22:21098`), database `ghprod_prod`
- **Production approval:** Owner authorization for the scoped cleanup was provided 14 December 2026
- **Scope:** Enforce the rolling football-history cutoff, retain essential user/financial/published/settlement data, and reclaim safe physical storage without a fixed database-size target

The prior [database audit](./database-storage-audit-2026-12-14.md) and its
[per-table inventory](./database-storage-audit-2026-12-14-tables.csv) remain
the historical baseline. Earlier sections below preserve point-in-time
investigations; the current production measurements and unresolved work are
recorded first. The encrypted off-server snapshot of essential account,
financial, configuration and migration data was integrity-verified before the
December 14 cleanup. That earlier approval and snapshot do not establish
recovery coverage or permission for Plan 316.

## Cache and schema verification

**21 December 2026.** The cleanup rehearsal used disposable databases only.
No new cleanup ran on a hosted database. A subsequent SSH authentication
failure prevented a fresh check of the production backlog.

| Production check on 20 December, UTC | Result |
| --- | --- |
| Football history at 19:54:38 | 543 known kickoffs strictly older than 730 days. The earlier preview examined 523 at its own cutoff. The later count is not an eligibility review. |
| Cache at 19:55:33 and 20:04:12 | Expired responses rose from 2,977 to 3,644. Of the later rows, 2,702 had expired by the earlier time. Refreshes can replace entries, so the difference cannot be credited to deletion. |
| Live worker | Four recent heartbeats showed maintenance passes lasting 555–577 seconds. The last observed journal acknowledgement was at 19:53:49. The recent 64 KiB of the football log contained no cache reconciliation failure. Clearing the backlog remains unverified. |
| Refresh work at 20:02:14 | For the first 25 intents in primary-key order, all intent and outcome seals, identities and 156 stage seals matched. All 25 had a completed fallback. Only 16 jobs met the narrower succeeded, past-expiry and inactive checks. The worker could not see the recovery audit table. All records remain on hold. |

The deployed cache store, policy, maintenance and runner matched local source.
[MySQL integration checks](../next-js/tests/public-cache.integration.mjs)
verified bounded expiry, idempotent retry, preservation of a fresh response,
unchanged journal and generations, and identical feed, detail, revision and
performance responses after refill. Forecasts and settlement revisions matched
after a score correction. The test checks the live observation clock separately
from cached source clocks. The [encrypted MariaDB rehearsal](../next-js/tests/retention-recovery.integration.mjs)
also verified rollback after both cache writes, retry, generation checks,
preservation of the journal and the same two fitted forecast results.

The Prisma schema now uses the 16 existing Tipster foreign-key names and only
the existing unique profile code index. The snapshot also includes the already
migrated payment fields. No migration SQL changed. The MySQL schema verification
and all 56 retention and cache tests passed. Three of 45 Python migration
checks still failed on Tipster trigger form and two checkout overlay checksums.
The [recovery requirements](#recovery-evidence-and-remaining-requirements)
remain open. The new tests do not establish production recovery or disk savings.

## Hosted rehearsal and recovery gate

**Decision on 20 December 2026 — keep all data.** The read-only preview
reviewed 523 fixtures older than 730 days. All 523 were deferred. No writes
were enabled and **0 GB was reclaimed**. No hosted package, selector, grant,
setting, schedule, backup or schema was changed. The legacy schedules remain
installed and their startup failure remains unresolved in production.

### Read-only checks

Staging and production served the same web build (`lHcLrm43KOu-e1xu4Xd8f`).
The production football worker was `af805963695cb3254a3309368b19c949ef6c9267-production`
and the legacy retention selector still pointed to `20261215033607-f5a068d777e6`.
Both MariaDB 11.4.14 ledgers matched all 113 required migration names and
checksums, allowing the repository's line-ending equivalents. No outstanding
failures or unexpected active migrations were found through the app role.

The [inspection service](../next-js/src/server/football/retention-inspection.ts)
ran from memory using hosted dependencies and existing profiles, verified
TLS, schema, effective account, UTC clock and read-only sessions. Production
used the selected football worker and nonblocking release and retention locks.
The time limit for inspection statements was five seconds. This tested the
service independently of release installation and CLI qualification. Staging
had history import effectively off but lacked the explicit false value required
by the launcher. No full package qualification or 24-hour observation ran.

| Check in UTC | Observation | Limit |
| --- | --- | --- |
| Staging, 19:34:55 | Service preflight, minute preview and two daily previews passed. Zero expired fixtures and zero finished jobs. | Empty results were repeatable. Staging did not exercise populated branches. |
| Production, 19:35:13.021 | Both schedules deferred the same first 25 fixtures. The daily sample's first 25 finished jobs had no remaining intents. | Count the fixture page once. The job sample cannot establish the size of the backlog. |
| Production follow-up, 19:36:24 | The sweep covered 523 fixtures in 21 pages of up to 25 parents plus a lookahead. An independent app-role query matched the ordered fixture fingerprint and found zero Tipster links at the reference cutoff. | Each worker page has its own database clock. The comparison used kickoff strictly before `2024-12-20T19:35:13.021Z`. Repeat from the start for late arrivals. |
| Separate intent sample | The first 25 intents by primary key occupied 609,653 serialized bytes. Each matched a terminal job and outcome with no active fields. | Different sample from the daily jobs. No full verification of seals, stages or dependent readers. Do not extrapolate. |

The first attempt stopped because the football role could not see
`TipsterSlipSelection` or its index. The football role sees 97 tables and
cannot read the migration ledger. The app role sees 172 tables. Version
`730-inspection-v2` now
reports `fixtures.missingChecks` containing `tipster-selections` if the
expected index is hidden or absent. Otherwise unclassified fixtures receive
`defer:tipster-unverified`. Positive holds still apply and query errors abort.
The independent comparison did not change worker privileges or remove any
holds. Plans showed index ranges for kickoff and finished time and indexed
dependency probes. Replay, audit, correction, backfill, indirect and external
dependencies remain open. Source pages and result batches stay excluded.

At 19:35:44 the app role measured **251.92 GB** of estimated table allocation
(165.76 GB data and 86.16 GB indexes). Extended settlement revisions and
fixture pick predictions accounted for 52.43 GB and 52.03 GB within that total.
The earlier 270.59 GB filesystem observation used a different measure.
There is no measured disk saving or growth rate from this comparison.

### Prediction and app checks

- The [archived Dixon–Coles replay](../next-js/docs/reports/dixon-coles-backtest-2026-12-19.md)
  reproduced the complete saved result and both fingerprints. For 12–18
  December, the highest-probability policy won 230 of 248 exact-history
  fixtures (92.74%, Brier 0.0674556491, log loss 0.2550175560). The recorded
  official picks were a different policy at 197 of 248. The 814-fixture
  inclusive group includes reconstructions. Across the wider archive, 489
  training exports were missing and 776 histories had less than 90% of the
  original training rows. The replay is repeatable on unchanged inputs. Accuracy
  after removing data and performance on future matches remain unverified.
- Staging Chrome passed desktop light and mobile dark with zero page errors.
  Checked Matches, Best Slips, history navigation, cold loading and recovery
  after a simulated 503. Matches had no coverage and slip odds were unapproved.
  Anonymous Builder, Performance, Account and session reads returned 200.
  Subscribe and admin users redirected to login. GET on the POST-only admin
  users API returned 405. Populated feeds, signed-in member and owner workflows,
  payments, live provider calls and the Flutter host were not exercised.
- Local retention checks passed 16/16 with both engines enabled. Selected job,
  forecast, result, settlement, publication, slip and Tipster tests passed
  244/244. Typecheck and changed-file ESLint passed. The earlier broad suite
  failures recorded below remain open.

### Recovery evidence and remaining requirements

1. SHA-256 sidecars matched three off-host encrypted payment snapshots
   (two production and one staging). These were file integrity checks only.
   Their scope does not establish recovery of football, refresh or dependent
   records. Binary logging was off on both hosts.
2. The [isolated MariaDB test](../next-js/tests/retention-recovery.integration.mjs)
   restored an encrypted synthetic snapshot into a fresh second instance.
   All 760 records and estimates for the current and 30-day-earlier forecast
   matched. A later correction remained on the source. The synthetic ledger,
   foreign key, receipt guard and 13 simple Tipster guards on stand-in tables
   passed. This does not establish a full production restore or replay of
   intervening transactions.
3. A separate fresh MariaDB bootstrap with the repository migration SQL and
   overlays stopped at `20261009131134_daily_selection` with error 1901 on
   `DATE_FORMAT` in `DailyRunImport_shape`. Substituting a date cast in memory
   on a disposable instance exposed error 1064 on `CAST('null' AS JSON)` in
   `20261009134454_revision_publication`. No migrations were edited. Matching
   hosted ledgers alone do not prove a clean rebuild.
4. The unchanged MySQL 8.4.11 `npm run test:backup` reported seven passes and
   three failures including the parent. Base and point-in-time restore repeatedly
   failed at line 6292 with SQL error 1064. Tamper rejection passed. On a fresh
   diagnostic copy only, wrapping the 13 simple Tipster signal bodies in
   compound blocks before capture made all four integration checks pass,
   including multi-log replay. Five conditional guards remained intact.
   Hosted MariaDB metadata showed 13 simple guards without the extra trailing
   terminator and five compound guards. A MySQL failure cannot establish how a
   real hosted MariaDB dump would restore. The diagnostic did not repair the
   original chain.

**Before considering writes**, obtain a verified independent encrypted copy
of the intended scope, dependencies, schema, ledger and triggers. Agree
recovery time and maximum loss, prove preservation of later writes through a
tested capture mechanism or controlled write pause, and rehearse a realistic
restore and targeted rollback. Compare the same forecasts, input fingerprints,
coverage, publications and settlements before and after simulated cleanup on
that isolated copy. Qualify the complete package, profile and permissions,
exercise populated and authenticated staging workflows, finish the dependency
review and observe both preview schedules through at least one daily cycle. Keep the
[Plan 316](../next-js/dev-plan/316-production-database-optimization-and-retention.md)
approval and monitoring gates in place.

## Initial Plan 316 inspection phase, 20 December 2026

The [audit](../docs/production-database-and-retention-review-2026-12-20.md)
reported 270.59 GB on disk and 492 fixtures before the cutoff. Neither figure
measures eligible deletions. A follow-up read-only check observed 37 policy
exceptions in the last 64 KiB of the private retention log. The deployed
retention parser rejected each of three synthetic disabled forecast settings
that the live worker parser accepted. No configuration values were disclosed.
Production schedules and releases are unchanged.

[Plan 316](../next-js/dev-plan/316-production-database-optimization-and-retention.md)
preserves the 730-day forecast contract. Source now supports
[metadata-first storage measurement](../next-js/docs/database-storage.md),
read-only retention preflight and [bounded previews](../next-js/docs/deployment/how-to-deploy.md#vps-football-history-retention).
Each candidate is retained or deferred. The worker cannot invoke the old purge,
age-blind source-page drain or job compactor. These legacy service functions
remain in source and must not be used independently. Finished-job intent bytes
and internal free pages are diagnostic measurements only.

Isolated SELECT-only tests used MariaDB 11.4.14 and MySQL 8.4.11.
They exercised read-only sessions, keyset continuation, protected records,
aggregate intent lengths and restored session settings. Both engines ran the
worker entry point. On synthetic data with mixed dates, the initial and resumed
parent pages used range access on the kickoff and finished-at indexes without
a temporary table or filesort. This does not guarantee an identical plan on
the production distribution. Synthetic replay
preserved the full estimate at the original cutoff and detected lost history
for an older replay. Production equivalence, real-volume plans, a verified
restore, indirect dependencies, scoped approval and independent success
heartbeats remain open. No hosted installation, cleanup, backup, migration or
physical change was performed. **Disk recovered in this phase is 0 GB.**

### Local verification of the inspection changes

| Check | Outcome |
| --- | --- |
| Retention, storage, compaction and monitoring suites | 15, 11, 17 and 18 passed respectively, including the isolated database cases |
| Intelligence and runtime policy | 143 and 42 passed respectively |
| Private history, watcher and release tests | 13 Python tests passed. All three generated remote scripts passed Bash syntax checks without execution. |
| Static checks and local production build | Typecheck and ESLint passed. The build generated all 44 static pages and reported two dynamic filesystem tracing warnings. |
| Broad regression runs | The app suite reported 4,004 passes, 24 failures and one skip. The Python suite reported 242 tests and eight failures. Reruns of affected files on the original `f2460aec` source reproduced every failing test name, including migration checks. The suites remain unresolved. |

The broad runs overlapped final test additions. The focused suites above cover
the final inspection changes. The baseline comparisons used the same installed
dependencies and synthetic data. They do not certify the hosted application or
measure accuracy on new matches. No UI, prediction model, production setting,
business rule or Prisma schema was changed.

## Earlier production state and physical recovery

The standalone retention worker is selected at
`/home/ghprod/goal-hint-worker/retention/current`. Its legacy full cleanup was scheduled daily
at `21:00 UTC` (`00:00 Africa/Kampala`) under a lock; a separate
`--fixtures-only` pass was scheduled every minute with the same lock. Historical import
switches remain false, and historical fixture ingestion rejects kickoffs
outside the exact rolling 730-day window. The 15 December 03:28 catch-up
deleted 18 eligible expired fixtures and 72 dependent rows; the 03:36
deployment pass deleted one more fixture and four dependent rows. The latter
also removed six `FootballHistorySourcePage` rows and 43 unreferenced
`ResultSyncBatch` rows. At 03:57 UTC, the indexed expired-fixture count was
zero; both public Matches and Slips pages returned HTTP 200 at 03:44 UTC. These observations preceded the later startup failures.

The compact refresh-intent reader/writer is active in the production worker.
Before rebuilding, `PredictionRefreshIntent.ibd` occupied
180,246,020,096 bytes and `PredictionRefreshStage.ibd` occupied
9,114,222,592 bytes. Bounded retention removed 115,396 intents and 625,998
stages, and compacted 115,226 fallback-stage payloads. The verified table
rebuilds reduced the files to 26,214,400 and 54,525,952 bytes respectively;
subsequent live writes grew them to 28,311,552 and 75,497,472 bytes. A further
terminal cleanup removed 311 intents and 1,561 redundant stages and compacted
311 fallback receipts. Online rebuilds left the current files at 10,485,760
and 54,525,952 bytes; the exact remaining counts are four intents and 115,563
stages. No incomplete, pending or otherwise unverified intent was deleted.

| Metric | Before rebuild | Immediately after rebuild | Latest check |
| --- | ---: | ---: | ---: |
| `PredictionRefreshIntent.ibd` | 180,246,020,096 bytes | 26,214,400 bytes | 10,485,760 bytes (15 Dec 03:31 UTC) |
| `PredictionRefreshStage.ibd` | 9,114,222,592 bytes | 54,525,952 bytes | 54,525,952 bytes (15 Dec 03:31 UTC) |
| Production schema directory (`du -sb`, apparent bytes) | 437,241,588,278 | 247,936,917,990 | 248,072,315,366 bytes (15 Dec 03:57 UTC) |
| Production database data + index allocation (`information_schema`) | — | — | 232,323,858,432 bytes (15 Dec 03:57 UTC) |
| Root filesystem available | 28,528,869,376 bytes | 217,833,525,248 bytes | 219,712,512,000 bytes (15 Dec 03:57 UTC) |
| Root filesystem used | — | 283,526,590,464 bytes | 281,647,603,712 bytes (57% by `df`, 15 Dec 03:57 UTC) |
| Net physical availability recovered across both rebuilds | — | **189,304,655,872 bytes** | Later shared-host activity changes current free space; see the timestamped measurement below |

The database-directory figures are apparent file sizes. The 189,304,655,872
byte change is the measured net increase in root-filesystem availability over
the rebuild window, so it is the physical recovery measurement; it is not
attributed solely to the MariaDB schema. The root filesystem is 528,219,406,336
bytes total.

At 02:39:54 UTC on 15 December, a read-only production check measured the
schema directory at 250,867,737,062 apparent bytes and the sum of InnoDB table
data plus indexes at 235,187,339,264 bytes. The shared root filesystem had
284,375,064,576 bytes used and 216,985,051,136 bytes available (57% used).
`PredictionRefreshIntent.ibd` was 41,943,040 bytes. The worker cron had
restarted the selected release after pruning; its heartbeat showed the batch
policy matched and both result and detail pollers active.

The inactive-release pruning window increased root availability from
214,911,709,184 to 217,027,932,160 bytes, a measured 2,116,222,976-byte
increase. The 03:57 UTC reading above is the current shared-host measurement;
the additional cache and refresh-table compactions below are separately
measured operations.

During the 15 December 03:22 UTC cache-cleanup window, bounded reconciliation
removed 25,178 expired response bodies and acknowledged 26,000 invalidation
events only after generation verification. An online
`ALTER TABLE ... FORCE, ALGORITHM=INPLACE, LOCK=NONE` rebuild reduced
`PublicResponseCache.ibd` from 3,342,860,288 to
50,331,648 bytes. Root availability rose from 216,614,154,240 to
219,906,686,976 bytes in that operation, a measured 3,292,532,736-byte gain.
At 03:31, the same online rebuild method compacted the refresh tables:
`PredictionRefreshIntent.ibd` fell from 41,943,040 to 10,485,760 bytes and
`PredictionRefreshStage.ibd` from 92,274,688 to 54,525,952 bytes; root
availability rose by a further 69,201,920 bytes. The two operations recovered
3,361,734,656 bytes immediately. At 03:57, after live writes refilled some
cache space, root availability was 219,712,512,000 bytes and the schema
directory was 248,072,315,366 bytes. `information_schema` reported
232,323,858,432 bytes of table data and indexes. Relative to the pre-rebuild
root reading, the latest net availability gain was 3,098,357,760 bytes. At
that check, `PredictionRefreshIntent` and `PredictionRefreshStage` had 9,961,472
and 52,248,576 bytes of data plus indexes respectively; `PublicResponseCache`
had 262,422,528 bytes and the durable `PublicCacheInvalidation` journal had
4,458,512,384 bytes. Including the
previously measured table rebuilds and release pruning, documented operation
gains total 194,782,613,504 bytes; this excludes unrelated shared-host activity.

At 03:56 UTC, two bounded production cache-reconciliation passes (limits 100
and 1,000) removed 1,100 expired response bodies and acknowledged 1,100 journal
entries only after generation verification. No journal rows were deleted. A
03:57 check still found 1,441 expired bodies, consistent with ongoing cache
writes. `PublicResponseCache` had 7,340,032 bytes of `DATA_FREE`; another table
rebuild was not warranted for this small reclaimable amount.

The 03:28 operational-retention pass removed 311 terminal
`PredictionRefreshIntent` rows and 1,561 redundant stages while compacting 311
fallback receipts. The 03:28 and 03:36 payload passes removed 39
`FootballHistorySourcePage` rows and 255 unreferenced completed
`ResultSyncBatch` rows in total. The protected historical and published
prediction records were not part of these operations.

| Largest remaining production tables | Current data + index allocation |
| --- | ---: |
| `ExtendedMarketSettlementRevision` | 52,426,129,408 bytes |
| `FixturePickPrediction` | 47,218,409,472 bytes |
| `FixtureLifecycleObservation` | 21,072,920,576 bytes |
| `ResultProviderObservation` | 15,218,769,920 bytes |
| `PredictionRefreshResult` | 13,876,133,888 bytes |
| `ProviderOddsSnapshot` | 10,001,973,248 bytes |
| `GoalMarketExtension` | 8,632,778,752 bytes |
| `ExtendedMarketPublishedPick` | 8,181,121,024 bytes |
| `ResultSyncBatch` | 5,083,250,688 bytes |
| `EvidenceSourceVersion` | 4,524,326,912 bytes |
| `FixtureEvidenceSnapshot` | 4,494,852,096 bytes |
| `PublicCacheInvalidation` | 4,458,512,384 bytes |

These remaining tables have little `DATA_FREE`; the observed allocation is
live data rather than already-freed pages. Deleting or rebuilding them without
verified dependency handling would risk published history, corrections,
settlement or recovery.

The 4,458,512,384-byte `PublicCacheInvalidation` table remains the durable
cache journal and is not compacted or bulk-deleted. At 03:44 UTC on 15
December it had 43,924,589 unacknowledged rows. The worker acknowledges these
only after verifying each row against the current `PublicCacheTag` generation.
The c045 production worker became ready at 07:00 UTC on 16 December and uses
the deployed 1,000-row reconciliation batch. `PublicResponseCache` had 1,726
expired rows at 03:44 UTC on 15 December and its `.ibd` had refilled to
209,715,200 bytes after the rebuild; 1,441 expired rows remained at 03:57
after the bounded passes. These are dated measurements, not current counts.
See the [cache store](../next-js/src/server/cache/mysql-public-cache.ts) and
[worker maintenance loop](../next-js/src/server/live/live-runner.ts).

**Resolved on 16 December 2026:** With the owner-authorized maintenance pause,
the active football worker and both retention schedules were stopped. MariaDB's
global `tmpdir` now uses `/tmp/.ghp-innodb-tmp-20261215`, backed by
`/var/lib/mysql/goalhint-innodb-tmp`, through
`/etc/mysql/mariadb.conf.d/99-goalhint-large-tmpdir.cnf`; MariaDB was restarted
to load that setting. `ALGORITHM=COPY, LOCK=SHARED` restored the compact v2
shape checks on `FixtureLifecycleObservation` and
`ResultProviderObservation`. Both definitions and their compact JSON branches
were verified before the checksum-matched migration row was marked finished
with one applied step over verified TLS. The release receiver then verified
all 108 required migrations. The original production crontab was restored and
matched its protected pre-maintenance copy. The c045 worker was ready at 07:00
UTC with results and match-detail pollers attached, history import off, and no
new `football.forecast-history` jobs observed after startup. Existing receipt
bodies were not backfilled, and the large observation tables were not
physically compacted.

On 15 December, live-feed verification at 21:09 UTC returned HTTP 200 with ten
live fixtures. The worker's 21:09:19 result poll applied all ten; provider-to-
database latency was 1,645 ms. This records the state at that earlier check.

The production user, payment, subscription, published-prediction and active
settlement data were preserved. Current and upcoming fixtures remain
unaffected by the historical cutoff. The daily cleanup is operational; the
broader database optimization remains in progress.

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
measurements, not a growth rate. Later staging and production changes are
recorded in the sections below and in the current production status at the top
of this document.

At the prior baseline, development and staging both contained
`b6b6cbefe44a1590b9619177a31964b843591a8d`, and production contained
`f9d8f01482d092e1ba3ccd966c7824947f559b6c`. The three migration directories
previously missing from the feature checkout were reconciled without editing
or replaying applied migrations. The new
`20261214115300_compact_result_observation_bodies` migration changes only the
accepted JSON shapes for legacy and compact receipt bodies. Development and
staging had 108 verified migrations at that point. The migration's later
production state is documented above.

At the 09:48 UTC audit time, no complete current production backup or off-host
recovery copy had been verified. A later encrypted essential-data recovery copy
is documented in the production cleanup section above; no independent cloud
backup is claimed.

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
| Physical database storage | Production 433,900,699,648 bytes at the baseline above | Schema directory not independently remeasured after cache and audit-table rebuilds | The cache rebuild recovered about 1.25 GiB and the audit rebuild about 1.41 GiB on separate shared-filesystem intervals; neither is a database-only attribution. |

These are model input bounds, not deletion authorization. The current model
does not consume fixture results older than 730 days for a live fit, but
published forecasts, historical reads, result corrections, settlement,
replay, and other evidence consumers can have different retention needs. The
minimum period that preserves reliable predictions must be established with a
frozen, point-in-time dataset and a qualified chronological comparison before
shortening the model window or deleting older records.

The API-Football inventory describes endpoint-specific normalized and raw
fields. The production release still preserves successful provider payloads,
including unfamiliar nested fields, for source-history and schema-change
detection. The un-deployed source change filters old fixture rows from new
historical raw archives; existing raw pages are unchanged. Removing other
archived fields remains a lossy schema/retention change, not a harmless
projection cleanup.

Expired `PublicResponseCache` rows were removed under the existing expiry rule
in bounded production batches on 14 December 2026, and the table was rebuilt.
The cleanup and measured host-space change are recorded below. A later sample
found 389 newly expired rows (about 20.5 MB of serialized bodies), so the
existing live-runner reconciliation remains necessary for normal short-TTL
cache churn. The isolated MySQL cache suite's maintenance-command subtest
passed; the same run had two other failures outside that subtest: an unordered
immutable-row comparison and an active-lifetime/as-of comparison.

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
| 1 | **Compact new refresh intents.** The production worker stores a reference to the shared, sealed `DailyRunManifest` rather than repeating it in each refresh intent. The implementation is in [refresh-intent-archive.ts](../next-js/src/server/refresh/refresh-intent-archive.ts#L44) and the [refresh store](../next-js/src/server/refresh/refresh-mysql-store.ts#L117). | Eight indexed production probes found legacy bodies of 677,010–1,745,569 bytes; embedded manifest text was 608,088–1,701,104 bytes. The manifest accounted for 93.7% of the combined sampled body bytes. The production rebuild reduced the intent file from 180,246,020,096 bytes to 26,214,400 bytes before normal writes resumed. | The reader validates the shared manifest hash and reconstructs the original intent. Production compaction is measured; savings from individual new compact writes are not extrapolated from the sample. | Compact writer/reader deployed; 115,396 intents and 625,998 stages deleted by bounded retention, then the retained tables were rebuilt and verified. |
| 2 | **Bounded result/lifecycle history review.** Production now writes compact v2 receipts, keeping the complete observation once in its sealed batch; legacy rows remain readable. | The 15 December production inventory measured 21,072,920,576 bytes for lifecycle observations, 15,218,769,920 for provider observations, and 5,083,250,688 for result batches. | High: settlement, corrections, cursors, and recovery depend on these records. No historical receipt deletion or backfill is authorized by this compaction. | The compact writer/reader and shape migration deployed on 16 December. No historical physical compaction was performed; retain the tables and monitor future compact writes. |
| 3 | **Supported-market filtering at ingestion.** Avoid storing data that no supported feature consumes. | Unknown until an authoritative market list and provider request/response behavior are traced. | High: market support spans ingestion, predictions, odds, published history, and settlement. Previously supported markets may still have obligations. | Investigate only; retain data until dependencies and rights are established. |
| 4 | **Expired response-cache bodies.** The worker already runs bounded reconciliation, and the operator command supports bounded batches. | 23,031 expired rows were removed; a later sample found 389 newly expired rows (about 20.5 MB serialized). The table's InnoDB metadata fell from about 1.382 GB to 54.3 MB. | Low logical-data risk. Rebuilding the disposable cache needs temporary space; future short-TTL entries continue to expire. | Completed 14 December 2026. Net shared-root availability increased by 1,345,896,448 bytes (about 1.25 GiB); bounded worker cleanup remains enabled. |
| 5 | **Historical odds retention.** Large immutable odds datasets may eventually qualify for source-specific policies. | The audit estimated about 9.32 GiB for provider snapshots. No eligible deletion total is established. | High: rights, closing prices, published quotes, and replay dependencies remain unresolved; the current documentation says no purge job exists. | Owner authorization is recorded; retain until source rights, readers, dependencies, and recoverable-data handling are qualified. |

The refresh-intent rebuild addressed the former largest table. The remaining
large tables need separate dependency, capacity, and recovery analysis; their
measured allocation does not justify discarding required history.

## Candidate 1 evidence and limits

The original production baseline stored the full intent. The compact-intent
worker release is now active in production and retains legacy hydration. The
test assertion in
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
- Rolling 730-day retention continuation on Node.js 24.18.1 / npm 11.16.0: **201 focused regressions** and **41 isolated MySQL 8.4.13 catalog integration tests**, with zero failures or skips. The MySQL suite exercises the bounded audit purge using only the required per-table read privileges and `DELETE` on `FootballFixtureAudit`. Changed-file ESLint, explicit typecheck and production build passed. The build again reported the two existing dynamic-filesystem tracing warnings in the downloads catalog. No provider calls were made.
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
| Production database allocation | 433,900,699,648 bytes in the pre-deployment audit | See the production cleanup measurement below | — |
| VPS root filesystem used | 465,266,872,320 bytes | See the production cleanup measurement below | — |
| VPS root filesystem available | 36,093,243,392 bytes | See the production cleanup measurement below | — |
| Refresh-intent file size / database growth | Not established as a current comparison | Not remeasured | No savings or growth rate claimed |

The staging directory could not be measured after deployment. The compact
serialization tests establish smaller synthetic payloads, not an observed
staging-table reduction. Prediction accuracy and calibration passed isolated
regression suites; no staging-data or production accuracy comparison was
possible.

### Production: expired-cache and protected audit cleanup completed

The production identity was verified as `ghprod_prod` on MariaDB 11.4.14 over
strict host-key-verified SSH and verified database TLS. The only deletion
predicate was the application's existing `expiresAt <= UTC_TIMESTAMP(3)` rule
for `PublicResponseCache`. Expired bodies already fail the cache freshness
check; the table has no triggers or foreign keys. A pre-cleanup query found
22,729 expired rows containing 1,197,458,622 serialized body bytes. Bounded
deletes removed 23,031 rows as additional short-lived entries expired during
the operation. No other table was changed.

`OPTIMIZE NO_WRITE_TO_BINLOG TABLE PublicResponseCache WAIT 5` completed with
status `OK`; MariaDB recreated and analyzed the table. `innodb_file_per_table`
was enabled. InnoDB metadata for this table changed from 1,382,334,464 bytes
(data, indexes and `DATA_FREE`) to 54,345,728 bytes. This is engine metadata,
not the measured physical file size. The same-schema InnoDB metadata total
decreased from 396,723,978,240 to 395,409,620,992 bytes.

| Metric | Before the cache rebuild | After the cache rebuild | Result |
| --- | ---: | ---: | --- |
| Production `PublicResponseCache` InnoDB metadata | 1,382,334,464 bytes | 54,345,728 bytes | 1,327,988,736 bytes lower |
| Production database InnoDB metadata total | 396,723,978,240 bytes | 395,409,620,992 bytes | 1,314,357,248 bytes lower |
| VPS root filesystem used | 467,135,172,608 bytes | 465,789,276,160 bytes | 1,345,896,448 bytes lower |
| VPS root filesystem available | 34,224,943,104 bytes | 35,570,839,552 bytes | 1,345,896,448 bytes higher (about 1.25 GiB) |
| Expired cache rows/body bytes in a later sample | 22,729 / 1,197,458,622 bytes before cleanup | 389 / 20,529,730 bytes after rebuild | Rolling cache expiry continues |

The filesystem figures are shared-host before/after measurements, so
concurrent activity can affect the net; neither operation independently
measured the production schema directory. A post-cache-rebuild browser check
loaded Matches with 125 total and 50 initially visible fixtures and no visible
error. After the audit rebuild, `https://goalhint.com/en/matches` returned
HTTP 200 (TTFB about 4.21 seconds; total about 5.61 seconds). There is no
matched latency baseline. The existing cache sweep remains bounded to 100
rows per pass.

#### Protected historical audit cleanup

The production identity was again verified as `ghprod_prod` on MariaDB
11.4.14 over strict host-key-verified SSH and verified database TLS. The exact
eligibility predicate used fixture kickoff earlier than the 730-day cutoff
and excluded any fixture with a published prediction or published slip leg.
In 103 bounded batches, the operation permanently deleted **1,013,442**
`FootballFixtureAudit` rows. The same guarded eligibility query then returned
zero rows. No `FootballFixture`, prediction, slip, settlement, user, payment,
subscription, odds or provider-observation rows were deleted.

`OPTIMIZE NO_WRITE_TO_BINLOG TABLE FootballFixtureAudit WAIT 5` completed with
status `OK`. The table's InnoDB metadata allocation fell from
2,160,361,472 to 564,740,096 bytes. During the rebuild, shared root-filesystem
availability rose from 34,263,003,136 to 35,780,554,752 bytes: a measured net
increase of **1,517,551,616 bytes** (about 1.41 GiB). The production
InnoDB-metadata total afterward was 394,334,519,296 bytes. Metadata allocation
and filesystem recovery are different measurements.

| Metric | Before audit rebuild | After audit rebuild |
| --- | ---: | ---: |
| `FootballFixtureAudit` InnoDB metadata | 2,160,361,472 bytes | 564,740,096 bytes |
| Shared root-filesystem available space | 34,263,003,136 bytes | 35,780,554,752 bytes |
| Exact eligible audit rows remaining | Purge was in progress | 0 |
| Canonical fixture kickoff span | 2015-03-12 through 2027-06-13 | Unchanged |

The post-cleanup audit table contained 624,171 rows. Canonical fixtures and
historical results were retained; this was audit-history deletion, not
fixture-history pruning. Production's `PredictionRefreshIntent` file was last
measured at 177,842,683,904 bytes; on-host scratch space remains insufficient
for rebuilding that table safely.

Remaining large tables include `PredictionRefreshIntent`,
`ExtendedMarketSettlementRevision`, `FixturePickPrediction`,
`FixtureLifecycleObservation`, `ResultProviderObservation`,
`PredictionRefreshResult`, `ProviderOddsSnapshot`, `PredictionRefreshStage`,
and `ResultSyncBatch`. Their records participate in recovery, published
history, odds, result corrections or settlement. The live backup runbook has
no verified off-server essential-data restore, approved RPO/RTO or configured
live binding. Owner authorization covers the completed bounded audit cleanup;
no forecast, settlement, odds, account or payment data was removed. Larger
data categories still require separate dependency and recovery qualification.

#### Historical production cache follow-up and capacity snapshot

The following captures a cache-only state before the corrected-host retention
deployment and intent-table rebuild; use the current measurements at the top
of this document.

A later production pass used the deployed cache reconciler in bounded batches.
It removed 10,810 expired `PublicResponseCache` rows in total; the `--all`
operation reached its 1,000-pass safeguard after acknowledging 1,000,000
invalidation events. Three further 100-row passes removed 201 more expired
bodies. The invalidation journal was retained. A subsequent indexed check
found 43,346,637 unacknowledged journal rows; this backlog is not cache-body
space and was not pursued to completion. At the final check, 10 newly expired
cache rows remained as the live application continued writing short-lived entries.

`OPTIMIZE NO_WRITE_TO_BINLOG TABLE ghprod_prod.PublicResponseCache WAIT 5`
completed with status `OK`. The cache `.ibd` fell from 809,500,672 to
15,728,640 bytes immediately after rebuild, while root-filesystem availability
rose from 32,003,354,624 to 32,797,126,656 bytes (793,772,032 bytes net).
Subsequent cache writes grew the file to 27,262,976 bytes. The exact production
schema-directory allocation measured 437,759,549,440 bytes before the cleanup
sequence and 437,170,249,728 bytes at the final check; live database activity
means that 589,299,712-byte difference cannot be attributed solely to the
cache rebuild. Final root capacity was 528,219,406,336 total,
468,612,370,432 used and 32,747,745,280 available (94% used).

At this historical snapshot, `PredictionRefreshIntent` had 114,385 estimated
rows and 176,639,639,552 bytes of InnoDB data. The production worker was then
release `4a8bdc40a7ec8cb01dbdc1f54d7e7e3ded90f1e4`, started by the five-minute
cron; production's `f9d8f014` source did not contain the rolling-retention
module. Those statements describe the earlier cache-only follow-up and are
superseded by the current production measurements at the top of this document.

At that time, no current backup artifact was found in the inspected server
setup directory, MariaDB binary logging was disabled, and no verified off-host
production restore was documented. The later encrypted essential-data recovery
copy and its verification are recorded above. This follow-up deleted cache
bodies only; it did not delete fixtures, results, odds, raw provider
responses, predictions, settlements, user, payment or subscription records.

#### Historical fixture-detail cutoff census before cleanup

This census predates both authorized production purge passes and is retained as
an earlier point-in-time record; the current result is at the top of this
document.

The owner-authorized 730-day detail cutoff was evaluated at
`2024-12-14 16:17:04.502 UTC`, using fixture kickoff as the age boundary.
Indexed kickoff joins found zero older rows in `FixtureFacts`,
`LiveMatchSnapshot` and `FootballHistoryDetailState`. The same check found
817,633 canonical fixtures older than the cutoff; those fixture records were
not part of this detail-only request and were not altered.

At that earlier check, `FootballHistorySourcePage` contained 35,153 pages, all
retrieved after the cutoff. The later decision to stop historical imports and
remove the archive is documented in the production cleanup section above.

## Historical reassessment before corrected-host access

This assessment preceded the successful production cleanup above. The
off-server essential-data copy, production compact-intent worker, retention
schedule, grants and filesystem measurements were subsequently verified and
are recorded at the top of this document. Compact result/lifecycle receipt
deployment and further large-table optimization remain unresolved. No
full-history accuracy comparison, matched performance benchmark or comparable
database-growth rate is established.

#### Historical production access blocker, resolved later on 14 December

The initial deployment attempt used stale server settings and failed before
reaching the GoalHint VPS. The corrected connection now uses
`server2.goalhint.com` (`104.207.86.22:21098`) and its pinned host key. The
post-purge census, narrowly scoped grants, payload deletion, capacity-safe
rebuilds, worker deployment and post-cleanup measurements are complete as
recorded above.

#### 14 December fixture purge continuation

The owner-authorized SQL purge ran in 819 committed batches of at most 1,000
fixtures. At the operation's fixed cutoff (`2024-12-14 17:07:33.175 UTC`), it
deleted 818,677 eligible `FootballFixture` rows, 818,677 `FixtureResult` rows,
818,677 `FixtureResultState` rows, 10 `FixtureLifecycleState` rows, 67
`FixtureLifecycleObservation` rows, 67 `ResultProviderObservation` rows, 10
`PredictionChangeEvent` rows, one `SettlementEventReceipt` row and 475
`FootballFixtureAudit` rows. The candidate query excluded fixtures with
prediction-cycle/set, published-slip or settlement references. This is the
confirmed SQL operation result; the newer rolling cutoff was not recounted
after the operation, so it does not establish that no additional fixture has
since expired.

| Metric | Before the fixture purge | After the fixture purge |
| --- | ---: | ---: |
| Fixtures older than the operation cutoff | 818,677 | 0 at that fixed cutoff; current-cutoff count unavailable |
| `FixtureResult` / `FixtureResultState` rows deleted | 818,677 / 818,677 eligible | 818,677 / 818,677 deleted |
| Production schema-directory allocation | 438,336,054,249 bytes, last measured at 17:05 UTC | Not measured |
| `PredictionRefreshIntent` allocation | Last measured at 176,639,639,552 InnoDB data bytes; the old-fixture join had no matches | Not measured; the purge did not target it |
| VPS root free space | Last available observation about 30.42 GB, with concurrent DB activity | Not measured |
| Physical space reclaimed by this fixture purge | — | Not measured; no fixture-table compaction was run |
| Historical import switches | Both previously verified false; no active Node importer or dedicated history schedule | No deployment change; the five-minute worker cron remains |
| Daily production cleanup | Not installed | Not operational |

`FootballHistorySourcePage` compressed payloads and sealed `ResultSyncBatch`
bodies were not rewritten or deleted by this earlier SQL run. That result
applies only to the 818,677-fixture operation; the subsequent archive purge
and verified physical rebuild are recorded above.

The encrypted essential-data, production-configuration and crontab recovery
artifacts were copied to the development computer and restored into a
temporary schema for verification. Their SHA-256 digests were rechecked on
14 December. This is an off-server recovery copy, not an independent cloud
backup. The retention worker, physical compaction, raw-response purge and
automatic schedule are now active in production; the remaining refresh-intent
capacity and reader-compatibility blocker is documented at the top.
