-- Keep publishers and privileged Tipster writes paused while replacing guards.
DELIMITER //
BEGIN NOT ATOMIC
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name='20261217120000_tipster_public_identity' AND finished_at IS NOT NULL AND rolled_back_at IS NULL)
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name='20261218190000_canonical_slip_controls')
    OR EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('DailyBestSlipBandRun','Bookmaker','BookmakerName','TipsterSlipBookmakerCode','PublishedSlipBookmakerCode','RetiredTipsterIdentity'))
    OR (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
      AND TRIGGER_NAME IN ('TipsterProfile_immutable_code','TipsterProfile_no_delete','TipsterPublicIdentity_no_delete',
        'TipsterSlipPublication_no_delete','TipsterSlipSelection_no_delete','DailyBestSlipAppendBatch_check_operational_slot')) <> 6 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Canonical slip controls prerequisites are missing or partly applied';
  END IF;
END //
DELIMITER ;

CREATE TABLE `DailyBestSlipBandRun` (
  `eatDate` DATE NOT NULL,
  `oddsBand` VARCHAR(16) NOT NULL,
  `slotAt` DATETIME(3) NOT NULL,
  `checkedAt` DATETIME(3) NOT NULL,
  `reason` VARCHAR(48) NOT NULL,
  `eligibleFixtures` INTEGER UNSIGNED NOT NULL,
  `exactOffers` INTEGER UNSIGNED NOT NULL,
  `published` INTEGER UNSIGNED NOT NULL,
  `searchLimited` BOOLEAN NOT NULL,
  PRIMARY KEY (`eatDate`, `oddsBand`, `slotAt`),
  INDEX `DailyBestSlipBandRun_slotAt_idx` (`slotAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE `TipsterProfile`
  ADD COLUMN `publishingDisabledAt` DATETIME(3) NULL,
  ADD COLUMN `payoutsRestrictedAt` DATETIME(3) NULL;

CREATE TABLE `Bookmaker` (
  `id` CHAR(36) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `shortName` VARCHAR(32) NULL,
  `logoKey` VARCHAR(48) NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `Bookmaker_logoKey_key` (`logoKey`),
  INDEX `Bookmaker_active_name_id_idx` (`active`, `name`, `id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `BookmakerName` (
  `nameKey` VARCHAR(150) NOT NULL,
  `bookmakerId` CHAR(36) NOT NULL,
  PRIMARY KEY (`nameKey`),
  INDEX `BookmakerName_bookmakerId_idx` (`bookmakerId`),
  CONSTRAINT `BookmakerName_bookmakerId_fkey` FOREIGN KEY (`bookmakerId`) REFERENCES `Bookmaker` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `TipsterSlipBookmakerCode` (
  `slipId` CHAR(36) NOT NULL,
  `bookmakerId` CHAR(36) NOT NULL,
  `code` VARCHAR(128) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`slipId`, `bookmakerId`),
  INDEX `TipsterSlipBookmakerCode_bookmakerId_idx` (`bookmakerId`),
  CONSTRAINT `TipsterSlipBookmakerCode_slipId_fkey` FOREIGN KEY (`slipId`) REFERENCES `TipsterSlip` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `TipsterSlipBookmakerCode_bookmakerId_fkey` FOREIGN KEY (`bookmakerId`) REFERENCES `Bookmaker` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `PublishedSlipBookmakerCode` (
  `slipId` CHAR(64) NOT NULL,
  `bookmakerId` CHAR(36) NOT NULL,
  `code` VARCHAR(128) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`slipId`, `bookmakerId`),
  INDEX `PublishedSlipBookmakerCode_bookmakerId_idx` (`bookmakerId`),
  CONSTRAINT `PublishedSlipBookmakerCode_slipId_fkey` FOREIGN KEY (`slipId`) REFERENCES `PublishedSlip` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `PublishedSlipBookmakerCode_bookmakerId_fkey` FOREIGN KEY (`bookmakerId`) REFERENCES `Bookmaker` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `RetiredTipsterIdentity` (
  `publicId` CHAR(6) NOT NULL,
  `profileId` CHAR(36) NOT NULL,
  `retiredAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`publicId`),
  UNIQUE INDEX `RetiredTipsterIdentity_profileId_key` (`profileId`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

DROP TRIGGER TipsterProfile_immutable_code;
DELIMITER //
CREATE TRIGGER TipsterProfile_immutable_code BEFORE UPDATE ON TipsterProfile FOR EACH ROW
BEGIN
  IF NEW.id <> OLD.id OR NEW.code <> OLD.code OR NEW.applicationId <> OLD.applicationId
    OR NEW.accountId <> OLD.accountId OR NEW.createdAt <> OLD.createdAt THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster identity is permanent';
  END IF;
END //
DELIMITER ;

DROP TRIGGER TipsterPublicIdentity_no_delete;
DELIMITER //
CREATE TRIGGER TipsterPublicIdentity_no_delete BEFORE DELETE ON TipsterPublicIdentity FOR EACH ROW
BEGIN
  IF NOT EXISTS (SELECT 1 FROM RetiredTipsterIdentity WHERE profileId = OLD.profileId AND publicId = OLD.publicId) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster public identities require retirement before deletion';
  END IF;
END //
DELIMITER ;

DROP TRIGGER TipsterProfile_no_delete;
DELIMITER //
CREATE TRIGGER TipsterProfile_no_delete BEFORE DELETE ON TipsterProfile FOR EACH ROW
BEGIN
  IF NOT EXISTS (SELECT 1 FROM RetiredTipsterIdentity WHERE profileId = OLD.id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tipster profiles require retirement before deletion';
  END IF;
END //
DELIMITER ;

CREATE TRIGGER RetiredTipsterIdentity_no_update BEFORE UPDATE ON RetiredTipsterIdentity FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Retired Tipster public identities are permanent';
CREATE TRIGGER RetiredTipsterIdentity_no_delete BEFORE DELETE ON RetiredTipsterIdentity FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Retired Tipster public identities are permanent';

DROP TRIGGER TipsterSlipPublication_no_delete;
DELIMITER //
CREATE TRIGGER TipsterSlipPublication_no_delete BEFORE DELETE ON TipsterSlipPublication FOR EACH ROW
BEGIN
  IF NOT EXISTS (SELECT 1 FROM TipsterAuditEvent WHERE subjectId = OLD.slipId AND action = 'slip-erased')
    OR EXISTS (SELECT 1 FROM TipsterSlipPurchase WHERE slipId = OLD.slipId) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster slips are protected';
  END IF;
END //
DELIMITER ;

DROP TRIGGER TipsterSlipSelection_no_delete;
DELIMITER //
CREATE TRIGGER TipsterSlipSelection_no_delete BEFORE DELETE ON TipsterSlipSelection FOR EACH ROW
BEGIN
  IF OLD.kickoffAt <= UTC_TIMESTAMP(3)
    OR NOT EXISTS (SELECT 1 FROM TipsterAuditEvent WHERE subjectId = OLD.slipId AND action = 'slip-erased')
    OR EXISTS (SELECT 1 FROM TipsterSlipPurchase WHERE slipId = OLD.slipId) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Published tipster selections are protected';
  END IF;
END //
DELIMITER ;

-- Version 6 introduces the scheduled parent. Version 3 appends can precede kickoff day by three business days.
ALTER TABLE DailySlipPublication
  DROP CONSTRAINT DailySlipPublication_body_shape_v7,
  ADD CONSTRAINT DailySlipPublication_body_shape_v8 CHECK (COALESCE(
    (modelId IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(bodyJson, '$.model.id')) = modelId AND (
      (oddsBand = 'legacy' AND JSON_EXTRACT(bodyJson, '$.version') = 1 AND JSON_EXTRACT(bodyJson, '$.count') BETWEEN 1 AND 100)
      OR (oddsBand IN ('1.5-5','5-10','10-20','20-50','50-100','100-200')
        AND JSON_UNQUOTE(JSON_EXTRACT(bodyJson, '$.oddsBand')) = oddsBand AND (
          (JSON_EXTRACT(bodyJson, '$.version') = 2 AND JSON_EXTRACT(bodyJson, '$.count') BETWEEN 1 AND 20)
          OR (JSON_EXTRACT(bodyJson, '$.version') = 3 AND JSON_EXTRACT(bodyJson, '$.count') BETWEEN 1 AND 10)
        ))
    )) OR (modelId IS NULL AND oddsBand IN ('1.5-5','5-10','10-20','20-50','50-100','100-200')
      AND JSON_UNQUOTE(JSON_EXTRACT(bodyJson, '$.oddsBand')) = oddsBand
      AND JSON_EXTRACT(bodyJson, '$.version') IN (4, 5, 6) AND JSON_EXTRACT(bodyJson, '$.count') = 0
      AND JSON_TYPE(JSON_EXTRACT(bodyJson, '$.model')) = 'NULL'), FALSE) = TRUE);

ALTER TABLE DailyBestSlipAppendBatch
  DROP CONSTRAINT DailyBestSlipAppendBatch_rank_shape_v2,
  ADD CONSTRAINT DailyBestSlipAppendBatch_rank_shape_v3 CHECK (COALESCE(
    JSON_EXTRACT(bodyJson, '$.firstRank') = `firstRank` AND JSON_EXTRACT(bodyJson, '$.count') = `count`
    AND `firstRank` >= 1 AND `count` >= 1 AND (
      (JSON_EXTRACT(bodyJson, '$.version') = 1 AND `firstRank` + `count` <= 11)
      OR (JSON_EXTRACT(bodyJson, '$.version') = 2 AND `firstRank` + `count` <= 4294967296)
      OR (JSON_EXTRACT(bodyJson, '$.version') = 3 AND `count` <= 32 AND `firstRank` + `count` <= 4294967296)
    ), FALSE) = TRUE);

DROP TRIGGER DailyBestSlipAppendBatch_check_operational_slot;
DELIMITER //
CREATE TRIGGER DailyBestSlipAppendBatch_check_operational_slot BEFORE INSERT ON DailyBestSlipAppendBatch FOR EACH ROW
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM DailySlipPublication p WHERE p.id = NEW.publicationId
      AND NEW.firstRank > JSON_EXTRACT(p.bodyJson, '$.count')
      AND NEW.publishedAt >= p.publishedAt AND NEW.publishedAt >= NEW.hourAt
      AND MINUTE(NEW.hourAt) IN (0, 30) AND SECOND(NEW.hourAt) = 0 AND MICROSECOND(NEW.hourAt) = 0
      AND (
        (JSON_EXTRACT(NEW.bodyJson, '$.version') = 1 AND JSON_EXTRACT(p.bodyJson, '$.version') IN (3, 4)
          AND DATE(DATE_ADD(NEW.hourAt, INTERVAL 3 HOUR)) = p.eatDate
          AND NEW.publishedAt < DATE_ADD(NEW.hourAt, INTERVAL IF(MINUTE(NEW.hourAt) = 0, 60, 30) MINUTE))
        OR (JSON_EXTRACT(NEW.bodyJson, '$.version') = 2 AND JSON_EXTRACT(p.bodyJson, '$.version') IN (3, 4, 5)
          AND NEW.hourAt >= DATE_SUB(p.eatDate, INTERVAL 3 HOUR)
          AND NEW.hourAt < DATE_ADD(p.eatDate, INTERVAL 1 DAY)
          AND NEW.publishedAt < DATE_ADD(NEW.hourAt, INTERVAL 30 MINUTE))
        OR (JSON_EXTRACT(NEW.bodyJson, '$.version') = 3 AND JSON_EXTRACT(p.bodyJson, '$.version') IN (3, 4, 5, 6)
          AND p.oddsBand IN ('1.5-5','5-10','10-20','20-50','50-100')
          AND NEW.hourAt >= DATE_SUB(p.eatDate, INTERVAL 3 DAY)
          AND NEW.hourAt < DATE_ADD(p.eatDate, INTERVAL 1 DAY)
          AND NEW.publishedAt < DATE_ADD(NEW.hourAt, INTERVAL 30 MINUTE))
      )
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid Best Slips publication slot';
  END IF;
END //
DELIMITER ;

DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('DailyBestSlipBandRun','Bookmaker','BookmakerName','TipsterSlipBookmakerCode','PublishedSlipBookmakerCode','RetiredTipsterIdentity')) <> 6
    OR (NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='DailySlipPublication' AND CONSTRAINT_NAME='DailySlipPublication_body_shape_v8') OR NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='DailyBestSlipAppendBatch' AND CONSTRAINT_NAME='DailyBestSlipAppendBatch_rank_shape_v3'))
    OR (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='TipsterProfile'
      AND COLUMN_NAME IN ('publishingDisabledAt','payoutsRestrictedAt')) <> 2
    OR NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='DailyBestSlipAppendBatch_check_operational_slot'
      AND ACTION_STATEMENT LIKE '%INTERVAL 3 DAY%')
    OR NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME='TipsterProfile_no_delete'
      AND ACTION_STATEMENT LIKE '%RetiredTipsterIdentity%') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Canonical slip controls verification failed';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), '2241c9b27aedb99a218566cc83527682492682e07552cdec423ce4bf123a5cf6', UTC_TIMESTAMP(3), '20261218190000_canonical_slip_controls', UTC_TIMESTAMP(3), 1);
