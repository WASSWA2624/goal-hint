# Automatic slips

## Current source and earlier releases

The [overnight generation changes](#generation-and-eligibility) have been tested locally. Upgrade the archive reader before activating the new publisher. The [25 December rollout](deployment-and-version-control.md#25-december-independent-best-slips-generation-release) deployed an earlier web reader and retained the previous football and publisher pair. The following incident reports describe those earlier operating rules.

## Shared selector update and 16 December run incident

The December release shared probability, exact odds, match count and kickoff ranking with Builder. The current automatic selector gives priority to combined probability, fewer matches and consistency. Personal Builder retains its earlier ranking.

On 16 December 2026, the first production attempts failed closed because the
private reviewed-pair register had no publisher package for the active
`c045a77d` football release. The daily run then missed its 02:30 Kampala
cutoff and produced no sealed plan or publication rows. The candidate publisher
release is now installed and paired with c045; the prior publisher package and
pair are retained for rollback. The package initially lacked the ignored
generated Prisma client and the private approval-register link. Both were
restored from the pinned release inputs, and the deployed client imports under
Node 24.18.1.

At 02:27 Kampala on 17 December, production had current-day fixture forecasts
stored, but their latest refreshes were `retained-previous/no-valid-family`:
the Local Engine emitted the fitted Dixon–Coles version, while live numerical
qualification recognized only the baseline Poisson and reviewed sparse-prior
versions. The resulting forecasts were marked delayed, so the odds-refresh job
found zero candidates and dispatched zero provider requests; the publisher
therefore had no priced selections to combine. This was a forecast-validation
mismatch, not an absence of fixture records or an odds-provider response. The
17 December source fix now verifies the fitted version's training evidence,
sample support, rho and recomputed market marginals before it can qualify. It
keeps probabilities provisional because the independent holdout review is
still absent. The first fixed worker passed its startup and database checks, but the 04:00 Kampala hourly selection created only one forecast job: the job identity did not change when the qualification rule and Dixon–Coles switch changed, so successful stale abstentions were treated as current. The follow-up source fix includes the live qualification version, fitted-model version and Dixon–Coles switch in forecast identities, which makes the next hourly selection enqueue replacements for affected fixtures. Existing evidence, exact-price and paired-refresh checks remain in force; deployment and publication still require live verification.

A production one-shot at 18:38 Kampala reached the slot gate but could not
publish: the 18:30 slot's five-minute paired-refresh window had closed at 18:35.
It appended no slips. A second one-shot at 19:01 used the successful 19:00
refresh, then evaluated all four bands: eligible selections 0, exact offers 0,
new slips 0, and search limits not reached. Each band reported
`no-eligible-prices`. At verification, `/en/slips` and all four band API reads
returned successfully, with `awaiting-publication` and zero rows for 16
December. The missing sealed batch plan cannot be reconstructed by
`--recover-day`. In standalone mode, a late one-shot can use only a current
half-hour slot whose matching odds-refresh job is still within its five-minute
deadline; an expired slot remains closed. Staging provider jobs are disabled
and there is no separate hosted staging publisher runtime, so staging checks
used an isolated fixture rather than live provider processing. [Production
release evidence](deployment-and-version-control.md#16-december-best-slips-publisher-incident).

## 17 December production recovery and Matches reader fix

On 17 December 2026, the production web, football worker and standalone
publisher were aligned on release `f07606154523160d34cad2aceb7d31a2bb110ae8`.
The publisher's private pairing check passed. The scheduled publication cron
and five-minute football cron are active; the daily window and audit remain on
their existing Kampala schedule. The matching future daily run has not yet
been observed.

The 01:45 Kampala daily-window invocation ran with the previous publisher
pair, which pointed the active f076 worker at the dbaef package. The publisher
log records `ERR_MODULE_NOT_FOUND` for that package's generated Prisma client;
the worker could not build or seal the daily plan. The f076 publisher package
now includes the generated client and private approval link, passes the live
pair check and production readiness preflight, and is paired with f076.

The 07:30 Kampala one-shot used the successful refresh for its exact slot. It
found 31 upcoming fixtures and 60 exact priced offers, but none had a
forecast-qualified offer, so no combination passed the existing publication
rules. The run wrote zero slips. The live `/en/slips` page and all four odds
band APIs returned HTTP 200 with zero rows and `awaiting-publication`. The
missed pre-match plan was absent, so `--recover-day` could not replay it; the
current-slot run did not bypass the missing forecasts or price checks.

The subsequent read-only same-day `--recover-day` preview returned unavailable
because no sealed plan had been recorded for the missed daily window. It
appended nothing. The 17 December web release fixes the new browse-band API
values but does not generate data; all five browse bands still have zero rows
for today. No forecast, exact-price or publication checks were bypassed.

Separately, production Matches had returned HTTP 503 for pages containing
three Dixon–Coles forecast records. Their stored seals and market rows were
valid, but the older web and publisher readers rejected the newer forecast
provenance written by the active worker. The f076 reader accepts those
records. After the web rollout, `/en/matches` rendered the feed, and fixture
pages 36, 38 and 41 each returned HTTP 200 with `state: ready` for the three
previously failing fixtures. This resolved the Matches outage without
relaxing forecast or slip eligibility. [Release evidence](deployment-and-version-control.md#17-december-production-rollout-and-matches-reader-fix).

## Purpose and scope

**Slips** at `/en/slips` shows verified publications from the dedicated Best Slips worker. The football worker can supply a targeted price refresh before each slot. **Builder** at `/en/builder` generates slips on request. The former `/en/best-slips` URL redirects permanently and retains its query. [Archive route](../next-js/src/app/_components/best-slips-route.tsx), [Redirects](../next-js/next.config.ts), [Slip Builder](slip-builder.md), [Worker operations](server-management-and-worker-optimization.md).

The collection at `https://goalhint.com/en/slips` uses `Slips — Daily football prediction slips | Goal Hint` for its browser, Open Graph and Twitter titles. [Collection metadata](../next-js/docs/seo-discovery.md#canonical-pages-and-metadata).

In batch mode, the football worker seals a private plan from the accepted run's official Local Engine Best Picks. The dedicated publisher checks its process receipt, original occurrences and current verified offers. Daytime imports and future forecasts continue independently. Earlier publications retain their ranks, selections and quotes. [Batch schedule](server-management-and-worker-optimization.md#pre-match-batch), [plan and activation](../next-js/src/server/slips/staged-best-slip-plan.ts).

## Generation and eligibility

The current [publication clock](../next-js/src/domain/best-slip-publication-hour.ts) uses the configured reporting timezone, Africa/Kampala. The civil date owns publication **from 00:00 inclusive until 02:30 exclusive** and kickoffs **from 03:00 inclusive until 03:00 the following day exclusive**. The deadline also applies to restarts, recovery and the last database check. A dated forecast exception cannot enable a later slip release.

- Standalone runs can publish at 00:00, 00:30, 01:00, 01:30 and 02:00. A restart can retry the current open slot. With `GOAL_HINT_SLIP_ODDS_REFRESH_ENABLED` on both workers the matching targeted refresh must succeed within its existing five-minute allowance. [Worker command](../next-js/src/server/slips/slip-publication-command.ts), [refresh policy](odds-and-market-updates.md).
- With the pre-match batch enabled, planning closes at 02:29. A supervised publisher checks for the successful process receipt every five seconds until handled or the deadline arrives. It releases only planned combinations. [Launcher](../next-js/docs/daily-slip-publications.md#opt-in-batch-launcher).
- The publisher requires approved database access, configured competitions and verified odds rights. It pages through the full scheduled cohort. Each pick needs a supported Local Engine forecast, an open cycle, an exact fresh bookmaker quote, a finite predicted win probability of **75% to 100%** and at least 30 minutes until kickoff. The official Best Pick has a separate qualification threshold. The highest verified quote for that pick must match the occurrence, market, line and side. A different bookmaker may supply each leg. [Cohort](../next-js/src/server/slips/slip-cohort.ts), [quote checks](../next-js/src/server/slips/best-slip-recommendations.ts), [official decisions](prediction-engine.md#official-best-pick-for-complete-profile-revisions).

## Combination search and publication

The standalone selector inherited a maximum of eight selections and a common-bookmaker restriction. With prices of 1.20, eight legs reach only 4.29981696. A separate staged validation rule rejected quality-ranked batches with repeated or descending start windows. Earlier cohort reads could also remove fixtures already published in a different band. These are reproducible code paths. The specific inputs to any hosted run remain unverified.

1. The five independent [bands](../next-js/src/domain/best-slip-odds-bands.ts) are **[2,5)**, **[5,10)**, **[10,20)**, **[20,50)** and **[50,∞)**. Classification uses exact products before display rounding. The first and final storage IDs remain `1.5-5` and `50-100`. Historical `100-200` fixtures and combinations count toward the final band.
2. The [selector](../next-js/src/domain/best-slips.ts) computes feasible slip lengths from distinct fixtures' odds. It carries unfinished groups forward through 48 half-hour windows and compares proposals with full-day alternatives before allocating. A fixture may appear once per band and in several bands. Multiple slips can start in one window. The [batch search](../next-js/src/domain/slip-builder.ts) compares the best slip first, then subsequent slips in quality order. More slips help when earlier choices tie. Bounded search cannot guarantee the global optimum.
3. A current approved joint estimator can account for dependencies. None is currently bound. The fallback uses the Fréchet lower bound, valid under arbitrary dependence. A product assuming independence distinguishes zero-bound ties only. Neither fallback is published as a calibrated estimate. The card's mean is a display statistic. Fewer selections, higher minimum probability, narrower probability spread, confidence, supported historical win rate, smaller maximum kickoff gap and shorter span resolve quality ties. Exact price and stable identifiers can order otherwise equivalent choices.
4. The [history reader](../next-js/src/server/slips/best-slip-history.ts) compares different profiles tied on probability and confidence using competition, outcome, line, side, probability and price range. Only verified results available at decision time count. It requires at least 30 settled fixtures in the earlier 60 days and 20 in the latest 30 days. An incomplete scan, more than 2,000 decisions or insufficient evidence leaves the original forecast unadjusted.
5. A standalone slot admits up to 32 slips per band. A [version-four staged plan](../next-js/src/domain/staged-best-slips.ts) admits up to 48 per band. If the plan exceeds 4 MiB, ranked choices are retained in rounds across bands and truncated batches are marked limited. The [append transaction](../next-js/src/server/slips/published-slips.ts) locks dates, fixtures and odds, rechecks reservations including adjacent dates for reschedules, verifies each offer and forecast, and commits the slot, rank, snapshots, legs and combination identities together. Failed bands leave other bands eligible. Older sealed formats remain readable.
6. Standalone logs include per-band counts, rejection and conflict diagnostics, limits and failure stages. [DailyBestSlipBandRun](../next-js/src/server/slips/scheduled-band-run.ts) retains outcomes by date, band and slot. Staged logs report planner and activation results per band. A read-only [recovery preview](../next-js/src/server/slips/recover-best-slips.ts) and its hash-approved write both require the original successful process receipt and sealed plan. Recovery rechecks current prices for still-empty bands within the same overnight window.

## Browsing, access and outcomes

### Filters, order and layout

On phones, the archive uses the shared 12px vertical gap between slip cards. [Phone spacing](ui-implementation.md#phone-spacing).

Published slip legs, verified completed legs in locked previews, and branded exports use the same compact vocabulary for each original selection, such as **Double chance** with **X2**, **Match goals** with **U 3.5**, and **BTTS** with **Yes**. Desktop legs show one percentage beside each pick and place odds in their own column. Compact legs stack the teams under a header with weekday, full date, time and match status on the first row. Country and league occupy the next row with a hyphen between the names. Each team row shows an available score on the right. The prediction row groups the market, available method, pick and probability, with the original leg odds at its right edge when available. Locked previews render eligible completed legs with the shared match card. The archive retains the sealed selection, revision, line and odds. New featured legs record the forecast's confidence when supplied. Cards show that optional value beside the saved probability at both widths. [Market display](markets-and-display.md#slip-cards-on-desktop-and-mobile), [Preview and full card](../next-js/src/components/slips/best-slip-card.tsx), [Featured selections](../next-js/src/server/slips/best-slip-recommendations.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

The unified feed keeps the six outcome summary cards above one row with search and Filters. For confirmed ordinary members, Won and Lost use the settled count as their denominator; Pending, Void and Cancelled use the full filtered total. The advanced filter dialog retains draft, Apply, Reset and responsive maximize behavior. Date presets and custom range, sort order and Goal Hint odds bands are in this dialog. All odds bands is the default; each of the five exact ranges remains selectable. [Combined feed controls](../next-js/src/components/slips/tipster-slips.tsx), [filter dialog](../next-js/src/components/slips/tipster-feed-filters.tsx), [summary](../next-js/src/components/performance/performance-summary.tsx), [Goal Hint bands](../next-js/src/domain/best-slip-odds-bands.ts).

The unified feed opens on **Today & upcoming** and **All odds bands**. Its date scope starts today and covers the maximum supported 366-day range. The filter also offers Today, yesterday, tomorrow, last 3/7/30 days, next 3/7/30 days, all dates and a custom range. Changing a period or band retains the other criteria and starts the source reads from their first page. Original band identifiers and ranks still resolve historic slip links. Actual odds-band membership uses the exact product bounds. Tipster cards are selected by fixture kickoffs; Goal Hint cards use the archive's publication-date rules. Direct `GET /api/best-slips` requests without `status` default to All for every period. [Query rules](../next-js/src/domain/best-slips-query.ts), [Stable odds bands](../next-js/src/domain/best-slip-odds-bands.ts), [API handler](../next-js/src/server/slips/best-slips-http.ts), [Combined feed](../next-js/src/components/slips/tipster-slips.tsx).

For Today, the [publication reader](../next-js/src/server/slips/published-slips.ts) retains individual candidate IDs from older publications. It checks append times and final evidence on the original cycles in the same database snapshot as the list. One unresolved slip can keep its publication in scope without requiring forecast reads for every settled slip alongside it. The existing snapshot checks and aggregate settlement rules determine which candidates appear in the summary and list.

The combined list orders statuses as In progress, Upcoming, Won, Lost for active subscribers, and Won, In progress, Upcoming, Lost for non-subscribers and guests. A settled slip result takes precedence. A pending slip is In progress when any original leg is live, played to a final status or abandoned, including when its other legs remain scheduled. Pending slips without a started leg use the Upcoming position when a scheduled fixture remains. In the default All status view, a pending slip is omitted only when at least one leg is settled and every outstanding leg is postponed or delayed; the Pending filter includes it, and its actual status stays Pending. Void and cancelled results follow Lost. Tipster cards use their rating and win rate within each status group; Goal Hint cards share the Goal Hint archive performance for the selected cohort. An elapsed kickoff alone never establishes play. The Goal Hint endpoint preserves original publication ranks and stable day/rank links. [Slip kickoff ordering](../next-js/src/domain/slip-kickoff-order.ts), [Archive pagination](../next-js/src/server/slips/published-slips.ts), [Combined sorting](../next-js/src/components/slips/tipster-slips.tsx).

The shared filter dialog edits date period and custom range, status, sort, Goal Hint odds, Tipster identity and performance, price, odds, match count, probability, location, access and bookmaker criteria. **Reset Filters** restores the draft defaults, including Today & upcoming, All status and tipster rank, and All odds bands; **Apply** validates the selected values. Date and odds-band changes start both source reads from the first page. Source statistics cover each filtered cohort before status selection and pagination. Settled Tipster slips are freely accessible, while unsettled paid selections retain existing access checks. [Tipster filters](../next-js/src/components/slips/tipster-feed-filters.tsx), [Archive queries](../next-js/src/domain/best-slips-query.ts), [Archive statistics](../next-js/src/server/slips/published-slips.ts).

Filters opens full-screen on phones. On larger screens, Maximize and Restore use the same draft as the centered dialog. [Shared dialog behavior](ui-implementation.md).

The Goal Hint Today view rolls over at Kampala midnight. It includes all slips created on that civil day and earlier not-started, in-progress and unresolved slips. Older slips leave on settlement. The publication schedule and public day/rank identity stay unchanged. Explicit date ranges include fixture kickoffs from midnight on the first Kampala date up to midnight after the last date. A quiet refresh applies the rollover and preserves a visible anchor when available. Load More continues from the archive cursor in batches of up to 20.

### Unified Slips feed

The current source route presents Goal Hint publications and member Tipster publications in one Today & upcoming feed at `/en/slips`. The source tabs have been removed. Older `source=goalhint`, `source=goal` and `source=tipster` links still open this feed; Tipster `slip` and `tipster` links retain their target. Goal Hint publications use the Tipster slip card template and show **Goal Hint** as their tipster. The five Goal Hint odds bands remain selectable: 2–5, 5–10, 10–20, 20–50 and Above 50. Their inclusive lower and exclusive upper bounds, persisted publication bands, publisher configuration and stable day/rank links are unchanged. Today, yesterday, tomorrow, last 3/7/30 days, next 3/7/30 days, all dates and custom date range remain selectable. Result, odds band, probability, match count, Tipster search, sorting and validated Tipster filters remain available in the combined controls. Each source continues to use its existing endpoint and server-side access projection; combining cards does not grant Goal Hint picks or paid Tipster selections. [Combined route](../next-js/src/app/_components/best-slips-route.tsx), [feed component](../next-js/src/components/slips/tipster-slips.tsx), [Goal Hint browse bands](../next-js/src/domain/best-slip-odds-bands.ts), [Tipster access projection](../next-js/src/server/tipsters/tipster-service.ts), [Tipster implementation limits](tipster-slips.md).

The default status order is **In progress → Upcoming → Won → Lost** for active subscribers and **Won → In progress → Upcoming → Lost** for non-subscribers and guests. A pending slip uses the In progress position when any original fixture is live, played to a final status or abandoned; a scheduled fixture alone uses Upcoming. Void and cancelled settlements follow Lost. Within each category, cards sort by tipster rating and then win rate; other selected sort options apply inside the status category. Tipster ratings retain their rolling 30-day sample. Goal Hint uses the selected Goal Hint archive cohort's settled record for its rating and win rate. Load More continues both source feeds and reorders the combined cards after each source page arrives. [Status ranking](../next-js/src/components/slips/tipster-slips.tsx), [Tipster feed ordering](../next-js/src/server/tipsters/tipster-service.ts).

### Refresh and feedback

The unified client feed makes uncached same-origin reads from `/api/tipster-slips` and `/api/best-slips` for the applied date, result and archive band. It merges the returned cards and applies the shared status and tipster ranking order. **Load More** requests the next Tipster cursor page and next Goal Hint page when available, then merges both into the list. A 60-second quiet refresh re-reads the currently loaded depth and preserves the visible query and cards during transient failures. Entitled Goal Hint slips also retain the protected live match observation refresh used by the archive card. Foreground reads and appends mark the list busy and use the shared progress indicator; an inline retry is available after a failed read. [Combined feed](../next-js/src/components/slips/tipster-slips.tsx), [Navigation progress](../next-js/src/components/navigation/navigation-progress.tsx).

The API establishes a repeatable-read archive snapshot before sampling database time. It allows up to five seconds to acquire a connection and 30 seconds for the read, then rechecks viewer access before projection. Invalid criteria return HTTP 400. Archive or access-check failures return HTTP 503. [Archive read](../next-js/src/server/slips/published-slips.ts), [HTTP status handling](../next-js/src/server/slips/best-slips-http.ts).

Fixture, cycle and result states come from the current snapshot. Archived goal evidence can reuse up to 1,024 compact projections per process within an 8 MiB serialized budget. Reads recheck the row, body seal, revision, fixture, cycle, timestamp, rule version and content hash. A changed seal loads the original body and recalculates its projection. Request timings distinguish archive headers, rows and forecast evidence. [Archive evidence](../next-js/src/server/slips/slip-archive-revisions.ts), [Goal evidence cache](../next-js/src/server/slips/slip-goal-forecast.ts), [Request timing](../next-js/src/server/http/request-timing.ts).

Full-access desktop and mobile browsing also refresh the visible slips' original-selection states in one batched `POST /api/slips/match-states`, normally every 20 seconds. The shared observation state updates status, score and clock for each selected fixture and keeps the published picks, odds and disclosure controls in place. The compact list uses the states from the browse response. The desktop status badge can display observed added time and paused phases. The batched loop pauses when hidden or offline, backs off after transient failures and stops on access withdrawal. [Slip list](../next-js/src/components/slips/best-slips.tsx), [Shared observations](../next-js/src/components/slips/slip-match-refresh.tsx), [Observation request rules](../next-js/src/domain/slip-match-refresh.ts), [Polling and backoff](../next-js/src/domain/slip-match-polling.ts), [Desktop fixture row](../next-js/src/components/slips/desktop-slip/desktop-slip-row.tsx).

### Access, settlement and sharing

Public summaries include total odds, arithmetic average leg probability and any originally stored joint estimate. Guests can see safe fixture previews and verified completed legs. Copy controls in those previews use the visible fixture names and competition details. The full card can also be released after verified completion of the original slip. The reader applies current access before returning unfinished selections. A 401 or 403 on browse or observation refresh clears private selections and triggers an access recheck. Live play, elapsed kickoff, schedule changes and trusted early-play evidence can make a slip unavailable for placement. Displayed statuses and settled outcomes use the original cycle and revision. Cancelled or postponed occurrences can become void according to recorded cycle evidence. The original total remains the archived price. [Access projection](../next-js/src/server/slips/slip-preview.ts), [Forecast and results](../next-js/src/server/slips/slip-forecast.ts), [Slip status](../next-js/src/domain/slip-status.ts), [Subscriptions](subscriptions.md).

Public links use `/en/slips/{day}/{rank}`. Previously issued `/en/best-slips/{day}/{rank}` links redirect to the same day and rank at the new URL. The route validates the reporting date and public rank, reads the audited original publication and rechecks access and completion. All viewers can share the canonical link. The recipient opens the focused, expanded Goal Hint card and can return to the combined Slips feed, subject to fresh access checks. Both sources offer the native share sheet, then WhatsApp, Telegram, Facebook and Copy link when unavailable. Cancelling closes the sheet quietly. Clipboard failure exposes the URL for manual copying. Builder and saved snapshot exports retain their separate image workflow. [Public rank route](../next-js/src/app/_components/public-best-slip-route.tsx), [Publication reader](../next-js/src/server/slips/published-slips.ts), [Share handler](../next-js/src/server/slips/shared-slips-http.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

## Verification and limits

### Overnight generation regression checks

A synthetic slate of 48 distinct matches at 1.20 with 88% win probability produced **12, 5, 3, 2 and 2** slips in ascending band order, compared with **12, 0, 0, 0 and 0** on the former standalone path. With 400 prices at 1.01 the selector reached the final band using 394 legs. These cases measure reachability and eligibility. They do not evaluate forecast accuracy. An isolated MySQL 8.4.11 test exercised five bands, mixed bookmakers, long slips, repeated windows, restarts, one interrupted write, exact boundaries, transaction rollback and archived reads with synthetic inputs. [Ranking tests](../next-js/tests/automatic-slip-ranking.test.mjs), [staged tests](../next-js/tests/staged-best-slips.test.mjs), [MySQL test](../next-js/tests/published-slips.integration.mjs).

### 6 December 2026 replay

The read-only replay used 564 accepted Local Engine Best Picks, 1,589 verified offers and the original planning clock of 02:24:21.761 Kampala time. It reconstructed one later-rescheduled fixture at its original kickoff using immutable schedule history. The original planner reproduced all 28 published slips with matching fixtures, selections, bookmakers, odds and stored quote evidence. [Original batch record](deployment-and-version-control.md#daily-cycle-lock-rollout).

| Total odds | Original | Independent bands with eight-leg limit | Version 3 |
| --- | ---: | ---: | ---: |
| 2.50–5.00 | 21 | 21 | 21 |
| 5.00–10.00 | 6 | 10 | 17 |
| 10.00–20.00 | 1 | 2 | 14 |
| 20.00–50.00 | 0 | 0 | 12 |
| 50.00–100.00 | 0 | 0 | 10 |
| 100.00–200.00 | 0 | 0 | 8 |
| **Total** | **28** | **33** | **82** |

Version 3 reused 291 fixtures across bands. It produced 56 slips with more than eight legs, with a maximum of 41. Local planner runs took under one second. The planner reported that it reached a search limit. The replay verified exact band placement, one bookmaker per slip, distinct fixtures within each band, and the current-window anchor with at most one window of borrowing. Isolated MySQL checks exercised longer slips, cross-band reuse and rollback at the publication cutoff. [Staged planner](../next-js/src/domain/staged-best-slips.ts), [Migration and handoff](deployment-and-version-control.md#independent-slip-bands-rollout).

### Other verification

Installed Flutter hosts that validate the former ranked URL can still share or download a slip image through the redirect. The updated native bridge uses the canonical ranked URL. [Native sharing](../next-js/docs/slip-sharing.md).

Focused tests cover the operational window, probability and span order, exact odds boundaries, cross-band priority, concurrent allocation, append-only history and access. Current worker code stores no qualified whole-slip estimate for new batches. It has no bookmaker payout feed to calculate effective settled odds after a void. Coverage, bookmaker availability and the running hosted schedule depend on the target environment. [Ranking tests](../next-js/tests/automatic-slip-ranking.test.mjs), [Slot and band tests](../next-js/tests/best-slip-odds-bands.test.mjs), [Publication integration tests](../next-js/tests/published-slips.integration.mjs), [November 27 baseline and replay](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md), [Deployment](deployment-and-version-control.md).

The 27 November production release verified the web and publisher at `68436794`. The first paired slot committed two same-book slips in the 2.50–5.00 band with 15- and 30-minute kickoff spans. The other five bands had no retained eligible alternatives in that slot. The read-only comparison preserved the fingerprints of the pre-promotion archive. [Production promotion](deployment-and-version-control.md#distant-carryover-production-release), [Slot and archive verification](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md#production-promotion).

For the later 27 November web release at `88ea84ce`, isolated rendering tests exercised populated lists, cursor continuation, retry, stable rows and browser history. Hosted staging returned HTTP 200 for all six band requests. [Browser and hosted verification](../next-js/docs/reports/ui-performance-2026-11-27.md#local-verification), [Web rollout](deployment-and-version-control.md#ui-performance-and-connection-recovery-release).

On 28 November the `29406d9e` web release verified same-document Best Slips navigation and continuation. Staging exercised archive recovery with injected 503 responses. Post-activation production desktop and throttled mobile checks each issued one archive request and displayed the first 20 slips in 3.46 and 3.80 seconds respectively. The provisional cutover run took 17.62 seconds for the in-app step. These are observed timings for published data and can vary with live load. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Rollout measurements](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#initial-matches-cards-and-best-slips-navigation).

The 29 November production web release at `c3ce2538` verified Pending on Today, All on Yesterday, and published rank order for the first 20 historical slips. At a 390px viewport Chrome showed all six cards in both themes. **Show More** expanded the production Today list from 20 to 23 slips during the release check. [Historical default tests](../next-js/tests/best-slips-query.test.mjs), [Archive ordering tests](../next-js/tests/best-slips-browse.test.mjs), [Production release verification](deployment-and-version-control.md#matches-and-slips-production-release).

The later 29 November production web release at `95964698` rechecked the Best Slips archive in desktop Chrome. The Today list opened with 20 slips, and **Show More** expanded it to 29. The check also verified all six summary groups, in-app navigation from Matches and browser Back. [Production release verification](deployment-and-version-control.md#canonical-admin-users-production-release).
