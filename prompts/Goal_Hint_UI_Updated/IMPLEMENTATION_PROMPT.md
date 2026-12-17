# GOAL HINT — REVISED UI DESIGN & IMPLEMENTATION PROMPT
## V2 | Original match and slip cards are mandatory | Numbered screens 01–26

**IMPORTANT: This revision replaces earlier proposed card redesigns.** The user supplied two real Goal Hint screenshots showing the current match and slip components. The exact current component **templates in the app are the source of truth for visual appearance**, not the invented cards in earlier concept art. Do not recreate or replace either component. The updated mock-ups are *state/placement references*; any slight differences between a rendered mock-up and existing code should be resolved **in favour of the real, existing template**.

### Source images — use these first

- **`00A-reference-existing-MATCH-CARDS.jpg`** — existing `/en/matches` match-list template: kickoff-time grouping header, league, team logos and names on separate lines, status action at upper right, market/pick/probability/odds line, copy icons, horizontal separators. This is the design to reuse in Manual Build.
- **`00B-reference-existing-SLIP-CARD.jpg`** — existing expanded Builder slip template: pale-blue summary header with slip number, timestamp, status, share icon, expand/collapse chevron, total odds, combined probability, match count; inside, numbered match rows showing kickoff, status, league, logo/team lines, market/pick/probability/odds, copy icons and dividers. This is the design to reuse for selected Manual Build slips AND for free, locked and paid Tipster Slips.

**Use the reference screenshots for visual fidelity.** Do not copy pixel crops into code or treat screenshot text/data as permanent production records. Use the repository's actual React/Next.js components and their real team crest assets, permissions and data. All example odds and dates shown in mock-ups are demonstration values only.

### Mandatory reuse-first rules

**1. Existing match card — no redesign.**

- Find the exact match-list and match-card components already used by `/en/matches`. Re-render **that same component** in `/en/builder` → Manual Build; keep existing typography, league placement, crest sizes, two separate team rows, kickoff group headers, market/probability/odds line, separator spacing, card background and layout. Group matches by kickoff as the original component does (do not repeat the same time-group heading for every match in a group).
- **Manual Build only:** hide the existing league/team copy icons; replace the `Upcoming` top-right **action/badge slot** with `+ Add to slip`; after successful selection use `✓ Added` or equivalent selected state. Clicking this explicit control opens the existing shared Markets dialogue in single-choice manual mode. The underlying `/en/matches` page must still show original `Upcoming` and copy buttons, exactly as before.
- Keep eligible upcoming-fixture filtering, team/league search and date filters from the existing matches system; do not build an unrelated card/list/fixture service. If current matching predictions are displayed, do not imply that they are the tipster's manual picks until the tipster has actually chosen them. Clearly distinguish app-suggested prediction from tipster-selected outcome.
- One **global** selected market outcome per fixture across all market categories. Automatic/All options are hidden **only** in Manual Build; the Auto Build filters remain multi-select as originally implemented.
- Add the picked fixture to the **one current slip** without duplicating a fixture; button updates to Added and the user can change/remove later. Preserve existing details-navigation behaviour on non-action areas only where compatible.

**2. Existing slip card — no redesign.**

