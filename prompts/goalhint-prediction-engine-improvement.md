# Goal Hint — Cross-Market Prediction Engine Improvement

- **Document:** Implementation brief for the coding agent
- **Date:** 15 December 2026
- **Project:** Goal Hint (`goalhint.com`)
- **Status:** Implement and evaluate an isolated candidate; **do not switch production predictions without explicit approval**.

## 1. Mission and intended outcome

Improve Goal Hint's prediction **selection** so that, for each football fixture, the system evaluates the relationships among supported betting markets and chooses a well-supported outcome with an attractive balance of:

- **Reliability:** a defensible, appropriately calibrated chance of success.
- **Price:** an eligible, verified bookmaker quote for the exact outcome.
- **Value:** a favourable risk-adjusted comparison between estimated probability and offered odds.
- **Slip quality:** fewer fixtures per accumulator, wherever the evidence supports this, without forcing risky outcomes merely to achieve a larger total price.

**Example of the problem:** Under 5.5 goals may have a very high model probability but tiny odds; Over 1.5, Over 2.5, Both Teams to Score, Home Win, or a combined Home Win + Over 1.5 outcome may have lower—but still worthwhile—probabilities and better prices. The improved selector must compare these alternatives intelligently, rather than automatically accepting the highest-probability outcome.

Do **not** interpret the objective as “increase odds at all costs”, promise a particular win rate, or select a market for which the model has no qualified probability or the bookmaker has no verified exact offer.

## 2. Working rules and boundaries

1. **Read the repository and verify current behaviour before editing.** The supplied `implementation-docs/` folder is a guide, not proof that every described feature is present in the current checkout.
2. **Preserve production by default.** Existing live forecasts, official Best Picks, published slips, immutable prediction revisions, cutoff locks, odds snapshots, results, grades, performance reporting, API contracts and user-visible interfaces must continue to function unchanged unless explicitly approved.
3. **Reuse existing components.** Avoid a parallel scoring/settlement engine, unnecessary migrations, duplicate providers or additional paid API requests where the current system suffices.
4. **Keep the current engine and policy available as baseline and fallback.** The new strategy is a versioned selector layered on existing score forecasts first; only propose replacing or recalibrating the statistical goal model when independent evidence supports it.
5. **No fabricated odds, probabilities, history or test outcomes.** Report missing evidence and abstain instead.
6. **No automatic production promotion.** Build, test and present a promotion recommendation. Enable a new live strategy only after explicit owner approval.

## 3. Grounding: inspect these documented areas

Start with the files below where they exist; find their actual equivalents if paths have changed:

- `implementation-docs/prediction-engine.md`, `markets-and-display.md`, `odds-and-market-updates.md`, `automatic-slips.md`, `slip-builder.md`, `fixtures-and-live-data.md`, and relevant rollout documentation.
- `next-js/src/server/intelligence/local-goals-model.ts`, `local-goals-fit.ts`, `live-local-engine.ts`.
- `next-js/src/domain/score-distribution-markets.ts`, `market-registry.ts`, `goal-market-definitions.ts`, `market-settlement.ts`, `official-best-pick.ts`, `local-featured-decision.ts`.
- `next-js/src/server/predictions/forecast-market-evaluator.ts`, `forecast-decision.ts`, `publication-service.ts`, `cutoff-service.ts` (or verified equivalents).
- `next-js/src/server/matches/official-best-pick-store.ts` and `next-js/src/server/slips/` generation/publication components.
- The private historical evaluation and replay services, odds/quote readers, settlement tests, and the actual deployment configuration.

The uploaded documentation describes:

- A **Local Engine-first** pipeline with a regularised Poisson goal model, score distribution, market forecasts and a separately ranked official Best Pick.
- **62 outcomes across 26 market definitions** in the documented new scheduled forecast scope: 1X2, double chance, BTTS, match/home/away goal totals, and Result/Double Chance with Total Goals 2.5. Other registered or historical markets are **not automatically available for live prediction or pricing**.
- A broader retained historical market catalogue; conditional extended outcomes; exact quote validation and immutable publication/settlement records.
- An automatic Best Slips process relying on accepted **official Best Picks**; the personal Slip Builder can use eligible alternative outcomes, including some Result + Total Goals 2.5 selections when exact quotations are verified.
- Existing private forecast evaluation, historical replay and model qualification infrastructure.

**First deliver a verified implementation inventory** identifying: registered market; active forecast support; whether an exact probability is computed; price mapping/availability; supported settlement; eligibility in Matches, personal Builder, official Best Picks and automatic slips; and any gaps between source and documentation. In particular, verify whether Home Win + Over 1.5 (and other alternative lines) can be represented, priced and graded **before** proposing it for live selection.

## 4. Design: one coherent cross-market candidate evaluator

For every eligible pre-match fixture:

