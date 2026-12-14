# GoalHint database and storage audit

- **Audit date:** 14 December 2026
- **Mode:** Phase 1, read-only
- **Scope:** Production and staging databases and attributable GoalHint storage
  on `server2.goalhint.com`, plus the deployed and checked-out application source.

No database rows, schema, files, services, schedules, backups, or application
configuration were changed. No backup, restore, table rebuild, cache reconciliation,
or history-compaction census was run. This report records measurements and
recommendations only; it does not authorize Phase 2.

## Executive summary

- Production and staging are active on MariaDB 11.4.14. Both HTTPS Matches
  endpoints returned 200. Their release receipts identify the same commit
  `f9d8f01482d092e1ba3ccd966c7824947f559b6c`, build `vyofMnDnbc4yVhBFIc6rm`,
  archive SHA-256 `e5669b02637ab45974ac8141420aa3b8fee92fefe3097feb63b3a8e270db3339`,
  and 107 applied migrations.
- The root filesystem is 492 GiB, with 434 GiB used and 34 GiB available (93%).
  `/var/lib/mysql` occupies 433,930,469,376 bytes; the production schema directory
  occupies 433,846,173,696 bytes (about 404.1 GiB). The staging schema directory
  occupies about 26 MiB. GoalHint production data is therefore the dominant
  observed disk consumer.
- InnoDB table metadata estimates 365.6 GiB of production data plus indexes:
  about 293.2 GiB data and 72.4 GiB indexes, across 153 tables. These are
  engine metadata estimates, not a filesystem measurement. Summed `DATA_FREE`
  is about 0.39 GiB and is not equivalent to reclaimable filesystem space.
- `PredictionRefreshIntent` is the standout consumer: its `.ibd` file is
  177,842,683,904 bytes (about 165.6 GiB allocated), against 156,172,468,224
  bytes of estimated table data. It has about 100,546 estimated rows. Five
  bounded, primary-key-ordered sample rows averaged 1.58 MB each and had no
  `storageVersion` field; this is a small, non-random sample and must not be
  extrapolated. The deployed writer stores the full intent. The current checkout
  has newer compact-intent code, but that code is not in the active release.
  Existing rows are not rewritten by that code, and there is no evidence that
  historical intents are safe to delete.
- The local checkout is not the deployed source snapshot. It is on
  `codex/pre-match-batch` at `91037f5a48bfa4bedac32419c3ba79c37117d04d`; compared
  with the deployed commit, 92 `next-js/src/server` and `next-js/prisma` paths
  differ. The current checkout has 104 migration directories and lacks three
  migrations applied in both hosted databases. The deployed commit contains
  those migration files. The deployed Git tree, not the current branch, is the
  source of truth for production behavior.
- No complete current production backup or off-host recovery copy was verified.
  The local backup runbook says hosted backup scheduling, hosted PITR, and RPO/RTO
  remain unresolved. MariaDB binary logging is off. With only 34 GiB free, a
  full production backup or rebuild on this filesystem is not a safe assumption.
- A read-only count found 15,231 expired `PublicResponseCache` rows. The whole
  cache table is estimated at 889,520,128 bytes (about 0.83 GiB), but the expired
  rows' byte share was not measured. Deleting cache rows would not by itself
  return InnoDB file space to the operating system.
- No verified filesystem space can currently be called reclaimable. Keep
  prediction, settlement, result-correction, evidence, account, subscription,
  payment, publication, odds, and job history until a table-specific retention
  decision and recoverable backup exist. Treat 93% disk use as an urgent capacity
  issue, not permission to purge.
- The Best Slips publisher log reported repeated ordinary-supervisor exit status
  1 and a `no-terminal-result` audit outcome during this inspection. This is an
  operational issue to investigate separately; no restart or configuration
  change was attempted.

## Verification and measurement method

Strict host-key verification succeeded for the routine `ghprod` account and
administrative `root` account. MariaDB returned `root@localhost`, version
`11.4.14-MariaDB-ubu2404`, host `server2.goalhint.com`, and the expected
`ghprod_prod` and `ghprod_test` databases. Apache (`httpd`), MariaDB, and cron
were active. The production football worker was running under `ghprod`; the
crontab also contained the worker and Best Slips publisher schedules.

