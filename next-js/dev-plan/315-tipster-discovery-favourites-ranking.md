# 315. Tipster discovery favourites and ranking (proposal)

## Status

Proposed only. No schema, API or ranking behavior is implemented by this plan.
The UI refinement task requires approval before implementing persistent
favourites or personalized ranking, so this file records the smallest compatible
follow-up for review.

## Existing source boundary

- `TipsterProfile` and `TipsterPublicIdentity` represent permanent creator
  identity; favourites must reference the immutable profile identity, never a
  nickname or slip code.
- `publicFeed` supports search, dates, status and recent/win-rate/price sorting.
  It does not expose a per-account purchased/favourite order or ranking score.
- Confirmed purchases are account-bound and already have a read service.
- Settlement and Tipster publication timestamps exist for historical
  performance, tenure and recency inputs. There is no ranking model or
  precomputed summary contract.

## Proposed minimal implementation after approval

1. Add an account-scoped `TipsterFavourite` relation with unique
   `(accountId, profileId)`, foreign keys and owner-only read/write grants.
2. Add authenticated list/toggle endpoints that accept permanent public
   Tipster ID, verify the member session, and return the resulting saved state.
   Anonymous feed behavior remains unchanged.
3. Add a bounded feed projection for the authenticated viewer: confirmed
   purchases first, favourite creators second, then general results. Preserve
   explicit sort within each section and keep upcoming/recent publications in
   view. Free slips and subscriptions retain their existing access policy.
4. If ranking is approved, add a versioned server-side ranking summary with
   configurable, auditable weights for verified settled performance, account
   tenure and recent publishing activity/inactivity penalty. Include settled
   sample size and lookback in the response. Do not rank from raw per-request
   table scans or expose a score formula that has not been approved.
5. Add migrations, indexes, test fixtures and topic documentation only after
   the schema/API contract and ordering boundaries are approved.

## Acceptance evidence required

- Persistence across devices and reload for each authenticated account.
- Account isolation, blocked-user handling and stable identity after nickname
  changes.
- Confirmed purchases appear first; unpaid slips never appear in that section.
- User sorting applies within the appropriate section without hiding upcoming
  or recently purchased slips.
- Ranking is reproducible for a fixed snapshot and shows its sample and period.
- Locked slip details remain absent from unauthorized responses and UI state.