- Locate the exact expandable slip component shown in `00B`. Reuse it in every new context instead of replacing it with a new card design or generic summary tiles. Its **header, numbering, timestamp, status chip, total odds, probability, match count, collapse/expand affordance, numbered match rows, team logos, selection text and dividers** must remain recognizable and styled according to existing code.
- **Manual Build current slip:** use existing slip card in draft/edit mode. It can start collapsed/sticky as a *container*, but expanding must reveal the same existing numbered match-row layout. Add conditional per-match **Change** and **Remove** controls, and put existing **Save draft**, **Publish slip** and **price (0=free)** actions in or next to the expanded/current-slip review. Preserve existing handlers, validation, persistence, irreversible publication rules and daily limit.
- **Goal Hint Slips:** keep original component as-is; only agreed outer-page tabs/alignment/stats can change. Never change subscription behaviour or slip generation.
- **Free Tipster Slips:** reuse the same expanded slip rows, accessible without a per-slip payment where permitted.
- **Paid Tipster Slip, not purchased:** reuse ONLY the exterior of the slip card + public header, tipster identity, total odds, match count, price and purchase CTA. **Do not render, transmit or preload match names, fixture IDs, leagues, markets, picks, odds per match or other restricted details to unauthorised clients.** Instead of blurred real picks, show a neutral lock placeholder within the existing card's body, followed by `Buy this slip for UGX [amount]`. If existing components assume full match data, gate the server response and use an authorised-public-summary DTO.
- **Paid Tipster Slip, purchased:** reopen the original slip template with the real numbered match rows visible, using the same structure as `00B`. Keep existing copy interactions (including per-row copy controls where available) but **do not show buyer Share controls**. The creator alone may share a public sales link. A forwarded link never unlocks another account.
- A locked preview must not reveal details through the HTML DOM, page source, client state, network responses, prefetch, metadata, printing or screenshots of an expanded overlay. All authorisation decisions must be enforced server-side from the authenticated buyer account and verified purchase, including reload and deep link.
- Only display exact odds and probabilities available in the existing stored slip. If an individual odds value is unavailable, indicate unavailable, and only show a combined total if that total was genuinely stored or can be calculated legitimately from complete eligible values; no made-up prices or probabilities.

**3. Visual fidelity / minimum-diff policy.**

1. Audit actual repository files first; report the precise reused component names, import paths and variant props. Start from existing component usage and add a small conditional `context`/`variant` rather than cloning cards and CSS.
2. Do not replace team crests with emoji, generated icons, placeholder badges or labels from the PNGs. Retain all existing icons, navigation, typography, responsive patterns, light/dark themes and branding.
3. The screen images `01–26` show **states and location of controls**, not authority to change the current match/slip visual system. Use `00A` and `00B` where visual questions conflict.
4. `Upcoming` replacement and copy-icon removal are **Manual Build only**. Locked-body replacement is **unpaid Tipster Slip only**. Buyer share suppression is **purchased Tipster Slip only**. Other contexts stay unchanged.
5. Existing purchase provider, settlement, subscription, tipster code/approval, ranking/analytics, backend endpoints, security and mobile-money verification must not be rewritten during this UI exercise. Where specifically requested favourites/ranking require persistence, isolate and document the smallest compatible enhancement.
6. Maintain the shared underlined equal-width two-tab system, six original status cards, compact date+sort row, full-width search, common left/right gridlines, and unchanged calendar modal as previously agreed.

### Acceptance tests that specifically prove component reuse

- [ ] On `/en/matches`, screenshot comparison proves the pre-existing match card still has all original icons, copy buttons, `Upcoming`, logos, rows, dividers and grouping.
- [ ] On Manual Build, the **same component** is used (component import/path documented), with copy buttons hidden **only in manual context**, `Add to slip` in existing status slot, and no unnecessary structural differences.
- [ ] On Builder existing Auto Build, market selection and slip generation are unchanged.
- [ ] On an existing Builder slip, original card header and numbered match-row layout are preserved.
- [ ] On locked Tipster Slip, only public summary data is delivered/rendered. Browser/network/DOM tests confirm no leaked matches/picks. Unauthorized viewer never receives them.
- [ ] On purchased Tipster Slip, same numbered slip rows appear; buyer can copy selections but has no Share control. Direct-link reload validates ownership.
- [ ] Creator can preview, edit current draft, save draft, publish once, and share the resulting public link. Published selections are immutable; quota enforced server-side.
- [ ] All screen references `01–26` are reviewed as states without creating new routes/components unnecessarily.

---

# Additional screen-by-screen requirements (retained from previous approved brief)

# GOAL HINT — UI REFINEMENT & MANUAL BUILDER
## Superseded V1 screen details | Screens 01–26

**Project:** Goal Hint (`goalhint.com`)  
**Primary pages:** `/en/slips`, `/en/builder`; existing tipster slip details, profile/dashboard, purchases, and sharing routes where applicable.  
**Priority:** Mobile first; preserve and enhance desktop responsively.  
**Inputs:** The **26 numbered PNGs in this same folder**. Match screenshots by their `NN-` prefix.  
**Status:** Proposed UI designs, **not screenshots of running features or real user records**. Codes, balances, people, matches, odds, scores, prices, results and rankings shown in mock-ups are fictional examples. Load real data from existing application services.

