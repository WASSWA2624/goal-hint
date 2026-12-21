# 316. Production database optimization and automatic retention

**Status** Keep **730 days of essential football results** and extend protection for older replay and audit needs. Hosted inspection deferred all 523 older fixtures. A later count found 543 beyond the moving cutoff. Recovery and full application checks remain open. No deployment, scheduling, cleanup, hosted backup or hosted schema change took place. **0 GB reclaimed.**

### Cache and schema checks, 21 December 2026

The [cleanup rehearsal](../../implementation-docs/database-optimization-progress.md#cache-and-schema-verification) verified that expired response removal preserves forecasts, corrected results and public reads on isolated data. The existing cache loop runs independently of the retention worker. Its production backlog still needs verification. Keep refresh jobs and fixtures on hold. No new deletion path is enabled.

### Hosted checkpoint, 20 December 2026

The [verification record](../../implementation-docs/database-optimization-progress.md#hosted-rehearsal-and-recovery-gate) covers both hosted ledgers, staging browser checks, the read-only production preview and recovery failures. The inspection service ran in memory. The legacy worker remains selected.

| Gate | Result | Required next evidence |
| --- | --- | --- |
| Recovery | Encrypted synthetic MariaDB recovery passed. Fresh MariaDB bootstrap and unmodified MySQL restore failed. Payment snapshots have limited scope. | Prove targeted recovery on a representative, independently protected MariaDB copy with later writes preserved. |
| Preview | Both ledgers matched 113 migrations. The worker reported missing Tipster visibility. A separate read-only check matched all 523 fixtures and found zero Tipster links. | Resolve all dependency and eligibility checks, qualify the release and observe both schedules. Keep all categories on hold. |
| Prediction and application | Archived results and fingerprints matched. Staging guest checks passed on empty feeds. | Replay identical inputs before and after simulated cleanup on an isolated copy. Exercise populated and authenticated workflows and resolve regression failures. |

### Initial implementation checkpoint, 20 December 2026

| Area | Implemented and checked | Still required |
| --- | --- | --- |
| History protection | Exact boundary regression across ingestion, forecast SQL and fitted outputs. An earlier forecast demonstrated the need for older input holds. | Verify production replay inputs, open corrections, backfills and all indirect dependencies before any mutation. |
| Baseline | Read-only metadata by default, MariaDB and MySQL identity and size methods, internal free bytes and comparable growth intervals. | Collect private operational baselines, mount and table allocations, owners, migration and grant evidence, and rehearse recovery. |
| Startup and preview | Reproduced three incompatible keys with sanitized values. Replaced implicit cleanup with explicit read-only preflight and minute or daily preview. Added package pinning and pruning protection. | Qualify a complete release on staging, verify its migration ledger, profile and real execution plans. No selector or cron change is enabled. |
| Candidate inspection | Index-ordered fixture and finished-job pages with private continuation cursors. First protection reasons or explicit deferrals. No apply path. | Complete eligibility proofs, recovery holds, bounded writes and transactional rechecks. Source pages and result batches stay out of scope. |
| Health | Production-mode watcher detects known startup failures independently and checks worker-volume pressure. | Verify incident delivery, success per schedule, backlog, disk runway and restart behavior before any activation. |

See [implementation evidence](../../implementation-docs/database-optimization-progress.md) and the [operator runbook](../docs/deployment/how-to-deploy.md#vps-football-history-retention). Checklists below retain open items where hosted evidence or other parts of the task remain outstanding.

**Local verification** The focused suites, lint, typecheck and build passed. The broad app and Python runs reported 24 and eight failures respectively. Each failing test also failed on the original `f2460aec` source. See the [test record](../../implementation-docs/database-optimization-progress.md#local-verification-of-the-inspection-changes). Production still has its original legacy worker. Zero bytes were reclaimed.

## Objective and order of work

Keep every prediction and application workflow reproducible while reducing the rate of new writes, eliminating proven redundancies and returning disk space to the host. Preserve the current 730-day model input window, including its weighting, coverage and fallback rules. This decision supersedes the shorter-window experiments in the [20 December investigation](../../docs/production-database-and-retention-review-2026-12-20.md).

1. **Make maintenance observable and safe to start.** Reproduce the startup failure, separate deployment from execution, fix the query plans and prove recovery.
2. **Restore automatic cleanup in small steps.** Start with terminal processing records, then eligible expired fixtures. Keep each category independently stoppable.
3. **Reduce new writes before migrating old data.** Prioritize growing forecast projections, sealed receipts and odds. Measure savings per new fixture and per refresh.
4. **Recover existing space.** Benchmark lossless representations on a restored copy, migrate one verified group at a time and reclaim physical space only when the net benefit justifies the operation.

A 50 GB database remains a stretch goal. The earlier 96–155 GB range was illustrative. **No amount of disk recovery is guaranteed.** If a change loses evidence, alters output or cannot be reversed safely, keep the data and report the cost.

### Implementation sequence

| Change set | Depends on | Deliverable |
| --- | --- | --- |
| 1. Baseline and alerts | Current release inventory | Read-only measurements, frozen regression fixtures, startup failure reproduction and independent monitoring from sections 1, 2, 6 and 9. |
| 2. Safe launcher and preview | 1 | Compatible release, bounded queries and previews for both schedules. Deploying the worker cannot remove data. |
| 3. Routine retention | 2 and a verified restore | Activate the qualified categories in section 4 separately through the rollout in section 7. Leave other categories in preview. |
| 4. Storage improvements | 1 for isolated experiments, 2 and 3 for production | One independently tested change per representation in section 5. Measure the new write rate before starting historical conversion. |
| 5. Physical reclamation | Successful conversion or verified cleanup of the target table | One operation and space ledger per table under section 8. Repeat only where the measured net gain is positive. |

Run sections 6 and 9 throughout. A problem with one category must not disable monitoring or prevent independent safe work.

## Starting evidence

These decimal GB measurements come from 20 December 2026. Refresh them before any maintenance. The [previous optimization record](../../implementation-docs/database-optimization-progress.md) describes earlier work, including already recovered space.

| Measure | Last observation | Planning implication |
| --- | ---: | --- |
| Production schema on disk | 270.59 GB | Measure allocated blocks and apparent bytes separately. |
| InnoDB data and indexes | 165.77 + 86.16 GB | Includes index costs already counted in each table. |
| Available shared disk | 196.03 GB | Reserve space for live growth, temporary files and rollback. |
| Schema growth since 15 December | 22.52 GB in 5.6 days | About 4.02 GB/day over a short interval. Recheck daily. |
| Old fixtures and maintenance | 492 past cutoff, 20 recent startup failures | Reclassify every record. A past cutoff alone confers no eligibility. |
| Staging schema on disk | About 29 MB | Use staging for compatibility and a separate realistic restore for volume and lock tests. |

The two largest tables accounted for 104.45 GB of estimated allocation. Core fixtures, results, result state, imports and fixture audits together used 4.20 GB. Shortening football history would address little of the storage problem.

## 1. Freeze the data contract

- [ ] Preserve the [existing cutoff](../src/server/football/history-retention.ts) and [forecast reader](../src/server/intelligence/live-local-history.ts). For a run starting at database UTC time `T`, freeze `C = T − 730 × 86,400,000 ms`. Only known kickoffs **strictly before C** enter expired-fixture review. Retain equality, unknown kickoffs, live, unresolved, postponed, future and disputed fixtures. Use Kampala time for scheduling and reporting. Never round a cutoff forward to midnight.
- [ ] When day 731 arrives, the corresponding portion of day 1 becomes eligible as the clock advances. Advancing the clock by one day advances the boundary by one day. Never remove a day based on the number of imported dates or rows. Hold the affected scope when ingestion is incomplete, the clock jumps or a correction is outstanding.
- [ ] For each active forecast, retry, evaluation or approved backfill with an older cutoff, protect its complete input interval and evidence. For example, a replay with a cutoff 30 days ago can require results up to 760 days old. Pin the exact inputs or extend retention for that scope until the work is complete. Preserve historical evidence required by published records beyond 730 days.
- [ ] Preserve provider and fixture identities, team and competition mappings, seasons, kickoff and schedule versions, lifecycle status and conflicts, verified regulation and required period scores, result chains, current pointers, import and change receipts, integrity seals, retrieval, provider, observation, verification and application clocks. Preserve both ways the reader establishes availability through change events or catalog audit and import receipts.
- [x] Keep the [fit defaults](../src/server/intelligence/local-goals-fit.ts), [1,500-result cap](../src/server/evidence/fixture-model-evidence.ts), 180-day half-life, support floors of 30 weighted competition and six weighted matches per team, tie ordering, model versions, qualified sparse priors, market registry, odds rules, calibration and selection unchanged. Add a test that protects the agreement between ingestion, model lookback and retention.
- [ ] Exclude accounts, authentication, subscriptions, payments, wallets, referrals, financial and owner audits, Tipster purchases and ledgers, access rules, configuration, migrations and recovery copies from football cleanup. Retain published selections, original cycles, exact prices, performance history, voids, reversals and correction evidence. Keep unrelated analytics and member retention policies unchanged.

## 2. Establish the baseline and recovery path

**Deliverables** A private inventory, a reproducible comparison dataset, a restore rehearsal and a per-category decision register.

- [ ] Record the selected web, live worker, publisher and retention releases, runtime policy versions, effective roles, database identity, migration checksums, triggers, foreign keys, scheduled commands and relevant external readers. Verify the actual server and table visibility before comparing totals. Record aggregate results without secrets, member data or raw payloads.
- [x] Extend [storage measurement](../src/server/database/storage.ts) and its [contract](../src/server/database/storage-contract.ts) for production MariaDB 11.4. The original MySQL path used `@@server_uuid`, `information_schema_stats_expiry` and `JSON_STORAGE_SIZE`. Provide an engine-specific identity and metadata path. Label serialized JSON byte samples separately. Test both engines, session restoration and unavailable measurements. Begin with metadata only.
- [ ] Capture per-table data, secondary indexes, estimated rows, internal free space, table file allocation and schema directory allocation. Record host free bytes, temporary filesystem capacity, growth over 1, 7 and 30 days where available, load, query latency, polling delay, publication deadlines and job backlog. Compare matching workloads and timestamps. Do not delay the startup repair while longer baselines accumulate.
- [ ] Inventory cron, system timers, deployment and rollback links, exports, reporting tools and off-host consumers. Map foreign keys, triggers, JSON references, integrity dependencies and manual audit readers. Unknown ownership or incomplete visibility keeps the affected category on hold.
- [ ] Agree on maximum data loss and service recovery time. Verify an encrypted, independent, restorable copy covering everything each operation could affect, including schema, triggers, routines if present, migration ledger, evidence and dependencies. The prior scoped snapshots cover only part of production. Binary logging was off at inspection. Prove how later writes will be preserved or use a controlled write pause for the affected operation. Never overwrite newer transactions with an older snapshot.
- [ ] Rehearse restore, targeted repair and rollback on isolated MariaDB with realistic data volumes, schedules and high-fan-out fixtures. Disable provider calls, external notifications and payment dispatch in the rehearsal. Record duration, checksums, data comparisons and peak temporary space. Use the [backup runbook](../docs/backup-restore.md) as a starting point and verify hosted compatibility. Keep recovery copies off the production volume.

**Exit check** Every candidate has an owner, reader inventory, eligibility rule, protection reasons, recovery evidence and a maximum approved impact. Missing proof blocks writes to that category. Read-only diagnosis and test work can continue.

## 3. Repair the automatic cleanup safely

### 3.1 Separate release installation, inspection and execution

The previously installed version of the [retention deployer](../scripts/deploy-worker-cpanel.py) overlaid two files on a copy of the selected football source, linked dependencies to that release, ran the full cleanup and then switched the selector and cron. Both schedules use the shared worker profile. The stale parser rejected the cross-market candidate, Dixon-Coles and high-price shadow switches in a sanitized reproduction.

- [ ] Reproduce startup with the selected retention source and a sanitized profile containing the deployed setting names. Compare the supported keys against the live worker and [runtime policy](../src/server/config/runtime-policy.ts). Test the actual error and fail closed on unknown keys. Keep history import off and preserve live forecasting switches.
- [ ] Build a versioned, immutable retention artifact with its complete dependency manifest, generated client, runtime policy, schema expectations and lockfile identity. Qualify the same artifact on staging and production. Include retention preflight whenever a shared profile or live worker changes. Protect referenced releases from [worker pruning](../scripts/prune-hosted-workers.py).
- [ ] Change the [entry point](../src/workers/football-history-retention.ts) and deployer together. Add explicit preflight, read-only preview and scoped apply modes. Missing or invalid arguments must never initiate deletion. Make installation independent of initial cleanup and schedule activation. Update exact cron validation, rollback handling and tests together. Prevent previously installed commands from unexpectedly starting a write pass during the transition.
- [ ] At every launch verify environment, schema, role, UTC clock, migrations, policy version, required settings, locks, grants and relevant recovery status. Separate read-only inspection, restricted maintenance and schema administration. Review [existing grants](../docs/deployment/football-history-retention-grants.sql) before changing roles. Preserve the application's existing access needs without adding general delete or DDL rights.
- [ ] Retain the shared non-overlap lock. The minute schedule handles expired fixtures only. The daily schedule runs at 21:00 UTC, midnight Kampala, with independent budgets for each approved task. Record lock contention, startup failure, completion, interruption and zero-work success. Detect failure outside the worker so an exception before database initialization is visible.

### 3.2 Bound the work before enabling either schedule

The audited query plan for 492 old fixtures considered about 11.69 million extended and 0.90 million standard settlement index entries. A small result limit does not bound that work.

- [ ] Select just a bounded page of fixture IDs by `(kickoff, id)` first, then evaluate its dependencies by indexed lookups. Verify the current kickoff index and primary-key ordering before adding an index. Use deterministic keyset pagination and a separate retry list for held fixtures. Revisit late arrivals behind the cursor and periodically rescan the eligible range in bounded pages.
- [ ] Validate that the restrictive composite foreign keys in the [schema](../prisma/schema.prisma) enforce the exact cycle and batch relationships for both settlement revision tables. If proven, use indexed parent checks to establish the same protection. Otherwise benchmark fixture-leading indexes or indexed parent-to-child probes. Keep every protection until equivalence is demonstrated. Compare plans and measured rows examined on the restore.
- [ ] Drive terminal job selection from `(finishedAt, id)` and completed batches from `(completedAt, id)` or a proven account-scoped equivalent. Avoid rescanning all intents or sorting the full result-batch index for each small page. Assess incremental index cost, write latency and both database dialects before proposing migrations.
- [ ] Use the existing [provider-then-fixture lock order](../src/server/predictions/history-mysql-store.ts) shared with imports, results and settlement. Recheck eligibility and versions inside the transaction. Coordinate batch recovery with the poller lease and use the relevant job lock for terminal jobs. Roll back on a new dependency, unexpected count or seal failure.
- [ ] Bound selected parents, **all child writes**, bytes, lock wait, transaction time and total run duration. The current fixture limit of 1,000 can still cause unbounded child work and odds-chain traversal. Start rehearsal at one fixture or up to 100 total row mutations per transaction, whichever binds first. Defer oversized dependency groups intact until a safe procedure exists. Never leave a partially removed fixture.
- [ ] Commit progress with each batch or make restart safe by reclassifying from the last committed cursor. Use bounded retries for transient conflicts only. Stop between transactions on shutdown. Limit catch-up after outages and yield to result polling, prediction and publication deadlines. Set a hard per-category daily limit from observed arrivals and measured spare capacity. Persist consumption across restarts. An exhausted limit defers work and raises a backlog signal.

**Exit check** Both schedules pass startup, lock contention, no-work, restart, stale profile, wrong database and timeout tests. Plans avoid large unrelated scans. The old launcher and the new inspection path cannot trigger unapproved mutations.

## 4. Prove eligibility and restore routine cleanup

Implement one versioned classifier shared by preview and apply in the [retention service](../src/server/football/history-retention.ts). The decision for each candidate is **retain**, **defer** or **eligible** with an explicit reason. Unknown states default to retain. Test each category independently.

| Order | Candidate | Eligibility and exclusions |
| --- | --- | --- |
| 1 | Terminal refresh intents and stages | Require a finished terminal job, matching validated outcome and no active lease, retry, replay or recovery hold. Verify the fallback seal, retain its compact source receipt and prove reconstruction before retiring the intent and redundant stages. Keep manifests, outcomes, accepted results and job identity. |
| 2 | Expired public response bodies | Reuse the [cache reconciler](../src/server/cache/mysql-public-cache.ts) and its existing bounded maintenance loop. Confirm the stored expiry and generation checks. Track refill and churn. Never include tags or the invalidation journal in this sweep. |
| 3 | Expired fixtures and descendants | Apply section 1, then protect every cycle, prediction, settlement, event required for replay, published leg, `TipsterSlipSelection`, implied evidence, pending poll, dispute and audit reference. Include JSON and indirect references. Defer shadow and November replay records guarded by immutable triggers. Prove the removal order for every child and shared odds chain. Only remove the parent last. |
| 4 | Historical source pages | Disable the current age-blind drain in the replacement worker. Never null a coverage reference just to make a page eligible. Require a verified normalized replacement, permitted retention, no coverage, correction, retry or replay dependency and no remaining consumer of the original bytes. Keep mixed pages if any member is protected. |
| 5 | Completed result batches | Replace the absence-of-child check with the [compaction classifications](../src/server/database/history-compaction-contract.ts). Preserve errors, missing requested results, unmatched and mixed batches, unresolved recovery and every sealed source still needed by a compact receipt. If a member count would change, validate the original membership and handle the unit atomically or defer it. |

- [ ] For every preview, report target identity, immutable release, policy version, frozen cutoff, coverage, cursors, eligible counts, estimated payload bytes, retained and deferred counts by reason, and scan limits. Keep sensitive identities and manifests private. A preview must have no database writes, locks for mutation, provider traffic or schedule changes.
- [ ] Bind each initial apply to a reviewed target, category, policy version, expiry, cutoff and maximum impact. Use the same classifier and restrict the first batch to previewed identities. Skip changed rows. Abort on scope expansion, unexpected triggers or missing coverage. Daily automation uses only the subsequently approved rules and caps.
- [ ] Route late corrections for existing protected fixtures through the normal correction path with original clocks. Hold unresolved arrivals for review. Do not reset history-import switches, silently recreate purged archives or turn late information into evidence available at a past cutoff.
- [ ] Distinguish an empty eligible set, a partially inspected range and an unavailable inspection. Track oldest eligible age separately from oldest protected age. Test that one permanently held fixture cannot prevent progress elsewhere.

**Exit check** Identical previews on a frozen database yield the same decisions. A repeated apply changes nothing after successful completion. Inserting a protected reference between preview and apply prevents removal. Crash recovery after any committed batch yields the same final state as one uninterrupted run.

## 5. Reduce storage at the source

Investigate these work packages on the isolated restore. Prioritize **measured net bytes saved** and avoided growth per unit of work. The sizes below are disjoint baseline allocations except where explicitly described as a subset. A table's current size is the upper bound for studying it, never an estimate of what can be removed.

### A. Forecast outcomes, decisions and evidence

**Scope** 60.21 GB of pick projections, 31.04 GB of forecast data and 11.90 GB of evidence.

- [ ] Measure rows and serialized bytes per refresh by registry version, published, unavailable and superseded status, and active, locked and historical use. Separate the historical 784-outcome catalogue from the current 62-outcome profile. Verify the new profile stays bounded. Never reinterpret old revisions using the current registry.
- [ ] Trace the [projection writer](../src/server/predictions/fixture-pick-store.ts), [extended picks](../src/server/predictions/extended-market-picks.ts), [feed filters](../src/server/matches/feed-selected-picks.ts), detail, official picks, slips, Builder and Tipster reads. Inventory raw SQL and forced index names alongside Prisma access.
- [ ] Prototype keeping each sealed decision once, sharing immutable model and registry metadata and encoding unavailable outcomes compactly. Retain fast indexed projections for current, locked and frequently queried history. Test a lossless, versioned historical representation for superseded projections. Preserve every original key, status, reason, confidence, payout mass, sort order, quote and integrity check. Never rerun a newer model to reconstruct a historical pick.
- [ ] Compare source snapshots and extension payloads by canonical content, version, source, rights, scope and evidence clocks. Share only identical immutable content. Preserve occurrence-specific provenance, seals and retention obligations. Do not share across incompatible access or expiry boundaries.

### B. Provider observations and lifecycle history

**Scope** 39.92 GB across result batches and the two receipt tables.

- [ ] Qualify the existing [read-only census](../src/server/database/history-compaction.ts) on MariaDB and MySQL. Start with a small isolated page, for example `npm run db:compaction-report -- --max-fixtures 20 --page-size 5 --max-batches 20` from `next-js/`. Check the pending-batch plan before any hosted run. Monitor time, rows examined and contention. Resume by both cursors. Report incomplete coverage explicitly.
- [ ] Reuse the deployed compact v2 [result writer and reader](../src/server/results/result-sync-mysql-store.ts). Compare legacy bodies against reconstructed receipts from the sealed batch. Require exactly one matching observation, verified source identity and equivalent original serialization. Leave ambiguous, unmatched or missing sources untouched. Benchmark a versioned migration of eligible legacy copies.
- [ ] Separately measure unchanged confirmations after finality and polling exhaustion. Preserve source observations, changes, conflicts, latest confirmations, lifecycle cursor, result predecessors, pending settlements, shared receipts and implied evidence. Missing reference visibility or pending batch recovery blocks this compaction. Protect shared batches against concurrent recovery.
- [ ] Before changing future writes, prove that late corrections, duplicate suppression, receipt recovery, `lastSyncAt`, next poll timing and lifecycle reconstruction stay identical. Keep the [census](../docs/history-compaction.md) read-only. A separate maintenance implementation requires its own scoped retention decision and evidence review.

### C. Settlements and corrections

**Scope** 57.21 GB of settlements, pointers and receipts. The extended revision table alone was 52.43 GB.

- [ ] Classify transitions by market, model generation, pending or terminal status, predecessor, result identity, elapsed time, score, reason and corrected evidence. Compare the [result writer](../src/server/results/result-write.ts), [goal settlement writer](../src/server/predictions/goal-market-store.ts) and [settlement audit](../src/server/settlement/settlement-service.ts). In the review, 71 of 74 linked examples stayed pending with different result identities. Equal status does not establish duplicate evidence.
- [ ] First benchmark lossless storage of common fields once per fixture, cycle or batch with compact per-market differences. Preserve every revision ID, input hash, previous link, result binding, timestamp, change event, current pointer and correction anchor. Reconstruct and validate the complete chain, including older terminal states used by [slip readers](../src/server/slips/slip-forecast.ts).
- [ ] Require equivalent audit, currentness and settlement behavior for every supported market. Keep the existing transition stream if suppressing minute-only changes alters any event or history. Do not drop or bypass append-only triggers, remove intermediate predecessors or silently relabel a transition.

### D. Odds, operations and smaller categories

- [ ] **Odds, 22.68 GB.** Reuse the [odds policy](../src/server/live/live-plan.ts) and [storage reader](../src/server/odds/odds-mysql-store.ts). Review intermediate snapshots after their stored `retainUntil` and applicable rights review. Preserve published, closing, recovered and in-play prices used by readers, predecessor links, revalidation receipts, withdrawal evidence, official picks, Builder, Tipster and settlement. Do not infer eligibility from age alone.
- [ ] **Jobs and quota, 7.73 GB.** Model the retry, fencing, cost, rate-limit, incident and idempotency horizons first. Measure the benefit of compacting terminal event details while retaining identity and reconciliation totals. Exclude active leases and uncertain dispatches.
- [ ] **Cache and invalidation, 5.93 GB including response bodies.** Exclude the bodies already counted in section 4 from additional savings. Keep generations and unacknowledged events. Prototype checkpoint-based compaction only after proving restart, late commits below a previously seen ID, missing acknowledgements and cache recovery. Apply the same caution to the separate 2.86 GB prediction change stream that also supplies evidence clocks.
- [ ] **Shadow predictions and November replay, 3.53 GB.** Trace [retrospective display](../src/server/matches/detail-service.ts), evaluation and backfills. Retain active and protected data. Consider cold storage only if rights, retrieval latency, audit and restoration requirements can be met.
- [ ] **Host files.** Inventory distinct physical blocks for releases, logs, exports and temporary packages. Protect selected releases, linked dependencies, verified rollback artifacts and independent recovery copies. Report host savings separately from database savings.

### E. Indexes and physical representation

- [ ] The 86.16 GB index total overlaps the table allocations above. Prioritize the 55.67 GB of secondary indexes in the two largest tables. Compare coverage, forced hints, foreign-key order, uniqueness and query plans across real read and write workloads. An overlapping prefix or absent usage counter is insufficient evidence for removal.
- [ ] Benchmark narrower internal keys, normalized market identifiers and lossless storage of repeated values on a copy. Keep public identifiers, collation semantics, composite identity constraints and integrity inputs stable. Compare size **including** new mapping tables, indexes and read costs. Retain the existing design if the net gain or compatibility is uncertain.
- [ ] For each viable layout, ship compatible readers first, then versioned writers, then bounded resumable backfill. Keep the original authoritative until complete per-record verification and read comparisons pass. Bound temporary duplication. Test interrupted migration, concurrent writes and rollback before switching readers. Retire old storage only after all consumers have migrated and the recovery window is covered.

## 6. Prove prediction and application parity

Before changing a writer or deleting data, run the current release and candidate against the same frozen inputs, original clocks, feature settings and engine version. Replay with a fixed clock and seeded identities where needed. Disable external side effects. Add regressions for each failure before implementing the fix.

| Area | Required comparison | Release condition |
| --- | --- | --- |
| Training history | Ordered result IDs, versions, scores, evidence hashes and availability, weights, effective support, sparse paths and exclusion reasons per target | Exact match, including no lost qualifying fixtures or future evidence |
| Forecasts | Training fingerprints, fitted parameters, expected goals, probabilities, confidence, outcomes, abstentions, selected picks, odds and locked decisions | Zero differences in the same deterministic runtime. Never relax the check to equal win counts. |
| Evaluation | Same eligible denominator, coverage, wins, Brier loss, log loss and calibration by competition, market and horizon | Identical on frozen inputs. Explain missing historical evidence and exclude it from proof of parity. |
| Settlement and history | All result and market chains, latest pointers, live transitions, voids, postponed matches, changed kickoff, corrections, terminal anchors, published slip grades and performance totals | Zero mismatches, broken seals, missing references or duplicate events |
| Application | Matches, filters, Match Details, history, Best Picks, Slips, Builder, Tipster, public performance, admin, analytics, authentication, access, subscriptions, wallet and payment reconciliation | Same responses, entitlements, ordering and totals. Exercise signed-out, member and owner paths in both themes and the Flutter web host. |
| Operations | Provider and quota usage, duplicate dispatch, recovery, cache invalidation, p95 query and request times, lock waits, poll latency, queue depth and publication deadlines | No lost work, stale responses, new timeouts or missed deadlines. Stop on sustained deterioration outside the measured baseline. |

- [ ] Reuse the [December replay](../docs/reports/dixon-coles-backtest-2026-12-19.md) with the original 730-day configuration. Use the 248 exact-history fixtures as a regression subset when the private archive is available. The broader reconstructed group is diagnostic only. Add prospective snapshots covering sparse leagues, promoted teams, season breaks, repeated polls, changed results and active backfills. Compare by identity at the same cutoff using the [evaluation protocol](../docs/forecast-evaluation.md).
- [ ] Test cutoff minus 1 ms, equality, plus 1 ms, leap day, midnight Kampala, unknown and future dates, old retries, late inserts, conflicting result clocks, a held oldest row, mixed batches and a fixture larger than the mutation cap. Test crashes before and after commit, two launchers, lock expiry, interrupted release installation and reprocessing.
- [ ] Run the existing [retention tests](../tests/football-history-retention.test.mjs), runtime policy and deployment tests, then the applicable [package suites](../package.json) from `next-js/`. Cover `test:storage`, `test:compaction`, `test:catalog`, `test:results`, `test:history`, `test:jobs`, `test:refresh`, `test:intelligence`, `test:publication`, `test:settlement`, `test:odds`, `test:feed`, `test:slips`, `test:publications`, `test:cache`, `test:monitoring` and `test:backup`. Add genuine MariaDB integration coverage for permissions, triggers, concurrent workers, migration and restore. Run the MySQL suites on their supported isolated server. Record skips separately.
- [ ] Validate Prisma migrations and any MariaDB overlays through the [hosted migration tooling](../scripts/deploy-mariadb.py). Confirm trigger order, check constraints, grants, indexes and migration checksums before and after restore. Finish with lint, typecheck, build and staged browser checks. No real payments, messages or provider requests are needed for these comparisons.

## 7. Roll out in reversible stages

| Stage | Action | Evidence required to advance |
| --- | --- | --- |
| A. Isolated rehearsal | Simulate the backlog and concurrent live workload on the production-shaped restore. Run preview, limited apply, retry, reversal and full recovery. | Section 6 passes, resource budgets measured and recovery verified. |
| B. Hosted staging | Deploy compatible readers and the worker with mutations disabled. Exercise synthetic cases and release rollback. | Correct target, artifact, role, health reports and no unplanned writes. |
| C. Production observation | After release authorization, verify both scheduled paths in preview mode through at least one daily cycle. Record a complete baseline, scoped candidate report and protected exceptions. | No startup failures or broad scans. Verify a fresh recovery point covering the reviewed scope before deletion. |
| D. Limited application | With category-specific approval, apply the smallest reviewed batch off peak. Reconcile counts, hashes, latency and user paths immediately. Start at one unit, then 10, then at most 100 row changes within the measured time and byte caps. | Every change accounted for, next pass idempotent and no parity or service regressions through a full daily cycle. |
| E. Routine operation | Enable one qualified category at a time. Drain backlog within a duty-cycle budget. Keep unqualified work disabled. | Both schedules healthy for seven days, including a busy match period, with declining eligible backlog and documented holds. |
| F. Historical migrations | Roll out each section 5 representation separately through A–E. Partition work by stable keys and version. Verify all migrated rows before retiring superseded storage. | Independent recovery and complete reconstruction proof for each migration. |

**Stop and rollback.** Stop only the affected maintenance task, prevent new claims, finish or roll back the current transaction, and preserve private checkpoints. Switch writes and reads back to a compatible release while both layouts exist. Leave live polling and publishing operational where safe. For removed data, restore into isolation, reconcile newer writes, validate every affected dependency and perform a scoped repair. A code rollback cannot recover deleted records. Reopen the task only after a successful repeat rehearsal.

## 8. Return space to the filesystem

- [ ] Maintain a ledger for each table and migration with the measurement date, eligible rows, serialized bytes, pre/post data and index allocation, temporary peak, new structures, remaining rollback copies, physical file blocks and shared-host free space. Record zero or negative savings honestly. Count each table once.
- [ ] Calculate net database bytes recovered as the allocated bytes of all affected original files before the change less the allocated bytes of **all** affected files afterwards, including replacements and retained copies. Report the change in shared free space separately. Distinguish archive transfers, internally reusable pages and avoided future growth. Never add these to physical bytes reclaimed.
- [ ] Allow busy tables to reuse space if a rebuild would quickly refill. Rank other tables by measured reclaimable blocks after compaction, growth avoided, operational risk, time and extra disk required. Verify sufficient capacity on both data and temporary volumes for peak copies, indexes, logs, concurrent growth, rollback and a safety reserve. Check the [previous MariaDB temporary-space incident](../../implementation-docs/database-optimization-progress.md) before choosing a method.
- [ ] Rehearse one table at a time on the matching server version. Verify actual lock behavior, cancellation, integrity checks, foreign keys, triggers and service impact. If the operation blocks critical writes or lacks headroom, defer it or use separately provisioned capacity and a reviewed cutover. Never automate rebuilds as part of daily cleanup.
- [ ] After approved physical work, repeat the section 6 comparisons, check table files and host free space immediately and after 24 hours and seven days. Publish a before/after ledger separated into actual GB recovered, verified growth reduction, outstanding opportunities and protected GB. Reassess the 50 GB goal using this evidence.

## 9. Monitor independently and close the work

Extend the [VPS watcher](../scripts/vps-watch.py) and [storage monitoring integration](../src/server/monitoring/monitoring-storage.ts). Verify the incident destination, owner and deduplication through a test alert before enabling writes. Keep a bounded private record of attempts, successful completions, release, mode, policy version, cutoff, inspected and changed rows, holds, lag, duration, retries and errors. A preview or lock skip cannot satisfy the successful apply heartbeat.

The following are proposed initial thresholds to tune during rehearsal.

| Signal | Response |
| --- | --- |
| Startup, permission, target, integrity or recovery failure | Stop affected writes and alert immediately, including failures before the worker can log. |
| Minute job missing for five minutes or daily pass incomplete after its six-hour budget | Alert on missing success. Distinguish a verified active daily lock from a stalled process. Detect repeated skips. |
| Oldest eligible backlog over 24 hours or growing for two daily passes | Report blocked reasons and throughput. Do not raise deletion caps automatically. |
| Disk use ≥70% or estimated runway under 45 days | Warn using a comparable positive growth series. Escalate at ≥80% or under 21 days. Unknown or stale evidence cannot clear an alert. |
| Changed model inputs, outcomes, settlements, rights or stale cache reads | Stop the rollout on the first confirmed mismatch and run the rollback procedure. |
| Worker deadline risk, excessive lock waits or p95 latency above the agreed budget | Pause catch-up, preserve the cursor and investigate before resuming. |

### Definition of done

- [ ] The 730-day history contract and older protected references survive every tested transition. No model, eligibility, API or user-facing behavior has changed.
- [ ] Both schedules report independent health, survive deployment and restart, process late data and keep eligible backlog bounded. Simulated failures reach monitoring.
- [ ] Each enabled category has a reviewed policy, measured net saving or avoided growth, and a successful restore and rollback exercise. Remaining exceptions have recorded owners and reasons.
- [ ] Compare 7-day and 30-day storage growth with the baseline after accounting for fixture, refresh and polling volume. Record the remaining capacity and the next largest safe opportunity. Do not claim a 30-day result until measured.
- [ ] In the implementing changes, update the [app overview](../../docs/APP_OVERVIEW.md) where behavior changes, [database progress](../../implementation-docs/database-optimization-progress.md), [operations](../../implementation-docs/server-management-and-worker-optimization.md), [deployment](../../implementation-docs/deployment-and-version-control.md) and affected football, prediction, odds and slip topics. Keep source, staging and verified production status distinct.
