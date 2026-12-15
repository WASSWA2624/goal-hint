# Fixture and result synchronization

Prompt 026 provides a continuous private poller, durable original observations
and versioned result snapshots. Settlement belongs to 027, public projections
to 028–030 and event consumption/cache invalidation to 031.

## Binding and activation

Start `npm run worker:results -- --binding /absolute/path/to/trusted-binding.mjs`.
The trusted module exports `createResultSyncBinding(runtimePolicy)` with
`authorizeWorker`, optional `verifyDatabaseEvidence` and `createPoller(database)`.
The command owns database initialization/disconnection; SIGINT/SIGTERM cancel
provider work and release a still-owned lease. No HTTP route imports the worker.

Construct `createResultSyncService` with an account ID shared with the provider
adapter/limiter, a unique process owner, explicit approved policy, synchronous
authority verifiers, `createMysqlResultSyncStore`, and the existing adapter's
evidence methods. Give the store the existing lifecycle and cutoff services.
Keep policy, response/retention, status mapping, regulation-score and provider
operation approvals independent. Production uses `createPolicyApiFootballAdapter`
with the account-wide durable limiter.

The hosted football worker binds this service through `createLiveRuntime`.
`parseResultSyncPolicy` requires approach and active windows, unresolved and
correction tiers, and resource, lease and outage bounds. Approved competition and
season coverage, retention and provider rights, batching support, account
evidence, and existing lifecycle policies remain live gates.

## Cadence and quotas

| Work | Coordinated cadence | Request and safety |
| --- | --- | --- |
| Shared live summary | Every 10 seconds while eligible fixtures are in play, one minute around kickoff, and five minutes while idle | One `/fixtures?live=all&timezone=Africa/Kampala` covers scores, status and available events. Filter the response to canonical coverage. |
| Current Kampala date | Hourly | `/fixtures?date=YYYY-MM-DD&timezone=Africa/Kampala`; validate boundaries and paging. |
| Active or missing-live verification | Every minute when due, including incomplete finals in their first 15 minutes | At most 20 IDs per group. A complete live response that omits a tracked fixture advances its next verification. |
| Long unresolved | Hourly through 48 hours from kickoff or first tracking, then daily | Preserve the pending result and record the investigation state. |
| Final/correction | Approved progressively slower tiers after first observed final | Fixed anchor survives restart and corrections; existing catalog final observations retain their original anchor. |

`GOAL_HINT_FOOTBALL_ACTIVE_POLL_SECONDS` selects the coordinated in-play target
from 10 through 60 seconds. `GOAL_HINT_FOOTBALL_APPROACH_POLL_SECONDS` accepts
60 through 300 seconds and `GOAL_HINT_FOOTBALL_IDLE_POLL_SECONDS` accepts 300
through 1,800 seconds. The approach window is 15 minutes either side of kickoff
for a scheduled match. An active fixture may accelerate the next shared poll.
Suspended and interrupted matches use the slower cadence when no eligible match
is in play. The live runner stretches intervals
under account pressure. An omitted noncoordinated `cadence` still uses the
15/60/60-second defaults for live, date and active ID checks. A `null` live
interval disables the shared feed so date sync observes live status. [Live runner](live-operations.md)

Tier `untilAgeMs` boundaries are exclusive; intervals strictly increase and are
at least 60 seconds. Unresolved tier age starts after `activeWindowMs`, measured
from kickoff or first tracking when kickoff is unknown. Final age starts at
`firstFinalAt`, including canceled/abandoned/awarded statuses, whose results
remain ineligible for played-match settlement. Exhaustion records
`polling-horizon-exhausted` with a null next check. No row is deleted or status
invented. Shared date responses can still supply corrections without extra
individual requests. Missing live entries never establish full time.

Coordinated live summaries, current fixture ID checks, and date requests with
due finals use `results-cutoff`. Routine date requests use `live-date-sync` and
coordinated archive checks use `historical-backfill`. The shared limiter caps
requests at 10 per rolling second, 600 per rolling minute and 120,000 per verified
provider day, subject to tighter configuration and provider limits. The 20,000
essential reserve applies at the 120,000 ceiling. Unverified batching falls back
to bounded single-ID requests. [Quota contract](quota-limiter.md)

The coordinated runtime serves current live, date and result verification work
before one eligible historical ID group per tick.
The scheduled archive fixtures job walks closed dates backward in
`Africa/Kampala`, using at most one date request from its six-request budget.
It reuses verified receipts, checks missed days newest first and interleaves due
gaps. Saved date observations resume through the catalog after a partial write.
The fixture and match-detail phases yield at batch boundaries when the daily or
hourly fixture selection job has due work. They share the protected quota with
the live lanes. Missing fixture IDs keep their own recheck path.