> **NON-NEGOTIABLE: REUSE EXISTING COMPONENTS.** Do not rebuild a second Matches page, duplicate market definitions, invent a new slip builder algorithm, or replace working payments. Reuse the actual shared match-card, fixture-list, status-summary, market picker, date picker, tab, filter, and payment components already present in the repository. Extend them using **explicit contextual props/adapters and styles** so the Manual Build instance behaves differently without changing the original instances on Matches, Auto Build, Goal Hint Slips, or other pages. **Inspect and identify the real component names and services first**—the generic names in this prompt describe their responsibilities, not assumed repository symbols.

---

## A. Required process before any edits

1. Inspect current routes, source components, CSS/design tokens, feature flags, API contracts, login/roles and the existing tipster workflows. Map the screenshots to actual components. Identify the *existing reusable implementations* for match cards, match lists, market group selector, stat cards, tab bar, date picker, sorting dropdown, payment method selector, tipster identity, drafts and publishing.
2. Preserve business rules, existing backend endpoints, settlement, payment providers, subscription access, publishing, auto-generation and role permissions. Do not change schemas or backend contracts simply to reproduce a mock-up.
3. Separate tasks into **(A) pure presentation improvements** and **(B) requested behavioural enhancements**: manual single-outcome selector, add/edit/remove, favourite tipsters, personalised ordering and rankings. Implement B only where explicitly requested and with a backward-compatible service/data path. Highlight any missing supporting API or schema in your completion report rather than faking it on the client.
4. Use existing colours, light/dark themes, responsive breakpoints, icons, typography, spacing conventions and navigation. The PNGs show relative layout and screen states; they do not override the real application design system.
5. **Do not blindly duplicate or delete functional screens**. For example, moving Save draft and Publish slip into a selected-slip panel must preserve their existing actions and validations.
6. Keep all original market groups, existing fixture eligibility rules, odds and probability sources, current payment verification, current server permissions, and the Auto Build selection/generation logic.
7. Provide tests at component, integration and end-to-end levels and a concise change log showing re-used versus new components.

## B. Screenshot index and exact targets

| Screen | Filename | What it specifies |
|---|---|---|
| 01 | `01-slips-tipster-empty.png` | Tipster Slips empty state, aligned underlined tabs, shared six status cards, compact date/sort and full-width search. |
| 02 | `02-slips-tipster-purchased-first.png` | Personalised sections: purchased slips, favourite tipsters, other ranked tipsters. |
| 03 | `03-slips-tipster-search-results.png` | Search by nickname, permanent code or slip identifier and favourite state. |
| 04 | `04-slips-sort-dropdown-open.png` | Legible non-wrapping sorting popup positioned within viewport. |
| 05 | `05-slips-date-picker-open.png` | Existing *Choose dates* calendar unchanged internally; only improve trigger. |
| 06 | `06-slips-goal-hint-existing-content.png` | Goal Hint Slips retained; aligned tabs/cards and minimal agreed empty-state cleanup. |
| 07 | `07-slips-ranked-tipsters-and-favourites.png` | Favourite heart on tipsters and subsequent ranked discovery. |
| 08 | `08-tipster-slip-locked.png` | Locked tipster slip: public details; sensitive picks concealed; buy action. |
| 09 | `09-tipster-slip-choose-payment-number.png` | Existing payment flow, registered or alternative mobile-money number. |
| 10 | `10-tipster-slip-purchased-unlocked.png` | Purchaser sees picks/results and Copy selections; no buyer Share control. |
| 11 | `11-builder-auto-build.png` | Existing Auto Build layout/behaviour and compact tipster status row. |
| 12 | `12-builder-manual-empty-search.png` | Manual Build empty search, reused Matches filters/search framework. |
| 13 | `13-builder-manual-fixture-results.png` | Reused **Matches match cards** in Manual Build, conditional Add to slip action. |
| 14 | `14-builder-manual-market-dialog-unselected.png` | Reused Markets dialog in **manual/single-choice mode**, without All/Automatic. |
| 15 | `15-builder-manual-market-dialog-selected.png` | Exactly one selected outcome across **all** market groups, with odds/probability. |
| 16 | `16-builder-manual-one-match-added.png` | Added state on source match card and condensed current-slip summary. |
| 17 | `17-builder-manual-slip-expanded.png` | Expandable slip preview; change/remove individual selections. |
| 18 | `18-builder-manual-change-selection.png` | Reopen same Markets dialog to replace one match’s pick. |
| 19 | `19-builder-manual-review-publish-price.png` | Selected-slip review including price/free, draft and publish actions. |
| 20 | `20-builder-save-draft-confirmation.png` | Draft saved privately, not published. |
| 21 | `21-builder-confirm-publish.png` | Final immutable-publication confirmation and three-per-day cap. |
| 22 | `22-builder-published-success-share-code.png` | Published success with tipster code, share link, copy buttons. |
| 23 | `23-tipster-drafts-and-published.png` | Private editable drafts versus immutable published slips. |
| 24 | `24-slips-ranking-explanation.png` | Explain how win rate, tenure and publishing recency inform ranking. |
| 25 | `25-desktop-slips-discovery.png` | Desktop responsive layout for discovery, purchases and rankings. |
| 26 | `26-desktop-builder-manual.png` | Desktop Manual Build: match browser and current-slip panel. |

