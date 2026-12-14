# Server management and worker optimization

## Hosted service inventory

The VPS serves production and staging through cPanel, Apache and Passenger. Both sites use the same MariaDB service with separate schemas, web profiles and database roles. Staging qualifies web artifacts with `noindex` and live provider jobs disabled. Rehearse shared Apache, MariaDB, scheduler and systemd changes on isolated Linux. [Hosted release process](deployment-and-version-control.md), [VPS audit](../next-js/docs/reports/vps-optimization-2026-11-28.md).

| Service | Last verified configuration or operation |
| --- | --- |
| Web | The 13 December 2026 release record reports `f9d8f014`, Next build `vyofMnDnbc4yVhBFIc6rm`, and 107 verified migrations on both staging and production. [Mobile Money approval rollout](https://github.com/WASSWA2624/goal-hint/blob/d2d8151367e3b82d13de4ad111f28b46d252e0da/implementation-docs/deployment-and-version-control.md#mobile-money-payment-approval-rollout). |
| Apache and Passenger | cPanel supervises Apache and assigns a Passenger group per site. The November audit verified a six-process global pool, with a production minimum of two processes and a limit of 12 concurrent requests per production process. The 4 December recovery verified the registered Node.js 24.18.1 interpreter for both sites. |
| MariaDB | The November audit verified MariaDB 11.4.14, a 4 GiB InnoDB buffer in `99-goalhint-buffer-pool.cnf`, `O_DIRECT` and a 151-connection server limit. Capacity per process was five connections for production web, two for staging web and eight for the football worker. |
| Football ingestion and forecasting | Production cron checks the lock every five minutes. One football process can run through multiple ticks and drains at its 24-hour runtime limit. The 7 December worker handoff recorded `213a0d85` ready with four Local Engine forecast lanes, provider prediction fallback disabled and both pollers attached. See the [recorded publisher handoff](#recorded-publisher-handoff). |
| Best Slips publisher | The publisher uses its own lock, verified TLS database role and private publication log. The 7 December handoff recorded the matching `213a0d85` publisher and a daily 02:36 Kampala audit. See the [recorded publisher handoff](#recorded-publisher-handoff). |
| Monitoring | Munin and sysstat track host resources. Separate `goalhint-watch@` timer instances sample HTTPS, database readiness and queue health every five minutes. |

The November host audit recorded Ubuntu 24.04.5, 12 vCPUs, about 24 GiB RAM and loopback Memcached. Application jobs use MariaDB. Identify the running web release from its receipt, the football process from its worker selector and ready event, and the publisher from its launcher and slot result. [Effective host settings](../next-js/docs/reports/vps-optimization-2026-11-28.md#privileged-host-inspection), [web receipt](deployment-and-version-control.md#phone-spacing-and-matches-recovery-rollout), [Passenger recovery](deployment-and-version-control.md#cpanel-passenger-recovery), [football and publisher handoff](deployment-and-version-control.md#forecast-readiness-and-result-recovery-promotion).

## Verified SSH access

On 14 December 2026, the operator established strict-key SSH access to
`server2.goalhint.com` (`104.207.86.22`) on port `21098` as `ghprod`. The
existing `~/.ssh/hypernova-ghprod` key and
`~/.ssh/goalhint_hypernova_known_hosts` file worked for a non-destructive
login and host inventory. The account is not root and currently has no
passwordless `sudo`.

The read-only inventory confirmed production and staging links at
`~/goal-hint` and `~/goal-hint-test`, private settings directories at
`~/goal-hint-private` and `~/goal-hint-test-private`, and MariaDB schemas
`ghprod_prod` and `ghprod_test`. The `ghprod` crontab runs the football worker
every five minutes, the stored slip publisher at 30-minute and daily audit
slots, and no in-band database cleanup is currently indicated. Worker access
is separate from deployment access and must retain its private launcher and
database role. [Verified connection procedure](../next-js/docs/deployment/how-to-deploy.md#verified-operator-ssh-access).

### Administrative access status

The 14 December 2026 verification established strict root SSH access on port
`21098` using `~/.ssh/goalhint_vps_admin`. The session reported
`root@server2.goalhint.com` as effective UID `0`, with sudo available.

Read-only MariaDB inspection confirmed MariaDB `11.4.14`, the
`root@localhost` administrative identity, all-database privileges and grant
option. The `ghprod` account remains separate for routine deployment and
worker operations. No server, SSH, database, service or worker configuration
was changed.

## Process and worker responsibilities

- **Web requests.** Passenger serves the public site, sessions, owner tools and checkout, including payment webhooks. Matches and Slips read stored results. Matches can stream counts ahead of the list. The Slips tab can start the gated archive request during navigation. Builder generates combinations on request at `/en/builder`. [Feed timings](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#initial-matches-cards-and-best-slips-navigation), [Slip Builder](slip-builder.md), [Payments](payments.md).
- **Football process.** Coordinated mode runs selection, cutoff, forecast and enrichment consumers. Separate database leases coordinate result and detail pollers. Durable jobs can commit with application state and use idempotency keys, lease fencing and a hard deadline. `GOAL_HINT_FOOTBALL_FORECAST_CONCURRENCY` accepts 1–6 and defaults to 1. A second coordinated launcher would also bring scheduler and poller work. Qualify any forecast-only consumer against the database, queue and provider budget. [VPS football launcher](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [durable jobs](../next-js/docs/durable-jobs.md), [runtime policy](../next-js/src/server/config/runtime-policy.ts).
- **Shared enrichment.** Historical batches yield to higher-priority fixture work and preserve checkpoints during bounded retries. A forecast history scan can run every ten minutes, targeting verified gaps for today and tomorrow. Forecast refresh can enqueue a fixture job and wait up to 15 seconds within its cutoff budget. Selective odds and history use distinct jobs on the enrichment consumer. Their quota policy reserves capacity for live results, discovery and cutoff work. [Archive scheduling](fixtures-and-live-data.md#historical-fixture-and-detail-backfill), [forecast history](../next-js/src/server/football/forecast-history-preparation.ts), [selective odds](odds-and-market-updates.md), [quota policy](../next-js/src/server/live/live-detail-quota.ts).
- **Best Slips publisher.** The publisher writes the archive served at `/en/slips`. In standalone half-hour mode, paired refresh requires the switch in both worker profiles. Check the matching odds job and publisher slot when investigating a deferred refresh or missed publication. In batch mode, check the dated process receipt, private sealed plan and append receipt. [Paired odds refresh](../next-js/docs/daily-slip-publications.md#targeted-odds-refresh), [publication and archive](automatic-slips.md).
- **Worker handoff.** Run `--check` on the inactive release to verify policy and database access without provider calls. Switch the selector between publication windows, identify the prior process including its CageFS path where applicable, and let it drain. The installed cron starts the selected release when the lock clears. Verify its ready event, both pollers and the next publisher result for the active mode. [Worker handoff and pruning](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

## Pre-match batch

The checked-out batch uses `GOAL_HINT_PRE_MATCH_BATCH_ENABLED`. Its ordinary Kampala window starts at 00:00 and finishes by 02:30 for the 03:00 through following 02:59 kickoff set. `GOAL_HINT_PRE_MATCH_BATCH_EXCEPTION_DATE` selects a dated 04:00–06:30 work window with release at 07:00 and eligible kickoffs from 07:30. `GOAL_HINT_PRE_MATCH_BATCH_PROCESS_RESERVE_MINUTES` defaults to 45. Forecast jobs expire five minutes before the processing deadline to leave time for slip selection. The supported first kickoff still needs a full 30-minute lead at publication. [Clock policy](../next-js/src/domain/pre-match-batch.ts), [Durable stage jobs](../next-js/src/server/football/pre-match-batch-job.ts).

The batch scheduler checks stage readiness every 30 seconds and runs independently of settlement and maintenance. Preparation imports the two date scopes for the kickoff set, then checks odds and history. Durable preparation segments fit the queue's 60-minute attempt limit and share the same selection run and stored receipts. With the ordinary defaults the first segment closes at 01:00 and the last at 01:45. A successful segment lets the next reuse fixture selection and job links. Only successful final preparation opens forecasts. Previously queued preparation jobs can finish under their recorded schedule. Processing waits for every linked forecast job to reach a terminal state before selecting slips, including jobs that expire before a worker claims them. The batch refuses another run already committed under the same date and slot. [Scheduler](../next-js/src/server/live/live-runner.ts), [Stage intervals](../next-js/src/server/football/pre-match-batch-job.ts), [Processing stage](../next-js/src/server/live/pre-match-batch-runtime.ts), [Selection store](../next-js/src/server/selection/selection-mysql-store.ts).

The shared enrichment consumer refreshes offers for the batch's kickoff range across the two Kampala dates after the batch release time. Broad imports and selective checks use existing quota and capacity controls, end their slots by Kampala midnight, and omit the official Best Pick decision hook. Selective checks target fixtures with a current forecast and missing or aging offers, up to 24 per attempt and within each fixture's cutoff. Production verified stored quotes from both paths on 6 December. [Batch price refresh](odds-and-market-updates.md#pre-match-batch-price-refresh), [Worker scheduling](../next-js/src/server/live/live-runner.ts), [Worker runtime](../next-js/src/server/live/live-runtime.ts).

Batch forecasts use the Local Engine in every deployment mode. Intake checks the fixture's sealed early-play barrier and verifies the minimum weighted history. Fixtures can receive a stored forecast when no bookmaker price is available. Exact verified odds remain a requirement for the official Best Pick and automatic slip legs. Publication requires a fresh exact-fixture status observation and checks the active prediction cycle and deadline. [Worker composition](../next-js/src/server/live/live-runtime.ts), [Input gate](../next-js/src/server/live/pre-match-forecast-readiness.ts), [Forecast publication workflow](../next-js/src/server/refresh/refresh-service.ts).

A fake-clock replay treated all 1,011 fixtures as ready and approximated the 5 December dated batch's successful attempt timings of 6.38 seconds mean, 6.26 seconds median and 7.61 seconds p95. Three modeled lanes finished in 35 minutes 53 seconds. Four finished in 26 minutes 55 seconds. At 20% higher per-fixture latency, three lanes finished 939 fixtures before the 40-minute forecast cutoff. Four finished all 1,011 in 32 minutes 19 seconds. The simulation assumes independent service times. Verify database and provider contention, forecast completion and the slip receipt before raising the production setting. [Replay fixture](../next-js/tests/pre-match-batch.test.mjs).

The slip stage scans the dated run's current official Local Engine Best Picks until the kickoff cohort ends or planning reaches its deadline. The checked-out version 3 planner processes each odds band independently in successive 30-minute windows, with borrowing from the immediate next window and at least one pick from the current window. Exact same-book prices determine the candidate lengths. Ordinary planning stops by 02:29 to reserve one minute for the publisher. The planning deadline prevents sealing a partial day. The publisher verifies the completed plan and uses database time to enforce the ordinary 02:30 commit cutoff. [Slip generation](automatic-slips.md#combination-search-and-publication), [Planning clock](../next-js/src/domain/pre-match-batch.ts), [Staged plan](../next-js/src/server/slips/staged-best-slip-plan.ts).

Enable the mode on compatible football and publisher releases. Verify the staged plan migration and dedicated role grants before activation. A dated run has separate preparation and processing receipts, a sealed private slip plan, and a public release with the normal commit checks. Confirm the release from stored forecasts and slip append receipts. [Batch plan](../next-js/dev-plan/313-pre-match-batch.md), [Staged plan grants](../next-js/docs/deployment/staged-best-slip-grants.sql).

### Recorded publisher handoff

The 7 December 2026 release record reports a matching `213a0d85` football worker and publisher, installed after a launcher pairing failure delayed that day's ordinary publication. This release adds a lock-protected ordinary-day supervisor and an independent 02:36 Kampala audit that looks for a terminal publisher result. It also adds same-day recovery from the original accepted run. The dated rollout records one recovery append after an approved broader search. Use the private launcher log and stored append receipt to verify each run. [Four-range recovery rollout](https://github.com/WASSWA2624/goal-hint/blob/6303bbe64e60550df75c773de1151b38f944a1fc/implementation-docs/deployment-and-version-control.md#four-range-slips-publication-recovery), [Publisher and recovery details](automatic-slips.md).

The later release source includes rolling future-fixture work and version 4 slip planning. Worker activation has separate evidence in the football selector and ready event, publisher selection and completed run receipt. [Rolling worker source](https://github.com/WASSWA2624/goal-hint/commit/0703c9a43f56c03bd28dd5e5f4fb62643018d07e), [Version 4 planner source](https://github.com/WASSWA2624/goal-hint/commit/4a8bdc40a7ec8cb01dbdc1f54d7e7e3ded90f1e4).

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

The private monitor connects with a separate read-only TLS profile per schema. It reads aggregate counts from `DurableJob` and `DurableJobAttempt` and retains up to 288 samples from 24 hours. Two recent failed probes raise an availability warning. Two successful HTTP probes taking two seconds or longer raise a slowness warning. When the schedule is expected to run, failed attempts or expired leases or deadlines can raise worker warnings. [Measurement commands](../next-js/docs/operations-monitoring.md#vps-performance-measurements), [request timing](../next-js/src/server/http/request-timing.ts), [migration and grant check](deployment-and-version-control.md#canonical-admin-users-production-release), [private monitor](../next-js/docs/deployment/vps-watch.md), [monitor alert logic](../next-js/scripts/vps-watch.py).

## Resource tuning and recovery

In the November comparison, raising the InnoDB buffer from 128 MiB to 4 GiB lowered physical reads and I/O wait. Bounding production Passenger concurrency spread requests across Node processes. A trial raising the production app pool from five to six connections per process recorded 11 HTTP 503 responses after zero in the matched prior window. The operator restored five after that trial. [November measurements](../next-js/docs/reports/performance-reliability-2026-11-28.md#production-resource-contention).

For a tuning trial, save the effective configuration and a matched baseline, then change one measured limit. Check both sites, member and guest workflows, queue age, lease recovery, next cutoff and paired publication, provider quota and total connection and memory headroom. Isolate the worker as a service before applying process-specific CPU or I/O controls. Rehearse restoring the saved include, validate Apache syntax before a graceful reload, and repeat the same checks. [Resource trial and recovery](../next-js/docs/reports/vps-optimization-2026-11-28.md#resource-changes-and-recovery).

For a web rollback, inspect the active receipt, journal and current ledger before selecting an archive with a compatible migration inventory. Applied migrations stay recorded. Restore a worker with its selector and lock-drain procedure. Restore a monitor instance's verified scripts or unit and check a manual sample before re-enabling its timer. [Web restore](deployment-and-version-control.md#database-and-release-sequence), [worker restore](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [monitor rollback](../next-js/docs/deployment/vps-watch.md#roll-back).

## Owner read scheduling

The visible, online Users workspace starts quiet list-and-total refreshes on an eight-second cadence and spaces checks farther apart as the loaded window grows. Password Requests shares one timer with the badge. It checks every eight seconds while the queue is open and every 15 seconds for the badge alone. Passive reads recheck owner access without extending the session. Analytics starts the first authorized report during page rendering and keeps a separate polling schedule for live displays. [Users workspace](../next-js/src/components/admin/user-workspace.tsx), [Password Requests polling](../next-js/src/components/admin/pending-password-requests.ts), [Analytics page](../next-js/src/app/(owner)/analytics/page.tsx).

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
