# GoalHint booking codes — implementation prompt

Implement and test booking codes end to end in the existing GoalHint repository. A subscriber should be able to open a slip, choose an eligible bookmaker, understand exactly which picks and charges apply, and copy a working code. A creator should be able to attach codes without rebuilding a slip on a bookmaker’s site. Never place bets.

## 1. Inspect first, then implement

Read repository instructions. Trace the actual Next.js routes, server logic, schema, scheduled jobs, permissions, account country and time zone, translations, settings, payments, wallet and tests. Identify the canonical implementation for each change. Record a short change map with actual file paths, then proceed with the work.

- Inspect the Slips page, both Builder tabs, tipster publishing, existing manual codes, Bookmakers settings, subscription packages and checkout. Verify actual generation times and odds bands in code. Preserve existing schedules, odds ranges, API-Football data, prediction logic and slip access.
- Capture baseline mobile and desktop views in both themes. Reuse the existing app chrome, layout, navigation, component hierarchy, typography, spacing, icons, dialogs, controls and design tokens. No redesign, parallel settings pages, new UI framework or unrelated refactors. Add only the smallest necessary changes using established patterns.
- Audit the existing wallet before enabling wallet payments. Verify balances, currencies, funding, debits, refunds and transaction history with tests. Report defects and fix those necessary for this flow. Keep subscription checkout and entitlements working independently.

## 2. Follow the provider contract

