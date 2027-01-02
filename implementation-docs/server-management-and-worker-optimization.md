# Server management and worker optimization

## 2 January worker handoff

The production football worker and paired publisher run `3a3bb32d`. The previous worker process had remained on `c26a59dd` after the release selector changed. It drained before the replacement started. A later bounded catalogue collection held the football lock, then the worker restarted and attached its result and live-detail pollers. The 28-scope Uganda profile linked 97 events in that collection; unresolved identities remain deferred. [Deployment and collection evidence](deployment-and-version-control.md#2-january-catalogue-and-builder-follow-up).

## 1 January paired worker release

Production selected football and publisher revision `5eafe249aea62ff67222048c6a55101aed057a50`. The football worker became ready at 19:01:28 UTC and completed a result poll 7 seconds later. The publisher passed the pair and production TLS schema checks. The ordinary schedule continued with rolling publication disabled.

The [release checklist](../next-js/docs/reports/fixture-union-2027-01-01.md) covers an approved pre-manifest catalogue pass, early preparation and rolling publication. `GOAL_HINT_EARLY_PREPARATION=true` allows a fresh daily job to overlap odds and discovery after fixture preparation and complete once history and run checks succeed. The process still requires its preparation receipt. The ordinary forecast, publication and audit deadlines remain 02:25, 02:30 and 02:36 Kampala. Dated exceptions retain their original fences.

Production loaded `GOAL_HINT_EARLY_PREPARATION=true` on 2 January after its ordinary publication window. The ready worker and its results and live details pollers were verified. On the next fresh ordinary run, the preparation job is eligible at midnight Kampala. Verify the preparation receipt and subsequent forecast dispatch in the worker log before claiming an unattended run succeeded.

`GOAL_HINT_ROLLING_PUBLICATION_HOURS` accepts 1 or 3 with worker settings and country pricing. An hourly `--rolling-slot` launcher can run alongside the staged batch using the same publisher lock. Check the actual service schedule and monitor `fixture-union`, `automatic-discovery` and `automatic-append` alongside live queues, provider rate limits and unresolved claims. AI review requires an additional explicit mode gate. See the [launcher runbook](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

## Optional AI settings

[AI configuration](../next-js/docs/slip-ai.md) controls grouped review and proposal stages, verified model choices, prompt, limits, billing calendar and country overrides. The publisher reloads revisions at dispatch boundaries. This integration uses a separate disabled-by-default key and usage ledger. It adds no new cron schedule and makes no retrieval calls. Provider Batch is incompatible with the active deadline. The dashboard reports request usage, recent local fallback and per-model pauses. Owners may settle held amounts once against a confirmed provider statement. Group concurrency is bounded locally and across publishers by the locked ledger. Settings changes invalidate in-flight work. The provider connection is aborted on disable where possible. See [review controls and rollback](../next-js/docs/slip-ai.md).

## Worker management

The 30 December [deployment](deployment-and-version-control.md#30-december-contextual-risk-and-worker-settings-release) enabled worker settings, regional pricing and contextual risk on both sites. The production football worker and stored publisher used `1a18941a` with the same switches. The worker reported ready at 23:39 Kampala. After the launch check, the temporary supervisor drained and exited. The 23:45 cron run started one worker with both pollers. Result polling completed. The initial in-play odds update reported partial coverage. The [31 December recovery](automatic-slips.md#31-december-recovery) records a subsequent discovery permissions failure and the observed recovery passes.

[Owner settings](../next-js/src/app/api/admin/workers/route.ts) expose verified targets, counts, caps, overlap, tie tolerance and five odds bands. POST compares the revision under the allocation lock and audits the previous and current values. Preview uses stored data only. The new table and grants are required for the panel. `GOAL_HINT_WORKER_SETTINGS=true` applies saved settings on subsequent planning and rechecks limits before booking and publication. Existing jobs and clocks continue to run. There is no new Run All action, independent schedule editor, country time-zone inheritance or worker notification channel. [Settings and migration](../next-js/docs/goalhint-improvement.md)

The production football worker prepares a private set of candidate legs. The paired publisher verifies bookings and appends slips before 02:30 Kampala. Both staged and standalone publishing share the availability cache, credit checks and booking reservations. The tables below distinguish the last recorded hosted checks from the [source schedule](#pre-match-batch).

## Hosted service inventory

The VPS serves production and staging through cPanel, Apache and Passenger. Both sites use the same MariaDB service with separate schemas, web profiles and database roles. Staging qualifies web artifacts with `noindex` and live provider jobs disabled. Rehearse shared Apache, MariaDB, scheduler and systemd changes on isolated Linux. [Hosted release process](deployment-and-version-control.md), [VPS audit](../next-js/docs/reports/vps-optimization-2026-11-28.md).

| Service | Last verified configuration or operation |
| --- | --- |
| Web | On 31 December 2026 both sites verified commit `aae7c1d1`, build `SqgqA9A7JEynskJpvYTia` and 120 migrations. Production's browser check loaded four slips. [Web release](deployment-and-version-control.md#31-december-tipster-slip-action-outlines) |
| Apache and Passenger | cPanel supervises Apache and assigns a Passenger group per site. The November audit verified a six-process global pool, with a production minimum of two processes and a limit of 12 concurrent requests per production process. The 4 December recovery verified the registered Node.js 24.18.1 interpreter for both sites. |
| MariaDB | The November audit verified MariaDB 11.4.14, a 4 GiB InnoDB buffer in `99-goalhint-buffer-pool.cnf`, `O_DIRECT` and a 151-connection server limit. Capacity per process was five connections for production web, two for staging web and eight for the football worker. |
| Football ingestion and forecasting | Production cron checks the lock every five minutes. One worker can span multiple ticks and drains at its 24-hour runtime limit. On 31 December cron restarted `4c76e79f` at 09:50 UTC with both pollers active. Continuous result polling succeeded. Staging provider jobs remained disabled. [Paired release](deployment-and-version-control.md#31-december-slips-and-administration-release) |
| Best Slips publisher | Production paired the routine worker with the `4c76e79f` stored publisher. Staging had no scheduled publisher. The separate Uganda recovery used `54969c02` on 31 December. The 13:00 EAT check had partial coverage and appended no slips. The outcome of the routine overnight cycle remains unverified. [Discovery evidence](automatic-slips.md#31-december-recovery) · [Runbook](../next-js/docs/daily-slip-publications.md) |
| Monitoring | Munin and sysstat track host resources. Separate `goalhint-watch@` timer instances sample HTTPS, database readiness and queue health every five minutes. |

### 24 December publisher incident

At 2026-12-24 21:05 UTC, the public Best Slips archive contained four Goal
Hint publications for Dec 21, one for Dec 22, and none for Dec 23 or Dec 24.
The production crontab has half-hour publisher runs, and the reviewed football
and publisher pair at `af805963695cb3254a3309368b19c949ef6c9267` passes the
launcher check. Its private log records repeated generic unavailable events.
A sanitized read-only preflight of the active publisher runtime reported
`RuntimePolicyError`: the older paired release rejects the newer web profile's
`GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID`. That merchant ID belongs to site payment
processing and is not consumed by slip publication. A read-only preflight using
the publisher's temporary profile with this one setting excluded passed policy
validation. Source commit `8e881c7c578e16c9db3dec05dfee64bccbefaba5` excludes
that key alongside the four unused ShuleKeeper settings. The production
launcher was atomically replaced after confirming the publisher lock was free;
its previous copy is retained for rollback. `bash -n`, the release-pair check,
and the sanitized publisher policy preflight pass. The unfiltered web profile
and publisher database, approval and odds-rights settings remain intact. The
first scheduled run after the fix completed at 22:31 UTC with a published
terminal result. The public Best Slips API returned two slips and summary count
two for Dec 25 to a signed-out guest. No eligibility or odds rules were changed.
[Publisher runbook](../next-js/docs/daily-slip-publications.md#daily-batch-launcher),
[hosted launcher](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The November host audit recorded Ubuntu 24.04.5, 12 vCPUs, about 24 GiB RAM and loopback Memcached. Application jobs use MariaDB. Identify the running web release from its receipt, the football process from its worker selector and ready event, and the publisher from its launcher and slot result. [Effective host settings](../next-js/docs/reports/vps-optimization-2026-11-28.md#privileged-host-inspection), [web receipt](deployment-and-version-control.md#phone-spacing-and-matches-recovery-rollout), [Passenger recovery](deployment-and-version-control.md#cpanel-passenger-recovery), [football and publisher handoff](deployment-and-version-control.md#forecast-readiness-and-result-recovery-promotion).

## Process and worker responsibilities

- **Web requests.** Passenger serves the public site, sessions, owner tools and checkout, including payment webhooks. Matches and Slips read stored results. Matches can stream counts ahead of the list. The Slips tab can start the gated archive request during navigation. Builder generates combinations on request at `/en/builder`. [Feed timings](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#initial-matches-cards-and-best-slips-navigation), [Slip Builder](slip-builder.md), [Payments](payments.md).
- **Football process.** Coordinated mode runs selection, cutoff, forecast and enrichment consumers. Separate database leases coordinate result and detail pollers. Durable jobs can commit with application state and use idempotency keys, lease fencing and a hard deadline. `GOAL_HINT_FOOTBALL_FORECAST_CONCURRENCY` accepts 1–6 and defaults to 1. A second coordinated launcher would also bring scheduler and poller work. The prediction pipeline freezes evidence, fits the Local Engine, evaluates markets, publishes one revision, locks it at cutoff and later settles it against verified results. [Prediction engine](prediction-engine.md#how-the-implementation-works), [VPS football launcher](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [durable jobs](../next-js/docs/durable-jobs.md), [runtime policy](../next-js/src/server/config/runtime-policy.ts).
- **Shared enrichment.** `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` disables historical archive imports and ten-minute forecast-history fetches while preserving daily/current fixture discovery, live results and enabled detail polling. The nightly batch can still run scoped history preparation. Historical batches yield to higher-priority fixture work and preserve checkpoints during bounded retries. Selective odds and history use distinct jobs on the enrichment consumer. Their quota policy reserves capacity for live results, discovery and cutoff work. [Archive scheduling](fixtures-and-live-data.md#historical-fixture-and-detail-backfill), [forecast history](../next-js/src/server/football/forecast-history-preparation.ts), [selective odds](odds-and-market-updates.md), [quota policy](../next-js/src/server/live/live-detail-quota.ts).
- **Football history retention.** The legacy minute and 21:00 UTC schedules share a lock. Their standalone policy rejected three settings accepted by the live worker on 20 December. Keep the live settings and historical import switch unchanged. The replacement [inspection worker](../next-js/src/workers/football-history-retention.ts) supports explicit preflight and bounded previews only. The in-memory preview reported incomplete Tipster visibility under the production football role (97 visible tables versus 172 for the app). No permissions, schedules or selectors changed. See the [retention runbook](../next-js/docs/deployment/how-to-deploy.md#vps-football-history-retention) and [database progress](database-optimization-progress.md).
- **Refresh storage retention.** The active production worker uses the compact refresh-intent reader/writer. Bounded operational cleanup removed 115,396 intents and 625,998 stages, then verified table reconstruction reduced their files by about 180.22 GB and 9.06 GB respectively. A further terminal cleanup removed 311 intents and 1,561 redundant stages; online rebuilding left the current files at 10,485,760 and 54,525,952 bytes. This separate policy applies only to terminal processing data and does not change the football-history cutoff or delete active work. On 16 December, the compact result/lifecycle writer and reader deployed after both table checks and the migration ledger were repaired. Existing observation bodies were not backfilled and the historical tables were not physically compacted; see [database optimization progress](database-optimization-progress.md).
- **Best Slips publisher.** The supervised daily publisher starts from a successful process receipt and stored offers. The updated source keeps trying eligible work when a band is incomplete, preserving the 30-minute kickoff buffer and the hard publication cutoff. The launcher audits the same civil date from 02:36. Inspect per-band errors, conflicts and search limits even after partial success. [Publisher runbook](../next-js/docs/daily-slip-publications.md).
- **Worker handoff.** Run `--check` on the inactive release to verify policy and database access without provider calls. Switch the selector between publication slots, identify the prior process including its CageFS path where applicable, and let it drain. The installed cron starts the selected release when the lock clears. Verify its ready event, both pollers and the next paired publication. [Worker handoff and pruning](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).
- **Risk settings and audit.** Both service accounts need read access to `RiskPolicyRevision` and insert access to `SelectionRiskAudit`. Check the [grants](../next-js/docs/deployment/selection-risk-grants.sql) and [audit references](risk-management.md#tracing-a-decision) when tracing a failed decision or publication.

## Pre-match batch

The [runtime policy](../next-js/src/server/config/runtime-policy.ts) enables `GOAL_HINT_PRE_MATCH_BATCH_ENABLED` only when both Node and the deployment environment are production. The [football runtime](../next-js/src/server/live/live-runtime.ts) also requires coordination, Local Engine-first forecasting, hourly selection capacity, forecast-history preparation and verified odds collection and projection. The publisher uses its own database role. Keep both releases paired.

### Default Kampala schedule

| Time | Work and completion evidence |
| --- | --- |
| 00:00 | Start preparation for two calendar dates covering kickoffs from 03:00 inclusive to the following 03:00 exclusive. Check the run manifest and date receipts. With regional pricing active, warm-up can begin once the manifest exists |
| 01:15 | With regional pricing off, the final 30 minutes of ordinary preparation open the target search window. This time moves with the processing reserve |
| 01:45 | Successful preparation allows forecast jobs and processing. Processing can start the first pool when one fixture is ready or every job is terminal. A successful process receipt and a valid plan allow the publisher to proceed |
| 02:25 | Ordinary forecast work expires at the latest. The fixture cutoff and 30-minute minimum lead can shorten a job |
| 02:30 | Ordinary planning, reservation and append close. Rolling work can resume, even if the publisher produced zero slips |
| 02:36 | The independent launcher audit examines the current civil day's terminal result. Verify database appends for the same run |
| 03:00 | First eligible hourly selection after ordinary release. The UTC provider day also changes at this time |

`GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES` accepts 15–120, default 45. Changing it moves the end of preparation and the legacy search window. The ordinary close stays fixed. A matching `GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE` instead shifts forecast work to 04:00–06:30 with release at 07:00. The planner and publisher skip this exception. [Clock policy](../next-js/src/domain/pre-match-batch.ts) · [Durable stages](../next-js/src/server/football/pre-match-batch-job.ts) · [Publisher gate](../next-js/src/server/slips/staged-best-slip-plan.ts)

After fixture selection, the [preparation loop](../next-js/src/server/live/pre-match-batch-runtime.ts) checks [source prices](odds-and-market-updates.md#pre-match-batch-price-capture-and-reuse), then eligible [bookmaker discovery](automatic-slips.md#bookmaker-discovery), then history. It checks for more than a minute remaining in the current segment before each of these steps and waits up to five minutes between rounds. The [runtime](../next-js/src/server/live/live-runtime.ts) bounds each warm-up by 40 seconds and the job and preparation deadlines. The three collection phases report failures independently and recheck ownership. No extra cron entry is needed.

The worker guards the last confirmed lease with a monotonic timer even during a blocked renewal. A lost lease cancels handler work. Queue fencing still governs final writes. Preparation reports failed date imports and can continue the other date after an ownership checkpoint. Failed history collection is surfaced. The processor logs a missing run or a minute without forecast progress. The publisher distinguishes incomplete, failed and expired process receipts, backs off transient activation failures up to 60 seconds and stops at the normal deadline. Cancellation reaches discovery, provider waits and booking calls. An uncertain booking stays pending for reconciliation. The launcher logs a disabled batch and the audit separates failed or incomplete outcomes from an evaluated empty result. [28 December evidence](../next-js/docs/daily-slip-publications.md#28-december-run-investigation).

The batch scheduler checks stage readiness every 30 seconds independently of settlement and maintenance. Preparation imports fixture dates, catalogs and prices and performs scoped forecast-history preparation. Durable segments fit the queue's 60-minute attempt limit and share the selection run and stored receipts. A successful final preparation opens the process stage. A job can succeed with an abstention. The [readiness count](automatic-slips.md#from-preparation-to-the-first-pool) and the final leg eligibility checks therefore measure different things. One supervised publisher reads that sealed plan and can retry discovery and publication for the same run through 02:30. [Scheduler](../next-js/src/server/live/live-runner.ts), [stage intervals](../next-js/src/server/football/pre-match-batch-job.ts), [processing stage](../next-js/src/server/live/pre-match-batch-runtime.ts).

At the release boundary, the worker resumes hourly discovery and rolling forecast work for eligible future kickoffs from the following 03:00 Kampala. Forecast claims stay reserved for the batch during its protected window. Daytime broad odds sweeps and selective checks use the ordinary horizon, up to 15 Kampala dates on eligible plans, while retaining the existing capacity controls, shared provider quota and slot deadlines. Future odds can update eligible future Best Picks. Accepted nightly forecasts and picks stay sealed. [Fixtures and discovery](fixtures-and-live-data.md#fixture-discovery-and-results), [Stored price capture](odds-and-market-updates.md#pre-match-batch-price-capture-and-reuse), [Worker runtime](../next-js/src/server/live/live-runtime.ts).

The [early-play check](../next-js/src/server/live/pre-match-forecast-readiness.ts) runs before analysis. The current [forecast path](prediction-engine.md#fixture-intake-selection-and-refresh) evaluates history and qualified priors in the Local Engine. A fresh status observation, active cycle and valid deadline are required to publish. A forecast can publish without a source price. A v11 Best Pick requires an eligible exact quote and a passing risk assessment. A scheduled leg always needs verified target support. With regional pricing enabled it can qualify independently of the source offer and official decision. The batch still requires the verified odds infrastructure at startup.

A fake-clock replay treated all 1,011 fixtures as ready and approximated the 5 December dated batch's successful attempt timings of 6.38 seconds mean, 6.26 seconds median and 7.61 seconds p95. Three modeled lanes finished in 35 minutes 53 seconds. Four finished in 26 minutes 55 seconds. At 20% higher per-fixture latency, three lanes finished 939 fixtures before the 40-minute forecast cutoff. Four finished all 1,011 in 32 minutes 19 seconds. The simulation assumes independent service times. Verify database and provider contention, forecast completion and the slip receipt before raising the production setting. [Replay fixture](../next-js/tests/pre-match-batch.test.mjs).

The publisher uses current accepted Local Engine forecasts and the verified default bookmaker for each proposed slip. It tries alternative allocations when the initial search cannot fill a band. Ordinary planning, reservations and publication use database time and close at 02:30. Promote compatible football and publisher code as a reviewed pair. [Slip generation](automatic-slips.md#combination-search-and-publication), [staged plan](../next-js/src/server/slips/staged-best-slip-plan.ts).

Verify the staged plan migration and dedicated role grants before enabling batch mode. For an ordinary run, check the preparation and processing receipts, the sealed private plan and the public append receipts separately. A dated forecast exception has no slip plan. [Batch plan](../next-js/dev-plan/313-pre-match-batch.md) · [Staged plan grants](../next-js/docs/deployment/staged-best-slip-grants.sql)

The hosted publisher launcher requires the active football revision to match a reviewed publisher pair. The ordinary lock-protected supervisor covers midnight through 02:30 Kampala. The independent 02:36 audit reads its private log for a completed result, a deadline or an absent terminal event. Pair errors and incomplete windows surface in the publisher log. Verify the stored plan and append receipts when investigating an incomplete window. [Hosted launcher and audit](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

### Diagnosing an empty publication

1. Compare the reporting date, job IDs, attempts, finished times and policy on the prepare and process receipts. `process-incomplete`, `process-failed`, `process-expired` and `plan-missing` identify different points of interruption.
2. Trace [date receipts and exclusions](fixtures-and-live-data.md#from-a-provider-date-to-a-stored-fixture), then compare `RunFixture` with linked jobs and [accepted sets](prediction-engine.md#tracing-a-forecast-in-the-database). A successful job with no valid family cannot supply a leg. A missing API price alone does not lower the ready count.
3. Check `automatic-discovery-warmup` separately from `automatic-discovery`. Compare [checks, cache hits, supported outcomes and eligible selections](automatic-slips.md#reading-discovery-results) for the same target. For `no-verified-default`, check the [target registry](../next-js/src/server/slips/bookmaker-targets.ts). For a store failure check the lease and database write grants. A budget or rate-limit stop can leave gaps.
4. For an eligible selection that never reached a slip, check the [risk audit](risk-management.md#tracing-a-decision), configured band endpoints, remaining capacity and claims. Inspect `automatic-publication` per band for pending bookings, failures, `partialCoverage` and `searchLimited`. A deadline or incomplete search cannot establish that no combination qualified.
5. Verify the [booking and append records](automatic-slips.md#from-reservation-to-a-discoverable-slip). For a published slip missing from the list, check first kickoff, viewer country, access and applied filters in the [combined feed](automatic-slips.md#unified-slips-feed).

On 28 December multiple worker handoffs required a forced stop after graceful drain timed out. A read-only production probe found 100 pending settlement fixtures and spent 43 seconds in the recovery scan; one extension query was observed running for 31 seconds. The previous sweep did not check shutdown between scans or individual fixture transactions and could repeat up to ten 100-fixture batches. This is a demonstrated shutdown risk, not proof of the exact task active in each earlier handoff. The deployed worker stops between scans and fixture transactions, propagates shutdown to in-play provider calls and reports pending shutdown stages. An in-flight query or transaction completes before exit and unprocessed events remain discoverable. The worker also prevents a completed heartbeat renewal from scheduling another timer during shutdown. Production signal testing showed maintenance was the last stage to drain and the worker exited cleanly in 19 seconds. The supervisor now allows 180 seconds before a forced stop; a query exceeding that allowance can still prevent graceful exit. [Settlement](../next-js/src/server/settlement/settlement-service.ts), [worker loop](../next-js/src/server/live/live-runner.ts), [shutdown tests](../next-js/tests/settlement-shutdown.test.mjs).

## Read-only checks and interpretation

Run these commands from the authorized VPS operator shell. Keep journal data and database profiles in their private operator paths.

```sh
apachectl -t
passenger-status
systemctl list-timers 'goalhint-watch@*.timer'
journalctl -u goalhint-watch@production.service --since today -o cat
journalctl -u goalhint-watch@production.service --since today -p warning -o cat
```

| Check | What to compare |
| --- | --- |
| Availability and latency | Compare the same route, cohort, payload depth and browser action over the same time window. The benchmark reports TTFB, completion percentiles, error counts and a workload fingerprint. Use passive traffic and low-volume checks in production. |
| Process and database pressure | Inspect Passenger sessions and queue per app group, Node CPU, memory, I/O wait, MariaDB connection churn, transaction time and row locks. The single-connection SQL probe measures readiness. Request timings show where an application read spends time. |
| Migration and privileges | Confirm each finished ledger entry and affected schema object in the target. Where practical, use a zero-row read over verified TLS to confirm the application role can access the new column or table. |
| Worker and publisher | Measure due age from eligibility and handler time from attempt start. Compare expired leases, overdue jobs, retries and failures against worker heartbeats, quota deferrals and publisher slot results. |
| Release incident | Compare Git with the active receipt or worker selector. Check the deployment journal, app group or lock and the last readiness signal. A provisional promotion can restore the prior app while the Git ref records the attempted commit. |

The Plan 316 watcher changes are local. Production mode reads at most 64 KiB of the private retention log and emits only a failure flag. A preview or silent run cannot clear an observed failure in retained history. Worker-volume usage warns at 70% and escalates at 80%. Verify database and temporary mounts independently. Separate schedule completion signals and incident delivery still need qualification.

The private monitor connects with a separate read-only TLS profile per schema. It reads aggregate counts from `DurableJob` and `DurableJobAttempt` and retains up to 288 samples from 24 hours. Two recent failed probes raise an availability warning. Two successful HTTP probes taking two seconds or longer raise a slowness warning. When the schedule is expected to run, failed attempts or expired leases or deadlines can raise worker warnings. [Measurement commands](../next-js/docs/operations-monitoring.md#vps-performance-measurements), [request timing](../next-js/src/server/http/request-timing.ts), [migration and grant check](deployment-and-version-control.md#canonical-admin-users-production-release), [private monitor](../next-js/docs/deployment/vps-watch.md), [monitor alert logic](../next-js/scripts/vps-watch.py).

## Resource tuning and recovery

In the November comparison, raising the InnoDB buffer from 128 MiB to 4 GiB lowered physical reads and I/O wait. Bounding production Passenger concurrency spread requests across Node processes. A trial raising the production app pool from five to six connections per process recorded 11 HTTP 503 responses after zero in the matched prior window. The operator restored five after that trial. [November measurements](../next-js/docs/reports/performance-reliability-2026-11-28.md#production-resource-contention).

For a tuning trial, save the effective configuration and a matched baseline, then change one measured limit. Check both sites, member and guest workflows, queue age, lease recovery, next cutoff and paired publication, provider quota and total connection and memory headroom. Isolate the worker as a service before applying process-specific CPU or I/O controls. Rehearse restoring the saved include, validate Apache syntax before a graceful reload, and repeat the same checks. [Resource trial and recovery](../next-js/docs/reports/vps-optimization-2026-11-28.md#resource-changes-and-recovery).

For a web rollback, inspect the active receipt, journal and current ledger before selecting an archive with a compatible migration inventory. Applied migrations stay recorded. Restore a worker with its selector and lock-drain procedure. Restore a monitor instance's verified scripts or unit and check a manual sample before re-enabling its timer. [Web restore](deployment-and-version-control.md#database-and-release-sequence), [worker restore](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [monitor rollback](../next-js/docs/deployment/vps-watch.md#roll-back).

## Owner read scheduling

The visible, online Users workspace starts quiet list-and-total refreshes on an eight-second cadence and spaces checks farther apart as the loaded window grows. Password Requests shares one timer with the badge. It checks every eight seconds while the queue is open and every 15 seconds for the badge alone. Passive reads recheck owner access without extending the session. Analytics starts the first authorized report during page rendering and keeps a separate polling schedule for live displays. [Users workspace](../next-js/src/components/admin/user-workspace.tsx), [Password Requests polling](../next-js/src/components/admin/pending-password-requests.ts), [Analytics page](../next-js/src/app/(owner)/analytics/page.tsx).

The public communications runtime refreshes quietly while a page is visible, on foreground return, and at the next relevant schedule boundary. It reads a bounded candidate set and evaluates paid access only when targeting requires it. It uses no delivery worker. Existing member maintenance prunes expired claim leases, guest receipts and unused advertisement images. [Communications implementation](communications.md).

## Step 01 performance audit, 2 December 2026

The read-only baseline at approximately 10:43 Kampala time found one staging and two production Passenger processes and zero queued requests. The global pool was six. One production process had handled 31,577 requests and used 1,124 MiB, while the other had handled 401 and used 398 MiB. Over a four-second host sample, 93.02% of CPU time was idle and 0.08% was I/O wait. Available memory was about 13.5 GiB. MariaDB 11.4.14 had a 4 GiB buffer, 16 connected threads, two running threads, zero current row-lock waits, and 38 peak connections against a limit of 151. Web pools were five per production process and two per staging process. The football pool was eight. These samples support retaining the current limits while tracing route and worker tail latency.

| Work and classification | Observed operation and decision |
| --- | --- |
| Next.js web, stored fixture/odds/slip reads, account and checkout | Interactive, with SQL, network and local validation work. The production watch recorded 287 of 288 successful bounded Matches reads in 24 hours, with completion p50/p95/p99 of 288/1,563/4,707 ms. Guest session recorded 288 of 288 and 34/244/672 ms. A separate public production Matches document completed in 6.96 s and Slips in 2.58 s. Keep Passenger, the bounded connection pools and the current payment transaction and webhook handling. |
| Fixture selection and cutoff | One selection consumer and one cutoff consumer inside the sole cron-supervised process. Selection is scheduled provider and database I/O. Cutoff is scheduled transactional work. The 24-hour sample found 22 successful hourly selections averaging 245 s, seven retries and one terminal failure. The daily selection took 436 s. All 252 recorded cutoff attempts succeeded. Retain the separate lanes to protect cutoff and selection from forecast work. |
| Forecast generation and publication | One consumer, with local model/validation CPU and provider/SQL I/O. There were 6,654 successful job attempts and 6,954 `handler-failed` retries in 24 hours. Successful job attempts include recorded skips. Of 6,558 jobs with a handler retry, 6,553 ended with a stale status observation. An inspection of 200 sampled retries found 198 completed original observations, of which 97 had a matching lifecycle receipt at that observation clock. This locates the retries after the observation in those cases. The underlying error was unavailable in the stored reason. Retain one consumer and keep the original freshness, ownership and cutoff gates. |
| Odds, current context and historical import | One shared enrichment consumer with priority ordering. Scheduled provider and SQL I/O. Broad odds recorded 104 successful attempts, 50 rate-limited retries and 85 handler retries. Selective reconciliation recorded 48 successful attempts. History recorded 335 successes, 119 retries and 49 failures. A successful archive job can record quota deferral. Preserve one enrichment consumer and fix pagination and checkpoint classification before changing concurrency. |
| Result and detail polling | One active database lease for each poller. Scheduled provider and SQL I/O. The latest inspected heartbeat confirmed both attached. The result poller and detail collector reuse the existing broad results observation where validated. Retain both roles and their current lease coordination. |
| Best Slips publisher | One independent lock-protected half-hour launcher. Scheduled stored-data I/O and bounded combination search. All 48 paired odds-refresh attempts in the sample succeeded. Recent publisher slots added one slip apiece. Keep the existing publisher boundary and pairing. |
| Browser and Flutter updates | Interactive navigation and passive stored-data refresh. Keep the existing same-document navigation and interval policies. Share the private inbox and badge read on Notifications, and let actual native main-frame callbacks own document-loading state. |

The watch's 10:40 sample recorded zero due jobs and no active job deadlines in the queue. The database readiness probe measured p50/p95/p99 of 48/69/86 ms over 288 samples. Sustained retry counts and an empty point-in-time queue measure different things. The active football startup event reported Mega at 150,000 daily and 900 per minute, with local ceilings of 10 per second and 600 per minute. At 10:41 the worker reported 54,500 used against the 120,000 operational daily cap, 65,500 remaining and an estimated current-work reserve of 16,389. Historical work was still receiving zero-dispatch quota deferrals. [Capacity and admission policy](../next-js/src/server/live/live-detail-quota.ts), [Fixture and archive evidence](fixtures-and-live-data.md#step-01-production-baseline), [Odds evidence](odds-and-market-updates.md#step-01-production-baseline).

The worker opened the 2 December provider day at 03:01:24 Kampala time using a reported 44,360 requests. The first local dispatch had sequence 44,361. By 10:52 the current provider header and ledger priority counters each showed about 10,000 current requests, while the accumulated ledger still counted 54,776. Reserving the outstanding ordinary and live-detail allocations left no verified archive spare on that ledger. The provider documents a midnight UTC reset for dashboard subscriptions and operational Mega pacing of 900 per minute or 15 per second. The candidate rejects an implausible opening count and waits for reset evidence. The current ledger remains conservative. [Provider terms](https://www.api-football.com/terms), [Provider pacing](https://www.api-football.com/news/post/how-ratelimit-works), [Account reset handling](../next-js/src/server/live/live-account.ts).

The forecast worker change skips run-wide receipt repair on a pending retry. Terminal callbacks check for missing outcomes and take the repair lock only when there is work. Explicit run progress still verifies the sealed manifest and runs reconciliation before returning counts. In the focused call-count check, each pending retry omits the prior four run-wide operations. A terminal attempt with no missing receipt makes one lookup in place of four. Production started the updated worker during the separate Step 01 handoff. Its postflight measured overall worker and queue health. The individual effect of receipt repair remains unmeasured. [Refresh service](../next-js/src/server/refresh/refresh-service.ts), [Focused regression](../next-js/tests/prediction-refresh.test.mjs), [Production follow-up](#production-follow-up).

### Matched staging checks

The bounded workload sent a Today Matches list, Today summary, Slips archive read and guest session read with 12 samples per route, concurrency one and 750 ms pacing. Both builds returned 48 of 48 successful responses.

| HTTP measure | Baseline `15a11082` | Candidate `bd185a89` |
| --- | ---: | ---: |
| Completion p50 / p95 / p99 | 360 / 447 / 1,327 ms | 349 / 412 / 575 ms |
| TTFB p50 / p95 / p99 | 360 / 447 / 1,326 ms | 348 / 412 / 574 ms |
| Achieved throughput | 1.281 requests/s | 1.318 requests/s |

Desktop cold Matches rows reached the verified state in 2.09 s before and 2.25 s after. Slips in-app data took 1.31 s before and 1.32 s after. The compact dark baseline reached Matches readiness in 3.35 s and the first successful candidate run in 2.43 s. These are individual browser runs on sparse staging data. [Staging verification](deployment-and-version-control.md#step-01-performance-release), [Repeatable workload](../next-js/scripts/benchmark-vps-http.mjs).

### Production follow-up

The two six-minute windows around paired publication were 11:25–11:31 and 11:55–12:01 Kampala time. The previous worker recorded 174 physical provider launches, with rolling peaks of five per second and 42 per minute. The candidate recorded 168 launches, with peaks of six and 40. Both windows recorded zero upstream throttles. The candidate window recorded one uncertain dispatch and retained its quota charge. Both paired refreshes succeeded on their first attempt.

| Host and queue snapshot | 11:29 before worker switch | 11:49 after startup | 12:01 during hourly work |
| --- | ---: | ---: | ---: |
| CPU idle / I/O wait over four seconds | 84.27% / 0.15% | 83.79% / 0.04% | 72.48% / 1.76% |
| Available memory | 14,454 MiB | 14,464 MiB | 14,155 MiB |
| MariaDB connected / running threads | 14 / 3 | 12 / 1 | 14 / 2 |
| Due jobs / oldest age | 0 / none | 0 / none | 1 / 3 s |

No sample recorded a current InnoDB row-lock wait. A live result poll applied four changes at 11:49 with 224 ms from provider receipt to database write. A subsequent four-change poll took 4,287 ms during the noon work. The candidate preserves the existing worker count, and these snapshots describe the observed windows. [Worker release and browser measurements](deployment-and-version-control.md#step-01-production-promotion).

## Standalone Slips slot receipts

With the pre-match batch disabled, the stored publisher runs once at each half-hour slot from 00:00 through 02:00 under the launcher lock. Its paired odds refresh is required when configured. Each slot checks five independent bands for the current Kampala publication date. The database records per-band reasons and candidate counts, including a blocked refresh. The 02:36 audit uses the same civil date. [Release evidence](deployment-and-version-control.md#26-december-overnight-slip-publication-release).
