-- Apply with the deployment owner after the staged best slip plan migration.
-- Replace database, user and host placeholders for the two private workers.
GRANT SELECT, INSERT ON `goal_hint_db`.`StagedBestSlipPlan` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`StagedBestSlipPlan` TO 'goal_hint_slips'@'worker-host';
GRANT SELECT (`id`, `state`, `finishedAt`, `refreshRunId`, `refreshFixtureId`, `refreshCycleId`) ON `goal_hint_db`.`DurableJob` TO 'goal_hint_slips'@'worker-host';
GRANT SELECT (`runId`, `fixtureId`, `cycleId`, `jobId`) ON `goal_hint_db`.`RunFixture` TO 'goal_hint_slips'@'worker-host';
GRANT SELECT (`revisionId`, `refreshResultId`, `marketKey`, `pickKey`, `probability`, `confidence`, `source`, `status`) ON `goal_hint_db`.`FixturePickPrediction` TO 'goal_hint_slips'@'worker-host';

-- Confirm the publisher's existing SELECT access to the stored fixture and odds cohort
-- and the accepted forecast audit. The reader uses DailyRun, DailyRunManifest,
-- PredictionSet, PredictionSchedule, PredictionRefreshResult and OfficialBestPickRevision
-- to bind each staged leg to its run.

-- Batch preparation reads existing publications to preserve their fixture allocations.
GRANT SELECT ON `goal_hint_db`.`DailySlipPublication` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`DailyBestSlipAppendBatch` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`PublishedSlip` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`PublishedSlipLeg` TO 'goal_hint_football'@'worker-host';
