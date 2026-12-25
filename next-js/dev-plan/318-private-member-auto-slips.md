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
- [ ] Verify the desktop copy action in light and dark themes at staging after deployment.
- [ ] Apply the migration and deploy the source to staging and production.
- [ ] Verify the account panel and Auto Build controls at desktop and mobile widths in both themes.
- [ ] Verify administrator copy and booking-code control order on Goal Hint and Tipster slip cards at staging.

The implementation is in source. The initial staging migration failed before table creation because the foreign-key column collation differed from the parent tables. A corrected migration uses the parent `utf8mb4_bin` collation and preserves the failed attempt as rolled back; it has not yet been applied. Hosted database migration and deployment status are pending; this plan does not claim the private-slip workflow or desktop copy action is live.
