# Goal Hint — Targeted Mobile UI Refinements (existing components only)

**Scope:** `/en/slips` and the existing Tipster Slip / Manual Build slip-card display.  
**Delivery:** screens `01`–`09` and `00-ORIGINAL-SLIP-CARD-visual-source.jpg` in this folder.  
**Priority:** the *actual current repository components and owner's original screenshot* are authoritative; the numbered PNGs illustrate only the approved UI differences. Never replace an existing card or browser/app chrome with the mock-up's approximations.

## 1 — Strict non-negotiable implementation boundaries

1. **UI ONLY.** Do not edit slip generation, prediction probability models, settlement, payment, subscription logic, account ownership, access permissions, database schema, server endpoints, API outputs, ranking rules or existing social sharing. Do not invent payment screens or a second share system.
2. **Reuse existing components** and identify their real paths before editing. Required: the expandable **slip card**, its match rows, copy controls, expand/collapse chevron, share action; both Slips tabs; six shared summary cards; the date-range picker **trigger and existing calendar dialog**; Combined odds dropdown; Sort slips dropdown. Avoid parallel or duplicated components.
3. **Preserve the existing app chrome:** logo, header icons, theme, mobile bottom navigation, Chrome/browser shell shown in references, spacing conventions and desktop responsive layout. Do not create a new app shell. The Chrome bars in these PNGs are mock-up framing, not something the coding agent should implement in the application.
4. All visibility differences must be **context-specific**. Do not change Goal Hint algorithm-generated slip display when removing prediction probability from manually created Tipster Slips.
5. User screenshots and the real code take precedence over sample numbers, names, icons or visual approximations in these illustrations. The mock-up sample `Football Expert`, code `GH-T1042`, win rate `82%`, UGX `5,000` and odds `5.14` are **fictional placeholders**.

## 2 — Approved unchanged screens: 01–03

- `01-Tipster-Slips-approved.png`: Retain its tab styling, six cards, compact date trigger, wide sort and full-width search. Only live values/records change with state.
- `02-Tipster-Sort-approved.png`: Keep existing sort semantics and option labels; wide menu remains inside mobile viewport and does not wrap awkwardly.
- `03-Existing-Choose-Dates-approved.png`: Retain existing `Choose dates` dialog, single date and date-range behaviour, calendar navigation and apply/cancel actions **unchanged**.

## 3 — Goal Hint Slips: 04–05

- `04-Goal-Hint-Slips-shared-date-trigger.png`: Replace its *trigger appearance only* with the **very same reusable date-picker trigger used on Tipster Slips**, a calendar icon and selected value on **one horizontal baseline**, with matching icon/text visual height. No extra two-line `Date` label. Its single-date value remains supported; date ranges display using the same formatting/layout as Tipster Slips.
- `05-Goal-Hint-Odds-menu-shared-date-trigger.png`: Same date trigger, compact Combined odds selector and dropdown menu of `2–5`, `5–10`, `10–20`, `20–50`, `Above 50`. Don't change band data, selection or filter semantics.
- Filters remains existing icon-only trigger to leave more width. Preserve original Goal Hint Slips content/empty states and the same shared six-card layout across tabs. Maintain consistent top margin and both container edges at 320, 360, 390, 430px mobile widths.

## 4 — Existing slip-card template: 06–09

**DO NOT CREATE A NEW SLIP CARD**. Find the original component used by Goal Hint and reproduce its existing structure from `00-ORIGINAL-SLIP-CARD-visual-source.jpg`: pale-blue slip header, number, date/time, status, total odds, match count, share action if authorised, expand/collapse, numbered match rows, league, teams and logos, existing copy icons, outcome labels and odds. Use the existing component and its existing match-card row subcomponents and tokens.

### Tipster vs Goal Hint semantics

