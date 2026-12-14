
# GoalHint — Progressive Database Restructuring, Cleanup and Optimization

## 1. Primary objective

Progressively restructure, clean up and optimize the GoalHint database to achieve the smallest safely sustainable database footprint.

The target is to reduce the production database to below 50 GB (50,000,000,000 bytes), preferably substantially below this threshold, and prevent excessive future database growth.

Achieving this target must not compromise:

- Prediction accuracy and reliability.
- Essential historical match and fixture data.
- Prediction analysis, calibration and improvement.
- Supported prediction markets.
- Published predictions and slips.
- Results and settlement accuracy.
- Data integrity and consistency.
- Subscriber accounts, payments and subscriptions.
- Existing application functionality.
- Application availability and performance.
- Recovery and rollback capabilities.

Do not force the database below 50 GB if further reductions would compromise essential functionality, prediction accuracy or data integrity.

## 2. Review existing documentation and implementation

Before making changes, thoroughly review:

- `AGENTS.md`
- `prompts/goalhint-database-audit.md`
- `prompts/important/goalhint-server-administration-access.md`
- `implementation-docs/database-storage-audit-2026-12-14.md`
- `implementation-docs/database-storage-audit-2026-12-14-tables.csv`
- Relevant deployment and server administration documentation.
- Existing database optimization and maintenance documentation.
- Database schemas and migrations.
- Prediction engine implementation.
- External data provider integrations.
- Background workers and scheduled jobs.
- Existing backup, cleanup, retention and compaction mechanisms.

Reuse the completed database audit instead of unnecessarily repeating the entire audit.

Revalidate measurements and findings that may have changed.

Establish and reconcile the differences between the current development, staging and production implementations.

Follow the documented server access procedures and reuse existing authorized credentials without exposing secrets or weakening security controls.

## 3. Establish the current baseline

The previous database audit identified approximately:

- Production database physical allocation: 434 GB.
- PredictionRefreshIntent allocation: 178 GB.
- Available server filesystem space: 34 GiB.

These are previous measurements and must be revalidated.

Establish the current baseline for each environment, including:

- Total database size.
- Physical disk allocation.
- Logical data size.
- Index sizes.
- Estimated and exact row counts where safely obtainable.
- Reusable internal database space.
- Available filesystem space.
- Daily and weekly database growth.
- Backup storage consumption.
- Cache storage consumption.
- Database query performance.
- Prediction processing performance.
- Prediction accuracy and calibration.

Use consistent measurement methods throughout the optimization process.

## 4. Comprehensive codebase and database review

Thoroughly review the entire codebase and database to understand how information is collected, processed, stored and consumed.

For each relevant table, column and data category, establish:

- Why the information is collected.
- Which component generates it.
- Which components consume it.
- Whether it is required for prediction generation.
- Whether it is required for historical analysis.
- Whether it is required for settlement or corrections.
- Whether it is required for application functionality.
- Whether it is duplicated elsewhere.
- Whether it can be regenerated.
- Whether it can be summarized or compressed.
- Whether it can be referenced instead of duplicated.
- How long it genuinely needs to be retained.
- Its current storage consumption.
- Its contribution to future database growth.
- The consequences of removing or restructuring it.

Classify information into the following categories:

1. Essential information.
2. Temporarily required information.
3. Redundant information.
4. Duplicated information.
5. Obsolete information.
6. Regenerable information.
7. Information suitable for compaction or summarization.
8. Information requiring further investigation.

Do not classify information as unnecessary merely because no direct code reference was found.

Investigate indirect dependencies, database relationships, background workers, historical analysis, recovery mechanisms and future settlement requirements.

## 5. Restrict data collection to supported prediction markets

Identify the complete and authoritative list of prediction markets currently supported by GoalHint.

Trace these markets throughout:

- External data provider requests.
- API responses.
- Data ingestion.
- Data normalization.
- Database persistence.
- Prediction generation.
- Odds processing.
- Slip generation.
- Results processing.
- Settlement.
- Historical performance analysis.

