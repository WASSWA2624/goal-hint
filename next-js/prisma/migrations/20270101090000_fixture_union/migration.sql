-- Bound the metadata lock wait and require concurrent DML during the fixture rebuild.
SET SESSION lock_wait_timeout = 15;
ALTER TABLE `FootballFixture` MODIFY `externalId` BIGINT UNSIGNED NULL, ALGORITHM=INPLACE, LOCK=NONE;

-- CreateTable
CREATE TABLE `BookmakerEvent` (
    `targetId` INTEGER UNSIGNED NOT NULL,
    `eventKey` VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    `kickoff` DATETIME(3) NOT NULL,
    `scope` CHAR(64) NOT NULL,
    `receipt` CHAR(64) NOT NULL,
    `observedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `body` JSON NULL,
    `reason` VARCHAR(48) NOT NULL,

    INDEX `BookmakerEvent_scope_kickoff_idx`(`scope`, `kickoff`),
    INDEX `BookmakerEvent_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`targetId`, `eventKey`, `kickoff`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BookmakerFixtureLink` (
    `targetId` INTEGER UNSIGNED NOT NULL,
    `eventKey` VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    `kickoff` DATETIME(3) NOT NULL,
    `fixtureId` CHAR(36) NOT NULL,
    `scope` CHAR(64) NOT NULL,
    `receipt` CHAR(64) NOT NULL,
    `linkedAt` DATETIME(3) NOT NULL,

    INDEX `BookmakerFixtureLink_scope_kickoff_idx`(`scope`, `kickoff`),
    UNIQUE INDEX `BookmakerFixtureLink_fixtureId_kickoff_targetId_key`(`fixtureId`, `kickoff`, `targetId`),
    PRIMARY KEY (`targetId`, `eventKey`, `kickoff`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BookmakerCollection` (
    `id` CHAR(64) NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `footballDay` DATE NOT NULL,
    `runId` VARCHAR(64) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `finishedAt` DATETIME(3) NULL,
    `state` VARCHAR(32) NOT NULL,
    `metrics` JSON NOT NULL,

    INDEX `BookmakerCollection_targetId_footballDay_startedAt_idx`(`targetId`, `footballDay`, `startedAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AdminBookingIntent` (
    `proposal` JSON NOT NULL,
    `id` CHAR(64) NOT NULL,
    `seal` CHAR(64) NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `state` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `verifiedAt` DATETIME(3) NULL,
    `code` VARCHAR(128) NULL,
    `totalOdds` VARCHAR(16) NOT NULL,
    `operationId` VARCHAR(128) NULL,

    INDEX `AdminBookingIntent_state_createdAt_idx`(`state`, `createdAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RegionalBestPick` (
    `id` CHAR(64) NOT NULL,
    `revisionId` CHAR(36) NOT NULL,
    `targetId` INTEGER UNSIGNED NOT NULL,
    `scope` CHAR(64) NOT NULL,
    `kickoff` DATETIME(3) NOT NULL,
    `decidedAt` DATETIME(3) NOT NULL,
    `decision` JSON NOT NULL,

    INDEX `RegionalBestPick_revisionId_targetId_decidedAt_idx`(`revisionId`, `targetId`, `decidedAt`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `BookmakerFixtureLink` ADD CONSTRAINT `BookmakerFixtureLink_fixtureId_fkey` FOREIGN KEY (`fixtureId`) REFERENCES `FootballFixture`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
