# Goal Hint Slips – UI Simplification and Compactness

## Objective
Refine the existing Slips page and its Tipster and Goal Hint slip cards to improve simplicity, clarity, consistency and compactness. This is a focused refinement of the current interface, not a new design or a redesign of the entire page.

## 1. Preserve the Existing App Chrome
- Retain the existing Goal Hint visual identity, branding, colours, typography style, borders, button treatments, navigation, page structure and overall look and feel.
- Use the supplied reference screenshot as the visual baseline.
- Do not replace the existing app chrome with a new visual language.
- Make only the canonical UI changes needed to simplify and organize the existing slip cards.

## 2. Tipster Slip Header
Retain the tipster code and nickname as the primary identity, for example: `AA0020 – Goal goal`.

Keep the existing tipster information, but simplify it to:
- Rating.
- Total number of slips.
- Clearly labelled win rate.

Remove:
- Tipster joining/registration date.
- Number of slips created in the last 30 days.
- Number of won slips.
- Number of settled slips.

Do not introduce replacement statistics or new data requirements.

## 3. Header Actions and Status
- Move/arrange the existing slip status badge, share control and expand/collapse control in the header area alongside the slip identity.
- Retain the existing status badge chrome, including its current visual treatment, colours and status meanings.
- Preserve the existing share functionality.
- Make the expand/collapse control clearly recognizable and easy to find, while retaining the app's existing button style.
- Keep the header compact and prevent the identity and actions from feeling crowded.

For Goal Hint-generated slips, retain the existing Goal Hint logo and identity. Do not add another logo or duplicate source label.

## 4. Slip Date and Key Statistics
Retain the existing slip creation date and time, including its current date/time presentation where practical.

Present the following information clearly in a compact, well-aligned section:
- **Total odds:** Show no more than two decimal places. If unavailable or invalid, show a hyphen (`-`).
- **Avg. pick prob.:** Show a whole-number percentage, without decimal places. If unavailable or invalid, show a hyphen (`-`).
- **Matches:** Retain the existing total match count and make the value easy to identify.

Keep the labels understandable and the values visually prominent. Avoid excessive vertical spacing or unnecessarily large gaps between these details.

## 5. Booking Codes
- Remove the separate **Copy Booking Codes** button.
- Retain only the existing **Booking Codes** button.
- Preserve the existing Booking Codes action and behaviour. Do not remove or break the ability users currently have to access the booking codes.

## 6. Compactness and Visual Hierarchy
- Reduce excessive vertical padding, margins and gaps within each slip card.
- Keep the existing visual chrome and styling; do not make the cards look like a completely different product.
- Align the identity, status and action controls neatly.
- Make the date/time and three key statistics easy to scan.
- Avoid repeating information or adding unnecessary labels and sections.
- Maintain comfortable readability and touch targets on mobile.
- Apply the refinement consistently to both Tipster slips and Goal Hint-generated slips.

## 7. Preserve Existing Functionality
Before making changes, inspect the current Slips page implementation, existing components, data structures and interaction flows.

Reuse existing components, styling conventions, state management and business logic wherever possible. Do not reinvent existing functionality or introduce unnecessary components, APIs, data fields or business rules.

Preserve all existing:
- Slip status definitions and status handling.
- Search and filtering.
- Sharing.
- Expand/collapse behaviour.
- Slip details and match information.
- Booking Codes access.
- Responsive behaviour and navigation.

This task is a UI refinement only. Do not change how slips are generated, stored, evaluated or settled.

## Acceptance Criteria
1. The existing Goal Hint app chrome and visual identity remain recognizable.
2. Tipster and Goal Hint slips follow a consistent, compact information hierarchy.
3. Tipster metadata is reduced to rating, total slips and clearly labelled win rate.
4. The existing status badge, share control and expand/collapse control are clearly arranged in the header.
5. Slip creation date/time remains visible.
6. Odds use at most two decimal places; average pick probability is a whole percentage.
7. Missing or invalid odds/probability values display `-`.
8. Only one Booking Codes button remains; the separate Copy Booking Codes button is removed without breaking booking-code access.
9. Excessive vertical spacing is reduced without compromising readability or touch usability.
10. All existing functionality continues to work.

**Important:** Treat the supplied screenshot as the source of truth for the existing app's look and feel. Make the smallest set of well-considered UI changes that achieves a simpler, clearer and more compact Slips page.
