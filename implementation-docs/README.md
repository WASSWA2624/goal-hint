# Goal Hint implementation guide

Start with the stage where the expected record first goes missing. A fixture can
appear in Matches without a published forecast. A published forecast can have
no official pick. A priced Best Pick alone cannot guarantee a bookable slip.

## Football data and predictions

| Question | Where to look | Evidence to follow |
| --- | --- | --- |
| Did we fetch the fixture? | [Fixture discovery and live results](fixtures-and-live-data.md#fixture-discovery-and-results) | Provider date receipts, `FootballFixture`, the scheduled kickoff and active cycle |
| Was the fixture selected for forecasting? | [Nightly and rolling selection](fixtures-and-live-data.md#nightly-batch-and-rolling-discovery) | Run manifest, exclusions, `RunFixture` and the linked `DurableJob` |
| Did we collect a usable price? | [Odds fetching and validation](odds-and-market-updates.md) | Import receipt, `ProviderOddsSnapshot`, fixture occurrence, source bookmaker and exact outcome |
| Did a forecast publish? | [Forecast engine](prediction-engine.md#how-the-implementation-works) | Sealed evidence cutoff, refresh result, `PredictionSet` and `FixturePickPrediction` |
| Why did a selection fail? | [Risk management](risk-management.md) | Policy revision, historical validation cell and per-pick rejection reason in `SelectionRiskAudit` |
| Which pick became official? | [Best Pick selection](prediction-engine.md#official-best-pick-for-complete-profile-revisions) | `OfficialBestPickRevision`, publication or odds trigger, priced decision or abstention |
| Why does a card differ from the report? | [Markets and display](markets-and-display.md) and [Matches versus Performance](prediction-engine.md#matches-best-slips-and-builder) | Mode, selected outcome, access, quote provenance, forecast revision and settlement |

## Slip generation and settlement

| Workflow | Inputs and result |
| --- | --- |
| [Scheduled Goal Hint slips](automatic-slips.md#generation-and-eligibility) | The worker prepares a pool from the accepted run. The [publisher](automatic-slips.md#combination-search-and-publication) checks the target, risk, band, claims and booking readback before appending a slip |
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

```sh
node --conditions=react-server --test tests/daily-selection.test.mjs tests/pre-match-batch.test.mjs tests/odds-import.test.mjs tests/result-sync.test.mjs
node --conditions=react-server --test tests/forecast-orchestration.test.mjs tests/forecast-decision.test.mjs tests/selection-risk.test.mjs tests/official-best-pick.test.mjs
node --conditions=react-server --test tests/automatic-slip-plan.test.mjs tests/automatic-booking.test.mjs tests/published-slips.test.mjs tests/slip-builder.test.mjs tests/slip-service.test.mjs tests/tipster-slips.test.mjs
```

The additional Builder combination-market test has a [known quote-age discrepancy](odds-and-market-updates.md#quote-age-verification).
