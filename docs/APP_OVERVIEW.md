# Goal Hint — App Overview

Goal Hint is an English-language football information and prediction app. Visitors browse fixtures and results, compare forecasts and eligible odds, and review published slips. Members can build slips when their access permits it. Administrators manage users, access, payments and reporting. Goal Hint provides estimates and analysis. Betting and stake handling are outside its scope. [Product policy](../next-js/src/domain/public-policy.ts), [app specification](app-write-up.md).

## Hosted release

| Surface | Last verified deployment |
| --- | --- |
| Web | On 4 December 2026, staging and production activated `0b8b5e1a`, Next build `YmYt8KJfrdGqzNsoz2Q6F`, and verified 101 MariaDB migrations. Staging uses `noindex` and keeps live provider jobs disabled. [Web rollout](../implementation-docs/deployment-and-version-control.md#phone-spacing-and-matches-recovery-rollout). |
| Android | Production offers the signed universal APK `1.0.0+8`. The public download matched the signed artifact, and a clean API 36 emulator opened live Matches. Staging showed an empty release catalog. [Download](https://goalhint.com/en/download), [native rollout](../implementation-docs/deployment-and-version-control.md#native-app-downloads). |
| Scheduled jobs | On 4 December, production verified football worker `38031914` with Local Engine-first forecasts, provider forecast fallback disabled and fresh result polling. Best Slips runs on a separate schedule. [Football worker promotion](../implementation-docs/deployment-and-version-control.md#forecast-readiness-and-result-recovery-promotion), [operations](../implementation-docs/server-management-and-worker-optimization.md). |

## Football, predictions and slips

| Surface | Current behavior |
| --- | --- |
| **Matches** · `/en/matches` | Opens on Today and Pending. The default groups are exact kickoffs in ascending order, with leagues alphabetized inside each group. Filters can switch to league grouping and set within-group order. Historical views default to all outcomes. Markets starts clear. An exact filter applies the selected outcome and its own probability, confidence and odds criteria before counting and paging. Load More keeps the visible fixture in place when the accepted list can be reconciled. [Feed and display](../implementation-docs/markets-and-display.md), [coverage](../implementation-docs/fixtures-and-live-data.md). |
| **Match Details** · `/en/matches/{fixtureId}/{slug}` | Can open before forecasts are available. It shows the score, status and available predictions, prices, statistics, events, lineups and revisions. Desktop uses a section sidebar and compact screens use tabs. Archived revisions retain their original evidence. [Match Details](../implementation-docs/markets-and-display.md#match-details-on-desktop-and-mobile), [odds display](../implementation-docs/odds-and-market-updates.md#delivery-to-matches-match-details-and-slips). |
| **Performance** · `/en/performance` | Reports frozen official picks and published slip outcomes. It accepts market family or exact selection filters. The Local Engine records forecast estimates or availability reasons. An upcoming official pick needs sufficient evidence and an eligible exact pre-match price. Full-access Matches viewers can see a Pending provisional count before the normal five-minute cutoff. An eligible priced fallback can fill the display slot when no official pick qualifies. [Prediction engine](../implementation-docs/prediction-engine.md), [market display](../implementation-docs/markets-and-display.md). |
| **Slips** · `/en/slips` | Opens on Today, Pending and the 2.50–5.00 total-odds band. Dates, outcomes, probability and match count can narrow the archive. Historical views default to all outcomes and preserve original rank within each past day. Each published slip uses one bookmaker and keeps its original selections and odds as results settle. Its stable link is `/en/slips/{day}/{rank}`. [Publication and archive](../implementation-docs/automatic-slips.md). |
| **Builder** · `/en/builder` | Starts with five slips, 5.00–10.00 total odds, 75% minimum pick probability and six market groups in Automatic mode. Eligible members can choose outcomes, include an overnight kickoff window and save presets. Each leg requires a stored forecast and an exact quote. The builder ranks slips by win strength, considers kickoff overlap for ties and displays the chosen batch in kickoff order. Load More reveals another 20 from that result. Eligible slips can be shared or exported as branded images. [Builder](../implementation-docs/slip-builder.md), [sharing](../next-js/docs/slip-sharing.md). |

Matches cards and the Match Details banner have separate icon actions for the home name, away name and full fixture text. The fixture copy joins both full names with `vs` and appends the available country and league. Matches and Slips put outcome cards above the dates. Below `48rem`, the main lists and Match Details use tighter vertical spacing. Filters and Markets open full-screen on phones, and larger layouts can maximize and restore them while retaining drafts. [UI implementation](../implementation-docs/ui-implementation.md), [copy behavior](../next-js/docs/match-card.md#copying-team-names).

Slip cards and exports use compact pick labels. A saved leg can retain its original forecast confidence, and the average pick probability is the mean of the leg probabilities. New Best Slips omit the whole-slip win probability while the joint model awaits qualification. Older publications can retain an approved estimate. [Saved slip display](../implementation-docs/markets-and-display.md#slip-cards-on-desktop-and-mobile), [model limits](../implementation-docs/automatic-slips.md#verification-and-limits).

## Accounts, access and payments

- **Account and recovery.** Phone-and-password registration admits the member, starts a session and can grant an eligible trial. Phone ownership is recorded separately. Login returns to localized Matches. Members can manage up to two active sessions. Manual password recovery requires verified control of the registered number before an administrator issues a single-use, 24-hour link. A successful reset revokes existing sessions. [Authentication](../implementation-docs/authentication.md).
- **Access.** Guests can browse fixtures, scores, completed predictions and eligible slip previews. Effective Paid Access **Off** gives admitted members free feature access and pauses new purchases and auto-renewal. **On** requires current paid, trial, referral or granted access for protected features. The owner can require Paid Access for an individual in **Admin → Users → Access**. [Effective access](../implementation-docs/subscriptions.md#effective-access).
- **Member workspace.** Account shows subscription periods, payments, wallet, referrals, devices and activity. Its private inbox reports payment decisions, access changes and referral earnings. Members can redeem existing earned referral days. The Community invitation opens configured WhatsApp destinations and can record join confirmation. [Account and notices](../implementation-docs/authentication.md#account-workspace-and-notices), [wallet and referrals](../implementation-docs/wallet-and-referrals.md).
- **Administration and analytics.** The owner can manage users, access, trials, plans, payment reviews and password requests, and export user data to Excel. Analytics starts on Today in Kampala and groups legacy paths under verified current destinations. [User administration](../implementation-docs/subscriptions.md#user-administration), [owner UI](../implementation-docs/ui-implementation.md#application-shells-and-routes), [analytics](../next-js/docs/analytics.md#dashboard).

### How members pay

An eligible member selects an active package in **Subscribe**. Checkout shows its duration and quoted UGX amount. All packages unlock the same features for their own term. [Payment eligibility and flow](../implementation-docs/payments.md).

| Method | Confirmation |
| --- | --- |
| **Goal Hint registered number** | The member chooses MTN Mobile Money or Airtel Money for their displayed registered number and approves the Flutterwave charge. Goal Hint checks the provider transaction, reference, amount and currency before issuing access. |
| **Another number** | The member transfers the quoted amount to the shown receiver and submits transaction details and evidence. Spendable wallet credit can cover part of the quote. An administrator verifies the transfer and approves it. |
| **Wallet balance** | Sufficient spendable credit funds the full quote. Checkout debits the wallet and issues access together. Manual top-ups add credit after approval. |

The verified owner manages the private **Business receipt email** under **Admin → Settings → Payments**. Registered-number checkout sends that address from the server and requires it to be valid. Members check Flutterwave attempts in **Subscribe** and manual requests or recorded outcomes under **Account → Payments**. [Flutterwave and payment follow-up](../implementation-docs/payments.md), [wallet funding](../implementation-docs/wallet-and-referrals.md).

### When subscription access starts and ends

A confirmed package issues one account-bound period. It starts at confirmation when there is no current or queued entitlement, or queues after existing access. Paid days use 24-hour units and the app displays expiry in Kampala time. Wallet auto-renewal is an opt-in that uses an active plan and sufficient spendable credit when due. Flutterwave and manual checkout are one-time purchases. [Access periods](../implementation-docs/subscriptions.md#end-to-end-flows), [wallet renewal](../implementation-docs/wallet-and-referrals.md).

## How it runs

Next.js owns the shared screens, APIs, authorization and product logic. Prisma uses MySQL locally and MariaDB on hosted environments. Flutter embeds the web app and supplies native navigation, recovery, appearance, sharing and download integration on supported platforms. Separate scheduled workers ingest and verify football data and publish slips. Worker reads follow shared provider quota, and browser refreshes read stored projections. The fixture archive prioritizes due current and upcoming discovery before resuming older data from checkpoints. [UI and native host](../implementation-docs/ui-implementation.md), [fixtures](../implementation-docs/fixtures-and-live-data.md), [worker operations](../implementation-docs/server-management-and-worker-optimization.md).

The verified web archive is promoted through staging and production with the same checksum. The browser prepares a connection page and its assets for offline recovery. Full Matches navigations have up to 30 seconds for response headers and other documents have 15 seconds. A confirmed server error or failed connection can show recovery sooner. [Web release procedure](../implementation-docs/deployment-and-version-control.md), [connection recovery](../next-js/docs/offline-startup.md).

## Current boundaries

- **Payments.** On 3 December 2026, production verified the manual receiving configuration and Flutterwave readiness. A staging sandbox webhook issued a verified access period. Actual live collection, settlement and receipt delivery remain unverified. [Payment limits](../implementation-docs/payments.md#implementation-limits), [hosted payment evidence](../implementation-docs/deployment-and-version-control.md#flutterwave-checkout-configuration).
- **Coverage and model evidence.** Fixture coverage, rights and verified evidence govern what appears. Broader period, player and statistic forecasts and new accuracy claims require model qualification. [Prediction gaps](../implementation-docs/prediction-engine.md#gaps-and-limits).
- **Distribution and device alerts.** The signed Android release has emulator evidence. Physical-device release acceptance, public Windows signing and Apple and Linux release qualification remain open. Payment alerts require applicable credentials and device acceptance. [Native release evidence](../flutter/docs/releases.md), [payment alerts](../next-js/docs/payment-review-alerts.md).

[Repository setup](../README.md), [web development guide](../next-js/README.md), [Flutter release guide](../flutter/docs/releases.md).