**Numbering rule:** Every PNG starts with its stable two-digit reference and also has its number on the image. All files are in **one flat folder**—not separate folders for screens or prompt. Use the filename when discussing/reviewing a specific design.

---

## C. `/en/slips`: exact UI refinement

### C1. Tabs (01, 06, 25)
- Use one **reused shared tab bar** for Tipster Slips (left, **default**) and Goal Hint Slips (right). Same visual treatment as Auto Build/Manual Build: underlined active tab, subtle active tint, muted inactive style; **not giant filled buttons**.
- Two tabs must have **equal widths (50/50)**. Tab labels are **left aligned within their respective tab**. They must share the page content’s left/right vertical guidelines. The active indication must be visible without relying solely on colour.
- Keep existing switching, URL/query behaviour, keyboard handling and tab-scoped data queries. Avoid remounting shared controls unnecessarily.

### C2. One existing shared six-card component (01, 06)
- Reuse the same stat-card component on **both** tabs and any existing page using it. Exactly the same order and geometry: **All | Won | Lost** in row 1; **Pending | Void | Cancelled** in row 2.
- Three equal columns on mobile, stable heights, gutters, padding and colour tokens. Switching tabs updates **values and relevant active state**, not card size or arrangement.
- Preserve existing settled/pending semantics and calculation functions; never calculate fake percentages in the UI.
- If shared styling changes would regress other pages, scope sizing via an existing prop/variant, not global CSS overrides.

### C3. Tipster date/sort/search (01, 03, 04, 05)
- Put existing **date-range trigger and Sort slips selector on the SAME ROW**, directly under cards. Then a **full-width search input** immediately below. Remove the old empty gap between cards and inputs.
- Date trigger should be compact, with calendar icon and displayed single date `17 Dec` or range `18 Nov – 17 Dec` **on one line**. Date text and icon should look the same visual height / baseline; no stacked dates. Use truncation/available width rules if needed; keep date legible. Unlike the initial mock-up, allocate width responsively to avoid dates clipping; do **not** hard-code a size that fails on narrow screens.
- **Do not change the internals of the existing Choose dates calendar** (its single-date, range, Today, month navigation, Cancel, Apply and existing selection limits all remain).
- The Sort selector must be large enough for the selected label and the **dropdown portal/popover can exceed the trigger width**; target menu min-width around 240px **only when viewport permits** and constrain it to the viewport. Avoid wrapped lines for “Tipster win rate” and “Price: low to high”; support keyboard and touch outside-click dismissal.
- Full-width `Search tipster or slip` immediately below row. Search nickname, permanent tipster code and slip code **only to the extent supported by current search endpoints**; reuse the established implementation, add backward-compatible support if part of the requested enhancements.
- Ensure every section—tabs, cards, date/sort, search, results and empty-state—starts and ends on the **same vertical gridlines**; audit parent padding and nested containers. Use a single content max-width and side gutter.

