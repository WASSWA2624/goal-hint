# Immutable daily slip publications

The public Best Slips page reads the immutable published slips for each
Kampala reporting day and combined-odds band. Page/API reads do not generate or publish slips. Completed
editorial slips appear on `/en/performance`, independently of member saves and
account erasure. Personal saved slips retain their separate privacy lifecycle.

## Publication boundary

### Shared source selector and production incident (16 December 2026)

Staged Best Slips groups the accepted day's selections into successive
30-minute kickoff windows and evaluates the full 03:00–02:59 Kampala set in
one bounded search per odds band. Builder applies the same shared generation
priority to its full eligible cohort and requested filters. Each result batch
is globally ranked by combined win probability, exact total odds, fewer matches,
then kickoff proximity, with fixture reuse controlled by the existing mode.
Unused picks from every window remain eligible until selected. Current quote,
qualification, daily allocation, band capacity, reuse, deadline, and search
bounds still apply. [Shared priority](../src/domain/slip-kickoff-flow.ts),
[staged planner](../src/domain/staged-best-slips.ts), [Builder](slip-builder.md).

The 16 December production run initially failed to start because the active
football revision had no reviewed package in the private publisher-pair
register. The publisher release is now installed and paired with the active
c045 football release. Standalone selection covers the remaining operational
kickoff set without a six-hour first-kickoff limit; the 30-minute kickoff buffer
and verified-price gates remain. The missed run had no sealed plan or appended
slips. A late one-shot at 18:38 Kampala could not use the 18:30 slot because
its five-minute paired-refresh window had expired. Production's public page
and four band APIs still showed zero slips for the date at that check.
The 19:01 one-shot used a successful 19:00 refresh and evaluated the full
remaining selection set, but found zero eligible selections and zero exact
offers in every band; search limits were not reached and no slips were added.
Same-day recovery cannot synthesize the missing batch plan. Staging provider
jobs remain disabled and there is no separate hosted staging publisher
runtime. [Promotion and live evidence](../../../implementation-docs/deployment-and-version-control.md#16-december-best-slips-publisher-incident).

`createDailySlipPublisher` reads the stored Matches forecasts and exact featured
picks in kickoff order. It follows a bounded kickoff cursor. The selector checks
prior membership when allocating fixtures. Forecast and quote rights,
original-cycle settlement support, and verified bookmaker offers still apply.
The automatic publisher accepts exact featured full-time match and team goal
totals on the lines supported by Builder when the Local Engine forecast and
the same bookmaker offer can be verified. The original goal line, team and
selection are retained through settlement.
New slips require scheduled fixtures at least 30 minutes from kickoff at
selection and commit. A closed or expired prediction cycle, a sealed early-play
barrier, or a trusted start in that occurrence rules out the fixture even if
the fixture feed still says scheduled. The worker uses prices from one verified
bookmaker per slip. It considers eligible priced picks without adding a
minimum pick probability. Combined odds are a guide for band placement.

New automatic slips use the four browsing bands from 5.00 inclusive to 100.00
exclusive. Their exact boundaries are 5.00, 10.00, 20.00, 50.00 and 100.00.
The retired 2.50–5.00 and 100.00–200.00 bands retain their archive identities
and ranks. The engine multiplies leg prices before rounding the displayed
total. It ranks eligible new combinations by the conservative whole-slip
probability bound derived from the original pick probabilities, then exact
total odds, fewer matches, and kickoff proximity. No assumption of independence
is needed, and the bound is used internally for ranking. Each fixture can
appear once per band in the same operational set under staged plan versions 3
and 4. Standalone and earlier staged plans reserve fixtures across all bands.
Adjacent sets retain the applicable fixture claims when a fixture is rescheduled
across a boundary. Earlier published appearances count even if a slip later
becomes unavailable or void. Historical overlap remains in the archive.

At midnight in Kampala the worker begins the new dated set. Its fixture
window runs from 03:00 inclusive through the next day's 03:00 exclusive.
It checks both open sets before 03:00, starting with the closing set,
and continues to check every half hour. The Today view can include still
actionable rows from the closing set with their original day and rank.
Explicit dates continue to browse their original publications.

In standalone half-hour mode, the earliest leg can start anywhere in the
remaining operational set through its 03:00 Kampala cutoff; there is no
six-hour first-kickoff gate. Every selected leg must still be at least 30
minutes from kickoff at selection and commit. One bounded search per exact odds
band considers same-book combinations across the remaining day, including
across midnight.
For each new slip, the current selector searches unused qualifying selections
from the earliest remaining anchor window, then extends its prefix by successive
30-minute windows only if required. It re-evaluates remaining selections from
earlier windows even after a slip has been generated there. Shared ranking uses
the conservative whole-slip bound, exact total odds, fewer matches and kickoff
proximity. Odds-band precedence rotates at exact ties. Each commit appends up to
32 slips per band and slot in first-kickoff order
to bound transaction work. The daily set has no publication quota. Later
checks can append new qualifying slips after any prior count. Search limits
are reported in the run and recorded on affected batches. Private `bandResults`
record the selected and committed counts, the retained feasible alternatives
before allocation, fixture conflicts, and why a band did not publish. Branch
counts describe bounded search work and can include repeated branches.

All currently qualifying combinations in the remaining operational day are
ranked together, so a later candidate competes on the same probability, exact
odds, match-count and kickoff-proximity priorities as an earlier candidate.
The first-kickoff horizon alone cannot defer or exclude a candidate. Each later
slot re-evaluates current fixture and price evidence for unused matches.

The first anchor, the append batch, slip snapshots and normalized original
forecast membership commit together. Each band can commit one nonempty
batch per half-hour slot. The transaction checks the slot, current fixture
eligibility and verified kickoff, odds rights, exact stored offers, and existing daily
fixture membership before committing. The automatic append locks the set and
its adjacent dates in the existing indexed combination ledger before reading
prior membership. A conflicting transaction rolls back with its batch and fixture
allocations. The combination identity also guards exact duplicates.
Settlement uses the original sealed picks and updates visible outcomes.
New slips show combined odds and average pick probability. Archived
slips keep their previously verified whole-slip estimate and rank. The
private model qualification study continues separately.

## Schema and operation

Migration `20261122190000_hourly_best_slip_appends` adds
`DailyBestSlipAppendBatch` and associates appended slips with its immutable
hour and rank range. Versions one and two retain their existing limits and
rank links. Versions three and four anchor the original capped append workflow.

Migration `20261124120000_half_hour_best_slip_appends` replaces the append
slot validation trigger in both MySQL and MariaDB. It admits half-hour slots
and retains the historic hourly envelope. It changes no rows or table shape.

Migration `20261126120000_operational_best_slip_windows` widens persisted rank
and batch ranges and admits version-five anchors and version-two append batches.
Earlier publications and their first 20 public rank slots per band retain their
original addresses. Extended ranks use numeric addresses after the reserved
rank range. Legacy batches retain their original validation. The migration
changes constraints and trigger definitions while preserving the sealed rows.

Use the verified migration role and a current backup of the affected archive
tables. The dedicated publisher needs SELECT and INSERT on
`DailySlipPublication`, `DailyBestSlipAppendBatch`, `PublishedSlip`,
`PublishedSlipLeg` and `DailyBestSlipCombination`, plus SELECT on the
required forecast, odds and fixture evidence. The web role needs read access
to the batch table. Archive triggers also enforce immutability.

Run the stored-data publisher from a matching source release with the
approved database profile and private owner approvals. The one-shot service
uses the first-party binding and invokes the current Kampala slot.

```sh
node --conditions=react-server src/workers/slips.ts --stored --once
```

The stored binding verifies database approval and public odds rights against
the private register. The worker reads existing data and consumes no provider
quota. A trusted local binding can be supplied with `--binding` instead.
With the opt-in batch disabled, schedule the one-shot command at `*-*-* *:00,30:00 Africa/Kampala`. A continuous
`--stored` process waits for the same boundaries throughout the day. Pause the old publisher before changing
the trigger and switching writers. Verify both boundaries and archive reads
on staging before enabling the production schedule. Archive pages and APIs
read committed data.

To roll back cadence alone, return the one-shot timer to `:00` and keep the
updated publisher and readers. To roll back generation behavior, pause the
publisher and keep the readers running until a compatible writer is ready.
After version-two batches are published, keep the compatible reader active
during a worker rollback. Preserve the
archive, fixture membership and migration ledger during rollback.
For the early-start eligibility release, the previous append-aware web and
publisher releases can also be restored using their existing release link and
launcher. The change adds no migration and writes no historical records.

## Opt-in batch launcher

Before enabling `GOAL_HINT_PRE_MATCH_BATCH_ENABLED` on the matching football and slips profiles, qualify the staged plan migration and worker grants. Keep one supervised stored publisher under the existing writer lock. Run `node --conditions=react-server src/workers/slips.ts --stored` to let it check every five seconds for an ordinary process receipt between 00:00 and 02:30 Kampala time. One-shot `--stored --once` checks once. A half-hour one-shot launcher can miss a plan completed after 02:00 because the next check at 02:30 is too late. [Migration](../prisma/mariadb/20261205120000_staged_best_slip_plans.sql), [Worker grants](deployment/staged-best-slip-grants.sql), [Publisher command](../src/server/slips/slip-publication-command.ts), [Staged publisher](../src/server/slips/staged-best-slip-plan.ts).

The batch planner starts after all linked forecast jobs reach terminal state. Version 4 uses verified offers for the accepted run’s official Local Engine Best Picks. For each band, it starts with one half-hour window and adds successive later windows until it finds an eligible combination or reaches a search bound. Every slip includes an anchor leg and stays in the 03:00 through 02:59 Kampala kickoff set. Exact prices can come from one or more bookmakers. Each fixture can appear once per band, each anchor can contribute one slip per band, and each daily append can publish up to 48 per band. Ordinary planning stops by 02:29 and the publisher enforces 02:30 at commit. The reader and publisher retain versions 1–3 with their original rules. Publish the compatible web reader before enabling the worker pair that can append version 4. [Chronological selector](../src/domain/staged-best-slips.ts), [Append and archive](../src/server/slips/published-slips.ts).

A local replay planned 48 windows from 1,056 priced picks with a simulated 02:25 start. An isolated MySQL check published and browsed 48 chronological slips and rejected an append that crossed 02:30. Verify the actual job receipt and append times after promotion. [Planner regression](../tests/published-slips.test.mjs), [MySQL publication regression](../tests/published-slips.integration.mjs).

The dated exception requires a matching successful process receipt within its 04:00–06:30 work window and the sealed plan before any append from 07:00. The publisher uses that plan's exact combinations and retries against existing archive membership. A 07:30 kickoff can have a released forecast, while its staged slip needs the final database check to occur by 07:00 to retain the full 30-minute lead. A changed forecast, quote or kickoff can also make a staged combination ineligible. Verify the process receipt and the append result independently. [Batch window](../src/domain/pre-match-batch.ts), [Forecast release](../src/server/matches/forecast-embargo.ts), [Archive commit checks](../src/server/slips/published-slips.ts).

## Same-day publication recovery

The private publisher launcher accepts `--recover-day YYYY-MM-DD` after the
ordinary cutoff on the affected Kampala date. The read-only preview verifies
the original successful process receipt and sealed plan, then reports current
eligibility in all four bands. It uses exact stored prices and does not call
the provider. A recovery apply takes the preview's `planHash` with
`--apply-plan`, rechecks current selections, and appends through the existing
publisher lock and live slot. The original process receipt and plan remain
intact, and archive timestamps record the actual commit.

Recovery is same-day only: it rejects a prior reporting day, and it cannot
create a missing process receipt or sealed plan. Once the reporting day has
closed, do not backdate or manually append a replacement publication.

The append still checks the exact bookmaker quote, current forecast, scheduled
status and 30-minute kickoff lead. An already published band remains in the
archive. A retry can recover a remaining band within the approved date. Compare
the report with the database append receipts and live Slips filter for each
supported band. [Recovery implementation](../src/server/slips/recover-best-slips.ts).

Committed slips are historical publication records. A later stored pass may
append newly eligible combinations under the same checks, but it must not
delete or replace a committed slip to rerun generation.

When pre-match batch mode is disabled, the standalone stored `--once` path
checks the current Kampala publication slot using the stored forecast and odds
cohort; it does not need a sealed batch plan and does not call the provider.
It still applies the current publication window, exact-offer freshness,
fixture, and kickoff-lead checks at append time. Each odds band is searched
independently, and a `searchLimited` or `partialCoverage` result means an empty
band is not proof that every possible combination was examined. This path is
for the current slot, not a way to recreate a closed reporting day.

The hosted publisher can use a late one-shot only while the matching
half-hour odds-refresh job is still inside that slot's five-minute deadline.
After the slot expires, it reports timed-out and appends nothing; wait for a
valid future slot rather than bypassing the paired-refresh gate or backdating
the missed slot.

## Targeted odds refresh

Set `GOAL_HINT_SLIP_ODDS_REFRESH_ENABLED=true` in the football worker and stored
slip publisher profiles. The football worker schedules one durable targeted
refresh at `:25` and `:55` Kampala time. It uses the shared odds quota and
existing odds-write permissions. The publisher stays on its `:00` and `:30`
schedule and reads the exact slot's job ID and state in `DurableJob`. It starts
publication after the job succeeds and skips with a logged outcome if the
refresh fails or remains incomplete five minutes into the slot. A successful
refresh can return zero candidates. The job's requests use existing odds rights.

For rollout, prepare matching football and publisher source releases. Verify
the publisher role can read `DurableJob.id` and `DurableJob.state`. Enable the
football worker first and check `slip-odds-refresh-scheduled`. Enable the
publisher check and confirm its log records `oddsRefresh.status` for the same
slot. Roll back by disabling the publisher check before disabling the refresh.
The database schema and both cron schedules are compatible with either setting.

## Original-cycle results and public access

New personal saves and editorial publications carry original forecast identity.
Outcome resolution grades the saved selection at its saved probability, even
when another pre-cutoff revision later became the locked forecast. Cutoff
eligibility still applies. Original void cycles stay void during replacement
scheduled/live matches; their replacement scores cannot regrade old selections.
The latest unresolved correction keeps previously published history visible as
pending without restoring an older winning score. The stored slip stays visible
after kickoff. Its operational status also reflects an early start when a
trusted lifecycle record or sealed publication barrier arrives before the
fixture status feed catches up.
Cancellation and postponement follow the original cycle's recorded evidence.
The archive retains original odds. Forecast-cycle voids alone cannot establish
a bookmaker refund, multiplier, or effective settled price.

Legacy personal snapshots remain explicitly unbound. Their missing identities
are not guessed or backfilled from current forecasts.

The active Best Slips page and API show every viewer each slip's rank, selection
count, total odds and estimated joint probability. Those aggregate facts remain
public when route/API access is checked again. The expanded match list, fixture
identifiers, individual predictions, per-match prices and probabilities remain
restricted to viewers with full access.

Public completed history has its own release boundary: every original leg must
be terminal before its match details and original quotes are included. Pending
aggregate counts are allowed; pending/void quotes are excluded from return and
average-odds statistics. Making the daily slip summary public does not release
an active slip's match details through the completed-history response.

History accepts at most 31 EAT publication dates and reads up to 120 legacy
banded slips per day,
then paginates completed records. Statistics use the whole selected period,
including pending counts, before slicing the page. A corrupt seal, inconsistent
membership or incomplete publication produces unavailable, never a fabricated
empty or winning history. See [public performance](public-performance-dashboard.md)
for flat-stake illustration and streak conventions.

Result resolution caps input at 24,800 selections. Larger cohorts prefetch sealed
cycles, schedules, revisions and markets in 100-identity batches and reuse the
existing history validators. This avoids a separate database round trip for
every market of every original slip leg.

## Verification

### Operational window addendum audit

| Area | Baseline and implementation |
| --- | --- |
| Schedule and eligibility | The existing half-hour schedule, verified offers and 30-minute buffer still apply. The worker now queries exact Kampala 03:00 boundaries and checks both eligible sets after midnight. |
| Selection | The existing probability bound and exact odds checks still apply. The selector now sweeps kickoff groups based on observed gaps and uses constituent risk to distinguish equally reliable candidates. |
| Publication limits and reuse | The daily cap existed in the worker, archive validation, SQL checks and read limits. The new envelopes support continuing appends and bounded reads. The existing allocation transaction also checks adjacent sets for rescheduled fixtures. |
| Archive and access | The previous addresses, sealed snapshots and access checks still apply. Numeric addresses after the reserved slots identify additional slips. Today can carry actionable closing-set slips without changing their recorded dates. |

On a controlled 500-fixture cohort, both selectors returned 32 slips. Median
kickoff span was 309 minutes before and one minute after. The maximum was 590
minutes before and 26 minutes after. Median search time across three warm runs
was 521 ms and 454 ms respectively. Both searches reported a bounded search.
The cohort measures selection mechanics and timing. It contains no settlement
outcomes. The local point-in-time baseline found zero usable priced slates across
14 fit dates and eight holdout dates, so comparative accuracy and returns remain
unmeasured.

### Targeted optimization audit

| Requirement | Baseline finding and change |
| --- | --- |
| Matches forecasts, market definitions, display and permissions | **Compliant — leave untouched.** Slip generation consumes stored fixture, forecast and quote evidence. The Matches engine, its publication cutoff, public routes and screen components remain unchanged. |
| Automatic odds bands and price checks | **Compliant — leave untouched.** Exact odds determine membership before rounding. Same-book prices, the current rights checks, and the six public band definitions remain in force. |
| Automatic cadence, candidate ranking and kickoff buffer | **Partially compliant — minimal fix.** The publisher checks half-hour Kampala slots, retains the 30-minute selection and commit buffer, and ranks on a conservative bound. Standalone selection searches through the remaining operational day without a six-hour first-kickoff gate; staged planning continues to use its explicitly bounded planning window. The stored cohort and write-time binder also reject trusted starts even while the fixture still appears scheduled. The existing featured recommendation supplies the pick qualification policy. |
| Automatic fixture reuse | **Compliant — leave untouched.** The append transaction enforces daily fixture ownership across six bands, including earlier publications. Retries and simultaneous writers share the same allocation scope. |
| Published snapshots, availability and settlement | **Partially compliant — minimal fix.** The archive already seals original legs and odds and resolves results against their original cycles. The operational projection now also uses trusted early-start evidence while the fixture is still scheduled. **Conflicting/unclear.** The app lacks bookmaker settlement evidence to establish a canceled or postponed leg's payout or effective odds. |
| Builder filters and reuse | **Partially compliant — minimal fix.** The search already keeps reuse request-local and enforces selected bounds, markets and exact quotes. The Builder now filters closed, expired and already-started fixtures before the bounded cohort read and rechecks selected fixtures once after the search. Unaffected slips remain in the result. **Conflicting/unclear.** `0.01` is the editing step. The existing decimal-odds minimum is `1.01`, and the existing server-side pick qualification floor still applies. |

The baseline at `507ed247` passed 201 slip tests. The stored-data study on
the local snapshot at 06:30 Kampala found no eligible forecasts, priced
fixtures or slates across 14 fit dates and eight holdout dates. Coverage was
incomplete on every date. The early-start fix changes fixture admission only.
The study cannot measure its effect on win rate, calibration or ROI.

The earlier reproducible prediction baseline used the existing Best Slips historical
study on the owned local football snapshot. It uses only sealed forecasts and
exact bookmaker quotes available by 06:30 Kampala on each day, then reads
verified outcomes after selections have been frozen. From November 1 through
14, 2026 it inspected 675 occurrences across 14 incomplete dates and verified
zero eligible forecasts. From November 16 through 23 it inspected zero
occurrences on eight dates. Both windows recovered zero priced fixtures and
zero qualifying slates. The snapshot held 3,268 price rows and zero published
slips. Those rows cannot establish which prices were usable at the decision
clock. The same study returned identical coverage after the changes. The
[historical study runbook](best-slip-qualification-study.md#historical-four-match-study)
gives the command. The fitted and holdout windows used here have exclusive
ends of November 15 and November 24 respectively.

This evidence cannot support a before-and-after holdout for accuracy,
calibration, by-band hit or loss rates, intraday live coverage, or ROI. Use
timestamped pre-match evidence and subsequent original-cycle results when a
matched holdout is available. Regression tests cover eligibility and integrity
on controlled data. On a controlled 32-fixture replay, the old hourly selector
generated 60 slips, reused fixtures 153 times, and included a leg inside the
30-minute buffer on eight slips. The half-hour selector produced 18 slips
with 29 distinct fixtures, zero repeated uses, and zero buffer breaches.
The old selector published every slip before 06:00. The revised selector
published 12 before 06:00, four from 06:00 to 12:00, and two from 12:00 to
18:00. It left the four higher bands empty on that input. No fixture had
started at generation in either run. This measures the selection trade-off
on a controlled input without assigning outcomes.

MySQL 8.4.11 acceptance installed the trigger migration and exercised the
publisher role with its existing grants. It verified same-band retries,
cross-band claims for different markets on the same fixture, and archive
immutability. A scoped MariaDB 11.4.13 test applied the overlay, accepted
historic and half-hour slots, and rejected invalid slots. Competing writers
produced one commit and one rollback on both an empty and a populated date
range. The retry saw the existing fixture allocation.

`npm run test:publications` covers immutable first publication, original references,
active-pick privacy, full-period pagination, loss/void outcomes, revocation,
cutoff rollover, model expiry and original criteria retention. Its genuine MySQL
acceptance test installs the actual migration, races two writers, verifies
append-only triggers and rejects cross-fixture membership. It passed against an
owned genuine MySQL Community Server 8.4.13 instance on 25 October 2026, with no
skip. Saved-slip original-cycle acceptance also passed all nine database tests.
Synthetic model fixtures approve no production model and establish no forecast
accuracy.

The verified portable test dependency is retained locally, outside Git. To reuse
it from the Next.js application root (`next-js/`):

```powershell
$env:MYSQL_TEST_SERVER_BINARY = (Resolve-Path '.tmp/mysql-tools/portable-8.4.13-20261025/mysql-8.4.13-winx64/bin/mysqld.exe').Path
npm run test:publications
npm run test:storage
```

The official ZIP checksum and detached release signature were verified; download
provenance is retained beside the archive. The test harness validates genuine
MySQL, starts a new owned loopback instance and verifies ownership before cleanup.
It does not reuse an application database or installed service. The paid fixture
formats raw connector Date parameters as UTC SQL strings; production already
uses the Prisma adapter's UTC formatting.

## Hosted hourly rollout

Staging and production promoted the same verified package from `51c1aa0b` on
November 21, 2026. Both migration ledgers verified 89 required migrations.
The scoped backups covered the affected publication tables and the migration
ledger. Browse, filters, archived dates, Builder and Matches passed over HTTPS.
An isolated MariaDB verification exercised concurrent retries, legacy snapshot
preservation and immutable append constraints.

Each hosted account uses a dedicated TLS database role with SELECT on
fixture and forecast evidence and SELECT/INSERT on the five publication tables.
The staging one-shot run read its configured cohort and found zero qualifying
picks. The production preflight read 173 fixtures from the same-day cohort.
Both hourly timers are enabled. Their first automatic slot was scheduled for
20:00 Kampala time on November 21. The 06:30 private model study stays
separate from the hourly publisher.

Older web builds can still serve the migrated schema before any hourly batch
exists. Once hourly batches are present, recovery needs an append-aware read
build so the archived ranks and counts remain readable.

On 24 November 2026, production moved the publisher to the `ghprod` crontab on
`server2.goalhint.com` and disabled the former production timer. The crontab runs
`~/goal-hint-slip-publisher/private/run-stored-publisher.sh` at `:00` and `:30`.
The launcher holds a private lock, reads stored odds through the dedicated TLS
database role, and writes its run result to `~/goal-hint-slip-publisher/private/publisher.log`.
The first production run published four slips in the 2.50–5.00 band. The public
API served all four, and the 14 stored selections satisfied fixture uniqueness
and the 30-minute kickoff buffer.

On 26 November 2026, staging activated web release `41a1cdf6`. Matches,
Builder, Best Slips, the corresponding public data reads and the account
session check returned HTTP 200. The staging Matches response includes
`noindex`. Both hosted migration ledgers verified all 92 required migrations.
The staging web role could read the existing lifecycle and publication barrier
tables. The staging snapshot had no current fixture cohort for a live
publication run. The isolated MySQL suite passed all 66 publication tests,
including concurrent writers and immutable archive checks.

Production promoted the same verified web package and matching `41a1cdf6`
publisher after the owner approved the staging release. The existing
half-hour cron schedule remained active. The deployed launcher evaluated the
10:30 Kampala slot and appended two 2.50–5.00 slips. The public API returned
all nine of the day's slips, including the two new direct rank links. The 32
published legs used distinct fixtures, and all ten new legs met the 30-minute
kickoff buffer. Pre-cutover archive checksums matched. Matches, Builder, Best
Slips, public APIs and the apex redirect passed production HTTPS smoke checks.
The production ledger verified all 92 migrations after promotion.

Staging activated operational-window release `ee5f6a44` on 26 November after
an isolated MariaDB restore verified the migration. The staging ledger then
verified all 93 migrations. Matches, Builder, Best Slips, all six band API
queries and performance pages passed smoke checks. The matching worker could
read the migrated database. The staging catalog had zero fixtures in the
current operational window. Genuine MySQL acceptance covered a 20-slip append,
concurrent fixture claims and preservation of original publications.

Production promoted the same `ee5f6a44` web package and matching worker after
staging approval. An isolated MariaDB restore verified the production archive
and its dependencies before migration. All 82 existing slips and 398 legs
retained their archived rows and checksums. Production verified all 93
migrations after activation. Public Matches, Builder, Best Slips, the band APIs
and original direct rank links passed HTTPS smoke checks. The manual publisher
check and the 12:00 Kampala scheduled run each found no qualifying additions.
The current set retained ten slips across 39 distinct fixtures.
