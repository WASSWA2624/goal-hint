# Goal Hint — Tipster Slips: Implementation Prompt

## Objective
Extend the existing Goal Hint application to support creator-made **Tipster Slips**, paid individual slip access, tipster discovery and tracked performance, approved tipster accounts, manual slip creation, sales and withdrawal requests. Reuse the app's production architecture, authenticated users, fixtures, odds, markets, subscription access, payment integration, navigation and design system. **Do not rebuild the app or replace the existing builder.**

## Before coding
1. Inspect the supplied app repository, existing `/en/slips`, `/en/builder`, matches/predictions, account, admin, payments, subscriptions, permissions, settlement and prediction-result logic.
2. Identify existing API contracts, validation, database models, localisation, navigation, scheduled jobs and reusable components. Provide a concise implementation plan before major structural changes.
3. Preserve the current Goal Hint dark-blue style, responsive mobile layout and bottom navigation. The attached PNGs are **concepts**, not pixel-perfect instructions; the HTML prototype is an interactive layout illustration with **fictional** numbers and matches.
4. Display brand text as **Goal Hint** with a space. Do not add a redundant visible “Slips” heading where the existing bottom navigation already identifies the page.
5. Maintain existing behaviours unless explicitly changed below; do not introduce unnecessary duplicated screens, menus or filters.

## 1. Tipster access and approval
- An existing registered user may **apply to become a Tipster** from their account (e.g. Account → Become a Tipster). Application is **free for now**; architect configuration for a possible future non-zero application charge, but **do not collect one now**.
- Collect an editable public **nickname**, payout provider/network, payout phone number and verified payout account holder details, with appropriate validation and privacy. Never make a phone number publicly visible by default.
- The application status is `not_applied`, `pending`, `approved`, `rejected` or `suspended`, with an audit trail. Admins can approve/reject with reasons, review payout details and suspend access. Decide whether re-application is allowed by configuration, not hidden hard-coding.
- **Only an approved tipster** can publish. Other registered users can continue using the existing Builder and app normally.
- On approval, generate a unique, **permanent, non-reusable tipster code**. Nicknames can change and need not be unique; use immutable internal account IDs for ownership. Sample display: `KingTips · KT001` (sample only; production codes should have adequate collision resistance).
- Add a Tipster Dashboard within the account experience; avoid inserting a new bottom navigation destination unless the existing information architecture truly requires it.

## 2. Existing Slips page: minimal UI changes
- Keep the existing six status cards: All, Won, Lost, Pending, Void and Cancelled. Values must reflect the selected source and relevant filters; avoid misleading aggregate statistics.
- Remove the horizontal date scroller. Use the freed space for compact **existing** total-odds-range buttons: `5–10`, `10–20`, `20–50`, `50–100`, plus calendar and existing Filters action (adapt gracefully at narrow widths). Preserve odds filter semantics; **do not replace the real ranges with mock-up ranges**.
- Add a compact, two-option switch: **Goal Hint Slips** and **Tipster Slips**, with **Goal Hint Slips** selected by default. Keep the current auto-generated-schedule and subscriptions logic intact.
- Only in **Tipster Slips**, show search by nickname, permanent tipster code or slip code; time-period chooser for results (7/15/30/90 days and all time), sorting, and concise tipster-performance rows (nickname, code, win rate, won/settled count, average total-slip odds). Include number of settled slips, so a one-slip 100% performance isn't visually equivalent to a large sample.
- Show published free/paid Tipster Slips with tipster identity, slip reference, total odds if calculable, selection count, price or Free, status, and lock status. Search should return relevant published slips on the same page; it should **not force** navigation to a separate profile.
- Avoid heavy multi-card performance dashboards inside the slip feed. Use virtualisation or paginated loading as appropriate.
- Remove empty-state links such as Browse Matches, Browse Predictions, Yesterday/Today/Tomorrow/Help and Results & Performance from the old empty area. Copy: **“No slips available yet.”** and **“No slips have been published in this odds range yet.”** Don't use “Best Slips”.
- Ensure any publicly shareable tipster sales link opens the correct slip and source tab. Route through app login when necessary and return to the intended slip; a URL alone never confers paid access.

