# Slip Builder

## Optional automatic selection rules

[Auto Build](../next-js/src/server/slips/public-slips.ts) generates combinations from stored evidence. It never starts a bookmaker search or a paid booking. It does not reserve picks or consume scheduled publication capacity. Saving a private slip and requesting a code are separate actions.

| Pricing mode | How the server obtains a candidate price |
| --- | --- |
| Regional pricing on | The server forces `availability: supported` for Auto Build even if the form shows All. The [cohort reader](../next-js/src/server/slips/slip-cohort.ts) can use the exact, unexpired default quote without a source odds row. No verified country default or no matching supported price means no eligible regional price |
| Regional pricing off, Supported | Start with a verified source offer. Match the same canonical outcome in the default's stored availability and substitute the target price before checking bounds |
| Regional pricing off, other states | Use the source price. All leaves availability unrestricted. Unsupported and Unverified filter on the stored state, treating missing evidence as unverified |

The [manual picker](#manual-tipster-build) follows the selected availability state. Neither the regional pricing switch nor the [shared risk policy](risk-management.md#which-probability-limit-applies) converts manual choices into automatic recommendations. [Bookmaker discovery](automatic-slips.md#bookmaker-discovery) · [Country price handling](odds-and-market-updates.md#optional-country-pricing)

Manual Build retries one transient failure while loading its first fixture page. A persistent failure keeps the existing Retry action. The isolated browser regression check aborts the first request and verifies recovery and error clearing in [the retry verifier](../next-js/scripts/verify-manual-builder-initial-retry-browser.mjs). A successful catalogue identity link with no supported quote can add fixture coverage but does not make that fixture price-eligible.

Manual Build places the draft above search on phones and beside the independently
scrollable fixture list on desktop. Search fills the space beside an accessible
Filters icon on phones. A plus on the competition line opens the picker. On a
selected fixture the same space holds Change pick and Remove. The tinted card
and the draft use the same selection keyed by fixture. Cancel keeps the prior pick.

Collapsing the draft hides its contents and footer while keeping match count,
total odds and saved status. Expanding restores the numbered selections, with
Change pick and Remove below Upcoming. Desktop groups multiple picks by kickoff.
The privacy label and lock follow the private role. Screen readers retain the
full explanation. The desktop publishing footer keeps Tipster ID and count,
price and booking codes, then Save and Publish in three rows.

Manual Build and each eligible Auto Build result share a slip footer showing the
Tipster ID and daily publication count on one row, followed by price,
**Booking codes**, **Save** and **Publish**. Manual Build uses the three-row
desktop layout described above. Auto Build keeps its aligned row when the panel
is wide and compact grid in narrower panels. On smaller screens both keep the
existing wrapping layout. The footer retains code editing, price
validation and publication review. The shared footer omits the selection/total-odds
line and the free-price hint and uses less padding. Its button opens the existing
booking-code editor. This UI refinement is deployed. Signed-out Builder and Slips routes passed
responsive checks at 1440x900 and 390x844 in light and dark themes; authenticated
member and administrator workflows were not directly exercised.

[Auto Build](#build-flow-and-result-handling) applies the [owner's risk policy](risk-management.md) to generated selections, including builds with individually chosen market outcomes. [Manual Build](#manual-tipster-build) lets the member choose each leg under separate picker and draft rules. Selecting a market manually within Auto Build still runs the automatic checks.

## Purpose and scope

**Builder** at `/en/builder` generates transient slips on request from stored forecasts and eligible bookmaker offers. An initial visit opens the standard criteria. Match reuse applies within the returned set, so later builds and automatic publications can still use the same fixture. **Slips** at `/en/slips` opens the separate publication archive. [Builder route](../next-js/src/app/_components/slips-route.tsx), [Automatic slips](automatic-slips.md), [Shared interface](ui-implementation.md), [Worker operations](server-management-and-worker-optimization.md).

Registered members can use Manual Build under the existing Builder entitlement rules. Tipsters and authorized administrators save drafts in the Tipster store; regular members save account-owned private slips. First access by an authorized administrator creates or activates the existing Tipster application, profile and public ID automatically; no separate Tipster application is needed. Admins inherit all Tipster privileges and can manage other users' slips through the existing admin workflows. A confirmed member can still use private Builder controls during a temporary access lookup failure; Builder retries the lookup and only restores publishing controls after the server confirms Tipster or administrator access. The server rechecks account ownership or administrator authorization for each operation. Existing price and daily publication limits still apply, as do verified payout details for payout requests. [Tipster access](tipster-slips.md#manual-publication), [administrator allowlist](../next-js/src/server/members/member-admin.ts).

Regular registered members without an approved Tipster profile can use Auto Build and Manual Build under the existing Builder entitlement rules. They can save generated combinations as owner-only private slips, reopen and edit them in Manual Build, manage booking codes and delete them from Account → My private slips. `GET /api/account/private-slips?id={id}` and all updates require the current owner account. The private API rejects publication and sale; private slips do not enter the Tipster publication or purchase feed. Tipsters can share, publish and sell only their own slips. Administrators retain all Tipster privileges and existing cross-account admin controls. [Private slip access](tipster-slips.md#private-member-slips), [private slip API](../next-js/src/server/tipsters/tipster-http.ts).

**Copy Slip** is available to administrators in Auto Build, Manual Build, `/en/slips` cards and saved private slips. The shared control checks the confirmed administrator session, and the `purpose=slip-copy` bookmaker-options endpoint also checks the current administrator allowlist. The control rechecks that endpoint before copying. The dialog lists enabled database-backed ManageBetCodes configurations that support booking creation and are global or match the administrator's ISO country. It shows the shared bookmaker logo, defaults to BetPawa when available, and copies exact fixture, country, league, kickoff, market and selection fields into prompt JSON. Reference odds are included; fixture IDs and a separate line field are omitted. This restricts the product action and endpoint; it does not revoke access to slip information otherwise available to a viewer. [Shared dialog](../next-js/src/components/slips/slip-ai-editor-copy-button.tsx), [JSON prompt](../next-js/src/domain/manage-bet-codes-ai-editor.ts), [bookmaker catalog](../next-js/src/server/slips/manage-bet-codes.ts).

Both Builder modes use the shared [administrator-only generation service](../next-js/src/server/tipsters/tipster-service.ts). Manual entry and Paste retain the original ownership, edit and cutoff checks. Generation requires an exact supported and priced leg for every selection and a verified full code on load-back. No member wallet debit or partial confirmation applies. Regional catalogue access is limited to approved viewer scope. A source price alone cannot establish target support. Bookmaker-only fixtures with unresolved status and grading cannot supply verified automatic selections.

Ordinary forecasts can enter Builder as soon as they are visible and eligible. A [dated forecast exception](../next-js/src/server/matches/forecast-embargo.ts) stays private until its release time and a valid successful process receipt. The [staged publisher](../next-js/src/server/slips/staged-best-slip-plan.ts) plans slips for ordinary daily batches only.

## Inputs and validation

The settings summary shows the applied slip count, total and individual odds, matches per slip, pick probability, match reuse, kickoff window and markets. Desktop places **Filters** and Build or Unlock beside it. Narrow screens place the actions below. Each outlined setting opens the same filter draft and focuses its corresponding control without building. The summary stays mounted during enhanced updates and long market values can wrap. [Criteria summary](../next-js/src/components/slips/slip-criteria-summary.tsx), [Settings layout](../next-js/src/components/slips/slip-builder-settings-styles.ts), [Form and list gutters](../next-js/src/components/slips/slip-styles.tsx).

**Filters** groups Total slips with the two Individual odds bounds, followed by Total odds, Matches per slip, probability, the kickoff window, bookmaker availability, reuse and Markets. The searchable Slips selector stages one availability status for the country default. It uses the stored default name and logo when available. Local Reset selects All, Cancel discards changes and Apply returns the status to the outer draft. The form and presets retain their previous availability values. **Apply Filters** validates the draft and updates the criteria summary for the next build. Ordinary edits can leave the previous generated slips visible. Reset stages the standard defaults and clears the selected preset. Applying that reset or a changed preset also clears the previous display. Cancel or Escape restores the values from before the dialog opened. Backdrop clicks leave the dialog open. [Builder controls](../next-js/src/components/slips/slip-builder.tsx), [shared dialog](../next-js/src/components/ui/criteria-dialog.tsx).

Filters and Markets fill the viewport on phones. Larger screens place Maximize or Restore beside Close for each open dialog. Resizing keeps the draft intact. [Shared dialog behavior](ui-implementation.md).

**Markets** uses the shared Matches catalogue, pinned search and goal-line layout. **More markets** is a static heading in Auto Build. Matching groups and disabled choices appear immediately. Each supported group defaults to **Automatic**. **All** selects every available outcome in a group. Selecting an individual outcome switches that group to manual. Automatic preserves the manual choices in the mounted draft. Home and away team goals can use separate modes. Search preserves choices outside its results. **Reset** stages Automatic for every supported group, **Cancel** discards the child draft, and **Apply** stages it for the parent **Apply Filters** action. [Market picker](../next-js/src/components/slips/slip-market-filter-fields.tsx), [Draft adapter](../next-js/src/domain/slip-market-filter-draft.ts), [Market dialog](../next-js/src/components/ui/market-filter-dialog.tsx).

Existing `picks.*` and `auto.team-goals` parameters retain their meaning in URLs and saved presets. A mixed Team goals preset restores each side's own Automatic or manual state and choices. Builds and named presets use the active criteria. Individual goal sides and exact lines remain distinct in saved configurations and generated selections. [Criteria parser](../next-js/src/domain/slip-builder.ts), [Configuration service](../next-js/src/server/slips/slip-configurations.ts), [Market identities](../next-js/src/domain/slip-markets.ts).

Enhanced numeric controls preserve typing, deletion and pasted drafts and report format, range and ordering errors. Apply, Build and preset writes validate canonical values. Before JavaScript attaches, the same GET form provides inline criteria and market checkboxes. A legacy/default form uses separate native date and time inputs in this view. Explicit date-time URLs keep combined endpoints and their zone. Hydration enables the filter dialogs and combined From/To controls. [Criteria fields](../next-js/src/components/slips/slip-criteria-fields.tsx), [numeric guards](../next-js/src/domain/slip-input-guards.ts), [Builder form](../next-js/src/components/slips/slip-builder.tsx).

| Filter | Default and rules |
| --- | --- |
| Kickoff | The Kampala reporting date with a displayed window of 00:00–23:59. The combined From and To controls use one continuous interval in the displayed time zone. The end minute is included, and equal endpoints select one minute. Legacy `dateFrom`/`dateTo` and `timeFrom`/`timeTo` URLs retain recurring daily filtering in Kampala. The window spans at most 31 calendar dates. An overnight slip requires a selected window that includes both dates. |
| Number of slips | 5 requested, with supplied counts from 1 through 100. A submitted blank count is invalid. The returned count can be smaller. |
| Total odds | 5.00–10.00 by default. The minimum field requires a value. With a supplied minimum, an omitted or blank maximum means Any. Inclusive bounds compare the exact product, with equal values specifying an exact target. |
| Individual odds | Minimum 1.01 with no default maximum. Odds-filter inputs accept up to two decimal places. Quotes can retain up to four, and displayed totals round half-up after comparison. |
| Pick probability | 50%–100% in Auto Build, defaulting to 80%–100%. [Generated criteria](../next-js/src/domain/slip-builder.ts) raise a lower legacy minimum to 50% and reject a maximum below the effective minimum. The bounds use each raw estimate. The owner policy also checks calibrated probability, conservative risk and evidence. |
| Whole-slip probability | The ordinary form leaves it unrestricted. Restrictive `totalProbMin` or `totalProbMax` requires a qualified joint model. The controls appear with an approved model or when a URL supplies those fields. |
| Matches per slip | One minimum and no user maximum by default. The lowest of the requested maximum, available distinct fixtures and policy maximum applies. The default policy allows ten legs. |
| Reuse Matches | Off by default, making fixtures disjoint across the returned set. On permits different combinations subject to the per-build repetition ceiling, three appearances per fixture by default. Neither option permits duplicate fixtures, teams or competitions within one slip. |
| Markets | Automatic starts with match result, double chance, match goals, BTTS, team goals and result/total 2.5. Team goals has separate home and away controls. An explicit list limits candidates to the selected outcomes. |

Match, home and away totals cover Over and Under at shared half-goal lines from 0.5 through 6.5. Personal Builder can use verified Result/Total Goals 2.5 offers for the six exact result and goal combinations. A qualifying leg needs its own current pre-match bookmaker quote, eligible forecast and settlement definition. Matching probabilities remain visible in Matches when their quote is absent. Double Chance/Total is present in the provider catalogue, and the reviewed production inventory contained no verified pre-match offers for that market. Builder shows those choices as unavailable. Existing presets, saved slips and historical settlement retain their original identities. [Criteria parser](../next-js/src/domain/slip-builder.ts), [Market definitions](../next-js/src/domain/slip-markets.ts), [Quote reader](../next-js/src/server/slips/price-read.ts).

## Build flow and result handling

Builder streams the selected criteria and shared progress indicator while the server checks access or completes a requested build. Navigation can prefetch the Builder shell without running the build. The initial toolbar is visible and its actions wait for verification. The server allows eight seconds for each access check. If that wait expires, **Try again** refreshes the same URL and criteria. A fresh post-build access check determines whether results can enter the HTML or the in-app navigation response. [Builder route](../next-js/src/app/_components/slips-route.tsx), [Shell prefetch](../next-js/src/components/navigation/responsive-navigation.tsx), [Builder controls](../next-js/src/components/slips/slip-builder.tsx).

1. **Build slips** submits a GET (generation writes risk audit evidence without saving a draft) to the Builder page with `build=1`. The enhanced control validates and serializes the form, then navigates to the canonical URL or refreshes the same URL for an identical repeat. A load without `build=1` opens criteria for editing. Malformed requests preserve recoverable inputs and skip the forecast and odds cohort read. During generation, the controls remain visible and pending content is marked busy. [Form and result state](../next-js/src/components/slips/slip-builder.tsx), [route validation](../next-js/src/app/_components/slips-route.tsx), [navigation feedback](ui-implementation.md).
2. Guests and restricted signed-in members can edit criteria. The shared unlock action opens Login for guests and opens Subscribe directly for restricted members. Confirmed access can return to Builder. Eligible signed-in members have build access with effective Paid Access Off. When global On or an individual override applies, the member needs an active issued period. Administrators can build in either mode. The route checks access before generation and rechecks it before returning picks. [Viewer access](../next-js/src/server/members/viewer-access.ts), [gated reads](../next-js/src/server/members/gated-reads.ts), [subscriptions](subscriptions.md).
3. If public odds are disabled, the service returns **Odds unavailable** before database initialization or consuming the shared Matches search allowance. Otherwise, it consumes the database-backed allowance and reads up to 500 fixtures in Live first order, which orders eligible upcoming groups by kickoff in a repeatable-read cohort. The query uses the configured competition scope, an open cycle and a scheduled fixture with a visible published forecast still before the five-minute publication deadline. Before the cohort limit, personal Builder checks for an available forecast in a requested base market or at a requested stored goal side and line. A fixture can qualify when its displayed forecast or official Best Pick belongs to another market. The query excludes blocking lifecycle evidence and known early starts. In source-based mode the query also requires recent, unwithdrawn `FixtureOddsState` before applying the cohort limit. Regional Auto Build bypasses that source check. The exact price checks still verify each eligible offer. The service drops fixtures that crossed the cutoff during the read and rechecks the selected fixtures' current schedule, cycle and availability. Drift can remove affected slips or make the result unavailable. The final check also rejects a build that crosses Kampala's reporting date or finishes after a remaining leg's cutoff. [Stored binding](../next-js/src/server/slips/public-slips.ts), [Service](../next-js/src/server/slips/slip-service.ts), [Cohort](../next-js/src/server/slips/slip-cohort.ts), [Search limiter](../next-js/src/server/matches/search-limit.ts), [Odds rights](../next-js/src/server/odds/public-odds-policy.ts).
4. Automatic and All allow qualifying outcomes beyond the fixture's official Best Pick. Apply the selected market, probability and odds bounds to the same outcome. In source-based mode the [price reader](../next-js/src/server/slips/price-read.ts) takes the highest eligible exact offer and breaks ties by lower bookmaker ID. Different legs can use different source books. Apply the [availability rule](#optional-automatic-selection-rules) before testing price bounds. A lower quote cannot replace an out-of-range price.
5. The [risk service](../next-js/src/server/risk/risk-service.ts) loads estimated Local Engine rows in batches of up to 100 revision IDs. It matches each selection to its revision and canonical outcome, requiring a probability difference below `1e-10` to use the stored confidence. Missing support leaves zero confidence and fails the screen. The [Builder](../next-js/src/domain/slip-builder.ts) recomputes the qualifying fixture count after this check.
6. The [shared search](../next-js/src/domain/slip-risk-search.ts) groups candidates by competition and proposes combinations across prices and conservative probabilities. The ordinary search caps the candidate pool at 800 offers, with 100,000 search nodes, a 100,000-node batch budget and up to 2,000 retained combinations under a separate selection budget. It checks exact odds products before rounding and applies the cumulative loss ceiling. The personal search includes both endpoints of the requested odds range. Scheduled [band endpoints](automatic-slips.md#combination-search-and-publication) follow the applicable worker settings.
7. [Risk ranking](risk-management.md#how-a-slip-qualifies) compares the conservative probability product, mean confidence, fewer legs and more preferred votes before remaining Builder tie-breakers. With reuse off, allocation preserves disjoint fixtures. With reuse on, the service counts appearances within this result. Restrictive whole-slip probability filters still require an [approved joint model](../next-js/src/server/slips/joint-model.ts). The conservative product alone cannot satisfy that requirement.
8. The [final read](../next-js/src/server/slips/slip-cohort.ts) verifies kickoff, cycle, current revision, both teams and any requested availability. Supported also requires the same target ID and price. A stale fixture removes the affected combinations. If none survive this recheck, the result is unavailable. The service writes an [Auto Build assessment](risk-management.md#tracing-a-decision) for a completed search, even if the search itself found no combinations.

## Results and match updates

On phones, generated slips use the shared 12px vertical gap between cards. [Phone spacing](ui-implementation.md#phone-spacing).

The server preserves generation-priority order. Builder shows the first 20 slips. Near-end scrolling or **Load More** reveals up to 20 more from the same result and keeps the URL, scroll position and loaded cards. Each card shows the generated slip's original total odds, average leg probability, match count and selections. Expanded legs show the exact saved pick and price beside available live score, phase and outcome. Each leg offers copy actions for the fixture and its team names when available. Desktop gives the odds a separate cell. Phones put them at the right of the prediction row. [Result list](../next-js/src/components/slips/slip-builder.tsx), [Load More](../next-js/src/components/ui/show-more.tsx), [Pagination](../next-js/src/domain/slip-pagination.ts), [Shared slip cards](markets-and-display.md#slip-cards-on-desktop-and-mobile).

One observation loop calls `POST /api/slips/match-states` about every 20 seconds for distinct original selections on the rendered cards. The endpoint checks access and reads the exact cycle and revision. **Load More** expands the watch list, which rotates through bounded request batches when needed. The loop pauses while hidden, offline or navigating and backs off on transient failures. Access loss hides protected cards and triggers a recheck. Submitting or reloading a build recomputes it from stored data. [Observation provider](../next-js/src/components/slips/slip-match-refresh.tsx), [Polling](../next-js/src/domain/slip-match-polling.ts), [Server match states](../next-js/src/server/slips/slip-match-states.ts).

The [service](../next-js/src/server/slips/slip-service.ts) returns `generated` when slips survive. Without slips, remaining qualifying fixtures give `no-combinations`. With none remaining, missing price exclusions give `odds-unavailable`, otherwise the result is `no-qualifying`. Joint-model unavailability, rate limits and read failures have separate states. Check `searchLimited` and `partialCoverage` before treating an empty result as exhaustive. The [original cycle](../next-js/src/domain/slip-snapshot.ts) governs settlement. A rescheduled occurrence needs its own confirmed kickoff, forecast and matching price. [Service tests](../next-js/tests/slip-service.test.mjs) · [Search tests](../next-js/tests/slip-builder.test.mjs)

On 26 November 2026, staging accepted valid desktop and mobile submissions and displayed **Odds unavailable**. Its configured profile had neither a public odds rights reference nor the corresponding approval. The service returned before reading fixtures. An isolated fixture with qualifying prices generated two slips on desktop and mobile, and a production diagnostic request also generated results. [Odds policy](../next-js/src/server/odds/public-odds-policy.ts), [Build service](../next-js/src/server/slips/slip-service.ts).

On 27 November, the `88ea84ce` web release verified the Builder route over HTTPS on staging and production. Its synthetic Chromium fixture exercised generated results at mobile and desktop widths. The fixture report records the sample sizes, host-load differences and mixed latency results. [Local measurements and hosted release](../next-js/docs/reports/ui-performance-2026-11-27.md), [Web rollout](deployment-and-version-control.md#ui-performance-and-connection-recovery-release).

On 29 November, 57 focused local tests passed on Node 24.18.1. They exercised the Builder entry and access checks, quote and cutoff revalidation, saved filters and cancellable observation polling. The 29 November hosted release evidence covers Matches and Best Slips browsing. [Builder route tests](../next-js/tests/slip-builder-route.test.mjs), [Build service tests](../next-js/tests/slip-service.test.mjs), [Saved filter tests](../next-js/tests/slip-configurations.test.mjs), [Polling tests](../next-js/tests/slip-match-polling.test.mjs), [Production release evidence](deployment-and-version-control.md#matches-and-slips-production-release).

On 30 November, 294 slip-specific tests passed. The isolated signed-in browser fixture covered real form interaction, preset actions in one row, and generated slips from priced forecasts. Chrome exercised the public Builder on staging and production at 360px and 1440px in both themes, including one in-place Markets update on Apply Filters. [Builder engine tests](../next-js/tests/slip-builder.test.mjs), [saved-filter fixture](../next-js/scripts/verify-slip-configurations-rendering.py), [staging release](deployment-and-version-control.md#slip-builder-staging-release), [production release](deployment-and-version-control.md#slip-builder-production-release).

Local verification for the shared picker covered Matches and Builder at 360px and 1366px in both themes, mixed-mode preset URLs and native GET fields. Build regressions covered a non-featured outcome and a lower verified price needed to reach the requested total. The signed-in rendering fixture generated slips for match, home and away goal totals. [Browser gate](../next-js/scripts/verify-market-filters-browser.mjs), [eligibility tests](../next-js/tests/slip-automatic.test.mjs), [signed-in rendering check](../next-js/scripts/verify-slip-configurations-rendering.py).

Local kickoff-flow tests covered a stronger three-hour slip, disjoint tied batches, wide overnight pairs and preservation of server display order in both themes. The archived comparison lacked the original candidate sets required to measure an alternative live win rate. [Builder tests](../next-js/tests/slip-builder.test.mjs), [build service tests](../next-js/tests/slip-service.test.mjs), [archived comparison](../next-js/docs/best-slip-qualification-study.md#december-4-kickoff-and-win-score-comparison).

The verified-price cohort passed 202 focused tests, including exact odds, probability, kickoff, manual outcome, match-count and reuse constraints. In the isolated Chrome fixture, desktop light applied every visible criteria group and serialized the build. At 390px in dark mode, a one-match Under 3.5 slip qualified at 1.32 and 85.7%. Raising the individual minimum to 1.33 returned no qualifying match. Reset restored the default values and Automatic markets. [Cohort tests](../next-js/tests/slip-cohort.test.mjs), [Builder tests](../next-js/tests/slip-builder.test.mjs), [isolated rendering check](../next-js/scripts/verify-slip-configurations-rendering.py).

## Tipster actions in both modes

Approved tipsters and authorized administrators can manage booking codes, set the price, save a private draft or review publication on each expanded Auto Build result. Each combination owns its edits. The selected fixture IDs, market families, outcomes and lines go to the Manual draft service, which refreshes the prices and checks eligibility. Opening a saved draft in Manual Build leaves the separate unfinished session slip intact. The server checks current Tipster approval or administrator authorization and ownership on submission.

The [shared actions](../next-js/src/components/slips/tipster-builder-actions.tsx) save before confirmed publication and retain the saved ID if publication fails. The [publication transaction](../next-js/src/server/tipsters/tipster-service.ts) locks the tipster profile and counts publication rows by publication time from Kampala midnight up to the next midnight. Both modes share the configured daily limit, normally three. Drafts and generation do not count. Auto Build keeps its existing request limit of 100 generated slips and its default of five.

Auto Build defaults to an 80% minimum forecast probability before searching its candidate pool. User limits of 50% to 100% are inclusive. Stored or linked filters below 50% inherit that floor. Independent safety and evidence requirements can be stricter. A maximum below it is invalid. Apply, Save and Build use the same filter values. Applying changed criteria clears stale results, and the session restores only applied criteria with a current or future end date. Per-pick criteria are checked before limiting the stored cohort. Builder uses the qualified whole-slip estimator when enabled and its conservative probability ranking otherwise.

## Manual Tipster Build

Everyone sees the Auto Build and Manual Build tabs while access loads and after it resolves.
`/en/builder` starts on Auto Build. Manual Build shows an access notice for visitors
without Tipster approval or administrator authorization. Approved Tipsters and
allowlisted administrators can open
`/en/builder?mode=manual` for one editable slip. Manual Build uses the shared
[Matches search](../next-js/src/components/match/use-live-feed-search.ts),
[pagination](../next-js/src/components/match/use-feed-pagination.ts),
[filter sheet](../next-js/src/components/match/feed-filters.tsx),
[load more](../next-js/src/components/match/feed-pagination.tsx) and
[MatchCard](../next-js/src/components/match/match-card.tsx). The first 50 fixtures
load after the controls mount. Search and filters run against the server cohort,
and subsequent pages preserve existing rows on failure. The default window is today in the Kampala civil calendar. The open builder refreshes the relative day at midnight and when a hidden tab resumes. Explicit date filters keep their selected range. A read-time kickoff bound and scheduled status keep the builder in the future cohort. The Best picks control is hidden and the query
uses all eligible outcomes. Reset restores the current day's upcoming window. A past date stays selected and returns no future fixtures for that date. Selecting countries restricts the league choices and clears incompatible leagues.

The shared [Markets picker](../next-js/src/components/ui/catalogue-market-picker.tsx)
is configured for one choice across the settlement-supported
[Tipster catalogue](../next-js/src/domain/tipster-market-catalogue.ts). **Add to Slip** lists
62 outcomes in eight searchable groups before filters. The picker enforces the accepted market, pick, probability, confidence, odds and bookmaker filters for each outcome. The availability endpoint accepts the same optional list of up to 50 active bookmaker IDs and country as the feed. Named bookmakers filter support while preserving the source odds. Only the default-bookmaker mode substitutes the verified price. Each row shows the outcome name,
the exact decimal price, probability and confidence out of 100 where available.
A supported exact outcome for the fixture, kickoff and active bookmaker scope can show a logo next to the name. The existing availability response supplies the optional logo URL. Loading, unverified or unsupported outcomes and missing assets leave the name alone. A dash marks a missing value. The selection remains editable when a price is
missing. Apply
updates the selected fixture, while Cancel leaves the slip unchanged. Unselected
cards omit odds and suggested picks. The editable shared slip rows show the
selected forecast probability when available. Published Tipster cards show the
combined odds and available average probability. Expanded legs retain their own prices. An account-scoped browser session
preserves the current slip across navigation. Saved drafts use the existing
account API and publishing retains its price, eligibility, immutability and daily
limit checks. The [Tipster service](../next-js/src/server/tipsters/tipster-service.ts)
uses existing quote and forecast projections. No database migration is required.

When a date is changed while a search is pending, Manual Build retains the
current search text in the applied shared feed query. Manual Build's date
selection and date-time fields are grouped with location and sorting controls in
the shared Filters dialog. The ordinary Matches date-control behavior remains the
default.

Builder keeps editable Auto Build criteria and the last submitted build URL in
browser session storage. Returning to the default Auto Build route restores that
URL and reruns the build under current access and data rules. Explicit Builder
URLs take precedence. Manual Build keeps its selected picks and applied feed
query in the same browser session. Session storage does not provide recovery
after the browser session ends.

### Manual Build verification

[Builder control checks](../next-js/scripts/verify-builder-controls-browser.mjs) use the isolated fixture and mocked account writes to exercise both modes, including preset reload, nested confirmation, draft editing, copying and private saving in both themes.

The isolated [Manual Build checks](../next-js/scripts/verify-tipster-manual-browser.mjs) cover all 62 rows, price precision, forecast values and controls at 320–1440px. [Shared filter checks](../next-js/scripts/verify-shared-filters-browser.mjs) exercise the five views in light and dark themes with synthetic data. These checks use local fixtures and mocked account responses.

The [19 December production checks](deployment-and-version-control.md#19-december-filters-and-odds-rollout) compared the prices for 425 available outcomes across 12 upcoming fixtures. Both the Manual Build lookup and the generation price selector matched the Match Details display values. The signed-out browser checked the Manual Build sign-in requirement. No hosted member draft was published.

The isolated Chromium fixture exercises the shared 50-row pagination and search,
including slow 3G, 500–2,000 ms API delays, stale searches, failed appends and
both themes at 320–1440 px. The fixture uses synthetic records and mocked account
actions. The [browser gate](../next-js/scripts/verify-tipster-manual-rendering.py)
and [query tests](../next-js/tests/tipster-market-catalogue.test.mjs) cover these
paths and the shared exact-outcome constraints.

The final isolated browser run typed the search in 621 ms and recovered a failed
append after loading two distinct batches of 50. Its seven requests included
cancelled searches and retries. It also checked draft restoration and mocked
publication. The previous builder fetched successive pages of 100 before
presenting its results on each search.

On the local development database, a 30-day unfiltered read returned zero rows
in 620 ms, and a one-date, one-league read returned zero rows in 56 ms. Market,
probability and combined reads failed in 60, 54 and 35 ms respectively. Read-only
SQL diagnostics identified MariaDB error 1142 for `NovemberReplayProjection` in
the original query, including ordinary Matches. Scheduled queries now omit that
replay join because replay eligibility requires live or completed fixtures.
The filtered query then encountered the same permission error for
`FixturePickPrediction`. Filtered live-data verification remains blocked until
the database reader has the required access. No grants were changed. Authenticated
production draft and publication flows remain unverified.

## State, saved filters and sharing

- Eligible signed-in accounts can manage up to ten presets independently of generation entitlement. Selecting a preset in **Custom Filters** loads it into the draft. **Create**, **Update**, **Rename** and **Delete** share one row in **Manage Custom Filters**. Create and Update capture valid criteria with the continuous interval, time zone and market modes. Applying a changed preset writes a criteria-only Builder URL and its configuration ID. Reset clears the draft selection and keeps the records. Deleting the applied preset clears its ID and keeps the applied values. [Preset interface](../next-js/src/components/slips/saved-slip-configurations.tsx), [draft and URL behavior](../next-js/src/components/slips/slip-builder.tsx), [preset normalization](../next-js/src/domain/slip-configurations.ts).
- `GET` and `POST /api/account/slip-configurations` read and write account-scoped `SlipConfiguration` rows. The API retains the legacy default flag for compatibility. Builder treats presets with that flag as manually selectable presets. The service checks session and account status, normalizes names, enforces uniqueness and uses revisions to reject stale writes. A focus or visibility refresh rereads records while preserving an in-progress edit. [Preset API](../next-js/src/app/api/account/slip-configurations/route.ts), [preset service](../next-js/src/server/slips/slip-configurations.ts), [preset interface](../next-js/src/components/slips/saved-slip-configurations.tsx), [Prisma schema](../next-js/prisma/schema.prisma).
- Builder uses its image export flow for new personal slips. `POST /api/slips/number` can obtain a stable display number from a fingerprint without storing the selections. New canonical share links refer to published Best Slips. Previously issued private/shared snapshot links retain their original read path. [Number endpoint](../next-js/src/server/slips/slip-numbers-http.ts), [Sharing endpoint](../next-js/src/server/slips/shared-slips-http.ts), [Storage migration](../next-js/prisma/migrations/20261103120000_transient_slips_and_odds_bands/migration.sql).
