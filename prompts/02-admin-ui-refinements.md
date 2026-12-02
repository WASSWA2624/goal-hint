# GoalHint: UI and admin refinements

## Execution context from current GoalHint documentation

### Source precedence and continuity

Read `AGENTS.md` (when present), `docs/APP_OVERVIEW.md`, relevant parts of `docs/app-write-up.md`, and the matching topics in `implementation-docs/` **before** changing code. These are reference snapshots supplied for context, **not proof of what is running now**. Check the current repository, effective configurations, migrations, tests and (where authorized) active deployment. Prefer verified current behavior over older design prose. Implement this prompt in the agreed sequence after the preceding prompt(s), reuse their changes, and do not regress another stage. No screenshots are supplied or required; inspect the actual components and responsive styles. After implementation, update the affected existing implementation documentation according to `AGENTS.md`, accurately recording *implemented and verified* behavior, not proposals. Do not edit the supplied reference ZIP archives.

This is **Step 02**, after performance optimization. Relevant references: `implementation-docs/ui-implementation.md`, `subscriptions.md`, `authentication.md`, `server-management-and-worker-optimization.md`, `payments.md`, `wallet-and-referrals.md`, and `docs/APP_OVERVIEW.md`. Verify actual code paths, including documented `src/components/ui/show-more.tsx`, `use-append-request.ts`, `src/components/admin/user-workspace.tsx`, `user-directory.tsx`, `user-access.tsx`, `src/components/ui/controls.tsx` and the underlying endpoints; paths may have changed.

Documented current behavior that this task intentionally **changes or extends**:

- A shared **Show More** component and append hook already serve several lists; the Users directory calls it **Load More**, and Builder can reveal additional *in-memory* cards without a new build. Extend that shared infrastructure for scroll-triggered continuation, rather than introducing duplicate pagination systems. Preserve server-backed versus in-memory behavior, URL/query identity, server-confirmed exhaustion and premium access checks.
- Admin Users already does quiet synchronized directory/total revalidation, initially about **30 seconds**, and restores selection, open details and scroll context. Improve the observed responsiveness using the Step 01 mechanisms; do not treat live updates and loading the next page as the same thing. Other surfaces already use periodic refresh; avoid parallel uncoordinated polling loops.
- The owner workspace already has an adaptive record pane, floating-label Users search, a toolbar, and a responsive tab overflow menu. The requested layout changes supersede those *specific appearances* but must keep selection, navigation, focus, safe areas and accessible mobile/desktop behavior.
- Access management already supports **Adjust Trial**, **Reset Access Settings**, a nullable per-account `trialOverrideDays` field and audited periods. The new **Manage Free Trial** workflow replaces the identified UI/behavior; review period ownership, original start anchoring, already-consumed trials, global defaults, paid/referral/manual grants, non-overlap safeguards and locked transactions before modifying any schema or logic. **Start new trial** must not silently extend a paid period or erase accounting/history. A `0` individual trial override is a deliberate ended state, not “inherit global default.” Keep unchanged grant duration and safety rules unless expressly changed below.
- Password recovery is an **administrator-verified/manual delivery** flow with Link Generated / Completed / Expired status and a 24-hour reset link. Search, filters and live queue refresh must not weaken verification or change that delivery/expiry process. Existing internal account IDs must remain usable for routing, search, database joins, paging and audit; remove their **visible labels**, not their identity.

**Dependency:** Preserve the Step 01 optimizations. Step 03 standardizes display names without redesign; Step 04 later reuses the revised shared dialogs and pagination without undoing the Step 02 UI changes.

Implement the following changes in the existing GoalHint app. This specification is self-contained; no screenshots are supplied or required. Inspect the existing rendered components and styles. Preserve unrelated features, permissions, business rules, themes and page content. Adapt the changes to mobile and desktop.

## 1. Inspect and reuse the existing implementation

Find the actual routes, shared components, pagination utilities, data-fetching/cache logic and access calculations before editing. Audit all search inputs and paginated lists across the app. Extend existing components where suitable; remove replaced implementations and dead imports. Apply shared changes globally and the named screen changes only to their intended screens. Complete the UI, backend validation and data-flow changes together.

