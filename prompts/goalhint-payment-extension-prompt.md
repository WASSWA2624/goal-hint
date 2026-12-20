# Goal Hint — Canonical International Rollout Implementation Prompt
**Prepared:** 20 December 2026  
**Scope:** Existing Goal Hint application; Uganda + 11 additional countries.  
**Priority:** Correctness, preservation of live behaviour, minimal changes, one canonical implementation.

## Your role and non-negotiable first step
You are the coding agent working in the **actual Goal Hint repository**. **Before editing any file**, inspect the current code, database schema/migrations, configuration, deployment setup, automated tests, and existing UI on web and Flutter hosts. Read the existing repository implementation documentation, especially:
- `implementation-docs/payments.md`
- `implementation-docs/subscriptions.md`
- `implementation-docs/wallet-and-referrals.md`
- `implementation-docs/tipster-slips.md`
- `implementation-docs/authentication.md`
- `implementation-docs/communications.md`
- `implementation-docs/ui-implementation.md`
- `implementation-docs/deployment-and-version-control.md`
- `docs/APP_OVERVIEW.md`, `docs/app-write-up.md`, `docs/subscriptions.xlsx` where relevant.

**The attached documentation describes an implementation at a point in time, not proof of current runtime behaviour.** Verify all assumptions against source code and deployed configuration. Produce a short baseline inventory and change-impact map **before implementation**, identifying existing providers, payment intents, country detection, plan data, wallet denomination, communications/contact configuration, UI surfaces, tests and migrations. Do not replace functioning code simply because it differs from a proposed design.

## Objectives and supported countries
Extend Goal Hint from Uganda to these **12 countries total**:
1. Uganda
2. South Africa
3. Nigeria
4. Ghana
5. Kenya
6. Tanzania
7. Rwanda
8. Cameroon
9. Senegal
10. Zambia
11. Egypt
12. Democratic Republic of the Congo (DR Congo / DRC)

**Do not add Malawi, Ethiopia or Morocco** as part of this rollout.

The existing Ugandan experience must remain intact **except for adding card payment**. Enable the other 11 countries using existing integrations and minimal, appropriate UI changes. Do not redesign the app, rewrite authentication, rebuild payment infrastructure or create an unrelated sandbox system.

## Canonical design principle
Use **one authoritative server-side set of country/method eligibility and payment-routing rules** consumed by all external payment entry points; avoid duplicated provider-selection logic in Subscribe, Wallet and Tipster Slips. Likewise, use **one reusable audience-visibility evaluator** for community links and support contacts, while retaining their existing separate admin management screens. Reuse existing components, models and services where possible. Changes must be canonical: no competing implementations, duplicated constants, shadow endpoints, inconsistent validations, or contradictory documentation.

## Country determination and registration
- Determine the member's default country from the **international dialling code of the registered phone number**; use robust phone parsing and a canonical ISO country identifier.
- Country prefixes are not always unique across territories; handle ambiguity deterministically and safely using existing phone validation and any available verified country metadata. Do not infer unsupported precision. A number's prefix is a default routing signal, **not proof of residence or phone ownership**.
- Preserve the existing signup/login and account-admission flows. **Do not add registration OTP** or a new registration country picker.
- Do not add a new country picker to normal checkout.
- If country is unsupported, ambiguous or required provider capability is unavailable, show a clear, safe unavailable state rather than silently using Uganda's gateway/currency.
- Consider existing accounts, changed phone numbers, sessions, cached views, legacy data and admin reporting. Never change a historical payment's country or currency based on a later phone-number update.

## Payment methods and routing — required matrix
| Member country | Registered-number mobile money | Another-number mobile money | Card |
|---|---|---|---|
| **Uganda** | **ShuleKeeper**, preserve existing behaviour | **ShuleKeeper**, preserve existing SMS OTP and any current quote/fee rules | **Flutterwave-hosted card checkout** |
| **Other 11 supported countries** | **Flutterwave only if that country, currency and method are supported and enabled** | **Not available; hide option** | **Flutterwave-hosted card checkout only where supported/enabled** |

