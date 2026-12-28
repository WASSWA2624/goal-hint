# Provider odds import

The pre-match importer retains the first valid value for each exact
bookmaker selection observed in API-Football date sweeps. Production and owned local development request all
bookmakers in the same bounded date batches when authorized. The production
recovery sweep also requests every returned book, market and line.
The configured primary bookmaker supplies the reviewed four-family projection.

This runbook covers storage, import semantics and grants. The adapter contract
is in [api-football-adapter.md](api-football-adapter.md), the counted odds trial
in [football-provider-trial.md](football-provider-trial.md), and quota pacing in
[live-operations.md](live-operations.md).

The [probability-qualified engine](prediction-engine.md) also reads permitted
private bookmaker snapshots independently of the public-display flag. It uses
prices only after independently estimated probabilities and football evidence
qualify. New sealed per-fixture quote manifests record bet hashes and original
kickoff; the immutable recommendation keeps the exact quote and observation
receipt. Older receipts remain readable but cannot establish a newly priced
recommendation until a permitted observation supplies a manifest. Acquisition,
internal retention/use and public display retain separate permission checks.

## In-play odds

The enabled worker uses one shared `/odds/live` request per 60-second slot
while a stored fixture is live or near kickoff. The poll fence prevents
two workers from spending on the same slot. The worker verifies the separate
`/odds/live/bets` catalog daily and shares the normal enrichment quota.
It stores the canonical kickoff and participants for each retained occurrence,
the actual retrieval clock and the provider update clock when supplied. A known
update preceding a rescheduled kickoff cannot establish an offer for the new
occurrence. Past in-play odds depend on prior capture. [API-Football odds documentation](https://www.api-football.com/documentation-v3)

The in-play quote projection checks verified live market IDs and existing
display rights. A suspended primary price withholds its
market. A complete listing withdraws absent offers within its configured
competition scope. A partial listing retains its valid observations and does
not establish absence. An incomplete market preserves any current confirmed
offer at its original clock. Prices expire after 90 seconds without
confirmation. A verified catalog change can reproject fresh stored offers
for the same live occurrence without changing their original retrieval or
provider clocks. In-play quotes stay separate from pre-match recommendations
and sealed closing quotes.

Matches reads current offers for the visible published forecasts in batches.
The Match Details **Markets & Odds** tab puts eligible decimal odds alongside the
exact matching forecast outcome in its eight supported groups. Custom Builder
selects exact current quotes across verified bookmakers for supported published
outcomes within the applied pick probability range. Provisional and extended goal
forecasts retain their source eligibility floors.
[Match Details odds delivery](../../implementation-docs/odds-and-market-updates.md#delivery-to-matches-match-details-and-slips).

Each date sweep records the bookmaker scope in its job and stores
the observed books and bet hashes in the sealed fixture receipt. The shared
quota gate admits each resumed page within the active sweep. Current and closing
reads bind each retained label to its original snapshot and receipt. A later
receipt cannot move the observation clock or withdraw an existing label.
Historic receipts without the frozen marker retain their original replay
rules. Post-kickoff recovery and in-play imports remain independent.

The pre-match catalog can contain an explicitly unnamed ID. The importer
records its missing name and keeps it out of the mapping. Duplicate IDs still
make a catalog incomplete. The local worker's `--qualify-odds` mode requests
only missing daily catalogs and rebuilds eligible prices from sealed local
snapshots without repeating a fixture sweep.

## Hosted configuration

- `GOAL_HINT_ODDS_IMPORT_ENABLED` defaults to `false`. For hosted imports, set
  it to `true` with the verified `GOAL_HINT_ODDS_BOOKMAKER_ID` on the worker
  after confirming the provider plan and ordinary-quota spare. The Free plan
  remains ineligible.
- `GOAL_HINT_ODDS_SWEEP_HOURS` sets the broad interval to 2, 3, 4 or 6 hours.
  The default is three hours. `GOAL_HINT_ODDS_RECONCILIATION_MINUTES` sets the
  selective interval to 15, 30 or 60 minutes. The default is 30 minutes.
- In other runtimes, `GOAL_HINT_ODDS_BOOKMAKER_SCOPE=all` requests every
  available bookmaker in the same date sweep. The default setting is `primary`.
  Both scopes require the verified
  primary ID for Matches and Best Slips. With approved display rights, Match
  Details can show stored prices for matching forecast outcomes and Custom Builder
  can compare exact offers. All-bookmaker sweeps use the same dispatch, page, response-size
  and deadline limits as primary sweeps. Partial sweeps preserve unseen fixtures.
- For approved hosted display, set `GOAL_HINT_FOOTBALL_ODDS_RIGHTS_REF` on the
  web and worker runtimes and record the exact `football-odds-rights` approval
  in each runtime's private `.goal-hint/owner-approvals.json`. The web checks
  the record before reading prices and shares only the permission boolean with
  the browser. The worker needs a fresh authorized observation to project
  prices. Deployment or the presence of a reference alone grants no permission.
- **Launch bet ids are provisional.** `launch-odds-v1` pins Match Winner (1),
  Double Chance (12), Goals Over/Under (5) and Both Teams Score (8) from the
  documented examples. A price exists only when the id **and** the exact name
  match both the latest stored `/odds/bets` catalog and the `/odds` row. Any
  mismatch withholds the price; it never guesses. The trial's `odds-bet-catalog`
  finding confirms or replaces these ids.

## Tables

Migration `20261010200505_provider_odds_import` adds five InnoDB `utf8mb4_bin`
tables. Every foreign key is `RESTRICT`/`RESTRICT`. Times are `DATETIME(3)` UTC.
Every reviewed `CHECK` is NULL-safe (`COALESCE(..., FALSE) = TRUE`). Odds never
bump `FootballFixture.dataVersion`, never write `PredictionChangeEvent` and never
touch `FootballImport`.

| Table | Mutation | Holds |
| --- | --- | --- |
| `OddsImportBatch` | Append-only receipt (INSERT, SELECT) | One row per import attempt: kind (`prices`, `bets`, `bookmakers`), scope key such as `date:2026-10-13:bookmaker:8`, policy hash, status (`complete`, `partial`, `failed`), requests dispatched, page provenance **without** quota feedback, per-fixture outcomes with an observation hash, and the catalog names for catalog imports. The body never holds prices; a `CHECK` refuses top-level `values` or `bookmakers`. |
| `OddsBetObservation` | Append-only, insert-if-absent (INSERT, SELECT) | Every `/odds/bets` name ever observed, unique per `(provider, betExternalId, name)`. A renamed bet adds a row. This is the mapping input for prompts 053 and 054. |
| `ProviderOddsSnapshot` | Append-only, content-chained (INSERT, SELECT) | Normalized values (`label`, canonical decimal `odd`) per fixture × bookmaker × bet, with bookmaker and bet names, `retrievedAt`, the row's provider `update` time, `retainUntil` and a sealed body. |
| `RecoveredPreMatchOddsSnapshot` | Append-only (INSERT, SELECT) | Structured `/odds` snapshots retrieved after kickoff with an exact fixture occurrence, bookmaker, bet, prices, actual retrieval and nullable provider update clocks, and sealed page receipt. |
| `FixtureOddsState` | Mutable, one row per fixture | Per-fixture mutex plus `latestBatchId`, `policyHash`, `lastRetrievedAt`, `lastProviderUpdatedAt`, `withdrawnAt` and `publicVersion`. |
| `FixtureOddsPrice` | Mutable public projection | One row per `(fixtureId, marketKey, selection)`, so the feed join is 1:1. Holds `basis` (`bookmaker`; `median` is reserved), bookmaker id, line, `priceDecimal DECIMAL(10,4)`, `displayHundredths`, `impliedProbability DECIMAL(13,12)`, `overround`, method, mapping version, the source `snapshotId` (composite key with the fixture), times and `stale`. |

`marketKey` is limited to the four launch families by
`FixtureOddsPrice_market_check`; total goals must carry line `2.50`. Prompt 053
replaces that check with a `_v2`.

## Import flow

1. `odds.catalog` refreshes the pre-match references once per UTC day.
   `odds.import` schedules the nearest dates first, two minutes after the
   nominal broad slot. Under the authorized recovery configuration, fixture
   discovery and odds reach today through day 14 in Kampala. Separate
   `odds.history` jobs cover the seven preceding Kampala dates, prioritize
   expiry and become eligible 30 minutes after the nominal broad slot when
   quota permits. They reuse complete receipts and can resume saved historical
   pages across provider days. [API-Football odds guide](https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide)
2. Each provider page is fetched outside the write transaction. An attempt
   has a 180-second provider window inside its 300-second job timeout and can
   collect up to 150 new pages. Validation rechecks authorization, policy,
   retention, exact selectors, page order and each row's retrieval and update
   times. The provider returns up to ten fixtures per `/odds` page and accepts
   a single fixture filter for selective collection.
3. The worker commits each page receipt and applicable snapshots atomically.
   The next attempt resumes the same job from its first uncommitted page.
   The complete aggregate receipt requires all reported pages. Empty later
   pages, short nonfinal pages, changed page totals and duplicate fixtures in
   current sweeps are recorded as incomplete. A current checkpoint more than
   30 minutes old cannot resume an unfinished sweep. A sweep beyond the
   1,000-page safety limit remains partial. A retryable interruption defers
   completion within the slot. A verified first-page empty response records
   the empty result and leaves stored prices in place.
4. Each fixture is classified before any write. A current price requires the
   exact scheduled kickoff. A dated `/odds` response may also carry old
   pre-match offers for live or completed fixtures, which are retained with
   their actual post-kickoff retrieval clock. A known occurrence with a passed
   kickoff can retain offers privately while the public read awaits verified
   live or final status. Unknown identities and kickoff mismatches are counted
   and skipped. A historical date never withdraws an offer.
5. Current and recovered snapshots bind each fixture observation hash to its
   page's original retrieval time. The aggregate receipt records coverage.
   Empty, partial and complete sweeps preserve existing pre-match prices.

### Selective price reconciliation

The recovery-enabled worker schedules `odds.reconcile` every 15 minutes by
default. `GOAL_HINT_ODDS_RECONCILIATION_MINUTES` accepts 15, 30 or 60. Each attempt selects up to 24 eligible scheduled fixtures through
day 14 and issues at most one query per selected fixture. A new fixture or
one with missing odds, markets or selections can become due. It prioritizes approaching
kickoffs and older checks, and shares the configured quota admission with broad
imports. Verified empty responses defer checks for up to three hours away from
kickoff or 30 minutes near kickoff. Transient failures can use the durable
job's shorter retry schedule. There is no age-based refresh of complete quotes.

The `odds-reconciliation` event distinguishes missing odds, markets or selections,
empty provider results, request failures, deferred work
and backlog. It includes request count, duration and p95 age for observed prices.
A verified empty response establishes the outcome of that check at its recorded
time. Coverage with the provider can change on later checks.

### Reusing stored prices for daily slips

The daily batch stores date odds before publication and reuses the completed
receipt across preparation retries. Once the forecast jobs finish, bookmaker
discovery runs once against the stored prices and forecasts. The publisher
reads the sealed support and quote evidence; it makes no fixture-price request
and does not repeat bookmaker discovery for a publication slot. Stored prices
remain eligible throughout the seven-day supported fixture horizon, subject
to permissions, retention, fixture identity and original provider-clock validation.
See the [daily publication flow](daily-slip-publications.md#daily-batch-launcher).

### Append-only chain

The fixture state row serializes first writes in a short Read Committed
transaction. The key is the fixture and kickoff, source bookmaker, provider
bet ID and name, and exact label including line. The database predecessor
chain defines acceptance order even if provider timestamps tie or regress.
The importer verifies the observation seal and manifest, then checks which
labels are absent. It compares no incoming price against a saved price.
A different kickoff opens a separate occurrence. Each additional
snapshot points to the old head through `previousId`. A fixture's new
snapshots are inserted together (multi-row `INSERT IGNORE`, up to
100 rows per statement) and re-read once, sealed, before the apply commits. The
snapshot id fingerprints the fixture, bookmaker, names, bet, `valuesHash` and
`previousId`, so a replay is idempotent. Values are sorted by label, so a
provider reordering never creates a row.

A newly available line can share a raw evidence snapshot with previously
seen labels. The original values and clocks win for those labels. Exact
reads can combine labels with individual provenance. Complete-group
projections still require a coherent single snapshot. Duplicate writes
do not advance fixture state or invoke the pre-match decision hook. New
pre-match receipts carry `frozen: true`. Legacy point-in-time decisions
retain their recorded policy. This change does not rewrite old rows.

### Public projection

The projection is written only while the odds-rights authority verifies
`football-odds-rights`. Without it, only private snapshots are stored, and the
`expire` sweep that runs on every runner tick (even with imports off) marks every
fresh public row stale. That includes closing prices after kickoff, fixtures that
are no longer scheduled and fixtures that no sweep reaches. The sweep makes
no provider call and raises each changed fixture's `publicVersion` once.
A permitted projection can recover still-eligible prices from sealed evidence.
The web's server-side permission check also withholds public price reads
when display approval is missing or invalid.

- A launch family requires a complete group of first values in one eligible
  observation from one bookmaker and one bet. A later omission leaves
  that group intact. No price is borrowed from another line or family.
- De-margin method `proportional-v1`: implied_i = coverage × (1/o_i) / Σ(1/o_j),
  with exact BigInt arithmetic rounded half-up to 12 places. Double chance uses
  coverage 2 within its own bet, so its probabilities sum to 2. An overround
  below 1 is still normalized and recorded.
- The minimum provider price is 1.01 before rounding. Bets with a lower price
  are quarantined, and older below-floor prices are excluded from current odds.
- `priceDecimal` keeps the provider decimal exactly. `displayHundredths` is
  rounded half-up once, at write time. A `CHECK` requires it to equal
  `ROUND(priceDecimal * 100)`. Feed display and the `odds=` filter use that same
  two-place value with inclusive bounds.
- A row is rewritten only when it changed. `publicVersion` rises by one per
  fixture apply that changed any public row.
- A price row's `retrievedAt` and `providerUpdatedAt` come from its source
  snapshot, so they show **when that exact price was first observed**.
  Filling another label cannot move those clocks.

## Staleness, withdrawal and closing prices

Expiry uses each price's original retrieval and provider clocks, evaluated
against the earlier of now and kickoff. The normal supported pre-match
horizon is seven days. A stale row can remain stored without being usable.
The bounded expiry sweep updates stale flags and public versions. Reads
also enforce eligibility and permissions. Missing offers on subsequent
pre-match pages do not remove saved values. Revoked display rights still
hide all public prices, including closing prices. In-play withdrawal rules
continue to apply separately.

## Cache invalidation

The triggers `PublicCache_FixtureOddsState_insert` and
`PublicCache_FixtureOddsState_update` bump the `fixture:<id>` and
`date:<EAT kickoff date>` tags. They fire only when `publicVersion` changes, so a
duplicate receipt cannot invalidate an unchanged projection. The insert
trigger is inert because new rows start at version 0. Neither trigger uses
`DELIMITER`.

## Public read path

`publicOddsEnabled()` supplies the effective permission for hosted Matches,
Match Details and the slip routes. Subscription rules still govern unfinished
fixtures. In-play price acquisition stays limited to owned local development.

| Surface | Without display approval | With display approval |
| --- | --- | --- |
| `odds=MIN-MAX` | Priced filters stay unavailable. Existing subscription checks apply to restricted filter requests. | Two-place bounds, 1.01 ≤ MIN ≤ MAX ≤ 1000.00, inclusive on `displayHundredths`. `1.01-1000.00` means no filter and is omitted from canonical URLs. Reset clears it. |
| Feed SQL (`feedSql`) | Never references the odds tables. | `LEFT JOIN FixtureOddsPrice op` on fixture, shown family, shown selection and `stale = FALSE` (1:1 by the primary key, so no fan-out). The filter is `m.available = TRUE AND op.displayHundredths BETWEEN min AND max`. |
| Feed record `prices` | `[]`. | One entry per published family's pick that has a fresh price, read by the same rule in the same snapshot (`storedFixturePrices`). |
| Detail `odds` | `[]`. | One complete market-implied group per family (`storedFixtureOddsGroups`): every selection fresh and from one snapshot. |
| Cache | Feed and detail responses use keys scoped to disabled permission. | Approved permission has separate keys. Odds bounds are part of the feed key. The odds triggers bump `fixture:` and `date:` tags when a public price changes. |
| Client state | Nothing to merge. | `prices` and `odds` are observation fields adopted at an equal fixture version (`mergeFixtureObservation`, `mergeLiveDetail`). `selectedCardPrice` returns only the shown pick's own price. |

Rules that hold either way:

- A price is never shown or matched for another family, line, selection,
  bookmaker or bet. No price means no price (`—` in a later UI prompt), never a
  substitute.
- Stale and withdrawn prices are excluded by the `stale = FALSE` join, both from
  the filter and from record prices.
- The recommended-only Matches view uses the same public projection for the
  recommended selection. The recommendation's frozen audit quote remains in
  its original record.
- Feed prices and the market-implied detail envelope expose the price basis.
  The separately verified bookmaker detail panel can show book names and IDs.
- Market-implied probabilities exist only in the detail `odds` envelope, labelled
  `market-implied`. They never enter forecasts, AI inputs, fallback inputs or
  `snapshot`.

## Publication-time prediction quotes

`PredictionQuote` (migration `20261025180538_prediction_quotes`) keeps the public
price that stood beside each available family when a revision was published, for
the illustrative individual-prediction returns on `/[locale]/performance`. The
rules:

- **When.** Only inside the revision's own publication transaction, after the
  revision and its extensions and before the cycle pointer moves; the final
  eligibility re-check rolls it back with the revision. No retrospective
  attachment, backfill or reconstruction from snapshot history.
- **Gate.** The live publisher still limits this longer-lived performance quote
  capture to development with verified odds permission. Hosted display approval
  enables current and closing offers through the public read path.
- **Source.** One non-locking statement (`storedQuoteSource` in
  `src/server/odds/odds-read.ts`) reads the state and fresh public rows, so the
  READ COMMITTED publication sees one commit and adds no lock order against odds
  apply. The price must match the locked family and selection exactly; no other
  family, line or selection is borrowed.
- **Reasons.** No state or row: `no-public-price`. Withdrawn, future or older than
  the odds freshness window (the window `expireStale` uses):
  `price-state-expired`. A non-bookmaker basis: `unsupported-price-basis`. A
  missing snapshot hash/bookmaker identity, stale row, unsupported mapping/line, inconsistent decimal/display arithmetic or clocks:
  `invalid-public-price`. Odds-data faults never fail publication.
- **Provenance.** `snapshotId` is a provenance hash under a CHECK, not a foreign
  key, so captured quotes never block a future reviewed snapshot purge.
- **Immutability.** Rows are append-only (triggers refuse UPDATE and DELETE) and
  sealed (`integrity = SHA2(body)`); later odds changes never rewrite them.

Public historical returns separately require a verified `PerformanceQuoteBinding`; enabling capture alone does not enable those returns.

Captured hundredths outlive the snapshots' `retainUntil`, like the published-slip
archive. Hosted capture requires a separate retention decision.

## Retention

Only normalized fields are stored, under the purpose `structured-odds-history`
with `rawPayloadsStored: false`. The owner must confirm that the private-use
reference covers odds. Each snapshot carries `retainUntil` = kickoff + 30 days.
No purge job exists: any purge needs a reviewed privileged role and an owner
decision.

The historical display assembles each exact selection from sealed observations
which match the verified fixture kickoff. It includes eligible saved pre-kickoff
captures and post-kickoff recoveries with their respective retrieval times. Within
observations carrying a provider update clock, the newest update takes precedence.
When there is also an observation with an unknown update time, the actual
retrieval clocks determine which candidate is displayed. Quotes for an exact
kickoff-matched fixture still marked Not Started after kickoff can be staged
privately. They become eligible for display after verified play or a finish for
that occurrence. Current and closing projections, original publication prices
and historical display each retain their source evidence.

November replay picks apply a separate verification step before choosing the
latest quote for an outcome. A saved pre-kickoff observation qualifies. A
post-kickoff recovery qualifies when its provider clock is strictly before the
same kickoff or an earlier verified start. Both require sealed receipts and
eligible retention and access.
The pre-match catalog confirms IDs 16 and 17 as `Total - Home` and `Total - Away`.
These names and the exact binary half-goal label distinguish team quotes from
match totals, alternate lines, and in-play offers. Replay prices are historical
display references and leave ranking, odds-range membership and original
publication untouched.

## Identity widths

Bookmaker and bet ids are stored as unsigned 32-bit integers. The normalizer
quarantines a bet whose id does not fit, listing it in `rejectedBets` and
`odds-bet-rejected:<bookmaker>:<bet>`. Provider fixture and league ids may use
any safe integer. Bookmaker names longer than 128 characters and bet names longer
than 256 characters are stored as `null` with missing coverage. A historical
quote with an unnamed bet can become displayable when a later complete catalog
verifies that exact bet ID and its name.

## Application grants

The application role needs these grants. They match the isolated integration
harness. Add them to the private `%LOCALAPPDATA%\GoalHint\application-grants.sql`,
using the same account and host as its existing `goal_hint_app` grants.

**Order matters.** MySQL refuses table and column grants on tables that do not
exist yet (`ERROR 1146 ... doesn't exist`), so apply these grants only **after**
`npm run db:deploy` has created the five tables. Apply them straight away: as
soon as the migration is deployed, the runner's `expire()` (every 30-second tick,
even with imports off) and the operations monitoring collector (which sums
`OddsImportBatch.requestsDispatched` inside its single snapshot transaction)
both need SELECT on the odds tables. Without it, the runner logs
`odds-expire-failed` on every tick, and the whole monitoring snapshot falls back
to `available: 0` with every other metric null, which looks like an outage. On
127.0.0.1:3307:

```sql
GRANT SELECT, INSERT ON goal_hint_db.OddsImportBatch TO 'goal_hint_app'@'<existing host>';
GRANT SELECT, INSERT ON goal_hint_db.OddsBetObservation TO 'goal_hint_app'@'<existing host>';
GRANT SELECT, INSERT ON goal_hint_db.ProviderOddsSnapshot TO 'goal_hint_app'@'<existing host>';
GRANT SELECT, INSERT ON goal_hint_db.RecoveredPreMatchOddsSnapshot TO 'goal_hint_app'@'<existing host>';
GRANT SELECT, INSERT, UPDATE (latestBatchId, policyHash, lastRetrievedAt, lastProviderUpdatedAt, withdrawnAt, publicVersion)
  ON goal_hint_db.FixtureOddsState TO 'goal_hint_app'@'<existing host>';
GRANT SELECT, INSERT, UPDATE (basis, bookmakerExternalId, line, priceDecimal, displayHundredths, impliedProbability, overround,
  method, mappingVersion, snapshotId, basisJson, retrievedAt, providerUpdatedAt, stale)
  ON goal_hint_db.FixtureOddsPrice TO 'goal_hint_app'@'<existing host>';
```

Prediction quotes (`20261025180538_prediction_quotes`) add one append-only grant.
Apply it after `npm run db:deploy` has created the table and before enabling
longer-lived performance quote capture. A missing grant during capture fails
the forecast publication.

```sql
GRANT SELECT, INSERT ON goal_hint_db.PredictionQuote TO 'goal_hint_app'@'<existing host>';
```

The application never receives `DELETE` or key-column `UPDATE` on odds tables.
The column-scoped `UPDATE` grants are enough for the store's `SELECT ... FOR
UPDATE` row locks. The cache triggers run with the migration (definer) account's
existing `PublicCacheTag` and `PublicCacheInvalidation` rights.

The full order is:

1. `npm run db:deploy` (creates the five tables);
2. apply the odds grants above from `application-grants.sql` as the
   administrative account;
3. `npm run db:status`, `npm run db:verify` and `npm run db:health`.

Do not start `npm run live` between steps 1 and 2.

## Verification

`npm run test:odds` runs the pure domain tests, the import unit tests
(`tests/odds-import.test.mjs`: policy, validation, classification, envelopes and
the quota gate) and `tests/odds.integration.mjs` on an owned MySQL 8.4 server. Set `MYSQL_TEST_SERVER_BINARY` as described in
[database.md](database.md). The integration test checks the following:

- deploy twice, then verify;
- engines, collations, triggers and the ten `CHECK` names;
- refusal of `UPDATE` and `DELETE` on append-only tables, and of `DELETE` and
  key updates on state and prices;
- catalog name retention;
- repeat, concurrent and out-of-order writes preserve each first valid
  label while allowing the first missing line through
- an apply under a receipt that did not record the observation's hash or
  retrieval time is refused, and each snapshot links to the receipt that
  observed it;
- complete-group projection with exact de-margined probabilities;
- triggers fire once per public change;
- a catalog name mismatch withholds the price;
- partial, failed and complete pre-match sweeps preserve absent values
- expiry, the closing-price freeze, and `CHECK` and composite-key refusals;
- withdrawn display rights stale every fresh price, closing prices included,
  with one version bump per fixture and no provider call;
- unchanged catalog versions, imports, change events and network.
