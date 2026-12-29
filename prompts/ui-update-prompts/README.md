# GoalHint UI updates

Implement the Slips and Matches changes in the existing GoalHint app. Start with the [offline comparison gallery](index.html) or open the linked images below. The three Advanced Filters views show one scrollable dialog.

## Instructions for the coding agent

Read all four prompts before editing. Inspect the current code, project guidance, shared controls, filter state and query logic. Reuse the existing styling, translations, theme variables, icons and permission checks. Work through these files in order and verify each change before moving on.

1. [Refine the slip cards](Prompts/01-slip-cards.md)
2. [Reorganize Slips Advanced Filters](Prompts/02-advanced-filters.md)
3. [Update country, league and bookmaker menus](Prompts/03-selectors.md)
4. [Verify the finished changes](Prompts/04-verification.md)

Keep the work scoped to slip card styling, Slips Advanced Filters and the specified dropdowns on Slips and Matches. Leave Builder filters for a later task. Preserve the current navigation, real data, match and slip content, subscriptions, booking-code access and other existing behavior. Support mobile and desktop, light and dark themes, and the roles already served by each component.

## Visual references

The numbered pairs use the same filename stem. Original_UI holds the 11 supplied mobile screenshots. New_UI contains proposed mobile references. The first is the existing card illustration. Views 02–11 are rendered design examples. The written prompts govern details such as dates, selection behavior and validation. Use the current app’s exact branding, assets, data and status labels. Browser controls, sample teams and device chrome are outside the implementation scope.

| View | Original | Proposed |
|---|---|---|
| 01 · Slip cards | [Before](Original_UI/01-slips-page.webp) | [After](New_UI/01-slips-page.png) |
| 02 · Advanced Filters · top | [Before](Original_UI/02-filters-top.webp) | [After](New_UI/02-filters-top.png) |
| 03 · Advanced Filters · middle | [Before](Original_UI/03-filters-middle.webp) | [After](New_UI/03-filters-middle.png) |
| 04 · Advanced Filters · bottom | [Before](Original_UI/04-filters-bottom.webp) | [After](New_UI/04-filters-bottom.png) |
| 05 · Sort slips | [Before](Original_UI/05-sort-menu.webp) | [After](New_UI/05-sort-menu.png) |
| 06 · Slips · countries | [Before](Original_UI/06-slips-countries-menu.webp) | [After](New_UI/06-slips-countries-menu.png) |
| 07 · Slips · leagues | [Before](Original_UI/07-slips-leagues-menu.webp) | [After](New_UI/07-slips-leagues-menu.png) |
| 08 · Matches · overview | [Before](Original_UI/08-matches-page.webp) | [After](New_UI/08-matches-page.png) |
| 09 · Matches · countries | [Before](Original_UI/09-matches-countries-menu.webp) | [After](New_UI/09-matches-countries-menu.png) |
| 10 · Matches · leagues | [Before](Original_UI/10-matches-leagues-menu.webp) | [After](New_UI/10-matches-leagues-menu.png) |
| 11 · Slips · bookmakers | [Before](Original_UI/11-slips-bookmakers-menu.webp) | [After](New_UI/11-slips-bookmakers-menu.png) |
