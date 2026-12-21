# Automatic slips

## Shared selector update and 16 December run incident

The current source shares one priority comparator between staged Best Slips
and Builder. Staged daily generation groups the accepted day's eligible
selections into successive 30-minute kickoff windows, evaluates the full
03:00–02:59 Kampala set in one bounded search per odds band, and chooses a
disjoint ranked batch across those windows. Builder applies the same priority
to the complete eligible cohort for its requested filters. Both rank by
combined win probability, exact total odds, fewer matches, then kickoff
proximity. Existing daily, band, quote, access, reuse, and search limits remain
in force. The standalone publisher no longer limits its first kickoff to six
hours from the current slot; it searches through the remaining operational
kickoff set. The 30-minute kickoff buffer still applies at selection and commit.
This behavior is deployed in publisher and production football release
`f07606154523160d34cad2aceb7d31a2bb110ae8`. [Shared priority](../next-js/src/domain/slip-kickoff-flow.ts),
[staged generation](../next-js/src/domain/staged-best-slips.ts),
[Builder generation](../next-js/src/domain/slip-builder.ts).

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

An opt-in pre-match batch seals selected combinations from the audited official Best Picks of its own accepted Local Engine forecasts in a private plan. The dedicated publisher can append only those combinations after the matching process job succeeds within its work window. Ordinary batches can append from midnight until 02:30 Kampala time. The dated exception can append from 07:00 using the plan sealed before 06:30. The append transaction rebinds each leg to the accepted run and original fixture occurrence, then rechecks the current exact bookmaker offer, fixture eligibility and existing allocations. A new verified offer can price the same accepted pick. Published slips keep their original rank, identity, selections and prices. At 03:00 the previous kickoff set has closed for new slips and settlement can still record outcomes on its original legs. [Batch schedule](server-management-and-worker-optimization.md#pre-match-batch), [Staged plan](../next-js/src/server/slips/staged-best-slip-plan.ts).

The rolling daytime worker prepares future fixtures, forecasts and prices independently of nightly slip generation. Production runs this work on the f076 worker. The overnight planner still uses only the official Best Picks accepted by its own dated run. Future odds can update eligible future Best Picks while accepted nightly picks and published slip snapshots remain sealed. Staging provider jobs stay disabled. [Worker schedule](server-management-and-worker-optimization.md#pre-match-batch), [Accepted cohort](../next-js/src/server/slips/slip-cohort.ts).

A 07:30 kickoff is inside the exception forecast and slip planning scope. Its eligible forecast can become visible once the 07:00 release gate opens. A slip with that kickoff still needs a full 30-minute lead at the database's final pre-commit check. If that check runs after 07:00, the combination is skipped. [Batch window](../next-js/src/domain/pre-match-batch.ts), [Forecast release gate](../next-js/src/server/matches/forecast-embargo.ts), [Publication checks](../next-js/src/server/slips/published-slips.ts).

## Generation and eligibility

1. The stored publisher reads existing database forecasts, fixtures and odds. With the opt-in batch disabled, `npm run worker:slips -- --stored --once` processes the current Kampala half-hour slot, and continuous `--stored` waits for successive `:00` and `:30` boundaries. With the batch enabled, use supervised `--stored` for ordinary days. It can check for the process receipt every five seconds until the plan is handled or 02:30 arrives. `--stored --once` checks once and exits, so it needs a launcher that checks between half-hour boundaries to catch a late process receipt. The binding requires an approved database, `GOAL_HINT_COMPETITION_IDS` for scope and verified public odds rights identified by `GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF`. [Publisher command](../next-js/src/server/slips/slip-publication-command.ts), [Deployment launcher](../next-js/docs/daily-slip-publications.md#opt-in-batch-launcher), [Runtime policy](../next-js/src/server/config/runtime-policy.ts).

   In half-hour mode, `GOAL_HINT_SLIP_ODDS_REFRESH_ENABLED=true` on both workers pairs each publication slot with a targeted pre-match refresh at `:25` or `:55` Kampala time. The refresh checks up to 12 upcoming fixtures with a qualified forecast and missing or stale exact odds under the existing quota and rights checks. The publisher waits up to five minutes past the scheduled start for the matching durable refresh result. A verified empty candidate list succeeds without provider traffic. A failed or overdue refresh causes the publisher to skip that slot. The three-hour date sweep has its own schedule. [Refresh job](../next-js/src/server/odds/slip-odds-refresh-job.ts), [Slot and wait](../next-js/src/server/odds/slip-odds-refresh-slot.ts).

2. Standalone publication owns a Goal Hint business day from 03:00 Kampala inclusive to the next 03:00 exclusive. Each half-hour slot checks the active day and three upcoming business days. A leg needs a matching scheduled occurrence, an open prediction cycle, at least 30 minutes of kickoff lead at commit and no blocking lifecycle or early-start evidence. [Operational clock](../next-js/src/domain/best-slip-publication-hour.ts), [Publisher](../next-js/src/server/slips/daily-slip-publication.ts), [Cohort](../next-js/src/server/slips/slip-cohort.ts).
3. For a complete-profile revision, the publisher uses the audited current official best pick and requires an eligible quote at decision time. An abstention or an expired price makes the fixture ineligible. An alternate book can price the same exact pick. Version 4 can use different verified bookmakers for individual legs. Offers must match fixture, kickoff, market, pick, line and side and pass the versioned evidence and price-age limits. Eligible scopes cover match result, double chance, BTTS and supported regulation match and team half-goal totals. Earlier revisions retain their historical featured decision rules. [Official selection store](../next-js/src/server/matches/official-best-pick-store.ts), [Official decision](../next-js/src/domain/official-best-pick.ts), [Candidate and price checks](../next-js/src/server/slips/best-slip-recommendations.ts), [Slip markets](../next-js/src/domain/slip-markets.ts), [Prediction engine](prediction-engine.md).

   In source, the v10 official decision selects the highest unrounded win probability among qualified picks with at least 50% estimated probability and an exact verified price from 1.01. Only an exact probability tie invokes confidence, price, bookmaker count and stable IDs. New fitted Dixon–Coles forecasts apply the same correction to the associated goal markets. The planned Ultra Safe tag is for the owner audit only. Automatic slips have no additional eligibility requirement or whole-slip win estimate from this tag. Earlier v7–v9 decisions and published legs keep their sealed terms. [Selection and historical policies](prediction-engine.md#official-best-pick-for-complete-profile-revisions).

## Combination search and publication

The [featured selection reader](../next-js/src/server/slips/best-slip-recommendations.ts) uses the same highest eligible quote for each exact outcome as Match Details. Equal prices prefer the lowest bookmaker ID. The publication transaction rechecks that chosen quote and its receipt. A price change can disqualify a pending candidate. Existing publications retain their original prices, ranks and evidence. The [19 December release](deployment-and-version-control.md#19-december-filters-and-odds-rollout) paired the production publisher with the matching football worker. At 17:00 UTC the scheduled odds refresh succeeded and the publisher checked all five bands. No slip qualified for publication.

- The standalone publisher uses exact total bands **[2,5)**, **[5,10)**, **[10,20)**, **[20,50)** and **[50,∞)**. It multiplies prices before rounding for display. Each band searches independently, uses one verified bookmaker and keeps the existing eight-leg limit. Historical storage IDs, ranks and sealed bodies remain readable. [Odds bands](../next-js/src/domain/best-slip-odds-bands.ts), [Selection logic](../next-js/src/domain/best-slips.ts).
- Version 4 groups the full 03:00–02:59 Kampala set into successive 30-minute windows, then runs one bounded full-day optimization per odds band. It retains all unused eligible picks as candidates and selects a disjoint ranked batch across the windows. The order is combined winning probability, exact total odds, fewer matches, then kickoff proximity. Exact prices from one or more bookmakers are multiplied before band comparison. Each band can publish up to 48 slips without fixture reuse within that band. Versions 1–3 retain their recorded generation rules. [Window selector](../next-js/src/domain/staged-best-slips.ts), [Search bounds](../next-js/src/domain/best-slips.ts), [Staged plan](../next-js/src/server/slips/staged-best-slip-plan.ts).
- Each standalone slot can append one batch of up to 32 slips per business date and band. The append transaction rechecks the offer and forecast identities, probabilities, fixture occurrence, kickoff lead and prior allocations. Slot and combination identities protect against retries. Published selections, prices, ranks and timestamps remain sealed. [Publication store](../next-js/src/server/slips/published-slips.ts), [Prisma schema](../next-js/prisma/schema.prisma), [MariaDB migration](../next-js/prisma/mariadb/20261218190000_canonical_slip_controls.sql).

Within a search at the same borrowing priority, kickoff comparisons apply at exact quality ties. The 4 December 2026 archived study found insufficient point-in-time evidence to qualify a wider margin. [Archived comparison](../next-js/docs/best-slip-qualification-study.md#december-4-kickoff-and-win-score-comparison).

An operator can recover a missed ordinary publication on the same Kampala date after 02:30. The preview uses a read-only database session. Recovery requires the successful original process receipt and its valid sealed plan, then rebuilds the supported bands from the same accepted run using the current verified offers and the normal staged selector. The writer operates under the publisher lock, appends through the live half-hour slot with real timestamps, and preserves the 30-minute kickoff requirement at commit. The report gives eligible, published and skipped counts for each band. [Recovery command](../next-js/src/server/slips/recover-best-slips.ts), [Operations](../next-js/docs/daily-slip-publications.md#same-day-publication-recovery).

For standalone generation, the first 30-minute window with a legal combination wins. The selector can publish multiple disjoint slips in that window. Where needed it extends the pool through successive windows with unused eligible fixtures. The rank order within the qualifying pool is the conservative Fréchet lower bound, exact combined odds, fewer legs and kickoff proximity. The card's average is the arithmetic mean of leg probabilities. Each band owns its own fixture and combination reservations, including neighbouring published dates for rescheduled fixtures.

`DailyBestSlipBandRun` records one outcome per business date, band and half-hour slot, including qualifying fixtures, exact offers, publication count and incomplete search. The writer rechecks current data and uses the immutable append guards and transactional locks. A repeated slot cannot add the same batch again. The next half-hour can retry a failed band. An unsuccessful targeted refresh records the slot as unavailable. [Band records](../next-js/src/server/slips/scheduled-band-run.ts), [Append writer](../next-js/src/server/slips/published-slips.ts).

## Browsing, access and outcomes

### Filters, order and layout

On phones, the archive uses the shared 12px vertical gap between slip cards. [Phone spacing](ui-implementation.md#phone-spacing).

Published slip legs, verified completed legs in locked previews, and branded exports use the same compact vocabulary for each original selection, such as **Double chance** with **X2**, **Match goals** with **U 3.5**, and **BTTS** with **Yes**. Desktop legs show one percentage beside each pick and place odds in their own column. Compact legs stack the teams under a header with weekday, full date, time and match status on the first row. Country and league occupy the next row with a hyphen between the names. Each team row shows an available score on the right. The prediction row groups the market, available method, pick and probability, with the original leg odds at its right edge when available. Locked previews render eligible completed legs with the shared match card. The archive retains the sealed selection, revision, line and odds. New featured legs record the forecast's confidence when supplied. Cards show that optional value beside the saved probability at both widths. [Market display](markets-and-display.md#slip-cards-on-desktop-and-mobile), [Preview and full card](../next-js/src/components/slips/best-slip-card.tsx), [Featured selections](../next-js/src/server/slips/best-slip-recommendations.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

The six outcome cards appear above the date controls. Their labels and percentages share the count's font size. For confirmed ordinary members, Won and Lost use the settled count as their denominator; Pending, Void and Cancelled use the full filtered count, and an empty denominator displays 0%. The desktop caption puts the applied date, outcome, **Combined odds** and any applied probability or match-count limits on the left and available inventory counts on the right of one row. A single date can show the published band count beside the visible matching range. The caption shows the published count alone when it also accounts for all matching slips and they are all visible. Phones show the compact date or range on the left and **Odds Range** with the chosen band on the right. [Slip filters](../next-js/src/components/slips/best-slips-filters.tsx), [Caption and counts](../next-js/src/components/slips/best-slips-browse-presentation.tsx), [Browsing layout](../next-js/src/components/slips/best-slips-filter-styles.tsx).

The Goal Hint tab opens on Today and the 2–5 band. Five browse bands cover 2–5, 5–10, 10–20, 20–50 and Above 50. Switching bands retains the other filters and resets pagination. Original band identifiers and ranks still resolve historic slip links. Actual membership uses the exact product bounds. Today opens on All for every viewer. Pending groups not-started, in-progress and unresolved slips. The Last 3 days, Last 7 days and Last 30 days presets include Today and default to All outcomes. Yesterday, All dates and custom ranges that start before Today also default to All. A `status` supplied on the page URL takes precedence. Direct `GET /api/best-slips` requests without `status` default to All for every period. The six outcome cards sit in one row on desktop and two rows of three on compact screens. Void and Cancelled have separate cards. The shared date tiles, selected-day calendar button and Filters remain below the cards. Desktop provides aligned slip legs and compact layouts stack their fields. Both use the same card summary, disclosure and original pick details. [Query rules](../next-js/src/domain/best-slips-query.ts), [Stable odds bands](../next-js/src/domain/best-slip-odds-bands.ts), [API handler](../next-js/src/server/slips/best-slips-http.ts), [Filters](../next-js/src/components/slips/best-slips-filters.tsx), [Shared slip card](../next-js/src/components/slips/slip-card.tsx), [UI implementation](ui-implementation.md).

For Today, the [publication reader](../next-js/src/server/slips/published-slips.ts) retains individual candidate IDs from older publications. It checks append times and final evidence on the original cycles in the same database snapshot as the list. One unresolved slip can keep its publication in scope without requiring forecast reads for every settled slip alongside it. The existing snapshot checks and aggregate settlement rules determine which candidates appear in the summary and list.

The browse list ranks individual slips before pagination. Viewers without an active subscription see all won slips first. The following order applies within both partitions and across the whole list for active subscribers. A settled result overrides live legs. Otherwise live fixtures come first, then upcoming fixtures, other unresolved slips and finally settled results. Ties use earliest live or next kickoff, latest recorded finish for settled slips, then the stable publication ID. An elapsed kickoff alone never establishes play. An explicit calendar range uses any original fixture kickoff during the selected Kampala dates and keeps every authorised leg. Today uses each original publication or append batch timestamp. All dates scans bounded blocks of up to 31 publication days. The ordered cursor includes the block’s starting day so cross-day ordering survives continuation. Totals are withheld when the read cannot cover all history. When wins lead across multiple blocks, the archive finishes the winning pass before resuming the remaining slips from the newest block. Both passes retain the original block order. [Slip kickoff ordering](../next-js/src/domain/slip-kickoff-order.ts), [Archive pagination](../next-js/src/server/slips/published-slips.ts).

The Filters dialog edits a draft for dates, result, displayed average leg probability and match count. The odds cards apply their band immediately. **Reset Filters** changes the draft to the defaults. **Apply** validates and requests the new criteria, and closing the dialog restores focus to its trigger. Date-strip changes use the new period’s default outcome when the previous period’s default was applied. Outcome-card changes preserve the other applied criteria. Both return to page one. Outcome-card totals cover the applied cohort before outcome filtering or pagination. [Filter draft](../next-js/src/components/slips/best-slips-filters.tsx), [Applied queries](../next-js/src/domain/best-slips-query.ts), [Archive statistics](../next-js/src/server/slips/published-slips.ts).

Filters opens full-screen on phones. On larger screens, Maximize and Restore use the same draft as the centered dialog. [Shared dialog behavior](ui-implementation.md).

The Goal Hint Today view rolls over at Kampala midnight. It includes all slips created on that civil day and earlier not-started, in-progress and unresolved slips. Older slips leave on settlement. The publication schedule and public day/rank identity stay unchanged. Explicit date ranges include fixture kickoffs from midnight on the first Kampala date up to midnight after the last date. A quiet refresh applies the rollover and preserves a visible anchor when available. Load More continues from the archive cursor in batches of up to 20.

### Tipster Slips source

The Slips route defaults to **Tipster Slips** and keeps **Goal Hint Slips** in the same page at `?source=goalhint`; `?source=goal` remains a legacy alias and `?source=tipster` remains a shareable explicit Tipster URL. The Goal Hint branch retains its date, outcome, odds-band, subscription and publication behavior. Its archive exposes browse buckets 2–5, 5–10, 10–20, 20–50 and Above 50, classified from sealed total odds with inclusive lower and exclusive upper bounds. These browse buckets do not change persisted publication-band IDs, automatic publisher configuration, or stable rank links. Tipster browsing uses six settlement cards, nickname, code and slip search, kickoff dates and sort controls. Status totals cover the filtered cohort before status selection and pagination. Match search and pick details are restricted to the creator, authorised administrators, confirmed purchasers and the free audience allowed by Tipster settings. A paid URL never grants access. [Source switch and branch](../next-js/src/app/_components/best-slips-route.tsx), [browse bands](../next-js/src/domain/best-slip-odds-bands.ts), [Tipster feed](../next-js/src/components/slips/tipster-slips.tsx), [Tipster access projection](../next-js/src/server/tipsters/tipster-service.ts), [Tipster implementation limits](tipster-slips.md).

### Refresh and feedback

`useBestSlipsBrowse` uses a same-origin, uncached GET and a 30-second deadline. It keeps the accepted filters, list and counts visible and verifies the query, day and viewer before updating. For up to six numbered pages within the response byte limit, **Load More** either receives only the next page for the exact known membership or receives one fresh window with current counts when the cohort changes. It can also end at the current last page if slips settled during the request. Longer numbered windows and the All dates cursor use the guarded page continuation and retry flow. [Browse hook](../next-js/src/components/slips/use-best-slips-browse.ts), [Page validation](../next-js/src/domain/slip-browse-window.ts), [Load More](../next-js/src/components/ui/show-more.tsx).

Mobile pull-to-refresh uses this same read path for the accepted filters and loaded page range. The current list stays visible until a compatible replacement is ready, and an in-progress append keeps ownership of its request. [Slips screen](../next-js/src/components/slips/best-slips.tsx), [browse hook](../next-js/src/components/slips/use-best-slips-browse.ts).

An accepted filter change updates the URL. **Load More** keeps the starting URL and records the loaded depth and scroll position for browser history restoration. Clicking the main Slips link starts the viewer-gated archive GET while the route loads its date, odds band and outcome controls beneath the shared shell. The public Today view can take that exact request once. A completed success is reusable across the handoff only for a public guest. The screen reads again if a completed result is private. An unclaimed request is cancelled after 10 seconds or when a new applicable navigation supersedes it. Speculative link prefetch only loads the route shell. On the clean Matches-to-Slips transition, recorded orphaned Matches metadata can be repaired in place, retaining the archive request. [Navigation read](../next-js/src/components/slips/best-slips-navigation-read.ts), [Browse hook](../next-js/src/components/slips/use-best-slips-browse.ts), [Metadata repair](../next-js/src/components/navigation/best-slips-metadata.ts).

History restoration uses the same browse operation to recover the saved depth. Direct document requests stream the controls around the server's archive and viewer reads. If the archive or viewer check fails, the inline recovery state preserves those filters and withholds unverified slips and totals. Starting a foreground retry replaces the alert with the busy state and keeps the controls visible. A valid, authorized API response for that query fills the list and counts in the same document. Foreground changes use the shared progress bar and busy regions. [Route and streamed shell](../next-js/src/app/_components/best-slips-route.tsx), [Browse actions](../next-js/src/components/slips/best-slips-browse-presentation.tsx), [Navigation progress](../next-js/src/components/navigation/navigation-progress.tsx).

Every 60 seconds, a visible, online and idle finite-period view refreshes its loaded slips. Up to six loaded pages with a verified list version can refresh as one snapshot, applying status-driven reorderings while anchoring a visible slip in the viewport. Larger windows rotate individual page observations until the next full refresh. A transient failure quietly keeps the last confirmed rows and counts for the applied query. A failed filter change offers a retry for the requested query and keeps the accepted filters visible. An unavailable initial server read gets one delayed client attempt while visible and online. Passive reads pause while hidden or offline and after a failure. A suitable reconnection or visibility transition can revalidate retained results. [Browse acceptance and retry](../next-js/src/components/slips/use-best-slips-browse.ts), [Observation merge](../next-js/src/domain/slip-browse-window.ts), [Empty and unavailable states](../next-js/src/components/slips/best-slips.tsx).

The API establishes a repeatable-read archive snapshot before sampling database time. It allows up to five seconds to acquire a connection and 30 seconds for the read, then rechecks viewer access before projection. Invalid criteria return HTTP 400. Archive or access-check failures return HTTP 503. [Archive read](../next-js/src/server/slips/published-slips.ts), [HTTP status handling](../next-js/src/server/slips/best-slips-http.ts).

Fixture, cycle and result states come from the current snapshot. Archived goal evidence can reuse up to 1,024 compact projections per process within an 8 MiB serialized budget. Reads recheck the row, body seal, revision, fixture, cycle, timestamp, rule version and content hash. A changed seal loads the original body and recalculates its projection. Request timings distinguish archive headers, rows and forecast evidence. [Archive evidence](../next-js/src/server/slips/slip-archive-revisions.ts), [Goal evidence cache](../next-js/src/server/slips/slip-goal-forecast.ts), [Request timing](../next-js/src/server/http/request-timing.ts).

Full-access desktop and mobile browsing also refresh the visible slips' original-selection states in one batched `POST /api/slips/match-states`, normally every 20 seconds. The shared observation state updates status, score and clock for each selected fixture and keeps the published picks, odds and disclosure controls in place. The compact list uses the states from the browse response. The desktop status badge can display observed added time and paused phases. The batched loop pauses when hidden or offline, backs off after transient failures and stops on access withdrawal. [Slip list](../next-js/src/components/slips/best-slips.tsx), [Shared observations](../next-js/src/components/slips/slip-match-refresh.tsx), [Observation request rules](../next-js/src/domain/slip-match-refresh.ts), [Polling and backoff](../next-js/src/domain/slip-match-polling.ts), [Desktop fixture row](../next-js/src/components/slips/desktop-slip/desktop-slip-row.tsx).

### Access, settlement and sharing

Public summaries include total odds, arithmetic average leg probability and any originally stored joint estimate. Guests can see safe fixture previews and verified completed legs. Copy controls in those previews use the visible fixture names and competition details. The full card can also be released after verified completion of the original slip. The reader applies current access before returning unfinished selections. A 401 or 403 on browse or observation refresh clears private selections and triggers an access recheck. Live play, elapsed kickoff, schedule changes and trusted early-play evidence can make a slip unavailable for placement. Displayed statuses and settled outcomes use the original cycle and revision. Cancelled or postponed occurrences can become void according to recorded cycle evidence. The original total remains the archived price. [Access projection](../next-js/src/server/slips/slip-preview.ts), [Forecast and results](../next-js/src/server/slips/slip-forecast.ts), [Slip status](../next-js/src/domain/slip-status.ts), [Subscriptions](subscriptions.md).

Public links use `/en/slips/{day}/{rank}`. Previously issued `/en/best-slips/{day}/{rank}` links redirect to the same day and rank at the new URL. The route validates the reporting date and public rank, reads the audited original publication and rechecks access and completion. All viewers can share the canonical link. The recipient opens a focused, expanded card on the Goal Hint tab, subject to fresh access checks. Both sources offer the native share sheet, then WhatsApp, Telegram, Facebook and Copy link when unavailable. Cancelling closes the sheet quietly. Clipboard failure exposes the URL for manual copying. Builder and saved snapshot exports retain their separate image workflow. [Public rank route](../next-js/src/app/_components/public-best-slip-route.tsx), [Publication reader](../next-js/src/server/slips/published-slips.ts), [Share handler](../next-js/src/server/slips/shared-slips-http.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

## Verification and limits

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
