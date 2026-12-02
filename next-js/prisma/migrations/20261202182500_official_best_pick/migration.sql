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
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TRIGGER `OfficialBestPickRevision_no_update` BEFORE UPDATE ON `OfficialBestPickRevision` FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Official best-pick revisions are append-only';
END;

CREATE TRIGGER `OfficialBestPickRevision_no_delete` BEFORE DELETE ON `OfficialBestPickRevision` FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Official best-pick revisions are append-only';
END;