1. Read its **pinned, point-in-time** evidence and the qualified score distribution from the existing engine; honour fixture lifecycle, competition, sample-size, model and cutoff guards.
2. Generate a **candidate pool** of only supported outcomes with defensible probabilities and correct settlement semantics. Include the documented match result, double chance, BTTS, match/team goal totals, and combined outcomes **where their model, exact quote and settlement are supported**.
3. Calculate related market events consistently from the **same** joint scoreline distribution. For example:
   - `P(1X) = P(1) + P(X)`; `P(X2) = P(X) + P(2)`; `P(12) = P(1) + P(2)`.
   - `P(Home Win AND Over 1.5)` is the sum of scoreline probabilities satisfying **both** predicates; do not multiply `P(Home Win)` by `P(Over 1.5)`.
   - `P(BTTS Yes)` requires both teams to score at least once; total goals above 1.5 does **not** imply BTTS.
   - Use the home and away scoring distribution to distinguish a one-team-driven total from an outcome in which both teams score.
4. Confirm that exclusive outcome groups are coherent; preserve valid tail mass and uncertainty. When uncertainty, unsupported model coverage, a stale estimate, or an unqualified combination makes a candidate unreliable, mark it unavailable or abstain.
5. For each candidate, join **only the exact permitted bookmaker offer** (fixture occurrence/kickoff, market, line, side, outcome, provider identity, quote observation time, rights and freshness). No nearby-line substitutions, implied prices presented as offers, or retrospective use of future odds.
6. Compute relevant ranking features such as calibrated event probability, evidence confidence, sample sufficiency, fair decimal odds (`1 / probability` for a simple all-or-nothing event), expected unit-stake return (`p * d - 1` for that event), model uncertainty and price-quality checks. Use **payout distributions** rather than this simple formula for markets with pushes, half-wins, half-losses or other nonbinary settlement.
7. Rank alternatives with an **explicit, documented strategy** balancing reliability and risk-adjusted expected value. A high-probability low-odds outcome must not automatically outrank every moderately high-probability, better-priced outcome. Likewise, apparent positive value from unreliable probabilities must not automatically qualify.
8. Use configurable, **tested** minimum probability, evidence confidence, uncertainty and value criteria rather than adopting a permanent 65% or any arbitrary threshold without evaluation. Allow **no pick** when none qualifies.
9. Produce transparent selection diagnostics: preferred outcome, competing eligible alternatives, probabilities, exact prices, confidence, value calculation, exclusions and the reason for choosing or abstaining. Keep diagnostics private unless approved for publication.

Separate the **forecast probabilities** from the **market-selection policy**. Bookmaker odds may help choose among predicted events, but must not silently alter the statistical goal forecast or train the model on future prices.

## 5. Combined and newly considered markets

Assess combinations including Match Result + Over/Under 1.5, 2.5, and any other supported lines, and Double Chance + totals. **Do not enable a combination merely because its mathematical probability can be calculated.** Verify:

- A canonical registered market identity and exact outcome/line/period.
- A qualified joint-event probability from the model.
- An actual supported bookmaker market mapping, usable offer and quote rights.
- Exact, tested settlement rules, including void/push cases where applicable.
- No mismatch between provider wording and internal event meaning.

Prioritise existing, well-supported markets over adding new market definitions. Propose extensions separately if they require fresh provider coverage or storage changes.

## 6. Improve automatic slip construction without altering existing publications

Create a **candidate** automatic slip strategy that can select a qualifying alternative outcome for a fixture rather than being restricted to that fixture's single existing official Best Pick. In the first experiment:

- Use **one selected outcome per fixture per slip**; avoid conflicting or duplicated legs from the same match.
- Prefer **two, three or four distinct fixtures** per slip, but do not fabricate or force a slip when too few qualify.
- Use exact permissible prices and show realistic total combined odds; do not distort published bands or silently change existing archive behaviour.
- Evaluate estimated slip success conservatively. Do **not** assume probabilities are independent merely because fixtures differ; identify obvious cross-fixture dependence, shared evidence, kickoff or competition effects, and limitations in any joint estimate.
- Optimise for a justified trade-off among expected return, estimated success probability, leg count and odds. Don't optimise solely for the largest total price.
- Keep existing automatic slip publication, scheduled batches, fixture reservation, cutoff, 30-minute kickoff lead where applicable, sealed odds, idempotency and settlement untouched while in experiment mode.

## 7. Historical simulation: use real finished Goal Hint fixtures

Reuse the repository's private replay/evaluation framework where feasible. Build a **repeatable, strictly point-in-time** comparison:

1. Select a historical cohort of verified completed matches with suitable pre-kickoff evidence. Prefer several hundred or more across leagues and dates; begin with a smaller smoke-test cohort if necessary.
2. Define a consistent historical **decision timestamp before kickoff** for each match. Use only observations that had actually been acquired/applied by that timestamp, not merely dated earlier in the provider record. Exclude the final score, future fixtures, post-match statistics, later lineup/injury reports and later odds.
3. Run or reconstruct the **existing** selection policy using its authentic applicable version and original available evidence; use immutable saved original predictions where they provide a more faithful baseline.
4. Run the **new** candidate selector on the same eligible match cohort and same decision-time information.
5. Record original and proposed pick, event probability, confidence, exact observed bookmaker quote and its timestamp, any abstention and all model/configuration/version identifiers.
6. Grade picks against **subsequently verified** results using the actual market settlement rules. Build comparative candidate slips only from genuinely contemporaneous eligible fixtures and prices, respecting their kickoff times and fixture uniqueness.
7. Keep training/tuning, validation/calibration and final evaluation blocks **chronologically separated**. Never tune thresholds on the held-out period then describe the same period as independent evidence.
8. When past quote or point-in-time input evidence is missing, **exclude that price-dependent comparison and label the coverage gap**. Do not substitute present-day prices or pretend to know return on stake.
9. Store results in private, nonproduction reports/tables/artifacts with no mutation to the accepted archive.

Do not report a candidate as better merely because it selected higher odds. Show the change in **accuracy, coverage, risk and realised settled performance**.

## 8. Required results and acceptance analysis

Produce a side-by-side evaluation table for baseline and candidate, with counts, periods and exact cohort definitions:

| Measure | Current policy | Candidate policy |
| --- | --- | --- |
| Eligible fixtures / evaluated fixtures | | |
| Qualifying selections / abstentions | | |
| Individual pick win, loss, push/void rates | | |
| Mean/median quoted odds and odds distribution | | |
| Mean/median model probability and calibration by bins | | |
| Brier/log loss where applicable | | |
| Expected value and estimated uncertainty | | |
| Realised net return per unit stake / ROI **where point-in-time prices exist** | | |
| 2-, 3- and 4-leg slip counts, hit rates and prices | | |
| Slip returns, coverage, variance and losing streaks | | |
| Performance by league, market and time period | | |
| Runtime, database load and incremental API usage | | |

Also report: whether improvements persist on independent later-period matches; how much success rate is surrendered for larger odds; the sensitivity to ranking thresholds; uncertainty intervals where feasible; and concrete failure examples. A potentially promising candidate can still be rejected if calibration, coverage, safety or operating cost deteriorates substantially.

Use reasonable automated tests for market event arithmetic, double chance identities, team-goals/BTTS distinctions, exact combined markets, tail mass, prices/clock eligibility, abstention, settlement, feature-switch fallback, snapshots, replay leakage and slip fixture uniqueness. Run the existing repository's relevant test suite and report actual pass/fail results rather than inventing them.

## 9. Deployment strategy — additive, reversible and owner-controlled

**Never blindly override the existing engine.**

- **Stage A — Offline:** New selector and test reports only; production uses the existing official policy exclusively.
- **Stage B — Shadow:** With explicit approval, the candidate may run alongside the existing engine on eligible live input, but **must not** change published forecasts, Best Picks, user-visible recommendations, slips, performance, settlement, payments, subscriptions or API response contracts. Monitor accuracy when results settle, price availability, runtime and any operational effect. Keep shadow records private.
- **Stage C — Controlled pilot:** Only after review and explicit approval, activate a feature-gated small cohort or carefully limited scope with a verifiable rollback. Define beforehand whether pilot outcomes are visible, how attribution is versioned and how historical records remain sealed.
- **Stage D — Wider production:** Only if independent evidence and owner approval support promotion. Retain the old strategy as an instantly selectable fallback. Never rewrite already-published or locked picks and prices.

Design a default-off configuration/feature flag for the candidate strategy. **Propose flag names if absent; do not pretend they already exist.** Prevent double publishing, duplicated slip generation or cross-version grading. Include rollback steps, monitoring alerts and safe handling of interrupted jobs. Avoid unapproved production database migrations or schema changes.

## 10. Handoff and approval checkpoints

**Implement the experimental selector and offline evaluation now; keep production unchanged.** Return these deliverables:

1. **Verified current-state audit:** exact modules/files, registry inventory, market availability, price mappings, publication/settlement invariants and significant mismatches with the documentation.
2. **Technical design:** candidate pool, cross-market probability rules, ranking formula/criteria, confidence/abstention, bookmaker verification, short-slip selection, flag/rollback architecture.
3. **Implementation report:** files changed, tests added/run, any database changes, impact on cost/performance, and which parts are simulated versus integrated.
4. **Historical comparison:** dataset, dates, counts, leakage controls, actual picks/results, accuracy, odds, returns where defensible, uncertainty and failure cases.
5. **Recommendation:** retain baseline, refine candidate or request approval for shadow evaluation; explain why.

**Stop for owner approval before enabling any user-facing behaviour or replacing the existing production official-pick/automatic-slip policy.** Where necessary data or permissions are unavailable, finish all independently possible implementation and analysis, clearly list the blocker and provide a reproducible next step. Do not fabricate completed evaluations.

**Success criterion:** an evidence-backed and reversible improvement in the *reliability-versus-odds trade-off* that makes shorter, better-constructed slips possible—not simply a higher advertised probability, bigger number on a slip, or an unverified claim of profitability.
