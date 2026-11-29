# Goal Hint — Canonical Admin Users and User-Account Management Improvements

**Implementation prompt for a coding agent**  
**Requirements date:** 29 November 2026  
**Status:** Proposed implementation instructions for review; not a claim that changes are already deployed.

## 1. Assignment and non-negotiable constraints

Implement **only the agreed, canonical improvements** to the existing **Admin → Users** directory and **Admin → Users → selected user** workspace. The aim is a **complete but concise account-management experience**, using as little vertical space and as little new code as possible on both mobile and desktop.

**This is an augmentation of the existing codebase, not a redesign or rewrite.** Before touching code, inspect the actual current implementation, components, routes, data model, API contracts, tests, and relevant documentation. The coding agent will **not receive screenshots**. Use the repository as the source of truth for how the current interface is actually implemented; use this prompt for what must change.

### Hard rules

1. **Preserve all working functionality, security checks, business logic, data, and APIs**, except for the explicit canonical UI/behavior changes in this document. Removing a redundant visible control must never silently remove its business capability, audit history, or an unrelated pathway.
2. **Minimal diff:** extend, reuse, or relocate existing components and handlers before creating anything new. Do not rebuild Admin, Users, authentication, subscription, payment, wallet, device, or app navigation systems.
3. **No performance regression:** existing production performance is a concern. Avoid needless new requests, duplicate fetches, broad database scans, layout remounts, expensive client state, synchronous blocking, and added hydration cost. Improve rendering and data efficiency where it is feasible within this scope; measure rather than claim improvement.
4. **No functional drift:** do not change subscriptions, entitlement calculation, payment settlement, receipt reconciliation, financial ledger semantics, account registration, two-session enforcement, password recovery, notification delivery, public Matches/Slips/Builder, or Flutter-host integration, unless a narrowly scoped change is explicitly necessary here.
5. **No screenshots or visual guesswork:** identify existing UI elements by their component and usage; describe in the change report what was reused and what moved. Do not assume a particular CSS hierarchy or existing button from this document alone.
6. Follow repository `AGENTS.md`: keep web UI and logic in `next-js/`, use shared theme tokens and `theme.radius`, shared control height and row layout, consistent light/dark styling, persistent shell and value-only updates, shared `NavigationProgress` for foreground loading, accessible busy/error handling, and accurate updates to `APP_OVERVIEW.md` and affected `implementation-docs/` files.
7. Respect administrator-only access checks on **every read and mutation**, same-origin write protections, per-user authorization, confirmed request state, server validation, conflict detection, and existing audit/event records. A hidden or disabled button is never an authorization boundary.
8. **No production deploy by default.** Implement and test locally; use the repository's existing staging-before-production release flow only when separately authorized.

### Source precedence and code discovery

Read, in order: current repository source/tests and root `AGENTS.md`; current `APP_OVERVIEW.md`; applicable `implementation-docs/` topics; this canonical change request. The older `app-write-up.md` is historical and may contradict the reviewed November 2026 implementation; do not reinstate older phone-only sign-in, OTP assumptions, old prices, old paywall behavior, or old layouts. If code, documentation, and this request conflict, **preserve operational safety, report the specific conflict, and implement only the narrow canonical difference that can be implemented correctly**. Do not silently invent a new backend workflow.

Likely reference points *identified in the supplied documentation* (verify actual paths and interfaces in the repository):

- `next-js/src/components/admin/user-workspace.tsx`, `user-directory.tsx`, `user-directory-parts.tsx`, `user-detail.tsx`, `user-bulk-actions.tsx`, `record-workspace.tsx`.
- `next-js/src/server/admin/user-directory.ts`, `users.ts`, `users-http.ts`, `delete-user.ts`; `/api/admin/users`, `/api/admin/users/[id]`, `/api/admin/users/bulk`.
- `next-js/src/components/ui/controls.tsx`, `control-layout.ts`, `show-more.tsx`, `use-append-request.ts`, existing themed dialogs and selection checkboxes.
- `next-js/src/components/navigation/responsive-navigation.tsx` (existing overflow-to-**More** pattern), current Admin and public navigation control styling, `next-js/src/styles/theme.ts`.
- `next-js/src/components/admin/payments-editor.tsx`, `payment-review.tsx`, `checkout-review-view.tsx`, `next-js/src/server/admin/payment-review.ts` and existing payment-review mutations.
- Existing member/account/device/password services and Admin → Password Requests flow; `implementation-docs/authentication.md`, `subscriptions.md`, `payments.md`, `wallet-and-referrals.md`, `ui-implementation.md`.

