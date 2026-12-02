# GoalHint — Complete Market Predictions & Intelligent Best-Pick Selection

**Implementation prompt for the coding agent**  
**Date:** 2 December 2026  
**Scope:** Existing GoalHint application, prediction engine, market mapping, data persistence, Matches page, Match Details, search and filters, Slip Builder, automatically generated slips, and performance statistics.

## Mission

Audit and improve the existing application **without unnecessarily redesigning its interface or disrupting existing functionality**. For every supported football fixture, the engine must estimate and persist a probability for **every supported market/pick**, independent of bookmaker odds. It must then choose and permanently record **one official best pick per fixture**, when a suitable bookmaker price is available. Users must retain access to **all** predictions through Match Details, custom search/filtering, and the custom Slip Builder; the app's default predictions and automatically generated slips must use official best picks.

Do **not** interpret “predict everything” as “claim certainty.” A 70% probability is a calibrated estimate, not a guaranteed 70% success rate for a single match. Never manufacture data, probabilities, or odds when a calculation is not defensible; expose a clear unavailable/degraded-data state instead of silently omitting an expected pick.

## 1. Inspect the existing project before editing

1. Map the current fixture imports, football provider client, market/pick definitions, prediction models/formulas, database schema, workers, caching, API quotas, search and filters, Match Details, default Matches recommendations, automated slip generation, custom Slip Builder, settlement, and performance cards.
2. Reuse the application's actual framework, ORM, database, worker/queue conventions, and design components. **Do not assume a specific ORM or introduce a new stack.**
3. Keep existing market display conventions: descriptive market names on the Matches screen; short **pick** labels inside slip cards (for example `1`, `X`, `2`, `1X`, `X2`, `12`, `O 2.5`, `U 2.5`, and `Yes`/`No` for Both Teams to Score). Keep the existing wording in the filters unless a technical correction is essential.
4. Prepare a compact gap analysis before changes. Implement against the existing interfaces with migrations, compatibility handling, and tests. Do not break historical records or previously generated slips.

## 2. Establish one canonical, exhaustive pick catalogue

Use the existing market catalogue as the source of truth and enumerate **every pick defined by GoalHint**, not merely the picks returned by the odds API or selected as recommendations. At minimum, support:

| Market | Picks that must be estimated |
|---|---|
| Match Results | `1` (home win), `X` (draw), `2` (away win) |
| Double Chance | `1X` (home/draw), `X2` (draw/away), `12` (home/away) |
| Match Goals | Over and Under each supported threshold, at least `0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5` |
| Both Teams to Score | `Yes`, `No` |
| Home Team Goals | Over and Under each supported threshold, at least `0.5` through `6.5` in 1-goal steps |
| Away Team Goals | Over and Under each supported threshold, at least `0.5` through `6.5` in 1-goal steps |

Add any other supported market/pick already present in the application and any additional valid thresholds defined in its configuration. Do not assume every bookmaker offers each threshold. Keep stable canonical identifiers (`marketKey`, `pickKey`, `line`, `side`, `period`) separate from human-readable display labels and provider-specific bet names/IDs. Confirm whether a market is **full-time regular-time** or includes extra time/penalties; never combine inconsistent settlement definitions.

For each upcoming fixture, generate all canonical pick records. No pick is erased just because it has no odds, fails the default confidence/odds criteria, or is not chosen as the official recommendation.

## 3. Generate coherent probabilities before looking at prices