## 3. Slip visibility, payment and ownership
- **Goal Hint Slips**: full predictions require a valid Goal Hint subscription, just as today.
- **Tipster Slips**: browsing metadata is permitted. Free slips open without payment according to the agreed public-user policy; paid slips are purchased **individually**, regardless of subscription status.
- Before payment, show nickname/code, genuine historic win rate, published timestamp, number of selections, total odds if available, price and the button **“Buy this slip for UGX [amount]”**. Hide individual fixtures, chosen markets, picks and any other data that would reveal paid selections. Prevent data leaks through API payloads, HTML hydration, search indexing, caches and client-side requests; blurring text in the UI is **not** sufficient.
- Clicking Buy reuses the app's **already operational payment gateway and flow**. Let the user choose **registered phone number** or **another phone number**; only ask for the alternative number when selected. The payment integration does **not** require the user to select a Mobile Money network. Preserve the existing PIN/approval handling and routes as appropriate.
- Confirm payment **server-side**, with gateway signature verification/idempotency and webhook reconciliation. Attribute the purchase to the **authenticated buyer account**, not the payer's phone number. Only then create the ownership entitlement and unlock the selections. If payment succeeded but entitlement was not granted, reconcile automatically and expose a support path.
- Purchased slips remain accessible under **My Purchased Slips**, even after subscription expiry. A buyer can view, copy fixtures/markets/selections and track settled results. **Do not show an in-app Share button for customers.** Only the publishing tipster gets a sale-link sharing action. Be candid in requirements that screenshots and manual copying cannot be completely prevented.
- Provide payment receipts, purchase-state handling and a carefully reviewed terms/refund policy. A losing prediction alone is not a refund trigger; allow legally required refunds, duplicate-charge corrections and failure-to-deliver cases. Do **not** implement an unconditional ban on refunds.

## 4. Builder: add manual mode, preserve automatic mode
- Keep `/en/builder` and its current **Auto Build** experience: total slips, odds bands, match count, pick-probability ranges, reuse setting, kickoff window, searchable markets, saved custom filters and current optimisation logic.
- Add a compact mode switch: **Auto Build** (existing, default) | **Manual Build** (new). Do **not** change existing automatic-generation algorithms as a side effect of this feature.
- Manual Build should be available for approved tipsters to publish; if non-tipsters can experiment, make the difference between private unsellable drafts and published Tipster Slips explicit.
- Manual workflow: choose date/time interval; optionally league; search fixtures by team/competition; filter supported markets and probability where available; open a fixture; choose a supported market and an explicit outcome/pick; show genuine odds when available, otherwise **Odds unavailable**; add/remove picks to a draft slip; review picks, total odds where calculable and price (Free or UGX amount); preview; publish after explicit confirmation.
- The `Markets` dialog in the screenshots is designed for **eligibility filtering / automatic pick choice**. **Do not treat “Automatic” market checkboxes as explicit manual picks.** Manual mode requires a particular fixture + market + outcome for each selection. Reuse the same market catalogue, parsing and validation utilities rather than duplicating the catalogue.
- Handle suspended fixtures, expired kickoffs, unavailable/mismatched prices, unsupported odds, duplicates, inconsistent selections and stale data before publication. Odds are informational; do not fabricate odds or multiply a total when any constituent odds are missing. Keep probability absent when it cannot be estimated reliably.
- Drafts can be edited/deleted; a **published slip cannot be deleted**, and its original selections, odds snapshot, price and publication timestamp cannot be silently changed. Admin moderation can hide/suspend a published slip while retaining an immutable audit record and purchaser access per policy.
- Set default maximum **3 published Tipster Slips per tipster per calendar day**, measured in **Africa/Kampala (EAT)**. Expose a server-side admin setting to raise limits later. Do not count ordinary Auto Build results against the Tipster publication allowance unless an explicitly approved publication flow is added. Display `x of 3 published today` and enforce the limit atomically server-side to prevent concurrent bypass.

## 5. Performance measurements
- Calculate Tipster performance automatically from published original selections and authoritative actual match results, never from creator-entered win/loss claims.
- Slip settlement rules: all required picks won → Won; any definitive losing pick → Lost; remaining unresolved → Pending; void/cancelled selections apply the app's consistent settlement policy, with explicit handling and auditing. Avoid counting Pending/Void/Cancelled in the won/(won+lost) denominator unless the agreed policy explicitly says otherwise.
- Win rate = winning settled slips / (winning + losing settled slips) × 100. Show **sample size** prominently alongside percentage. Select timeframe by publication or settlement date using one documented consistent rule and label it; preferably settled-in-period for a performance interval.
- Average total slip odds should be derived from **published odds snapshots** for eligible slips; exclude missing-odds slips from that average and disclose its sample size if useful. Never misrepresent a high win rate as guaranteed success.
- Cache/aggregate stats keyed by tipster and period and recompute on settlement changes; allow search/sort without scanning all slips for every request.

