# Immutable daily slip publications

The [Slips feed](../src/app/_components/best-slips-route.tsx) at `/en/slips`
and the archive API read committed Goal Hint publications. The dedicated
publisher writes them. Personal builds, private slips and Tipster publications
have separate workflows.

## Publication boundary

Staging and production serve the compatible archive reader. Production
activated the publisher on 26 December after the isolated staging
qualification. The first scheduled production window opens on 27 December at
00:00 Kampala. [Release verification](../../implementation-docs/deployment-and-version-control.md#26-december-overnight-slip-publication-release),
[historical verification](#historical-verification).

Use the [configured reporting timezone](../src/domain/public-policy.ts),
Africa/Kampala. The [publication clock](../src/domain/best-slip-publication-hour.ts)
allows generation and publication for the current civil date from 00:00
inclusive until 02:30 exclusive. That date owns kickoffs from 03:00 inclusive
until the next 03:00 exclusive. Earlier and future dates cannot receive new
automatic slips. Browsing may still show pending slips from a preceding date.

The [publisher](../src/server/slips/daily-slip-publication.ts) pages through
stored fixtures in kickoff order. Each leg needs a current, supported Local
Engine pick with finite win probability from 75% through 100%, a matching
verified bookmaker offer and at least 30 minutes of kickoff lead. Prices must
match the fixture occurrence, market, line, side, selection and bookmaker.
Different legs may use different bookmakers. Scheduled status, open cycle,
forecast identity, rights, price freshness and trusted early-start evidence
are checked again before publication. A missed deadline or insufficient lead
at the final database check rolls the transaction back.

### Band selection

The [five public bands](best-slip-odds-bands.md) use exact decimal products
with inclusive lower bounds at 2, 5, 10, 20 and 50. A finite upper boundary
belongs to the next band. Only the displayed total is rounded. Each band owns
its fixture and combination reservations. Published fixtures remain reserved
in that band across retries, including claims on adjacent dates for rescheduled
fixtures. Different bands may reuse the same match.

The previous standalone selector inherited an eight-leg limit and required
one bookmaker per slip. With all prices at 1.20, even eight legs reached only
4.29981696. The [current search](../src/domain/best-slips.ts) derives feasible
lengths from exact prices. Across 48 successive half-hours, the
[combination search](../src/domain/slip-builder.ts) carries unfinished groups
forward and compares them with alternatives from the full day. It evaluates
compatible batches before committing fixtures. Multiple slips can start in the
same window. A later, stronger candidate can displace an early proposal.

Individual picks rank by probability, then forecast confidence and supported
historical win rate. The [history reader](../src/server/slips/best-slip-history.ts)
checks distinct settled fixtures known at decision time for the same competition,
market, selection, line, probability range and price range. It reads once
when picks with different profiles tie on probability and confidence.
A complete 90-day scan needs at least 30 matches in the first 60 days and
20 in the last 30 days. The scan is limited to 2,000 decisions.
Missing, limited or insufficient evidence leaves the forecast unadjusted.

Candidate slips rank by combined win probability, fewer selections, a higher
minimum leg probability and a narrower probability spread. Confidence and history
break remaining quality ties, then the largest adjacent kickoff gap and total
span favor closer matches. The batch comparison favors more slips only after
matching quality. Search limits can leave feasible combinations unexplored.
An empty band never lowers the 75% threshold.

A verified, current [joint model](../src/server/slips/joint-model.ts) can
account for dependence. The source binds none. The fallback ranks by the
Fréchet lower bound, `max(0, sum of probabilities − (leg count − 1))`, which
holds under arbitrary dependence. For zero-bound ties only, the product of
individual probabilities provides a secondary comparison under an independence
assumption. Neither fallback is published as a calibrated win estimate.
The card's arithmetic mean describes the individual forecasts.

### Publication and diagnostics

The [append transaction](../src/server/slips/published-slips.ts) locks the
publication date and adjacent dates, fixture rows and current odds. It
rechecks prior allocations and exact prices, then commits the publication
record, batch, original forecasts, membership and combination identities
together. One nonempty batch can commit per date, band and half-hour slot.
Each slip's selections remain in kickoff order. Published ranks, quotes and
forecast identities are immutable. Replaying a successful slot or restarting
the worker cannot duplicate a committed batch.

Inspect each band even when the overall run published some slips. The standalone
worker logs `bandResults` and records slot outcomes in `DailyBestSlipBandRun`.
The staged planner logs `best-slips-plan` with individual search results.
The publisher reports `stagedBandResults` for activation. Compare rejected
selection counts, unreachable ranges, search limits, fixture conflicts,
selected and published counts, and eligibility rechecks. A failure in one
band leaves the others eligible. Missing source data, incomplete coverage and
`searchLimited` warrant separate investigation.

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

The staged plan, longer slip and canonical controls migrations supply the
current storage and guards. This change introduces no new migration.
**Upgrade readers first.** New standalone version-three append batches add
`scheduledVersion: 2` to their sealed JSON. Earlier readers reject the new
field and apply the old eight-leg and single-bookmaker rules. Updated readers
retain those checks on unmarked version-three batches. Keep the compatible
reader active after any new writes, including during worker rollback. Preserve
all archive rows and migration records.

Verify the publisher's read and insert grants on `DailySlipPublication`,
`DailyBestSlipAppendBatch`, `PublishedSlip`, `PublishedSlipLeg` and
`DailyBestSlipCombination`, plus read access to the forecast, odds, fixture
and result evidence. The standalone publisher also writes and updates
`DailyBestSlipBandRun`. Verify the web role can read the archive. Review
the [staged plan grants](deployment/staged-best-slip-grants.sql) for batch mode.

Use the approved database profile, configured competition IDs, verified public
odds rights and private approval register. Verify the reviewed release pair
with the [hosted launcher](../scripts/run-stored-publisher.sh) using `--check`.
The stored publisher consumes no provider quota. Run a single check from
`next-js/` with the matching environment loaded.

```sh
node --conditions=react-server src/workers/slips.ts --stored --once
```

With the opt-in batch disabled, use standalone starts at 00:00, 00:30,
01:00, 01:30 and 02:00 Kampala. Continuous `--stored` can retry the current
open slot on startup and sleeps until the next overnight run after cutoff.
Each slot can append up to 32 slips per band using the latest eligible unused
fixtures. The hosted launcher skips daytime starts. Its `--audit-window`
mode reads the current date's publisher log from 02:35 onward. Compare the
audit with the individual band results and archive reads.

## Opt-in batch launcher

Set `GOAL_HINT_PRE_MATCH_BATCH_ENABLED` consistently in the football and
publisher profiles. Use one supervised `--stored` publisher under the writer
lock. The [staged publisher](../src/server/slips/staged-best-slip-plan.ts)
can check every five seconds for the successful process receipt. A half-hour
one-shot launcher can miss a receipt arriving after 02:00. The next check
at 02:30 falls outside the publication window.

The [version-four planner](../src/domain/staged-best-slips.ts) uses only
official Best Picks from its accepted daily forecast run. Planning stops
by 02:29 to leave time for publication. The private plan can hold up to 48
slips per band. If serialized data exceeds the 4 MiB database limit, the
writer takes the highest-ranked slip from each band in turn before adding
lower-ranked choices that fit. It marks truncated batches `searchLimited`.
Activation validates the seal, process receipt, run and fixture identities,
then submits the original combinations for current eligibility checks.
Older plans retain their versioned validation. A dated exception for football
processing cannot authorize a later slip run.

## Same-day publication recovery

With batch mode enabled, use `--recover-day YYYY-MM-DD` on the private launcher
only for the current ordinary reporting date **before 02:30 Kampala**.
The read-only preview requires a successful original process receipt and
intact sealed plan. It re-evaluates bands with no publications using current
prices and the same accepted forecast run. Review the per-band results and
`planHash`. To apply an approved recovery, repeat the command with
`--apply-plan <planHash>` under the writer lock. The
[recovery worker](../src/server/slips/recover-best-slips.ts) checks the plan,
rebuilds candidates and enforces the current slot and overnight deadline.
A missing plan or a closed window cannot be recovered. Existing publications
remain intact.

## Targeted odds refresh

For paired standalone checks, set `GOAL_HINT_SLIP_ODDS_REFRESH_ENABLED=true`
in both worker profiles. The football worker schedules a targeted refresh at
`:25` and `:55` using existing odds rights and quota. Only the overnight
publication slots can append. For example, the 23:55 refresh serves the
00:00 slot. The [publisher](../src/server/slips/slip-publication-command.ts)
checks the matching durable job and skips publication if it fails or the
five-minute wait expires. A successful refresh may have zero candidates.

Verify the publisher role can read `DurableJob.id` and `DurableJob.state`.
Enable the football worker first and check `slip-odds-refresh-scheduled`.
Enable the publisher check and confirm its log records `oddsRefresh.status`
for the same slot. To roll back pairing, disable the publisher check before
disabling the refresh.

## Original-cycle results and public access

New personal saves and editorial publications carry original forecast identity.
Outcome resolution grades the saved selection at its saved probability, even
when another pre-cutoff revision later became the locked forecast. Cutoff
eligibility still applies. Original void cycles stay void during replacement
scheduled or live matches. Replacement scores cannot regrade old selections.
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

The [viewer projection](../src/server/slips/slip-preview.ts) exposes summary
information including rank, selection count, total odds and average pick
probability. Archived estimates are included when available. A locked preview
can show fixtures and verified completed picks. Active picks remain restricted
to viewers with full access.

Completed history releases match details and original quotes once every
original leg is terminal and the canonical fixtures are complete. Pending
aggregate counts are allowed. Pending and void quotes are excluded from return and
average-odds statistics. Making the daily slip summary public does not release
an active slip's match details through the completed-history response.

History accepts at most 31 EAT publication dates and reads up to 120 legacy
banded slips per day, then paginates completed records. Statistics use the whole selected period,
including pending counts, before slicing the page. A corrupt seal, inconsistent
membership or incomplete publication produces unavailable, never a fabricated
empty or winning history. See [public performance](public-performance-dashboard.md)
for flat-stake illustration and streak conventions.

Result resolution caps input at 24,800 selections. Larger cohorts prefetch sealed
cycles, schedules, revisions and markets in 100-identity batches and reuse the
existing history validators. This avoids a separate database round trip for
every market of every original slip leg.

## Verification

Run the focused regression suites from `next-js/` and check the new reader
against both marked and legacy batches before enabling the updated writer.

```sh
node --conditions=react-server --test tests/automatic-slip-ranking.test.mjs tests/automatic-slip-plan.test.mjs tests/staged-best-slips.test.mjs tests/best-slip-history.test.mjs tests/best-slip-odds-bands.test.mjs tests/published-slips.test.mjs tests/recover-best-slips.test.mjs
```

## Historical verification

The observations below describe earlier releases. Their schedules, band
definitions, allocation rules and hosted outcomes belong to those releases.

An earlier local replay planned 48 windows from 1,056 priced picks with a
simulated 02:25 start. An isolated MySQL check published and browsed 48
chronological slips and rejected an append that crossed 02:30. See the
[planner regression](../tests/published-slips.test.mjs) and
[MySQL publication regression](../tests/published-slips.integration.mjs).

### Shared source selector and production incident (16 December 2026)

The 16 December production run initially failed to start because the active
football revision had no reviewed package in the private publisher-pair
register. The publisher release was installed and paired with the active
c045 football release. Standalone selection covered the remaining operational
kickoff set without a six-hour first-kickoff limit; the 30-minute kickoff buffer
and verified-price gates remained. The missed run had no sealed plan or appended
slips. A late one-shot at 18:38 Kampala could not use the 18:30 slot because
its five-minute paired-refresh window had expired. Production's public page
and four band APIs still showed zero slips for the date at that check.
The 19:01 one-shot used a successful 19:00 refresh and evaluated the full
remaining selection set, but found zero eligible selections and zero exact
offers in every band; search limits were not reached and no slips were added.
Same-day recovery could not synthesize the missing batch plan. Staging provider
jobs were disabled and there was no separate hosted staging publisher
runtime. [Promotion and live evidence](../../implementation-docs/deployment-and-version-control.md#16-december-best-slips-publisher-incident).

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
