# GoalHint: UI and admin refinements

Implement the following changes in the existing GoalHint app. This specification is self-contained. **No screenshots will be supplied:** inspect the actual routes, components, styles, running interfaces (where available), and relevant codebase documentation. Treat the descriptions of the desired appearance below as requirements, not evidence that the current code looks a particular way. Preserve unrelated features, permissions, business rules, themes and page content. Adapt the changes to mobile and desktop.

## Execution order and coordination

**Step 02 of 04 — run after `01-goalhint-performance.md`.** Review the changes completed in Step 01 and **reuse** its existing/optimized caching, fetch, realtime-update, routing, and process architecture; extend it only where the explicit behaviors below require it. Do not create duplicate SSE/event channels, pagination engines, caches, or workers. If the existing Payments search styling differs from the description below, inspect its real implementation and match the stated target without relying on screenshots.

This step owns its explicit search, pagination, admin layout and access changes. Do not attempt app-wide market-label standardization (Step 03) or redesign the Markets dialogs/automatic market filters (Step 04). Shared search and pagination components established here must remain usable by those later steps.

## 1. Inspect and reuse the existing implementation

Find the actual routes, shared components, pagination utilities, data-fetching/cache logic and access calculations before editing. Audit all search inputs and paginated lists across the app. Extend existing components where suitable; remove replaced implementations and dead imports. Apply shared changes globally and the named screen changes only to their intended screens. Complete the UI, backend validation and data-flow changes together.

## 2. One reusable search component throughout the app

**Current:** Users has a plain, full-width search field with Filters, Manage and Add User on a separate row. Payments has the desired search appearance: a bordered input with a pale-blue search-icon button attached to its right end, and an additional Filters button beside it.

**Target:**

- Reuse one search component wherever the app has a search input.
- Always include the attached search-icon button, even when there are no additional actions. Preserve each screen's search behaviour; the button must perform the search, and Enter must work.
- The parent supplies zero or more additional actions, including their icons, labels and handlers. Do not hard-code a fixed number or a Users-specific set into the shared component.
- Keep the input, attached search button and additional actions in one horizontal row. Use flexible input width and consistent control heights and gaps; avoid clipping or inaccessible controls at supported widths.
- On mobile, additional action buttons show icons only. On desktop, show icons and labels where space allows. Supply accessible names for icon-only buttons.
- On Users, the additional actions are Filters, Manage and Add User. Export belongs inside Manage, not as a fourth permanent toolbar button.
- Preserve each page's search scope, filters and results ordering.

## 3. Shared Load More component and automatic scrolling

**Current:** Lists use a prominent solid-grey Load More button. Pagination behaviour and appearance need to be consistent.

**Target:** Use a shared component and reusable loading logic across applicable lists throughout the app, including Users, Password Requests, Matches, Slips, Builder, Referral Review, Audit and inline access history.

- Automatically request the next batch when scrolling near the end of the loaded list. Keep Load More available as a manual trigger while more records exist.
- Use the same background as the list (white in the shown light theme), a visible border and the list's available width. Support the existing themes.
- Idle: downward arrow and **Load More**.
- Loading: a loading indicator, **Loading more**, and three animated dots after the text.
- Failure: show a concise message, keep existing rows visible and retry temporary failures automatically with increasing delays and a sensible maximum retry interval. Prevent rapid or overlapping requests; handle permanent errors appropriately.
- End: hide Load More only when the server confirms there are no more records. A failed request must never be interpreted as an empty/end-of-list response.
- Append batches without duplicate records, full-list flicker, lost selections or scroll jumps. Reset pagination correctly when search/filter criteria change, and ignore stale responses from previous criteria.
- Stop obsolete observers, requests and retries when the list unmounts or its criteria change. New live records may still appear after pagination reaches the end. Later market filters (Step 04) must reuse this pagination behavior rather than introduce a competing mechanism.
- Use ordinary asynchronous fetching and the existing pagination architecture. Add a worker only if actual application work justifies it; a dedicated worker is not required solely for pagination.

## 4. Admin Users list, copying and export

### Layout, selection and removals

- Use the shared search row with Filters, Manage and Add User.
- Separate the **Select All** checkbox label and the selection count with a thin vertical divider and spacing: **Select All | 100 selected**. The count is separate status text. Hide the divider/count when nothing is selected.
- Remove each user's three-dot menu and its Edit admin note action.
- Remove admin-note editing throughout the app and all code dedicated to that feature. Keep unrelated audit/history records and the transaction Reason fields described below.
- Remove visible Account IDs throughout the app; use phone numbers as the displayed user identifier. Retain internal IDs needed for database relationships and operations.

