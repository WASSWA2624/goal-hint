-- Apply with the deployment owner before enabling production football retention.
-- Replace the schema, account and host with the target's private values.
GRANT SELECT ON `goal_hint_db`.`FootballFixture` TO 'goal_hint_football'@'worker-host';
GRANT SELECT, DELETE ON `goal_hint_db`.`FootballFixtureAudit` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`PredictionSet` TO 'goal_hint_football'@'worker-host';
GRANT SELECT ON `goal_hint_db`.`PublishedSlipLeg` TO 'goal_hint_football'@'worker-host';
