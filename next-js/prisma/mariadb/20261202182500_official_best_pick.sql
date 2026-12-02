-- Audited current decisions. The existing unique cycle close operation seals the official pick.
CREATE TABLE `OfficialBestPickRevision` (
    `id` CHAR(64) NOT NULL,
    `sequence` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `revisionId` CHAR(36) NOT NULL,
    `cycleId` CHAR(36) NOT NULL,
    `fixtureId` CHAR(36) NOT NULL,
    `triggerKey` CHAR(64) NOT NULL,
    `decisionVersion` VARCHAR(64) NOT NULL,
    `decidedAt` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `marketKey` VARCHAR(128) NULL,
    `pickKey` VARCHAR(128) NULL,
    `integrity` CHAR(64) NOT NULL,
    `decisionJson` JSON NOT NULL,

    UNIQUE INDEX `OfficialBestPickRevision_trigger_key`(`revisionId`, `triggerKey`),
    UNIQUE INDEX `OfficialBestPickRevision_sequence_key`(`sequence`),
    INDEX `OfficialBestPickRevision_current_idx`(`revisionId`, `decidedAt`, `sequence`),
    INDEX `OfficialBestPickRevision_history_idx`(`fixtureId`, `decidedAt`, `sequence`),
    INDEX `OfficialBestPickRevision_prediction_idx`(`revisionId`, `cycleId`, `fixtureId`),
    PRIMARY KEY (`id`),
    CONSTRAINT `OfficialBestPickRevision_shape` CHECK (
        (`status` = 'priced' AND `marketKey` IS NOT NULL AND `pickKey` IS NOT NULL) OR
        (`status` = 'abstained' AND `marketKey` IS NULL AND `pickKey` IS NULL)
    ),
    CONSTRAINT `OfficialBestPickRevision_prediction_fkey` FOREIGN KEY (`revisionId`, `cycleId`, `fixtureId`)
        REFERENCES `PredictionSet`(`id`, `cycleId`, `fixtureId`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

DELIMITER $$
CREATE TRIGGER `OfficialBestPickRevision_no_update` BEFORE UPDATE ON `OfficialBestPickRevision` FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Official best-pick revisions are append-only';
END$$

CREATE TRIGGER `OfficialBestPickRevision_no_delete` BEFORE DELETE ON `OfficialBestPickRevision` FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Official best-pick revisions are append-only';
END$$

BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND EVENT_OBJECT_TABLE = 'OfficialBestPickRevision' AND ACTION_TIMING = 'BEFORE'
      AND TRIGGER_NAME IN ('OfficialBestPickRevision_no_update', 'OfficialBestPickRevision_no_delete')) <> 2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Official best-pick immutability was not installed';
  END IF;
END$$
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT UUID(), 'e0b8c7edc2fde38c18819e3e6e10cac2dee7981149fd56e9744848d172e2e306', UTC_TIMESTAMP(3),
  '20261202182500_official_best_pick', NULL, NULL, UTC_TIMESTAMP(3), 1
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261202182500_official_best_pick' AND rolled_back_at IS NULL);