1. Use a **shared pre-match scoreline probability distribution** as the core for markets based on full-time goals and match results. Start with an appropriate statistically supported goal model (e.g., Poisson with team-specific attack/defence strength, home advantage and time weighting); assess Dixon–Coles, bivariate Poisson, overdispersion or a validated ensemble if historical data supports them. Do not adopt complex models without proving better out-of-sample performance.
2. Derive `1/X/2`, Double Chance, Match Goals Over/Under, Both Teams to Score Yes/No, Home Team Goals Over/Under, and Away Team Goals Over/Under from **the same coherent distribution**, rather than unrelated formulas for each label. Handle the high-score probability tail correctly for 5.5/6.5 lines.
3. Integrate relevant **pre-kickoff** information when available: recent form, opponent strength, home/away splits, quality of past opponents, goals for/against, head-to-head data, competition and league strength, rest/schedule, injuries/suspensions, expected/confirmed lineups, player availability and role/playing time, and coaching changes where defensible.
4. For national teams or mixed-league squads, evaluate actual player quality, national-team role and minutes, club performance and league strength **without assuming that playing for a strong club automatically makes a player strong**. Respect transfer, squad and lineup dates.
5. Treat opponent triangulation (`A` vs `C` and `B` vs `C`) as a **weak, sample-size-sensitive feature**, not a transitive law that `A` must beat `B`. Adjust for venue, match recency, opponent quality and competition; avoid double-counting the same matches.
6. Give recent, relevant observations more weight while shrinking tiny samples toward league/team baselines. Use robust missing-data fallbacks and lower confidence when important inputs are absent. Never use post-kickoff events or match outcomes to form a pre-match prediction.
7. The API-Football `/predictions` endpoint may be a comparison/secondary signal, **not** the exhaustive probability engine: it does not supply a calibrated probability for every GoalHint pick. **Do not use bookmaker odds as the direct source of the independent model probability.** Keep market-implied probabilities separately for validation or value analysis.
8. Recalibrate model outputs on time-separated historical data (e.g. rolling or holdout calibration, isotonic or Platt-type methods if justified). Preserve coherent relationships after calibration and record model/calibration versions. Display honest rounding; no implied guarantee of exactness.

### Probability invariants (automated tests)

- `P(1) + P(X) + P(2) = 1`, within numerical tolerance.
- `P(1X) = P(1) + P(X)`, `P(X2) = P(X) + P(2)`, `P(12) = P(1) + P(2)`.
- `P(BTTS Yes) + P(BTTS No) = 1`.
- For any threshold `t`, `P(Over t) + P(Under t) = 1`, under the same settlement scope, including for home/away goals.
- Higher Over lines must not be *more* likely than lower Over lines; higher Under lines must not be *less* likely than lower Under lines.
- `P(BTTS Yes) <= P(Match Goals Over 1.5)`.
- Probabilities are finite and in `[0,1]`; probability mass across goal scores is normalized to 1 and handles the tail.
- When a model cannot produce a valid probability, mark the specific prediction `UNAVAILABLE` with a reason and retry/fallback policy; **never silently save null as if it were a completed prediction, and never invent an apparently precise value**.

## 4. Separate probability, confidence, statistical score, odds and status

Every `(fixture, market, pick, predictionVersion)` must have the following concepts:

- **Probability:** numeric estimate, e.g. `0.64` means 64% estimated likelihood of this outcome.
- **Confidence / evidence quality:** separate reliability or evidence score, preferably `0–100`, based on input completeness, freshness, relevant sample sizes, coverage, model validation/calibration and uncertainty. **Confidence is not another name for probability.** State how it is calculated and test it; do not assign arbitrary percentages.
- **Raw/model score (if used):** internal uncalibrated score or expected-goals inputs, clearly labelled; not confused with final probability or actual match score.
- **Bookmaker odds:** optional, associated with source bookmaker, market/pick mapping, received/updated timestamp, pre-match/live type, validation and selection status. Do not create a fictional price.
- **Prediction result:** pending, won, lost, void/push, postponed, cancelled, abandoned or unresolved, according to the actual market settlement rules.
- **Best-pick flag/reference:** whether this specific pick was the official pre-match selection; **the flag does not delete or suppress other picks**.

For probability-based search, use inclusive thresholds: a pick at exactly 60% qualifies for a 60% minimum filter, but not for 70%.

## 5. Fetch and map bookmaker prices safely

