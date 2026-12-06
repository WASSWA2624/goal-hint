# GoalHint — Community & Communications Implementation

## Objective

Improve community growth and user engagement through lightweight, configurable in-app communications while preserving GoalHint's primary purpose as a football prediction app. Implement the requirements below and the separate Password Requests search correction.

## 1. Implementation principles

- Inspect the current codebase, schema, tests and project documentation before changing anything. Treat the actual implementation as the source of truth; verify documentation against it.
- Make the minimum necessary changes. Extend canonical components, services, APIs, schemas, utilities, state management, validation, authorization, scheduling, analytics and design tokens. Do not create parallel implementations or introduce unnecessary dependencies, workers or abstractions.
- Preserve existing navigation, layouts, functionality, security, user data and business rules unless a change is explicitly required below. Do not alter prediction, fixture, odds, slip, subscription, payment or wallet logic.
- Keep interfaces compact, clear and responsive on mobile and desktop, in both light and dark themes. Minimize wording, controls and visual clutter. Use sensible defaults and reveal advanced settings only when needed.
- Avoid performance regressions, excessive polling, unnecessary API calls, database queries, re-renders and public bundle growth. Optimize images and load admin-only code only in the admin workspace. Communications must fail independently of the core app.
- This prompt is self-contained; screenshots are not required. Implement and test in the existing project conventions. Do not deploy to production without separate authorization.

## 2. Community

### Preserve the existing interface and settings

Retain the Community navigation item, manual **Join our community** dialog and **Admin → Settings → Community**. Preserve the global public visibility switch, existing platform entries, individual visibility switches, URL configuration, validation and save/undo behavior. Show only enabled destinations; preserve existing handling of unconfigured destinations and platform handoffs.

The public dialog is a centered, rounded modal over a dimmed background. Its header uses the existing themed surface, with the community icon and title on the left and Close on the right. Each destination has its platform icon, name and short subtitle on the left and a compact action and chevron on the right (e.g. **WhatsApp Channel**, “Follow our updates”, **Follow**). Retain the existing component and theme styling rather than recreating it. Do not add a public navigation item.

Uganda is the initial community. Preserve the current configuration rather than creating separate communities now; avoid hard-coding Uganda in new logic that would prevent future country-specific communities.

### Automatic invitations

Replace the current permanent suppression after a reported join with the following rules:

| Visitor | Default automatic invitation behavior |
| --- | --- |
| Unregistered | Once every new app visit, regardless of previous visits or reported membership. No cross-visit cooldown. |
| Registered, not a frequent visitor, never reported joining | At most twice in any rolling 24 hours, at least 12 hours apart. |
| Registered, frequent visitor | At most once every rolling seven days, regardless of join response. |
| Registered, reported joining | At most once every rolling seven days. |

Apply the weekly rule before the more frequent registered-user rule. Measure intervals from the last actual invitation impression/claim, not from midnight or dismissal. Preserve cooldowns across reloads, tabs and devices for registered accounts. Use existing server-side claim/transaction protections and handle repeated attempts safely. Make registered reminder intervals and the frequent-visitor threshold configurable in Admin, with the agreed defaults above. If no existing frequent-visitor definition is suitable, use activity on at least three distinct days in the preceding seven days as an initial configurable default; this is a proposed implementation default, not a previously agreed threshold. Reuse available registered-account activity information.

For guests, a new visit means a fresh app entry, not a route change, a render, a tab focus event, or a return from following a link during the same visit. Use only temporary visit-level state to prevent repeated invitations during that visit; retain only minimal handoff state if necessary to complete the existing confirmation flow. Do not introduce guest contact capture, persistent guest membership profiles, new visitor fingerprinting or cross-visit behavioral profiling. Do not reduce guest frequency based on repeat visits.

Keep invitations conditional on enabled Community settings and usable configured WhatsApp destinations, following existing eligibility rules. Manual Community access remains available whenever the existing public feature is enabled, independently of automatic reminder limits.

