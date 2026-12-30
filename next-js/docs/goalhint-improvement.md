# Goal Hint improvement review

## Baseline at 12d0e96c

The unmodified local regression selection passed 303 tests. Development has odds import, targeted refresh, Dixon–Coles and the pre-match batch off. The baseline used local settings only. The later deployment check read the production policy and verified its revision. Paths below are relative to src unless stated.

| Prompt area | Status before edits | Evidence and differences |
| --- | --- | --- |
| 2.1 | Partial | workers/live.ts, server/live/live-runtime.ts and server/selection/selection-service.ts use configured competitions, reconciliation, run receipts and a Kampala window. No shared schedule editor. |
| 2.2 | Partial | server/live/pre-match-batch-runtime.ts reuses complete date receipts, with one stale repair. server/odds/odds-mysql-store.ts tracks changing states. A complete request is not an immutable daily pick set. |
| 2.3–5 | Partial | server/live/pre-match-forecast-readiness.ts checks football evidence. Batch progress counts priced forecasts only. Warm discovery starts late and favors priced fixtures. |
| 3 | Partial | server/slips/bookmaker-targets.ts allows country and global targets. availability-store.ts scopes by target, kickoff and version. bookmaker-discovery.ts checks both teams but accepts mismatched kickoffs. automatic-cohort.ts, automatic-publication.ts and published-slips.ts require both prices. Builder uses availability optionally. |
| 4 | Working for existing limits, partial for context | domain/risk-policy.ts and selection-risk.ts, server/risk/risk-service.ts, components/admin/risk-settings.tsx. Migration 20261229160000 adds no seed. Revision zero is code-defined. Minimum validation cell count 30 is implicit in the offline fit. Local Engine fits venue and team rates but the risk screen lacks fixture-specific stress checks. |
| 5 | Partial | domain/automatic-slip-selector.ts and slip-risk-search.ts bound search. server/slips/automatic-publication.ts tries eight alternatives, uses exact ties and caps each band at five. |
| 6–6C | Missing editor, partial execution | server/slips/automatic-booking.ts serializes reservations and retains pending claims. Existing jobs, receipts and provider budgets predate the requested controls. |
| 6D | Partial | domain/best-slip-odds-bands.ts defines six storage IDs and five public ranges. The last public range includes 50 despite its label. Historical comparisons must remain readable. |
| 6E | Missing | domain/best-slip-publication-hour.ts and pre-match-batch.ts use a fixed clock. |
| 7 | Partial | components/slips/tipster-feed-filters.tsx already stages edits in a dialog, with anchored menus. The unified feed is distinct from the older best-slips-filters.tsx. |
| 8 | Partial | tests/selection-risk.test.mjs, automatic-booking.integration.mjs, staged-best-slips.test.mjs and scripts/risk-replay.mjs cover parts of the flow. No verified prospective country-quote holdout was established. |

## Current source and operator settings

- Apply additive migrations `20261230160000_worker_settings` and `20261230163000_slip_ai` using the reviewed migration role after backup. The first creates a coordination row, revision history and bookmaker observations. The second creates empty AI settings and request tables. Review [scoped grants](deployment/worker-settings-grants.sql) for each account. No risk policy is written. Keep regional price, worker settings and context flags consistent across web, worker and publisher. Deploy compatible readers before enabling new writers. Roll back switches first, disable AI, retain the tables, verification proofs and historical readers, and reconcile pending reservations before any binary rollback.
- `GOAL_HINT_CONTEXT_RISK` starts off. Shadow captures new history-backed local forecasts and records what would be rejected. Enforce uses the smaller of q, form and head-to-head, then tests a margin of one standard error against the strictest pick floor. The sample is bounded by both the validation count and effective team evidence. Each leg must qualify and the ordinary and stressed products must pass independently. A product is an independence approximation, never a guarantee. [Detailed formula](../../implementation-docs/risk-management.md)
- `GOAL_HINT_COUNTRY_PRICING=true` requires a verified regional target and exact version 3 outcome. Match Details falls back to labelled reference prices. Scheduled booking and Auto Build require supported bookmaker quotes independently of API reference coverage. New strict bookings require exact leg prices, total and readback. A timeout leaves a valid quote intact. A subsequent definitive response can remove support. Configuration changes invalidate prior checked prices and current target proofs.
- `GOAL_HINT_WORKER_SETTINGS=true` reads owner revisions during planning, reservation and publication. In Admin → Settings → Worker management, blank limits impose no extra ceiling and zero blocks that scope. The default band cap is five. The editor supports shared fixture limits, daily, run and country caps, priorities, staged preview, cancellation and restoring earlier settings. Preview reads current stored data without calling providers. The discovery estimate uses available validated picks, excludes recoveries and estimates three credits per new booking plus readback before retries. Generated counts depend on the actual run identity, access, clock and available search time.
- The legacy classifier puts 50 in the last range. The active editor follows the requested strict Above 50 rule and includes 50 in the preceding range. Other ranges are lower inclusive and upper exclusive. Products use decimal cross multiplication with hundredth bounds. Existing publication IDs stay in place. Enabling the editor opts into the 0.5 percentage point tolerance. The search considers bounded alternative allocations, uses safety before kickoff proximity and permits empty bands. The owner controls probability, votes, evidence and reuse separately in Risk management.
- [AI review](slip-ai.md) starts disabled. The Slips filter sheet and dashboard reuse the existing theme, field layouts and loading progress. The filter stages edits, supports both joined dates and reads enabled ranges through `/api/slips/bands`.