1. Use the documented pre-match `/odds` endpoint and `/odds/bets`, `/odds/bookmakers`, `/odds/mapping` as appropriate. Support pagination; normalise provider market names/lines/picks to stable internal IDs and avoid false matches (`Over 2.5` cannot be attached to `Over 1.5`; `1X` cannot be confused with `12`). Preserve bookmaker-specific quotes.
2. API-Football documents pre-match odds typically available **1–14 days before kickoff** and retained for only about **7 days**; update interval is approximately **3 hours**. Cache and capture **timestamped snapshots** before they disappear. Actual coverage varies by league, fixture, season and bookmaker.
3. Treat `/odds/live` and `/odds/live/bets` as a distinct system; their bet IDs are **not interchangeable** with pre-match bet IDs. Do not use live prices in the pre-match official best-pick ranking unless the product explicitly designs a separate live mode. In-play odds have **no provider-side history**.
4. Validate decimal prices: `decimalOdds > 1.0`, finite, positive, correctly mapped, genuinely available, before kickoff, and within a configurable freshness window. `0.01` is **not** a valid decimal payout odd. Reject placeholder, malformed, stale, suspended/blocked, or logically inconsistent quotes. A fixture can have a prediction with **no** eligible price.
5. If multiple bookmakers quote the same pick, retain source quotes, choose the best *currently valid* offered odds for display/ranking (with a deterministic tie rule), and optionally record a robust market-consensus/implied probability **separately** from the model probability. Account for bookmaker margin when making fair-probability comparisons.
6. Never assume prices will be obtainable retrospectively. All external requests must respect quota/rate limits, batching, backoff, deduplication, caching and observable failure handling.

## 6. Select the official best pick intelligently

**All predictions must already exist before best-pick selection.** For each fixture:

1. **Eligibility:** consider only picks with correctly mapped, valid, currently available **pre-match decimal odds** and a usable model prediction. Apply a **configurable** minimum price (if the business requires one) and minimum evidence-quality threshold; do not hardcode an unexplained minimum. Keep excluded picks stored and queryable.
2. **Primary ranking:** highest **calibrated probability of winning**, subject to a reliable confidence/evidence-quality floor. Never prefer a much less likely outcome solely because it offers higher odds.
3. **Second ranking:** higher **confidence/evidence quality** when estimated probabilities are close, using a documented configurable probability tie tolerance (for example, within 1 percentage point). If the lower-confidence candidate's model is untrustworthy, reject it rather than letting its optimistic probability win.
4. **Third ranking:** among candidates comparable in probability and confidence, prefer higher **valid offered odds**. Assess value with `expectedValue = p * decimalOdds - 1` as useful supporting information, not a substitute for the user's probability-first rule.
5. **Further checks/tie-breakers:** market-specific historical calibration and performance from genuinely comparable past data; sample size; stability of the price; opposing-model disagreement; recency/lineup completeness; deterministic final tie-break. Do not add head-to-head/triangulation twice if already accounted for in model features.
6. **Choose a single official best pick per fixture**, or record `NO_ELIGIBLE_BEST_PICK` with an explicit reason. Do not invent odds or manufacture an official recommendation to fill a card. Guard against trivial extremely high-probability picks with unusable odds through a transparent configured odds policy, not opaque score manipulation.

**Concrete expected behavior:** If `Match Goals Over 1.5` is both *more probable* and has *higher valid odds* than `BTTS Yes`, choose `Over 1.5`. If a higher-odds candidate has materially lower estimated win probability, **do not** promote it simply for paying more. Expose a breakdown of the selected winner's probability, confidence, price, evidence and selection reason to administrators for audit.

### Selection stability and audit

- Store an immutable **official selection snapshot** (`fixtureId`, `predictionId`, `modelVersion`, selected probability, confidence, bookmaker, odds, `selectedAt`, selection algorithm version, and reason). Use a unique database constraint/index guaranteeing at most **one official selection per fixture for the relevant pre-match product/selection version**.
- Specify a clear pre-kickoff **freeze/cutoff**. Until cutoff, revised forecasts/prices may update a *current* recommendation via explicit audited revisions; after kickoff/freeze, **do not overwrite its historical selection, probability or quoted price**. For official performance, use the frozen pick; never look ahead.
- Historical picks may be settled later, but outcome settlement must never silently change which pick had been officially selected.

