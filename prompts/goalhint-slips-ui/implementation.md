# Goal Hint | Slips and Matches implementation guide

Start with /en/slips on desktop. Use the current app as the source of truth for navigation, typography, spacing, theme tokens, permissions and data. Trace the existing query, shared cards, status mapping, date picker, share handler and code dialogue before editing. Change those implementations in place. Preserve work already merged on mobile. Do not ship the mock-ups, example records or sample URLs as application assets.

## Visual handoff

Each link opens one state. The originals are unchanged desktop captures. Proposals use illustrative fixtures, dates, IDs, statistics and access states. Retain real data, team badges, flags, league actions and any valid metadata omitted from the examples.

| Existing reference | Proposed state | What to check |
|---|---|---|
| [01 • Empty search](01-Originals/01-Tipster-empty.webp) | [07 • Empty result](02-Proposals/07-Tipster-empty-search.png) | Keep all controls available when the search returns zero slips. |
| [03 • Tipster card](01-Originals/03-Tipster-collapsed.webp) | [01 • Default order](02-Proposals/01-Tipster-default-order.png) | Live, upcoming and settled slips share the compact header. |
| [05 • Expanded card](01-Originals/05-Tipster-expanded.webp) | [02 • Seven matches](02-Proposals/02-Tipster-expanded.png) and [03 • Live](02-Proposals/03-Tipster-live-expanded.png) | One ordinal per row, aligned scores and visible kick-offs. |
| [04 • Codes](01-Originals/04-Manage-codes.webp) | [04 • Manage](02-Proposals/04-Manage-betting-company-codes.png) and [05 • Add](02-Proposals/05-Add-slip-code.png) | Preserve add, edit and remove behaviour. |
| [02 • Goal Hint](01-Originals/02-Goal-Hint-expanded.webp) | [08 • Closed](02-Proposals/08-Goal-Hint-collapsed.png) and [09 • Open](02-Proposals/09-Goal-Hint-live-expanded.png) | Keep the slip ID, odds bands and page controls. |
| Both slip types | [06 • Share](02-Proposals/06-Share-slip.png) and [11 • Locked recipient](02-Proposals/11-Shared-slip-locked.png) | Anyone can share a visible slip. Opening the link respects the recipient’s access. |
| No Matches capture supplied | [10 • Matches example](02-Proposals/10-Matches-status-example.png) | Apply status and row styling within the existing Matches header and grouping. Keep its navigation and filters intact. |

## Desktop controls

Keep Tipster Slips first and selected by default. Keep the existing six summary cards and their click behaviour. Place the following controls directly below them in one row, vertically centred with equal heights and consistent gaps.

1. Give the search input the remaining width. Keep Search attached to its right edge.
2. Follow immediately with the existing calendar button. Support single dates, ranges and clearing the filter.
3. Place Sort slips next, defaulting to **Live first**. Retain existing explicit sorts.
4. Keep Filters at the right edge. Preserve filter state and reset pagination when criteria change.

Use the existing desktop breakpoint and spacing scale. Allow the search field to shrink before other controls. At narrow widths retain the current responsive layout. Keep both tabs aligned even when a status count or date range is long.

## Which slips appear

Use **All** and **All dates** for the unfiltered Tipster view so an older slip stays visible while any match is outstanding. Present resolved history below open slips using existing pagination. Apply the same priority to Goal Hint within the selected odds band. Respect explicit filters, saved links, publication rules, visibility and existing access checks. Never silently reapply today's creation-date filter.

| Priority | Classification | Suggested tie-break |
|---|---|---|
| 1 | Unresolved with a live match, including half-time | Earliest live kick-off first |
| 2 | Unresolved with upcoming matches and none live | Next kick-off first, including slips with earlier finished matches |
| 3 | Other unresolved slips, including postponed fixtures without a new time or those awaiting settlement | Known next time first, unknown times last |
| 4 | Final slip result, including won, lost, void and cancelled | Latest settlement first |

Use the authoritative slip result first. A confirmed loss stays settled even if another match is live. Use fixture status for live detection. An elapsed kick-off alone cannot confirm play. Break remaining ties by stable slip ID. Keep live and upcoming under Pending for summary counts. Keep the existing percentage formula. Reuse a single status calculation for queries, counts, ordering and display. Apply it before pagination, deduplicate slips by ID and preserve expansion by ID during updates.

