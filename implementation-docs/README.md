# Goal Hint implementation guide

The [1 January source report](../next-js/docs/reports/fixture-union-2027-01-01.md) covers catalogue admission, regional forecasts and abstentions, strict booking, wallet recovery and optional scheduling. The release has local evidence only. Check [deployment gates](deployment-and-version-control.md#pending-fixture-union-release) before enabling optional work.

To trace a missing prediction or slip, start with the fixture ID **and kickoff**. A reschedule can keep the provider ID but change the applicable forecast, odds and bookmaker event. Follow the same run, cycle and revision through the records below.

## How the workflows connect

The [football worker](fixtures-and-live-data.md#nightly-batch-and-rolling-discovery) imports two Kampala calendar dates for the ordinary nightly run. The football day starts at **03:00 Kampala** and ends just before the next 03:00. Preparation, forecasting and publication have [earlier deadlines](server-management-and-worker-optimization.md#default-kampala-schedule).

- **Forecasting** uses evidence available at the analysis cutoff. A fixture can appear in Matches without a published forecast, and a valid forecast can publish without prices.
- **Official Best Picks** require an eligible Local Engine outcome, a passing [risk assessment](risk-management.md#how-a-pick-qualifies) and an exact API-Football quote. An abstention leaves the underlying estimates available.
- **Scheduled slips** evaluate outcomes on accepted forecasts and require a verified target bookmaker. With [regional pricing](odds-and-market-updates.md#optional-country-pricing), a leg can qualify even when the official selector abstained. A priced Best Pick alone guarantees neither bookmaker support nor publication.

## Football data and predictions

| Question | Where to look | Evidence to follow |
| --- | --- | --- |
| Did we fetch and save the fixture? | [Catalogue writes](fixtures-and-live-data.md#from-a-provider-date-to-a-stored-fixture) and [live checks](fixtures-and-live-data.md#ordinary-selection-and-live-checks) | Parent `FootballImport`, canonical `FootballFixture`, schedule audit and active cycle |
| Was the fixture selected for forecasting? | [Nightly and rolling selection](fixtures-and-live-data.md#nightly-batch-and-rolling-discovery) | Run manifest, exclusions, `RunFixture` and the linked `DurableJob` |
| Was the source price saved? | [Odds requests and database writes](odds-and-market-updates.md#from-an-odds-request-to-a-database-row) and [reconciliation](odds-and-market-updates.md#selective-checks-and-reschedules) | Page `OddsImportBatch`, exact `ProviderOddsSnapshot`, `FixtureOddsState` and primary-book `FixtureOddsPrice` projection |
| Did the forecast publish? | [Model and inputs](prediction-engine.md#how-the-implementation-works) and [database trace](prediction-engine.md#tracing-a-forecast-in-the-database) | Evidence cutoff, `PredictionRefreshResult`, `PredictionSet`, `FixturePickPrediction` and current or locked revision |
| Why did a selection fail? | [Risk management](risk-management.md) | Policy revision, historical validation cell and per-pick rejection reason in `SelectionRiskAudit` |
| Which pick became official? | [Best Pick selection](prediction-engine.md#official-best-pick-for-complete-profile-revisions) | `OfficialBestPickRevision`, publication or odds trigger, priced decision or abstention |
| Can the country default book this outcome? | [Bookmaker discovery](automatic-slips.md#bookmaker-discovery) and [cache rules](automatic-slips.md#availability-and-renewal) | Verified target, ordered teams, kickoff, mapping version, exact `BookmakerAvailability` and v3 `BookmakerObservation` |
| Why does a card differ from the report? | [Markets and display](markets-and-display.md) and [Matches versus Performance](prediction-engine.md#matches-best-slips-and-builder) | Mode, selected outcome, access, quote provenance, forecast revision and settlement |

## Slip generation and settlement

| Workflow | Inputs and result |
| --- | --- |
| [Scheduled Goal Hint slips](automatic-slips.md#generation-and-eligibility) | Check the [discovery counts](automatic-slips.md#reading-discovery-results), sealed pool, band, risk and remaining capacity. Follow the [booking and append](automatic-slips.md#from-reservation-to-a-discoverable-slip) through to `PublishedSlip` |
| [Finding published slips](automatic-slips.md#unified-slips-feed) | The two sources apply first kickoff, filters, [viewer access](tipster-slips.md#what-can-a-viewer-discover) and pagination. The combined list orders the returned cards |
| [Auto Build](slip-builder.md#build-flow-and-result-handling) | A member requests combinations using eligible stored forecasts, prices, filters and the shared risk policy. Saving a result is a separate action |
| [Manual Build](slip-builder.md#manual-tipster-build) | A member selects each leg. Eligible accounts can save [private slips](tipster-slips.md#private-member-slips). Approved creators can use [Tipster publication](tipster-slips.md#manual-publication) |
| [Result verification](prediction-engine.md#publication-locking-and-settlement) | Verify the original occurrence and regulation result. Both [Goal Hint](automatic-slips.md#access-settlement-and-sharing) and [Tipster](tipster-slips.md#discovery-privacy-and-settlement) slips wait for all legs. They handle mixed correct and void legs differently |

## Operations and access

The [default Kampala schedule](server-management-and-worker-optimization.md#default-kampala-schedule)
separates preparation, forecast deadlines, publication and the 03:00 kickoff
boundary. For a missed run, follow [the empty-publication checks](server-management-and-worker-optimization.md#diagnosing-an-empty-publication).
Use the [deployment record](deployment-and-version-control.md) for dated
hosted evidence. Web, football worker and publisher releases can differ.

- [Authentication](authentication.md), [subscriptions and access](subscriptions.md),
  [payments](payments.md) and [wallet and referrals](wallet-and-referrals.md)
- [UI implementation](ui-implementation.md) and [communications](communications.md)
- [Database optimization and retention](database-optimization-progress.md),
  [dated storage audit](database-storage-audit-2026-12-14.md) and
  [table measurements](database-storage-audit-2026-12-14-tables.csv)

## Local checks

Run the focused checks below from `next-js/` with Node 24. They cover the
selection and publication rules using test fixtures. Hosted provider calls,
database migrations and live bookings require separate evidence.

| Area | Representative tests |
| --- | --- |
| Fixture ingestion and scheduling | [Catalogue](../next-js/tests/catalog-service.test.mjs), [selection](../next-js/tests/daily-selection.test.mjs), [batch](../next-js/tests/pre-match-batch.test.mjs) |
| Source prices and exact outcomes | [Odds import](../next-js/tests/odds-import.test.mjs), [bookmaker quotes](../next-js/tests/bookmaker-odds.test.mjs), [saved prices](../next-js/tests/fixture-prices.test.mjs) |
| Forecasts and decisions | [Orchestration](../next-js/tests/forecast-orchestration.test.mjs), [market evaluation](../next-js/tests/forecast-market-evaluator.test.mjs), [official selection](../next-js/tests/official-best-pick.test.mjs) |
| Risk and bookmaker discovery | [Policy](../next-js/tests/selection-risk.test.mjs), [context, exact occurrence and regional booking](../next-js/tests/worker-management.test.mjs) |
| Publication and browsing | [Booking](../next-js/tests/automatic-booking.test.mjs), [archive](../next-js/tests/published-slips.test.mjs), [Builder](../next-js/tests/slip-service.test.mjs), [Tipsters](../next-js/tests/tipster-slips.test.mjs) |

```sh
node --conditions=react-server --test tests/catalog-service.test.mjs tests/daily-selection.test.mjs tests/pre-match-batch.test.mjs tests/result-sync.test.mjs
node --conditions=react-server --test tests/odds-import.test.mjs tests/bookmaker-odds.test.mjs tests/fixture-prices.test.mjs
node --conditions=react-server --test tests/forecast-orchestration.test.mjs tests/forecast-decision.test.mjs tests/forecast-market-evaluator.test.mjs tests/selection-risk.test.mjs tests/official-best-pick.test.mjs
node --conditions=react-server --test tests/worker-management.test.mjs tests/automatic-slip-plan.test.mjs tests/automatic-booking.test.mjs tests/published-slips.test.mjs
node --conditions=react-server --test tests/slip-builder.test.mjs tests/slip-service.test.mjs tests/slip-filter-window.test.mjs tests/tipster-slips.test.mjs
```

The separate [Builder combination-market test](../next-js/tests/slip-additional-goal-markets.test.mjs#L162-L183) expects a 12-hour cutoff. The [verified source reader boundary](odds-and-market-updates.md#quote-age-verification) is seven days.
