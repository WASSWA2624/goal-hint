# Show today's revenue on the admin dashboard

**Status** — Planned

Add a **Revenue today** card to the owner dashboard at `/admin`, immediately before **Revenue this week** and **Revenue this month**. Today's total runs from 00:00 Africa/Kampala, inclusive, through the same snapshot timestamp as the weekly and monthly totals. Use the existing metric grid and `formatUgx`, including when the total is zero.

## Implementation

- Add `todayRevenue` to `OwnerOverview` in `next-js/src/domain/owner-members.ts`. In `next-js/src/server/admin/users.ts`, extend `revenueBounds` with the civil day start using the existing Kampala calendar helpers. Compute all three totals with the shared as-of timestamp and reuse the aggregate promise when periods have the same start.
- Reuse the aggregations and predicates from `next-js/src/server/admin/revenue.ts`. Count approved, unreversed payments at approval time, including cash top-ups, and cash recorded with manual access at creation time. Exclude pending and reversed payments, trials, reissues and wallet spending.
- Add the card in `next-js/src/components/admin/owner-reports.tsx`. Keep the owner authorization and existing overview refresh lifecycle. Reuse the shared grid and theme tokens. No schema or migration is needed.

## Verification

- Extend `next-js/tests/members-admin.integration.mjs` to verify the instant just before Kampala midnight, midnight inclusivity, exclusion after the snapshot, and zero revenue. Cover approval timing, reversals, direct cash entries, and wallet treatment. Assert that weekly and monthly totals retain their current behavior, including dates on which periods start together.
- Check placement, wrapping and zero-value formatting in light and dark themes at narrow and wide widths. Verify the value updates through the existing owner dashboard refresh.
- Update `docs/APP_OVERVIEW.md` and the affected `implementation-docs/` topics in the implementation change. Verify those descriptions against the resulting code and distinguish source implementation from deployment status.