For an explicit date or range, use fixture kick-offs in the app’s displayed time zone. Include a slip once when any fixture falls in the interval and show all its authorised matches. Use inclusive calendar dates with an exclusive next-day boundary. Keep creation timestamps in storage and remove them from the visible slip header only. Preserve unrelated tipster profile information. These date and tie-break choices are proposed defaults.

## Compact slip header

Use the existing dark blue strip behind the current Pending badge as the background for the entire header. Keep each small badge’s own status colour and text. Remove the redundant strip, empty action row and excess padding. Reuse one header component with slots for each source.

- **Left** — Keep the tipster code, nickname, rating, performance period and settlement figures together. On Goal Hint retain its slip number and relevant metadata instead.
- **Middle** — Leave a clear gap after the profile details. Place the status above a single metrics row showing **Total odds 2.8284**, **7 matches** and **Prob 87.9%**. Count distinct fixtures with correct singular forms. Prob means the existing average pick probability. Preserve its calculation and precision. Supply the full meaning as accessible help. Respect existing redactions for locked data.
- **Right** — Place **Betting Company Codes**, **Share**, then a prominent chevron at the extreme right. Keep Share and the chevron in place when management is unavailable. Use down for collapsed and up for expanded. Give the toggle a visible focus ring, accessible name, aria-expanded and aria-controls. Button clicks must not also toggle the card.

Inside the expanded card, keep one inline ordinal in a fixed column. Remove the duplicate list marker at its source, including any generated counter. Remove **Copy selection** and its wrapper wherever still rendered. Preserve independent team and league copy actions. Retain kick-off date, time zone, country, competition, teams, score, market, pick, probability, odds and status. Long names must not push the status outside the card. Keep full names accessible.

## Codes and sharing

Use **Betting Company Codes** for the compact management button and **Manage Betting Company Codes** for the dialogue title and accessible button name. Use **Betting company**, **Slip code** and **Add Slip Code** in the form. Reuse the existing company selector, logos, validation, persistence, editing, removal confirmation and error handling. Management remains restricted to currently authorised users. Preserve existing read and copy access for eligible viewers.

Make **Share** available to every viewer of a visible slip, including non-creators. Reuse Goal Hint’s existing share implementation for both sources. Share a canonical public URL containing the source and stable slip identifier. Use the existing route contract. Never include private selections, codes, tokens or payment details in the link, preview or message.

1. Open the platform share sheet when supported. Otherwise offer WhatsApp, Telegram, Facebook and Copy link. Show More only when another sharing handler exists. Handle cancellation silently and offer manual copying if clipboard access fails.
2. Resolve the target directly, even outside the current date, odds band or page. Select the correct tab and scroll to, focus and expand the specific card. Preserve a return path after sign-in. Do not rely on a list index.
3. Recheck visibility and entitlement on the server. Preserve the existing purchase or subscription flow. A locked recipient sees only permitted summary data and the existing unlock action. Show the correct slip after successful unlock. For removed or hidden slips show an unavailable state without leaking details.

## Mobile and Matches

Keep mobile structure, spacing, navigation and control positions unchanged. Change the existing management label in place. Use **Betting Codes** only if the full button text cannot fit, retaining the full accessible name. Expose Share via the current action area or overflow, without a new row. Keep the shared ordering and access rules. Avoid reintroducing the duplicate ordinal or removed copy action. No mobile redesign is proposed.

On /en/matches keep the existing header, grouping, controls and match-specific content. Apply consistent status colours, compact spacing, aligned fixture information and existing expansion behaviour where applicable. Do not introduce slip metrics, tipster identity, code management or new group headings solely to match the illustrative screen.

## Acceptance checks

- Create an older slip with a live match and a future match. Verify it appears once above an upcoming-only slip. Settle it and verify movement and counts across pages without losing expanded state.
- Test a range across midnight, a postponed fixture, a settled loss with live legs, ties, a cleared date, explicit sorting, filters and empty results.
- At desktop widths test long names, long date ranges, 10 or more matches, keyboard navigation and both themes. Verify one ordinal per match and no creation timestamp, overflow, duplicate Share or Copy selection.
- Test code changes as an authorised owner and denied actions as a viewer. Reopen after saving to confirm persistence.
- Open a shared link in a fresh session, after login, with conflicting filters, as a paid viewer, as a locked viewer and after removal. Check share cancellation and copy fallback.
- Compare mobile before and after at 360, 390 and 430 CSS pixels. Confirm unchanged layout, readable labels and accessible actions. Run the project’s lint, type, unit and integration checks and record any remaining failures.