These paths are investigation leads **not proof that the agent has inspected the live source**.

## 2. Target information architecture and appearance

Keep exactly these five **selected-user detail tabs** in this order:

**Overview | Access | Payments | Credit | Devices**

Do not add a sixth tab just to accommodate a new operation. Keep related actions in the related existing tab. Maintain current app branding, typography, widths, theme tokens, corner radius, spacings, navigation shell, accessibility, and component style wherever possible.

### Directory versus selected user

- **Admin → Users directory** remains the searchable/filterable, selectable, paginated list of accounts.
- **Selected-user detail** is the workspace for one account. It keeps the existing Admin layout. It should not duplicate fields in an oversized persistent user header, nor repeat a multi-row set of account actions below every tab.
- At the top of a selected account, keep the existing **Users** section heading/label, but make it a clearly interactive, accessible link back to the Users directory. This replaces the old dedicated full-width **Back to Users** control **completely**. No second back button or placeholder row.
- Put the five-tab navigation **immediately beneath** the Users heading, with restrained spacing. It must not be separated by a large identity card or duplicated information panel.
- Move persistent identity metadata (phone number, date created, last sign-in, session count, etc.) **into Overview** rather than showing it above every tab. This recovers vertical space for the active tab content.
- Selecting a tab changes the content and **its footer actions** without needless full-page remounts or losing the selected user. Keep scroll/focus behavior predictable.
- Returning to the Users directory restores the applicable **search query, filters, loaded rows/page, selection where safe, and scroll position** rather than resetting a previously viewed directory. Use existing route/state preservation mechanisms; don't introduce storage of private data in insecure browser surfaces.

### Responsive single-row tab navigation with More overflow

Use the existing app navigation's responsive **More** pattern, adapting it minimally to selected-user tabs:

- Tabs and overflow trigger occupy **one horizontal row** on mobile and desktop. No second row, no wrapping, no clipped labels, no hidden-but-inaccessible tabs, and no forced horizontal page overflow.
- Keep visible tabs in the agreed order. Measure **actual available width** (including viewport/side-pane resizing and text zoom); move only tabs that do not fit into the overflow dropdown. If all fit, do not show a pointless More trigger.
- **Desktop More trigger:** three vertical dots **plus the text `More`** to its right, matching the established main-app-menu affordance and control height.
- **Mobile More trigger:** three vertical dots **only**, with accessible label/title `More tabs`, correct focus ring, and sufficiently large touch area.
- The overflow opens a dismissible dropdown/popover showing the overflowed tab labels in the same order. It closes on selection, outside click/tap, Escape, and appropriate navigation/blur; focus returns to the trigger when dismissed.
- Clearly indicate the active tab, including if it resides within More (active trigger/selected menu item). Selecting an overflowed tab must preserve route, screen-reader semantics, and the active tab's exact content and footer.
- Reuse existing responsive navigation and dropdown primitives, theme tokens, focus management, arrow/keyboard controls where available. Do not copy the full global navigation into the Users workspace.
- Support future additional tabs **without** adding another row, but do not add any now.

### One-row contextual footer throughout

Render only actions relevant to the **current tab**, never the same five or six unrelated buttons on every tab. Each footer has **zero, one, or two buttons in a single row**, with existing control height, normal safe-area padding, and no wasted empty footer space. On narrow screens two buttons must fit without truncating key labels; use concise confirmed wording and existing responsive button styling. Do not make the footer taller to solve a layout problem.

| Tab | Footer actions | Notes |
| --- | --- | --- |
| **Overview** | **Edit Login** on the **left**; **Delete or Erase** on the **right** | The **only** tab that exposes Delete or Erase. |
| **Access** | **Grant Access** on left; **Reset Access Settings** on right | Access-specific changes only; never account deletion. |
| **Payments** | **No permanent footer action** | Review/edit decisions live within the selected applicable payment's details, reusing current secure workflow. Do **not** expose Delete or Erase here. |
| **Credit** | **Correct Credit** only | No Delete or Erase; no admin auto-renew enable/disable control in this tab. |
| **Devices** | **Log Out Devices** only | No Delete or Erase. |

