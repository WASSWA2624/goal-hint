# 314 Tipster slips

## Scope

Add creator-made Tipster Slips alongside the existing automatic slips. Reuse the
account workspace, fixture and market catalogue, result settlement, and the
configured Flutterwave verification path. Keep subscription access and Auto
Build behavior independent.

## Steps

1. Add backward-compatible Prisma models and a migration for tipster
   applications, decisions, profiles, drafts, immutable published snapshots,
   purchases, ledger entries, payouts, and server-controlled policy settings.
2. Add authenticated account application and dashboard reads/writes. Add
   owner-only review and payout actions with audit events.
3. Add manual draft and publication actions with explicit fixture, market, and
   outcome validation, Kampala-day publication limits, and immutable snapshots.
4. Add a Tipster Slips source on the existing slips surface. Return metadata to
   browsers and return picks only for free-policy eligibility or a confirmed
   account entitlement.
5. Add individual Flutterwave purchase reconciliation, idempotent entitlements,
   sale ledger credits, and reviewable payout requests.
6. Update overview and affected implementation topics; add focused contract,
   authorization, accounting, rendering, and API-leak regression checks.

## Product settings

Free-slip visitor policy, reapplication, publication limits, pricing, clearing
reserve and payout minimums remain configurable. The migration uses conservative
defaults; payment and access policy changes are not activated by deployment in
this plan.

## Verification

Run the focused tests added for this feature, schema generation/validation,
typecheck, lint, and both light/dark render checks for modified UI. Report any
provider, legal, policy, or deployment evidence that is not available locally.
