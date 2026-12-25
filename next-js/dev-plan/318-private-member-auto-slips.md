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

## Verification and rollout

- [x] Prisma schema validation.
- [x] TypeScript typecheck.
- [x] Targeted ESLint on changed application files.
- [ ] Apply the migration and deploy the source to staging and production.
- [ ] Verify the account panel and Auto Build controls at desktop and mobile widths in both themes.

The implementation is in source. Hosted database migration and deployment status are pending; this plan does not claim the new private-slip workflow is live.
