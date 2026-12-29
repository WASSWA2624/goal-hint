# Update country, league and bookmaker menus

Read the [project brief](../README.md) first. Implement this step in the existing GoalHint app. Use these views as visual references.

| View | Original | Proposed |
|---|---|---|
| 06 · Slips · countries | [Before](../Original_UI/06-slips-countries-menu.webp) | [After](../New_UI/06-slips-countries-menu.png) |
| 07 · Slips · leagues | [Before](../Original_UI/07-slips-leagues-menu.webp) | [After](../New_UI/07-slips-leagues-menu.png) |
| 08 · Matches · overview | [Before](../Original_UI/08-matches-page.webp) | [After](../New_UI/08-matches-page.png) |
| 09 · Matches · countries | [Before](../Original_UI/09-matches-countries-menu.webp) | [After](../New_UI/09-matches-countries-menu.png) |
| 10 · Matches · leagues | [Before](../Original_UI/10-matches-leagues-menu.webp) | [After](../New_UI/10-matches-leagues-menu.png) |
| 11 · Slips · bookmakers | [Before](../Original_UI/11-slips-bookmakers-menu.webp) | [After](../New_UI/11-slips-bookmakers-menu.png) |

Start with the existing Matches country and league selectors. Reuse their search, option presentation and multi-select behavior on Slips. Trace why the original Slips menus show no matching options with an empty search. Populate the menus from the correct available Slips data. Retain existing country and league relationships, identifiers, flags, logos and selected values. Test loading, errors, empty results and clearing search. Never hardcode the examples.

| Page | Controls | Change |
|---|---|---|
| Matches | Countries and League | Keep the triggers, search and multi-select. Replace the count in the footer with Reset. |
| Slips | Countries and Leagues | Use the Matches interaction pattern. Show all three footer actions. |
| Slips | Bookmakers | Add the same footer actions. Preserve the existing search, selection rules, available providers, country scope and defaults. |

## Selection behavior

When opening a menu, copy its current value into a local draft. Keep choices when the search text changes. Distinguish a genuine empty result from a still-loading list.

- **Reset** restores that selector’s existing default in the draft. Leave unrelated controls alone.
- **Cancel** discards edits since the menu opened, including a local reset. Escape should return focus to the trigger without committing.
- **Apply** accepts the draft and closes the menu. On Matches, use the existing update flow. Inside Slips Advanced Filters, update the enclosing dialog draft. The page updates when the user chooses Apply Filters.

Keep the three actions visible in this order. Remove the selection count from the action row. Keep Reset Filters and Apply Filters independent of the menu’s own controls.

## Position and interaction

Anchor each menu to its trigger. Prefer the side with sufficient room. Flip above when constrained below and keep a small gap. Clamp the panel horizontally within the visible viewport. If neither side fits, constrain its height and scroll the results between the search field and footer. Recalculate on scroll, resize, rotation and keyboard changes. Use the existing positioning utility or portal as needed to prevent clipping or detachment.

Retain keyboard navigation, selection announcements, focus visibility and dismissal behavior. Make shared changes opt-in if Builder also uses the component. Test several selections, search, cancellation and repeated opening on both pages. Confirm applicable options survive reopening and the selected filters produce matching results.
