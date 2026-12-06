-- MariaDB overlay. Pause writers and take a backup before applying.
DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261206120000_longer_automatic_slips'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261207090000_communications')
    OR EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('CommunicationSettings','Communication','CommunicationImage','CommunicationPreset','CommunicationDelivery','CommunicationGuestStats'))
    OR EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND ((TABLE_NAME = 'MemberAccount' AND COLUMN_NAME IN ('communityActivityDays', 'communityPreviousInvitedAt'))
      OR (TABLE_NAME = 'SubscriptionSettings' AND COLUMN_NAME IN ('communityFrequentVisitDays', 'communityStandardReminderHours', 'communityWeeklyReminderDays')))) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Communications migration prerequisites are missing or already/partly applied.';
  END IF;
END //
DELIMITER ;

-- AlterTable
ALTER TABLE `MemberAccount` ADD COLUMN `communityActivityDays` JSON NULL,
    ADD COLUMN `communityPreviousInvitedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `SubscriptionSettings` ADD COLUMN `communityFrequentVisitDays` INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN `communityStandardReminderHours` INTEGER NOT NULL DEFAULT 12,
    ADD COLUMN `communityWeeklyReminderDays` INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE `CommunicationSettings` (
    `id` TINYINT UNSIGNED NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `gapSeconds` SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    `registeredAdIntervalHours` SMALLINT UNSIGNED NOT NULL DEFAULT 24,
    `guestAdLimitPerVisit` TINYINT UNSIGNED NOT NULL DEFAULT 1,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Communication` (
    `id` CHAR(36) NOT NULL,
    `type` VARCHAR(20) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `searchText` TEXT NOT NULL,
    `state` VARCHAR(12) NOT NULL,
    `priority` TINYINT UNSIGNED NOT NULL,
    `config` JSON NOT NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `revision` INTEGER UNSIGNED NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    `publishAt` DATETIME(3) NULL,
    `expiresAt` DATETIME(3) NULL,
    `imageId` CHAR(36) NULL,

    INDEX `Communication_state_publishAt_idx`(`state`, `publishAt`),
    INDEX `Communication_updatedAt_id_idx`(`updatedAt`, `id`),
    INDEX `Communication_imageId_idx`(`imageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CommunicationImage` (
    `id` CHAR(36) NOT NULL,
    `image` MEDIUMBLOB NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,

    INDEX `CommunicationImage_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CommunicationPreset` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `type` VARCHAR(20) NOT NULL,
    `config` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CommunicationPreset_type_name_key`(`type`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CommunicationDelivery` (
    `id` CHAR(36) NOT NULL,
    `communicationId` CHAR(36) NOT NULL,
    `accountId` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    `type` VARCHAR(20) NOT NULL,
    `revision` INTEGER UNSIGNED NOT NULL,
    `slot` VARCHAR(60) NOT NULL,
    `claimedAt` DATETIME(3) NOT NULL,
    `leaseUntil` DATETIME(3) NOT NULL,
    `impressionAt` DATETIME(3) NULL,
    `dismissedAt` DATETIME(3) NULL,
    `acknowledgedAt` DATETIME(3) NULL,
    `clickedAt` DATETIME(3) NULL,
    `canAcknowledge` BOOLEAN NOT NULL,
    `canClick` BOOLEAN NOT NULL,

    INDEX `CommunicationDelivery_accountId_impressionAt_idx`(`accountId`, `impressionAt`),
    INDEX `CommunicationDelivery_accountId_type_impressionAt_idx`(`accountId`, `type`, `impressionAt`),
    INDEX `CommunicationDelivery_leaseUntil_impressionAt_idx`(`leaseUntil`, `impressionAt`),
    UNIQUE INDEX `CommunicationDelivery_communicationId_accountId_slot_key`(`communicationId`, `accountId`, `slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CommunicationGuestStats` (
    `communicationId` CHAR(36) NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `dismissals` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `acknowledgments` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `clicks` INTEGER UNSIGNED NOT NULL DEFAULT 0,

    PRIMARY KEY (`communicationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Communication` ADD CONSTRAINT `Communication_imageId_fkey` FOREIGN KEY (`imageId`) REFERENCES `CommunicationImage`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CommunicationDelivery` ADD CONSTRAINT `CommunicationDelivery_communicationId_fkey` FOREIGN KEY (`communicationId`) REFERENCES `Communication`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CommunicationDelivery` ADD CONSTRAINT `CommunicationDelivery_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `MemberAccount`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CommunicationGuestStats` ADD CONSTRAINT `CommunicationGuestStats_communicationId_fkey` FOREIGN KEY (`communicationId`) REFERENCES `Communication`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

INSERT INTO `CommunicationSettings` (`id`) VALUES (1);

DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('CommunicationSettings','Communication','CommunicationImage','CommunicationPreset','CommunicationDelivery','CommunicationGuestStats')) <> 6
    OR (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND ((TABLE_NAME = 'MemberAccount' AND COLUMN_NAME IN ('communityActivityDays', 'communityPreviousInvitedAt'))
      OR (TABLE_NAME = 'SubscriptionSettings' AND COLUMN_NAME IN ('communityFrequentVisitDays', 'communityStandardReminderHours', 'communityWeeklyReminderDays')))) <> 5
    OR NOT EXISTS (SELECT 1 FROM CommunicationSettings WHERE id = 1 AND enabled = 1 AND gapSeconds = 60
      AND registeredAdIntervalHours = 24 AND guestAdLimitPerVisit = 1) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Communications tables, fields, or defaults failed verification.';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), 'de3dbc2a0ba8270fbee0e84b5c626a455cbb5b168c3cc62f5362934aafff90be', UTC_TIMESTAMP(3), '20261207090000_communications', UTC_TIMESTAMP(3), 1);