### Joining and returning

Keep the existing external WhatsApp handoff and return confirmation: **Did you join our community?**, with Yes and No. Yes records self-reported membership for an identified account, not verified membership, and changes the invitation frequency to weekly; it must not permanently stop reminders. No leaves membership unconfirmed and does not reset the invitation cooldown. Dismissal is not membership confirmation. Retain existing secure account and attempt reconciliation as applicable; a guest response must never suppress future guest visits or be treated as verified membership.

Do not attempt to extract WhatsApp followers' contacts or infer channel membership from a click, a saved phone number or ordinary app activity. Registered contacts already exist through registration; do not create another contact database or collect contacts from unregistered visitors. No external bulk messaging or WhatsApp membership-verification integration is in scope.

## 3. Admin Communications

Add a single **Communications** section to the existing Admin navigation/workspace. Use one shared communications model and delivery mechanism for:

- Announcement (default type)
- Meeting
- Training
- Maintenance
- Urgent alert
- Advertisement

### Management interface

Mirror the existing Admin Users list/detail workspace: searchable list, automatic search as the administrator types, filters, sorting, status indicators and existing pagination/Load More behavior where appropriate. Reuse the responsive list/detail pattern (desktop panes where suitable; mobile detail with return to the same list context). Show concise identifying information, type, status, schedule and priority; expose full content, configuration and analytics in Details.

Provide **Create** prominently; consolidate applicable row actions into a compact menu instead of duplicating buttons. Support view, edit, duplicate, save draft, publish, schedule, suspend/resume, cancel, archive and delete with confirmation. Only show actions appropriate to the current status. Prefer archiving previously published records to preserve analytics/audit history; permit authorized deletion according to existing retention and audit conventions. Do not display archived, suspended, cancelled or expired communications. A duplicate starts as a new draft with independent delivery history.

Allow authorized administrators to amend or withdraw published communications promptly; edits must not accidentally reset all dismissal/impression records or resend messages. If a material revision needs redisplay, support an explicit administrator choice using the same delivery rules.

### Create/edit page and presets

Open a dedicated, vertically arranged creation/edit page within the Admin workspace, not a small form modal. Use existing labeled inputs, dropdowns, multi-select pickers and buttons. On compact screens, stack fields in one column; group related fields on desktop only where space permits.

Arrange sections in this order:

1. **Type and preset:** A single-select dropdown labeled **Communication type**, defaulting to Announcement. A second **Preset** dropdown lists the selected type's system default and compatible custom presets. Selecting a type loads sensible defaults and reveals only its relevant fields. Selecting a preset pre-fills configuration; protect unsaved edits from accidental replacement.
2. **Content:** Optional title, optional formatted body (at least one required), and optional action settings. Show type-specific content fields only when applicable.
3. **Audience:** User categories, countries and page targeting. Default to everyone, all countries and all pages.
4. **Schedule:** Publication and expiry, event time fields where applicable, and reminders/display windows.
5. **Advanced:** Collapsed by default; priority, frequency limits, dismissal/acknowledgment rules and other nonessential controls.

Use short labels. At the bottom, provide **Preview**, **Save draft**, and the appropriate **Publish** or **Schedule** action using existing footer patterns. Reuse one form for create and edit.

System presets should cover all communication types and supply appropriate delivery settings. Administrators can create, save, rename/edit and delete their own reusable presets. A preset may define targeting, schedule rules, priority, dismissal, action defaults and formatting. Editing a communication must not change its source preset; modifying a preset must not silently change previously created communications.

### Content and preview

Use a lightweight rich-text editor or extend an existing suitable editor. Support headings, paragraphs, bold, italic, underline, bulleted and numbered lists, text alignment and safe hyperlinks. Do not allow unrestricted CSS, scripts or arbitrary HTML. Use existing typography, spacing and theme tokens.