- A Tipster's historical **win rate** may appear beside their nickname and permanent tipster code, as a separate creator metric, if already available. Never mislabel it as a slip prediction probability.
- **Do not display a combined 'Probability' or per-pick win probability percentage on any manually selected Tipster Slip**, because tipsters choose their own picks rather than the app's algorithmic predictions. Remove only those UI elements conditionally for Tipster Slip context; **do not globally remove probabilities from Goal Hint Slips**.
- Preserve **copy buttons on league and team labels and wherever already present** in the existing expanded slip card. These were removed only from match cards inside Manual Build *fixture discovery*, not from the published/open slip template.
- Display odds only where existing data provides them. Never invent missing values or pretend manually chosen picks were algorithmically scored.

### `06-Tipster-Slip-owner-original-card.png`

- Owner sees their original-style published slip card with tipster identity/code, applicable historical win rate, total odds, match count and full match rows. Use **existing share icon and existing native/web share handler** to share the slip sales link via compatible messaging/social applications. Do not build a new share workflow. Maintain original expand/collapse, league/team copying and outcome labels.

### `07-Paid-Tipster-Slip-locked-original-card.png`

- Unauthorized viewer sees only permitted public header data (tipster identity/code, win rate if public, total odds, match count, actual price), and a compact `Buy this slip for UGX [price]` action. **Do not show any protected match, team, league, market, outcome or prediction information, even as blurred text or copyable HTML.** Reuse existing access rules and existing lock component; do not implement front-end-only protection as a substitute for authorisation.
- The buy action launches the **already integrated checkout/payment flow**, using its existing payer-number choice, review and confirmation states. Do not add new providers, payment methods, mock success, API calls or database logic. If the current entitlement payload exposes protected data, flag it as a separate security defect rather than changing server logic under this UI-only task.

### `08-Purchased-Tipster-Slip-original-card.png`

- After existing purchase entitlement is confirmed, show the **same original expandable slip card** with match details, selected outcomes, odds and copy controls. Buyers must not receive the tipster-only Share slip/sales-link action. Do not restrict copying in a way that changes already supported features.

### `09-Manual-Build-existing-slip-preview.png`

- The current in-progress Manual Build slip **uses the same existing expandable slip card**, not a new invented preview card, with tipster picks and no app-computed probability. Existing Save draft / Publish controls remain attached to that slip through their existing UI and handlers (usually further down expanded content). The original fixture list remains re-used from Matches, with copy icons hidden *only there* and existing Add/Change/Remove actions. Do not overhaul this flow in this targeted revision.

## 5 — Reuse plan for coding agent

1. Inspect current components and existing props, then **extend the existing slip card conditionally** for Goal Hint vs Tipster context; no duplicate markup tree.
2. Reuse **the exact same date-picker trigger component** on Goal Hint and Tipster tabs. Preserve selected dates, the date-range dialog and filter logic.
3. Keep existing share/copy/payment actions and permission checks. Only show existing actions for the roles currently authorised.
4. Make visual-only adjustments locally using existing responsive styles. If reuse has any risk of changing other screens, isolate conditionals by mode and test both contexts.
5. Verify the resulting visual output against each numbered PNG and original `00` screenshot. If mock-up formatting conflicts with source code/source screenshots, **follow the real reusable component**.

## 6 — Minimal acceptance checklist

- `01–03`: approved Tipster controls unchanged; no tab/card movement or dropdown wrapping.
- `04–05`: Goal Hint date trigger looks identical to the Tipster date trigger; both single date and range fit; compact odds menu, filter icon; no new date modal.
- `06`: original card template, tipster identity, **no combined/per-pick prediction probability**, copies and owner share work via existing implementation.
- `07`: locked card has *zero protected match and pick fields* shown to viewers without access; existing Buy routes into existing payment flow.
- `08`: authorised purchased viewer sees original expanded match rows/copy buttons, no owner-only share action.
- `09`: original current-slip card in Builder, tipster probability hidden, existing Save/Publish actions, no duplicated slip component.
- UI at 320, 360, 390, 430px and desktop; dark/light themes; no sideways scroll, clipped labels or position jumping.
- Final coding-agent report identifies the actual component paths reused, visual files changed, and explicitly confirms **no backend or business logic edits**.
