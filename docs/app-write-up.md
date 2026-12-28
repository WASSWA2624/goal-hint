# Goal Hint — App Specification

The checked-in implementation defines current behavior. This document describes the product contract. The [app overview](APP_OVERVIEW.md) summarizes the latest verified rollout, and the [implementation documents](../implementation-docs/) cover source, operations and evidence by topic.

## Current product reference

Goal Hint serves football fixtures, forecasts, results, published slips and member tools in English. The public origin is `https://goalhint.com`. The web app powers the browser and native Flutter host. User-facing dates and job schedules use East Africa Time where the feature specifies a reporting calendar. [Product policy](../next-js/src/domain/public-policy.ts), [system overview](APP_OVERVIEW.md).

### How members pay

An eligible signed-in member selects a package in **Subscribe**. **Pay** shows its name and catalogue price in the configured currency for the registered phone's market. **Continue** opens the selected eligible method. [Checkout](../implementation-docs/payments.md).

| Method | Member action and verification |
| --- | --- |
| **Goal Hint registered number** | Authorize Uganda mobile money with ShuleKeeper or an enabled international collection through Flutterwave. |
| **Pay with another number** | In Uganda, verify the number by checkout SMS. ShuleKeeper collects the package quote including UGX 100 less any eligible credit. |
| **Visa Card** | When enabled for the country, eligible members use hosted Flutterwave checkout. The server verifies the purchase. |
| **Wallet balance** | A fully funded quote debits spendable credit and issues the access period together. A verified automatic Mobile Money top-up adds wallet credit. |

