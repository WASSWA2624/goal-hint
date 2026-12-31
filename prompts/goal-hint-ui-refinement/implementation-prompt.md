# Goal Hint UI refinement

Implement the changes below in the existing Goal Hint application. Read the whole brief and inspect the paired images before editing. Deliver working changes and regression tests. Keep the scope limited to these screens and the Slips day boundary.

## 1. Inspect the implementation first

1. Read the repository instructions and trace the current mobile and desktop paths for Slips, both booking dialogs, Admin Users, Tipsters, Bookmakers, bookmaker details and its dialogs. Inspect the Matches “Today” window, time zone, shared controls, translations, role checks, queries, pagination, cache keys and tests.
2. Record which requirements already work, which are partial, which are missing and which pending changes overlap. Check the current diff and preserve unrelated work. Reproduce the gaps with safe local or test data. Continue directly to implementation.
3. Use the smallest change that fixes each gap. Extend existing components and helpers where they own the behavior. If one already works, leave it intact. Avoid parallel role-specific components, broad refactoring, new UI libraries, data migrations and unrelated restyling.
4. Keep the app chrome, Goal Hint wordmark, header, section switcher, navigation, routes, current themes, icons, typography, density, spacing, breakpoints and dialog conventions. Use existing theme tokens. Preserve authentication, role and ownership rules, access gates, API contracts, data, validations and workflows. The only behavior changes are the ones explicitly requested below.

## 2. Screen map

Compare each pair at the same scale. These are mobile light-theme references. Use the actual app to resolve layout differences, especially on desktop and in dark mode. Improve the suggested fit where the live components need it. Never copy phone or browser controls into the app, use a screenshot as a UI layer, or hard-code sample content, pixel dimensions or colors.

| ID | View | Files | What to check |
| --- | --- | --- | --- |
| 01 | Guest slips | [Original](Original-UI/01-slips-logged-out.webp) · [Proposed](Updated-UI/01-slips-logged-out.png) | Align the status and Share. Keep the login gate. |
| 02 | Regular user slips | [Original](Original-UI/02-slips-regular-user.webp) · [Proposed](Updated-UI/02-slips-regular-user.png) | Show the full-width, bordered copy action. |
| 03 | Tipster slips | [Original](Original-UI/03-slips-tipster.webp) · [Proposed](Updated-UI/03-slips-tipster.png) | Match status, Share and toggle heights. |
| 04 | Manage Booking Codes · tipster | [Original](Original-UI/04-manage-booking-codes-tipster.webp) · [Proposed](Updated-UI/04-manage-booking-codes-tipster.png) | Keep Add above the list and put three icons in each row. |
| 05 | Copy slip for AI Editor · tipster | [Original](Original-UI/05-copy-slip-ai-editor-tipster.webp) · [Proposed](Updated-UI/05-copy-slip-ai-editor-tipster.png) | Place only the configured default first. |
| 06 | Administrator slips | [Original](Original-UI/06-slips-admin.webp) · [Proposed](Updated-UI/06-slips-admin.png) | Match the tipster header and keep admin actions. |
| 07 | Manage Booking Codes · admin | [Original](Original-UI/07-manage-booking-codes-admin.webp) · [Proposed](Updated-UI/07-manage-booking-codes-admin.png) | Reuse the layout in 04. |
| 08 | Copy slip for AI Editor · admin | [Original](Original-UI/08-copy-slip-ai-editor-admin.webp) · [Proposed](Updated-UI/08-copy-slip-ai-editor-admin.png) | Reuse the ordering in 05. |
| 09 | Admin Users · unchanged reference | [Original](Original-UI/09-admin-users-reference.webp) · [Reference](Updated-UI/09-admin-users-reference.webp) | Use as the starting point for 10 and 11. |
| 10 | Admin Tipsters | [Original](Original-UI/10-admin-tipsters.webp) · [Proposed](Updated-UI/10-admin-tipsters.png) | Align selection, identity, metadata and details. |
| 11 | Admin Bookmakers | [Original](Original-UI/11-admin-bookmakers.webp) · [Proposed](Updated-UI/11-admin-bookmakers.png) | Align logo, territory, status and details. |
| 12 | Bookmaker details · top | [Original](Original-UI/12-bookmaker-details-top.webp) · [Proposed](Updated-UI/12-bookmaker-details-top.png) | Group identity, integration, usage and territory. |
| 13 | Bookmaker details · scrolled | [Original](Original-UI/13-bookmaker-details-bottom.webp) · [Proposed](Updated-UI/13-bookmaker-details-bottom.png) | Keep country and global actions distinct. |
| 14 | Edit Bookmaker | [Original](Original-UI/14-edit-bookmaker.webp) · [Proposed](Updated-UI/14-edit-bookmaker.png) | Widen fields and improve logo and checkbox controls. |
| 15 | Delete or Deactivate | [Original](Original-UI/15-delete-or-deactivate-bookmaker.webp) · [Proposed](Updated-UI/15-delete-or-deactivate-bookmaker.png) | Clarify consequences and preserve confirmation. |

