# Manual subscriptions and public access

Members register with a phone number and password and receive an admitted session. Phone ownership has its own proof requirements. Issued access periods unlock eligible signed-in devices automatically. See [member-authentication.md](member-authentication.md) for verification, recovery, and administrator credentials.

## Public and premium views

Every visitor can browse fixtures, teams, kickoffs and scores. Best Slips starts today for every viewer. Guests see the existing summary preview in both paid-access modes, while Goal Hint and Tipster selections, predictions, per-pick odds and probabilities, and booking codes remain locked without full access. Public slip summaries may show aggregate total odds and average pick probability. Confirmed one-slip purchases and creator-owned content retain their existing access. Locked cards and the Builder action lead guests to the shared login and restricted members to Subscribe. Match number, date, time, league, status and team names and logos remain visible. Members can redeem earned referral days for an issued period, but referral-only time does not unlock protected content.

Fixture facts and scores remain public after completion. Predictions, odds, analysis and history require full access for every fixture status. Goal Hint and Tipster picks stay locked for viewers without full access, including settled selections; the Tipster detail API withholds booking codes and individual pick probabilities while retaining public aggregate slip odds and average probability. Creating or reading shared slip snapshots and exporting published slips requires full access, with access rechecked during the request.

Unfinished match details retain their basic match header on desktop and mobile, while detailed tabs stay locked. Slip Builder preferences remain available, while generation and results require full access. Missing forecasts use the unavailable state. Prediction-only, odds and probability filters and probability sorting on unfinished matches require full access. Server projections remove protected content before HTML, Flight data or API responses reach the browser, including after expiry or revocation.

Off opens protected features to eligible signed-in members and pauses new checkout and automatic renewals. On requires an active paid subscription, trial or administrator-granted period; referral-only time does not qualify. Admin-managed account-number transfers and retained payment periods preserve their existing entitlement. Verified administrators can use protected features in either mode. **Admin → Settings → Access** controls Paid Access and the default free trial period for new accounts. Trial duration is calculated from account creation using the configured days, and 0 disables new trials. Changing modes preserves issued periods. Raw premium caches stay on the server. Access-sensitive responses are private and vary on Cookie.

Eligible new accounts receive a trial automatically when Paid Access is on. The window begins at original account creation and runs for the duration currently configured in **Admin → Settings → Access** (1 to 366 days). Zero disables new trials. A legacy unused offer can be activated only before its original creation-time window ends. Issued periods keep their timestamps if the setting later changes. The first approved paid plan closes an unused trial. A paid plan approved during a trial retains its full duration and begins after the trial ends.

Active users' header status bar shows `Expires on [date] at [time]`
followed by the remaining duration in parentheses. At least 24 hours remaining
uses days and hours; the final day uses hours and minutes. Under one minute is
labelled explicitly. The date/time uses EAT. Below 768px, the bar uses compact
wording such as `Expires 31 Dec 2026, 23:59 EAT (30d 23h left)` or `(2h 17m left)`
with a smaller icon and tighter spacing. The full sentence remains available to
screen readers and wider screens. Enlarged text can wrap naturally. There is no
separate active heading or countdown badge.

## Packages and payment

Checkout readiness is shown separately from paid access in the admin settings. New production purchases require published privacy and terms notices and a support contact. A plan purchase requires an active package. Mobile Money requires an enabled provider with a valid receiving wallet number and registered recipient name. Existing payment requests can still be reviewed and fulfilled.

The standard package migration adds missing duration offers: Daily (1 day, UGX 1,000), Weekly (7 days, UGX 5,000), and Monthly (30 days, UGX 20,000). Existing offers/prices are preserved; admins can edit prices and availability. Every package unlocks the same features. Days are 24-hour periods from approval, and renewals extend the account's existing unexpired period.

