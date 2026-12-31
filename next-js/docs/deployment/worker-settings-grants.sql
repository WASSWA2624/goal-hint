-- Review against each environment after migration 20261230160000_worker_settings.
-- AI review uses a dedicated ledger. Only owner reconciliation may settle outstanding ledger rows from the web.
GRANT SELECT, INSERT ON ghprod_test.SlipAiRevision TO 'ghprod_test_web'@'localhost';
GRANT SELECT (id,kind,assessedAt,details) ON ghprod_test.SelectionRiskAudit TO 'ghprod_test_web'@'localhost';
GRANT SELECT, UPDATE (state,finishedAt,charged,tokenUsage) ON ghprod_test.SlipAiRequest TO 'ghprod_test_web'@'localhost';
GRANT SELECT, INSERT ON ghprod_prod.SlipAiRevision TO 'ghprod_web'@'localhost';
GRANT SELECT (id,kind,assessedAt,details) ON ghprod_prod.SelectionRiskAudit TO 'ghprod_web'@'localhost';
GRANT SELECT, UPDATE (state,finishedAt,charged,tokenUsage) ON ghprod_prod.SlipAiRequest TO 'ghprod_web'@'localhost';
GRANT SELECT ON ghprod_prod.SlipAiRevision TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, INSERT, UPDATE (state,finishedAt,charged,tokenUsage,resultJson) ON ghprod_prod.SlipAiRequest TO 'ghprod_slips_hourly'@'localhost';
-- Web users can see aggregate counts and simulate from stored picks. Keep private
-- codes, booking proposals, provider budgets and observation history inaccessible.
GRANT SELECT, INSERT ON ghprod_prod.WorkerSettingsRevision TO 'ghprod_web'@'localhost';
GRANT SELECT, UPDATE (id) ON ghprod_prod.WorkerSettingsLock TO 'ghprod_web'@'localhost';
GRANT SELECT (id,footballDay,country,state,oddsBand,runId,slipId) ON ghprod_prod.AutomaticBooking TO 'ghprod_web'@'localhost';
GRANT SELECT (identity,footballDay,fixtureId,kickoff,bookingId,oddsBand,country) ON ghprod_prod.AutomaticPickClaim TO 'ghprod_web'@'localhost';
GRANT SELECT, INSERT ON ghprod_test.WorkerSettingsRevision TO 'ghprod_test_web'@'localhost';
GRANT SELECT, UPDATE (id) ON ghprod_test.WorkerSettingsLock TO 'ghprod_test_web'@'localhost';
GRANT SELECT (id,footballDay,country,state,oddsBand,runId,slipId) ON ghprod_test.AutomaticBooking TO 'ghprod_test_web'@'localhost';
GRANT SELECT (identity,footballDay,fixtureId,kickoff,bookingId,oddsBand,country) ON ghprod_test.AutomaticPickClaim TO 'ghprod_test_web'@'localhost';

GRANT SELECT ON ghprod_prod.WorkerSettingsRevision TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT, UPDATE (id) ON ghprod_prod.WorkerSettingsLock TO 'ghprod_slips_hourly'@'localhost';
GRANT SELECT ON ghprod_prod.WorkerSettingsRevision TO 'ghprod_live'@'localhost';
GRANT INSERT ON ghprod_prod.BookmakerObservation TO 'ghprod_live'@'localhost';
GRANT INSERT ON ghprod_prod.BookmakerObservation TO 'ghprod_slips_hourly'@'localhost';
