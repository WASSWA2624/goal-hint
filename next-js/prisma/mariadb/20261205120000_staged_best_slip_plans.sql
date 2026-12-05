DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261203150000_business_receipt_email'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261205120000_staged_best_slip_plans')
    OR EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'StagedBestSlipPlan') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plan migration prerequisites are missing or already applied';
  END IF;
END //
DELIMITER ;

CREATE TABLE StagedBestSlipPlan (
  reportingDate DATE PRIMARY KEY,
  processJobId CHAR(64) NOT NULL,
  preparedAt DATETIME(3) NOT NULL,
  deadlineAt DATETIME(3) NOT NULL,
  releaseAt DATETIME(3) NOT NULL,
  planText LONGTEXT NOT NULL,
  integrity CHAR(64) NOT NULL,
  UNIQUE INDEX StagedBestSlipPlan_processJobId_key (processJobId),
  CONSTRAINT StagedBestSlipPlan_clocks_chk CHECK (preparedAt < deadlineAt AND deadlineAt <= releaseAt),
  CONSTRAINT StagedBestSlipPlan_json_chk CHECK (JSON_VALID(planText) AND OCTET_LENGTH(planText) <= 4194304)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

DELIMITER //
CREATE TRIGGER StagedBestSlipPlan_no_update BEFORE UPDATE ON StagedBestSlipPlan FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plans are append-only';
END //

CREATE TRIGGER StagedBestSlipPlan_no_delete BEFORE DELETE ON StagedBestSlipPlan FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plans are append-only';
END //

BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND EVENT_OBJECT_TABLE = 'StagedBestSlipPlan' AND ACTION_TIMING = 'BEFORE'
      AND TRIGGER_NAME IN ('StagedBestSlipPlan_no_update', 'StagedBestSlipPlan_no_delete')) <> 2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged best slip plan immutability was not installed';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), 'a7359b83efa8c9b3175a57aae85d3eaa6c5a75c1459e0ae86bfe49ebb05f3290', UTC_TIMESTAMP(3),
  '20261205120000_staged_best_slip_plans', UTC_TIMESTAMP(3), 1);
