# Show who is currently on a free trial

**Status** — Planned

In the owner workspace, add **Active free trial** under **Admin → Users → Filters → Access periods**. Show each matching account once, with its trial expiry date and time in Kampala (EAT). Add an **Active free trials** shortcut on Admin Overview linking to `/admin/users?status=open&access=active-trial`. Keep **Trials this week** as the historical count of trial starts.

## Implementation

- In `next-js/src/domain/user-directory.ts`, accept `active-trial` as an access filter. Keep the account status filter independent so the shortcut starts with **Open** accounts and the owner can change the status in the directory. Keep the query in the URL and reuse the existing owner authorization, directory search, **Load More**, detail return navigation and filtered Excel export.
- In `next-js/src/server/admin/user-directory.ts`, apply the trial predicate in `userDirectoryWhere` before counting and paging. Match issued access periods with `source: "trial"`, `revokedAt: null`, and `startsAt <= asOf < endsAt`, consistent with the individual trial view in `user-access.ts`. An active trial still qualifies when Paid Access is switched off or a paid package is queued. Reuse the same predicate for the filtered export and for any count shown on the shortcut, including the shortcut’s open-account scope.
- Read only matching trial expiries for the current page, using the directory’s `asOf` and a bounded batch query. Show **Free trial until** with the existing Kampala expiry formatter and an accessible `<time>` in `user-directory-parts.tsx`. Include the expiry in the directory’s response validation and row comparison in `user-workspace.tsx` so refresh updates a changed expiry in place. Reuse the shared filter, row, theme and loading components.

## Verification

- Extend the existing directory tests to cover the exact start and end boundaries, queued, expired and revoked trials, unactivated offers, and paid, referral and manual access. Verify an active trial with queued paid access and with Paid Access off. Verify the shortcut excludes blocked and erased accounts and the filter composes with the chosen account status.
- Verify the URL, search, filter reset, empty results, counts, pagination, filtered export beyond loaded rows and returning from account details. Confirm refresh updates an adjusted expiry and removes expired trials. Check the filter, shortcut and expiry at desktop and mobile widths in light and dark themes.
- Update `docs/APP_OVERVIEW.md`, `implementation-docs/subscriptions.md` and `implementation-docs/ui-implementation.md` when implementing. Verify the descriptions against the code and distinguish source implementation from deployment status.