A lone footer action should use the current design's appropriate single-button alignment/width and remain within **one row**. If a tab has no footer action, do not show a blank footer band.

## 3. Admin → Users directory: precise canonical changes

Keep the underlying existing user-directory query, status filters, paging, select-all behavior, identity/phone search, actions and permissions. Change the control layout—not the meaning of the directory.

### Search and toolbar

- Reuse the **existing Matches-style floating-label search input visual treatment**, if the repository's shared component supports it: same label animation, border/focus states, control height, theme colors, clear affordance and light/dark behavior. **Retain Users-specific search semantics** for phone, account ID, package, access code, payment reference and any currently supported private-note indexed search; do not replace with Matches' team/league search logic.
- **Mobile narrow layout:** row one is a **full-width search field**. Directly beneath, row two contains **Filters | Manage (gear) | Add User** in a compact aligned control row, reusing existing components and existing actions. The gear must remain understandable with accessible labeling; don't introduce a fourth toolbar row.
- **Desktop:** use available horizontal room and existing owner workspace conventions to keep search, Filters, Manage and Add User compact without overflow. Don't unnecessarily force the mobile two-row structure onto wide screens.
- Remove the visible **Refresh icon/button** from this Users directory toolbar (not from every admin screen). Keep the existing safe data-refresh capability as quiet background revalidation or a current route-level retry when an error occurs. Never create a new periodic aggressive poll.
- If `Add User` already has an authorized handler, retain and reposition it. If the existing repository does not provide an administrator-safe account-creation operation, **do not fake registration or bypass password/session checks**; report the gap rather than presenting a button that pretends to work. New backend creation is outside the minimal-layout scope unless a clearly reusable, authorized existing service exists.

### Selection and counts

- Reuse the existing square checkbox design consistently in user rows and header: **empty outlined square** when none are selected, **checkmark** for full selection, **dash** for indeterminate/partial selection. Use the same accessibility semantics and theme states.
- Selection summary row: **Select All checkbox on the left**, optional compact `N selected` close beside it, and the current result count (e.g., `N users`) aligned to the right. Avoid repeating the same counts in multiple blocks.
- **Select All selects only the users currently loaded** for the active query, including previously appended batches—not unseen server pages. Newly loaded rows are not silently selected; selection behavior for new batches remains explicit. Preserve existing clearing rules for changed query/filters/start page.
- Keep row checkbox taps separate from opening the selected user. Preserve current authorized bulk management actions inside **Manage**; don't duplicate all those actions in a permanent footer.
- Keep existing row identity, access badge, last login and current sort behavior. Do not worsen list density, selection hit targets or truncation.

### Incremental listing

- Keep the **shared Show More / append component and backend cursor behavior**. Visually use the previously agreed **full-width `Load More`** action at the bottom of the Users list (both mobile and desktop); while fetching show a loading indicator/`Loading More…`, with a bounded retry on failure. If changing only the label is needed, pass a local prop; **do not globally rename or alter the shared component** on unrelated screens.
- Append additional records without replacing already displayed rows, duplicate user IDs, scroll jumps or list remounts. Preserve loaded result order and accurately update the count. Do not load all users just to support Select All.
- Keep initial, empty-filter, network-error and authorization-error states distinct, and retain current data on transient background refresh failures.

### Notes and redundant controls

- Remove the redundant **Edit Notes** or private-note UI affordance in the user-detail experience **where safe and explicitly in this scope**. Do not erase stored notes, remove the legacy search field, break older audit references or blindly remove shared services/endpoints; confirm their uses first. Where removal would break other features, leave the data/service unchanged and suppress only the redundant entry point in the target UI. Do not introduce new notes panels.

## 4. Selected user → Overview

Overview is the **single compact account identity/status summary**. It replaces the former persistent, repeated identity header and should minimize duplicated information from the specialized tabs.

Arrange its contents in a restrained information grid on desktop and a compact, readable stack or two-column label/value layout on mobile, using existing information-card and row styles. Show **only verified existing values**; display `Not available` or an appropriate empty state when unavailable.

Suggested canonical information in Overview:

- Full registered **phone number**, phone verification/proof state, **account ID** where currently shown/needed, and account **created/registered date** with East Africa Time (EAT) where applicable.
- **Account status**, including currently blocked/active; this must not be confused with paid entitlement. A small, context-sensitive **Block / Unblock** action may sit **beside the account-status field** to preserve existing management capability without adding a third footer button. Reuse the current owner block/unblock handlers and confirmation, not a new role/authorization system. Do not show `Block Account` in the footer.
- **Last login** (EAT), active session/device count and essential sign-in facts. Keep full per-device information only in Devices; do not repeat device cards here.
- Concise **access status/source/expiry** at a glance if already available without another expensive read; full periods/history remain under Access.
- Any minimal wallet balance summary already present in Overview may remain as a small value, but detailed wallet totals, renewal status and ledger belong in Credit. Avoid duplicating the Credit tab's history here.

### Overview footer: Edit Login + Delete or Erase

**Left: `Edit Login`**. This opens **one compact dialog** presenting independent ways to:

1. **Change Phone Number**;
2. **Reset Password**; or
3. perform **both** in the same guided interaction.

Each operation is separately selectable, with clear fields, a review/confirmation step and result feedback. **Do not weaken existing recovery requirements**: the documented current password-reset process is an administrator-verified ownership check and a **single-use 24-hour reset link** through **Admin → Password Requests**; this is *not* an instruction for the administrator to set a secret password directly. Reuse existing number-change and password-request flows/APIs. Validate the new phone's format/uniqueness, reserved administrator constraints and associated session effects. If both are selected, sequence the existing operations safely, explaining any re-verification and session revocation; never send a link to an unverified/wrong number or fake an atomic outcome. If one succeeds and the other fails, report the actual partial result rather than claiming both completed.

**Right: `Delete or Erase`**. This is **account-level** and opens the **existing protected confirmation flow**, which distinguishes eligible **permanent deletion** from **privacy erasure**. Reuse established guards, impacts, retention warnings, auditing and owner permissions. Deletion/erasure may be blocked by verified financial transactions, outstanding requests, wallet ledger relationships, transfers or other dependencies. No attempt to bypass a block, silently purge money history or reinterpret this button as a tab-specific reset. Do not put this button anywhere else in the five-tab workspace.

## 5. Selected user → Access

This tab concerns the **selected account's entitlement**, not payments or account identity.

### Compact access summary

Display a compact, immediately understandable current access section, including the applicable state, source (**paid subscription, trial, referral time, administrator grant** or no entitlement), plan/duration if present, start/end instants, remaining time when relevant, and queued periods where supported. Avoid showing the same values in multiple large cards. Distinguish the global Paid Access switch from an individual entitlement: with Paid Access **Off**, an eligible signed-in member receives premium features while purchases/new renewals are paused; existing issued periods/history remain intact.

Show free-trial status clearly: active, expired, disabled or ineligible. If a member has never had a trial, distinguish this from an expired/consumed one. Avoid reissuing a one-time trial merely because settings changed or a user reopened the screen.

### History presentation

- Provide a compact **View History** affordance below or beside the access summary without repeating the page title.
- **Mobile:** tapping View History opens an appropriately sized **scrollable dialog** with the chronology of trial changes, grants/extensions/revocations, paid periods and referral periods, with their source, start/end, reason/actor when authorized and recorded timestamps.
- **Desktop:** tapping View History **expands an inline section beneath** the summary (this is intentionally different from Credit, whose individual records always use dialogs).
- Only load detailed history when necessary; use bounded continuation if history is long. Keep original immutable event/audit records and distinguish revocation from deleting the record.

### Grant Access

Footer **left `Grant Access`** opens the existing or adapted authorized **manual access** dialog. The administrator selects a plan or access type; show the default duration automatically from the selected plan, while allowing permitted manual editing of days within the backend's current validated bounds. Display the resulting effective start/end times and confirmation. **No payment amount, provider, receipt reference or fake transaction ID** is requested for a free admin grant. A reason may be optional if consistent with the existing secure grant contract; if the backend requires it, preserve that requirement. Reuse existing grant/extension services, their supported limits (documentation describes eligible extensions of 1–60 days), request idempotency, actor audit and notifications.

### Individual trial adjustment