- **Provider selection depends on country AND payment method**, not country alone.
- Uganda's visible checkout options are **Goal Hint Registered Number**, **Another Number**, and **Visa Card** (preserve existing labels where already established, making the new card label clear).
- Card support must be checked using official Flutterwave documentation and actual account enablement; do **not** assume that every listed country supports every card or mobile-money method. If the gateway supports additional card brands, do not silently change the explicitly requested Visa presentation without checking product requirements.
- International mobile-money payer is the **registered phone number only**. Do not offer an alternate number or SMS OTP outside Uganda while the current SMS provider lacks coverage.
- The existing alternate-number SMS OTP for Uganda is a checkout verification step, not registration OTP; keep it intact.
- Existing provider and payment code may differ across flows: inspect and consolidate carefully without discarding ledger, receipts, reservations, webhook handling or retries.
- **Use current official Flutterwave documentation** for checkout initiation, method/currency availability, signatures/webhooks, transaction verification, API parameters, return handling and error cases. Confirm ShuleKeeper's existing documented integration from source. Do not invent endpoints, fields, countries, capabilities or rates.
- Flutterwave handles card entry/authentication in its hosted checkout. Goal Hint starts the checkout and waits for a **server-verified** outcome; never handle raw card credentials.
- A redirect or client-side “success” is **not** proof of payment. Verify transaction identity, merchant, amount, currency, reference, status and intended account/purchase before fulfilling.
- Make callbacks, polling, returns and retries **idempotent**: one verified transaction must grant an entitlement or wallet credit **exactly once**.
- Preserve pending payments when users close checkout or lose connectivity. Distinguish pending, confirmed failure, definitive refusal, expired authorization and verified success. Do not automatically mark an uncertain payment failed.
- Preserve ShuleKeeper signed-callback semantics and its limitations: do not invent a provider failure lookup if none exists.
- Maintain existing audit, payment history, reconciliation, refunds/reversals and security controls. Do not expose credentials or webhook secrets.

## Apply routing to every external-payment use case
Implement consistent eligibility and provider routing for:
1. **Subscription purchase / renewal / extension** (including wallet-part payments where supported).
2. **Wallet top-up**.
3. **Individual paid Tipster Slip purchase**.

Internal wallet-balance spending, ledger transfers and earned-day redemption are **not external gateway charges**; preserve their existing semantics. Each flow must bind the payer, amount, currency, payment intent, reference and eventual fulfilment to the correct member. Preserve split payments, reservations, receipts, purchases, settlement, revenue reporting and admin oversight. Do not assume the current Tipster Slip gateway matches the subscription gateway: documentation describes a separate Flutterwave slip checkout; inspect and adapt it.

## Country-specific subscription plans and pricing
- Extend **Admin Dashboard → Plans** rather than replacing it. Retain existing create, edit, delete, activation/deactivation, duration, history and deletion-safety behaviour.
- Allow admins to configure **country, currency, local price, duration and status** for plans, using the existing catalogue's identifiers/relationships appropriately.
- Show users only active, payable plans for their determined country, with the correct **configured local currency** and price.
- Prices are **set explicitly per country by the administrator**. Do not derive international prices by automatic conversion from UGX. Do not invent the amounts.
- Preserve existing Ugandan plans, UGX prices, historical purchases, terms, entitlements and subscription durations.
- Validate ISO currency, decimal precision, minor units, price boundaries, uniqueness, and provider support. Store monetary values precisely, never with floating-point arithmetic.
- Snapshot country, currency, configured catalogue price, fees and actual cash due on payment attempts/receipts so later edits cannot change historical records.
- Existing Uganda “another number” extra charge documented as UGX 100 must remain unless the actual code and current product rules show otherwise. Do not apply this fee automatically to other countries or to card payments.
- Keep subscription expiry, trial, access, automatic renewal, referral and paid-access policy unchanged unless a necessary international compatibility fix is identified.