The files in `Original-UI` retain the supplied image bytes. The proposed views in `Updated-UI` illustrate the target layout. **09 is intentionally identical in both folders.** The lower rows in 10 and 11 include illustrative list content. Use real application data and its existing order. Keep reference images and account details private and out of public assets, fixtures and logs.

## 3. Slip cards · 01, 02, 03, 06

- Use a common control size for every status badge, Share and Expand or Collapse. Match the actual outer height including borders. Center icons and text vertically and use the same gap. Retain each status label, meaning and theme color. A passive status stays passive.
- At the far right, place the expand or collapse toggle when available. Place Share immediately to its left. Keep the status and other permitted controls to their left. When a control is unavailable, close the gap. Do not add controls to locked cards.
- On desktop, keep the existing single action row. Match the height of **all** controls on it, including login and role-specific actions. Preserve the mobile split between the compact header controls and the larger action row. Keep actions within each row the same height. Let the name yield space before controls wrap or overlap. Keep actions usable with long names, long statuses and larger text.
- **01 · Guest.** Keep the lock, “Login to view free slip”, sign-in flow and all current content restrictions. Share stays far right when the toggle is absent.
- **02 · Regular signed-in user.** For users who can only copy codes, change “Booking Codes” to **Copy Booking Codes** wherever this action appears. On mobile fill the entire available action row inside its existing padding. Use a thin border matching the text color. Keep the current desktop sizing and copy flow, including code choice where applicable. The label grants no management rights.
- **03 and 06 · Tipster and admin.** Preserve **Manage Booking Codes**, **Copy Slip** and every other permitted action. Respect existing access checks for owned and other slips. Keep summaries, odds, ratings, counts, filters, sharing and expanded content intact.

## 4. Shared dialogs · 04, 05, 07, 08

### Manage Booking Codes · 04 and 07

Place **Add Booking Code** directly below the title, above the scrollable list. Keep the title, Add, Close and the Cancel/Done footer accessible with zero, one or many codes. The list scrolls independently when necessary.

Use one row per entry. Show the logo, code and bookmaker name followed by equally sized **Copy**, **Edit** and **Remove** icon buttons in that order. Use existing copy, pencil and trash icons with accessible names and desktop tooltips. Keep actions together at the right. Truncate a long bookmaker name with an ellipsis first. Keep the full name accessible and the complete code available for copying. Preserve leading zeros and case. At narrow widths reserve the actions' space and allow the text area to shrink. Retain the current save timing, cancel behavior, removal safeguards, error handling and copy feedback.

### Copy slip for AI Editor · 05 and 08

**Only the default bookmaker moves to the top.** Resolve the default from the existing application logic. When it is eligible and matches the current filter, show it once as the first result. Keep the relative order of every other entry. Use stable bookmaker IDs. Handle a default that would normally appear on a later page without duplicating it as more results load.

- If no eligible default exists, keep the normal result order. A search that excludes the default must omit it. Clearing the search restores the default-first order.
- A manual choice changes the selected indicator, summary and copy target **without moving that row** or changing the saved default. Preserve keyboard focus, scroll position, search, cancellation, reopening rules and the exact AI Editor payload.
- Example with BetPawa as the default and 1win next in the list. Selecting 1win keeps BetPawa first, shows 1win as selected and copies for 1win. Test both roles.

## 5. Administrative lists · 09, 10, 11

**Leave Admin Users unchanged.** Inspect its actual mobile and desktop implementations. Reuse its toolbar proportions, list container, row spacing, dividers, type hierarchy, selection states, responsive details pattern and loading behavior where they fit. Keep each screen's own fields, permissions, tabs and actions. Avoid duplicating information or importing Users-only controls.

### Tipsters · 10

Keep search, filters, settings, **Applications**, **Payouts**, **Slip moderation**, Select All, record count and bulk management. Use the Users checkbox style and alignment. Put the tipster ID and name on the primary line. Show approval state, relevant date and payout verification once on a compact secondary line. Keep the details chevron vertically centered at the far right. Preserve selection scope and bulk action availability. Selecting a checkbox must not open details or change another selection. Adapt the layout for other tabs without discarding their distinct information.

### Bookmakers · 11

Keep search, filtering, total count, registration, opening details and all management actions. Align the existing logo, prominent name, territory, text status and a far-right chevron. Use a country flag with the country name or code, and a globe with “Global” for global availability. Use the app's actual country data. Fall back to text for an unavailable flag and the existing placeholder for a missing logo. Keep Active and Inactive identifiable without relying on color. Distinguish regional records even when they share a brand or logo.

### Loading and navigation · 10 and 11

Follow Users' automatic loading pattern at the end of the correct scroll container. Allow continuous browsing without requiring **Next**. Retain any established accessible fallback. Reuse current paging contracts and avoid a second scrollbar or uncontrolled fetches.

- Append each page once, deduplicating by stable record ID. Preserve ordering, scroll position, current selection and the server's total. Stop when there is no next page.
- Handle short first pages, fast repeated scrolling, delayed responses, retry, empty lists and end of results. A search, filter or tab change must discard stale results. Follow existing selection rules when the result set changes.
- Keep the last item reachable above sticky controls. Follow Users' back-navigation and list-position behavior when returning from details. Check mobile and desktop separately.

