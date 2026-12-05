# Pre-match batch and dated release

## Schedule

The production batch is opt-in. The ordinary Kampala run starts at 00:00 and finishes by 02:30 for fixtures kicking off from 03:00 through the following 02:59. An optional reporting date runs from 04:00 through 06:30 and releases from 07:00. Its first eligible kickoff is 07:30. Publication rechecks the minimum 30-minute lead against the actual commit clock.

A durable preparation stage imports the two calendar dates that meet the kickoff window. It retries scoped history and odds while the collection window is open. The forecast worker checks ready history and exact attributable odds before opening the analysis intent. It uses Local Engine forecasts. Completion, unavailable inputs and transport failures retain their own receipts. Forecasts have a separate deadline before the end of the batch to leave time for slip selection.

## Storage and publication

Selection uses the canonical provider fixture IDs, retained receipts, and the same locked forecast-cycle publication. The selected run seals its kickoff range and timing. A new accepted forecast becomes the current revision for its occurrence. A dated exception keeps those revisions out of the public read until release. The slip process seals the selected combinations, then the publisher verifies the plan and reruns the existing quote, match and allocation checks before it appends public rows. Original revisions, published slip links and settled results retain their original evidence and identity.

The official pick version first tries eligible prices above 1.10. With no preferred candidate, it applies the same model and confidence checks to eligible prices down to the configured minimum, which defaults to 1.01. New priced display fallbacks use Local Engine forecasts.

## Qualification and rollout

1. Verify the exact Kampala schedule and the preparation, forecast, slip and release deadlines against synthetic jobs, including restart and prior-slot conflict cases.
2. Verify qualifying prices at 1.01, 1.10 and above, historical decision replay, and sealed slip replay with a disposable database.
3. Qualify archive visibility across the 07:00 boundary with fixture, feed, Builder and slip reads. Test data and quote gaps, concurrent claims, and price revalidation.
4. Verify the staged plan migration and web release on staging. When promoting to a host with dedicated workers, verify the narrowly scoped database grants and both compatible worker profiles before activating a live batch. Check forecast and slip receipts, observed times and outcome counts at each stage. The previous day's data is retained under the normal audit rules.
