# Retrospective Dixon–Coles backtest

Ranking by the highest estimated win probability improved from **79.44% to 92.74%** on fixtures whose original training history could be reproduced. The daily Ultra Safe filter won **55 of 57** exact replays, with a 95% Wilson interval of **88.08%–99.03%**. Choosing the shortest available odds on the same fixtures also won 55 of 57. The evidence supports changing how Best Picks are ranked. Ultra Safe needs prospective validation before it can support a win-rate claim.

## Results for December 12–18, 2026

The replay placed one single pick per eligible fixture using the best verified pre-match quote for the selected outcome. Returns use one unit per pick and exclude execution costs. Selection and fit precede grading.

| Policy or control | Exact history, wins / picks | Win rate | Return | Including reconstructed history, wins / picks | Win rate | Return |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recorded official pick | 197 / 248 | 79.44% | −8.11% | 678 / 814 | 83.29% | −3.70% |
| Refit Dixon–Coles with v9 ranking | 193 / 248 | 77.82% | −9.90% | 675 / 814 | 82.92% | −4.10% |
| Refit Dixon–Coles, highest probability | 230 / 248 | 92.74% | −2.46% | 768 / 814 | 94.35% | −1.56% |
| Refit independent Poisson, highest probability | 229 / 248 | 92.34% | −2.89% | 768 / 814 | 94.35% | −1.49% |
| Shortest eligible price | 231 / 248 | 93.15% | −3.00% | 772 / 814 | 94.84% | −2.03% |
| Highest probability with raw estimate ≥95% | 127 / 135 | 94.07% | −3.89% | 490 / 507 | 96.65% | −0.94% |
| Ultra Safe, daily calibration ≥95% | 55 / 57 | 96.49% | −2.02% | 310 / 318 | 97.48% | −0.31% |
| Shortest price on the same Ultra Safe fixtures | 55 / 57 | 96.49% | −2.21% | 310 / 318 | 97.48% | −0.81% |

Daily Ultra Safe covered 23.0% of exact and 39.1% of inclusive test fixtures. Average prices were 1.016 and 1.023 respectively. The inclusive run's 95% Wilson interval was 95.12%–98.72% under independent outcomes. December 13 supplied 181 of 318 selections and 2.15 net units. The other dates returned −3.13 units from 137 selections.

Calibration on the same 182 exact fixtures with a daily fit moved Brier score from 0.06278 to 0.06175 and log loss from 0.24170 to 0.23847. In the inclusive cohort, calibration moved Brier score from 0.05115 to 0.05196 and log loss from 0.19567 to 0.20070 across 610 fixtures. Lower scores are better.

Applying the Dixon–Coles adjustment to extensions changed the highest-probability selection on 2 of 248 exact fixtures, adding one win and 1.02 units. This comparison uses the same fitted Dixon–Coles core markets in both runs. Among just the 116 exact forecasts originally scored with Dixon–Coles, the recorded pick won 97, the highest-probability pick and shortest price each won 107, and the raw 95% filter won 53 of 56.

## Evidence and coverage

- Across December 2–18, the source included 3,163 settled official decisions. The original selection, best price, qualification fields and quote source could be reproduced on 2,206 fixtures with sealed pre-match quotes and verified regulation results. The remaining 957 were excluded. A further 489 fixtures lacked an exported training snapshot, and 776 had less than 90% of the original training row count. The test window had 1,470 original settled fixtures, 1,085 with reproducible quotes, and 814 eligible for the sensitivity analysis.
- Each refit uses only verified training results available by the fixture's original forecast cutoff. The exact group of 248 test fixtures matched the stored training fingerprint and goal rates. It included 116 forecasts originally scored with Dixon–Coles, whose fitted artifact fingerprint also matched. Earlier forecasts used Poisson and were refitted with Dixon–Coles. The 566 additional fixtures in the inclusive group retained at least 90% of the original training row count, with differing training fingerprints. Changes to stored results and the rolling history window limit historical recovery. These reconstructions estimate sensitivity to incomplete evidence.
- Candidate estimates also needed an outright win probability of 50% or higher, enough existing sample support, and an exact verified price at the original decision time. Confidence is sample support. The highest-probability rule breaks probability ties by price, distinct bookmaker count and market identity after the shared evidence requirement. The shortest-price rule picks the smallest best quote from the same candidates. [Replay pricing rules](../../scripts/lib/dixon-coles-prices.mjs), [official policy](../../src/domain/official-best-pick.ts).
- December 2–10 supplied the initial calibration evidence. December 11 was held out. The fixed fit required 100 prior verified results with at least five wins and five losses. It had just 69 exact or 80 inclusive observations available before the first test decision. The daily fit expanded before the first decision of each match day using only outcomes already verified. It had insufficient support on the first two exact test days and the first inclusive test day. [Calibration fit](../../scripts/lib/ultra-safe-calibration.mjs), [daily replay](../../scripts/lib/ultra-safe-replay.mjs).
- The test week overlaps the earlier Poisson analysis. The sample comes from historically priced, settled official picks with recoverable evidence. Fixture and competition outcomes can be correlated. Use this retrospective result to prioritize the ranking fix and to guide a prospective evaluation. [Earlier offline result](ultra-safe-backtest-2026-12-19.md).

## Follow-up

Freeze the model version, candidate rule and calibration before collecting a new evaluation period. Track qualifying coverage, calibration scores and paired returns against recorded policy and shortest eligible odds. Aim for at least 1,000 qualifying settled Ultra Safe picks across multiple match weeks, with a confidence interval that accounts for clustering by competition and match day. Under independence, at least 964 wins out of 1,000 are required for the two-sided 95% Wilson lower bound to exceed 95%.

## Reproduction

Run from `next-js/` using the private extract. `history-audited-01.jsonl` retains the 190 complete competition records in the interrupted history export. The replay counts missing training exports as uncovered. A malformed line, receipt clock, training fingerprint or exact fit comparison fails the run.

```powershell
$directory = '.goal-hint/dixon-coles-20261219'
$quotes = Get-ChildItem -Path "$directory/q-*.jsonl" |
  Where-Object Name -ne 'q-early.jsonl' |
  Select-Object -ExpandProperty FullName
node --conditions=react-server scripts/dixon-coles-backtest.mjs "$directory/history-audited-01.jsonl" @quotes
```

Exact replay fingerprint `661eebb334770b3ca55e4201f60976eb5c38fa164b70d3f2e9a28a6212394d52`. Inclusive replay fingerprint `9f29eecaa19ddd475e37d85219a196d9e834c56d3c02a1d44349c9e82bb4eac1`. The archived rows and price receipts remain private. [Replay command](../../scripts/dixon-coles-backtest.mjs).
