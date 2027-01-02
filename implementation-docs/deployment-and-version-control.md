# Deployment and version control

## 2 January catalogue and Builder follow-up

Staging and production serve web commit `30a480181e0e69b7206d82cf7753a1d7e6a2c8e1`, Next build `y6e1itq9mE7prB9BfQgRu`, from archive SHA-256 `c04e731071352b073bb0802bf4e801165afe1094a55901c5bd4a0e792eed23bb`. Both verified 121 migrations and passed the hosted Chrome gate with zero page errors. Production paginated Matches to 150 rows and displayed ten slips. These checks did not exercise an authenticated Manual Build session.

The production football worker and publisher run `3a3bb32ddbb3b64fa1c19dfa66204af5d3a8b434`, paired under the existing locks. The previous process still used `c26a59dd` even after the selector advanced; it was drained before the replacement started. The web and worker profiles have 28 reviewed Uganda league-season mappings. A bounded collection linked 97 of 219 events and deferred 122. The following one-off publication run found 96 fixtures with supported prices and 168 eligible selections, but published no slips because coverage was partial and the search limit was reached. [Collection and timing evidence](../next-js/docs/reports/fixture-union-2027-01-01.md#expanded-uganda-discovery).

The final full Node suite reported 4,123 tests, 4,066 passes, 56 failures matching the recorded baseline by name and one skip. The focused feed, fixture-union, lint and type checks passed. The Python suite earlier reported 242 tests and three recorded baseline failures. The new supported-filter query was measured against production data, but the signed-in browser path remains to be verified.

The Uganda catalogue pilot qualified page insertion and refresh with the hosted staging role under existing column grants. Production selected the matching `c26a59dd` football and publisher packages and loaded the reviewed scope from its protected worker and web profiles. The 2 January 03:30 Kampala check persisted 220 events and linked 18 existing fixtures. A separate one-off daytime rerun finished at 03:18 with zero new slips or booking claims. [Pilot evidence](../next-js/docs/reports/fixture-union-2027-01-01.md#uganda-pilot-and-least-privilege-write-repair).

Staging and production serve commit `c26a59dd0973960adbfd3f13feb11279cec9aba4`, build `b8HzWDmIbqQfwEFAfm0jy`, from archive SHA-256 `4c65fa1ff76aeb5ff99c525a8100f5b872994987b33dd8c946d466b9436746b7`. Each verified 121 migrations and passed hosted Chrome with zero page errors. Production paged Matches to 150 rows. Matches and Manual Builder returned HTTP 200 in both environments. The initial production preflight flagged a rollback profile inside the active release. Moving that backup to protected storage let the cutover pass. The new production web profile retained the Uganda catalogue approval and the daytime rerun remained a one-off.

## 1 January fixture union and strict booking release

Staging and production activated commit `5eafe249aea62ff67222048c6a55101aed057a50` and build `QhaIMk4IyGwpfVDqu_JPV` from the same archive with SHA-256 `4653fe58c31b94fc2f9c25b2c2679c618c844961b1e562c738d75f17f526afaa`. Both verified migration 121 and the scoped application grants. The fixture migration used InnoDB, online DML and a 15-second metadata lock wait.

Both Chrome gates passed with zero page errors. Production continued Matches to 104 rows and displayed five archived slips. The Matches, Slips, Builder and guest session endpoints returned 200 on both hosts. The signed-out Generate action returned 401. Optional rollout switches remain off. Retain schema-compatible readers and workers during rollback. [Implementation report](../next-js/docs/reports/fixture-union-2027-01-01.md) and [scoped grants](../next-js/docs/deployment/fixture-union-grants.sql).

The subsequent activation trial configured catalogue intake, administrator generation, early preparation, hourly rolling publication and AI shadow in the staging web profile. Health checks passed after Passenger restarted. Staging lacks a reviewed catalogue scope, approved odds access, provider credentials and a publisher schedule. The batch runtime limits live overnight processing to production profiles. Controlled checks exercised the Kampala slot, early preparation, missing evidence, access denials and Local Engine fallback. AI assistance stayed disabled.

On 2 January at 02:47 Kampala, production enabled early preparation in the football worker profile after controlled staging checks verified midnight eligibility, receipt gating, retry safety and the dated exception fence. The production policy and TLS database preflight passed. The old process drained and a single worker on the same release became ready at 02:48:31. Results and live details polling restarted. The publisher pair still resolves to the same commit. The first ordinary batch with the switch is scheduled for 3 January at 00:00 Kampala. Catalogue intake, automatic administrator generation, hourly publication and AI remain off in production pending their live staging checks.

## 31 December Tipster slip action outlines

Staging and production activated web commit `aae7c1d1086001c923d1e9c4e5a6b9f495f067b2`, Next build `SqgqA9A7JEynskJpvYTia`, from the same 57,576,434-byte archive with SHA-256 `b7be5558cd5582507793d709ea35d178fb584b0f965e28bf16d2a726d1d02fe8`. Both verified the unchanged 120-migration ledger. Production's hosted Chrome gate loaded 52 Matches and four Slips, continued Matches to 54 rows, and reported zero page errors.

On staging, synthetic administrator and Tipster feeds checked Copy Slip and Manage Booking Codes at 320, 390, 1024 and 1440 pixels in light and dark themes. All 16 combinations showed solid outlines, a fully visible Tipster ID, nickname-only ellipsis and no horizontal overflow. The synthetic run performed no hosted account actions or database writes. The broader audience helper passed guest and unsubscribed views but stopped on a subscriber button remount; an isolated administrator run later stopped at its expanded-selection assertion. Those checks did not complete their remaining interactions. Type checking, the theme contract and targeted lint passed. For rollback, use the approved restore flow with the prior verified `4c76e79f81761cf4eb0951143a9a0d49ad4bdb94` archive.

## 31 December Slips and administration release

Staging and production passed hosted verification for web commit `4c76e79f81761cf4eb0951143a9a0d49ad4bdb94` and Next build `-nE7O91zVypenjgHGQfxw`. Both used the same 57,575,596-byte package with SHA-256 `828e5622c7b1c075170b4e292ec1c550e5bf9ebd9ee403b1cacb8aba92ff2958`. Staging showed its expected empty source feed with no browser errors. Production returned four slips and loaded matches in 50 plus four rows, with no page errors. No new migration was introduced. Private interface references were excluded from release history.

Production switched the football worker and paired stored publisher to `4c76e79f` after both checks passed. The previous process shut down gracefully. Cron restarted the worker at 09:50 UTC with both pollers, and continuous result polling succeeded. Staging provider jobs remain disabled. AI requests and AI revisions were both zero. No AI credential was installed and the saved risk revision remained unchanged. The Uganda recovery timers retain their dedicated `54969c02` publisher through 31 December. The saved 2.00 odds floor stayed intact. At 13:00 EAT discovery processed 29 of 31 forecast fixtures, confirmed support on 19, and found 22 eligible individual picks. Coverage remained partial, so the preview correctly withheld publication and reported zero new slips. The 15:30, 19:00 and 22:00 retries remain scheduled. Each retains the existing risk, budget, 2.00 odds and verified-price requirements.

The [interface verification](../next-js/docs/slip-refinement.md) used synthetic data. Lint, type checking, theme checks, the production build and focused tests passed. The full application suite recorded 4,052 passes, 56 failures and one skip. All 56 failing test names match the baseline. The independent deployment script suite passed 239 of 242 tests. Its three checksum failures were reproduced on the baseline.

For rollback use the approved restore flow with the prior verified `cce71a19` web archive. For jobs restore the previous `1a18941a` pair under the existing locks and recheck both launchers. That older worker lacks the repaired discovery writes. Keep the AI switch off and preserve booking reservations, published records and audit ledgers.

## 31 December discovery repair

Both web environments verified `cce71a19`, Next build `Oqp_ZGkQ--4_Ocf3PYqoU`, SHA-256 `d85994e563589cacdf36a7d2689479453497cd802b692466a06ffb3aeed30d29` with 120 migrations and no Chrome page errors. The dated publisher used `54969c02` for the wider discovery pass under the existing lock and credit limits. The production web reader accepts verified same-day recovery through 31 December. AI remains disabled. The owner usage reconciliation code needs narrowly scoped ledger updates and scheduled audit reads as described in [the grants file](../next-js/docs/deployment/worker-settings-grants.sql). Existing hosted web profiles have the necessary rights.

## 30 December contextual risk and worker settings release

Staging and production verified web commit `1a18941a63109cf96b31bebd37d7d9d5d58f92d6` and Next build `iBWqkMmc9gFoAK7qzhh5K` from the same 57,526,390-byte ZIP with SHA-256 `c1d6fa5d15cc918ec9f4ef8a915c15f497ceda54fe2ee8cbeb1c0c9e09222381`. Both ledgers verified 120 completed migrations. The additive `20261230160000_worker_settings` migration created a coordination row, settings history and bookmaker observations. The separate `20261230163000_slip_ai` migration added empty configuration and usage tables. Schema and policy backups preceded both migrations. Production retained risk revision 4. Staging continued to use code defaults.

The web profiles use `GOAL_HINT_CONTEXT_RISK=enforce`, `GOAL_HINT_COUNTRY_PRICING=true` and `GOAL_HINT_WORKER_SETTINGS=true`. Anonymous requests to both new owner routes returned 401. The public odds ranges returned revision zero. Chrome verified the Matches and Slips lists, navigation, history return and performance summaries with no page errors. Staging returned empty lists and retained noindex. Production loaded 100 match rows through pagination and four slips in the qualifying view. The production cold Matches summary took 14.6 seconds. Load under concurrent traffic remains unmeasured. After hydration, Chrome opened the Slips odds filters on both sites at 390 px in light mode and 320 px in dark mode. Neither view overflowed horizontally.

The production football worker and stored publisher use the same source revision. Their reviewed archive SHA-256 is `599d7fc98773ec3ad1d891fa839ace87403e2e1a70d12c880b70d018b6f62c07`. The football and publisher profiles use the same flags as the web. Only the worker and publisher needed additional [table and column grants](../next-js/docs/deployment/worker-settings-grants.sql). Both environments already granted their web account schema-level reads and writes. Web and migration TLS connections and cross-environment denials were verified. The read-only publisher probe found one default target and revisions 4 for risk, 0 for worker settings and 0 for AI. No model credential was added and no paid review or booking was triggered for testing.

For rollback, disable AI, restore switches across all three runtimes and retain the additive tables. Preserve existing seals and claims, then reconcile open bookings before considering any binary rollback. A binary restore must account for the expanded migration ledger and the version 3 reader. The previous web package was `67c16b55` and the previous worker pair was `b1cfd353`. [Rollout, tests and limitations](../next-js/docs/goalhint-improvement.md) · [AI configuration](../next-js/docs/slip-ai.md)

The football worker drained in 20 seconds. Its replacement reported ready at 23:39 Kampala. The temporary deployment supervisor then drained before the 23:45 cron handoff. The regular supervisor started one worker, both pollers started and a result poll completed. The first in-play odds update reported partial coverage. No manual publication or provider replay was run. Scheduled discovery, booking, publication and settlement with the new flags remain to be verified in an ordinary cycle.

## 30 December Builder and Slips release

Staging and production verified web commit `67c16b55d409cfaaa5de83ff150041ce9e122ff7` and Next build `G2k8dWpKz--YoDpwUFFCn` from the same ZIP with SHA-256 `78c771a7f468754eeda5ae0b7be01a3b8f9f007dd5cabfc015c7ac745d03ad96`. Both hosts verified all 118 migrations. Staging retained its `noindex` header. The Chrome release checks recorded zero page errors on either host. Staging returned empty fixture and slip lists. Production reported 99 matches in the summary and displayed three slips in the qualifying view. This release was web only. Hosted Builder, Matches and Slips filter interactions passed at 390 and 1280 px in light and dark themes on both hosts. Production also verified that Share and Expand operate independently and have matching 28 px frames with 1 px outlines.

The isolated Chrome fixture exercised Builder at 320, 390 and 1280 px in light and dark themes. It verified draft edits, preset reload, bookmaker scope changes and matched badge heights. Simulated Slips roles covered independent Share and disclosure controls and existing booking actions. The tipster booking dialog had an intermittent focus failure in the combined role run and passed the isolated rerun. The keyboard check used a shortened viewport. Account-dependent actions used fixture data and mocked responses.

Lint, type checking, the theme contract and the standalone build passed. All 220 MySQL-backed Slips tests and all 81 focused filter and bookmaker tests passed. The full suite reported 4,029 passes, 58 failures and one skip before the manual draft template assertion was updated. The 283-test rerun reproduced exactly the same 57 failures as the previous development commit, and the updated draft assertion passed.

## 30 December slip coverage release

Staging and production both verified web commit b1cfd353e7d13dd7fcbe7bccd44c055474ec4d7d and Next build pjsttnqCZNaVaXlcuFP17. The same clean archive (SHA-256 da58493391b5fc159c019f310ae71187bceca76d0658be2eebf502a74f06a44b) verified 118 migrations with no schema changes. Chrome recorded zero page errors on both hosts. Staging had no fixtures. Production paged through all 138 matches and showed five slips in the previous day's 5-10 band. The current day had no published slips during preparation.

The worker and publisher passed the isolated launcher test, both client imports, 92 hosted tests, a read-only staging preflight, production access checks and both release pair checks. The production selector moved from 245e30f8 to b1cfd353. The previous worker shut down cleanly, the replacement reported ready at 00:15 Kampala and both pollers reported active. The same preparation job resumed on attempt two. The first reconciliation found 65 fixtures with eligible prices and deferred 23 recent empty responses under the provider cooldown. No provider failures were reported. Early bookmaker discovery and final publication were still pending at verification. Staging provider jobs remain disabled.

The [holdout replay](../next-js/docs/reports/risk-holdout.json) used 536 recorded offers from 92 fixtures on 27-28 December. Using identical inputs and 15,000 search nodes, the prior selector returned zero qualifying slips. The new selector returned two in the 2-5 band. The six-leg slip won and three of four legs on the other slip won. Results matched under the default policy and production revision 4. The latter allows 50 legs. Neither policy changed. The sample cannot establish live coverage, accuracy or profitability.

Lint, type checking, Prisma validation, the theme contract and the standalone build passed. The 198 focused checks and MySQL-backed publication (150), odds (67) and slip (220) suites passed. The full run had 4,030 passes, 57 failures and one skip. All 57 failures reproduced by name in the previous development commit 8208bba3. All eight failing migration tests from the 242 script checks also reproduced there.

## 29 December selection risk and slip settlement

Staging, then production, activated web commit `245e30f87ea456d01348eb0697c2b904c1b88d3c` with Next build `nDsQGjT_IYUXNWAvwVwkP` from one isolated release archive (SHA-256 `666b2430e219f441578c60c754753496c5b8fd75f32446c9661463d78967dd98`). Both applied the additive `20261229160000_selection_risk` migration and verified 118 migrations. Both web profiles read policy revision zero and the audit table over TLS. Anonymous requests for risk settings received HTTP 401.

Hosted Chrome checks returned zero page errors. Staging had no fixtures. Production paged through 106 matches and 24 pending slips. On production, widths 390 and 1280 in both themes showed equal 28 px header buttons, five Higher risk and three Speculative labels in the first 20 slips, with no horizontal overflow. A simulated owner exercised policy editing locally in both themes. No hosted administrator settings were changed.

The two production service accounts received [policy read and audit insert privileges](../next-js/docs/deployment/selection-risk-grants.sql). The football and publisher packages include the generated Prisma client and use the active dependency and approval directories. Both imports, 43 hosted tests, the launcher fixture, candidate pair, rollback pair and football database checks passed. The previous worker drained before restart. Exactly one replacement ran from `245e30f8` and reported ready at 16:18:10 UTC with history import off. Live result polling completed and the match details poller entered its active state. Staging provider jobs stayed off. The next scheduled forecast and publisher cycle and its risk audit writes remain unverified.

Local lint, typecheck, theme contract, 220 slip tests, 224 targeted checks, 24 completion and shadow tests and 146 publication tests passed. These sets overlap. Two isolated publication tests skipped because the required MySQL binary was unavailable. The publication integration fixture was updated separately to include the new schema, grants and eligible selections. The [historical comparison](prediction-engine.md#historical-comparison) found negative flat-stake returns and no qualifying simulated slips. Empty bands can be expected.

## 29 December slip filters and header actions

Staging and production activated web commit `fdc5622cb31958333cddc8a6565c63ee39f71680`, Next build `IzZFHqT7yBAE3FHILVKgt`, from the same archive with SHA-256 `a7a7209888823123644892c47f8ebe66a7332c0bf1538cbf3a49d3a6f69ba6a7`. Both verified the unchanged 117-migration ledger and passed the hosted Chrome feed gate with no page errors. Staging feeds were empty. Production paged Matches from 50 to 106 and Slips from 20 to 24; an anonymous mobile check confirmed populated country and country-scoped league menus and equal-height slip header actions.

Local lint, typecheck, theme contract and all 220 slip tests passed, as did focused filter, kickoff and hosted-gate tests. Fixture browser checks covered both themes, mobile and desktop widths, fine and touch pointers, selector drafts and representative slip audiences. The full unit suite had 4,020 passes, 57 failures and one skip; many failures appear unrelated or based on older expectations. The legacy slip-rendering script also failed an assertion expecting a native disclosure element. Real authenticated hosted workflows, populated staging slips and physical device keyboard behavior were not verified. Windows denied replacement of the default local release ZIP, so the same verified artifact was built in an isolated worktree for both deployments.

## 29 December previous-day slips fallback

Staging and production activated web commit `0f68c309a45d2a6934939b05167a068c9a223f93`, build `B3DP2-BxsLfp4VGo4Ep18`, from archive SHA-256 `3d337186296d20e9b0f7bcebc9ef68f0037c07a3a3e1037ff4b71130c0f56cb7`. Both verified all 117 migrations and passed the hosted Chrome feed checks without page errors. Production showed 73 slips in the default feed and paged from 20 to 60.

At 00:34 Kampala on 29 December, the default Goal Hint API returned 73 slips from 28 December, matching the previous-day archive while today's publication was pending. The Today filter still included an unresolved older slip under its existing rolling rules. Controlled-clock tests cover replacement when a current publication appears, including pagination and access gating. The football and publisher pair remained `27559b57` and its preflight and schedule passed after the web deployment. The first scheduled publication remained pending at verification.

## 29 December overnight slip worker rollout

Production selected football and Best Slips publisher commit `27559b5792c2018f9cbfc848a7cb42f1a8ca82a2` from source archive SHA-256 `472526600d9ca1f83bdae6e332109fdfe909a91e02f59ae4e3b114c59445ec24`. The prior `ef45fa89` pair remains available for rollback. The web reader remains on its compatible `ef45fa89` release. The worker rollout required no schema migration.

The production publisher received the [column-level read grants](../next-js/docs/deployment/staged-best-slip-grants.sql) on `DurableJob`, `RunFixture` and `FixturePickPrediction`. The read-only preflight used the dedicated publisher account with required TLS, checked the 103 linked fixtures for the 29 December batch, and verified the Uganda default bookmaker and stored availability reads. The staged candidate passed its separate read-only staging database preflight. Local qualification passed 169 publication and pre-match tests, including isolated MySQL, plus TypeScript, targeted lint and the hosted launcher harness.

The former football worker drained gracefully. The new worker reported ready at **00:10:03 Kampala** on 29 December, resumed the early preparation job and showed active results and match-details pollers. The verified launcher resolves the matching publisher package. Cron is active in UTC, with the next ordinary publisher invocation at **01:45 Kampala**, the publication cutoff at **02:30**, and audit at **02:36**. Production Matches and Slips returned HTTP 200. This verifies deployment and readiness. The scheduled run had not yet produced a publication result at verification.



## 28 December slip quality and Builder release

Staging and production activated `ef45fa89e9df8bf0c29c404ab66955a2fa6fe26e`, Next build `kzJQdQtgDeHHdOQj3egGa`, from archive SHA-256 `050175031314a6c0f0a834493a4e28d14ed2aa11b7ff26d56f7f69dc3b6b4d12`. Both checked the existing 117 migrations and passed hosted Chrome with zero page errors. Production rendered 23 initial combined slip cards and loaded more through 63. Focused staging Chrome checks used simulated member responses and verified Copy Slip ownership, clipboard contents, the earliest-kickoff timestamp and Manual Build's civil-day match filter in both themes at phone and desktop widths. The calendar rollover also passed a controlled-clock test.

The production football and publisher selectors use the same commit. The previous worker completed graceful shutdown at 18:54:46 Kampala. The new worker was ready at 18:55:03, attached the result and live-detail pollers and completed result polling. Read-only publisher preflight verified the Uganda default, enabled daily batch, 85% selection floor and five daily slips per band. It read all 73 historical Uganda slips from 28 December. The next ordinary publisher window is scheduled for 01:45 Kampala on 29 December and its outcome is unverified. Staging provider jobs remain disabled.

The generation, odds bands, kickoff and ownership tests passed with the revised fixtures, along with TypeScript, targeted lint and the isolated MySQL publication checks. The broader suite recorded 58 failures reproduced on the earlier baseline and five fixtures with the old selection floor. The five fixture tests passed after updating them to 85%. Existing version 2 append records retain their original threshold. Keep a reader that understands version 3 when rolling back a worker after it has written new publications.


## 28 December forecast refinement promotion

Staging activated web commit `a490e6fa0dc9462cc6f2fb1c27c582d1ebaae576` with Next build `gU6JGLQxYboXvxyJXkQys`. Its 117-migration ledger and hosted Chrome checks passed, including both feeds with empty staging data. The archive was built from a clean checkout using Node 24.18.1 and npm 11.16.0. Windows denied replacement of the default local ZIP, so the verified artifact used a commit-specific path.

Production received the same candidate and passed migration verification, but the hosted browser gate found more than 20 visible initial Slips cards and rejected activation. Both source feeds can contribute a page of 20 cards to the unified list. The hosted gate in source now accepts up to 40 initial cards for that combined view while retaining the 20-card limit for the single-source view. The receiver restored web commit `7d817712`. Its rollback smoke reported the Matches summary unavailable, although subsequent production and staging Matches routes returned HTTP 200. The subsequent `52bf0b58` release reused the qualified build and passed Chrome on both hosts with zero page errors. Production showed 21 initial combined slip cards and paged to 61.

The remote development, staging and production Git branches were fast-forwarded to `a490e6fa`. At that point the restored production web release was behind its branch, and the production football and publisher pair still ran `a52fbdd5`. The later release recorded above completed the paired deployment.


## 28 December batch and audit recovery

Staging and production activated web commit `7d8177126dcc63d20be2397d3e829c0946c05b7a`, build `kvivRD82Nvb-ojcT1Xz2f`. Both verified the existing 117 migrations and passed the hosted Chrome gate. Production paired the matching football and publisher packages; its worker preflight, configured bookmaker rights and budget, corrected audit and both live pollers were verified. The old worker did not exit within 60 seconds of SIGTERM and was stopped after identity verification. Its durable jobs retain their existing recovery mechanisms. The owner approved the restricted football discovery grants documented in the [grant inventory](../next-js/docs/deployment/bookmaker-availability-grants.sql). The 29 December ordinary batch remains the first live verification of the corrected processing gate.

After verified provider comparison, the paired football and publisher advanced to `c6bca2266fe5400f1937d67e619c439e3a414922` for four specific event-name aliases. Local and isolated Linux booking tests passed, the pair and worker preflight passed, and both live pollers resumed after the previous worker again required a forced stop following an unsuccessful graceful drain. The one-day late publication booked and published six Uganda slips at 03:31 Kampala. The production public archive returned all six; all had verified booking timestamps and stored codes, 30 distinct pick claims and at least 448 minutes between append and kickoff. Provider usage for the date was 16.74 credits. The audit continues to report `deadline` for the missed ordinary window; the successful late run does not rewrite that historical outcome.

## Summary cards and unified filters rollout

Staging and production serve web commit `b7b96e11bfbcb2a73c6ea44a723c4602b1f34165`, Next build `Td5tsGB_RD7OtX2Gz2vJE`, from the same archive (SHA-256 `51e0a12c016e5b24ac113cb3706040619087e77c90bea6de2d9af264dc634ffe`). Both verified the unchanged 117-migration ledger and passed the hosted Chrome gate without page errors. Staging had empty feeds and retained `noindex`; production loaded and paged populated Matches and historical Slips.

Hosted browser checks exercised the new Matches and Slips filters at 320, 390, 1024 and 1440 pixels in light and dark themes with simulated sessions and bookmaker or feed responses. They covered the nested bookmaker selector, default marker, selection, menu borders and multi-band submission. Anonymous bookmaker-catalog requests returned 403 in both environments. A read-only staging MariaDB check accepted the new availability join. Real signed-in hosted catalog queries and bookmaker-filtered data were not exercised. Local lint, typecheck, theme contract, 220 slip tests and 44 focused archive/query tests passed. The broader state suite passed 65 of 66 tests; its existing equal-version price-validation assertion failed. Six feed integration cases were skipped because an isolated MySQL server binary was unavailable.

## 27 December tipster and administrator slip controls

Staging and production serve web commit `bc3dc59175302f5d3139d7d384e19910a704b47f`, Next build `7Xyr0SF08_KO6yaXsh2eJ`, from the same archive (SHA-256 `93af3772e89b9885c6286d32389623b671dd3519320736da029381ae5a240f15`). Both verified the unchanged 117-migration ledger and passed the hosted Chrome feed gate with no page errors. Staging had empty feeds and retained `noindex`; production had populated Matches and Slips and completed pagination. The first production transfer timed out; its active release and public endpoints were checked before a fresh preview and successful retry.

Hosted browser checks exercised guest, unsubscribed and subscribed members, tipsters, administrators, and restricted or unconfirmed roles at mobile and desktop widths in both themes, using synthetic sessions and feed responses. They covered per-code copying and editing, owner and non-owner controls, automatic-slip management, keyboard interaction and the administrator action row. Unauthenticated requests to protected slip-copy and booking-code endpoints returned 403 in both environments. Real authenticated hosted workflows and database writes were not exercised. Local checks passed 220 slip tests, focused booking and access tests, typecheck, lint and the theme contract; publication tests passed 133 with two MySQL integration cases skipped because a MySQL server binary was unavailable. The broader rendered-slip fixture stopped at an entitled Best Slips disclosure assertion.

## 27 December subscriber slips

Staging and production serve web commit `f91474d5fcfa00dd9353716903da7d1062e0242b`, Next build `t67cuEW76xnnCVAVW9oc8`, from the same archive (SHA-256 `a20a273c17c6316520cdce81355ebe06e326eb7dde5e3675cec6c2403e947a6a`). Both verified the unchanged 117-migration ledger and passed the hosted Chrome feed gate without page errors. Staging had empty feeds and retained `noindex`; production had populated Matches and Slips and completed pagination.

Local and hosted browser checks exercised the slip audience matrix and booking-code dialog at mobile and desktop sizes in both themes using synthetic session and feed responses. They covered administrator and non-administrator Copy Slip visibility, booking-code copying, long-name truncation and dialog focus restoration. Anonymous requests to the slip-copy options endpoint returned 403 in both environments. Real authenticated hosted member and administrator workflows were not exercised. Locally, the slip suite passed 220 tests and focused copy-policy tests passed; unrelated existing failures remain in broader member-auth and tipster-slips tests.

## 27 December shared feed controls

Staging and production serve web commit `d027b0cfa57e2b7083585938fe79e18979acf012`, Next build `8UE3zQrci6-ENLZTp02Nf`, from the same archive (SHA-256 `2bbcefdcdea4a4276d547168ae2cbf02c3809d89cb1b584ca742f637adc3afcf`). Both verified the unchanged 117-migration ledger and passed the hosted Chrome feed gate. Staging had empty feeds and retained `noindex`; production had populated Matches and Slips, completed pagination and reported no page errors. The first staging attempt missed the Chrome Matches readiness deadline and rolled back; the documented recovery and retry succeeded. Both sites' Matches toolbar was checked at phone and desktop widths in both themes. Synthetic session and feed responses exercised the deployed unsubscribed ordinary-member Slips layout, subscription label and retained tipster performance in both themes at those widths. The full audience matrix was verified locally. Real authenticated hosted accounts were not exercised.

## 27 December guest feed controls

Staging and production serve web commit `c8e2efad36690e55e7bc981b0ec404889e0d6beb`, Next build `c-aAzTzvfYvFr3Bc3dPn2`, from the same archive (SHA-256 `6702c3477cd69c4d4ad8b224562309e7e596c6c0228d50539915131700ddd503`). Both targets verified 117 migrations without a migration change and passed the hosted Chrome feed gate. Staging had empty feeds and retained `noindex`; production had populated Matches and Slips, completed pagination and reported no page errors. Guest Matches controls were checked at phone and desktop widths in both themes on both targets. Production Slips was checked in both themes at those widths; the desktop header unlock and Share measured 28px and an expanded match unlock and status measured 24px. Country selection, cancellation, application and league narrowing were exercised against the synthetic fixture. Hosted signed-in workflows and populated staging slips were not exercised.

## 27 December complete evidence gate

Staging and production activated commit `e7fb85d854cc73464566ef4bcfb9a2618ee7f6ea`,
Next build `gt7_5OD4Lred4idXY6dLm`. The same ZIP had SHA-256
`3d0125e211915ca2dedf63d5f3d1f2b9c1504ff437292ead073b1a23aa3008c7`.
Both hosts verified the unchanged 117 migration ledger and passed Chrome checks.
Production selected the matching football and publisher packages. The worker
reported ready with the result and detail pollers attached and history imports off.

The new gate requires a successful linked forecast, a current prediction from
the run and an attached stored price for every selected fixture before discovery.
A read-only check against an earlier production run found 39 of 249 fixtures ready.
That run would have been held. The 27 December publication window had closed,
and no slips were published for that date. The next ordinary window begins
28 December at midnight Kampala. Its completion remains unverified.

Lint, typecheck, the focused batch tests and the isolated MySQL readiness test
passed. Publication tests passed 127 cases with two skipped MySQL cases when
run without a server binary. The separate isolated booking integration passed
earlier in the release. The default local ZIP replacement failed, so deployment
used the verified commit specific archive.

## 27 December daily batch release

Staging and production serve commit `a9f80f176d096e5331eedf43003a9a12e5811156`,
Next build `AIaK2cP6rq44LEHCPd77i`. Both verified the unchanged 117 migration
ledger and passed the hosted Chrome check. The same ZIP had SHA-256
`37f905416445a51990e59844cd2c872f13e9c0a73756562a608ba8d0e9e57de2`.

Production selected the matching football and publisher packages at that commit.
The football worker reported ready with the batch active, history imports off,
and both result and detail pollers attached. The publisher policy, odds rights
and read-only database checks passed. The obsolete 02:00 one-shot cron was
removed. The 01:45 daily supervisor and 02:36 audit remain scheduled. Staging
provider workers remain disabled.

The 27 December window had closed before activation. The production audit found
134 fixtures in the operational day, 119 with a current forecast set and 84
with a nonwithdrawn odds state. Stored target checks included 49 fixtures with
supported sections and 70 with unverified sections, with overlap possible.
There was no sealed plan or published slip for that date. The release preserves
the 02:30 cutoff. The first scheduled batch on the new release is 28 December;
its completion and per-band publication still need observation.

Local lint, typecheck, publication tests, isolated MySQL integration and the
hosted launcher test passed. The local packager could not replace its default
ZIP filename. Both hosts used the integrity verified commit-specific archive.

The bookmaker availability migration, verified publisher and global BetPawa provider are active in production. The one-month Scale plan was confirmed on the configured key. The global `betpawa` code loaded the exact selections in BetPawa Uganda. The owner approved selection support and accepted the odds difference on reload. Current publisher and data readiness are described in [activation and rollback](../next-js/docs/daily-slip-publications.md#configuration-and-activation) and the [27 December publisher update](#27-december-kickoff-window-publisher-update).

## 26 December overnight slip publication release

Staging and production activated the archive reader at commit
`a2c9e69af88963491264541c0fce10f0c9c0066b`, Next build `GSYM5O-kFslNiXd5cn7Yg`.
Both promotions used the same 54,423,587-byte commit-specific ZIP with SHA-256
`230acec263c3ef186d5a3a30f608ed778bf3df554a236f5f4bd1e30fac76efa2`.
Each host verified the 115-entry migration ledger. Both Chrome gates passed
with zero page errors, and all five archive band queries returned HTTP 200
on both hosts. For the `last7` archive query, staging returned 0, 0, 0, 0, 0
slips and production returned 20, 15, 2, 0, 0 in ascending band order. These
are existing archive counts. Production Chrome showed seven slips and 306
matches.

The publisher candidate passed the launcher and band tests in an isolated
staging layout on the host. It also passed a read-only check against the
staging database using that environment's TLS and approval settings. Staging
uses the isolated layout for publisher qualification. After verifying both
readers, production activated the matching publisher and launcher at
08:24 Kampala and paired them with football worker
`af805963695cb3254a3309368b19c949ef6c9267`. The former launcher and pair were
retained for rollback.

The isolated MySQL suite verified publication across all five bands and
duplicate prevention on retry. A read-only replay from the active production
package for the 26 December 02:15 Kampala slot evaluated all five bands and
reported `no-eligible-prices` in each. The first scheduled production window
for the new publisher opens on 27 December at 00:00 Kampala. Confirm its
actual outcomes in the next overnight log and band run records.

The standalone publisher marks new version-three append batches with
`scheduledVersion: 2`. Keep a compatible archive reader in service after
those writes, including during a publisher rollback. An older reader rejects
the added field. [Archive reader](../next-js/src/server/slips/published-slips.ts),
[publisher runbook](../next-js/docs/daily-slip-publications.md).

## 25 December Independent Best Slips generation release

Staging and production activated commit
`a5fdfafb08df5bde0c11f83064f3b7aa0145d09f` with Next build `VxXZ4uNku0mSQ-etE-GTe`. Both
promotions used the same 54,413,548-byte commit-specific archive, SHA-256
`e6af756e15bf172f26a714082c9ab0150e6571e9e0aa25c18cf80f4573fa2f5d`. The
previews showed 35 added, 301 changed and 35 obsolete files. Both hosts
verified the 115-entry migration ledger; the migration inventory was unchanged
and no migrations were applied. Windows denied replacing the default generated
ZIP, so the verified commit-specific archive was used for both promotions.

Staging `/en/slips` and its Best Slips API returned successfully with the
expected empty fixture feed. `/en/matches` returned its expected unavailable
fixture state while the summary API returned HTTP 200. Production `/en/slips`
showed six articles and `/en/matches` showed 309 matches; both summary APIs
returned HTTP 200. These routes had no browser console errors.

The source tests for the slip behavior passed (139 tests), and lint and
typecheck passed. The full `npm run check` test stage still has unrelated
failures, including Node `next/cache` resolution and localization/route
assertions.

This release record covered the web promotion. Before the 26 December rollout,
the production launcher reported football worker
`af805963695cb3254a3309368b19c949ef6c9267` paired with publisher
`a5fdfafb08df5bde0c11f83064f3b7aa0145d09f`.

## 25 December Slip cards and Builder controls release

Staging and production activated web commit
`d18a034e3b1aa2a37243ddcb6d6ac98081148be3`, Next build
`CjHCHLxYp1qDdMkhGpgpl`, from the same 54,411,887-byte archive. Its SHA-256 is
`a5e33aa11c314df707051c2731919762ad49f5f651447a53229b5c89ea06361c`. Both
previews showed 45 added, 327 changed and 45 obsolete files. Each receiver
transferred 8,639,018 bytes across 372 files, verified all 115 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

The first cold Chrome pass on each host hit the Matches summary deadline with
zero page errors. The recovery retry passed. Both hosted Chrome gates passed at
1440×900 with zero page errors. Staging returned ready summaries with its empty
fixture cohort. Production loaded 85 Matches and 10 Best Slips, and all feed
scenarios returned ready summaries. Signed-out Builder routes opened on both
hosts in light and dark themes with both tabs and without the temporary Tipster
access message. A local Manual Build fixture verified the private desktop
actions fit one equal-width row at 40px high in both themes.

## 25 December Builder recovery and mobile Copy Slip release

Staging and production activated web commit
`c9ced02f60691ea13027802ed22c0aa8885470b4`, Next build
`Nm6CAIHVs6-EbAskxbtea`, from the same 54,425,938-byte archive. Its SHA-256 is
`0647e4be9f3e6ec4b6c97dbf6fff6eb343555456f714a10e86f31305d442fb72`. Both
previews showed 41 added, 257 changed and 40 obsolete files. Each receiver
transferred 8,444,912 bytes across 298 files, verified all 115 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Both hosted Chrome gates passed at 1440×900 with zero page errors. Staging had
no fixture rows. Production loaded 85 Matches and 10 Best Slips. Local browser
checks verified private slip actions remain available through a transient
Builder access lookup failure, server-confirmed administrator access restores
Tipster publication controls, and the Copy Slip control is an accessible icon
on mobile and labeled text on desktop. Local responsive checks covered 320px
through 1440px. Hosted member-authenticated create, copy, and management flows
were not exercised.

## 25 December Shared Slip Copy and owner management release

Staging and production activated web commit
`eb03653c8501c4ddc43bafca129a651b3f739caf`, Next build
`eeshUiiLJyoB13qi0ke6I`, from the same 54,418,362-byte archive. Its SHA-256 is
`2395fe9555b58828fbe240a021e41d2c88e96ee6bdf0d445ce7e26f0297b2c04`. Both
previews showed 94 added, 293 changed and 47 obsolete files. Each receiver
transferred 9,476,069 bytes across 387 files, verified all 115 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Hosted Chrome gates passed at 1440×900 with zero page errors. Staging had no
fixture or slip rows. Production loaded 85 Matches and 10 Best Slips. Direct
signed-out checks returned HTTP 200 for `/en/slips` and `/en/builder` on both
hosts at 1440×900 and 390×844; document width matched each viewport and no page
errors occurred. Authenticated copy, owner-management, and buyer-preservation
flows were not exercised against hosted member accounts.

The signed-out layout checks passed against the deployed routes; theme rendering
and contract checks passed locally. The release archive was retained under its
commit-specific filename and used for both promotions.

## 24 December Tipster identity and Booking action release

Staging and production activated web commit
`7dfe16b3d4fc7c06da0045d975a6ea3f469f747f`, Next build
`XwdD3HZDCOyF02b-WhuTM`, from the same 53,263,955-byte archive. Its SHA-256 is
`7bab60d18918f6ea070802358432c9431a57a2527cef6620ccc82a41ac5eb1ef`. Both
previews showed 35 added, 251 changed and 35 obsolete files. Each receiver
transferred 8,040,708 bytes across 286 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Staging `/en/slips` loaded with an empty feed and zero browser errors.
Production's public Tipster card was checked at 390px and 1280px in light and
dark themes. A long test nickname stayed on the ID row and was ellipsized on a
narrow card; the identity font matched the Booking Codes label at both widths,
with no horizontal page overflow. The historical-period Goal Hint API returned
HTTP 503, so a populated system-generated card and its full-width Booking Codes
action could not be checked in the hosted UI. TypeScript and focused ESLint
passed.

Windows denied replacement of the default generated ZIP. The verified artifact
was retained under its commit-specific filename and used for both promotions.

## 24 December Slip card metadata and action layout release

Staging and production activated web commit
`19ee5db35d7c6b9390c36d36195a9a9a5f0840d0`, Next build
`4I9Zpxb8hc_Vv9qjVK7ct`, from the same 53,263,774-byte archive. Its SHA-256 is
`0d380f326e5e7f185c0935f8cbf275ec56b97e3f6813badcce266b171f591d0e`. Both
previews showed 37 added, 253 changed and 37 obsolete files. Each receiver
transferred 8,111,676 bytes across 290 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

The deployed cards were checked in hosted Chrome at 390px and 1280px in light
and dark themes. The status, Share and disclosure controls each appeared once;
date/time, odds with probability and Matches remained on one metadata row with
no horizontal overflow. The Tipster feed rendered public cards on production.
The production historical-period check returned HTTP 503 for the Goal Hint
feed, so a populated Goal Hint card could not be verified there. Staging had no
populated slip fixture. The deployed `/en/slips` route loaded on both hosts.

## 24 December Compact Slips card refinement

Staging and production activated web commit
`b0277016c3251df31a1120cca904493301de8e6b`, Next build
`hgFW6mqi277FLWidkuiAP`, from the same 53,261,423-byte archive. Its SHA-256 is
`fd6c603ff0f41c5caf9c2c6e1400c17ccd566ed0946f8976b453a62f7e3e485c`. Both
previews showed 45 added, 263 changed and 43 obsolete files. Each receiver
transferred 8,282,223 bytes across 308 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Both hosted Chrome gates passed at 1440×900 with zero page errors. Staging had
no populated fixture coverage or approved odds; Matches and Slips were empty.
Production reported 71 Matches (28 won, four lost, 39 pending), loaded all 71,
and showed five Slips (one won, two lost, two pending). Post-deployment previews
found zero added, changed or obsolete files on both hosts. Staging and production
returned HTTP 200 for `/en/slips` and `/en/builder`.

Pinned Node 24 type checking and ESLint passed. The production browser gate
qualified the deployed unified feed; the card refinement itself was not checked
against member-authenticated purchase or management flows.

## 24 December Slips UI and payment transaction release

Staging and production activated web commit
`db61a125cdb19ba68851673da5e94d591fbdce3a`, Next build
`GAncta6TUib-Z6KMNPdJj`, from the same 53,258,374-byte archive. Its SHA-256 is
`0b700e0c61ae0e6a47a925d10a7c106326b4d26f7fc307df1d4b0292a8258b80`. Both
previews showed 62 added, 393 changed and 71 obsolete files. Each receiver
transferred 9,278,374 bytes across 455 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Both hosted Chrome gates passed at 1440×900 with zero page errors. Staging had
no populated fixture coverage or approved odds; Matches and Slips were empty.
Production reported 71 Matches (24 won, two lost, 45 pending), loaded all 71,
and showed five Slips (one won, two lost, two pending). Post-deployment previews
found zero added, changed or obsolete files on either host.

Windows denied replacement of the existing default generated ZIP. The verified
archive was kept under the commit-specific name and used for both promotions.

Pinned Node 24 type checking and ESLint passed. Three focused Slips feed tests
passed. The Python script suite completed 242 tests with three failures in
migration assertions; the combined checkout and Tipster unit run completed 31
tests with one failing legacy Manual Build row-template assertion. These test
failures did not affect the hosted migration or browser gates.

## 24 December Unified Slips homepage release

Staging and production activated web commit
`076747809a25e923a1fb25f482076b669ff94cbc`, Next build
`mBAE5xATbxAQpBgWEqQ2i`, from the same 53,252,755-byte archive. Its SHA-256 is
`92aa88f7fcbfe24a4841e0704d0898df4fab0aa77b9d6753ac6361846f179f4f`. Both
previews showed 118 added, 401 changed and 136 obsolete files. Each receiver
transferred 9,857,118 bytes across 519 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Both hosted Chrome gates passed at 1440×900 with zero page errors. Staging had
no populated fixture coverage or approved odds; its Matches list and Slips feed
were empty and their summary counts were zero. Production loaded 11 Matches
initially from 72 total (two won, one lost, 69 pending) and five Slips (one
lost, four pending). Post-deployment previews found zero added, changed or
obsolete files on either host. Both `/` and `/en` return HTTP 308 to `/en/slips`,
which returns HTTP 200 on staging and production.

Windows denied replacement of the default generated ZIP because the existing
file was locked. The completed archive was kept under a commit-specific name,
checksum-verified and used for both promotions.

## 21 December Tipster builder footer refinement

Staging and production activated web commit
`b4de7edf26877145eefde2f3f677f2aa73343869`, Next build
`O5rpk4yv9MfeMeSZu5oJ-`, from the same 53,346,626-byte archive. Its SHA-256 is
`3ba98361bba9301002be991c461c19e2c082642fb712354e409d8aca5a369a7e`. Both
previews showed 30 added, 248 changed and 30 obsolete files. Each receiver
transferred 8,016,167 bytes across 278 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Staging passed the hosted Chrome gate at 1440×900 with zero page errors. Its
expected fixture coverage was empty and Best Slips odds were not approved.
Production passed the same gate with zero page errors, loading 50 of 94 Matches
and four pending Goal Hint Slips. The Manual Build, Auto Build and Tipster Slips
routes returned HTTP 200 on both hosts. Post-deployment previews found zero
added, changed or obsolete files on both targets.

The local browser check verified removal of the selection/total-odds and
free-price footer text and the reduced padding in both themes at 320–1440px.
Desktop controls fit at 1440px and remain scrollable at 1024px. ESLint and
TypeScript passed. Hosted creator, draft-save and publication flows were not
tested with member accounts.

## 21 December Tipster builder footer release

Staging and production activated web commit
`7f0b473ad36c3fe9e2b9f95ba51603edc45dc33e`, Next build
`0p5mDY04N1PE0nAoQOe17`, from the same 53,346,677-byte archive. Its SHA-256 is
`0cca52ba88de30e00db826c219a1168fd8d269085c2b43aa619b7e41d3a8d8ed`. Both
previews showed 31 added, 249 changed and 30 obsolete files. Each receiver
transferred 8,026,140 bytes across 280 files, verified all 113 required
migrations and reported no migration inventory change. No migration or worker
release was applied.

Staging passed the hosted Chrome gate at 1440×900 with zero page errors. Its
expected fixture coverage was empty and Best Slips odds were not approved.
Production passed the same gate with zero page errors, loading 50 of 91 Matches
and four pending Goal Hint Slips. The Manual Build, Auto Build and Tipster Slips
routes returned HTTP 200 on both hosts. Post-deployment previews found zero
added, changed or obsolete files on staging and production.

Local browser acceptance checked the Auto Build and Manual Build footers in
both themes from 320px through 1440px. At 1440px the desktop actions fit on one
row; the narrower 1024px slip panel keeps them reachable in a horizontal row.
ESLint and TypeScript passed. Hosted creator, draft-save and publication flows
were not exercised with member accounts.

The default Windows archive destination denied atomic replacement of its
existing generated ZIP. The completed archive was retained under a
commit-specific filename, checksum-verified and used for both promotions.

## Manual Build filters and scrolling release

Staging and production activated web commit
`5bef98461f18f14ae3198bd2e4b1ab53d59c609d`, Next build
`1IjfLIalE3GZc9vCo3VrJ`, from archive SHA-256
`cac19e15a6797cdf53f076afc97560ce8dd0efd9e85d06e795e7b975ceef598a`.
Both verified the existing 113 migrations without applying migrations. Both
Manual Build routes returned HTTP 200, and the hosted Chrome checks reported zero
page errors. The authenticated Tipster workflow was tested locally using mocked
services; it was not exercised against hosted accounts.

## Desktop Manual Build layout release

Staging and production activated commit
`82f96f6bb76439c4c1178d923e7189af9b2cbaba`, Next build
`uszNRxkDgs3Uek4AspRtQ`, from archive SHA-256
`2b45b184521e09c4d8f0fd84052dd2994105e1bfd08f61893d47a6e441e9d8bc`.
Both verified the existing 113 migrations without applying migrations. Both
Manual Build routes returned HTTP 200 and the Chrome release checks reported zero
page errors. Production verified populated Matches and Slips lists. The hosted
authenticated Tipster editing and publishing flow was not exercised.

## Purpose and scope

Use the [hosted release runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion) to promote or restore a web build. Identify the running web app by its active receipt, football by its selector and ready event, and Best Slips publication by its own launcher and slot result. Dated rollout entries below record verification at the time of each release. [Server and worker operations](server-management-and-worker-optimization.md).

Before enabling the opt-in pre-match batch, deploy the matching web reader and staged plan migration. The football role writes private plans and reads existing allocations. The publisher role reads the plan and successful process receipt before it uses its existing append grants. Verify both private worker profiles and the publisher cadence separately from the web build. [Batch operations](server-management-and-worker-optimization.md#pre-match-batch), [Role grants](../next-js/docs/deployment/staged-best-slip-grants.sql).

The source writes staged plan version 3 for independent odds bands and longer automatic slips. Apply `20261206120000_longer_automatic_slips` before activating the compatible publisher. The migration expands the snapshot constraint for append batches within the existing publication tables. The compatible publisher also activates previously sealed versions 1 and 2 under their original rules. Switch the football worker after the publisher can read version 3. Verify both worker bindings and the actual append timestamps before 02:30 Kampala time when qualifying the rollout. [MySQL migration](../next-js/prisma/migrations/20261206120000_longer_automatic_slips/migration.sql), [MariaDB overlay](../next-js/prisma/mariadb/20261206120000_longer_automatic_slips.sql), [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

On 4 December 2026, staging and production activated web commit `d5c07a84`, Next build `w9_P2j2GSruRsBqQVFWG0`, from the same archive. Both targets verified all 101 required MariaDB migrations. [Mobile Match cards and pull-to-refresh rollout](#mobile-match-cards-and-pull-to-refresh-rollout).

## Environments and dependencies

Next.js owns the web UI, routes and server logic. The project pins Node.js 24.18.1 and npm 11.16.0. Deployment scripts require Python 3.11 or later. Prisma uses MySQL locally and MariaDB on the VPS. Flutter loads the configured web origin and has a separate native release process. [Package manifest](../next-js/package.json), [development guide](../next-js/docs/deployment/development.md), [Flutter releases](../flutter/docs/releases.md).

| Environment | Setup |
| --- | --- |
| Development (`development`) | `npm run dev` selects the owned local football snapshot when marked active. `npm run dev:live` applies and checks migrations on the configured development database before starting. The synthetic demo uses a separate database when available. |
| [Staging](https://test.goalhint.com) (`staging`) | Apache and Passenger serve the app under `ghprod`. The app uses `ghprod_test` and private settings in `goal-hint-test-private`. HTTPS checks require `noindex`. Live provider jobs stay disabled. |
| [Production](https://goalhint.com) (`production`) | Apache and Passenger serve the app under `ghprod`. The app uses `ghprod_prod` and private settings in `goal-hint-private`. Production worker and publisher launchers have their own private settings and database grants. |

The active operator SSH endpoint is `ghprod@104.207.86.22:21098`
(`server2.goalhint.com`). The 14 December 2026 verification used
`~/.ssh/hypernova-ghprod`, strict checking against
`~/.ssh/goalhint_hypernova_known_hosts`, and read-only commands. The
`ghprod` account is not root and has no passwordless `sudo`. Keep privileged
administration outside ordinary web and worker procedures until the operator
explicitly approves it. The verified application links are `~/goal-hint` and
`~/goal-hint-test`; the private settings directories and database schemas are
separate. The published deployment procedure remains
[VPS staging and release promotion](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The 14 December 2026 administrative verification established root SSH on
port `21098` with `~/.ssh/goalhint_vps_admin` and strict host-key checking
against `~/.ssh/goalhint_hypernova_known_hosts`. The remote effective user
was `root` (UID `0`) on `server2.goalhint.com`, with sudo available.
Read-only MariaDB checks confirmed MariaDB `11.4.14`, `root@localhost`, and
all-database privileges with grant option. The `ghprod` account remains the
routine deployment and worker identity. No server, SSH, database, service or
deployment configuration was changed during verification.

Both hosted sites share the VPS. Rehearse changes to Apache capacity, MariaDB and shared systemd units in an isolated Linux environment. Compare production against passive traffic and bounded normal-use checks. Following cPanel maintenance, check both stored Passenger interpreter paths and the regenerated HTTP and HTTPS includes. [Local launcher](../next-js/scripts/development.py), [host measurements](../next-js/docs/operations-monitoring.md#vps-performance-measurements), [cPanel Passenger recovery](#cpanel-passenger-recovery).

## Git, checks and packaging

1. Commit the reviewed source on `development` and run the applicable checks from `next-js/`. `npm ci` installs pinned dependencies and generates the Prisma client and OCR assets. `npm run check` runs schema and theme checks, lint, type checking, the default Node and Python suites, and the build. Named scripts cover integration, rendering and browser verification. [Package scripts](../next-js/package.json).
2. Build the approved commit with `npm run package:cpanel -- --commit <full-sha>`. The package contains the standalone runtime and its traced dependencies, the generated offline manifest, the matching service worker and assets, the Passenger launcher and the migration inventory. With `--reuse <prior-commit>`, the build ID is reusable only when the verified archive, build inputs, recipe and Node version match. Keep the stage-approved ZIP and SHA-256 for production. The VPS receives a file delta. [Source export](../next-js/scripts/lib/deployment.py), [packager](../next-js/scripts/package-cpanel.py), [service worker lifecycle](../next-js/docs/offline-startup.md).
3. Fast-forward `staging` to the candidate and promote it over verified SSH. After staging passes, fast-forward `production` to the same candidate. A forward deployment requires the candidate at the target branch tip and in `development` history. Production additionally requires the staging tip and active staging receipt to match the candidate. [GitHub repository](https://github.com/WASSWA2624/goal-hint), [branch and host checks](../next-js/scripts/deploy-hosted.py), [promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

After a release, check `/en/matches`, `/en/slips`, `/en/builder` and any changed workflow. The old archive redirects with its query intact, and successful sign-in opens localized Matches. Keep fixture-based evidence separate from hosted account or provider verification. [Navigation](ui-implementation.md#application-shells-and-routes), [authentication](authentication.md#end-to-end-flows).

## 21 December Builder and Slips tabs

Staging and production activated web commit `ca7821ecb1605c85416561be49d5969543e12f22`, Next build `DHmXMn77j9IvOKq2Z7KkU`. Both receipts matched the verified archive with SHA-256 `043278fd9a3c4ad12673aaaa50998439ad944a777a88d65c7a886f5fb23054da`. Both hosts verified the unchanged 113-migration inventory. No migrations or worker changes were applied.

Chrome verified the two [Builder tabs](slip-builder.md#manual-tipster-build) in the server HTML, Auto Build selected initially and the signed-out access notice on Manual Build. The [Slips route](automatic-slips.md#filters-order-and-layout) opened Goal Hint Slips by default. Both pairs of tabs switched in both directions at 320, 390, 1280 and 1366 pixels across light and dark themes. The header and shell stayed mounted without hydration warnings or page errors. The hosted navigation check returned from Slips to Matches with one Back action. Production showed 91 Matches after continuation and six Goal Hint Slips. Staging had no populated fixtures or approved odds.

TypeScript, lint on changed files and 903 focused tests passed. Local browser fixtures verified saved Auto Build criteria, non-Tipster restrictions, draft recovery and a simulated publish. Hosted checks were signed out.

## 21 December web rollout

Staging and production activated web commit `a5f459c6e75e8e80358f44fa9c37cf56f5ea7c3c`, Next build `2Ncygxw9XogVOfZ0ttZ7-`. Both release receipts matched the verified ZIP with SHA-256 `1bf6a295af7b8e19ec32badfe68307e851d63220e8825ca5ec951942591d395d`. Both hosts verified all 113 required MariaDB migrations. The rollout applied no migrations and left scheduled workers unchanged.

The release includes the [viewer ordering and Slips changes](markets-and-display.md), [shared Tipster actions](slip-builder.md) and [shell hydration fix](ui-implementation.md#application-shells-and-routes). A local replay of an unclaimed Next metadata wrapper reproduced the hydration warning and shell replacement before the fix. The replay preserved the original shell in both themes locally and on staging after the fix. The original timing remained intermittent. Local checks passed for TypeScript, lint on the changed code, theme tokens and 903 focused tests plus the isolated MySQL publication test. Hosted checks used public pages. Member and Tipster workflows used local test data.

The earlier candidate `5d3fd1a3` passed staging but rolled back twice on production when the Goal Hint Slips list missed its readiness deadline. An independent Today request returned HTTP 503 after about 38 seconds. A read-only count identified 82 candidate slips among 510 historical slips in the two relevant storage bands. The [updated reader](automatic-slips.md#filters-order-and-layout) retains individual candidate IDs before resolving forecasts. The original Chrome checks and deadlines were kept.

Both Chrome deployment checks passed with zero page errors. Staging returned `noindex` and had no populated fixtures or approved odds. Production loaded 50 Matches initially and 92 after continuation. Goal Hint Slips showed six pending slips with matching summary counts on navigation and a cold load. A separate public Today API check returned HTTP 200 with six slips in 3.6 seconds. That timing is a single observation.

On each host, Chrome also loaded Matches, Goal Hint Slips, Tipster Slips and Builder in a light desktop viewport and a dark mobile viewport. All 16 documents returned HTTP 200 for the approved build. The original shell and header remained mounted, with no hydration warnings, page errors or horizontal overflow.

## 20 December live-first Slips rollout

Staging and production activated web commit `b5dc53d9f6be0bfde2366206a5ab038e45e3cc16`, Next build `2FErvdvDME9KWG4alYULm`, using the same ZIP with SHA-256 `ffb980569265a4b3c5e6239d2fb08d90bfa75aa9d7585e8d152542c056837933`. The default local archive publish step failed. The completed ZIP was retained under a commit-specific filename, checked for integrity and matched against the source commit, Next build and adjacent checksum. Both receivers verified the unchanged 111-migration inventory. There were no database migrations or worker changes.

The first promotion of `c9ec071b` exposed a wrapped status on desktop Goal Hint previews. The corrected build passed both Chrome gates with zero page errors. Staging returned noindex on the pages and had no populated coverage. Production loaded 150 Matches rows and 60 Goal Hint rows through continuation. Separate reads of the 2–5 band across all four pages returned 64 unique slips in priority order, including five live slips at the front. Chrome verified keyboard expansion, one ordinal and aligned status for each of five fixtures, the public Goal Hint link, the locked Tipster sign-in return target, the mobile odds-band switch and saved Tipster filters. The public Matches, Builder, both Slips tabs and guest session endpoints returned 200 on both hosts.

Local lint, TypeScript, Prisma validation, theme checks, 182 focused tests and the isolated MySQL publication test passed. The earlier full Node run had 27 failures. Three revised ordering and date tests passed on rerun. The other 24 failures reproduced on `ecfe0b4e`. The Python suite had three migration assertions already present in the saved baseline. Role-specific and unlocked browser tests used synthetic sessions and API responses. No real payment, authenticated purchase or hosted code mutation was tested.

## 20 December slip browsing rollout

Staging and production activated web commit `8cb315169befc1e19fd5b1d825cd192895cc9488`, Next build `-zlsKIBKvE9JJUItv0EYc`, from the same verified archive, SHA-256 `6bd1efa314cee4afa0d3217246e32fa2a8afecb05bf010abc8f3a50896c1c2db`. Both receivers verified all 111 required MariaDB migrations with an unchanged inventory. No migration or worker deployment was performed. Both Chrome gates passed without page errors. Production loaded 150 Matches and 60 Goal Hint Slips after continuation; staging reported no populated fixture coverage. The Matches, Slips, Goal Hint Slips, Builder and guest account-session URLs returned 200 on both hosts; staging returned `noindex`.

The local schema, theme, lint and type checks and focused slip tests passed. The full Node suite and separate Python script suite failed; sampled failures, including access, SEO and three migration tests, also reproduced on the unchanged development baseline. Browser checks used synthetic member and Tipster data; the hosted ordinary-member and combined-role workflows were not independently verified. That version did not supply Tipster live scores. The default local archive path was not writable, so the same packaging workflow retained and verified the archive under an alternate local path before both promotions.

## Private configuration

| Key names | Purpose |
| --- | --- |
| `GOAL_HINT_DEPLOYMENT_ENVIRONMENT`, `GOAL_HINT_OPERATION_SCOPE` | Select the environment and govern the permitted operational scope. |
| `GOAL_HINT_APP_DOWNLOADS_ROOT` | Select a persistent directory for the hosted installer catalog and versioned files. Production uses a path outside the replaceable web release. |
| `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `TEST_DATABASE_URL`, `GOAL_HINT_DATABASE_ENABLED` | Provide separate application, migration, and test connections and control database-backed functionality. |
| `GOAL_HINT_DATABASE_CONNECTION_MODE`, `GOAL_HINT_DATABASE_TLS_MODE`, `GOAL_HINT_DATABASE_TLS_CA_FILE`, `GOAL_HINT_DATABASE_ACCESS_REF` | Govern transport, certificate trust and the approved access policy. |
| `GOAL_HINT_FOOTBALL_ENABLED`, `API_FOOTBALL_KEY`, `GOAL_HINT_COMPETITION_IDS`, `GOAL_HINT_FOOTBALL_PRIVATE_USE_REF`, `GOAL_HINT_FOOTBALL_PUBLIC_RIGHTS_REF`, `GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF` | Govern football provider use, competition scope and public data/odds rights. |
| `GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED`, `GOAL_HINT_DIXON_COLES_ENABLED`, `GOAL_HINT_HIGH_PRICE_SHADOW_ENABLED` | Strict boolean switches that default off. On 16 December, all three were set true in staging and production web settings and the production football worker profile. The 17 December source fix allows fitted Dixon–Coles output through only after its model version, training hash, effective sample support, rho and market marginals verify; confidence remains provisional and the owner-accepted holdout exception does not establish accuracy. Cross-market and high-price remain standalone evaluators with no production call site, and high-price has no qualified exact-quote cohort. |
| `GOAL_HINT_AI_ENABLED`, `AI_API_KEY`, `GOAL_HINT_RESEARCH_ENABLED`, `RESEARCH_API_KEY`, `GOAL_HINT_BUDGET_APPROVAL_REF`, `GOAL_HINT_RELEASE_APPROVAL_REF` | Configure optional integrations and reference operational approvals. |
| `GOAL_HINT_ADMIN_PHONES`, `GOAL_HINT_ADMIN_PASSWORD`, `GOAL_HINT_ANALYTICS_SECRET`, `GOAL_HINT_TRUSTED_PROXY_CIDRS` | Configure administrator authentication, keyed server protections including reset-link encryption, and trusted proxies. |
| `GOAL_HINT_FLUTTERWAVE_PUBLIC_KEY`, `GOAL_HINT_FLUTTERWAVE_SECRET_KEY`, `GOAL_HINT_FLUTTERWAVE_ENCRYPTION_KEY`, `GOAL_HINT_FLUTTERWAVE_WEBHOOK_SECRET`, `GOAL_HINT_FLUTTERWAVE_WEBHOOK_URL` | Supply payment settings for the intended target. The server uses the secret key for Flutterwave v3 Standard, eligible international mobile charges and verification. Hosted staging uses sandbox mode. Production uses live mode. Each host requires its bound HTTPS webhook URL and signing secret. The public and encryption key slots are optional for this integration. |
| `GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID` | Numeric v3 merchant ID for the environment. The same account serves all countries. A missing ID prevents new Flutterwave charges. The owner selects supported methods in Admin Settings. |
| `GOAL_HINT_SHULEKEEPER_ENABLED`, `GOAL_HINT_SHULEKEEPER_API_KEY`, `GOAL_HINT_SHULEKEEPER_WEBHOOK_SECRET`, `GOAL_HINT_SHULEKEEPER_WEBHOOK_URL` | Enable ShuleKeeper explicitly on each hosted target with its server-side merchant key, callback signing key and exact HTTPS callback URL. Staging uses sandbox credentials and production uses separate live credentials. New production purchases require published Privacy and Terms and an eligible public support contact. Disabling new payments retains callback reconciliation for existing requests. |

Hosted staging and production load distinct private web env files through the Passenger launcher. Local development and worker settings have separate files. `npm run env:check` validates local layouts, and `npm run env:sync` previews eligible hosted web settings. The latter requires an explicit apply option for writes. Database credential and grant changes, approval records, and football-worker configuration have their own operator procedures. [Environment template](../next-js/.env.example), [runtime policy](../next-js/src/server/config/runtime-policy.ts), [private settings synchronization](../next-js/scripts/sync-hosted-env.mjs), [hosted environment runbook](../next-js/docs/deployment/how-to-deploy.md#update-hosted-web-settings), [payment configuration](payments.md#records-access-and-controls).

Billing feature availability also depends on the target's stored sales and payment settings. An artifact promotion verifies the app build and migrations. Payment collection evidence, payment approval operations, legacy payment cutover and wallet or referral activity use their own checks and records. [Hosted Flutterwave settings](../next-js/docs/deployment/how-to-deploy.md#update-hosted-web-settings), [Payments](payments.md), [Wallet and referrals](wallet-and-referrals.md).

## Payment market release gates

**Uganda activation and country search, 20 December 2026.** Both hosts verified commit `c852cd06`, Next build `lHcLrm43KOu-e1xu4Xd8f` and archive SHA-256 `94567656e9d7684e73f715fc394d8a5566357353435f11eea8a60fbd3f019076`. The 113-entry migration inventory was unchanged. An interrupted staging promotion rolled back automatically. The retry completed before production promotion. Both release records matched and both deployment journals cleared. Chrome acceptance, webhook rejection checks, guest checkout protection and delivery of all 12 flag assets passed on both hosts. Local owner tests covered country and currency search, keyboard and touch selection, saving settings and per-country plan pricing in the [admin controls](payments.md#country-controls).

Production stores exactly `UG:registered`, `UG:alternate` and `UG:card`, with three active UGX plans. No other market is enabled. Staging retains the two default ShuleKeeper routes with paid access off and no SMS key. Enabling a live payment method does not verify authorization or settlement.

**Initial rollout.**

On 20 December 2026 staging and production accepted commit `47ed314a` with Next build `C4TrEODO8oHZZuqIO53MV` from the same ZIP (SHA-256 `7c87725c7d1f1d68737a6124d735d8d5340f1a9451030e6a443bed9f43da4fe8`). Both hosts applied the two migrations below and verified the 113-entry ledger. Chrome passed the Matches and Best Slips acceptance checks. The [routing matrix](payments.md#availability) and [audience controls](communications.md#external-links-and-support) are deployed. New methods default to off.

Before cutover, encrypted off-host snapshots of 36 payment-related tables passed isolated MariaDB 11.4.14 restore and migration rehearsals. These are scoped recovery copies. Production comparisons preserved all 1,514 sampled records across payment requests, receipts, access codes, wallet entries, plan and support settings, including 225 pending requests among 526 submissions. Wallet balances matched ledger totals. Staging preserved 54 comparison records. No older record received a foreign currency.

The old staging release returned 500 on the new merchant ID setting. Reverting that one setting restored service before migration. Both compatible deployments then accepted their own verified merchant ID. Post-restart checks covered the active profile, private checkout boundary, community and session APIs, unsigned webhook rejection (401) and signed invalid-body rejection (400) for both providers. Historical Flutterwave transactions matched their references, currencies, amounts and merchant. A private UGX hosted link on the live merchant opened a card form with no other methods visible and was disabled without payment. The sandbox merchant also displayed Mobile Money. Confirm sandbox preferences before testing card settlement. See [Flutterwave payment options](https://developer.flutterwave.com/docs/collections-inflow/payment-methods).

1. Back up the target and verify restoration. Inventory open provider references, balances, holds, plan history, support contacts, channel assignments and tipster purchases. Rehearse on an isolated copy. Apply [20261220120000_payment_markets](../next-js/prisma/migrations/20261220120000_payment_markets/migration.sql) and [20261220134000_country_payment_controls](../next-js/prisma/migrations/20261220134000_country_payment_controls/migration.sql) with the existing migration role and MariaDB deployment tooling. Verify CHECK syntax, indexes and grants on the target version. Regenerate Prisma and release the compatible Next.js server and jobs together. Avoid old writers while enabling markets. The migration defaults historical rows to UG/UGX and legacy slip purchases to Flutterwave. It preserves amounts, references and timestamps. No contact JSON rewrite is required.
2. Leave new methods disabled in Settings until the operator verifies each account, checkout currency, permitted methods, settlement currency, fees, refunds, support coverage, reconciliation and manual follow-up. Use separate staging and production credentials and exact host-bound webhook URLs. Verify v3 webhook authentication and the returned account ID, payment type and both amount fields. In Flutterwave, disable dashboard payment-option overrides so the hosted request can limit checkout to cards. Confirm Visa presentation with the owner. Never paste secrets into tickets or public client configuration.
3. Configure the business receipt email, country plans, channels and public support numbers. Review each country's price and test registered-phone eligibility, separate wallet totals, browser handoff/return, signed callbacks, duplicate delivery, missed callbacks, pending recovery and owner reports on staging. Validate the native device round trip before launch. Sync the verified merchant ID only after the compatible web build is active. Earlier builds reject the new environment variable. In **Admin → Settings → Payments** choose the country and enable only approved methods. Plan, method and audience edits take effect without rebuilding or restarting. Preserve Uganda's independent ShuleKeeper configuration.
4. To suspend a route, uncheck that method for the country, save and pause affected offers. Keep verification credentials, callback handlers and historical snapshots available for outstanding payments. Reconcile unallocated funds and unresolved holds before any rollback. Before the first new-format write, restore a compatible prior release only after checking its migration inventory and removing unsupported environment keys such as `GOAL_HINT_FLUTTERWAVE_ACCOUNT_ID` under the release lock. Keep the extra columns. After new-format writes, keep currency-aware readers and repair forward. Older code could misread amounts or publish scoped contacts. Never drop populated currency columns or replay a backup over later payments.

Local evidence covers isolated MySQL migration, idempotent settlement, account histories, wallet reservations and plan edits, simulated provider contracts, responsive browser checkout and Flutter host navigation tests. An end-to-end live card grant, receipt delivery, actual settlement, native device authorization and new international collections remain unverified.

## Database and release sequence

1. Use a dedicated application role and migration role for each target. The hosted database connection verifies TLS on loopback. Isolate test databases and backup or restore rehearsals. [Local database runbook](../next-js/docs/local-database.md), [database permissions](../next-js/docs/database.md).
2. For a schema change, update `prisma/schema.prisma` and run `npm run db:migrate -- --name <migration_name>`. Review the generated SQL, schema snapshot, MariaDB overlays and grants. On a suitable MySQL target, `npm run db:deploy` applies the reviewed migrations, `npm run db:status` checks the ledger, and `npm run db:verify` checks the ledger and Prisma-representable drift. Inspect engine-specific constraints and grants separately. [Schema](../next-js/prisma/schema.prisma), [schema snapshot](../next-js/prisma/schema.snapshot.prisma), [database commands](../next-js/scripts/database.py), [MariaDB runbook](../next-js/docs/deployment/how-to-deploy.md#database-updates-on-mariadb).
3. Run `python scripts/deploy-hosted.py <target> --commit <full-sha>` to preview file additions, changes and removals. On `--apply`, the receiver locks the target, hard-links unchanged files into a candidate, verifies the delta and binds the target's private settings. It verifies `_prisma_migrations` before switching Passenger. Pending DDL requires review, any necessary writer pause and `--apply-migrations`. Reconcile actual schema and ledger state after an interrupted overlay. [Deploy client](../next-js/scripts/deploy-hosted.py), [receiver](../next-js/scripts/receive-hosted.py), [MariaDB runner](../next-js/scripts/deploy-mariadb.py).
4. Production apply locks both environments and repeats staging HTTPS checks against the exact verified artifact. After switching Passenger, the receiver checks the candidate probe, build manifest, Matches page, bounded Today list and summary, and guest Account session. Staging requires `noindex`. With `--playwright-module`, the receiver records the receipt and removes the superseded release after the browser gate succeeds. [Receiver](../next-js/scripts/receive-hosted.py), [promotion procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).
5. On a failed provisional cutover, the receiver reselects the prior app when possible. Applied migrations stay in the database. Verify `.goal-hint-release.json`, served build and migration ledger. A subsequent `--apply` reconciles a surviving deployment journal. To use `--restore`, qualify the desired archive on staging and verify its migration inventory recognizes the current ledger before restoring it to production. [Receiver recovery](../next-js/scripts/receive-hosted.py), [ledger validation](../next-js/scripts/deploy-mariadb.py), [restore procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The release smoke check allows the Matches page 15 seconds to start responding and 40 seconds to complete. The separate browser service worker allows the rolling Matches document 30 seconds for headers. With Chrome enabled, the raw check can accept an explicitly busy initial retry after the guest APIs pass. Chrome then checks both feeds, counts, same-document navigation, browser history and available continuation. Production requires populated cohorts. Staging can report limited coverage. Scroll toward **Load More** to test automatic continuation separately. [Receiver thresholds](../next-js/scripts/receive-hosted.py), [browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [connection recovery](../next-js/docs/offline-startup.md).

Daily slip publication uses the staged batch flow: store date odds, complete forecasts, discover bookmaker support once, then consume the sealed evidence across all odds bands. The publisher no longer waits for a paired targeted odds-refresh job. Keep `GOAL_HINT_HISTORY_IMPORT_ENABLED=false` to disable broad historical imports; the batch enables only its bounded forecast-history preparation. [Batch publication runbook](../next-js/docs/daily-slip-publications.md#daily-batch-launcher).

Before activating the v10 football writer, update web readers and stage the compatible Best Slips publisher. Switch both jobs through their verified release pair. The decision text and optional fitted rho use existing storage. The historical v7–v9 decision and pre-rho projection readers stay available. Old settings `GOAL_HINT_OFFICIAL_MIN_ODDS` and `GOAL_HINT_OFFICIAL_PROBABILITY_TIE_BP` are accepted and ignored. Once v10 writes exist, retain compatible readers even if further writes must be paused. [Decision versions](../next-js/src/domain/official-best-pick.ts), [runtime settings](../next-js/src/server/config/runtime-policy.ts).

### Prediction trigger repair

Source migration `20261203123000_dump_safe_prediction_triggers` replaces seven append-only and delete guards and two November Replay cache triggers with compound bodies. The generation update runs before the event is written on revision changes. The MariaDB overlay checks the prerequisite migration checksums and accepts either initial cache trigger order. It verifies all nine definitions and the cache order before it records the new checksum. On isolated MariaDB 10.4.32, both starting orders passed replacement, guard, invalidation, rerun and dump/restore checks. The full isolated MySQL 8.4.11 backup and point-in-time recovery suite passed all ten tests. [Prisma migration](../next-js/prisma/migrations/20261203123000_dump_safe_prediction_triggers/migration.sql), [MariaDB overlay](../next-js/prisma/mariadb/20261203123000_dump_safe_prediction_triggers.sql), [backup runbook](../next-js/docs/backup-restore.md#repeatable-local-proof).

## Communications release checks

Apply the matching Prisma migration and MariaDB overlay for `20261207090000_communications` before switching the web release. Verify the application role can access the new campaign, settings, image, preset, delivery and guest statistics tables. Verify existing Community account state, the owner workspace and automatic delivery on staging before authorizing production promotion. [Communications implementation](communications.md), [DB grants](../next-js/docs/deployment/communications-grants.sql).

## Native app downloads

The public download page presents Android. Build the signed universal APK from the Flutter production entry point, then install and launch it to confirm the embedded view serves `https://goalhint.com`. The publisher checks installer hashes and requires signed release metadata. On the VPS, `GOAL_HINT_APP_DOWNLOADS_ROOT` selects a persistent installer directory outside the replaceable web release. Transfer and verify the versioned APK before atomically activating the catalog. Confirm that production `/api/downloads` returns the Android release and that the file downloaded from `/en/download` matches the verified hash. [Native release packaging](../flutter/docs/releases.md), [download publication](../next-js/docs/app-downloads.md#production-deployment).

On 28 November 2026, after verifying the rotated VPS SSH key against the hosting console, staging and production activated the initial two-option page at `7f6598c2` with Next build `uU_mOz2XYbFtVKtsw1GSb`. Both targets verified the same archive SHA-256 `dec5cc96684f162defab79d5765ca9eefa712e5ff0a31222d00ea3bdb2824e58` and all 95 required migrations. Production uses the persistent download root outside the web release.

Windows `1.0.0+8` x64 built locally. The runner extracted from the setup EXE loaded the live Matches page in a fresh WebView2 profile and identified itself as a production build. Windows distribution is pending a trusted Authenticode signing identity. [Windows packaging and signing](../flutter/docs/windows-release.md).

The Android-only page followed on 28 November. Staging and production activated `64aba48b` and Next build `s0NZodFIPRZlvqhNvg3gL` from archive SHA-256 `b337f77e4e57fe3f5874d4696e2b6113eacd976e35e545e06157a6ac15d78c07`. Both targets verified the unchanged 95-migration ledger. Staging verified the Android card in light and dark with an empty catalog.

The first signed universal Android release `1.0.0+8` was published after an install and cold launch on a clean Android API 36 emulator showed live production Matches in the embedded view. The VPS verified the 49,721,253-byte APK against SHA-256 `3f0d4901ff59ae8a7e60b5301076f5420ba00e6563bc17e841c23eb24fe1a0e3` before activating the production catalog. The complete HTTPS download matched the same size and checksum and used the filename `goal-hint-android-1.0.0.apk`. Desktop light and mobile dark browser checks confirmed the sole Android card, displayed checksum and APK action. [Production download page](https://goalhint.com/en/download).

## Web release history

### Reliability and initial feed delivery on 28 November 2026

All verified web promotions in this group used 95 MariaDB migrations. Staging and production activated the same checked archive for each accepted promotion. Installers and monitoring had their own rollout and verification. [Reliability rollout](../next-js/docs/reports/performance-reliability-2026-11-28.md#production-resource-contention), [native app downloads](#native-app-downloads), [monitor setup and rollback](../next-js/docs/deployment/vps-watch.md).

| Web commit and Next build | Verification |
| --- | --- |
| `d291c0c4` · `CBcQHNHdrKOXDap9GN4rB` | Staging Chrome and both HTTPS gates passed. A separate production Chrome run loaded another 50 Matches with one request in the same document. |
| `1e5f6aad` | Passed staging HTTPS, Chrome and benchmark checks. Two provisional production Chrome trials timed out. The receiver restored `d291c0c4` and Chrome passed against the restored release. The Git ref recorded the attempted rollout, while the receipt recorded the restored build. |
| `0588238e` · `tPzLJ1CF6-qMgsifX6IwN` | Staging passed injected Best Slips recovery. Production Chrome checked populated feeds, counts, history and unique continuation rows. |
| `fe3a3f6e` · `mzekNoNtqE71MmomQYtGb` | Staging passed desktop Chrome, throttled mobile recovery and 80 timed requests. Production appended Matches twice and Best Slips once. |
| `fdf14c3b` · `Y6oFkddSijoo97YOQCwVC` | Production verified that one stale Matches continuation refreshed three pages with 150 unique rows. Desktop and mobile Chrome passed. |
| `083351de` · `niKtbZ2wfr1T06jOGZKe9` | Staging passed injected archive recovery and the matched 80-request workload. Production Chrome verified populated lists, counts, history and continuation. |
| `29406d9e` · `LErr1OEhcZEtF83THg0PB` | Added the same-document Slips gate. The production retest saw Matches counts before rows and one archive request per Slips tab click on desktop and throttled mobile. |

The underlying reports retain the timings, workload details and receipt checks. [Production trial](../next-js/docs/reports/vps-optimization-2026-11-28.md#production-trial), [staging and production timings](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#hosted-staging), [follow-up promotion](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#follow-up-production), [live reordering](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#single-request-refresh-after-a-live-reorder), [initial feed delivery](../next-js/docs/reports/interactive-feed-delivery-2026-11-28.md#initial-matches-cards-and-best-slips-navigation).

### Matches and Slips staging release

On 29 November 2026, staging activated `c3ce2538`, Next build `3AgFtcKnsj3OBqs-qguky`, from archive SHA-256 `58e120740861cf4fa568e5cbc2aabc8220d183bef4b44c1a440290e297caf3cf`. The first attempt restored the previous active release after the Chrome gate expected a combined Others card. The retry reused the same application build and checked the six current cards. HTTPS and Chrome passed, and the receiver verified all 95 required migrations. The hosted Chrome check covered both screens and browser history with staging's limited coverage. Both screens served HTTP 200 with `noindex` and six cards in two rows at 390px in light and dark mode. Local populated fixtures covered historical order and retained results during failed refreshes. The production receipt remained at `29406d9e` when checked after staging activation. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Matches and display](markets-and-display.md), [Best Slips](automatic-slips.md).

### Matches and Slips production release

After owner approval on 29 November 2026, production activated `c3ce2538`, Next build `3AgFtcKnsj3OBqs-qguky`. Both hosted receipts matched the staging archive SHA-256 `58e120740861cf4fa568e5cbc2aabc8220d183bef4b44c1a440290e297caf3cf`. Production verified all 95 required migrations. The desktop Chrome gate verified both populated lists, all six summary counts, same-document navigation and browser history. **Show More** expanded Matches from 50 to 100 and then 150 fixtures, and Best Slips from 20 to 23 slips. Both pages passed a separate mobile check at 390px in light and dark mode, with two rows of three cards and Pending selected for Today. The mobile Matches heading displayed `29-Nov-2026`. Yesterday selected All on both pages. The first 50 matches were sorted by latest kickoff and the first 20 slips appeared in published rank order. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Matches and display](markets-and-display.md), [Best Slips](automatic-slips.md).

## Football worker reliability

The football release uses the existing launcher, durable queue and shared quota ledger. Adjust polling intervals and request ceilings through the private worker profile. Verified account status or provider headers can reduce the active limits further. Quota admission defers lower-priority archive work as capacity closes. Qualify worker changes with synthetic provider responses and disposable MySQL. Hosted staging keeps live collection disabled. [Environment template](../next-js/.env.example), [worker runbook](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [quota policy](../next-js/docs/quota-limiter.md), [capacity admission code](../next-js/src/server/live/live-detail-quota.ts).

### Worker rollout on 27 November 2026

| Release | Verification and handoff |
| --- | --- |
| `db2f8ea5` | Staging and production used web build `KW8j4zJ6eUXiNCeHNpDBf` and ZIP SHA-256 `f3bcb57f9890e50615af9509c1c28962109708b929110cb00629eb3b78622f5b`. Both verified 95 migrations, Matches and the bounded Matches and guest session APIs. Staging verified `noindex`. Disposable MySQL exercised runtime, odds, quota, polling and queues, including a 2,000-fixture selection. The hosted staging rehearsal passed 71 synthetic tests against the exact locked source with Node 24.18.1 and generated Prisma. |
| `c84cb0a8` | The worker-only candidate used archive SHA-256 `e8ea10b674532bdb61dbeb956bba13b3b5e829425e1616664749dbe983851843`. Staging passed 155 synthetic tests without live collection, and the inactive production candidate passed the launcher check. The corrected due query selected 20 fixtures across 429 configured scopes, including three with statistics coverage. The worker reused lock-matched installed dependencies from `ea35f7c2` with its own verified Prisma client. Git environment refs advanced, while the web receipt stayed at `db2f8ea5`. |

After the production preflight, `db2f8ea5` started at the 13:50 Kampala cron tick and both pollers attached at 13:50:21. In the first nine nonempty polls, the completion gap had a median of 15.48 seconds and p95 of 15.89 seconds. Provider receipt to database write measured 1,021 ms median and 1,586 ms p95. The prior worker's median was 91.1 seconds across 13 nonempty polls. [Result and detail baseline](fixtures-and-live-data.md#production-observations-2627-november-2026), [production worker observations](fixtures-and-live-data.md#worker-rollout-27-november-2026).

At 14:00, the paired odds job stopped on local quota admission before its eleventh request, and the publisher skipped the slot. MariaDB 11.4 also rejected the live-detail query's typed `JSON_VALUE`. The worker fix used a portable cast and bounded backoff for transient local admission, with one physical odds request per eight-second fixture deadline. The old process drained after the 14:11:45 selector change. Cron started `c84cb0a8` at 14:15:03 and reused the successful 14:00 selection. The crontab checksum matched through both handoffs. [Detail query](../next-js/src/server/live-match/live-match-mysql-store.ts), [odds request bounds](../next-js/src/server/live/live-plan.ts), [worker handoff procedure](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

By 15:24, the hotfix had made 2,894 physical launches, with peaks of six per second and 100 per minute and no upstream errors or HTTP 429s. On the open provider day, the ledger recorded 12,831 physical launches and 36,103 conservative charges, leaving 83,897 under the 120,000 operational cap. The verified Mega allowance was 150,000, with effective short-window caps of ten per second and 600 per minute. A prior 24-hour sample observed 35,918 physical dispatches. Capacity estimates of 33,000–44,000 per day used earlier workloads and assumed retry levels. [Quota baseline](../next-js/docs/reports/football-improvement-rollout-2026-11-20.md), [quota reporting](../next-js/docs/operations-monitoring.md).

In the odds audit, 381 eligible records from five fixture pages and 4,750 records from 19 sealed broad pages matched stored values. The fresh broad sweep queued 15 dates, with ten successful and five awaiting retry at 15:24. The 99% capture goal remained unverified. The paired refreshes for 14:30 and 15:00 succeeded. The publisher found no qualifying slip in the first slot and published one in the second. [Dated odds evidence](odds-and-market-updates.md#worker-rollout-27-november-2026), [paired publisher](../next-js/docs/daily-slip-publications.md#targeted-odds-refresh).

## Incremental web promotion, 27 November 2026

The environment branches began at `32613d5f`. Both hosts promoted `3388ae4d` from ZIP SHA-256 `1c66d6e07706cde485410209f2cc403390cf3bf890129cb43c9a5baa229b920a`. The release reused 7,072 standalone files and build `bKFSD5C4otx_JULR_W-CO`. Each apply transferred 54,763 bytes across 41 changed files. Repeat deployment transferred zero application files and the restore preview reported the expected delta. Both hosts passed the build and HTTPS checks and verified 95 migrations. Staging retained `noindex`.

Cleanup reduced the staging release root from 3.1 GiB to 141 MiB and production from 4.5 GiB to 150 MiB, retaining one installation per site at verification. Audited private archive cleanup reclaimed 1,120,359,560 bytes. A separate audit removed 14 old migration dump payloads and superseded staging and production packages, reclaiming another 45,615,789 bytes. Both sites passed HTTPS and migration checks afterward. Worker cleanup stopped while its lock was held. Launchers and publisher units can retain references independently of the web release. [Worker cleanup procedure](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The same audit revoked inherited production grants from both staging logins under the release locks. The four separate web and migration accounts connected over TLS to their assigned schemas and were refused cross-environment access. Both sites continued using the shared `ghprod` Unix account with separate private settings.

The local launcher applied three pending migrations to the owned `goal_hint_football_202611` snapshot. Status and drift checks passed for all 95 migrations, and row counts matched across 141 existing tables and 4,602,266 records. The repeat deploy was a no-op. Focused deployment, schema, lint, type and theme checks passed. The Python suite passed 215 of 216 tests. The remaining historical trigger assertion reproduced on the prior SQL. [Later trigger repair](#prediction-trigger-repair).

## Priced-only featured picks rollout

On 27 November 2026, staging and production activated the same checksummed web package for `32613d5f` with Next build `bKFSD5C4otx_JULR_W-CO`. Both verified all 95 migrations before and after activation. Matches and the one-day API passed HTTPS checks in both environments, and the production Match Details API passed. Staging retained `noindex`. TypeScript, focused tests including disposable MySQL, and mobile and desktop rendering in light and dark themes passed. The previous web release `0c6824d2` was retained at the time. The ZIP SHA-256 is `593ba1de3c75adc89845a5bb784491906eb20fe7efccba2af3109984d46f9b41`.

The fixture-scoped odds refresh completed all 244 targeted checks for 27 November. API-Football returned odds for 133 fixtures and empty results for 111. At 02:32 Kampala time, the production audit applied v5 to 325 upcoming fixtures. It found 209 priced featured picks, 104 fixtures without stored odds and 12 without a current accepted forecast. The audit used the shared upcoming selector and exposed no unpriced featured picks.

The v5 football and Best Slips releases passed their production preflights. The selector was set to `32613d5f` for the next worker start. At verification, the previous worker still held the lock and the first v5 cutoff and paired publisher checks were pending. The existing publisher continued during the handoff. The production crontab checksum matched before and after selection.

## Targeted Best Slips odds refresh rollout

On 27 November 2026 at 01:58 Kampala time, production selected worker release `af233216` for the next natural football-worker restart. Both versioned worker releases passed checksum and read-only production preflight. The live role read the targeted fixture cohort, and the publisher role read the durable job state with its existing grants. Isolated MySQL covered pricing, scoped empty imports and candidate selection. The production crontab checksum matched before and after the handoff.

At that handoff, the existing worker held its lock in a separate process namespace. Its watchdog was expected to release the lock for the 20:00 Kampala cron tick. The publisher launcher checked new-worker readiness before selecting the gated publisher. At 02:00, the deferred launcher ran the original publisher, which reported zero eligible selections. The football heartbeat still reported the 03:00 broad sweep. The first paired refresh and publication were pending at verification. The previous launchers and football release were retained for rollback.

## Default Matches API rollout

On 27 November 2026, the bare production Matches request returned HTTP 503 after 31.48 seconds. The indexed replay query in `f9a3cba2` reduced SQL time in a bounded comparison, but the hosted request still timed out. A read-only trace saw full replay hydration batches and another candidate query at 29.9 seconds, before the exact count.

Release `0c6824d2` reads sealed picks and abstentions for list membership and hydrates full display evidence for the visible page. A read-only production MariaDB comparison matched 78 selections and 22 abstentions across 100 rows. The compact result used 44,607 bytes of serialized output, down from 6,501,196 bytes. The populated MySQL integration verified both feeds, exact membership across three pages, and guest redaction. The 97 focused feed tests, scoped lint, type checking and production-mode build passed.

Staging served Next build `nANwyh9XR4eESxofBCMq1`, with `noindex` on Matches. The 30-day feed from 29 October to 27 November returned HTTP 200 in 515 milliseconds. The one-day feed for 27 November returned HTTP 200 in 1,142 milliseconds. Both returned the expected response contract and reported unavailable coverage for the empty staging fixture cohort.

Production promoted the exact staging ZIP and served the same build. Two serial 30-day requests returned HTTP 200 in 32.65 and 27.40 seconds, each with 50 records on page one and 5,230 matches among 14,010 known fixtures. The one-day feed returned HTTP 200 in 3.17 seconds with 50 records on page one and 322 matches among 334 known fixtures. Both feeds returned the expected ranges, pagination and private caching headers. These timings include the HTTPS request and response body transfer.

Both databases verified all 95 required migrations with zero pending before and after activation. The packaged Prisma inventories matched the prior release after normalizing line endings. Release `f9a3cba2` was retained for rollback at the time. The ZIP SHA-256 is `04be77628a69c6456f9b9ee0c9dfc54fd74fd16f7a900c341fb48c90d54895d4`.

## Merged main and Pending Slips rollout

On 27 November 2026, staging activated `029c2e50` and production promoted the same checksummed ZIP after staging validation. Both served Next build `fBk4utQDKsGtbSZcnWvJM` and verified all 95 migrations with zero pending before and after activation. The packaged Prisma inventories matched after normalizing line endings. The prior release `a567f8e1` was retained in each environment at the time. The deployed football and Best Slips workers already include the merged odds and featured-goal changes.

The production role check confirmed the intended administrator on the active release. HTTPS smoke checks passed for Slips, Matches, the one-day Matches API, Builder, Login, Community and the guest account boundaries. Chromium verified Pending on entry, All slips after reload, and Reset in mobile dark and desktop light on both hosts. Today had no published slips in the production default band during the checks. The prior day returned 11 slips with All and two with Pending. The production default 30-day Matches API again returned HTTP 503.

The merged checkout passed 122 focused tests, scoped lint and a production-mode build. The release ZIP SHA-256 is `fceab387556241ccd7718578a0c450d72f6b0f62eb085600b8caa4545d925237`.

## Community invitations release checks

The `20261126194240_community_invitations` migration adds four nullable invitation, attempt and confirmation fields to `MemberAccount`. Release verification checks the migration ledger and the staging application account's access to those fields. Test the public visibility switch, per-destination visibility and **Coming soon** entries independently of the automatic flow. Use synthetic destinations and accounts to exercise the guest and signed-in WhatsApp attempts, return confirmation and cooldown. [Community behavior](authentication.md#community-invitations), [migration](../next-js/prisma/migrations/20261126194240_community_invitations/migration.sql), [browser fixture](../next-js/scripts/verify-community.mjs), [database tests](../next-js/tests/community.integration.mjs).

### Community invitations staging verification

On 26 November 2026, staging activated `a567f8e1` with Next build `BtSbhJ1ircHCIp_qdWPIl`. A full encrypted staging backup passed checksum verification and matched the schema, triggers, migration ledger and table data on an isolated restore. The nullable-column migration passed on that restore before activation. Staging MariaDB verified all 95 required migrations with zero pending. The application account verified read and update access to all four new columns over TLS with zero rows changed. The prior web release `59faf6e1` was retained for rollback at the time.

Public HTTPS smoke checks passed for Matches, staging `noindex`, the released build manifest, the Privacy disclosure, public Community settings, the private guest session response and guest denial from the account Community endpoint. Neither WhatsApp destination was configured on staging. Chromium verified the guest Group and Channel handoffs, return confirmation, and same-day suppression in phone dark and desktop light using intercepted destinations. Local Chromium and isolated MySQL covered the signed-in flow, the exact 24-hour boundary, cross-device confirmation, concurrent claims and reconciliation after actual signup and login. Lint, schema validation, the theme contract and the production-mode build passed. The broader test run was stopped after four failures reproduced on the pre-change branch.

The release ZIP SHA-256 is `822ca3755311f58e1be3399b3f1f013828c7a48c6c8e071fd463f7978d32361a`.

### Community invitations production verification

On 26 November 2026, after owner review of staging, production activated `a567f8e1` from the same checksummed ZIP and served Next build `BtSbhJ1ircHCIp_qdWPIl`. The encrypted production backup covered the complete schema and triggers, plus all member account and migration ledger rows. The isolated restore matched those backups, and `20261126194240_community_invitations` passed on the restore before production activation. Production MariaDB applied the migration and verified all 95 required migrations with zero pending. The four nullable columns matched the migration. The application role passed SELECT and a rolled-back zero-row UPDATE over verified TLS. The prior web release `59faf6e1` was retained for rollback at the time.

Production HTTPS returned HTTP 200 for Matches, Best Slips, Builder, Login, the released build manifest, Privacy, public Community settings, the guest session and the one-day Matches API. Privacy included the Community disclosure. The public Community settings matched preflight, with both configured WhatsApp destinations enabled. The private account endpoint denied guest and cross-origin requests with HTTP 403. Chromium verified the configured Channel and Group handoffs in phone dark and desktop light, the confirmation on return, the No and Yes responses, and same-day suppression. The browser intercepted those WhatsApp requests. The default 30-day Matches API returned HTTP 503 before and after promotion.

## Users route compatibility

The current source serves the renamed directory at `/admin/users` and its collection, detail and bulk endpoints under `/api/admin/users`. Permanent redirects preserve bookmarked queries and legacy API methods and bodies. The 26 November administration rollout predates this rename. [Route configuration](../next-js/next.config.ts).

Local Chromium checks covered light and dark themes at desktop and phone widths, including the narrow desktop list pane. The directory fixture processed 201 selected users in three bounded requests. Isolated MySQL checks covered administrator authorization, grant retries, device logout, reset and data retention.

On 28 November 2026, staging activated `3d1e6031` and served Next build `wOFTSVP5ET04G-Sywp862`. The release ZIP SHA-256 is `d4b025017a575e80563f0fc50a5bf3dac9391323f9fd986e10bae65df402ffa8`. The migration inventory was unchanged and MariaDB verified all 95 required migrations. Seventeen staging HTTPS checks verified the build, Matches, the bounded Matches API, the guest Account session, administrator guards and cache headers, legacy redirects, bookmarked queries and the public design gallery.

After owner approval on 28 November, production activated `3d1e6031` from the same ZIP and served the same Next build. MariaDB verified all 95 required migrations with the unchanged inventory. All 17 production HTTPS checks passed, including Matches, the bounded Matches API, the guest session, administrator access and cache headers, legacy redirects, bookmarked queries and the design gallery.

## Localized Slips, Builder and login release

On 2 December 2026, staging activated `15a11082`, Next build `NM9LO117luWRB7Kpmu0pr`. Production activated the identical archive after staging passed. Its SHA-256 was `6498ec98076c4c7d8313735a202629075b4d11f8093bb4da4a5cbd1ae3aa72de`. Each rollout transferred 6,045,792 bytes for 779 changed or new files. Both verified the unchanged inventory of 96 required MariaDB migrations. [Hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

Both hosts returned HTTP 200 for `/en/matches`, `/en/slips` and `/en/builder`. The public smoke confirmed the 2.50–5.00 Pending default, standard Builder criteria, and permanent redirects for former archive and rank URLs with their queries intact. The Chrome feed gate reported zero page errors on both hosts. Staging reported unavailable odds and zero fixture coverage in the sampled feed. Production verified one Pending slip in the active band and expanded Matches from 50 to 100 and then 150 fixtures. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Automatic slips](automatic-slips.md), [Slip Builder](slip-builder.md).

Isolated signed-in Chrome checks exercised Builder defaults with a legacy default preset present, manual preset selection, and successful member and administrator login to localized Matches. The login and Builder checks covered desktop light and mobile dark. [Builder fixture](../next-js/scripts/verify-slip-configurations-rendering.py), [Authentication journeys](../next-js/scripts/verify-authentication-journeys.mjs), [Authentication](authentication.md).

## Admin Users background refresh release

On 30 November 2026, staging verified `268454ca`, Next build `ayK_SFn4FUf9VEsSPJjuO`. Production then activated the same archive with SHA-256 `e9d59c7fc220bcd43e47c26553b062063ab030761000c5fa7d32b3cecc402772`. Each environment transferred 3,743,271 compressed bytes for 213 files and verified all 96 required MariaDB migrations. The hosted Chrome gate reported zero page errors. Both hosts redirected guests to sign-in, rejected unauthenticated directory reads and cross-site requests, and returned private `no-store` and `noindex` headers. [Hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The isolated authenticated Chrome fixture verified the directory and matching count updating in place at 390px and 1440px, in light and dark themes. It kept the selected account, open tab, selection checkboxes, focus and scroll position during updates, and exercised intermittent failures, a search superseding a pending refresh, and a loaded continuation. All 111 targeted owner, directory and authentication tests passed. [Users administration](subscriptions.md#user-administration), [authorization regression](../next-js/tests/member-admin-access.test.mjs).

## Slip Builder staging release

On 30 November 2026, staging activated `3ea7d30e`, Next build `8zIRuAuYDKVKkJIzFD8zD`, from archive SHA-256 `6a2af2e3d609bcfc89794e8021aef8a8c5c16e4e3c2220be8891db9e1960d46a`. The incremental release transferred 3,913,565 compressed bytes for 236 files. The receiver verified all 96 required MariaDB migrations, and the shared Chrome gate passed with staging's available feed coverage. [Hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The Builder served HTTPS with `noindex` and the guest unlock action. Chrome exercised the compact applied summary, enabled markets and independent home and away Automatic controls at 360px with touch emulation and 1440px in light and dark themes. Search, Reset, Cancel, nested Apply, exact kickoff and total odds, and an unbounded maximum passed. The Markets summary kept its DOM node during editing and changed once when the parent applied the settings. The signed-in local fixture exercised generation and managing saved presets. [Slip Builder verification](slip-builder.md#results-and-match-updates).

## Slip Builder production release

On 30 November 2026, production activated `3ea7d30e` after staging passed. Both receipts recorded Next build `8zIRuAuYDKVKkJIzFD8zD` and archive SHA-256 `6a2af2e3d609bcfc89794e8021aef8a8c5c16e4e3c2220be8891db9e1960d46a`. Production transferred 3,913,565 compressed bytes for 236 files and verified all 96 required MariaDB migrations. The feed Chrome gate passed with zero page errors. Matches expanded from 50 to 100 and then 140 fixtures. Best Slips showed Today's pending publication and loaded 20 of 90 slips for Yesterday. [Staging release](#slip-builder-staging-release), [hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The production Builder passed the same guest Chrome smoke at both widths and themes, including applied summaries, market modes and stable Markets updates. No browser page errors were observed. [Slip Builder verification](slip-builder.md#results-and-match-updates).

## Canonical Admin Users staging release

On 29 November 2026, staging activated `95964698` and served Next build `4An0npjIwpn0yhOQ5btAT`. The staged archive SHA-256 is `dc1431999e68099cff315836d2afbd4b2d7daddf7c027084510f4b07affe30fc`. The release receipt, served build, HTTPS readiness, staging `noindex`, and Chrome Matches and Best Slips checks passed. [Hosted release tool](../next-js/scripts/deploy-hosted.py), [Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The receiver applied `20261129120000_individual_trial_override` to `ghprod_test` before activation. The ledger verified all 96 required migrations. A separate query confirmed a finished one-step ledger entry and `MemberAccount.trialOverrideDays` as a signed, nullable `SMALLINT` with a null default. A null override uses the global trial policy. The archive's 95 prior migration files matched the previous release byte for byte. [Migration](../next-js/prisma/migrations/20261129120000_individual_trial_override/migration.sql).

The staging smoke verified TLS with the application and migration roles, guest and cross-origin guards, authenticated Users and scoped record reads, exact session revocation and stale replay refusal, free grant replay, and confirmed access reset. It deleted the disposable account and closed the smoke sessions. The staging account had no eligible active trial. Trial adjustment and preservation of consumed trials and paid and referral periods passed in isolated MySQL. [Users API](../next-js/src/server/admin/users-http.ts), [trial integration tests](../next-js/tests/user-access.integration.mjs).

## Canonical Admin Users production release

On 29 November 2026, after owner approval, production activated `95964698` from the exact verified staging ZIP. Both active receipts and the served build files agreed on Next build `4An0npjIwpn0yhOQ5btAT` and archive SHA-256 `dc1431999e68099cff315836d2afbd4b2d7daddf7c027084510f4b07affe30fc`. [Staging release](#canonical-admin-users-staging-release), [hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

Preflight found only `20261129120000_individual_trial_override` pending in `ghprod_prod`. The receiver applied it before activation and verified all 96 migrations. Postflight confirmed the completed one-step ledger entry and signed, nullable `MemberAccount.trialOverrideDays` with a null default. A zero-row read verified the production application role could select the new column over verified TLS. [Migration](../next-js/prisma/migrations/20261129120000_individual_trial_override/migration.sql), [MariaDB deploy tool](../next-js/scripts/deploy-mariadb.py).

Production HTTPS and Chrome checks passed. Chrome verified populated Matches and Best Slips, in-app navigation, browser history, and continuation. In that run, Matches grew from 50 to 100 and then 150 rows. Best Slips grew from 20 to 29. Thirteen guest checks verified the Users and Password Requests login redirects, protected scoped APIs, cross-origin bulk rejection, and `Cache-Control: no-store` on refused API requests. Signed-in Users operations were verified on staging using the same archive. [Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [owner guard](../next-js/src/server/admin/admin-http.ts).

## User administration staging verification

On 26 November 2026, staging activated clean commit `59faf6e1` over `1afee350`. HTTPS served Next build `EaIreorAnFdT0fwnToEpI` with noindex. MariaDB verified all 94 migrations with zero pending before and after activation. The existing schema and application grants cover this change.

Hosted smoke used synthetic accounts to verify current-admin authorization, rejection of cross-site calls, count confirmation, partial results, grant replay, blocking and unblocking, device revocation, secure password reset, personal-data erasure and eligible permanent deletion. The reset used the ownership-verification and single-use link flow, with no external message. The erased fixture lost identifying data and retained its access record. Bulk and individual deletion removed eligible fixtures and wrote unlinked operation audits. Replaying the synthetic credentials after sign-out failed. Financial and provider-retention cases were verified in isolated MySQL with populated records.

The local checks passed 85 focused tests, 18 restricted-MySQL admin tests, and seven bulk and reset integration tests. The final focused MySQL deletion run passed eight cases. The User HTML/API fixture and Playwright passed on desktop and phone in light and dark, including page-local selection, cancel, exact confirmation count and partial failures. Schema validation, lint, TypeScript, the theme contract and the production-mode build passed. The unchanged Subscribe suite has two pre-existing loading fixture failures reproduced with the baseline tests.

The release ZIP SHA-256 is `a1ff833a20cb3e427b64ec08cf3a47d809ce387bbfee0e31900686219f729ba2`.

<details>
<summary>Changed files</summary>

- `APP_OVERVIEW.md`
- `implementation-docs/authentication.md`
- `implementation-docs/deployment-and-version-control.md`
- `implementation-docs/payments.md`
- `implementation-docs/subscriptions.md`
- `next-js/docs/subscriptions.md`
- `next-js/scripts/verify-user-directory-rendering.py`
- `next-js/src/app/(owner)/admin/password-requests/page.tsx`
- `next-js/src/app/(owner)/admin/users/page.tsx`
- `next-js/src/app/api/admin/users/bulk/route.ts`
- `next-js/src/components/admin/code-tools.tsx`
- `next-js/src/components/admin/password-requests-editor.tsx`
- `next-js/src/components/admin/user-action-menu.tsx`
- `next-js/src/components/admin/user-bulk-actions.tsx`
- `next-js/src/components/admin/user-detail.tsx`
- `next-js/src/components/admin/user-directory-parts.tsx`
- `next-js/src/components/admin/user-directory.tsx`
- `next-js/src/components/admin/user-workspace.tsx`
- `next-js/src/domain/admin-audit.ts`
- `next-js/src/domain/user-actions.ts`
- `next-js/src/domain/user-directory.ts`
- `next-js/src/server/admin/audit.ts`
- `next-js/src/server/admin/codes-http.ts`
- `next-js/src/server/admin/delete-user.ts`
- `next-js/src/server/admin/user-directory.ts`
- `next-js/src/server/admin/users-http.ts`
- `next-js/src/server/admin/users.ts`
- `next-js/src/server/members/access-codes.ts`
- `next-js/src/server/members/checkout.ts`
- `next-js/src/server/members/password-recovery.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/(owner)/admin/password-requests/page.tsx`
- `next-js/tests/helpers/rendering/owner-payments/app/api/admin/users/[id]/route.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/api/admin/users/bulk/route.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/api/fixture/users/route.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/fixture.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/user-actions.ts`
- `next-js/tests/helpers/rendering/owner-payments/app/user-directory-query.ts`
- `next-js/tests/members-admin.integration.mjs`
- `next-js/tests/page-loading-performance.test.mjs`
- `next-js/tests/user-bulk.integration.mjs`
- `next-js/tests/user-directory.test.mjs`

</details>

## User administration production verification

On 26 November 2026, production promoted `59faf6e1` from the same SHA-256-verified ZIP used on staging. HTTPS served Next build `EaIreorAnFdT0fwnToEpI` and its static build manifest. MariaDB verified all 94 migrations with zero pending before and after activation. The application’s existing permissions for the financial-retention reads were verified over TLS. The prior release `1afee350` was retained for rollback at the time.

Read-only HTTPS smoke returned HTTP 200 for Matches, Best Slips and Builder. Guest requests for User list, selected-account and Password Requests pages redirected to login. User search, detail, bulk and password request APIs returned HTTP 401 for guests. A cross-origin bulk request returned HTTP 403. Administrative responses were private and no-store. Staging covered signed-in account changes, secure reset, erasure and eligible deletion. Isolated MySQL covered the financial and pending-checkout retention cases.

## Access-control staging verification

On 26 November 2026, staging activated `1afee350` from a clean, checksummed ZIP based on the previous staging release `67ee51c6`. HTTPS served Next build `7PguZ4HEuf3vwnGVtSAcY` with staging noindex headers. MariaDB verified all 94 migrations with zero pending before and after activation. This change uses the existing schema.

Paid Access stayed Off with a two-day trial setting. Guest Matches and Best Slips responses returned the free tier. Direct Builder requests showed login, while protected probability sorting and slip match-state requests returned HTTP 403. A new synthetic member with no access period received full Matches and Best Slips access and a server Builder result. Logout cleared the cookie, and replaying the previous cookie across the session API, Matches and Builder restored guest access. Both feeds sent private, no-store and Vary: Cookie headers. Staging had no populated fixture and slip payloads for comparison.

Local verification used populated MySQL fixtures in both Paid Access modes for trial, admin grant and wallet subscription boundaries, entitlement changes, and direct API access. The focused candidate suite passed 135 tests, with another 33 Match Card and completion tests after the phone card fix. The development rendering fixture passed 1,069 HTML, Flight and API checks across 13 viewer states. Chromium checks covered desktop and phone in both themes. The production-mode package build, lint, type checks and theme contract passed. A broader member suite still reports an existing managed-support assertion failure.

The release ZIP SHA-256 is `498005ee1864858bc6e82d586455fc6e7173201cf0ffdef4ec8a78fc231f70ac`.

## Access-control production verification

On 26 November 2026, production activated `1afee350` from the same staging ZIP and served Next build `7PguZ4HEuf3vwnGVtSAcY`. Production MariaDB verified all 94 migrations with zero pending before and after activation. The prior compatible release, `67ee51c6`, was retained for rollback at the time. The production settings showed Paid Access Off with seven configured trial days.

Read-only HTTPS smoke checks returned HTTP 200 for Matches, Best Slips, Builder and the guest session API. The protected probability sort and slip match-state requests returned HTTP 403, and the admin settings API returned HTTP 401 for guests. All 10 sampled unfinished Matches withheld forecast fields. Best Slips returned 5 completed slips and 6 unfinished previews with protected picks withheld. The same completed Match retained its score and published forecast, and the completed-feed page rendered public cards. Direct Builder opened its login action with no generated result. Access-sensitive responses used no-store headers and the feeds varied on Cookie. Production smoke used guest requests. Staging covered signed-in access and logout.

## Manual password recovery prerequisites

Apply `20261126123000_manual_member_password_recovery` and verify the application account can read and write `MemberPasswordResetRequest` before activating the release. Apply the table grant for accounts with table-scoped privileges. Confirm the environment has a working public support contact configuration. Smoke-test the manual request, admin queue, link, and session revocation with a synthetic account. The administrator sends any external message from their own device. An updated Flutter host is required for the in-app browser to hand SMS and WhatsApp draft links to native apps. [Recovery workflow](authentication.md) · [Database grants](../next-js/docs/deployment/manual-account-grants.sql).

## Password recovery staging verification

On 26 November 2026, staging activated `8d2e3204` from a clean, checksummed ZIP, retaining the Matches changes from the previous release. An encrypted staging backup restored successfully in an isolated database. Its schema, triggers, migration ledger and table data matched the source. The recovery migration passed in the restore and was then applied on staging. MariaDB verified all 94 required migrations with zero pending. The staging app account's existing database grants cover the new table. The previous compatible web release is `12b13b9a`.

Hosted smoke checks covered the Matches page and default feed, private reset-page headers, guest denial from the admin API, the pending count, duplicate requests, ownership confirmation, link expiry and retrieval, manual declaration, replacement, repeated opens, completion and revocation of both old sessions. A synthetic member logged in with the new password. The smoke run sent no external messages.

Local verification passed 126 focused tests, isolated MySQL concurrency and exact-expiry checks, member and admin Chrome flows in both themes, and 29 Flutter tests including simulated native handoffs. The repository-wide test command reproduced unrelated baseline failures and one timeout that passed on rerun. The script suite flagged an unchanged historical November replay trigger. The production-mode web build passed.

The release ZIP SHA-256 is `79717c6e01b0a634cd25e9b4c1a0269ea90457c1f1dc5f46bc7e4f11caf5e4e5`.

## Password recovery production verification

On 26 November 2026, after the owner reviewed staging, production activated `8d2e3204` from the same ZIP. The encrypted production backup covered the schema and triggers plus data from the migration ledger, member accounts, member sessions and verification codes. An isolated restore matched the production inventory and the backed-up data. The new recovery table migration also passed on that restore before production activation.

MariaDB verified all 94 migrations with zero pending in production. The production app account accessed `MemberPasswordResetRequest` over verified TLS. The table has the expected indexes and its foreign key to `MemberAccount`. The previous compatible web release is `12b13b9a`.

Production HTTPS served the expected build. Login, the reset page, the guest session API, Matches and the one-day Matches API returned HTTP 200. The reset page sent `no-store`, `noindex` and `no-referrer`. Guests were redirected to Login from the admin queue and received HTTP 401 from its API. Chrome verified opening and cancelling the request dialog on desktop light, and the missing-link message and new-request dialog on mobile dark. These production browser checks were read-only. A synthetic account exercised the full password-reset journey on staging. The default 30-day Matches API returned HTTP 503 both before and after promotion.

## Mobile account logout staging verification

On 26 November 2026, staging activated `ef1b3663` from a clean, checksummed ZIP. MariaDB verified all 94 migrations before activation. Chrome fixture tests covered member and administrator logout in light and dark themes, ordinary and failing native alert bridges, network retry, old-token rejection and the native HTTP redirect fallback with JavaScript disabled. The 115 focused tests, type checking, lint for changed files and the production-mode build passed.

Hosted HTTPS smoke checks confirmed the new build on Login and Matches. A synthetic account used the visible mobile Chrome menu with a throwing native alert bridge. One logout POST returned HTTP 200, the browser reached Matches and displayed the guest header, and the old cookie no longer resolved to an account.

The release ZIP SHA-256 is `a65829796fd29c05d90d33f73a4d70173cfd5c7f8183e5e3f985e0ab4917c940`.

## Mobile account logout production verification

After owner approval on 26 November 2026, production activated `ef1b3663` from the same staging ZIP. The two releases share the same migration inventory. The production MariaDB ledger verified all 94 migrations with zero pending before and after activation. The previous compatible web release is `8d2e3204`.

Production HTTPS served the expected build. Login, Matches, the guest session endpoint, the password reset page and the one-day Matches feed returned HTTP 200. The reset page kept its privacy headers. Read-only touch Chrome checks showed the guest header in light and dark. The signed-in logout and old-cookie revocation were verified with a synthetic account on staging.

## Mobile logout form staging verification

The reported mobile Chrome error appeared while the earlier account menu remained open. Staging recorded HTTP 200 for both logout requests in the reported time window. The browser-side error was unavailable. The updated flow closes the menu on submit and uses the server's form redirect after revoking the session.

On 26 November 2026, staging activated `e43ec537` from a clean, checksummed ZIP based on the active Matches and Slips release `4de9046f`. MariaDB verified all 94 migrations with zero pending. Login, Matches, Best Slips and the guest session endpoint returned HTTP 200 with `noindex`. The pages served build `-uCqH9D4_dXyawOfxyJ-I`. The previous compatible staging release is `4de9046f`. The performance cards rollout preflight subsequently found `e43ec537` active in both environments.

On hosted staging, touch Chrome without a native bridge closed the header menu while the synthetic account's single form POST was held. The server then returned HTTP 303. Matches opened with the guest Login control and the old session cookie resolved to an anonymous session.

The combined release passed 144 focused tests, type checking, lint for the changed files and a production-mode build. All 19 isolated browser journey checks passed, including menu closure before the held response, rejection of the old session, another tab updating to the signed-out state and the restricted Back to Login redirect. Focused touch Chrome checks covered both themes and failing or stalled native alert cleanup.

The release ZIP SHA-256 is `65f52770599f9cb59c30d068d3bd024fca8e335ac813fbbc8035689df6c33eaf`.

## Mobile logout form production verification

On 26 November 2026, the owner confirmed on the affected phone that logout closed the menu and returned to Matches as a guest. Production then activated `e43ec537` directly from the same verified staging ZIP. The migration inventory matched the previous release and MariaDB verified all 94 migrations with zero pending. The previous compatible web release is `4de9046f`.

Production HTTPS served the expected build on Matches, Login, Best Slips and the password reset page. The reset page kept `noindex`, `no-store` and `no-referrer`. The guest session and one-day Matches feed returned HTTP 200. A guest logout form POST returned HTTP 303 to Matches with expired session cookies. Signed-in mobile logout and old-session revocation were verified on staging.

## Connection recovery staging verification

On 26 November 2026, staging activated `67ee51c6` (`zGp9X5QC6Y-hmunxB3tW2`) after verifying the release ZIP and all 94 migrations. The migration inventory matches the previous compatible release, `1d97a0c7`. Matches, Login, Best Slips, the guest session, the connection page and its worker and V2 manifest returned HTTP 200. The staging pages retained `noindex`.

Hosted touch Chrome verified all 27 cached entry and asset digests in light and dark. Opening filtered Matches offline showed the connection message. Restoring connectivity and selecting **Try again** reopened the live page with the full original query. The worker made no fixture snapshot or write request. A separate signed-in test showed **Login** while the single logout POST was held. The server returned HTTP 303 to Matches and rejected the old synthetic session cookie.

Local verification passed 164 focused web tests, six proxy checks, 19 Chrome authentication journey checks and 94 Flutter unit tests. Browser checks covered slow and stalled requests, exact-URL retry, guest header during logout, and the connection page at phone and desktop widths in both themes. Type checking, lint for changed files and the production-mode build passed. The updated native multi-process WebView scenarios require separate device or installed-host execution.

The ZIP SHA-256 is `29df4039f8f4bf36c0f942df2d09a4031d9a251f59ab7a85eddd48fa68327177`.

## Connection recovery production verification

On 26 November 2026, the owner confirmed the connection message, retry and logout on staging. Production activated `67ee51c6` directly from the same verified ZIP. The migration inventory matched `1d97a0c7`, the compatible prior release at the time. MariaDB verified all 94 migrations with zero pending.

Production HTTPS served the expected build on Matches, Login, Best Slips, password reset and the connection page. The guest session and one-day Matches feed returned HTTP 200. The connection page, worker and V2 manifest matched staging. A guest logout form POST returned HTTP 303 to Matches with expired session cookies. Signed-in mobile logout and old-session revocation were verified on staging.

Production touch Chrome verified all 27 cached entry and asset digests in a fresh dark-theme guest profile. Filtered Matches showed the connection message offline. After reconnecting, **Try again** reopened the live page at the exact original URL. The worker made no fixture snapshot request and cached no API data.

## Authentication rollout

On 26 November 2026, staging and production activated `acb7ce34` from the same checksummed ZIP. Both MariaDB databases verified all 93 migrations with zero pending. Production's previous compatible release, `a1e61cde`, was retained for rollback at the time.

Staging Chrome checks verified signup cancellation and confirmation, duplicate signup handling, session persistence after a browser restart, signed-in password confirmation and rotation, logout, and denial of revoked sessions. The Matches page returned HTTP 200 with `noindex`. Its feed and the guest session endpoint returned HTTP 200. The configured staging administrator was provisioned from its private profile and verified through shared login and logout. Two synthetic staging accounts were used across the smoke runs. Desktop light and mobile dark fixture checks, focused authentication tests, MySQL selected-session revocation tests, lint, and typecheck passed locally.

The production verification found the configured default administrator in the active private profile and database. One existing active administrator session matched the configured credential version. This read-only check preserved existing sessions. Guests received a login redirect from Admin and HTTP 401 from its settings API.

Production verified signup confirmation and cancellation using one reserved synthetic account. The server recorded HTTP 200 for signup and the subsequent Matches navigation after the initial browser wait failed. The same account verified duplicate-number feedback, session persistence after Chrome reopened, password confirmation, a one-character password change and login, and rejection of revoked sessions. The synthetic account remains signed out with its sessions revoked. Matches, Best Slips, the guest session endpoint, and the one-day Matches feed returned HTTP 200. The default Matches feed returned HTTP 503 both before and after promotion.

The release ZIP SHA-256 is `8bd4d0400aa3da369ea67b9bfcae4d6604a28783e360f9f0ba1c29b2b12c7dbc`.

## Default Matches API staging verification

On 26 November 2026, the default 30-day API hit the application deadline in production, while the one-day request succeeded. Comparing opaque fixture IDs under different collations prevented efficient historical exclusion. The fix uses byte comparisons and avoids replay reads for fixtures without matching pointers. A populated MySQL test reduced the 30-day exact count from 138.3 seconds to 258–438 milliseconds, returning 2,033 matches. A staging MariaDB check with 14,173 temporary fixture IDs reduced combined historical membership from over 10 seconds to 36 milliseconds. A smaller MariaDB check verified equal counts for the old and new queries.

The checksummed `21068d1b` ZIP ran in a private staging instance with `ghprod_test`, which verified all 93 migrations. Two requests each to the default and one-day feeds returned HTTP 200 with the expected 30-day and one-day bounds, 50 per page, and private caching headers. The first requests took 246 and 35 milliseconds. Both responses reported no fixtures and unavailable coverage in the staging database. The public staging slot served the separate Match Details release `816ffbbc` during these checks.

The candidate ZIP SHA-256 is `1e36e69dddcb02ea54e24055fa367a7f7352b85e64c3af314d12bc6da56ebb18`.

The combined release `12b13b9` applies the verified feed changes to `816ffbbc` with the desktop Match Details source intact. Shared staging activated the combined ZIP and verified all 93 migrations. Public HTTPS checks returned HTTP 200 for the 30-day feed from 28 October to 26 November in 2,003 milliseconds, and the one-day feed for 26 November in 1,731 milliseconds. The responses had the expected page size and private caching headers. The staging cohort was empty with unavailable coverage. The Matches page returned HTTP 200 with `noindex`. Feed, Match Details, and MySQL integration checks passed, along with lint, typecheck, and the build.

The combined ZIP SHA-256 is `b0e0025f699077cd79562f8a028e587ff3339d268ca0abf834595c376d41be9e`.

After owner approval, production activated the same combined ZIP with all 93 migrations verified and zero pending. The served Matches page contained the candidate's build identifier. The one-day production feed returned HTTP 200 in 6.38 seconds, with 50 records on page one and 122 matches among 143 known fixtures. The bare 30-day request returned application HTTP 503 after 31.46 seconds with `Retry-After: 5` and no feed payload. [Follow-up rollout](#default-matches-api-rollout).

A bounded diagnostic request also returned HTTP 503 after 32.43 seconds. Read-only database sampling found 13 replay projection statements on the connection that matched the timing. A replay read was still active at 31.22 seconds, and the optimized count and page statements were absent from the sample. These observations point to the replay work before counting. The sampling had no request identifier.

Desktop browser checks on a populated fixture verified the two independently scrolling Match Details panes in light and dark. The checks also covered Markets & Odds, Match Statistics, Back navigation and a direct Pick History link. [Production fixture used for verification](https://goalhint.com/en/matches/fd15442b-526e-8c2e-bf40-ae9c6e7ff4d6/gent-vs-fk-crvena-zvezda).

## Matches and Slips staging verification

On 26 November 2026, the checksummed `8867ad87` release ran in a private staging instance against `ghprod_test`. The staging activation guard detected the public slot's switch to the separate mobile logout release `ef1b3663` during upload. The private instance used the existing staging profile and verified all 94 required MariaDB migrations. The Matches, Slips and Builder pages returned HTTP 200 with `noindex`. The one-day Matches feed, Slips API and guest session endpoint returned HTTP 200 with JSON responses.

Local Chromium checks verified the responsive controls in both themes, the desktop live clock, and share retry and PNG export. Chromium also verified date selection on private staging in dark mode at mobile and desktop widths. The staging profile lacks public odds approval and its archive offered no shareable slips during verification. Isolated fixtures supplied valid odds and published slips for the Builder and sharing checks. Production activated the mobile logout revision while this candidate was under review, so the combined release includes that revision before its own promotion.

The private candidate ZIP SHA-256 is `246c705750b806b093d4345a6b77e97a1f750905d0541eefdc662e55a1e4daaa`.

Public staging activated the combined release `4de9046f`, which includes the production mobile logout revision. The host verified all 94 required migrations before and after activation. Matches, Slips and Builder returned HTTP 200 with `noindex`. The one-day Matches feed, Slips API and guest session endpoint returned HTTP 200 with JSON. Chromium verified that applying a date updates the Slips calendar numeral and archive URL at 390px and 1440px in dark mode. The combined build, lint and focused account and sharing tests passed.

The public staging release ZIP SHA-256 is `10918c1b83d1ef3cfd6f198b6892d91c6b235a861cb4977ec4b1b073b081c697`.

## Matches and Slips production verification

On 26 November 2026, after owner approval, production activated `4de9046f` from the same checksummed ZIP used on staging. The active build metadata matched across the two environments. Production verified all 94 required MariaDB migrations before and after activation. The previous compatible release `ef1b3663` was retained for rollback at the time.

The public Matches page served the expected build identifier. Matches, Slips and Builder returned HTTP 200, as did the one-day Matches feed, the Slips API and the guest session endpoint. A bounded Builder request returned HTTP 200 and displayed one generated slip.

Production Chromium checks covered both pages at 390px and 1440px in light and dark mode. The date controls, filter labels, performance cards and Matches search placement passed. The browser opened and dismissed the calendar and filter dialogs in light mobile and dark desktop layouts.

Sharing a completed public slip returned HTTP 200 from the production share endpoint. The browser decoded the generated 1080px PNG preview and enabled Download image and Share.

## Performance cards rollout

On 26 November 2026, staging and production activated `1d97a0c7` from the same checksummed ZIP. The earlier layout package `53d846ca` passed isolated staging while the mobile logout follow-up was rolling out. The promoted package includes the already active logout revision `e43ec537`, which was retained for rollback at the time. Both hosts verified all 94 required MariaDB migrations before and after activation.

Both environments served the new build. Matches rendered performance, date controls and search in that order. Slips rendered performance followed by the date controls. Those pages, Builder, the one-day Matches feed, the Slips API and the guest session endpoint returned HTTP 200 in both environments. Staging retained `noindex`.

Sixteen Chromium layout cases passed at 320px, 390px, 768px and 1440px on both pages in both themes. Mobile and desktop keyboard checks passed for control order and dialog focus restoration. Targeted lint, the release build and 101 focused tests passed.

The release ZIP SHA-256 is `d4e210a36379b26eb929ddd47faf1e7d0e2b5c184ba238a2bc0d750309ac415d`.

## Step 01 performance release

On 2 December, staging activated `bd185a89`, Next build `6fS_sw1EbmSmAJubng7XU`, from ZIP SHA-256 `f58936649c0ccebbbb097b87ecbcaed2a2e42793db093317ff9b9f419fa9c77a`. The receiver transferred 3,339,024 bytes across 241 files. It verified all 96 required MariaDB migrations and passed the desktop Chrome gate. Independent receipt and ledger checks confirmed the new staging build, production still serving `15a11082`, both monitoring timers active and staging live provider jobs disabled.

The compact dark Chrome run qualified Matches, same-document Slips navigation, history return and injected 503 recovery with zero page errors. The first run failed the retained-figures assertion after the injected filter request. Two repeats on the same artifact passed, with successful filter retries in 884 ms and 1,002 ms. Both hosted browser profiles used staging's sparse fixture and odds coverage. The separate populated browser fixtures covered the new Reports and inbox views in both themes. Windows WebView2 passed same-document Back. Android and iOS device execution remains pending.

Clean TypeScript and ESLint checks passed. Focused provider, history, odds, admin, navigation, forecasting, settlement and payment tests passed with synthetic provider responses and isolated MySQL. The forecast shadow case passed when rerun after an isolated migration timeout. The durable worker suite passed all 18 checks after increasing the test-only lease retry window to keep the before-eligibility assertion valid across database round trips. The default Node run recorded 3,682 passes and nine failures in existing authentication copy, managed support, checkout fixtures, runtime config, forecast display and theme tests. The Python suite passed 234 of 235 checks and reported an existing migration trigger syntax fixture failure. No migration source changed.

Package the committed web build with Node 24.18.1 and npm 11.16.0. Keep the candidate archive and digest separately from prior release archives. Advance `development` and `staging` through the existing branch checks, preview the staged changes, and use the Chrome gate on apply. Repeat the same bounded HTTP workload and desktop and compact browser verification after the staged cutover. The candidate uses the existing 96-migration inventory. Hosted staging keeps live provider work disabled. [Release commands](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [Measurement commands](../next-js/docs/operations-monitoring.md#vps-performance-measurements).

Production needs separate owner approval. Promote the exact staged web archive and verify the HTTPS routes and migration ledger. Qualify the separate worker artifact against an isolated database and recorded or synthetic provider responses. Before switching the worker selector, qualify a rollback worker that can read any new detail checkpoint fields. Verify the inactive candidate with `--check`, drain the active process under the existing lock, and check readiness, quota headroom, both poller leases and the next paired Slips refresh. The updated Flutter shell requires its own signed native release. [Existing worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [Native release procedure](../flutter/docs/releases.md), [Step 01 audit](server-management-and-worker-optimization.md#step-01-performance-audit-2-december-2026).

### Step 01 production promotion

After owner approval on 2 December, production activated the same `bd185a89` archive and served build `6fS_sw1EbmSmAJubng7XU`. The receiver verified all 96 migrations and the production Chrome gate passed with populated Matches and Slips, same-document navigation, two successful fixture appends, and zero page errors. In a single desktop run per build, cold Matches rows took 2.82 s before and 3.90 s after. Slips navigation rows took 1.52 s before and 1.88 s after. Cold Slips rows moved from 1.60 s to 1.49 s. Both runs started with the same counts, including 231 fixtures and four slips in their measured cohorts. [Production Matches](https://goalhint.com/en/matches), [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

A repeat after the worker started passed with the same counts and zero page errors. Cold Matches rows took 2.77 s, Slips tab rows took 2.28 s and cold Slips rows took 4.85 s. The two production candidate samples show variable Slips latency. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The separate football worker release `9f167a32` gives a restarted odds page walk a deterministic request ID in the existing receipt format. Synthetic tests checked that the previous web, worker and Best Slips publisher parsers accepted its sealed page. Production had zero receipts using the provisional restart suffix. The isolated MySQL odds checks passed all 18 cases. The inactive Linux release passed 149 network-isolated tests and the read-only launcher preflight with the existing database role. A separate inactive rollback release, `43772b0f`, passed the same preflight and retains the old worker behavior with support for the new history retry fields. Both reuse the same verified installed dependency lock. [Odds checkpoint implementation](../next-js/src/server/odds/odds-service.ts), [Rollback source](https://github.com/WASSWA2624/goal-hint/commit/43772b0f09b968ba79a2db07ebaa73f6ef97650a).

At 11:36:35 Kampala time the host verified and signaled the old Node process and selected `9f167a32`. The process drained, and the existing 11:40 cron started the selected release. It reported ready at 11:40:03 and attached the result and detail pollers the next second. The new process held the original lock, and the crontab checksum matched the baseline. Its first heartbeat reported 55,780 counted requests and 64,220 remaining under the application ceiling. The worker archive SHA-256 is `fe071e8a8026a7e31b8fe2f5c0c636fc8ad5efa59812240957190758630b16fb`. The rollback archive SHA-256 is `79b4053e6e54d70cbe85d417ecdebb6b3658789d89dbb91c2f9334564fdc419e`. [Worker Git source](https://github.com/WASSWA2624/goal-hint/commit/9f167a32628a30b3830bcc7b3652dc70b67218e4).

The 11:55 paired odds refresh succeeded on its first attempt at 11:55:45.901. The noon publisher evaluated 25 eligible selections and recorded `no-qualifying` within its existing search limit. Both poller leases remained active. At 12:01 the worker had registered 495 launches since startup, with zero throttles and one uncertain attempt. Production still had zero checkpoint receipts using the provisional restart suffix. [Best Slips pairing](../next-js/docs/daily-slip-publications.md#targeted-odds-refresh), [Production measurements](server-management-and-worker-optimization.md#production-follow-up).

The noon hourly selection completed on its first attempt at 12:06:50.790. Six refresh outcomes had published and been accepted by 12:07:41. The first broad odds sweep scheduled 15 dates, and nine jobs had succeeded, three had ended with invalid output, and three were still running or pending at that check. The worker exercised a fresh page walk within this sweep. All 86 newly observed page receipts used the compatible scope format. [Odds recovery evidence](odds-and-market-updates.md#step-01-production-baseline).

## Step 02 admin refinements

On 2 December, staging activated `5299ba60`, Next build `cxlN4p_FZB2bd3rB8f3v7`, from ZIP SHA-256 `c369f9558a4e00c7b7652638e4d2253f5a3fa9c28d50ba3cec2d1d0501656313`. The receiver transferred 6,322,978 bytes across 673 files and verified all 96 required MariaDB migrations. The migration inventory was identical. Desktop Chrome verified the public feeds and history navigation. A separate 390 px dark run verified recovery from injected archive failures without page errors. Staging retained its existing limited fixture and odds coverage. [Release workflow](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Signed-in staging verified Users and its real directory endpoint, consecutive Password Requests cursor pages without overlap, the Referral Review page and endpoint, a header-only XLSX from a non-matching filtered export, and a bookmarked Analytics page and report. Guest checks verified redirects, private endpoint guards, no-store responses and staging noindex. The test session was signed out and its cookie was rejected afterward.

The production-style owner fixture passed in mobile and desktop light and dark themes. Paired footer actions were 16 px apart, with the desktop group aligned to the right and the mobile group directly above the bottom navigation. An external user creation appeared with the new total in 7.95 seconds. A blocked user left the filtered list with its count updated in 11.49 seconds. New Password Requests appeared in 7.50–8.09 seconds, and a request entering a status filter appeared in 6.95–7.97 seconds. The browser recovered a temporary queue continuation failure with its current rows visible and deduplicated an overlapping record. With a 1.5-second synthetic report read, Analytics displayed placeholders before the result and sent zero initial browser report requests. [Owner acceptance](../next-js/scripts/verify-owner-payments-rendering.py), [Users acceptance](../next-js/scripts/verify-user-directory-rendering.py).

The Excel acceptance workbook reopened successfully for 207 all-user rows, 201 filtered rows and two selected rows, including selected rows from a later page. The sheet retained international phones as text. Isolated MySQL verified trial adjustment and restart, exact 24-hour days, explicit zero overrides, independent issued periods, duplicate submissions, and blank-reason grants and credit corrections. [Access integration](../next-js/tests/user-access.integration.mjs), [owner account operations](../next-js/tests/user-bulk.integration.mjs).

Production activated the same archive after staging passed. Both active receipts matched its commit, Next build, ZIP digest and migration fingerprint. Production verified all 96 migrations. Chrome confirmed the populated public feeds, performance totals, same-document navigation and Matches continuation from 50 to 100 to 150 rows with zero page errors. Nine independent HTTPS checks verified the build manifest, owner page login redirects and private API refusals. The previous `bd185a89` ZIP and checksum were retained at the time. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [production Matches](https://goalhint.com/en/matches).

### Mobile tabs, dropdowns and Analytics route follow-up

Chrome Android emulation reproduced the old mobile gap on staging. The shared compact card rule gave the tab row the flexible grid track. The new browser regression measures from the visible tab button to the first content, including the empty Payments message. Corrected fixture gaps were 9.0–30.3 px across the five tabs in mobile light and dark themes. Paired actions kept a 16 px gap and the footer met the bottom navigation while the content scrolled. Short desktop and touch viewports verified menu hit testing beyond dialog bounds, keyboard and touch selection, scrolling, and Escape closing the menu before the dialog. The fixed-position fallback passed with native Popover disabled. [Tab regression](../next-js/scripts/verify-admin-user-details-browser.mjs), [dropdown regression](../next-js/scripts/verify-admin-dropdowns-browser.mjs).

Production route totals read over TLS confirmed that `/en/slips` had been recorded under two different stored route tags, corresponding to the old Builder and current Slips. Isolated MySQL verified that reporting combines known route aliases before computing counts and averages, with one distinct visitor across combined views and separate Builder totals. The retained raw data supplies historical route context. Analytics opens on Today in Kampala time and honors explicitly selected periods. [Analytics reporting](../next-js/docs/analytics.md#dashboard), [database acceptance](../next-js/tests/analytics.integration.mjs).

Staging activated `f3a834e5`, Next build `x45ibiTBkF43eLRQZ3PGQ`, from ZIP SHA-256 `06eb30923e4f938170d0373a08bfc8fcb5025fcfb1102eaa537ed6a0ec43b4a6`. The receiver transferred 7,648,993 bytes across 467 files and verified all 96 migrations. Guest HTTPS and both public Chrome gates passed. On signed-in staging Android emulation in both themes, all five panels began 9 px below the visible tab button, and present footers met the navigation with a 0 px seam. Audit on Android and Codes, Referral Review and Plans on desktop accepted menu options outside their dialog bodies. The Analytics dashboard defaulted to Today, preserved a Yesterday bookmark and resolved legacy Best Slips page and entry filters to `/en/slips`. Staging had no rows in those 30-day breakdowns. Populated historical results were validated against isolated MySQL. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Production activated the identical ZIP after signed-in staging passed. The two active receipts matched the commit, build, archive digest and migration fingerprint. Production verified all 96 migrations and passed the populated Chrome gate, including two Matches continuations and zero page errors. Nine independent HTTPS checks verified the build manifest, private route redirects and guest API refusals. The previous `5299ba60` archive and checksum were preserved for rollback.

## Step 03 market display release

On 2 December 2026, staging activated `1e6291bb`, Next build `8Je3qjvwqvZ3RjKUMevk8`, from ZIP SHA-256 `013c0eade79eaa10afd3cbad6b6a880feb39a97cafafc79ba10163bd3dc04da8`. The receiver transferred 4,271,053 bytes across 287 files and verified all 96 migrations. Guest Chrome checks confirmed the new Performance market names and the Builder toolbar in both themes on phone and desktop. The desktop toolbar had no border, radius or form padding and had a 4 px margin above and below. The phone toolbar had 8 px form padding. The populated display samples came from local fixtures because staging had no eligible match or slip rows. The staging browser gate also passed an injected Slips 503 recovery with zero page errors. [Market display](markets-and-display.md), [Builder settings](slip-builder.md), [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local Chromium checks exercised full Matches and Match Details wording, compact slip-leg labels, permission-gated views and the actual PNG export. They verified that selecting a 5.5-goal prediction on desktop still opens its exact market and excludes the adjacent 4.5-line row. The focused label, search, ranking, Match Details, Builder and image run passed 130 tests. Isolated MySQL verified immutable prediction history, goal and implied market storage, and archived publication evidence. The broader fixtures reported a bookmaker-name assertion in the SQL Details suite and a ranking-copy assertion in the slip rendering suite. [Prediction labels](../next-js/tests/prediction-label.test.mjs), [Prediction history](../next-js/tests/prediction-history.integration.mjs), [Slip rendering](../next-js/scripts/verify-slip-rendering.py).

Production then activated the same ZIP. The staging and production receipts matched its Git commit, Next build, ZIP digest and migration fingerprint. Production verified all 96 migrations and served populated Matches and Slips feeds. Chrome checked 47 full Matches picks and 46 compact slip-leg labels in each phone and desktop theme. Production also confirmed the Builder spacing and the Performance market options. Chrome continued Matches from 50 to 100 to 150 rows with zero page errors. Nine independent HTTPS checks verified the build manifest, private page redirects and private API refusals. The previous `f3a834e5` archive and checksum were preserved for rollback.

## Single-line picks, summaries and user details release

On 2 December 2026, staging activated `38f3b218`, Next build `k3wkqG1HsUARiUTx-TKvZ`, from ZIP SHA-256 `cc3e02e0a4b516313d9c0a25e9ca0cc2c3733a6a1d44c3d605143ff896444719`. The receiver transferred 4,055,630 bytes for 253 files and verified all 96 migrations. Staging Chrome checked the summary fonts and Slips caption on phone and desktop in both themes. The navigation gate passed in the expected states for an empty fixture cohort and unapproved odds, including recovery from an injected Slips 503, with zero page errors. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local Chromium checked the one-line markets and picks at widths from 320 to 1440 px in both themes. It measured a 4 px gap before inline percentages and verified that locked picks stayed hidden. The six outcome cards on Matches and Slips used the count's font size for their labels and percentages. The synthetic Slips archive checked both counts on one desktop row and the mobile odds range against the trailing edge. The owner fixture checked all seven Overview labels and values, the displayed desktop Copy label, and successful Copy feedback on desktop and mobile in both themes. The focused run passed 118 tests. Best Slips browse and the 13 desktop slip rendering scenarios passed. [Matches and Slips display](markets-and-display.md), [Best Slips render check](../next-js/scripts/verify-best-slips-rendering.py), [Owner browser check](../next-js/scripts/verify-admin-user-details-browser.mjs).

Production activated the identical archive after staging passed. The two receipts matched the source commit, build, archive digest and migration fingerprint. Production verified all 96 migrations and served populated Matches and Slips feeds. Chrome checked the single-line geometry of 47 Matches picks and 46 slip legs in each phone and desktop theme. The production Slips caption showed **9 slips published** and **1–8 of 8 slips** on one desktop row in both themes. Chrome continued Matches from 50 to 100 to 150 rows with zero page errors, and independent HTTPS checks confirmed the active build manifest and private route guards. The previous `1e6291bb` archive and checksum were preserved for rollback.

## Step 04 shared market filters release

On 2 December 2026, staging activated `2d5f7970`, Next build `HhVFlYD-kh-oZoPvbOFSY`, then production promoted the same archive. Both receipts recorded ZIP SHA-256 `d4634d276aa9032ab2fb8339569773962ed859a59c58b77084dcd51fc3d7224c` and the same migration fingerprint. Each receiver verified all 96 required MariaDB migrations. The migration inventory was unchanged. [Hosted promotion runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The hosted Chrome gate passed in both environments. Staging reported its expected empty Matches cohort and unapproved odds. Production showed populated Matches and Slips feeds, verified both summaries, and continued Matches from 50 to 100 to 135 rows with zero page errors. The release-specific browser check opened both Markets dialogs on desktop and mobile in light and dark modes on both hosts. The local fixture additionally checked each Automatic and manual mode, exact pick wording, mixed Builder presets, draft Apply and Escape, catalogue failure and the native Builder GET fields. [Hosted feed gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Markets browser check](../next-js/scripts/verify-market-filters-browser.mjs).

An independent production API check on the 1 December completed cohort found 163 matches for **Match result** in Automatic mode, with the same count in the summary and a working second page. The exact **Home Win** check found 108 matches. Both hosts rejected unsupported categories and denied a guest's unfinished published-selection filters before returning list or summary data. Staging verified zero counts for the same completed-date query. [Markets query semantics and local verification](markets-and-display.md#shared-markets-dialog-and-matches-criteria).

## Verification limits

The rollout entries record the build, environment and checks observed for each release. Use the checked-in scripts to establish the current deployment workflow, and verify the active receipt, migration ledger, worker launcher and applicable runtime settings for a new promotion. Staging fixture supply and provider approvals can differ from production. [Deploy client](../next-js/scripts/deploy-hosted.py), [VPS receiver](../next-js/scripts/receive-hosted.py), [release and worker runbooks](../next-js/docs/deployment/how-to-deploy.md).

## Best Slips selection staging release

On 27 November 2026, staging activated `0b7d1f7d` and served Next build `6Z5klNMZIB555yj-7hM9C`. The release ZIP SHA-256 is `f590e1745d223e80e811ae146c6efd4b087b261b0ea9432d02caf0f111f7ea7f`. The migration inventory was identical and the host verified all 95 required migrations. The exact previous staging ZIP from `db2f8ea5` was preserved and its immutable files matched the prior hosted receipt.

Matches, Best Slips and Builder returned HTTP 200 with `noindex`. The Matches and guest session APIs returned HTTP 200. All six Best Slips band queries returned HTTP 200 with the existing staging `odds-unavailable` status. The corresponding staging-private publisher passed 213 focused tests. Its read-only preflight verified the staging database and exercised the closed odds gate. Eligible publication was exercised on isolated MySQL and in the replay, because staging had no operational fixtures or public odds approval. [Baseline and replay](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md).

This release was the initial staging trial with a 30-minute span maximum. If a cutoff worker starts sealing `local-featured-pre-match-v6`, use a rollback web release that accepts both v5 and v6 sealed decisions. The v5-only reader predates that format.

## 15-minute Best Slips staging release

On 27 November 2026, staging activated `ddc66aa7` and served Next build `EBs1EuMV0yd8U5PnNwNWm`. Its ZIP has SHA-256 `9ad229a676d94ccad20ba20622507e8257d8fab11258ee9cf0467f7fd56dae13`. The migration inventory was identical and the host verified all 95 required migrations. The exact prior staging ZIP from `0b7d1f7d` was preserved for rollback. Production release `db2f8ea5` was verified by a read-only check at that time. The later carryover release included the 15-minute policy in production.

Matches, Best Slips and Builder returned HTTP 200 with `noindex`. The Matches and guest session APIs returned HTTP 200, as did all six Best Slips band queries. The matching private staging publisher passed 220 tests. Its read-only preflight confirmed the closed odds gate, with zero operational fixtures and zero append batches. Eligible publication was verified against isolated MySQL. The stored-cohort replay selected three simulated slips at 0-, 30- and 60-minute spans. [Selection replay and validation](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md#15-minute-widening-replay).

## Distant carryover staging release

On 27 November 2026, staging activated `68436794` and served Next build `MeeJr6HnIAsb94iXb0AHW`. Its ZIP has SHA-256 `0cc9c6265de4ae49ba3fbab25e20d7613f03925f706c7aeab02730ea7c15e714`. The host verified all 95 required migrations. The exact `ddc66aa7` staging ZIP was retained for rollback at the time.

Matches, Best Slips and Builder returned HTTP 200 with `noindex`. The Matches and guest session APIs and all six Best Slips band queries returned HTTP 200. The matching private staging publisher passed 227 tests, including the same-band upcoming comparison regressions. Its read-only preflight found zero operational fixtures and append batches and confirmed the closed staging odds gate. [Carryover replay and verification](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md#distant-carryover-comparison).

## Distant carryover production release

After owner approval on 27 November 2026, production activated `68436794` from the same checksummed staging ZIP and served Next build `MeeJr6HnIAsb94iXb0AHW`. Its migration ledger verified all 95 required migrations. The previous production web ZIP `db2f8ea5` and publisher release `32613d5f` were retained for rollback. The football cutoff writer on `c84cb0a8` still seals v5 decisions, which both web builds read.

At 17:29 Kampala time, the dedicated production Best Slips publisher switched to the matching `68436794` source under its existing lock. The launcher wrapper, football scheduler, half-hour cadence and paired refresh gate checksums matched their pre-promotion values. The 17:30 refresh succeeded. The publisher evaluated 58 fixtures and 187 exact offers, then sealed two slips in the 2.50–5.00 odds band. Their kickoff spans were 15 and 30 minutes. The five other bands yielded zero eligible alternatives in this slot. The result recorded bounded search.

The production app, Matches and session APIs, and all six Best Slips band queries returned HTTP 200 in the completed smoke checks. Initial band probes returned intermittent HTTP 503s and passed on retry. A read-only comparison preserved the fingerprints of all pre-promotion rows across the five publication tables, including 121 sealed slips. The first slot added one append batch, two slips and 15 distinct fixture legs. [Publication and archive verification](../next-js/docs/reports/best-slips-canonical-selection-2026-11-27.md#production-promotion).

## UI performance and connection recovery release

On 27 November 2026, staging and production activated commit 88ea84ce and Next build pK0Pu4HCNXFOn9cIe1tes from the same checksummed ZIP. The migration ledger verified all 95 required migrations in both environments. Staging passed 15 HTTPS checks before promotion and production passed nine core checks. The existing default 30-day production Matches API still returned HTTP 503 in the follow-up probe. [Benchmark and release verification](../next-js/docs/reports/ui-performance-2026-11-27.md).

## Exhaustive predictions and shared market filters

On 2 December 2026, staging and production activated `6842db1c`, Next build `TbXDCscnR2-3rlSVGCUvG`, from ZIP SHA-256 `1090d1c6d636ae833ed9e26608a69565ee0af5d9233fc27e92158594082bdff5`. Each receiver transferred 13,909,442 bytes across 740 files. Both ledgers verified 98 migrations, including the two new tables for exact predictions and official revisions. Both legacy archive checks remain in place. The metadata-only CHECK replacement was rejected by MariaDB 11.4.14 in a temporary-table probe. The release uses the additive schema and preserves the existing archive layout. [Release workflow](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

Staging Chrome verified Matches, Performance counts and Slips navigation against its expected empty fixture cohort and closed odds access. Production Chrome verified populated Matches and Slips, continued Matches from 50 to 99 rows and observed zero page errors. Both hosts returned 784 permitted catalogue options and accepted the exact Away Goals Over 6.5 filter in Performance. Both fixture themes were checked on desktop and phone using the isolated browser fixture. [Market filters and display](markets-and-display.md).

Isolated MySQL verified all 784 records for a complete run, the 60% search boundary, missing-price abstention, current selection, one frozen decision across concurrent cutoff retries, and independent grading of the frozen and alternative outcomes. The frozen pick contributed one pending result and then one win after a verified 2–0 score. A separate 165-test run covered provider normalization, odds import, quota failure handling and settlement. The backtest covered 41 matched fixtures and 66 additional estimated outcomes per fixture. [Backtest and measurements](../next-js/docs/reports/prediction-refinement-backtest-2026-12-02.md).

The provider readiness sample confirmed the active Mega account allowance of 150,000 requests per day and 900 per minute. The live catalogue returned 1,247 entries, with odds flags for 372 and lineup flags for 744. Both sampled pre-match odds pages returned 10 fixtures. The pre-match bet catalogue confirmed the core result, double chance, match-goal, team-goal and BTTS mappings. The expanded forecast profile adds database writes and uses the existing provider intake. [Provider reference](https://www.api-football.com/documentation-v3).

Production selected matching worker and publisher source at 19:33 Kampala time. The separate worker source archive verified SHA-256 `c9291345ae659cec169feed8fc4b412ef7b17610da9b2e8024b427294f53b290`. Verified TLS preflight used the existing scoped football and publisher roles. The worker received `SELECT` and `INSERT` on both new tables, and the publisher received `SELECT`. The release kept the existing cron and retained the previous worker selector target and publisher wrapper for recovery. [Worker rollout procedure](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The matching football worker reported ready at 19:35:03 and attached the results and Match Details pollers. The process directory and current selector matched `6842db1c`. [Worker status and recovery](server-management-and-worker-optimization.md).

At 19:55 Kampala time, the paired slip-odds refresh succeeded on its first attempt. The 20:00 publisher ran from the matching source, found four eligible selections and sealed no additional slips. The slot completed without a search limit. [Publisher schedule](automatic-slips.md).

At 20:05, the production tables held the first exhaustive forecast from the new runtime. It contained 784 pick records for one fixture, including six estimates, and one audited official abstention. [Pick publication and auditing](prediction-engine.md).

## Grouped market filters

On 2 December 2026, staging activated `36e7031d`, Next build `Y2c8PtIzqbWJghG-BhGMp`, from ZIP SHA-256 `2eb171f75d77c65dea8ff6ec0ef8fb32eae55bb62584de8c4e83c38240541a40`. The migration ledger verified all 98 existing entries. Chrome checked the main list, summaries and Slips navigation with zero page errors. The test data has no fixtures in the sampled window and staging bookmaker odds are disabled. Direct checks accepted the full 784-outcome market catalogue, explicit Automatic and All, independent group exclusions, the corresponding summary and an exact Performance outcome. [Market controls](markets-and-display.md#shared-markets-dialog-and-matches-criteria).

Production activated the same verified ZIP with its 98 migrations. The receiver transferred 12,431,955 bytes for 468 files per environment. Earlier production browser attempts timed out and the launcher returned to the previous verified release. After confirming the previous build in Chrome, a new attempt passed. Production Chrome verified populated Matches and Slips, continued Matches from 50 to 94 rows and recorded zero page errors. [Production rollout](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The focused local run passed 232 tests. Isolated MySQL verified current and archived Automatic decisions, exact probability and price limits, unpriced manual matches, and frozen-only official reporting. The five-test November archive run verified separate official and research views, with 108 exact fixtures across three API pages. The earlier Match Details run passed 12 tests. Chrome verified the Matches and Builder pickers and Performance grouping in light and dark themes on desktop and phone. [Grouped interface tests](../next-js/scripts/verify-market-filters-browser.mjs), [Builder Automatic tests](../next-js/tests/slip-automatic.test.mjs), [Archive integration](../next-js/tests/november-replay-display.integration.mjs).

## Filter window controls and exact archive lookups

Chrome verified the same Filters and Markets dialogs in Matches and Builder on desktop and mobile in both themes. The checks covered mobile viewport bounds and safe-area spacing, desktop Maximize and Restore, focus and unsaved draft retention, and the Builder's native form. [Browser verification](../next-js/scripts/verify-market-filters-browser.mjs).

The production Home team goals All request exceeded 30 seconds before the archive query change. Its MariaDB plan started two replay branches from a 256-slot ordinal expansion and reread the legacy goal JSON for each projected market. The revised SQL visits dated fixtures first and reads the sealed legacy goal outcomes once per revision. A read-only check on production data had a 212-fixture cohort and returned 92 matching fixtures. It took 0.82 seconds to count and 0.81 seconds to select the first row. The timings cover the SQL statements. [Selected-pick lookup](../next-js/src/server/matches/feed-selected-picks.ts), [Match filters](markets-and-display.md#shared-markets-dialog-and-matches-criteria).

Staging activated commit `9f58d713`, Next build `Y4GIG2jHMNIsdAZZfAOVt`, from ZIP SHA-256 `79b626e05afd249ff5fd5e80011090886ca5aef42752565909bb3f3a16f8b6f2`. The receiver transferred 9,557,054 bytes across 277 files, and the ledger verified the existing 98 migrations. Chrome confirmed the Matches and Slips routes and summary states with zero page errors. Seven isolated MySQL tests also verified archived and current exact selections, sealed settlement, and pagination before the release. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

Production activated the same verified ZIP and confirmed the existing 98 migrations. Chrome loaded populated Matches and Slips, continued Matches from 50 to 91 rows and recorded zero page errors. The production Home team goals All API returned 92 matching fixtures in 2.15 seconds for 1 December. [Production release checks](../next-js/scripts/verify-hosted-feed-browser.mjs).

Both hosts passed the Filters and Markets browser checks on desktop and phones in both themes. The production API accepted the 784-outcome catalogue, an explicit Automatic group, a mixed Automatic and All scope with an exclusion, the matching summary, and an exact Performance market for a single day. [Grouped interface tests](../next-js/scripts/verify-market-filters-browser.mjs).

The one-day exact Performance API probe returned HTTP 200 in 0.88 seconds. The production probe for the same market over the default 30-day report returned HTTP 503. [Performance query service](../next-js/src/server/performance/performance-service.ts).

## Priced forecast fallback release

On 2 December 2026, staging and production activated commit `4c9e7a9e` and Next build `wUhQEJLmhX50mycVoEPz6` from ZIP SHA-256 `360f7f3a11c2b0e196994b7a72439687598ae7a92c6ab4b44d220770bb5a3641`. Both active receipts matched the build, commit and archive fingerprint, and both deployments verified the existing 98 MariaDB migrations. Chrome passed the hosted Matches and Best Slips gates with zero page errors. Staging showed **Priced fallbacks** with a count of zero in both the Matches summary and its API. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The production browser and summary API showed 50 priced fallbacks and 73 official results for completed matches on 1 December, with 67 won and six lost. The aggregate reconciled to 212 fixtures, including 139 without an official result. **Picks Only** returned 123 distinct fixtures for that scope. [Live Matches](https://goalhint.com/en/matches?date=2026-12-01&status=finished), [live summary API](https://goalhint.com/api/matches/summary?date=2026-12-01&status=finished), [fallback selection policy](prediction-engine.md#priced-forecast-fallback).

Production Chrome verified the Matches cards and Match Details on desktop and phone. Pars Jonoubi JAM versus Mes Soongoun showed **Priced fallback** at 1.97 and confidence `79` as a native superscript immediately after `(57%)`, with the accessible label “Confidence 79/100.” Europa FC versus Rayo Vallecano showed a 2.36 fallback with confidence absent. Local tests covered the 1.10 boundary. The artifact also includes the shared Markets half-goal filter update, verified in hosted Matches and Builder. [Pars Jonoubi JAM versus Mes Soongoun](https://goalhint.com/en/matches/117699a1-b7f1-4ac8-9260-4609a31df9bc/pars-jonoubi-jam-vs-mes-soongoun), [Europa FC versus Rayo Vallecano](https://goalhint.com/en/matches/b29a9994-1591-4cf4-a199-7bd838716b6e/europa-fc-vs-rayo-vallecano).

### Matches and Slips redesign release

On 3 December 2026, staging and production activated commit `837acdee`, Next build `JrZCmTZzwNBwBcEhfymAf`, from ZIP SHA-256 `01a14b5bf22be158a5f7865a0912cf284eca70ba373b11393b8e161008c0a1b3`. Both active receipts matched the build, commit and archive fingerprint. The hosted Chrome gate passed with zero page errors in both environments. Staging reported its limited fixture coverage and unapproved odds. Production showed 50 initial Matches and two Best Slips, and successive continuations reached 100 and 150 unique fixtures. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [market and card display](markets-and-display.md).

Both hosted MariaDB ledgers verified all 99 required migrations. The nine repaired triggers have compound bodies, the replay cache updater precedes its logger, and each ledger contains one finished repair record. The preflight captured the affected schema definitions and order off-host. Isolated MySQL and MariaDB restore checks exercised the repair. [Prediction trigger repair](#prediction-trigger-repair), [backup and restore](../next-js/docs/backup-restore.md).

Read-only production checks at 390px and 1440px in both themes verified the compact layout, six performance cards and absence of Matches odds. A separate public sample of 50 finished Matches showed two **No pick available** labels with explanations, one **No forecast available** label and 21 priced-fallback dots. The public Slips check verified available cards and their locked previews. [Matches and Slips display](markets-and-display.md).

### Mobile Matches and Slips card release

On 3 December 2026, staging and production activated commit `c7b264a60a9e5a2fc7d91f8e94ef100341c6c0c5`, Next build `YBrE6jgDlQQfWG7phcoik`, from ZIP SHA-256 `3e857ee2a08267483311fb7b011e7d2cdf9378f129ef1553645704904cd4b348`. The active manifests matched across both environments. The receiver transferred 2,787,665 bytes across 121 files to each environment and verified all 99 existing MariaDB migrations. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The hosted Chrome gate passed with zero page errors in both environments. Staging reported zero fixture coverage and unapproved bookmaker odds. Production showed 50 initial matches and two slips. Two Matches continuations reached 100 and 133 unique fixtures. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Matches and Slips display](markets-and-display.md).

Read-only production Chrome checks passed at 320, 390 and 430 px in light and dark themes. Every document served the expected Next build, with zero horizontal overflow and zero page errors. The shared header kept status clear at the right, and the stacked rows aligned the team crests and names at the left with corresponding scores at the right. Como–Cremonese showed Italy, Coppa Italia, 23:00 EAT, its full-time winning prediction status and scores of 0 and 2. Matches kept odds hidden. The released América de Cali–Millonarios slip leg showed Colombia, Primera A, **Won** and **FT**, scores of 0 and 1, and its original 1.31 odds at the right of the prediction row. The 3 December Slips view had two locked slips with 13 fixture previews and hidden leg odds. The 2 December archive showed 10 slips and 54 priced legs. [Production Matches](https://goalhint.com/en/matches), [production Slips](https://goalhint.com/en/slips).

### Mobile match-card header and typography release

On 3 December 2026 in Kampala, staging and production activated commit `33c28d1aa67087d7ba18697b68f33fda102d9bcb`, Next build `mSXgGVWdtO-wsBuyvRgWl`, from ZIP SHA-256 `21dbfb54261c62141a86ee411eaec327a62dbfe082239b1766271d491fbbe4b6`. Both active manifests matched. The receiver transferred 2,795,330 bytes across 121 files to each environment and verified all 99 existing MariaDB migrations. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

The hosted Chrome gate passed with zero page errors in both environments. Staging reported zero fixture coverage and unapproved bookmaker odds. Production showed 50 initial matches and two slips. Two Matches continuations reached 100 and 131 unique fixtures. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local rendering and browser checks on Matches and Slips verified the mobile day and abbreviated month, 15 px semibold team names, and a text-only country name followed by the league name. Desktop checks verified the year, country flag and league logo. [Shared match-card layout](../next-js/docs/match-card.md#phone-and-tablet-below-64rem), [Matches and Slips display](markets-and-display.md).

Read-only production Chrome checks passed at 320, 390 and 430 px in light and dark themes. All six configurations served Next build `mSXgGVWdtO-wsBuyvRgWl` with zero horizontal overflow and zero page errors. Both samples showed team names at 15 px and font weight 600, with the country and league names in text. Como–Cremonese showed `2-Dec 23:00 EAT`, Italy, Coppa Italia and a 0–2 full-time score. The released América de Cali–Millonarios slip leg showed `2-Dec 04:30 EAT`, Colombia, Primera A and a 0–1 full-time score, with the original 1.31 odds aligned at the right. The 3 December Slips view had two guest-locked slips with 13 fixture previews and hidden leg odds. The 2 December archive had 10 released slips and 54 priced legs. [Production Matches](https://goalhint.com/en/matches), [production Slips](https://goalhint.com/en/slips).

### Match card odds and Paid Access override release

On 3 December 2026 in Kampala, staging and production activated `de50bac7759d0ae99d78b359ee78c67a662e64c2`, Next build `PIEPf-0dpSjBZO32Hnrcf`, from ZIP SHA-256 `84c00a5c9acc2c5b07c173a142076ce4e46debf2ee8257e009421eec0a888882`. The receiver transferred 14,282,823 bytes across 628 files to each environment. Each MariaDB database applied `20261203130000_individual_paid_access_override` and verified all 100 required migrations. Independent TLS checks confirmed that `MemberAccount.paidAccessOverride` defaults to false and the web roles can read and update it. Both hosted Chrome checks passed with zero page errors. Staging had zero fixture coverage and no odds display approval. Production showed 50 initial Matches and three Slips. Two Matches continuations reached 100 and 127 distinct fixtures. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [Hosted Chrome check](../next-js/scripts/verify-hosted-feed-browser.mjs), [Paid Access](subscriptions.md).

Local SSR and Chrome checks verified exact odds after the pick and probability, with no odds on locked or unpriced cards. On production, a completed fixture showed **Odd: 1.10** at 320, 390 and 1024 px in both light and dark themes. All 39 sampled guest-locked cards withheld odds. Both mobile scores in scored fixtures were 20 px from the card edge, up from 8 px in the local baseline. The mobile kickoff showed the abbreviated weekday and full date above the hyphenated country and league. Four existing feed integration failures reproduced at the same assertions on `33c28d1a`. Both exact-price integration checks passed on both builds. [Production Matches](https://goalhint.com/en/matches), [Match cards](markets-and-display.md#where-markets-appear), [Rendering checks](../next-js/scripts/verify-match-card-rendering.py).

The production football worker activated `eacfa8a27bea7de13de4a89ed03a8a7cdc3e350b`, worker archive SHA-256 `d421f7c8d308f39a652d1414929018be369828a74e14f961954e31e95d9d88e9`. The candidate passed its launcher policy and TLS database checks after migration. The existing cron launched it at 09:35 Kampala time. Its readiness log and both live pollers confirmed startup across 405 competitions. The separately scheduled Best Slips publisher runs `6842db1c` and reported successful targeted odds refresh for its 09:30 run. API-Football probabilities continue through strict validation while the separate rounding approval lacks verified evidence. [Odds refresh](odds-and-market-updates.md), [Provider rounding](prediction-engine.md#forecast-engines-and-source-routing).

After cutover, the worker polled results and scheduled odds reconciliation. Two history job warnings came from jobs that had already failed attempts on the previous worker. One reached its retry limit and the other was still retrying during the check. [History coverage](prediction-engine.md#forecast-engines-and-source-routing).

### Flutterwave checkout configuration

On 3 December 2026, staging and production installed their own Flutterwave server key, webhook signing secret and HTTPS webhook URL. Staging used sandbox and production used live. Passenger restarted, and unsigned webhook probes returned HTTP 401 on both hosts. The owner confirmed distinct dashboard webhook registrations and the production merchant's Uganda Mobile Money collection and settlement configuration. Production retained global Paid Access Off and the enabled override for the designated member. The owner saved usable MTN and Airtel receivers. [Hosted configuration runbook](../next-js/docs/deployment/how-to-deploy.md#update-hosted-web-settings), [access and purchase rules](subscriptions.md).

The original Flutterwave Standard page allowed payer edits in staging. Production temporarily held the server key while the direct charge and signed return path were qualified. Staging `0145d42e` accepted the browser return and issued one access period, while its independent webhook returned HTTP 400. The provider delivered a flat payload with `event.type`, `id` and `txRef`. Staging `7b4b35e5`, Next build `mHroisBYpi_5MIJmToWR3`, accepted that webhook at 11:49 Kampala with the browser return held. The sandbox test verified one UGX 1,000 payment, one receipt and one access period, with exact amount, currency, transaction and registered payer matched. Replaying the signed return left one accounting result. [Payment implementation](payments.md), [signed return path](../next-js/src/server/members/flutterwave-navigation.ts), [checkout reconciliation](../next-js/src/server/members/checkout.ts).

Production promoted the same ZIP with SHA-256 `1cff63390efed7663b28a2a4a8d4c6a3816971eae22c01328f4e32cda0d190c9`. Both verified 100 migrations and the Chrome gate passed. After restoring the production server key, a read-only lookup reached Flutterwave and the post-restart smoke passed. The audit found three active plans, two usable manual receivers and zero stored Flutterwave payments. Live collection, settlement and receipt delivery still required verification. Eligible member visits could trigger wallet renewal. A dedicated production renewal schedule remained pending at verification. [Payment verification limits](payments.md#implementation-limits), [wallet renewal](wallet-and-referrals.md#auto-renewal-from-wallet), [maintenance operations](../next-js/docs/account-notifications.md#operations).

### Compact subscription Pay and business receipt settings

Migration `20261203150000_business_receipt_email` adds a nullable private field to `SubscriptionSettings`, covered by the existing table grants. Checkout reads the approved **Business receipt email** and sends it as the email in the provider charge payload. [MariaDB migration](../next-js/prisma/mariadb/20261203150000_business_receipt_email.sql), [charge construction](../next-js/src/server/members/checkout.ts), [payment settings](payments.md).

On 3 December, both hosts activated `7f906750`, Next build `q_63tWJC-YUZGjndS5iym`, from ZIP SHA-256 `81a8a927a20b488f015b16fd9a702e6245fe5af4e6e50b5ef118cec76b9ed2a3`. They verified the new field's read and write grants, all 101 migrations and Chrome. Staging verified the registered-number form and completed one UGX 1,000 sandbox authorization with one receipt and access period. Both unsigned webhook probes returned HTTP 401. Production verification covered browser and schema behavior. [Payment verification limits](payments.md#implementation-limits).

### Automatic checkout qualification

The automatic checkout source change adds the `20261210120000_automatic_checkout` schema to both deployment paths. Apply the migration and verify the application role's challenge-table grants before updating readers and writers. Run the legacy inventory and disposition workflow before promotion. Hosted staging must qualify both networks and exact automatic settlement with the opt-in sandbox exercise and private accounting verifier. Yoola transport-fixture evidence and real handset acceptance have separate release records. [Staging qualification](../next-js/docs/deployment/automatic-checkout-qualification.md), [legacy cutover](../next-js/docs/deployment/payment-cutover.md).

### Classic checkout staging qualification

On 3 December, staging activated `2e8e7e64`, Next build `kDCcqF1b2cTYTbcjuUTVP`, from ZIP SHA-256 `cddf14fe8272d0968d6846ccce8c9ee638d9771e4d6cdcaae5599398951cad65`. HTTPS and Chrome passed with 101 verified migrations. MTN and Airtel each completed a distinct UGX 1,000 sandbox charge and matched the registered number. Each produced one verified receipt and access period. Return replay kept one result, and the request check refused cross-account access. The provider verification returned the same email for both charges, which differed from the saved staging address. Receipt and notification delivery remained unverified. [Flutterwave authorization](payments.md#flutterwave-authorization).

### Classic checkout production promotion

On 3 December, production promoted the same `2e8e7e64` archive after owner approval. Chrome passed with populated Matches and Slips, including Matches continuation from 50 to 100 to 120 rows. HTTPS, access guards and all 101 migrations passed. The operator added the optional Flutterwave public and encryption keys to the private production profile. The sync matched the five Flutterwave settings after the Passenger restart. Each host retained its approved private receipt address. The hosts returned HTTP 401 to unsigned webhook probes. Live charge, merchant email matching and receipt delivery remained unverified at promotion. [Hosted release and recovery](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [hosted configuration updates](../next-js/docs/deployment/how-to-deploy.md#update-hosted-web-settings), [payment verification limits](payments.md#implementation-limits).

### Matches grouping promotion

On 3 December 2026, staging activated `04b76948` and passed the browser and HTTPS gates for Next build `UV1mcYQ_wi-vzV9K7uMTI`. Production activated the same ZIP with SHA-256 `a70bc60c5ff82c830c783206c1d6c9755bca694ad678c10f4d8bb12ee0aa135f`. Both targets verified all 101 required MariaDB migrations. Staging verified the grouping and sorting controls in both themes. Its available Matches cohorts had no fixture coverage.

Local browser checks used the actual continuation handler with 167 test fixtures and verified scroll-triggered pages at 390 and 1440 CSS pixels in both grouping modes. The sequence was 50, 100, 150 and 167 unique fixtures. Each append retained the selected order and the earlier fixtures, and a visible fixture stayed within 0.29 CSS pixels of its prior viewport position. The final page stopped continuation. Production verified the populated grouping controls, clock, shared edges and guest prediction locks in both themes. Its standard release gate continued the default Matches feed from 50 to 80 rows. The All outcomes checks reached 167 unique fixtures in both desktop Kickoff time and phone League, with three successful continuation requests each. Both reached the end without a scroll reset. One long extra-time status increased the 1440 CSS pixel document width by two pixels. The 390 CSS pixel phone viewport had no horizontal overflow. [Matches and display](markets-and-display.md), [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

### Matches Filters and Markets promotion

On 3 December 2026, staging passed the HTTPS and Chrome gates for `28108186`, Next build `HUXvJx3GL77luXV8iEWGO`. Production then passed the same gates with the identical ZIP and SHA-256 `b79d635148edc9181c92149a0c5173085d1607f761ccb0950b853e25bf5b918d`. Both active receipts verified all 101 required MariaDB migrations. Staging offered no multi-page fixture coverage. Its desktop light and phone dark checks verified the Filter menus, empty market selection, 62 allowed Completed outcomes and the guest lock for unfinished matches. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local Chrome covered both layouts and themes, including 320 CSS pixel phones. Its real continuation handler supplied 50, 100, 150 and 167 unique results in each grouping mode with less than one CSS pixel of anchor movement. Regrouping also retained the current rows after a live search. The isolated MySQL regression counted and paged the qualifying prediction set, and the browser built from those stored responses rendered the qualifying Over 1.5 pick at 76% and 1.92 with its own method. Raising the minimum to 77% returned no fixtures. [Matches and display](markets-and-display.md), [Stored feed regression](../next-js/tests/match-feed.integration.mjs).

Production Chrome repeated the Filters, Markets and guest-lock checks at 1440 CSS pixels in light mode and 390 in dark mode. Scrolling the populated Today All outcomes feed reached 50, 100, 150 and 167 unique fixtures in both desktop Kickoff time and phone League. The final page ended continuation in both views. The page preserved the URL and stayed below the top while appending. Both populated layouts fit the viewport. The kickoff headings showed decorative clocks and league headings included competition logos and country flags. [Production Matches](https://goalhint.com/en/matches).

### Markets chooser layout promotion

On 3 December 2026, staging passed HTTPS, the standard Chrome gate and the Markets layout check for `d6bc686b`, Next build `JDH6z4upSnQwRCciyda0b`. Production then passed HTTPS and the standard Chrome gate with the identical ZIP and SHA-256 `6f00e3a79d8c38a298f71ae421327fad905c78192045fae469f9b33cea0788bd`. Both active receipts verified all 101 required MariaDB migrations. The standard production gate loaded the populated Matches and Best Slips feeds and continued Matches past its first page. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Staging had zero fixture coverage in the standard check. Chrome verified the served build and guest catalogue at 320, 390 and 1440 CSS pixels in light and dark. Completed exposed all 62 exact choices and the unfinished state kept its subscription lock. The two direct combination headings included 2.5, and whole checkbox-and-label options reflowed in the 480 CSS pixel and maximized desktop dialog. Match, home and away goal columns put Under before Over. The pinned search stayed clear of focused options, the three shared Filters menus stayed readable, and applying and resetting one exact selection kept the established draft workflow. Entitled access was verified with a local fixture. [Markets and display](markets-and-display.md), [Staging Matches](https://test.goalhint.com/en/matches).

Production served the same build and passed the same six Markets checks. The 480 CSS pixel dialog put the complete options on rows of two or three and the maximized dialog fit all six options from each combination per row. At 320 CSS pixels, rows held one or two complete options without horizontal overflow. Both hosts displayed the exact headings **Double chance and total goals 2.5** and **Match result and total goals 2.5**. [Production Matches](https://goalhint.com/en/matches).

### Guest Markets catalogue promotion

On 3 December 2026, staging passed the HTTPS and standard Chrome gates for `def8907b`, Next build `5dFkSVRcLD3wZ3PG3JMjI`. The first production attempt lost its SSH connection during the Chrome gate. A production document check found the previous build serving, and the deployment tool recovered the interrupted release on the next apply. The retry passed the same HTTPS and Chrome gates with the verified staging archive and SHA-256 `0cf869772f202915d647a85f6d66ba0a8b1e407eefdf3372576e87aa1d02fc57`. Both active receipts verified 101 required MariaDB migrations. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Staging had zero fixture coverage in the standard gate. Its Chrome matrix at 320, 390 and 1440 CSS pixels in light and dark verified the served build and reopened Markets from default guest Pending. All 62 public option labels were visible after expanding More markets, with disabled exact controls and zero catalogue requests. Broad filters passed Cancel, Apply and Reset. Guest Completed could select and apply exact picks. Direct unauthorized catalogue, feed and summary requests each returned 403 without protected data. Both combination groups used one option per phone row and shared aligned column starts at the 480 CSS pixel desktop width. The maximized desktop dialog retained three paired rows per group. Entitled selection was covered with the local fixture. [Staging Matches](https://test.goalhint.com/en/matches), [Markets and display](markets-and-display.md), [Matches browser regression](../next-js/scripts/verify-unified-match-filters.js).

Production returned populated Matches and Slips feeds in the standard gate and passed the same six Markets checks. Chrome reopened the default guest Pending dialog in all four phone width and theme combinations. The public catalogue and exact combination headings appeared in both layouts. Native disabled controls and synthetic checkbox events left exact criteria unapplied. Broad family filters stayed usable, and eligible Completed views still applied and reset exact picks. Production also returned 403 for the three protected direct requests and measured the same aligned paired rows at both desktop modal widths. [Production Matches](https://goalhint.com/en/matches).

### Fixture archive and event evidence promotion

On 4 December 2026, staging and production activated `e621ccca` with Next build `RhdXhx8973a7GKFpOjIkL` and the same web archive SHA-256 `22ef5f535d58f83dc6ffcfb7bba772e593771673b09e4a71ca769fe7a1f0a3c0`. Both active receipts verified all 101 required MariaDB migrations and passed the HTTPS and Chrome gates. Staging reported zero fixture coverage with provider jobs disabled. Production loaded Matches and Best Slips, returned through browser history, and continued Matches from 50 to 100 and 150 rows. Both browser gates recorded zero page errors. Local verification passed 128 focused unit tests and 55 isolated MySQL 8.4 integration tests. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Archive behavior](fixtures-and-live-data.md#historical-fixture-and-detail-backfill).

The inactive production worker for the same commit passed policy and TLS database preflight using source archive SHA-256 `81a01dcec0ebc0ccd92b9a7a5c3edea4f52cb7c5af4fd8bbd1ff7a0b3d2b6f89`. The selector switched at 01:39 Kampala time. The previous process drained under the existing lock and the 01:45 cron tick started the new release. It reported ready at 01:45:03 and attached both pollers across 408 competitions at 01:45:06. The cron checksum matched throughout the handoff. The previous football worker and web ZIP were retained at the time. [Worker handoff procedure](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The 02:00 Kampala Best Slips publisher recorded a successful odds refresh for that slot and found no qualifying additions. [Publisher schedule](../next-js/docs/daily-slip-publications.md#hosted-hourly-rollout).

Read-only verification found an existing result recovery backlog. The latest completed result batch was at 15:01:59 Kampala time on 3 December. One later batch, received at 15:02:32, was incomplete with zero applied observations at verification. Its first row carries raw provider status `Canc` and normalized status `unknown`. The lifecycle authority rejects that combination because it requires the exact mapped provider status `CANC` for a cancellation. Result polling attempts recovery before dispatching a fresh poll. The delayed and standby states occurred on both worker releases. [Result recovery](../next-js/src/server/results/result-sync-service.ts), [Lifecycle authority](../next-js/src/server/live/live-authorities.ts).

### Forecast readiness and result recovery promotion

On 4 December 2026, `38031914` reached `development`, `staging` and `production`. The local development launcher applied five previously pending migrations and verified all 101. Matches and its list and summary APIs returned HTTP 200 from the stored local snapshot. The development source ZIP verified SHA-256 `27828eb2f4538bb3206ec2f4558245f928e1b14bd29fd7907d01e1e199a4a428`. [Development launcher](../next-js/scripts/development.py).

Staging and production passed the HTTPS and Chrome gates with Next build `rOY0xMujX12lRu-w7-HDP`, web archive SHA-256 `a8fdafea3560223b4fd17ba1d45408ebb9a0eb01147212dde398efbd03cbe7fe`, and the same 101 required MariaDB migrations. Production loaded Matches and Best Slips and continued Matches from 50 through 100 to 150 rows. In Chrome, both archived mobile examples kept the pick, probability and odds on one line at 320, 360 and 390 CSS pixels in light and dark. The production guest API and cards withheld the Provisional count. Full-access disclosure passed isolated MySQL and local Chrome during implementation. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Provisional count](../next-js/docs/match-feed-api.md).

The production worker archive SHA-256 was `4a2166717a9d43db697c97275aaf5ce91a9b2422c0e681c36cdd6173ffa87466`. The inactive candidate passed the launcher policy and TLS database preflight. After the 03:12 Kampala selector switch, the previous process drained and the existing 03:15 cron tick started the new process. It reported ready at 03:15:03, with Local Engine-first enabled and provider prediction fallback disabled, and attached both pollers at 03:15:05. A live poll completed at 03:15:06. The previous worker had already completed a live poll at 03:10:50 after the provider-day rollover. The cron checksum matched across the handoff, and the prior web and worker releases were retained for rollback. [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [Result recovery](../next-js/docs/fixture-result-sync.md).

At 03:15:22 Kampala time, the new worker had completed three result batches under the current provider-day account without errors. The sealed 3 December `Canc` batch belongs to the previous provider-day account and remained incomplete at verification. The four fixtures from the earlier screenshot had received full-time results from a 03:03 catalog update before the cutover. [Result recovery](../next-js/docs/fixture-result-sync.md), [Fixture discovery and sync](fixtures-and-live-data.md).

The first selective odds run requested 24 fixtures and recorded 23 verified empty replies and one failed check. The first forecast-history scan used its six-request budget and still found insufficient support for the two fixtures it assessed. These observations verify that both jobs ran in production. They describe one bounded pass. [Selective odds checks](odds-and-market-updates.md), [Forecast history preparation](fixtures-and-live-data.md#historical-fixture-and-detail-backfill).

The 03:30 Kampala Best Slips publisher run confirmed its paired odds refresh succeeded and found no qualifying additions. Both live football pollers remained attached, and live results continued through the slot. [Publisher and paired odds runbook](../next-js/docs/daily-slip-publications.md#targeted-odds-refresh).

### cPanel Passenger recovery

On 4 December 2026 at 03:29 Kampala time, Apache restarted during cPanel maintenance. Regeneration used stale Passenger settings. Production's stored runtime pointed to cPanel's missing-Node helper, causing HTTP 500. Staging's runtime path contained a trailing newline, so cPanel removed its generated application includes and staging returned HTTP 404.

The 4 December recovery set both durable cPanel application registrations to `/opt/cpanel/goalhint-nodejs24/bin/node`, a cPanel-valid path to the installed Node 24.18.1 binary. The recovery backed up Apache and Passenger configuration, regenerated both HTTP and HTTPS includes, validated Apache syntax, and gracefully reloaded Apache. Both sites served their existing `rOY0xMujX12lRu-w7-HDP` build. Matches, the bounded list and summary APIs, and the guest session returned HTTP 200. Chrome verified both hosted feeds with zero page errors, including production Matches pagination from 50 to 100 and 150 fixtures. [Production Matches](https://goalhint.com/en/matches), [staging Matches](https://test.goalhint.com/en/matches), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## Match card team-name copy rollout

On 4 December 2026, `eccaf8e4` reached `development`, `staging` and `production`. The running local development server returned 50 Matches cards with 100 copy buttons from the Last 30 Days view. A mobile browser check exercised both controls. [Match card controls](../next-js/docs/match-card.md#copying-team-names).

Staging and production passed the HTTPS and Chrome release gates for the same web archive with SHA-256 `e3102ddafc83390b3e3611979c52c5c2a13fe65f69d4ab1cd90724df222b3043`. Both served Next build `UMPDcx4wXD9O8G2U7UsuO` and verified the unchanged inventory of 101 required MariaDB migrations. Staging retained `noindex`. Because its Matches cohort was empty, the staging clipboard check used a sample fixture supplied only to the browser and verified both buttons on mobile and desktop. Production returned 100 copy buttons in the first 50 Matches cards and paginated to 150 cards in the release gate. Live clipboard checks copied both names on a locked mobile card in dark mode and on an unlocked desktop row in light mode. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## Competition line copy rollout

On 4 December 2026, `4b455aba` reached development, staging and production. The running development checkout returned HTTP 200 for Matches and Match Details and verified the exact team and full-match text at 390px and 1440px. [Match card copy actions](../next-js/docs/match-card.md#copying-team-names), [Match Details banner](../next-js/docs/match-details.md).

Both hosts passed the HTTPS and Chrome release gates using the same archive with SHA-256 `68e14d2af1ecbd90dfe92e1fa74c61a197edc75b578ff07c84a420b5d74b0393` and served Next build `Jlb8TiP7KA96a5IJNBWaa`. The migration inventory stayed at 101. Staging retained `noindex` and verified all three Matches copy actions on mobile and desktop with a sample fixture supplied only to the browser. Its stored Matches cohort was empty and the sampled Match Details route returned 404. Production returned 100 team copy buttons and 50 full-match buttons in the initial 50 cards and paginated to 150 cards. Live clipboard checks passed on Matches and canonical Match Details at 390px in dark mode and 1440px in light mode. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## Phone spacing and Matches recovery rollout

On 4 December 2026, application commit `0b8b5e1a` advanced through local development, staging and production. Development-only receipt commit `e39cc79e` recorded the verification. The hosts activated the same web archive with SHA-256 `d4b59d48619982004849351205f80e9dedc7b91fc9a7c8cb17324bbf40f9e2e0` and Next build `YmYt8KJfrdGqzNsoz2Q6F`. Each transferred 2,968,450 bytes across 129 files and verified all 101 required MariaDB migrations. Both passed the HTTPS and Chrome release gates with zero page errors. Production continued Matches from 50 to 100 and 150 rows. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

In the isolated Chrome fault test, the exact reported Matches query loaded successfully through the service worker with a 20-second header delay. Under the same fault, another document reached the usual 15-second recovery screen and loaded on retry. Separately, desktop and phone fixtures checked the spacing in light and dark themes. The phone match cards measured 14–16px shorter and the Match Details scoreboard measured 12px shorter. [Connection recovery](../next-js/docs/offline-startup.md), [phone spacing](ui-implementation.md#phone-spacing).

On both hosted environments, a fresh Chrome session loaded the reported Today Pending Matches URL through the updated service worker and retained every filter. Staging showed its explicit coverage state and production rendered 50 fixtures. Both environments prepared the offline connection page. [Staging Matches](https://test.goalhint.com/en/matches?result=pending&when=today&dir=asc&picks=all&sort=kickoff), [production Matches](https://goalhint.com/en/matches?result=pending&when=today&dir=asc&picks=all&sort=kickoff).

## Member payment refinement rollout

On 4 December 2026, staging activated `be793f10`, Next build `Rwlnw_b4nyNn0t5-kQJe2`, from ZIP SHA-256 `e8850a2818ddc91e4f9ffc32867d4ed51e4b8571e9a49bc0f8c126c5ab742c0b`. The transfer verified all 101 existing MariaDB migrations and passed HTTPS and Chrome. The first SSH transfer stalled before switching the application. The documented operator recovery released the staging lock and retained the prior build. A smaller transfer chunk size completed the retry through the same release receiver. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [recovery precedent](../next-js/docs/reports/performance-reliability-2026-11-28.md).

Staging retained `noindex` and passed all six guest checkout-return checks, including filtered Matches and Slips, dated Matches and the external-destination fallback. The private checkout and notification endpoints returned HTTP 403 to guests. The unsigned payment webhook returned HTTP 401. Chrome verified the two filtered checkout-to-login journeys at 390px in dark and 1440px in light. The staged feed had empty coverage, so populated list and scroll checks used the local fixture. [Subscription returns](subscriptions.md#start-a-trial-or-buy-a-package), [payment verification](payments.md#implementation-limits).

A synthetic staging member verified the registered-number display and the network and Terms prerequisites. The authenticated staging form showed the manual method disabled. Manual evidence and correction verification used the local browser and MySQL fixtures. One staged sandbox payment produced one approved request, receipt and linked access period. The same-request status check kept one result, and the exact Account record rejected access by the other synthetic member. The approved app return opened the exact filtered Matches view. Opening its approval notice persisted read state, reduced the unread count and linked the correct request. The staging access log had no signed browser callback for that request, so the app return and status recheck supplied the hosted evidence. [Checkout browser verification](../next-js/scripts/verify-checkout-pay.mjs), [isolated checkout verification](../next-js/tests/checkout.integration.mjs).

The matched guest benchmark completed 20 of 20 HTTP requests on each build. Median completion time before and after was 706 and 1,237 ms for the Matches document, 559 and 446 ms for the Matches list, 548 and 490 ms for its summary, 635 and 383 ms for the Slips API, and 476 and 432 ms for the guest session. The Matches document median time to first byte was 703 and 449 ms. These samples used three measured requests per route and staging's empty cohorts. [Benchmark script](../next-js/scripts/benchmark-vps-http.mjs), [local quote timing](ui-implementation.md#verification).

Production promoted the same verified archive after staging acceptance. HTTPS and Chrome passed with zero page errors. Chrome continued Matches from 50 to 100 and 150 rows, and Best Slips from 20 to 21. Both feeds showed ready outcome counts. One in-app Best Slips sample reached its first rows in 25.9 seconds. A direct Best Slips visit reached its first rows in 2.6 seconds. All six guest checkout-return cases passed. Private payment and notification endpoints denied guest access, and the unsigned payment webhook returned HTTP 401. Both hosted release receipts matched the commit, build, archive and migration fingerprints, with clear deployment journals. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## Mobile Match cards and pull-to-refresh rollout

On 4 December 2026, staging qualified `d5c07a84` before production promoted it. Both served Next build `w9_P2j2GSruRsBqQVFWG0` from ZIP SHA-256 `af084ed004c7dc9e2ef030d21de7d94dc9bae03b421ca58925ade358ce8830f3`. Both verified the existing 101 MariaDB migrations and passed the HTTPS and Chrome release gates. Staging retained `noindex` and reported its expected empty fixture coverage and unavailable Slips odds. Production served populated feeds and continued Matches from 50 to 100 and 150 rows. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local Chromium checked card geometry and copy hit areas in light and dark at 320, 360, 390, 768, 1024 and 1440px. The gesture checks covered nested scroll panes, request coalescing and recovery after a failed read. Mobile Chrome verified in-place pulls on Matches, Slips, Builder, Performance, Contact and Account on both hosts. Production Matches retained pages 1 and 2 and the same URL and document after a pull. Emulated iPhone WebKit verified staging Matches and Builder. [Card browser check](../next-js/scripts/verify-match-card-browser.mjs), [refresh behavior](ui-implementation.md#how-ui-updates-and-refreshes).

The Android API 36 emulator ran the staging debug APK with the WebView handoff. Actual swipes showed the shared header progress and produced one successful read each on Matches and Account. The same Account gesture with the password field focused made zero requests and retained the draft. The native nested-scroll check was limited by the staged guest navigation. The public Android download remains the signed `1.0.0+8` release. The new handoff is qualified on the debug emulator build, and signed distribution and iOS device qualification remain pending. [Flutter handoff](../flutter/docs/web-app-integration.md), [Android packaging](../flutter/docs/android-release.md).

## Phone kickoff card spacing rollout

On 4 December 2026, staging qualified `85483944` before production promoted the same archive. Both hosts verified Next build `VAomQrJ5PLEEVYmSNZINw`, ZIP SHA-256 `35fd0242ec17e24c91a96d1b9d780079aa0e636cd5666a6747ca85a8a08ef6c5`, and the existing 101 MariaDB migrations. The HTTPS and standard Chrome gates passed on both hosts. The production gate loaded Matches from 50 to 100 and 150 rows. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

At 320px and 390px in both themes, the hosted checks exercised the league and both team copy actions. Staging had empty fixture coverage, so its deployed UI received three public fixtures in a browser-only response across two kickoff groups. Production used stored fixtures. The priced cards measured about 2px from league to home, 1px between teams and from away to the facts, 22px above the existing divider and 32px between groups. The team copy buttons used the 44px shared touch size. Local browser coverage also verified the scoped layout at 360px and the existing tablet and desktop layouts. [Match card browser check](../next-js/scripts/verify-match-card-browser.mjs).

## Slip match copy and spacing rollout

On 5 December 2026, staging qualified `80361b2e` before production promoted the same archive. Both hosts served Next build `Vq8qNCKnlBPmYqdpLdDXA` from ZIP SHA-256 `80112569790e4bbdeb43c997b3313b007740f115179bb32c3c5b138d314d1751`. Both verified the existing 101 MariaDB migrations, passed the HTTPS and Chrome release gates, and had clear deployment journals. Staging retained `noindex`. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Chrome checked the three clipboard actions in light and dark on mobile and desktop, including the full names behind truncated desktop labels. Phone rows had 1px gaps and 20px of bottom padding before a divider. Staging's archive had no available slips, so its browser received public results as a fixture. Production used published slips and also checked the analysis link. [Staging Slips](https://test.goalhint.com/en/slips), [production archive](https://goalhint.com/en/slips?period=yesterday&status=all), [slip display](markets-and-display.md#slip-cards-on-desktop-and-mobile).

## Shared phone match card spacing rollout

On 5 December 2026, staging qualified `dd1388ec` before production promoted the same archive. Both hosts served Next build `0Uig1QULb4sKljqlsEH6u` from ZIP SHA-256 `2fbade67255069fb35363f885966afc8872bf79ede2981f64aec4fc5018dd1df`. Both verified the existing 101 MariaDB migrations, passed the HTTPS and Chrome release gates, and had clear deployment journals. Staging retained `noindex`. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

At 320px and 390px in both themes, Chrome measured 4px gaps between card sections, metadata lines and team rows in kickoff-grouped Matches, league-grouped Matches and slip legs. The Matches copy controls measured 44px by 44px, and all three slip copy actions passed. Staging feeds were empty, so the browser replayed public fixtures. Production checks used published matches and slips. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches?when=yesterday&result=all), [production Slips](https://goalhint.com/en/slips?period=yesterday&status=all).

## Pre-match batch rollout

On 5 December 2026, staging qualified `eadeead4` before production promoted the same archive. Both served Next build `91bzPVSnusm-p7VxIIeda` from ZIP SHA-256 `48082b87d2e8d453c2b89fec64625c079d7fccf3f34539541e84d688c4196f0d`. Both applied and verified the staged plan migration as the 102nd migration. The HTTPS and Chrome gates passed. Production Matches loaded 50, 100 and 150 rows, and its existing Best Slips archive remained accessible. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Migration](../next-js/prisma/mariadb/20261205120000_staged_best_slip_plans.sql).

Production granted the two dedicated workers access to the private staged plan and verified the table's append-only guards. Football and Best Slips use worker source `dc7f9cb3`. The previous football process drained before the new worker reported ready at 03:40 Kampala time. The new worker reported Local Engine first, API prediction fallback disabled, and both live and exact-ID result pollers active. The publisher keeps its half-hour schedule and adds a supervised ordinary-day window from 01:45 to cover the 02:30 cutoff. [Worker operations](server-management-and-worker-optimization.md#pre-match-batch), [Minimum database grants](../next-js/docs/deployment/staged-best-slip-grants.sql).

A read-only sample of 1,800 recent successful forecast attempts averaged 3.87 seconds per attempt. Production verified two forecast lanes at 03:50 Kampala time to give the roughly 1,040 scheduled fixtures a better chance of finishing within the 40-minute forecast window. The existing eight-connection worker pool, provider quota and batch deadlines stayed in effect.

The dated preparation job entered the durable queue at 04:01:54 after the preceding settlement pass. Both fixture date imports succeeded, and the worker sealed the 1,011-fixture selection at 04:04:22. By 04:05, all selected jobs were linked and pending until preparation closed. [Scheduler tests](../next-js/tests/pre-match-batch.test.mjs).

At 04:30 Kampala time, football worker `f2654e31` resumed the same durable preparation job and sealed selection on its second attempt. It runs the batch scheduler independently of settlement and gives each targeted odds retry round a separate identity. The first catalog checks retained 341 bet definitions and 32 bookmakers. Both live pollers attached, Local Engine remained the only forecast source, and the dedicated publisher stayed on the compatible `dc7f9cb3` release. [Batch scheduler](../next-js/src/server/live/live-runner.ts), [Odds retry coverage](../next-js/tests/odds-import.test.mjs).

Preparation completed at 05:44. The first replacement forecast was recorded at 05:45:06 and the last at 06:09:20. The batch stored 367 current Local Engine revisions with priced best picks. The other outcomes were 535 missing verified pre-match odds, 78 insufficient history, 27 unavailable status observations, and four schedule changes. The worker sealed three slips at 06:10:02 and recorded a successful processing receipt. A production guest read verified that a sampled current revision remained private after staging. [Read gate](../next-js/src/server/matches/forecast-embargo.ts), [Staged plan](../next-js/src/server/slips/staged-best-slip-plan.ts).

At 07:00:04 Kampala time, the dedicated publisher appended all three staged slips in the 1.5–5.00 odds band. The public Slips API returned four records in the band, including the earlier publication. A second guest read returned the sampled batch revision both as the current forecast and through the exact revision route. The bounded slip search reported its search limit. The regular midnight run with a 02:30 finish remains configured for the following date. [Slips](https://goalhint.com/en/slips?period=today&status=all&oddsBand=1.5-5), [Clock policy](../next-js/src/domain/pre-match-batch.ts).

A read-only follow-up on the 535 odds skips found 338 with no accepted fixture odds state, 195 with bookmaker provider clocks older than 12 hours, and two with retrieval clocks older than 12 hours at the 05:45 preparation cutoff. Fourteen instrumented targeted rounds made 289 provider requests and the last reported 390 fixtures still due. The broad provider responses stopped at 14 of 68 pages and one of 44 pages across the two dates. Later rounds repeatedly found stale checkpoints. [Odds collection and verification](odds-and-market-updates.md).

Replaying the Local Engine's sealed history inputs confirmed all 78 history skips. Of these, 23 were short on one team's weighted results and 43 were short on both teams while passing the competition floor. The other 12 also fell below the competition-wide floor. All 78 had some usable results. The preparation scan began at the earliest fixture in each round and made 82 history requests to seven of the 23 affected competitions. For 55 of the 78 fixtures, neither team nor its competition received a dispatched history request during preparation. [Forecast history checks](prediction-engine.md).

Worker `76f6cacf` became ready at 08:20 Kampala time with two forecast lanes and both live pollers attached. It rotates history collection, gives priority to quotes needed by preparation close, allows up to 60 targeted odds checks per round under the existing quota, and can open one fresh date walk after a restarted scan goes stale. The worker preflight and focused tests passed with the dedicated production role, and isolated MySQL verified receipt recovery. The Local Engine remains the sole forecast source. The next ordinary batch still opens at 00:00, closes collection at 01:45, and finishes by 02:30 Kampala time. The existing publisher release and cron remain active. [Batch operations](server-management-and-worker-optimization.md#pre-match-batch), [Odds recovery](odds-and-market-updates.md).

## Priced Matches and Best Pick rollout

On 5 December 2026, staging and production activated `328be328`, Next build `oJrWdW07ulllOO4eX6o7b`, from ZIP SHA-256 `b5f59efef0ff82888fa6d0180352525de1bbecb02c8960554aae0c938ec25eca`. Both verified the existing 102 MariaDB migrations. The first production attempt rolled back automatically after a Matches continuation returned HTTP 503. The same archive passed on retry. Chrome loaded Matches from 50 to 100 and 150 rows and opened Best Slips with no page errors. Staging retained its normal empty fixture coverage. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Production browser and API checks verified the default Kampala window from 03:00 today through 02:59 tomorrow, the Best Picks and wider priced scopes, and Reset. A read-only historical sample returned 193 official Best Picks and 218 priced fixtures. The official outcome cards and the Won drilldown agreed with the 164 wins and 29 losses in the official cohort. Local verification covered both window boundaries in MySQL and the default and Reset in Chrome on desktop light and phone dark with a non-Kampala device timezone. [Matches API](../next-js/docs/match-feed-api.md), [Market display](markets-and-display.md).

The production worker and publisher were switched after the web gate passed. The 10:00 Kampala publisher run reported no qualifying additions. After the prior football worker drained, the scheduled 10:05 tick started the new release. It reported ready at 10:05:04 with two forecast lanes and API prediction fallback disabled. Both live pollers attached at 10:05:09, and the first result poll completed at 10:05:13. The cron checksum matched across the handoff. The new official policy applies to future decisions and preserves sealed earlier revisions. [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [Official policy](prediction-engine.md).

## Chronological daily Slips promotion

That release introduced staged plan version 2 and kept support for version 1. Both versions publish to the current archive schema. The 48-window planner and append checks passed local verification. Production timing requires the successful process receipt and the corresponding append timestamps before 02:30 Kampala time. [Batch launcher](../next-js/docs/daily-slip-publications.md#opt-in-batch-launcher), [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The daily official-pick change uses existing forecast, manifest, audit and slip tables. Qualify the readers for accepted receipt and original schedule access before switching the compatible publisher and then the football worker. Switch workers outside an active daily batch. The new worker can finish an existing legacy preparation job and a segmented batch needs a compatible worker through completion. Replaying 1,011 eligible fixtures against measured attempt times finished in 26 minutes 55 seconds with four forecast lanes, and in 32 minutes 19 seconds with a 20% latency increase. This is simulated capacity evidence. The ordinary production run supplies the definitive 02:30 publication check and 03:00 archival check. [Worker operations](server-management-and-worker-optimization.md#pre-match-batch), [Staging and production](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

## Daily cycle lock rollout

On 5 December 2026, staging qualified `68016155` before production activated the same artifact, Next build `1pX3_uOG2UF4N8igdGE4N` and ZIP SHA-256 `a27f1c3476586392eb30115de6a7ec51e93e93c83815fe2ec76e5a7f3873eae5`. Both verified the existing 102 MariaDB migrations and passed the HTTPS and Chrome gates. Staging had its expected empty coverage. Production Matches continued from 50 to 100 and 150 rows, and the existing Slips archive opened. Both Chrome checks reported zero page errors. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

A production anonymous read for the 5 December Kampala window found 372 qualifying Matches rows and the same count in the performance summary. The Won drilldown returned all 293 recorded wins. In the finished cohort the list and summary both returned 337. All 10 sampled finished records had a Local Engine forecast, an official Best Pick and its recorded price. The original publication receipt was verified independently on 12 fixtures through the candidate publisher role. [Matches API](../next-js/docs/match-feed-api.md), [Official prediction policy](prediction-engine.md).

After the web gate passed, the compatible publisher and football selector advanced under the existing release checks. The previous football process drained. The scheduled 22:55 Kampala start reported ready at 22:55:04 with four Local Engine forecast lanes and API prediction fallback disabled. The exact-result and live-detail pollers attached at 22:55:06. A successful result poll at 22:55:20 applied 37 updates. The existing cron entries and quota configuration stayed in effect. The isolated database tests exercised the 02:30 cutoff and 03:00 archive boundary. The 6 December ordinary cycle supplies the separate live timing check. [Batch operations](server-management-and-worker-optimization.md#pre-match-batch).

On 6 December, both date imports succeeded by 00:00:53 Kampala time. One committed run contained 828 distinct fixtures. The final preparation segment completed at 01:44:00. It preceded all 564 accepted forecasts and 564 priced Best Picks, recorded from 01:45:09 through 02:12:41. All stored available markets used the Local Engine. No forecast breached the 02:25 forecast deadline or 30-minute kickoff lead. The process sealed a version 2 slip plan and completed at 02:24:21. The publisher appended 28 slips across three bands by 02:24:34, ahead of the 02:30 cutoff. [Batch schedule](server-management-and-worker-optimization.md#pre-match-batch), [Slips publication](automatic-slips.md).

Production snapshots at 02:33 and 03:23 Kampala time returned identical ordered seals for the previous cycle's 367 forecasts, 367 original priced decisions and four published slips. The live workers stored a verified result at 03:13, accepted further match details and recorded post-lock settlement batches. [Archive rules](prediction-engine.md), [Live data](fixtures-and-live-data.md).

## Forecasts without bookmaker odds rollout

On 6 December 2026, staging and production activated `7dccc70e`, Next build `HJXnainwsYaiF3HBKnECp`, from ZIP SHA-256 `a7a93548e7a807676b7545d33f3b97936422bae83bc26dda4e69e1e8d05bd910`. Both verified the existing 102 MariaDB migrations and passed HTTPS and Chrome. Staging had its expected empty fixture coverage. Production verified both the waiting state before the current batch publication and populated Matches and Slips from the previous day. The deployment checker uses the current waiting text and recognizes a ready Matches summary that follows a streamed placeholder during rollback. The same archive passed on retry. [Browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Rollout recovery](../next-js/scripts/receive-hosted.py).

The production worker and publisher candidates passed preflight using the dedicated database roles. The 6 December run continues on the worker that started it. The new worker applies the forecast admission change at the next ordinary batch after handoff. [Worker timing](server-management-and-worker-optimization.md#pre-match-batch).

The widened Matches request timed out on the populated 5 December archive during postflight. The corrected query reads eligible forecast revisions once and ranks their exact outcomes in bounded groups. Candidate source under the read-only production database role returned 960 widened matches in 7.04 seconds. Finished Match Result with odds 1.10–2.00 returned 36 matches in 4.47 seconds, and the sampled selection displayed 1.91. No individual statement exceeded 1.42 seconds. [Scoped forecast reads](../next-js/src/server/matches/feed-read.ts).

Staging and production then activated `8aa21fb7`, Next build `i4RUo-PBtoEXyLTA2TA8I`, from ZIP SHA-256 `b1c5e0d951dcf6e7c01dd3ab12fcc6006dd717bb0434d890941bc9716093754d`. Both verified 102 existing migrations and passed HTTPS and Chrome with zero page errors. Production returned 352 finished matches with official priced Best Picks and 821 finished matches after clearing Odds required. Both views reported the same 352 official outcomes, and the 307 wins matched the drilldown. The widened public request completed in 8.96 seconds. [Matches API](../next-js/docs/match-feed-api.md).

After the 03:00 archive lock, the publisher and football selector advanced to `8aa21fb7` under the existing cron. The newly scheduled worker reported ready at 03:30:04 Kampala time with four Local Engine lanes and API prediction fallback disabled. Both live pollers attached at 03:30:10. The observed 03:30:43 result poll applied 17 updates. The worker first uses odds-independent forecast intake in the 7 December ordinary batch. Isolated MySQL already verified that an unpriced forecast is stored, remains accessible in Match Details and retains its original decision across later pricing and the archive lock. Chrome tested filter Apply and Reset in desktop light and phone dark, and 271 focused tests passed. [Forecast intake](prediction-engine.md), [Matches and Builder filters](markets-and-display.md).

## Matches and Slips display rollout

On 6 December 2026, staging and production activated `8c4a4eb9`, Next build `sP-kp5wNvmym5GjNok4RZ`. Both active receipts matched ZIP SHA-256 `dae491bf47d8ea89645261755c032f60443fd93efa77ec6e0b2b16d69003862e`. Both environments verified all 102 MariaDB migrations and passed HTTPS and Chrome checks with zero page errors. Staging used its expected empty fixture coverage. Production showed 564 official Best Picks in the Matches summary and 21 Best Slips in the default band during verification. Matches continued from 50 to 100 and 150 rows, and Best Slips continued from 20 to 21.

Staging Chrome checks verified the responsive status and sorting controls in desktop light and mobile dark, and confirmed that clearing **Odds required** applied the forecast scope. The Pending card displayed its count without the provisional line. Local production-build Chrome checks exercised foreground loading and retry behavior in both themes, including reduced motion. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Display behavior](markets-and-display.md).

The same day, both environments activated `00ecdcfd`, Next build `u89oZyhOH6aZNbFphvm6y`. Their active receipts matched ZIP SHA-256 `dbe5eb1697c2712222312606d133ba3150f44932d0681b95e76d4f6069a0f777`. HTTPS, Chrome and the 102-migration verification passed on both hosts. The follow-up reserved the shared badge width on the first desktop render. Production Chrome measured 96px on archived Matches before and after hydration, and on Matches and Slips in desktop light and mobile dark. [Desktop grid](../next-js/src/components/match/match-columns.ts), [Browser regression](../next-js/scripts/verify-match-card-browser.mjs).

## Independent slip bands rollout

On 6 December 2026, staging and production applied `20261206120000_longer_automatic_slips` and verified all 103 MariaDB migrations. Both activated `0a01a46c`, Next build `i6hnYUJzV9DXDXdFPw6NQ`, from ZIP SHA-256 `d09cc798bb0f865fb715d150a20c8e008098391987ffcfc30d2caaea3f323afd`. HTTPS and Chrome checks passed on both targets. Production held the Slips publisher lock during the schema migration. Read-only preflight and postflight fingerprints matched for all 428 production slips, 2,212 legs, 168 append batches and 34 parent publications. Staging qualified with provider jobs disabled. [MariaDB overlay](../next-js/prisma/mariadb/20261206120000_longer_automatic_slips.sql), [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The production handoff switched the Slips publisher first and verified its release selector before switching the football selector. Both candidates came from worker archive SHA-256 `634bf105a388eda2b557713a160529197406d1c8fb84ac76898bd93652ef3de2`. The publisher preflight verified accepted selections from 12 production fixtures. The prior football process drained after both selectors were verified. The scheduled worker reported ready at 06:55:03.812 Kampala with four Local Engine lanes and API prediction fallback disabled. Both live pollers attached at 06:55:07, and the result poll at 06:55:13.529 applied 11 updates. [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The selected publisher passed a fixed-clock probe for the 02:29 planning deadline and the 02:30 Kampala append cutoff. The probe reached plan lookup immediately before cutoff and made zero reads or writes at or after cutoff. Isolated MySQL verified rollback when an append crossed the deadline. The most recent ordinary production append before promotion was the 6 December version 2 run at 02:24:34.677 Kampala. The first ordinary live version 3 run is scheduled for 7 December. [Cutoff implementation](../next-js/src/server/slips/staged-best-slip-plan.ts), [MySQL publication verification](../next-js/tests/published-slips.integration.mjs), [6 December replay](automatic-slips.md#6-december-2026-replay).

## Matches kickoff sorting rollout

On 6 December 2026, staging and production activated `c6631d1b`, Next build `Q7vki5elx_NIPqkQDCq0b`. Both active receipts matched ZIP SHA-256 `4095b03204c0ffa99aca5dea5c6a2d7c05639001bb7af72dcbdcb71feae472a2`, verified the existing 103 MariaDB migrations and had clear deployment journals. Both passed the HTTPS and Chrome gates. Production continued Matches from 50 to 100 and 150 rows. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Production showed 50 fixtures in nine distinct kickoff groups on desktop light and mobile dark. The first 100 priced rows kept shared kickoffs together, with live or delayed groups ahead of upcoming groups. A read-only comparison verified the first-recorded final timestamps for 16 completed Best Picks across six kickoff groups, including a fixture ID tie-break. The Completed, market and Odds required filters returned the expected cohorts. Earliest, Latest and probability sorts returned their expected order. Browser checks applied League grouping and Highest chance sorting and verified that Reset restored the defaults. Staging passed the same control checks with its empty fixture cohort. [Staging Matches](https://test.goalhint.com/en/matches), [production Matches](https://goalhint.com/en/matches), [display rules](markets-and-display.md).

## Batch-mode odds refresh rollout

On 6 December 2026, the production football worker activated `6b0567ef` at 15:02 Kampala time for scoped date sweeps after batch release. The provider returned incomplete pagination on both date imports. Worker `6c9cdc6f` added scoped fixture checks and reported ready at 15:11:41 with four Local Engine lanes and API prediction fallback disabled. Both versions passed the private policy and database preflight. The handoff used the existing football launcher and cron. [Worker handoff](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker), [Odds schedule](odds-and-market-updates.md#pre-match-batch-price-capture-and-reuse).

The first fixture check job succeeded at 15:12. A database read counted 30 upcoming fixtures with both an open forecast and fresh stored odds. The signed-in production Builder generated two slips using its default filters. Local verification passed 187 focused tests, including the batch slot and selective refresh regressions, and 20 isolated MySQL odds tests. [Production Builder](https://goalhint.com/en/builder), [Odds tests](../next-js/tests/odds-import.test.mjs), [Persistence tests](../next-js/tests/odds.integration.mjs).

The same day, the hosted web release promoted `ab081ed0` through staging to production using ZIP SHA-256 `e85c1ea214426509b304f1fd8a826df4c589e061b82a6c49144a6803c0b1b569`. Both active installations reported Next build `tnU4pTUmeMPpgPhHYLMLM` and verified all 103 required migrations. Chrome passed both environments with zero page errors. Production Matches continued from 50 to 100 and 150 rows, and the default Best Slips summary reported 21 slips. A read-only host check verified the production football worker selector at `6c9cdc6f`, whose odds source matches the promoted commit. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

## Live first background refresh rollout

On 6 December 2026, staging and production activated `5a2e3c56`, Next build `UfKswy4XoyK9AqoqioW8r`, from ZIP SHA-256 `8e43b881086bde61d6d8c1ee0359d18cae82458f6f099c846a72380295ac0782`. Both verified the existing 103 MariaDB migrations and passed the HTTPS and Chrome gates. Production loaded 50, 100 and 150 Matches rows with zero page errors. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Desktop Chromium on the deployed Matches page loaded three pages in light and dark themes. A status transition supplied only to the browser moved the new live fixture ahead of a finished fixture in the same kickoff group. The visible anchor stayed at the same viewport offset in both themes and all 150 rows stayed loaded. An unmodified background response in each theme returned the three pages at one read timestamp and showed all 19 live fixtures ahead of finished fixtures sharing their kickoff. [Production Matches](https://goalhint.com/en/matches), [background refresh behavior](fixtures-and-live-data.md).

## Live kickoff group priority rollout

On 6 December 2026, staging and production activated `d073f1e8`, Next build `UktnU9aTt1fzBHfbVzh8J`, from ZIP SHA-256 `437b3391fa1394c968e26b82dfde6761f882c3b07ef23c3e5187b54a5b8781c3`. Both verified all 103 existing MariaDB migrations and passed HTTPS and Chrome. Production loaded 150 Matches rows with zero page errors. The focused MySQL ordering regression passed. The four forecast and filter failures also reproduced on the previously deployed commit. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Unmodified production background responses returned 150 fixtures in 16 contiguous kickoff groups. All seven live groups preceded both delayed groups. The 16:00 group retained all 55 fixtures across the page boundary and PAOK II vs Panserraikos appeared at row 37 after the live groups. A browser-only status transition moved an entire kickoff group during a three-page background refresh in light and dark themes. Both retained all 150 rows and moved the viewport anchor by less than 0.2 pixels. [Production Matches](https://goalhint.com/en/matches), [ordering rules](markets-and-display.md).

## Slip browsing and Builder ordering rollout

On 6 December 2026, staging and production activated `c16a4c61`, Next build `CjEVif-qvSCfY7olF-hzM`, from ZIP SHA-256 `ad232689f3dccd046431ab2009c2ec4359016c06c8d8c3527e396251dcc13a39`. Both verified all 103 existing MariaDB migrations and passed HTTPS and Chrome with zero page errors. Production Matches loaded 50, 100 and 150 rows. [Hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Production Chrome confirmed the 5–10 default and switching among all four odds bands in light and dark themes. The guest 5–10 results placed all three wins ahead of three losses. The 10–20 band had one slip, while 20–50 and 50–100 displayed empty results. Guest Matches prioritized winning displayed picks, including both wins in a three-row mixed result. Builder required sign-in for guests and generated two slips in each theme with eligible access and published quotes. A signed-in regular non-subscriber verified all four bands in both themes, with the same three wins ahead of three losses in 5–10. In both themes, the Senegal Matches result placed two winning displayed picks before a losing pick. Builder displayed its subscription gate in both themes. [Best Slips](https://goalhint.com/en/slips), [Matches](https://goalhint.com/en/matches), [Builder](https://goalhint.com/en/builder).
## Overnight Matches and Slips rollout

On 7 December 2026, staging and production activated `e47c470d`, Next build `sJwxIg6INf1GnSEBLGUOS`, from ZIP SHA-256 `0fb5e47f9acc9c5a34ae154dfa3884236dac0d8189dc082e25b7bb638502751e`. Both verified the 103 existing MariaDB migrations and passed HTTPS and Chrome with zero page errors. At 00:31 Kampala time, the production Matches API returned 31 eligible fixtures from the closing set on Today. The explicit current date returned zero fixtures. All four Slips bands were awaiting publication and had no qualifying carryover at the time of the check. The production Chrome gate also loaded six published slips for Yesterday. [Matches](https://goalhint.com/en/matches), [Slips](https://goalhint.com/en/slips), [hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Chrome replayed the 03:00 Kampala boundary on the deployed pages with browser-only fixtures and two loaded pages per screen. In light and dark themes, the first accepted refresh after the switch removed the closing-set row and kept page two loaded. The visible anchor moved 0.40625 pixels on Matches and zero pixels on Slips in both themes. The before-03:00 API observations used unmodified production responses. The browser replay used a controlled clock and fixture responses.
## Community and Communications staging rollout

On 7 December 2026, staging activated commit `1e6acd4f`, Next build `eh4q8zrqKS7ODFPkwX7_a`, from the archive with SHA-256 `55a5a1daaf5bd8657af2104abda009de0e5e7bcf179136a85b0e19817d0ae66b`. The release receipt matched the local checksum and the deployment journal was clear. MariaDB applied `20261207090000_communications` and verified all 104 required migrations. The staging application role passed the required read and write permission checks over verified TLS for all six new tables. [MariaDB overlay](../next-js/prisma/mariadb/20261207090000_communications.sql), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Hosted Chrome checked Matches, Best Slips and history navigation with zero page errors. Staging had empty fixture coverage and unapproved odds. Sixteen HTTPS smoke checks passed across public pages, Community, signed-out owner routes, same-origin enforcement and invalid claim and image requests. The public Communications endpoint returned its settings and zero eligible campaigns. Local browser fixtures and isolated database tests exercised authenticated management and actual campaign delivery. [Communications implementation](communications.md).

### Mobile performance

Three cold Chrome runs per release used Pixel 5 emulation, 4× CPU slowdown, 150 ms round-trip latency and 1,600/750 Kibps throughput. The profile opened the Matches filter after document load and measured the click through the second animation-frame callback. Baseline samples came from staging build `e47c470d` earlier in the rollout. All six captured samples had zero page errors.

| Metric | Baseline | Staging release | Change |
| --- | ---: | ---: | ---: |
| Median document load | 13.652 s | 12.618 s | −1.034 s |
| Median time to first byte | 1.331 s | 1.023 s | −308 ms |
| Median filter click to second frame callback | 1.065 s | 1.272 s | +207 ms |
| Encoded JavaScript transferred | 556,794 B | 566,307 B | +9,513 B |
| Sampled resource requests | 43 | 45 | +2 |
| Communications requests per run | 0 | 1 | +1 |

The empty guest campaign check adds two reads, one for settings and one for the candidate query. MariaDB used the state and publication-time index for the candidate lookup. The filter timing is a browser responsiveness proxy. The small per-release samples and separate test windows limit attribution to the release. Physical mobile measurements and busy active campaigns remain outside this comparison.
The first candidate attempt timed out at the four-second click actionability limit. The complete candidate run used an 18-second limit. A second check alternated browser contexts on the deployed build, with three normal Communications requests and three intercepted responses. Median filter timing was 658 ms with the live request and 715 ms with an intercepted empty response. This comparison kept the shipped JavaScript constant and did not reproduce a slowdown tied to the live request.

## Community and Communications production rollout

On 7 December 2026, production activated commit `1e6acd4f`, Next build `eh4q8zrqKS7ODFPkwX7_a`, from the same ZIP verified on staging. The production receipt matched archive SHA-256 `55a5a1daaf5bd8657af2104abda009de0e5e7bcf179136a85b0e19817d0ae66b`. The deployment journal was clear. [Staging verification](#community-and-communications-staging-rollout), [Hosted deployment](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

Before migration, a verified encrypted checkpoint captured `MemberAccount`, `SubscriptionSettings` and `_prisma_migrations`. MariaDB applied `20261207090000_communications` and verified all 104 required migrations with zero pending. Postflight confirmed the six InnoDB tables, five added columns, four foreign keys and both sets of seeded settings defaults. The application role passed required permission checks over verified TLS and its staging schema read was denied. [MariaDB overlay](../next-js/prisma/mariadb/20261207090000_communications.sql), [Communications grants](../next-js/docs/deployment/communications-grants.sql).

Hosted Chrome loaded 50 of 84 Matches, continued to 84, verified browser history and opened six archived Best Slips. It dismissed the Community invitation and reported zero page errors. Sixteen HTTPS checks passed for public pages, the Communications and Community APIs, signed-out admin protection and invalid or cross-site requests. Public Communications returned enabled settings and zero eligible campaigns for the sampled guest. The hosted GraphicsMagick fallback produced a valid WebP from a synthetic PNG. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Communications implementation](communications.md).

## Four-range Slips publication recovery

On 7 December 2026, the ordinary processing job sealed a valid version 3 plan at 01:48 Kampala. The publisher launcher rejected the active football revision `6c9cdc6f` and sent half-hour checks to the standalone fallback. Its targeted odds-refresh timeouts left the public archive empty. The dated process receipt and the private plan remained intact.

Staging and production activated `213a0d85`, Next build `JDd_LHkHA7qOpNcz9hzeo`, from ZIP SHA-256 `be6439df7f695862a6b340d95d96679d211f6459c2d7c15c86e06bb08976d620`. Both verified 104 existing MariaDB migrations and passed HTTPS and Chrome with zero page errors. Hosted staging passed 31 generation, recovery and scheduler tests plus the launcher checks. Local isolated MySQL confirmed four-band recovery, zero preview writes, duplicate protection and continued legacy archive access. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs), [Archive verification](../next-js/tests/published-slips.integration.mjs), [Publisher operations](../next-js/docs/deployment/how-to-deploy.md#vps-live-football-worker).

The ordinary same-day recovery scanned 277 verified offers from 76 upcoming fixtures in the original accepted run. The highest available same-book total in its adjacent kickoff windows was 4.92, so all four ordinary recovery bands returned zero. The approved one-time full-day search used the same saved forecasts and current verified prices across the 03:00 to 03:00 set. It published one eight-leg slip in 5.00–10.00 at 12:55 Kampala with total odds 5.11 and at least 64 minutes before the first kickoff. The other three supported bands and both retired bands had zero publications for the date. The public API and archive counts agreed. [Published slip](https://goalhint.com/en/slips/2026-12-07/21), [Automatic Slips](automatic-slips.md).

Production selected the matching football and Slips publisher packages at `213a0d85` and installed the daily 02:36 Kampala audit. The new football process reported ready at 13:00 Kampala with four Local Engine lanes and API prediction fallback disabled. The batch policy matched, both pollers attached, and the result poll applied updates. The 8 December ordinary run is the first scheduled production verification of the new pair.

## Communications editor and Builder kickoff rollout

On 7 December 2026, staging and production activated `fc4184df`, Next build `k_rGH0zg29Cn9YkfUvxp8`, from the same ZIP with SHA-256 `331290339604892df33f75fc7a6ce9c4b77b183771fac3b89bc563b41f9e65de`. The migration inventory stayed at 104. Both Chrome gates finished with zero page errors, and 16 HTTPS checks passed per environment, including guest reads and signed-out owner protections. Production loaded 84 Matches across two pages and showed the published Best Slip. [Hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Local Chromium verified the owner editor at 320px with touch and at 1280px in both themes. Isolated MySQL verified draft, preset and public-claim alignment. Fully Automatic Builder tests covered current-window selection, immediately following window borrowing and fixture reuse. The owner browser tests used synthetic campaigns. [Communications verification](communications.md#release), [Builder selection](slip-builder.md#build-flow-and-result-handling).

## Subscribe checkout follow-up rollout

On 10 December 2026, staging and production activated commit `2a5cce7fa55475e4afafbb41fc8a0b01eb184ada`, Next build `Suh0Asb03zpTDs39K-ugE`, from ZIP SHA-256 `befbbc4fca25cb9d867989f334db07d13d5075af5e764d83a3f085829ba4f283`. Both verified the 105 existing MariaDB migrations and passed the HTTPS and Chrome gates with zero page errors. Staging's first readiness check timed out and restored the prior build. A retry using the same archive passed. Production Chrome continued Matches from 50 to 100 and then 141 rows and opened five slips. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

Independent postflight checks verified the exact staged and production builds. Staging preserved `noindex`. Guest Subscribe requests redirected to login with HTTP 307, the signed-out Account session returned HTTP 200, guest checkout returned HTTP 403, and the unsigned Flutterwave webhook returned HTTP 401. Production preserved the safe Builder return from all three guest Subscribe entries. Private dynamic responses used `no-store`. [Checkout route](../next-js/src/app/_components/subscribe-route.tsx), [checkout API](../next-js/src/app/api/account/checkout/route.ts), [webhook handler](../next-js/src/server/members/flutterwave-http.ts).

Local Chromium exercised the Pay screen in light and dark themes. Isolated checkout checks used simulated Flutterwave and SMS providers for registered-number and alternate-number authorization, distinct pending records and same-key retries. Handset delivery, live collection and provider receipt delivery still require separate evidence. [Checkout browser checks](../next-js/scripts/verify-checkout-pay.mjs), [automatic checkout integration](../next-js/tests/automatic-checkout.integration.mjs), [payment limits](payments.md#implementation-limits).

## Slip Builder qualifying markets rollout

On 10 December 2026, staging and production activated commit `b794eac1c6af28e6452b1bba53a4972863ebf6e8`, Next build `XuvUL0_cJcs_VrVTfv1Bm`, from ZIP SHA-256 `bae040d89b618fa64e19c043fd3940057a59a8a1f449c609f87024c6724ca960`. Both verified the 105 existing MariaDB migrations and passed HTTPS and Chrome with zero page errors. Staging passed on the first application with no fixture coverage or approved odds in the sampled feed. The first production Best Slips navigation timed out during readiness and automatically restored the prior release. The same archive passed on retry. Production Chrome continued Matches from 50 to 100 and then 141 rows and showed five Best Slips. [Hosted release procedure](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion), [hosted Chrome gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

The signed-out Builder check on both hosts verified the exact served build, preservation of all nine odds, probability and count filters, and the access gate with no generated rows. Staging retained `noindex`. [Builder route](../next-js/src/app/_components/slips-route.tsx), [Builder filters](slip-builder.md#inputs-and-validation).

Signed-in Chromium fixtures passed on desktop light and mobile dark. Automatic returned all three qualifying team-goal outcomes. Applying exact total odds of 1.51 with individual odds, probability and match-count limits returned only the non-featured Away Under 2.5 selection. A manual Home Under 2.5 choice returned no qualifying result under those bounds. The release passed 170 focused tests and four isolated MySQL integration cases, including a qualifying exact goal line on a fixture with an official abstention. [Signed-in browser fixture](../next-js/scripts/verify-slip-configurations-rendering.py), [Builder Automatic tests](../next-js/tests/slip-automatic.test.mjs), [isolated MySQL tests](../next-js/tests/local-featured-display.integration.mjs).

## ShuleKeeper checkout rollout

On 13 December 2026, staging and production deployed commit `17ea771328ddc5ebc97573ab9eec9a3fd5fe6b54`, Next build `0sS8YfaeaNKU-mS-zBYTH`, from ZIP SHA-256 `74e20938dea9a95904506b2cbaa9a0b66d1fcad75eb5d9ea8c4279420a6ffc95`. Both hosts passed HTTPS readiness checks and verified all 107 required MariaDB migrations. Production applied `20261212120000_shulekeeper_checkout` and `20261212130000_checkout_without_network_selection` during promotion. Staging already had both migrations.

Staging retained its sandbox configuration. Production synced its distinct live credentials from the private production profile. The live merchant saved the production HTTPS callback URL, and the production flag sync enabled ShuleKeeper checkout and passed HTTPS after Passenger restarted. A live payment and settlement were outside the rollout checks. [Payment implementation](payments.md), [hosted settings runbook](../next-js/docs/deployment/how-to-deploy.md#shulekeeper-payment-settings).

The hosted settings sync uses a one-record request for the current Matches feed and applies the same timeout budgets as the release receiver. It uses the pinned origin and restores the previous settings if restart checks fail. [Hosted settings sync](../next-js/scripts/sync-hosted-env.mjs).

## Mobile Money payment approval rollout

On 13 December 2026, staging and production activated `f9d8f01482d092e1ba3ccd966c7824947f559b6c`, Next build `vyofMnDnbc4yVhBFIc6rm`. Both used ZIP SHA-256 `e5669b02637ab45974ac8141420aa3b8fee92fefe3097feb63b3a8e270db3339` and verified the 107 required MariaDB migrations. The migration inventory was unchanged.

The isolated checkout browser suite passed 20 checks in light and dark themes. It used simulated payments to exercise PIN guidance, status updates, WhatsApp eligibility, activation routing and voluntary navigation. The hosted release checks covered HTTPS readiness and the exact build. [Payment approval and provider limits](payments.md#shulekeeper-authorization).

## Compact result/lifecycle receipts staging rollout

On 14 December 2026, staging fast-forwarded to commit
`759f7cb94454ee465b366e30287d9c592ad31a49` and activated Next build
`mrhzbAw0h8wgIkr0wgss6`. The 45,709,642-byte ZIP had SHA-256
`d20ea3fdbec28ae39660dbfe0c452356db36c6f4db5c7650daa023dc0cb7ca9a`;
the receiver transferred 3,354,691 bytes. Staging applied
`20261214115300_compact_result_observation_bodies` and verified all 108
required MariaDB migrations. Post-deployment browser checks loaded Matches,
Best Slips, and Builder; the staging fixture and publication data remained
empty. Provider jobs stayed disabled, so the complete live prediction pipeline
was not qualified and production was not promoted. [Database optimization
progress](database-optimization-progress.md), [hosted release runbook](../next-js/docs/deployment/how-to-deploy.md#vps-staging-and-release-promotion).

## Retention inspection in source, 20 December 2026

The [hosted rehearsal](database-optimization-progress.md#hosted-rehearsal-and-recovery-gate)
loaded the inspection service in memory. Both hosted migration ledgers matched
all 113 required entries. The launcher, release pin and scheduled execution
remain unqualified. Staging lacks the launcher's explicit disabled history
import setting. The production football role lacks Tipster visibility.
No hosted release, profile or schedule changed.

The [retention helper](../next-js/scripts/deploy-worker-cpanel.py) now requires
a complete, previously staged release. It verifies local contract hashes,
takes the release and retention locks, and supports preflight, a private
fingerprint pin and explicit preview. It has no initial cleanup, schedule
modification or selector change. The [pruner](../next-js/scripts/prune-hosted-workers.py)
protects preview pins and legacy linked packages and requires both original
cron entries. Do not use the old deploy command or change the shared profile
to satisfy the stale worker. Qualification against the hosted package and
separate activation remain pending. [Inspection runbook](../next-js/docs/deployment/how-to-deploy.md#vps-football-history-retention).

## Rolling football retention staging rollout

Later on 14 December, `development` and `staging` fast-forwarded to commit
`9981c901b1134f6f0c4daec3df624a1961e1c4f3`. The pinned Node.js 24.18.1
release archive had SHA-256
`1954ce8fbdb832ba35bc10e4f5ad6a6c52d0bea1169728adc101947add434b6c`.
The staging receiver transferred 3,752,854 bytes and verified all 108
required MariaDB migrations; the migration inventory was unchanged, so no
migration ran. The Chrome gate passed with zero page errors. Matches and Best
Slips showed the expected empty staging coverage, and provider jobs remained
disabled. The release guard is therefore deployed to staging, but its live
worker cleanup has not run. Production was not promoted while the worker's
table-scoped audit-delete grant remains unverified. [Retention implementation
and test evidence](database-optimization-progress.md), [grant procedure](../next-js/docs/deployment/football-history-retention-grants.sql).

## Compact receipts and model-switch rollout

On 16 December 2026, staging and production activated commit
`c045a77df6e229903216bb8bdde17d4838721f6b`, Next build
`rkwePTgRG_r2WkyzW8EYN`, from the same ZIP with SHA-256
`97ab2e1daaad6487774445bbd3e5eab6279be1b9762a0435560f1ad638b2c675`.
Both targets passed HTTPS checks for Matches, Privacy and Terms and verified
all 108 required MariaDB migrations. Staging keeps `noindex` and provider jobs
disabled. The canonical and active web settings in both environments were
updated together and Passenger restarts requested.

Production had an unfinished `20261214115300_compact_result_observation_bodies`
ledger entry. With football ingestion and retention paused, MariaDB restarted
to use the root-backed large temporary directory at
`/tmp/.ghp-innodb-tmp-20261215`. `ALGORITHM=COPY, LOCK=SHARED` restored the
compact v2 shape checks on `FixtureLifecycleObservation` and
`ResultProviderObservation`; both definitions were verified before the
checksum-matched migration row was marked complete with one applied step.
The receiver then verified the complete migration inventory. The original
production crontab was restored and matched its secure pre-maintenance copy.

The production football selector now points to
`c045a77df6e229903216bb8bdde17d4838721f6b-production`. Its candidate passed
the no-provider-call policy, TLS database and fixture-read preflight. The
07:00 UTC ready event showed Local Engine-first forecasts, history import off,
and both result and match-detail pollers attached. The production web settings
and worker profile have all three prediction switches true; staging web
settings match. The owner explicitly authorized Dixon–Coles in live forecasts
without independent holdout review. Cross-market and high-price evaluators
still have no production caller, and the required qualified high-price cohort
is absent, so those true flags do not produce evaluations or publications.
No historical receipt backfill or physical table compaction was performed.
[Prediction behavior and limits](prediction-engine.md#runtime-configuration),
[database state](database-optimization-progress.md).

## 16 December Best Slips publisher incident

The c045 football selector initially had no matching publisher in the private
`publisher-pairs` register. The launcher failed closed; the 02:30 Kampala
cutoff passed without a sealed plan or publication rows. Same-day staged
recovery cannot create that missing plan.

The source commit dbaef81e85e4c5b7c2594acc6a214880670502af removes the
standalone six-hour first-kickoff ceiling. Its search horizon now reaches the
end of the remaining operational set, retaining exact-price, current-forecast,
fixture-status and 30-minute kickoff checks. The commit was pushed to
development, staging and production refs. A 4,332-member publisher source
archive was validated and installed as a versioned release. Its existing
dependency lock matched the approved runtime. The first run exposed two
packaging omissions: src/server/generated/prisma is ignored by Git, and the
private .goal-hint approval link is not part of a source archive. The pinned
generated client was installed with archive SHA-256
aa6aceb53abb1be0e748c5c322d4d7a257ecd2f158aa5413c6479a1637f6bd1f
and tree SHA-256
8acba9c3f75e7b277a9b553e0bea3a31235ffcbee553b2defbe08fcacd088691.
The candidate links to the same private approval register as the active
football release; no approval contents were copied into the package.

The active production pair is football c045a77df6e229903216bb8bdde17d4838721f6b
to publisher dbaef81e85e4c5b7c2594acc6a214880670502af. The previous publisher
pair and release remain available for rollback. The production launcher check
passed, and the generated database client imported under Node 24.18.1. A manual
one-shot at 18:38 Kampala returned unavailable because its 18:30 paired-refresh
window had expired at 18:35; it appended no slips. A lock-protected one-shot
started at 19:01 and exited successfully after the 19:00 paired refresh
succeeded. It reported zero eligible selections, zero exact offers and zero
new slips in all four bands, with no search limit reached. The production
publication log records `no-eligible-prices` for 5–10, 10–20, 20–50 and
50–100. Production /en/slips and each band API returned HTTP 200 with
awaiting-publication and zero rows for 16 December.

The production football worker scheduled the 18:30 odds refresh and the
database receipt completed successfully. Production crontab checks the football
worker every five minutes and the publisher every half hour; the hosted
publisher's ordinary mode still stops at the 02:30 cutoff. The 01:45 daily
window and 02:36 audit remain scheduled. The next regular cycle begins at
00:00 Kampala on 17 December, but that scheduled run has not yet occurred.

Staging provider jobs remain disabled and the host has no separate staging
publisher runtime or pair register. The candidate passed the isolated staging
launcher fixture; this is not an operational staging publisher deployment.

## Slip and policy web follow-up

On 16 December, staging and production deployed the web archive at commit
`3e4c6478` with Next build `l-7aj2-jx-nrGWzuZQHNT`. Public route checks for
`/en/slips` returned HTTP 200 on both hosts. This web package does not install
or approve a separate stored publisher package. Publisher logic deploys
through its versioned worker release and private pair register. The production
public Best Slips API returned awaiting-publication with zero rows for
16 December after the missed cutoff; staging returned odds-unavailable with
provider jobs disabled. [Selector and incident](automatic-slips.md#shared-selector-update-and-16-december-run-incident),
[staging](https://test.goalhint.com/en/slips), [production](https://goalhint.com/en/slips).

## Tipster Slips staging release

On 16 December 2026, staging activated commit
`b3f4beb4ca85acb81d63a24bae6d0b857c9830ba`, Next build
`LrvlhwvE4BGTyX7dsG3jY`, from archive SHA-256
`d4b695f6a267e637a1cfd3597dcdf2c6a071219863a9c4e23d99871665cf4522`. The
staging receiver applied `20261216150000_tipster_slips` on the first candidate
and verified all 109 required MariaDB migrations. That candidate was rolled
back when the Chrome gate could not recognize the changed Best Slips empty
state. The follow-up restored the shared localized empty-state labels and
browse links; the corrected release passed Chrome with zero page errors. It
reported zero staging fixtures, zero Best Slips rows while odds approval is
disabled, and no published Tipster slips.

The signed-out Tipster page and `GET /api/tipster-slips` returned HTTP 200;
the API uses `no-store`. `/en/builder?mode=manual` returned HTTP 200 with a
sign-in prompt, and the signed-out `/api/account/tipster` request returned
HTTP 403. The Tipster page rendered in light and dark themes. Staging retained
`noindex`; provider jobs remain disabled. No production release or migration
was performed. Production promotion awaited the owner's approval at that time.

## 17 December production rollout and Matches reader fix

On 17 December 2026, staging and production activated the same verified web
artifact for commit `f07606154523160d34cad2aceb7d31a2bb110ae8`, Next build
`YK3vkHgWGMvfx58LABaXz`, SHA-256
`0ec17979748fdcd354b96f70698e06446ab15b13b5b9b2a89f07bfc998f3ad44`.
Staging moved from `092a7665101b`; its migration inventory was already
complete. Production moved from `f156ca2d9a05`; the additive
`20261216150000_tipster_slips` migration was applied after owner approval.
Both targets verified all 109 migrations and passed the hosted deployment
smoke checks. The production Tipster page and feed API return HTTP 200; no
authenticated creator, purchase, webhook or payout journey was tested in this
rollout.

The production Matches outage came from a reader/worker version mismatch. The
football worker wrote valid Dixon–Coles forecast records with provenance that
the older web reader could not parse, causing a 503 for pages containing three
affected records. Their database seals and market hashes passed integrity
checks, and the f076 reader hydrated all three. After deployment, a browser
opened `/en/matches` and rendered 110 matches. The previously failing fixture
pages 36, 38 and 41 each returned HTTP 200 with `state: ready`, for fixture IDs
`bbe37bca-7c43-42c3-b395-2651f8aeee4a`,
`b65041af-218f-49df-b647-3c2cc055fd86` and
`36bbf0a3-ab9f-4ab0-9dff-39f9a76d7707`.

The production publisher package and football worker are both at f076; the
private pair check passed. A guarded 07:30 Kampala one-shot's exact-slot odds
refresh succeeded. It found 31 upcoming fixtures and 60 exact priced offers,
but no forecast-qualified offers or valid combinations, so it wrote zero
slips. The live `/en/slips` page showed zero publications. All four
`/api/best-slips?period=today&status=all&oddsBand=...` responses returned HTTP
200 with `awaiting-publication` and zero slips. No selection threshold was
relaxed and nothing was fabricated. The 18 December 01:45 Kampala daily
window is scheduled but has not yet been observed. [Automatic slips incident](automatic-slips.md#17-december-production-recovery-and-matches-reader-fix), [Tipster Slips](tipster-slips.md).

The preceding 01:45 Kampala daily-window invocation ran after the active
football selector had moved to f076 but the registered pair still pointed to
the dbaef publisher package. Its generated Prisma client was absent, and the
publisher log records `ERR_MODULE_NOT_FOUND`; no sealed daily plan was
available for `--recover-day`. The f076 package now contains the generated
client and passed both the launcher pair check and live read-only production
readiness preflight.

## 17 December Slips archive staging release

On 17 December 2026, staging activated commit
`768fda360f9eeb89e864fc06bef92dd8cb4ac71a`, Next build
`2x6ysvlXSGN7O6FdmF3Nr`, from archive SHA-256
`AB76A8D46001662F47DD482DF8FAF4ABB74BFB9631FA5CE91D7B410F498A1A9B`.
The MariaDB migration inventory was unchanged; staging verified all 109
required migrations. The hosted Chrome gate passed Matches, the default
Tipster-to-Goal-Hint navigation, browser history return, and a cold
`?source=goalhint` archive load with zero page errors. Staging had no fixture
coverage and no current approved odds, which the staging gate permits. The
new 2–5 archive query returned HTTP 200 with the honest `odds-unavailable`
state and zero rows.

Post-deployment Chromium checks at 320px, 390px and 1440px found no horizontal
overflow. The odds control body, date button and filters action share one
40px row; the date label's top and selected-date bottom align with the icon's
bounds. At all three sizes, the two source tabs occupy equal halves of the
available width, `/en/slips` selects Tipster Slips, and
`/en/slips?source=goalhint` selects the Goal Hint archive. A 390px staging
fault check injected one 503 into a filter update, confirmed accepted content
was retained, and passed the retry in 914ms. Local responsive checks passed in
both light and dark themes.

Production remains at f076. On 17 December, its four supported publication
bands returned zero rows for both today and yesterday, with `awaiting-publication`
for today; the new 2–5 query returned HTTP 400. The production browser gate
requires a populated Best Slips cohort with verified counts, so the archive
release was not promoted and no production service or database was changed.
Retry the release promotion after production has at least one valid published
slip in a gate-supported view; keep the runbook's populated-feed requirement.

## 17 December Tipster performance-filter staging release

On 17 December 2026, the source branches `development`, `staging` and
`production` were fast-forwarded to candidate commit
`885b8f7c2c64f3c62497d0f707980d522dd3b5e9`. The isolated cPanel build produced
Next build `BHyz8OSolasG9gU4mGpaj`. Windows denied replacing the existing default
archive at its canonical path, so the verified bundle was published under a
unique archive name through the existing checksum helper. Archive SHA-256 is
`57da0cdf52cfb3562f86390c3d95030ab4c1044c50072cccf3d622d4228362f2`.

Staging activated the artifact after a preview of 78 added, 285 changed and 76
obsolete files. The receiver transferred 3,610,174 bytes across 363 files,
verified all 109 required MariaDB migrations with no inventory change, and
passed the hosted Chrome gate. It observed the documented empty staging Matches
and Best Slips cohorts, browser-history return, a cold Goal Hint archive load,
and zero page errors. A subsequent browser check confirmed Tipster Slips is the
default, Goal Hint Slips opens at `?source=goalhint`, both tabs switch, the
Tipster calendar and sort controls share a 40px row at 390px, the summary uses
the shared six-card component, and the removed explanatory copy is absent.
Goal Hint's odds/date/filter controls also aligned at desktop and mobile sizes;
390px had no horizontal overflow in light or dark mode.

At the pre-promotion checkpoint, before the owner-directed activation recorded
below, the production branch tracked the candidate while the production service
remained at `f07606154523160d34cad2aceb7d31a2bb110ae8`. The read-only production
release preview found no migration inventory change. Live Best Slips API reads
for `period=today` and `period=yesterday` returned zero rows; today's state was
`awaiting-publication`. The ordinary production Chrome gate required a
populated Best Slips cohort and could not pass on this data. The active old build
also returned HTTP 400 for the new 2–5 archive query. The subsequent owner
instruction explicitly authorized activating the candidate with the empty feed;
the activation and its exact verification are recorded below.

The gate has a separate band-selection mismatch to fix before a later retry:
its production fallback omits `oddsBand`, so the candidate resolves it to the
default 2–5 view. The automatic publisher excludes the persisted 1.5–5 band,
so a routine 5–10 or higher publication would not populate that view. Update the
verifier to check supported public bands and require real rows plus verified
counts in whichever band is populated; do not waive the production data gate.
Read-only checks confirmed zero rows in production's generated 5–10, 10–20,
20–50 and 50–100 bands for both today and yesterday. The active old build returns
HTTP 400 for the new 2–5 and Above 50 band IDs.

## 17 December Tipster performance-filter production activation

After the production odds-band verifier fix, staging and production both
activated commit `421bfa6880a50c98985a9216b28afc5ef65c3630`, Next build
`BHyz8OSolasG9gU4mGpaj`, from the same ZIP with SHA-256
`61b9896a9bdf36aff1371cfacffc8afb370b9a6c2bdcad186ac094355ba68909`.
Staging passed the hosted Chrome gate. Production transferred 12,411,305 bytes
across 589 changed files, kept its migration inventory unchanged, verified all
109 required MariaDB migrations, and activated the candidate. Receiver HTTPS
smoke checks and build identity verification passed.

Production activation followed the owner's explicit instruction to deploy
despite the empty publication feed. The production populated-feed Chrome gate
was not run during activation; the runbook's populated-feed requirement remains
in place for ordinary promotions. After activation, live Playwright checks at
390×844 and 1440×900 verified `/en/slips`, Tipster Slips as the default,
`?source=goalhint`, band selection, the date/calendar/filter row, icon/text
alignment and no horizontal overflow in light and dark themes. The browser
console reported zero errors. All six production archive API band values
returned HTTP 200 for today and yesterday. Today's five browse bands returned
`awaiting-publication` with zero rows; yesterday's returned `generated` with
zero rows. This is an empty but healthy UI/API response, not evidence of a
populated slip feed. No slip was generated or published by this web deployment.

## 17 December public Tipster ID release

Staging and production activated web commit
`b4d267cc2478e53b2359cda02a4d41cb4e0882b9`, Next build
`ASEvV9uPJsXxbRBUqvvin`, from the same 46,726,323-byte archive. Its SHA-256 is
`83C390AD499AF0D8AFD5E0B4E5C22CD5A2216D9E109DE47F02DD88C0F30CC28E`. Both
environments applied `20261217120000_tipster_public_identity` and verified all
110 required MariaDB migrations. The migration creates the immutable public
identity table, check constraint and no-update/no-delete triggers. Existing
production data has one approved Tipster identity, `AA0001`; staging has no
Tipster profiles or public identities.

Staging passed the hosted Chrome gate with the deployed build. Production
activation proceeded under the owner's explicit instruction despite an empty
Best Slips cohort; the production populated-feed Chrome gate was not run.
Receiver transfer, migration and build identity checks passed. Live production
browser verification confirmed Tipster Slips as the `/en/slips` default,
Goal Hint Slips at `?source=goalhint`, and a 390px viewport without horizontal
overflow. `GET /r/AA0001` returned HTTP 303 to
`/en/slips?source=tipster&tipster=AA0001`. The production Tipster feed API
returned HTTP 200 with no slips, and each of the five Goal Hint odds-band APIs
returned HTTP 200 with `awaiting-publication` and zero rows. No real Tipster
share could be opened because no Tipster slip is published. Authenticated
creator, purchase, webhook and payout journeys remain unverified in production.
The updated publisher/generation worker was not part of this web release; no
Goal Hint slip was generated or published as part of this activation.

## 17 December Manual Builder and Tipster Slips release

Staging and production activated web source commit
`21fb3211dfb938962917892fd686e767ea3ff5b4`, Next build
`-hzzCYALkPez7lWZo5jYQ`, from the same 46,776,585-byte archive. Its SHA-256 is
`1F910EB2EDC85B639F556F4EC0BE6B455130C7207A6604C755BFDEA513063596`. The
standalone package build completed successfully. Both receivers reported no
migration inventory change and verified all 110 required MariaDB migrations.

Staging transferred 11,934,179 bytes across 401 files and passed the hosted
Chrome gate with zero page errors. Matches returned the expected zero-coverage
state, Best Slips reported that odds were not approved, and route navigation
and history completed. The staging preview after activation found zero added,
changed or obsolete files for the exact release commit.

Production's normal populated-feed Chrome gate was run. It rejected the
candidate with `production-best-slips-cohort-uncovered`: the tested Best Slips
date and odds cohorts had no published rows. Today was
`awaiting-publication`; yesterday was `generated` with zero rows in all five
browse bands. Matches loaded all 108 available rows across three pages with
ready performance counts, APIs returned HTTP 200, and Chrome reported zero
page errors. The receiver restored the previous build after the gate rejection;
a read-only release preview confirmed `b909793b5246` remained active.

The requested production activation then proceeded under the owner's explicit
empty-feed direction, without claiming that the populated-feed gate passed.
Production transferred the same 11,934,179-byte delta across 401 files. The
receiver verified the build identity, HTTPS smoke checks and all 110 required
migrations. Post-deployment HTTPS returned HTTP 200 for `/en/slips`,
`/en/slips?source=tipster`, `/en/slips?source=goalhint` and
`/en/builder?mode=manual`; `/api/account/tipster` returned the expected 403,
and `/api/tipster-slips` and `/api/best-slips?period=today` returned HTTP 200.
A read-only production preview found zero file changes for the activated
commit. The production populated-feed Chrome gate remains unpassed. No slip was
generated or published by this web release; authenticated creator, purchase,
webhook and payout journeys remain unverified.

Local verification passed 105 focused Tipster, Builder and slip tests,
typecheck, ESLint, theme rendering, and server-rendered acceptance checks. The
manual Builder browser check passed at 320, 360, 390, 430, 768, 1024 and
1440px in both themes, with exact four-place odds and no horizontal overflow;
see [`verify-tipster-manual-browser.mjs`](../next-js/scripts/verify-tipster-manual-browser.mjs).
An earlier full `npm run check` attempt did not complete: its `npm test` phase
reported failures in unrelated account/admin, Best Slips and test-loader cases,
and it was stopped before `test:scripts` and the final build step. The focused
checks listed above and the deployment package's standalone build completed
successfully after the final code changes.

## 18 December Manual Builder UI release

Staging and production activated web source commit
`39885539b956962bde2c6a90f908cab8e08a2b69`, Next build
`Ug6c2rnUvc_bE42G0byHC`, from the same 46,778,354-byte archive. Its SHA-256 is
`1e4b1e1f5bfd9462a1e53c81ab7657bf2633000e8b35f8283f28668921d763a7`. Both
previews showed 40 added, 227 changed and 40 obsolete files. Each receiver
transferred 3,526,136 bytes across 267 files, reported no migration inventory
change, and verified all 110 required MariaDB migrations. No migration was
applied for this release.

Staging passed the hosted Chrome gate at 1440×900 with zero page errors.
Matches returned its expected zero-coverage state, Best Slips reported
staging odds were not approved, and Browser history returned to Matches. The
cold Best Slips view remained in its expected unapproved-odds state. Production
passed the hosted Chrome gate at 1440×900 with zero page errors. Matches loaded
50 of 217 available records initially, then Load More reached 100 and 150 with
ready counts. Today's default Best Slips view was `awaiting-publication`; the
supported 5–10 band returned one row. Yesterday's five odds bands were empty.
The verified release build was `Ug6c2rnUvc_bE42G0byHC` in both environments.

Post-deployment HTTPS requests returned HTTP 200 on both sites for `/en/matches`,
`/en/slips?source=tipster`, `/en/slips?source=goalhint` and
`/en/builder?mode=manual`. The signed-out `/api/account/tipster` returned HTTP
403 on both sites. Local verification passed typecheck, ESLint, 41 focused card
and Tipster tests, and the slip server-rendering acceptance suite. Manual Build
browser checks passed at 320, 360, 390, 430, 768, 1024 and 1440 CSS pixels in
light and dark themes. The authenticated creator, saved-draft, publish,
purchase, webhook and payout journeys were not exercised against hosted
accounts. No slip was created or published by this web release.

## 18 December Builder session release

Staging and production verified web commit `91dbf5894161129417b74aea8a1aaf513edf264f` and Next build `CojffG7ZaQe2h5XIgyVpP` from the same archive, SHA-256 `1a119d148c9410d1b91dd714bdbb87b2f9b841daea1b6a84dcdad0ee81f36f71`. Both verified all 110 migrations. Staging Chrome saw zero fixture coverage and unapproved odds. Production Chrome verified Matches pagination to 150 rows and a populated 5–10 slips band. Both checks reported zero page errors. Authenticated creator and payment flows were not exercised on the hosted sites.

## Canonical slips migration and publisher

Apply `20261218190000_canonical_slip_controls` using the checked-in Prisma migration and MariaDB overlay. Confirm the new tables, constraints and triggers before enabling writes. Preserve the previous release and worker pair for recovery. Web deployment must precede scheduled publisher activation so the archive can read scheduled version-six parents and version-three append batches. Give the production publisher role `SELECT`, `INSERT` and `UPDATE` on `DailyBestSlipBandRun` for idempotent outcome writes. Existing web schema permissions cover the registry and code routes. Verify that the app-downloads storage is persistent and writable for authorised logo uploads. Provider jobs remain disabled on hosted staging.

Staging and production previously verified web commit `7cbb8e52ef709c1de45c776fb6d378563a037cc6`, Next build `TJRHJgkJOhCJwdT1HGuQ_` and archive SHA-256 `fb6ed55ccf028811bb3c5b94a28f88e7369d076583a2e35ca92fd82fc3d7d586`. Both verified 111 migrations and passed Chrome release checks. Production rendered 150 Matches rows and the existing settled 5–10 slip. An authenticated staging owner exercised bookmaker upload, normalised name collision rejection, deactivation and deletion. Production paired football `f07606154523160d34cad2aceb7d31a2bb110ae8` with publisher `7cbb8e52ef709c1de45c776fb6d378563a037cc6`.

## 19 December prediction engine rollout

Staging and production activated commit `790f7eb23e47e1f2c0ac8470a1e4f0526b7ab82b`, Next build `eK2JJsZirK5vKRd_YTPtV`, from archive SHA-256 `1dc59a13baa7040b9df70de0136585366ea158a17e3363f2cbf2b77fd01c4f07`. Both verified the existing 111 MariaDB migrations and passed Chrome release checks with zero page errors. Production loaded 50, 100 and 150 Matches rows and paginated the 5–10 slips band from 20 to 32 rows. Staging confirmed the empty fixture coverage and unapproved odds expected with provider jobs disabled.

Production selected the matching football and Best Slips publisher pair at 06:37:18 UTC on 19 December. The replacement football worker reported readiness at 06:39:48 UTC, with Local Engine first and historical import off. The results and live-details pollers attached two seconds later. The publisher passed its release-pair and production database checks. Both sites returned HTTP 401 for the signed-out owner audit. [Worker operation](server-management-and-worker-optimization.md#hosted-service-inventory).

At 06:40 UTC, postflight found no saved v10 decision, corrected extension or scheduled publisher receipt written by the new processes. The next regular forecast selection was due at 07:00 UTC. The rollout relied on normal scheduling for new production writes.

Local checks passed 29 prediction feature cases on disposable MySQL 8.4.11. The independent schema-verification case reported existing Tipster drift on both the prior commit and the new source. The baseline diff involved 16 foreign-key names and one index. The production candidate reader verified three sealed v9 audits, eight frozen v9 decisions and six read-only v10 price decisions using production fixture, forecast and receipt evidence. [Prediction engine](prediction-engine.md), [Dixon–Coles backtest](../next-js/docs/reports/dixon-coles-backtest-2026-12-19.md).

## 19 December filters and odds rollout

Staging and production activated commit `af805963695cb3254a3309368b19c949ef6c9267` and Next build `I_qhLOZuTpGTqlFVGUeFw` from the same ZIP with SHA-256 `0a420f815ab1a45d1f1b32b6dd5e86aab287819d5fe176cd798b44991f7b5510`. Both MariaDB ledgers verified all 111 required migrations. The migration inventory was unchanged. The release applied no migrations or grants.

Chrome verified the build, list and summary reads, history navigation and pagination with zero page errors. Production loaded 50, 100 and 150 Matches rows and 20, 40 and 47 Goal Hint slips in the 5–10 band. Staging confirmed its expected empty fixture coverage, disabled provider jobs and unapproved odds. Signed-out checks on both sites loaded Matches, both Builder modes and both Slips sources in light desktop and dark mobile layouts, verified the football navigation icon and opened the location filters. In both production layouts, selecting England reduced the list from 186 leagues to its 15 eligible leagues, cleared an incompatible prior selection and kept search scoped to England. Both layouts also passed Auto Build market search, four-decimal Tipster odds entry and Goal Hint match-count validation and reset.

The production worker and publisher selected the same commit at 16:45 UTC. The football worker reported ready at 16:45:47 UTC. Result and live-detail pollers attached two seconds later. The scheduled 17:00 UTC publisher run refreshed odds successfully and evaluated all five bands. It reported no qualifying slip and published none. Separate read-only database checks passed with each environment’s approval register. A read-only production sample compared 425 priced outcomes across 12 scheduled fixtures. The Manual Build lookup returned every available Match Details price. The generation selector produced the same display values when supplied the eligible market keys. This price check did not generate or publish a member slip. [Worker inventory](server-management-and-worker-optimization.md#hosted-service-inventory), [Manual Build verification](slip-builder.md#manual-build-verification).

Local verification passed 1,122 focused unit tests and five isolated MySQL integration cases. The isolated browser checked 62 outcomes, draft restoration, mocked publication, exact combined odds and country-dependent leagues. The wider MySQL run passed 54 cases and reported nine failures, including two parent suite failures. The unchanged baseline reproduced the feed assertion failures and the schema drift error. Separate odds persistence runs on the baseline and release each passed 19 cases and failed the same schema verification case. The hosted migration check verifies the ledger separately.

## 24 December unified Slips and Manual Builder release

Staging and production activated web commit
`ebd1318670d9c19b594708dd50627325a5a42992`, Next build
`TDTT25HOnA8KqZoBU8G7w`, from the same 53,269,932-byte archive. Its SHA-256 is
`46c25b02c383f440099431e1d79998bf605d318d19295d458cdcdba66efc509c`. Both
previews reported 35 added, 250 changed and 35 obsolete files. Each receiver
transferred 8,098,998 bytes across 285 files, verified the unchanged inventory
of 113 required MariaDB migrations, and passed HTTPS and build identity checks.
No migration or worker release was applied.

Local verification passed TypeScript, ESLint on the changed UI files, and
`git diff --check`. The deployment verifier confirmed the same build identity
on staging and production. No browser acceptance suite was run for this
release.

## 24 December Best Slips publisher profile hotfix

Source commit `8e881c7c578e16c9db3dec05dfee64bccbefaba5` updates the stored
publisher launcher to omit the site's unused Flutterwave merchant ID and
ShuleKeeper settings from the launcher's temporary web profile. The active
website profile remains unchanged. The production launcher was replaced
atomically from that source while the publisher lock was free; its prior copy
is retained. The active launcher SHA-256 is
`7064019a90244dc18eae1c4642278fcd031142355d8216de331c2cdf06d441ba`.

The existing football/publisher release pair still verifies, and a sanitized
read-only runtime-policy preflight passes with the filtered profile. The first
scheduled run after the launcher update completed at 22:31 UTC with a published
terminal result. A signed-out public Best Slips API request for Dec 25 returned
two slips and a summary total of two. No worker package, database schema, odds
rule or slip eligibility rule changed.

## 24 December desktop slip controls release

Staging and production activated web commit
`d0b887db16f048a1f35c84a115ca0ac943945c78`, Next build
`y_cBsH_j0x_k4c7itJefc`, from the same 53,269,291-byte archive. Its SHA-256 is
`46502f08324e46914a1027c2abc4529013966ab469ec91621aba8d9e29288b56`. Both
previews reported 43 added, 262 changed and 45 obsolete files. Each receiver
transferred 8,260,017 bytes across 305 files and verified the unchanged
inventory of 113 required MariaDB migrations. No migration or worker release
was applied.

Staging's hosted Chrome gate passed at 1440×900 with zero page errors. The
staging Matches feed had zero covered fixtures; Matches and Best Slips summary
reads completed with zero counts. Production's hosted Chrome gate passed at
1440×900 with zero page errors. Matches returned 46 rows on the cold load and
86 in the summary, then loaded all 86 rows with **Load More**. Best Slips
returned seven pending slips and a ready summary. Both receivers verified the
same build identity.

Local verification passed TypeScript, ESLint on changed files, 236 focused slip
tests and theme rendering. The broader slip SSR verifier still exits at its
assertion that Best Slips cards use native `<details>` disclosures; the current
cards use controlled disclosures. This verifier did not qualify the release;
the hosted Chrome gates passed. Authenticated administrator booking-code edits
and authenticated Tipster publishing or payment flows were not exercised on
the hosted sites. The clean standalone archive passed build and archive
integrity checks and was used directly for both deployments after the local
archive publication step did not complete.

## 25 December administrator Tipster access and User menu release

Staging and production activated web commit
`e48e1b7b2e417da73fa22633671020934688b6cc`, Next build `oZDS1u03TV75hHoo88wiR`,
from the same 53,270,954-byte archive. Its SHA-256 is
`e36d9439e513f2b55ac87c449d584dcbeec64e2d01081e4a52b06dc50378bfe6`. Both
previews reported 90 added, 306 changed and 90 obsolete files. Each receiver
transferred 8,565,540 bytes across 396 files and verified the unchanged
inventory of 113 required MariaDB migrations. No migration or worker release
was applied.

The staging Chrome gate passed at 1440×900 with zero page errors. Its fixture
coverage and Best Slips feeds were empty as expected for staging. The production
Chrome gate passed at 1440×900 with zero page errors. Its Matches summary
reported 86 pending fixtures, Load More reached all 86 rows, and Best Slips
showed seven pending slips. Both receivers verified the same build identity.

Local verification passed TypeScript, ESLint on changed files, 42 focused
navigation and administrator route checks, `git diff --check`, and the clean
standalone package build. The broader existing Tipster Slips test file still
reports source-contract and mock-shape failures in unaffected cases; it was not
used as a release gate. Authenticated administrator slip publishing and
booking-code edits were not exercised on the hosted sites.

## 25 December Manage Bet Codes booking generation release

Staging and production activated web commit
`b4df42984508dc2992aa6b61d625ca3736b0deec`, Next build
`f3uOe_6BBN_FUdhe3Blp6`, from the same 53,328,301-byte ZIP. Its SHA-256 is
`d26e7529798bd83a6e5a70e13c48541014593165ef7d1633488ea4a91b880457`. Both
previews reported 122 added, 423 changed and 117 obsolete files. Each receiver
transferred 21,269,157 bytes across 545 files, applied
`20261225120000_manage_bet_codes_bookmakers`, and verified all 114 required
MariaDB migrations.

The staging Chrome gate passed at 1440×900 with zero page errors. Matches and
Best Slips both returned ready summaries with the expected empty staging
coverage. The production Chrome gate passed at 1440×900 with zero page errors.
Matches returned 85 rows after continuation from 50; Best Slips returned 10
rows. Both receivers verified the same build identity.

The Manage Bet Codes API key was absent from both hosted runtime profiles at
deployment, so automatic generation remains disabled. Manual booking-code
entry is available. Configure the key only after confirming the provider's
required written agreement for third-party access to API results. No worker
release or unrelated grant change was applied.


## 25 December private member slips and admin copy release

Staging and production activated web commit
`ee10b4b8a38254b12cf46aaf949ec2820daea99f`, Next build
`oxKipkeDXQy2dC9ZORy-s`, from the same 49,520,455-byte verified ZIP. Its
SHA-256 is `bac8d32a6c873145064bda9d54ba746d2b039ad70918b973d9fe7ec968dd9b37`.
The migration inventory fingerprint is
`742c217842946f98fe10fcc43876fa7d5223d7f097b345673d69da2d211cc306`. Both
previews reported 96 added, 372 changed and 71 obsolete files. Each receiver
transferred 19,190,775 bytes across 468 files, applied
`20261225133000_member_private_slips`, and verified the 115-migration ledger.

The first staging attempt had left one incomplete historical migration row and
created no private-slip tables. After confirming the exact checksum and absent
tables, the matching failed row was marked rolled back. The corrected binary-
collation migration then applied in staging and production. The first local
browser gate invocation used a CommonJS Playwright package as a named ES module;
a local temporary export shim fixed the verifier invocation and did not change
the repository artifact.

The staging Chrome gate passed at 1440×900 with zero page errors and ready
Matches and Best Slips summaries with empty staging data. The production gate
passed at the same viewport with zero page errors; Matches returned 85 pending
fixtures, Load More reached all 85, and Best Slips returned 10 pending slips.
A separate signed-out Chromium pass loaded `/en/slips` and `/en/builder` at
1440×900 and 390×844 in light and dark themes; all eight page/viewport/theme
combinations returned 200 with no horizontal overflow or page errors. The hosted
gates did not authenticate as a member or administrator, so the Account
private-slip panel and administrator-only Copy Slip control were not directly
exercised in an authenticated session. TypeScript, targeted ESLint and
Prisma schema validation passed locally before release.

The Manage Bet Codes generation runtime key remains absent from both hosted
profiles, so automatic booking-code generation remains disabled until the
server key and the provider's required written agreement are in place. Manual
booking-code entry and the deployed private-slip and admin copy workflows are
available.


## 25 December release record alignment

After the private-slip and administrator copy release, staging and production
were advanced to docs-only commit
`b53f810cdf3b427b25af72e65c2d065b012212bf`. It reused Next build
`oxKipkeDXQy2dC9ZORy-s` and shipped as the same 53,590,140-byte archive to both
environments. Its SHA-256 is
`20268861282153916b37a9cc325930631d2af7b6a46d67b625f9ac4caff6181b`; the
migration inventory remained
`742c217842946f98fe10fcc43876fa7d5223d7f097b345673d69da2d211cc306`.

Both previews reported zero added, one changed and zero obsolete files. Each
receiver transferred 461 bytes, verified the 115-migration ledger and passed
the 1440×900 hosted Chrome gate with zero page errors. Staging had empty Matches
and Best Slips summaries. Production returned 85 pending fixtures and 10 pending
slips; Load More reached all 85 fixtures. This follow-up updated release metadata
and documentation only; the application bundle and migrations did not change.


## 27 December BetPawa Uganda rollout

Staging and production activated commit `29ede76fcc96d5ebd3d7501de7107142c77aaafe`, Next build `-wuAmvL8GhIODuu9BrYaz`, from the 53,710,524-byte web ZIP with SHA-256 `b1742ebe63899122e350ff59e2f980670efc1998565c152f305716d3b0fb1f6c`. Both MariaDB ledgers verified 117 migrations. Both hosted Chrome checks passed with zero page errors. Production served 137 distinct fixtures across the Matches pagination check. The initial production attempt rolled back after an HTTPS timeout. The retry passed after the runtime grants were in place.

Production verified the updated publisher paired with football release `af805963695cb3254a3309368b19c949ef6c9267` and restored its half-hour and daily cron entries. Production uses the Scale credential with an 80-credit daily cap, a 2,400-credit monthly cap and a 20-credit booking reserve. Staging provider spending remains disabled. Uganda resolves the global `betpawa` registry entry under the `UG` scope. A separate real booking loaded both exact selections in BetPawa Uganda. Its displayed total changed from 3.60 to 3.36 on reload.

The first 27 December slot checked 2,914 outcomes on 47 discovery-eligible fixtures. It verified 45 outcomes on three fixtures. The other 2,869 stayed unverified because event matching or market evidence was incomplete. All checked fixtures fell inside the operational kickoff window. The worker found 27 automatic-eligible offers across three fixtures and recorded zero combinations, bookings and published slips across all five bands. This is a first-slot audit. The scheduled publisher can consider fresh evidence in later eligible slots.

The focused publication suite passed all 129 tests, including both MySQL 8.4.13 integrations and exact odds band boundaries. Typecheck, ESLint for the touched integration tests and the hosted publisher launcher tests passed. The broader local suite reported 57 failures and one skip.

## 27 December BetPawa discovery fix

Staging and production served web commit `1d2fa187fbf6597b86f8822c68afda7040e95d4d`, build `zBE1fL_eo9E1PNzgot7QK`, from the 58,896,183-byte archive with SHA-256 `486652a4e683599987561079b5008c93db76be3b8c2d3af24acef9673b3e87d1`. Both verified 117 migrations and passed Chrome with zero page errors. The separately deployed production publisher advanced to `7ba3ef5cce6265f4bc28c4348d4ea1db1beecfae` after nine hosted staging tests and 130 local publication tests including MySQL. The additional publisher change admits visible forecasts with delayed updates for discovery only.

The first 47-fixture replay matched 34 events after local competition and name checks. Before the change five events matched and only three supplied supported outcomes. Filtered event requests now cover every matched event with gaps, subject to budget and time. A subsequent inventory of 134 scheduled fixtures found 70 with both a forecast and odds, 49 with just a forecast, ten with just odds and five with neither. All 54 missing odds had a completed individual check. Thirteen of the 70 forecasts awaited updates during the inventory.

## 27 December kickoff-window publisher update

Publisher source commit `aa4847969414ff89b3a9305cf383645f077f7562` is active
in production, paired with football worker
`af805963695cb3254a3309368b19c949ef6c9267`. The publisher searches overlapping
30-minute kickoff buckets and accepts only combinations spanning less than 60
minutes. A single invocation walks the five odds bands in order, preserving
independent attempts per band. Local validation passed 38 focused automatic
booking/ranking tests, 129 publication tests (two MySQL-only cases skipped
without a configured MySQL server binary), TypeScript typecheck and ESLint for
the touched publisher and test files. Hosted staging has no publisher runtime;
the isolated publisher launcher suite passed before production activation.

The production publisher cron now runs once daily at 23:00 UTC (02:00 Kampala),
after the ordinary forecast/odds cadence and before the 23:36 UTC archive
audit. The 22:45 UTC `--daily-window` line remains installed but exits without
work while pre-match batch mode is disabled. Earlier half-hour publisher cron
entries were removed. The public web release is unchanged by this publisher-
only deployment. The publisher reads saved current forecasts and odds; it does
not guarantee that every scheduled fixture has both before bookmaker discovery.

At the owner's request, all 23 slips published for 27 December Kampala were
removed with their publication records and 50 associated automatic-booking
rows. Discovery cache and provider usage ledgers were retained, and the five
no-delete triggers were restored. A regeneration attempt at 02:21 Kampala
failed closed because the exact 23:00 UTC odds refresh had passed its
five-minute validity window. The 02:30 publication cutoff then closed with no
replacement publications. Read-only database verification found zero
publication and slip rows for that date. The daily API credit cap was restored
to 80 after the one-day increase to 160; the monthly cap remains 2,400 and the
booking reserve remains 20. Deleting slips does not reverse provider charges.

### 27 December dated slip exception

Deploy the matching web reader before running the one-off stored-evidence
publisher. The normal scheduled worker and persisted credit settings remain
unchanged. Use a process-only daily ceiling of 160 for the authorized run and
retain the monthly ceiling of 2,400. Verify the published records, band claims,
and kickoff spans after execution. [Runbook](../next-js/docs/daily-slip-publications.md#27-december-late-publication).

The 27 December reader release `4141574f` passed staging and production
Chrome checks with 117 migrations unchanged. The one-off production worker
at `a64ab753` published 20 verified Uganda slips. A read-only audit found no
duplicate fixtures or per-band picks and confirmed exact band placement,
kickoff order, lead and bookmaker codes. The process-only 160-credit cap
left 1.74 credits. The persisted cap remains 80 and the monthly cap 2,400.
The subsequent source change removes the fixed kickoff span limit.

Production switched the paired football and publisher release to `57644b0c` after candidate database and launcher checks. The replacement worker reported ready with both result and live-details pollers attached. Staging provider jobs remain disabled. The reader remains at web release `4141574f` in both environments. The owner approved a process-only daily ceiling of 300 for 27 December. The second run published 58 additional verified slips, for 78 across five bands, using 274.26 daily credits in total. The persisted daily ceiling remains 80 and the monthly ceiling remains 2,400. A read-only audit found no duplicate fixtures, repeated picks within a band, incorrect bands, missing codes or lead violations. Four rank transitions differed from kickoff order across the append runs. The Uganda-scoped reader returned all 78 across five bands in kickoff order with zero inversions.

### 27 December automatic slip selector worker rollout

The worker and publisher source pair at
`3b11e5a05654e62f1a6576ed01ed427763a67316` passed 17 isolated Linux
selection and recovery tests. The staging database read-only preflight verified
the candidate selector against `ghprod_test`. Hosted staging provider jobs
remain disabled. The web reader was unchanged and was not redeployed.

Production selected the matching worker and publisher pair after the production
database preflight and launcher pair check. The worker reported ready at
06:37:26 UTC, followed by a completed result poll and a match-details poller
state. The previous pair remains available for rollback. No schema migration
was required. The next scheduled publication has not yet been observed with
this release. [Selection and replacement evidence](automatic-slips.md#27-december-stored-data-replacement).

### 27 December locked guest slips

Web commit `1385cb82` and Next build `foMECWl7BBt1bZUUkKMFf` were verified
in staging and production. Both passed the hosted Chrome checks with zero page
errors and verified 117 migrations with no inventory change. Staging had no
populated slip coverage. Production returned 74 slips in the guest browse check.
A read-only production API sample returned 20 cards with 330 visible fixture
previews, zero disclosed picks and no full slip payloads.

### 28 December worker shutdown

Production paired football and publisher commit `a52fbdd576666a8bb6468e0bb2d04329654c00bd` after the candidate's Linux shutdown tests, publisher launcher tests, production policy/database preflight and release-pair check passed. The archived worker source had SHA-256 `5f8482f39cfbe7b062fa8cbc2857f53e64e42afd2867b003451af80f55f343f6`. The previous worker did not exit within 65 seconds of SIGTERM and required a forced stop. No schema migration or web deployment was required.

The replacement reported ready, attached both pollers and completed a result poll. A deliberate SIGTERM then drained its tasks and closed the database in 19 seconds without a forced stop. Maintenance was the last stage to finish. At 03:00 UTC, the five-minute supervisor restarted the same release, which again reported ready, attached both pollers and completed a result poll. The production launcher now gives termination 180 seconds before a forced stop. A single in-flight database query or transaction may still exceed that allowance. [Shutdown behavior](server-management-and-worker-optimization.md#pre-match-batch).

The publisher pair check passed after restart. The ordinary 28 December window audit correctly reported `deadline` and returned a failure status for the missed ordinary cutoff; the separately authorized late publication had already produced six slips. The public API still returned all six on 28 December after the handoff. The next ordinary publication has not yet run. The real MySQL settlement and in-play odds integrations and focused shutdown tests passed locally; a broader live-binding run retained one independently reproduced baseline odds-duration mismatch.

## 29 December slip probability and discovery rollout

Release `97dddd6229986d9962da99a8d3dda694a18a57e5` passed focused tests, including isolated MySQL checks, and was deployed to staging and production. Both environments passed the hosted browser and migration gates. The paired worker and publisher were selected, and the production worker reported ready. A date-limited regeneration published 21 new verified slips alongside three existing ones. The public API returned 24, with five in each of the first four bands and four Above 50. The bookmaker rejected additional Above 50 combinations as not bookable. Every stored slip had a booking code and every leg met the 80% floor. The discovery pass checked 100 accepted-batch fixtures and reported partial coverage.

## 2 January subscription access release

Web commit `fbd9ef5c786ec74286d39ae426e553402cc70ea6` was deployed to staging and production from the same 58,368,636-byte ZIP, SHA-256 `3e777895519888f2ce9f824dcbb8541b31de7b59f4472314e21bb7a87785312e`. Both hosts served Next build `HAtxs09cgdSm6wv4Bg-_1`; hosted Chrome checks passed with zero page errors. Staging had no fixture rows. Production loaded 317 Matches (13 won, one lost, 302 pending and one cancelled) and ten pending Best Slips, with feed pagination continuing through 150 rows. Each database verified its existing 121 migrations; no migration was needed. Typecheck, lint and the focused access suite passed locally; the MySQL-backed access integration was skipped because no MySQL server binary was installed. [Subscription access rules](subscriptions.md), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## 2 January Tipster access correction

Web commit `d04c3e3c60a12cb484f69a499b03cb5ff17790d1` was deployed to staging and production from the same 58,370,269-byte ZIP, SHA-256 `246102be3ccaadf3a9ed4b56149aad3f84e6a9034aca9f899cd843edbc14c450`. Both hosts served Next build `Ia5fe_ABmNvBVjHDYIWQb`, passed hosted Chrome with zero page errors and verified the unchanged 121-migration ledger. Production returned 317 Matches (18 won, one lost, 297 pending and one cancelled) and ten pending Goal Hint Best Slips, with Matches pagination reaching 150 rows. Staging had no Tipster publication rows. The production anonymous Tipster API returned five locked cards with code count, odds and probability withheld; a settled direct-detail response kept `selections` and `codes` null. Focused route tests also verified that a signed-in free member stays locked and a full-access member unlocks both Tipster endpoints. [Subscription access rules](subscriptions.md), [Tipster rules](tipster-slips.md), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).

## 2 January Tipster summary visibility follow-up

Web commit `0faf80b2aec20771228c1978a7f605b0b1a93ee4` was deployed to staging and production from the same 58,370,886-byte ZIP, SHA-256 `3f070abceedc587b9ba430fd4bbf4eb2f3b775ed6fc6cf0f7408a46c2b491f0f`. Both hosts served Next build `LQqQD96ll5uWofcJgeO90`, passed hosted Chrome with zero page errors and verified the unchanged 121-migration ledger. Staging had zero fixture rows. Production returned locked Tipster cards with stored aggregate total odds and average pick probability where available; direct detail returned the same summary while keeping selections and booking codes null. If an archived publication has no saved aggregate value, that field remains unavailable. The release also corrected administrator Builder provisioning to use the migration-supported `approved` event and added a regression test. Focused Tipster tests (16), typecheck and lint passed. No database migration was needed. [Subscription access rules](subscriptions.md), [Tipster rules](tipster-slips.md), [hosted browser gate](../next-js/scripts/verify-hosted-feed-browser.mjs).