Administrators must be able to modify the **selected user's** free-trial allowance separately from global trial days: extend it, shorten it, set remaining allowance to zero, or disable that user's trial. Show this as a **small inline `Adjust Trial`** control next to the trial status or a clearly named mode in the existing Access dialog—not a third footer button. Individual settings override the global trial duration **only for that user**. Preserve historically used trials and the original account creation eligibility record. Avoid altering valid purchased subscription periods, wallet funding, earned referral days or existing global settings. Require appropriate confirmation and audit for reductions/disabling. Build new persistence **only if** the current model cannot safely represent the override; choose the smallest auditable extension, migration and tests, not a parallel entitlement engine.

### Reset Access Settings

Footer **right `Reset Access Settings`** (not Delete or Erase) restores **individual administrative access/trial overrides** to the applicable standard eligibility rules. This action must:

- Preview exactly which **admin-only overrides or unexpired admin grants** would be cleared/revoked, and require an explicit confirmation; use existing revocation semantics for periods rather than physical deletion.
- **Never erase** historical trials, consumed one-time offers, legitimate paid/subscription periods, receipt/payment records, wallet ledger, referral history, audit trail or the member account.
- **Never grant another free trial** merely by resetting settings; recompute eligibility from original trial/creation history and the global setting.
- Record actor, scope, time and reason according to existing audit conventions; update the current access summary only after server confirmation.

If a current admin grant cannot be individually distinguished from a paid/referral period, do not guess or revoke it; expose the safe subset and report the limitation for review.

## 6. Selected user → Payments

This tab shows **only payment records belonging to the selected account**, reusing their existing secure review and detail data. It must **not** accidentally display the global all-user Admin → Payments queue. Both manual MTN MoMo/Airtel transfers and any current Flutterwave/wallet-related payment/purchase records should remain distinguishable where applicable.

### Summary, list, selection, details

- On tab entry, show a **compact payment-history list**, not a giant payment-details card. Each row should display the **date/time in EAT, UGX amount, provider/funding method, status and purpose/plan/top-up** where recorded. Show newest first according to the existing reliable ordering.
- Tapping a row shows full details: payment/request reference, reported versus verified amounts, transaction ID/provider, payer/recipient or other authorized identity, receipt evidence, status transitions, reviewer findings, dispute/shortfall/correction status, relevant plan/funding breakdown and audit history **when those values exist and the owner has permission**. Do not fabricate missing fields.
- **Mobile:** open payment detail/review in a **scrollable modal/dialog**. **Desktop:** show an **inline expandable detail region below the selected row**, while preserving the list and position. Reuse current Admin → Payments review components, mutations and permission checks rather than implementing a second payment decision engine.
- Preserve existing valid **Approve, Reject, Request Correction, ownership/dispute resolution, verified-shortfall, and other status-specific decisions** only when their current backend rules permit them. A completed/fully allocated payment is read-only where current invariants demand it. Keep concurrent-review/version checks and clear failure feedback.
- Preserve the previously discussed row **checkboxes**, **Select All** for **loaded** records only, and an optional `N selected` count; clicking a checkbox must not open the detail view. Use the same checkbox design as Users. **However, this selection must never trigger account-level deletion or a new unsupported financial bulk mutation.** Reuse an existing legitimate selected-record action if present; if none exists, selected rows are an inspection aid and no dangerous bulk action is invented. Explicitly report if payment selection lacks an actionable supported batch operation.
- Where payments extend beyond the initial view, use the shared full-width **Load More** continuation behavior. Retain existing records during loading/retry and respect query scope.

**Payments footer:** **no permanent footer action**. In particular, remove `Delete or Erase`, `Grant Access`, `Edit Login`, `Correct Credit`, `Log Out Devices` and other unrelated actions from this tab. Payment decision actions belong **inside the selected payment's authorized detail/review surface**. Never delete or overwrite verified financial records.

## 7. Selected user → Credit

Credit is the **wallet accounting tab**, distinct from payment receipts and distinct from **referral days**, which grant time rather than UGX money. Preserve current wallet accounting, reservations and auto-renewal behavior on the member side.

### Compact information area at the top

Use an economical summary (small grid on desktop; compact rows/cards on mobile) showing:

- **Available/spendable credit (UGX)**, prominently; also show **recorded wallet balance** and **reserved/held funds** if the backend records a material difference. A negative/debt state must not be mislabeled as spendable credit.
- **Total credited (UGX)** and **total used/debited (UGX)**, consistently defined from the wallet ledger and not double-counted. If totals need a new aggregate, calculate on the server efficiently with existing indexed/ledger data; do not fetch the entire history to sum in the browser. Clearly distinguish true credits, refunds/reversals and signed corrections when producing totals.
- **Wallet auto-renewal: On / Off** as **read-only** for administrators in this tab. **The member controls enrollment/settings**, and the administrator must not receive an editable toggle or new enable action here. Preserve existing renewal-enforcement services and their security/paused-sales rules; if the repository includes an older administrator `turn off renewal` action, do not remove its backend safety mechanism, but do not surface that toggle in the canonical Credit view.
- Any relevant debt/reservation warning in a compact readable presentation. Do not silently hide important financial states merely for visual density.

### Credit history (specific mobile/desktop difference)

Under the summary, place **Credit History** with an accessible expand/collapse chevron/heading:

- **Mobile:** the Credit History section is **collapsed by default**. Opening it reveals the **five most recent** wallet-ledger entries, newest first.
- **Desktop:** the Credit History section is **expanded by default**, initially showing the **ten most recent** entries. It may still be collapsed manually.
- A compact list entry shows date/time EAT, **signed added/deducted amount**, kind/source (top-up, purchase, auto-renewal, administrator correction, reversal/transfer as applicable), and resulting balance when recorded.
- When additional entries exist, show the same **full-width `Load More`** continuation control with loading/error states, preserving loaded entries and scroll position. Do not fetch every ledger row by default.
- **Critical user choice:** **tapping an individual credit-history entry opens its detailed record in a separate scrollable DIALOG on BOTH mobile AND desktop**. Do **not** expand an individual credit item inline on desktop. The dialog contains the existing authorized ledger metadata: amount, before/after or resulting balance, exact time, reference/linked payment or access, explanation and actor/audit facts when available. Closing returns to the list at the same position.

### Correct Credit

**Only Credit footer action: `Correct Credit`.** Open the existing authorized correction dialog. Allow a **signed nonzero positive or negative correction**, with clear before/after balance preview, required recorded reason if currently required, and explicit confirmation. Preserve existing validated safeguards documented in the current code: **up to UGX 500,000 in absolute value**, enough balance for ordinary debit corrections, account locking, idempotency, ledger append (not overwrite), and audit actor/time. Show an accurate success/failure state and update balances/history from confirmed server response. Do not add withdrawal/refund/delete-account controls.

## 8. Selected user → Devices

Show **only current active sessions** for the selected member, not a duplicate account history screen. The member session policy permits **at most two simultaneous active sessions/devices**. When a third successful login occurs, existing session-management behavior replaces/revokes the oldest as currently implemented; do not change this algorithm or add unsolicited notifications as part of this UI request.

### Device/session display

- Show a compact status such as **`0 of 2 active`**, **`1 of 2 active`**, or **`2 of 2 active`**.
- Each active session row/card shows the available **device type/platform, browser, first login/session creation time EAT, and last activity EAT**. If the existing server exposes additional safe, useful device attributes, present them compactly, but do not invent a precise device model, city, or active-now presence from unreliable metadata. Avoid exposing full tokens, secrets or unnecessary IP information.
- Distinguish individual sessions with stable opaque identifiers internally; an account can have two sessions on apparently similar devices.
- Use empty state `No active devices` when none exist, and update after sign-in/revocation without a full page remount.

### Select and log out

**Only Devices footer action: `Log Out Devices`.**

- **Zero active sessions:** disabled and explains why if needed.
- **Exactly one active session:** clicking `Log Out Devices` targets **that sole session**, shows a confirmation dialog naming the device/session, and revokes it only after confirmation. Do not force an unnecessary checkbox for this case.
- **Exactly two active sessions:** show a checkbox on each device and **Select All** with the same outlined/checkmark/indeterminate behavior as the directory. The admin may select **one** or **both**; with no selection, the footer button is disabled. On click, confirm the exact targeted count/device labels; then revoke **only** selected sessions.
- Handle concurrent session replacement correctly: if a selected session was already replaced or revoked, present the server-confirmed outcome and refresh the list without accidentally logging out a different/new session. Preserve auth and session audit rules. The member's other active sessions remain valid when not selected.
- **No Delete or Erase** on this tab; logging out is a session action, not account deletion.