Failures and quota denials retain sanitized reasons, use capped exponential
backoff with jitter on repeated coordinated failures, and honor longer provider
or limiter retry times. Per-channel backoff and fixture attempts survive restart.
Private `health()` exposes channel errors and due times. The result state retains
sync times, attempts, next checks, failures and delay reasons. Each `result-poll`
log reports channel, outcome, requests, applied fixtures and changes to live
events, with a retrieval-to-database latency sample when observations were applied.

The provider's [optimization guide](https://www.api-football.com/news/post/how-to-optimize-api-sports-calls-and-quota-usage)
documents centralized reuse and at most 20 hyphen-separated IDs. Its
[World Cup integration guide](https://www.api-football.com/news/post/fifa-world-cup-2026-guide-to-using-data-with-api-sports)
documents `live=all` and approximately 15-second fixture updates. These contracts
do not prove account-specific coverage or rights. The existing fixtures adapter
expects paging `1/1`; unexpected multi-page responses remain incomplete instead
of adding an unsupported `page` parameter.

## Lease and recovery

`ResultPollerLease` is keyed by the existing quota account with an owner,
monotonic fence, database-time expiry and durable schedules. The permanent
account row serializes cold-start lease creation. Renew before work; request
deadlines fit within the lease, and monotonic elapsed time guards dispatch even
if the wall clock stalls. Persistence rechecks ownership/expiry under row lock.
Slow application renews between fixture transactions. Late old owners cannot
save, apply, renew or release a replacement owner's lease. No database lock is
held over provider I/O.

Reserve the next cadence before dispatch. Save `ResultSyncBatch` before applying
fixtures. Its sealed body retains normalized lifecycle projections, original
retrieval/update clocks, policy hash, requested IDs/date, request count and error.
Authorized coordinated batches can also seal changed normalized live events for
verified occurrences. The lease-owned apply writes them with the accepted result
and preserves compatible statistics and lineup observations. Only `completedAt`
is mutable. Recovery drains pending batches before new requests. An empty sealed receipt can be
completed after a policy change because it has no fixture observations to apply.
The live worker also authorizes older sealed observations when their actor,
evidence reference and exact competition-seasons still match the active policy.
Recovery outside that scope requires reviewed configuration. Fixture identity,
lifecycle authorization and idempotent application still apply to each observation.

For new fixture responses, known API-Football status codes use their canonical
uppercase spelling. An unrecognized code stays unresolved. When an authorized
sealed result carries an unresolved status, recovery appends lifecycle and
provider observation receipts with `unresolved-status-mapping` and continues with
the other fixtures in the batch. The original sealed body and observation clocks
remain available for inspection. The rejection produces no result revision,
lifecycle cursor change, cutoff action or settlement. This also lets an older
batch containing `Canc` and an `unknown` status finish. A subsequent verified
fixture observation can use the canonical `CANC` status. Fixture discovery
also retains an existing fixture when a catalog row has an unrecognized status
code, so other rows from the same response can still be imported.

The hosted worker emits `result-observation-rejected` after committing the
receipt. The event identifies the channel, batch, fixture and rejection reason.
Use incomplete batch age and the latest completed poll to verify that recovery
drained the receipt and resumed scheduled polling. A seal, policy, database or
lease failure still follows the existing retry path.

A trusted, complete, error-free response with no in-scope lifecycle observations
does not create an empty `ResultSyncBatch`. There are no fixture effects to
recover. The shared quota gateway still counts its request, and the fenced
poller cadence or missing-fixture attempt state still advances. Partial, failed,
malformed and nonempty responses retain the original durable path. Previously
stored pending batches, including empty ones, still recover unchanged. This
reduces quiet-period receipt growth without rewriting observation bodies at
ingestion. The separate production retention worker deletes a completed
`ResultSyncBatch` only when no normalized `ResultProviderObservation` references
it; pending and referenced batches are preserved. Historical
`FootballHistorySourcePage` archives are removed while historical import is
disabled. The cleanup does not delete published forecast or settlement records.

Each fixture applies under the existing provider → fixture locking order inside
the lease-owned transaction. `observeProjection` reuses lifecycle validation,
identity checks, schedule/start/conflict decisions and cutoff handling. Its
receipt, result, observation, state and events commit together. An interruption
between fixtures replays committed observations without duplicate results/events.
Response-loss retries recover original records and clocks.

Verified lifecycle decisions can void a cycle inside the same fixture transaction.
The live worker still rejects manual void and recovery requests.

`ResultProviderObservation` retains unchanged/stale/conflicting supplied evidence
with a composite FK to the same fixture's lifecycle receipt. Unknown fixtures
remain catalog ingestion's responsibility. Polling does not map by names, create
refresh jobs or add committed manifest members. Absent rows produce attempt
state rather than invented provider observations.

`FixtureResult` appends material status, elapsed time, reported goals, verified
regulation and separately labeled extra-time/penalty totals. Unknown regulation
remains unresolved; other totals cannot establish it. Lifecycle may preserve a
known verified score after a missing-score response for the unchanged status.
Corrections append a predecessor-linked result. Results retain original clocks;
unchanged responses advance actual `lastSyncAt` without new result/generation
time. Replaying cached/old responses preserves their retrieval age.

## Result event contract

`PredictionChangeEvent` extends the existing per-fixture cursor:

- `kind = fixture-result`; `fixtureResultId = FixtureResult.id`.
- `(fixtureId, version)` equals the result's `(fixtureId, fixtureVersion)`.
- `at` is database application time, separate from provider retrieval/update.
- Exactly one refresh result, cycle operation, lifecycle receipt or fixture
  result binds an event, enforced by shape checks and foreign keys.

Material result changes advance `FootballFixture.dataVersion`. Lifecycle and
result changes may emit separate versions in one transaction. Consumers must
be idempotent, order by the fixture cursor and read a coherent stored projection.
An event does not authorize forecast mutation or settlement without independent
final-status/regulation verification. 027 will settle the same locked selections;
031 owns delivery/acknowledgement and cache invalidation.

## Grants, verification and rollback

Grant SELECT/INSERT/UPDATE on `ResultPollerLease` and `FixtureResultState`;
SELECT/INSERT plus UPDATE(`completedAt`) on `ResultSyncBatch`; SELECT/INSERT only
on `FixtureResult` and `ResultProviderObservation` for the sync path. The
separate retention role additionally has table-scoped DELETE on eligible
fixture dependencies, `ResultProviderObservation`, `ResultSyncBatch`,
`FootballHistorySourcePage` and terminal refresh payload tables, plus UPDATE on
`FootballProviderCoverage` and `IntelligenceShadowState` (the worker updates
only their source and revision pointers).
See the [production retention grants](deployment/football-history-retention-grants.sql).
No global privilege or foreign-key bypass is used.
New tables use InnoDB and binary identity collation; account FK columns match
the existing quota account's collation.

Run `npm run test:results` with the owned disposable genuine MySQL harness;
set `MYSQL_TEST_SERVER_BINARY` if discovery is unavailable. Clocks, transports
and approvals are synthetic. No live provider, subscription, application
database or installed service is used.

Rollback stops the binding and preserves additive schema, observations, result
revisions, manifests and forecasts. Inspect actual DDL state and repair forward.
Disabling polling does not disable publication/cutoff protection or permit locked
forecasts to change.

## Verify a hosted repair

Use the target's read-only database access. Record the UTC release and report
times. Use a bounded half-open Kampala date cohort and repeat for a larger
archive. Replace `@since` below with the actual UTC release time and reuse the
same `@as_of` throughout a report.

```sql
SET @date_from = '2026-11-01', @date_until = '2026-12-01';
SET @since = '2026-11-20 00:00:00', @as_of = UTC_TIMESTAMP(3);

SELECT phase, status, updatedAt,
       JSON_EXTRACT(coverage, '$.scan.dateRepair') AS dateRepair,
       JSON_EXTRACT(coverage, '$.scan.scannedSeasons') AS scannedSeasons,
       JSON_EXTRACT(coverage, '$.scan.partialSeasons') AS partialSeasons,
       JSON_EXTRACT(coverage, '$.scan.nextScope') AS nextSeasonOrRound
FROM FootballHistoryImportStatus
WHERE phase IN ('fixtures', 'replay', 'details');
```

Attempted dates equal `completed + unavailable + partial + failed + deferred`.
`fixtures` counts examined rows across attempts and `changed` counts material
catalog fixture updates. The `last` date, status and reason show the most
recent work. Retain the starting snapshot to compute release deltas.
`FootballImport` holds selectors and reasons for season and round attempts.
`FootballHistorySourcePage` holds saved date observations and manifest revisions
for investigating catalog interruptions.

```sql
SELECT COUNT(DISTINCT CASE WHEN prior.id IS NULL OR prior.regulationVerified = 0
                            OR prior.status NOT IN ('finished-regulation', 'finished-extra-time', 'finished-penalties')
                           THEN f.id END) AS verifiedResultsRecovered,
       COUNT(DISTINCT CASE WHEN prior.regulationVerified = 1
                            AND (prior.regulationHome <> r.regulationHome OR prior.regulationAway <> r.regulationAway)
                           THEN f.id END) AS regulationScoresCorrected
FROM FootballFixture f
JOIN FixtureResult r ON r.fixtureId = f.id
LEFT JOIN FixtureResult prior ON prior.fixtureId = r.fixtureId
  AND prior.id = JSON_UNQUOTE(JSON_EXTRACT(r.body, '$.previousId'))
LEFT JOIN PredictionChangeEvent e ON e.fixtureResultId = r.id
WHERE f.provider = 'api-football' AND f.eatDate >= @date_from AND f.eatDate < @date_until
  AND COALESCE(e.at, r.observedAt) >= @since AND COALESCE(e.at, r.observedAt) < @as_of
  AND r.status IN ('finished-regulation', 'finished-extra-time', 'finished-penalties')
  AND r.regulationVerified = 1;

SELECT 'legacy' AS scope, COUNT(*) AS correctedRevisions
FROM FootballFixture f JOIN MarketSettlementRevision m ON m.fixtureId = f.id
WHERE f.provider = 'api-football' AND f.eatDate >= @date_from AND f.eatDate < @date_until
  AND m.at >= @since AND m.at < @as_of AND JSON_UNQUOTE(JSON_EXTRACT(m.body, '$.kind')) = 'correction'
UNION ALL
SELECT 'extended', COUNT(*)
FROM FootballFixture f JOIN ExtendedMarketSettlementRevision m ON m.fixtureId = f.id
WHERE f.provider = 'api-football' AND f.eatDate >= @date_from AND f.eatDate < @date_until
  AND m.at >= @since AND m.at < @as_of AND JSON_UNQUOTE(JSON_EXTRACT(m.body, '$.kind')) = 'correction';
```

Result events give the application clock. Archive-only rows without an event
give the observation clock. Use before-and-after pointers when those rows need
release attribution. A new settlement from Pending is a transition. Count
`kind = 'correction'` separately and compare `body.status` against its
predecessor if the report needs changed grades.

```sql
SELECT f.status, f.providerStatus,
       CASE
         WHEN l.issue IS NOT NULL THEN l.issue
         WHEN s.delayReason IS NOT NULL THEN s.delayReason
         WHEN f.status = 'scheduled' AND f.providerStatus = 'NS' AND f.kickoff > @as_of THEN 'awaiting-kickoff'
         WHEN f.status = 'scheduled' AND f.kickoff <= @as_of THEN 'awaiting-provider-status'
         WHEN f.status = 'scheduled' AND (f.kickoff IS NULL OR f.providerStatus = 'TBD') THEN 'unconfirmed-schedule'
         WHEN f.status IN ('finished-regulation', 'finished-extra-time', 'finished-penalties')
           AND (r.id IS NULL OR r.regulationVerified = 0 OR r.status <> f.status) THEN 'result-needs-verification'
         WHEN f.status = 'finished-extra-time' AND (
           COALESCE(JSON_TYPE(JSON_EXTRACT(r.body, '$.extraTimeScore.home')), '') <> 'INTEGER'
           OR COALESCE(JSON_TYPE(JSON_EXTRACT(r.body, '$.extraTimeScore.away')), '') <> 'INTEGER') THEN 'missing-extra-time-score'
         WHEN f.status = 'finished-penalties' AND (
           COALESCE(JSON_TYPE(JSON_EXTRACT(r.body, '$.penaltyScore.home')), '') <> 'INTEGER'
           OR COALESCE(JSON_TYPE(JSON_EXTRACT(r.body, '$.penaltyScore.away')), '') <> 'INTEGER'
           OR JSON_EXTRACT(r.body, '$.penaltyScore.home') = JSON_EXTRACT(r.body, '$.penaltyScore.away')) THEN 'missing-shootout-score'
         ELSE 'no-recorded-gap'
       END AS state, COUNT(*) AS fixtures, MIN(s.nextCheckAt) AS nextCheckAt
FROM FootballFixture f
LEFT JOIN FixtureLifecycleState l ON l.fixtureId = f.id
LEFT JOIN FixtureResultState s ON s.fixtureId = f.id
LEFT JOIN FixtureResult r ON r.id = s.resultId AND r.fixtureId = f.id
WHERE f.provider = 'api-football' AND f.eatDate >= @date_from AND f.eatDate < @date_until
GROUP BY f.status, f.providerStatus, state
ORDER BY f.status, f.providerStatus, state;
```

Pick representative IDs from each bucket and refresh Matches for the same date
in `Africa/Kampala` using `/api/matches?date=YYYY-MM-DD&tz=Africa%2FKampala`.
Compare the verified status, elapsed and added time, regulation, extra-time and
shootout fields with the sealed result. Check settled fixtures against the
active settlement pointers and the Matches outcome drilldown with the intended
viewer access. Awaiting kickoff, provider evidence gaps and forecasts awaiting
settlement are separate counts.