Identify information associated with unsupported markets that is unnecessarily fetched, processed or stored.

Where supported by the external data provider, stop requesting unnecessary market information at the API level.

Where provider responses cannot be filtered at source, discard unnecessary information before processing or database persistence.

Do not store unsupported market information unless it is demonstrably required for supported markets or existing application functionality.

Preserve underlying statistical information required by supported prediction markets, even where that information is associated with markets not directly presented to users.

Protect historical published predictions and their settlement obligations, including previously supported markets where applicable.

Establish or reuse a centralized authoritative market configuration to ensure consistent filtering throughout the application.

Ensure that adding or removing supported markets in the future automatically respects the appropriate data collection and retention rules.

## 6. Investigate the largest database consumers

Prioritize investigating the largest database consumers identified in the existing audit, particularly:

- `PredictionRefreshIntent`
- `ExtendedMarketSettlementRevision`
- `FixturePickPrediction`
- `FixtureLifecycleObservation`
- `ResultProviderObservation`
- `PredictionRefreshResult`
- `ProviderOddsSnapshot`
- `GoalMarketExtension`
- `PredictionRefreshStage`
- `ExtendedMarketPublishedPick`
- Other significantly oversized tables identified during the review.

Investigate:

- Repeated JSON payloads.
- Duplicated manifests.
- Redundant historical snapshots.
- Excessive revision histories.
- Repeated provider responses.
- Duplicate match and fixture information.
- Unnecessary odds history.
- Unsupported market information.
- Obsolete job records.
- Expired caches.
- Excessive diagnostic information.
- Redundant database indexes.
- Inefficient database relationships.
- Inefficient data types.
- Unnecessary intermediate prediction data.
- Repeated storage of information that already exists elsewhere.

Specifically investigate the existing compact refresh-intent implementation and history-compaction mechanisms before developing replacements.

Determine whether these existing implementations are complete, correct and suitable for deployment.

Prefer lossless compaction, normalization, deduplication and efficient referencing over destructive deletion wherever practical.

Prevent unnecessary data from continuing to accumulate before undertaking large-scale historical cleanup.

## 7. Optimize historical match and fixture information

Determine precisely what historical information is required by the current prediction mechanisms.

Investigate:

- Historical match results.
- Team performance.
- League performance.
- Head-to-head information.
- Historical odds.
- Historical statistical features.
- Goals, corners, cards and other relevant statistics.
- Prediction model calibration.
- Historical prediction performance.
- Seasonal patterns.
- Settlement and correction requirements.

Establish the actual historical lookback periods, minimum sample sizes and data requirements used by the prediction engine.

Determine whether older detailed information can safely be replaced by compact statistical summaries or aggregated historical features.

Do not impose arbitrary historical retention periods.

Establish retention requirements using actual code dependencies, statistical requirements and comparative prediction testing.

Ensure that sufficient historical information remains available for future prediction model improvement.

## 8. Mandatory environment progression

Every individual optimization must follow this strict sequence:

Development → Staging → Production → Measurement → Reassessment → Development.

Do not implement experimental database restructuring directly in production.

Each optimization must complete this entire cycle before progressing to the next optimization.

### 8.1 Development environment

Begin every optimization in the local development environment.

Perform the following:

- Review the relevant code and database structures.
- Identify the root cause of unnecessary storage consumption.
- Design the proposed optimization.
- Implement the necessary code changes.
- Implement database schema changes and migrations.
- Implement safe data transformation mechanisms.
- Implement cleanup and retention mechanisms.
- Implement dry-run functionality.
- Implement automated tests.
- Test data integrity and application functionality.
- Test migration and rollback procedures.
- Test prediction accuracy and reliability.
- Measure estimated storage savings.
- Document the proposed changes.

Ensure that development changes do not affect staging or production databases.

Where production-like data is required, use representative and appropriately protected datasets.

Do not unnecessarily copy the entire production database.

### 8.2 Staging environment

