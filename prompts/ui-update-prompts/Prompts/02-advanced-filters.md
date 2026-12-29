# Reorganize Slips Advanced Filters

Read the [project brief](../README.md) first. Implement this step in the existing GoalHint app. Use these views as visual references.

| View | Original | Proposed |
|---|---|---|
| 02 · Advanced Filters · top | [Before](../Original_UI/02-filters-top.webp) | [After](../New_UI/02-filters-top.png) |
| 03 · Advanced Filters · middle | [Before](../Original_UI/03-filters-middle.webp) | [After](../New_UI/03-filters-middle.png) |
| 04 · Advanced Filters · bottom | [Before](../Original_UI/04-filters-bottom.webp) | [After](../New_UI/04-filters-bottom.png) |
| 05 · Sort slips | [Before](../Original_UI/05-sort-menu.webp) | [After](../New_UI/05-sort-menu.png) |

Trace the Slips filter dialog, its draft and applied values, reset defaults and query mapping. Keep the current scrollable dialog, header, close action and fixed Reset Filters / Apply Filters footer. Separate sections with consistent spacing and fine rules. Views 02–04 are scroll positions within one dialog.

## Sort and status

Remove the Feed heading. Put **Sort slips** above kickoff with **Slip status** beside it. Give the sort field and its menu enough room for “Status and tipster rank” on one line. Keep the field compact. At narrow widths allow the controls to wrap as a pair of separate rows before text clips. Preserve all sort choices, order, defaults and ranking behavior.

Move the existing status field out of Slip information. Use one source of truth for this field and the page’s summary cards. Reuse the existing labels and mappings for All, Won, Lost, Pending, Void and Cancelled where supported. Preserve the distinction between a running card’s display badge and its filter category.

## Kickoff date and time

Filter on the **first match kickoff** in each slip. Confirm how the app determines the earliest kickoff, including unsorted legs. Replace Date window with **Kickoff date and time**. Remove the carousel, the separate calendar shortcut, Today & upcoming, All dates and the 366-day help text. Retain date pickers inside From and To. Keep the existing validation, including applicable range limits.

Use one row for From date and time and one for To date and time. Use the app’s timezone and localization throughout. Default to today at **03:00** through the following day at **02:59**, including the whole final minute. Derive both days from the local calendar when initializing or resetting. Preserve valid user edits. If timestamps have seconds, use an inclusive start and an exclusive upper bound at the start of the minute after To, or an equivalent existing convention. Avoid double conversion.

Follow both times through the existing filter pipeline to the results and counts. Extend date-only parsing where necessary. Preserve existing links and saved ranges. Show an inline error if the end precedes the start. The illustrated dates are examples.

## Slip odds

Keep the existing checkbox behavior, band definitions, endpoint handling and all-selection logic. Use this two-row layout at normal phone widths.

| First | Second | Third |
|---|---|---|
| All odds bands | 2–5 | 5–10 |
| 10–20 | 20–50 | Above 50 |

## Tipster and slip information

Use the full row for Tipster ID or name. Retain paired minimum and maximum rating and win percentage fields, Member days and Min settled. Give **Joined since** a date and time defaulting to **1 November 2026 at 00:00** in the app’s timezone. Apply it to the tipster’s registration timestamp, including that exact instant.

Keep Pricing and the minimum and maximum values for price, odds, match count and average percentage. Preserve the user’s currency and numeric validation. Use the freed space from moving status for Pricing.

## Preferences

Keep Match and bookmaker information above Access and preferences. Preserve the options, defaults and logic for both radio groups. Add a thin vertical divider between Access and Booking codes with padding on both sides. Continue with the selector prompt.

Check that the last field is reachable above the footer, that the keyboard does not hide the active control and that closing the dialog respects existing draft behavior.