## 9. Behavior, reliability and accessibility across every tab

- **All actions use real existing handlers/service logic** or minimal, audited extensions; no cosmetic buttons that silently fail. Validate each operation for a selected user ID and recheck permissions server-side.
- Show contextual loading and error messages without blanking or remounting unchanged content. Keep labels and controls visible during foreground work; use the existing `NavigationProgress` and `aria-busy` conventions. Quiet refreshes must not repeatedly flash spinners or reset the UI.
- Dialogs are properly titled, sized for mobile viewport with safe-area/keyboard support, scroll only their content if needed, trap/recover focus, close predictably, and show exact action/target. If an operation cannot safely run, disable it with a useful reason rather than pretending success.
- Preserve data integrity: use server confirmation to update counts, wallets, account status, entitlements and devices; guard stale results, duplicate submissions and concurrent edits; do not infer success from optimistic UI state.
- Keep labels short, consistent and accessible: **Edit Login**, **Delete or Erase**, **Grant Access**, **Reset Access Settings**, **Correct Credit**, **Log Out Devices**, **Credit History**, **Load More**, **More**.
- Preserve all relevant historic facts in EAT display (`Africa/Kampala`) while following current UTC storage rules. Do not re-date an entitlement or ledger entry based on the client timezone.
- Test **320, 360, 390, 430px phones**, tablet/compact, desktop with expanded/collapsed side navigation, pane resizing, and **200% zoom**. No horizontal overflow, action label clipping, controls too small to tap, overlapping fixed footer, lost active tabs or second tab/footer row.
- Maintain **light/dark parity**, current theme radius/colors/contrast and existing accessible focus/keyboard/screen-reader behavior. Do not style hardcoded duplicate versions.

## 10. Performance and scope-control plan

### Before editing: short code audit

1. Locate the actual current Users directory and detail components, event handlers, server fetches, statuses, shared controls, dialog and responsive-breakpoint mechanics.
2. Record a **current-to-target UI map** for both mobile and desktop: current heading, search/filter toolbar, selection strip, list, user header, tabs, Back button, each tab's content, and current footer actions.
3. Locate reuse points and existing tests. Identify any mismatch between documentation and source. Use the smallest reversible changes.
4. Establish a useful performance baseline for Users list load, selected detail load, tab switch, history opening and append. Compare request count, database work, unnecessary component remounts, latency and browser layout/re-render behavior where tools allow.

### During changes

- Prefer **reordering existing JSX/layout primitives** and conditional visibility over creating new full-screen pages or global stores.
- Keep stable keys, preserve selected-user identity and loaded lists; do not re-fetch the directory or reset history when switching tabs unless required by stale data/authorization.
- Avoid N+1 user/payment queries. For summaries, aggregate on the server with bounded indexed queries; for long histories, lazy-load after expansion and use cursor-based continuation. Reuse the existing `Show More` and append utilities.
- Avoid new polling loops. Existing refresh should update only changed values rather than remounting the whole owner page. Cancel or ignore stale/inapplicable pending requests when switching filters or users.
- Never read or expose private user details, financial evidence or sensitive tokens to public caches, the wrong account, or untrusted logs.
- Do not refactor unrelated routes/components in the name of consistency. The general app and Flutter wrapper should remain behaviorally unchanged.

### At completion

Run existing relevant test suites, type checks, theme/layout checks, lint/build as applicable, and targeted new cases. Report actual baseline-versus-after observations, not an unmeasured promise that everything became faster. If unavoidable new database indexes or schema fields are added, justify them, make safe migrations and test with the supported database. Update only affected documentation as directed by `AGENTS.md`.

## 11. Required acceptance tests

The change is not done until the following work in mobile and desktop (light/dark where visual):