1. Log in and choose an available daily, weekly, or monthly package. The server supplies its amount; the client cannot choose a cheaper amount.
2. Choose MTN Mobile Money or Airtel Money. Check the displayed receiving number and registered name, then pay using the chosen network.
3. Enter the required transaction ID from the payment SMS and confirm the visible, required **Paid from** number, initially filled with the account number. Change it if you paid from another phone. The **Screenshot (optional)** upload and photo controls are always visible. If an image is attached, the browser prepares a JPEG and the server checks image type, dimensions, and size; duplicate images are flagged for review. Submitting without an image still counts toward request limits. No external payment gateway or message sender is called during submission.
4. Review the details, confirm that payment was made, accept the current Terms when needed, and submit proof. Pending, rejected and reversed reports show the reference, plan and amount, followed by **Call** and **WhatsApp** buttons for the configured contacts. Pending reports also show **Sent** directly; **More details** appears only when a review-time estimate is configured. Rejected and reversed reports keep **Sent** under **More details**, with the rejection reason or reversal message visible. **Update payment details** opens the correction form for pending or rejected reports. **Submit another payment** opens a new form after reversal. The form omits the status panel; **Back to payment status** closes it without losing the draft. The administrator manually verifies the receiving-wallet transaction and account ownership under Payments, then approves or rejects it.
5. Approval creates an account access period and marks the request approved. Existing pages refresh pending status. Both signed-in sessions get access while the period is active.

Admin → Payments lists the payer number, reported amount and transaction ID. The review form starts with the reported ID and amount, which remain editable, and displays any attached screenshot. After checking the receiving wallet, the administrator confirms with **Approve payment**. Rejection is a secondary action; reversal is available only for approved payments.

An account can have two active sessions; a successful third login automatically signs out the oldest. Separate browser profiles and in-app browsers count as separate sessions. Re-signing in within the same browser replaces its existing token. Changing devices preserves the account's subscription and remaining time. Both sessions inherit the same subscription.

After a payment approval or rejection is committed, Goal Hint attempts one YoolaSMS notification to the registered account number, including payments recorded manually with a transaction ID. It never sends to a separate payer number. Payment, credit and renewal messages use a minimal account-update notice directing the member to sign in or contact the administrator. Financial details, payment references and decisions, package names, expiry times and review reasons stay in authenticated account views.

