# Account notifications

Account → Notifications contains the private in-app inbox. Opening a detail marks the notice read after the server saves the change. The inbox, section badge and header dot use the confirmed unread count. Members can dismiss notices or mark all as read. Payment notices open the exact owned request when available. Subscription and referral notices keep their corresponding destinations.

## Events and schedule

- Approved/rejected payment decisions use their durable submission IDs. A later reversal does not create another approval or a false rejection.
- Checkout submission, authorization, proof update or withdrawal, request cancellation, correction, reconfirmation and shortfall notices use the recorded payment event. Event IDs deduplicate independently of account reads. Older generic notices with no source link open the Payments list.
- Access activation occurs when an existing access period starts, never when a future queued period is created.
- Referral earnings use the existing exactly-once verified-registration award; they neither require payment nor change reward eligibility.
- Approaching expiry begins at the existing renewal lead, **one hour** before the effective continuous access end. `activeSubscriptionUntil` joins paid, trial, queued and earned-referral periods. A real gap does not extend current access. Expired access starts at that exact end, not a calendar-day boundary. Renewals or schedule extensions withdraw obsolete reminders.

Durable facts are reconciled on authorized reads and maintenance, so a missed process run is repaired on the next read. Notifications do not grant access, renew subscriptions, debit credit or mutate payments/referrals. A 15-minute maintenance interval and visible-page 60-second refresh are fallback discovery, not exact delivery promises. Reads calculate due reminders immediately.

## Persistence and privacy

`MemberNotification` stores account ownership, a unique `(accountId,eventKey)`, kind/time and read/dismiss/withdraw state. Source keys prevent duplicates across concurrent reads, workers and service restarts. Dismissing hides an entry while retaining its deduplication state. Entries are visible for 90 days. An authorized refresh or maintenance run prunes older entries.

Every API and page read rechecks the authenticated session, verified phone and account under the account lock. Expired access and closed sales allow continued access to account settings. The inbox requires a current, unrestricted, ordinary member session. Responses are private and use `no-store`. Cursor pages are bounded to 20. Owned payment links contain the request ID and public reference. Source keys and internal payment details stay on the server. The shared unread store clears on identity changes and stays in memory. Account erasure removes notifications and permanent deletion cascades.

## Operations

Apply `20261031104143_account_notifications` before deploying the application. Grant the application only SELECT/INSERT/UPDATE/DELETE on the new table using [the deployment template](deployment/account-notification-grants.sql); do not grant DDL. The [MariaDB overlay](../prisma/mariadb/20261031104143_account_notifications.sql) is separate from MySQL deployment and records the MySQL migration checksum after structural checks.

`npm run members:notifications` reconciles eligible accounts in bounded pages. Existing `members:renew` also reconciles after renewal; the live runner triggers the same service opportunistically. A scheduled renewal/notification job is still required for unattended production operation. Output contains checked/failed counts only. Deployment owners should alert on nonzero failures and verify worker scheduling separately from in-app visibility.

`npm run test:notifications` covers timing, ownership, retention, concurrency and real MySQL persistence; genuine integration checks require `MYSQL_TEST_SERVER_BINARY`. See [implementation verification](../dev-plan/202-essential-account-notifications.md). Prediction/result alerts remain a separate product decision.
