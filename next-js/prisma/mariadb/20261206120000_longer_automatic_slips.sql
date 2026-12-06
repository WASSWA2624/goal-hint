DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261205120000_staged_best_slip_plans'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261206120000_longer_automatic_slips')
    OR (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PublishedSlip' AND CONSTRAINT_NAME = 'PublishedSlip_snapshot_shape_v2' AND CONSTRAINT_TYPE = 'CHECK') <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Longer automatic slip migration prerequisites are missing or already applied';
  END IF;
END //
DELIMITER ;

ALTER TABLE PublishedSlip
  DROP CONSTRAINT PublishedSlip_snapshot_shape_v2,
  ADD CONSTRAINT PublishedSlip_snapshot_shape_v3 CHECK (COALESCE(
    JSON_LENGTH(JSON_EXTRACT(snapshotJson, '$.slip.selections')) BETWEEN 1 AND IF(appendBatchId IS NULL, 8, 800) AND
    ((appendBatchId IS NULL AND JSON_EXTRACT(snapshotJson, '$.estimatedProbability') BETWEEN 0 AND 1)
      OR (appendBatchId IS NOT NULL AND JSON_EXTRACT(snapshotJson, '$.estimatedProbability') IS NULL)), FALSE) = TRUE);

DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PublishedSlip' AND CONSTRAINT_NAME = 'PublishedSlip_snapshot_shape_v3' AND CONSTRAINT_TYPE = 'CHECK') <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Longer automatic slip constraint verification failed';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), '53ce7d09f86aeb7e8359d7d342ecd3e59bb8faeef94b5a26bd0311cf5f6db044', UTC_TIMESTAMP(3),
  '20261206120000_longer_automatic_slips', UTC_TIMESTAMP(3), 1);
