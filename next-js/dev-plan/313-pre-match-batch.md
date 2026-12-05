# Pre-match batch and dated release

## Schedule

The production batch is opt-in. The ordinary Kampala run starts at 00:00 and finishes by 02:30 for fixtures kicking off from 03:00 through the following 02:59. An optional reporting date runs from 04:00 through 06:30 and releases from 07:00. Its first eligible kickoff is 07:30. Publication rechecks the minimum 30-minute lead against the actual commit clock.

Durable preparation segments import the two calendar dates that meet the kickoff window and retry history and odds with the same run and receipt identities. Each segment stays within the job timeout. The Local Engine worker checks fixture eligibility and sufficient weighted history before opening the analysis intent. The worker can store a forecast without odds. Official Best Picks require verified exact pre-match odds. Forecasts finish before 02:25 on ordinary days to leave time for slip selection and publication.

## Storage and publication

The selected run seals its kickoff range and timing. The accepted forecast, original kickoff, official Best Pick and exact verified quote are bound to the same immutable publication receipt. Matches, Performance and Slips read that accepted identity. The slip process searches successive half-hour windows and can use a pick from the next window when necessary. The publisher rechecks exact same-bookmaker offers, fixtures and allocations before appending. A dated exception keeps its forecasts private until release. At 03:00 the prior kickoff set closes to new forecasts, picks and slips. Verified scores, statistics and settlement can still update the original occurrence.

The official pick requires a Local Engine outright win probability of at least 50% and a verified exact quote. Prices at or above 1.10 take priority, with shorter valid quotes eligible under the same evidence rules.

## Qualification and rollout

1. Verify the exact Kampala schedule and the preparation, forecast, slip and release deadlines against synthetic jobs, including restart and prior-slot conflict cases.
2. Verify qualifying prices at 1.01, 1.10 and above, historical decision replay, and sealed slip replay with a disposable database.
3. Qualify archive visibility across the 07:00 boundary with fixture, feed, Builder and slip reads. Test data and quote gaps, concurrent claims, and price revalidation.
4. Verify the staged plan migration and web release on staging. When promoting to a host with dedicated workers, verify the narrowly scoped database grants and both compatible worker profiles before activating a live batch. Check forecast and slip receipts, observed times and outcome counts at each stage. The previous day's data is retained under the normal audit rules.
