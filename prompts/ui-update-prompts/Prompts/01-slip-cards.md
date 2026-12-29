# Refine the slip cards

Read the [project brief](../README.md) first. Implement this step in the existing GoalHint app. Use these views as visual references.

| View | Original | Proposed |
|---|---|---|
| 01 · Slip cards | [Before](../Original_UI/01-slips-page.webp) | [After](../New_UI/01-slips-page.png) |

Inspect the shared slip card, its variants and permission checks. Reuse the existing badge and action styles wherever possible.

- Add a subtle 1 px outline in the status text color. Use the existing red for In progress, blue for Not started, and the app’s semantic colors for remaining states. Preserve the original text, icons and fill.
- Outline Share, expand/collapse and other applicable card actions in their icon color. Keep the current sizes and spacing. Reserve the border space so interaction never shifts the card.
- Give **Copy Booking Codes** a thin matching outline. Remove the white wrapper background and excess white inset around the button. Keep its label, width, availability rules and click handler.
- On pointer devices, use a light tint on hover and a slightly stronger pressed state. Preserve visible keyboard focus, accessible names and disabled states. Keep existing touch targets.

Check the card with a running slip, one that has yet to start, and settled or void slips. Test both themes and relevant roles. Sharing, expanding, opening the codes dialog and copying an available code must still work. Verify access restrictions with a locked slip.
