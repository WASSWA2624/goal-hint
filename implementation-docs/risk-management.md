# Risk management

## Optional match context and margin

`GOAL_HINT_CONTEXT_RISK` accepts `off` (default), `shadow` and `enforce`. Shadow records contextual assessments while keeping baseline eligibility. Enforce requires valid evidence on the forecast. Older forecasts without this evidence fail with `missing-context` until replaced normally. No policy revision is seeded or reset. Staging and production enabled enforcement with `1a18941a`. Production retained saved risk revision 4. [Rollout evidence](deployment-and-version-control.md#30-december-contextual-risk-and-worker-settings-release)

[History aggregation](../next-js/src/server/risk/match-context.ts) uses distinct completed scores available by the forecast cutoff in the same competition, excluding the subject fixture. The Local Engine lookback and decay weight recent games more heavily. Reverse-venue observations get half weight. Direct meetings form a separate group. [Outcome scoring](../next-js/src/domain/match-context.ts) settles each score in the current teams' orientation, so an Over or Under tests the exact threshold against both scoring and conceding histories. The favourite's own attacking record gets more weight for its team-goal line, using the model's home and away win probabilities. Each frequency shrinks toward the calibrated probability by the model's six-match prior.

In enforcement the conservative score becomes the minimum of baseline q, blended form and direct-meeting score. A missing direct sample is neutral. A pick must still clear the strictest probability, vote and failure floor after subtracting one sample standard error, `sqrt(q × (1 − q) / n)`, using adjusted q and the smaller of the validation cell count and effective fixture sample for n. Equality fails the pick margin. Both the ordinary and stressed products must satisfy the whole-slip limit. Additional rejection reasons include `form`, `head-to-head`, `safety-margin` and `slip-safety-margin`. This sensitivity test is a design choice and has no prospective calibration claim. [Shadow evidence](../next-js/docs/goalhint-improvement.md)

The owner controls selection limits in **Admin → Settings → Risk management**.
The same policy screens new [official Best Picks](prediction-engine.md#official-best-pick-for-complete-profile-revisions),
[scheduled Goal Hint slips](automatic-slips.md#generation-and-eligibility) and
[Auto Build](slip-builder.md#build-flow-and-result-handling). The forecast still
records its original probabilities. An excluded market can still be browsed in
Match Details or selected manually under the applicable access and pricing rules.

Optional [AI review](../next-js/docs/slip-ai.md) receives only qualifying picks and cannot revise q, alter the safety margin or relax any configured ceiling. Only the AI copy is rounded. Comparison audits bind the policy revision and both search outcomes to the same pre-kickoff evidence. The historical calibration and feature-size checks are documented in [the comparison protocol](../next-js/docs/slip-ai.md#comparison-and-rollout).

## Policy and editing

[GET /api/admin/risk](../next-js/src/app/api/admin/risk/route.ts) returns
`revision`, `policy` and named competitions. The service reads the newest
`RiskPolicyRevision`. With no saved row, revision **0** uses the following
[defaults and validation rules](../next-js/src/domain/risk-policy.ts).

| Field | Default | Permitted values and effect |
| --- | ---: | --- |
| `minimumProbability` | 80% | 50–100% on the calibrated estimate. Vote, failure and contextual limits still apply independently |
| `minimumVote` | 8 | 8–10 on the conservative estimate multiplied by ten |
| `preferredVote` | 9 | From the minimum vote through 10. Counts preferred legs for ranking |
| `maximumFailure` | 20% | 0–20% on one minus the conservative estimate |
| `minimumConfidence` | 50 | 50–100 on the evidence score |
| `minimumSample` | 6 | 1–1,500 effective matches, integer |
| `maximumAgeHours` | 36 | 1–48 hours from forecast publication to assessment |
| `maximumSlipRisk` | 50% | 0–99% on one minus the product of conservative estimates |
| `maximumLegs` | 10 | 1–50 legs, subject to tighter request and bookmaker limits |
| `maximumRepetition` | 3 | 1–25 appearances per fixture across a scheduled day or within one Auto Build result |

The exclusion lists start empty. `excludedCompetitions` accepts up to 500
competition UUIDs, `excludedMarkets` up to eight groups and `excludedPicks` up to
62 known selections. `marketVotes` can set a floor of 8–10 per group. The higher
of the global and group floors applies. Home and away team goals have separate
controls. The other groups are match result, double chance, match goals, both
teams to score, double chance with total 2.5, and result with total 2.5.
[Settings editor](../next-js/src/components/admin/risk-settings.tsx) ·
[Outcome identities](../next-js/src/domain/slip-outcome-catalogue.ts)

The editor posts JSON containing the loaded `revision` and the entire `policy`
to the same endpoint. The [owner guard](../next-js/src/server/admin/admin-http.ts)
protects both methods. POST accepts up to 32 KiB and validates a strict policy.
A serializable transaction compares revisions, inserts the policy with its actor
and records `risk-policy-saved` in `OwnerAuditEvent`. A stale revision returns
409. Reload and review the intervening change before resubmitting. Invalid policy
values return 400, a missing owner session returns 401 and storage failures
return 503. A successful save returns the new policy and revision. The save
does not rewrite existing forecasts, official decisions or published slips.

## How a pick qualifies

1. Match the outcome and family to the regulation catalogue. Require a finite raw
   win probability `p` in [0, 1], a competition, a published forecast no later than
   the assessment time and a future kickoff. Check age, exclusions, confidence
   and sample size. With no explicit sample, the assessor estimates a lower
   bound from rounded confidence `c` using `max(0, 6 × (c − 0.5) / (100.5 − c))`.
   At the defaults a score of 50 clears the confidence check but implies only
   about 5.88 effective matches, below six.
2. Find the [historical cell](../next-js/src/domain/risk-history.ts) keyed by
   outcome and `min(19, floor(20 × p))`. Each bin spans five percentage points.
   The offline fit keeps cells with at least 30 observations. This count is
   separate from the fixture's effective sample. A missing cell rejects the
   selection even if the model probability is high.
3. For a cell with `w` wins in `n` observations, the calibrated estimate is
   `min(p, w / n)`. The conservative estimate `q` is the smaller of `p` and
   the lower [Wilson bound](../next-js/src/domain/selective-prediction.ts) for
   that cell with `z = 1.96`. Require the calibrated floor, a vote of `10 × q`
   at or above the applicable floor and `1 − q` within the individual limit.
   The audit's pick-level `failure` field is **1 − calibrated**. Use
   **1 − conservative** when checking why the failure limit rejected a pick.
4. The [assessor](../next-js/src/domain/selection-risk.ts) returns the first
   failed check in order. Reasons include `incomplete`, `stale`, `competition`,
   `excluded`, `confidence`, `sample`, `no-validation`, `probability`, `vote`
   and `failure`. A passing assessment has a null reason. Price, forecast
   qualification and booking checks remain separate.

## How a slip qualifies

Each leg must pass. Within a slip, the assessor rejects duplicate fixtures,
missing or repeated team identities and repeated competitions. The
[search](../next-js/src/domain/slip-risk-search.ts) also checks for duplicate
bookmaker events. It uses the product of the legs' conservative estimates as
an independence approximation. At the default 50% ceiling, three legs with
`q = 0.80` give 51.2% and clear the cumulative check. Four give 40.96% and
fail it. A qualifying price product still has to fit the requested range.

[Shared ranking](../next-js/src/server/risk/risk-service.ts) prefers the higher
conservative product, then higher mean confidence, fewer legs and more preferred
legs. The displayed average uses the original leg probabilities. The compact
card's **Higher risk** label starts at total odds 20 and **Speculative** at 50.
These labels come from [total odds](../next-js/src/components/slips/compact-slip/compact-slip.tsx).
Neither the mean nor the labels express a validated whole-slip win probability.

## Tracing a decision

`SelectionRiskAudit` records the kind, reference ID, policy revision, assessment
time and a JSON envelope versioned `regulation-risk-v1`. Look up the policy
revision in force at each step. A policy change during a run can prevent a
previously selected proposal from being booked or appended.

| Audit kind | Reference | What the record establishes |
| --- | --- | --- |
| [prediction](../next-js/src/server/matches/official-best-pick-store.ts) | Official decision ID | Forecast revision, per-outcome assessments, result and decision reason. A generic abstention can have several different pick-level causes |
| [scheduled](../next-js/src/server/slips/automatic-publication.ts) | Run ID | Rejection counts from the search pass outside preview mode. The selected list is empty for this audit |
| [publication](../next-js/src/server/slips/published-slips.ts) | Booking request ID | Proposed slip and leg assessments at the append check. Confirm publication separately from the booking and append records |
| [auto-build](../next-js/src/server/slips/slip-service.ts) | Generated request UUID | Rejection counts and assessments for returned combinations, with fingerprinted slip IDs. Saving a draft is a separate action |

Search counts describe assessed candidates and combinations. Earlier filters
can remove rows before assessment. Counts cannot reconstruct total fixture
coverage. The [migration](../next-js/prisma/migrations/20261229160000_selection_risk/migration.sql)
and [worker grants](../next-js/docs/deployment/selection-risk-grants.sql) are
covered by the [29 December deployment record](deployment-and-version-control.md#29-december-selection-risk-and-slip-settlement).
That check verified revision-zero reads and anonymous rejection. Hosted
administrator edits and the next cycle's audit writes were outside that check.

## Validation and limitations

The [historical comparison](prediction-engine.md#historical-comparison) separates
filtering earlier priced picks from generating new combinations. The holdout
contains overlapping outcomes per fixture and very few bookable combinations.
It cannot establish a future win rate. The vote cannot account for unobserved
injuries, lineup changes or all dependence between fixtures.

From `next-js/`, run
`node --conditions=react-server --test tests/selection-risk.test.mjs tests/official-best-pick.test.mjs`
to check the catalogue, limits, dependency checks and v11 ordering. These tests
use local fixtures. The [offline replay](../next-js/scripts/risk-replay.mjs)
requires separate fixture and slip exports and writes the holdout report.
Its `--fit` option also replaces the checked-in history table.
