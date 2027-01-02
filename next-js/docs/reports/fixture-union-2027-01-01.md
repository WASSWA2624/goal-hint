# Fixture union and booking safety, 1 January 2027

## Hosted release verification

Staging and production activated commit `5eafe249aea62ff67222048c6a55101aed057a50` and Next build `QhaIMk4IyGwpfVDqu_JPV`. Both verified archive SHA-256 `4653fe58c31b94fc2f9c25b2c2679c618c844961b1e562c738d75f17f526afaa` and all 121 MariaDB migrations. The nullable ID change succeeded online. The new tables are InnoDB and the staged and production web roles read the schema over TLS. [Deployment record](../../../implementation-docs/deployment-and-version-control.md#1-january-fixture-union-and-strict-booking-release).

Production Chrome loaded 104 Matches through pagination and five archived Slips. Both hosted browser checks reported zero page errors. Matches, Slips, Builder and guest sessions returned HTTP 200. The signed-out booking action returned HTTP 401. The initial staging pass exposed a retired URL in the Goal Hint booking dialog. The final build calls the active account route and passed a second staging check before production.

Production selected the matching football and publisher packages. The football worker reported ready at 19:01:28 UTC and logged a result poll at 19:01:35 UTC. The publisher passed the pair check and read the new schema over its production TLS connection. An overnight run has yet to execute on this pair.

The pinned full Node run on the released commit counted 4,119 tests with 4,062 passes, 56 failures and one skip in 566.592 seconds. All failures matched names in the original baseline inventory. The Python suite ran 242 tests with three baseline failures. All 82 targeted release tests and the Linux publisher launcher test passed.

The optional settings were off at release. The production site enforces the administrator and strict verification guards.

## 2 January production discovery and activation checks

The production football and publisher packages both match the discovery and catalogue source on GitHub at `5eafe249`. Their pair check passed. The production catalogue flag is off and there are zero catalogue collections and fixture links. Manage Bet Codes name search is still the active discovery path for the Uganda BetPawa default. Catalogue activation requires a reviewed country, provider and season scope with applicable rights and retention evidence.

A read-only database check at 02:50 Kampala counted 315 API-Football fixtures in the 2 January 03:00 to 3 January 03:00 window, of which 314 were scheduled. There were 1,686 current exact BetPawa quotes across 48 upcoming fixtures. The remaining 266 scheduled fixtures had unresolved event matches. Another 1,290 outcomes had incomplete markets across the 48 fixtures with at least one verified quote. These counts measure stored availability, leaving the number of fixtures actually offered by BetPawa unverified. The publisher's overnight attempts encountered discovery deadlines and published no new slips in that window.

An isolated queue check using the staging profile verified that early preparation becomes eligible at midnight Kampala, pending and failed preparation block processing, a successful receipt permits processing, reconciliation avoids duplicate jobs and exception windows retain their fence. Production activated the early preparation flag at 02:47 and resumed worker polling at 02:48 after a graceful restart. The first ordinary overnight run with the flag has yet to execute. Administrator generation still awaits real staging booking and load-back verification. AI shadow still awaits approved staging credentials and configuration. Regional catalogue intake and daytime publication remain off in production.

### Uganda pilot and least-privilege write repair

The owner confirmed BetPawa Uganda catalogue access, display and caching. A budgeted live sample returned 218 valid events on two pages. Exact ordered teams and kickoffs matched 18 source fixtures in nine reviewed league seasons. Each approved season had an occurrence independently anchored by an existing Uganda price receipt. The pilot uses 15-minute working bodies and an expiring Uganda-only approval.

The first production collection attempt failed on MariaDB privilege error 1143 when the duplicate-key upsert requested UPDATE access to `targetId`. The repair inserts immutable occurrence keys and updates only working evidence fields. A rolled-back check with the hosted staging role verified insertion, refresh and stale-page protection using the existing grants. [Collection notes](../../../implementation-docs/fixtures-and-live-data.md).

At 03:15 Kampala the repaired collector persisted 220 events across two pages, linked one existing API-Football fixture and left 219 events unresolved. It added no bookmaker-only fixtures. The catalogue pages often omit markets. The collector now links an exact occurrence with a current quote for the same target and event even when the listing provides no new prices. It keeps the original quote receipt and timestamp.

The owner authorized a one-off rerun after the ordinary publication window. The daytime publisher ran at 03:15–03:18 Kampala on 2 January under the existing writer lock, shared budget and 60-minute lead. Discovery examined 301 forecast candidates and found 94 eligible picks across the available BetPawa coverage. Two bands reached the search bound and three returned no qualifying combination. The rerun created zero slips and zero booking claims. The hourly flag applied only to this invocation.

The paired production worker and publisher moved to `c26a59dd`. The new football worker resumed result and live-detail polling at 03:22 Kampala. Its 03:30 catalogue run listed 220 events, linked 18 API-Football fixtures and reused the existing exact quote on each. It deferred 202 events and admitted zero bookmaker-only fixtures. The reviewed Uganda scope expires at 03:00 Kampala on 9 January 2027.

The 03:31 check found 1,864 current exact BetPawa quotes across 47 upcoming fixtures. The kickoff window held 315 total fixtures and 312 scheduled fixtures. The 110 focused tests and TypeScript checks passed. The latest full Node run recorded 4,062 passes, 56 failures matching the release baseline and one skip.

### Expanded Uganda discovery

The 03:30 collection's 202 deferrals consisted of 172 events without a reviewed competition mapping and 30 with unresolved team labels in the reviewed seasons. The saved 220-event snapshot was compared with the production fixture schedule while its evidence was current. A unique ordered pairing at the exact kickoff identified 99 candidates by normalized names and eight using existing verified spellings. The initial 28 reviewed mappings cover 97 of those candidates. Matches with weaker competition evidence remain deferred. New scope entries are limited to existing API-Football fixtures. Shared bookmaker league labels and inconsistent roster identities require a unique source match. Prices require independent exact market evidence.

The 2 January follow-up selected worker and publisher `3a3bb32d`. A bounded collection under the football lock listed 219 events and linked 97 to existing API-Football fixtures. It reused 47 current quotes, performed 50 market reads and deferred 122 events: 68 for unreviewed competition and 54 for unresolved teams. No MBC-only fixture was admitted. Identity links do not by themselves establish a supported price. The worker restarted and attached its result and live-detail pollers.

At 09:00 Kampala a one-off publisher run after collection examined 293 fixtures. It reported 96 fixtures with supported prices, 168 eligible selections and partial coverage. Four bands hit the search limit and the run published no slips. This is the result of that run, not a claim that the entire day's publication remained empty.

The signed-in Manual Build failure was traced to a saved Supported BetPawa filter. Its stored feed read took about 30 seconds and could exceed the transaction and browser deadline. A preliminary necessary-condition check reduces the supported fixture cohort before exact outcome ranking. A production-data preflight returned 47 records in 8.4 seconds, compared with approximately 30 seconds before the change. After deployment, a later read returned 94 total and 50 rows in 21.5 seconds. The exact market and selection check remains authoritative; timing varies with the data and server load. Hosted anonymous Chrome checks passed, but the signed-in page has not yet been rechecked after the final performance release.

## Before implementation

Development started clean at `39038aab5c01e7a2039867f1a3ae56457962831d`. The installed Node 24.22.0 and npm 11.19.1 differ from the 24.18.1 and 11.16.0 pins. Using installed dependencies throughout. The 22 focused suites from prompt section 15.2 plus ranking and staged cases passed 384/384 in 62.053 s. Full baseline started separately with npm test and failures are tracked by name below. Development disables football and odds import. Read-only local MySQL 8.4.11 returned 2,074 fixtures but denied BookmakerDefault and BookmakerVerification to the web account. Test URLs were empty. Rehearse on a separate loopback MySQL data directory. No hosted state inferred. The December 31 deployment record distinguishes web aae7c1d1 from paired 4c76e79f workers.

* Football catalogue upserts by provider and unsigned externalId in src/server/football/catalog-mysql-store.ts. Selection and schedule lifecycle use the internal fixture UUID and active cycle. Audit numeric ID consumers before introducing an optional source link. Odds service and reconciliation already separate source, occurrence and first observation. Preserve the seven-day read policy.
* src/server/live/pre-match-batch-runtime.ts and football/pre-match-batch-job.ts already gate process on the prepare receipt. Discovery can precede completion of the fixture dates. automatic-cohort.ts warms at most 100 source rows, bookmaker-discovery.ts searches by name, availability-store.ts caches v3 proofs. Listing first should reduce repeated name lookups. Remote markets, account pacing and evidence acquisition can still dominate.
* matches/official-best-pick-store.ts reads source odds. Regional fallback needs its own scope. Keep reference-first decisions, risk revision, settlement and locked evidence. Staged plans, automatic-booking.ts and published-slips.ts enforce claims and append locks. Separate the 30 minute nightly close offset from the new 60 minute lead before changing any reader. Test allocation, day rollover and in-flight operations.
* All four Generate callers converge at tipster-http.ts and tipster-service.ts. The latter debits non-admins before a non-strict direct book. Options expose key availability. Replace with server role checks first, strict target proof, durable recovery and the existing dialog. Preserve historical ledger and manual codes. Then exercise isolated catalogue, migration, reverse join, readers, clocks, ranking and shadow tests. No licensed hosting or paid action authorized here.

## Provider review

The [live OpenAPI](https://api.managebetcodes.app/v1/openapi.json) was retrieved directly, version 2.1.0. Event query parameters include state, sport, bookmaker, hours, from, to, limit, offset and snapshot. Several response schemas are empty. Use the documented [event examples](https://managebetcodes.app/docs/search), [resolve](https://managebetcodes.app/docs/resolve), [strict book](https://managebetcodes.app/docs/book), [operation ledger](https://managebetcodes.app/docs/operations) and [limits](https://managebetcodes.app/docs/limits) with fail-closed parsing. Verified alone proves a nonempty load, insufficient for leg identity. [Tracking](https://managebetcodes.app/docs/track) and fixture search are separate from event discovery. The [bookmaker list](https://managebetcodes.app/docs/bookmakers) does not establish Uganda coverage. [Terms](https://managebetcodes.app/terms) require review before commercial use or storage. No verified target agreement, result feed, retention approval or paid test allowance. API-Football [v3](https://www.api-football.com/documentation-v3) pages were client-rendered, reviewed indexed v3 documentation and [limits](https://www.api-football.com/news/post/how-ratelimit-works). No change to that wire contract.

## Decision and scope

The initial development review used public provider data. No live booking, paid provider lookup or AI call was made for qualification. BetPawa reported an empty country list, upcoming/search/resolve/markets/book and Results Check support. Both public reads returned validators. Ugandan inventory, rights and a usable native score feed still require separate verification. [Bookmaker catalogue](https://api.managebetcodes.app/v1/bookmakers) and [capabilities](https://api.managebetcodes.app/v1/capabilities).

The web, live worker and publisher must be upgraded together. Existing API-Football source ingestion, quotas, first-receipt references and historical price snapshots remain in their own stores. The changes add optional working inventory and decision paths. They do not extend provider permissions or prove improved forecasting performance.

## Data flow and storage

```text
API-Football fixtures and source IDs ──────┐
                                          ├─ canonical FootballFixture UUID + kickoff ── daily or hourly manifest
MBC default → pages → BookmakerEvent      │                         │                         │
          → reviewed roster + exact link ─┘                         │                local history + status
              BookmakerFixtureLink                                  │                         │
API-Football reference → immutable original offer → v11 decision ────┼───── source first ──────┤
MBC exact offer → BookmakerObservation → BookmakerAvailability v3 ───┼───── RegionalBestPick if eligible
                                                                    │
                          accepted revision + target + risk + lead ─┴─ reservation → strict book
                                                                             → readback → append
Member session → admin + current allowlist + owned or sealed picks → AdminBookingIntent
               → provider allowance → strict book → readback → receipt recheck → existing Add and Done
```

| Responsibility | Source files and behavior |
| --- | --- |
| Schema | [Migration](../../prisma/migrations/20270101090000_fixture_union/migration.sql), schema and snapshot. Nullable unsigned external ID, five new tables, indexed scope and kickoff, native event and fixture link uniqueness. No fabricated provider number. |
| Catalogue | [event-catalogue.ts](../../src/server/slips/event-catalogue.ts) and [fixture-union.ts](../../src/server/slips/fixture-union.ts). List by verified provider key, sport, upcoming state and hour horizon. Filter exact UTC instants into the Kampala day. At most 200 events per page and 50 accepted pages. Check offset, generation, totals and conflicts. A page-expired response can restart once. Collection metrics track partial, missing, reused and mapped observations. |
| Provider separation | [bookmaker-discovery.ts](../../src/server/slips/bookmaker-discovery.ts), [availability-store.ts](../../src/server/slips/availability-store.ts), bookmaker-targets and manage-bet-codes. Verify canonical period, subject, line, outcome and native key. Resolve gaps by explicit markets or bounded search. A newer definitive working offer may supersede a target price. Missing or identical evidence cannot renew an existing clock. Unverified cooldown is five minutes. V3 unsupported cooldown is one hour. Both end by kickoff. Strict price and eligibility rejections expire matching v3 working evidence. The next eligible pass may recheck it. |
| Canonical identity | [catalog-mysql-store.ts](../../src/server/football/catalog-mysql-store.ts) and selection-service / selection-mysql-store. Recheck season, ordered team UUIDs and instant under the shared catalogue lock. A later exact API-Football import can populate the real ID on the existing UUID. Ambiguous names, changed kickoff with a conflicting identity and duplicate native candidates are withheld. Link history stays separate. |
| Consumer scope | gated-reads, feed-read, feed-search, feed-service, feed-summary-read/service, feed-odds, feed-result-filter, public-detail, detail-service and slip-cohort. Use server viewer country and active approved default. Bypass shared country-blind cache entries. Unqualified bookmaker-only rows stay out of private draft lookup and automated recommendations. Numeric-ID consumers in demo, replay, insights and implied settlement have null guards. |
| Forecast and grading | live-local-history / live-local-engine, refresh-mysql-store and refresh-service. Use canonical pre-cutoff competition history. On a bookmaker-only occurrence record unavailable evidence with insufficient history or missing status and settlement, and a Best Pick abstention. [Occurrence coverage](../../src/server/results/occurrence-coverage.ts) accepts only independently authenticated, current, same-occurrence internal evidence. Tested synthetic regulation scores use the existing settlement domain. No live authority supplies this adapter yet. API-Football result synchronization requires real linkage. |
| Regional decision | publication-service, [regional-best-pick.ts](../../src/server/matches/regional-best-pick.ts), official-best-pick and extended-markets. Separate `local-regional-v1` on a current open abstention. Verify the policy revision, context mode, offer age, exact target, market terms and current quote. Conservative probability precedes raw win probability, confidence, line order, price and stable keys. A qualifying source decision wins. No changes to historical seals. |
| Scheduling | pre-match-batch-job, pre-match-batch-runtime and live-runtime. Early daily preparation starts after fixture readiness, overlaps odds and discovery and checks history before successful completion. Process still depends on the preparation receipt. [Publication window](../../src/server/slips/publication-window.ts), daily-slip-publication, automatic-cohort, automatic-publication, automatic-booking and published-slips keep overnight and rolling authorization distinct. |
| Booking | Bookmaker options, member-http, tipster-http, tipster-service, [admin-booking.ts](../../src/server/slips/admin-booking.ts), automatic-provider and automatic-booking. The shared dialog, private account, Goal Hint actions, Builder and Tipster card pass a server receipt back on Done. booking-code-generation and slip-builder supply the contract and decimal calculation. |

## Measured replay

All fixtures below are synthetic. The fixed football day is 1 January 2027, 03:00 Kampala to the next 03:00. The [controlled tests](../../tests/fixture-union.test.mjs) construct 100 source identities and 80 target events with 60 common, 40 source-only and 20 additional bookmaker-only. The union has 120 identities. All 60 expected cross-source pairs matched, with no false matches in this set. Pair precision and recall are both 60/60 on these constructed pairs only. A repeated identical listing row adds nothing. The separate adversarial tests reject swapped teams, youth, reserve and women's variants, another competition, ambiguous candidates, a missing zone, live play, unavailable events and kickoff drift. The test of a later source row reuses its identity. This is an identity replay, not 120 production forecasts. The 20 extra rows have zero verified live grading paths. End-to-end job coverage, regional recommendation yield, real score accuracy and first publication latency are unmeasured.

Run `node --conditions=react-server scripts/benchmark-fixture-union.mjs` with country pricing off in a clean development shell. The [benchmark](../../scripts/benchmark-fixture-union.mjs) exercises the existing search mapper with a fake provider, a locally available complete market list with a fresh join, and the same join with precomputed market maps. Eleven repetitions per size. Values are process-local milliseconds at p50 and p95, with p95 the slowest of 11. They include competing local verification work. No network, DB persistence, billed credits or live model execution is included.

| Fixtures | Exact synthetic outcomes | Mock search calls | Search p50 / p95 | Listed, uncached p50 / p95 | Reused maps p50 / p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 3,100 | 3 | 77.66 / 111.12 | 79.24 / 111.15 | 2.44 / 2.95 |
| 100 | 6,200 | 5 | 130.93 / 205.58 | 98.98 / 206.37 | 3.54 / 6.57 |
| 250 | 15,500 | 13 | 253.16 / 366.06 | 277.02 / 453.02 | 9.49 / 13.73 |
| 1,000 | 62,000 | 50 | 1,113.97 / 1,381.11 | 1,233.96 / 1,324.04 | 32.34 / 37.16 |

The generated complete rows cover 62/62 configured outcomes per event. Listing and cached modes start with data in memory and make zero requests in this benchmark. The live listing request does not turn on full market expansion. Missing markets can require an event-specific query. There is no measured cold-path or billed-call improvement. The existing modeled 1,011-fixture workload in the full suite took 1,615 simulated seconds at four lanes at 1× latency, 1,939 at 1.2×. A five-minute production run remains unproven.

## Allocation and optional AI

The [selector](../../src/domain/automatic-slip-selector.ts) ranks fewer legs and shorter spans after comparable confidence inside the existing anchored positive tolerance. Zero tolerance keeps the primary probability ranking. The 80% raw gate, cumulative conservative and stress gates, repeated-team/league prevention, held claims, calibrated support and owner caps remain in force. The source default risk revision is 0 when no saved revision exists, with 10 maximum legs, 3 repetitions and 50% maximum slip risk. No deployed revision was read.

The same `--allocation` script body ran against the baseline archive and the changed tree using the same 36 synthetic candidates, one below 80%, fixed prices of 1.80, no AI, 0.5 percentage point tolerance and a five-slip cap. This particular microbenchmark isolates the mapper and selector without a live risk object. Separate selection-risk and worker tests exercise eligibility. Both revisions returned the same results.

| Historical storage band | Slips | Legs per slip | Kickoff spans in minutes | Search limited |
| --- | ---: | ---: | --- | --- |
| 1.5-5 | 5 | 2 | 15 each | No |
| 5-10 | 5 | 3 | 30 each | No |
| 10-20 | 5 | 4 | 45 each | Yes |
| 20-50 | 5 | 6 | 75 each | Yes |
| 50-100 | 5 | 7 | Four at 90, one at 105 | Yes |

Editable defaults remain [2,5), [5,10), [10,20), [20,50] and above 50. The historical classifier keeps its own exact-50 behavior. The bounded search can miss allocations. There is no evidence of improved win rate or a global optimum. No AI output, live comparison, cost or hit-rate confidence interval was available. Keep the Local Engine primary. Shadow review needs separate consent, sanitized input, dedicated budget and a point-in-time comparison. Assistance needs independent approval. Neither gate promotes a model.

## Strict generation and money

Signed-out same-origin Generate receives 401. An ineligible account receives 403. Tests exercise paid and unpaid account flags, tipster, blocked, unknown, forged and revoked roles with zero provider or wallet side effects on denied generation. The service binds actor, source, ordered fixture occurrences and selections, verification ID and the sealed target proposal. It checks the current session and allowlist before dispatch and delivery. Save confirmation is a separate read-only check of the verified intent before the ordinary manual-code save. Those two HTTP requests are not atomic. A manually submitted code never receives a provider verification assertion. The four callers are [Builder](../../src/components/slips/tipster-builder-actions.tsx), [private account](../../src/components/members/private-slips-account.tsx), [Tipster publication](../../src/components/slips/tipster-slip-card.tsx) and [Goal Hint](../../src/components/slips/goal-hint-code-actions.tsx). The [options endpoint](../../src/app/api/bookmakers/options/route.ts) returns allowed keys and the [account action](../../src/server/tipsters/tipster-http.ts) re-verifies the actor.

A synthetic six-leg request at 2.00 per leg accepts a reordered exact code and load-back totaling 64.00. A missing preflight quote prevents dispatch. Partial, extra, duplicate, suspended, wrong-key, wrong-target, repriced, unverifiable and mismatched readbacks fail. The strict decimal product uses the existing hundredth rounding helper. Validate actual provider rounding and view fields on an approved account. A timeout can still represent a paid mint. Pending operations use the original key, operation history, book history and independent view. A successful reconciliation does not POST another booking. Unknown automatic claims remain held. There is no evidence of a provider refund.

[Legacy reconciliation](../../src/server/slips/legacy-booking-reconciliation.ts) is an operator helper after draining old writers. It checks the historical debit, uniquely confirmed failed operation, locked account debit and existing refund key. The synthetic replay appended one UGX 1,500 reversal across two calls. No balance or real ledger was touched. Provider usage, member wallet, API-Football quota, AI allowance and scheduled capacity remain separate.

## UI evidence

The [existing shared dialog](../../src/components/slips/slip-bookmaker-codes.tsx) was mounted with the real theme, global styles and bundled Manrope font in a local Playwright harness with synthetic role, catalogue, clipboard, confirmation and generation callbacks. All 16 cases kept dialog controls within the viewport and keyboard focus inside the dialog. Manual typing, Paste, Add, edit, copy, Done and the role message were checked. Removal and Cancel were exercised at 390 pixels. Administrator receipt verification was exercised at 1024 pixels. The mock provider never issued a real code. The four original screens and proposed state were reference material. Full authenticated pages, the Slips list, real clipboard permissions and hosted accounts still need staging checks.

| Session | Theme | 320 | 390 | 1024 | 1440 |
| --- | --- | --- | --- | --- | --- |
| Member | light | [320](fixture-union-ui/member-light-320.png) | [390](fixture-union-ui/member-light-390.png) | [1024](fixture-union-ui/member-light-1024.png) | [1440](fixture-union-ui/member-light-1440.png) |
| Member | dark | [320](fixture-union-ui/member-dark-320.png) | [390](fixture-union-ui/member-dark-390.png) | [1024](fixture-union-ui/member-dark-1024.png) | [1440](fixture-union-ui/member-dark-1440.png) |
| Administrator | light | [320](fixture-union-ui/admin-light-320.png) | [390](fixture-union-ui/admin-light-390.png) | [1024](fixture-union-ui/admin-light-1024.png) | [1440](fixture-union-ui/admin-light-1440.png) |
| Administrator | dark | [320](fixture-union-ui/admin-dark-320.png) | [390](fixture-union-ui/admin-dark-390.png) | [1024](fixture-union-ui/admin-dark-1024.png) | [1440](fixture-union-ui/admin-dark-1440.png) |

Additional 390-pixel dark captures show the [member picker](fixture-union-ui/member-dark-390-picker.png), [member management](fixture-union-ui/member-dark-390-manage.png), [admin picker](fixture-union-ui/admin-dark-390-picker.png) and [admin management](fixture-union-ui/admin-dark-390-manage.png).

## Commands and verification

Commands ran from `next-js/`. The original 22-file selection was the following command without the final new test file.

```sh
node --conditions=react-server --test --test-concurrency=3 tests/catalog-service.test.mjs tests/daily-selection.test.mjs tests/pre-match-batch.test.mjs tests/result-sync.test.mjs tests/odds-import.test.mjs tests/bookmaker-odds.test.mjs tests/fixture-prices.test.mjs tests/forecast-orchestration.test.mjs tests/forecast-decision.test.mjs tests/forecast-market-evaluator.test.mjs tests/selection-risk.test.mjs tests/official-best-pick.test.mjs tests/worker-management.test.mjs tests/automatic-slip-plan.test.mjs tests/automatic-booking.test.mjs tests/published-slips.test.mjs tests/slip-builder.test.mjs tests/slip-service.test.mjs tests/slip-filter-window.test.mjs tests/tipster-slips.test.mjs tests/automatic-slip-ranking.test.mjs tests/staged-best-slips.test.mjs tests/fixture-union.test.mjs
node --conditions=react-server --test tests/fixture-union.integration.mjs
node --conditions=react-server scripts/benchmark-fixture-union.mjs
```

| Check | Observed result |
| --- | --- |
| Focused | 384/384 baseline, 394/394 final in 66.689 s, no skips. The ten additions cover identity, pages, clocks, authority, prices, strict proof, settlement evidence and historical reconciliation. |
| `npm test` clean archive | 4,109 tests, 4,049 pass, 59 fail, one skip, 648.373 s. An earlier run that overlapped editing was discarded as a baseline. |
| `npm test` first comparison | 4,109 tests, 4,052 pass, 56 fail, one skip, 584.370 s. All failures occurred on the baseline. |
| `npm test` with the first eight new cases | 4,117 tests, 4,059 pass, 57 fail, one skip, 712.919 s. The additional failure was “forged member roles cannot reach source data, provider, wallet or dispatch”. Its synthetic same-origin request lacked Host and hit the origin guard before session routing. Adding the matching Host reached the intended 401/403 branch. The final focused rerun passed this and two additional cases. No later full-suite pass is claimed. |
| `npm run test:scripts` | 242 tests. Baseline archive had four failures. Final tree had three failures, all shared. An intermediate run before synchronizing the Prisma snapshot had eight failures. |
| `npm run db:validate`, `npm run db:generate`, `npm run db:deploy`, `npm run db:verify` | Passed on the disposable MySQL schema. Status and migration diff were clean. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Passed after correcting null ID handling, the dialog state effect and a redundant capability check. The build produced 29 offline assets. Next reported two dynamic filesystem tracing warnings. Changed paths were linted again with zero warnings and the final typecheck passed. |
| `npm run test:theme:contract`, `npm run test:theme:rendering`, `git diff --check` | Passed. Rendering used synthetic anonymous SSR fixtures. |
| [Isolated database test](../../tests/fixture-union.integration.mjs) | Passed, no skip, 421 ms for the case. Requires `GOAL_HINT_UNION_TEST_DATABASE_URL` on 127.0.0.1, port of a disposable instance, schema `goal_hint_union_test` or `goal_hint_union_final` and a seeded UG test default. All mutations in this test roll back. The local server was shut down. Automatic approval review blocked deletion of the ignored temporary instance and baseline directories. They are outside the patch. |

### Database evidence

An empty, independent MySQL 8.4.11 instance on loopback used utf8mb4_bin. The initial default-collation rehearsal exposed an incompatibility, so the isolated database was recreated with the project collation. The final ledger recorded 121 migrations in 64 seconds and 776 ms for `20270101090000_fixture_union`. This is an empty-schema cost. Table rebuild, lock and disk impact on representative fixture volume are unmeasured.

A separate concurrent harness exercised two writers against one occurrence. Both returned the same UUID with one provider link and a null source ID. UG scope returned one result, KE and anonymous scopes returned zero. Two concurrent intent inserts and state transitions produced one reservation and one dispatch claim. A rejection at 1.82 left the newer 1.90 working quote intact. A rejection at the matching 1.90 expired it. An explicit test update to a real-ID-shaped synthetic link and transaction rollback retained the UUID and link. This last test checks database compatibility, not a full later API-Football network import.

All 22 [supplemental grants](../deployment/fixture-union-grants.sql) were applied to disposable local role equivalents. The test role exercised nine grants, web six, football five and publisher two. Negative probes denied removal of regional decisions, alteration of sealed intent fields, web rewriting of target prices, and unauthorized access to raw event bodies or admin intents. These probes covered the incremental grants. Complete production privilege sets, hosted versions, account TLS, cross-environment denials, backup/restore, multi-worker failures and ordinary scheduled operation remain unverified.

### Rollout sequence

1. Keep the existing job switches and credentials unchanged. Confirm the provider agreement for each region, collection, forecasting, display, redistribution and raw/derived retention. Check active verification evidence and real provider plan, limits, operation lookup, price rounding and score rights. Do not infer a country from an empty list. Obtain explicit owner approval before any paid stage.
2. Back up and verify the schema, immutability triggers and current policy revisions. Drain older booking writers. Rehearse on representative staging data and measure lock and disk cost. Use the pinned toolchain for release. Apply the migration with the migration principal, generate the compatible client, verify drift and apply only missing column/table grants for the actual role mapping. Preserve existing v3 discovery, observation, usage, account and allocation rights. Deploy compatible web, football and publisher versions with optional paths off.
3. Verify the admin-only denial path, historical reads, private ownership, manual codes, both themes and locked previews before enabling any caller. Enable `GOAL_HINT_COUNTRY_PRICING=true` only with validated target defaults and existing public odds rights. For synthetic or explicitly approved staging inventory, set `GOAL_HINT_FIXTURE_UNION=true` and `GOAL_HINT_CATALOGUE_APPROVALS` to a server-only JSON array. Each unique country entry requires country, providerKey, the matching 64-character lowercase hex evidence, rightsRef, UTC expiresAt, ttlSeconds from 60 to 3600 and reviewed seasons containing seasonId UUID, exact league and competition country. Duplicate, missing or expired approval fails closed. These values declare external reviews. They do not establish a license.
4. Confirm the key named `GOAL_HINT_MANAGE_BET_CODES_API_KEY` through the existing secrets policy. `GOAL_HINT_BOOKING_DAILY_CREDITS` and `GOAL_HINT_BOOKING_MONTHLY_CREDITS` default to zero. `GOAL_HINT_BOOKING_RESERVE_CREDITS` defaults to two. Check actual usage and preserve headroom for readback and recovery as well as booking. The client admits integer fiftieths of a credit, estimates two credits per book and reserves one for readback. It caps response bodies at 8 MiB. Unknown charges stay unresolved until affirmative provider evidence. Leave `GOAL_HINT_ADMIN_BOOKING` off until administrator access, exact leg proof, operations and real allowance are verified.
5. With owner authorization compare the same approved Uganda snapshot against the existing gap searches first. Review every ambiguous, deferred, withdrawn and unmatched row. Check that new source links preserve the UUID. Compare manifests to terminal refresh outcomes, coverage and risk audits. Require an authorized early-play and regulation path before any bookmaker-only result-based recommendation. Expand countries only after independent verification.
6. `GOAL_HINT_EARLY_PREPARATION=true` is opt-in. Keep the ordinary 02:25 forecast, 02:30 publication and 02:36 audit limits. `GOAL_HINT_ROLLING_PUBLICATION_HOURS=1` or `3` requires both regional pricing and `GOAL_HINT_WORKER_SETTINGS=true`. The first half hour of a due hour from 03:00 through 23:00 Kampala is eligible, with three-hour slots anchored at 03:00. At midnight ordinary preparation takes over. Verify the actual UTC launcher and a single active writer. Check hourly imports, queue depth, execution deadlines, 60-minute lead, risk and cap checks, original ranks and distinct slot receipts through an ordinary night and the following day. A dated exception is never a rolling authorization.
7. Keep `GOAL_HINT_SLIP_AI_SHADOW` and `GOAL_HINT_SLIP_AI_ASSIST` off. If separately authorized, review settings, credentials, proposal constraints and AI budget under [the AI runbook](../slip-ai.md). Never infer permission to activate assistance from a successful shadow run.

### Diagnostics and rollback

Start from UUID and kickoff, then country, target verification ID and run. Compare BookmakerCollection state, pages and reason counts, BookmakerEvent scope/expiry, BookmakerFixtureLink, BookmakerObservation and working availability. Check manifest membership and the terminal refresh outcome. Compare the active cycle and accepted revision with OfficialBestPickRevision, RegionalBestPick and risk audits. An empty band can reflect raw probability, age, risk, capacity, repeated claims, lead time or a bounded search. Review `automatic-discovery`, `automatic-publication` and `automatic-append` events, held claims and usage rows before any intervention. For a possibly paid mint, compare the original key to the provider operation, book history and exact load-back. Never resubmit a pending purchase as a new mint.

Stop on ambiguous joins being promoted, country leakage, grant failures, missing evidence, quota drift, repeated billing, unstable snapshot counts, early-play incidents, stale price application or harm to live queues. Disable assisted and shadow work, rolling publication, early preparation, union collection and admin generation. Drain under the existing coordination locks, reconcile held operations, then return to an approved compatible worker pair and reader. Retain the nullable ID schema, receipts, ledgers, claims and historical slips. Do not restore old fee-based generation.

### Remaining engineering and acceptance gaps

- No hosted data sample or authorized paid provider account was used. The catalogue collector uses a bounded horizon, strict known-season roster, stored receipts and a single collection per target/time bucket. Interrupted scans restart on a later eligible collection. They do not resume at every saved remote offset. A global index, unqualified region or ambiguous roster requires further review. There is no guaranteed real catalogue completeness.
- Raw event bodies expire logically and subsequent collection clears expired bodies in bounded batches. A continuously scheduled approved purge after switch-off and provider-specific retention validation are outstanding. The live feed, licensed score adapter and correction workflow for unlinked occurrences are unqualified. The synthetic adapter does not enable live result writes.
- No authorized end-to-end benchmark covers all union forecasts, card/filter parity, regional decision yield, charged operations or first publish. Current rolling eligibility uses recent forecast or quote timestamps and shared claims. It is not a durable per-outcome change cursor. A later pass may revisit a recent change or defer work across a missed slot. Per-account pacing across independent processes, failover after every paid transition and confirmed-failure reattempt policy need staging proof. Failed admin identities stay closed. Historical reversal is an operator helper, not an automatic ledger sweep.
- Automated publication of bookmaker-only fixtures, broader retention and measured end-to-end performance remain pending their evidence gates.

## Baseline failure inventory

The following Node tests failed in the clean archive. “Both” also failed in the two comparison runs. The one Windows skip was the POSIX directory/file mode check. The temporary missing-Host test failure is described above.

- Both · analytics preserves historical feature identity and normalizes old route segments
- Both · legacy analytics sign-in redirects without authentication, sign-out clears both hardened cookies
- Both · the dedicated Best Slips route streams its valid shell before archive reads
- Both · Best Slips browser Flight commits the exact controls without a server archive read
- Both · Best Slips reads the published cohort once and projects it after the latest access check
- Both · Slips opens Goal Hint by default and respects explicit sources and existing Tipster links
- Both · Best Slips keeps the original controls and an unknown total when the archive or access read fails
- Both · account actions, recovery and slip sharing use the agreed locale vocabulary
- Both · localized account, help, privacy and terms messages contain no retired wording
- Both · application authentication copy is defined in locale files
- Baseline only · Next.js rejects a transitive server-only import into a client bundle
- Both · equal versions refresh observation prices (052) without replacing forecast content
- Both · missing, stale, unmapped, low-confidence and excessive-tail candidates abstain
- Baseline only · Next rejects direct generated Prisma imports from an actual Client Component
- Both · startup validates both page and unrestricted summaries with one captured clock
- Both · the interactive match HTML streams before optional insight summaries resolve
- Both · Clear filters restores the fixed Today window and removes custom time bounds
- Both · canonical origin is fixed and genuine pagination retains its dated page identity
- Both · page metadata has independent social fields, real canonical pagination and honest unavailable indexing
- Both · sitemap shards preserve stored lastmod, advertise each bounded shard and propagate reader failures
- Both · the home page stays indexable on an empty or uncovered day, dated archives and failed reads do not
- Both · home identity and breadcrumb structured data use canonical URLs and visible names only
- Both · fixture detail pages index historical coaches against the exact fixture and lineup teams
- Both · framework root redirects reach Matches directly on both canonical and www hosts
- Both · root and locale home routes open Matches without reading account or subscription state
- Both · the hourly reader memoizes in-flight league queries and skips cutoff fixtures
- Both · allowlisted authenticated members receive full content without a subscription while ordinary no-password rows remain invalid
- Both · authentication and logout land on Matches while role-specific deep links stay constrained
- Both · configured admin numbers require the environment password and land on Matches
- Both · HTTP login reports when another device was signed out and rejects its stale cookie
- Both · completed login goes to localized Matches for every role and restricted sessions complete their required step
- Both · verification and recovery can resume explicit checkout, while login and signup open Matches
- Both · verification and recovery preserve allowed shared returns, while completed sign-in and signup open Matches
- Both · HTTP registers a usable member immediately and preserves a restricted HttpOnly reset cookie
- Both · published slip returns survive sign-in and required verification without accepting extra parameters
- Both · signup completion goes home while keeping pending accounts restricted
- Both · successful verification goes home regardless of the supplied return destination
- Both · successful password reset goes home regardless of the supplied return destination
- Both · member password sign-in preserves phone normalization, bounds/whitelists input, and never puts a phone in a URL
- Both · abandoning verification clears its session and returns to Login without accepting arbitrary redirects
- Both · provider controls, payment identity, support contacts and message templates are protected
- Baseline only · the root not-found page renders its styled shell even when Next omits the root layout
- Both · endpoint ignores cookies and query parameters, reads one fixed anonymous page and permits only its projection
- Both · tests\page-loading-performance.test.mjs
- Both · an unfinished card without a published forecast shows why, not a lock
- Both · home entries permanently redirect to Matches while preserving complete bookmarked and native form queries
- Both · the root layout, public shell and public pages ship no phone library, country list or owner dashboard styles
- Both · Matches page defaults reach the stored read while retaining viewer eligibility and explicit choices
- Both · the archive uses the default feed order and accepts an explicit latest-first link
- Both · a future named Matches date sends the mixed fixture scope to the stored read
- Both · every Matches list and streamed summary uses the same official priced pick scope
- Both · browser metadata uses only the canonical route, while a crawler reads the actual list for its status
- Both · configured Matches Flight returns its loading boundary and metadata before the stored list
- Both · only the transient initial browser document schedules a quiet retry
- Both · validated public filters can stream while redirects and data-dependent status paths stay synchronous
- Both · shared-slip login and signup open Matches while verification and recovery preserve eligible returns
- Both · Builder uses only a fresh, sealed exact offer for Result and Total Goals while retaining both combination forecasts
- Both · every Best Slips result chip retains its period and odds band and restarts pagination
- Both · Builder uses only the exact priced 1.5 outcome from a sealed forecast and preserves it through slip history

The Python baseline and final run both failed `test_no_later_migration_creates_a_single_statement_trigger`, `test_checkout_network_overlay_preserves_topup_and_alternate_amount_constraints` and `test_shulekeeper_overlay_verifies_additive_identity_before_recording_the_migration`. The archive alone also failed `test_overlay_checksum_and_application_grants`. Historical migration checks and unrelated assertions were left unchanged.
