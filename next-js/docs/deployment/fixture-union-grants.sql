-- Add only after the fixture union migration and existing per-role grants.
-- Map names to provisioned roles before execution. No account creation or delegation here.

GRANT SELECT, INSERT ON ghprod_test.BookmakerFixtureLink TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT ON ghprod_test.RegionalBestPick TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (scope, receipt, observedAt, expiresAt, body, reason) ON ghprod_test.BookmakerEvent TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (state, metrics, finishedAt) ON ghprod_test.BookmakerCollection TO 'ghprod_test_web'@'localhost';
GRANT UPDATE (provider, externalId) ON ghprod_test.FootballFixture TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (state, verifiedAt, code, operationId) ON ghprod_test.AdminBookingIntent TO 'ghprod_test_web'@'localhost';
GRANT UPDATE (expiresAt) ON ghprod_test.BookmakerAvailability TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (pauseUntil) ON ghprod_test.AutomaticBudget TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (cost, units, reconciled) ON ghprod_test.AutomaticUsage TO 'ghprod_test_web'@'localhost';

GRANT SELECT ON ghprod_prod.BookmakerFixtureLink TO 'ghprod_web'@'localhost';
GRANT SELECT ON ghprod_prod.RegionalBestPick TO 'ghprod_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (state, verifiedAt, code, operationId) ON ghprod_prod.AdminBookingIntent TO 'ghprod_web'@'localhost';
GRANT UPDATE (expiresAt) ON ghprod_prod.BookmakerAvailability TO 'ghprod_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (pauseUntil) ON ghprod_prod.AutomaticBudget TO 'ghprod_web'@'localhost';
GRANT SELECT, INSERT, UPDATE (cost, units, reconciled) ON ghprod_prod.AutomaticUsage TO 'ghprod_web'@'localhost';

GRANT SELECT, INSERT ON ghprod_prod.BookmakerFixtureLink TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.RegionalBestPick TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, UPDATE (scope, receipt, observedAt, expiresAt, body, reason) ON ghprod_prod.BookmakerEvent TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, UPDATE (state, metrics, finishedAt) ON ghprod_prod.BookmakerCollection TO 'ghprod_live'@'localhost';
GRANT UPDATE (provider, externalId) ON ghprod_prod.FootballFixture TO 'ghprod_live'@'localhost';

GRANT SELECT ON ghprod_prod.BookmakerFixtureLink TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.RegionalBestPick TO 'ghprod_slips_hourly'@'localhost';
