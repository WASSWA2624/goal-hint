# GoalHint implementation prompt · Builder and Slips

Implement these refinements in the existing GoalHint codebase. Make Builder easier to scan and use on mobile and desktop. Complete the small outstanding Slips card change. The earlier Slips and Matches updates have already been implemented.

## Start with the existing code

**Reuse working components, styles, state and handlers first.** Read the repository guidance and trace the current UI before editing. Find the Auto Build settings summary, Manual Build fixture list, draft slip, filter form, both Markets dialogs, bookmaker support data and the Slips card variants. Check how the recent Slips and Matches changes handle compact actions, anchored selectors and dialog footers.

- Extend existing components with a small variant or prop where needed. If two views need identical behavior, share the smallest existing implementation that fits. Avoid copied components, duplicate queries, parallel filter state, new dependencies and broad rewrites.
- Keep the existing routes, navigation, typography, translations, breakpoints, icons, logos, flags, currency and timezone formatting. Use current theme tokens for light and dark modes. Keep changes local so other consumers of shared components retain their behavior.
- Preserve generation, ranking, risk, odds, probability and confidence calculations, validation, permissions, saving, booking codes and provider eligibility. Reuse existing data and actions. Never infer support from the presence of a logo or introduce extra bookmaker requests for this UI.
- Use the numbered original and proposed image pairs below. Written requirements govern behavior. The proposed views illustrate layout. Keep production values, branding, emblems and localized labels from the app. Do not hardcode screenshot examples or reproduce browser chrome.

## 1. Auto Build overview

Keep the applied settings in their current order and arrangement, including the full-width kickoff and markets rows. Give **each setting card** a subtle one-pixel outline that remains visible against its background in either theme. Preserve current values, formatting, Filters and Build slips.

Make each setting open the existing filter dialog at the corresponding control or section. For example, tapping Individual odds should focus its range. Use the same draft and Apply/Cancel flow as Filters. Tapping a card must never silently change a setting or start generation. If a value has no editable control, leave it read-only.

## 2. Manual Build match list

- **Mobile search.** Hide the visible Filters text, keep the filter icon and accessible name, pin it to the far right and let Search matches fill the rest of the row. Retain the desktop Filters label.
- **Unselected match.** On both mobile and desktop, replace the large Add to slip button with a compact plus icon aligned to the far right of the country and league line. Preserve the existing pick dialog and selection flow. Reduce excess vertical padding so the action does not create a taller header or displace team names.
- **Selected match.** Replace the plus with the existing Change pick pencil and Remove icon, side by side in the same right-aligned position. Keep them close to the current icon size. Use the existing destructive red for Remove and the normal action color for Change pick. Use a subtle selection tint and tighter gaps between cards while retaining the time group, match count, country, league, teams and copy actions.
- Keep the fixture list and draft synchronized through the existing selection state. Changing a pick updates the existing leg once. Removing it restores the plus and updates totals. Cancelling a change keeps the previous pick.

## 3. Draft slip

Keep the draft above the match search. Add a compact disclosure control to collapse or expand the draft. **Match count and total odds stay visible in both states.** Collapsing changes visibility only. Preserve picks, unsaved status, privacy, draft identity and the existing save flow. Let the search move up when collapsed.

For each expanded match, match the height and vertical alignment of the Upcoming badge to the numbered badge left of the date and time. Put Change pick and the red Remove icon together immediately below Upcoming on the right. Align this small group alongside the match details. Delete the old full-width action row and its reserved space so subsequent content moves up. Keep long team and league names clear of the actions.

Compact the Unsaved badge and copy icons. Show a lock and **Private slip** for private drafts, retaining the full explanation for assistive technology. Derive visibility from the actual privacy state. Keep Booking codes, Copy Slip, Save and other permitted actions available in the expanded view.

## 4. Auto Build filters

Keep one scrollable dialog, the current header and the fixed Reset Filters and Apply Filters actions. Preserve the Custom Filters preset dropdown, Manage Custom Filters button, saved presets, limit, empty state and handlers.

| Order | Controls and layout |
|---|---|
| 1 | Total slips, Individual odds Min and Individual odds Max in one compact row. Group the two odds fields under one clear label. |
| 2 | Total odds Min and Max followed by the current Matches per slip Min and Max layout. |
| 3 | Retain Pick probability (%) with Min and Max. |
| 4 | Keep Date and time window, From and To, current defaults, timezone handling and validation. Remove the explanatory block beginning “Builder prefers closer kickoffs” beneath it. The underlying kickoff preference stays intact. |
| 5 | Reuse the bookmaker selector from Slips Advanced Filters. Remove the helper text beginning “Last checked for your default bookmaker”. |
| 6 | Keep Reuse matches across slips as a checkbox with its existing default, explanation and behavior. |
| 7 | Retain the Markets button and selected markets summary. |

Use the current Builder values, range limits, blank or Any semantics and preset serialization. Keep the three fields in the first row for normal phone widths. At extreme zoom or very narrow widths, allow a clean wrap before sacrificing readability. Preserve Builder’s date defaults independently of Slips.

### Bookmaker availability

Reuse the actual Slips selector, including search, logos, positioning and Reset, Cancel and Apply. Connect it to Builder’s existing availability options, stored values, selection rules, country context and defaults. If the two data shapes differ, adapt the values at the boundary. Preserve any availability criteria already supported by Builder.

Keep the dropdown attached to its trigger. Open above or below according to available space, constrain it to the viewport and keep actions reachable while options scroll. Local Reset restores only the selector default. Cancel discards local edits. Apply updates the enclosing filter draft. The outer Reset Filters and Apply Filters retain their current responsibilities. Test with the mobile keyboard visible.