### C4. Discovery, favourite and purchase order (02, 03, 07, 24, 25)
- When authenticated and relevant data exists, use these visible **sections**, in this priority order: **My purchased slips**, then **Favourite tipsters** / their slips, then **Other Tipster Slips** ranked with upcoming/recent publication prioritised as discussed. This resolves the competing “purchased first” and “favourites first” requirements without silently mixing lists.
- Show an **outline heart** for a tipster not favourited and a **filled red heart** when favourited. Tap toggles state with accessible label and confirmation/optimistic state only if save succeeds. Favourite applies to a **tipster identity** (permanent ID), not just a nickname or one slip. Persist per-user via an existing favourites feature if one exists; otherwise add the smallest backward-compatible storage/service needed (explicitly report changes).
- Anonymous users can see public tipster metadata and free slips as permissions allow; authentication may be required to save favourites or purchase. Never expose paid predictions before authorisation.
- For a purchased slip, show access and personal ordering based on authenticated account, not on payment phone number. Do not put unpaid slips in **My purchased slips**.
- Historical win rates show `wins / settled slips`, selected period and, optionally, average combined odds. Exclude pending from settled; use existing cancellation/void semantics. Never imply high win rate guarantees results; avoid ranking purely by tiny-sample 100% win rates.
- **Ranking** is a separately scoped behavioural enhancement, using **performance (settled win rate and meaningful sample), account tenure, and publishing activity/recency**. Extended inactivity lowers score; show simple explanation (24). Do not invent hidden point weights, change global default sorting or backfill scores without approval. Make weights configurable and auditable if a ranking service is implemented. Use cached/precomputed summaries and indexes, not a database scan per page request.
- Respect user-selected Sort slips options once applied; explicitly define the boundary between personal priority sections and sorted general results. Keep the original sort options intact.

### C5. Goal Hint Slips (06)
- Do **not** redesign its underlying cards, odds bands, date selection, filters, subscriptions or auto-generated predictions. Apply only shared-tab treatment, shared stat geometry, consistent horizontal alignment and previously agreed empty-text cleanup.
- Empty state text: **“No slips available yet”** and **“No slips have been published in this band yet”** (include selected range when useful). Remove “Best” from empty title; remove unrelated Browse matches/Predictions/Yesterday/Today/Tomorrow/Help/Results & performance links from the **empty state only**, per prior user instruction. Retain genuine navigation elsewhere.
- Preserve the existing Goal Hint subscription restrictions.

## D. Access and purchase states (08–10)
- Reuse existing slip details, login and payment components. Paid slip preview shows tipster nickname/code, historical performance with sample, number of selections, total combined odds when available, and price; **hide underlying fixtures, markets and picks** until authorised.
- Button: **“Buy this slip for UGX [amount]”** (or active locale/currency formatting according to existing app config). Free slips should open without payment; existing valid purchasers should not be charged again.
- Reuse working payment integration. Allow **registered phone number** or **another mobile-money number**; access is linked to the **authenticated Goal Hint user account** after verified payment, not payer number. Protect against pending/failed/duplicate/reversed confirmations, retry and app reload. Reuse idempotency/audit protections.
- Purchased view exposes all matches, picks, probabilities and actual odds available to that slip; may copy selections. **No in-app Share control for a purchaser.** Tipster owns public share/link creation. A forwarded URL must not grant access to unpaid visitors. Do not claim to technically prevent manual screenshots or copying outside the app.
- Subscriptions unlock Goal Hint Slips only; paid Tipster Slips require individual purchase. Preserve previously purchased access and payment history according to existing rules.

## E. `/en/builder`: reuse, not rebuild (11–23, 26)

