# 318 Private member Auto Build slips

## Goal

Let registered members without administrator or approved Tipster privileges save and manage their own Auto Build slips while keeping publication, listing and sale exclusive to authorized publishers.

## Implementation

- [x] Add distinct account-owned private slip and bookmaker-code tables, using the parent ID collation in MySQL and a matching MariaDB overlay.
- [x] Give eligible signed-in non-publishers a private Auto Build save and code-generation path without creating a Tipster profile.
- [x] Add an Account panel to view, update codes for and delete private slips.
- [x] Enforce owner-scoped reads, writes, code generation and deletion in the server service; reject publish and sell actions at the private API.
- [x] Remove the Auto Build share action for private-role accounts; no private slip ID is accepted by the public shared-slip API.
- [x] Keep approved Tipsters and allowlisted administrators on the existing publication workflow.
- [x] Update the app overview and affected Builder, Tipster and shared UI implementation docs.
- [x] Add an admin-only desktop **Copy Slip** action before **Booking Codes** for Goal Hint and Tipster slips.
- [x] Copy the original stored fixture, country, league, kickoff, market family, selection and odds as structured JSON prompt text for the Manage Bet Codes AI Editor.
- [x] Keep copied selections unchanged and keep private member slips outside the administrator copy action.

## Verification and rollout

- [x] Prisma schema validation.
- [x] TypeScript typecheck.
- [x] Targeted ESLint on changed application files.
- [ ] Verify the authenticated desktop copy action in both themes; hosted browser gates covered the public feed.
- [x] Apply the corrected migration and deploy the source to staging and production.
- [x] Check signed-out Builder and Slips at desktop and phone widths in light and dark themes.
- [ ] Verify the account panel and Auto Build controls at desktop and mobile widths in both themes.
- [ ] Verify administrator copy and booking-code control order on authenticated Goal Hint and Tipster slip cards.

The corrected `20261225133000_member_private_slips` migration and source are deployed to staging and production. The staging Chrome gate passed at 1440x900 with zero page errors and no fixtures or slips. Production passed with 85 pending matches and 10 Best Slips; Load More reached all 85 matches. The initial staging migration failed before table creation because the foreign-key column collation differed from the parent tables; its exact incomplete ledger row was marked rolled back before applying the corrected `utf8mb4_bin` migration. Authenticated member and administrator flows were not exercised by the hosted public browser gate.