## 6. Tipster pricing, sales, earnings and payouts
- Each tipster sets each slip's price, including **Free**. Validate nonnegative prices, supported UGX increments, sensible configurable limits and payment availability.
- Send customer payments through **Goal Hint's existing payment integration**, not directly to the tipster. For successfully completed and non-reversed sales, allocate **60% gross to the tipster** and **40% gross to Goal Hint**. Goal Hint absorbs the approximate **3% transaction cost** from its 40% share; verify actual processor fee and record it exactly rather than assuming it always equals 3%.
- Example: UGX 5,000 sale → tipster UGX 3,000; Goal Hint gross UGX 2,000; if provider fee is UGX 150, Goal Hint net before other costs is UGX 1,850.
- Dashboard shows **Overview | Slips | Earnings | Payouts**, plus nickname, permanent tipster code and publication allowance. In Earnings display **Pending**, **Available/cleared** and **Paid Out** with individual sales and credits/reversals. Prefer a transaction ledger, not editable balance fields.
- Tipster can add/update and verify payout details. **Payout requests are on demand**, not weekly or Friday-only, and limited to cleared available balance. Validate amount and recipient, protect against duplicate/concurrent withdrawals, track `requested`, `approved`, `processing`, `paid`, `failed`, `cancelled` and related transitions. Never claim payment completed until the actual disbursement is confirmed. Admin can review payout requests and reconcile payments.
- Treat reversed/refunded payments and failed disbursements as ledger events; protect against negative available balances and consider a configurable clearing/reserve policy consistent with law and payments-processor requirements.

## 7. Data, APIs and architecture
- Use existing schema conventions and add migrations for applications/approval decisions; tipster public identities; manual drafts, published slip immutable snapshots and picks; slip purchases/entitlements; settlement results; sales/earnings ledger; payout methods and requests; optional price and publish-limit configuration.
- Index permanent tipster codes, slip codes, search-friendly nicknames, creation/publish time and relevant statuses. Use stable IDs and idempotent payment order/payment event references.
- Required authorisation: admins review applications and payouts; only approved tipster owners publish, price and share their own slips; customers read only entitlements they own; publicly browsable metadata must omit paid predictions. Authenticate all relevant endpoints and rate-limit sensitive actions.
- Reuse shared prediction/market outcome calculations and match catalogues to avoid divergent behaviour between Auto Build, Manual Build, slip display and settlement. Paginate/filter backend-side, and cache read-heavy rankings/stats with correct invalidation.
- Use safe transactional updates for maximum-publish limits, purchase entitlements and earnings credit. Audit privilege changes, edits, moderation, publish actions, payment events and disbursements.

## 8. QA and delivery checklist
- Add unit/integration/e2e tests for: account application and admin approval; nickname changes and immutable codes; disabled/suspended tipsters; manual fixture search and pick selection; missing odds; free/purchased/locked views; payment using a different phone number; no access on unconfirmed payment; webhook duplicates; subscriptions independent of Tipster purchases; post-payment purchased-slip view; publication limit 3 per EAT day under concurrency; non-deletable published history; sorting/period win-rate maths; reversals and payouts; mobile responsiveness; search and deep-link navigation.
- Test unauthorised API access and verify that the hidden paid fixtures/picks are **not sent to unpaid clients**.
- Keep existing routes, subscribed-slip experience, payment integration, localisation and bottom tabs working. Make any necessary schema migrations backward-compatible. Report changed files, run tests, residual risks and deployment/configuration steps.
- **Do not hardcode the sample fixture names, tipster names, codes, odds or performance figures from design mock-ups.**

## Included design artefacts
- `designs/interactive-prototype.html`: mobile-oriented navigable HTML prototype, including Slips, lock, payment number choice, successful payment, unlocked slip, Auto/Manual Builder, application and dashboard. **Buttons simulate behaviour; it is not connected to payment, backend or real fixtures.**
- `designs/goal_hint_app_flow_and_dashboard_infographic.png`: purchase screens and dashboard concept.
- `designs/goalhint_slips_experience_ui_mockup.png`: alternative layout and earnings concept. Screens may vary from existing production colour/theme; favour production styling.

## Decisions to verify with product owner before irreversible implementation
- Free slip visibility for non-logged-in visitors; moderation/takedown effects on prior buyers; actual legal, gaming, payment-provider and tax requirements for selling tips; minimum withdrawal and payout processing time; whether a tipster may publish multiple outcomes from one fixture; how void legs affect settlement; and what qualifies for ranking eligibility. These are policy choices, not grounds to invent new product behaviour.