### E1. Shared tabs and status row
- Auto Build/Manual Build tabs remain same route and **equal 50/50 width with left-aligned labels**; active underline/tint; align exactly with other page components. Use the same shared tab component as Slips.
- On the two Builder tabs for an approved tipster, show a **single compact row**: `Tipster ID [permanent code]` on left, `Published today: [n] of [limit]` on right, same font scale. Limit initially **3 published slips / tipster / day**, configurable by admin in future; use server-calculated day and limit, **not a fake front-end counter**. Non-tipsters should not see a misleading tipster ID.
- Auto Build filtering, slip generation, market multi-select, probabilities and constraints must remain **identical to the current behaviour**. Do not make Auto Build a public publishing engine simply because the approved tipster row is visible.

### E2. Manual Build's fixture browser is the **existing Matches page instance in a new context** (12, 13, 16, 26)
- Remove the current **Find fixtures** heading and its standalone search/league/from-kickoff/to-kickoff form fields, the explanatory text, and the current Review Tipster Slip block (price, selections, draft status and buttons) **from the old position only**. Their functionality must be reached through the new reused fixtures toolbar and selected-slip panel.
- Use the real reusable **match card, fixture grouping/list, league selector, search input, date picker and existing Filters controls from `/en/matches`**. Extend with context props, e.g. `mode="manual-builder"`, `showCopyButtons=false`, `statusAction="add-to-slip"`, `hideScorePrediction=false` as appropriate to the real component shape; **these are conceptual prop names, not mandates to invent duplicate code**.
- In Manual Build only: show **scheduled eligible upcoming fixtures** according to the current manual-builder business rules; reuse real API and league/date/team search. Reuse grouping by kickoff, competition, teams and league logos where available. **Hide the three copy icons/buttons** seen on Matches cards. A tap on the body may keep existing match details where safe; **the `Add to slip` button specifically opens the adapted Markets selector and must not navigate away**.
- Replace the `Upcoming` action/badge in the **Manual Build card only** with **`+ Add to slip`**. When added, show **`✓ Added`** and its chosen outcome; the card remains available to tap to replace the pick or remove it, without duplicate rows in the slip. The original `/en/matches` cards keep all current Upcoming/status/copy behaviour.
- Existing admin/role checks and server-side fixture eligibility remain enforced. Do not allow started, postponed, voided or expired fixtures unless current backend rules expressly permit them.

### E3. Reuse existing Markets dialogue but **single-choice across ALL markets** (14, 15, 18)
- Adapt original **Markets dialog** in a **`manual-single-outcome` context**. **Do not change the existing checkbox/multi-market/Automatic logic of Auto Build filters.** Market categories, search and outcomes come from the shared market definitions/sources.
- In manual mode, **hide or remove the `All` and `Automatic` controls**, and render options as radio-style single choice (or equivalent). There must be **at most one chosen outcome across every market group for that match**, not one choice per category. Selecting Over 2.5 must immediately deselect Over 1.5; selecting Home Win must deselect either of them.
- Next to each choice show actual **odds** and **Goal Hint probability** in readable parentheses, e.g. `Over 1.5 (1.35 · 78%)`. Where a field is unavailable, label it `Odds unavailable` or `Probability unavailable` (never invent a numeric value or filter out a still-selectable outcome merely because odds are missing).
- Preselect and highlight the existing choice when revisiting a match. `Apply` commits exactly one choice for that fixture to the current manual draft; cancel/close keeps existing draft state unchanged. All selection changes should update in one immutable state transaction to avoid duplicated matches or conflicting choices. Clear state on route teardown only as existing draft persistence permits.
- Market picker must support scrollable list, accessible radio semantics and a visible fixed Apply/Cancel footer on mobile. Preserve original market names, definitions and source odds/probabilities; no new betting market logic.

