-- Substitute the target schema and existing web application role.
-- Apply after 20261217120000_tipster_public_identity and before app activation.
-- The public identity is assigned once and is immutable; the web role must not
-- receive UPDATE or DELETE privileges on this table.
GRANT SELECT, INSERT ON `goal_hint_db`.`TipsterPublicIdentity` TO 'goal_hint_app'@'application-host';
