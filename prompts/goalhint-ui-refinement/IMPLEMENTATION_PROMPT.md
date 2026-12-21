# Goal Hint | Matches, Slips and Auto Build

**Study the current implementation before changing anything.** Run the existing screens and trace the actual UI, data flow and authorisation for `/en/matches`, both tabs of `/en/slips` and both tabs of `/en/builder`. Follow one Manual Build slip from selection through code entry, draft, reopening and publication. Locate the rule that enforces the maximum of three. Record the paths, handlers and tests you will reuse, then implement and test the changes below.

Preserve Goal Hint’s chrome, card layouts, typography, colours, spacing, icons, themes, breakpoints, navigation and access rules. Reuse the existing components, queries and actions. If a required implementation is local to one tab, extract only what needs sharing. Keep the actual app authoritative for details outside this brief. The phone and browser bars in the screenshots are for context only.

## 1. Order Matches and both Slips lists

| Viewer | Matches | Goal Hint Slips and Tipster Slips |
| --- | --- | --- |
| Guest, unregistered or signed out | Won first | Won first |
| Signed in without an active subscription, including expired | Won first | Won first |
| Active subscriber | Existing order | Existing order |

**Change ordering only on Matches.** Keep its UI, grouping style, date rules, search, filters and locks intact.

Use the existing subscription check, independently of tipster permissions. Keep the current sort and every tie-breaker. For viewers who get wins first, place **all** eligible Won records before the others, keeping the existing relative order within each group. Apply the rule to the full filtered result before pagination. Respect the selected sort within each group, including Live first. Where lists are grouped, preserve this priority through rendering without duplicate entries or empty headers. Refresh correctly on login, logout, expiry, renewal and settlement.

Use the settled prediction result on Matches and the overall slip result on Slips. A pending slip with winning selections is still pending. Keep the selection order inside a slip unchanged. Never expose locked picks or codes by reordering.

**Ordering test** — If the existing sequence is A pending, B won, C lost, D won, E void, the guest and inactive sequence is B, D, A, C, E. Subscribers keep A, B, C, D, E. Repeat with zero wins, multiple pages and a status filter that excludes wins.

## 2. Slips

- Put **Goal Hint Slips on the left** and **Tipster Slips on the right**. Keep links, persisted choices and tab state keyed by source. A shared link must still open its exact slip on the correct tab.
- On initial entry to either tab without an explicit date, include slips **created today in East Africa Time** plus **earlier slips still pending**. Use the existing creation timestamp and unresolved-status mapping. Include older not-started slips if the app counts them as pending. Keep each ID once, respect visibility and all other filters, and exclude older settled slips. Never include private drafts. Maintain explicit date and All dates behaviour.
- Use the same eligible dataset for the summary cards, counts and list. Preserve percentage calculations. A pending slip created today that settles stays in Today. An earlier pending slip leaves Today when it settles. Test the midnight boundary in `Africa/Kampala`.
- On **Goal Hint Slips**, let the combined odds selector fill the left side. Keep the date picker immediately beside Filters, with Filters flush right. Preserve the current options and label.
- On **Tipster Slips**, put Sort slips on the left and let it fill the remaining width. Align the date picker to the right edge. Keep search and Filters together below on mobile. Use existing responsive controls and normal gaps. Avoid fixed widths, clipping and unused trailing space.
- Replace the guest message “Login or register to unlock all Slips” with **Log in or register to unlock** at the top of a locked slip and wherever that same prompt appears below. Centre the lock icon and text across the full available inner width. Keep the existing sign-in and registration flow and restore the same slip afterwards. Preserve distinct free-slip, subscription, purchase and unlocked states. Logging in alone must never bypass paid access.
- Reuse the existing status cards and badges on both tabs. Keep the status of the slip separate from each match. Show the elapsed match time in the existing live badge, for example **Live · 63 min**, alongside the existing score display. Use the live data feed and its period, interval and added-time conventions. If minutes are unavailable, show the existing status alone. Never derive a running clock from scheduled kick-off. No running clock on upcoming, paused or settled fixtures.

## 3. Auto Build and Manual Build

| Capability | Non-tipster | Approved tipster |
| --- | --- | --- |
| Generate with Auto Build | Existing access | Existing access |
| Use Manual Build | No | Yes |
| Add betting company slip codes, save a tipster draft or publish a Tipster Slip from Auto Build | No | Yes, under the existing Manual Build rules |

