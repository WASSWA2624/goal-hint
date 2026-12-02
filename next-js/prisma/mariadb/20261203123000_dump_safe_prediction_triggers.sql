-- Capture the existing trigger definitions and cache order off-host before replacing them.
-- Apply as the persistent migration account so the trigger definers remain available.
DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      AND (migration_name, checksum) IN (
        ('20261120160000_november_replay', 'c44f1476b246160ba429d1a1a59b377cb6ca3f0df332314cc9c49b73d7e01f01'),
        ('20261202182000_fixture_pick_predictions', '38f561b66a55ef77dfa89a2bfbfcdad407f88cd20349109e930918fe015b3254'),
        ('20261202182500_official_best_pick', 'e0b8c7edc2fde38c18819e3e6e10cac2dee7981149fd56e9744848d172e2e306')
      )) <> 3
    OR (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261203123000_dump_safe_prediction_triggers') > 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261203123000_dump_safe_prediction_triggers'
      AND (finished_at IS NULL OR rolled_back_at IS NOT NULL
        OR checksum <> 'a38671fe82e809744eb04bea032d1301cef182da2101e8a2e4225e1a6754bb64'))
    OR (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND TRIGGER_NAME IN ('PublicCache_NovemberReplayProjection_update', 'PublicCache_NovemberReplayProjection_log')
      AND EVENT_OBJECT_TABLE = 'NovemberReplayProjection' AND ACTION_TIMING = 'AFTER' AND EVENT_MANIPULATION = 'UPDATE') <> 2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction trigger migration prerequisites or ledger entries do not match';
  END IF;
END //

CREATE OR REPLACE TRIGGER NovemberReplayRevision_no_update BEFORE UPDATE ON NovemberReplayRevision FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective revision is append-only';
END //

CREATE OR REPLACE TRIGGER NovemberReplayRevision_no_delete BEFORE DELETE ON NovemberReplayRevision FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective revision is append-only';
END //

CREATE OR REPLACE TRIGGER NovemberReplayAction_no_update BEFORE UPDATE ON NovemberReplayAction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective action is append-only';
END //

CREATE OR REPLACE TRIGGER NovemberReplayAction_no_delete BEFORE DELETE ON NovemberReplayAction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective action is append-only';
END //

CREATE OR REPLACE TRIGGER NovemberReplayProjection_no_delete BEFORE DELETE ON NovemberReplayProjection FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective projection is cleared by a reviewed rollback';
END //

CREATE OR REPLACE TRIGGER PublicCache_NovemberReplayProjection_update AFTER UPDATE ON NovemberReplayProjection FOR EACH ROW
PRECEDES PublicCache_NovemberReplayProjection_log
BEGIN
  INSERT INTO PublicCacheTag (tag, generation)
    SELECT 'global:catalog',1 FROM DUAL WHERE NOT (OLD.revisionId <=> NEW.revisionId)
    ON DUPLICATE KEY UPDATE generation=PublicCacheTag.generation+1;
END //

CREATE OR REPLACE TRIGGER PublicCache_NovemberReplayProjection_log AFTER UPDATE ON NovemberReplayProjection FOR EACH ROW
FOLLOWS PublicCache_NovemberReplayProjection_update
BEGIN
  INSERT INTO PublicCacheInvalidation (tag,generation,at)
    SELECT tag,generation,UTC_TIMESTAMP(3) FROM PublicCacheTag
    WHERE tag='global:catalog' AND NOT (OLD.revisionId <=> NEW.revisionId);
END //

CREATE OR REPLACE TRIGGER FixturePickPrediction_no_update BEFORE UPDATE ON FixturePickPrediction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
END //

CREATE OR REPLACE TRIGGER FixturePickPrediction_no_delete BEFORE DELETE ON FixturePickPrediction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
END //

BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND ACTION_STATEMENT LIKE 'BEGIN%' AND RIGHT(RTRIM(ACTION_STATEMENT), 3) = 'END'
      AND (TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION) IN (
        ('NovemberReplayRevision_no_update', 'NovemberReplayRevision', 'BEFORE', 'UPDATE'),
        ('NovemberReplayRevision_no_delete', 'NovemberReplayRevision', 'BEFORE', 'DELETE'),
        ('NovemberReplayAction_no_update', 'NovemberReplayAction', 'BEFORE', 'UPDATE'),
        ('NovemberReplayAction_no_delete', 'NovemberReplayAction', 'BEFORE', 'DELETE'),
        ('NovemberReplayProjection_no_delete', 'NovemberReplayProjection', 'BEFORE', 'DELETE'),
        ('PublicCache_NovemberReplayProjection_update', 'NovemberReplayProjection', 'AFTER', 'UPDATE'),
        ('PublicCache_NovemberReplayProjection_log', 'NovemberReplayProjection', 'AFTER', 'UPDATE'),
        ('FixturePickPrediction_no_update', 'FixturePickPrediction', 'BEFORE', 'UPDATE'),
        ('FixturePickPrediction_no_delete', 'FixturePickPrediction', 'BEFORE', 'DELETE')
      )) <> 9
    OR (SELECT ACTION_ORDER FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND TRIGGER_NAME = 'PublicCache_NovemberReplayProjection_update') >=
      (SELECT ACTION_ORDER FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
        AND TRIGGER_NAME = 'PublicCache_NovemberReplayProjection_log') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction guards or replay cache trigger order do not match';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT UUID(), 'a38671fe82e809744eb04bea032d1301cef182da2101e8a2e4225e1a6754bb64', UTC_TIMESTAMP(3),
  '20261203123000_dump_safe_prediction_triggers', NULL, NULL, UTC_TIMESTAMP(3), 1
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261203123000_dump_safe_prediction_triggers');