Allow a customizable optional action button label and safe destination URL; hide the raw URL from the normal dialog presentation. Meetings and training use **Join meeting** or an equivalent configurable action linked to the external meeting. Informational messages can have no action. Ads may include an optional optimized image and action. Validate content and links on the server; sanitize rendered rich text.

Provide a live preview using the exact public dialog renderer and theme tokens, with mobile/desktop and light/dark previews. Preview must not publish, navigate to external links, count impressions or mutate delivery state.

## 4. Targeting and scheduling

### Targeting

All dimensions must match for automatic delivery. Within a selected list, match any selected value; use canonical definitions rather than duplicate business logic.

- **Audience:** Everyone, unregistered visitors, registered users, registered users without active paid access, active subscribers and expired subscribers. Allow appropriate multi-selection. Derive effective subscription/access state from existing services and distinguish expired from never subscribed.
- **Countries:** All (default), include selected countries or exclude selected countries. Provide a searchable multi-country picker. Reuse the existing country-resolution/analytics mechanism; do not require precise GPS or introduce guest identity storage. Explicitly handle unknown country: include by default for All/Exclude, exclude for Include, with an optional override where needed. Do not claim IP-derived location is exact.
- **Pages:** All (default), include selected pages or exclude selected pages. Use a predefined searchable list derived from canonical routes/aliases (e.g. Login, Matches, Slips, Slip Builder, Performance, Account). Match localized/dynamic routes correctly. No raw URL entry is necessary for page selection.

Page targeting applies to all automatic display attempts; navigating does not reset frequency restrictions. The default is eligibility on any page, not a hard-coded page blacklist. Independently suppress automatic dialogs during critical operations such as payment processing, sensitive submissions and other protected transactions, even on an otherwise eligible page. Re-evaluate when the operation ends or a permitted page is reached.

### Scheduling

Support publish now, scheduled publication, expiration, optional event start/end, custom reminder offsets before/at/during/after an event, custom absolute reminder times, recurring schedules and display windows. Provide simple preset defaults and optional advanced adjustments. Allow administrators to schedule during peak hours using the existing analytics reports; no separate peak-hour tracking system is needed.

| Type | Default reminder behavior |
| --- | --- |
| Meeting / Training | On publication; 24 hours, 1 hour and 10 minutes before start; and at start. Stop at event end or cancellation. |
| Announcement | Show once during its publication window; stop after dismissal. |
| Maintenance | On publication and shortly before maintenance begins; expire after maintenance ends. |
| Urgent alert | Show promptly during its publication window; default to a single display/dismissal, with optional explicit acknowledgment and configurable recurrence. |
| Advertisement | Low-priority campaign with a finite display window and configurable impression/frequency limits; no repeated display after dismissal within its current reminder window. |

For unspecified default timing, propose 30 minutes before maintenance and at most one automatic ad impression per registered account per rolling 24 hours across campaigns, or per guest visit; keep these defaults configurable. Do not schedule reminders before publication; skip duplicate, obsolete or expired slots. If a user was absent, present the latest relevant eligible reminder on return rather than replaying a backlog. If an administrator explicitly configures a post-event follow-up, treat it as a separate eligible reminder within the chosen expiry; never present an ended meeting as joinable. Cancellation or suspension stops pending deliveries. Handle event and campaign time zones explicitly (default Africa/Kampala), store timestamps unambiguously and honor local time-zone rules for recurring windows. Do not confuse the football reporting-day cutoff with communication schedules.

## 5. Centralized dialog delivery and conflict resolution

### Runtime behavior

Extend the existing shared automatic-dialog coordinator, including Community invitations. All automatic communications compete for one slot; never stack or overlap them, interrupt existing user-opened dialogs or block critical operations. Manual user actions retain precedence. Use the existing lifecycle/navigation and state-management mechanisms.