The admin success notice reports that the account-update SMS is queued. The decision and its minimal delivery intent commit atomically; the private worker later records provider acceptance, unconfirmed failure, unsupported/missing destination, cancellation or interruption. Missing credentials or delivery failure do not reverse the payment decision or access grant. Refused or repeated decisions queue no further message. Queued work survives process interruption; a dispatch claim interrupted for at least one minute becomes `uncertain` for operator reconciliation and is never automatically resent. The Overview shows the number of notices requiring attention. The guarded notice endpoint supports explicit owner resend and dismissal. Resend queues a fresh fenced attempt with possible duplicate delivery, and dismissal removes an eligible terminal notice. Both actions are audited. Yoola acceptance does not confirm handset receipt. The three-message verification-code allowance does not apply to these payment decision notifications. See the [messaging runbook](yoola-messaging.md#payment-decision-notifications) for migration, grants and worker supervision.

Submitted requests retain their package name, price, and duration, even if an admin later edits the offer. Duplicate transaction/image checks and locked account/payment decisions protect against repeated approval. Receipts are evidence for manual review, not automatic payment confirmation. Reversal and blocking revoke access without deleting the payment/audit history.

Payment references display as `P1234` without a separator. Transaction IDs are normalized to uppercase without spaces or hyphens; duplicate detection still uses the same canonical key. Historical references with the `P-` prefix remain searchable.

The user can call the administrator if approval is delayed. Optional support-chat links are user-initiated only; no WhatsApp message or SMS activates the account.

## Plan deletion

Admin → Plans → Delete checks the plan's linked payment records, access codes and automatic-renewal selections before presenting permanent deletion. An explicit confirmation is required. Plans with any references must be deactivated instead; historical snapshots, member access and payment records are retained. The server rechecks references inside the deletion transaction and records `plan_deleted` in the audit trail. Deleting or deactivating the last active plan removes it from checkout while the access policy continues to apply.

Deploy the additional `SubscriptionPlan` DELETE grant from `docs/deployment/manual-account-grants.sql` before enabling this flow with restricted application credentials. No schema migration is required.

Development demo startup keeps the synthetic login identity and football/analytics examples without creating subscription offers, payment examples, paid access or wallet credit. Existing demo financial records require the scoped cleanup command; changing the seed does not remove stored records. The cleanup retains user accounts and unrelated trials, preserves standard package settings, and corrects known synthetic wallet credits through append-only ledger adjustments. It refuses ambiguous or non-demo financial dependencies. Back up the owned development database before applying it; this command is not a general production reset.

## Environment configuration

Set the enabled status, receiving number, registered name and optional tested dial code for each wallet in Admin Settings under Payments. Changes use the protected admin save and audit. The checkout rechecks the stored settings when quoting and confirming a purchase. A wallet requires an enabled status, valid mobile number and registered name. Its checkout displays the confirmed transfer amount and payee details. Manual transfers use no provider API credentials.

Older installations that kept receiving details in environment variables must verify and enter those values privately in Admin Settings before accepting transfers with this version. The retired variables are ignored at runtime. Keep real receiving numbers and credentials out of seed data and version control.

Manage support contacts in Admin Settings. One contact can handle both calls and WhatsApp. The optional `GOAL_HINT_CUSTOMER_SUPPORT_NUMBER` and `GOAL_HINT_CUSTOMER_SUPPORT_WHATSAPP_NUMBER` settings serve older installations without a stored contact directory. Leave them blank when using the dashboard. Payment decision SMS uses the server-side `YOOLA_SMS_API_KEY` and optional `YOOLA_SMS_SENDER`. [Messaging runbook](yoola-messaging.md)

## Saved slip history

A user can save a generated slip for tracking. The save endpoint rebuilds selections on the server from validated criteria and refuses invented/client-supplied odds, expired sessions, reset-only sessions, non-users, and already-started fixtures. Saving a slip does not place a bet with a bookmaker.

Saved slip outcomes continue to use the existing market-settlement rules, including original-cycle binding and verified scores. Saved selections, predictions and odds require full content access even after every leg has settled. Public pages do not include owner account IDs, phone numbers or credentials. Erasing an account removes its saved slips.

No historical slips are invented or backfilled. History accumulates from explicitly saved slips after this feature is deployed.

## Deployment and maintenance

Apply the reviewed migrations in order before deploying this application:

- `20261021090000_payment_screenshot_approval`
- `20261021103000_standard_subscription_packages`
- `20261021110000_saved_slips`
- `20261021120000_manual_password_recovery`
- `20261023090000_member_message_verification`
- `20261023130000_single_member_login`
- `20261024200000_payment_screenshot_amount`: adds the nullable `PaymentSubmission.screenshotAmountUgx` column, a plain ALTER valid on MySQL and MariaDB. Payment reports and the owner's payment review read and write it, so apply it before deploying this release.
- `20261024210000_account_credit`: account credit. Adds `MemberAccount.creditUgx`, `autoRenew`, `autoRenewPlanId` and `autoRenewTermsVersion`, top-up reports (`PaymentSubmission.purpose`, with `planId` and `durationDays` nullable for them), the `credit` and `renewal` access-period sources, the append-only `WalletEntry` ledger and `AccountMove` number-change history, with their checks and five triggers. On the production MariaDB import `prisma/mariadb/20261024210000_account_credit.sql` instead (its triggers need the client's block delimiter); it guards, verifies and records the committed checksum like the earlier overlays. Grant the application role SELECT, INSERT on `WalletEntry` and `AccountMove` (see `docs/deployment/manual-account-grants.sql`). Add `members.ts renew` to the worker cron (`scripts/cpanel-worker.sh` already runs it). Apply it, and the grant, before deploying this release.
- `20261025230000_payment_notification_outbox`: minimal transactional payment/credit/renewal notification intents. Apply this migration and the outbox SELECT/INSERT plus column-scoped UPDATE grants in `docs/deployment/manual-account-grants.sql` before deploying any updated payment producers. Supervise the private [notification worker](yoola-messaging.md#payment-decision-notifications); interrupted dispatches require reconciliation rather than automatic resend.

They follow the existing subscription/password migrations. Grant the application role SELECT, INSERT, DELETE on `SavedSlip` and SELECT, INSERT on `SavedSlipFixture`, alongside existing member/payment grants. The child links are removed through the foreign-key cascade; no snapshot UPDATE or child DELETE permission is needed. See `docs/deployment/manual-account-grants.sql`. Use DDL-capable migration credentials only for deployment. Keep ordinary application credentials DML-only. No development or production database is migrated by editing the application source.


## Account credit

**Account → Wallet** shows the balance, any credit held for pending payments,
top-up status and recent wallet activity. **Top up** opens the existing MTN
MoMo/Airtel checkout for UGX 1,000–500,000. Credit is added after approval. An
approved plan payment can also credit eligible excess. Wallet credit pays for
subscriptions and cannot be withdrawn.

Members with available credit can choose a plan and turn on auto-renewal in
Wallet. It uses the current terms and charges only when available credit
covers the plan. Turning it off works even while sales are closed. A revoked
renewal is never charged again for the same period end. The members worker,
live runner, owner page loads and member visits can trigger renewal within
an hour of the period ending. The period-end key prevents a duplicate
charge. The background job catches lapses under a day old. After a longer
lapse, the member's next visit can start the new period. A renewal queues a
minimal account-update SMS atomically. Apply the additive
`20261025230000_payment_notification_outbox` migration and grants before
deploying, and supervise the [private SMS worker](yoola-messaging.md#payment-decision-notifications).

`WalletEntry` is the ledger: one row per change, with the amount, the resulting balance and the payment or access period it names, under the account's row lock. `MemberAccount.creditUgx` caches the newest balance. The application role can only SELECT and INSERT ledger rows; triggers refuse updates and deletes. Reversing a payment whose credit was already spent takes the balance below zero, which blocks spending until a top-up clears it. A number change moves credit and auto-renewal with the access (it is refused while a top-up waits for review, since reports never change account), and records an `AccountMove` row (from, to, the old account's newest ledger entry number, time; ordered by an auto-increment sequence, exact because moves touching one account serialize on its lock). A later reversal's debt goes where that payment's credit went: from its ledger entry, along the first move recorded at or after it and then each later move out of the account it reached, to the account holding it now (paired transfer rows; the reversal row itself stays on the paying account). Credit an old account received after its move is taken back there. `AccountMove` is append-only (SELECT and INSERT for the application role; triggers refuse updates and deletes) and its foreign keys RESTRICT, so an account in a number change can be erased but not permanently deleted: Delete account refuses with a message to erase instead. An erased account records no reversal debt, since erasure already forfeited its credit. Erasing personal data forfeits a positive balance through a recorded correction. The server preserves wallet history for accounting when a permanent deletion is requested. Admin → Users → Credit shows the balance and history, corrects credit with a reason, and can turn auto-renewal off. The Overview shows credit held by members, which is owed in plans and is already counted in revenue from the payments that added it.

Screenshots are private JPEG responses behind the shared admin guard. Pending screenshots do not expire automatically; decided screenshots follow configured retention. The existing members purge removes expired sessions and rate-limit buckets. Account erasure clears credentials, private payer fields, proofs, verification rows, and saved slips while retaining required financial/audit attribution.

Admin → Users places the paged, searchable directory beside the selected account on desktop. On phones, each opens in its own view. Each row has a linked identity, a checkbox and an action menu. **Select all** checks every loaded user in the current directory, including any records appended with **Show More**. **Manage** opens actions for the selection and reports the result for each. Single-account actions also support changing the number and starting or resuming a secure password reset. **Grant access / add user** grants access to a new or existing number. Optional transaction fields appear under Payment details. Access periods support inline extension and confirmed revocation.

**Permanently delete account** requires explicit confirmation. It removes eligible accounts and their linked credentials, sessions, verifications, saved slips, access periods, and eligible payments and evidence in one transaction. An account with retained accounting records, cash or wallet history, a number move, an unresolved payment or a provider reference needed for reconciliation is refused. **Erase personal data** separately revokes access and removes identifying data while retaining the accounting and access history. Eligible previously erased accounts can be permanently deleted. The user and access totals reflect eligible removals. Apply the existing table grants in [manual-account-grants.sql](deployment/manual-account-grants.sql), including DELETE on `PaymentSubmission`, `AccessCode` and `OwnerAuditEvent` for deletion. Reapply account deletions before promoting a restored backup.

Run `npm run db:generate`, `npm run db:validate`, `npm run lint`, `npm run typecheck`, relevant member/payment/paywall tests, and the production build. Database integration tests require an isolated genuine MySQL installation or an explicitly approved isolated test target; unavailable MySQL means skipped integration coverage, not a successful migration.