### E4. One current slip; condensed, expandable, revisable (16–19, 26)
- Exactly **one manual slip** is being built per current builder session. Selected fixtures belong to a clear `Current slip` summary accessible while the fixture list is long—sticky bottom preview bar on mobile is a reasonable UI implementation if it doesn't obstruct navigation, and side panel on desktop.
- Condensed state shows selection count, total combined odds **only when computable** and an expand/view action. If odds are missing, show `Total odds unavailable` or `Partial odds` and explain; never multiply missing odds as 1.0 or claim a valid combined price.
- Expanded preview reuses existing match/selection formatting where possible: league, teams, kickoff, market, exact pick, odds/probability, plus `Change` and `Remove` per match. Remove also resets the fixture card to `+ Add to slip`. Change reopens **the same shared Markets dialog in manual mode** with the current selection already checked.
- **Move** `Save draft`, `Publish slip` and the **price (UGX; enter 0 for Free)** from the old Manual Build form into **this current-slip review**, rather than deleting their functionality. Show a clear publication warning and confirmation screen. Disable publishing for empty slips and invalid price, but use current application validation and business rules rather than inventing new ones.
- Saving a draft is private to the tipster's account, editable, resumable and deletable under existing rules; it **does not count toward the 3-published-per-day quota**. Publishing records the snapshot, exposes it in Tipster Slips and counts toward quota; published slips **cannot be edited or deleted**, per prior user agreement. Count server side, with concurrency-safe enforcement and precise day-boundary logic; do not trust the visible count alone.
- Do not mutate already-purchased selections or existing published results. Publish errors preserve the unsaved current slip and show actionable recovery.

### E5. After publishing (20–23)
- Show saved/published feedback, private draft inventory versus read-only published inventory, **permanent tipster code**, slip-specific link, `Copy code`, `Copy link`, and `Share slip link` for creator only. Use actual existing routes and link builders; URLs in screenshots are **illustrative, not authoritative API paths**.
- Each code stays permanent if nickname changes; code sharing/search goes to that tipster's slip discovery state (not necessarily to a full public profile). A direct slip link opens locked/unlocked state based on the current logged-in buyer's entitlements.
- Keep payouts, role upgrade approval, tipster payment method and referral services as they currently function; no changes to their underlying handling in this UI task. If relevant link/share controls already exist, **surface and reuse** them instead of making a second implementation.

## F. Ranking implementation boundary (02, 07, 24, 25)
- A tipster's ranking factors, as agreed, are **(1) verified historical performance, (2) time since joining Goal Hint, (3) recent publishing activity**, including an inactivity penalty. Display sample size and lookback period; do not present a score formula from a mock-up as real data.
- Personalised display: bought slips first, favourite tipsters second, ranked rest third, with upcoming/recent slips prominently surfaced. Do not rank older settled wins ahead of relevant upcoming/purchased results in a way that hides the user's intent. Users' explicit sorting selections must be respected within each appropriate section.
- If there is no current ranking/favourites service, add a clearly scoped implementation plan for the smallest required persistent/API changes rather than changing existing tables, permissions or ranking under the guise of CSS-only work. **User approval is required for any non-UI behavioural/backend change beyond the explicitly authorised manual selection workflow.**

## G. Shared component conditioning matrix

| Existing component/service | Existing usage (unchanged) | New conditional use | Hard prohibition |
|---|---|---|---|
| **Matches match-card + fixture list** | `/en/matches` shows league, kickoff, statuses, predictions, copy controls | `/en/builder` Manual Build: same appearance/data, hide copy, replace Upcoming with `+ Add to slip` or `✓ Added`; opens market selector | Do not change `/en/matches` cards, copy, status, scores or navigation. |
| **Markets / outcomes dialog** | Auto Build Filters: All / Automatic / multiple checkbox outcomes | Manual Build: one *global* radio selection for the chosen fixture, with odds/probability and Apply | Do not force Auto Build to one pick or duplicate market lists. |
| **Shared status summary cards** | Current Slips and other pages | Reuse exact component on both Slips tabs; same geometry, data per tab | No duplicate markup or global CSS regressions. |
| **Shared tab navigation** | Builder Auto/Manual | Slips Tipster/Goal Hint with equal width, underline, aligned labels | Do not render them as unrelated giant buttons. |
| **Existing date calendar** | Both date and date-range selection | Same picker; compact, aligned trigger | Do not rewrite calendar internals/range logic. |
| **Existing search/filter controls** | Matches page, Slips page | Reuse in Manual Builder fixture browser and Tipster discovery | Do not create a second filter state/API. |
| **Existing slip draft/publish services** | Manual tipster workflow | Move controls into condensed/expanded selected-slip panel | Do not change unpublished/published persistence semantics. |
| **Existing payment integration** | Mobile money/subscriptions/slip purchases | Use same payment flow for buy slip with alternate number and existing verification | Do not build a new payment processor or grant access on client callback alone. |
| **Existing auth and tipster roles** | Registration, approval, code, authorisation | Show creator-only controls and buyer-specific unlock/sharing states | No privilege bypass or changing approval flow. |