After successful development testing, deploy the individual optimization to staging using the documented deployment procedures.

Validate the optimization using representative data.

Test all relevant application functionality, including:

- Match predictions.
- Supported prediction markets.
- Best Slips.
- Slip Builder.
- Odds processing.
- Live scores and match statistics.
- Historical analysis.
- Results and settlement.
- User authentication.
- Subscriber accounts.
- Payments and subscriptions.
- Background workers.
- Scheduled jobs.
- Database migrations.
- Data cleanup mechanisms.
- Recovery and rollback procedures.

Compare prediction accuracy, probability calibration, database performance and storage consumption before and after the optimization.

Verify that the optimization does not introduce unexplained or unacceptable regressions.

Test interrupted execution, retries, concurrent processing and repeated execution.

Ensure that cleanup, migrations and data ingestion are idempotent wherever applicable.

If any problem is discovered, return to development, resolve the problem and repeat staging validation.

Do not proceed to production until staging validation is successful.

### 8.3 Production environment

Before applying an optimization to production:

- Confirm successful development testing.
- Confirm successful staging validation.
- Establish a verified and recoverable production backup.
- Confirm sufficient temporary disk space.
- Establish a tested recovery and rollback procedure.
- Estimate the expected storage savings.
- Identify affected tables and records.
- Document the exact cleanup eligibility criteria.
- Establish resource consumption limits.
- Identify potential operational risks.
- Present the proposed optimization and validation results for explicit approval.

After approval, execute only the approved optimization.

Perform cleanup and restructuring in controlled, resource-conscious batches.

Monitor:

- Database integrity.
- Application availability.
- Database locks.
- CPU consumption.
- Memory consumption.
- Disk utilization.
- Database query performance.
- Prediction processing.
- Background worker health.
- Application errors.

Stop immediately if unexpected errors, data integrity violations, unacceptable prediction regressions or unsafe resource consumption are detected.

Verify application functionality and data integrity after completion.

### 8.4 Measurement and reassessment

After completing each production optimization:

- Measure the remaining database size.
- Measure the logical data reduction.
- Measure reusable internal database space.
- Measure actual physical disk space recovered.
- Measure changes in database growth.
- Verify prediction accuracy.
- Verify application functionality.
- Verify data integrity.
- Document the results.
- Identify the next safest optimization opportunity.

Return to development before implementing the next optimization.

## 9. Progressive database cleanup strategy

Do not attempt to clean or restructure the entire database in a single operation.

Identify and prioritize individual optimization opportunities according to:

- Confidence that the information is unnecessary.
- Potential storage savings.
- Risk to prediction accuracy.
- Risk to application functionality.
- Data dependencies.
- Implementation complexity.
- Recovery requirements.
- Temporary disk-space requirements.
- Long-term benefits.

Begin with the safest meaningful optimization.

For example, if the first optimization safely recovers 20 GB, document the actual savings and reassess the remaining database.

Then identify the next optimization opportunity based on the updated database state.

Continue progressively, recovering whatever amount of storage can safely be recovered at each stage.

Do not use arbitrary deletion quotas or predetermined amounts of data to remove.

Each subsequent optimization must be informed by the verified results of the preceding optimization.

Continue until:

- The database is below 50 GB and sustainably controlled; or
- Further reductions would compromise essential information, prediction accuracy, data integrity or application functionality.

If the database can safely be reduced substantially below 50 GB, continue optimizing where the benefits justify the work and risks.

If the 50 GB target cannot safely be achieved, explain the remaining storage requirements and propose alternative solutions.

## 10. Prevent unnecessary future database growth

The optimization must provide a permanent solution rather than a one-time cleanup.

Implement appropriate mechanisms for:

- Supported-market data filtering.
- Idempotent data ingestion.
- Duplicate prevention.
- Efficient database relationships.
- Compact data storage.
- Historical data summarization.
- Automated retention policies.
- Automated bounded cleanup jobs.
- Cache expiration and eviction.
- Efficient database indexes.
- Database growth monitoring.
- Capacity forecasting.
- Storage usage warnings.
- Backup management.

