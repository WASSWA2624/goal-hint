# GoalHint — Comprehensive Database and Storage Audit (Phase 1)

## Objective
Review the complete database, deployed application and source code to establish how much disk space can safely be reclaimed without compromising prediction accuracy, historical results, application functionality, data integrity or recoverability. Develop an evidence-based strategy to keep the database lightweight, efficient and idempotent over time.

## 1. Access and scope
- Read `AGENTS.md`, `prompts/important/goalhint-server-administration-access.md` and the existing deployment and server-management documentation. Reuse the verified SSH and MariaDB access procedures, with strict host verification and no disclosure of credentials.
- Verify production (`ghprod_prod`), staging (`ghprod_test`), deployed releases, MariaDB version, workers, cron jobs and backup mechanisms. Review local code against the actual deployed versions; identify discrepancies.
- Audit only GoalHint data and its attributable storage. Identify shared server storage separately; do not assume it belongs to GoalHint.

## 2. Measure current storage
- Establish actual filesystem capacity, used and available space, and reconcile the reported approximately 300 GB usage rather than assuming it is all database data.
- Measure each database, table, partition, data and index allocation, estimated row counts, date ranges, growth rates and fragmentation/free space. Distinguish estimates from measured values.
- Identify MariaDB tablespaces, binary/relay logs, temporary files, application logs, backups, migration dumps, old releases, caches and other significant storage consumers. Account for sparse files, hard links and shared allocations without double counting.
- Rank storage consumers by size. Use metadata and bounded, indexed queries first; avoid expensive full scans, long transactions and production load spikes. Report anything that cannot safely be measured.

## 3. Trace actual data usage through the code
- Review schemas, migrations, ORM models, raw SQL, APIs, prediction engines, feature engineering, training and retraining, backtesting, slip generation, settlement, analytics, historical results, scheduled jobs, caches and deployment scripts.
- Map every relevant table and significant historical field or payload to its writers, readers, joins, dependencies, retention needs and regeneration possibilities. Cite exact code paths and relevant lines.
- Determine which historical fixtures, scores, events, odds snapshots, team/player statistics, standings, raw API responses, predictions and derived features are actually used. These are candidate categories to investigate, not assumptions about the schema.
- Establish actual lookback windows by algorithm, league, team and market, including minimum sample sizes, seasonal comparisons, fallback logic, postponed fixtures, late corrections and sparse leagues. Distinguish time-based windows from last-N-match requirements.
- Check indirect dependencies, foreign keys, cascades, views, triggers, stored routines, external integrations, reporting and user-visible history. Absence of a direct code reference alone is not proof that data is unused.
- Classify data as essential, required for historical/audit purposes, safely regenerable, potentially redundant, obsolete, or unknown. Protect payments, subscriptions, user accounts, published predictions and performance records.

## 4. Identify cleanup and optimization opportunities
- Quantify duplicate fixtures, duplicate snapshots, redundant payloads, orphaned records, expired caches, obsolete intermediate calculations and unnecessary historical detail where evidence supports it.
- Examine repeated ingestion and worker retries for idempotency: stable provider identifiers, appropriate unique constraints, upserts, concurrency controls, transaction boundaries, checkpointing and safe handling of corrected fixtures. Distinguish legitimate historical versions from duplicates.
- Assess index redundancy, query efficiency, data types, compression, partitioning, archival and compact historical summaries. Explain trade-offs and compatibility with MariaDB and current code.
- Determine whether expired cache data can be regenerated, at what cost, and whether cache retention affects API quotas, latency or prediction accuracy.
- Propose retention rules per data category based on demonstrated dependencies, not arbitrary age cutoffs. Where evidence is insufficient, retain the data pending validation.

## 5. Review backups and deployment lifecycle
- Inventory cPanel/WHM backups, database dumps, migration backups, snapshots and off-site copies. Record sizes, age, scope, dependencies, recovery purpose and retention policy without exposing contents or secrets.
- Identify obsolete or redundant backups that could be removed safely, including accumulation from repeated deployments and migrations.
- Propose automated rotation after successful migrations/deployments, but only after verifying a recoverable pre-change backup, successful migration, application health, data integrity and any required post-change recovery point. Preserve rollback coverage, independent recovery copies and agreed recovery objectives; never automatically delete every older backup just because a migration succeeded.
- Assess binary-log retention against point-in-time recovery and replication requirements. Never propose manually deleting active database files or logs.
- Specify restore-testing procedures, retention tiers, failure handling and safe cleanup eligibility. Do not perform restore tests or create large backups on production during this audit.

## 6. Estimate reclaimable space
Produce a table for each candidate with environment, object/path, current size, evidence of usage, proposed retention/action, estimated affected rows/files, logical space freed, actual filesystem space recoverable, temporary disk requirements, risk, confidence and validation requirements.

Separate:
- High-confidence reclaimable space, conditional on approval and verification.
- Additional space potentially reclaimable after staging tests or code changes.
- Space that must be retained or remains uncertain.

Provide conservative, expected and upper-bound totals in GB/GiB, avoiding overlap. Distinguish deleting rows from returning allocated InnoDB space to the operating system; identify whether a rebuild or other maintenance would be necessary, including lock, downtime and disk-headroom risks. Estimate remaining disk usage and future growth after each proposed phase. Do not invent figures when measurements are unavailable.

## 7. Propose sustainable maintenance
Design (do not implement) a retention and maintenance strategy integrated with the existing application, workers and deployment process. Include bounded batch cleanup, dry-run mode, explicit environment checks, idempotency, concurrency protection, retry safety, monitoring, disk alerts, backup rotation, failure recovery and auditable cleanup logs. Define how to prevent data accumulation without losing useful history or increasing API consumption unnecessarily.

## 8. Deliverables and approval gate
Save a comprehensive Markdown audit report locally in the project's existing implementation documentation structure. Include an executive summary, measured storage breakdown, code-to-data dependency matrix, prediction history requirements, reclaimable-space estimates, backup/cache findings, prioritized recommendations and a staged implementation plan with rollback and acceptance criteria.

Specify how staging validation would compare prediction inputs and outputs, historical performance, slip settlement, application functionality, query performance and ingestion idempotency before and after proposed changes. Identify unresolved questions and blockers explicitly.

**Phase 1 is strictly read-only on the server and databases.** Do not delete, truncate, purge, archive, rebuild, optimize or alter tables; change code, configuration, services, schedules or backup policies; deploy anything; or run load-heavy diagnostics. Do not expose secrets or personal data. Local audit documentation is the only intended write. Stop after reporting findings and recommendations. Obtain my explicit approval of the specific cleanup and implementation plan before proceeding to Phase 2.
