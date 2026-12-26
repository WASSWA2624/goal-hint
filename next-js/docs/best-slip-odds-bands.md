# Best Slips and personal builds

The [Slips feed](../src/app/_components/best-slips-route.tsx) at `/en/slips`
opens on **Today & upcoming** with all odds bands. Goal Hint automatic slips
and member Tipster slips share this feed. The following ranges govern Goal Hint
automatic publications. The source changes still await deployment verification.

| Filter label | Exact combined decimal odds | Storage ID for new writes |
| --- | --- | --- |
| 2–5 | 2 ≤ odds < 5 | `1.5-5` |
| 5–10 | 5 ≤ odds < 10 | `5-10` |
| 10–20 | 10 ≤ odds < 20 | `10-20` |
| 20–50 | 20 ≤ odds < 50 | `20-50` |
| Above 50 | odds ≥ 50 | `50-100` |

The [band rules](../src/domain/best-slip-odds-bands.ts) classify the exact
product before rounding the displayed total to two decimal places. A product
of 4.9998 appears as 5.00 and belongs to 2–5. The historical `100-200` family
also counts toward Above 50, including fixture reservations. The six persisted
IDs keep their original rank addresses, with twenty reserved per ID and
additional ranks interleaved after those slots. The [query parser](../src/domain/best-slips-query.ts)
accepts old filter IDs. Existing publications retain their dates and ranks.

Automatic generation and publication run from 00:00 until 02:30 exclusive
in the reporting timezone, Africa/Kampala. The eligible kickoffs run from
03:00 that date until the next 03:00 exclusive. Each selection needs a
verified, current price and at least 75% predicted win probability.
Individual legs may use different verified bookmakers.

The selector compares proposals from successive 30-minute windows with
alternatives from the full day before allocating matches. A match may appear
once in each band. Combined win probability takes priority over slip count.
The card's average is the arithmetic mean of individual forecasts. The
[publication runbook](daily-slip-publications.md) describes the probability
limits, search bounds, and required reader rollout before enabling new writes.

Personal builds remain transient. Members can store up to ten named filter
presets and export generated slips without adding them to the editorial archive.
