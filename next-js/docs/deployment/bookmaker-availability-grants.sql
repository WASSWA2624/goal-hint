-- Review and substitute database, host and account placeholders after migration.
-- Only the deployment owner records or revokes verified code evidence.
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.BookmakerDefault TO 'goal_hint_web'@'web-host';
GRANT SELECT ON goal_hint_db.BookmakerVerification TO 'goal_hint_web'@'web-host';
GRANT SELECT ON goal_hint_db.BookmakerAvailability TO 'goal_hint_web'@'web-host';
GRANT SELECT (slipId, country) ON goal_hint_db.AutomaticBooking TO 'goal_hint_web'@'web-host';

-- Both standalone and batch workers may discover prices. Keep provider credentials private.
GRANT SELECT ON goal_hint_db.Bookmaker TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON goal_hint_db.BookmakerDefault TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON goal_hint_db.BookmakerVerification TO 'goal_hint_football'@'worker-host';
GRANT SELECT, INSERT, UPDATE, DELETE ON goal_hint_db.BookmakerAvailability TO 'goal_hint_football'@'worker-host';
GRANT SELECT, INSERT, DELETE ON goal_hint_db.BookmakerDiscoveryLease TO 'goal_hint_football'@'worker-host';
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.AutomaticBudget TO 'goal_hint_football'@'worker-host';
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.AutomaticUsage TO 'goal_hint_football'@'worker-host';
GRANT SELECT, INSERT ON goal_hint_db.AutomaticPlanChunk TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON goal_hint_db.FixturePickPrediction TO 'goal_hint_football'@'worker-host';

GRANT SELECT ON goal_hint_db.Bookmaker TO 'goal_hint_slips'@'worker-host';
GRANT SELECT ON goal_hint_db.BookmakerDefault TO 'goal_hint_slips'@'worker-host';
GRANT SELECT ON goal_hint_db.BookmakerVerification TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, UPDATE, DELETE ON goal_hint_db.BookmakerAvailability TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, DELETE ON goal_hint_db.BookmakerDiscoveryLease TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.AutomaticBudget TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.AutomaticUsage TO 'goal_hint_slips'@'worker-host';
GRANT SELECT ON goal_hint_db.AutomaticPlanChunk TO 'goal_hint_slips'@'worker-host';
GRANT SELECT ON goal_hint_db.FixturePickPrediction TO 'goal_hint_slips'@'worker-host';

GRANT SELECT, INSERT, UPDATE ON goal_hint_db.AutomaticBooking TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, DELETE ON goal_hint_db.AutomaticPickClaim TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT ON goal_hint_db.PublishedSlipBookmakerCode TO 'goal_hint_slips'@'worker-host';
GRANT SELECT, INSERT, UPDATE ON goal_hint_db.DailyBestSlipBandRun TO 'goal_hint_slips'@'worker-host';
