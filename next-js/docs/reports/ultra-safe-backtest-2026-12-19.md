# Ultra Safe offline backtest

**Keep Ultra Safe offline.** The daily fit won 332 of 337 selections. The shortest-price comparison won just as many. Every daily selection used the older Poisson model. The archive lacks enough prior Dixon–Coles observations to validate the current model.

This retrospective analysis reuses the week examined during the original review. It provides a reproducible comparison, with no new independent validation period. Neither the live engine nor its odds and publication policies changed.

## Results for December 12–18, 2026

The [official feed](../../src/server/matches/feed-result-filter.ts) had 1,216 wins from 1,469 settled v9 picks (82.78%). Seven pending and eleven void records were excluded. The original price replay matched 1,084 of the 1,469 settled fixtures (73.79%). Coverage below uses these 1,084 fixtures. Returns assume one unit per single pick, using the recorded best price for the exact outcome, with no execution costs.

| Policy | Wins / picks | Hit rate | Coverage | Mean odds | Net units | Return |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Official Best Pick, matched fixtures | 890 / 1,084 | 82.10% | 100% | 1.158 | −56.39 | −5.20% |
| Highest probability, any eligible price | 1,006 / 1,084 | 92.80% | 100% | 1.047 | −34.70 | −3.20% |
| Raw probability ≥95% | 649 / 679 | 95.58% | 62.64% | 1.025 | −13.98 | −2.06% |
| Ultra Safe, frozen fit | 341 / 349 | 97.71% | 32.20% | 1.019 | −1.56 | −0.45% |
| Ultra Safe, daily fit by model version | 332 / 337 | 98.52% | 31.09% | 1.020 | +1.54 | +0.46% |

On the **same 337 fixtures**, official picks won 289 (85.76%) and lost 6.47 units. Choosing the shortest price among eligible outcomes won 332 and gained 0.49 units. The daily fit gained 1.05 units over that price comparison. On December 13 alone it went 157/157 and gained 3.16 units. Excluding that day leaves a loss of 1.62 units across 180 picks. These returns do not establish a sustainable advantage.

| Model | Matched | Frozen fit | Daily fit |
| --- | ---: | ---: | ---: |
| Regularized Poisson | 905 | 304 / 309 | 332 / 337 |
| Regularized Dixon–Coles | 179 | 37 / 40 | No eligible fit |

The daily rule withheld 568 forecasts below 95% and 179 without an eligible fit. It covered 136 competitions. Its 95% Wilson interval was 96.57–99.36%, assuming independent binary outcomes. Shared competition and date effects, earlier exploration of the same week, missing quote replays and the model change limit that interpretation.

## Did the probabilities improve?

These figures use all highest-probability picks with a supported fit before applying the 95% threshold. Lower Brier and log loss are better.

| Fit | Outcomes | Observed | Raw → adjusted mean | Brier, raw → adjusted | Log loss, raw → adjusted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen | 1,084 | 92.80% | 94.94% → 93.58% | 0.06408 → 0.06453 | 0.24542 → 0.24377 |
| Daily, same version | 905 | 93.37% | 95.14% → 93.78% | 0.05862 → 0.05965 | 0.22688 → 0.22832 |

Both adjustments brought the average forecast closer to the observed rate. Daily calibration slightly worsened both individual probability scores. The high hit rate largely reflects which markets and fixtures were selected.

## Protocol and limitations

- The historical extract used one settled Official Best Pick per fixture, the accepted nightly decision or locked close decision, and the verified regulation result. The [historical offer reader](../../src/server/odds/odds-mysql-store.ts) used the original decision cutoff. The [v9 replay](../../src/domain/official-best-pick.ts) checked selection, probability, price, snapshot, bookmaker and support, eligible count, top probability and confidence. Of the 385 excluded fixtures, 13 lacked offers, 160 differed on the pick, probability or price, 190 differed on bookmaker or support, and 22 differed on remaining eligibility checks.
- The extract retained the outcome with the highest raw win probability across eligible prices, without the usual 1.10 preference or probability band. Price and bookmaker support broke probability ties. The shortest-price control used the lowest of the best exact offers, breaking ties by probability then support. Selection preceded grading. Both alternatives remain absent on failed replays.
- The frozen fit used 600 matched results from 864 settled v9 fixtures on December 5–10. December 11 was excluded as a separation day. The first test decision was December 11 at 22:45 UTC for a December 12 kickoff. Match days start at 03:00 Kampala time. The [logistic fit](../../scripts/lib/ultra-safe-calibration.mjs) estimates `logit(adjusted) = intercept + slope × logit(raw)`. The frozen coefficients were 1.096516 and 0.510603. This comparison transfers the older model's fit to both versions.
- The [daily replay](../../scripts/lib/ultra-safe-replay.mjs) refits within each exact model version before its first decision of each test day. It uses only matched training or earlier test-day results verified strictly before that decision. Both fits require at least 100 samples, five wins and five losses, and a finite increasing fit. Dixon–Coles had zero prior observations on December 17 and 36 on December 18.
- The anonymized input retains archive-local row IDs, competition codes, rounded kickoff leads and result verification clocks. It cannot independently reconstruct original fixture identity, offer receipts, result corrections or application times. Its fingerprint detects changes to the supplied extract. The underlying forecast and quote evidence was checked during extraction and is not reloaded by this command.

## Reproduction

Run from `next-js/` with the private archive in the ignored local directory. The command reads one file and prints aggregate JSON. No database, provider, scheduler or network connection is required.

```powershell
node --conditions=react-server scripts/ultra-safe-backtest.mjs --bundle .goal-hint/ultra-safe/replay-2026-12-19.json --hash d291cb15072a5d7f128cad6f80624382ec8d68006dc66f700673e559edff784b
node --conditions=react-server --test tests/intelligence-ultra-safe-*.test.mjs
```

The input follows the strict `ultra-safe-replay-v1` schema in the replay module. Its canonical [evidence fingerprint](../../src/server/evidence/evidence-input.ts) covers the split and rows. Each row must represent one distinct settled fixture with decision and verification times in epoch milliseconds, a match date, rounded lead minutes, competition and exact model version. Each pick contains the market and selection identity, raw probability, canonical decimal odds string and binary result. A null replay retains the official record only.

Before considering a release, fix the rule in advance and test it on new weeks with original fixture IDs, sealed offers and result availability receipts. Review at least 1,000 independently settled selections for the intended model, coverage, lower confidence bound, calibration and returns against both controls. Deployment requires separate approval.