An eligible member can start a new Mobile Money payment while an earlier one is pending. **Account → Payments** opens individual requests for status checks and authorization resume. **Subscribe** offers **WhatsApp admin** when configured and **Contact Us** otherwise. **Account → Referrals → Redeem days** opens earned-day redemption. [Payment follow-up](../implementation-docs/payments.md#settlement-and-status), [wallet and referrals](../implementation-docs/wallet-and-referrals.md).

### How subscriptions work

Guests can see fixtures, scores, completed predictions and eligible slip previews. Members sign in by phone and password. Effective Paid Access **Off** grants admitted members free feature access and pauses their new purchases and wallet auto-renewal. Effective **On** requires current paid, trial, redeemed referral or granted access for protected features. The owner controls the global setting and can require Paid Access for an individual account. [Effective access](../implementation-docs/subscriptions.md#effective-access).

One confirmed purchase grants one fixed period. It starts at confirmation or queues after existing access. Periods use 24-hour days and the account shows expiry in East Africa Time. Wallet auto-renewal is opt-in and uses the active plan’s current price and available spendable credit. Flutterwave and manual checkout each purchase one period. [Periods and renewal](../implementation-docs/subscriptions.md#end-to-end-flows), [wallet and referrals](../implementation-docs/wallet-and-referrals.md).

## Repository architecture and implementation status

`next-js/` contains the App Router web app, APIs, authorization, Prisma schema, workers, tests, brand assets and packaging scripts. `flutter/` contains the native host, per-platform adapters and native release scripts. Each app keeps its numbered implementation plans in its own `dev-plan/` directory. Shared feature prompts live in `prompts/`. [Web guide](../next-js/README.md), [web plans](../next-js/dev-plan/000-index.md), [Flutter plans](../flutter/dev-plan/000-index.md).

## 1 Product purpose

Goal Hint helps football followers find upcoming and completed matches, interpret probabilistic forecasts and check recorded outcomes. Slips are prediction combinations and can carry verified bookmaker prices. Goal Hint provides information. Bet placement and stake handling are outside its scope. [Matches and display](../implementation-docs/markets-and-display.md), [prediction limits](../implementation-docs/prediction-engine.md#gaps-and-limits).

## 2 Navigation and everyday use

| Place | Current behavior |
| --- | --- |
| **Matches** · `/en/matches` | Opens on Today and Pending. Search, date, status and market filters narrow the stored feed. Exact kickoff groups default to league name order within each section. Filters can group by league and choose its within-section sort. Historical searches normally open on all outcomes. |
| **Match Details** · `/en/matches/{fixtureId}/{slug}` | Shows fixture facts and any available forecast, market, eligible price, match events, statistics, lineup and revision evidence. |
| **Slips** · `/en/slips` | Browses published slips by Kampala date or period, result, odds band, probability and leg count. Stable publications open at `/en/slips/{day}/{rank}`. Legacy Best Slips links redirect to Slips. |
| **Builder** · `/en/builder` | Generates a transient batch from the applied criteria for eligible viewers. Members can save criteria. Eligible slips support branded image export and shared links. |
| **Performance** · `/en/performance` | Reports frozen official picks, market results and published slips. |
| **Account** · `/en/account` | Opens login, registration or recovery for guests and the account workspace for members. The owner workspace uses `/admin` and `/analytics`. |
| **Community** | Opens **Join our community** from public navigation when the owner enables it. The action can appear under **More**, depending on the layout. |

[Navigation and UI](../implementation-docs/ui-implementation.md), [Builder](../implementation-docs/slip-builder.md), [sharing](../next-js/docs/slip-sharing.md).

### Join our community

Guests and signed-in members can open **Community** to browse the enabled WhatsApp Group, WhatsApp Channel, Telegram, TikTok, X, Instagram, Facebook and YouTube destinations. Support numbers and links follow the configured global, country or region audience. Guests see global items only. Configured links open the external platform. Enabled destinations without a link show **Coming soon**. The owner manages public visibility and each destination in **Admin → Settings → Community**. [Community settings and navigation](../implementation-docs/authentication.md#community-invitations).

The automatic **Join our community** invitation uses configured WhatsApp Group and WhatsApp Channel links. Guests can see one invitation per visit. Registered users default to at most twice per rolling 24 hours, at least 12 hours apart. Frequent visitors and accounts that reported joining use the weekly rule. Opening a link from the invitation starts a join attempt, and **Did you join our community?** appears on return. **Yes** saves a signed-in user’s self-reported membership. The manual **Community** action remains available whenever its public visibility is enabled. [Reminder and confirmation flow](../implementation-docs/authentication.md#community-invitations).

## 3 Mobile interface and styled components

Both themes reuse semantic tokens and common controls. Compact layouts apply below `64rem`, with additional phone spacing below `48rem`. Filters and Markets fill the phone viewport, and larger layouts support maximizing and restoring the same draft. Matches cards and Match Details offer individual home and away name copy actions and a full fixture action. The latter uses `Home vs Away Country League` with available competition text. Shared foreground progress sits below the active header. [Responsive layout](../implementation-docs/ui-implementation.md), [copy actions](../next-js/docs/match-card.md#copying-team-names).

## 4 Prediction markets and result rules

The four base groups are match result, double chance, both teams to score and the 2.5 match total. Regulation includes stoppage time. The catalogue uses stable identities for market, period, team, line and outcome. Extended outcomes depend on qualification and the stored publication. A verified score and the selection’s grading rule determine the recorded grade, including applicable half outcomes, pushes and voids. Slip legs use a compact label vocabulary and retain their sealed selection and odds. [Market catalogue and grading](../implementation-docs/markets-and-display.md), [outcome labels](../next-js/docs/prediction-outcomes.md).

## 5 The daily schedule in East Africa

Daily fixture selection and publication use the reporting calendar and feature-specific cutoffs. Forecast revisions can update ahead of the final lock. The normal official lock is five minutes before kickoff. The Best Slips daily batch publishes before 02:30 Kampala for fixtures from 03:00 to 03:00 the next day, sealing the selected record, original prices and rank. Owner-authorized dated exceptions are documented separately. Stored match results update each settled leg. Scheduled day checks and live observations follow separate worker cadences. [Fixture and result policy](../implementation-docs/fixtures-and-live-data.md), [publication cycle](../implementation-docs/automatic-slips.md).

## 6 Football data and research sources

Private workers ingest API-Football fixtures, results, events, statistics, lineups and odds when scope, rights, quotas and evidence permit. Current and upcoming discovery takes priority over resumable historical coverage. Public pages and APIs read stored projections. Exact odds retain bookmaker, market, selection, timing and evidence identity and appear only within applicable rights and access. [Football data](../implementation-docs/fixtures-and-live-data.md), [odds](../implementation-docs/odds-and-market-updates.md).

## 7 How predictions are produced

The active Local Engine-first worker builds estimates from point-in-time football evidence, recording either an estimate or an availability reason for each fixed catalogue pick. Current live publication uses the Local Engine, and the last verified production worker ran with provider forecast fallback disabled. Older AI and provider publication revisions retain their recorded provenance under their own rules. Upcoming official selection requires an eligible exact quote. A qualifying priced fallback can fill the featured display slot when no official pick qualifies. [Prediction engine](../implementation-docs/prediction-engine.md), [last verified worker deployment](../implementation-docs/deployment-and-version-control.md#forecast-readiness-and-result-recovery-promotion).

## 8 Accuracy and honest probability scores

A percentage describes the stored forecast from its named source. Available confidence is a separate evidence score. Performance uses the frozen official selection and verified settlement. A slip’s average pick probability is the arithmetic mean. New Best Slips omit a joint win estimate while that model awaits qualification. Earlier qualified estimates can remain on their sealed records. [Prediction evidence](../implementation-docs/prediction-engine.md), [slip limits](../implementation-docs/automatic-slips.md#verification-and-limits).

## 9 Technical architecture and state

The web app uses TypeScript, Next.js App Router, React, Prisma, styled-components and scoped client state. Server code owns authorization and reads and writes. URL state represents accepted filters and direct page links. Drafts and transient results belong to the relevant screen. Flutter opens the configured trusted origin and can supply navigation, appearance, recovery, sharing and download bridges. [Package manifest](../next-js/package.json), [UI architecture](../implementation-docs/ui-implementation.md), [Flutter integration](../flutter/docs/web-app-integration.md).

## 10 Database and audit records

MySQL is the development database and hosted deployments use MariaDB. Prisma owns the schema and migration inventory. Lifecycle and publication records preserve fixture identity, forecasts, decision versions, quote evidence, settlement and slip history. Access periods, payment review and wallet changes retain their own audit and accounting records. Schema changes follow the migration runbook. [Schema](../next-js/prisma/schema.prisma), [database deployment](../implementation-docs/deployment-and-version-control.md), [wallet ledger](../implementation-docs/wallet-and-referrals.md).

## 11 Endpoints and background operations

Matches uses `/api/matches`, `/api/matches/summary` and `/api/matches/markets` for stored results, aggregates and the authorized catalogue. Slips and Builder use separate archive, observation and sharing routes. Account, owner and webhook operations validate their own authorization and input. Football ingestion and slip publication run as separate supervised jobs, with independent release and monitoring records. [Matches API](../next-js/docs/match-feed-api.md), [API routes](../next-js/src/app/api/), [worker operations](../implementation-docs/server-management-and-worker-optimization.md).

## 12 SEO and language infrastructure

English is the supported public locale. Published pages use canonical URLs and metadata based on the route and applicable data. Staging and protected surfaces use the configured indexing restrictions. Legacy public links redirect where a verified replacement exists. [Public policy](../next-js/src/domain/public-policy.ts), [indexing policy](../next-js/src/server/seo/policy.ts), [redirects](../next-js/next.config.ts).

## 13 Performance accessibility and security

Matches and Slips can stream a usable shell while stored data loads. Browser refresh and pagination preserve the accepted view when it remains valid for the current viewer. A prepared connection page can recover failed documents at the original URL. Rolling Matches waits up to 30 seconds for headers, while other documents use 15 seconds. The service worker caches the connection page and its verified assets. Account and protected data follow server authorization. Keyboard labels, focus and live feedback use shared controls. [UI behavior](../implementation-docs/ui-implementation.md), [connection recovery](../next-js/docs/offline-startup.md), [authentication](../implementation-docs/authentication.md).

## 14 Operating costs and delivery phases

Provider work runs within approved scope and quota leases. Discovery, live results, required cutoffs and odds work use designated priorities and reserves. Hosted deployments promote the same verified web archive from staging to production and gate activation on migration-ledger and HTTPS checks. Native installers have separate build, signing and publish steps. [Operations](../implementation-docs/server-management-and-worker-optimization.md), [web deployment](../implementation-docs/deployment-and-version-control.md), [native releases](../flutter/docs/releases.md).

## 15 Acceptance criteria and launch decisions

Release tests cover behavior at the relevant boundary, including UI, authorization and stored data. Fixture and integration tests establish source behavior. Dated receipts record what ran on each environment or device. The app overview tracks unresolved production checkout, device and model qualification. [Current boundaries](APP_OVERVIEW.md#current-boundaries), [release records](../implementation-docs/deployment-and-version-control.md).

## 16 Sources and implementation references

- [App overview](APP_OVERVIEW.md) for the latest verified release state.
- [Implementation documents](../implementation-docs/) for feature-level source references, runbooks and evidence.
- [Web plans](../next-js/dev-plan/000-index.md) and [Flutter plans](../flutter/dev-plan/000-index.md) for project history and acceptance criteria.

## Historical October 2026 launch specification

The October plan remains available at its pinned revision, including launch scope, proposed phone-only access, original cost and quota assumptions, and acceptance criteria. In a local checkout, use `git show e39cc79e:docs/app-write-up.md`. The numbered sections above follow the same topics and describe the current implementation. [Historical October launch specification](https://github.com/WASSWA2624/goal-hint/blob/e39cc79eaf97a27b47fba0ef247caec19ba9d16d/docs/app-write-up.md#historical-october-2026-launch-specification).
