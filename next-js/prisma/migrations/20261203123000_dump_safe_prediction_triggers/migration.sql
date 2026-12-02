-- Recreate the existing guards and cache notifications with dump-safe compound bodies.
-- Pause writers while MySQL replaces the triggers. Keep the original migrations intact.
DROP TRIGGER IF EXISTS NovemberReplayRevision_no_update;
CREATE TRIGGER NovemberReplayRevision_no_update BEFORE UPDATE ON NovemberReplayRevision FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective revision is append-only';
END;

DROP TRIGGER IF EXISTS NovemberReplayRevision_no_delete;
CREATE TRIGGER NovemberReplayRevision_no_delete BEFORE DELETE ON NovemberReplayRevision FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective revision is append-only';
END;

DROP TRIGGER IF EXISTS NovemberReplayAction_no_update;
CREATE TRIGGER NovemberReplayAction_no_update BEFORE UPDATE ON NovemberReplayAction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective action is append-only';
END;

DROP TRIGGER IF EXISTS NovemberReplayAction_no_delete;
CREATE TRIGGER NovemberReplayAction_no_delete BEFORE DELETE ON NovemberReplayAction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective action is append-only';
END;

DROP TRIGGER IF EXISTS NovemberReplayProjection_no_delete;
CREATE TRIGGER NovemberReplayProjection_no_delete BEFORE DELETE ON NovemberReplayProjection FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Retrospective projection is cleared by a reviewed rollback';
END;

DROP TRIGGER IF EXISTS PublicCache_NovemberReplayProjection_log;
DROP TRIGGER IF EXISTS PublicCache_NovemberReplayProjection_update;
CREATE TRIGGER PublicCache_NovemberReplayProjection_update AFTER UPDATE ON NovemberReplayProjection FOR EACH ROW
BEGIN
  INSERT INTO PublicCacheTag (tag, generation)
    SELECT 'global:catalog',1 FROM DUAL WHERE NOT (OLD.revisionId <=> NEW.revisionId)
    ON DUPLICATE KEY UPDATE generation=PublicCacheTag.generation+1;
END;

CREATE TRIGGER PublicCache_NovemberReplayProjection_log AFTER UPDATE ON NovemberReplayProjection FOR EACH ROW
FOLLOWS PublicCache_NovemberReplayProjection_update
BEGIN
  INSERT INTO PublicCacheInvalidation (tag,generation,at)
    SELECT tag,generation,UTC_TIMESTAMP(3) FROM PublicCacheTag
    WHERE tag='global:catalog' AND NOT (OLD.revisionId <=> NEW.revisionId);
END;

DROP TRIGGER IF EXISTS FixturePickPrediction_no_update;
CREATE TRIGGER FixturePickPrediction_no_update BEFORE UPDATE ON FixturePickPrediction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
END;

DROP TRIGGER IF EXISTS FixturePickPrediction_no_delete;
CREATE TRIGGER FixturePickPrediction_no_delete BEFORE DELETE ON FixturePickPrediction FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prediction picks are immutable';
END;