Default priorities, adjustable in Admin: **Urgent** = urgent alerts; **High** = meetings, training and maintenance; **Normal** = announcements; **Low** = ads and community invitations. When several communications are eligible, show the highest priority first. Break ties by the earliest relevant event/deadline, then a deterministic stable order. Do not replace an already visible dialog mid-interaction. After dismissal/action, release the slot and allow the next eligible communication only after a short configurable gap. Use a sensible initial gap (e.g. 60 seconds) and cap cumulative advertising frequency so multiple campaigns cannot create a stream of ads.

Recheck publication/status, schedule, targeting, current operation, dialog availability and impression eligibility immediately before displaying. Defer rather than lose eligible communications when blocked; discard expired reminders. Deduplicate account-level scheduled impressions across sessions/devices using existing transactional/idempotency patterns. For guests, enforce applicable rules only within the current visit without persistent identity or cross-visit tracking; never promise unique guest reach or cross-device guest deduplication. No forced reload should be required for updates, cancellations or newly published messages; reuse existing lightweight refresh/invalidation patterns.

### Public dialog and state preservation

Reuse the existing centered, rounded Community-style dialog surface, themed header, dimmed overlay, close control at top right and compact body/action area. On mobile fit the viewport and safe areas; keep content scrollable if needed and actions accessible. On desktop use the existing bounded dialog sizing. Optional title/body/action should not leave empty layout gaps. Use the same style in both themes and clearly label sponsored content **Advertisement** or **Sponsored**.

All pop-ups must be dismissible, with no forced join/acknowledgment. An optional acknowledgment button records explicit confirmation, distinct from close/dismissal. A dismissal suppresses that reminder slot (or the whole message for once-only delivery); future configured reminders can still appear. Do not infer that the message was read or an event attended from dismissal or a link click.

Preserve the underlying route, scroll position, open controls, draft inputs, selected filters, generated slips and other unfinished work. External action links should open in a separate browser tab or via the existing native external-link bridge. Returning must restore the original context without resetting drafts; avoid route replacement, component remounts or unnecessary reloads. Verify the browser and Flutter/Windows host paths where supported.

Do not create a public communications history page, extra navigation tab or a parallel notification inbox. Preserve the current private Account Notifications functionality unchanged. Communications are supplementary to football predictions, not a new primary user workflow.

### Conflict warnings in Admin

During create/edit, evaluate potential collisions with existing published or scheduled communications when relevant settings change, using the same canonical schedule, audience, country, page and priority rules as runtime delivery. Overlap requires a possible common audience/page and display window; overlap alone is not necessarily an error.

Surface results in a compact, dismissible warning dialog (not inline notes that alter the form layout). Avoid repeatedly interrupting the administrator during field editing; show detected conflicts at a meaningful review step before publishing/scheduling, and recheck immediately before committing. Include conflicting title/type, overlapping time and targeting, priorities and which takes precedence. Offer **Adjust** (return to the unchanged draft) and **Proceed** (confirm intentional overlap). Warnings are informative, not blockers for valid configurations; runtime arbitration still resolves conflicts.

## 6. Analytics, control and security

- For each communication, show impressions, unique identified accounts reached, dismissals, explicit acknowledgments, action-button clicks and click-through rate (clicks / impressions × 100; handle zero impressions). Reuse existing analytics/event infrastructure; clearly distinguish total impressions and identified reach from guest aggregate counts. Do not create persistent guest profiles solely for analytics. Count actual renders and actual user actions idempotently; exclude previews and failed claims. A click is not proof of joining a channel, attending a meeting or completing an external action.
- Use existing Admin analytics to understand peak activity; keep campaign analytics within the Admin workspace. Ads must be labeled, low priority by default and subject to bounded per-campaign and cumulative limits. Do not introduce third-party ad tracking or ad-network integrations.
- Provide one global Admin switch to suppress all automatic communications, including community invitations, without deleting settings or preventing manual Community access when independently enabled. Retain the existing Community visibility switch. Changes should take effect promptly without requiring a manual public refresh.
- Enforce existing owner/admin authorization on all management pages, APIs and mutations; use existing audit conventions, session checks and same-origin protections. Serve only currently eligible public content and never expose draft content, other audience members or private analytics. Validate all schedule inputs, links and rich text server-side. Respect existing privacy, retention and account-erasure mechanisms. If communication data cannot be loaded or validated, skip display and keep the rest of GoalHint functioning.