The measurements below are from read-only `information_schema`, indexed
metadata lookups, `df`, `du`, and file metadata. No `COUNT(*)` full scans,
`OPTIMIZE`, `ANALYZE`, table rebuild, raw payload extraction, or user/payment
record inspection was performed.

- `information_schema.TABLES.TABLE_ROWS`, `DATA_LENGTH`, `INDEX_LENGTH`, and
  `DATA_FREE` are estimates for InnoDB. Table sizes and row counts below must be
  read as estimates unless specifically labelled exact.
- `du` measured allocated filesystem blocks. The production schema directory's
  apparent and allocated sizes differed by only about 2.3 MB, so sparse files do
  not explain its size. Per-table `.ibd` files use file-per-table storage.
- The difference between production directory allocation (about 404.1 GiB) and
  table metadata totals (about 365.6 GiB) is about 38.4 GiB. This discrepancy is
  not reconciled by the reported `DATA_FREE` and is not attributed to reclaimable
  fragmentation. Further table-by-table physical allocation analysis is needed.
- Indexed date bounds were read for fixtures, prediction revisions, refresh
  results, finished jobs, odds retention, and analytics. Dates for large tables
  without a suitable global time index were not obtained with full scans.
- The production `PublicResponseCache` expiry count used its `expiresAt` index.
  It is an exact count at query time; body sizes were not read.
- `du` for release trees can share hard-linked content across directories.
  Do not add independent directory totals as if they were disjoint physical files.

### Host and database allocation

| Scope | Measured allocation | Notes |
| --- | ---: | --- |
| Root filesystem | 492 GiB total; 434 GiB used; 34 GiB available; 93% used | Shared host filesystem. |
| `/var/lib/mysql` | 433,930,469,376 bytes (about 404.1 GiB) | Includes both GoalHint schemas and small system schemas. |
| `ghprod_prod` directory | 433,846,173,696 bytes (about 404.1 GiB) | Dominant observed database allocation. |
| `ghprod_test` directory | 27,222,016 bytes (about 26 MiB) | Too small to represent production-scale cleanup behavior. |
| Production table metadata | 314,831,618,048 data bytes + 77,762,117,632 index bytes (about 365.6 GiB combined) | 153 InnoDB tables; estimated 125,141,566 rows. |
| Staging table metadata | 4,046,848 data bytes + 5,931,008 index bytes (about 9.5 MiB combined) | 153 tables; estimated 805 rows. |
| Reported production `DATA_FREE` | 415,236,096 bytes (about 0.39 GiB) | InnoDB estimate; not directly reusable filesystem space. |

MariaDB reported `innodb_file_per_table=1`, `innodb_buffer_pool_size=4 GiB`,
`max_connections=151`, `log_bin=0`, and no relay-log path. Binary-log retention
settings do not provide PITR while binary logging is disabled. `ibdata1` was
12 MiB; `ibtmp1` was 12 MiB at inspection. These small system files do not
explain the production schema allocation.

The complete `information_schema.TABLES` snapshot, with estimated rows and
data/index/free bytes for all 153 tables in each schema, is preserved in the
[per-table inventory](./database-storage-audit-2026-12-14-tables.csv).
`information_schema.PARTITIONS` reported zero partitioned tables and zero
defined partitions in both schemas; all 306 tables use InnoDB.

### Largest production tables

The top ten rows below account for approximately 308 GiB, or 84% of the
production table metadata total. `Rows` are InnoDB estimates; allocation columns
are metadata data/index bytes converted to GiB.