1. Keep Auto Build generation, filters, odds and selection logic intact. After generation, offer tipsters **Manage betting company codes**, **Save draft** and **Publish slip** on the relevant expanded slip. Reuse the Manual Build action area. If several slips are generated, every action must target the selected slip only.
2. Pass that slip’s fixture IDs, markets, selections, odds and other required data into the existing Manual Build workflow. Keep the original choices and any unfinished manual work intact. Reuse the existing code editor and validation, including multiple betting companies where supported. Never require re-entering the generated selections.
3. Save privately through the same draft service. Reopen with codes and picks intact. Publish only after the existing review, eligibility, pricing and confirmation steps. A confirmed publication must appear once under **Tipster Slips**, attributed to its owner, with the usual sharing, payment and code visibility rules. Generation and saving a draft must never publish automatically.
4. **Preserve the existing maximum of three.** Verify what is counted, when it resets, where it is enforced and how drafts affect it. Retain the current generation limit and any applicable Manual Build publication limit. Apply the same rule to the equivalent Auto Build operation, with no extra allowance for switching tabs. A generation cap and a publication cap may be separate. Do not infer a new daily rule from a mock-up. Check the final permitted action, the next blocked attempt and concurrent retries.
5. Enforce tipster status, ownership, limits and eligibility on the server as well as in the UI. Reject direct unauthorised requests and re-check permissions on submission. Preserve edits on recoverable failures. Reuse current duplicate-submission protection and error messages.

## 4. Image guide

The six original captures are unchanged. The 16 proposed screens illustrate individual states. Sample IDs, dates, results, prices, codes, percentages and counters are illustrative. Never hard-code them. No current Builder capture was supplied. The Builder concepts use an earlier Manual Build visual reference. Follow the real Builder for exact controls and placement.

| Original reference | Proposed screen and purpose |
| --- | --- |
| [M01 · Guest Matches](01-originals/M01-matches-guest.webp) | [M01 · Won first](02-proposals/M01-guest-won-first.png) |
| [M02 · Signed-in Matches](01-originals/M02-matches-signed-in.webp) | [M02 · Active, original order](02-proposals/M02-subscriber-existing-order.png) · [M03 · Inactive, won first](02-proposals/M03-no-active-subscription-won-first.png) |
| [G01 · Goal Hint, 21 December](01-originals/G01-goal-hint-21-dec.webp) | [G01 · Guest, older pending slip and both unlock buttons](02-proposals/G01-guest-today-older-pending.png) |
| [G02 · Goal Hint, 20 December](01-originals/G02-goal-hint-20-dec.webp) | [G02 · Guest, won first](02-proposals/G02-guest-20-dec-won-first.png) · [G03 · Active, pending remains first](02-proposals/G03-subscriber-20-dec-existing-order.png) |
| G01 and G02 | [G04 · Active, live minute in a pending slip](02-proposals/G04-subscriber-live-elapsed.png) · [G05 · Inactive, collapsed slips with win first](02-proposals/G05-no-active-subscription-won-first.png) |
| [T01 · Tipster, All dates](01-originals/T01-tipster-all-dates.webp) | [T01 · Explicit All dates, no wins](02-proposals/T01-guest-all-dates-no-wins.png) |
| [T02 · Tipster, 20 December](01-originals/T02-tipster-20-dec.webp) | [T02 · Selected date, one lost slip](02-proposals/T02-guest-20-dec-selected.png) |
| T01 and T02 | [T03 · Inactive, won first despite Live first](02-proposals/T03-no-active-subscription-won-first.png) · [T04 · Active, Live first](02-proposals/T04-subscriber-live-first.png) |
| Auto Build access concepts | [B01 · Non-tipster result](02-proposals/B01-auto-non-tipster.png) · [B02 · Tipster actions](02-proposals/B02-auto-tipster-generated.png) |
| Auto Build workflow concepts | [B03 · Edit a betting company code](02-proposals/B03-auto-tipster-code-dialog.png) · [B04 · Draft with saved code](02-proposals/B04-auto-tipster-draft-with-code.png) |

## 5. Verify before delivery

- Test each ordering case, both date modes, All dates, midnight rollover, pagination and live settlement. Check that summary totals, card access and deep links remain correct.
- Test active and inactive accounts independently of tipster status. Confirm non-tipsters can still generate and cannot perform tipster actions. Test revoked access, wrong owner, two generated slips, code edits, draft recovery, cancelled publication, successful publication, invalidated fixtures, duplicate submissions and the three-slip boundary across both builders.
- Compare real screens with the linked originals and proposals on narrow mobile, wider mobile and desktop in both themes. Check focus, touch targets, wrapping, loading, empty and error states. Use test data for publication and payments.
- Return the changed paths, components and services reused, the exact limit discovered, tests run and results, and before/after screenshots. Identify any unverified behaviour explicitly.