## 7. Database and processing design

Implement or adapt entities to the existing schema, roughly:

- `MarketDefinition` and `PickDefinition` (stable canonical IDs, settlement scope, valid lines).
- `FixturePredictionRun` (fixture, generation timestamp, input cutoff, data-coverage details, model/calibration version, run/status).
- `FixturePickPrediction` (fixture, market/pick, line, version, probability, confidence, optional raw score, eligibility/data-quality flags, explanation, prediction/settlement state).
- `BookmakerOddsSnapshot` (provider fixture ID, bookmaker ID, canonical pick, decimal odds, bookmaker timestamp/retrieval time, eligibility and live/pre-match mode).
- `OfficialBestPickSelection` (fixture, selected prediction and fixed audit snapshot, freeze state, reasons; unique/current constraints).
- `PickSettlement` or compatible existing settlement tracking (result, final score, settled time, rule/version and audit information).

Make runs idempotent, transactional where appropriate, resumable and safe under concurrent workers. Unique keys should prevent duplicated fixtures/picks/selections. Preserve historic prediction and quote versions, especially for resolved fixtures. Use background tasks/queues only where justified; avoid refetching the API from UI renders. Refresh data at sensible source-specific intervals with quota budgeting and failure retry policies.

## 8. Consumer behavior (do not mix these use cases)

**A. Matches page — default view:** Show GoalHint's **official best pick**, its probability, confidence and eligible odds where available. If there is no eligible official selection, show a clear unavailable state and allow users to open all predictions. Keep current layout conventions.

**B. Match Details:** Show **every market and every predicted pick** for the fixture, including calibrated probability, confidence, available bookmaker odds or `Odds unavailable`, selected official best-pick indicator, and `Pending/Won/Lost/Void` settlement state. Provide clear differentiation between *an outcome that won* and *the pick GoalHint officially selected*. Allow users to inspect historic fixture details.

**C. Matches search and advanced filters:** Search the full persisted prediction dataset, **not just official best picks**. Filtering by a market, exact pick, minimum probability, confidence and other existing filters returns any fixture with a matching prediction. Example: a fixture's `Over 2.5 = 60%` is included for `>=60%` and excluded for `>=70%`. Missing odds should not remove matches unless an `odds required` filter is explicitly applied.

**D. Custom Slip Builder:** Use *all* persisted predictions according to the **user's selected markets, picks, probability thresholds and other constraints**; do not restrict it to official best picks. Respect the existing maximum-slip count and minimum/maximum matches-per-slip settings. For a priced/bettable slip, require valid odds for each chosen leg; otherwise clearly mark the leg as unpriced/non-bettable and exclude it from priced-slip calculations or explain why the requested slip cannot be completed. Do not silently replace the requested pick with the official default.

**E. Automatically generated/default slips:** By default draw from frozen/current **official best picks** only, with odds and configured filters. Avoid multiple outcomes from one fixture in a single slip and do not naively multiply dependent event probabilities; flag or model cross-fixture dependencies where material. Preserve the app's sorting/prioritisation rules and existing access controls.

**F. Official performance cards:** Calculate the app's **official** predictions, win/loss rate, settled count and other official KPIs **only using the frozen official best picks**. Exclude pending/void/cancelled outcomes from win-rate denominators under clearly documented rules. Prevent double counting revisions. Optionally offer separate clearly labelled research analytics for *all* market picks, but never merge them into the official scorecard.

## 9. Measurement, realism and validation