## H. States, usability and visual QA

- Screens are sequential reference **states**, not 26 new routes. Prefer **one reusable component per concept**, conditional on state, role and current context.
- Mobile screenshots target ~430 CSS-pixel viewport. Test 320, 360, 390, 430, 768 and 1440 CSS-pixel widths; ensure keyboard-safe dialogs, full-width left/right alignment, no clipped text, appropriate menu anchoring, and minimum touch target ~44px.
- Both light/dark themes should use existing tokens. Use real logo/assets where already available; do not copy mock-up placeholder glyphs or fictional sample logos into production.
- Dropdown options should display fully without awkward line breaks; date text + icon align horizontally; page content should not shift on tab toggle; sticky slip bar must not obscure bottom navigation or publish actions.
- Provide loading, error, disabled, empty, no-odds, free, locked, purchased, payment-pending/failed/success, draft, published, max-three-reached, and auth-required states. Reuse current UI patterns and content where possible.
- Use accessible tablist, buttons, single-choice radio group, date picker, keyboard focus rings, screen reader status/labels and responsive modal scroll locking. The selected market should be identifiable beyond colour.
- Do not embed personal account numbers or payment phone numbers from user screenshots; use masked, current-account values only. Mock-up numbers and sample records must not ship as hardcoded user data.

## I. Acceptance checklist (run as regressions)

- [ ] Screenshot 01/06 tab styling shared, 50/50 and left-aligned; Tipster default. Six stat cards identical in geometry across tabs; values correctly scoped.
- [ ] Tabs, summary cards, date, sort, search, slip cards share identical left/right container edges on mobile and desktop.
- [ ] Tipster date + sort in one row; search under them at full width; existing Choose dates functionality unchanged.
- [ ] Sort dropdown fully readable at 320/360/430 widths, anchored within viewport and navigable via keyboard/touch.
- [ ] Goal Hint Slips generation, filters, odds bands, subscription checks and other app pages remain functional; no regression to shared components.
- [ ] Manual Builder fixture cards originate from existing Matches components; copy icons absent in manual context but present on Matches.
- [ ] Manual `+ Add to slip` opens reused Markets selector without navigation; `All/Automatic` hidden only there.
- [ ] Selecting Over 2.5 clears a prior Over 1.5 or Home Win; exactly one selection per fixture across all markets. `Cancel` leaves draft unchanged; `Apply` adds/replaces one record only.
- [ ] Odds and probabilities are from existing services; missing values are labelled rather than invented; odds totals do not silently treat missing values as 1.
- [ ] Added match visibly toggles to `✓ Added`, Current slip summary updates, Change and Remove work and use same shared market component.
- [ ] Save draft/private resume works; Publish slip moves to review and retains price/0-for-free handling and immutability; 3/day limit enforced server-side.
- [ ] Published tips show code/link/share for creator only; purchased slips show unlocked picks and copy but no buyer Share; alternate payment phone number never becomes the owner.
- [ ] Purchased content appears before favourites and ranked discovery; heart state persists and respects auth; ranking sample sizes and recency are defensible.
- [ ] Nothing from mock-up sample data or arbitrary component names is hard-coded into production. UI compiles, unit/integration/e2e tests pass, responsive smoke tests pass.

## J. Completion report required from coding agent

Return: (1) concise list of affected files, (2) **existing components reused with precise original paths**, (3) new conditional props/variants, (4) any behavioural/backend changes proposed or implemented (especially favourites/ranking), (5) screenshots of implemented mobile/desktop states referencing **01–26**, (6) results of acceptance tests, and (7) any deviations from references with reasons. **Do not claim completion for functionality not implemented.**
