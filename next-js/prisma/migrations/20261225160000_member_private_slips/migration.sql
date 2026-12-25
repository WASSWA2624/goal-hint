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
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
