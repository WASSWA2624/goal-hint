-- Replace the database and host placeholders with the environment-specific names.
GRANT SELECT, INSERT, UPDATE ON `goal_hint_db`.`CommunicationSettings` TO 'goal_hint_app'@'application-host';
GRANT SELECT, INSERT, UPDATE, DELETE ON `goal_hint_db`.`Communication` TO 'goal_hint_app'@'application-host';
GRANT SELECT, INSERT, DELETE ON `goal_hint_db`.`CommunicationImage` TO 'goal_hint_app'@'application-host';
GRANT SELECT, INSERT, UPDATE, DELETE ON `goal_hint_db`.`CommunicationPreset` TO 'goal_hint_app'@'application-host';
GRANT SELECT, INSERT, UPDATE, DELETE ON `goal_hint_db`.`CommunicationDelivery` TO 'goal_hint_app'@'application-host';
GRANT SELECT, INSERT, UPDATE ON `goal_hint_db`.`CommunicationGuestStats` TO 'goal_hint_app'@'application-host';
