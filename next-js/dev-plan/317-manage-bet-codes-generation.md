# 317 Manage Bet Codes booking generation

## Goal

Extend the shared Add Booking Code workflow on `/en/builder` and `/en/slips` with secure automatic booking-code generation while retaining manual entry, the existing bookmaker registry, slip access rules and source selections.

## Implementation

- [x] Add Paste and Generate to the shared booking-code dialog and constrain its content to the dialog width.
- [x] Read the public Manage Bet Codes bookmaker catalog and capability flags; expose country and global configurations using their API keys.
- [x] Keep the API key in server runtime configuration and send direct football picks through `POST /v1/book` with documented authentication and idempotency headers.
- [x] Resolve Builder fixture, market and odds information on the server; use immutable stored selections for published Tipster slips and integrity-checked snapshots for Goal Hint slips.
- [x] Require a verified API response and valid total odds. Show exclusions and reasons for partial results, mark affected legs with a tooltip and require confirmation before saving.
- [x] Charge non-admin generation at UGX 1,500 from spendable wallet credit; provide the existing wallet top-up checkout and refund unsuccessful generation. Admin generation is free.
- [x] Update overview, UI, Tipster and payments documentation. Keep source status separate from deployment status.

## External contract findings

The API's public `/v1/bookmakers` catalog exposes `supports_book` and country configuration data; a catalog key represents each regional or global configuration. `POST /v1/book` accepts 1–50 direct picks, uses `strict: false` for valid partial codes, and supports `accept_odds_change: false`. Its `verified` field means the created code passed the provider's load-back check. Goal Hint uses only selections represented by its supported canonical football markets. Country configurations are selected through their documented bookmaker keys because the book request has no separate country field. The docs do not define individual `failures` item fields; Goal Hint maps by fixture identity/team pair or index when available, and fails closed if no source pick can be identified.

The provider's authentication documentation says third-party access to API results requires separate written agreement. Production configuration must wait for any required agreement. `GOAL_HINT_MANAGE_BET_CODES_API_KEY` is server-only and remains absent from both hosted runtime profiles, so generation is disabled after deployment.

## Verification and rollout

- [x] Read the live booking, bookmaker, capability, authentication and OpenAPI documentation before implementation.
- [x] Run Prisma generation, database validation, TypeScript and targeted lint. Wallet tests pass; the existing Tipster test file still has three source/mock failures described below.
- [x] Apply the bookmaker migration in staging and production. Keep the server secret unconfigured pending provider authorization.
- [x] Deploy the same verified artifact to staging and production and pass both hosted Chrome feed gates.
- [ ] Inspect the shared booking-code dialog at desktop and mobile widths in both light and dark themes; the hosted release gate covers feed readiness, not this dialog interaction.

The source and migration are deployed. Paid automatic generation remains disabled until the server API key and any required provider agreement are configured. Manual entry and Paste remain available.

Verification: `npm run db:generate`, `npm run db:validate`, `npm run typecheck`, targeted ESLint, and `npm run test:theme:rendering` passed. The existing wallet and Tipster source test invocation reports 12 passing and 3 failing tests: two assertions expect older JSX patterns already absent from the checked-in components, and one transaction stub lacks `tipsterSlip.groupBy`. The local browser check remains pending because the development database has an unrelated failed Tipster migration; the theme contract script reports existing `1em` values in `desktop-slip-styles.tsx` and `tipster-slip-card.tsx`.

Deployment evidence on 25 December 2026: commit `b4df42984508dc2992aa6b61d625ca3736b0deec`, Next build `f3uOe_6BBN_FUdhe3Blp6`, archive SHA-256 `d26e7529798bd83a6e5a70e13c48541014593165ef7d1633488ea4a91b880457` (53,328,301 bytes). Both environments applied the new bookmaker migration and verified all 114 required migrations. Staging Chrome passed with ready Matches and Best Slips summaries, zero fixture coverage, and no page errors. Production Chrome passed with 85 Matches, 10 Best Slips, ready summaries, and no page errors. The API key was absent from both hosted profiles; generation therefore remains disabled.