Check the current [Manage Bet Codes documentation](https://managebetcodes.app/docs), [OpenAPI](https://managebetcodes.app/docs/openapi), [capabilities](https://managebetcodes.app/docs/capabilities), [bookmaker directory](https://managebetcodes.app/bookmakers), [authentication and use terms](https://managebetcodes.app/docs/authentication), [resolve](https://managebetcodes.app/docs/resolve), [booking](https://managebetcodes.app/docs/book), [limits](https://managebetcodes.app/docs/limits) and [operations](https://managebetcodes.app/docs/operations). Record the version and verification date. Recheck paths, request fields, billing and retry rules against live documentation before coding.

- Keep API calls and credentials server-side. Use the existing secret store and configuration conventions. Document required variables without values. Isolate provider-specific mapping and calls in a small module that can be replaced later.
- Use official identifiers and distinguish generation, conversion, viewing and tracking. A directory entry or conversion capability alone proves neither local generation nor redemption. Do not guess identifiers, regional coverage or shared-code compatibility.
- Confirm written provider permissions for commercial distribution, paid access, third-party use, storage, caching and reuse. Keep affected production functionality disabled pending applicable permissions. Continue implementation and testing with fixtures and mocks. Never make live purchases or spend real credits in automated tests.

## 3. Extend existing admin controls

Populate Bookmakers from the documented catalogue. Import or refresh idempotently, preserving manual entries, logos, local overrides, historical links and explicit disables. Allow manual additions and manual code entry without implying API support. Flag retired or changed capabilities for review.

Start with South Africa, Nigeria, Ghana, Kenya, Uganda, Tanzania, Rwanda, Cameroon, Senegal, Zambia, Egypt and DR Congo. Exclude Malawi, Ethiopia and Morocco from this rollout. Preserve unrelated country settings.

- Support global bookmaker enablement, per-country availability, verified regional targets and generation mode per bookmaker and country. Modes are automatic, on demand and disabled. Global disable wins. Disabled generation stops new API calls. A disabled bookmaker is hidden. Keep manual entry possible where allowed.
- Only expose the intersection of supported countries, verified capabilities for the requested API operation, admin settings and user eligibility. Derive country using GoalHint’s trusted account rules. Prevent client overrides. Test locally before enabling each pairing, including betPawa Uganda. Only reuse across countries with verified compatibility and permission.
- Add global defaults with package overrides and local currency pricing. Show effective values, inherited state and **Restore defaults**. Explicit zero and off must survive inheritance. Separate the included allowance switch from paid access so administrators can offer included only, paid only, both or neither. Let admins choose included versus purchase-only bookmakers.
- Start with one included GoalHint unlock and one included Builder generation daily, on-demand generation, free manual entry, duplicate protection and usage alerts. Allow extra purchases where authorized and priced. Keep unverified integrations disabled. Admins set generation and unlock prices by package and country. No hardcoded user prices, exchange rates or provider plans.

## 4. Keep two independent daily allowances

| Counter | What consumes one unit | What stays independent |
|---|---|---|
| GoalHint slips | First successful reveal of a distinct eligible booking code on an app-published slip | Opening the dialog, viewing picks and copying again are free |
| Builder | Each successfully generated distinct booking code requested by a user or tipster | Auto Build and Manual Build share this one counter. Building a slip alone and entering an existing code manually are free |

Preserve Manual Build access for approved tipsters and existing privileged roles. A Builder slip remains user-created even when Auto Build assembled it. Admins incur no user charge or allowance deduction. Record their provider usage. Background generation never deducts a subscriber allowance.

Enforce both limits on the server per account and local calendar day. Reset at midnight in the user’s trusted IANA time zone with no carryover. Handle daylight saving, concurrent devices, time-zone changes and package changes without granting a second daily allocation. Keep wallet money and previously acquired access separate from daily counters.

Use applicable included units first. Paid-only bookmakers and excess codes require explicit purchase confirmation. For multiple targets show the included count, paid count and total before committing. One confirmed shared code counts once. Separate regional codes count separately. Same valid code reopened by the same entitled user remains free. A provider reuse hit does not automatically entitle a different user.

## 5. Use the existing mobile flow

Rename **Copy Slip Codes** to **Copy Booking Codes**. Title the existing dialog **Booking Codes**. Keep it in place. List only relevant bookmakers with existing logos and names, one short status and one action each. Keep locked values out of HTML, API payloads, client state, previews, shares and logs.

| State | Visible action or message |
|---|---|
| Previously unlocked and valid | Show code and **Copy**. Confirm with **Copied** only on clipboard success |
| Included | **Unlock** with a short count such as “1 left” |
| Paid | **Buy · UGX 1,000** using the actual local price |
| Partial | **8/10 picks** with an accessible details control |
| Pending or unavailable | **Checking…** or **Unavailable**. Prevent duplicate submissions |

Show reset time compactly. Confirm each new unlock with the resulting balance, such as “Unlock this code? 1 of 2 left.” For the final unit use “Use your last included code?” Combine partial details and cost in one confirmation. Never reveal or spend on dialog open. Offer one-tap copying after unlock and manual selection if clipboard access fails. Preserve keyboard focus, screen-reader labels, touch targets, locale formatting and existing empty states.

For either Builder tab, extend the existing slip editor with **Add Booking Code**. Offer **Manual** and **Generate**. Manual accepts bookmaker, eligible countries and validated code. Generate allows multiple bookmakers and eligible countries, with valid defaults bounded by admin settings. Preview availability and cost, confirm once, then attach successful codes to that slip. Retain existing codes and publishing rules. Show failures per target and retry only outstanding targets.

## 6. Match selections and handle partial availability

Keep the original slip immutable. Associate each bookmaker result with its slip version, provider target, verified country scope, selections, omissions, odds and validity. Revalidate after slip edits. Never block publication of the original slip because a bookmaker lacks a market or the API is down.

1. For automatic mode, process enabled, verified targets after slip creation via existing jobs. Attach complete verified results in the background where permitted. Defer partial generation until selection and confirmation. For on-demand mode start when the user selects a bookmaker. Avoid checking every bookmaker on each page view.
2. Map each fixture by verified IDs or unambiguous teams, competition and UTC kickoff. Match period, team side, market, outcome and exact line. Never treat API-Football IDs as provider IDs. Away goals under 3.5 must never become total goals under 3.5 or away goals under 2.5.
3. Use the documented resolve operation before booking. Check each target independently. Keep original pick numbers and distinguish missing fixture, missing market or line, ambiguity, odds movement and temporary failure. Do not silently drop or substitute selections. Retry transient errors safely.
4. If eight of ten picks qualify, show “8/10 available · Missing #2 and #3” with expandable names, reasons and updated bookmaker odds where known. Ask “Continue with 8?” alongside quota or price. Support any nonempty subset the bookmaker accepts. With zero valid picks show unavailable, skip booking and charge nothing.
5. Bind confirmation to the exact accepted subset, odds, price, target and slip version. Book only that subset with strict matching where supported. If required, resolve the reduced set again. Avoid unrestricted partial booking that could drop further picks after approval. Reconfirm changed selections, odds or charges. Respect plan expiry and documented pick limits. Never silently split slips.
6. Verify the returned code against all approved selections before release. A success status or nonempty readback alone is insufficient. Hold mismatches and unknown results for reconciliation. Never charge for a missing or unverified result. Store and reuse only as authorized. Prevent new sales after expiry, invalidation or relevant kickoff. Preserve valid prior unlocks.

## 7. Payments and wallet accounting

Reuse the existing subscription-style payment interface with a separate booking-code order purpose, admin-set prices and supported local methods. Do not activate or extend a subscription. Preserve the selected slip, bookmaker, pending approval and return destination through checkout.

- Offer **Pay with Wallet** when sufficient. When short, show **Load Credit** and **Pay Directly**. Route Load Credit through the familiar payment interface with code-specific amounts, including advance funding. Direct payment covers the exact approved order. Preserve a wallet top-up path. Avoid introducing a separate expiring token balance.
- Before confirming an advance payment show the exact split. Example only — “Pay UGX 5,000 · Code UGX 1,000 · UGX 4,000 to wallet.” For a UGX 2,000 payment on the same order the wallet gains UGX 1,000. If simply topping up, credit the full verified amount. Show the receipt and updated balance.
- Calculate price, currency, ownership and permissions server-side. Use integer currency units following existing currency conventions. Validate payment status, amount, currency and order reference directly with the payment provider. Authenticate callbacks. Never trust a redirect or client success message.
- Reserve funds and allowances before expensive work, then settle only successful approved codes. For prepaid money record the receipt once, reserve the order portion and credit excess exactly once. Never credit the full deposit and separately add the excess. Never double debit. Release wallet holds on failure. Refund failed direct charges through the original payment route and track pending refunds. Preserve intended advance deposits. For partial batch success settle successful targets only.
- Use existing durable order, ledger, entitlement and job patterns. Add minimal backward-compatible migrations and uniqueness constraints where needed. Separate provider generation identity from each user’s purchase and unlock. Make each action idempotent across retries, double taps, concurrent tabs, callbacks, crashes and delayed responses. Use short local transactions and reconciliation across external calls. Keep pending operations visible. Never blindly rebook or recharge after a timeout.

## 8. Operate within provider limits

Read account usage and rate-limit headers as documented. Track provider credits, minute/hour/day request ceilings and daily search/resolve units separately from subscriber allowances. Current planning assumptions are one work unit per resolved pick, zero booking credits for resolution, and two API credits per created code including partial codes. Recheck live rules before release. A cancelled preview still uses work units. An uncertain booking can leave a provider charge held.

Use bounded queues, deduplication, per-user throttles, documented retry delays and safe idempotency keys. Recheck stale plans and kickoff times before resuming. Budget background work as well as interactive calls. Prefer approved interactive requests when capacity is scarce. Pause new calls at hard limits, preserving predictions, existing authorized copies and manual entry. Show a brief retry message without charging.

Expose configurable spending ceilings and default alerts at 75%, 90% and 100%. Track usage, remaining balances, failure reasons, partial rates, successful codes, charges, refunds, revenue and provider costs by country and bookmaker. Redact secrets, code values and payment details. Keep a traceable admin change history.

## 9. Unresolved policies and rollout

Preserve existing access rules for non-subscribers and tipster audiences. Whether non-subscribers may purchase individually, how viewers unlock tipster-paid codes and whether pre-kickoff replacements are free remain open. If existing rules do not decide these, leave new purchases or charges for those cases disabled and report the decisions required. Do not silently grant access, double-charge viewers or automatically charge for replacements.

Deploy behind existing rollout controls where available. Provide a safe disable path that preserves manual codes, published slips, balances, pending refunds and prior rights. Start with verified bookmaker-country pairs. For betPawa Uganda, verify a real authorized test code loads the exact approved fixtures, markets and lines without placing a bet. Label untested coverage explicitly.

## 10. Acceptance tests and handoff

Use project-native unit, integration and end-to-end tests. Include these cases.

- [ ] Existing scheduled generation, subscription checkout, manual codes, publishing and tipster permissions still work with the integration disabled or unavailable.
- [ ] Reimport preserves overrides. Global disable beats country enablement. A Kenya/Tanzania-only bookmaker is absent for Ugandan users, including direct API access.
- [ ] With two Builder units, one Auto Build code plus one Manual Build code exhausts Builder only. Building five slips alone consumes zero. A GoalHint unlock leaves Builder unchanged. Third paid code requires confirmation. Copying repeatedly never charges again.
- [ ] Test local midnight, no rollover, package change, separate switches, zero limits, expired subscription and simultaneous last-unit claims.
- [ ] Test full, partial, empty, changed odds, wrong team or line, expired plan, cancelled confirmation, unsupported target and mismatched readback. Original slips stay intact.
- [ ] Verify the UGX 5,000 example increases the wallet by exactly UGX 4,000 after one successful UGX 1,000 code, even with duplicate callbacks. Cover insufficient funds, payment failure, direct refund, partial batch, delayed success and crash recovery.
- [ ] Simulate quota exhaustion, throttling, ambiguous timeouts, expired codes and duplicate jobs. Confirm no duplicate provider work or charges.
- [ ] Compare before and after on narrow mobile and desktop, light and dark themes. Check long names, localized prices, keyboard navigation, clipboard failure and absence of locked codes in network responses.

Run relevant lint, type checks, tests and build. Review the final diff for unrelated changes. Deliver a concise summary of changed files, settings and defaults, migrations, configuration, tests actually run, remaining limitations, verification evidence and rollback steps. Separate mock results from verified live behavior. Do not claim production readiness where permissions, payment checks or local redemption remain unverified.