## 2. One reusable search component throughout the app

**Current (verify against the code):** Users has floating-label search and Filters, Manage and Add User controls that can appear on a separate row at compact widths. Payments provides the desired bordered search input with an attached pale-blue search-icon button and an adjacent Filters action. Reuse the existing visual/control primitives, not a screenshot reconstruction.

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

- Automatically request the next eligible batch (or reveal the next in-memory slice where applicable) when scrolling near the end of the loaded list. Keep Load More available as a manual trigger while more records exist; do not accidentally trigger a second build or bypass viewer authorization.
- Use the same background as the list (white in the shown light theme), a visible border and the list's available width. Support the existing themes.
- Idle: downward arrow and **Load More**.
- Loading: a loading indicator, **Loading more**, and three animated dots after the text.
- Failure: show a concise message, keep existing rows visible and retry temporary failures automatically with increasing delays and a sensible maximum retry interval. Prevent rapid or overlapping requests; handle permanent errors appropriately.
- End: hide Load More only when the server confirms there are no more records. A failed request must never be interpreted as an empty/end-of-list response.
- Append batches without duplicate records, full-list flicker, lost selections or scroll jumps. Reset pagination correctly when search/filter criteria change, and ignore stale responses from previous criteria.
- Stop obsolete observers, requests and retries when the list unmounts or its criteria change. New live records may still appear after pagination reaches the end.
- Use ordinary asynchronous fetching and the existing pagination architecture. Add a worker only if actual application work justifies it; a dedicated worker is not required solely for pagination.

## 4. Admin Users list, copying and export

### Layout, selection and removals

- Use the shared search row with Filters, Manage and Add User.
- Separate the **Select All** checkbox label and the selection count with a thin vertical divider and spacing: **Select All | 100 selected**. The count is separate status text. Hide the divider/count when nothing is selected.
- Remove each user's three-dot menu and its Edit admin note action.
- Remove admin-note editing throughout the app and all code dedicated **only** to that feature. Keep unrelated audit/history records, existing historical note data required for compliance, search behavior unless independently superseded, and the transaction Reason fields described below.
- Remove visible **Account ID labels/values** throughout user-facing and owner UI; use phone numbers as the displayed user identifier. Retain internal IDs needed for routes, lookups, filtering/search compatibility, database relationships, stable pagination, authorization and audit. Do not leak sensitive identifiers in exports.

### Advanced Filters — Admin Users (specific redesign)

**This applies to the existing Admin → Users advanced-filter interface, not to new dashboard summary cards or a new table.** The previously discussed categories (account status, access, packages and last login) belong **inside Advanced Filters**, not as a new strip of totals above the directory. Inspect the running code, query handlers, schema/enums and existing filter UI before editing. Use the **actual currently supported filter values and semantics**, rather than guessed status names or hard-coded options.

- **Account status:** Let admins filter by each genuinely supported account status (including active/inactive/blocked or other states **only if they actually exist**). Do not confuse account state with subscription state.
- **Access / subscription status:** Expose the real effective-access statuses supported by the app (for example free, trial, paid or expired **only when verified**). Preserve the difference between access rights, subscription status and account status rather than merging unlike values.
- **Packages/plans:** Allow filtering by each actual available package or access tier (for example Starter, Basic or Pro where configured), with an explicit **No package** condition for accounts without an assigned package. Do not conflate a package name with whether paid access is currently active.
- **Last login:** Offer an understandable, accessible date/range or recency control (including never logged in if the data/model supports it), with unambiguous timezone and boundaries. Preserve the existing server's definition of last login.
- **Usability:** Redesign the excessive dropdown-only presentation. Choose appropriate compact, clearly labeled controls—such as grouped choices/chips, radio buttons or checkboxes for appropriate single/multiple selections, and date-range inputs for last login. Use dropdowns only where they are genuinely the better control. Keep filters logically grouped, readable on mobile and desktop, and operable by keyboard/screen readers. Show active selections, provide Clear/Reset and Apply (or reuse the existing equivalent), and allow reopening without silently losing applied criteria.
- **Correctness:** Wire every displayed choice to verified existing server-side filtering; combine filters consistently with the application's established search semantics **before** pagination, and ensure displayed results/counts match the applied criteria. Preserve permissions, selection handling, cursor resets, cached/live updates and search state. Ensure a No package filter is based on actual entitlement/package data rather than invented labels.
- **No unnecessary summaries:** Do **not** add cards/totals for active users, inactive users, administrators or other filter values at the top of the Users directory merely to represent these filtering options. Preserve existing legitimately used counts and the distinct **Select All | N selected** indicator below.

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

