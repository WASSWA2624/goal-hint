# GoalHint — Mobile Match Card Refinement and Pull-to-Refresh

Review the existing codebase and implement only the two mobile improvements specified below. The accompanying screenshots show the current Matches screen at `/en/matches` and are the visual references for the match cards. They are not a request for a redesign.

## 1. Scope and constraints

- Apply the match-card refinements only to the mobile Matches screen and its applicable match-card states.
- Implement pull-to-refresh across all mobile screens, not just Matches.
- Inspect the existing responsive styles, shared components, scroll containers and mobile app/browser behaviour before making changes.
- Preserve the current structure, design, layout, component hierarchy, visual identity, functionality and business logic, except for the explicitly requested spacing, score styling and refresh behaviour.
- Do not change desktop rendering, prediction calculations, match grouping or sorting, data sources, status logic, copy actions, subscription rules or unrelated features. If shared components are involved, scope the changes so other layouts remain unaffected.

## 2. Mobile match-card refinement

The current Matches screen groups matches by kickoff time and then by league. For example, an attached screenshot shows the `12:30` group for `Fri, 4-Dec-2026`, containing `7 matches`, followed by a match displaying `Georgia - Liga 3`, a copy icon and `Delayed`, with `FC Iberia 1999 II` and `Iberia 2010` as the teams.

Keep the existing card structure and make only these refinements:

### 2.1. Header row — unchanged

- Preserve the kickoff-time group header and its date, time and match count.
- Preserve the match header row containing the country, league, copy icon and status/live timer. Do not change its arrangement, spacing or styling.

### 2.2. Home and away team rows

- Move the home-team row slightly upward by reducing the vertical gap below the match header. Retain enough space so the two rows do not touch or appear crowded.
- Reduce the excessive vertical spacing between the home-team and away-team rows, making them more clearly associated with the same match.
- Preserve the team logos or fallbacks, names, copy icons, text styling, horizontal arrangement and existing interactions. Maintain usable touch targets.

### 2.3. Scores

- Make the home and away scores slightly larger and bolder, without making them disproportionately prominent.
- Move both scores slightly to the left from their current right-edge position, using the colon after the `Odd` label in the prediction row as an approximate horizontal alignment reference.
- Keep both scores aligned in a consistent vertical column. Preserve their existing colours, visibility rules and live updates.
- Keep the same score alignment even when a prediction is unavailable. Do not introduce scores where the current match state does not display them.
- Accommodate different score lengths and screen widths without overlapping team names, copy icons or other content.

### 2.4. Prediction row

- Reduce the vertical gap between the away-team row and the prediction row, moving the latter slightly upward.
- Apply the same compact spacing when the row displays `No pick available`.
- Preserve the existing content, order, styling and arrangement of the market name, prediction icon, pick, probability in brackets, small confidence annotation, `Odd:` label and odds value. For example: `Home team goals` / `Under 2.5 (88%)` / confidence `66` / `Odd: 1.25`.
- Do not alter prediction logic, confidence/probability values, odds formatting, visibility, access restrictions or existing interactions.

### 2.5. Separation between consecutive cards

- Increase the bottom spacing after the prediction row or `No pick available`, before the existing horizontal divider that separates consecutive matches.
- The internal rows of each match should feel compact and related, while the larger bottom gap should clearly distinguish one match from the next.
- Retain the existing divider, card boundaries and overall layout. Do not add borders, shadows or new card containers.
- Use the existing design-system spacing conventions and responsive styles. Determine suitable spacing and score font sizes from the actual implementation and screenshots rather than applying arbitrary fixed dimensions.

## 3. Global mobile pull-to-refresh

Inspect the existing refresh behaviour on all mobile screens. Some screens currently appear not to support the conventional downward pull-to-refresh gesture.

- When the user is at the top of a screen's active vertical scroll container and pulls downward, then releases past the normal refresh threshold, refresh the current screen, equivalent to its ordinary reload/refresh action.
- Ensure this works consistently across all mobile routes and screens, including those using nested or independently scrolling content containers, where applicable.
- Reuse reliable native/browser pull-to-refresh where it already works. Where it does not, implement or repair a shared refresh mechanism appropriate to the existing mobile web and native app/webview architecture. Do not create competing native and custom refresh handlers.
- Refresh the current route and its relevant data using the established refresh/reload mechanism; do not navigate elsewhere. Preserve normal route parameters, session/authentication, and existing reload behaviour. Do not introduce extra resets of filters, selections or other user state.
- Preserve existing safeguards for unsaved changes and in-progress transactions. Refresh must not submit forms, repeat payment requests, duplicate mutations or bypass confirmation/authorization requirements.
- Do not trigger refresh during ordinary scrolling away from the top, horizontal gestures or interactions with controls. Provide appropriate refresh feedback and prevent duplicate concurrent refreshes. Restore normal interaction after success or failure.
- Preserve existing infinite scrolling, live data updates, navigation and normal scroll behaviour. Do not change desktop refresh behaviour.

## 4. Verification and acceptance criteria

- Compare before and after against the supplied screenshots at representative mobile widths, in all existing themes.
- Verify upcoming, delayed, live, half-time, completed and other supported match states, with and without predictions, including long team/league names and different score lengths.
- Confirm that internal card spacing is reduced, the prediction row is closer to the away-team row, scores are modestly larger/bolder and shifted left, and the existing divider has greater spacing above it.
- Test pull-to-refresh across all supported mobile routes and environments, including nested scroll containers, repeated gestures, refresh failures, paginated lists and screens with forms. Verify that refresh retrieves current data without unintended state changes or duplicate operations.
- Verify that desktop rendering, all other UI elements and existing functionality remain unchanged. Run the relevant existing tests and add targeted regression tests where appropriate.
- Report the files changed, implementation decisions and verification results, including any environment or screen that could not be tested. Do not perform unrelated refactoring, redesign or feature changes.
