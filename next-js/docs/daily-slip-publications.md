# Immutable daily slip publications

The [Slips feed](../src/app/_components/best-slips-route.tsx) at `/en/slips`
and the archive API read committed Goal Hint publications. The dedicated
publisher writes them. Personal builds, private slips and Tipster publications
have separate workflows.

## Publication boundary

Automatic booking is deployed. The first Uganda slot on 27 December Kampala time evaluated all five bands and found no qualifying combination. [Rollout and fixture audit](../../implementation-docs/deployment-and-version-control.md#27-december-betpawa-uganda-rollout).

The current source prepares the Kampala reporting day, starts forecast jobs and
stores the date odds and catalogs. During preparation the worker retries missing prices and searches verified bookmakers for unchecked fixtures. Full discovery starts with the first ready fixture. Only priced picks tied to a successful job and the current batch
forecast enter automatic selection. The publisher reads the sealed first pool,
works across five bands and retries incomplete coverage from the same run.
Discovery retries reuse valid stored bookmaker checks and can check newly
eligible or expired inconclusive entries. The publisher uses stored source prices.
Production deployed this pair on 29 December and verified readiness before the
scheduled run. Staging has no hosted publisher runtime. [Rollout evidence](../../implementation-docs/deployment-and-version-control.md#29-december-overnight-slip-worker-rollout).

In Africa/Kampala the [publication clock](../src/domain/best-slip-publication-hour.ts) admits writes from midnight through 02:30 exclusive for kickoffs from 03:00 through 03:00 the next day exclusive. The [stored cohort](../src/server/slips/automatic-cohort.ts) pages by kickoff and fixture. Each new leg requires a current qualified Local Engine forecast, at least 80% win probability, a verified fresh source offer and 30 minutes of lead. Official decision checks, competition, lifecycle, schedule, price and rights checks still apply. The separate default bookmaker quote sets the actual leg price.

### Band selection

Exact products determine [2, 5), [5, 10), [10, 20), [20, 50) and [50, infinity). New automatic selections must have at least 80% forecast win probability. Version 4 records this floor. Versions 2 and 3 retain 75% and 85% respectively for archive verification. The source limits new automatic publications to five per public band per day, including historical Above 50 storage families in the count. Older publications remain readable. Each slip uses one target and one outcome per fixture. Within a day, scope and band, a later slip can reuse a fixture only with a different canonical outcome. The claim includes the original kickoff. The reservation transaction checks adjacent days and older unscoped publications. A new price or default cannot reset a claim.

### Publication and diagnostics

BetPawa searches use one team name without a remote league filter. A complete result with no exact event can trigger one alternate search using a reviewed alias or the other team. Other providers start with the team pair. Discovery and booking compare the ordered teams using normalized names and reviewed aliases. Ambiguous events stay unverified. Matched bookable events with missing markets can receive a filtered lookup within budget. Only remaining priority picks use resolution. A visible forecast awaiting an update can supply discovery keys. Automatic slip selection still requires a current forecast. Direct bookings accept structured bookmaker targets and exact event IDs with canonical outcomes. Booking allows price movement while verification still requires the same bookmaker and every exact supported section.

[Discovery](../src/server/slips/bookmaker-discovery.ts) searches up to 20 fixtures at a time. The date search must return a unique non-live event matching the ordered teams. Only native exact outcomes qualify. Ambiguous matches and missing lines in a partial response stay unverified. Working entries expire at kickoff, with a five-minute lifetime for inconclusive evidence. Discovery leases combine concurrent work. Completed batches remain available to later slots.

[Publication](../src/server/slips/automatic-publication.ts) rotates through targets and bands. Preview deducts proposed slips from the remaining daily band capacity across targets in memory. The [selector](../src/domain/automatic-slip-selector.ts) uses exact prices for feasibility. The [shared search](../src/domain/slip-risk-search.ts) retains combinations across price and probability ranges before the regular bounded traversal. All candidates must clear the same leg, joint probability, exposure and daily risk limits. When the first allocation comes up short, bounded alternative passes can rearrange unused picks to fill more places. A limited search can retry with a higher node budget. Inspect `automatic-discovery`, `automatic-publication`, `DailyBestSlipBandRun` and the ledger. An unavailable band, partial coverage or a search limit can leave viable combinations unexamined.

[Reservations](../src/server/slips/automatic-booking.ts) seal the proposal, then release locks before strict direct booking. The provider limit is the smaller of 50 and the verified leg limit. The request hash covers target, day, country and sorted event, outcome and price payload. Booking accepts a changed price while verification requires the same bookmaker and all exact supported sections. An uncertain attempt holds its claims and capacity. The publisher gives reconciliation up to 15 seconds per pending booking and can continue with other picks in the band. Confirmed failures retain the sealed proposal and release claims. Five consecutive booking failures stop the affected target and band for the pass. The final transaction links the verified code to the immutable ranked slip and its legs.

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

Apply `20261226110000_bookmaker_availability` after existing migrations. It adds country defaults, operator verification, availability and leases, usage and budgets, plan chunks, bookings and pick claims. An empty chunk ID preserves old slots. Then apply `20261226120000_global_betpawa_registry`, which inserts the `betpawa` catalog row only when it is absent and preserves an existing sync. Review the [runtime grants](deployment/bookmaker-availability-grants.sql).

### Configuration and activation

1. Use the normal reviewed staging release process. Stop the old writers. Apply the migration with the deployment owner. Deploy compatible readers first. Check legacy day/rank URLs, counts, sharing, entitlement and code permissions in both themes.
2. Keep `GOAL_HINT_MANAGE_BET_CODES_API_KEY` private. Sync it through the protected hosted profile to the web app; the paired publisher inherits that file. Configure positive integer `GOAL_HINT_BOOKING_DAILY_CREDITS` and `GOAL_HINT_BOOKING_MONTHLY_CREDITS` on production. Both default to zero. Discovery leaves `GOAL_HINT_BOOKING_RESERVE_CREDITS` available for booking (at least two). Keep staging budgets at zero and reserve headroom under the global key's current plan.
3. In Admin → Bookmakers synchronize the registry and confirm Uganda has the active global provider configuration `betpawa`. The migrations seed the global catalog row, this Uganda-only target and its reviewed selection-portability evidence. The 26 December code loaded its exact selections in BetPawa Uganda without a wager. Its private readback digest is stored in `BookmakerVerification`; the code and API payload are not.
4. Keep other countries off. A separate `*` default and verification require proof of global coverage and portability. No region shares another's cache. Check the Scale allowance on the deployment key before enabling spending.
5. Start the paired football worker, check refresh or process receipts, then start the publisher. Check one slot, usage and restricted reads. Repeat the same reviewed order for live promotion only after staging qualification.
6. To isolate a failure, disable the affected default or revoke verification. Halt writers and set budgets to zero for a wider rollback. Retain compatible readers, schema, claims, financial and code history. Restoring the old unique slot index after multiple bookings would fail. Keep the old writer off.

### Usage and cost

The 26 December Scale check began with 3,000 credits. Four search data units found the two exact outcomes. Strict booking returned HTTP 201 and spent two credits. A text readback spent one credit and returned the same event IDs, native keys and odds of 1.70 and 2.12 with total odds of 3.60. The account then reported 2,996 credits and four search data units used. The earlier free-plan booking returned HTTP 429 without a code.

BetPawa Uganda loaded the two intended full-time selections from that code without a wager. It displayed 1.64 and 2.05 with total odds of 3.36. That confirms code portability and exact selection support for the sample. The owner accepted the difference between the API quote and the odds on reload. Verify the stored code against the strict booking response at publication and display a price-change notice in the code dialog. The migration stores the private readback SHA-256 `34fc33d60fb83b9aef5e36600812a5a5282f606c9dd6a37ec95bccc3f1a73ca5` as the selection evidence.

At 1,000 fixtures/day for one target the synthetic workload expects 62,000 local comparisons, 50 searches and 1,000 base units per day. At 50 units per credit this estimates 600 discovery credits over 30 days plus 60 times the daily number of codes. A 100-code daily average estimates 6,600 credits. Additional pages, market lookups, each 200-market-row block and resolution selections can affect metering. Text readbacks cost one credit. Compare usage and billing to `AutomaticUsage` grouped by footballDay, targetId, runId and category. Cost is in fiftieths of a credit. Uncertain sends retain their reservation. These projections await simulation and bill reconciliation.

The current Scale subscription covers initial qualification if usage confirms sufficient balance on the configured key. At the published rates, Developer fits the discovery-only estimate and Scale fits up to 40 codes/day before overhead. For the 6,600-credit example, Scale plus one 3,000-credit pack and three 200-credit packs costs ₦27,595 including the plan. The lowest Developer basket for the same volume costs ₦32,997 including two 3,000-credit packs. Scale is the lower-cost option at that modeled volume. Measure fallback and readbacks before deciding whether to buy a pack. [Plan limits](https://managebetcodes.app/docs/limits), [Pack pricing](https://managebetcodes.app/docs/packs).

Verify the publisher's read and insert grants on `DailySlipPublication`,
`DailyBestSlipAppendBatch`, `PublishedSlip`, `PublishedSlipLeg` and
`DailyBestSlipCombination`, plus read access to the forecast, odds, fixture
and result evidence. The standalone publisher also writes and updates
`DailyBestSlipBandRun`. Verify the web role can read the archive. Review
the [staged plan grants](deployment/staged-best-slip-grants.sql) for batch mode.

Use the approved database profile, configured competition IDs, verified public
odds rights and private approval register. Verify the reviewed release pair
with the [hosted launcher](../scripts/run-stored-publisher.sh) using `--check`.
A verified funded target can spend provider credits. Run a single check from
`next-js/` with the matching environment loaded.

```sh
node --conditions=react-server src/workers/slips.ts --stored --once
```

With the opt-in batch disabled, use standalone starts at 00:00, 00:30,
01:00, 01:30 and 02:00 Kampala. Continuous `--stored` can retry the current
open slot on startup and sleeps until the next overnight run after cutoff.
Each slot uses stored evidence, discovers missing work and resumes unresolved reservations. All retries must finish within the current slot.

## Daily batch launcher

Set `GOAL_HINT_PRE_MATCH_BATCH_ENABLED=true` in the football and publisher
profiles. Keep `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` when broad archive
imports are not wanted: batch mode performs only its bounded forecast-history
preparation. Use one supervised `--stored` publisher under the writer lock.
The [staged publisher](../src/server/slips/staged-best-slip-plan.ts) checks
for the successful process receipt, then publishes from the sealed first pool.

Version five seals a manifest and independently hashed chunks of up to 200 selections under the process lease. Incomplete coverage triggers bounded retries using the same forecast run and stored source prices. Provider discovery requests stop near cutoff to leave time for booking, and retries in the final 30 seconds use the availability cache. The initial seal, new reservations and publication transactions all close at 02:30. Earlier plan versions remain read-only.

## 31 December discovery recovery

Preparation recorded 21 discovery failures. Fourteen processing attempts failed before the last stored-only pass sealed an empty pool at 02:29:50 Kampala. The worker had 35 fixtures and 2,170 unverified outcomes. MariaDB denied the duplicate-key writes on the budget and quote keys. The replacement locks existing coordination rows directly, inserts missing rows and replaces definitive quotes inside the fenced transaction. Inconclusive observations preserve existing prices. Diagnostics identify the failing phase without logging provider data.

At 06:49 Kampala, 51 stored fixtures included one finished, one postponed and one inside the kickoff buffer. The first scan checked 33 of the other 48 because it required a linked forecast. The country pricing warm-up now checks the remaining scheduled fixtures independently of forecast readiness. The owner requested same-day recovery. The dated Uganda worker permits discovery, stored preview and verified apply until midnight on 31 December. Retain the publisher lock, original batch, budgets, 30-minute lead and risk checks. Deploy the date-aware reader before publishing. No future schedule changes are implied.

The corrected 06:59 pass observed the other 15 fixtures and refreshed the 33 forecast fixtures. It confirmed exact supported prices on 22 of 48 fixtures overall and 21 of the 33 forecast fixtures. Twenty-seven picks on 14 fixtures across seven competitions passed individual checks. Exhaustive enumeration of the independent combinations gave a maximum of 1.7101 before cumulative risk checks and 1.4101 after them. The owner retained the 2.00 minimum.

At 10:30 EAT the independent warm-up checked 46 fixtures. Selection reused stored observations across 31 forecasts, found seven with supported prices and zero eligible picks. The repeated `checked: 0` event records a selection pass with no new searches. At 13:00 EAT the discovery pass checked 29 of 31 forecast fixtures and found 19 supported and 22 eligible picks. Partial coverage withheld the preview and no slip was published. The 15:30, 19:00 and 22:00 retries remain scheduled. The 2.00 floor stayed intact.

Six one-shot systemd timers on the production host run as the publisher account on 31 December only, at 07:30, 10:30, 13:00, 15:30, 19:00 and 22:00 Kampala time. They use the private dated recovery script, publisher lock, release `54969c02` and the existing budget. Each runs discovery and preview. Apply runs only when preview has a planned slip. The success marker stops further runs after a publication. These timers are transient and do not survive a server restart. Inspect `systemctl list-timers 'goalhint-20261231-*'` and the private recovery logs. No recurring cron entry was added.

## Same-day publication recovery

With batch mode enabled, use `--recover-day YYYY-MM-DD` on the private launcher
only for the current ordinary reporting date **before 02:30 Kampala**.
The read-only preview requires a successful original process receipt and
intact sealed plan. The preview reads the sealed pool and existing claims locally. Apply rechecks active targets, current offers and the cutoff. Review the per-band results and
`planHash`. To apply an approved recovery, repeat the command with
`--apply-plan <planHash>` under the writer lock. The
[recovery worker](../src/server/slips/recover-best-slips.ts) checks the plan,
rebuilds candidates and enforces the current slot and overnight deadline.
A missing plan or a closed window cannot be recovered. Existing publications
remain intact.

## 29 December regeneration

The date-specific worker targets the accepted midnight batch for 29 December 2026 under the Uganda publisher lock. Discovery checks the complete settlement catalogue, including fixtures without source odds. An eligible leg still needs independent, verified source pricing. A unique ordered team pair, exact market, line and pick establish bookmaker support within the date search. Different odds or league and kickoff labels do not invalidate the match. Deploy the version 4 archive reader before applying new bookings. The rerun only fills remaining daily capacity and expires at Kampala midnight. The scheduled cutoff stays at 02:30. The 29 December production rerun published 21 additional verified slips, preserving three earlier slips. Four bands held five each and Above 50 held four. Further combinations were rejected as not bookable. At verification the public endpoint showed 24 slips, each stored with a code, and every leg had at least 80% probability. Discovery examined 100 fixtures, recorded 3,346 supported outcome checks and left 2,854 unverified. Coverage remained partial.

## 28 December late publication

The owner requested publication after the missed 28 December window. The source
permits verified publication on that date only until Kampala midnight. The
ordinary generation window is unchanged. The date-specific Uganda worker offers
`--discover` to populate supported selections under the existing credit limits,
`--preview` to review stored evidence without writes or bookings, and `--apply`
to book and publish only verified selections. The web reader must support the
date exception before any append. Existing fixture, price, code, claim and
30-minute lead checks remain in force. The worker published six verified slips
at 03:31 Kampala in the 2–5 band; the public date-scoped archive returned all six.
At 03:31 the other bands had no qualifying combination. All six retained verified booking
timestamps and stored codes, with a minimum 448-minute lead at publication.

## 28 December run investigation

A read-only production check on 28 December 2026 at 08:13–08:16 Africa/Kampala (05:13–05:16 UTC) matches the report of six Uganda slips ending at 15:30. This is the identifiable match to the report. The reporter supplied no separate run ID. The reporting interval was 03:00 on the 28th through 03:00 on the 29th, end exclusive. All times below are Kampala time.

- The stored fixture list contained 113 fixtures, 99 later than 15:30. The run selected 110, including 98 later than 15:30 and a last kickoff at 01:05 the following day. Both preparation segments succeeded. All 110 linked forecast jobs succeeded on their first attempt by 01:47:04.640. There were 98 published sets and 12 abstentions. An earlier inspection recorded insufficient valid forecast families. At this later read 77 selected fixtures had a launch price and 74 had both forecast and price. These are post-cutoff counts. Earlier observations were 72 and 71. They cannot establish which individual prices were usable at 02:30.
- The ordinary process started around 01:44:30, expired at 02:29:59 and had no staged plan. The old all-ready gate could not open with these abstentions. The publisher log showed an incomplete process and window expiry. The old empty audit was misleading. The inspected release pair was `a52fbdd5`, with batch and odds enabled, a five-minute worker supervisor, 01:45 publisher and 02:36 audit. Result polling continued. Later job rows included one expired import, one exhausted import, two invalid import outputs and five invalid reconciliation outputs. Their causes and any link to the missed window remain unverified. There is no evidence of an intentional shutdown or a worker stop at 15:30.
- The separate dated exception published six verified BetPawa Uganda slips at 03:31:24–03:31:36. The retained availability rows showed 214 supported outcomes on six fixtures, 3,968 ambiguous or missing event outcomes on 64 fixtures and 158 incomplete-market outcomes on six fixtures. These fixture groups may overlap. No explicit negative was present. Unknown rows may already have expired. Their latest fixture was at 23:45. Only 43 supported selections on six fixtures qualified. All five band reports recorded 43 offers and six fixtures, with no limited search. There was no ordinary staged plan from which to reconstruct an earlier discovery pass.
- The six slips had 5, 6, 5, 3, 6 and 5 legs, with 30 distinct claims in [2,5) and zero in each higher band. The supported kickoffs ran from 11:00 to 15:30. Even allowing 50 legs, one outcome per fixture bounds the total at 1.44 × 1.38 × 1.24 × 1.25 × 1.27 × 1.22 = **4.772399904**. All four higher bands recorded no planned slip. The ledger recorded 69 discovery calls, eight market lookups, eight resolutions and six bookings, totaling 16.74 credits including 12 for booking. No new booking was made during verification.
- The stored publication count agrees with the earlier date-scoped archive check. The reader applies country or global scope, reporting date, exact band, status and viewer access. The six stored slips already explain the last kickoff. No display truncation is needed to explain the result. A different viewer's filters were unavailable.

## 28 December resumed discovery and publication

On 28 December at 13:21–13:34 Kampala, an owner-requested continuation used the existing one-day Uganda authorization, approved provider key and budget. An isolated copy of the active publisher ran the revised discovery and selection code. The active release was not switched. It discovered 1,321 priced supported outcomes and 289 qualifying picks in the current pool. The persisted support cache included 1,353 outcomes on 59 remaining fixtures, with the last kickoff at 23:45. Sixteen fixtures still had ambiguous or missing events and 56 had incomplete markets, with overlapping groups. The remaining fixture window extended to 01:05.

The continuation published 67 verified slips, bringing the total to 73. The public Uganda day reader returned 20, 19, 15, 11 and 8 slips in the five ascending bands. All 73 had stored codes, verified timestamps and intact snapshots. Their 921 legs had no repeated pick within a band, no repeated fixture within a slip, no missing price and no forecast probability below 75%. Every band included a kickoff at 23:45. Search limits and partial discovery mean the unfilled slots do not establish infeasibility. Total dated usage was 205.34 credits.

The provider operation history confirmed success on two 5–10 bookings recorded as failed. Both provider booking receipts said verification was false, and the respective readbacks had 23 of 24 and 19 of 20 recorded selections. Those codes cannot be published as the requested complete slips. The other failures have not been fully explained, since the earlier implementation cleared their proposals and did not retain response details. A temporary provider admission pause stopped a loop after 113 failures. The remaining unsent reservation was checked through the existing recovery path and was rejected without a charge. No pending or reserved booking remained. The revised code keeps successful but unverified responses pending, preserves failed proposals, and stops after five consecutive failures in one band. A later run can reconsider other bands and reconcile ambiguous operations.

## 27 December forecast evaluation

A read-only retrospective check used all 74 verified Uganda publications on 27 December 2026. The snapshot seal, exact kickoff, active cycle and linked revision were checked. Forecast publication preceded booking, booking preceded kickoff and the verified regulation result was observed after kickoff. The canonical settlement function resolved all 981 leg occurrences. Deduplication by fixture, market and outcome left 261 picks on 40 fixtures. No parameter was fitted to these results.

| Forecast range | Picks | Mean forecast | Observed wins |
| --- | ---: | ---: | ---: |
| [75%,80%) | 80 | 77.30% | 76.25% |
| [80%,85%) | 54 | 82.32% | 88.89% |
| [85%,90%) | 41 | 87.46% | 85.37% |
| [90%,95%) | 56 | 92.19% | 94.64% |
| [95%,100%] | 30 | 96.78% | 96.67% |

There were 226 wins (86.59%) against a mean forecast of 85.37%, with Brier score 0.11185. No two distinct picks with equal unrounded probability had different odds. This gives no evidence for a higher-price likelihood tie-break. The independence product averaged 19.05% on the original slips, with 16 of 74 wins and Brier score 0.13062. An exploratory replay using only the archived picks in each original band, their kickoffs, a 50-leg limit and up to 20 slips per band selected 70 combinations. It averaged 21.43%, with 16 wins and Brier score 0.11389. Sixty-one search calls reached a limit. The full candidate pools, rejected bookings and availability at the original decisions were not reconstructed. These are different, selected samples with shared fixtures. This one-day, point-in-time evaluation cannot establish improved accuracy, validate a joint model or justify recalibration.
## Targeted odds refresh

This heading is retained for dated release links. Targeted publication-slot
refreshes were removed from the current flow. The daily batch reuses its saved
odds and sealed bookmaker discovery result; see the [current batch launcher](#daily-batch-launcher).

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

Local checks passed for the focused forecast, odds, job and publication suites, isolated MySQL 8.4 integration tests, the hosted publisher launcher harness, TypeScript and targeted lint. After fixture and receipt test corrections the wider suite still had 58 failures also reproduced on unmodified `35e1421c`. A complete passing suite and a production build remain unverified. Historical reader tests seed older envelopes directly. Isolated MySQL cases cover competing appends, cross-country reads and cutoff. Verify staging recovery, expired attempts, permission changes, wallet isolation, provider errors and mobile and desktop rendering before release.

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

### 27 December late publication

The owner authorized a one-day exception for 27 December 2026. Run
`src/workers/exceptional-slips.ts --preview` first, then `--apply` with the
production runtime and an explicit process-only daily credit ceiling of 300.
The monthly ceiling remains 2,400. The persisted publisher configuration stays
at 80. This worker uses the verified Uganda BetPawa target and stored support
only, without price refresh or bookmaker discovery. Existing booking and
append checks enforce distinct fixtures per slip and unique canonical picks
within each band, with independent claims across bands. Kickoff order, the 30-minute lead and exact supported sections remain mandatory.
Scheduled jobs keep their ordinary 02:30 cutoff. The exception closes at
civil midnight Kampala. Preview does not book or publish.

Automatic selection searches actual kickoff times in chronological order. For
each anchor it widens only as far as needed to find a qualifying slip. There is
no fixed maximum span. It reserves each selected canonical pick
within the band before considering the next slip. Matches can contribute a
different pick to another slip, and each band has independent claims.

The 27 December run published 20 verified slips using the earlier bounded
search. A database audit verified 17 in 2-5 and three in 5-10, with 158.26
daily credits used. The current source removes the span limit. A further
booking requires two credits and the approved daily ceiling is 160.

The owner then approved 300 credits for 27 December. The unrestricted run published 58 additional slips, bringing the total to 78 across all five bands. Daily usage was 274.26. A post-run preview found no further candidates within the search limits. Four historical rank transitions differ from kickoff order across the two append runs; the browse reader orders pending slips by kickoff and progress. Original rank links remain unchanged.

### 27 December stored-data replacement

The owner-authorized [maintenance script](../scripts/replace-stored-slips-20261227.mjs)
used stored forecasts, prices and BetPawa Uganda section support. It staged
and verified new booking codes before backing up and replacing the old
publication. The approved process-only daily ceiling was 500 and the monthly
ceiling remained 2,400. Actual daily usage was 422.26. The persistent daily
ceiling was 80 at the time. The reader verified 74 published slips across all five
bands, with zero band, fixture, pick or kickoff-order errors. The script is
root-only and fixed to this date. It must not be used for routine publication.

The automatic selector limits each public band to five new daily slips. It
uses the probability and confidence ranking [described above](#publication-and-diagnostics)
and nearby kickoff times without a fixed span. Stored evidence and successful
booking verification remain required. Search and available credits may limit
the number published.

### Current production booking limits

The persisted production daily ceiling is 300 credits, the monthly ceiling is
2,400 and the discovery reserve is 20. The active publisher reads these values
from the private production profile at invocation. The staging daily setting is
300 as well, while staging provider jobs remain disabled.
The monthly cap can stop booking before the daily cap is reached. Verify
effective policy without making a paid provider request.