### Copy contact

Add a reusable copy control:

- At the extreme right of every Users list row.
- At the extreme right of every Password Requests list row.
- Beside Phone number in the individual user's Overview tab.

Copy the complete international phone number, including its country prefix. Use an icon-only button on mobile. On desktop, show the icon and **Copy** label when space permits, otherwise the icon alone. Provide an accessible name. Briefly show **Copied** only after copying succeeds; handle clipboard failure clearly. Copying must not open the row, change its selection or trigger another row action.

### Export users to Excel

Add **Export to Excel** inside Manage. Keep Manage accessible with no rows selected; keep other selection-dependent actions disabled until they have a selection.

Offer these explicit export scopes:

1. Selected users — disabled when nothing is selected.
2. Users matching the current search and filters.
3. All users.

Preselect Selected users when a selection exists; otherwise preselect the current search/filter scope. Export every record in the chosen scope, including records not loaded into the browser, while respecting admin permissions.

Generate a real **.xlsx** file. Include the available user summary fields: Phone number, Phone ownership, Account status, Registered, Last login, Active devices and Access. Use clear headers and dates/timezone formatting. Store phone numbers as text so the international prefix and digits survive Excel formatting. Do not include Account IDs, credentials or secret tokens. Handle cell values safely as data. Show export progress/loading and errors, prevent duplicate submissions, and use a descriptive dated filename.

### Real-time updates

The user reports that the Users list/total may lag by roughly 30 seconds; that delay has not been measured. Inspect the update mechanism **as optimized in Step 01**, reuse or minimally extend it, and fix the cause. The list and total must update together promptly after a user is added or relevant data changes, without manual refresh. Preserve search, filters, selection and scroll state. Keep this live-update requirement distinct from loading additional pages. Do not create a second competing real-time architecture.

## 5. Password Requests

**Current:** A Refresh requests button sits above rows containing a phone number, timestamp and status, such as Link Generated, Completed or Expired.

**Target:**

- Remove Refresh requests.
- Add the shared search input with its attached search-icon button and a Filters action alongside it.
- Filters: **All** (default), **Link Generated**, **Completed**, **Expired**.
- Use the shared automatic list-loading behaviour and the row-level copy control.
- New requests and status changes must appear automatically while the screen is open, without refreshing or scrolling. Reuse the Step 01 live-update infrastructure; respect the active search/filter and update rows entering or leaving the filtered result correctly.

## 6. Individual user: common layout and fixed mobile footer

**Current:** A duplicate, underlined Users heading appears below the SECTION Users navigation bar. Selected tabs have a filled background. Large empty areas push tab content toward the bottom.

**Target:**

- Remove the duplicate Users heading and its reserved space; retain the existing SECTION Users navigation bar.
- Place **Overview, Access, Payments, Credit, Devices** directly beneath that bar, in the same order.
- Use compact navigation tabs. Indicate the selected tab with an underline and distinct text colour, without a filled button-like background. Preserve keyboard/focus accessibility.
- Begin every tab's content just below the tabs with a small, consistent gap. Remove excessive spacing between content blocks and layout rules that push content to the bottom.
- On mobile, keep the action footer pinned immediately above the bottom navigation as content scrolls. Account for its height and the device safe area so no content or controls are covered.
- Keep current action-button styles and labels except Reset Access Settings, which is replaced below. One button spans the available width; multiple buttons share one horizontal row.
- Payments has no action footer. Adapt desktop layout consistently without imposing a mobile bottom-navigation offset where none exists.

| Tab | Content | Footer actions |
| --- | --- | --- |
| Overview | Keep Phone number, Phone ownership, Account status, Registered, Last login, Active devices and Access. Add phone copying; remove Account ID. | Edit Login; Delete or Erase |
| Access | Keep Paid Access, Current access and Free trial with their actual values. Keep the wording Current access. Apply the history/message changes below. | Grant Access; Manage Free Trial |
| Payments | Keep existing content and behaviour; move records or the empty-state message directly below the tabs. | None |
| Credit | Keep Spendable credit, Recorded balance, Total credited, Total used, Wallet auto-renewal and Credit History. Move content up. | Correct Credit |
| Devices | Keep existing device details and behaviour; remove the empty area above them. | Log Out Devices |

## 7. Access history, Grant Access and Manage Free Trial

### Access history and Grant Access

Remove this explanatory message: **Eligible signed-in members have premium access. Purchases and new renewals are paused.**

