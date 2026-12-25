-- MariaDB 11.4 overlay. Foreign-key IDs use the utf8mb4_bin collation of their parent tables.
DELIMITER //
BEGIN NOT ATOMIC
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name='20261225160000_member_private_slips'
      AND (checksum <> 'c604dff88276a93c8fcb5019237ae75a9ef4fa7dc820e564be250fe091aba1e5'
        OR rolled_back_at IS NULL))
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name='20261225133000_member_private_slips')
    OR (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME IN ('MemberPrivateSlip','MemberPrivateSlipBookmakerCode')) <> 0
    OR (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
      AND ENGINE='InnoDB' AND TABLE_NAME IN ('MemberAccount','Bookmaker')) <> 2
    OR (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND ((TABLE_NAME='MemberAccount' AND COLUMN_NAME='id') OR (TABLE_NAME='Bookmaker' AND COLUMN_NAME='id'))
      AND COLUMN_TYPE='char(36)' AND COLLATION_NAME='utf8mb4_bin') <> 2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Private slip migration prerequisites are missing or partly applied';
  END IF;
END //
DELIMITER ;

CREATE TABLE `MemberPrivateSlip` (
  `id` CHAR(36) NOT NULL,
  `accountId` CHAR(36) NOT NULL,
  `draftJson` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `MemberPrivateSlip_accountId_updatedAt_idx` (`accountId`, `updatedAt`),
  CONSTRAINT `MemberPrivateSlip_accountId_fkey`
    FOREIGN KEY (`accountId`) REFERENCES `MemberAccount` (`id`)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `MemberPrivateSlipBookmakerCode` (
  `slipId` CHAR(36) NOT NULL,
  `bookmakerId` CHAR(36) NOT NULL,
  `code` VARCHAR(128) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`slipId`, `bookmakerId`),
  INDEX `MemberPrivateSlipBookmakerCode_bookmakerId_idx` (`bookmakerId`),
  CONSTRAINT `MemberPrivateSlipBookmakerCode_slipId_fkey`
    FOREIGN KEY (`slipId`) REFERENCES `MemberPrivateSlip` (`id`)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `MemberPrivateSlipBookmakerCode_bookmakerId_fkey`
    FOREIGN KEY (`bookmakerId`) REFERENCES `Bookmaker` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), '8d0e7521912d2324cebdefc5b46b25f9a0258c3ddf687c08090a725521069de3', UTC_TIMESTAMP(3),
  '20261225133000_member_private_slips', UTC_TIMESTAMP(3), 1);