Generate a real **.xlsx** file through an authorized, bounded/paginated export path (not just the currently loaded browser rows). Include the available user summary fields: Phone number, Phone ownership, Account status, Registered, Last login, Active devices and Access. Use clear headers and dates/timezone formatting. Store phone numbers as text so the international prefix and digits survive Excel formatting. Do not include Account IDs, credentials or secret tokens. Handle cell values safely as data. Show export progress/loading and errors, prevent duplicate submissions, and use a descriptive dated filename.

### Real-time updates

The documentation records an initial ~30-second Users list/total refresh cadence; the user reports a similar lag, but current effective latency has not been measured. Inspect and improve the existing revalidation mechanism (and Step 01 live-update primitives) rather than assuming no live updates exist. The list and total must update together promptly after a user is added or relevant data changes, without manual refresh. Preserve search, filters, selection and scroll state. Keep this live-update requirement distinct from loading additional pages.

## 5. Password Requests

**Current:** A Refresh requests button sits above rows containing a phone number, timestamp and status, such as Link Generated, Completed or Expired.

**Target:**

- Remove Refresh requests.
- Add the shared search input with its attached search-icon button and a Filters action alongside it.
- Filters: **All** (default), **Link Generated**, **Completed**, **Expired**.
- Use the shared automatic list-loading behaviour and the row-level copy control.
- New requests and status changes must appear automatically while the screen is open, without refreshing or scrolling. Respect the active search/filter; update rows entering or leaving the filtered result correctly.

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
| Start new trial | Start a fresh trial at the confirmed server time for the chosen duration. Discard the old remaining **trial** time; do not add it to the new duration. This works for active, expired or ended trials, subject to preserving paid, referral and other independent issued periods, non-overlap/authorization rules, audit and idempotency. |
| End trial | End free-trial access immediately. Setting duration to zero has this same explicit effect. |

Rules:

- Minimum positive duration: **one day = exactly 24 hours**. Do not impose an arbitrary maximum number of trial days. Validate finite, non-negative supported values and handle storage/date limits safely.
- Example: an original seven-day trial has expired. On day eight, changing its total duration to fourteen days sets its end to **original start + fourteen days**, not today + fourteen days.
- Shortening an existing trial to an endpoint already in the past leaves it expired.
- A per-user trial override takes precedence over the global trial default. A zero/ended setting is an explicit override and must never fall back to the global allowance. Examine the current `trialOverrideDays` representation and issued-period ledger; a new storage field/migration is permitted only if demonstrably necessary to represent these semantics safely, with staging and rollback checks.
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
- Verify Advanced Filters populate actual account/access/package values; No package; last-login date and never-logged-in handling where supported; accessible compact controls; applied/reset state; filtered result counts and pagination; no invented directory summary cards.
- Verify auto-loading, retries, confirmed exhaustion, query changes, selection/scroll preservation and absence of duplicate rows or requests.
- Demonstrate Users list/count updates and Password Requests live updates without refresh; report the observed update delay.
- Verify all three copy locations, full international-number copying, feedback and no accidental row activation.
- Open a generated Excel file and verify its format, columns and phone-number text values. Check all three export scopes, including records beyond the loaded page.
- Verify both dialogs accept a blank Reason while retaining their other validation and safeguards.
- Verify trial extension versus restart, zero/end override, global-default precedence, exact 24-hour duration, shortened expiry and independent paid access.
- Verify Account IDs/admin-note editing no longer appear, internal IDs still function, and other admin features remain intact.

Complete the implementation, run relevant existing checks, and report the shared components changed, screens updated, meaningful verification results and any genuine unresolved limitation.