## International wallet and multi-currency accounting — mandatory inspection
The supplied `wallet-and-referrals.md` documents a **UGX-denominated** wallet (`MemberAccount.creditUgx`, append-only `WalletEntry`, UGX limits, holds, auto-renewals and transfers). **Do not simply relabel UGX balances as local currency.** Before modifying, trace every wallet consumer, balance, reservation, correction, transfer, renewal, refund, ledger and reporting path.

Implement the **smallest safe canonical multi-currency approach** that supports international users without mixing denominations or corrupting existing Ugandan balances. Document the chosen invariant and migration strategy. In particular:
- Never sum different currencies without an explicit reporting conversion methodology.
- Never silently convert existing UGX credits or create unrecorded FX gains/losses.
- Maintain per-currency ledger consistency, exact minor-unit handling and transaction-level currency checks.
- If cross-currency wallet use, transfers or auto-renewal cannot safely be implemented in scope, explicitly disable only the unsupported cross-currency action with clear UI feedback rather than silently charging the wrong amount.
- Preserve historical records, pending holds, debt, corrections, limits and idempotency.
- Make the design reviewable before risky migrations; use additive, reversible migrations wherever feasible.

## Country/region visibility for communications and support
Extend **existing Admin Settings** and existing link/contact presentation; do not build WhatsApp/Telegram/Facebook/YouTube groups, manage external group membership, or implement join approvals inside Goal Hint. Administrators create/moderate those groups **outside** the app. Goal Hint only stores, labels and displays configured links/contacts.

Applies to:
- WhatsApp, Telegram, Facebook, YouTube and other existing community/social links.
- Customer-support telephone numbers and their existing call/WhatsApp/SMS actions.
- Every app surface where these appear (menus, Contacts, support/help flows, login/recovery where relevant, web, Android and desktop).

**Visibility audience:**
- **Global / All Countries**
- **Selected Countries** (one or many)
- **Selected Regions** (one or many, e.g. East Africa/West Africa)
- **Disabled** (hidden everywhere)

Prefer a **separate enabled/disabled switch** plus audience selection so disabling does not erase prior assignments. Support both one number shared across multiple countries and multiple numbers for one country. For regions, use a **defined, centrally maintained mapping** of supported countries to regions; avoid ad hoc inconsistent region names or accidental inclusion of unsupported countries. The same shared evaluator should determine country/region/global visibility, while the existing admin settings for support numbers and social links remain separate.

- Determine audience from the registered phone's country.
- A Kenyan member sees Kenya-assigned plus applicable regional and global items, not Uganda-only items; equivalent behaviour for every supported country.
- Preserve existing links and numbers. Default previously unassigned items to **global** during safe migration unless a current explicit audience rule exists.
- Respect enabled state across every endpoint and UI, including cached content; avoid exposing hidden contacts in a public API payload merely because a UI filters them.
- For unauthenticated visitors whose country cannot be established reliably, show **global-only** items; do not leak country-specific links.
- Admin changes should preferably take effect through existing server-side configuration without rebuilding clients. Inspect current architecture; if a redeploy is genuinely required for a structural change, explain the smallest safe release plan. Do not promise zero redeploy in all circumstances.
- Keep admin controls compact, responsive, consistent with current styling, and editable without duplicating content.
- External invitation links can still be shared outside Goal Hint; the app only controls **its own display**.

## UI/UX preservation
- **Minimal, intelligent changes only**. Reuse existing screen layout, components, spacing, navigation, labels, theme and responsive behaviour.
- Uganda checkout must remain familiar, with **only the addition of Visa Card** and unavoidable minor layout adjustments.
- International users see only supported payment choices, appropriate prices/currency and their eligible communication/support contacts.
- No broad redesign, duplicate screens, new onboarding, unnecessary copy or extra country picker.
- Validate mobile, desktop, responsive web, Flutter Android/desktop hosting and hosted Flutterwave return/navigation behaviour.

## Documentation conflicts and how to resolve them
The supplied documentation indicates:
- Subscription ShuleKeeper payment is already implemented for Uganda, including alternate-number SMS verification.
- Wallet top-ups and paid Tipster Slip checkout have Flutterwave-related implementations, potentially with different routing.
- The wallet ledger and many reports use UGX.
- Admin Plans currently store UGX prices.
- Communications documentation discusses **in-app message audiences**, which are **not automatically the same as external social links/support contacts**. Inspect the actual Settings models before extending them.

