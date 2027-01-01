# Risk management

**Scheduled selection in source.** Keep the 80% raw floor and active calibrated, conservative, stressed and context requirements. [Positive tolerance](../next-js/src/domain/automatic-slip-selector.ts) is anchored to the best product found. Mean confidence, leg count, kickoff span and largest gap precede preference votes and line ordering within that set. Zero tolerance keeps strict risk ranking. New automatic publication requires a 60-minute lead. Limits and published identities are unchanged.

The owner controls selection limits in **Admin → Settings → Risk management**.
The same policy screens new [official Best Picks](prediction-engine.md#official-best-pick-for-complete-profile-revisions),
[scheduled Goal Hint slips](automatic-slips.md#generation-and-eligibility) and
[Auto Build](slip-builder.md#build-flow-and-result-handling). The forecast still
records its original probabilities. An excluded market can still be browsed in
Match Details or selected manually under the applicable access and pricing rules.

## Which probability limit applies?

| Decision | Selection requirements | How the assessment is used |
| --- | --- | --- |
| [Official v11](../next-js/src/domain/official-best-pick.ts) | A Local Engine outcome needs at least 50% raw win probability, sufficient confidence and a complete grade distribution to compete | The highest conservative estimate among outcomes with comparable source offers wins the first comparison |
| [Scheduled v4 leg](../next-js/src/server/slips/automatic-cohort.ts) | A separate [80% raw floor](../next-js/src/domain/slip-probability.ts) applies even when the owner sets a lower calibrated floor | The exact target quote, combination limits, reservation and verified booking still matter |
| [Auto Build](../next-js/src/domain/slip-builder.ts) | A member chooses raw probability bounds within 50–100%, default 80–100%. The server checks the stored Local Engine estimate for the same revision and outcome | The slip must fit the user's criteria and the shared limits. Repetition counts apply within that build |

The owner can lower `minimumProbability` to 50%. A minimum vote of 8 still requires a conservative estimate of at least 0.80, and a maximum failure of 20% independently sets the same floor. Since the conservative estimate cannot exceed the raw probability, a 75% estimate cannot qualify under those settings.

## Optional match context and margin

| `GOAL_HINT_CONTEXT_RISK` | Evidence and decision |
| --- | --- |
| `off` (default) | Use the baseline conservative estimate. No context is required |
| `shadow` | Record available context and the reason it would reject a pick. Baseline eligibility, vote and slip products stay in use |
| `enforce` | Require usable context with cutoff no later than forecast publication. Apply the lower adjusted estimate and the safety margin. Earlier baseline rejection reasons still take precedence |

[History aggregation](../next-js/src/server/risk/match-context.ts) takes distinct completed scores available at the forecast cutoff in the same competition, excluding the subject fixture. It uses the Local Engine's 730-day window and 180-day half-life, halves reverse-venue weights and treats direct meetings separately. The [context scorer](../next-js/src/domain/match-context.ts) grades the exact selection against each score in today's team order. Each side needs some own or direct history. Missing direct history alone is neutral.

Each group's score is `(weighted wins + 6 × calibrated) / (weight + 6)`. Form normally averages the two team scores. Team-goal lines can give the favourite's own attack more weight using the difference between the model's home and away win probabilities. The adjusted estimate is the minimum of baseline, form and direct score.

In enforcement, the stressed estimate must **exceed** the largest of the calibrated floor, global and market vote floors divided by ten, and `1 − maximumFailure / 100`. Subtract `sqrt(adjusted × (1 − adjusted) / n)` from the adjusted estimate, flooring the result at zero. Here `n` is the smaller of the validation cell count and the fixture sample, with a minimum of one. Equality fails this pick check. This margin is a sensitivity test. [Context tests](../next-js/tests/worker-management.test.mjs)

The [30 December 2026 rollout](deployment-and-version-control.md#30-december-contextual-risk-and-worker-settings-release) enabled context enforcement in production while retaining risk revision 4. Staging used the code defaults for the risk policy.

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
   `min(p, w / n)`. The baseline conservative estimate `q` is the smaller of `p` and
   the lower [Wilson bound](../next-js/src/domain/selective-prediction.ts) for
   that cell with `z = 1.96`. Require the calibrated floor, a vote of `10 × q`
   at or above the applicable floor and `1 − q` within the individual limit.
   The audit's pick-level `failure` field is **1 − calibrated**. The baseline
   failure gate uses **1 − baseline q**. In enforcement the returned
   `conservative` and `vote` reflect the adjusted score.
4. The [assessor](../next-js/src/domain/selection-risk.ts) returns the first
   rejection in order. Check `incomplete`, `stale`, `competition`, `excluded`,
   `confidence`, `sample`, `no-validation`, `probability`, `vote` and `failure`
   before the enforcement checks. A context failure can report `missing-context`,
   `form`, `head-to-head` or `safety-margin`. A passing pick has a null
   `reason`. In shadow mode a separate `contextReason` can still be present.

## How a slip qualifies

Each leg must pass. Within a slip the assessor rejects an empty or oversized
slip (`length`), repeated fixtures (`duplicate`), and missing or repeated team
or competition identities (`dependence`). The [search](../next-js/src/domain/slip-risk-search.ts)
also excludes duplicate bookmaker events. Fixture repetition across slips
and [worker allocation limits](automatic-slips.md#combination-search-and-publication)
are separate checks.

Multiply the conservative estimates and separately multiply the stressed
estimates. Each product must be **at least** `1 − maximumSlipRisk / 100`.
The first shortfall gives `cumulative`. If only the stressed product falls
short, the reason is `slip-safety-margin`. The slip audit's `failure` is one
minus the conservative product for a fully evaluated combination.

For example, at a 19% slip risk limit two conservative estimates of 0.90
give 0.81 and meet the limit exactly. Two stressed estimates of 0.89 give
0.7921, so the combination fails. [Worked test](../next-js/tests/worker-management.test.mjs)

[Shared ranking](../next-js/src/server/risk/risk-service.ts) prefers a higher
conservative product, then higher mean confidence, fewer legs, more preferred
legs and goal-line order. Scheduled search can treat products within its
[configured tolerance](automatic-slips.md#combination-search-and-publication)
as peers after both risk checks. The displayed average uses raw probabilities. The compact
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

For a prediction, find the decision ID by revision and trigger. In the audit
envelope, inspect `details.picks` by `marketKey/pickKey`. Compare the recorded
`policyRevision` with `RiskPolicyRevision`, using code defaults for revision
zero. On a slip, trace the run and booking separately. The [reservation](../next-js/src/server/slips/automatic-booking.ts)
checks other claims for each fixture. The [append](../next-js/src/server/slips/published-slips.ts)
checks again including its own claims. A booking can pass selection and
still fail the later policy, availability or capacity check.

Search rejections count assessments. Missing prices, unsupported bindings
or stale cycles can remove rows before assessment. Compare these counts
with [discovery results](automatic-slips.md#reading-discovery-results).
The [migration](../next-js/prisma/migrations/20261229160000_selection_risk/migration.sql)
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
`node --conditions=react-server --test tests/worker-management.test.mjs tests/selection-risk.test.mjs tests/official-best-pick.test.mjs`
to check the catalogue, limits, dependency checks and v11 ordering. These tests
use local fixtures. The [offline replay](../next-js/scripts/risk-replay.mjs)
requires separate fixture and slip exports and writes the holdout report.
Its `--fit` option also replaces the checked-in history table.
