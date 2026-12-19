# Goal Hint — targeted Slips improvements

## Scope
Apply changes to `/en/slips` for ordinary authenticated users who are neither administrators nor authorised tipsters. Only the shared outer slip border applies across the entire app, all roles and pages. Preserve existing chrome, theme, layout, components, data, permissions, responsive behaviour and all unrelated functionality. Reuse existing canonical components and logic; do not duplicate implementations. Mobile is the primary visual target; preserve existing desktop layout except where the specified changes apply.

## Tipster Slips
- Sort slips on the left, flex to fill remaining width; unchanged date picker on the right. Keep search and filters unchanged.
- Move existing status badge and collapse arrow together to the right of tipster ID/nickname on the first row. Keep their relative positioning and appearance. Prevent overflow; retain existing performance statistics, then date/time, then total odds, average pick probability and match count on their own row. Copy Slip Codes remains in its existing position and works unchanged.
- Collapsed arrow points right; expanded arrow retains existing upward orientation.
- Remove per-fixture Copy selection buttons and all associated reserved spacing. Existing separator immediately follows market/prediction/odds row with minimal spacing.
- Remove duplicate external fixture numbering including border overflow; retain internal blue index.
- Show live and final scores beside each team on the right using existing Goal Hint score rendering and data logic. Upcoming fixtures have no scores; retain existing status badges. Never invent scores.

## Goal Hint Slips
- Rename Combine to Odds Range. Preserve existing five bands and selection logic (2–5, 5–10, 10–20, 20–50, Above 50).
- Odds Range flexes to fill left-side remaining width; date picker and Filters are adjacent on the right with compact consistent gaps. All menu options must fit on one line without clipping or viewport overflow.

## Shared changes
- Add a thin clearly visible outer border to every slip card throughout the app. Preserve existing thick light-coloured border, radius and internal styling.
- Both tabs: All is total count; Won % = 100 × Won/(Won+Lost); Lost % = 100 × Lost/(Won+Lost); Pending, Void and Cancelled percentages each use All as denominator. Zero denominator displays 0%. Use active tab/date/filter counts and existing formatting/classification. Do not change other calculations.

## Visual guide

Use the five original WebP files in 01-reference-screenshots for existing styles and behaviour. Use the numbered PNGs in 02-proposed-ui-screenshots for placement of the requested changes only. The running app governs every unspecified detail. Do not hard-code example values, use image backgrounds in production or reproduce browser and phone controls.

| Original | Proposed | Check |
| --- | --- | --- |
| 01 | 01 | Tipster controls, identity, badge and right chevron |
| 02–03 | 02 and 23 | Same seven selections across two overlapping scroll positions |
| 04 | 13 and 24 | Goal Hint score alignment carried over to Tipster Slips |
| 05 | 22 | Expanded odds list and right-aligned controls |

Proposals 01–10 cover Tipster Slips and 11–20 cover Goal Hint Slips in the same order. Each set shows collapsed, expanded pending, live, won, lost, void, cancelled, empty, calendar and filters. Image 21 shows sorting. Images 09, 10, 19, 20 and 21 illustrate open controls whose interiors were absent from the originals. Keep the existing menu options, date modes, filters and behaviours. Do not implement new dialogs. Scores, outcomes, counts and missing fixture details in the examples are illustrative.

## Verification before handover

- Test ordinary access, admin access, tipster access and accounts with both privileges. Check that locked content remains protected. Apply the shared border once at the card boundary and check both themes.
- Test 320, 360 and 412 px mobile viewports with long nicknames and date ranges. Ensure toggle and badge remain visible, text stays readable, and no horizontal scroll appears. Verify sort, search, filtering, date changes, band selection and Copy Slip Codes. Preserve existing inline copy icons.
- Test a live score of 0–0, missing scores, a final result and a future fixture. Reuse existing refresh behaviour. Check all seven fixture separators and numbers.
- Verify both tabs with All 47, Won 13, Lost 29, Pending 4, Void 1 and Cancelled 0. Expect approximately 31%, 69%, 8.5%, 2.1% and 0% respectively. Preserve rounding. Use the whole filtered result before status-card selection or pagination. Test no settled slips and no slips at all.
- Report changed files and checks run. Include before and after captures of the two tabs. Leave unrelated code untouched.