These are **inspection findings from supplied documents, not instructions to trust stale code paths**. If documentation conflicts with running code or these explicit product requirements, investigate, preserve live data, follow the product requirements where safe, and document the discrepancy and migration. Do not overwrite the separate in-app announcements/communications workflow unnecessarily.

## Implementation order
1. Read docs and code; inventory current behaviour, payment flows, data, tests, deployment and risk.
2. Identify a canonical country resolver, method availability/provider routing, and audience visibility service.
3. Design and review additive database changes for country plans, currency/payment snapshots, wallet denomination, and link/contact audience assignments.
4. Implement shared backend rules, secure endpoints and provider integration **by adapting existing code**.
5. Extend Admin Plans and existing Settings editors with minimal controls.
6. Update member checkout, wallet, Tipster Slips, support and social link presentation.
7. Update historical data safely; preserve Ugandan plans, wallets, contacts, entitlements and pending transactions.
8. Add and run unit/integration/end-to-end/regression tests.
9. Update canonical docs and deployment notes; produce a concise change report with modified paths, migrations, verification evidence, remaining limitations and rollback steps.

## Acceptance tests (minimum)
- Uganda registered-number subscription/mobile-money: existing ShuleKeeper route unchanged.
- Uganda alternate-number: existing OTP, quoted fee, ShuleKeeper route and verification unchanged.
- Uganda Visa: hosted Flutterwave checkout; server-confirmed subscription activation.
- Each of the 11 other countries: correct country/currency/plan; supported registered-number mobile money and/or card only; **no Another Number** option.
- Unavailable Flutterwave country/method: clear unavailable message, no attempted invalid charge.
- Wallet top-up and Tipster Slip purchase use the same country/method routing, with **exactly-once** credit/unlock on verified settlement.
- Duplicate webhook, duplicate browser return, repeated status check, concurrent checkout and interrupted checkout do not double-credit or double-grant.
- Amount/currency/reference mismatch never fulfils; secrets remain server-only.
- Existing Uganda wallets, balances, holds, debt, corrections, referrals, auto-renewals, purchase records and paid access survive migration.
- International wallet accounting never conflates UGX and other currencies; no silent FX.
- Plan price edits affect future quotes only, not historical attempts.
- Global link/number visible everywhere; country-only visible only in that country; multi-country and region audiences work; disabled items hidden everywhere.
- Existing unassigned contacts remain global; admin changes propagate appropriately.
- Guest with unknown country sees global-only links.
- Existing authentication/signup **does not gain OTP**.
- Web/mobile/desktop layouts and existing navigation remain intact.
- Run existing automated suites and add focused regression coverage for all modified payment/ledger/admin settings paths.

## Release and operational safety
- Do not create a parallel sandbox integration, reset production data, or perform unnecessary real-money charges. Use existing test mechanisms, mocks and safe provider test configuration **only as needed for validation**, without rebuilding the gateway.
- Respect the current production/staging separation, secrets, merchant enablement and deployment process.
- Gate unverified country/method combinations until provider account capability and operational readiness are confirmed.
- Use migrations with rollback/forward-repair plans; back up critical payment/ledger records as appropriate.
- Do not enable a new country until pricing, payment method, support/contact configuration and reconciliation are validated.
- Clearly flag any required operator action (Flutterwave account enablement, credentials, webhook registration, country plan prices, country-specific channel links and support numbers). **Do not invent these values**.
- If a requirement is technically blocked or would risk existing money/data, stop that particular risky change, document the blocker and safe alternative, and continue independent work.

## Definition of done
The delivered implementation is **canonical, minimal, consistent and tested**. Existing Ugandan functionality remains stable; Visa is added; 11 countries have correctly configured available payments and country-specific plans; external funding routes and wallet accounting are safe; and social/support contacts follow country/region/global/disabled visibility. Every significant change is documented with evidence, and no payment, entitlement, wallet or historical record is corrupted.