## Chronological shadow comparison

[Offline runner](../scripts/context-risk-shadow.mjs) used local archived evidence for 952 fixtures, 20–28 December 2026, after the historical fit cutoff. Only earlier results available before forecast publication were included. The reconstruction uses publication as a proxy for original feature cutoff and cannot recover a complete sequence of withdrawn and rejected quotes. Multiple picks from the same match are dependent. Individual Wilson intervals below are descriptive. This is not a prospective country-level holdout.

| Eligible subset | Baseline | With final contextual margin |
| --- | ---: | ---: |
| All qualified pick observations | 12,486 | 9,820 |
| Correct | 11,956 | 9,602 |
| Mean raw forecast / observed | 96.06% / 95.76% | 97.93% / 97.78% |
| Brier score on raw forecasts | 0.03847 | 0.02119 |
| Retained out of 536 timestamp-matched quotes | 234 | 118 |
| Correct on those quotes | 208 | 111 |
| Observed with 95% Wilson interval | 88.89% (84.22–92.30%) | 94.07% (88.26–97.10%) |
| Mean q / Brier on q | 88.09% / 0.09549 | 91.88% / 0.05584 |
| Longest quoted-pick losing streak | 3 | 2 |
| Net return per flat unit on those picks | −0.04509 | −0.01636 |

The screen removed 2,190 picks on margin, 200 on form and 276 on missing context. No 90%+ observations qualified at exactly 2 or 5. Their simple break-even rates are 50% and 20%. Both policies produced zero qualifying slips in all five bands within the publication window on all nine days. No slip win rate, uncertainty, losing streak, spread, diversity or return is estimable. Provider calls in replay were zero. Historical provider costs are unavailable. The reduced coverage and different selected samples preclude claims of improvement.

## Release checks for 1a18941a

- Node 24.18.1 passed type checking, lint with zero warnings, the shared theme contract, database validation and the clean standalone Next.js build. All 69 tests in the final booking, worker settings, runtime policy and admin routes selection passed, including isolated MySQL.
- The full Node suite passed 4,044 tests, skipped one and failed 56. The same 56 failure names reproduced on the original commit across the affected test files. The script suite passed 239 of 242. All three failures reproduced against the baseline. One check flagged a historical single-statement trigger. Two historical checkout overlay checks compare raw file hashes on Windows. The hosted migration tool accepts both LF and CRLF checksums.
- The mocked browser ran 70 view, theme and width combinations with no horizontal overflow. It captured 20 reference screenshots for existing views and 70 after the change. The new owner views have no prior equivalents. Hosted Chrome checks opened Filters, expanded Odds and cancelled on both sites in light mode at 390 px and dark mode at 320 px. The footer stayed visible and horizontal overflow was zero. An early click during page startup timed out before the dialog opened. The successful checks waited for the live React control. The local evidence archive at `output/playwright/goalhint-1a18941a-evidence.zip` includes 94 screenshots and the release file list.

## Verification scope and remaining work

Focused coverage includes simulated booking, sealed plan restart and snapshot validation, country quote and time boundary cases, 62 outcomes, contextual rejection, slot races and AI accounting on isolated MySQL. The five-width light and dark [browser harness](../scripts/verify-worker-management.mjs) uses mocked owner data. It is not a signed-in production test. Screenshots are local under `output/playwright/worker-management`.

Remaining gaps include the complete daily reference-set version and forced renewal, parity of default price labels across Matches projections, all-country scheduling and notifications, per-job admin Run All, retry and recovery controls, daily team and competition limits, global optimization across bands, full role and translation coverage, and a prospective comparison of actual AI proposals. The existing Kampala schedules and provider budget guards remain in service. No new paid API integration was exercised on real data.