Investigate why the database has grown so rapidly relative to the information genuinely required by GoalHint.

Address the underlying causes rather than repeatedly deleting accumulated information.

Ensure that repeatedly fetching the same information does not unnecessarily increase database size.

Where information has not changed, avoid creating unnecessary snapshots, revisions or duplicate records.

Ensure that retries and interrupted operations do not generate duplicate data.

Establish configurable warning and intervention thresholds sufficiently below 50 GB to allow corrective action before the target is exceeded.

Monitor production and staging database sizes separately.

Also monitor total server storage consumption.

## 11. Cache optimization

Review all caching mechanisms across the application, database and server filesystem.

Determine:

- What information is cached.
- Why it is cached.
- How frequently it is accessed.
- Whether it is duplicated elsewhere.
- Whether persistent storage is necessary.
- Whether it can be regenerated.
- Whether it has an appropriate expiration period.
- Whether expired entries are automatically removed.
- Its contribution to database and filesystem growth.

Remove unnecessary caching mechanisms where safe.

Prevent expired or obsolete cache entries from accumulating indefinitely.

Preserve caching mechanisms that provide meaningful performance benefits.

Do not remove useful caches merely to reduce storage if doing so would introduce excessive API requests, processing costs or performance deterioration.

## 12. Backup and recovery optimization

Review all existing backup mechanisms and backup storage locations.

Identify:

- Database backups.
- Migration-generated backups.
- Deployment-generated backups.
- Temporary database copies.
- Obsolete backup files.
- Duplicate backups.
- Incomplete backups.
- Backup retention policies.
- Backup storage consumption.

The previous audit did not establish a verified recoverable production backup.

Resolve this before undertaking destructive production operations.

Where necessary, use secure off-host backup storage to avoid exhausting the production server's available disk space.

Verify backup integrity and test restoration.

Establish an automated backup lifecycle that prevents obsolete backups from accumulating indefinitely.

After successful migrations or deployments:

- Verify that the application works correctly.
- Verify database integrity.
- Confirm that rollback and recovery requirements have been satisfied.
- Remove temporary or superseded backups only when they are no longer required.
- Preserve sufficient verified recovery points according to an evidence-based retention policy.

Do not automatically delete every previous backup immediately after a migration.

Never delete the only verified recoverable backup.

Obtain explicit approval before deleting existing production backups.

## 13. Physical disk-space reclamation

Distinguish between:

- Logical data removed from the database.
- Reusable internal database space.
- Physical disk space returned to the operating system.

Deleting database records does not necessarily reduce the physical size of MariaDB database files.

Investigate appropriate physical storage reclamation mechanisms.

Before executing table rebuilds, OPTIMIZE TABLE, large migrations or database compaction operations:

- Calculate temporary disk-space requirements.
- Confirm sufficient available storage.
- Evaluate locking and downtime implications.
- Evaluate transaction, undo and redo log requirements.
- Establish a tested recovery procedure.
- Assess the effect on active application processes.

The previous audit identified limited available server disk space.

Do not initiate storage-intensive operations that could exhaust available disk space.

Where necessary, investigate secure off-host storage, controlled migration to compact database structures or other tested alternatives.

Never manually delete MariaDB data files.

## 14. Protect prediction accuracy and application functionality

Establish a measurable prediction performance baseline before significant restructuring.

Perform comparative testing using consistent datasets before and after each relevant optimization.

Evaluate:

- Match prediction accuracy.
- Market-specific prediction accuracy.
- Probability calibration.
- Historical sample availability.
- Supported market coverage.
- Slip generation.
- Results processing.
- Settlement consistency.
- Prediction processing speed.
- Data completeness.

Do not proceed with an optimization that introduces unexplained or unacceptable deterioration.

Preserve all essential subscriber, payment, subscription and account information.

Do not change existing application features, user interfaces, subscription packages or business rules as part of this optimization unless specifically authorized.

