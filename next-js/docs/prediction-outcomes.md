# Prediction outcomes

`marketDisplayName` and `marketDisplayPick` format the exact saved market and
selection. Matches, Match Details, Performance and market pickers use full picks
at every width. Individual slip legs in Builder, Slips, sharing and exports use
the compact column.

| Regulation market | Full pick | Slip-leg pick |
| --- | --- | --- |
| Match results | Home Win, Draw, Away Win | `1`, `X`, `2` |
| Double chance | Home Or Draw, Draw Or Away, Home Or Away | `1X`, `X2`, `12` |
| Match goals | Over or Under followed by the line | `O` or `U` followed by the line |
| Both teams to score | Yes, No | Yes, No under **BTTS** |
| Home team goals | Over or Under followed by the line | `O` or `U` followed by the line |
| Away team goals | Over or Under followed by the line | `O` or `U` followed by the line |

The market name identifies the subject and the pick carries the threshold.
Matches and desktop slip legs put the eligible percentage beside the pick
with a space, as in **Home Or Draw (90%)** and **U 3.5 (92.8%)**. Phone match
and slip cards put the market and pick on one line. Phone slips show the
percentage with the odds in the metrics row. The **Match result** heading
in the Matches filter is singular.

Period-specific markets retain their period. Asian totals retain the payout
qualifier, as in **Full time · Asian match goals** with **Under 2.25**. Structured
rules take priority over source labels and generic aliases, so an exact count
of `1` stays an exact count. Signed handicaps, exact scores, ranges and scoped
bookmaker offerings retain their meanings. Unmapped combinations use the stated
selection label.

Slip-leg labels provide full wording to assistive technology. Match details
provide additional selection descriptions in tooltips and in the touch-accessible
**Prediction key**. `predictionRuleLabel` still supplies the stored rule vocabulary
for market definitions and sealed source envelopes. [Display utilities](../src/domain/prediction-label.ts).
