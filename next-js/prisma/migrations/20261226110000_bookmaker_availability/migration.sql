-- Keep historical slots unique (empty chunkId) while admitting independently
-- sealed bookings in the same slot. Retain the existing parent foreign key.
ALTER TABLE DailyBestSlipAppendBatch
  ADD COLUMN chunkId VARCHAR(64) NOT NULL DEFAULT '',
  ADD UNIQUE INDEX DailyBestSlipAppendBatch_publicationId_hourAt_chunkId_key (publicationId,hourAt,chunkId),
  DROP INDEX DailyBestSlipAppendBatch_publicationId_hourAt_key;

-- CreateTable
CREATE TABLE `BookmakerDefault` (
    `issue` VARCHAR(200) NULL,
    `country` VARCHAR(2) NOT NULL,
    `providerKey` VARCHAR(64) NOT NULL,
    `enabled` BOOLEAN NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`country`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BookmakerVerification` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `country` VARCHAR(2) NOT NULL,
    `providerKey` VARCHAR(64) NOT NULL,
    `verifiedAt` DATETIME(3) NOT NULL,
    `evidence` CHAR(64) NOT NULL,
    `legLimit` TINYINT UNSIGNED NOT NULL,
    `active` BOOLEAN NOT NULL,

    UNIQUE INDEX `BookmakerVerification_country_providerKey_key`(`country`, `providerKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BookmakerAvailability` (
    `footballDay` DATE NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `fixtureId` CHAR(36) NOT NULL,
    `kickoff` DATETIME(3) NOT NULL,
    `version` SMALLINT UNSIGNED NOT NULL,
    `marketKey` VARCHAR(128) NOT NULL,
    `pickKey` VARCHAR(64) NOT NULL,
    `status` VARCHAR(12) NOT NULL,
    `reason` VARCHAR(48) NOT NULL,
    `eventKey` VARCHAR(160) NULL,
    `outcomeKey` VARCHAR(512) NULL,
    `price` VARCHAR(16) NULL,
    `checkedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `BookmakerAvailability_expiresAt_idx`(`expiresAt`),
    INDEX `BookmakerAvailability_targetId_footballDay_version_idx`(`targetId`, `footballDay`, `version`),
    PRIMARY KEY (`targetId`, `fixtureId`, `kickoff`, `version`, `marketKey`, `pickKey`, `footballDay`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BookmakerDiscoveryLease` (
    `id` CHAR(64) NOT NULL,
    `owner` CHAR(36) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `BookmakerDiscoveryLease_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AutomaticBooking` (
    `id` CHAR(64) NOT NULL,
    `footballDay` DATE NOT NULL,
    `country` VARCHAR(2) NOT NULL,
    `oddsBand` VARCHAR(16) NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `state` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `verifiedAt` DATETIME(3) NULL,
    `code` VARCHAR(128) NULL,
    `slipId` CHAR(64) NULL,
    `proposal` MEDIUMTEXT NULL,
    `seal` CHAR(64) NOT NULL,
    `runId` VARCHAR(64) NOT NULL,

    UNIQUE INDEX `AutomaticBooking_slipId_key`(`slipId`),
    INDEX `AutomaticBooking_footballDay_country_oddsBand_state_idx`(`footballDay`, `country`, `oddsBand`, `state`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AutomaticPickClaim` (
    `footballDay` DATE NOT NULL,
    `country` VARCHAR(2) NOT NULL,
    `oddsBand` VARCHAR(16) NOT NULL,
    `fixtureId` CHAR(36) NOT NULL,
    `kickoff` DATETIME(3) NOT NULL,
    `identity` CHAR(64) NOT NULL,
    `bookingId` CHAR(64) NOT NULL,

    INDEX `AutomaticPickClaim_bookingId_idx`(`bookingId`),
    INDEX `AutomaticPickClaim_fixtureId_country_oddsBand_footballDay_idx`(`fixtureId`, `country`, `oddsBand`, `footballDay`),
    PRIMARY KEY (`footballDay`, `country`, `oddsBand`, `identity`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AutomaticUsage` (
    `id` CHAR(36) NOT NULL,
    `footballDay` DATE NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `runId` VARCHAR(64) NOT NULL,
    `category` VARCHAR(16) NOT NULL,
    `units` INTEGER UNSIGNED NOT NULL,
    `cost` INTEGER UNSIGNED NOT NULL,
    `reconciled` BOOLEAN NOT NULL,

    INDEX `AutomaticUsage_footballDay_targetId_runId_category_idx`(`footballDay`, `targetId`, `runId`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AutomaticBudget` (
    `month` CHAR(7) NOT NULL,
    `pauseUntil` DATETIME(3) NULL,

    PRIMARY KEY (`month`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AutomaticPlanChunk` (
    `id` CHAR(64) NOT NULL,
    `runId` VARCHAR(64) NOT NULL,
    `ordinal` INTEGER UNSIGNED NOT NULL,
    `planText` MEDIUMTEXT NOT NULL,

    UNIQUE INDEX `AutomaticPlanChunk_runId_ordinal_key`(`runId`, `ordinal`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;


-- The controlled 26 December code loaded the exact selections in Uganda.
-- The global provider key is scoped to UG here.
INSERT INTO BookmakerDefault (country,providerKey,enabled,updatedAt) VALUES ('UG','betpawa',TRUE,UTC_TIMESTAMP(3));

-- The verified code and BetPawa Uganda readback supported these exact picks;
-- keep their private readback digest instead of the code or provider payload.
INSERT INTO BookmakerVerification (country,providerKey,verifiedAt,evidence,legLimit,active)
VALUES ('UG','betpawa','2026-12-26 16:28:00.000','34fc33d60fb83b9aef5e36600812a5a5282f606c9dd6a37ec95bccc3f1a73ca5',50,TRUE);