## 15. Safety and operational safeguards

Strictly follow existing project, deployment and server administration procedures.

Never:

- Delete information whose purpose or dependencies remain uncertain.
- Disable database integrity safeguards to facilitate cleanup.
- Delete active or recovery-critical job information.
- Delete essential historical prediction information.
- Delete subscriber, payment or subscription records as part of football data optimization.
- Perform unapproved destructive production operations.
- Deploy experimental changes directly to production.
- Delete essential backups.
- Expose credentials, private keys or API secrets.
- Compromise application availability merely to achieve storage savings.

Use least-privilege access wherever practical.

Administrative access does not constitute unrestricted authorization to perform destructive operations.

Proceed autonomously with non-destructive investigations, local implementation and safe testing.

Obtain explicit approval before each destructive production optimization, production deployment or production backup deletion.

## 16. Documentation and progress tracking

Create and maintain a progressive database optimization report under `implementation-docs`.

For each optimization stage, document:

- Stage number and description.
- Current implementation status.
- Initial database size.
- Identified problem.
- Root cause.
- Affected tables and code.
- Data dependencies.
- Proposed solution.
- Estimated storage savings.
- Development implementation results.
- Staging validation results.
- Prediction performance comparisons.
- Backup and recovery procedures.
- Production approval status.
- Production execution results.
- Actual logical storage reduction.
- Actual physical disk-space recovery.
- Remaining database size.
- Cumulative storage recovered.
- Current database growth rate.
- Outstanding risks.
- Recommended next optimization.

Maintain separate measurements for development, staging and production.

Update relevant implementation documentation as changes are completed.

Ensure future coding agents can understand completed work and continue from the current optimization stage without unnecessarily repeating previous investigations.

## 17. Expected final outcome

### Development

The local codebase should contain:

- Optimized database schemas.
- Safe database migrations.
- Efficient data ingestion.
- Supported-market filtering.
- Duplicate prevention.
- Idempotent processing.
- Compact historical data storage.
- Automated retention and cleanup mechanisms.
- Automated tests.
- Updated implementation documentation.

### Staging

The staging environment should:

- Run the optimized application.
- Demonstrate successful database migrations.
- Demonstrate reduced storage consumption.
- Demonstrate controlled database growth.
- Preserve existing application functionality.
- Preserve prediction accuracy and reliability.
- Demonstrate tested recovery and rollback procedures.

### Production

The production environment should progressively achieve:

- A substantially smaller database.
- A sustainable database footprint, preferably below 50 GB.
- Increased available server storage.
- Controlled future database growth.
- Reduced unnecessary data collection.
- Reduced redundant database writes.
- Automated database maintenance.
- Appropriate backup retention.
- Preserved prediction accuracy.
- Preserved application functionality.
- Preserved subscriber information.
- Improved database efficiency where measurable.

## 18. Immediate execution instructions

Begin by reviewing the existing database audit, implementation documentation, current codebase and database.

Do not immediately execute destructive cleanup operations.

Identify and rank the highest-confidence optimization opportunities.

Investigate the existing compact PredictionRefreshIntent implementation as a potential early optimization, without assuming that it is automatically the safest option.

Determine which unnecessary data generation mechanisms should be stopped first.

Prepare a prioritized optimization plan showing:

- Proposed optimization.
- Affected tables.
- Root cause.
- Estimated storage savings.
- Risk level.
- Dependencies.
- Implementation requirements.
- Recovery requirements.

Select the safest meaningful first optimization.

Implement and test it in development.

After successful development testing, deploy and validate it in staging, subject to existing environment permissions.

Present the first proposed production optimization, its expected storage savings, risks, validation results and verified recovery arrangements for approval.

After approval, execute the individual production optimization, measure the actual results and reassess the next opportunity.

Repeat the development → staging → production cycle progressively.

The ultimate objective is not merely to delete existing data, but to fundamentally improve how GoalHint collects, processes, stores, maintains and retains information so that the database remains as small, efficient, reliable and sustainable as possible.