1. Users directory shows the agreed compact toolbar; search retains all existing Users-specific matching/filtering; no Refresh icon; background refresh doesn't lose list/selection/scroll.
2. Select All affects **loaded users only**; partial selection displays dash; new Load More batches are appended, not duplicated, and don't silently join the selection.
3. Clicking **Users** from any selected-user tab returns to the same directory state; there is no Back to Users button or duplicated persistent user-information header.
4. Exactly five tabs appear in order. Tabs and `More` stay in one row at narrow widths and zoom; desktop More has dots+label, mobile has dots only, overflow is keyboard/dismissal accessible, active state remains clear.
5. Contextual footer occupies at most one row and contains **only** its designated current-tab actions; Delete or Erase appears **only** on Overview; Payments has no empty footer band.
6. Overview shows account facts and status compactly; Edit Login opens one dialog supporting phone only, reset only, and combined workflow while preserving current verification/link/session safeguards; account-level Delete or Erase retains correct validation/retention behavior.
7. Access summary shows real trial/paid/referral/admin states; Grant Access populates plan-derived duration and allows safe edits; individual trial adjustment and Reset Access Settings do not issue duplicate free trials, destroy payments/history, or remove valid paid entitlement.
8. Access View History opens **modal on mobile and inline expanded history on desktop**; no new, unbounded eager database reads.
9. Payments shows only this user's records, relevant payment statuses and detail/review flow; selected row versus checkbox actions don't conflict; verified/completed financial records remain protected. No Delete or Erase or permanent footer action.
10. Credit summary correctly distinguishes recorded, spendable and reserved balances; auto-renewal is **read-only** on this admin tab; member renewal behavior is unchanged. Mobile credit history is collapsed by default with five recent items; desktop expanded by default with ten; both allow bounded Load More.
11. **Individual credit history opens a dialog on BOTH devices**, not desktop inline. The dialog can close and returns to the previous position. Credit correction enforces current signed bounds, reason/confirmation and auditable ledger append.
12. Devices shows 0/1/2 correct sessions. One session may be logged out with a confirmation; two sessions require one/both checkbox selection and accurate confirmation. Third-login oldest-session replacement policy remains unchanged; no unrelated devices are revoked.
13. Concurrent updates, two devices, empty states, network timeouts, permission expiry, validation errors and repeated submissions all preserve accurate confirmed state without duplicate grants, charges, logouts or account changes.
14. All relevant existing tests pass; owner-specific access, payment, wallet, recovery, session and user-deletion retention tests remain green. No unrelated screen visual or performance regression.

## 12. Final handoff format

When finished, provide a concise implementation report with:

1. **Baseline findings:** what the current UI/services actually were (not assumptions from this prompt), and exact source paths inspected.
2. **Canonical changes implemented:** directory, common navigation/layout, Overview, Access, Payments, Credit and Devices, including each final footer.
3. **Reuse and minimal-diff evidence:** reused components/handlers, any unavoidable new component/API/schema/migration, and why.
4. **Preservation checks:** which existing features and ledger/recovery/session safeguards were explicitly regression-tested. Disclose any conflict, unsupported operation, disabled UI, or deviation rather than silently changing the requirement.
5. **Performance measurements:** before/after timings or request/render/query counts where measured; otherwise explicitly say they were not measured.
6. **Tests and documentation:** exact commands, pass/fail results, and changed `APP_OVERVIEW.md` / affected `implementation-docs/` files.
7. **Deployment status:** local/staging/production accurately distinguished; never claim production rollout without verified evidence or explicit deployment authorization.

## 13. Superseded proposals — do not reintroduce

These earlier ideas were **overridden later in the requirements discussion**:

- A permanent **Back to Users** row or repeated identity header above the tabs.
- The same large set of footer actions on every tab, or two/more footer rows.
- **Delete or Erase** under Payments, Credit, Access or Devices. It is an **account-level Overview-only action**.
- A `Manage Login Details` label; the confirmed shorter Overview action is **`Edit Login`**.
- Admin control to set/enable member wallet auto-renewal from Credit; the canonical admin Credit display is **read-only**.
- Desktop inline expansion for an **individual credit ledger item**; it must open a **dialog on both screen sizes**. (Desktop inline expansion is used for **Access history** and selected **Payments** details, not an individual Credit entry.)
- Making the whole Credit History list permanently visible on mobile; it starts **collapsed**, shows five entries when opened, while desktop starts expanded with ten.
- Any unsupported bulk deletion of financial records, deletion of verified receipt allocations, or reset that erases paid entitlement/history.

**Primary objective:** a streamlined, reliable, fully usable Admin Users experience that **preserves and augments** existing functionality through the **smallest appropriate canonical changes**, with demonstrable safety and no performance deterioration.
