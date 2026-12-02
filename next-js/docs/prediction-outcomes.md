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
Matches and slip legs put the eligible percentage beside the pick, as in
**Home Or Draw (90%)** and **U 3.5 (92.8%)**. Available confidence is a smaller
superscript at the upper-right of the parenthesized probability. Compact match
and slip cards put the market, method when available, pick and probability on
the prediction row. Compact slip legs place their saved odds at its right edge.
The **Match result** heading in the Matches filter is singular.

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