Replace View History and its separate dialog with an inline access-history list below the access summary. Use the shared automatic pagination/loading behaviour and retain the useful history information.

In Grant Access, make **Reason optional** in both frontend and backend validation. An empty reason must not prevent a grant. Retain the plan choices (Starter, Basic, Pro, Custom access), duration input, estimated dates, review checkbox, confirmation and other existing behaviour.

### Replace Reset Access Settings

Remove the old Reset Access Settings entry point/dialog and obsolete code dedicated to that interaction. Replace the footer action with **Manage Free Trial**. Do not remove access logic still used elsewhere.

The new dialog must clearly offer the following three actions for the selected user, show the current effective trial status and preview the resulting start/end time before confirmation.

| Action | Required calculation and effect |
| --- | --- |
| Adjust existing trial | Set the trial's total duration while retaining its existing start timestamp. End = existing start + chosen duration. This is a total length, not additional days from today. An expired trial can become active if the new end is in the future. |
| Start new trial | Start a fresh trial at the confirmed server time for the chosen duration. Discard the old remaining time; do not add it to the new duration. This works for active, expired or ended trials. |
| End trial | End free-trial access immediately. Setting duration to zero has this same explicit effect. |

Rules:

- Minimum positive duration: **one day = exactly 24 hours**. Do not impose an arbitrary maximum number of trial days. Validate finite, non-negative supported values and handle storage/date limits safely.
- Example: an original seven-day trial has expired. On day eight, changing its total duration to fourteen days sets its end to **original start + fourteen days**, not today + fourteen days.
- Shortening an existing trial to an endpoint already in the past leaves it expired.
- A per-user trial override takes precedence over the global trial default. A zero/ended setting is an explicit override and must never fall back to the global allowance.
- Global defaults apply only when no individual override exists. Subsequent global changes must respect existing individual overrides.
- Preserve a stable start timestamp for an existing trial; inspect how default trials are anchored before migration. Where the existing default starts at registration, preserve that anchor. Do not reset the clock merely by opening the dialog.
- Ending or adjusting a trial must not cancel or alter an active paid subscription. Without an effective trial, protected paid features require valid subscription access under the existing access rules.
- Apply the same calculation to server-side access enforcement and displayed status. Persist changes reliably, preserve appropriate history/auditing, prevent duplicate submission, and update the Access summary/history promptly.

## 8. Credit and other admin screens

**Correct Credit:** Make Reason optional in both form and backend validation. Keep the amount/currency input, before/after balances, review checkbox, signed-correction behaviour, existing UGX 500,000 limit and other existing controls.

**Other screens:** Admin Overview, Payments, Codes, Referral Review, Plans and Settings otherwise retain their existing content and business behaviour. Apply the shared search/list improvements wherever relevant. Explicitly include Referral Review lists and Audit in automatic scrolling and the shared Load More implementation.

**Settings floating labels:** The Contact label and Phone number outlines currently cross through the floating label text. Fix the shared affected input styling so the top border has a clean gap behind the complete label, with small horizontal clearance and a matching background. Keep labels readable in existing themes and focus states. No broader input redesign is requested.

**Analytics loading:** Preserve its design and functionality. Eliminate the initial blank-content experience: render the page structure and appropriately sized loading placeholders immediately, then populate data. Retain existing content during background refreshes where appropriate. Investigate data-fetching, caching and rendering bottlenecks to reduce the actual wait, minimise layout shifts, and provide clear error/empty states.

## 9. Verification and completion

Use focused checks for the behaviours changed; avoid unrelated rewrites or a new test suite for cosmetic edits.

- Verify mobile and desktop search layouts, zero/multiple actions, label visibility, tab spacing, footer clearance and floating-label gaps.
- Verify auto-loading, retries, confirmed exhaustion, query changes, selection/scroll preservation and absence of duplicate rows or requests.
- Demonstrate Users list/count updates and Password Requests live updates without refresh; report the observed update delay.
- Verify all three copy locations, full international-number copying, feedback and no accidental row activation.
- Open a generated Excel file and verify its format, columns and phone-number text values. Check all three export scopes, including records beyond the loaded page.
- Verify both dialogs accept a blank Reason while retaining their other validation and safeguards.
- Verify trial extension versus restart, zero/end override, global-default precedence, exact 24-hour duration, shortened expiry and independent paid access.
- Verify Account IDs/admin-note editing no longer appear, internal IDs still function, and other admin features remain intact.

Complete the implementation, run relevant existing checks, and report the shared components changed, screens updated, meaningful verification results and any genuine unresolved limitation.

