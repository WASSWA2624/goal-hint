-- Exact accounts on server2.goalhint.com, after both migrations.
-- Staging has readers only; its scheduled provider workers remain disabled.
GRANT SELECT ON ghprod_test.Bookmaker TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_test.BookmakerDefault TO 'ghprod_test_web'@'localhost';
GRANT SELECT ON ghprod_test.BookmakerVerification TO 'ghprod_test_web'@'localhost';
GRANT SELECT ON ghprod_test.BookmakerAvailability TO 'ghprod_test_web'@'localhost';
GRANT SELECT (slipId,country) ON ghprod_test.AutomaticBooking TO 'ghprod_test_web'@'localhost';

-- Public archive readers cannot load or write private provider booking codes.
GRANT SELECT ON ghprod_prod.Bookmaker TO 'ghprod_web'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_prod.BookmakerDefault TO 'ghprod_web'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerVerification TO 'ghprod_web'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerAvailability TO 'ghprod_web'@'localhost';
GRANT SELECT (slipId,country) ON ghprod_prod.AutomaticBooking TO 'ghprod_web'@'localhost';

-- The dedicated production publisher reserves, discovers and commits codes.
GRANT SELECT ON ghprod_prod.Bookmaker TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerDefault TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerVerification TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON ghprod_prod.BookmakerAvailability TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, DELETE ON ghprod_prod.BookmakerDiscoveryLease TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_prod.AutomaticBudget TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_prod.AutomaticUsage TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.AutomaticPlanChunk TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_prod.AutomaticBooking TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, DELETE ON ghprod_prod.AutomaticPickClaim TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.PublishedSlipBookmakerCode TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE ON ghprod_prod.DailyBestSlipBandRun TO 'ghprod_slips_hourly'@'localhost';

-- The production football worker discovers supported sections and seals the
-- daily plan. It cannot reserve bookings or publish slips through these grants.
GRANT SELECT ON ghprod_prod.Bookmaker TO 'ghprod_live'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerDefault TO 'ghprod_live'@'localhost';
GRANT SELECT ON ghprod_prod.BookmakerVerification TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, UPDATE (status,reason,eventKey,outcomeKey,price,checkedAt,expiresAt), DELETE ON ghprod_prod.BookmakerAvailability TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, DELETE ON ghprod_prod.BookmakerDiscoveryLease TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, UPDATE (pauseUntil) ON ghprod_prod.AutomaticBudget TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT, UPDATE (cost,units,reconciled) ON ghprod_prod.AutomaticUsage TO 'ghprod_live'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.AutomaticPlanChunk TO 'ghprod_live'@'localhost';
