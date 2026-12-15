# Cross-Market Candidate Offline Experiment

Date: 15 December 2026

## Status

Implemented as an isolated, default-off candidate evaluator. It does not run in the official-pick, publication, settlement or automatic-slip paths.

## Verified current state

- The score grid derives Match result, double chance, BTTS, match/team totals, exact scores, halves and reviewed combinations from one verified distribution.
- The supported regulation forecast profile contains 62 outcomes across Match result, double chance, BTTS, match/team goal totals and Result/Double Chance plus Total Goals 2.5 combinations.
- Result/Total Goals 2.5 has exact provider mapping `betId=25`, `Result/Total Goals`, with six exact labels and binary settlement.
- Double Chance/Total 2.5 and BTTS/Total 2.5 are modeled in source, but no exact review-established pre-match bookmaker inventory is implemented for them.
- Team totals, BTTS and simple result/double-chance outcomes can have exact bindings. Integer or Asian payout terms remain excluded unless separately verified.
- Official Best Picks remain v9 Local Engine decisions and keep their existing probability/confidence/odds policy.
- Automatic slips remain on their existing official-pick publication path. Existing shadow-slip capture/evaluation supplies private sealed candidates but is not qualified for runtime publication.
- No database migration is required.

## Implementation

- Added [cross-market-candidate.ts](../../src/domain/cross-market-candidate.ts).
- Added private feature flag `GOAL_HINT_CROSS_MARKET_CANDIDATE_ENABLED=false`.
- The evaluator requires:
  - qualified model identity;
  - confidence and probability floors;
  - bounded unrepresented score mass;
  - normalized binary or payout probabilities;
  - exact fixture occurrence;
  - exact permitted pre-match bookmaker bet/name/label and fresh observation clocks.
- Ranking uses `0.65 * probability + 0.35 * bounded unit-stake expected net return`, with configurable policy thresholds and abstention diagnostics.
- Uncertainty, missing exact quotes, stale quotes and unsupported bindings abstain. One outcome is retained per market key/selection, with the highest exact decimal offer winning the offer tie.

## Verification

- Added focused candidate tests for default-off behavior, exact result/total prices, duplicate exact books, ranking, abstention, stale evidence and unsupported bindings.
- Added no database migration or worker publication wiring.
- Targeted related suite: 49 tests passed.
- `npm run typecheck`: passed.
- ESLint: candidate implementation passed; one test warning from an interim unused destructured parameter was removed and should be rechecked in the final lint run.

## Historical evaluation

No historical recommendation claim is made from this change. A repeatable replay is not complete because a defensible held-out cohort and its contemporaneous, exact, immutable quotes were not independently assembled and verified in this implementation turn. Existing replay infrastructure can supply result and clock guards, but the experiment must remain excluded until that evidence is available.

## Verified model accuracy on a public historical cohort

A reproducible historical pilot was acquired and verified locally:

- 41 settled LaLiga fixtures
- 3,699 historical results used for training
- 24-hour fixed forecast cutoff
- 8,692 matched old/complete-profile outcomes
- No paid API calls
- No historical bookmaker quotes

Measured highest-probability event hit rates:

| Market | Correct | Fixtures | Accuracy |
| --- | ---: | ---: | ---: |
| Match result (3-way) | 24 | 41 | 58.54% |
| Over/Under 2.5 (highest probability side) | 22 | 41 | 53.66% |
| BTTS Yes/No (highest probability side) | 24 | 41 | 58.54% |

Probability metrics:

| Metric | Match result |
| --- | ---: |
| Multiclass Brier | 0.524864 |
| Log loss | 0.902150 |

Over/Under 2.5:

| Metric | Over 2.5 | Under 2.5 |
| --- | ---: | ---: |
| Brier | 0.243869 | 0.243869 |
| Log loss | 0.680311 | 0.680311 |

BTTS:

| Metric | Yes | No |
| --- | ---: | ---: |
| Brier | 0.252316 | 0.252316 |
| Log loss | 0.697563 | 0.697563 |

This establishes descriptive model fit in one small, single-league retrospective cohort. It does not establish accuracy for the cross-market ranker, official Best Picks, automatic slips, price-adjusted value or ROI. The cohort has no historical exact odds, and all cross-market candidate/quote comparisons remain unevaluated.

## Dixon-Coles chronological result

A chronological comparison used 24 validation fixtures and 17 later fixtures, with nine configuration combinations selected only from the validation block. The default independent baseline won 12/17 later fixtures (70.59%), with Brier 0.438838 and log loss 0.778685.

The existing Dixon-Coles correction won 12/17 later fixtures (70.59%), but increased final-block Brier to 0.463917 and log loss to 0.815711. It did not improve the held-out result and is retained only as a default-off shadow candidate.

This result also does not establish a better cross-market pick or slip. Exact historical odds and independent multi-league final blocks remain unavailable.

## Expanded 280-fixture public cohort

The public 2022–23 LaLiga archive was expanded to 280 target fixtures. The point-in-time fit completed for 264 fixtures, 168 in validation and 112 in the later final block.

| Block | Independent accuracy | Dixon-Coles accuracy | Independent Brier | Dixon-Coles Brier | Independent log loss | Dixon-Coles log loss |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Overall (264) | 52.65% | 52.65% | 0.599003 | 0.600339 | 1.002155 | 1.003789 |
| Validation (152) | 50.00% | 50.00% | 0.611596 | 0.613559 | 1.016680 | 1.019171 |
| Final block (112) | 56.25% | 56.25% | 0.581912 | 0.582398 | 0.982441 | 0.982912 |

The expanded result is materially larger than the 41-fixture pilot, but it still uses one league and reconstructed archive availability. Dixon–Coles remains no better and slightly worse on probability loss. It stays default-off.

## Selective 85 percent accuracy study

The 280-fixture replay reports chronological confidence coverage for 1X2, Over/Under 2.5 and BTTS. The policy requires 20 validation observations and a 95 percent Wilson lower bound at or above 85 percent.

No validation-qualified 85 percent threshold exists for 1X2 or the binary goal/BTTS markets. The replay therefore returns abstention rather than substituting a lower threshold or advertising overall accuracy.

## High-price shadow guard

The additional high-price shadow evaluator requires:

- exact Odds 2.00–200.00 range;
- at least 100 matched out-of-sample holdout observations for the same model, market, selection, probability band and odds band;
- a Wilson lower confidence bound of at least 85 percent, with a policy that cannot lower the sample, confidence or accuracy floors;
- a recorded evaluation/calibration version, evaluation ID, quote ID/source, quote capture time and kickoff time, with calibration observations and quote strictly preceding kickoff;
- positive unit-stake expected net return using the lower of the Wilson bound and forecast probability, not the raw point estimate;
- default-off feature gating.

The evaluator rejects missing, chronologically inconsistent, or scope-mismatched evidence. These metadata references are not themselves proof that a referenced holdout or quote is genuine; an upstream trusted verifier must resolve them against sealed records before supplying observations. It has no publication, Official Best Pick or automatic-slip binding. No historical exact-quote result is available to claim higher accuracy or ROI, and no production accuracy improvement is established. Without qualifying evidence it abstains.

## Recommendation

Retain the baseline and candidate as isolated. Request approval for a private shadow comparison only after:

1. assembling a sufficiently large historical cohort with exact point-in-time quotes;
2. separating training, validation and final periods;
3. validating candidate calibration and leakage controls;
4. measuring individual and whole-slip performance against the baseline;
5. reviewing operating cost and failure cases.

Do not enable the flag, publish candidate picks, or replace automatic Best Slips without owner approval.