| Table | Estimated rows | Data GiB | Index GiB | Combined GiB | Interpretation |
| --- | ---: | ---: | ---: | ---: | --- |
| `PredictionRefreshIntent` | 100,546 | 145.45 | 0.00 | 145.45 | Full frozen refresh intent JSON; largest file. |
| `ExtendedMarketSettlementRevision` | 11,865,983 | 26.79 | 22.04 | 48.83 | Immutable settlement/correction revisions. |
| `FixturePickPrediction` | 25,590,200 | 15.03 | 23.98 | 39.02 | Exact forecast picks retained per refresh result. |
| `FixtureLifecycleObservation` | 6,149,477 | 14.45 | 4.90 | 19.35 | Schedule/status/result lifecycle receipts. |
| `PredictionRefreshResult` | 61,943 | 12.80 | 0.12 | 12.92 | Append-only refresh/publication result evidence. |
| `ResultProviderObservation` | 4,723,898 | 8.55 | 2.79 | 11.35 | Provider observations linked to batches and fixtures. |
| `ProviderOddsSnapshot` | 3,257,682 | 6.59 | 2.73 | 9.32 | Immutable normalized bookmaker snapshots. |
| `GoalMarketExtension` | 59,747 | 8.02 | 0.02 | 8.04 | Immutable market-extension evidence. |
| `PredictionRefreshStage` | 645,043 | 6.83 | 0.00 | 6.83 | Sealed refresh phase inputs/results. |
| `ExtendedMarketPublishedPick` | 4,388,211 | 5.26 | 1.43 | 6.69 | Materialized public picks for immutable revisions. |

Other material consumers include `ResultSyncBatch` (about 4.75 GiB),
`EvidenceSourceVersion` (4.21 GiB), `PublicCacheInvalidation` (4.15 GiB),
`FixtureResult` (3.91 GiB), `MarketSettlementRevision` (3.74 GiB),
`FixtureEvidenceSnapshot` (3.69 GiB), `OddsImportBatch` (3.45 GiB),
`FixtureInPlayOddsHistory` (2.82 GiB), `PredictionChangeEvent` (2.77 GiB),
`ApiQuotaAttempt` (2.72 GiB), and `RecoveredPreMatchOddsSnapshot` (2.25 GiB).
These values are estimates from table metadata, not sums of independently
verified file sizes.

### Date ranges and growth

Indexed bounds measured at inspection:

| Data | Earliest | Latest |
| --- | --- | --- |
| `FootballFixture.kickoff` | 2015-03-12 07:00 UTC | 2027-06-13 15:00 UTC |
| `PredictionSet.publishedAt` | 2026-11-11 14:05 UTC | 2026-12-14 09:18 UTC |
| `PredictionRefreshResult.at` | 2026-11-11 14:05 UTC | 2026-12-14 09:18 UTC |
| `DurableJob.finishedAt` | 2026-11-11 14:05 UTC | 2026-12-14 09:18 UTC |
| `ProviderOddsSnapshot.retainUntil` | 2026-12-20 13:00 UTC | 2027-01-27 08:00 UTC |
| Analytics pageviews | 2026-11-13 02:50 UTC | 2026-12-14 09:18 UTC |
| Analytics events | 2026-11-13 03:31 UTC | 2026-12-14 09:19 UTC |

The odds retention index showed no `ProviderOddsSnapshot` expiry date at or
before the audit date. This is not permission to purge later: the owner-approved
retention decision and code-level dependencies remain unresolved.

There is no defensible current growth rate. The 28 November VPS report recorded
about 181 GiB of production InnoDB data and indexes, while this inspection found
about 365.6 GiB in table metadata. The prior report does not provide a directly
comparable per-schema query and measurement basis; the apparent increase is a
serious growth signal, not a valid rate. No comparable time-series baseline was
available. Establish one using the private `db:storage` measurement flow and
repeat under the same query and scope before projecting exhaustion. Do not
interpret `TABLES.UPDATE_TIME` as a growth history.

## Code-to-data dependency and retention matrix

The current checkout is useful for tracing current schema and proposed
maintenance code, but it is not the active release. The active production and
staging receipt is commit `f9d8f01482d092e1ba3ccd966c7824947f559b6c`; the current
checkout is `91037f5a48bfa4bedac32419c3ba79c37117d04d`. The deployed tree has
107 active migration directories. The current tree has 104 and omits
`20261207090000_communications`, `20261210120000_automatic_checkout`, and
`20261212130000_checkout_without_network_selection`, all present in both hosted
ledgers. The current branch also deletes those migration files and changes 92
server/Prisma paths relative to production. Do not build, migrate, or deploy this
checkout as a production-equivalent candidate without reconciling that divergence.