## 7. Separate correction — Password Requests search

In **Admin → Password Requests**, change the search behavior so that results update automatically as the administrator types a phone number or other supported search term, matching the existing Admin Users search behavior. Reuse the existing search bar, debounce/cancellation, query validation, filtering and pagination mechanisms where applicable; do not require clicking Search. Preserve current filters, manual search/Enter behavior if already supported, selected record/context, badge refresh and authorization. Prevent stale responses from replacing newer results and avoid excessive requests. No unrelated changes to password recovery or approval flows.

## 8. Existing implementation reference points

These references are documented in the supplied `docs.zip` and `implementation-docs.zip`; verify actual paths and behavior in the repository before editing.

- `docs/APP_OVERVIEW.md`, `docs/app-write-up.md`: current navigation, account and community overview.
- `implementation-docs/authentication.md` — Community invitations: `next-js/src/components/navigation/community.tsx`, `community-invitation.tsx`, `community-invitation-flow.ts`, `community-invitation-storage.ts`; `components/ui/automatic-modal.tsx`; `domain/community.ts`; `components/admin/settings-community-editor.tsx`; public `/api/community`, account `/api/account/community`, `server/members/member-community.ts` and existing settings/authorization.
- Existing `SubscriptionSettings.communityVisible` / `communityLinks` and `MemberAccount.communityInvitedAt`, `communityInvitationId`, `communityAttemptId`, `communityJoinedAt`: extend or migrate safely only as necessary. Preserve existing account confirmations as self-reported status, not permanent suppression; check account-erasure handling.
- `implementation-docs/ui-implementation.md`: protected owner workspace, shared theme tokens, control geometry, dialogs, route-scoped state, navigation, `components/admin/record-workspace.tsx`, `user-workspace.tsx`, `user-directory.tsx`, shared `components/ui/search-bar.tsx`, refresh and native host integration. Reuse the documented 64rem desktop breakpoint and existing accessible control sizing.
- `implementation-docs/server-management-and-worker-optimization.md`: existing owner read scheduling and bounded polling. Avoid duplicate polling or new background jobs without a demonstrated need.
- `implementation-docs/deployment-and-version-control.md`: existing Password Requests page/editor, security, migration and browser verification patterns. Preserve the existing payment and private notification behavior described in `implementation-docs/payments.md`.

## 9. Acceptance and delivery

Verify with automated unit/integration and browser tests using the existing test infrastructure:

- Community visibility/link configuration; guest visits versus in-visit navigation and handoff return; registered rolling intervals, frequent-user precedence, reported joins, account-wide concurrency, disabled settings and existing data migration.
- CRUD, draft isolation, presets, content validation, preview parity, all combinations of audience/country/page filters, unknown country and subscription eligibility.
- Publication/expiration, time zones, recurring and event-relative reminders, late visits, edits/cancellations, priority ties, conflict warnings, duplicate prevention and the global switch.
- Dialog dismissal/action handling, no overlapping dialogs, no critical-operation interruption, no state loss during Slip Builder or other form interactions, mobile/desktop and both themes, browser/native link return.
- Analytics accuracy and privacy, owner authorization, unsafe-link/content rejection, communication failure isolation and automatic Password Requests search including stale requests.
- Compare before/after app bundle sizes, requests, relevant database queries and interaction responsiveness, including a representative low-end mobile profile. Resolve material regressions and run existing regression checks for core app functionality.

Update affected project and implementation documentation. Summarize changes, files touched, migrations, reused components, tests and measured performance impact. Explicitly report any unmet requirement, assumption or unresolved risk. Keep the final implementation focused on the requirements above.
