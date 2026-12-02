# Goal forecast profile backtest

The 2 December 2026 run compared the existing `local-regulation-score-v1` profile with the complete `local-regulation-score-v2` profile on **41 identical LaLiga fixtures** from 17 April through 4 May 2023. Both profiles estimated all 41 fixtures at the same 24-hour cutoff. The earlier profile estimated 212 exact picks per fixture and the complete profile estimated 278. All **8,692 matched pick probabilities were bit-for-bit equal**. The complete profile adds 66 regulation-time goal outcomes per fixture with the existing fit. Those added outcomes have no comparison value from the earlier profile.

## Results

| Market or pick | Brier | Log loss | Calibration error |
| --- | ---: | ---: | ---: |
| Regulation 1X2, existing and complete | 0.524864 | 0.902150 | 0.183881 |
| Match goals Over 2.5, existing and complete | 0.243869 | 0.680311 | 0.103777 |
| Both teams to score Yes, existing and complete | 0.252316 | 0.697563 | 0.097133 |
| Match goals Over 0.5 | 0.048015 | 0.200824 | 0.044267 |
| Match goals Over 6.5 | 0.024164 | 0.115722 | 0.006638 |
| Home goals Over 0.5 | 0.173081 | 0.519374 | 0.058961 |
| Away goals Over 0.5 | 0.212773 | 0.617332 | 0.124680 |
| Home goals Over 6.5 | 0.000045 | 0.002442 | 0.002419 |
| Away goals Over 6.5 | 0.000001 | 0.000429 | 0.000429 |

Regulation 1X2 uses the multiclass metrics in the existing walk-forward harness. The table's other rows score binary win events. Each row has 41 fixtures. Match goals Over 6.5 won once and received probabilities from 0.19% to 10.29%. Neither team crossed 6.5 in this cohort. The home Over 6.5 maximum was 3.95%, and the away maximum was 0.45%. The low loss scores for those team lines largely reflect zero observed wins. The exact-pick report includes reliability bins with both mean forecast and observed frequency.

Across each fixture's 212 paired picks, mean Brier was 0.125150 for 17 fixtures with evidence confidence 70–79 and 0.118303 for 24 with confidence 80–89. These are descriptive bins from one competition. The same fixtures and teams contribute multiple related picks.

The original pilot's league-frequency baseline had Brier 0.577386 and log loss 0.970899 for 1X2, compared with 0.524864 and 0.902150 for the Local Engine. Its calibration error was lower at 0.145898, compared with 0.183881 for the Local Engine. The pilot also recorded mixed per-market results. [Original matched backtest](local-accuracy-285.md).

## Data and reproduction

Training reused the fixed-vintage LaLiga archive of 3,699 historical results with an availability bound of 16 April 2023 at 02:26:44.682 UTC. The fit applied the existing 730-day lookback independently at each cutoff. The target schedule was in the archive with blank results. Exact matching ESPN regulation scores acquired later supplied the labels. Raw data and verification receipts stay in ignored local storage. [Original archive](https://zenodo.org/records/7831873), [example scoreboard](https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard?dates=20230417&limit=1000).

From `next-js`, run the existing acquisition and its pinned verifier, then compare the verified profiles.

```powershell
$archive = '.tmp/local-accuracy-285/zenodo-7831873'
npm run intelligence:prepare -- --directory $archive
$manifestHash = (Get-FileHash -LiteralPath "$archive/manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
node --conditions=react-server scripts/compare-goal-market-profiles.mjs $archive $manifestHash > .tmp/local-accuracy-285/profile-comparison.json
npm run intelligence:report -- --dataset "$archive/dataset.json" --authority "$archive/verifier.mjs" --directory .tmp/local-accuracy-285/results
```

The comparison command verifies the pinned archive before refitting. It reuses both publication profile evaluators and the rule-specific regulation grade. Binary log loss clips the probability assigned to the realized event at machine epsilon. The five reliability bins are equally spaced.

The reconstruction covers one competition, one horizon and a short period. It establishes expanded coverage and exact compatibility on the matched scope. The sample is too narrow to qualify a calibration fit, prove confidence predicts error, or measure player, lineup, other competition or cross-period effects. Historic pre-cutoff bookmaker quotes were unavailable in this archive, so price bands, official selection hit rate and returns remain unevaluated. The earlier, independently scoped November diagnostic found no competition with enough calibration samples. Its 31 matched final-block estimates had slightly worse match-result Brier and log loss under the low-score Dixon–Coles correction. The complete profile retains independent Poisson rates. [Earlier chronological diagnostics](football-improvement-evidence-models-2026-11-20.md#chronological-diagnostic).

## Quota and processing

The acquisition used 16 free public archive requests and zero calls to paid providers. The complete forecast profile adds no provider requests. It adds 784 projected pick rows per evaluated fixture run. All 26 isolated MySQL publication checks passed, including atomic persistence, concurrent retry and explicit all-model abstention.

On the development desktop, a 60-pair timed sample of extension preparation and market evaluation gave median times of 44 ms for the previous profile and 68 ms for the complete profile, with 95th percentiles of 89 ms and 133 ms. The run alternated profiles after ten warm-up pairs, with home rates `0.6 + (i % 14) × 0.15` and away rates `0.55 + (i % 11) × 0.12`. It excludes model fitting, database work and external I/O. Hosted capacity and timing depend on fixture load.