| Data class / tables | Writers and readers | Retention assessment |
| --- | --- | --- |
| Canonical catalog and fixtures: `FootballTeam`, provider mappings, `FootballCompetition`, `FootballSeason`, `FootballFixture`, `FootballImport`, `FootballFixtureAudit` | Provider import and identity reconciliation; fixtures feed history, schedules, forecasts, results, odds and public match pages. Fixture identity is unique on provider/external ID ([deployed fixture schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L196)). | Essential catalog and fixture history. Fixture kickoffs span 2015–2027. Do not drop old seasons by age: result history and forecasting need completed fixtures. |
| Forecast-time source and evidence: `EvidenceSourceVersion`, `FixtureEvidenceSnapshot`, `FixtureEvidenceSnapshotSource`, `FootballHistorySourcePage`, `FixtureFacts`, `SeasonStandings` | Evidence collection, historical replay and forecast preparation use verified, cutoff-bounded data; see the deployed [evidence schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L552). Source pages preserve compressed responses for replay/normalization; `FixtureFacts` holds current event, statistic, lineup and player-statistics material. | Preserve until source-rights, reproducibility, and regeneration cost are verified. A provider re-fetch can consume quota and may not reproduce a historical response. |
| Forecasts and revisions: `PredictionCycle`, `PredictionSchedule`, `PredictionSet`, `MarketPrediction`, `ModelVersion`, `PredictionQuote`, `FixturePickPrediction`, `ExtendedMarketPublishedPick`, `OfficialBestPickRevision` | Live forecast jobs write immutable revisions; feeds, history, slip selection and performance readers validate stored hashes and revision chains. Unique keys fence cycle creation, fixture revisions and market rows; see the deployed [prediction schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L788). | Essential published/history records. The forecast engine documents 120-day verified result support, at most eight recent matches per team, at least three per team, and a 30-day recency half-life; sparse leagues and teams still need history. This does not justify deleting fixture/result history outside that window because public performance, replay, settlement and corrections have longer dependencies. |
| Refresh orchestration: `DurableJob`, `DurableJobAttempt`, `DurableJobEvent`, `DurableJobUsage`, `PredictionRefreshIntent`, `PredictionRefreshStage`, `PredictionRefreshOutcome`, `PredictionRefreshResult`, `RecoveryAudit` | Worker retries/recovery verify the sealed durable intent, stage evidence, usage and publication outcome. The deployed [intent schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L744) and [full-intent writer](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/src/server/refresh/refresh-mysql-store.ts#L117) store the full `RefreshIntent`; the current checkout's [compact format](https://github.com/WASSWA2624/goal-hint/blob/91037f5a48bfa4bedac32419c3ba79c37117d04d/next-js/src/server/refresh/refresh-intent-archive.ts#L44) replaces its embedded manifest with a checked manifest reference. The five-row sample of the largest table was all legacy format. | Do not purge terminal rows based only on job state or `expiresAt`: recovery, replay, publication and cost/audit readers have cross-table dependencies. The compact writer is a candidate to reduce future volume after staging validation and approved promotion; it does not compact existing rows. |
| Results, lifecycle, settlement and correction: `ResultSyncBatch`, `ResultProviderObservation`, `FixtureResult`, `FixtureResultState`, `FixtureLifecycleObservation`, `FixtureLifecycleState`, `PredictionChangeEvent`, `SettlementEventReceipt`, `SettlementBatch`, settlement revision tables | Pollers record original receipts; result state feeds locked-cycle settlement; correction/replay events update public history and cache generations. Foreign keys, unique event keys and immutable trigger guards encode these relationships; see the deployed [result and settlement schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L1462). The deployed source has a bounded, read-only [`db:compaction-report`](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/scripts/database-compaction-report.py#L48) for selected transient observation/batch candidates, but it was not run: it can inspect up to 2,000 fixtures and 5,000 batches with multiple queries and should be scheduled off-peak. A census is not a deletion approval. |
| Odds: `OddsImportBatch`, `OddsBetObservation`, `ProviderOddsSnapshot`, `RecoveredPreMatchOddsSnapshot`, `FixtureOddsState`, `FixtureOddsPrice`, `FixtureInPlayOddsHistory`, `PredictionQuote` | Normalized odds ingestion, price reconciliation, closing/public quote history and slip publication. Provider payloads are not stored as arbitrary raw response blobs in the odds snapshot tables; see the deployed [snapshot schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L1712). | `ProviderOddsSnapshot` and recovered quotes carry `retainUntil`; deployed docs state kickoff +30 days but explicitly say there is no purge job and owner approval is required ([odds retention policy](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/docs/provider-odds.md#L347)). Public captured prices and publication-time quotes may outlive that date. Keep until a source-specific purge design verifies all reads and legal rights. |
| Public response cache: `PublicResponseCache`, `PublicCacheTag`, `PublicCacheInvalidation` | Cache bodies are disposable; trigger-driven generations and the no-watermark invalidation journal preserve correctness after late commits and downtime. | Only expired cache bodies are clearly disposable. The invalidation journal/generations are explicitly retained for recovery; do not age-purge them. `PublicResponseCache` has 15,231 expired rows at audit time, and the deployed [bounded reconciler](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/scripts/public-cache-reconcile.py#L20) can remove bodies without deleting journal history. |
| Analytics: `AnalyticsVisitor`, `AnalyticsSession`, `AnalyticsPageview`, `AnalyticsEvent`, analytics auth/throttle/settings | Consent-gated first-party analytics; indexed time fields support retention purge. The collector avoids raw IP and user agent. | Deployed [`analytics-retention.ts`](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/src/server/analytics/analytics-retention.ts#L36) applies configured retention in bounded 5,000-row batches and runs hourly when triggered. `lastPurgedAt` was 2026-12-14 08:26 UTC; there was no stored `retentionDays` setting, so the active private-config default was not inspected. Analytics is small relative to production storage; retain the setting and verify cutoff before changing it. |
| Members, access and finance: `MemberAccount`, sessions/codes, referrals, `PaymentSubmission`, `PaymentReceipt`, `PaymentEvent`, `PaymentScreenshot`, `WalletEntry`, `AccountMove`, subscription and payment review history | Account access, payment verification, subscription periods, wallet reconciliation, referral reviews and user-visible account history; see the deployed [member schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L1964) and [payment schema](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/prisma/schema.prisma#L2278). Some evidence is intentionally retained after account erasure; financial ledgers are append-only. | Protected data. Never clean by age, row count, or apparent lack of route references. Follow the specific erasure and accounting rules, preserve balances/reversals and payment references. |
| Shadow/replay/operational records: `IntelligenceShadowRevision`, `NovemberReplayRevision`, `NovemberReplayAction`, quota and cost budgets, monitoring | Evaluation and operational provenance; some shadow/replay data does not currently feed public predictions but may support research or audit. | Potentially reviewable only after owner-approved purpose/retention mapping and export/reproduction tests. “Shadow-only” or “retrospective” is not proof of safe deletion. |

### Prediction-history requirements

The live baseline uses completed regulation scores from the preceding 120 days,
keeps at most eight recent matches per team, requires at least three per team,
and applies a 30-day recency half-life
([deployed prediction-engine documentation](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/docs/prediction-engine.md#L38)).
History preparation queries competition/season and team-scoped fixture ranges
and rechecks support after imports
([deployed history-preparation code](https://github.com/WASSWA2624/goal-hint/blob/f9d8f01482d092e1ba3ccd966c7824947f559b6c/next-js/src/server/football/forecast-history-preparation.ts#L52)).
Research/evaluation paths have separate chronological windows and explicit
minimum-sample requirements; they are not interchangeable with the live
lookback. Postponements, late results, correction revisions, same-fixture
replay, evidence cutoffs, void cycles, published picks and settlement history
are tied together by immutable IDs and hashes.

Accordingly, fixture records older than 120 days are not automatically
redundant. They support historical results pages, original-cycle settlement,
public performance cohorts, archived fixtures, model evaluation and
reproducibility. The repository does not establish a single global retention
window covering all leagues, markets, settlement corrections, archived source
pages and user-facing history. Keep older data unless a table-specific reader
and purpose review establishes otherwise.

## Cleanup opportunities and space estimate

No data deletion is approved by this audit. Table deletion and filesystem space
recovery are separate: InnoDB file-per-table files do not shrink merely because
rows are deleted. Rebuilding the largest table would need temporary space on
the order of its existing 165.6 GiB file plus safety headroom, far above the
34 GiB currently free. A whole-schema rebuild is not feasible on current local
headroom and risks service availability.

| Candidate | Current evidence / scope | Proposed action (not authorized) | Logical bytes / rows | Filesystem recovery, temporary space, risk, confidence |
| --- | --- | --- | --- | --- |
| Expired `ghprod_prod.PublicResponseCache` | Exact indexed count: 15,231 expired rows. Whole-table metadata: 889,520,128 bytes (about 0.83 GiB); row-body bytes for the expired subset were not measured. | After a verified backup and staging check, use the deployed bounded cache reconciler; never delete invalidation journals or generation rows as part of this action. | At most the whole table's current estimated allocation; expired subset size is unknown. | Expected OS space returned by row deletion alone: 0. Rebuild would require additional space and be unsafe at 93% use. Eligibility confidence: high; exact space recovery: low. |
| Analytics records beyond configured retention | `lastPurgedAt` is recent; no DB retention-days override exists. Effective environment default is private and was not read. | Verify the effective retention setting and run the existing bounded purge only if there is measured material value and approved retention. | Not counted; analytics tables are not among the top storage consumers. | No defensible GiB estimate; no OS space returned without rebuild. Low priority. |
| `PredictionRefreshIntent` legacy-format payloads | 177.84 GB `.ibd`; 100,546 estimated rows; five-row oldest-key sample averaged 1.58 MB. Deployed writer stores full intent; compact writer is only in current checkout. | Promote compact writes only after a staged comparison. Separately design a reference-aware migration/retention policy for old rows; do not delete them in Phase 1. | Existing eligible row count and duplicated manifest bytes are unknown; no current purge candidates established. | No current logical or filesystem reclaim estimate. Very high risk if removed without replay/recovery proof; high-confidence next-write growth reduction only after qualification. |
| `PublicCacheInvalidation` journal | About 46.5 million estimated rows; 4.15 GiB table metadata. | Retain. Any future compaction must preserve generation state and late-commit discovery, with a designed checkpoint protocol and recovery proof. | 0 eligible rows established. | Not reclaimable under current policy. |
| Odds and in-play history | `ProviderOddsSnapshot` metadata about 9.32 GiB; earliest `retainUntil` is 20 Dec 2026, after audit date. Docs state no purge job and owner approval is needed. | Keep. Define separate source, closing-price, published-quote, and replay policies before any purge. | 0 rows expired by the indexed minimum retention value at audit time. | Not a present candidate. Any later deletion would not release file space without rebuild. |
| Worker, publisher, and staging release/candidate directories | `goal-hint-worker` about 5.78 GB, publisher about 1.87 GB, staging-private about 7.14 GB; staging `candidates` accounts for about 4.49 GB. Release trees may contain hard links and rollback/evaluation artifacts. | Inventory owner, purpose, active references, retention, checksums and recoverability before selecting any specific archive. | No files classified obsolete. | No safe reclaim estimate. Deleting candidates could remove qualification evidence; deleting releases could break rollback. |
| Backup directories | `/backup` about 8 KiB, `/var/cpanel/backups` about 28 KiB, GoalHint private backup directory about 135 KiB. Inspected files were small metadata, checksums, keys and migration artifacts, not a complete current database archive. | Do not remove. Verify whether any separate off-host backup exists with its operator; establish a current encrypted full recovery copy first. | No removable archive identified. | Negligible local allocation; no production DB recovery point verified. |

### Totals

| Estimate | Verified recoverable filesystem space now | Conditional logical cleanup |
| --- | ---: | ---: |
| Conservative | 0 GiB | 0 GiB established |
| Expected | 0 GiB | Unknown; expired cache body bytes were not measured |
| Upper bound from the only measured disposable table | 0 GiB | Less than 0.83 GiB, the entire current cache table metadata allocation |

These are not estimates of all theoretical space recoverable after future code
changes. They are the defensible totals from the current evidence. No amount is
subtracted from the 434 GiB currently used because no operation was run and
ordinary row deletion does not shrink the allocated table files. No post-change
filesystem usage or future growth rate can be projected without a comparable
baseline and a validated cleanup design.

## Backups, logs, caches and deployment lifecycle

- The existing [backup/restore runbook](../next-js/docs/backup-restore.md) describes
  local verification tooling, not an enabled hosted backup schedule. It explicitly
  leaves hosted storage, PITR, ownership, retention and RPO/RTO unresolved.
- No large database archive appeared in the inspected `/backup`,
  `/home/backup`, `/var/cpanel/backups`, or GoalHint private backup paths. Small
  sidecar checksums, restore markers, keys and SQL migration artifacts are not
  proof of a recoverable full database. Off-host storage was not inspected.
- `log_bin=0`; no binary logs or relay-log path were configured for this MariaDB
  instance at inspection. Do not delete database files or attempt to manufacture
  PITR by changing that setting during this audit.
- Production and staging use separate schema directories and had 107 completed,
  non-rolled-back migrations each. Both active release receipts matched. The
  current feature branch is not that release and lacks three applied migration
  directories.
- The production cache contains 15,231 rows past their stored expiry. Code
  already supports bounded cache reconciliation; its run is a data mutation and
  was deliberately not executed.
- The host's total used space is not wholly attributable to GoalHint. The
  production schema accounts for most observed usage; approximately 30 GiB of
  filesystem use remains outside that schema and is not assigned to GoalHint by
  this audit. Other host tenants and shared services were not recursively
  inspected.
- During this read-only check, the publisher logged repeated supervisor exit
  status 1 and `no-terminal-result`. This could affect the current publication
  workflow and should be diagnosed before using publisher output as a cleanup
  acceptance signal.

## Prioritized recommendations and staged implementation plan

### P0 — Recoverability and immediate capacity controls

1. Treat 93% filesystem use and 34 GiB free as a critical capacity condition.
   Start same-scope, read-only storage measurements at an owner-approved cadence
   and alert on both percentage and absolute free bytes. Set warning/critical
   thresholds with the operator; do not assume arbitrary percentages are
   approved.
2. Before row deletion or any rebuild, establish the owner-approved RPO/RTO,
   an encrypted independent recovery location, a verified full snapshot, and
   restore-test evidence. The available filesystem cannot safely hold a full
   copy of the production schema.
3. Keep production, staging and development isolated. Do not run rebuilds,
   `OPTIMIZE TABLE`, broad counts, archive jobs or large backups on this VPS as
   part of Phase 1.

### P1 — Stop avoidable new payload growth

1. Reconcile the current branch with the exact deployed release and applied
   migration history before promoting anything. In particular, restore the three
   deployed migration directories in the release lineage or otherwise explain
   their absence with a reviewed migration-history contract.
2. In an isolated, representative staging database, compare the compact refresh
   intent writer with the deployed full-intent writer. Verify manifest hash
   binding, retries, terminal recovery, legacy hydration, duplicate enqueue,
   publication and rollback. Ensure repeated attempts create no duplicate intent
   or lose original timestamps.
3. If accepted, deploy only through the normal staging-first process and measure
   new `PredictionRefreshIntent` row sizes and future allocation using the same
   `db:storage` method. This limits new growth; it does not make old rows
   disposable.

### P2 — Measure narrowly eligible history off-peak

1. Use the deployed read-only `db:compaction-report` on production off-peak with
   a small explicit fixture/page/batch limit first. It classifies only result
   provider observations, lifecycle observations and result sync batches; it
   never deletes. Resume partial censuses from returned cursors and preserve
   all global blockers.
2. Review every proposed candidate against settlement-pending status, the latest
   confirmation, fixture tracking, provider corrections, implied-market result
   evidence, pending batches, and retention rights. A census classification is
   not authorization.
3. For expired cache rows, stage the bounded reconciler first, then obtain
   explicit approval for a production batch. Confirm feed/cache correctness and
   log row counts. Do not expect disk space to return without a later,
   separately approved rebuild.

### P3 — Define data-class policies

Create separate owner-approved policies for prediction revisions, forecast
intents/stages/outcomes, source evidence, fixture facts, result corrections,
settlements, odds snapshots, published prices/slips, cache bodies, invalidation
journals, durable jobs, analytics, account data and payment evidence. Require
proof that the record is not needed for regeneration, user-visible history,
settlement, rights, audits, recovery, analytics, or financial reconciliation.
Where proof is incomplete, retain the record.

Any future cleanup worker should have explicit environment/schema assertions,
dry-run output, owner-approved table allow-lists, indexed cutoff predicates,
bounded transactions, deterministic keyset progress, a database lock,
idempotent retries, an audit receipt, and tested failure/restart behavior. The
worker must stop on pending migrations, backup failure, database mismatch,
unexpected row counts, low free space, or failed integrity checks. Separate
row deletion from table rebuild decisions. Do not automatically delete older
backups merely because a migration succeeds.

### Staging acceptance and rollback gates

Use a production-shaped, privacy-reviewed test dataset; the current staging
schema is only about 26 MiB and cannot validate the production-size table plans.
Before and after any approved data change, compare:

- exact prediction input/evidence hashes, revision IDs and outputs for the same
  fixtures, cutoffs, model versions and source clocks;
- settled/won/lost/void/pending counts and original-cycle slip settlement,
  correction replay, public performance cohorts and published history;
- ingestion retries, repeated imports, provider identifiers, batch receipts,
  worker fencing, late commits and idempotent duplicate suppression;
- Matches, Slips, Builder, history, detail, analytics, account, subscription,
  payment and administrative workflows, with access control and privacy checks;
- representative query plans, p50/p95 latency, locks, buffer reads, CPU/I/O,
  transaction duration, worker deadlines and cache invalidation;
- backup integrity and restore verification before considering a rebuild.

Prefer rollback by returning to the prior compatible application release while
retaining additive schema and immutable evidence. If data has been deleted, a
verified restore or separately designed forward repair is required; application
rollback cannot recreate deleted rows. Define exact numeric acceptance bounds
and obtain approval for each target before Phase 2.

## Unresolved blockers

1. No current verified full production backup, off-host copy, PITR window, RPO or
   RTO was established.
2. The current checkout diverges substantially from the active release and lacks
   three applied migration directories. A production-equivalent deployment
   candidate must be reconciled first.
3. The deployed refresh intent stores large frozen payloads; the current
   compact writer is not deployed, and no safe retention or conversion policy
   exists for existing rows.
4. The table metadata to physical database-directory discrepancy is about
   38.4 GiB; fragmentation and exact per-table physical usage were not proven.
5. No comparable growth baseline exists. The older 28 November size is not
   methodologically comparable enough to calculate a rate.
6. The read-only history-compaction census was not run because its full default
   scope can execute many bounded queries over production data; schedule it
   off-peak with explicit small limits before expanding the census.
7. The Best Slips publisher's current supervisor failures need independent
   diagnosis. Do not use a failing publication window as successful validation.
8. No duplicate, orphan, per-market data-retention, indirect reporting,
   view/routine dependency, or full index-redundancy census was performed.
   These require additional bounded evidence, not age-based assumptions.

**Phase 1 conclusion:** production data is consuming nearly all available
filesystem capacity, but no destructive cleanup is justified by current
evidence. The only quantified disposable data is expired cache rows with an
unknown byte share and no direct filesystem reclaim estimate. Establish
recoverability, reconcile source/deployment divergence, reduce future intent
growth through staged code qualification, and obtain an off-peak bounded
history census before requesting approval for any Phase 2 operation.