## 5. Auto Build Markets

Keep search, market ordering, All, Automatic, individual picks, count, disabled states, eligibility explanations and footer actions. Replace only the **More markets** accordion with a clearly styled, static section heading. Remove the arrow, toggle interaction, collapsed state and any gate that prevents rendering its contents until clicked. Render the existing markets and picks immediately below the heading in the same scroll area. Keep normal search filtering and the existing rules for disabled combinations. Opening the dialog must never enable restricted picks or reset existing selections.

## 6. Manual Build pick selection

Apply the same rule when adding a match and changing an existing pick, on mobile and desktop. Preserve the current four columns **Pick, Odds, Prob. and Conf.**, including their values, order, alignment and selection behavior.

- Show a small logo immediately after the pick name on the same line **only when the existing check confirms support for that exact pick and the applicable bookmaker and country**. Use the app’s current bookmaker asset and accessible name. Preserve aspect ratio. Keep the logo together with the end of long pick labels while allowing the label to wrap within its own column.
- For unavailable, unsupported, unknown, loading or unverified support, show no bookmaker indicator, fallback text, warning or reserved row. If an asset is missing, avoid a broken image. Clear stale indicators when the active bookmaker or match changes.
- Remove the repeated bookmaker name, Supported label, provider-specific odds and last-checked time. Do not add a provider column, second line or shared timestamp. Keep the existing ordinary odds, probability and confidence. Keep the underlying verification and eligibility rules intact.
- The logo must not intercept the row’s selection action. Use the existing accessible tooltip pattern for the bookmaker name if available. Preserve search, radio selection, Reset, Cancel and Apply.

## 7. Slips card follow-up

On every applicable Slips card, outline **both Share and Expand/Collapse** immediately to the right of the status badge. Use a thin, subtle border tinted to each icon color, a small radius and minimal inset around the glyph. Keep both controls compact and equally sized in expanded and collapsed states. Preserve the status styling, existing outlined actions such as Manage Booking Codes and Copy Slip, and all role-specific behavior. Follow the same pattern wherever those shared card actions appear.

## Interaction and verification

Use the existing icon buttons with accessible labels, keyboard support, visible focus, hover and pressed states. Retain comfortable non-overlapping hit areas around the small visible controls. Maintain disabled and loading behavior. Keep nested actions from triggering card clicks or a second action.

Run the repository’s relevant lint, type, test and build checks. Exercise narrow mobile widths, desktop, both themes and applicable roles. Verify long labels, time grouping, no horizontal overflow, fixed footer reachability and keyboard navigation. Test these flows against the implemented app.

1. Open an applied setting, edit it, cancel, reopen, apply, reset and reload a saved preset. Check the settings summary and generation inputs.
2. Add a pick, collapse and expand, change the pick, cancel a second edit, copy, save and remove. Confirm counts, odds, privacy and the highlighted fixture stay synchronized.
3. Test bookmaker search and the local and outer dialog actions separately. Verify cross-midnight ranges, match reuse and unsupported combinations. Search within More markets and clear the search.
4. Compare confirmed and unverified picks, switch bookmakers and confirm that only eligible logos appear. Verify that ordinary odds remain unchanged.
5. Share and expand or collapse a slip independently. Check that the already implemented Matches and Slips filters still work.

Report the components reused, files changed, checks run and any remaining limitations. Include screenshots of the implemented states when available.

## Screenshot pairs

Views 03 and 04 illustrate the same draft collapsed and expanded. Uploads 06 and 07 were identical. The second proposed view demonstrates the open selector.

| View | Current | Proposed |
|---|---|---|
| 01 · Applied settings | [Original](Old_Photos/01-auto-build.webp) | [Mockup](New_Photos/01-auto-build.png) |
| 02 · Match list | [Original](Old_Photos/02-manual-build.webp) | [Mockup](New_Photos/02-manual-build.png) |
| 03 · Selected match and collapsed draft | [Original](Old_Photos/03-selected-match.webp) | [Mockup](New_Photos/03-selected-match.png) |
| 04 · Expanded draft | [Original](Old_Photos/04-draft-slip.webp) | [Mockup](New_Photos/04-draft-slip.png) |
| 05 · Auto Build filter fields | [Original](Old_Photos/05-filters-top.webp) | [Mockup](New_Photos/05-filters-top.png) |
| 06 · Filter preferences | [Original](Old_Photos/06-filters-bottom.webp) | [Mockup](New_Photos/06-filters-bottom.png) |
| 07 · Bookmaker menu | [Original](Old_Photos/07-bookmaker-menu.webp) | [Mockup](New_Photos/07-bookmaker-menu.png) |
| 08 · Market selections | [Original](Old_Photos/08-markets-top.webp) | [Mockup](New_Photos/08-markets-top.png) |
| 09 · Match goals | [Original](Old_Photos/09-match-goals.webp) | [Mockup](New_Photos/09-match-goals.png) |
| 10 · Team goals | [Original](Old_Photos/10-team-goals.webp) | [Mockup](New_Photos/10-team-goals.png) |
| 11 · More markets | [Original](Old_Photos/11-more-markets.webp) | [Mockup](New_Photos/11-more-markets.png) |
| 12 · Combination picks | [Original](Old_Photos/12-combinations.webp) | [Mockup](New_Photos/12-combinations.png) |
| 13 · Manual pick selection | [Original](Old_Photos/13-pick-selection.webp) | [Mockup](New_Photos/13-pick-selection.png) |
| 14 · Slips card actions | [Original](Old_Photos/14-slips-controls.webp) | [Mockup](New_Photos/14-slips-controls.png) |
