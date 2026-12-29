# Verify the finished changes

Read the [project brief](../README.md) first. Implement this step in the existing GoalHint app. Use these views as visual references.

| View | Original | Proposed |
|---|---|---|
| 01 · Slip cards | [Before](../Original_UI/01-slips-page.webp) | [After](../New_UI/01-slips-page.png) |
| 02 · Advanced Filters · top | [Before](../Original_UI/02-filters-top.webp) | [After](../New_UI/02-filters-top.png) |
| 03 · Advanced Filters · middle | [Before](../Original_UI/03-filters-middle.webp) | [After](../New_UI/03-filters-middle.png) |
| 04 · Advanced Filters · bottom | [Before](../Original_UI/04-filters-bottom.webp) | [After](../New_UI/04-filters-bottom.png) |
| 05 · Sort slips | [Before](../Original_UI/05-sort-menu.webp) | [After](../New_UI/05-sort-menu.png) |
| 06 · Slips · countries | [Before](../Original_UI/06-slips-countries-menu.webp) | [After](../New_UI/06-slips-countries-menu.png) |
| 07 · Slips · leagues | [Before](../Original_UI/07-slips-leagues-menu.webp) | [After](../New_UI/07-slips-leagues-menu.png) |
| 08 · Matches · overview | [Before](../Original_UI/08-matches-page.webp) | [After](../New_UI/08-matches-page.png) |
| 09 · Matches · countries | [Before](../Original_UI/09-matches-countries-menu.webp) | [After](../New_UI/09-matches-countries-menu.png) |
| 10 · Matches · leagues | [Before](../Original_UI/10-matches-leagues-menu.webp) | [After](../New_UI/10-matches-leagues-menu.png) |
| 11 · Slips · bookmakers | [Before](../Original_UI/11-slips-bookmakers-menu.webp) | [After](../New_UI/11-slips-bookmakers-menu.png) |

Run the project’s applicable automated checks and test these workflows against the changed app. Record what passed, what failed and what could not be run. Fix regressions within scope and rerun affected checks.

| Exercise | Expected result |
|---|---|
| Inspect slip cards across roles and themes. Hover, press, focus, share, expand and copy. | Thin matching borders are visible. No white button surround, layout shift or unauthorized action appears. |
| Open filters at 320, 390 and 768 px and on desktop. Scroll with the keyboard open. | Sort and status remain usable. The longest option fits when space allows. Sections, last field and footer remain accessible. |
| Change status and reopen. Select a summary card. | The single status control and results agree with the page’s current selection. |
| Set today to 29 Dec 2026 in the app timezone and reset. | From is 29 Dec 03:00 and To is 30 Dec 02:59. Repeat across month and year boundaries. |
| Test first kickoffs at 29 Dec 02:59:59, 03:00:00, 30 Dec 02:59:59 and 03:00:00. | In order, exclude, include, include, exclude. A later leg inside the window cannot move an earlier first kickoff into it. |
| Change only the time, apply and reopen. Reverse the range. | Time edits affect results and persist as expected. Invalid ranges receive a visible error. |
| Filter tipsters just before, at and after the launch cutoff. | The cutoff includes the exact start minute and later registrations. Member days and minimum settled still work. |
| Toggle all odds and individual bands. Try exact band boundaries and price ranges. | Existing boundary and selection semantics are preserved. Pricing, odds, count and percentage fields still apply. |
| Select two countries and search for another. Reset then cancel. Reopen and apply instead. | Search preserves selections. Cancel restores the prior value. Applying a reset restores the selector default only. Repeat for leagues. |
| Apply a selector inside Slips, then cancel the outer dialog. Repeat with Apply Filters. | The first flow leaves the feed unchanged. The second updates results and counts. |
| Change bookmakers, cancel, reset and apply. Try each access and booking-code preference. | Existing bookmaker defaults and eligibility remain intact. The divider separates independent groups. |
| Scroll near screen edges, rotate and open the keyboard. Use Tab, arrows, Escape and Enter. | Menus stay anchored, actions remain reachable, focus returns correctly and a close never accidentally applies changes. |
| Revisit Matches and Builder. | Matches retains its original content and navigation. Builder filters behave as before. |

Report changed files, test results and any remaining limitations. Include before and after captures of the implemented changes where the development environment allows.