- Establish a reproducible **time-based historical backtest** and compare the existing engine against the revised engine. Include leagues/competitions and home/away splits where sufficient sample sizes permit. Avoid training/test leakage, post-kickoff lineups, and prices observed after selection.
- Measure **Brier score, log loss and calibration** for match-result and pick-level probabilities, reliability by probability bins, sample sizes, and performance by market/threshold/league/odds band. Measure confidence score usefulness by comparing data quality with actual out-of-sample error.
- Examine extreme predictions, missing-data fixtures, zero-odds fixtures, newly promoted teams, international fixtures, sparse leagues, abandoned matches, void settlement and unavailable lineups.
- Track **best-pick hit rate, mean predicted probability, average quoted odds, realised outcome, and calibrated expected value** separately. An impressive hit rate or high average odds alone does not validate a prediction model or prove profit.
- Require monotonicity and probability-invariant tests, idempotence/concurrency tests, API mapping/pagination tests, source downtime/quota tests, frozen-snapshot tests, filtering boundary tests, settlement tests and UI regression tests.
- If historical data is insufficient for a claimed improvement, explicitly report uncertainty; do not represent an untested change as increased accuracy.

## 10. Deliverables and acceptance criteria

1. Brief audit: current architecture, defects/gaps, data limitations and proposed changes.
2. Working, tested code and any database migrations/backfill strategy, with no unnecessary redesign.
3. Complete canonical market/pick enumeration; odds-independent per-pick predictions and confidence/evidence scores.
4. Robust API-Football normalization and saved bookmaker quote history.
5. Exactly one **audited, frozen official best pick when eligible**, while all other picks remain accessible and settleable.
6. Updated default Matches, detailed all-picks view, full-universe search/custom Slip Builder, default official-best automated slips, and best-pick-only official performance cards.
7. An automated test report, historical calibration/backtest comparison, quota/latency impact, known data gaps and limitations.
8. Explain any existing assumptions or requirements that cannot be implemented from currently available provider data; **do not claim implementation or accuracy without evidence**.

### Required acceptance examples

- For a single fixture, verify records exist for **all configured** Match Results, Double Chance, Both Teams to Score, Match Goals, Home Team Goals and Away Team Goals picks, even without odds.
- A fixture with `Over 2.5 = 0.60` must appear in `Over 2.5 / minimum probability 60%` but not `Over 2.5 / minimum 70%`.
- Two eligible picks: `Over 1.5` has higher probability **and** higher odds than `BTTS Yes` → select `Over 1.5`; preserve `BTTS Yes` as a prediction.
- A high-probability pick **without odds** remains visible/searchable but is not an official best pick, nor a priced custom-slip leg.
- A fixture's details show official selection, all other outcomes and their separate won/lost/void statuses after settlement.
- Official performance cards count **one frozen best-pick result per eligible settled fixture**, never all predicted picks and never a hindsight replacement.
- Run probability coherence checks, including `BTTS Yes <= Over 1.5`, complementary Under/Over totals and monotonic goal thresholds.

## API-Football documentation — verify against live provider responses before coding

- Official API-Football v3 reference: https://www.api-football.com/documentation-v3
- Official vendor walkthrough (13 March 2026): https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide
- Relevant routes to inspect: `/fixtures`, `/fixtures/headtohead`, `/teams/statistics`, `/standings`, `/players`, `/players/squads`, `/injuries`, `/fixtures/lineups`, `/fixtures/players`, `/predictions`, `/leagues` (seasonal `coverage`), `/odds`, `/odds/mapping`, `/odds/bets`, `/odds/bookmakers`; `/odds/live` only if a distinct in-play feature is explicitly requested.

**API-specific cautions checked against the official reference:** `/predictions` is a provider-produced, partial fixture forecast, not exhaustive probabilities for all GoalHint picks, and the provider says bookmaker odds are not used for its predictions. The pre-match `/odds` feed has a limited coverage/window and about a seven-day retained history; its bet IDs differ from live odds IDs. `/leagues` coverage flags do not guarantee every individual fixture has data, and pre-match lineups may be unavailable until shortly before kickoff or even after the match in some competitions. **Confirm the subscribed plan, actual coverage, returned payloads and refresh limits before implementation.**

**Primary instruction:** Be accurate, reproducible and auditable. Build the complete prediction universe **first**, select the official best pick **second**, and keep default recommendations separate from user-directed exploration.
