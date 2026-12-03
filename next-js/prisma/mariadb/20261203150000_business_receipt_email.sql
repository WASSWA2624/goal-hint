DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name = '20261203130000_individual_paid_access_override'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261203150000_business_receipt_email')
    OR EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'SubscriptionSettings' AND COLUMN_NAME = 'businessReceiptEmail') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Business receipt email migration prerequisites are missing or already applied.';
  END IF;
END //
DELIMITER ;

ALTER TABLE `SubscriptionSettings` ADD COLUMN `businessReceiptEmail` VARCHAR(254) NULL;

DELIMITER //
BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'SubscriptionSettings' AND COLUMN_NAME = 'businessReceiptEmail'
      AND DATA_TYPE = 'varchar' AND IS_NULLABLE = 'YES' AND CHARACTER_MAXIMUM_LENGTH = 254) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Business receipt email column verification failed.';
  END IF;
END //
DELIMITER ;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
VALUES (UUID(), '09bcdb48197eabf674f4181d10477533fecb07907e88860ca0b278c5f1f38c33', NOW(3), '20261203150000_business_receipt_email', NOW(3), 1);
