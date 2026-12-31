# Automatic slips

## Discovery scope

The [31 December rollout](deployment-and-version-control.md#31-december-slips-and-administration-release) activated corrected discovery writes and independent country pricing in production. At 10:30 EAT, the Uganda warm-up checked 46 fixtures. Selection reused stored observations across 31 forecasts, found supported prices on seven, and selected no eligible picks. A later `checked: 0` selection result records no fresh search calls. The 13:00 EAT pass checked 29 of 31 forecast fixtures, found 19 supported and 22 eligible picks. It remained partial and withheld the preview, with zero new slips. The 15:30, 19:00 and 22:00 retries remain scheduled under the existing risk policy and 2.00 floor.

[Warm-up](../next-js/src/server/slips/automatic-cohort.ts) checks up to 100 previously unchecked upcoming fixtures per default and pass. Country pricing uses the configured competitions, football day and kickoff buffer independently of forecast readiness. Legacy mode requires run membership. Stored-only passes never dispatch searches. Discovery counts can therefore exceed the number of fixtures evaluated for publication. A valid current forecast, exact quote, risk checks and verified booking remain mandatory.

## Optional selection and allocation rules

Both sites enable regional pricing, worker settings and context enforcement. Installations without explicit switches use the earlier defaults. With `GOAL_HINT_COUNTRY_PRICING=true`, [pool construction](../next-js/src/server/slips/automatic-cohort.ts) can use a version 3 verified country quote with no API offer or priced official decision. Forecast identity, probability, risk, permission, occurrence and booking checks still apply. Discovery can start as fixtures become available. Version 3 and proposals with a settings snapshot forbid odds changes. The booking verifier checks each price and reported total against the request. Ambiguous results stay held.

With `GOAL_HINT_WORKER_SETTINGS=true`, [publication](../next-js/src/server/slips/automatic-publication.ts) uses saved enabled ranges, priorities, tolerance and caps. Search applies the [context policy](risk-management.md) when enforced. Alternative packings are bounded and can miss a better allocation. The daily ledger includes outstanding reservations and distinct published rows. The current scope and risk are checked again at reservation and append. A changed range can block an older proposal. Sealed bookings retain the rule and revision used at creation. Legacy records still use their original checks. The earlier path retains fixed ranges and the five-slip cap. [Settings guide](../next-js/docs/goalhint-improvement.md)

### Optional AI assistance

With both regional pricing and saved settings active, the publisher can submit locally qualified candidates to a separate [AI review](../next-js/docs/slip-ai.md). Grouped requests use a server credential, country-scoped snapshot digest, ledger reservation and time limit. Shadow compares local and assisted searches on identical pre-claim inputs. Only local proposals can enter booking in shadow. Private paired snapshots support [retrospective grading](../next-js/scripts/slip-ai-study.mjs). Settings and budget are checked again inside the reservation and append locks. Approved assistance can add candidates and break ties within the local search. The ordinary booking and publication checks still apply. Missing credentials, oversized groups, stale revisions and unresolved responses keep the generator local.

### 31 December recovery

The [incident record](../next-js/docs/daily-slip-publications.md#31-december-discovery-recovery) distinguishes the scheduled warm-up from the 33 accepted forecast records. The 2.00 floor, settlement checks and risk policies remain unchanged. No forced publication is allowed. One-time Uganda retries stop following a successful publication and expire at the end of 31 December.

## Current source and earlier releases

Goal Hint publishes verified slips for five odds bands. The [football worker](server-management-and-worker-optimization.md#pre-match-batch) prepares fixtures, forecasts, prices and a private pool of candidate legs. The publisher checks the pool, searches combinations, reserves the picks and verifies each booking before publication. Both scheduled generation and Auto Build apply the [shared risk policy](risk-management.md). A slip stays pending until every leg resolves.

On 30 December 2026 production advanced from `b1cfd353` to paired release `1a18941a`. Context enforcement, regional quotes and the worker settings reader are active. AI remains disabled. Staging has no scheduled publisher. [Release evidence](deployment-and-version-control.md#30-december-contextual-risk-and-worker-settings-release) · [Runbook](../next-js/docs/daily-slip-publications.md)

## Purpose and scope

**Slips** at `/en/slips` combines Goal Hint publications with [Tipster slips](tipster-slips.md). This page covers the automatic Goal Hint source. **Builder** at `/en/builder` generates slips on request. The former `/en/best-slips` URL redirects permanently and retains its query. [Archive route](../next-js/src/app/_components/best-slips-route.tsx), [Redirects](../next-js/next.config.ts), [Slip Builder](slip-builder.md), [Worker operations](server-management-and-worker-optimization.md).

The collection at `https://goalhint.com/en/slips` uses `Slips — Daily football prediction slips | Goal Hint` for its browser, Open Graph and Twitter titles. [Collection metadata](../next-js/docs/seo-discovery.md#canonical-pages-and-metadata).

The daily batch uses a **version 5 plan** to identify the accepted run and the sealed chunks of target-specific candidate legs. New archived slips use a version 6 publication parent and a version 3 append record. The append field **`scheduledVersion: 4`** identifies the eligibility rules. **Version 2 availability** identifies the bookmaker mapping. These versions govern different records. [Plan reader](../next-js/src/server/slips/staged-best-slip-plan.ts) · [Archive writer](../next-js/src/server/slips/published-slips.ts) · [Availability mapping](../next-js/src/domain/bookmaker-availability.ts)

## Generation and eligibility

The [publication clock](../next-js/src/domain/best-slip-publication-hour.ts) uses Africa/Kampala. The ordinary window runs **from 00:00 inclusive until 02:30 exclusive** for kickoffs **from 03:00 inclusive until 03:00 the following day exclusive**. Restarts, reservations, recovery and the final database check respect the deadline. Late verified publication was separately allowed through civil midnight on 27, 28, 29 and 31 December 2026. On 31 December the Uganda recovery worker uses the original forecast batch and the current default target. It separates discovery, read-only preview and verified append. The ordinary timetable is unchanged. A dated forecast exception skips slip planning.

### From preparation to the first pool

1. During ordinary preparation with regional pricing active, or in its final 30 minutes with that switch off, the [worker](../next-js/src/server/live/live-runtime.ts) can spend up to 40 seconds per round searching unchecked fixtures from the committed run. It reads up to 100 per target, prioritizes those with odds and searches in groups of up to 20. This can populate availability before forecasts finish. It cannot book a slip.
2. After successful preparation, the [process stage](../next-js/src/server/live/pre-match-batch-runtime.ts) starts the first pool when **at least one fixture is ready or all jobs are terminal**. A ready fixture has a successful linked job, the matching active cycle, a prediction from the current run and an unchanged kickoff. A missing API price does not block this count. Terminal jobs include failures and expirations. This count alone cannot establish that an exact leg qualifies.
3. [Full discovery](../next-js/src/server/slips/automatic-cohort.ts) checks all 62 canonical outcomes for eligible linked forecasts, including fixtures without a source price. It prioritizes unchecked fixtures and missing candidate markets. A delayed visible forecast can supply discovery keys. Selection requires a current forecast.
4. The worker seals the initial pool in `AutomaticPlanChunk` rows of up to 200 selections and 4 MiB each. The `StagedBestSlipPlan` binds the ordered chunk IDs to the run, process job and time window. The [publisher](../next-js/src/server/slips/staged-best-slip-plan.ts) requires a successful process receipt and checks the seals, target, occurrence and quote clocks. Older plan formats remain readable for investigation.
5. With unused capacity, incomplete coverage can trigger fresh discovery on the **same run**, even after partial publication. A search limit can trigger a larger search. A discovery pass has at most 45 seconds and reserves time for booking. With 30 seconds or less remaining, discovery uses stored support only. A completed pass can finish with an empty band. The publisher never fetches API-Football prices.

### Which outcomes can become legs

The [automatic cohort](../next-js/src/server/slips/automatic-cohort.ts) requires permitted odds use, configured competition scope, a scheduled fixture, an open current cycle, a current accepted Local Engine forecast and at least 30 minutes to kickoff. Each candidate needs its own eligible market binding, a raw probability of at least 80%, a passing [risk assessment](risk-management.md#how-a-pick-qualifies) and verified target evidence. With regional pricing enabled, the exact target price supplies the slip odds. A reference offer or priced official decision is optional. The former dual-source path remains available with regional pricing off. The [commit check](../next-js/src/server/slips/best-slip-recommendations.ts) rechecks the applicable evidence.

Versions 2 and 3 use the [provider catalogue](https://api.managebetcodes.app/v1/markets) key `football:full:goals:btts:any` for Both Teams to Score. The previous generic Yes/No key identifies a substitute scorer. Only the active version qualifies new bookings. The [availability store](../next-js/src/server/slips/availability-store.ts) scopes results by day, verified target, fixture, kickoff, mapping version and canonical market/pick. Positive and explicit negative findings last to kickoff. Missing or ambiguous events, incomplete markets, timeouts and inconclusive responses remain unverified. A five-minute lease combines concurrent work and fences late responses. An unverified row can be replaced after five minutes on a later eligible discovery pass. Only positive findings supply the native IDs and frozen target odds. Missing evidence excludes that pick.

The [provider client](../next-js/src/server/slips/automatic-provider.ts) checks the account, daily and monthly credit ledgers, remaining search allowance and rate limits. `GOAL_HINT_BOOKING_DAILY_CREDITS` and `GOAL_HINT_BOOKING_MONTHLY_CREDITS` both default to zero, which blocks paid work. Search admission also preserves `GOAL_HINT_BOOKING_RESERVE_CREDITS` (default two) for booking. These limits are separate from the API-Football request quota. [Configuration](../next-js/src/server/config/runtime-policy.ts)

## Combination search and publication

BetPawa searches use one team name without a remote league filter. After a complete search finds no exact event, a bounded second search can use a reviewed alias or the other team. Other providers start with the team pair. Within the date search, discovery and booking compare the ordered teams using punctuation, accent and club-name normalization and reviewed aliases. Version 3 requires a matching competition and explicit kickoff at the same instant. API reference odds may differ. The market, period, side, line and outcome must match. Source kickoff and eligibility checks still apply. Ambiguous events stay unverified. Each matched bookable event with missing markets can receive a filtered lookup within budget. Only remaining priority picks use resolution. Direct bookings accept structured bookmaker targets and exact event IDs with canonical outcomes. New strict bookings and readbacks must match the intended leg prices and total. Older proposals retain their original rules. Uncertain bookings remain pending with their sealed proposals. Confirmed failures retain their proposals and release claims. [Event and outcome matching](../next-js/src/server/slips/bookmaker-discovery.ts).

Admin assigns one active default per country. The [target reader](../next-js/src/server/slips/bookmaker-targets.ts) joins the enabled default to an active bookmaker and an active regional verification with a positive leg limit. The provider must support search, markets and booking for the region. Uganda uses the global provider key `betpawa` and publishes under country scope UG after exact regional verification. The schema migration inserts the global bookmaker registry row only when the provider key is absent, allowing the seeded Uganda default to resolve while preserving an operator-synchronized record. Matches and Builder read the cache without paid requests.

1. The five editable [bands](../next-js/src/domain/worker-settings.ts) default to `[2, 5)`, `[5, 10)`, `[10, 20)`, `[20, 50]` and `(50, ∞)`. The earlier classifier includes 50 in the final range. Classification uses exact products before display rounding. The first and final storage IDs remain `1.5-5` and `50-100`. Historical `100-200` fixtures and combinations count toward the final band.
2. Each selection needs at least 80% forecast win probability. For historical `scheduledVersion` values, the reader retains the 75% floor for version 2 and 85% for version 3. The selector uses one bookmaker and at most one outcome from each fixture in a slip. Across slips the same canonical outcome cannot recur in a band for the day and scope. Adjacent-day checks protect rescheduled fixtures. The source implementation limits new automatic publications to five per public band per day, counting both historical storage families for Above 50. Existing publications above the limit remain readable. [Selector](../next-js/src/domain/best-slips.ts).
   Claims fingerprint fixture ID, canonical market and selection, and kickoff. The database scopes uniqueness by day, country and band. The reservation lock checks global overlap, adjacent days, legacy sealed legs and both Above 50 storage IDs. Unreadable legacy evidence fails closed. Revisions, slot, price and new default choices cannot bypass existing claims. Each exact combination also keeps its existing publication identity.
3. The [automatic selector](../next-js/src/domain/automatic-slip-selector.ts) enforces the individual and cumulative limits. Repeated fixtures, teams, competitions and target event IDs are excluded within a slip. Across all bands and targets the daily fixture limit defaults to three appearances, counting claims already held. The [shared ranking](risk-management.md#how-a-slip-qualifies) compares conservative probability products, mean confidence, leg count and preferred legs before the selector's remaining tie-breakers. The displayed average uses raw leg probabilities.
   The [initial search](../next-js/src/domain/slip-risk-search.ts) groups candidates by competition, retaining up to 96 paths per leg count across different price and probability combinations. It stops after 150,000 work units or earlier on interruption. The [publisher](../next-js/src/server/slips/automatic-publication.ts) normally allows 15,000 traversal nodes per slip, increasing to 60,000 on a search retry. Up to eight alternative allocations can fill more places if no existing rank becomes weaker under the shared comparator. A limited search can miss a feasible combination.
4. The [history reader](../next-js/src/server/slips/best-slip-history.ts) can compare different profiles tied on probability and confidence using competition, outcome, line, side, probability and price range. The current automatic selector does not use that history adjustment.
5. Claims and a sealed proposal precede strict booking. The writer requires a verified code with the exact target, event and outcome keys and all intended sections present. Version 3 or a settings snapshot disallows price changes. Earlier proposals without either keep the original price movement policy. Commit rechecks forecast, quote, rights, scope, claims and cutoff. It links the code with the immutable snapshot and shared day rank in one transaction. [Booking](../next-js/src/server/slips/automatic-booking.ts), [archive](../next-js/src/server/slips/published-slips.ts).
6. Each band reads its own claims and shares the daily capacity across targets. Pending outcomes retain their claims and capacity. The publisher gives reconciliation up to 15 seconds per pending attempt (bounded by the remaining deadline) and can continue with unrelated picks that fit the remaining capacity. Five consecutive booking failures stop the affected target and band for that pass. The recovery preview reads the original seal and reservations locally. Apply can reconcile failed or pending operations by idempotency key and verifies the original receipt and native selections before publishing. [Recovery](../next-js/src/server/slips/recover-best-slips.ts), [run evidence and limitations](../next-js/docs/daily-slip-publications.md#28-december-run-investigation).

The [reservation transaction](../next-js/src/server/slips/automatic-booking.ts) reads the current policy and counts other claims for each fixture across the day. The [append transaction](../next-js/src/server/slips/published-slips.ts) assesses the proposed slip again, this time counting its own claims too. A stricter intervening policy can stop publication. Check the [audit kinds](risk-management.md#tracing-a-decision) and the stored append receipt separately.

Confirmed administrators can browse all country scopes and later add, update or remove booking codes on an automatic slip under the same code-management cutoff as other Goal Hint slips. The code list can differ from the original publication receipt. The published selection snapshot and its integrity seal remain unchanged. Other signed-in viewers retain their country restrictions, and guest cross-country previews remain locked. The feed rechecks access after reading and retries if the scope changes. [Release evidence](deployment-and-version-control.md#27-december-tipster-and-administrator-slip-controls)

## Browsing, access and outcomes

### Filters, order and layout

On phones, the archive uses the shared 12px vertical gap between slip cards. [Phone spacing](ui-implementation.md#phone-spacing).

Published slip legs, verified completed legs in locked previews, and branded exports use the same compact vocabulary for each original selection, such as **Double chance** with **X2**, **Match goals** with **U 3.5**, and **BTTS** with **Yes**. Desktop legs show one percentage beside each pick and place odds in their own column. Compact legs stack the teams under a header with weekday, full date, time and match status on the first row. Country and league occupy the next row with a hyphen between the names. Each team row shows an available score on the right. The prediction row groups the market, available method, pick and probability, with the original leg odds at its right edge when available. Locked previews render eligible completed legs with the shared match card. The archive retains the sealed selection, revision, line and odds. New featured legs record the forecast's confidence when supplied. Cards show that optional value beside the saved probability at both widths. [Market display](markets-and-display.md#slip-cards-on-desktop-and-mobile), [Preview and full card](../next-js/src/components/slips/best-slip-card.tsx), [Featured selections](../next-js/src/server/slips/best-slip-recommendations.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

Slip headers show the earliest included match kickoff using the existing EAT date and time format. In the current source, header actions use the same shared embedded height at fine and coarse pointer sizes, with outlines that follow their text or icon color. Tipster list and detail reads expose that single timestamp even for locked slips. Tipster owners can copy an accessible slip using the existing bookmaker dialog. The options request verifies ownership before returning the country-scoped catalogue, and the slip detail is read again before export. The same administrator access remains available.

The unified feed keeps the six outcome summary cards above one row with search and Filters. For every viewer, Won and Lost use won plus lost as their denominator; Pending, Void and Cancelled use the full filtered total. Zero denominators display zero. The advanced filter dialog retains draft, Apply, Reset and responsive maximize behavior. The shared date window, sort order and Slip odds checkboxes are in this dialog. All odds bands is the default; one or more of the five exact ranges can be selected. [Combined feed controls](../next-js/src/components/slips/tipster-slips.tsx), [filter dialog](../next-js/src/components/slips/tipster-feed-filters.tsx), [summary](../next-js/src/components/performance/performance-summary.tsx), [odds bands](../next-js/src/domain/best-slip-odds-bands.ts).

The unified feed uses [the Matches kickoff day](../next-js/src/domain/slip-filter-window.ts) for Today. The earliest kickoff must be at or after 03:00 Kampala and before the next 03:00. Both sources, counts and pagination share that interval. After midnight the day stays fixed until 03:00. A timer and resume checks replace stale requests and reset pagination at handoff. Explicit intervals stay fixed. Custom date-and-time bounds are converted once to inclusive-start, exclusive-end instants and applied before source counts and pagination. Date-only and legacy period links remain readable; the legacy upcoming archive retains its previous-day fallback when no current publication exists. Explicit ranges select the earliest known kickoff, independently of leg order. Original band identifiers and ranks still resolve historic slip links. Direct `GET /api/best-slips` requests without `status` default to All for every period. [Query rules](../next-js/src/domain/best-slips-query.ts), [archive reader](../next-js/src/server/slips/published-slips.ts), [combined feed](../next-js/src/components/slips/tipster-slips.tsx).

For the legacy Today period, the [publication reader](../next-js/src/server/slips/published-slips.ts) retains individual candidate IDs from older publications. It checks append times and final evidence on the original cycles in the same database snapshot as the list. One unresolved slip can keep its publication in scope without requiring forecast reads for every settled slip alongside it. The existing snapshot checks and aggregate settlement rules determine which candidates appear in the summary and list.

The combined list orders statuses as In progress, Upcoming, Won, Lost for active subscribers, and Won, In progress, Upcoming, Lost for non-subscribers and guests. A settled slip result takes precedence. A pending slip is In progress when any original leg is live, played to a final status or abandoned, including when its other legs remain scheduled. Pending slips without a started leg use the Upcoming position when a scheduled fixture remains. In the default All status view, a pending slip is omitted only when at least one leg is settled and every outstanding leg is postponed or delayed; the Pending filter includes it, and its actual status stays Pending. Void and cancelled results follow Lost. Tipster cards use their rating and win rate within each status group; Goal Hint cards share the Goal Hint archive performance for the selected cohort. An elapsed kickoff alone never establishes play. The Goal Hint endpoint preserves original publication ranks and stable day/rank links. [Slip kickoff ordering](../next-js/src/domain/slip-kickoff-order.ts), [Archive pagination](../next-js/src/server/slips/published-slips.ts), [Combined sorting](../next-js/src/components/slips/tipster-slips.tsx).

The shared filter dialog places sort and slip status above the date window and edits multiple Slip odds bands, Tipster identity and performance, price, odds, match count, probability, location, access and searchable multiple-bookmaker criteria in visible titled sections. The country, league and bookmaker pickers use their own Reset, Cancel and Apply draft actions; applying a picker updates only the enclosing filter draft. Location options combine accessible Tipster selections with fixture locations from the visible Goal Hint archive scope before location filtering. **Reset Filters** restores the 03:00–02:59 kickoff window, the 1 November 2026 00:00 Kampala Tipster registration cutoff, All status and tipster rank, and All odds bands; **Apply** validates the selected values. Date and odds-band changes start both source reads from the first page. Source statistics cover each filtered cohort before status selection and pagination. Settled Tipster slips are freely accessible, while unsettled paid selections retain existing access checks. Goal Hint bookmaker-code membership is filtered only for viewers with full access; other viewers receive an empty Goal Hint cohort instead of protected membership. [Tipster filters](../next-js/src/components/slips/tipster-feed-filters.tsx), [Archive queries](../next-js/src/domain/best-slips-query.ts), [Archive statistics](../next-js/src/server/slips/published-slips.ts).

Filters opens full-screen on phones. On larger screens, Maximize and Restore use the same draft as the centered dialog. [Shared dialog behavior](ui-implementation.md).

The legacy Goal Hint Today period rolls over at Kampala midnight. It includes all slips created on that civil day and earlier not-started, in-progress and unresolved slips. Older slips leave on settlement. The publication schedule and public day/rank identity stay unchanged. Date-only ranges include slips whose first kickoff is from midnight on the first Kampala date up to midnight after the last date. A quiet refresh applies the rollover and preserves a visible anchor when available. Load More continues from the archive cursor in batches of up to 20.

### Unified Slips feed

The current source route presents Goal Hint publications and member Tipster publications in one first-kickoff feed at `/en/slips`. The source tabs have been removed. Older `source=goalhint`, `source=goal` and `source=tipster` links still open this feed; Tipster `slip` and `tipster` links retain their target. Goal Hint publications use the Tipster slip card template and show **Goal Hint** as their tipster. The five Goal Hint odds bands remain selectable: 2–5, 5–10, 10–20, 20–50 and Above 50. Their inclusive lower and exclusive upper bounds, persisted publication bands, publisher configuration and stable day/rank links are unchanged. Legacy period and date-only links remain readable; the dialog edits a continuous local date-and-time range. Result, odds band, probability, match count, Tipster search, sorting and validated Tipster filters remain available in the combined controls. Each source continues to use its existing endpoint and server-side access projection; combining cards does not grant Goal Hint picks or paid Tipster selections. [Combined route](../next-js/src/app/_components/best-slips-route.tsx), [feed component](../next-js/src/components/slips/tipster-slips.tsx), [Goal Hint browse bands](../next-js/src/domain/best-slip-odds-bands.ts), [Tipster access projection](../next-js/src/server/tipsters/tipster-service.ts), [Tipster implementation limits](tipster-slips.md).

The default status order is **In progress → Upcoming → Won → Lost** for active subscribers and **Won → In progress → Upcoming → Lost** for non-subscribers and guests. A pending slip uses the In progress position when any original fixture is live, played to a final status or abandoned; a scheduled fixture alone uses Upcoming. Void and cancelled settlements follow Lost. Within each category, cards sort by tipster rating and then win rate; other selected sort options apply inside the status category. Tipster ratings retain their rolling 30-day sample. Goal Hint uses the selected Goal Hint archive cohort's settled record for its rating and win rate. Load More continues both source feeds and reorders the combined cards after each source page arrives. [Status ranking](../next-js/src/components/slips/tipster-slips.tsx), [Tipster feed ordering](../next-js/src/server/tipsters/tipster-service.ts).

### Refresh and feedback

The unified client feed makes uncached same-origin reads from `/api/tipster-slips` and `/api/best-slips` for the applied date, result and archive band. It merges the returned cards and applies the shared status and tipster ranking order. **Load More** requests the next Tipster cursor page and next Goal Hint page when available, then merges both into the list. A 60-second quiet refresh re-reads the currently loaded depth and preserves the visible query and cards during transient failures. Entitled Goal Hint slips also retain the protected live match observation refresh used by the archive card. Foreground reads and appends mark the list busy and use the shared progress indicator; an inline retry is available after a failed read. [Combined feed](../next-js/src/components/slips/tipster-slips.tsx), [Navigation progress](../next-js/src/components/navigation/navigation-progress.tsx).

The API establishes a repeatable-read archive snapshot before sampling database time. It allows up to five seconds to acquire a connection and 30 seconds for the read, then rechecks viewer access before projection. Invalid criteria return HTTP 400. Archive or access-check failures return HTTP 503. [Archive read](../next-js/src/server/slips/published-slips.ts), [HTTP status handling](../next-js/src/server/slips/best-slips-http.ts).

Fixture, cycle and result states come from the current snapshot. Archived goal evidence can reuse up to 1,024 compact projections per process within an 8 MiB serialized budget. Reads recheck the row, body seal, revision, fixture, cycle, timestamp, rule version and content hash. A changed seal loads the original body and recalculates its projection. Request timings distinguish archive headers, rows and forecast evidence. [Archive evidence](../next-js/src/server/slips/slip-archive-revisions.ts), [Goal evidence cache](../next-js/src/server/slips/slip-goal-forecast.ts), [Request timing](../next-js/src/server/http/request-timing.ts).

Full-access desktop and mobile browsing also refresh the visible slips' original-selection states in one batched `POST /api/slips/match-states`, normally every 20 seconds. The shared observation state updates status, score and clock for each selected fixture and keeps the published picks, odds and disclosure controls in place. The compact list uses the states from the browse response. The desktop status badge can display observed added time and paused phases. The batched loop pauses when hidden or offline, backs off after transient failures and stops on access withdrawal. [Slip list](../next-js/src/components/slips/best-slips.tsx), [Shared observations](../next-js/src/components/slips/slip-match-refresh.tsx), [Observation request rules](../next-js/src/domain/slip-match-refresh.ts), [Polling and backoff](../next-js/src/domain/slip-match-polling.ts), [Desktop fixture row](../next-js/src/components/slips/desktop-slip/desktop-slip-row.tsx).

### Access, settlement and sharing

The [Goal Hint outcome function](../next-js/src/domain/slip-outcome.ts) waits for every original leg. A missing or pending result keeps the slip pending even if another leg has already lost. Once complete, any incorrect pick makes it **Lost**. Otherwise any void leg makes it **Void**, and all correct makes it **Won**. The [status projection](../next-js/src/domain/slip-status.ts) can display **Cancelled** when every leg was cancelled and void. [Tipster slips](tipster-slips.md#discovery-privacy-and-settlement) handle mixed correct and void legs differently.

Public summaries include total odds, arithmetic average leg probability and any originally stored joint estimate. Guests can see safe fixture previews and verified completed legs. Copy controls use the visible fixture names and competition details. A losing leg alone cannot unlock unfinished selections. The reader applies current access before returning them. A 401 or 403 on browse or observation refresh clears private selections and triggers an access recheck. Live play, elapsed kickoff, schedule changes and trusted early-play evidence can make a slip unavailable for placement. Settlement uses the original cycle and revision. The original total remains the archived price. [Access projection](../next-js/src/server/slips/slip-preview.ts) · [Forecast and results](../next-js/src/server/slips/slip-forecast.ts) · [Subscriptions](subscriptions.md)

Public links use `/en/slips/{day}/{rank}`. Previously issued `/en/best-slips/{day}/{rank}` links redirect to the same day and rank at the new URL. The route validates the reporting date and public rank, reads the audited original publication and rechecks access and completion. All viewers can share the canonical link. The recipient opens the focused, expanded Goal Hint card and can return to the combined Slips feed, subject to fresh access checks. Both sources offer the native share sheet, then WhatsApp, Telegram, Facebook and Copy link when unavailable. Cancelling closes the sheet quietly. Clipboard failure exposes the URL for manual copying. Builder and saved snapshot exports retain their separate image workflow. [Public rank route](../next-js/src/app/_components/public-best-slip-route.tsx), [Publication reader](../next-js/src/server/slips/published-slips.ts), [Share handler](../next-js/src/server/slips/shared-slips-http.ts), [Slip sharing](../next-js/docs/slip-sharing.md).

## Verification and limits

The dated records below describe the rules and observations at each release.
Use [Generation and eligibility](#generation-and-eligibility) for the current worker.

### 28 December missed window and late publication

On 28 December the production preparation succeeded, but processing expired at 02:30. A later read found all 110 forecast jobs finished successfully by 01:47:05; 98 produced accepted forecasts and 12 abstained with `no-valid-family`. At inspection 72 fixtures had attached stored prices, and 71 satisfied the complete readiness check. The prior all-fixture gate therefore could not open. The 02:36 audit incorrectly reported `no-qualifying`: older parent-day results for the 28th overrode the actual deadline. The source audit now requires the parent result day to match and preserves a deadline over band summaries; a read-only replay of the production log reports `deadline`. The price and readiness counts are a post-cutoff snapshot, not a reconstruction of the exact cutoff state.

At the owner's request, release `7d817712` permitted a one-day late verified Uganda publication on 28 December until Kampala midnight. A date-specific worker can perform bookmaker discovery within existing credit limits, preview saved supported selections, then book and publish through the ordinary verification path. The ordinary daily cutoff is unchanged. The first discovery returned 12 eligible selections across two fixtures whose best odds product was 1.525, below the minimum band of 2.00. A subsequent provider comparison identified four exact kickoff and competition matches with differing team names. Release `c6bca226` added those reviewed aliases while retaining strict event checks. Discovery then found 43 eligible selections; the worker verified and published six slips in the 2–5 band at 03:31 Kampala. A read-only audit found six published bookings with verification timestamps and stored codes, 30 distinct band claims, no repeated fixture within a slip, and at least 448 minutes of kickoff lead. At 03:31 the dated provider ledger recorded 16.74 credits. The original pool had no qualifying combination in higher bands. [Late publication](../next-js/docs/daily-slip-publications.md#28-december-late-publication).

### 27 December kickoff-window publisher update

Publisher commit `aa4847969414ff89b3a9305cf383645f077f7562` is active in
production with football release `af805963695cb3254a3309368b19c949ef6c9267`.
Its production crontab invokes the publisher once daily at 23:00 UTC (02:00
Kampala); the daily-window preparation remains at 22:45 UTC and the archive
audit at 23:36 UTC. Staging has no hosted publisher runtime. The focused local
automatic-booking and ranking suites passed 38 tests; the publication suite
passed 129 tests with two MySQL-only tests skipped because no MySQL server
binary was configured. TypeScript and touched-file ESLint passed.

At the owner's request, the 27 December Kampala archive was cleared: 23
published slips, their publication records and 50 related automatic booking
rows were removed. Discovery evidence and usage history were retained, and all
five no-delete triggers were restored. The 02:21 Kampala regeneration attempt
failed closed because its exact 23:00 UTC odds refresh had expired. The window
then closed at 02:30 with zero publications for the date. The temporary daily
credit cap of 160 was restored to 80; the monthly cap remains 2,400 and reserve
20. Historical provider usage is not reversed by deleting publications.

### Overnight generation regression checks

The [current risk tests](../next-js/tests/selection-risk.test.mjs) cover missing evidence, cumulative loss, repeated identities and a viable cross-competition combination. [Batch tests](../next-js/tests/pre-match-batch.test.mjs) cover early discovery and starting with a partial pool. [Publisher tests](../next-js/tests/automatic-slip-plan.test.mjs) cover retries after partial publication. [Archive tests](../next-js/tests/best-slips-browse.test.mjs) check that losing and live legs together stay pending and private.

The following synthetic cases exercise earlier selectors. Their counts and long slips predate the current risk and capacity limits.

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

### 27 December late publication

The owner-authorized one-off [worker](../next-js/src/workers/exceptional-slips.ts) reads stored BetPawa Uganda support and never performs discovery. It uses the normal verified booking and append path, independent per-band pick claims, distinct fixtures per slip, kickoff ordering and the 30-minute lead. The dated publication allowance ends at civil midnight. The scheduled generation window remains unchanged. The process may use the approved 300-credit daily ceiling for this date; the monthly ceiling remains 2,400 and the persisted daily setting remains 80. Actual publication depends on valid stored evidence, available credits and successful booking verification.

The 27 December exception published 20 verified BetPawa Uganda slips before
the approved 160-credit ceiling was reached. The database audit found 17 in
2–5 and three in 5–10, with no duplicate fixtures or band picks. Usage was
158.26 credits. The later source removes the 60-minute search limit at the
owner's request. It searches the remaining reporting day in kickoff order
and widens only as far as the next qualifying combination requires. Further
publication needs sufficient booking credits.

The subsequent unrestricted run published 58 more slips across all five bands, for 78 total. Daily usage reached 274.26 credits under the approved 300 ceiling. A post-run preview found no further candidates within the bounded search. Published ranks remain immutable; four rank transitions differed from kickoff order across the two runs. The Uganda browse reader returned all 78 in kickoff order with zero inversions.

### 27 December stored-data replacement

The owner authorized a process-only ceiling of 500 daily credits for new
booking and verification, with the monthly ceiling unchanged at 2,400. The
[one-time replacement](../next-js/scripts/replace-stored-slips-20261227.mjs)
used stored forecasts, odds and BetPawa Uganda section support. It performed
no odds refresh or bookmaker discovery. Rejected bookings were excluded from
publication. All replacement codes were verified before the old archive was
backed up and replaced in a transaction. The five immutable-delete triggers
were restored afterward. The backup and plan are private on the production
host. This maintenance operation is restricted to the specified date and root.

The replacement removed 78 slips and published 74. Counts were 20 in 2–5,
20 in 5–10, 15 in 10–20, 11 in 20–50 and eight in Above 50. The Uganda
archive reader returned all 74 with zero band, fixture, pick or kickoff-order
errors. Daily usage reached 422.26 credits. The persisted daily ceiling was
80 at the time of that run. These historical counts predate the five-slip limit.

The 27 December selector used higher odds for probability ties. The [current search](#combination-search-and-publication) compares the conservative probability product and mean confidence first. The original archive retains its publication rules.

### Production booking budget

On 27 December 2026, the owner raised the persisted production daily ceiling
from 80 to 300 credits. The monthly ceiling remains 2,400 and the discovery
reserve remains 20. The active publisher policy and private production profile
were verified after the change. The staging daily setting was also set to 300,
with provider jobs disabled.

The ceiling is a maximum. Booking costs two credits per code and a text
readback costs one when needed. Discovery can also consume credits. One hundred
verified codes therefore require at least 200 credits, with additional headroom
for discovery and readbacks. A 2,400-credit monthly ceiling averages 80 per day
over 30 days. The publisher stops when either ceiling is reached. No provider
calls were made to verify this configuration change.

### Signed-out slip browsing

Guest browsing includes country-scoped Goal Hint cards. The archive reader
permits this wider scope only for a guest preview, and the response projection
locks every selection on those cards, including settled selections. A fresh
access check repeats the read if the viewer changes during the request.
Signed-in viewers retain their country and entitlement rules. Booking codes
and exports remain separately authorized. [Browse reader](../next-js/src/server/slips/best-slips-browse.ts),
[response projection](../next-js/src/server/slips/slip-preview.ts),
[access tests](../next-js/tests/best-slips-access.test.mjs).

## Shared selector update and 16 December run incident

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