## 6. Bookmaker details and dialogs · 12–15

### One details view at two scroll positions · 12 and 13

Keep the back action. Show the logo, full name and status once in a compact identity header, followed by short name and availability. Use the existing empty-value convention when there is no short name.

Group **ManageBetCodes API mapping**, booking support and linked-slip count in aligned rows. Keep any existing linked-slip navigation. In country settings, show a fully readable selector label, selected country and flag, country default, regional verification and the appropriate country-specific action. The original label is clipped. Verify its exact meaning in the code and translations before choosing final wording. A global bookmaker can have a specific country selected for configuration.

Put the country action at the foot of its section and make its scope clear. “Disable for Uganda” illustrates the current selection. Retain the actual enable or disable action for the selected country. Keep **Edit** and **Delete or Deactivate** together in the existing page footer above navigation. Reserve space so the last row and every control scroll clear of the footer. Country changes must never trigger a global deactivation.

### Edit Bookmaker · 14

Give **Full name** and **Short name (optional)** the full dialog content width. Show the current logo and a styled, accessible file picker with a preview of a valid replacement. Preserve file restrictions, removal rules, validation and upload timing. Keep **Remove current logo** and **Active** as independent, aligned controls on one row when space permits. Stack them cleanly on narrow screens. Keep Close, Cancel and Save. Verify replacement, removal, unchanged logo, cancel, failure and reopening.

### Delete or Deactivate · 15

Use full-width **Reason** and **Type DELETE to confirm** fields. Show a brief explanation of the actual result for this record. Keep Cancel and the correct destructive action in the footer, using the app's existing danger styling.

The example has linked slips and an API mapping. Under the existing protection, the bookmaker and logo are retained and inactive. Reflect the real server decision in the message and action label. Preserve all rules governing deletion, deactivation, reason entry, exact confirmation text, authorization, request state and error recovery. Do not infer eligibility from a screenshot. Test both outcomes with disposable test records, including missing or incorrect confirmation and cancellation.

## 7. Slips “Today” window · requirement 16

This is a behavior change for 01, 02, 03 and 06. It needs no new screen or date control. Reuse the **Matches** operational-day helper and app time zone **Africa/Kampala (EAT)**. The default “Today” period starts at 03:00 inclusive and ends at the following 03:00 exclusive.

| Current time in EAT | Start included | End excluded |
| --- | --- | --- |
| 31 Dec 2026, 23:59 | 31 Dec 2026, 03:00 | 1 Jan 2027, 03:00 |
| 1 Jan 2027, 00:00 | 31 Dec 2026, 03:00 | 1 Jan 2027, 03:00 |
| 1 Jan 2027, 01:30 | 31 Dec 2026, 03:00 | 1 Jan 2027, 03:00 |
| 1 Jan 2027, 02:59:59.999 | 31 Dec 2026, 03:00 | 1 Jan 2027, 03:00 |
| 1 Jan 2027, 03:00 | 1 Jan 2027, 03:00 | 2 Jan 2027, 03:00 |

- Derive one window for initial rendering, requests, pagination, cache identity, results and summary counts. Preserve the existing slip date field and inclusion rules. Avoid using the device's midnight, the server's local date or a rounded end time.
- With Today active, keep the prior operational day's eligible slips through midnight. Advance once at 03:00, including when a tab stays open or resumes after sleeping. Prevent stale responses from restoring the old day. Test with a device outside EAT.
- Leave explicit date ranges, historical views, other filters, sorting, generation and publication schedules, settlement and access rules unchanged. A genuinely empty period still gets the existing empty state. Never carry older slips into the new period just to fill it.
- Test records exactly at each boundary and immediately on either side. Confirm no duplication or gaps across successive windows and no changes to Matches.

## 8. Completion checks

- [ ] Compare every affected view against its pair and the live app conventions. Inspect narrow phones, typical phones, tablets, desktop and intermediate widths across supported themes. Include long text, enlarged text, on-screen keyboard, loading, empty and error states.
- [ ] Check status and action heights, order, focus visibility, hover and pressed states, touch targets, keyboard navigation, dialog focus return, accessible icon names and legible contrast. No unintended horizontal scrolling, clipped labels or controls hidden behind navigation.
- [ ] Exercise all four roles, locked and accessible slips, expanded and collapsed states, each applicable status, both booking dialogs and clipboard success and failure. Confirm no new permissions or data exposure.
- [ ] Test multiple list pages with overlapping results, search changes mid-request, selection, return from details and retry. Verify country scope, all bookmaker form paths and the time-window cases above.
- [ ] Run the repository's relevant tests, type checks, lint and build using its documented commands. Add focused regression tests following the existing test style. Review the diff for unrelated changes and confirm Users, Matches and shared chrome still behave as before.

Report what was already correct, what changed by screen ID, which components were reused, checks run and results, and any remaining gaps. Include fresh, privacy-safe mobile and desktop captures of the implemented changes where possible. Clearly distinguish tested results from assumptions.

